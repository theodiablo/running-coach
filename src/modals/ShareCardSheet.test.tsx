import { StrictMode } from "react";
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import { ShareCardSheet } from "./ShareCardSheet";
import { dismissTop } from "../utils/backDismiss";
import type { Run, SettingsState } from "../types";
import { shareClosed, shareHandedOff, shareOpened } from "../share/shareEvents";
import { shareImage } from "../share/shareImage";
import { drawCard } from "../share/drawCard";
import { loadPhoto } from "../share/photo";

vi.mock("../share/photo", async (orig) => ({ ...(await orig<typeof import("../share/photo")>()), loadPhoto: vi.fn() }));
vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));
vi.mock("../share/shareEvents", () => ({ shareOpened: vi.fn(), shareHandedOff: vi.fn(), shareClosed: vi.fn() }));
vi.mock("../share/drawCard", async (orig) => ({ ...(await orig<typeof import("../share/drawCard")>()), drawCard: vi.fn() }));
vi.mock("../share/shareImage", async (orig) => ({ ...(await orig<typeof import("../share/shareImage")>()), shareImage: vi.fn() }));

beforeAll(() => {
  // jsdom has no canvas: the builder must still render (the preview just stays blank).
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  const getContext = HTMLCanvasElement.prototype.getContext;
  if (vi.isMockFunction(getContext)) getContext.mockReturnValue(null);
});

const settings = { raceDate: "", goalSec: "", distanceKm: "", raceElevation: 0, name: "" } as unknown as SettingsState;
const today = new Date();
const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

const setup = (run: Run, runs: Run[] = []) => {
  const onClose = vi.fn();
  render(<ShareCardSheet entry="detail" run={run} runs={runs} plan={null} settings={settings} participations={[]} points={null} onClose={onClose} />);
  return onClose;
};

// 4 km east, then back west on a parallel street ~450 m north: one fix every ~10 m.
const loop = Array.from({ length: 801 }, (_, i) => {
  const x = (i <= 400 ? i : 800 - i) * 10;
  return [48.85 + (i > 400 ? 0.004 : 0), 2.35 + x / 73300, i * 1000, null] as const;
});

// Taps a control with fake timers on so the sheet's prep debounce elapses without a real wait.
async function tapAndSettle(name: string) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fireEvent.click(screen.getByRole("button", { name }));
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  } finally { vi.useRealTimers(); }
}

describe("ShareCardSheet", () => {
  it("pre-selects Number for a personal best and says so in the preview's label", () => {
    const run: Run = { id: "r", date: ymd, type: "EASY", km: 10.4, durationSec: 3100, bestEfforts: { "10k": 2991 } };
    setup(run, [{ id: "p", date: "2026-01-01", type: "EASY", km: 10, durationSec: 3029, bestEfforts: { "10k": 3029 } }]);
    expect(screen.getByRole("button", { name: "Number" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img").getAttribute("aria-label"))
      .toMatch(/^Card preview: Number, New personal best, 10K 49:51, 38 s quicker than my last best, Distance 10\.4 km/);
  });

  it("offers no Route chip and no route switches for a run without a trace", () => {
    setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 });
    expect(screen.queryByRole("button", { name: "Route" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show the route" })).toBeNull();
  });

  it("says the ends are left out, on the Route card only", () => {
    // 4 km east, then back west on a parallel street ~450 m north: one fix every ~10 m.
    const points = Array.from({ length: 801 }, (_, i) => {
      const x = (i <= 400 ? i : 800 - i) * 10;
      return [48.85 + (i > 400 ? 0.004 : 0), 2.35 + x / 73300, i * 1000, null] as const;
    });
    render(<ShareCardSheet entry="detail" run={{ id: "r", date: ymd, type: "EASY", km: 8, durationSec: 2800, source: "gps" }} runs={[]} plan={null}
      settings={settings} participations={[]} points={points} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Route" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/leaves out the first and last few hundred metres/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Number" }));
    expect(screen.queryByText(/leaves out the first and last/)).toBeNull();
  });

  const route = (type: string, showToast = vi.fn()) => render(<ShareCardSheet entry="detail" run={{ id: "r", date: ymd, type, km: 8, durationSec: 2800, source: "gps" }} runs={[]} plan={null}
    settings={settings} participations={[]} points={loop} showToast={showToast} onClose={vi.fn()} />);
  const whole = "The whole line is drawn, start and finish included.";

  it("starts a race whole, and the runner can still hide its ends", () => {
    route("RACE");
    expect(screen.getByRole("button", { name: "Hide start and finish" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(whole)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide start and finish" }));
    expect(screen.getByText(/leaves out the first and last/)).toBeInTheDocument();
    expect(screen.queryByText(whole)).toBeNull();
  });

  it("starts any other run trimmed, and the runner can draw it whole", () => {
    route("EASY");
    expect(screen.getByRole("button", { name: "Hide start and finish" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Hide start and finish" }));
    expect(screen.getByText(whole)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show the route" }));
    expect(screen.queryByRole("button", { name: "Hide start and finish" })).toBeNull();
  });

  it("draws the line the switch asks for, not only its note", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
    route("EASY");
    const drawn = () => (vi.mocked(drawCard).mock.lastCall?.[1] as { shape?: { masked: boolean } } | undefined)?.shape?.masked;
    await waitFor(() => expect(drawn()).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /Hide start and finish/ }));
    await waitFor(() => expect(drawn()).toBe(false));
  });

  it("puts the runner's own words on the route card only, in place of the headline", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
    route("EASY");
    const last = () => vi.mocked(drawCard).mock.lastCall?.[1];
    expect(screen.queryByLabelText("Your own phrase")).toBeNull();
    const pencil = screen.getByRole("button", { name: "Write your own phrase" });
    fireEvent.click(pencil);
    expect(screen.getByLabelText("Your own phrase")).toHaveFocus();
    // Empty, it survives losing focus (the switches under it must not jump), and the pencil closes it.
    fireEvent.blur(screen.getByLabelText("Your own phrase"));
    expect(screen.getByLabelText("Your own phrase")).toBeInTheDocument();
    fireEvent.click(pencil);
    expect(screen.queryByLabelText("Your own phrase")).toBeNull();
    fireEvent.click(pencil);
    fireEvent.change(screen.getByLabelText("Your own phrase"), { target: { value: "  Behobia, at last  \n\nwith Ane\nand Jon\nand more" } });
    await waitFor(() => expect(last()?.words).toBe("Behobia, at last\nwith Ane\nand Jon"));
    // Losing focus keeps the box; the pencil closes it only once it is empty.
    fireEvent.blur(screen.getByLabelText("Your own phrase"));
    fireEvent.click(screen.getByRole("button", { name: "Write your own phrase" }));
    expect(screen.getByLabelText("Your own phrase")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Number" }));
    await waitFor(() => expect(last()?.style).toBe("number"));
    expect(last()?.words).toBeUndefined();
    expect(screen.queryByLabelText("Your own phrase")).toBeNull();
    expect(screen.queryByRole("button", { name: "Write your own phrase" })).toBeNull();
    // Words follow the runner back to Route, without taking focus from the chip.
    fireEvent.click(screen.getByRole("button", { name: "Route" }));
    expect(screen.getByLabelText("Your own phrase")).not.toHaveFocus();
  });

  it("puts a picked photo behind the card, and Remove takes it off", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
    const canvas = document.createElement("canvas");
    vi.mocked(loadPhoto).mockResolvedValue(canvas);
    route("EASY");
    fireEvent.change(screen.getByTestId("photo-pick"), { target: { files: [new File(["x"], "me.jpg", { type: "image/jpeg" })] } });
    await screen.findByRole("button", { name: "Remove" });
    await waitFor(() => expect(vi.mocked(drawCard).mock.lastCall?.[1].photo).toBe(canvas));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(vi.mocked(drawCard).mock.lastCall?.[1].photo).toBeNull());
  });

  it("drops a photo whose decode lands after Remove", async () => {
    let land!: (c: HTMLCanvasElement) => void;
    vi.mocked(loadPhoto).mockResolvedValueOnce(document.createElement("canvas")).mockReturnValueOnce(new Promise(r => { land = r; }));
    route("EASY");
    const pick = () => fireEvent.change(screen.getByTestId("photo-pick"), { target: { files: [new File(["x"], "me.jpg")] } });
    pick();
    await screen.findByRole("button", { name: "Remove" });
    pick();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await act(async () => { land(document.createElement("canvas")); });
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("says so when a photo can't be opened", async () => {
    vi.mocked(loadPhoto).mockRejectedValue(new Error("decode"));
    const showToast = vi.fn();
    route("EASY", showToast);
    fireEvent.change(screen.getByTestId("photo-pick"), { target: { files: [new File(["x"], "me.heic")] } });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("That photo couldn't be opened", "err"));
  });

  it("offers a photo behind every style, and says it stays on the phone", () => {
    route("EASY");
    for (const chip of ["Route", "Number"]) {
      fireEvent.click(screen.getByRole("button", { name: chip }));
      expect(screen.getByRole("button", { name: "Choose a photo" })).toBeInTheDocument();
      expect(screen.getByText(/Your photo stays on your phone and is only in the image you share/)).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Photo" })).toBeNull();
  });

  it("hides the pace switch for an indoor session", () => {
    setup({ id: "i", date: ymd, type: "OTHER", km: 0, durationSec: 2700, activity: "bike" });
    expect(screen.queryByRole("button", { name: "Show pace" })).toBeNull();
  });

  it("offers heart rate on an indoor card, off until the runner turns it on", () => {
    setup({ id: "i", date: ymd, type: "OTHER", km: 0, durationSec: 2700, activity: "bike", hr: 132 });
    const label = () => screen.getByRole("img").getAttribute("aria-label");
    expect(screen.getByRole("button", { name: "Show heart rate" })).toHaveAttribute("aria-pressed", "false");
    expect(label()).not.toContain("132");
    fireEvent.click(screen.getByRole("button", { name: "Show heart rate" }));
    expect(label()).toContain("132");
  });

  it("offers Show cheers only for a run with cheers, on by default, and drops the line when switched off", () => {
    setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 });
    expect(screen.queryByRole("button", { name: "Show cheers" })).toBeNull();
    cleanup();
    setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800, cheers: 12 });
    const label = () => screen.getByRole("img").getAttribute("aria-label");
    expect(screen.getByRole("button", { name: "Show cheers" })).toHaveAttribute("aria-pressed", "true");
    expect(label()).toContain("12 cheers");
    fireEvent.click(screen.getByRole("button", { name: "Show cheers" }));
    expect(label()).not.toContain("cheers");
  });

  it("drops pace from the preview when switched off", () => {
    setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 });
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("Pace");
    fireEvent.click(screen.getByRole("button", { name: "Show pace" }));
    expect(screen.getByRole("button", { name: "Show pace" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("img").getAttribute("aria-label")).not.toContain("Pace");
  });

  it("closes on Android back / Escape via the dismiss registry", () => {
    const onClose = setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 });
    expect(dismissTop()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe("share counter", () => {
    const run: Run = { id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 };
    const canExport = () => {
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob(["png"])));
    };
    afterEach(() => { vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null); });

    it("counts the open once, against the pre-selected style", () => {
      setup(run);
      expect(shareOpened).toHaveBeenCalledTimes(1);
      expect(shareOpened).toHaveBeenCalledWith("detail", "number");
    });

    it("counts the open once under StrictMode's double effect", () => {
      render(<StrictMode><ShareCardSheet entry="finish" run={run} runs={[]} plan={null} settings={settings}
        participations={[]} points={null} onClose={vi.fn()} /></StrictMode>);
      expect(shareOpened).toHaveBeenCalledTimes(1);
      expect(shareOpened).toHaveBeenCalledWith("finish", "number");
    });

    it("writes one closed row however many close paths fire", () => {
      setup(run);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      dismissTop();
      expect(shareClosed).toHaveBeenCalledTimes(1);
    });

    it("starts one share for a double tap", async () => {
      canExport();
      vi.mocked(shareImage).mockResolvedValue("shared");
      setup(run);
      const button = await screen.findByRole("button", { name: /^(Share|Download image)$/ });
      // Both taps in one act: no re-render between them to disable the button.
      act(() => { button.click(); button.click(); });
      await waitFor(() => expect(shareHandedOff).toHaveBeenCalledTimes(1));
      expect(shareImage).toHaveBeenCalledTimes(1);
    });

    it("counts a visit that shared nothing as closed, with the style on screen", () => {
      const onClose = setup(run);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(shareClosed).toHaveBeenCalledWith("detail", "number", "number");
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("counts each hand-off, flags only the first, and writes no closed row after one", async () => {
      canExport();
      vi.mocked(shareImage).mockResolvedValue("shared");
      setup(run);
      const button = await screen.findByRole("button", { name: /^(Share|Download image)$/ });
      fireEvent.click(button);
      await waitFor(() => expect(shareHandedOff).toHaveBeenCalledTimes(1));
      expect(shareHandedOff).toHaveBeenLastCalledWith("shared", "detail", "number", "number", true, expect.any(Object));
      await waitFor(() => expect(button).not.toBeDisabled());
      fireEvent.click(button);
      await waitFor(() => expect(shareHandedOff).toHaveBeenCalledTimes(2));
      expect(shareHandedOff).toHaveBeenLastCalledWith("shared", "detail", "number", "number", false, expect.any(Object));
      expect(dismissTop()).toBe(true);
      expect(shareClosed).not.toHaveBeenCalled();
    });

    it.each([
      ["shared", false],
      ["dismissed", true],
      ["failed", true],
    ] as const)("closing mid-hand-off waits for it: %s writes closed = %s", async (result, closed) => {
      canExport();
      let settle: (r: typeof result) => void = () => {};
      vi.mocked(shareImage).mockReturnValue(new Promise(r => { settle = r; }));
      const onClose = setup(run);
      fireEvent.click(await screen.findByRole("button", { name: /^(Share|Download image)$/ }));
      await waitFor(() => expect(shareImage).toHaveBeenCalled());
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(shareClosed).not.toHaveBeenCalled();
      settle(result);
      await waitFor(() => expect(result === "shared" ? shareHandedOff : shareClosed).toHaveBeenCalledTimes(1));
      if (closed) expect(shareClosed).toHaveBeenCalledWith("detail", "number", "number");
      else expect(shareClosed).not.toHaveBeenCalled();
    });

    it("files a changed style as chosen, against the pre-selection", async () => {
      canExport();
      vi.mocked(shareImage).mockResolvedValueOnce("dismissed").mockResolvedValue("shared");
      render(<ShareCardSheet entry="detail" run={{ ...run, source: "gps" }} runs={[]} plan={null} settings={settings}
        participations={[]} points={loop} onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "Number" }));
      const button = await screen.findByRole("button", { name: /^(Share|Download image)$/ });
      fireEvent.click(button);
      await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(button).not.toBeDisabled());
      fireEvent.click(button);
      // The first hand-off of the visit, though it was the second attempt.
      await waitFor(() => expect(shareHandedOff).toHaveBeenCalledWith("shared", "detail", "route", "number", true, expect.any(Object)));
    });

    it("closes on the style on screen, not the pre-selected one", () => {
      const onClose = vi.fn();
      render(<ShareCardSheet entry="finish" run={{ ...run, source: "gps" }} runs={[]} plan={null} settings={settings}
        participations={[]} points={loop} onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: "Number" }));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(shareClosed).toHaveBeenCalledWith("finish", "route", "number");
    });

    it("counts nothing for a dismissed sheet", async () => {
      canExport();
      vi.mocked(shareImage).mockResolvedValue("dismissed");
      setup(run);
      fireEvent.click(await screen.findByRole("button", { name: /^(Share|Download image)$/ }));
      await waitFor(() => expect(shareImage).toHaveBeenCalled());
      expect(shareHandedOff).not.toHaveBeenCalled();
      expect(dismissTop()).toBe(true);
      expect(shareClosed).toHaveBeenCalledWith("detail", "number", "number");
    });
  });

  describe("speed: the export is ready before the tap", () => {
    const canExport = () => {
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
      return vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob(["png"])));
    };
    afterEach(() => { vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null); });
    const shareButton = () => screen.findByRole("button", { name: /^(Share|Download image)$/ });

    it("prepares the image once the preview settles, and Share hands it off without drawing again", async () => {
      const toBlob = canExport();
      vi.mocked(shareImage).mockResolvedValue("shared");
      setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 });
      await waitFor(() => expect(toBlob).toHaveBeenCalledTimes(1));
      const prepared = toBlob.mock.results.length;
      fireEvent.click(await shareButton());
      await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
      expect(toBlob).toHaveBeenCalledTimes(prepared);
      const [image, , timings] = vi.mocked(shareImage).mock.calls[0]!;
      expect(image.fileName).toBe(`run-${ymd}.png`);
      expect(timings).toEqual(expect.objectContaining({ prepMs: expect.any(Number), waitMs: expect.any(Number) }));
      await waitFor(() => expect(shareHandedOff).toHaveBeenCalledWith("shared", "detail", "number", "number", true,
        expect.objectContaining({ waitMs: expect.any(Number) })));
    });

    it("draws again when the card changed after it was prepared", async () => {
      const toBlob = canExport();
      vi.mocked(shareImage).mockResolvedValue("shared");
      render(<ShareCardSheet entry="detail" run={{ id: "r", date: ymd, type: "EASY", km: 8, durationSec: 2800, source: "gps" }} runs={[]}
        plan={null} settings={settings} participations={[]} points={loop} onClose={vi.fn()} />);
      await waitFor(() => expect(toBlob).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole("button", { name: "Number" }));
      fireEvent.click(await shareButton());
      await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
      expect(toBlob).toHaveBeenCalledTimes(2);
    });

    it("draws again when only a line break of the runner's words changed", async () => {
      const toBlob = canExport();
      vi.mocked(shareImage).mockResolvedValue("shared");
      render(<ShareCardSheet entry="detail" run={{ id: "r", date: ymd, type: "EASY", km: 8, durationSec: 2800, source: "gps" }} runs={[]}
        plan={null} settings={settings} participations={[]} points={loop} onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "Write your own phrase" }));
      fireEvent.change(screen.getByLabelText("Your own phrase"), { target: { value: "Sunday run with the club" } });
      await waitFor(() => expect(toBlob).toHaveBeenCalled());
      const before = toBlob.mock.calls.length;
      fireEvent.change(screen.getByLabelText("Your own phrase"), { target: { value: "Sunday run\nwith the club" } });
      fireEvent.click(await shareButton());
      await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
      expect(toBlob.mock.calls.length).toBe(before + 1);
    });

    it("draws a queued preparation as the card was when it was scheduled, not as it is when it runs", async () => {
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
      let release: () => void = () => {};
      let calls = 0;
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => {
        // The first preparation is slow, so the next one waits in the queue behind it.
        if (calls++ === 0) release = () => cb(new Blob(["png"]));
        else cb(new Blob(["png"]));
      });
      render(<ShareCardSheet entry="detail" run={{ id: "r", date: ymd, type: "EASY", km: 8, durationSec: 2800, source: "gps" }} runs={[]}
        plan={null} settings={settings} participations={[]} points={loop} onClose={vi.fn()} />);
      await waitFor(() => expect(calls).toBe(1));
      await tapAndSettle("Number");
      fireEvent.click(screen.getByRole("button", { name: "Route" }));
      release();
      await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
      const exports = vi.mocked(drawCard).mock.calls.filter(c => c[2] === 3).map(c => c[1].style);
      expect(exports.slice(0, 2)).toEqual(["route", "number"]);
    });

    it("skips a preparation that was replaced while it waited, so a tap never queues behind stale ones", async () => {
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({} as CanvasRenderingContext2D);
      let release: () => void = () => {};
      let calls = 0;
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => {
        if (calls++ === 0) release = () => cb(new Blob(["png"]));
        else cb(new Blob(["png"]));
      });
      render(<ShareCardSheet entry="detail" run={{ id: "r", date: ymd, type: "EASY", km: 8, durationSec: 2800, source: "gps" }} runs={[]}
        plan={null} settings={settings} participations={[]} points={loop} onClose={vi.fn()} />);
      await waitFor(() => expect(calls).toBe(1));
      // Two more preparations queue behind the slow first one; only the last still matches the card.
      await tapAndSettle("Number");
      await tapAndSettle("Show pace");
      release();
      await waitFor(() => expect(calls).toBe(2));
      await new Promise(r => setTimeout(r, 50));
      expect(calls).toBe(2);
    });

    it("draws afresh after a failed share, since the prepared file may be what failed", async () => {
      const toBlob = canExport();
      vi.mocked(shareImage).mockResolvedValueOnce("failed").mockResolvedValue("shared");
      setup({ id: "r", date: ymd, type: "EASY", km: 5, durationSec: 1800 });
      await waitFor(() => expect(toBlob).toHaveBeenCalledTimes(1));
      const button = await shareButton();
      fireEvent.click(button);
      await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(button).not.toBeDisabled());
      expect(toBlob).toHaveBeenCalledTimes(1);
      fireEvent.click(button);
      await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(2));
      expect(toBlob).toHaveBeenCalledTimes(2);
    });
  });
});
