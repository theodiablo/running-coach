import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { RacesView } from "./RacesView";
import type { RacesState, SettingsState } from "../types";

const h = vi.hoisted(() => ({ races: [] as unknown[], fail: false }));
vi.mock("../telemetry", () => ({ track: vi.fn() }));
vi.mock("../races", () => ({
  reportRace: vi.fn(), listRaceCountries: vi.fn().mockResolvedValue([]), peekRaceSearch: vi.fn(() => null),
  raceSearchVersion: () => 0, searchRaces: vi.fn(),
  listKnownRaces: vi.fn(async () => { if (h.fail) throw new Error("down"); return h.races; }),
}));
vi.mock("../modals/RaceSheet", () => ({
  RaceSheet: ({ editionId, groupJoin, onGroupJoinClosed, onClose }: { editionId: string; groupJoin?: string | null; onGroupJoinClosed?: () => void; onClose: () => void }) => (
    <div>sheet {editionId} {groupJoin ?? "no-join"}<button onClick={onGroupJoinClosed}>decline</button><button onClick={onClose}>close sheet</button></div>
  ),
}));

afterEach(cleanup);
const EDITION = "bilbao-half-2027-04-11";
const TOKEN = "0123456789abcdef0123456789abcdef";
const race = (verified: boolean) => ({ id: "bilbao-half", name: "Bilbao Half", editions: [{ id: EDITION, date: "2027-04-11", distanceKm: 21.1, verified }] });

beforeEach(() => { h.fail = false; });
const renderRaces = (pendingGroupJoin: { token: string; editionId: string } | null) => {
  const props = {
    races: { participations: [], seenBadges: null } as RacesState,
    settings: { targetEditionId: null } as unknown as SettingsState, plan: null, runs: [],
    saveRaces: vi.fn(), promoteEdition: vi.fn(), setRaceInPlan: vi.fn(), addRuns: vi.fn(),
    showToast: vi.fn(), openRaceForm: vi.fn(), onPublicNameSaved: vi.fn(), onGroupJoinClosed: vi.fn(), onGroupJoinResolved: vi.fn(), pendingGroupJoin,
  };
  render(<RacesView {...(props as unknown as React.ComponentProps<typeof RacesView>)}/>);
  return props;
};

describe("RacesView: pending group join", () => {
  it("opens the invited race's page with the token, and nothing is saved", async () => {
    h.races = [race(true)];
    const props = renderRaces({ token: TOKEN, editionId: EDITION });
    expect(await screen.findByText(`sheet ${EDITION} ${TOKEN}`)).toBeInTheDocument();
    expect(props.saveRaces).not.toHaveBeenCalled();
  });

  it("ends the intent when the join sheet is declined", async () => {
    h.races = [race(true)];
    const props = renderRaces({ token: TOKEN, editionId: EDITION });
    fireEvent.click(await screen.findByText("decline"));
    expect(props.onGroupJoinClosed).toHaveBeenCalledTimes(1);
    expect(screen.getByText(`sheet ${EDITION} no-join`)).toBeInTheDocument();
  });

  it("treats an unverified or unknown edition as a dead link: toast, intent ended, no sheet", async () => {
    h.races = [race(false)];
    const props = renderRaces({ token: TOKEN, editionId: EDITION });
    await waitFor(() => expect(props.onGroupJoinClosed).toHaveBeenCalledTimes(1));
    expect(props.showToast).toHaveBeenCalledWith(expect.stringMatching(/no longer works/), "err");
    expect(screen.queryByText(/^sheet/)).toBeNull();
  });

  it("keeps the invite and says so when the read fails, then opens it once the connection is back", async () => {
    h.fail = true; h.races = [race(true)];
    const props = renderRaces({ token: TOKEN, editionId: EDITION });
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith(expect.stringMatching(/Check your connection/), "err"));
    expect(props.onGroupJoinClosed).not.toHaveBeenCalled();
    expect(props.onGroupJoinResolved).not.toHaveBeenCalled();
    expect(screen.queryByText(/^sheet/)).toBeNull();
    h.fail = false;
    fireEvent(window, new Event("online"));
    expect(await screen.findByText(`sheet ${EDITION} ${TOKEN}`)).toBeInTheDocument();
    expect(props.onGroupJoinResolved).toHaveBeenCalledTimes(1);
  });

  it("opens nothing without a pending invite", () => {
    h.races = [race(true)];
    renderRaces(null);
    expect(screen.queryByText(/^sheet/)).toBeNull();
  });
});
