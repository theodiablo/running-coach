import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { buildWidgetPayload } from "../../utils/homeWidget";
import type { SettingsState } from "../../types";
import type { HomeWidgetInput } from "../../widget/homeWidget";

const widget = vi.hoisted(() => ({ status: { supported: true, pinSupported: true, count: 0 }, pin: true, asked: [] as string[] }));
afterEach(cleanup);
vi.mock("../../widget/homeWidget", () => ({
  buildHomeWidgetPayload: (i: HomeWidgetInput) => buildWidgetPayload(i),
  homeWidgetStatus: async () => widget.status,
  requestWidgetPin: async (size: string) => { widget.asked.push(size); return widget.pin; },
}));
const { HomeWidgetPage } = await import("./HomeWidgetPage");

const input: HomeWidgetInput = { plan: null, runs: [], settings: { distanceKm: "", raceDate: "" } as unknown as SettingsState, today: "2026-03-09" };
const show = (status: Partial<typeof widget.status> = {}, pin = true) => {
  Object.assign(widget, { status: { supported: true, pinSupported: true, count: 0, ...status }, pin });
  render(<HomeWidgetPage input={input}/>);
};
const manual = /pick the small, medium or large one/;

describe("HomeWidgetPage", () => {
  it("previews three sizes and offers to add", async () => {
    show();
    expect(screen.getAllByText("Pick a goal and get your first week.")).toHaveLength(1);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(await screen.findByRole("button", { name: "Add to home screen" })).toBeInTheDocument();
    expect(screen.queryByText(manual)).toBeNull();
  });

  it("says what to expect, and adds the size that was chosen", async () => {
    show();
    expect(screen.getByText("Your next run, always in view")).toBeInTheDocument();
    expect(screen.getByText("It stays kind")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Medium/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /Large/ }));
    expect(screen.getByRole("radio", { name: /Large/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Medium/ })).not.toBeChecked();
    widget.asked.length = 0;
    fireEvent.click(await screen.findByRole("button", { name: "Add to home screen" }));
    expect(widget.asked).toEqual(["large"]);
  });

  it("gives the manual steps when the launcher can't pin", async () => {
    show({ pinSupported: false });
    expect(await screen.findByText(manual)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
  });

  it("falls back to the manual steps when the request is refused", async () => {
    show({}, false);
    fireEvent.click(await screen.findByRole("button", { name: "Add to home screen" }));
    expect(await screen.findByText(manual)).toBeInTheDocument();
  });

  it("says it is already there and still offers another", async () => {
    show({ count: 1 });
    expect(await screen.findByText("It's on your home screen.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add another" })).toBeInTheDocument();
  });
});
