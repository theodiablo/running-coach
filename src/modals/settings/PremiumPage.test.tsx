import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { useState } from "react";

const h = vi.hoisted(() => ({
  available: true, getPlans: vi.fn(), purchase: vi.fn(), restore: vi.fn(), openManage: vi.fn(), track: vi.fn(), sync: vi.fn(async () => {}), native: { isNative: false, isIos: false },
}));
vi.mock("../../native", () => ({ get isNative() { return h.native.isNative; }, get isIos() { return h.native.isIos; } }));
vi.mock("../../billing", () => ({
  billingAvailable: () => h.available, getPlans: h.getPlans, purchase: h.purchase, restore: h.restore, openManage: h.openManage,
}));
vi.mock("../../telemetry", () => ({ track: h.track }));
vi.mock("../../premium", async (orig) => ({ ...(await orig<typeof import("../../premium")>()), requestPremiumSync: h.sync }));

const { PremiumPage } = await import("./PremiumPage");

const PLANS = [
  { id: "annual", priceText: "€29.99", price: 29.99, currency: "EUR", period: "year", pricePerMonthText: "€2.50", intro: null },
  { id: "monthly", priceText: "€3.99", price: 3.99, currency: "EUR", period: "month", pricePerMonthText: null, intro: null },
];
const FUTURE = new Date(Date.now() + 40 * 864e5).toISOString();

// Mirrors App.tsx: the refresh resolves with the fresh value AND feeds it back as a prop.
function Harness({ initial = null, refresh }: { initial?: string | null; refresh: () => Promise<string | null> }) {
  const [until, setUntil] = useState<string | null>(initial);
  return <PremiumPage source="hub" premiumUntil={until} onRefreshPremium={async () => { const v = await refresh(); setUntil(v); return v; }}/>;
}

beforeEach(() => {
  h.available = true; h.native.isNative = false; h.native.isIos = false;
  h.getPlans.mockReset().mockResolvedValue(PLANS);
  h.purchase.mockReset(); h.restore.mockReset(); h.openManage.mockReset().mockResolvedValue(true); h.track.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("PremiumPage", () => {
  it("shows the real features, both store prices and annual pre-selected", async () => {
    render(<Harness refresh={async () => null}/>);
    expect(await screen.findByText("€29.99 per year")).toBeInTheDocument();
    expect(screen.getByText("€3.99 per month")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Yearly/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /Monthly/ })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("That is €2.50 per month.")).toBeInTheDocument();
    expect(screen.getByText("Save 37%")).toBeInTheDocument();
    expect(screen.getByText(/renews automatically until you cancel/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore purchases" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", expect.stringContaining("privacy"));
    expect(h.track).toHaveBeenCalledWith("premium_page_opened", { source: "hub" });
  });

  it("shows a whole price without empty decimals and claims no saving it cannot compute", async () => {
    h.getPlans.mockResolvedValue([
      { id: "annual", priceText: "€30.00", price: null, currency: null, period: "year", pricePerMonthText: "€2.50", intro: null },
      { id: "monthly", priceText: "€4.00", price: null, currency: null, period: "month", pricePerMonthText: null, intro: null },
    ]);
    render(<Harness refresh={async () => null}/>);
    expect(await screen.findByText("€30 per year")).toBeInTheDocument();
    expect(screen.getByText("€4 per month")).toBeInTheDocument();
    expect(screen.getByText(/^€30 per year\. Your subscription renews/)).toBeInTheDocument();
    expect(screen.queryByText(/^Save /)).toBeNull();
  });

  it("shows a premium runner their date and a manage button", async () => {
    render(<Harness initial={FUTURE} refresh={async () => FUTURE}/>);
    expect(screen.getByText("You are Premium")).toBeInTheDocument();
    expect(screen.getByText(/Active until/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }));
    await waitFor(() => expect(h.openManage).toHaveBeenCalled());
    expect(h.getPlans).not.toHaveBeenCalled();
  });

  it("re-reads the entitlement once on mount, so a runner who backed out of activating sees Premium", async () => {
    render(<Harness refresh={async () => FUTURE}/>);
    expect(await screen.findByText("You are Premium")).toBeInTheDocument();
    expect(screen.getByText(/Active until/)).toBeInTheDocument();
  });

  it("never claims a store renewal for a lifetime comp and shows no date", () => {
    render(<Harness initial="2100-01-01T00:00:00+00:00" refresh={async () => "2100-01-01T00:00:00+00:00"}/>);
    expect(screen.getByText("Active.")).toBeInTheDocument();
    expect(screen.queryByText(/Active until/)).toBeNull();
    expect(screen.queryByText(/renews automatically/)).toBeNull();
  });

  it("names the store in the renewal line for a subscriber", () => {
    render(<Harness initial={FUTURE} refresh={async () => FUTURE}/>);
    expect(screen.getByText(/If you subscribed in Google Play, it renews automatically/)).toBeInTheDocument();
  });

  it("shows Apple's 24-hour renewal rule only on iOS", async () => {
    const { unmount } = render(<Harness refresh={async () => null}/>);
    await screen.findByText("€29.99 per year");
    expect(screen.queryByText(/at least 24 hours/)).toBeNull();
    unmount();
    h.native.isNative = true; h.native.isIos = true;
    render(<Harness refresh={async () => null}/>);
    await screen.findByText("€29.99 per year");
    expect(screen.getByText(/charged to your Apple ID at confirmation of purchase/)).toBeInTheDocument();
    expect(screen.getByText(/at least 24 hours before the end of the current period/)).toBeInTheDocument();
  });

  it("on a native build without a usable offering says it is not available yet, not 'check your connection'", async () => {
    h.native.isNative = true;
    h.getPlans.mockResolvedValue({ error: "unavailable" });
    render(<Harness refresh={async () => null}/>);
    expect(await screen.findByText("Premium is not available in this version of the app yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Check your connection/)).toBeNull();
    cleanup();
    h.available = false;
    render(<Harness refresh={async () => null}/>);
    expect(screen.getByText("Premium is not available in this version of the app yet.")).toBeInTheDocument();
  });

  it("on the web (billing unavailable) is a calm note with no Subscribe button", () => {
    h.available = false;
    render(<Harness refresh={async () => null}/>);
    expect(screen.getByText(/subscription you start in the Android or iPhone app/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
    expect(h.getPlans).not.toHaveBeenCalled();
  });

  it("purchase, then activating, then premium once the re-read returns a date", async () => {
    h.purchase.mockResolvedValue("purchased");
    const refresh = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(FUTURE);
    render(<Harness refresh={refresh}/>);
    await screen.findByText("€29.99 per year");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(screen.getByText(/Activating your Premium/)).toBeInTheDocument());
    expect(h.purchase).toHaveBeenCalledWith("annual");
    await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
    await waitFor(() => expect(screen.getByText("You are Premium")).toBeInTheDocument());
    expect(refresh).toHaveBeenCalledTimes(4); // mount + three polls
    expect(h.track).toHaveBeenCalledWith("purchase_started", { plan: "annual" });
    expect(h.track).toHaveBeenCalledWith("purchase_completed", { plan: "annual" });
    expect(h.sync).toHaveBeenCalled();
  });

  it("buys the plan that was picked", async () => {
    h.purchase.mockResolvedValue("cancelled");
    render(<Harness refresh={async () => null}/>);
    await screen.findByText("€29.99 per year");
    fireEvent.click(screen.getByRole("radio", { name: /Monthly/ }));
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(h.purchase).toHaveBeenCalledWith("monthly"));
  });

  it("a cancelled purchase leaves the page unchanged and silent", async () => {
    h.purchase.mockResolvedValue("cancelled");
    const refresh = vi.fn(async () => null);
    render(<Harness refresh={refresh}/>);
    await screen.findByText("€29.99 per year");
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(h.track).toHaveBeenCalledWith("purchase_cancelled", { plan: "annual" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeEnabled();
    expect(refresh).toHaveBeenCalledTimes(1); // the mount re-read only
  });

  it("a pending purchase says it unlocks once approved", async () => {
    h.purchase.mockResolvedValue("pending");
    render(<Harness refresh={async () => null}/>);
    await screen.findByText("€29.99 per year");
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(await screen.findByText(/unlocks as soon as it is approved/)).toBeInTheDocument();
  });

  it("a failed purchase explains in plain words", async () => {
    h.purchase.mockResolvedValue({ error: "network" });
    render(<Harness refresh={async () => null}/>);
    await screen.findByText("€29.99 per year");
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not reach the store/);
    expect(h.track).toHaveBeenCalledWith("purchase_failed", { plan: "annual", stage: "purchase" });
  });

  it("offers a retry when the prices cannot load", async () => {
    h.getPlans.mockResolvedValueOnce({ error: "network" }).mockResolvedValue(PLANS);
    render(<Harness refresh={async () => null}/>);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("€29.99 per year")).toBeInTheDocument();
  });

  it("restore reports whether anything was found", async () => {
    h.restore.mockResolvedValue({ found: false });
    render(<Harness refresh={async () => null}/>);
    await screen.findByText("€29.99 per year");
    fireEvent.click(screen.getByRole("button", { name: "Restore purchases" }));
    expect(await screen.findByText(/no earlier purchase/)).toBeInTheDocument();
    expect(h.track).toHaveBeenCalledWith("purchase_restored", { found: false });
  });
});
