import { useSyncExternalStore } from "react";
import { ymd } from "../utils/format";

const readToday = () => ymd(new Date());

// Wakes subscribers just after local midnight and on return to the foreground;
// React re-reads the day and re-renders only if it changed.
function subscribe(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(() => { onChange(); arm(); }, midnight.getTime() - now.getTime() + 1000);
  };
  const onVisible = () => { if (document.visibilityState === "visible") onChange(); };
  arm();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

/** Today's local date (YYYY-MM-DD), kept current across midnight and app resumes. Read it here, never `new Date()` in render. */
export function useToday(): string {
  return useSyncExternalStore(subscribe, readToday, readToday);
}

/** Local midnight of a YYYY-MM-DD day, for helpers that take a Date. */
export const dayStart = (day: string) => new Date(day + "T00:00:00");
