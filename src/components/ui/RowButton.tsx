import type { ButtonHTMLAttributes, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "./cx";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-accent-fg ";
const FOCUS_OUT = FOCUS + "focus-visible:outline-offset-2";
// A flush row sits in a Card that clips: its ring is drawn inside.
const FOCUS_IN = FOCUS + "focus-visible:-outline-offset-2";

type RowContentProps = { icon?: ReactNode; title: ReactNode; description?: ReactNode };

function RowContent({ icon, title, description }: RowContentProps) {
  return (
    <>
      {icon && <span className="w-5 flex justify-center shrink-0">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-fg-soft">{title}</span>
        {description && <span className="block text-xs text-fg-muted mt-0.5 break-words">{description}</span>}
      </span>
    </>
  );
}

type RowVariant = "list" | "inset" | "boxed";
const ROW: Record<RowVariant, string> = {
  list: "p-4 hover:bg-raised/40",
  inset: "px-3 py-2.5 rounded-xl bg-page/50 hover:bg-page",
  boxed: "px-4 py-3 rounded-xl bg-raised/60 hover:bg-raised border border-line-strong",
};

type RowButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "title"> & RowContentProps & {
  /** `list`: a flush row inside a Card (menus). `inset`: a well among a Card's other controls. `boxed`: a standalone bordered choice (sheets). */
  variant?: RowVariant;
  /** Trailing slot; `list` and `inset` rows default to a chevron. Pass null for none. */
  trailing?: ReactNode;
  className?: string;
};

/** A tappable row that leads somewhere or picks an action: icon, title, one line of description. */
export function RowButton({ icon, title, description, variant = "list", trailing, className, type = "button", ...rest }: RowButtonProps) {
  const end = trailing !== undefined ? trailing : variant !== "boxed" ? <ChevronRight size={16} className="text-fg-faint shrink-0" /> : null;
  return (
    <button type={type} {...rest}
      className={cx("w-full flex items-center gap-3 text-left transition-colors disabled:opacity-50", variant === "list" ? FOCUS_IN : FOCUS_OUT,
        ROW[variant], className)}>
      <RowContent icon={icon} title={title} description={description} />
      {end}
    </button>
  );
}

type RadioRowProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "title" | "role" | "aria-checked"> & RowContentProps & {
  checked: boolean;
  className?: string;
};

/** One option of a radiogroup with a title and a hint. Wrap a set in `role="radiogroup"` with an aria-label. */
export function RadioRow({ icon, title, description, checked, className, type = "button", ...rest }: RadioRowProps) {
  return (
    <button type={type} role="radio" aria-checked={checked} {...rest}
      className={cx("w-full flex items-center gap-3 min-h-14 px-3.5 py-2.5 rounded-xl border text-left transition-colors", FOCUS_OUT,
        checked ? "border-accent bg-accent/10" : "border-line-strong hover:border-line-hover", className)}>
      <span aria-hidden className={cx("shrink-0 w-5 h-5 rounded-full box-border", checked ? "border-6 border-accent" : "border-2 border-line-hover")} />
      <RowContent icon={icon} title={title} description={description} />
    </button>
  );
}
