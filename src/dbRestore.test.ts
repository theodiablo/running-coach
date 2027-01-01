import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
// @ts-expect-error Build script ESM has no TypeScript declaration file.
import * as restore from "../scripts/db-restore.mjs";

type Json = Record<string, unknown>;
const { copyUnescape, findRow, fingerprint, restoreValue } = restore as {
  copyUnescape: (s: string) => string;
  findRow: (sql: string, account: string) => Json | null;
  fingerprint: (userId: string) => string;
  restoreValue: (key: string, mode: string, current: unknown, backup: unknown) => { next: unknown; added: number | null };
};

const UID = "11111111-2222-3333-4444-555555555555";
// What pg_dump writes: jsonb as text, every backslash doubled, columns tab-separated.
const copyLine = (uid: string, data: Json) => [uid, JSON.stringify(data).replace(/\\/g, "\\\\"), "2026-12-29 10:00:00+00"].join("\t");
const dump = (rows: string[]) => [
  "COPY public.profiles (id, public_name) FROM stdin;", `${UID}\tAda`, "\\.", "",
  "COPY public.app_state (user_id, data, updated_at) FROM stdin;", ...rows, "\\.", "",
].join("\n");

const part = (editionId: string | null, extra: Json = {}) => ({ editionId, label: editionId ?? "My race", raceDate: "2026-11-08", status: "wishlist", ...extra });

describe("findRow", () => {
  it("reads one account's blob out of the app_state block, escapes undone", () => {
    const data = { rc_user_context: { notes: 'She said "go"\nthen a tab\there, and a \\ too' }, rc_races: { participations: [part("a-2026")] } };
    const sql = dump([copyLine("99999999-2222-3333-4444-555555555555", { rc_runs: [] }), copyLine(UID, data)]);
    expect(findRow(sql, fingerprint(UID))).toEqual(data);
    expect(findRow(sql, UID)).toBeNull();
  });

  it("fingerprints an id as the documented sha256sum command does", () => {
    expect(fingerprint(UID)).toBe("666ff6ccaa5b3c07feaa3a95d3a4bd2c46ac9e9abdb09ca9133528d3dc1e8952");
  });

  it("finds nothing for an account the dump lacks, and never reads another table's row", () => {
    expect(findRow(dump([]), fingerprint(UID))).toBeNull();
  });

  it("refuses a dump with no app_state block", () => {
    expect(() => findRow("COPY public.profiles (id) FROM stdin;\n\\.\n", fingerprint(UID))).toThrow(/app_state/);
  });

  it("undoes COPY escapes", () => {
    expect(copyUnescape("a\\\\n\\tb\\\\\\\\")).toBe("a\\n\tb\\\\");
  });
});

describe("restoreValue", () => {
  it("add-missing puts back the races only the backup has and keeps today's", () => {
    const current = { participations: [part("new-2026", { inPlan: true })], seenBadges: ["race-wishlist"], ackVerified: ["race:x"] };
    const backup = { participations: [part("old-1", { status: "done", timeSec: 5000 }), part("new-2026"), part(null)], seenBadges: ["vol-100", "race-wishlist"], dateAcks: { "old-1": "2026-11-08" } };
    const { next, added } = restoreValue("rc_races", "add-missing", current, backup);
    expect(added).toBe(2);
    expect(next).toEqual({
      participations: [part("new-2026", { inPlan: true }), part("old-1", { status: "done", timeSec: 5000 }), part(null)],
      seenBadges: ["race-wishlist", "vol-100"], ackVerified: ["race:x"], dateAcks: { "old-1": "2026-11-08" },
    });
  });

  it("add-missing adds runs by id, newest first, and never edits one the account still has", () => {
    const current = [{ id: "r2", date: "2026-12-20", km: 9 }];
    const backup = [{ id: "r3", date: "2026-12-25", km: 5 }, { id: "r2", date: "2026-12-20", km: 1 }, { id: "r1", date: "2026-12-01", km: 7 }];
    const { next, added } = restoreValue("rc_runs", "add-missing", current, backup);
    expect(added).toBe(2);
    expect(next).toEqual([{ id: "r3", date: "2026-12-25", km: 5 }, { id: "r2", date: "2026-12-20", km: 9 }, { id: "r1", date: "2026-12-01", km: 7 }]);
  });

  it("adds nothing when the account already holds it all, whatever the key order", () => {
    const current = { seenBadges: [], participations: [{ raceDate: "2026-11-08", editionId: "a" }] };
    const backup = { participations: [{ editionId: "a", raceDate: "2026-11-08" }], seenBadges: [] };
    expect(restore.same(restoreValue("rc_races", "add-missing", current, backup).next, current)).toBe(true);
  });

  it("replace hands the backup's value back whole", () => {
    expect(restoreValue("rc_plan", "replace", { weeks: [] }, { weeks: [1] })).toEqual({ next: { weeks: [1] }, added: null });
  });

  it("refuses what it cannot do safely", () => {
    expect(() => restoreValue("rc_plan", "add-missing", {}, {})).toThrow(/replace/);
    expect(() => restoreValue("premium_until", "replace", 1, 2)).toThrow(/restorable/);
    expect(() => restoreValue("rc_runs", "replace", [], undefined)).toThrow(/nothing/);
  });
});

describe("db-restore.yml", () => {
  const yml = readFileSync(".github/workflows/db-restore.yml", "utf8");

  it("names the account by fingerprint only, skips a raw id, and never lets psql write to the public log", () => {
    expect(yml).not.toMatch(/inputs\.user|RESTORE_USER_ID/);
    expect(yml).toMatch(/^ {4}if: .*&& !contains\(inputs\.account, '-'\)$/m);
    expect(yml).toContain('[[ "$ACCOUNT" =~ ^[0-9a-f]{64}$ ]]');
    for (const call of yml.match(/psql "\$DB_URL"[^\n]*/g) ?? []) expect(call).toContain("2>/dev/null");
    expect(yml).not.toMatch(/upload-artifact/);
  });

  it("runs for the owner only, from main, behind the restore environment", () => {
    expect(yml).toContain("github.actor == github.repository_owner && github.triggering_actor == github.repository_owner && github.ref == 'refs/heads/main'");
    expect(yml).toMatch(/^\s+environment: restore$/m);
  });
});
