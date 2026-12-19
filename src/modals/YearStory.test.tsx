import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { YearStoryGate } from "./YearStoryGate";
import { dismissTop } from "../utils/backDismiss";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import { shareRenderedCard } from "../share/exportCard";
import * as shareImage from "../share/shareImage";
import type { Participation, Run } from "../types";

vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));
vi.mock("../share/shareEvents", () => ({ shareOpened: vi.fn(), shareHandedOff: vi.fn(), shareClosed: vi.fn() }));
vi.mock("../share/exportCard", () => ({ shareRenderedCard: vi.fn() }));

beforeAll(() => {
  // jsdom has no canvas: the story must still page and share (the picture just stays blank).
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });

const Y = 2026;
const run = (date: string, km: number): Run => ({ id: date, date, type: "EASY", km, durationSec: km * 360 }) as unknown as Run;
const RUNS = ["02-03", "03-10", "05-04", "08-15", "10-20", "10-27"].map((m, i) => run(`${Y}-${m}`, 5 + i));
const PARTS = [{ status: "done", raceDate: `${Y}-05-04`, label: "Semi de Boulogne" }] as Participation[];

const setup = (over: Partial<React.ComponentProps<typeof YearStoryGate>> = {}) => {
  const onClose = vi.fn();
  const showToast = vi.fn();
  render(<YearStoryGate runs={RUNS} participations={PARTS} stretch={null} year={Y} today={`${Y}-12-18`} showToast={showToast} onClose={onClose} {...over} />);
  return { onClose, showToast };
};
const live = () => document.querySelector("[aria-live=polite]")!.textContent ?? "";
const next = () => screen.getByRole("button", { name: "Next" });
const prev = () => screen.getByRole("button", { name: "Previous" });
const pageCount = () => Number(screen.getByRole("progressbar").getAttribute("aria-valuemax"));
const goLast = () => { for (let i = 0; i < pageCount() - 1; i++) fireEvent.click(next()); };

describe("YearStory", () => {
  it("opens on the opener, counts the open once, and reads each page to a screen reader", async () => {
    setup();
    await screen.findByRole("dialog", { name: "Your 2026 in review" });
    expect(live()).toContain("Page 1 of");
    expect(live()).toContain("Here is your year of running");
    await waitFor(() => expect(shareOpened).toHaveBeenCalledTimes(1));
    expect(shareOpened).toHaveBeenCalledWith("story", "year");
  });

  it("moves with the tap zones and the progress follows", async () => {
    setup();
    await screen.findByRole("dialog");
    expect(prev()).toBeDisabled();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
    fireEvent.click(next());
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("2");
    expect(live()).toMatch(/^Page 2 of \d+\. 4\d km over 6 runs/);
    fireEvent.click(prev());
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
  });

  it("never reads past the last page when the page set shrinks", async () => {
    const { rerender } = render(<YearStoryGate runs={RUNS} participations={PARTS} stretch={null} year={Y} today={`${Y}-12-18`} showToast={vi.fn()} onClose={vi.fn()} />);
    await screen.findByRole("dialog");
    goLast();
    const before = pageCount();
    rerender(<YearStoryGate runs={RUNS} participations={[]} stretch={null} year={Y} today={`${Y}-12-18`} showToast={vi.fn()} onClose={vi.fn()} />);
    const after = pageCount();
    expect(after).toBeLessThan(before);
    const now = Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"));
    expect(now).toBeLessThanOrEqual(after);
    expect(live()).toContain(`Page ${after} of ${after}`);
  });

  it("moves with the arrow keys", async () => {
    setup();
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(live()).toContain("Page 2 of");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(live()).toContain("Page 1 of");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(live()).toContain("Page 1 of");
  });

  it("stops at the last page instead of closing", async () => {
    const { onClose } = setup();
    await screen.findByRole("dialog");
    goLast();
    expect(next()).toBeDisabled();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(String(pageCount()));
    expect(live()).toContain("in total");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("has a page for the race, with its name", async () => {
    setup();
    await screen.findByRole("dialog");
    let seen = false;
    for (let i = 0; i < pageCount(); i++) {
      if (live().includes("Races finished: Semi de Boulogne")) seen = true;
      if (i < pageCount() - 1) fireEvent.click(next());
    }
    expect(seen).toBe(true);
  });

  it("shares the page on screen through the shared render path, and counts first then repeat shares", async () => {
    vi.spyOn(shareImage, "canShareImage").mockReturnValue(true);
    vi.mocked(shareRenderedCard).mockResolvedValue({ result: "shared", timings: { prepMs: 5 } });
    const { onClose } = setup();
    fireEvent.click(await screen.findByRole("button", { name: /Share this page|Download this page/ }));
    await waitFor(() => expect(shareHandedOff).toHaveBeenCalledTimes(1));
    expect(shareRenderedCard).toHaveBeenCalledWith(expect.any(Function), "year-2026-opener.png", expect.stringContaining("/get"));
    expect(shareHandedOff).toHaveBeenLastCalledWith("shared", "story", "year", "year", true, { prepMs: 5 });
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: /Share this page|Download this page/ }));
    await waitFor(() => expect(shareHandedOff).toHaveBeenCalledTimes(2));
    expect(shareRenderedCard).toHaveBeenLastCalledWith(expect.any(Function), "year-2026-numbers.png", expect.any(String));
    expect(shareHandedOff).toHaveBeenLastCalledWith("shared", "story", "year", "year", false, { prepMs: 5 });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
    expect(shareClosed).not.toHaveBeenCalled();
  });

  it("toasts a failed share and counts nothing", async () => {
    vi.spyOn(shareImage, "canShareImage").mockReturnValue(true);
    vi.mocked(shareRenderedCard).mockResolvedValue({ result: "failed", timings: {} });
    const { showToast } = setup();
    fireEvent.click(await screen.findByRole("button", { name: /Share this page|Download this page/ }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Couldn't share the image. Try again.", "err"));
    expect(shareHandedOff).not.toHaveBeenCalled();
  });

  it("offers no share button where images can't be shared", async () => {
    vi.spyOn(shareImage, "canShareImage").mockReturnValue(false);
    setup();
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: /Share this page|Download this page/ })).toBeNull();
  });

  it("counts a visit that shared nothing as closed once, whichever way it closes", async () => {
    const { onClose } = setup();
    await screen.findByRole("dialog");
    expect(dismissTop()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(shareClosed).toHaveBeenCalledTimes(1);
    expect(shareClosed).toHaveBeenCalledWith("story", "year", "year");
  });

  it("labels the close button", async () => {
    setup();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("closes itself when the year has too few runs for a story", async () => {
    const { onClose } = setup({ runs: RUNS.slice(0, 2) });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(shareOpened).not.toHaveBeenCalled();
  });
});
