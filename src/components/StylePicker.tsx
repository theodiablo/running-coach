import { useTranslation } from "react-i18next";
import { Tag } from "./ui/Tag";
import { STYLE_IDS, styleMeta, type StyleId } from "../utils/planStyles";
import { RUNWALK_RUN_OPTIONS, RUNWALK_WALK_OPTIONS, type RunWalkConfig } from "../utils/runwalk";
import { fmt } from "../utils/format";
import { Chip } from "./ui/Chip";

// Radio-card picker for the training style, shared by PlanView's forms and the onboarding
// wizard. `recommended` tags the profile-derived suggestion from recommendStyle. The Run/Walk
// card opens its ratio control when selected, the one place the ratio is set.
type StylePickerProps = {
  value: StyleId;
  onChange: (style: StyleId) => void;
  recommended?: StyleId | null;
  runWalk?: RunWalkConfig;
  onRunWalkChange?: (cfg: RunWalkConfig) => void;
  /** Show only the picked style (with its ratio control), for a screen that offers the rest on request. */
  onlyPicked?: boolean;
};

function RatioRow({ label, value, options, onChange }: {
  label: string; value: number; options: number[]; onChange: (sec: number) => void;
}) {
  return (
    <div>
      <p className="text-2xs text-fg-muted mb-1.5">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map(sec => (
          <Chip key={sec} variant="solid" on={sec === value} onClick={() => onChange(sec)}>
            {fmt.interval(sec)}
          </Chip>
        ))}
      </div>
    </div>
  );
}

export function StylePicker({ value, onChange, recommended, runWalk, onRunWalkChange, onlyPicked = false }: StylePickerProps) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={t("onboarding.styleLabel")} className="space-y-2">
      {(STYLE_IDS as StyleId[]).filter(id => !onlyPicked || id === value).map(id => {
        const meta = styleMeta(id);
        const selected = id === value;
        const cardCls = "w-full text-left rounded-xl border p-3 transition-colors " +
          (selected ? "bg-accent/15 border-accent" : "bg-surface border-line-strong hover:border-line-hover");
        const showRatio = selected && id === "runwalk" && runWalk && onRunWalkChange;
        return (
          <div key={id} className={cardCls}>
            {/* oxlint-disable-next-line local/no-raw-button -- radio header inside a card that holds its own explainer link */}
            <button type="button" role="radio" aria-checked={selected} onClick={() => onChange(id)} className="w-full text-left rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg">
              <div className="flex items-center gap-2">
                <span className={"text-sm font-semibold " + (selected ? "text-accent-fg-soft" : "text-fg")}>{meta.label}</span>
                {recommended === id && (
                  <Tag tone="accent" className="shrink-0">{t("styles.recommended")}</Tag>
                )}
              </div>
              <p className="text-xs text-fg-muted mt-1 leading-snug">{meta.blurb}</p>
            </button>
            {showRatio && (
              <div className="mt-3 pt-3 border-t border-accent/25 space-y-3">
                <p className="text-xs font-semibold text-fg-soft">{t("styles.runWalk.title")}</p>
                <RatioRow label={t("styles.runWalk.runLabel")} value={runWalk.runSec}
                  options={RUNWALK_RUN_OPTIONS} onChange={sec => onRunWalkChange({ ...runWalk, runSec: sec })}/>
                <RatioRow label={t("styles.runWalk.walkLabel")} value={runWalk.walkSec}
                  options={RUNWALK_WALK_OPTIONS} onChange={sec => onRunWalkChange({ ...runWalk, walkSec: sec })}/>
                <p className="text-2xs text-fg-faint leading-snug">{t("styles.runWalk.note")}</p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
