import { useTranslation } from "react-i18next";
import { Field } from "./ui/Field";
import { INPUT_CLS } from "../constants";
import { isNative } from "../native";

export const WHY_MAX = 80;

type WhyFieldProps = { value: string; onChange: (value: string) => void; race: boolean };

// The runner's own reason, in their words (docs/motivation.md, Part 4). Optional; says where it will show.
export function WhyField({ value, onChange, race }: WhyFieldProps) {
  const { t } = useTranslation();
  return (
    <Field id="why-field" label={t(race ? "reminders.why.labelRace" : "reminders.why.labelOpen")} hint={t(isNative ? "reminders.why.hint" : "reminders.why.hintWeb")}>
      <input id="why-field" type="text" value={value} maxLength={WHY_MAX} placeholder={t("reminders.why.placeholder")}
        aria-describedby="why-field-hint" onChange={e => onChange(e.target.value)} className={INPUT_CLS}/>
    </Field>
  );
}
