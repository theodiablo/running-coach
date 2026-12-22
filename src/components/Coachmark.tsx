import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useEffect } from "react";
import { useDismissable } from "../hooks/useDismissable";
import { track } from "../telemetry";
import { Button } from "./ui/Button";

// One-time pointer at a fixed control (position prop: header Coach pill or feedback pill).
// The dimmer is BELOW the header's z-20 so the pointed-at control stays lit and tappable.
// Bottom nav shares z-20, so a tab tap unmounts this without `onDismiss`: `RunningCoach`
// spends the flag on leaving the anchor's screen.
type CoachmarkAnchor = "header" | "feedback";

type CoachmarkProps = {
  title: string;
  body: string;
  cta: string;
  onDismiss: () => void;
  hint: "coach_intro" | "feedback_intro";
  /** Which fixed control this points at. Defaults to the header Coach pill. */
  anchor?: CoachmarkAnchor;
};

export function Coachmark({ title, body, cta, onDismiss: spend, hint, anchor = "header" }: CoachmarkProps) {
  const { t } = useTranslation();
  const onDismiss = () => { track("hint_resolved", { hint, how: "dismissed" }); spend(); };
  useEffect(() => { track("hint_shown", { hint }); }, [hint]);
  useDismissable(true, onDismiss);
  return (
    <>
      {/* Redundant with the close button for anyone who can see the dimmer, so
          it stays out of the accessibility tree rather than announcing a second
          identical "Dismiss". */}
      {/* oxlint-disable-next-line local/no-raw-button -- the full-screen dimmer, a backdrop rather than a button to look at */}
      <button aria-hidden tabIndex={-1} onClick={onDismiss}
        className="fixed inset-0 z-10 w-full h-full bg-backdrop/60 cursor-default"/>
      <div role="dialog" aria-label={title}
        className="fixed right-3 z-40 w-60 bg-surface border border-accent/40 rounded-2xl p-3.5 shadow-xl shadow-backdrop/50 animate-pop"
        style={anchor === "header"
          ? {top: "calc(52px + var(--safe-top))"}
          : {bottom: "calc(64px + var(--safe-bottom) + 56px)"}}>
        {/* The arrow, against whichever control this points at. */}
        {anchor === "header" ? (
          <div className="absolute -top-1.5 right-[78px] w-3 h-3 rotate-45 bg-surface border-l border-t border-accent/40"/>
        ) : (
          <div className="absolute -bottom-1.5 right-6 w-3 h-3 rotate-45 bg-surface border-r border-b border-accent/40"/>
        )}
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-semibold text-fg-strong">{title}</p>
          <Button variant="ghost" size="sm" iconOnly onClick={onDismiss} aria-label={t("app.coachmark.dismiss")} className="-mr-1.5 -mt-1">
            <X size={14}/>
          </Button>
        </div>
        <p className="text-xs text-fg-muted mt-1.5 leading-relaxed">{body}</p>
        <Button size="sm" onClick={onDismiss} className="mt-3">{cta}</Button>
      </div>
    </>
  );
}
