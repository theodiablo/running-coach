import { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Check, Radio } from "lucide-react";
import { currentLocaleTag } from "../i18n";
import { currentUserId } from "../db";
import { watchUrl } from "../live/shareLink";
import { readCachedShareLink } from "../live/shareLinkStore";
import { useShareLink } from "../hooks/useShareLink";
import { useSeenOnScreen } from "../hooks/useSeenOnScreen";
import { emitLinkSent } from "../live/linkSent";
import { liveShareArmed, setLiveShareArmed } from "../live/shareSwitch";
import { track } from "../telemetry";
import { shareText } from "../share/shareLinkText";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { ShareLinkConfirm } from "./ShareLinkConfirm";

type RaceWeekLinkCardProps = {
  date: string;
  days: number;
  onSeen: () => void;
  onSent: () => void;
  onDismiss: () => void;
  showToast: (msg: string, type?: string) => void;
};

// Race week's one ask: send the standing live link to the people who'd follow (docs/live-sharing.md).
export function RaceWeekLinkCard({ date, days, onSeen, onSent, onDismiss, showToast }: RaceWeekLinkCardProps) {
  const { t } = useTranslation();
  const link = useShareLink(showToast, "race_week");
  const [askCreate, setAskCreate] = useState(false);
  const [armed, setArmed] = useState(liveShareArmed);
  const [note, setNote] = useState<"sent" | "copied" | "ready" | null>(null);
  const ref = useSeenOnScreen<HTMLDivElement>(true, onSeen);
  const day = new Date(date + "T12:00:00").toLocaleDateString(currentLocaleTag(), { weekday: "long" });
  const title = days === 0 ? t("liveShare.raceWeek.titleToday")
    : days === 1 ? t("liveShare.raceWeek.titleTomorrow")
    : t(days >= 7 ? "liveShare.raceWeek.titleNext" : "liveShare.raceWeek.titleDay", { day });

  const share = async (token: string) => {
    const url = watchUrl(token);
    const result = await shareText({ text: t("liveShare.raceWeek.message", { url }), url });
    if (result === "shared" || result === "copied") {
      // Sharing turns on only once the link really went out: a cancelled send leaves it as it was.
      if (!armed) { setLiveShareArmed(true, "race_week"); setArmed(true); }
      setNote(result === "shared" ? "sent" : "copied"); emitLinkSent(true);
      track("live_share_link_sent", { method: result === "shared" ? "share" : "copy", from: "race_week" }); onSent();
    }
    else if (result === "blocked") setNote("ready");
    else if (result === "failed") showToast(url);
  };

  const create = async () => {
    setAskCreate(false);
    if (!(await link.create())) return;
    const token = readCachedShareLink(currentUserId());
    if (token) await share(token);
  };

  const send = () => {
    if (link.busy) return;
    if (!link.token) { setAskCreate(true); return; }
    if (!link.confirmed) { showToast(t("liveShare.link.unconfirmed"), "err"); return; }
    void share(link.token);
  };

  const done = note === "sent" || note === "copied";
  return (
    <Card variant="bordered" className="space-y-3">
      <div ref={ref} className="flex items-start gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-ok/15 text-ok-fg grid place-items-center"><Radio size={17}/></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-fg-strong">{title}</p>
          <p className="text-xs text-fg-muted leading-snug mt-0.5">{armed ? t("liveShare.raceWeek.body") : t("liveShare.raceWeek.bodyOff", { toggle: t("liveShare.toggle.label") })}</p>
        </div>
      </div>
      {done ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-ok-fg">
          <Check size={14}/>{t(note === "copied" ? "liveShare.raceWeek.copied" : "liveShare.raceWeek.sent")}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="success" size="sm" onClick={send} disabled={link.busy}>{t(armed ? "liveShare.raceWeek.send" : "liveShare.raceWeek.sendOn")}</Button>
          <Button variant="ghost" size="sm" onClick={onDismiss}>{t("liveShare.raceWeek.notNow")}</Button>
        </div>
      )}
      {note === "ready" && <p className="text-xs text-fg-muted leading-snug">{t("liveShare.raceWeek.ready")}</p>}
      {link.error && <p className="text-xs text-warn-fg/90 leading-snug">{t(link.error === "limit" ? "liveShare.link.limit" : "liveShare.link.failed")}</p>}
      {askCreate && createPortal(
        <ShareLinkConfirm title={t("liveShare.link.createTitle")} body={t("liveShare.link.createBody")}
          acceptLabel={t("liveShare.link.createAccept")}
          onCancel={() => setAskCreate(false)} onAccept={() => { void create(); }} />,
        document.body,
      )}
    </Card>
  );
}
