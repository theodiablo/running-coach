import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { buildWidgetPayload } from "../../utils/homeWidget";
import type { SettingsState } from "../../types";
import type { HomeWidgetInput } from "../../widget/homeWidget";

const widget = vi.hoisted(() => ({ count: 0 }));
afterEach(cleanup);
vi.mock("../../native", () => ({ isNative: true, isAndroid: false, isIos: true, platform: "ios" }));
vi.mock("../../widget/homeWidget", () => ({
  buildHomeWidgetPayload: (i: HomeWidgetInput) => buildWidgetPayload(i),
  homeWidgetStatus: async () => ({ supported: true, pinSupported: false, count: widget.count }),
  requestWidgetPin: async () => false,
}));
const { HomeWidgetPage } = await import("./HomeWidgetPage");

const input: HomeWidgetInput = { plan: null, runs: [], settings: { distanceKm: "", raceDate: "" } as unknown as SettingsState, today: "2026-03-09" };

describe("HomeWidgetPage on iPhone", () => {
  it("teaches the steps, lock screen first, with no button to add", async () => {
    widget.count = 0;
    render(<HomeWidgetPage input={input}/>);
    const steps = screen.getAllByRole("listitem").slice(0, 2).map(li => li.textContent);
    expect(steps[0]).toMatch(/On your lock screen/);
    expect(steps[1]).toMatch(/On your home screen/);
    await Promise.resolve();
    expect(screen.queryByRole("button", { name: /Add/ })).toBeNull();
    expect(screen.queryByText(/drag its edges/)).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says so once a widget is placed", async () => {
    widget.count = 1;
    render(<HomeWidgetPage input={input}/>);
    expect(await screen.findByRole("status")).toHaveTextContent("It's on your iPhone.");
  });
});
