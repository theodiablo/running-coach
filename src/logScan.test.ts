import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// scripts/log-scan.sql labels paths only from fixed lists (its summary is public);
// a function or table missing from a list would be reported as 'other'.
const root = process.cwd();
const sql = readFileSync(join(root, "scripts", "log-scan.sql"), "utf8");
const lists = [...sql.matchAll(/has\(\[([^\]]*)\]/g)].map(
  (m) => new Set([...m[1].matchAll(/'([a-z0-9_-]+)'/g)].map((q) => q[1])),
);

const functions = readdirSync(join(root, "supabase", "functions"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
  .map((d) => d.name);

const tables = new Set<string>();
for (const f of readdirSync(join(root, "supabase", "migrations"))) {
  const text = readFileSync(join(root, "supabase", "migrations", f), "utf8");
  for (const m of text.matchAll(/create table (?:if not exists )?(?:public\.)?"?([a-z_]+)"?/gi)) {
    tables.add(m[1].toLowerCase());
  }
}

const missingFrom = (names: Iterable<string>, list: Set<string>) =>
  [...names].filter((n) => !list.has(n));

describe("log-scan route labels", () => {
  const functionLists = lists.filter((l) => l.has("coach-agent"));
  const gateway = lists.filter((l) => l.has("app_state"));

  it("finds the lists, functions and tables at all", () => {
    expect(functions.length).toBeGreaterThan(0);
    expect(tables.size).toBeGreaterThan(0);
    expect(functionLists.length).toBe(3);
    expect(gateway.length).toBe(1);
  });

  it("names every edge function in every function list", () => {
    for (const l of functionLists) expect(missingFrom(functions, l)).toEqual([]);
  });

  it("names every table in the gateway list", () => {
    expect(missingFrom(tables, gateway[0])).toEqual([]);
  });
});

// The scan's accepted lint-0029 findings are exactly the client-callable definers
// migrationConventions.test.ts allows; drift reads as a new security finding every day.
describe("log-scan accepted lints", () => {
  const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");
  const accepted = new Set(
    [...read("scripts", "log-scan.sh").matchAll(/authenticated_security_definer_function_executable:public\.(\w+)\(/g)]
      .map((m) => m[1]),
  );
  const allowed = new Set(
    [...(read("src", "migrationConventions.test.ts").match(/CLIENT_CALLABLE_DEFINERS = new Set\(\[([^\]]*)\]/)?.[1] ?? "")
      .matchAll(/"(\w+)"/g)].map((m) => m[1]),
  );

  it("matches the client-callable security definer functions", () => {
    expect(allowed.size).toBeGreaterThan(0);
    expect([...accepted].sort()).toEqual([...allowed].sort());
  });
});

// log-scan.sh strips spaces after commas and inside parens to keep the GET URL short.
describe("log-scan query size", () => {
  const flat = sql.split("\n").filter((l) => !/^\s*--/.test(l)).join(" ").replace(/\s+/g, " ");
  const compact = flat.replace(/, /g, ",").replace(/\( /g, "(").replace(/ \)/g, ")");

  it("holds no string literal the compaction would change", () => {
    const literals = [...flat.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    expect(literals.length).toBeGreaterThan(0);
    expect(literals.filter((l) => /, |\( | \)/.test(l))).toEqual([]);
  });

  it("stays well under the URL size the logs API refused", () => {
    expect(encodeURIComponent(compact).length).toBeLessThan(9500);
  });
});
