import { describe, it, expect, vi, beforeEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const rpc = vi.fn();

async function load(platform = "web") {
  vi.resetModules();
  vi.doMock("../supabase", () => ({ supabase: { rpc } }));
  vi.doMock("../native", () => ({ platform }));
  return await import("./signupSource");
}

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ error: null });
});

describe("sign-up source counter", () => {
  it("sends an answer and a platform, nothing that names the runner", async () => {
    const { countSignupSource } = await load("ios");
    countSignupSource("shared_run");
    expect(rpc.mock.calls).toEqual([["signup_source_count", { p_source: "shared_run", p_platform: "ios" }]]);
  });

  it("counts a skipped question as unanswered, and a browser as web", async () => {
    const { countSignupSource } = await load("web");
    countSignupSource(null);
    expect(rpc.mock.calls[0][1]).toEqual({ p_source: "unanswered", p_platform: "web" });
  });

  it("never throws or rejects into onboarding when the count fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { countSignupSource } = await load();
    rpc.mockResolvedValueOnce({ error: { message: "denied" } });
    countSignupSource("friend");
    rpc.mockRejectedValueOnce(new Error("offline"));
    countSignupSource("friend");
    rpc.mockImplementationOnce(() => { throw new Error("no client"); });
    expect(() => countSignupSource("friend")).not.toThrow();
    await Promise.resolve(); await Promise.resolve();
    expect(warn).toHaveBeenCalledWith("signup_source_count failed", "denied");
    warn.mockRestore();
  });

  it("offers exactly the answers the table accepts, each with copy in every language", async () => {
    const { SIGNUP_SOURCES } = await load();
    const dir = join(process.cwd(), "supabase", "migrations");
    const sql = readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith("_signup_source_counts.sql"))!), "utf8");
    const allowed = [...sql.match(/check \(source in\s*\(([^)]*)\)/)![1].matchAll(/'(\w+)'/g)].map(m => m[1]);
    expect([...SIGNUP_SOURCES, "unanswered"].sort()).toEqual(allowed.sort());
    for (const lang of ["en", "fr", "es"]) {
      const copy = JSON.parse(readFileSync(join(process.cwd(), "src", "i18n", "locales", lang, "onboarding.json"), "utf8"));
      expect(Object.keys(copy.source.options).sort()).toEqual([...SIGNUP_SOURCES].sort());
    }
  });
});
