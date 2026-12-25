import { describe, it, expect, vi, beforeEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const rpc = vi.fn();

async function load() {
  vi.resetModules();
  vi.doMock("../supabase", () => ({ supabase: { rpc } }));
  return await import("./signupSource");
}

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ error: null });
});

describe("sign-up source counter", () => {
  it("sends the answer and nothing else: no id, no platform, no time", async () => {
    const { countSignupSource } = await load();
    countSignupSource("shared_run");
    expect(rpc.mock.calls).toEqual([["signup_source_count", { p_source: "shared_run" }]]);
  });

  it("counts a skipped question as unanswered", async () => {
    const { countSignupSource } = await load();
    countSignupSource(null);
    expect(rpc.mock.calls[0]![1]).toEqual({ p_source: "unanswered" });
  });

  it("keeps a total per month, never per day", async () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const sql = readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith("_signup_source_counts.sql"))!), "utf8");
    const table = sql.match(/create table public\.signup_source_counts \(([\s\S]*?)\n\);/)![1];
    expect(table).toMatch(/unique \(month, source\)/);
    expect(table).toMatch(/check \(extract\(day from month\) = 1\)/);
    expect(table).not.toMatch(/\bday\s+date|timestamp|platform/);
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
    const allowed = [...sql.match(/check \(source in\s*\(([^)]*)\)/)![1]!.matchAll(/'(\w+)'/g)].map(m => m[1]);
    expect([...SIGNUP_SOURCES, "unanswered"].sort()).toEqual(allowed.sort());
    for (const lang of ["en", "fr", "es"]) {
      const copy = JSON.parse(readFileSync(join(process.cwd(), "src", "i18n", "locales", lang, "onboarding.json"), "utf8"));
      expect(Object.keys(copy.source.options).sort()).toEqual([...SIGNUP_SOURCES].sort());
    }
  });
});
