import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RadioRow } from "./ui/RowButton";
import { Chip } from "./ui/Chip";
import { RUNS_WITH, WATCH_BRANDS } from "../utils/runsWith";
import { track } from "../telemetry";
import type { RunsWith, WatchBrand } from "../types";

type RunsWithPickerProps = {
  answer?: RunsWith | undefined;
  brand?: WatchBrand | undefined;
  from: "onboarding" | "integrations";
  // Called once the answer is complete: a watch only counts after its brand.
  onAnswer: (answer: RunsWith, brand?: WatchBrand) => void;
};

// The one question behind the recommended connection path (docs/health-integrations.md).
export function RunsWithPicker({ answer, brand, from, onAnswer }: RunsWithPickerProps) {
  const { t } = useTranslation();
  const [pick, setPick] = useState<RunsWith | undefined>(answer);
  const commit = (a: RunsWith, b?: WatchBrand) => {
    track("runs_with_answered", { answer: a, ...(b ? { brand: b } : {}), from });
    onAnswer(a, b);
  };
  const choose = (a: RunsWith) => { setPick(a); if (a !== "watch") commit(a); };

  return (
    <div className="space-y-2.5">
      <div role="radiogroup" aria-label={t("runsWith.title")} className="space-y-2">
        {RUNS_WITH.map(a => (
          <RadioRow key={a} checked={pick === a} onClick={() => choose(a)}
            title={t(`runsWith.answers.${a}.title`)} description={t(`runsWith.answers.${a}.hint`)}/>
        ))}
      </div>
      {pick === "watch" && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-fg-muted">{t("runsWith.brandTitle")}</p>
          <div className="flex flex-wrap gap-2">
            {WATCH_BRANDS.map(b => (
              <Chip key={b} size="md" on={brand === b && answer === "watch"} onClick={() => commit("watch", b)}>{t(`runsWith.brands.${b}`)}</Chip>
            ))}
          </div>
          <p className="text-xs text-fg-faint">{t("runsWith.otherHint")}</p>
        </div>
      )}
    </div>
  );
}
