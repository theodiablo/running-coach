import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

// The native recorder with no heart-rate source: the one state the generic "Train by heart rate?" sheet exists for.
vi.mock("../geo/source", () => ({ geoSource: { isAvailable: () => true, checkPermissions: async () => true, requestPermissions: async () => true, watchPosition: () => ({ id: "w0" }), clearWatch: () => {} } }));
vi.mock("../hr/source", () => ({ getHrSource: () => null }));
vi.mock("../hr/device", () => ({ getPairedDevice: () => null, setPairedDevice: vi.fn() }));
vi.mock("../hr/healthconnect", () => ({ hasHealthConnectAuthorization: () => false }));
vi.mock("../healthkit/import", () => ({ hasHealthKitAuthorization: () => false }));
vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false, platform: "android" }));
vi.mock("../routes", () => ({ saveRoute: vi.fn(async () => "r"), queuePendingRoute: vi.fn() }));
vi.mock("../hooks/usePrefersReducedMotion", () => ({ usePrefersReducedMotion: () => true }));

import { useState } from "react";
import "../i18n";
import { IndoorTracker } from "./IndoorTracker";
import type { SettingsState } from "../types";

const base = { maxHR: 200, restHR: 60, hrMethod: "off" } as unknown as SettingsState;

// The hub's half: the answer is persisted and handed back as settings.
function Harness({ onAsked, initial = base }: { onAsked: () => void; initial?: SettingsState }) {
  const [settings, setSettings] = useState(initial);
  return <IndoorTracker settings={settings} onFinish={() => {}} onClose={() => {}}
    onHrSetupAsked={() => { onAsked(); setSettings(s => ({ ...s, hrSetupAsked: true })); }} />;
}
const start = () => fireEvent.click(screen.getByRole("button", { name: /^start/i }));
const sheet = () => screen.queryByText("Train by heart rate?");

beforeEach(() => { cleanup(); localStorage.clear(); });

describe("IndoorTracker · the heart-rate setup prompt", () => {
  it("asks on the first Start, then never again, and leaves the row to connect a sensor", () => {
    const onAsked = vi.fn();
    render(<Harness onAsked={onAsked} />);
    start();
    expect(sheet()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onAsked).toHaveBeenCalledTimes(1);
    expect(sheet()).toBeNull();
  });

  it("goes straight to the session for a runner who was already asked", () => {
    render(<Harness onAsked={() => {}} initial={{ ...base, hrSetupAsked: true }} />);
    expect(screen.getByRole("button", { name: "Connect a sensor" })).toBeTruthy();
    start();
    expect(sheet()).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect a sensor" })).toBeNull();
  });
});
