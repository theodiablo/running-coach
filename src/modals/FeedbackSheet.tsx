import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageSquare, X } from "lucide-react";
import { track } from "../telemetry";
import { platform, nativeBuildLabel } from "../native";
import { submitBetaFeedback, MAX_FEEDBACK_LEN, type FeedbackSource } from "../betaFeedback";
import { INPUT_CLS } from "../constants";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Eyebrow } from "../components/ui/Eyebrow";
import { Sheet } from "../components/ui/Sheet";
import { Tag } from "../components/ui/Tag";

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
// screen in the context block and stored row.
export function FeedbackSheet({ source, introSeen, onIntroSeen, onSent, onClose, showToast }: Props) {
  const { t } = useTranslation();
  const [showIntro, setShowIntro] = useState(!introSeen);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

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
  const closeButton = (
    <Button variant="ghost" size="sm" iconOnly onClick={onClose} aria-label={t("common.close")}><X size={16}/></Button>
  );

  const title = t(showIntro ? "feedback.intro.title" : "feedback.compose.title");

  return (
    <Sheet onClose={onClose} label={title} width="lg" maxHeight="85vh">
      {showIntro ? (
        <div>
          <div className="flex items-center justify-between">
            <Tag tone="accent">{t("feedback.badge")}</Tag>
            {closeButton}
          </div>
          <h2 className="text-base font-semibold mt-2">{title}</h2>
          <p className="text-xs text-fg-muted mt-1.5 leading-relaxed">{t("feedback.intro.body")}</p>
          <Button fullWidth className="mt-4" onClick={leaveIntro}>{t("feedback.intro.start")}</Button>
        </div>
      ) : (
        <div>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{title}</h2>
            {closeButton}
          </div>

          <textarea id="beta-feedback" name="beta-feedback" value={text} autoFocus
            onChange={e => setText(e.target.value.slice(0, MAX_FEEDBACK_LEN))}
            placeholder={t("feedback.compose.placeholder")} rows={5}
            aria-label={t("feedback.aria")}
            className={INPUT_CLS + " mt-2 resize-none"}/>

          <Eyebrow tone="muted" className="mt-3">{t("feedback.compose.contextTitle")}</Eyebrow>
          <Card variant="inset" className="mt-1.5 space-y-1">
            <p className="text-2xs text-fg-muted">{t("feedback.source." + source)}</p>
            <p className="text-2xs text-fg-muted">{[build, platform].filter(Boolean).join(" · ")}</p>
            <p className="text-2xs text-fg-muted">{t("feedback.compose.contextAccount")}</p>
          </Card>

          <Button fullWidth className="mt-4" onClick={send} disabled={busy || !text.trim()}>
            {t("feedback.compose.send")}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

// The floating pill. Rendered as a SIBLING of BottomNav in RunningCoach, never
// inside it — BottomNav is presentational and the marketing mockup renders it
// too. z-30 clears the z-20 nav and stays under the z-50 full-screen sheets,
// which carry their own entry point instead.
export function FeedbackButton({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    // oxlint-disable-next-line local/no-raw-button -- floating pill pinned above BottomNav
    <button onClick={onClick} aria-label={t("feedback.aria")}
      className="fixed right-3 z-30 flex items-center gap-1.5 rounded-full bg-surface border border-accent/55 text-accent-fg-soft shadow-lg px-3 py-2 text-2xs font-semibold active:scale-95 transition-transform"
      style={{ bottom: "calc(64px + var(--safe-bottom) + 12px)" }}>
      <MessageSquare size={13}/>
      {!collapsed && t("feedback.button")}
    </button>
  );
}
