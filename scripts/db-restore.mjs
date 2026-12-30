#!/usr/bin/env node
// Puts ONE key of ONE account's app_state blob back from a pg_dump data file
// (.github/workflows/db-restore.yml, docs/backups.md). Prints counts only: the
// repository is public and so are its workflow logs.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const RESTORABLE_KEYS = ["rc_races", "rc_runs", "rc_plan", "rc_settings", "rc_stretch_log", "rc_user_context"];
export const MODES = ["add-missing", "replace"];

const COPY_ESCAPES = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
// COPY text format: a backslash escapes the next character.
export const copyUnescape = field => field.replace(/\\(.)/g, (_, c) => COPY_ESCAPES[c] ?? c);

// How a run names its account in public: ids are random, so the hash gives nothing away.
export const fingerprint = userId => createHash("sha256").update(userId).digest("hex");

// The account's row (by fingerprint) in the dump's `COPY public.app_state` block, or null.
export function findRow(sql, account) {
  const start = sql.search(/^COPY public\.app_state \(([^)]*)\) FROM stdin;$/m);
  if (start < 0) throw new Error("dump has no COPY public.app_state block");
  const header = sql.slice(start, sql.indexOf("\n", start));
  const columns = header.slice(header.indexOf("(") + 1, header.indexOf(")")).split(",").map(c => c.trim());
  const at = { user: columns.indexOf("user_id"), data: columns.indexOf("data") };
  if (at.user < 0 || at.data < 0) throw new Error("unexpected app_state columns in the dump");
  const end = sql.indexOf("\n\\.", start);
  const body = sql.slice(sql.indexOf("\n", start) + 1, end < 0 ? undefined : end);
  for (const line of body.split("\n")) {
    const fields = line.split("\t");
    if (fingerprint(fields[at.user] ?? "") !== account) continue;
    return JSON.parse(copyUnescape(fields[at.data]));
  }
  return null;
}

const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const union = (a, b) => [...new Set([...list(a), ...list(b)])];
export const participationKey = p => p?.editionId || `${p?.label ?? ""}|${p?.raceDate ?? ""}`;

// Items of `backup` whose key `current` lacks, appended to `current`.
function addMissing(current, backup, keyOf) {
  const have = new Set(list(current).map(keyOf));
  const added = list(backup).filter(x => !have.has(keyOf(x)));
  return { next: [...list(current), ...added], added: added.length };
}

// What the key becomes, and how many items that adds. `add-missing` never removes or edits
// what the account holds now; `replace` puts the backup's value back whole.
export function restoreValue(key, mode, current, backup) {
  if (!RESTORABLE_KEYS.includes(key)) throw new Error(`not a restorable key: ${key}`);
  if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
  if (backup == null) throw new Error("the backup holds nothing under that key");
  if (mode === "replace") return { next: backup, added: null };
  if (key === "rc_runs") {
    const { next, added } = addMissing(current, backup, r => String(r?.id));
    return { next: next.sort((a, b) => String(b?.date ?? "").localeCompare(String(a?.date ?? ""))), added };
  }
  if (key === "rc_stretch_log") {
    const { next, added } = addMissing(current, backup, e => JSON.stringify([e?.at, e?.routine]));
    return { next: next.sort((a, b) => (a?.at ?? 0) - (b?.at ?? 0)), added };
  }
  if (key === "rc_races") {
    const cur = isObj(current) ? current : {};
    const bak = isObj(backup) ? backup : {};
    const { next: participations, added } = addMissing(cur.participations, bak.participations, participationKey);
    return { added, next: {
      ...bak, ...cur, participations,
      seenBadges: union(cur.seenBadges, bak.seenBadges),
      ...((cur.ackVerified || bak.ackVerified) && { ackVerified: union(cur.ackVerified, bak.ackVerified) }),
      ...((cur.dateAcks || bak.dateAcks) && { dateAcks: { ...bak.dateAcks, ...cur.dateAcks } }),
    } };
  }
  throw new Error(`${key} has no items to add one by one: use mode "replace"`);
}

// Order-free: jsonb hands object keys back in its own order.
const canon = (v) => Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
export const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

function main(argv) {
  const arg = name => { const i = argv.indexOf("--" + name); return i < 0 ? undefined : argv[i + 1]; };
  const [dump, account, key, mode, currentFile, out] = ["dump", "account", "key", "mode", "current", "out"].map(arg);
  if (!dump || !account || !key || !mode || !currentFile || !out) throw new Error("usage: db-restore.mjs --dump data.sql --account <sha256 of the user id> --key rc_races --mode add-missing --current current.json --out next.json");
  const row = findRow(readFileSync(dump, "utf8"), account);
  if (!row) throw new Error("the backup has no row for that account");
  const current = JSON.parse(readFileSync(currentFile, "utf8")).value;
  const { next, added } = restoreValue(key, mode, current, row[key]);
  if (same(next, current)) { console.log("nothing to restore: the account already holds everything the backup has"); return 3; }
  writeFileSync(out, JSON.stringify(next));
  console.log(added == null ? "would replace the key with the backup's value" : `would add ${added} item(s) from the backup`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // Message only: a stack or a JSON parse error could quote the account's data into a public log.
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error("restore failed: " + (e instanceof SyntaxError ? "unreadable JSON" : e.message)); process.exitCode = 1; }
}
