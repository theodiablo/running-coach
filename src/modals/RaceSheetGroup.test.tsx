import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { RaceGroupState } from "../raceGroup";
import type { CatalogueRace, Participation, SettingsState } from "../types";

const h = vi.hoisted(() => ({ group: { in: false } as RaceGroupState | null }));
vi.mock("../db", () => ({ currentUserId: () => "u1" }));
vi.mock("../raceGroup", () => ({ fetchRaceGroup: vi.fn(async () => h.group), markGroupSeen: vi.fn(async () => true) }));
vi.mock("../raceField", () => ({
  fetchRaceField: vi.fn(async () => ({ open: false, joined: false, count: null, named: [] })),
  fetchMyMembership: vi.fn(async () => null),
}));

const { RaceSheet } = await import("./RaceSheet");

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-21T10:00:00") }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

const race = (verified = true): CatalogueRace => ({
  id: "r", slug: "bilbao-half", name: "Bilbao Half", city: "Bilbao", country: "ES", verified, url: null,
  editions: [{ id: "e1", date: "2027-04-11", distanceKm: 21.1, verified }],
});
const part = { editionId: "e1", status: "wishlist" } as Participation;
const sheet = (r: CatalogueRace, byId: Record<string, Participation>) => render(
  <RaceSheet race={r} editionId="e1" byId={byId} settings={{} as SettingsState} runs={[]} publicName="Alex M."
    addWishlist={vi.fn()} setGoal={vi.fn()} removePart={vi.fn()} promote={vi.fn()} saveResult={vi.fn()} report={vi.fn()}
    onPublicNameSaved={vi.fn()} onClose={vi.fn()}/>);

describe("RaceSheet · group card", () => {
  it("offers a group on a listed, upcoming, verified race", async () => {
    h.group = { in: false };
    sheet(race(), { e1: part });
    expect(await screen.findByText("Running it with someone?")).toBeInTheDocument();
  });

  it("offers nothing to start on a race that isn't on the list", async () => {
    h.group = { in: false };
    sheet(race(), {});
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText("Running it with someone?")).toBeNull();
  });

  it("still shows a group the runner is in when the race left their list", async () => {
    h.group = { in: true, canInvite: true, link: "a".repeat(32), goalShown: false, members: [
      { name: "Alex M.", goalSec: null, me: true, viaMe: false, isNew: false },
      { name: "Marta G.", goalSec: null, me: false, viaMe: false, isNew: false }] };
    sheet(race(), {});
    expect(await screen.findByText("Running it together · 2 of you")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manage" })).toBeInTheDocument();
  });

  it("never asks the server about an unverified race", async () => {
    sheet(race(false), { e1: part });
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText("Running it with someone?")).toBeNull();
  });
});
