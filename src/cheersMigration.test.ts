import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Cheers cross from strangers to a runner through one counter on the ledger (docs/cheers.md). These pin its privilege
// surface across every migration, so a later one can't widen it quietly. The behaviour is checked on a scratch Postgres.
const DIR = join(process.cwd(), "supabase", "migrations");
const strip = (sql: string) => sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const files = readdirSync(DIR).filter(n => n.endsWith(".sql")).sort();
const all = files.map(f => strip(readFileSync(join(DIR, f), "utf8"))).join("\n");
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const statements = all.split(";").map(norm);
const on = (table: string) => statements.filter(s => new RegExp(`\\bon (?:table )?(?:public\\.)?${table}\\b`).test(s));
const own = strip(readFileSync(join(DIR, files.find(f => f.endsWith("_cheers.sql"))!), "utf8"));
const fn = (name: string, sql = all) => sql.match(new RegExp(`function public\\.${name}\\([^)]*\\)\\s+returns [\\s\\S]*?\\$\\$;`, "g"))?.at(-1) ?? "";

describe("cheers schema", () => {
  it("adds accepts_cheers to both tables, defaulting to false", () => {
    for (const t of ["live_runs", "live_broadcasts"]) {
      const alter = statements.find(s => s.startsWith(`alter table public.${t}`) && s.includes("accepts_cheers"));
      expect(alter, t).toContain("accepts_cheers boolean not null default false");
    }
  });

  it("keeps the count bounded in the table itself", () => {
    expect(norm(own)).toContain("cheers integer not null default 0 check (cheers between 0 and 500)");
  });

  it("has the ledger trigger OR accepts_cheers in, like shared_public", () => {
    const record = norm(fn("live_broadcasts_record"));
    expect(record).toContain("coalesce(new.accepts_cheers, false)");
    expect(record).toContain("accepts_cheers = public.live_broadcasts.accepts_cheers or excluded.accepts_cheers");
    expect(record).toContain("security definer");
    expect(record).toContain("set search_path = ''");
  });
});

describe("the runner's read of their own count", () => {
  it("grants select on exactly two columns, none of them user_id", () => {
    const grants = on("live_broadcasts").filter(s => /^(grant|revoke)/.test(s));
    expect(grants).toContain("revoke all on public.live_broadcasts from anon, authenticated");
    const toClient = grants.filter(s => /^grant/.test(s) && /\b(authenticated|anon)\b/.test(s));
    expect(toClient).toEqual(["grant select (started_at, cheers) on public.live_broadcasts to authenticated"]);
  });

  it("has one own-rows policy on the ledger, with auth.uid() in a subquery", () => {
    const policies = statements.filter(s => /^(create|alter) policy/.test(s) && /\bon public\.live_broadcasts\b/.test(s));
    expect(policies).toHaveLength(1);
    expect(policies[0]).toContain("for select to authenticated");
    expect(policies[0]).toContain("using ((select auth.uid()) = user_id)");
  });

  it("never opens the viewer table", () => {
    expect(on("live_broadcast_viewers").filter(s => /^grant/.test(s) && /authenticated|anon/.test(s))).toEqual([]);
  });
});

describe("live_cheer", () => {
  const body = norm(fn("live_cheer"));
  it("is an invoker with an empty search_path, callable by the service role alone", () => {
    expect(body).toContain("security invoker");
    expect(body).toContain("set search_path = ''");
    expect(statements).toContain("revoke execute on function public.live_cheer(text, integer) from public, anon, authenticated");
    expect(statements).toContain("grant execute on function public.live_cheer(text, integer) to service_role");
  });
  it("resolves the token through the ledger and caps in one statement", () => {
    expect(body).toContain("t.revoked_at is null and t.user_id is not null");
    expect(body).toContain("set cheers = least(lb.cheers + p_n, 500)");
    expect(body).toContain("lb.started_at > now() - interval '24 hours'");
    expect(body).toContain("r.updated_at > now() - interval '6 hours'");
  });
  it("references every relation fully qualified", () => {
    expect(body.match(/\b(from|join|update) (?!public\.|target\b|owner\b|o\b|lateral\b)\w+/g) ?? []).toEqual([]);
  });
});

describe("admin_metrics", () => {
  it("reports the five cheer keys under 'live', aggregates only", () => {
    const metrics = fn("admin_metrics");
    for (const k of ["cheered_7d", "cheered_prev7d", "cheers_7d", "cheers_prev7d", "cheers_total"]) expect(metrics).toContain(`'${k}'`);
    expect(metrics).toContain("lb.cheers");
  });
});
