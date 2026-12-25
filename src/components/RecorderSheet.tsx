import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useBackdropClose } from "../hooks/useBackdropClose";
import { useDismissable } from "../hooks/useDismissable";
import { Button } from "./ui/Button";

// The bottom sheet every recorder setting opens into (today's run, audio
// guidance, live sharing). Above the tracker and its map, below ModalOverlay so
// a confirm raised from inside a sheet still lands on top.
export function RecorderSheet({ title, badge, headerRight, onClose, children }: {
  title: string;
  badge?: ReactNode;
  headerRight?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  useDismissable(true, onClose);
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 z-[1500] flex items-end bg-scrim/60 animate-overlay-fade" {...backdrop}>
      <div role="dialog" aria-label={title} onClick={e => e.stopPropagation()}
        className="w-full max-h-[90%] flex flex-col bg-surface border-t border-line rounded-t-2xl animate-slide-up"
        style={{ paddingBottom: "calc(1rem + var(--safe-bottom))" }}>
        <div className="px-4 pt-2.5 pb-2 space-y-2">
          <div className="w-9 h-1 rounded-full bg-raised-hover mx-auto" />
          <div className="flex items-center gap-3">
            <h3 className="flex flex-1 items-center gap-2 text-base font-bold text-fg">{title}{badge}</h3>
            {headerRight}
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 space-y-3">{children}</div>
        <div className="px-4 pt-3">
          <Button size="lg" fullWidth onClick={onClose}>{t("common.done")}</Button>
        </div>
      </div>
    </div>
  );
}

/** − value + row; `onStep` gets ±1. */
export function Stepper({ name, value, onStep, muted, children }: {
  name: string;
  value: ReactNode;
  onStep: (dir: 1 | -1) => void;
  muted?: boolean;
  /** Extra control under the name (a unit switch). */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 rounded-xl bg-page pl-3 pr-1.5 py-1.5">
      <div className="flex-1 min-w-0">
        <p className="text-sm text-fg-subtle">{name}</p>
        {children}
      </div>
      {/* oxlint-disable-next-line local/no-raw-button -- square stepper key on the surface fill, which Button does not have */}
      <button onClick={() => onStep(-1)} aria-label={t("tracker.setup.decrease", { name })}
        className="w-9 h-9 rounded-lg bg-surface hover:bg-raised text-lg text-fg-strong">−</button>
      <span className={"min-w-[88px] text-center text-sm tabular-nums " + (muted ? "text-fg-faint" : "font-semibold text-fg")}>{value}</span>
      {/* oxlint-disable-next-line local/no-raw-button -- square stepper key on the surface fill, which Button does not have */}
      <button onClick={() => onStep(1)} aria-label={t("tracker.setup.increase", { name })}
        className="w-9 h-9 rounded-lg bg-surface hover:bg-raised text-lg text-fg-strong">+</button>
    </div>
  );
}

export function SheetLabel({ children }: { children: ReactNode }) {
  return <p className="text-2xs font-semibold uppercase tracking-wide text-fg-muted pt-1">{children}</p>;
}
