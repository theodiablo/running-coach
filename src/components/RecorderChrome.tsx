import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ConfirmButtons } from "./ModalPrimitives";
import { Button } from "./ui/Button";
import { Modal } from "./ui/Modal";

// The parts both recorders (LiveRunTracker, IndoorTracker) render identically.
// They stay separate screens on purpose — see IndoorTracker's header comment —
// but these three are the same control, and a change to one has to reach both.

const CTRL_CLS = "flex-1 flex items-center justify-center gap-2 py-4 rounded-2xl text-base font-semibold transition-[background-color,transform] active:scale-95 disabled:opacity-50 disabled:active:scale-100 ";

// Large, glove-friendly control button.
export function Ctrl({ onClick, color, children, disabled = false }: {
  onClick: () => void; color: string; children: ReactNode; disabled?: boolean;
}) {
  return (
    // oxlint-disable-next-line local/no-raw-button -- the recorders' large mid-run control
    <button onClick={onClick} disabled={disabled} className={CTRL_CLS + color}>
      {children}
    </button>
  );
}

export const HOLD_MS = 1500;

// Ctrl that fires only after a sustained press, for the one control a slipped thumb
// can't take back (Finish tears down the recording). A short tap swaps the label for
// the hint rather than failing silently. Pointer capture keeps a sliding finger
// counting; anything ending the press early cancels it.
export function HoldCtrl({ onHold, color, children, hint, holdMs = HOLD_MS }: {
  onHold: () => void; color: string; children: ReactNode; hint: string; holdMs?: number;
}) {
  const [holding, setHolding] = useState(false);
  const [hinting, setHinting] = useState(false);
  const fire = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintOff = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Read at fire time, not press time: a press outlives a render, and the
  // callback closes over the stats the telemetry payload quotes.
  const latest = useRef(onHold);
  useEffect(() => { latest.current = onHold; });

  useEffect(() => () => {
    if (fire.current) clearTimeout(fire.current);
    if (hintOff.current) clearTimeout(hintOff.current);
  }, []);

  const start = () => {
    if (fire.current) return;
    setHolding(true);
    setHinting(false);
    if (hintOff.current) { clearTimeout(hintOff.current); hintOff.current = null; }
    fire.current = setTimeout(() => {
      fire.current = null;
      setHolding(false);
      latest.current();
    }, holdMs);
  };
  // Released early: nothing happens to the run, and the button says why.
  const cancel = () => {
    if (!fire.current) return;
    clearTimeout(fire.current);
    fire.current = null;
    setHolding(false);
    setHinting(true);
    if (hintOff.current) clearTimeout(hintOff.current);
    hintOff.current = setTimeout(() => setHinting(false), 2000);
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    start();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.repeat || (e.key !== " " && e.key !== "Enter")) return;
    e.preventDefault(); // Enter/Space would otherwise also click the button
    start();
  };
  const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === " " || e.key === "Enter") cancel();
  };
  // A screen reader activates a button by clicking its accessibility node: no
  // pointer, no key, `detail` 0. There is no press to hold, so that activation
  // IS the confirmation — without this the button is simply inert, and a
  // started recording has no other way to end.
  const onClick = (e: { detail: number }) => { if (e.detail === 0) latest.current(); };

  return (
    // oxlint-disable-next-line local/no-raw-button -- hold-to-confirm control
    <button
      onPointerDown={onPointerDown} onPointerUp={cancel} onPointerCancel={cancel}
      onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={cancel} onClick={onClick}
      className={CTRL_CLS + color + " relative overflow-hidden touch-none"}>
      {/* Informative progress, not decoration — so it's exempt from the global
          reduced-motion block (src/index.css), like the spinner. Inline transform:
          Tailwind v4's scale-x-* sets `scale`, which this transition ignores. */}
      <span aria-hidden="true" data-testid="hold-fill"
        className="hold-fill absolute inset-0 origin-left bg-scrim/25"
        style={{ transform: `scaleX(${holding ? 1 : 0})`, transitionProperty: "transform", transitionTimingFunction: "linear", transitionDuration: holding ? `${holdMs}ms` : "0ms" }} />
      <span aria-live="polite" className="relative flex items-center justify-center gap-2">
        {hinting ? hint : children}
      </span>
      <span className="sr-only">{hint}</span>
    </button>
  );
}

// Pre-start countdown. Tapping anywhere cancels; the digit remounts per tick
// (via `key`) so the animation re-fires.
export function CountdownOverlay({ count, onCancel }: { count: number; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    // oxlint-disable-next-line local/no-raw-button -- full-screen countdown, a tap anywhere cancels
    <button type="button" onClick={onCancel} aria-label={t("common.cancel")}
      className="absolute inset-0 z-[1100] flex items-center justify-center bg-page/85">
      <span key={count} aria-live="assertive"
        className="text-8xl font-extrabold text-accent-fg tabular-nums animate-countdown">
        {count > 0 ? count : t("tracker.countdown.go")}
      </span>
    </button>
  );
}

// Throwing away a recording. In the DOM, never window.confirm (see CLAUDE.md):
// the Android back gesture routes here, and a native dialog raised as the
// activity backgrounds never answers.
export function DiscardConfirm({ message, onCancel, onAccept }: {
  message: string; onCancel: () => void; onAccept: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onCancel} label={message}>
      <p className="text-sm text-fg-soft">{message}</p>
      <ConfirmButtons cancelLabel={t("common.cancel")} acceptLabel={t("tracker.controls.discard")}
        onCancel={onCancel} onAccept={onAccept} />
    </Modal>
  );
}

// The recorder's one header exit, top left in every state: it closes an idle
// recorder and minimizes a started one, so leaving never costs the run.
export function RecorderExitBtn({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button variant="ghost" size="sm" iconOnly className="-ml-1.5" onClick={onClick} aria-label={label}>
      <ChevronDown size={20} />
    </Button>
  );
}

// The way back into a minimized recording, pinned just above the bottom nav.
export function MinimizedRecorderBar({ state, title, detail, onOpen }: {
  state: "idle" | "tracking" | "paused" | "stopped"; title: string; detail: string; onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    // oxlint-disable-next-line local/no-raw-button -- minimized recorder bar
    <button type="button" onClick={onOpen}
      className="fixed inset-x-3 z-30 flex items-center gap-2.5 px-3.5 py-3 rounded-2xl bg-surface border border-accent/50 shadow-lg text-left active:scale-[0.98] transition-transform animate-slide-up"
      style={{ bottom: "calc(64px + var(--safe-bottom) + 0.75rem)" }}>
      {state === "tracking" ? (
        <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
          <span className="absolute inline-flex h-full w-full rounded-full bg-danger-fg opacity-75 animate-ping" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger" />
        </span>
      ) : (
        <span className={"h-2.5 w-2.5 rounded-full shrink-0 " + (state === "paused" ? "bg-warn-bright" : "bg-ok-bright")} aria-hidden />
      )}
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-fg truncate">{title}</span>
        <span className="block text-xs text-fg-muted tabular-nums truncate">{detail}</span>
      </span>
      <span className="flex items-center gap-1 text-xs font-semibold text-accent-fg-soft shrink-0">
        {t("tracker.minimize.open")}<ChevronUp size={16} />
      </span>
    </button>
  );
}
