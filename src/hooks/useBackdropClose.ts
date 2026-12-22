import { useRef, type MouseEvent, type PointerEvent } from "react";

/** Backdrop handlers that close only when the press began on the backdrop: a text selection dragged out of the panel ends in a click there too. */
export function useBackdropClose(onClose: () => void) {
  const fromPanel = useRef(false);
  return {
    onPointerDown: (e: PointerEvent) => { fromPanel.current = e.target !== e.currentTarget; },
    onClick: (e: MouseEvent) => { if (e.target === e.currentTarget && !fromPanel.current) onClose(); },
  };
}
