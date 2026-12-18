import { beforeEach, describe, expect, it, vi } from "vitest";

const track = vi.fn();
vi.mock("./index", () => ({ track: (...a: unknown[]) => track(...a) }));

import { nextScreenReport, reportScreen, resetScreenReport, screenForTab } from "./screens";

describe("screen reporting", () => {
  beforeEach(() => { track.mockReset(); track.mockReturnValue(true); resetScreenReport(); });

  it("skips a consecutive duplicate", () => {
    expect(nextScreenReport("dash", "dash")).toBeNull();
    expect(nextScreenReport("dash", "plan")).toBe("plan");
    expect(nextScreenReport(null, "dash")).toBe("dash");
  });

  it("fires once per change and again on return", () => {
    reportScreen("dash"); reportScreen("dash"); reportScreen("plan"); reportScreen("dash");
    expect(track.mock.calls).toEqual([
      ["screen_viewed", { screen: "dash" }],
      ["screen_viewed", { screen: "plan" }],
      ["screen_viewed", { screen: "dash" }],
    ]);
  });

  it("reports a screen again once a dropped event can be sent", () => {
    track.mockReturnValue(false);
    reportScreen("dash");
    track.mockReturnValue(true);
    reportScreen("dash");
    expect(track).toHaveBeenLastCalledWith("screen_viewed", { screen: "dash" });
    reportScreen("dash");
    expect(track).toHaveBeenCalledTimes(2);
  });

  it("starts over after a reset", () => {
    reportScreen("dash"); resetScreenReport(); reportScreen("dash");
    expect(track).toHaveBeenCalledTimes(2);
  });

  it("names the log form apart from Progress's log", () => {
    expect(screenForTab("log")).toBe("log_run");
    expect(screenForTab("races")).toBe("races");
  });
});
