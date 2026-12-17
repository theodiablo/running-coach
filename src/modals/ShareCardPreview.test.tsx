import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { ShareCardPreview } from "./ShareCardPreview";
import type { SettingsState } from "../types";

const drawCard = vi.hoisted(() => vi.fn());
vi.mock("../share/drawCard", async (orig) => ({ ...(await orig<typeof import("../share/drawCard")>()), drawCard }));
vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); drawCard.mockReset(); });

const preview = (onOpen = vi.fn(), onBackdrop = vi.fn()) => render(
  <div onClick={onBackdrop}>
    <ShareCardPreview width={126} onOpen={onOpen} run={{ date: "2026-11-20", km: 5, durationSec: 1800 }} runs={[]} plan={null}
      settings={{} as SettingsState} participations={[]} points={null} />
  </div>,
);

describe("ShareCardPreview", () => {
  it("opens the builder on a tap, without closing the screen under it", () => {
    const onOpen = vi.fn(), onBackdrop = vi.fn();
    const { container } = preview(onOpen, onBackdrop);
    fireEvent.click(container.querySelector("button")!);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onBackdrop).not.toHaveBeenCalled();
  });

  it("is a pointer shortcut: the Share button next to it is the one control a screen reader meets", () => {
    const { container } = preview();
    const card = container.querySelector("button")!;
    expect(card).toHaveAttribute("aria-hidden", "true");
    expect(card).toHaveAttribute("tabindex", "-1");
  });

  it("stays blank when the card can't be drawn, instead of taking the finish screen down", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as unknown as CanvasRenderingContext2D);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    drawCard.mockImplementation(() => { throw new Error("bad stat"); });
    const { container } = preview();
    await waitFor(() => expect(drawCard).toHaveBeenCalled());
    expect(container.querySelector("canvas")).toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith("share preview failed", expect.any(Error));
  });
});
