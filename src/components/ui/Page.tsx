import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft } from "lucide-react";
import { useDismissable } from "../../hooks/useDismissable";
import { cx } from "./cx";

type PageProps = {
  title: ReactNode;
  /** Back arrow, Android back and Escape. Registered here so a stacked page pops one level (LIFO). */
  onBack: () => void;
  /** `over` stacks above another full-screen page (a settings sub-page over the hub). */
  layer?: "base" | "over";
  /** Trailing header slot (an action button). */
  action?: ReactNode;
  children: ReactNode;
};

/** A full-screen surface with a back header, safe-area padding and a scrolling, width-capped body. */
export function Page({ title, onBack, layer = "base", action, children }: PageProps) {
  const { t } = useTranslation();
  useDismissable(true, onBack);
  return (
    <div className={cx("fixed inset-0 bg-page flex flex-col animate-slide-up", layer === "over" ? "z-[60]" : "z-50")}>
      <header className="flex items-center gap-2 px-4 border-b border-line-subtle shrink-0"
        style={{ height: "calc(44px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        <button type="button" onClick={onBack} aria-label={t("common.back")} className="text-fg-muted hover:text-fg -ml-1 p-1 rounded-lg focus-visible:outline-2 focus-visible:outline-accent-fg">
          <ChevronLeft size={20} />
        </button>
        <span className="text-sm font-semibold flex-1 min-w-0 truncate">{title}</span>
        {action}
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-lg mx-auto p-4 space-y-5" style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
          {children}
        </div>
      </div>
    </div>
  );
}
