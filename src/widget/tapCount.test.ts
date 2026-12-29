import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { formatDigest, type Metrics } from "../../supabase/functions/_shared/adminMetrics.ts";
import { WIDGET_LINES, WIDGET_STATES } from "../utils/homeWidgetTypes";

const rpc = vi.fn();

async function load(platform: string) {
  vi.resetModules();
  vi.doMock("../supabase", () => ({ supabase: { rpc } }));
  vi.doMock("../native", () => ({ platform }));
  return await import("./tapCount");
}

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ error: null });
});
afterEach(() => {
  vi.doUnmock("../supabase");
  vi.doUnmock("../native");
  vi.restoreAllMocks();
});

describe("countWidgetTap", () => {
  it("sends platform, state and line only", async () => {
    const { countWidgetTap } = await load("android");
    countWidgetTap({ state: "run" });
    countWidgetTap({ state: "comeback", line: "got15", target: "start" } as Parameters<typeof countWidgetTap>[0]);
    expect(rpc.mock.calls).toEqual([
      ["widget_tap_count", { p_platform: "android", p_state: "run", p_line: "" }],
      ["widget_tap_count", { p_platform: "android", p_state: "comeback", p_line: "got15" }],
    ]);
  });

  it("files an iPhone under ios", async () => {
    (await load("ios")).countWidgetTap({ state: "rest" });
    expect(rpc.mock.calls[0]![1].p_platform).toBe("ios");
  });

  it("calls nothing off native", async () => {
    (await load("web")).countWidgetTap({ state: "run" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("drops a failed count without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { countWidgetTap } = await load("android");
    rpc.mockResolvedValue({ error: { message: "no such function" } });
    expect(() => countWidgetTap({ state: "run" })).not.toThrow();
    rpc.mockRejectedValue(new Error("offline"));
    expect(() => countWidgetTap({ state: "run" })).not.toThrow();
    rpc.mockImplementationOnce(() => { throw new Error("no client"); });
    expect(() => countWidgetTap({ state: "run" })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalledWith("widget_tap_count failed", "no such function");
  });
});

describe("widget tap storage", () => {
  const dir = "supabase/migrations";
  const file = readdirSync(dir).find((n) => n.endsWith("_widget_tap_counts.sql"))!;
  const sql = readFileSync(`${dir}/${file}`, "utf8");
  const enumOf = (column: string) => {
    const list = new RegExp(`check \\(${column} in \\(([^)]*)\\)`).exec(sql)![1]!;
    return [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]);
  };

  // A new state or line is a migration that widens the check, or its taps are refused.
  it("accepts exactly the app's states and lines", () => {
    expect(enumOf("state")).toEqual([...WIDGET_STATES]);
    expect(enumOf("line")).toEqual(["", ...WIDGET_LINES]);
  });

  it("shows the totals in the weekly digest, one line per platform", () => {
    const base: Metrics = {
      generated_at: "2026-10-19T06:20:00+00:00",
      users: { total: 0, new_7d: 0, new_prev7d: 0, onboarded: 0, premium: 0 },
      active: { "7d": 0, prev7d: 0, "30d": 0 },
      runs: { "7d": 0, prev7d: 0, runners_7d: 0, gps_7d: 0, cross_training_7d: 0, km_7d: 0 },
      plans: { total: 0, upcoming_race: 0, by_style: {} },
      coach: { conversations_7d: 0, conversations_prev7d: 0, users_7d: 0, accepted_7d: 0 },
      feedback: { beta_7d: 0, coach_flags_7d: 0 },
      integrations: {},
    };
    const { text } = formatDigest({ ...base, widget_taps: { android: { run: 5, "comeback/got15": 2 } } });
    expect(text).toContain("Widget taps (4 full weeks, approximate)");
    expect(text).toContain("android           run 5, comeback/got15 2");
    expect(formatDigest({ ...base, widget_taps: {} }).text).not.toContain("Widget taps");
    expect(formatDigest(base).text).not.toContain("Widget taps");
  });
});
