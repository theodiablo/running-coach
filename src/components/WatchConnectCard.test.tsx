import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

const track = vi.fn();
vi.mock("../telemetry", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("../native", () => ({ isNative: true, isAndroid: true, isIos: false, platform: "android" }));
vi.mock("../hooks/useConnections", () => ({ useCloudProviders: () => [{ id: "garmin" }] }));

const { WatchConnectCard } = await import("./WatchConnectCard");

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("WatchConnectCard", () => {
  it("names the brand's path, is spent on sight, and opens Integrations", () => {
    const onSeen = vi.fn(), onOpen = vi.fn();
    render(<WatchConnectCard brand="garmin" onSeen={onSeen} onOpen={onOpen}/>);
    expect(screen.getByText(/Connect your Garmin account/)).toBeInTheDocument();
    expect(onSeen).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("hint_shown", { hint: "watch_connect" });
    fireEvent.click(screen.getByRole("button", { name: "Set it up" }));
    expect(track).toHaveBeenCalledWith("hint_resolved", { hint: "watch_connect", how: "acted" });
    expect(onOpen).toHaveBeenCalled();
  });

  it("falls back to the health store for a brand without a cloud here", () => {
    render(<WatchConnectCard brand="polar" onSeen={vi.fn()} onOpen={vi.fn()}/>);
    expect(screen.getByText(/saves runs to Health Connect/)).toBeInTheDocument();
  });

  it("goes away when dismissed, and says how", () => {
    render(<WatchConnectCard brand="garmin" onSeen={vi.fn()} onOpen={vi.fn()}/>);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(track).toHaveBeenCalledWith("hint_resolved", { hint: "watch_connect", how: "dismissed" });
    expect(screen.queryByText("Connect your watch")).not.toBeInTheDocument();
  });
});
