import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "./cx";

type DisclosureProps = {
  title: ReactNode;
  children: ReactNode;
  /** Layout only, on the wrapper. */
  className?: string;
};

/** A bordered row that unfolds a section of the page under it. Closed on mount; children render only while open. */
export function Disclosure({ title, children, className }: DisclosureProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={className}>
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} {...(open && { "aria-controls": id })}
        className={"w-full flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3 text-left text-sm font-semibold text-fg-subtle transition-colors hover:border-line-hover "
          + "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-fg"}>
        <span>{title}</span>
        <ChevronDown size={18} aria-hidden className={cx("shrink-0 text-fg-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && <div id={id} className="pt-4">{children}</div>}
    </div>
  );
}
