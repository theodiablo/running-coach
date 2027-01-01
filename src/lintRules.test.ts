import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { RuleTester } from "oxlint/plugins-dev";
import { afterAll, describe, expect, it } from "vitest";
import local from "../lint-rules/local.js";
import seams from "../lint-rules/seams.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });
const rule = (name: string) => local.rules[name]!;

tester.run("max-comment-lines", rule("max-comment-lines"), {
  valid: [
    { code: "// one\n// two\n// three\n// four\nconst a = 1;", options: [{ max: 4 }] },
    { code: "// one\n// two\n\n// three\n// four\n// five\nconst a = 1;", options: [{ max: 4 }] },
    { code: "const a = 1; // trailing\nconst b = 2; // trailing\nconst c = 3; // trailing\n", options: [{ max: 2 }] },
    { code: "// eslint-disable-next-line no-alert -- reason\n// one\nconst a = 1;", options: [{ max: 1 }] },
    { code: "// oxlint-disable-next-line no-alert -- reason\n// one\nconst a = 1;", options: [{ max: 1 }] },
  ],
  invalid: [
    { code: "// 1\n// 2\n// 3\n// 4\n// 5\nconst a = 1;", options: [{ max: 4 }], errors: [{ messageId: "tooLong" }] },
    { code: "/*\n * 1\n * 2\n */\nconst a = 1;", options: [{ max: 3 }], errors: [{ messageId: "tooLong" }] },
    { code: "const a = <div>{/* 1\n 2\n 3\n 4\n 5 */}</div>;", options: [{ max: 4 }], errors: [{ messageId: "tooLong" }] },
  ],
});

tester.run("build-plan-style", rule("build-plan-style"), {
  valid: ['buildPlan(d, g, s, k, e, { recentRuns, style: settings.planStyle });'],
  invalid: [
    { code: "buildPlan(d, g, s, k, e, { recentRuns });", errors: [{ messageId: "missing" }] },
    { code: "buildPlan(d, g, s, k, e, opts);", errors: [{ messageId: "missing" }] },
    { code: "buildPlan(d, g, s, k, e);", errors: [{ messageId: "missing" }] },
  ],
});

tester.run("supabase-check-error", rule("supabase-check-error"), {
  valid: [
    'async function f() { const { data, error } = await admin.from("t").select("id"); }',
    "async function f() { const { data } = await userClient.auth.getUser(); }",
    "async function f() { const { data } = await fetchJson(); }",
  ],
  invalid: [
    { code: 'async function f() { const { data } = await admin.from("t").select("id").maybeSingle(); }', errors: [{ messageId: "unchecked" }] },
    { code: 'async function f() { const { data: n } = await admin.rpc("bump", {}); }', errors: [{ messageId: "unchecked" }] },
  ],
});

tester.run("dynamic-import-catch", rule("dynamic-import-catch"), {
  valid: [
    'import("./x").catch(() => {});',
    'import("./x").then(m => m.go(), () => null);',
    'const Lazy = lazy(() => import("./x"));',
    'async function f() { const m = await import("./x"); }',
    'const p = import("./x").then(m => m.a);',
  ],
  invalid: [
    { code: 'import("./x");', errors: [{ messageId: "uncaught" }] },
    { code: 'void import("./x").then(m => m.warm());', errors: [{ messageId: "uncaught" }] },
  ],
});

tester.run("modal-dismissable", rule("modal-dismissable"), {
  valid: ["function S() { useDismissable(true, close); return <ModalOverlay>x</ModalOverlay>; }"],
  invalid: [{ code: "function S() { return <ModalOverlay>x</ModalOverlay>; }", errors: [{ messageId: "missing" }] }],
});

tester.run("no-parse-or-zero-in-onchange", rule("no-parse-or-zero-in-onchange"), {
  valid: [
    '<input onChange={e => setV(e.target.value === "" ? "" : parseInt(e.target.value) || 0)}/>',
    "const km = parseFloat(v) || 0;",
  ],
  invalid: [{ code: "<input onChange={e => setV(parseFloat(e.target.value) || 0)}/>", errors: [{ messageId: "coalesce" }] }],
});

tester.run("no-summed-haversine", rule("no-summed-haversine"), {
  valid: ["const d = haversineM(a, b);", "if (haversineM(a, b) < 5) skip();"],
  invalid: [
    { code: "total += haversineM(a, b);", errors: [{ messageId: "summed" }] },
    { code: "const km = acc + haversineM(a, b) / 1000;", errors: [{ messageId: "summed" }] },
  ],
});

tester.run("hr-samples-through-trace", rule("hr-samples-through-trace"), {
  valid: [
    "const s = readRunTrace(route, run.startedAt).hrSamples;",
    "route.stats.hrSamples = compact(samples);",
    "const s = buf.hrSamples;",
  ],
  invalid: [
    { code: "const s = route.stats.hrSamples;", errors: [{ messageId: "raw" }] },
    { code: "const s = expandHrSamples(route?.stats?.hrSamples as HrSample[] | undefined);", errors: [{ messageId: "raw" }] },
  ],
});

tester.run("no-arbitrary-design-values", rule("no-arbitrary-design-values"), {
  valid: [
    'const a = <p className="text-2xs text-fg-muted bg-surface" />;',
    'const a = <p className="shadow-[0_0_24px_rgba(249,115,22,0.55)] w-[34px]" />;',
    'const a = "see [#123] in the log";',
  ],
  invalid: [
    { code: 'const a = <p className="text-[11px] font-bold" />;', errors: [{ messageId: "size" }] },
    { code: 'const a = <p className="md:text-[32px]" />;', errors: [{ messageId: "size" }] },
    { code: 'const a = { row: "border-[#f9731640] bg-slate-800" };', errors: [{ messageId: "colour" }] },
    { code: 'const a = `px-2 ${on ? "x" : "y"} hover:bg-[rgb(1,2,3)]`;', errors: [{ messageId: "colour" }] },
    { code: 'const a = <p className="!text-[11px] hover:!bg-[#fff]" />;', errors: [{ messageId: "size" }, { messageId: "colour" }] },
    { code: 'const a = <p className="text-[length:12px] bg-[color:#fff]" />;', errors: [{ messageId: "size" }, { messageId: "colour" }] },
    { code: 'const a = <p className="bg-[rgba(1, 2, 3, 0.5)]" />;', errors: [{ messageId: "colour" }] },
  ],
});

tester.run("no-raw-palette", rule("no-raw-palette"), {
  valid: [
    'const a = <p className="bg-surface text-fg-muted border-accent/25 hover:bg-ok-strong bg-white/20" />;',
    'const a = "the slate-900 page";',
    'const a = "/img/bg-red-500.png";',
  ],
  invalid: [
    { code: 'const a = <p className="p-2 bg-slate-800" />;', errors: [{ messageId: "raw" }] },
    { code: 'const a = <p className="hover:!text-sky-200 border-t-red-500/40" />;', errors: [{ messageId: "raw" }, { messageId: "raw" }] },
    { code: 'const a = { row: "accent-orange-500 bg-amber-900/[0.4]" };', errors: [{ messageId: "raw" }, { messageId: "raw" }] },
    { code: 'const a = `px-2 ${on ? "x" : "y"} text-orange-50`;', errors: [{ messageId: "raw" }] },
    { code: 'const a = <p className="text-slate-950! shadow-slate-950/50" />;', errors: [{ messageId: "raw" }, { messageId: "raw" }] },
  ],
});

const PALETTES = [...readFileSync("node_modules/tailwindcss/theme.css", "utf8").matchAll(/--color-([a-z]+)-500:/g)].map(m => m[1]!);
it("reads the installed Tailwind palettes", () => { expect(PALETTES.length).toBeGreaterThan(20); });
tester.run("no-raw-palette, every installed palette", rule("no-raw-palette"), {
  valid: [],
  invalid: PALETTES.map(p => ({ code: `const a = <p className="bg-${p}-500" />;`, errors: [{ messageId: "raw" }] })),
});

tester.run("seams/no-iso-date-slice", seams.rules["no-iso-date-slice"]!, {
  valid: ["const d = ymd(new Date());", "const s = d.toISOString();", "const p = s.slice(0, 10);"],
  invalid: [
    { code: "const d = new Date().toISOString().slice(0, 10);", errors: [{ messageId: "seam" }] },
    { code: 'const d = x.toISOString().split("T")[0];', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/css-only-animations", seams.rules["css-only-animations"]!, {
  valid: ['import x from "./motionHelpers";', 'import x from "motion-ish";'],
  invalid: [
    { code: 'import { motion } from "motion/react";', errors: [{ messageId: "seam" }] },
    { code: 'import { a } from "@react-spring/web";', errors: [{ messageId: "seam" }] },
    { code: 'const m = await import("framer-motion");', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/gps-through-geo-source", seams.rules["gps-through-geo-source"]!, {
  valid: ["const g = geoSource.watch();", "const l = navigator.language;"],
  invalid: [
    { code: "navigator.geolocation.clearWatch(1);", errors: [{ messageId: "seam" }] },
    { code: "const { geolocation } = navigator;", errors: [{ messageId: "seam" }] },
    { code: 'const { "geolocation": g } = navigator;', errors: [{ messageId: "seam" }] },
    { code: "let g; ({ geolocation: g } = navigator);", errors: [{ messageId: "seam" }] },
    { code: 'navigator["geolocation"].clearWatch(1);', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/best-efforts-through-helpers", seams.rules["best-efforts-through-helpers"]!, {
  valid: ["const e = effortsFor(run);", "const b = run[key];"],
  invalid: [
    { code: "const e = run.bestEfforts;", errors: [{ messageId: "seam" }] },
    { code: 'const e = run["bestEfforts"];', errors: [{ messageId: "seam" }] },
    { code: "class C { #bestEfforts = 1; get() { return this.#bestEfforts; } }", errors: [{ messageId: "seam" }] },
  ],
});

describe("translated copy has no em dash", () => {
  const files = [
    ...["fr", "es"].flatMap((l) => readdirSync(`src/i18n/locales/${l}`).filter((f) => f.endsWith(".json")).map((f) => `src/i18n/locales/${l}/${f}`)),
    "src/marketing/marketing.fr.json",
    "src/marketing/marketing.es.json",
  ];
  const strings = (v: unknown, path: string): [string, string][] =>
    typeof v === "string" ? [[path, v]]
      : v && typeof v === "object" ? Object.entries(v).flatMap(([k, c]) => strings(c, path ? `${path}.${k}` : k))
        : [];
  it.each(files)("%s", (file) => {
    // An English typographic habit: use a comma, colon, parentheses or a new sentence.
    const dashed = strings(JSON.parse(readFileSync(file, "utf8")), "").filter(([, v]) => v.includes("\u2014")).map(([k]) => k);
    expect(dashed).toEqual([]);
  });
});

tester.run("seams/lazy-through-surfaces", seams.rules["lazy-through-surfaces"]!, {
  valid: [
    'import { lazy } from "./myLazy"; const C = lazy(() => import("./C"));',
    'import { Suspense } from "react"; const s = Suspense;',
  ],
  invalid: [
    { code: 'import { lazy } from "react"; const C = lazy(() => import("./C"));', errors: [{ messageId: "seam" }] },
    { code: 'import { lazy as l } from "react"; const C = l(() => import("./C"));', errors: [{ messageId: "seam" }] },
    { code: 'import React from "react"; const C = React.lazy(() => import("./C"));', errors: [{ messageId: "seam" }] },
    { code: 'import * as R from "react"; const C = R.lazy(() => import("./C"));', errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/app-state-through-db", seams.rules["app-state-through-db"]!, {
  valid: ['supabase.from("profiles").select("id");', 'supabase.from(table).select("id");'],
  invalid: [
    { code: 'supabase.from("app_state").select("data");', errors: [{ messageId: "seam" }] },
    { code: "supabase.from(`app_state`).select(\"data\");", errors: [{ messageId: "seam" }] },
  ],
});

tester.run("seams/store-writes-through-writer", seams.rules["store-writes-through-writer"]!, {
  valid: ['store.set("rc_runs", runs);', 'db.get("rc_runs");', 'cache.set("a", 1);'],
  invalid: [
    { code: 'db.set("rc_runs", runs);', errors: [{ messageId: "seam" }] },
    { code: "const { set } = db; set(k, v);", errors: [{ messageId: "seam" }] },
  ],
});

tester.run("no-plugin-proxy-promise", rule("no-plugin-proxy-promise"), {
  valid: [
    'export const get = () => import("@capacitor/share").then(m => ({ plugin: m.Share }));',
    'import { registerPlugin } from "@capacitor/core"; const P = registerPlugin("P"); export async function f() { await P.x(); return { plugin: P }; }',
    'import { Capacitor } from "@capacitor/core"; export async function f() { return Capacitor.getPlatform(); }',
    'export const get = () => import("./local").then(m => m.Thing);',
    'import { registerPlugin } from "@capacitor/core"; const P = registerPlugin("P"); export function f() { return P; }',
  ],
  invalid: [
    { code: 'export const get = () => import("@capacitor/share").then(m => m.Share);', errors: [{ messageId: "proxy" }] },
    { code: 'export const get = () => import("@capacitor/share").then(m => { return m.Share; });', errors: [{ messageId: "proxy" }] },
    { code: 'export async function f() { const { Share } = await import("@capacitor/share"); return Share; }', errors: [{ messageId: "proxy" }] },
    { code: 'export async function f() { const m = await import("@capacitor/share"); return m.Share; }', errors: [{ messageId: "proxy" }] },
    { code: 'import { registerPlugin } from "@capacitor/core"; const P = registerPlugin("P"); export async function f() { return P; }', errors: [{ messageId: "proxy" }] },
    { code: 'import { registerPlugin } from "@capacitor/core"; let c; export async function f() { c ??= registerPlugin("P"); return c; }', errors: [{ messageId: "proxy" }] },
    { code: 'import { Browser } from "@capacitor/browser"; export const f = async () => Browser;', errors: [{ messageId: "proxy" }] },
    { code: 'import { registerPlugin } from "@capacitor/core"; export const f = () => Promise.resolve(registerPlugin("P"));', errors: [{ messageId: "proxy" }] },
  ],
});

tester.run("icon-button-label", rule("icon-button-label"), {
  valid: [
    'import { X } from "lucide-react"; const a = <button aria-label="Close"><X/></button>;',
    'import { X } from "lucide-react"; const a = <button><X/> Close</button>;',
    'import { X } from "lucide-react"; const a = <button><X/>{label}</button>;',
    'import { X } from "lucide-react"; const a = <button {...props}><X/></button>;',
    'import { X } from "./icons"; const a = <button><X/></button>;',
  ],
  invalid: [
    { code: 'import { X } from "lucide-react"; const a = <button onClick={f}><X size={4}/></button>;', errors: [{ messageId: "label" }] },
    { code: 'import { X, Y } from "lucide-react"; const a = <button>\n  <X/>\n  <Y/>\n</button>;', errors: [{ messageId: "label" }] },
    { code: 'import { X } from "lucide-react"; const a = <button>{" "}<X/></button>;', errors: [{ messageId: "label" }] },
    { code: 'import { X } from "lucide-react"; const a = <button aria-label=""><X/></button>;', errors: [{ messageId: "label" }] },
    { code: 'import { X } from "lucide-react"; const a = <Button variant="ghost"><X/></Button>;', errors: [{ messageId: "label" }] },
  ],
});

tester.run("no-raw-button", rule("no-raw-button"), {
  valid: [
    'const a = <Button onClick={f}>Save</Button>;',
    'const a = <ui.button>Save</ui.button>;',
    'const a = <input type="button" value="Save"/>;',
  ],
  invalid: [
    { code: 'const a = <button type="button" onClick={f}>Save</button>;', errors: [{ messageId: "raw" }] },
    { code: 'const a = <button/>;', errors: [{ messageId: "raw" }] },
  ],
});

describe(".oxlintrc.json seam rules", () => {
  const root = mkdtempSync(join(tmpdir(), "oxlint-seams-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const config = JSON.parse(readFileSync(".oxlintrc.json", "utf8"));
  config.jsPlugins = config.jsPlugins.map((p: string) => resolve(p));
  delete config.$schema;
  config.ignorePatterns = [...config.ignorePatterns, "node_modules"];
  writeFileSync(join(root, ".oxlintrc.json"), JSON.stringify(config));
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
  writeFileSync(join(root, "tsconfig.json"), JSON.stringify({
    compilerOptions: { strict: true, jsx: "react-jsx", module: "esnext", moduleResolution: "bundler", target: "es2022", noEmit: true, skipLibCheck: true },
    include: ["src"],
  }));

  const cases: [string, string][] = [];
  const probe = (file: string, code: string) => { cases.push([file, code]); return file; };
  let results: Map<string, string[]> | null = null;
  const lint = (file: string) => {
    if (!results) {
      for (const [f, code] of cases) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), code); }
      let out: string;
      try {
        out = execFileSync(resolve("node_modules/.bin/oxlint"), ["--type-aware", "-f", "json", "."], { cwd: root, encoding: "utf8" });
      } catch (e) {
        out = (e as { stdout: string }).stdout;
      }
      results = new Map();
      for (const d of JSON.parse(out).diagnostics as { filename: string; code: string }[]) {
        const rule = d.code.replace(/^([\w-]+)\((.+)\)$/, "$1/$2");
        results.set(d.filename, [...(results.get(d.filename) ?? []), rule]);
      }
    }
    return results.get(file) ?? [];
  };

  const expected: [string, string][] = [
    [probe("src/views/A.tsx", "navigator.geolocation.getCurrentPosition(() => {});"), "seams/gps-through-geo-source"],
    [probe("src/views/B.tsx", "L.tileLayer(url);"), "seams/tiles-through-cache"],
    [probe("src/views/C.tsx", 'import posthog from "posthog-js"; posthog.init();'), "seams/telemetry-sdk"],
    [probe("src/views/D.tsx", 'import { Geolocation } from "@capacitor/geolocation"; Geolocation.x();'), "seams/no-native-in-ui"],
    [probe("src/utils/e.ts", 'import { KeepAwake } from "@capacitor-community/keep-awake"; KeepAwake.x();'), "seams/keep-awake-hook"],
    [probe("src/utils/f.ts", 'import { motion } from "framer-motion"; motion();'), "seams/css-only-animations"],
    [probe("src/utils/g.ts", "export const g = (plan: { goalSec: number }) => plan.goalSec;"), "seams/goal-from-settings"],
    [probe("src/utils/h.ts", "export const e = (r: { bestEfforts: unknown }) => r.bestEfforts;"), "seams/best-efforts-through-helpers"],
    [probe("src/utils/j.ts", "export const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("src/utils/j.test.ts", "export const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("src/utils/k.js", "export const a = 1;"), "local/forbid-file"],
    [probe("src/utils/l.ts", "export const a = (l: number[]) => { const p = [] as number[]; for (const x of l) p.push(x); };\n// 1\n// 2\n// 3\n// 4\n// 5\n"), "local/max-comment-lines"],
    [probe("src/views/M.tsx", "export const M = () => <p className=\"text-[11px]\" />;"), "local/no-arbitrary-design-values"],
    [probe("src/views/Raw.tsx", "export const R = () => <p className=\"bg-slate-800\" />;"), "local/no-raw-palette"],
    [probe("supabase/functions/x/index.ts", 'import { serve } from "https://deno.land/std/http/server.ts"; serve();'), "seams/npm-specifiers"],
    [probe("src/views/N.tsx", "export function N({ a }: { a: number }) { useEffect(() => { go(a); }, []); return null; }\nimport { useEffect } from \"react\";\ndeclare function go(n: number): void;"), "react-hooks/exhaustive-deps"],
    [probe("src/views/O.tsx", "export const O = () => { alert(1); return null; };"), "eslint/no-alert"],
    [probe("src/views/W.tsx", "export const W = () => <p>{new Date().getFullYear()}</p>;"), "react/purity"],
    [probe("src/utils/plan2.ts", "declare function buildPlan(...a: unknown[]): void; buildPlan(1, 2, 3, 4, 5, {});"), "local/build-plan-style"],
    [probe("src/modals/Sheet.tsx", "declare const ModalOverlay: (p: { children: string }) => null; export const S = () => <ModalOverlay>x</ModalOverlay>;"), "local/modal-dismissable"],
    [probe("src/views/In.tsx", "declare const setV: (n: number) => void; export const I = () => <input onChange={e => setV(parseFloat(e.target.value) || 0)}/>;"), "local/no-parse-or-zero-in-onchange"],
    [probe("src/utils/dist.ts", "declare function haversineM(a: number, b: number): number; export let t = 0; t += haversineM(1, 2);"), "local/no-summed-haversine"],
    [probe("src/utils/hr.ts", "export const s = (route: { stats: { hrSamples: unknown } }) => route.stats.hrSamples;"), "local/hr-samples-through-trace"],
    [probe("src/utils/db.ts", 'declare const admin: { from(t: string): { select(c: string): Promise<{ data: unknown; error: unknown }> } }; export async function f() { const { data } = await admin.from("t").select("id"); return data; }'), "local/supabase-check-error"],
    [probe("supabase/functions/y/index.mjs", 'export async function f(admin) { const { data } = await admin.rpc("x", {}); return data; }'), "local/supabase-check-error"],
    [probe("src/utils/warm.ts", 'import("./x");'), "local/dynamic-import-catch"],
    [probe("src/utils/any.ts", "export const a = (x: any) => x;"), "typescript/no-explicit-any"],
    [probe("src/utils/v.ts", "export function f() { var a = 1; return a; }"), "eslint/no-var"],
    [probe("src/utils/c.ts", "export function f() { let a = 1; return a; }"), "eslint/prefer-const"],
    [probe("src/utils/u.ts", "export function f(a: number, _b: number) { return a; }"), "eslint/no-unused-vars"],
    [probe("src/health/ios/a.ts", "export const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("vitest.config.ts", "export const a = (x: any) => x;"), "typescript/no-explicit-any"],
    [probe("scripts/s.mjs", "export function f() { let a = 1; a = 2; return a; }"), "eslint/no-useless-assignment"],
    [probe("scripts/u.mjs", "export function f(a, _b) { return a; }"), "eslint/no-unused-vars"],
    [probe("scripts/n.mjs", "export const a = undefinedThing;"), "eslint/no-undef"],
    [probe("src/RunningCoach.tsx", 'import { lazy } from "react"; export const C = lazy(() => import("./x"));'), "seams/lazy-through-surfaces"],
    [probe("src/utils/as.ts", 'declare const s: { from(t: string): unknown }; export const r = s.from("app_state");'), "seams/app-state-through-db"],
    [probe("src/utils/sw2.ts", 'declare const db: { set(k: string, v: unknown): void }; db.set("rc_runs", []);'), "seams/store-writes-through-writer"],
    [probe("src/utils/px.ts", 'export const g = () => import("@capacitor/share").then(m => m.Share);'), "local/no-plugin-proxy-promise"],
    [probe("src/views/Ic.tsx", 'import { X } from "lucide-react"; export const I = () => <button><X/></button>;'), "local/icon-button-label"],
    [probe("src/utils/fp.ts", "export async function a() {}\nexport function b() { a(); }"), "typescript/no-floating-promises"],
    [probe("src/utils/sw.ts", 'export function f(k: "a" | "b") { switch (k) { case "a": return 1; default: return 2; } }'), "typescript/switch-exhaustiveness-check"],
    [probe("src/utils/cyc1.ts", 'import { b } from "./cyc2"; export const a = () => b;'), "import/no-cycle"],
    [probe("src/utils/cyc2.ts", 'import { a } from "./cyc1"; export const b = () => a;'), "import/no-cycle"],
    [probe("src/utils/only.test.ts", 'import { it } from "vitest"; it.only("a", () => {});'), "vitest/no-focused-tests"],
    [probe("src/utils/skip.test.ts", 'import { it } from "vitest"; it.skip("a", () => {});'), "vitest/no-disabled-tests"],
    [probe("src/views/Img.tsx", 'export const I = () => <img src="x.png"/>;'), "jsx-a11y/alt-text"],
    [probe("src/utils/rad.ts", 'export const n = parseInt("12");'), "eslint/radix"],
  ];
  expected.push([probe("src/views/Btn.tsx", "export const B = () => <button>x</button>;"), "local/no-raw-button"]);
  const clean: [string, string][] = [
    [probe("src/components/ui/Btn.tsx", "export const B = () => <button>x</button>;"), "local/no-raw-button"],
    [probe("src/marketing/Btn.tsx", "export const B = () => <button>x</button>;"), "local/no-raw-button"],
    [probe("src/ds/Btn.tsx", "export const B = () => <button>x</button>;"), "local/no-raw-button"],
    [probe("src/views/Btn.test.tsx", "export const B = () => <button>x</button>;"), "local/no-raw-button"],
    [probe("src/geo/web.ts", "navigator.geolocation.clearWatch(1);"), "seams/gps-through-geo-source"],
    [probe("src/views/P.tsx", 'import { Browser } from "@capacitor/browser"; Browser.open({ url: "" });'), "seams/no-native-in-ui"],
    [probe("src/views/Q.tsx", 'import { x } from "./capacitorish"; x();'), "seams/no-native-in-ui"],
    [probe("src/utils/r.test.ts", 'import { motion } from "framer-motion"; motion();'), "seams/css-only-animations"],
    [probe("src/marketing/S.tsx", "export const S = () => <p className=\"text-[11px]\" />;"), "local/no-arbitrary-design-values"],
    [probe("src/marketing/Raw.tsx", "export const S = () => <p className=\"bg-slate-800\" />;"), "local/no-raw-palette"],
    [probe("src/utils/t.ts", "// oxlint-disable-next-line seams/no-iso-date-slice -- UTC on purpose\nexport const d = new Date().toISOString().slice(0, 10);"), "seams/no-iso-date-slice"],
    [probe("supabase/functions/z/index.ts", "export const a = (x: any) => x;"), "typescript/no-explicit-any"],
    [probe("src/utils/plan3.test.ts", "declare function buildPlan(...a: unknown[]): void; buildPlan(1, 2, 3, 4, 5, {});"), "local/build-plan-style"],
    [probe("src/lazySurfaces.ts", 'import { lazy } from "react"; export const C = lazy(() => import("./x"));'), "seams/lazy-through-surfaces"],
    [probe("src/modals/FooGate.tsx", 'import { lazy } from "react"; export const C = lazy(() => import("./x"));'), "seams/lazy-through-surfaces"],
    [probe("src/db.ts", 'declare const s: { from(t: string): unknown }; export const r = s.from("app_state");'), "seams/app-state-through-db"],
    [probe("src/utils/sw3.test.ts", 'declare const db: { set(k: string, v: unknown): void }; db.set("rc_runs", []);'), "seams/store-writes-through-writer"],
    [probe("src/utils/url.test.ts", 'export const u = "javascript:alert(1)";'), "eslint/no-script-url"],
    [probe("src/utils/thrown.test.ts", 'export const f = () => { throw "x"; };'), "typescript/only-throw-error"],
    [probe("src/utils/fc.test.ts", 'import * as fc from "fast-check"; fc.assert(fc.property(fc.nat(), n => { if (n < 0) throw new Error("x"); }));'), "typescript/no-floating-promises"],
  ];
  const ui = probe("src/views/U.tsx", 'import { H } from "@pianissimoproject/capacitor-health-connect"; H.x();');

  it.each(expected)("%s -> %s", (file, rule) => { expect(lint(file)).toContain(rule); });
  it.each(clean)("%s stays clear of %s", (file, rule) => { expect(lint(file)).not.toContain(rule); });
  it("catches a scoped capacitor plugin in UI code", () => { expect(lint(ui)).toContain("seams/no-native-in-ui"); });
});
