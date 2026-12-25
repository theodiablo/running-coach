import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToday } from "./useToday";

function Today() {
  return <p>{useToday()}</p>;
}

const setVisibility = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("useToday", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  it("reads the local day", () => {
    vi.setSystemTime(new Date(2026, 4, 12, 9, 30));
    render(<Today/>);
    expect(screen.getByText("2026-05-12")).toBeTruthy();
  });

  it("turns over at local midnight without any other render", () => {
    vi.setSystemTime(new Date(2026, 4, 12, 23, 59, 30));
    render(<Today/>);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText("2026-05-13")).toBeTruthy();
  });

  it("catches up when the app returns to the foreground on a later day", () => {
    vi.setSystemTime(new Date(2026, 4, 12, 22, 0));
    render(<Today/>);
    setVisibility("hidden");
    // A suspended device fires no timers: only the clock moves.
    vi.setSystemTime(new Date(2026, 4, 14, 7, 0));
    act(() => { setVisibility("visible"); });
    expect(screen.getByText("2026-05-14")).toBeTruthy();
  });

  it("stops listening once unmounted", () => {
    vi.setSystemTime(new Date(2026, 4, 12, 12, 0));
    const remove = vi.spyOn(document, "removeEventListener");
    const { unmount } = render(<Today/>);
    unmount();
    expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    remove.mockRestore();
  });
});
