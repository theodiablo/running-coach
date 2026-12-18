import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error Shared Deno/Vitest ESM has no TypeScript declaration file.
import * as shared from "../supabase/functions/_shared/liveCheer.mjs";

const c = shared as {
  CHEERS_MAX: number; CHEERS_PER_REQUEST: number; CHEER_MAX_BODY: number; CHEER_RATE_DEFAULT: number;
  parseCheerBody: (t: unknown) => { token: string; n: number } | null;
  rateMax: (raw: unknown, fallback?: number) => number;
  cheerStatus: (e: { code?: string } | null) => number;
};

describe("parseCheerBody", () => {
  it("accepts { t: string, n: 1..5 }", () => {
    expect(c.parseCheerBody('{"t":"abc","n":1}')).toEqual({ token: "abc", n: 1 });
    expect(c.parseCheerBody('{"t":"abc","n":5}')).toEqual({ token: "abc", n: 5 });
  });
  it("refuses every other shape", () => {
    for (const bad of ['{"t":"abc","n":0}', '{"t":"abc","n":6}', '{"t":"abc","n":1.5}', '{"t":"abc","n":"2"}', '{"t":1,"n":1}',
      '{"n":1}', '{"t":"abc"}', "[]", "null", "7", "not json", "", '{"t":"abc","n":-1}']) {
      expect(c.parseCheerBody(bad), bad).toBeNull();
    }
    expect(c.parseCheerBody(undefined)).toBeNull();
  });
  it("refuses a body over the cap", () => {
    const long = JSON.stringify({ t: "a".repeat(c.CHEER_MAX_BODY), n: 1 });
    expect(c.parseCheerBody(long)).toBeNull();
  });
});

describe("rateMax", () => {
  it("is the default unless the env is a positive whole number", () => {
    for (const bad of [undefined, "", "0", "-3", "1.5", "abc", "NaN", "1e3", "99999999999999999999"]) expect(c.rateMax(bad)).toBe(c.CHEER_RATE_DEFAULT);
    expect(c.rateMax("40")).toBe(40);
    expect(c.rateMax(" 7 ")).toBe(7);
  });
});

describe("cheerStatus", () => {
  it("is 202 on success, 503 for a missing RPC and 500 for anything else", () => {
    expect(c.cheerStatus(null)).toBe(202);
    expect(c.cheerStatus({ code: "PGRST202" })).toBe(503);
    expect(c.cheerStatus({ code: "XX000" })).toBe(500);
  });
});

describe("the cap", () => {
  it("is the migration's own number", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const file = readdirSync(dir).find(f => f.endsWith("_cheers.sql"))!;
    const sql = readFileSync(join(dir, file), "utf8");
    expect(sql).toContain(`check (cheers between 0 and ${c.CHEERS_MAX})`);
    expect(sql).toContain(`least(lb.cheers + p_n, ${c.CHEERS_MAX})`);
    expect(sql).toContain(`p_n between 1 and ${c.CHEERS_PER_REQUEST}`);
  });
});
