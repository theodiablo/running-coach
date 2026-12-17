import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageSquare, X } from "lucide-react";
import { useDismissable } from "../hooks/useDismissable";
import { track } from "../telemetry";
import { platform, nativeBuildLabel } from "../native";
import { submitBetaFeedback, MAX_FEEDBACK_LEN, type FeedbackSource } from "../betaFeedback";

type Props = {
  source: FeedbackSource;
  /** False the first time this account opens it — shows the explainer. */
  introSeen: boolean;
  onIntroSeen: () => void;
  onSent: () => void;
  onClose: () => void;
  showToast: (msg: string) => void;
};

// The beta feedback sheet: explainer (first open only) → compose → send. Three doors (floating
// pill, coach chat header, settings hub) differ only in the `source` they pass, naming the
// screen in the context block and stored row. z-[60]: it must open ABOVE the coach chat's
// z-50, since the coach's header carries one of the doors.
export function FeedbackSheet({ source, introSeen, onIntroSeen, onSent, onClose, showToast }: Props) {
  const { t } = useTranslation();
  const [showIntro, setShowIntro] = useState(!introSeen);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useDismissable(true, onClose);

  const leaveIntro = () => {
    setShowIntro(false);
    onIntroSeen();
  };

  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await submitBetaFeedback({ body, source });
      track("feedback_sent", { source });
      showToast(t("feedback.sent"));
      onSent();
      onClose();
    } catch {
      showToast(t("feedback.error"));
      setBusy(false);
    }
  };

  const build = nativeBuildLabel();

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end">
      <button aria-label={t("common.close")} onClick={onClose}
        className="absolute inset-0 bg-black/70 animate-overlay-fade"/>
      <div className="relative bg-surface border-t border-line rounded-t-[20px] animate-slide-up w-full max-w-lg mx-auto"
        style={{ maxHeight: "82%", paddingBottom: "var(--safe-bottom)" }}>
        <div className="mx-auto mt-2.5 mb-1 h-1 w-8 rounded-full bg-raised-hover" aria-hidden/>

        {showIntro ? (
          <div className="px-4 pb-4 pt-1 overflow-y-auto">
            <span className="inline-block text-2xs font-bold uppercase tracking-wide bg-accent/20 text-accent-fg-soft px-1.5 py-0.5 rounded">
              {t("feedback.badge")}
            </span>
            <h2 className="text-base font-semibold mt-2">{t("feedback.intro.title")}</h2>
            <p className="text-xs text-fg-muted mt-1.5 leading-relaxed">{t("feedback.intro.body")}</p>
            <button onClick={leaveIntro}
              className="w-full mt-4 py-2.5 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-strong text-fg transition-colors">
              {t("feedback.intro.start")}
            </button>
          </div>
        ) : (
          <div className="px-4 pb-4 pt-1 overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{t("feedback.compose.title")}</h2>
              <button onClick={onClose} aria-label={t("common.close")}
                className="text-fg-muted hover:text-fg p-1"><X size={16}/></button>
            </div>

            <textarea id="beta-feedback" name="beta-feedback" value={text} autoFocus
              onChange={e => setText(e.target.value.slice(0, MAX_FEEDBACK_LEN))}
              placeholder={t("feedback.compose.placeholder")} rows={5}
              aria-label={t("feedback.aria")}
              className="w-full mt-2 bg-page/60 border border-line rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-orange-400 placeholder-fg-faint resize-none"/>


            <p className="text-2xs uppercase tracking-wide text-fg-faint mt-3">{t("feedback.compose.contextTitle")}</p>
            <div className="mt-1.5 bg-page/60 border border-line rounded-xl p-3 space-y-1">
              <p className="text-2xs text-fg-muted">{t("feedback.source." + source)}</p>
              <p className="text-2xs text-fg-muted">{[build, platform].filter(Boolean).join(" · ")}</p>
              <p className="text-2xs text-fg-muted">{t("feedback.compose.contextAccount")}</p>
            </div>

            <button onClick={send} disabled={busy || !text.trim()}
              className="w-full mt-4 bg-accent hover:bg-accent-strong disabled:opacity-40 text-fg py-2.5 rounded-xl text-sm font-semibold transition-colors">
              {t("feedback.compose.send")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// The floating pill. Rendered as a SIBLING of BottomNav in RunningCoach, never
// inside it — BottomNav is presentational and the marketing mockup renders it
// too. z-30 clears the z-20 nav and stays under the z-50 full-screen sheets,
// which carry their own entry point instead.
export function FeedbackButton({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button onClick={onClick} aria-label={t("feedback.aria")}
      className="fixed right-3 z-30 flex items-center gap-1.5 rounded-full bg-surface border border-accent/55 text-accent-fg-soft shadow-lg px-3 py-2 text-2xs font-semibold active:scale-95 transition-transform"
      style={{ bottom: "calc(64px + var(--safe-bottom) + 12px)" }}>
      <MessageSquare size={13}/>
      {!collapsed && t("feedback.button")}
    </button>
  );
}
