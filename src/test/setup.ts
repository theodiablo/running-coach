import { vi } from "vitest";

// Non-isolated workers share one module registry across files: start each file
// on a fresh graph so a suite's vi.mock is not defeated by an earlier import.
vi.resetModules();
const { initI18n } = await import("../i18n");

// English strings are the test fixture: init i18n once so every component and
// t()-backed helper renders the same text the assertions were written against.
void initI18n("en");

// jsdom has no layout, so window.scrollTo logs "Not implemented" for anything
// that scrolls the page (the header's back-to-Home). Stub it to a no-op.
// Pure-logic `.ts` suites run in the node environment, which has no window.
if (typeof window !== "undefined") window.scrollTo = () => {};

// jsdom has no matchMedia; stub a "no reduced motion" default so
// usePrefersReducedMotion (and anything media-query driven) works under test.
// Individual tests can override window.matchMedia to exercise the other branch.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// jsdom 31.1+ implements pointer capture and throws for a synthetic pointerdown with no live pointer.
if (typeof Element !== "undefined") {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => false;
}
