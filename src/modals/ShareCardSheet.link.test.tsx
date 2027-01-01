import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { ShareCardSheet } from "./ShareCardSheet";
import type { Run, SettingsState } from "../types";
import { loadPhoto } from "../share/photo";
import { publishCardLink, shareLinksOn } from "../share/shareLinkPublish";
import { opensShareSheet, shareImage } from "../share/shareImage";

vi.mock("../share/photo", async (orig) => ({ ...(await orig<typeof import("../share/photo")>()), loadPhoto: vi.fn() }));
vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));
vi.mock("../share/shareEvents", () => ({ shareOpened: vi.fn(), shareHandedOff: vi.fn(), shareClosed: vi.fn() }));
vi.mock("../share/drawCard", async (orig) => ({ ...(await orig<typeof import("../share/drawCard")>()), drawCard: vi.fn() }));
vi.mock("../share/shareImage", async (orig) => ({ ...(await orig<typeof import("../share/shareImage")>()), shareImage: vi.fn(), opensShareSheet: vi.fn() }));
vi.mock("../share/shareLinkPublish", async (orig) => ({ ...(await orig<typeof import("../share/shareLinkPublish")>()), shareLinksOn: vi.fn(), publishCardLink: vi.fn() }));

const URL1 = "https://x.test/c/AAAAAAAAAAAAAAAAAAAAAA";
const published = { status: "published", token: "AAAAAAAAAAAAAAAAAAAAAA", url: URL1 } as const;

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob(["png"], { type: "image/png" })));
});
beforeEach(() => {
  vi.mocked(shareLinksOn).mockResolvedValue(true);
  vi.mocked(shareImage).mockResolvedValue("shared");
  vi.mocked(opensShareSheet).mockReturnValue(true);
  Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(navigator, "userActivation", { value: undefined, configurable: true });
});

const settings = { raceDate: "", goalSec: "", distanceKm: "", raceElevation: 0, name: "" } as unknown as SettingsState;
const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const points = Array.from({ length: 801 }, (_, i) => {
  const x = (i <= 400 ? i : 800 - i) * 10;
  return [48.85 + (i > 400 ? 0.004 : 0), 2.35 + x / 73300, i * 1000, null] as const;
});

const open = (run: Run, pts: typeof points | null = null, extra: { onClose?: () => void; onOpenSharedCards?: () => void } = {}) =>
  render(<ShareCardSheet entry="detail" run={run} runs={[]} plan={null} settings={settings} participations={[]} points={pts} showToast={vi.fn()} onClose={extra.onClose ?? vi.fn()} onOpenSharedCards={extra.onOpenSharedCards} />);
const run: Run = { id: "r1", date: today, type: "EASY", km: 8, durationSec: 2800, source: "gps" };
const shareBtn = () => screen.findByRole("button", { name: /^(Share|Download image)$/ });
const textOf = (call: number) => vi.mocked(shareImage).mock.calls[call]![1] as string;
const linkSwitch = () => screen.findByRole("button", { name: "Add a link" });

describe("Share with a link", () => {
  it("shows the switch, on by default, only when links are on and the run has an id", async () => {
    open(run);
    expect(await linkSwitch()).toHaveAttribute("aria-pressed", "true");
    cleanup();
    vi.mocked(shareLinksOn).mockResolvedValue(false);
    open(run);
    await waitFor(() => expect(shareLinksOn).toHaveBeenCalledTimes(2));
    await shareBtn();
    expect(screen.queryByRole("button", { name: "Add a link" })).toBeNull();
    cleanup();
    vi.mocked(shareLinksOn).mockResolvedValue(true);
    open({ ...run, id: undefined } as unknown as Run);
    await shareBtn();
    await waitFor(() => expect(shareLinksOn).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("button", { name: "Add a link" })).toBeNull();
  });

  it("names the route in the hint on a route card, and the heart rate only when shown", async () => {
    open(run, points);
    await linkSwitch();
    expect(screen.getByText(/until you remove it\. The first and last few hundred metres are left out, but the route can still show your area/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show the route" }));
    expect(screen.getByText(/^Anyone with the link can see this card until you remove it\.$/)).toBeInTheDocument();
    cleanup();
    open({ id: "i", date: today, type: "OTHER", km: 0, durationSec: 2700, activity: "bike", hr: 132 });
    await linkSwitch();
    expect(screen.queryByText(/It shows your heart rate/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show heart rate" }));
    expect(screen.getByText(/It shows your heart rate/)).toBeInTheDocument();
  });

  it("one tap publishes once and shares the image with the card URL in the text", async () => {
    vi.mocked(publishCardLink).mockResolvedValue(published);
    open(run, points);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    const arg = vi.mocked(publishCardLink).mock.calls[0]![0];
    expect(arg.runId).toBe("r1");
    expect(arg.card).toMatchObject({ v: 1, locale: "en", style: "route" });
    expect(arg.image).toBeInstanceOf(Blob);
    expect(textOf(0)).toContain(URL1);
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });

  it("reuses the URL for the same card, and publishes a new one when the card changes", async () => {
    vi.mocked(publishCardLink).mockResolvedValue(published);
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(2));
    expect(publishCardLink).toHaveBeenCalledTimes(1);
    expect(textOf(1)).toContain(URL1);
    fireEvent.click(screen.getByRole("button", { name: "Show pace" }));
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(3));
    expect(publishCardLink).toHaveBeenCalledTimes(2);
  });

  it("publishes a new page when the ends are shown, and says the whole route is on it", async () => {
    vi.mocked(publishCardLink).mockResolvedValue(published);
    open(run, points);
    await linkSwitch();
    expect(screen.getByText(/The first and last few hundred metres are left out/)).toBeInTheDocument();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /Hide start and finish/ }));
    expect(screen.getByText(/It shows the whole route/)).toBeInTheDocument();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(2));
    expect(publishCardLink).toHaveBeenCalledTimes(2);
    const paths = (n: number) => JSON.stringify((vi.mocked(publishCardLink).mock.calls[n]![0].card as { shape: unknown }).shape);
    expect(paths(1)).not.toBe(paths(0));
  });

  it("a card with the runner's own words gets no link, and clearing them brings it back", async () => {
    open(run, points);
    await linkSwitch();
    fireEvent.click(screen.getByRole("button", { name: "Write your own phrase" }));
    fireEvent.change(screen.getByLabelText("Your own phrase"), { target: { value: "Ran it with Ane" } });
    expect(screen.queryByRole("button", { name: "Add a link" })).toBeNull();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(publishCardLink).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Your own phrase"), { target: { value: " " } });
    expect(await linkSwitch()).toBeInTheDocument();
  });

  it("a photo added after a link was published sends the store link, as a JPEG, and Remove brings the link back", async () => {
    vi.mocked(publishCardLink).mockResolvedValue(published);
    vi.mocked(loadPhoto).mockResolvedValue(document.createElement("canvas"));
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(textOf(0)).toContain(URL1);
    fireEvent.change(screen.getByTestId("photo-pick"), { target: { files: [new File(["x"], "me.jpg")] } });
    await screen.findByRole("button", { name: "Remove" });
    expect(screen.queryByRole("button", { name: "Add a link" })).toBeNull();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(2));
    expect(publishCardLink).toHaveBeenCalledTimes(1);
    expect(textOf(1)).not.toContain(URL1);
    expect(vi.mocked(shareImage).mock.calls[1]![0].fileName).toMatch(/\.jpg$/);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await linkSwitch()).toBeInTheDocument();
  });

  it("with the switch off, publishes nothing and shares the store link", async () => {
    open(run);
    fireEvent.click(await linkSwitch());
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(publishCardLink).not.toHaveBeenCalled();
    expect(textOf(0)).toContain("/get?src=share-");
  });

  it.each([
    [{ status: "limit", which: "day" }, /You've made 20 links today/],
    [{ status: "limit", which: "total" }, /You have 1000 shared cards\. Remove some in Settings/],
    [{ status: "limit", which: "global" }, /Links are busy today/],
    [{ status: "invalid" }, /can't be shared as a link/],
    [{ status: "off" }, /isn't available right now/],
    [{ status: "unavailable" }, /Couldn't create the link\. Check your connection/],
  ] as const)("shows %j as an amber notice and still shares the image with the store link", async (result, text) => {
    vi.mocked(publishCardLink).mockResolvedValue(result as never);
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    expect(await screen.findByText(text)).toBeInTheDocument();
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(textOf(0)).toContain("/get?src=share-");
    expect(textOf(0)).not.toContain("/c/");
  });

  it("does not publish again after invalid or off, but retries after unavailable", async () => {
    vi.mocked(publishCardLink).mockResolvedValue({ status: "invalid" });
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(2));
    expect(publishCardLink).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/can't be shared as a link/)).toBeInTheDocument();
    cleanup();
    vi.mocked(publishCardLink).mockReset().mockResolvedValue({ status: "unavailable" });
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(3));
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(4));
    expect(publishCardLink).toHaveBeenCalledTimes(2);
  });

  it("offers Open shared cards only on the total limit: it closes the sheet and opens that Settings page", async () => {
    vi.mocked(publishCardLink).mockResolvedValue({ status: "limit", which: "day" });
    const onClose = vi.fn(), onOpenSharedCards = vi.fn();
    open(run, null, { onClose, onOpenSharedCards });
    await linkSwitch();
    fireEvent.click(await shareBtn());
    await screen.findByText(/links today/);
    expect(screen.queryByRole("button", { name: "Open shared cards" })).toBeNull();
    cleanup();
    vi.mocked(publishCardLink).mockResolvedValue({ status: "limit", which: "total" });
    open(run, null, { onClose, onOpenSharedCards });
    await linkSwitch();
    fireEvent.click(await shareBtn());
    fireEvent.click(await screen.findByRole("button", { name: "Open shared cards" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenSharedCards).toHaveBeenCalledTimes(1);
  });

  it("web, activation expired over the publish: says the link is ready without sharing; the next tap shares it", async () => {
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    vi.mocked(publishCardLink).mockResolvedValue(published);
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    expect(await screen.findByText("Your link is ready. Tap Share to send it.")).toBeInTheDocument();
    expect(shareImage).not.toHaveBeenCalled();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(textOf(0)).toContain(URL1);
    expect(publishCardLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Your link is ready/)).toBeNull();
  });

  it("hides the switch where Share downloads: a download drops the text, so the link would reach no one", async () => {
    vi.mocked(opensShareSheet).mockReturnValue(false);
    open(run);
    fireEvent.click(await screen.findByRole("button", { name: "Download image" }));
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Add a link" })).toBeNull();
    expect(publishCardLink).not.toHaveBeenCalled();
  });

  it("web, no activation API: treats a fresh publish as lapsed and waits for a second tap", async () => {
    Object.defineProperty(navigator, "userActivation", { value: undefined, configurable: true });
    vi.mocked(publishCardLink).mockResolvedValue(published);
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    expect(await screen.findByText("Your link is ready. Tap Share to send it.")).toBeInTheDocument();
    expect(shareImage).not.toHaveBeenCalled();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(textOf(0)).toContain(URL1);
  });

  it("web, a failed publish that lapsed the activation: the next tap sends the image with the store link, publishing nothing", async () => {
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    vi.mocked(publishCardLink).mockResolvedValue({ status: "unavailable" });
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    expect(await screen.findByText("Tap Share to send the image without the link.")).toBeInTheDocument();
    expect(shareImage).not.toHaveBeenCalled();
    fireEvent.click(await shareBtn());
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(publishCardLink).toHaveBeenCalledTimes(1);
    expect(textOf(0)).toContain("/get?src=share-");
  });

  it("a notice about one card goes once the card changes", async () => {
    vi.mocked(publishCardLink).mockResolvedValue({ status: "limit", which: "day" });
    open(run);
    await linkSwitch();
    fireEvent.click(await shareBtn());
    expect(await screen.findByText(/links today/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show pace" }));
    await waitFor(() => expect(screen.queryByText(/links today/)).toBeNull());
  });

  it("publishes once on a double tap", async () => {
    let finish: (v: Awaited<ReturnType<typeof publishCardLink>>) => void = () => {};
    vi.mocked(publishCardLink).mockImplementation(() => new Promise(r => { finish = r; }));
    open(run);
    await linkSwitch();
    const btn = await shareBtn();
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(publishCardLink).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "Creating link…" })).toBeDisabled();
    finish(published);
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1));
    expect(publishCardLink).toHaveBeenCalledTimes(1);
  });
});
