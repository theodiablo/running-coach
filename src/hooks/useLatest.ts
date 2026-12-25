import { useEffect, useRef } from "react";

// A ref mirroring `value`, refreshed in an effect: for long-lived listeners and async
// callbacks that must read current state, not the render they were created in.
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => { ref.current = value; }, [value]);
  return ref;
}
