import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PublicCard from "./PublicCard";
import { readCard } from "./fetchCard";
import type { CardResult } from "./fetchCard";
import i18n from "../i18n";

const TOKEN = "AbC123_-xAbC123_-xAbC1";
const fixture = (name: string) => JSON.parse(readFileSync(resolve(__dirname, `../share/fixtures/public-card-v1-${name}.json`), "utf8"));
const served = (name: string) => readCard({ status: "ok", card: fixture(name) }) as CardResult;

const drawCard = vi.hoisted(() => vi.fn());
vi.mock("../share/drawCard", async (orig) => ({ ...(await orig<typeof import("../share/drawCard")>()), drawCard }));
vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));

const fetchMock = vi.fn<typeof fetch>();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

beforeEach(() => {
  fetchMock.mockReset();
  drawCard.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  localStorage.clear();
  sessionStorage.clear();
  document.head.querySelectorAll('meta[name="robots"], meta[name="referrer"]').forEach(el => el.remove());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("PublicCard", () => {
  it.each(["route", "number", "week"])("draws a live %s card from the served parameters, with an alt text and no storage", async (style) => {
    fetchMock.mockResolvedValue(json({ status: "ok", card: fixture(style) }));
    render(<PublicCard token={TOKEN} />);
    const img = await screen.findByRole("img");
    expect(img.tagName).toBe("CANVAS");
    expect(img.getAttribute("aria-label")).toMatch(/^Card preview: /);
    await waitFor(() => expect(drawCard).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Made with Running Coach")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Report this card/ })).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(bodies()).toEqual([{ t: TOKEN, open: true }]);
    expect(fetchMock.mock.calls[0]![0]).toMatch(/\/functions\/v1\/c$/);
  });

  it("offers both stores and the web app, never carrying the token", async () => {
    fetchMock.mockResolvedValue(json({ status: "ok", card: fixture("number") }));
    render(<PublicCard token={TOKEN} />);
    await screen.findByRole("img");
    const hrefs = screen.getAllByRole("link").map(a => a.getAttribute("href") ?? "");
    expect(hrefs).toHaveLength(3);
    expect(hrefs.join(" ")).not.toContain(TOKEN);
    expect(hrefs.some(h => h.includes("play.google.com"))).toBe(true);
    expect(hrefs.some(h => h.includes("apps.apple.com"))).toBe(true);
  });

  it("is unlisted while mounted", async () => {
    fetchMock.mockResolvedValue(json({ status: "ok", card: fixture("number") }));
    render(<PublicCard token={TOKEN} />);
    await screen.findByRole("img");
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
    expect(document.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe("no-referrer");
  });

  it("draws in the runner's language without switching the visitor's", async () => {
    fetchMock.mockResolvedValue(json({ status: "ok", card: { ...fixture("number"), locale: "fr" } }));
    render(<PublicCard token={TOKEN} />);
    const img = await screen.findByRole("img");
    expect(i18n.language).toBe("en");
    expect(img.getAttribute("aria-label")).toMatch(/^Aperçu de la carte : Chiffre, Nouveau record perso/);
    expect(screen.getByText("Made with Running Coach")).toBeInTheDocument();
  });

  it("says a dead link is no longer shared, still offering the app", async () => {
    fetchMock.mockResolvedValue(json({ status: "gone" }));
    render(<PublicCard token={TOKEN} />);
    expect(await screen.findByText("This card is no longer shared")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button", { name: /Report/ })).toBeNull();
    expect(screen.getAllByRole("link").length).toBeGreaterThanOrEqual(2);
    expect(drawCard).not.toHaveBeenCalled();
  });

  it("reads a 503 as a broken server, never a dead link, and retries without recounting", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "unavailable" }, 503));
    render(<PublicCard token={TOKEN} />);
    expect(await screen.findByText("Couldn't load the card")).toBeInTheDocument();
    expect(screen.queryByText("This card is no longer shared")).toBeNull();
    fetchMock.mockResolvedValueOnce(json({ status: "ok", card: fixture("route") }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("img");
    expect(bodies()).toEqual([{ t: TOKEN, open: true }, { t: TOKEN }]);
  });

  it("treats a network failure, a non-JSON answer and a card that fails validation as errors", async () => {
    for (const answer of [() => Promise.reject(new TypeError("offline")),
      () => Promise.resolve(new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } })),
      () => Promise.resolve(json({ status: "ok", card: { ...fixture("number"), extra: "<img onerror=x>" } }))]) {
      fetchMock.mockReset();
      fetchMock.mockImplementation(answer);
      const { unmount } = render(<PublicCard token={TOKEN} />);
      expect(await screen.findByText("Couldn't load the card")).toBeInTheDocument();
      unmount();
    }
  });

  it("reports the card once and says thanks", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "ok", card: fixture("route") }));
    render(<PublicCard token={TOKEN} />);
    await screen.findByRole("img");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    fireEvent.click(screen.getByRole("button", { name: /Report this card/ }));
    expect(await screen.findByText("Thanks, we'll take a look.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Report this card/ })).toBeNull();
    expect(bodies()[1]).toEqual({ t: TOKEN, report: true });
  });

  it("lets the visitor try a failed report again", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "ok", card: fixture("route") }));
    render(<PublicCard token={TOKEN} />);
    await screen.findByRole("img");
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    fireEvent.click(screen.getByRole("button", { name: /Report this card/ }));
    expect(await screen.findByText("Couldn't send the report. Try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Report this card/ })).toBeEnabled();
  });
});

describe("readCard", () => {
  it("keeps a clean race title `c` added and refuses a dirty one", () => {
    const week = fixture("week");
    week.model.header = { kind: "race", editionId: "behobia-2026-11-08", daysToGo: 12 };
    const withTitle = (title: unknown) => ({ ...week, model: { ...week.model, header: { ...week.model.header, title } } });
    const ok = readCard({ status: "ok", card: withTitle("Behobia-San Sebastián 2026") });
    expect(ok.kind === "card" && ok.card.style === "week" && ok.card.model.header).toMatchObject({ title: "Behobia-San Sebastián 2026" });
    for (const bad of ["<img onerror=x>", "see https://x.example", "a\u202Eb", "x".repeat(300), 42]) {
      const r = readCard({ status: "ok", card: withTitle(bad) });
      expect(r.kind === "card" && r.card.style === "week" && "title" in r.card.model.header && r.card.model.header.title).toBeFalsy();
    }
  });

  it("refuses a title on a block header and unknown statuses", () => {
    expect(readCard({ status: "nope" }).kind).toBe("error");
    expect(readCard(null).kind).toBe("error");
    expect(served("number").kind).toBe("card");
  });
});
