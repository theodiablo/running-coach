import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ suggest: vi.fn() }));
vi.mock("../utils/routeSuggest", async (orig) => ({ ...(await orig<typeof import("../utils/routeSuggest")>()), routeSuggest: h.suggest }));
vi.mock("../components/RouteMap", () => ({ RouteMap: () => null }));
const saveRoute = vi.hoisted(() => vi.fn());
vi.mock("../savedRoutes", () => ({ listSavedRoutes: () => Promise.resolve([]), saveRoute, deleteSavedRoute: vi.fn(), renameSavedRoute: vi.fn() }));
vi.mock("../routes", () => ({ getRecentRoutePoints: () => Promise.resolve([]) }));

import { RouteFinderSheet } from "./RouteFinderSheet";

const route = { id: "r1", points: [[45, 4, null], [45.01, 4.01, null]], km: 5, elevation: 10 };
const location = { lat: 45, lng: 4 };
const taste = { remaining: 1, limit: 2, resetsOn: "2027-02-01" };

const mount = (props: Partial<React.ComponentProps<typeof RouteFinderSheet>> = {}) =>
  render(<RouteFinderSheet location={location} onClose={() => {}} onSelect={() => {}} showToast={() => {}} {...props} />);
const find = () => fireEvent.click(screen.getByRole("button", { name: /^find routes$/i }));

beforeEach(() => { h.suggest.mockReset(); });
afterEach(cleanup);

describe("RouteFinderSheet free taste", () => {
  it("shows nothing about a taste before the server reports one", () => {
    mount({ isPremium: false });
    expect(screen.queryByText(/free route search/i)).not.toBeInTheDocument();
  });

  it("shows one quiet remaining line for a free runner once the server reports it", async () => {
    h.suggest.mockResolvedValue({ status: "ok", routes: [route], taste });
    mount({ isPremium: false });
    find();
    expect(await screen.findByText(/1 free route search left this month/i)).toBeInTheDocument();
  });

  it("premium sees nothing new even if a taste were sent", async () => {
    h.suggest.mockResolvedValue({ status: "ok", routes: [route], taste });
    mount({ isPremium: true });
    find();
    await waitFor(() => expect(h.suggest).toHaveBeenCalled());
    await screen.findByText(/route 1/i);
    expect(screen.queryByText(/free route search/i)).not.toBeInTheDocument();
  });

  it("used up: a calm message with the reset date, one Premium link, and no more tries", async () => {
    h.suggest.mockResolvedValue({ status: "tasteUsedUp", taste: { ...taste, remaining: 0 } });
    const onOpenPremium = vi.fn();
    mount({ isPremium: false, onOpenPremium });
    find();
    expect(await screen.findByText(/come back on/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^find routes$/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /see premium/i }));
    expect(onOpenPremium).toHaveBeenCalledOnce();
  });

  it("flag off: today's premium-required reply hands a free runner to the teaser", async () => {
    h.suggest.mockResolvedValue({ status: "premiumRequired" });
    const onPremiumRequired = vi.fn();
    mount({ isPremium: false, onPremiumRequired });
    find();
    await waitFor(() => expect(onPremiumRequired).toHaveBeenCalledOnce());
  });
});

describe("RouteFinderSheet picks", () => {
  it("announces the terrain as one choice", () => {
    mount();
    fireEvent.click(screen.getByRole("radio", { name: "Hilly" }));
    expect(screen.getByRole("radio", { name: "Hilly" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Rolling" })).not.toBeChecked();
  });

  it("saving a candidate does not select it", async () => {
    h.suggest.mockResolvedValue({ status: "ok", routes: [route, { ...route, id: "r2" }] });
    mount();
    find();
    const second = await screen.findByRole("button", { name: /route 2/i });
    fireEvent.click(screen.getAllByRole("button", { name: /save/i })[1]!);
    expect(saveRoute).toHaveBeenCalledTimes(1);
    expect(second).toHaveAttribute("aria-pressed", "false");
  });
});
