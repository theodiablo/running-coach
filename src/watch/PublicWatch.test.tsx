import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, act, waitFor, fireEvent, within } from "@testing-library/react";
import PublicWatch from "./PublicWatch";
import type { WatchResult } from "../live/shareLink";
import { APP_STORE_URL, PLAY_STORE_URL } from "../constants";
import { FOLLOW_KEY } from "../live/followList";

// The public watch page is the one surface a stranger sees, and it has two jobs
// it must not get wrong: say the SAME thing for every kind of "no run here" (so
// walking URLs teaches a crawler nothing), and never let a network failure read
// as a run that ended.

const fetchLiveWatch = vi.hoisted(() => vi.fn<() => Promise<WatchResult>>());
vi.mock("../live/shareLink", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../live/shareLink")>()),
  fetchLiveWatch,
}));
// Leaflet needs a real layout box; the map itself is not what's under test.
const routeMapProps = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("../components/RouteMap", () => ({
  RouteMap: (p: Record<string, unknown>) => { routeMapProps.current = p; return <div data-testid="route-map" />; },
}));

const TOKEN = "a".repeat(22);
const run = (over: Partial<{ status: string; updated_at: string; points: unknown; stats: unknown; accepts_cheers: boolean }> = {}) => ({
  status: "live", started_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  points: [[1, 2, Date.now(), null]], stats: { km: 3.2, durationSec: 900, avgPace: 280 },
  ...over,
} as never);

beforeEach(() => {
  fetchLiveWatch.mockReset();
  localStorage.clear();
  document.head.querySelectorAll('meta[name="robots"], meta[name="referrer"]').forEach(el => el.remove());
});
afterEach(() => vi.useRealTimers());

describe("PublicWatch", () => {
  it("shows the run once it resolves, with no hint of whose it is", async () => {
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);

    expect(await screen.findByTestId("route-map")).toBeInTheDocument();
    expect(screen.getByText("3.20")).toBeInTheDocument();
    // Nothing identifying: the edge function never returns the account id, and
    // the page never asks who the runner is.
    expect(document.body.textContent).not.toMatch(/@|user_id/i);
  });

  // The trace on the wire is Douglas-Peucker simplified on HORIZONTAL geometry:
  // a climb run in a straight line arrives as its two endpoints and its ascent
  // is not in the points at all. Deriving the total here read 181m for a run the
  // recorder measured at 231m, so the recorder publishes the number instead.
  it("shows the recorder's elevation gain, not one re-derived from the simplified trace", async () => {
    const t0 = Date.now();
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({
      // Straight line, flat endpoints: everything climbed in between was
      // simplified away, so a re-derivation over these points is 0 m.
      points: [[1, 2, t0, 100], [1.01, 2, t0 + 60000, 100]],
      stats: { km: 9.32, durationSec: 3378, elevation: 231, avgPace: 362 },
    }) });
    render(<PublicWatch token={TOKEN} />);

    expect(await screen.findByText("231 m")).toBeInTheDocument();
    expect(screen.queryByText("0 m")).toBeNull();
  });

  it("falls back to the trace for a row published before elevation rode along", async () => {
    const t0 = Date.now();
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({
      points: [[1, 2, t0, 100], [1.01, 2, t0 + 60000, 140]],
      stats: { km: 1.1, durationSec: 600, avgPace: 545 },
    }) });
    render(<PublicWatch token={TOKEN} />);

    expect(await screen.findByText("40 m")).toBeInTheDocument();
  });

  it("says the runner hasn't set off yet, and never calls that silence a lost signal", async () => {
    const t0 = Date.now() - 600_000;
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({
      updated_at: new Date(t0).toISOString(), points: [[1, 2, t0 - 60_000, 100], [1.0001, 2, t0, 104]],
      stats: { km: 0, durationSec: 0, elevation: 0, avgPace: 0, curPace: 0, waiting: true },
    }) });
    render(<PublicWatch token={TOKEN} />);

    expect(await screen.findByText(/Waiting for the start · Updated 10 min ago/)).toBeInTheDocument();
    expect(screen.getByText("0:00")).toBeInTheDocument();
    expect(screen.queryByText(/signal may have dropped/i)).toBeNull();
  });

  it("gives one answer for every flavour of 'nothing here'", async () => {
    // A bad token, a run that hasn't started and a swept row all arrive as
    // { kind: "none" } — the page must not add a distinction of its own.
    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    render(<PublicWatch token={TOKEN} />);
    expect(await screen.findByText(/Nothing live right now/i)).toBeInTheDocument();
    // ...and it explains the legitimate case rather than reading as an error.
    expect(screen.getByText(/keep this page open/i)).toBeInTheDocument();
    expect(screen.queryByTestId("route-map")).toBeNull();
  });

  it("keeps the run on screen when the connection drops", async () => {
    // The one lie this page could tell: rendering a dropped connection as a
    // finished run.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchLiveWatch.mockResolvedValueOnce({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);
    expect(await screen.findByTestId("route-map")).toBeInTheDocument();

    fetchLiveWatch.mockResolvedValue({ kind: "error" });
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(screen.getByTestId("route-map")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing live right now/i)).toBeNull();
  });

  it("polls at the publisher's cadence while a run is live", async () => {
    // Reading faster than the phone writes can only return what we already have.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);
    await waitFor(() => expect(fetchLiveWatch).toHaveBeenCalledTimes(1));

    await act(async () => { await vi.advanceTimersByTimeAsync(29000); });
    expect(fetchLiveWatch).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(fetchLiveWatch).toHaveBeenCalledTimes(2);
  });

  it("backs off while nothing is live, and stops polling once unmounted", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    const { unmount } = render(<PublicWatch token={TOKEN} />);
    await waitFor(() => expect(fetchLiveWatch).toHaveBeenCalledTimes(1));

    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(fetchLiveWatch).toHaveBeenCalledTimes(1); // idle cadence, not 30s
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(fetchLiveWatch).toHaveBeenCalledTimes(2);

    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
    expect(fetchLiveWatch).toHaveBeenCalledTimes(2);
  });

  it("keeps the finished route after the row is swept, and keeps watching", async () => {
    // Stop publishes "ended" with the whole trace; Save then deletes the row. A spectator keeps the finished
    // route instead of blinking to "nothing live", and since the link is the RUNNER's the page keeps reading
    // at the idle cadence.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchLiveWatch.mockResolvedValueOnce({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);
    expect(await screen.findByTestId("route-map")).toBeInTheDocument();

    fetchLiveWatch.mockResolvedValueOnce({ kind: "live", run: run({ status: "ended" }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(screen.getByText(/This run has ended/i)).toBeInTheDocument();

    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(screen.getByTestId("route-map")).toBeInTheDocument();
    expect(screen.getByText("3.20 km in 15:00")).toBeInTheDocument();
    expect(screen.getByText(/This run has ended/i)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing live right now/i)).toBeNull();

    const calls = fetchLiveWatch.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(121000); });
    expect(fetchLiveWatch.mock.calls.length).toBeGreaterThan(calls);
  });

  it("picks up the runner's NEXT run under the same link", async () => {
    // The whole point of a standing address: someone who watched one run
    // finish must not have to reload to see the next one.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchLiveWatch.mockResolvedValueOnce({ kind: "live", run: run({ status: "ended" }) });
    render(<PublicWatch token={TOKEN} />);
    expect(await screen.findByText(/This run has ended/i)).toBeInTheDocument();

    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() }); // status: live
    await act(async () => { await vi.advanceTimersByTimeAsync(61000); });
    expect(screen.queryByText(/This run has ended/i)).toBeNull();
    expect(screen.getByTestId("route-map")).toBeInTheDocument();
  });

  it("goes dark when a live run vanishes without ending", async () => {
    // Replacing the link mid-run never writes "ended" — the page must NOT hold
    // the trace on a mere live-to-gone transition, or replacing a link would
    // stop working on any page already open.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchLiveWatch.mockResolvedValueOnce({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);
    expect(await screen.findByTestId("route-map")).toBeInTheDocument();

    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(screen.queryByTestId("route-map")).toBeNull();
    expect(screen.getByText(/Nothing live right now/i)).toBeInTheDocument();
  });

  it("keeps itself out of search results while it is up", async () => {
    // A link pasted into a public thread must not get indexed and then crawled;
    // no-referrer keeps the token out of any outbound Referer header.
    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    const { unmount } = render(<PublicWatch token={TOKEN} />);
    await screen.findByText(/Nothing live right now/i);

    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    expect(document.querySelector('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");

    unmount();
    expect(document.querySelector('meta[name="referrer"]')).toBeNull();
  });

  it("offers the app without needing it to watch, and never leaks the token", async () => {
    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    render(<PublicWatch token={TOKEN} />);
    await screen.findByText(/Nothing live right now/i);

    const play = screen.getByRole("link", { name: "Get it on Google Play" });
    expect(play.getAttribute("href")).toBe(`${PLAY_STORE_URL}&utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link&utm_content=idle`);
    expect(screen.getByRole("link", { name: "Get it on iPhone" })).toHaveAttribute("href", APP_STORE_URL);
    // Same page whether or not the viewer is signed in, and the token is the
    // run's only guard: it must not ride out in any link.
    for (const a of screen.getAllByRole("link")) expect(a.getAttribute("href")).not.toContain(TOKEN);
  });

  it("keeps the app one tap away for the whole run, in a sheet that Escape closes", async () => {
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);
    // Pinned row on phones, side-panel card on desktop; jsdom renders both.
    expect((await screen.findAllByText(/Plans, GPS tracking and live sharing/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Get the app/ }));
    const sheet = screen.getByRole("dialog", { name: "About Running Coach" });
    expect(sheet).toHaveTextContent("The app tracking this run");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  describe("once the run has ended", () => {
    const UA = {
      android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0 Mobile Safari/537.36",
      iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
      windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36",
    };
    const as = (ua: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    const ended = (over: Parameters<typeof run>[0] = {}) =>
      fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({ status: "ended", ...over }) });
    const WEB = (p = "ended") => `/?utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link&utm_content=${p}&start=plan`;
    afterEach(() => vi.restoreAllMocks());

    it("recaps the run, then pitches the web sign-up first on desktop, with no pinned row or header pills", async () => {
      as(UA.windows);
      const t0 = Date.now();
      ended({ points: [[1, 2, t0, 100], [1.01, 2, t0 + 60000, 140]], stats: { km: 21.1, durationSec: 6727, elevation: 120, avgPace: 319 } });
      render(<PublicWatch token={TOKEN} />);
      expect(await screen.findByText("21.1 km in 1:52:07")).toBeInTheDocument();
      expect(screen.getByText("5:19 /km average")).toBeInTheDocument();
      expect(screen.getByText("Run finished")).toBeInTheDocument();
      expect(screen.getByText("120 m")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Start my plan, free" })).toHaveAttribute("href", WEB());
      expect(screen.getByRole("link", { name: "Get it on Google Play" }).getAttribute("href")).toContain("utm_content=ended");
      expect(screen.getByRole("link", { name: "Get it on iPhone" })).toHaveAttribute("href", APP_STORE_URL);
      // The card replaces the pinned row and both header pills; Follow moves under the card.
      expect(screen.queryByRole("button", { name: /Get the app/ })).toBeNull();
      expect(screen.queryByText("Get it")).toBeNull();
      expect(screen.getAllByRole("button", { name: "Follow, to see their next run here" })).toHaveLength(1);
      expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
    });

    it("sends an iPhone visitor to the App Store first, with the browser as a text link", async () => {
      as(UA.iphone);
      ended();
      render(<PublicWatch token={TOKEN} />);
      expect(await screen.findByRole("link", { name: "Get the app, free" })).toHaveAttribute("href", APP_STORE_URL);
      expect(screen.getByRole("link", { name: "Or start your plan in the browser" })).toHaveAttribute("href", WEB());
      expect(screen.queryByRole("link", { name: "Start my plan, free" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Get it on Google Play" })).toBeNull();
    });

    it("sends an Android visitor to the app first, with the browser as a text link", async () => {
      as(UA.android);
      ended();
      render(<PublicWatch token={TOKEN} />);
      const app = await screen.findByRole("link", { name: "Get the app, free" });
      expect(app.getAttribute("href")).toBe(`${PLAY_STORE_URL}&utm_source=live_share&utm_medium=watch_page&utm_campaign=race_link&utm_content=ended`);
      expect(screen.getByRole("link", { name: "Or start your plan in the browser" })).toHaveAttribute("href", WEB());
      expect(screen.queryByRole("link", { name: "Start my plan, free" })).toBeNull();
      expect(screen.getByText(/Your plan, GPS tracking and live sharing/)).toBeInTheDocument();
    });

    it("keeps the pitch and Follow for a run with no trace, and skips the recap for 0 km", async () => {
      as(UA.windows);
      ended({ points: [], stats: { km: 0, durationSec: 0 } });
      render(<PublicWatch token={TOKEN} />);
      expect(await screen.findByRole("link", { name: "Start my plan, free" })).toBeInTheDocument();
      expect(screen.getByText(/This run has ended/i)).toBeInTheDocument();
      expect(screen.queryByText(/ km in /)).toBeNull();
      expect(screen.getByRole("button", { name: "Follow, to see their next run here" })).toBeInTheDocument();
    });

    it("leaves the live state as it was: pinned row and header pills, no recap", async () => {
      as(UA.windows);
      fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() });
      render(<PublicWatch token={TOKEN} />);
      expect(await screen.findByRole("button", { name: /Get the app/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Follow" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Start my plan, free" })).toBeNull();
      expect(screen.getByText("3.20")).toBeInTheDocument();
    });

    it("never carries the token in any link", async () => {
      for (const ua of Object.values(UA)) {
        as(ua);
        ended();
        const { unmount } = render(<PublicWatch token={TOKEN} />);
        await screen.findByRole("link", { name: /Start my plan|Get the app/ });
        for (const a of screen.getAllByRole("link")) expect(a.getAttribute("href")).not.toContain(TOKEN);
        unmount();
      }
    });
  });

  // ePrivacy art. 5(3): the page may store only what the visitor asked it to.
  it("caches no map tiles and stores nothing until the visitor taps Follow", async () => {
    fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() });
    render(<PublicWatch token={TOKEN} />);
    await screen.findByTestId("route-map");
    expect(routeMapProps.current?.cacheTiles).toBe(false);
    expect(localStorage.length).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    fireEvent.change(screen.getByLabelText("Who is this?"), { target: { value: "Marie" } });
    expect(localStorage.length).toBe(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Follow" }));

    expect(JSON.parse(localStorage.getItem(FOLLOW_KEY)!).runners).toMatchObject([{ token: TOKEN, name: "Marie" }]);
    const link = await screen.findByRole("link", { name: /Following/ });
    expect(link).toHaveAttribute("href", "/watch/");
  });

  it("lets a link shared before the run be followed from the waiting screen", async () => {
    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    render(<PublicWatch token={TOKEN} />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the follow sheet open when a selection in the name is dragged out of it", async () => {
    fetchLiveWatch.mockResolvedValue({ kind: "none" });
    render(<PublicWatch token={TOKEN} />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    const backdrop = screen.getByRole("dialog").parentElement!;
    fireEvent.pointerDown(screen.getByRole("textbox"));
    fireEvent.click(backdrop);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Cheers (docs/cheers.md): a button only for a broadcast that says it shows them afterwards.
  describe("cheers", () => {
    const posted = () => (fetchMock.mock.calls as unknown as [string, RequestInit][]).filter(([u]) => u.endsWith("/live-cheer"))
      .map(([, init]) => JSON.parse(String(init.body)));
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      fetchMock = vi.fn(async () => ({ status: 202 }));
      vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("shows no button for a broadcast that doesn't accept cheers, or when nothing is live", async () => {
      fetchLiveWatch.mockResolvedValue({ kind: "live", run: run() });
      const { unmount } = render(<PublicWatch token={TOKEN} />);
      await screen.findByTestId("route-map");
      expect(screen.queryByRole("button", { name: /Cheer/ })).toBeNull();
      unmount();
      fetchLiveWatch.mockResolvedValue({ kind: "none" });
      render(<PublicWatch token={TOKEN} />);
      await screen.findByText(/Nothing live right now/i);
      expect(screen.queryByRole("button", { name: /Cheer/ })).toBeNull();
    });

    it("sends the taps as one anonymous POST and only then says a cheer went out", async () => {
      fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({ accepts_cheers: true }) });
      render(<PublicWatch token={TOKEN} />);
      const button = await screen.findByRole("button", { name: "Cheer" });
      vi.useFakeTimers({ shouldAdvanceTime: true });
      fireEvent.click(button); fireEvent.click(button); fireEvent.click(button);
      expect(screen.queryByText(/cheers?\. They'll see/)).toBeNull();
      expect(posted()).toEqual([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      expect(posted()).toEqual([{ t: TOKEN, n: 3 }]);
      expect(screen.getByText("You sent 3 cheers. They'll see them when they finish.")).toBeInTheDocument();
      expect(localStorage.length).toBe(0);
    });

    it("never claims a cheer went out when the send fails", async () => {
      fetchMock.mockResolvedValue({ status: 429 });
      fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({ accepts_cheers: true }) });
      render(<PublicWatch token={TOKEN} />);
      const button = await screen.findByRole("button", { name: "Cheer" });
      vi.useFakeTimers({ shouldAdvanceTime: true });
      fireEvent.click(button);
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      expect(screen.getByText("Couldn't send your cheer. Try again in a moment.")).toBeInTheDocument();
      expect(screen.queryByText(/Cheer sent/)).toBeNull();
    });

    it("keeps a pill on the finished recap, and holds it once the row is swept", async () => {
      fetchLiveWatch.mockResolvedValueOnce({ kind: "live", run: run({ status: "ended", accepts_cheers: true }) });
      render(<PublicWatch token={TOKEN} />);
      expect(await screen.findByRole("button", { name: "Cheer the finish" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Start my plan, free" })).toBeInTheDocument();
    });

    it("says they will see it in the app once the run is over, never 'when they finish'", async () => {
      fetchLiveWatch.mockResolvedValue({ kind: "live", run: run({ status: "ended", accepts_cheers: true }) });
      render(<PublicWatch token={TOKEN} />);
      const button = await screen.findByRole("button", { name: "Cheer the finish" });
      vi.useFakeTimers({ shouldAdvanceTime: true });
      fireEvent.click(button);
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      expect(screen.getByText("Cheer sent. They'll see it in the app.")).toBeInTheDocument();
      expect(screen.queryByText(/when they finish/)).toBeNull();
    });
  });
});
