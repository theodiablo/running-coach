import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { WidgetPreview } from "./WidgetPreview";
import type { WidgetEntry } from "../utils/homeWidgetTypes";

afterEach(cleanup);
const entry = {
  state: "run", tint: "tempo", label: "Today", title: "7.4 km", kind: "Tempo run",
  stats: [{ value: "147-174 bpm", caption: "Zones 3-4" }, { value: "5:20", caption: "/km" }],
  phrase: "Strong and steady.", cta: "Start run", ctaTarget: "start", target: "home",
  upcoming: [{ day: "Sun", text: "Long run", tint: "long" }], footer: "12 runs left",
} as unknown as WidgetEntry;

// Mirrors what the launcher's default size has room for (docs/home-widget.md).
describe("WidgetPreview", () => {
  it("shows a one-row small widget: the day, the distance, the kind", () => {
    render(<WidgetPreview entry={entry} size="small"/>);
    expect(screen.getByText("7.4 km")).toBeInTheDocument();
    expect(screen.getByText("Tempo run")).toBeInTheDocument();
    expect(screen.queryByText("147-174 bpm")).toBeNull();
    expect(screen.queryByText("Start run")).toBeNull();
  });

  it("adds one stat line on medium, and no button or tip", () => {
    render(<WidgetPreview entry={entry} size="medium"/>);
    expect(screen.getByText("147-174 bpm")).toBeInTheDocument();
    expect(screen.queryByText("5:20")).toBeNull();
    expect(screen.queryByText("Start run")).toBeNull();
    expect(screen.queryByText("Strong and steady.")).toBeNull();
  });

  it("adds the tip, the button and what comes next on large", () => {
    render(<WidgetPreview entry={entry} size="large"/>);
    expect(screen.getByText("Strong and steady.")).toBeInTheDocument();
    expect(screen.getByText("Start run")).toBeInTheDocument();
    expect(screen.getByText("Sun")).toBeInTheDocument();
  });
});
