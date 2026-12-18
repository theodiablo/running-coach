import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Run, SettingsState } from "../types";

afterEach(cleanup);
vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../components/WatchConnectCard", () => ({
  WatchConnectCard: ({ brand, onSeen, onOpen }: { brand: string; onSeen: () => void; onOpen: () => void }) =>
    <><button type="button" onClick={onSeen}>seen {brand}</button><button type="button" onClick={onOpen}>open</button></>,
}));
vi.mock("../imports/cloudStatus", () => ({ cachedCloudStatus: (id: string) => (id === "polar" ? connectedCloud : null) }));
let connectedCloud = false;
const { Dashboard } = await import("./Dashboard");

const watcher = { raceDate: "", distanceKm: "", goalSec: "", raceFieldIntroSeen: true, runsWith: "watch", watchBrand: "garmin", watchConnectSeen: false } as unknown as SettingsState;

const renderDash = (over: Record<string, unknown> = {}) => {
  const props = {
    runs: [] as Run[], plan: null, settings: watcher, races: { participations: [], seenBadges: null },
    goTab: vi.fn(), goProgress: vi.fn(), goLog: vi.fn(), toggleSess: vi.fn(), skipSess: vi.fn(),
    openSettings: vi.fn(), openCoach: vi.fn(), showToast: vi.fn(),
    stretchLog: [], openStretch: vi.fn(), saveSettings: vi.fn(), patchSettings: vi.fn(),
    ...over,
  };
  render(<Dashboard {...(props as unknown as React.ComponentProps<typeof Dashboard>)} />);
  return props;
};

describe("Dashboard watch connect card", () => {
  it("takes the slot, spends itself once seen, and opens Integrations", () => {
    connectedCloud = false;
    const p = renderDash();
    fireEvent.click(screen.getByRole("button", { name: "seen garmin" }));
    expect(p.patchSettings).toHaveBeenCalledWith({ watchConnectSeen: true });
    fireEvent.click(screen.getByRole("button", { name: "open" }));
    expect(p.openSettings).toHaveBeenCalledWith("integrations");
  });

  it("never reaches an account the flag was not seeded for", () => {
    renderDash({ settings: { ...watcher, watchConnectSeen: undefined } });
    expect(screen.queryByRole("button", { name: /^seen/ })).toBeNull();
  });

  it("stays away while a cloud provider is connected", () => {
    connectedCloud = true;
    renderDash();
    expect(screen.queryByRole("button", { name: /^seen/ })).toBeNull();
  });
});
