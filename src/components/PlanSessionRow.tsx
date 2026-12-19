import { sessionTypeKey } from "../utils/sessionLabel";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, ListChecks, MessageCircle, MoreHorizontal, Pencil, Play, RotateCcw, Route, SkipForward } from "lucide-react";
import { TCLR } from "../constants";
import { fmt } from "../utils/format";
import { sessionMeta } from "../utils/plan";
import { describeSession } from "../utils/sessionDesc";
import { sessionSteps } from "../utils/sessionSteps";
import { useDismissable } from "../hooks/useDismissable";
import { HRTarget } from "./HRTarget";
import type { PlanSession, RunType, SettingsPage, SettingsState } from "../types";

const typeClass = (type: PlanSession["type"]) => TCLR[(type as RunType) || "OTHER"] || TCLR.OTHER;

type PlanSessionRowProps = {
  session: PlanSession;
  settings: SettingsState;
  notesOpen: boolean;
  onToggleNotes: () => void;
  onRecord?: (() => void) | undefined;     // absent where nothing can record it (a swim)
  onDone: () => void;         // "I did it": the hub asks how the session gets recorded (DidItSheet)
  onToggleDone: () => void;
  onSkip: () => void;
  onAskCoach: () => void;
  onEdit?: (() => void) | undefined;        // absent where the session is read-only (elapsed weeks)
  onFindRoute?: (() => void) | undefined;   // optional (route finder feature-gated); opens the finder for this distance
  openSettings: (page?: SettingsPage) => void;
};

// One plan session with labeled actions: "Start run" (open the recorder), "I did it" (a
// session already done), and a visible "Change" beside its distance; Skip sits in an overflow (⋯) menu so it doesn't read as delete.
// The Dashboard's next-session card offers the same two verbs through the same handlers.
export function PlanSessionRow({
  session: s, settings, notesOpen, onToggleNotes,
  onRecord, onDone, onToggleDone, onSkip, onAskCoach, onEdit, onFindRoute, openSettings,
}: PlanSessionRowProps) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  useDismissable(menuOpen, () => setMenuOpen(false));

  const isSkipped = !!s.skipped && !s.done;
  const type = t(sessionTypeKey(s), { defaultValue: s.type });
  const title = describeSession(s);
  const meta = sessionMeta(s);

  // ── Done ──────────────────────────────────────────────────────────────────
  if (s.done) {
    return (
      <div className="rounded-xl bg-surface/60 px-4 py-3 opacity-75 flex items-start gap-3">
        <span className="w-5 h-5 rounded-full bg-ok/15 border-[1.5px] border-ok-bright flex items-center justify-center flex-shrink-0 mt-0.5">
          <Check size={11} className="text-ok-bright"/>
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className={"text-xs font-bold " + typeClass(s.type)}>{type}</span>
            <span className="text-xs text-fg-faint">{fmt.sht(s.date)}</span>
          </div>
          <p className="text-sm font-semibold text-fg-muted line-through leading-snug mt-0.5">{title}</p>
        </div>
        <button onClick={onToggleDone}
          className="flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-line-strong text-fg-subtle hover:bg-raised transition-colors flex-shrink-0 self-center">
          <RotateCcw size={12}/>{t("common.undo")}
        </button>
      </div>
    );
  }

  // ── Skipped ───────────────────────────────────────────────────────────────
  if (isSkipped) {
    return (
      <div className="rounded-xl bg-surface/60 px-4 py-3 opacity-75 flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-2xs font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-500/20 text-fg-muted">
              {t("plan.session.skipped")}
            </span>
            <span className="text-xs text-fg-faint">{fmt.sht(s.date)}</span>
          </div>
          <p className="text-sm font-semibold text-fg-faint line-through leading-snug mt-1">{title}</p>
          <p className="text-xs text-fg-faint mt-0.5">{t("plan.session.skippedReassure")}</p>
        </div>
        <button onClick={onSkip}
          className="flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-line-strong text-fg-subtle hover:bg-raised transition-colors flex-shrink-0 self-center">
          <RotateCcw size={12}/>{t("common.undo")}
        </button>
      </div>
    );
  }

  // ── To-do ─────────────────────────────────────────────────────────────────
  return (
    <div className="rounded-xl bg-surface border border-line/60">
      {/* Body — tap toggles the coach-notes breakdown */}
      <div className="px-4 py-3 cursor-pointer select-none" onClick={onToggleNotes}>
        <div className="flex items-center gap-2">
          <span className={"text-xs font-bold " + typeClass(s.type)}>{type}</span>
          <span className="text-xs text-fg-muted whitespace-nowrap">{fmt.sht(s.date)}</span>
          <span className="flex-1"/>
          <span className={"text-xs flex items-center gap-1 " + (notesOpen ? "text-accent-fg" : "text-fg-faint")}>
            <ListChecks size={12}/>{t("plan.session.coachNotes")}
            <ChevronDown size={12} className={"transition-transform " + (notesOpen ? "rotate-180" : "")}/>
          </span>
        </div>
        <p className="text-sm font-semibold text-fg-strong leading-snug mt-1">{title}</p>
        <div className="flex items-center gap-2 mt-0.5">
          <p className="text-xs text-fg-muted flex-1 min-w-0">{meta}</p>
          {onEdit && (
            <button onClick={e => { e.stopPropagation(); onEdit(); }}
              className="flex items-center gap-1 text-xs font-semibold px-2 py-1 -my-1 rounded-lg text-accent-fg-soft hover:bg-accent/10 transition-colors flex-shrink-0">
              <Pencil size={12}/>{t("plan.session.change")}
            </button>
          )}
        </div>
        <HRTarget type={s.type} settings={settings} openSettings={openSettings}/>
        {notesOpen && (
          <div className="mt-2 rounded-lg bg-page/70 px-3 py-2.5 space-y-1.5 animate-expand" onClick={e => e.stopPropagation()}>
            <p className="text-xs text-fg-subtle leading-relaxed">{t("common.typeHints." + s.type, { defaultValue: "" })}</p>
            {sessionSteps(s).map(st => (
              <p key={st.label} className="text-xs text-fg-muted leading-relaxed">
                <span className="text-fg-subtle font-semibold">{st.label}: </span>{st.detail}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Action footer */}
      <div className="relative flex items-center gap-2 px-4 py-2.5 border-t border-line/50">
        {onRecord && <button onClick={onRecord}
          className="flex items-center gap-1.5 whitespace-nowrap text-xs font-bold px-3 py-1.5 rounded-lg bg-accent text-on-accent hover:bg-accent-fg transition-[background-color,transform] active:scale-95">
          <Play size={13}/>{t("plan.session.startRun")}
        </button>}
        <button onClick={onDone}
          className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold px-3 py-1.5 rounded-lg border border-line-strong text-fg-soft hover:bg-raised transition-colors">
          <Check size={13}/>{t("log.didIt.button")}
        </button>
        <span className="flex-1"/>
        <button onClick={() => setMenuOpen(v => !v)}
          aria-label={t("plan.session.moreActions")} aria-expanded={menuOpen}
          className={"w-9 h-9 rounded-lg border flex items-center justify-center transition-colors " +
            (menuOpen ? "bg-raised border-line-strong text-fg-strong" : "border-line-strong text-fg-muted hover:bg-raised")}>
          <MoreHorizontal size={16}/>
        </button>

        {/* Invisible backdrop so a tap anywhere else closes the menu (Escape /
            Android back go through useDismissable; iOS and mouse users need this). */}
        {menuOpen && <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)}/>}
        {menuOpen && (
          <div
            className="absolute right-4 bottom-[calc(100%+6px)] z-20 w-56 rounded-xl bg-surface border border-line-strong shadow-2xl overflow-hidden animate-expand">
            <button onClick={() => { setMenuOpen(false); onAskCoach(); }}
              className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-fg-soft hover:bg-raised transition-colors border-b border-line/60">
              <MessageCircle size={14} className="text-accent-fg"/>{t("plan.session.askCoach")}
            </button>
            {onFindRoute && (
              <button onClick={() => { setMenuOpen(false); onFindRoute(); }}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-fg-soft hover:bg-raised transition-colors border-b border-line/60">
                <Route size={14} className="text-info-bright"/>{t("routeFinder.button")}
              </button>
            )}
            <button onClick={() => { setMenuOpen(false); onSkip(); }}
              className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-fg-muted hover:bg-raised transition-colors">
              <SkipForward size={14}/>{t("plan.session.skip")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
