import { useTranslation } from "react-i18next";
import { Play } from "lucide-react";
import { RecorderSheet, SheetLabel, Stepper } from "../components/RecorderSheet";
import { Notice } from "../components/ui/Notice";
import { Segmented } from "../components/ui/Segmented";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { BetaBadge } from "../components/BetaBadge";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { fmt } from "../utils/format";
import { BAND_MAX, BAND_MIN, CALLOUT_FREQS, HR_WARNS, LEFT_MODES, type AudioPrefs } from "../utils/callout";
import { TextButton } from "../components/ui/TextButton";

// How the coach TALKS about today's run (docs/guided-workouts.md). It has no
// targets of its own: pace and heart rate come from the workout, which this
// sheet only links back to.

export function AudioGuideSheet({ on, prefs, pace, hr, hasHrSensor, sample, onToggle, onPrefs, onEditWorkout, onHear, onClose }: {
  on: boolean;
  prefs: AudioPrefs;
  pace: number | null;
  hr: { lo: number; hi: number } | null;
  hasHrSensor: boolean;
  sample: string;
  onToggle: () => void;
  onPrefs: (prefs: AudioPrefs) => void;
  onEditWorkout: () => void;
  onHear: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<AudioPrefs>) => onPrefs({ ...prefs, ...patch });
  const targets = [pace ? `${fmt.pace(pace)} /km` : "", hr ? t("tracker.audio.heartRange", { lo: hr.lo, hi: hr.hi }) : ""].filter(Boolean).join(" · ");
  const hrWarnUsable = !!hr && hasHrSensor;
  const parts = ["pace", "hr", "dist"] as const;

  return (
    <RecorderSheet title={t("tracker.audio.title")} onClose={onClose}
      badge={<BetaBadge label={t("app.beta")} />}
      headerRight={<ToggleSwitch on={on} onToggle={onToggle} label={t("tracker.audio.title")} />}>
      <Notice tone="warn">{t("tracker.audio.betaNote", { button: t("feedback.button") })}</Notice>
      {!on ? (
        <p className="py-6 text-center text-sm text-fg-muted">{t("tracker.audio.offBody")}</p>
      ) : (
        <>
          <div className="rounded-xl bg-page px-3 py-2.5 text-xs text-fg-subtle space-y-1">
            <p>{targets ? t("tracker.audio.against", { targets }) : t("tracker.audio.noTargets")}</p>
            <TextButton tone="accent-soft" strong onClick={onEditWorkout}>
              {t(targets ? "tracker.audio.changeRun" : "tracker.audio.addTarget")}
            </TextButton>
          </div>

          <SheetLabel>{t("tracker.audio.every")}</SheetLabel>
          <Segmented variant="track-inset" size="sm" label={t("tracker.audio.every")} value={prefs.freq} onChange={freq => set({ freq })}
            options={CALLOUT_FREQS.map(f => ({ value: f, label: f === "km" ? t("tracker.audio.eachKm") : f >= 120 ? `${f / 60} min` : `${f} s` }))} />
          <p className="text-xs text-fg-muted">{t("tracker.audio.stepsAlways")}</p>

          <SheetLabel>{t("tracker.audio.leeway")}</SheetLabel>
          <Stepper name={t("tracker.audio.leewayName")} muted={!pace}
            value={pace ? `± ${prefs.band} s` : t("tracker.audio.noPace")}
            onStep={dir => set({ band: Math.min(BAND_MAX, Math.max(BAND_MIN, prefs.band + dir * 5)) })} />

          <SheetLabel>{t("tracker.audio.hrWarn")}</SheetLabel>
          <Segmented variant="track-inset" size="sm" label={t("tracker.audio.hrWarn")} value={prefs.hrWarn} disabled={!hrWarnUsable}
            onChange={hrWarn => set({ hrWarn })}
            options={HR_WARNS.map(w => ({ value: w, label: t("tracker.audio.hrWarnOpt." + w) }))} />
          <p className="text-xs text-fg-muted">
            {!hasHrSensor ? t("tracker.audio.hrNeedsSensor") : !hr ? t("tracker.audio.hrNeedsTarget") : t("tracker.audio.hrRightAway")}
          </p>

          <SheetLabel>{t("tracker.audio.readOut")}</SheetLabel>
          <div className="flex flex-wrap gap-2">
            {parts.map(k => (
              <Chip key={k} size="pill" on={prefs.say[k]} onClick={() => set({ say: { ...prefs.say, [k]: !prefs.say[k] } })}>
                {t("tracker.audio.part." + k)}
              </Chip>
            ))}
          </div>

          <SheetLabel>{t("tracker.audio.left.title")}</SheetLabel>
          <Segmented variant="track-inset" size="sm" label={t("tracker.audio.left.title")} value={prefs.say.left}
            onChange={left => set({ say: { ...prefs.say, left } })}
            options={LEFT_MODES.map(m => ({ value: m, label: t("tracker.audio.left." + m) }))} />
          <p className="text-xs text-fg-muted">{t("tracker.audio.left.hint." + prefs.say.left)}</p>
          <div className="flex items-start gap-2 rounded-xl bg-page px-3 py-2.5">
            <p className="flex-1 text-xs italic text-fg-subtle">{sample ? `“${sample}”` : t("tracker.audio.nothingSelected")}</p>
            <Button variant="outline" size="sm" className="shrink-0" onClick={onHear} disabled={!sample}>
              <Play size={12} />{t("tracker.audio.hear")}
            </Button>
          </div>
        </>
      )}
    </RecorderSheet>
  );
}
