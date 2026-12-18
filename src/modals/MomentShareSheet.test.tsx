import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, waitFor, screen, fireEvent } from "@testing-library/react";
import { MomentShareGate } from "./MomentShareGate";
import type { Run } from "../types";

vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));

afterEach(cleanup);

describe("MomentShareSheet", () => {
  it("loads through the gate and closes itself when the moment resolves to no card", async () => {
    const onClose = vi.fn();
    const { container } = render(<MomentShareGate moment={{ kind: "badges", badges: [] }} entry="progress" onClose={onClose} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(container.querySelector("[role=dialog]")).toBeNull();
  });

  it("switches the stats card between this year and all time", async () => {
    const run = (date: string, km: number) => ({ id: date, date, type: "EASY", km, durationSec: km * 360 }) as unknown as Run;
    const moment = { kind: "stats" as const, runs: [run("2026-03-01", 5), run("2025-03-01", 9)], today: "2026-09-21" };
    render(<MomentShareGate moment={moment} entry="stats" onClose={vi.fn()} />);
    const year = await screen.findByRole("button", { name: "This year" });
    const all = screen.getByRole("button", { name: "All time" });
    expect([year.getAttribute("aria-pressed"), all.getAttribute("aria-pressed")]).toEqual(["true", "false"]);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("2026 so far: 5 km");
    fireEvent.click(all);
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(year.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("All time: 14 km");
  });

  it("shows no chips when only all time has running km", async () => {
    const moment = { kind: "stats" as const, runs: [{ id: "a", date: "2025-03-01", type: "EASY", km: 9, durationSec: 3000 } as unknown as Run], today: "2026-09-21" };
    render(<MomentShareGate moment={moment} entry="stats" onClose={vi.fn()} />);
    await screen.findByRole("img");
    expect(screen.queryByRole("button", { name: "This year" })).toBeNull();
  });
});
