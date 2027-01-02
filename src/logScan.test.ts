import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// scripts/log-scan.sql labels paths only from fixed lists (its summary is public);
// a function or table missing from a list would be reported as 'other'.
const root = process.cwd();
const sql = readFileSync(join(root, "scripts", "log-scan.sql"), "utf8");
const lists = [...sql.matchAll(/has\(\[([^\]]*)\]/g)].map(
  (m) => new Set([...m[1]!.matchAll(/'([a-z0-9_-]+)'/g)].map((q) => q[1]!)),
);

const functions = readdirSync(join(root, "supabase", "functions"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
  .map((d) => d.name);

const tables = new Set<string>();
for (const f of readdirSync(join(root, "supabase", "migrations"))) {
  const text = readFileSync(join(root, "supabase", "migrations", f), "utf8");
  for (const m of text.matchAll(/create table (?:if not exists )?(?:public\.)?"?([a-z_]+)"?/gi)) {
    tables.add(m[1]!.toLowerCase());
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
    expect(functionLists.length).toBe(2);
    expect(gateway.length).toBe(1);
  });

  it("names every edge function in every function list", () => {
    for (const l of functionLists) expect(missingFrom(functions, l)).toEqual([]);
  });

  it("names every table in the gateway list", () => {
    expect(missingFrom(tables, gateway[0]!)).toEqual([]);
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

// A signup that never confirms is not a user_signedup, so the burst rule needs each action.
describe("log-scan auth bursts", () => {
  it.each(["user_signedup", "user_confirmation_requested", "user_repeated_signup", "user_recovery_requested"])(
    "counts %s",
    (action) => {
      expect(readFileSync(join(root, "scripts", "log-scan-health.sql"), "utf8")).toContain(`'${action}'`);
    },
  );
});

// log-scan-errors.sql reaches the public summary too: fixed labels and counts only.
describe("log-scan error query", () => {
  const errors = readFileSync(join(root, "scripts", "log-scan-errors.sql"), "utf8");

  it("selects only the summary's columns, never a message", () => {
    const select = errors.replace(/--.*$/gm, "").split(/\bfrom logs\b/)[0];
    expect(select).toMatch(/as src\b[\s\S]*as code\b[\s\S]*as what\b[\s\S]*as n\b/);
    expect(select).not.toMatch(/,\s*event_message\s*(,|as|$)/);
  });
});

// The logs API refuses heavy queries with "Backend error! Retry your query."; length and reads
// of `logs` are our proxies for heavy (docs/monitoring.md). Spaces count as %20, the unit its figures use.
describe("log-scan query weight", () => {
  const files = readdirSync(join(root, "scripts")).filter((f) => /^log-scan.*\.sql$/.test(f));
  const query = (f: string) =>
    readFileSync(join(root, "scripts", f), "utf8")
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n")
      .replace(/[ \n]+/g, " ");
  const encoded = (f: string) =>
    encodeURIComponent(query(f)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).length;

  it("runs every query file", () => {
    const loop = readFileSync(join(root, "scripts", "log-scan.sh"), "utf8").match(/for q in ([^;]+);/)?.[1] ?? "";
    expect(loop.split(" ").map((q) => `${q}.sql`).sort()).toEqual([...files].sort());
  });

  it.each(files)("%s stays under the logs API's limit", (f) => {
    expect(encoded(f)).toBeGreaterThan(500);
    expect(encoded(f)).toBeLessThan(6_500);
  });

  it.each(files)("%s reads logs at most four times", (f) => {
    const reads = query(f).match(/\b(?:from|join)\s+logs\b/gi)?.length ?? 0;
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(4);
  });
});
