// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAllowedParent, serveCaptcha, TURNSTILE_SRC } from "./page";
import { captchaRequest } from "./protocol";

type Opts = { callback: (t: string) => void; "error-callback": (c: string) => unknown; "before-interactive-callback": () => void };

const turnstileScript = () => document.head.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SRC}"]`);

describe("serveCaptcha", () => {
  let listener: (e: unknown) => void;
  const port = { postMessage: vi.fn() };
  const render = vi.fn();
  const ask = (origin: string, data: unknown = captchaRequest("fr")) => listener({ data, origin, ports: [port] });
  const serve = (key?: string) => {
    const add = vi.spyOn(window, "addEventListener");
    serveCaptcha(window, key, document.createElement("div"));
    listener = add.mock.calls.find(c => c[0] === "message")![1] as (e: unknown) => void;
    window.removeEventListener("message", listener);
    add.mockRestore();
  };

  beforeEach(() => { (window as unknown as { turnstile: unknown }).turnstile = { render }; });
  afterEach(() => {
    vi.clearAllMocks();
    turnstileScript()?.remove();
    delete (window as unknown as { turnstile?: unknown }).turnstile;
  });

  it("runs one check in the app's language and hands the token back", async () => {
    serve("key");
    ask("capacitor://localhost");
    ask("capacitor://localhost");
    expect(document.head.querySelectorAll("script")).toHaveLength(1);
    turnstileScript()!.onload!(new Event("load"));
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    const opts = render.mock.calls[0]![1] as Opts;
    expect(opts).toMatchObject({ sitekey: "key", language: "fr" });
    opts["before-interactive-callback"]();
    opts.callback("tok");
    expect(port.postMessage.mock.calls.map(c => c[0])).toEqual([{ type: "interactive" }, { type: "token", token: "tok" }]);
  });

  it("ignores another site framing it, and messages that aren't ours", () => {
    serve("key");
    ask("https://evil.example");
    ask(window.location.origin, { type: "other" });
    expect(turnstileScript()).toBeNull();
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it("says so when it has no key or the script is blocked", async () => {
    serve();
    ask("https://localhost");
    expect(port.postMessage).toHaveBeenCalledWith({ type: "error", code: "no_site_key" });
    serve("key");
    ask("https://localhost");
    turnstileScript()!.onerror!(new Event("error"));
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ type: "error", code: "script_blocked" }));
  });

  it("accepts our own site, the two shells and the admin panel only", () => {
    const self = "https://run.camboulive.solutions";
    for (const o of [self, "https://localhost", "capacitor://localhost", "https://admin.run.camboulive.solutions"]) expect(isAllowedParent(o, self)).toBe(true);
    for (const o of ["null", "http://localhost", "https://run.camboulive.solutions.evil.example"]) expect(isAllowedParent(o, self)).toBe(false);
  });
});

describe("serving captcha.html", () => {
  const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");

  it.each([["site.tf", "/captcha.html"], ["previews.tf", "/pr/*/captcha.html"]])(
    "%s leaves the framing headers off it", (file, path) => {
      const block = read("infra", file).split("ordered_cache_behavior {").find(b => b.includes(`"${path}"`))?.split("\n  }")[0];
      expect(block).toBeDefined();
      expect(block).not.toContain("response_headers_policy_id");
    });

  it("keeps Cloudflare's script off the page with the password", () => {
    expect(read("index.html")).toContain("script-src 'self';");
    expect(read("index.html")).toContain("frame-src 'self' https://run.camboulive.solutions;");
  });
});
