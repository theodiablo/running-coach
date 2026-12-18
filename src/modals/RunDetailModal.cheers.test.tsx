import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, act } from "@testing-library/react";

const m = vi.hoisted(() => ({ read: vi.fn<(k: string) => Promise<number | null>>(async () => null), should: vi.fn(() => true) }));
vi.mock("../live/runCheers", () => ({ fetchRunCheers: (k: string) => m.read(k), shouldReadCheers: () => m.should() }));
vi.mock("../hooks/useRouteTrace", () => ({ useRouteTrace: () => ({ route: null }) }));
vi.mock("../components/RouteMap", () => ({ RouteMap: () => null }));
vi.mock("../components/RunChart", () => ({ RunChart: () => null, Readout: () => null, Chip: () => null, ELEV_CLR: "", PACE_CLR: "", HR_CLR: "" }));
vi.mock("./ShareCardGate", () => ({ ShareCardGate: () => null }));

import { RunDetailModal } from "./RunDetailModal";
import type { Run, SettingsState } from "../types";

const base: Run = { id: "r1", date: "2026-12-18", km: 5, durationSec: 1800, liveStartedAt: "2026-12-18T08:00:00.000Z" };
const settings = {} as SettingsState;
const open = (run: Run, onCheers = vi.fn()) => {
  render(<RunDetailModal run={run} settings={settings} onClose={() => {}} onCheers={onCheers} />);
  return onCheers;
};
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(() => { m.read.mockReset().mockResolvedValue(null); m.should.mockReset().mockReturnValue(true); });
afterEach(cleanup);

describe("RunDetailModal · cheers", () => {
  it("shows the stored count and writes a changed one once", async () => {
    m.read.mockResolvedValue(9);
    const onCheers = open({ ...base, cheers: 7 });
    expect(screen.getByText("7 cheers along the way")).toBeInTheDocument();
    await settle();
    expect(m.read).toHaveBeenCalledWith(base.liveStartedAt);
    expect(onCheers).toHaveBeenCalledWith("r1", 9);
    expect(screen.getByText("9 cheers along the way")).toBeInTheDocument();
  });

  it("writes nothing when the count is unchanged", async () => {
    m.read.mockResolvedValue(7);
    const onCheers = open({ ...base, cheers: 7 });
    await settle();
    expect(onCheers).not.toHaveBeenCalled();
  });

  it("keeps the stored count when the read fails or finds no row", async () => {
    const onCheers = open({ ...base, cheers: 7 });
    await settle();
    expect(onCheers).not.toHaveBeenCalled();
    expect(screen.getByText("7 cheers along the way")).toBeInTheDocument();
  });

  it("does not read when the gate says no", async () => {
    m.should.mockReturnValue(false);
    open({ ...base, cheers: 7 });
    await settle();
    expect(m.read).not.toHaveBeenCalled();
  });

  it("shows nothing for a run with no cheers", () => {
    open({ ...base, cheers: 0 });
    expect(screen.queryByText(/cheer/)).toBeNull();
  });
});
