import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { SettingsState } from "../../types";

vi.mock("../../native", () => ({ isNative: false, isAndroid: false, isIos: false, platform: "web" }));
vi.mock("../../telemetry", () => ({ track: vi.fn() }));
const connect = vi.fn();
const polar = { id: "polar", label: "Polar", kind: "cloud", connect: vi.fn(), isAvailable: () => true };
vi.mock("../../hooks/useConnections", () => ({
  useCloudProviders: () => [polar],
  useCloudConnection: () => ({ connected: false, busy: false, on: false, label: "Polar Flow", connect }),
  useHealthStore: () => ({}),
  useBleSensor: () => ({}),
}));

const { RunsWithSection } = await import("./RunsWithSection");

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const renderSection = (settings: Partial<SettingsState>, onImportFile?: () => void) => {
  const saveSettings = vi.fn();
  render(<RunsWithSection settings={settings as SettingsState} saveSettings={saveSettings} onImportFile={onImportFile}/>);
  return saveSettings;
};

describe("RunsWithSection", () => {
  it("asks first, and saves the answer with its brand", () => {
    const saveSettings = renderSection({});
    fireEvent.click(screen.getByRole("radio", { name: /A watch/ }));
    fireEvent.click(screen.getByRole("button", { name: "Polar" }));
    expect(saveSettings).toHaveBeenCalledWith({ runsWith: "watch", watchBrand: "polar" });
  });

  it("shows the answer compactly with one sentence and the cloud connect button", () => {
    renderSection({ runsWith: "watch", watchBrand: "polar" });
    expect(screen.getByText("Polar watch")).toBeInTheDocument();
    expect(screen.getByText(/Connect your Polar account/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect Polar Flow" }));
    expect(connect).toHaveBeenCalled();
  });

  it("points a web Suunto runner without a Suunto cloud to the file import", () => {
    const onImportFile = vi.fn();
    renderSection({ runsWith: "watch", watchBrand: "suunto" }, onImportFile);
    expect(screen.getByText(/import the file here/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Import/ }));
    expect(onImportFile).toHaveBeenCalled();
  });

  it("says plainly that a phone-only runner has nothing to connect, and lets them change", () => {
    renderSection({ runsWith: "phone" });
    expect(screen.getByText(/records your run with your phone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByRole("radiogroup")).toBeInTheDocument();
  });
});
