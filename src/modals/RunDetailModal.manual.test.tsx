import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../routes", () => ({ getRoute: vi.fn(async () => null), getPendingRoute: () => null }));
vi.mock("../components/RouteMap", () => ({ RouteMap: () => null }));

import { RunDetailModal } from "./RunDetailModal";
import type { Run, SettingsState } from "../types";

afterEach(cleanup);
const typed: Run = { id: "r1", date: "2026-11-25", type: "TEMPO", km: 8, durationSec: 2480, effort: 7 } as Run;
const show = (run: Run, onEdit?: () => void) =>
  render(<RunDetailModal run={run} settings={{} as SettingsState} runs={[run]} onClose={() => {}} {...(onEdit ? { onEdit } : {})}/>);

// A run typed in by hand never had a route: the screen is its numbers, with no apology for a missing map.
describe("RunDetailModal · a run with no trace", () => {
  it("leads with what kind of run it was and how it felt, and says nothing about a route", async () => {
    show(typed);
    expect(await screen.findByText("Tempo · 8 km · 41:20")).toBeInTheDocument();
    expect(screen.getByText("Effort")).toBeInTheDocument();
    expect(screen.getByText("7/10")).toBeInTheDocument();
    expect(screen.queryByText(/route/i)).toBeNull();
  });

  it("offers Edit where the runner is looking at the run", () => {
    const onEdit = vi.fn();
    show(typed, onEdit);
    fireEvent.click(screen.getByRole("button", { name: "Edit run" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    cleanup();
    show(typed);
    expect(screen.queryByRole("button", { name: "Edit run" })).toBeNull();
  });
});
