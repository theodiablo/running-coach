import { useRef } from "react";
import { canonicalDur, formatDur, normalizeDur } from "../utils/runForm";

type Props = {
  id?: string | undefined;
  value: string;
  onChange: (digits: string) => void;
  onCommit?: ((digits: string) => void) | undefined;
  className?: string | undefined;
  placeholder?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
  // For an always-prefilled field: the first digit replaces the value instead of appending to it.
  selectOnFocus?: boolean | undefined;
};

// One masked duration field: digits fill from the right (4300 → 43:00), as a watch face reads.
// Append/backspace only, caret pinned to the end, so there is no caret arithmetic to get wrong.
export function DurationInput({ id, value, onChange, onCommit, className, placeholder, selectOnFocus, ...aria }: Props) {
  const ref = useRef<HTMLInputElement | null>(null);
  // A tap's own click can collapse the focus-time selection (WebKit), so that first click re-selects.
  const selectPending = useRef(false);
  const pinEnd = () => requestAnimationFrame(() => {
    const el = ref.current;
    if (!el || el.selectionStart !== el.selectionEnd) return;
    el.setSelectionRange(el.value.length, el.value.length);
  });
  return (
    <input id={id} ref={ref} type="text" inputMode="numeric" autoComplete="off"
      placeholder={placeholder} value={formatDur(value)} {...aria}
      // Settled on blur, not per digit: mid-entry "1571" is half of 1:57:13, not 15:71.
      onChange={e => { onChange(normalizeDur(e.target.value)); pinEnd(); }}
      onBlur={() => { selectPending.current = false; const c = canonicalDur(value); if (c !== value) onChange(c); onCommit?.(c); }}
      onKeyDown={e => {
        // Over a selection the browser's own delete is what makes select-all-then-retype work.
        const el = e.currentTarget;
        if (e.key === "Enter" && onCommit) { el.blur(); return; }
        if (e.key !== "Backspace" || el.selectionStart !== el.selectionEnd) return;
        e.preventDefault();
        onChange(value.slice(0, -1));
      }}
      onFocus={e => {
        if (selectOnFocus) { e.currentTarget.select(); selectPending.current = true; }
        pinEnd();
      }}
      onClick={e => {
        if (selectPending.current) { selectPending.current = false; e.currentTarget.select(); return; }
        pinEnd();
      }}
      className={className}/>
  );
}
