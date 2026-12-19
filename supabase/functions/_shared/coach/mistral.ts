// Mistral adapter: translates the engine's Anthropic-shaped callModel(messages, tools)
// to Mistral chat-completions, so engine/tools/validator never learn a second wire format.
// isMistralModel(COACH_MODEL) routes here. Plain TS + fetch (no SDK), shared by the edge
// function, Vitest and the eval harness. No prompt-caching discount (docs/coach-agent.md).

import type { ModelBlock, ModelMessage, ModelResponse, ModelUsage, TextBlock, ToolResultBlock, ToolUseBlock } from "./engine.ts";
type ToolInput = { name: string; description: string; input_schema: unknown };

type MistralToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type MistralMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: MistralToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };
type MistralResponse = ModelResponse & { stop_reason: string; usage: ModelUsage };

export const isMistralModel = (model: unknown): boolean =>
  /^(mistral|magistral|ministral|codestral|pixtral|open-mistral|open-mixtral)/i.test(String(model ?? ""));

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

// Anthropic tool def {name, description, input_schema} → Mistral/OpenAI
// {type:"function", function:{name, description, parameters}}.
export const toMistralTools = (tools: readonly ToolInput[] | null | undefined) =>
  (tools ?? []).map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.input_schema },
  }));

const isToolUse = (b: ModelBlock): b is ToolUseBlock => b.type === "tool_use";
const isToolResult = (b: ModelBlock): b is ToolResultBlock => b.type === "tool_result";

const textOfBlocks = (blocks: readonly { type?: string; text?: unknown }[]): string =>
  blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");

// Engine messages (Anthropic shape) -> Mistral: string content passes through; assistant
// blocks become text + tool_calls; user blocks ([tool_result..., text?]) become role:"tool"
// per result then one user turn for text. Tool messages must immediately follow the
// assistant turn that issued the calls (the engine's push order guarantees it).
export function toMistralMessages(systemPrompt: string, messages: readonly ModelMessage[]): MistralMessage[] {
  const out: MistralMessage[] = [{ role: "system", content: systemPrompt }];
  // tool_call id → function name (Mistral's tool message carries `name`).
  const nameById = new Map<string, string>();
  for (const m of messages) {
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (isToolUse(b)) nameById.set(b.id, b.name);
    }
  }
  for (const m of messages) {
    if (!Array.isArray(m.content)) {
      out.push({ role: m.role, content: String(m.content ?? "") });
      continue;
    }
    if (m.role === "assistant") {
      const toolCalls: MistralToolCall[] = m.content.filter(isToolUse).map((b) => ({
        id: b.id,
        type: "function",
        function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
      }));
      const msg: Extract<MistralMessage, { role: "assistant" }> = { role: "assistant", content: textOfBlocks(m.content) };
      if (toolCalls.length) msg.tool_calls = toolCalls;
      out.push(msg);
      continue;
    }
    // user turn with blocks: tool results first (engine order), then any text.
    for (const b of m.content) {
      if (!isToolResult(b)) continue;
      out.push({
        role: "tool",
        tool_call_id: b.tool_use_id,
        name: nameById.get(b.tool_use_id) ?? "unknown_tool",
        content: typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? ""),
      });
    }
    const text = textOfBlocks(m.content);
    if (text) out.push({ role: "user", content: text });
  }
  return out;
}

const STOP_REASON: Record<string, string> = { tool_calls: "tool_use", stop: "end_turn", length: "max_tokens" };

// Tool-call arguments arrive as a JSON string (occasionally already an
// object). A malformed string degrades to {} — the tool layer then answers
// with a typed CoachToolError the model can correct from, which beats
// throwing the whole round away.
const parseArgs = (args: unknown): unknown => {
  if (args && typeof args === "object") return args;
  try {
    const parsed = JSON.parse(String(args ?? "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

// Mistral chat completion → Anthropic-shaped Message for the engine.
type MistralData = {
  choices?: {
    message?: { content?: string | { type?: string; text?: string }[] | null; tool_calls?: { id: string; function?: { name?: string; arguments?: unknown } }[] | null };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
} | null | undefined;

export function fromMistralResponse(data: MistralData): MistralResponse {
  const choice = data?.choices?.[0] ?? {};
  const msg = choice.message ?? {};
  const content: (TextBlock | ToolUseBlock)[] = [];
  // content may be a string or an array of {type:"text", text} chunks.
  const text = Array.isArray(msg.content) ? textOfBlocks(msg.content) : String(msg.content ?? "");
  if (text.trim()) content.push({ type: "text", text });
  for (const tc of msg.tool_calls ?? []) {
    content.push({
      type: "tool_use",
      id: tc.id,
      name: tc.function?.name as string,
      input: parseArgs(tc.function?.arguments),
    });
  }
  return {
    content,
    stop_reason: STOP_REASON[String(choice.finish_reason)] ?? choice.finish_reason ?? "end_turn",
    usage: {
      input_tokens: data?.usage?.prompt_tokens ?? 0,
      output_tokens: data?.usage?.completion_tokens ?? 0,
    },
  };
}

// callModel factory with the same signature the engine expects from the
// Anthropic path. Retries transient failures with exponential backoff
// (mirrors the eval harness's anthropic.mjs and the SDK's maxRetries), and
// bounds each attempt with timeoutMs so one hung call can't stall a round.
export function makeMistralModel({
  apiKey,
  model,
  systemPrompt,
  maxRetries = 3,
  timeoutMs = 60000,
  maxTokens = 4096,
  baseUrl = "https://api.mistral.ai",
  fetchImpl = fetch,
}: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  maxRetries?: number;
  timeoutMs?: number;
  maxTokens?: number;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}) {
  return async (messages: readonly ModelMessage[], tools?: readonly ToolInput[] | null): Promise<MistralResponse> => {
    const body = JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: toMistralMessages(systemPrompt, messages),
      // A tool-less call (the post-run debrief) sends neither field.
      ...(tools?.length ? { tools: toMistralTools(tools), tool_choice: "auto" } : {}),
    });
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${baseUrl}/v1/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        // Network/timeout: retryable up to the budget.
        if (attempt >= maxRetries) throw err;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      if (res.ok) return fromMistralResponse(await res.json());
      const detail = await res.text().catch(() => "");
      if (!RETRYABLE.has(res.status) || attempt >= maxRetries) {
        throw new Error(`Mistral API ${res.status}: ${detail.slice(0, 300)}`);
      }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  };
}
