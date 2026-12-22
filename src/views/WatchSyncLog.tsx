/* oxlint-disable local/no-raw-palette -- developer log: event kinds are a rainbow, not roles */
import { useState } from "react";
import { RefreshCw, Trash2, Copy, ChevronDown, ChevronRight, EyeOff } from "lucide-react";
import { getScanLog, clearScanLog, type ScanLogEntry, type ScanLogSession } from "../watch/scanLog";

// Hidden developer diagnostics for watch import (revealed from Settings → Integrations by
// tapping the section title): what each Health Connect scan returned and why every session was
// kept or dropped. Raw and English-only (a debug surface), so not wired through i18n.

const EX_TYPE: Record<number, string> = {
  56: "running", 57: "treadmill", 79: "walking", 37: "hiking",
  8: "biking", 82: "swim (pool)", 84: "swim (open water)",
};
const exLabel = (t?: number) => (t == null ? "—" : `${EX_TYPE[t] || "other"} (${t})`);

const OUTCOME_CLS: Record<string, string> = {
  imported: "bg-ok/15 text-ok-fg border-ok/30",
  "not-run-type": "bg-raised-hover/30 text-fg-subtle border-line-hover/40",
  "too-short": "bg-warn/15 text-warn-fg border-warn/30",
  "already-seen": "bg-raised-hover/30 text-fg-muted border-line-hover/40",
  duplicate: "bg-raised-hover/30 text-fg-muted border-line-hover/40",
  invalid: "bg-rose-500/15 text-rose-300 border-rose-500/30",
};

const km = (m?: number | null) => (m == null ? "no distance" : `${(m / 1000).toFixed(2)} km`);
const elev = (m?: number | null) => (m == null ? "no elevation" : `${Math.round(m)} m`);
const when = (ms: number) => { try { return new Date(ms).toLocaleString(); } catch { return String(ms); } };

function SessionRow({ s }: { s: ScanLogSession }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 border-t border-line/40 text-2xs">
      <span className={`px-1.5 py-0.5 rounded border font-semibold ${OUTCOME_CLS[s.outcome] || OUTCOME_CLS.invalid}`}>{s.outcome}</span>
      <span className="text-fg-subtle">{exLabel(s.exerciseType)}</span>
      <span className="text-fg-muted">{km(s.distanceM)}</span>
      <span className={s.elevationGainM == null ? "text-warn-bright" : "text-fg-muted"}>{elev(s.elevationGainM)}</span>
      {s.hrAvg != null && <span className="text-fg-muted">{s.hrAvg} bpm</span>}
      {s.dataOrigin && <span className="text-fg-faint basis-full truncate">{s.dataOrigin}</span>}
    </div>
  );
}

function EntryCard({ e }: { e: ScanLogEntry }) {
  const [open, setOpen] = useState(false);
  const problem = e.availability !== "Available" || !e.permission || !!e.error;
  return (
    <div className="rounded-xl bg-surface/60 border border-line/60 px-3 py-2">
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-left">
        {e.sessions.length ? (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="w-[14px]" />}
        <div className="flex-1 min-w-0">
          <div className="text-xs text-fg-subtle">{when(e.at)} · <span className="text-fg-muted">{e.trigger}</span> · {e.days}d</div>
          <div className="text-2xs text-fg-muted">
            {e.rawCount} session{e.rawCount === 1 ? "" : "s"} → <span className="text-ok-fg">{e.importedCount} imported</span>
          </div>
        </div>
        {problem && (
          <span className="text-2xs px-1.5 py-0.5 rounded border bg-rose-500/15 text-rose-300 border-rose-500/30 shrink-0">
            {e.error ? "error" : e.availability !== "Available" ? e.availability : "no permission"}
          </span>
        )}
      </button>
      {e.error && <p className="text-2xs text-rose-300 mt-1 break-words">{e.error}</p>}
      {open && e.sessions.map(s => <SessionRow key={s.id} s={s} />)}
    </div>
  );
}

export function WatchSyncLog({ onHide }: { onHide: () => void }) {
  const [entries, setEntries] = useState<ScanLogEntry[]>(() => getScanLog());
  const refresh = () => setEntries(getScanLog());
  const wipe = () => { clearScanLog(); refresh(); };
  const copy = () => { void navigator.clipboard?.writeText(JSON.stringify(entries, null, 2)).catch(() => {}); };
  const hide = () => onHide();

  const rows = [...entries].reverse();

  return (
    <div className="space-y-2 pt-3 mt-1 border-t border-line/60">
      <div className="flex items-center gap-2">
        <p className="text-xs font-semibold text-fg-muted uppercase tracking-wide flex-1">Watch sync log (dev)</p>
        <button type="button" aria-label="Refresh log" onClick={refresh} className="p-1.5 rounded-lg bg-raised hover:bg-raised-hover text-fg-subtle"><RefreshCw size={13} /></button>
        <button type="button" aria-label="Copy log as JSON" onClick={copy} className="p-1.5 rounded-lg bg-raised hover:bg-raised-hover text-fg-subtle"><Copy size={13} /></button>
        <button type="button" aria-label="Clear log" onClick={wipe} className="p-1.5 rounded-lg bg-raised hover:bg-raised-hover text-fg-subtle"><Trash2 size={13} /></button>
        <button type="button" aria-label="Hide developer log" onClick={hide} className="p-1.5 rounded-lg bg-raised hover:bg-raised-hover text-fg-subtle"><EyeOff size={13} /></button>
      </div>
      <p className="text-2xs text-fg-faint -mt-1">
        Every Health Connect scan and why each session was kept or dropped. An imported run with an amber
        "no elevation" means the watch app never wrote elevation to Health Connect (nothing the app can recover).
      </p>
      {rows.length === 0
        ? <p className="text-xs text-fg-faint py-2">No scans recorded yet. Open or re-open the app with the watch connected, then Refresh.</p>
        : <div className="space-y-2">{rows.map((e, i) => <EntryCard key={`${e.at}-${i}`} e={e} />)}</div>}
    </div>
  );
}
