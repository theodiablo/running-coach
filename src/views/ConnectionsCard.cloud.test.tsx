import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import type { SettingsState } from "../types";

// A live cloud provider (Polar is dormant in tests — no VITE_POLAR_CLIENT_ID),
// mocked at the registry seam so the row renders without any OAuth machinery.
let resolveStatus: (ok: boolean) => void = () => {};
let rejectStatus: () => void = () => {};
vi.mock("../imports/registry", () => ({
  importProviders: [{
    id: "polar",
    kind: "cloud",
    label: "Polar",
    isAvailable: () => true,
    isConnected: () => new Promise<boolean>((r, j) => { resolveStatus = r; rejectStatus = () => j(new Error("offline")); }),
    connect: async () => false,
    scan: async () => [],
  }],
  healthStoreProviderIds: new Set(["healthconnect", "healthkit"]),
  providerEnabledInSettings: (s: { imports?: Record<string, boolean> }, id: string) => !!s.imports?.[id],
}));

let cached: boolean | null = null;
vi.mock("../imports/cloudStatus", () => ({
  cachedCloudStatus: () => cached,
  setCloudStatus: () => {},
  refreshCloudStatus: (p: { isConnected: () => Promise<boolean> }) => p.isConnected(),
}));

import { ConnectionsCard } from "./ConnectionsCard";

afterEach(() => { cleanup(); cached = null; });

describe("ConnectionsCard cloud row", () => {
  // Regression: the provider's own help and the card-wide footnote were both
  // labelled "How it works" and rendered back to back under the Polar row, so
  // the section read as duplicated and neither label said what it covered.
  it("names the provider in its help label, distinct from the card footnote", async () => {
    render(<ConnectionsCard settings={{} as SettingsState} saveSettings={() => {}} />);
    await act(async () => resolveStatus(false));
    const help = await screen.findByRole("button", { name: "How Polar works" });
    expect(screen.getByRole("button", { name: "About these connections" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "How it works" })).toBeNull();

    // And it still explains Polar specifically once opened.
    fireEvent.click(help);
    expect(await screen.findByText(/import finished runs/)).toBeInTheDocument();
  });

  it("says it is checking, never 'Not set up', before the status answers", async () => {
    render(<ConnectionsCard settings={{} as SettingsState} saveSettings={() => {}} />);
    expect(screen.getByText("Checking…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    await act(async () => resolveStatus(false));
    expect(screen.getByText("Not set up")).toBeInTheDocument();
  });

  it("paints the last known status at once, on the first render", () => {
    cached = true;
    const settings = { imports: { polar: true } } as unknown as SettingsState;
    render(<ConnectionsCard settings={settings} saveSettings={() => {}} />);
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("keeps the last known status when the check fails", async () => {
    cached = true;
    const settings = { imports: { polar: true } } as unknown as SettingsState;
    render(<ConnectionsCard settings={settings} saveSettings={() => {}} />);
    await act(async () => rejectStatus());
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });
});
