import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { ProgressView } from "./ProgressView";
import type { Run, SettingsState } from "../types";
import type { MomentEntry, ShareMoment } from "../share/moments";

afterEach(cleanup);

const runs = [{ id: "r1", date: "2026-05-01", type: "EASY", km: 6, durationSec: 2100 }] as Run[];
const noop = () => {};
const view = (openShareMoment?: (m: ShareMoment, e: MomentEntry) => void) =>
  render(<ProgressView runs={runs} races={null} settings={{} as SettingsState} initialSub="badges" navKey={0}
    deleteRun={noop} updateRun={noop} openShareMoment={openShareMoment} />);

describe("Progress badges sharing", () => {
  it("shares the whole collection from the header", () => {
    const open = vi.fn<(m: ShareMoment, e: MomentEntry) => void>();
    view(open);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(open).toHaveBeenCalledTimes(1);
    const [moment, entry] = open.mock.calls[0]!;
    expect(entry).toBe("progress");
    expect(moment.kind).toBe("badges");
    expect((moment as Extract<ShareMoment, { kind: "badges" }>).badges.length).toBeGreaterThan(10);
  });

  it("shares one badge from its unlocked tile, with the counts", () => {
    const open = vi.fn<(m: ShareMoment, e: MomentEntry) => void>();
    view(open);
    fireEvent.click(screen.getByRole("button", { name: "Share First 5K" }));
    const [moment, entry] = open.mock.calls[0]!;
    expect(entry).toBe("progress");
    expect(moment).toMatchObject({ kind: "badge", unlocked: 1 });
    expect((moment as Extract<ShareMoment, { kind: "badge" }>).badge.id).toBe("dist-first-5k");
  });

  it("keeps a locked tile inert", () => {
    view(vi.fn<(m: ShareMoment, e: MomentEntry) => void>());
    expect(screen.queryByRole("button", { name: "Share First 10K" })).toBeNull();
    expect(screen.getByText("First 10K")).toBeInTheDocument();
  });

  it("offers nothing to share without the hub's opener", () => {
    view();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Share First 5K" })).toBeNull();
  });
});
