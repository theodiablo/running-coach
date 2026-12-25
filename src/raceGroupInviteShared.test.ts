import { describe, it, expect } from "vitest";
import type { GroupPreviewOk } from "../supabase/functions/_shared/raceGroup.ts";
import { countsOpen, previewBody, previewResponse, rateMax, PREVIEW_MAX_BODY } from "../supabase/functions/_shared/raceGroup.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const ok = {
  state: "ok", editionId: "bilbao-half-2027-04-11",
  race: { name: "Bilbao Half", date: "2027-04-11", distanceKm: 21.1, city: "Bilbao" },
  inviter: "Marta G.", count: 2,
};

describe("previewBody", () => {
  it("reads the token and a strict open flag", () => {
    expect(previewBody(JSON.stringify({ t: TOKEN, open: true }))).toEqual({ token: TOKEN, open: true });
    expect(previewBody(JSON.stringify({ t: TOKEN }))).toEqual({ token: TOKEN, open: false });
    expect(previewBody(JSON.stringify({ t: TOKEN, open: "yes" }))).toEqual({ token: TOKEN, open: false });
  });
  it("refuses junk", () => {
    for (const raw of ["", "nope", "null", "[]", JSON.stringify({ t: 5 }), JSON.stringify({}), JSON.stringify({ t: "x".repeat(65) })]) {
      expect(previewBody(raw)).toBeNull();
    }
  });
  it("keeps the body cap small", () => expect(PREVIEW_MAX_BODY).toBeLessThanOrEqual(1024));
});

describe("countsOpen", () => {
  it("counts only an explicit open from a non-bot", () => {
    expect(countsOpen(true, false)).toBe(true);
    expect(countsOpen(true, true)).toBe(false);
    expect(countsOpen(false, false)).toBe(false);
    expect(countsOpen(undefined, false)).toBe(false);
  });
});

describe("previewResponse", () => {
  it("passes ok and full through with exactly the documented keys", () => {
    expect(previewResponse(ok)).toEqual(ok);
    expect(previewResponse({ ...ok, state: "full", count: 12 })).toMatchObject({ state: "full", count: 12 });
  });
  it("drops anything the database adds beyond the whitelist", () => {
    const out = previewResponse({ ...ok, userId: "u", members: ["x"], race: { ...ok.race, id: 7 } }) as GroupPreviewOk;
    expect(Object.keys(out).sort()).toEqual(["count", "editionId", "inviter", "race", "state"]);
    expect(Object.keys(out.race).sort()).toEqual(["city", "date", "distanceKm", "name"]);
  });
  it("is the one gone shape for gone, junk and out-of-range answers", () => {
    const gone = { state: "gone" };
    for (const raw of [{ state: "gone" }, null, "x", {}, { ...ok, count: 0 }, { ...ok, count: 13 }, { ...ok, inviter: "" }, { ...ok, race: null }, { ...ok, state: "weird" }]) {
      expect(previewResponse(raw)).toEqual(gone);
    }
  });
  it("tolerates a race without a city or distance", () => {
    expect((previewResponse({ ...ok, race: { name: "R", date: "2027-04-11", distanceKm: null, city: null } }) as GroupPreviewOk).race)
      .toEqual({ name: "R", date: "2027-04-11", distanceKm: null, city: null });
  });
});

describe("rateMax", () => {
  it("reads a positive whole number", () => {
    expect(rateMax("5")).toBe(5);
    expect(rateMax(" 120 ")).toBe(120);
  });
  it("falls back to 30 on anything else, never NaN (which would switch the limit off)", () => {
    for (const raw of [undefined, null, "", "abc", "0", "-3", "1.5", "NaN", "Infinity", "5x"]) expect(rateMax(raw)).toBe(30);
    expect(rateMax("junk", 10)).toBe(10);
  });
});
