import { useTranslation } from "react-i18next";
import { INPUT_CLS, LABEL_CLS } from "../constants";
import { isNative } from "../native";

export const WHY_MAX = 80;

type WhyFieldProps = { value: string; onChange: (value: string) => void; race: boolean };

// The runner's own reason, in their words (docs/motivation.md, Part 4). Optional; says where it will show.
export function WhyField({ value, onChange, race }: WhyFieldProps) {
  const { t } = useTranslation();
  return (
    <div>
      <label htmlFor="why-field" className={LABEL_CLS}>{t(race ? "reminders.why.labelRace" : "reminders.why.labelOpen")}</label>
      <input id="why-field" type="text" value={value} maxLength={WHY_MAX} placeholder={t("reminders.why.placeholder")}
        onChange={e => onChange(e.target.value)} className={INPUT_CLS}/>
      <p className="text-fg-faint text-xs mt-1">{t(isNative ? "reminders.why.hint" : "reminders.why.hintWeb")}</p>
    </div>
  );
}
