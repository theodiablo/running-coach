import { describe, it, expect } from "vitest";
import { unlockMoment } from "./moments";
import type { Badge } from "../utils/badges";

const badge = (id: string) => ({ id, label: id, unlocked: true }) as unknown as Badge;
const ALL = [badge("a"), badge("b"), badge("c")];

describe("unlockMoment", () => {
  it("shares the one badge when exactly one unlocked", () => {
    expect(unlockMoment(ALL, ["b"], 2)).toEqual({ kind: "badge", badge: ALL[1], unlocked: 2, total: 3 });
  });
  it("shares all badges when several unlocked at once", () => {
    expect(unlockMoment(ALL, ["a", "c"], 2)).toEqual({ kind: "badges", badges: ALL });
  });
  it("shares nothing for an unknown single id", () => {
    expect(unlockMoment(ALL, ["zzz"], 2)).toBeNull();
  });
});
