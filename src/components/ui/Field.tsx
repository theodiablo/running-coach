import type { ReactNode } from "react";
import { LABEL_CLS } from "../../constants";

type FieldProps = {
  /** The control's id; the error and hint lines get `${id}-err` / `${id}-hint` for aria-describedby. */
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** Label + control + the error rendered on the field, never as a banner above the form. */
export function Field({ id, label, hint, error, className, children }: FieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className={LABEL_CLS}>{label}</label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="text-2xs text-fg-faint mt-1">{hint}</p>}
      {error && <p id={`${id}-err`} className="text-xs text-danger-fg mt-1">{error}</p>}
    </div>
  );
}
