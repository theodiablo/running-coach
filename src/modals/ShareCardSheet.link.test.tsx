import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { ShareCardSheet } from "./ShareCardSheet";
import type { Run, SettingsState } from "../types";
import { shareCardLink, shareLinksOn } from "../share/shareLinkPublish";
import { shareText } from "../share/shareLinkText";

vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));
vi.mock("../share/shareEvents", () => ({ shareOpened: vi.fn(), shareHandedOff: vi.fn(), shareClosed: vi.fn() }));
vi.mock("../share/drawCard", async (orig) => ({ ...(await orig<typeof import("../share/drawCard")>()), drawCard: vi.fn() }));
vi.mock("../share/shareLinkText", () => ({ shareText: vi.fn() }));
vi.mock("../share/shareLinkPublish", async (orig) => ({ ...(await orig<typeof import("../share/shareLinkPublish")>()), shareLinksOn: vi.fn(), shareCardLink: vi.fn() }));

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob(["png"], { type: "image/png" })));
});
beforeEach(() => { vi.mocked(shareLinksOn).mockResolvedValue(true); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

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

describe("Share link", () => {
  it("is absent while app_config.share_links is off", async () => {
    vi.mocked(shareLinksOn).mockResolvedValue(false);
    open(run);
    await waitFor(() => expect(shareLinksOn).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Share link" })).toBeNull();
  });

  it("discloses that the page stays until removed, and names the route on a route card, with Hide route", async () => {
    open(run, points);
    expect(await screen.findByRole("button", { name: "Share link" })).toBeInTheDocument();
    expect(screen.getByText(/until you remove it\. Start and finish are hidden, but the route can still show your area/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide route" }));
    expect(screen.queryByRole("button", { name: "Hide route" })).toBeNull();
    expect(screen.getByText(/^Anyone with the link can see this card until you remove it\.\s*$/)).toBeInTheDocument();
  });

  it("adds the heart rate sentence only when the card shows it", async () => {
    open({ id: "i", date: today, type: "OTHER", km: 0, durationSec: 2700, activity: "bike", hr: 132 });
    await screen.findByRole("button", { name: "Share link" });
    expect(screen.queryByText(/It shows your heart rate/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show heart rate" }));
    expect(screen.getByText(/It shows your heart rate/)).toBeInTheDocument();
  });

  it("publishes this run's card on the tap and offers Copy link after", async () => {
    vi.mocked(shareCardLink).mockResolvedValue({ status: "published", token: "AAAAAAAAAAAAAAAAAAAAAA", url: "https://x.test/c/AAAAAAAAAAAAAAAAAAAAAA", share: "shared" });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    open(run, points);
    fireEvent.click(await screen.findByRole("button", { name: "Share link" }));
    await waitFor(() => expect(shareCardLink).toHaveBeenCalledTimes(1));
    const arg = vi.mocked(shareCardLink).mock.calls[0][0];
    expect(arg.runId).toBe("r1");
    expect(arg.card).toMatchObject({ v: 1, locale: "en", style: "route" });
    expect(arg.image).toBeInstanceOf(Blob);
    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://x.test/c/AAAAAAAAAAAAAAAAAAAAAA"));
  });

  it.each([
    [{ status: "limit", which: "day" }, /You've made 20 links today/],
    [{ status: "limit", which: "total" }, /You have 1000 shared cards\. Remove some in Settings/],
    [{ status: "limit", which: "global" }, /Links are busy today/],
    [{ status: "invalid" }, /can't be shared as a link/],
    [{ status: "off" }, /isn't available right now/],
    [{ status: "unavailable" }, /Couldn't create the link\. Check your connection/],
  ] as const)("shows %j as an amber notice and shares nothing", async (result, text) => {
    vi.mocked(shareCardLink).mockResolvedValue(result as never);
    open(run);
    fireEvent.click(await screen.findByRole("button", { name: "Share link" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });

  it("offers a second tap when the browser refused the share, and shares the same URL on it", async () => {
    vi.mocked(shareCardLink).mockResolvedValue({ status: "published", token: "AAAAAAAAAAAAAAAAAAAAAA", url: "https://x.test/c/AAAAAAAAAAAAAAAAAAAAAA", share: "blocked" });
    vi.mocked(shareText).mockResolvedValue("shared");
    open(run);
    fireEvent.click(await screen.findByRole("button", { name: "Share link" }));
    fireEvent.click(await screen.findByRole("button", { name: "Share the link" }));
    await waitFor(() => expect(shareText).toHaveBeenCalledWith({ text: "https://x.test/c/AAAAAAAAAAAAAAAAAAAAAA", url: "https://x.test/c/AAAAAAAAAAAAAAAAAAAAAA" }));
    expect(shareCardLink).toHaveBeenCalledTimes(1);
  });

  const notices: [string, Awaited<ReturnType<typeof shareCardLink>>, RegExp][] = [
    ["limit day", { status: "limit", which: "day" }, /You've made 20 links today\. Try again tomorrow\./],
    ["limit total", { status: "limit", which: "total" }, /You have 1000 shared cards\. Remove some in Settings/],
    ["limit global", { status: "limit", which: "global" }, /Links are busy today/],
    ["invalid", { status: "invalid" }, /can't be shared as a link/],
    ["off", { status: "off" }, /isn't available right now/],
    ["unavailable", { status: "unavailable" }, /Couldn't create the link/],
  ];
  it.each(notices)("shows the notice for %s", async (_name, result, text) => {
    vi.mocked(shareCardLink).mockResolvedValue(result);
    open(run);
    fireEvent.click(await screen.findByRole("button", { name: "Share link" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share the link" })).toBeNull();
  });

  it("offers Open shared cards only on the total limit: it closes the sheet and opens that Settings page", async () => {
    vi.mocked(shareCardLink).mockResolvedValue({ status: "limit", which: "day" });
    const onClose = vi.fn(), onOpenSharedCards = vi.fn();
    open(run, null, { onClose, onOpenSharedCards });
    fireEvent.click(await screen.findByRole("button", { name: "Share link" }));
    await screen.findByText(/links today/);
    expect(screen.queryByRole("button", { name: "Open shared cards" })).toBeNull();
    cleanup();
    vi.mocked(shareCardLink).mockResolvedValue({ status: "limit", which: "total" });
    open(run, null, { onClose, onOpenSharedCards });
    fireEvent.click(await screen.findByRole("button", { name: "Share link" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open shared cards" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenSharedCards).toHaveBeenCalledTimes(1);
  });

  it("publishes once on a double tap", async () => {
    let finish: (v: Awaited<ReturnType<typeof shareCardLink>>) => void = () => {};
    vi.mocked(shareCardLink).mockImplementation(() => new Promise(r => { finish = r; }));
    open(run);
    const btn = await screen.findByRole("button", { name: "Share link" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(shareCardLink).toHaveBeenCalledTimes(1));
    finish({ status: "invalid" });
    await screen.findByText(/can't be shared as a link/);
    expect(shareCardLink).toHaveBeenCalledTimes(1);
  });
});
