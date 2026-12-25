import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));
import { GROUP_TOKEN_RE } from "./raceGroup";

// The race group is a second cross-user read of runner data (docs/race-group.md). These pin its
// privilege surface across every migration, so a later one can't widen it quietly.
const DIR = join(process.cwd(), "supabase", "migrations");
const strip = (sql: string) => sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const all = readdirSync(DIR).filter(n => n.endsWith(".sql")).sort()
  .map(f => strip(readFileSync(join(DIR, f), "utf8"))).join("\n");
const statements = all.split(";").map(s => s.replace(/\s+/g, " ").trim().toLowerCase());
const on = (table: string) => statements.filter(s => new RegExp(`\\bon (?:table )?(?:public\\.)?${table}\\b`).test(s));
const fn = (name: string) => all.match(new RegExp(`function public\\.${name}\\([^)]*\\)\\s+returns [\\s\\S]*?\\$\\$;`, "g"))?.at(-1) ?? "";
const table = statements.find(s => s.startsWith("create table if not exists public.race_group_members")) ?? "";

describe("race group privileges", () => {
  it("has one owner-only policy on members and none elsewhere", () => {
    const policies = statements.filter(s => /^(create|alter) policy/.test(s) && /race_group/.test(s));
    expect(policies).toHaveLength(1);
    expect(policies[0]).toContain("on public.race_group_members for all to authenticated");
    expect(policies[0]).toContain("using ((select auth.uid()) = user_id)");
    expect(policies[0]).toContain("with check ((select auth.uid()) = user_id)");
  });

  it("states member grants both ways, with no select on group_id or invited_by", () => {
    const grants = on("race_group_members").filter(s => /^(grant|revoke)/.test(s));
    expect(grants).toEqual([
      "revoke all on public.race_group_members from anon, authenticated",
      "grant select (user_id, edition_id, goal_sec, invite_token, joined_at, seen_at) on public.race_group_members to authenticated",
      "grant update (goal_sec, seen_at) on public.race_group_members to authenticated",
      "grant delete on public.race_group_members to authenticated",
    ]);
    expect(grants.join(" ")).not.toMatch(/\b(group_id|invited_by)\b/);
    expect(grants.some(s => /^grant insert/.test(s))).toBe(false);
  });

  it("keeps the other two tables closed to every client role", () => {
    for (const t of ["race_groups", "race_group_opens"]) {
      expect(on(t).filter(s => /^(grant|revoke)/.test(s))).toEqual([`revoke all on public.${t} from anon, authenticated`]);
      expect(statements).toContain(`alter table public.${t} enable row level security`);
    }
    expect(statements).toContain("alter table public.race_group_members enable row level security");
  });

  it("cascades every foreign key and nulls invited_by when the inviter goes", () => {
    expect(table).toMatch(/user_id uuid not null references auth\.users\(id\) on delete cascade/);
    expect(table).toMatch(/foreign key \(group_id, edition_id\) references public\.race_groups \(id, edition_id\) on delete cascade/);
    expect(table).toMatch(/foreign key \(group_id, invited_by\) references public\.race_group_members \(group_id, user_id\) on delete set null \(invited_by\)/);
    expect(statements.find(s => s.startsWith("create table if not exists public.race_groups"))).toMatch(
      /edition_id text not null references public\.race_editions\(id\) on delete cascade/);
  });

  it("pins the token check to GROUP_TOKEN_RE, in the column and in both definers", () => {
    expect(GROUP_TOKEN_RE.source).toBe("^[0-9a-f]{32}$");
    expect(table).toContain("invite_token text unique check (invite_token ~ '^[0-9a-f]{32}$')");
    for (const name of ["race_group_join", "race_group_preview"]) expect(fn(name)).toContain("'^[0-9a-f]{32}$'");
  });

  it("makes seen_at touch-only with an invoker trigger", () => {
    const f = fn("race_group_members_seen_now");
    expect(f).toMatch(/security invoker/);
    expect(f).toMatch(/new\.seen_at := pg_catalog\.now\(\)/);
    expect(statements.find(s => s.startsWith("create trigger race_group_members_seen_now")))
      .toMatch(/before update of seen_at on public\.race_group_members for each row/);
  });

  it("opens the three client doors to authenticated only, and the preview to service_role only", () => {
    for (const sig of ["race_group(text)", "race_group_link(text, integer, boolean)", "race_group_join(text, integer, boolean)"]) {
      expect(statements).toContain(`revoke all on function public.${sig} from public, anon`);
      expect(statements).toContain(`grant execute on function public.${sig} to authenticated`);
    }
    expect(statements).toContain("revoke all on function public.race_group_preview(text, boolean) from public, anon, authenticated");
    expect(statements).toContain("grant execute on function public.race_group_preview(text, boolean) to service_role");
    expect(statements.filter(s => /^grant execute on function public\.race_group_(preview|purge)/.test(s))).toHaveLength(1);
    expect(statements).toContain("revoke all on function public.race_group_purge() from public, anon, authenticated");
  });

  it("returns no ids from the members' read, and a single closed shape", () => {
    const f = fn("race_group");
    expect(f).toContain("jsonb_build_object('in', false)");
    const built = [...f.matchAll(/jsonb_build_object\(([^;]*?)\)/g)].map(m => m[1]).join(" ");
    expect(built).not.toMatch(/'(id|user_?id|group_?id|invited_by|joined_at|seen_at|created_at)'/i);
  });

  it("clears a runner from every group when their public name is cleared", () => {
    const f = fn("profiles_name_withdrawn");
    expect(f).toMatch(/delete from public\.race_group_members where user_id = new\.id/);
    expect(f).toMatch(/security invoker/);
  });

  it("purges from both writing definers", () => {
    for (const name of ["race_group_link", "race_group_join"]) expect(fn(name)).toContain("perform public.race_group_purge()");
  });
});
