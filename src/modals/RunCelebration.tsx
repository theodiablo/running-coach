import { useEffect, useRef, useState } from "react";
import { HandHeart, PartyPopper, Share2, Sparkles, Trophy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Confetti } from "../components/Confetti";
import { EffortRow } from "../components/EffortRow";
import { BadgeGlyph } from "../components/Badge";
import { useDismissable } from "../hooks/useDismissable";
import { fmt } from "../utils/format";
import { isPersonalBest } from "../utils/bestEfforts";
import type { Celebration } from "../utils/runCelebration";
import type { Run } from "../types";
import type { Badge } from "../utils/badges";
import { ShareCardGate, ShareCardPreviewGate } from "./ShareCardGate";
import type { ShareCardProps } from "./ShareCardSheet";
import { canShareImage } from "../share/shareImage";
import type { ShareMoment } from "../share/moments";
import { MomentShareGate } from "./MomentShareGate";
import { db } from "../db";
import { STORAGE_KEYS } from "../constants";
import { computeBadges } from "../utils/badges";
import { readStretchLog } from "../utils/stretchSuggest";
import { track } from "../telemetry";
import { CHEERS_MAX, shownCheers } from "../live/cheerCount";

// Long enough to read a headline and one line; best-effort rows wait for a tap.
const AUTO_CLOSE_MS = 4000;
const PREVIEW_W = 126;
// The thumb that just held Finish must not dismiss this on release.
const ARM_MS = 450;

type Props = {
  celebration: Celebration;
  run: Run;
  onClose: () => void;
  // Cheers the tracker last read for this run; null = no answer (offline, no key), which shows nothing.
  cheers?: number | null | undefined;
  // What the share builder needs beyond the run; absent = no Share action.
  share?: Omit<ShareCardProps, "run" | "onClose" | "entry"> | undefined;
};

// The moment between Finish and the run summary. docs/run-celebration.md.
export function RunCelebration({ celebration, run, onClose, cheers, share }: Props) {
  const { t } = useTranslation();
  useDismissable(true, onClose);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const [armed, setArmed] = useState(false);
  const { headline, fact, efforts, confetti, rare, badge } = celebration;
  const [sharing, setSharing] = useState(false);
  const canShare = !!share && canShareImage();
  // The unlocked badge's own card; counts include this run and the stretch log, as Progress reads them.
  const [badgeMoment, setBadgeMoment] = useState<ShareMoment | null>(null);
  const shareBadge = async (b: Badge) => {
    const log = readStretchLog(await db.get(STORAGE_KEYS.STRETCH_LOG));
    const all = computeBadges([run, ...(share?.runs ?? [])], share?.participations ?? [], log);
    setBadgeMoment({ kind: "badge", badge: b, unlocked: all.filter(x => x.unlocked).length, total: all.length });
  };
  // A best effort, an unlocked badge or a card to share waits for a tap; anything else closes itself.
  const cheerCount = shownCheers(cheers);
  // The card carries the count only when there is one, so its preview redraws when a read lands.
  const shareRun = cheerCount > 0 ? { ...run, cheers: cheerCount } : run;
  const lingers = efforts.length > 0 || badge?.kind === "unlocked" || canShare || cheerCount > 0;

  useEffect(() => {
    const arm = setTimeout(() => setArmed(true), ARM_MS);
    const auto = lingers ? null : setTimeout(() => closeRef.current(), AUTO_CLOSE_MS);
    return () => { clearTimeout(arm); if (auto) clearTimeout(auto); };
  }, [lingers]);

  useEffect(() => { if (canShare) track("share_card_offered", { entry: "finish" }); }, [canShare]);

  const indoor = !run.km;
  const pace = run.km && run.durationSec ? run.durationSec / run.km : 0;
  const summary = indoor
    ? t("celebration.summaryIndoor", { dur: fmt.dur(run.durationSec) })
    : t("celebration.summary", { km: run.km, dur: fmt.dur(run.durationSec), pace: fmt.pace(pace) });
  const Icon = efforts.some(isPersonalBest) ? Trophy : rare ? Sparkles : PartyPopper;

  return (
    <>
      {confetti && <Confetti />}
      <div role="dialog" aria-modal="true" aria-labelledby="run-celebration-title"
        onClick={() => { if (armed && !sharing && !badgeMoment) onClose(); }}
        className="fixed inset-0 z-[2000] bg-slate-950/95 overflow-y-auto animate-overlay-fade">
        <div className="min-h-full flex items-center justify-center px-6"
          style={{ paddingTop: "calc(1.5rem + var(--safe-top))", paddingBottom: "calc(1.5rem + var(--safe-bottom))" }}>
        <div className="max-w-sm w-full text-center space-y-4">
          <div className="mx-auto w-16 h-16 rounded-full bg-accent/15 border border-accent/40 flex items-center justify-center animate-pop">
            <Icon size={30} className="text-accent-fg-soft" aria-hidden />
          </div>
          {rare && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-2xs font-semibold uppercase tracking-wide bg-warn-bright/15 text-warn-fg border border-warn-bright/40">
              <Sparkles size={12} aria-hidden />{t("celebration.rareTag")}
            </span>
          )}
          <h2 id="run-celebration-title" className="text-3xl font-extrabold text-fg leading-tight animate-scale-in">
            {t(headline)}
          </h2>
          {fact && <p className="text-base font-medium text-accent-fg-pale animate-slide-up">{t(fact.key, fact.vars)}</p>}
          <p className="text-sm text-fg-muted tabular-nums">{summary}</p>
          {cheerCount > 0 && (
            <p className="flex items-center justify-center gap-1.5 text-sm font-medium text-ok-fg animate-slide-up">
              <HandHeart size={16} aria-hidden />
              {cheerCount >= CHEERS_MAX ? t("celebration.cheersMax") : t("celebration.cheers", { count: cheerCount })}
            </p>
          )}
          {badge && (badge.kind === "unlocked" ? (
            <div className="flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-left animate-slide-up">
              <BadgeGlyph name={badge.badge.Icon} size={26} className="text-accent-fg-soft flex-shrink-0"/>
              <div className="min-w-0">
                <p className="text-2xs font-semibold uppercase tracking-wide text-accent-fg-soft">{t("celebration.badge.unlocked")}</p>
                <p className="text-sm font-semibold text-fg">{badge.badge.label}</p>
                {badge.more > 0 && <p className="text-xs text-fg-muted">{t("celebration.badge.more", { count: badge.more })}</p>}
              </div>
              {canShare && (
                <button type="button" aria-label={t("shareCard.badge.open")}
                  onClick={e => { e.stopPropagation(); if (armed) void shareBadge(badge.badge); }}
                  className="ml-auto shrink-0 p-2 rounded-lg text-accent-fg-soft hover:bg-accent/15 transition-colors">
                  <Share2 size={18} aria-hidden />
                </button>
              )}
            </div>
          ) : (
            <p className="flex items-center justify-center gap-1.5 text-sm text-fg-subtle">
              <BadgeGlyph name={badge.badge.Icon} size={15} className="text-accent-fg-soft flex-shrink-0"/>
              {t("celebration.badge.closer", { label: badge.badge.label, hint: badge.badge.hint })}
            </p>
          ))}
          {lingers && (
            <div className="space-y-2 text-left">
              {efforts.map(e => <EffortRow key={e.key} effort={e} />)}
            </div>
          )}
          {canShare && share && (
            <>
              <ShareCardPreviewGate {...share} run={shareRun} width={PREVIEW_W} onOpen={() => { if (armed) setSharing(true); }} />
              <button type="button" onClick={e => { e.stopPropagation(); if (armed) setSharing(true); }}
                className="w-full py-3 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-strong text-fg flex items-center justify-center gap-2">
                <Share2 size={16} aria-hidden />{t("shareCard.open")}
              </button>
            </>
          )}
          {lingers ? (
            <button onClick={e => { e.stopPropagation(); if (armed) onClose(); }}
              className={"w-full py-3 rounded-xl text-sm font-semibold " + (canShare ? "bg-raised hover:bg-raised-hover text-fg" : "bg-accent hover:bg-accent-strong text-fg")}>
              {t("celebration.continue")}
            </button>
          ) : (
            <p className="text-xs text-fg-faint">{t("celebration.tapHint")}</p>
          )}
        </div>
        </div>
      </div>
      {badgeMoment && <MomentShareGate moment={badgeMoment} entry="finish" showToast={share?.showToast} onClose={() => setBadgeMoment(null)} />}
      {sharing && share && <ShareCardGate {...share} entry="finish" run={shareRun} onClose={() => setSharing(false)} />}
    </>
  );
}
