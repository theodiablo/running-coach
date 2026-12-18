import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import type { Run, SettingsState } from "../types";

afterEach(cleanup);
vi.mock("../telemetry", () => ({ track: vi.fn() }));
const garmin = vi.hoisted(() => ({ available: true, connected: false as boolean | null, server: false }));
vi.mock("../imports/providers/garmin", async (orig) => {
  const actual = await orig<typeof import("../imports/providers/garmin")>();
  return { ...actual, garminProvider: { ...actual.garminProvider, isAvailable: () => garmin.available } };
});
vi.mock("../imports/cloudStatus", () => ({
  cachedCloudStatus: () => garmin.connected,
  refreshCloudStatus: vi.fn(() => Promise.resolve(garmin.server)),
}));
vi.mock("../components/GarminIntroCard", () => ({
  GarminIntroCard: ({ onSeen, onConnect, onDismiss }: { onSeen: () => void; onConnect: () => void; onDismiss: () => void }) => (
    <div>
      <button type="button" onClick={onSeen}>garmin seen</button>
      <button type="button" onClick={onConnect}>garmin connect</button>
      <button type="button" onClick={onDismiss}>garmin dismiss</button>
    </div>
  ),
}));
const { Dashboard } = await import("./Dashboard");
const { refreshCloudStatus } = await import("../imports/cloudStatus");

vi.useFakeTimers({ shouldAdvanceTime: true });
vi.setSystemTime(new Date("2026-03-10T18:00:00"));

const settings = { raceDate: "", distanceKm: "", goalSec: "" } as unknown as SettingsState;

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan: null, settings, races: { participations: [], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(), garminIntroOpen: true,
    ...over,
  };
  const view = render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return { props, view };
};
const card = () => screen.queryByRole("button", { name: "garmin connect" });

beforeEach(() => { garmin.available = true; garmin.connected = false; garmin.server = false; vi.mocked(refreshCloudStatus).mockClear(); });

describe("Dashboard Garmin announcement", () => {
  it("shows to a flagged account and is spent once seen", () => {
    const { props } = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "garmin seen" }));
    expect(props.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ garminIntroSeen: true }));
  });

  it("needs the flag, and asks the server nothing without it", () => {
    garmin.connected = null;
    renderDash({ garminIntroOpen: false });
    expect(card()).toBeNull();
    expect(refreshCloudStatus).not.toHaveBeenCalled();
  });

  it("appears when the flag lands after the first render", () => {
    const { props, view } = renderDash({ garminIntroOpen: false });
    view.rerender(<Dashboard {...({ ...props, garminIntroOpen: true } as unknown as React.ComponentProps<typeof Dashboard>)} />);
    expect(card()).not.toBeNull();
  });

  it("never comes back once seen", () => {
    garmin.connected = null;
    renderDash({ settings: { ...settings, garminIntroSeen: true } });
    expect(card()).toBeNull();
    expect(refreshCloudStatus).not.toHaveBeenCalled();
  });

  it("stays away while Garmin is dormant or already connected", () => {
    garmin.available = false;
    garmin.connected = null;
    renderDash();
    expect(card()).toBeNull();
    expect(refreshCloudStatus).not.toHaveBeenCalled();
    cleanup();
    garmin.available = true;
    garmin.connected = true;
    renderDash();
    expect(card()).toBeNull();
  });

  it("Connect opens Integrations and the card goes", () => {
    const { props } = renderDash();
    expect(refreshCloudStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "garmin connect" }));
    expect(props.openSettings).toHaveBeenCalledWith("integrations");
    expect(card()).toBeNull();
  });

  it("stays on screen once marked seen, until the runner leaves Home", () => {
    const { props, view } = renderDash();
    view.rerender(<Dashboard {...({ ...props, settings: { ...settings, garminIntroSeen: true } } as unknown as React.ComponentProps<typeof Dashboard>)} />);
    expect(card()).not.toBeNull();
  });

  it("asks the server on a device that never checked, and drops the card for a connected account", async () => {
    garmin.connected = null;
    garmin.server = true;
    renderDash();
    await waitFor(() => expect(card()).toBeNull());
  });

  it("keeps the card when the server says not connected", async () => {
    garmin.connected = null;
    renderDash();
    await act(async () => {});
    expect(refreshCloudStatus).toHaveBeenCalledTimes(1);
    expect(card()).not.toBeNull();
  });

  it("keeps the card when the check fails, and doesn't retry", async () => {
    garmin.connected = null;
    vi.mocked(refreshCloudStatus).mockRejectedValueOnce(new Error("offline"));
    renderDash();
    await act(async () => {});
    expect(card()).not.toBeNull();
    expect(refreshCloudStatus).toHaveBeenCalledTimes(1);
  });

  it("Not now hides it", () => {
    renderDash();
    expect(card()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "garmin dismiss" }));
    expect(card()).toBeNull();
  });

  it("waits while a recorder is open", () => {
    renderDash({ recorderOpen: true });
    expect(card()).toBeNull();
  });
});
