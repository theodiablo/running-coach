import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import { AudioHint } from "./AudioHint";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

let fire: (visible: boolean) => void = () => {};
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (e: { isIntersecting: boolean }[]) => void) { fire = v => cb([{ isIntersecting: v }]); }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AudioHint", () => {
  it("is spent only once it has been on screen, and only once", () => {
    const onSeen = vi.fn();
    render(<AudioHint active onSeen={onSeen} />);
    expect(screen.getByText("tracker.audioHint")).toBeTruthy();
    expect(onSeen).not.toHaveBeenCalled();
    act(() => fire(false));
    expect(onSeen).not.toHaveBeenCalled();
    act(() => fire(true));
    act(() => fire(true));
    expect(onSeen).toHaveBeenCalledTimes(1);
  });

  it("is not spent while inactive (the recorder minimized)", () => {
    const onSeen = vi.fn();
    render(<AudioHint active={false} onSeen={onSeen} />);
    act(() => fire(true));
    expect(onSeen).not.toHaveBeenCalled();
  });
});
