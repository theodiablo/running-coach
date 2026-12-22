import { describe, it, expect } from "vitest";
import { whyNow } from "./why";

describe("whyNow", () => {
  it("is the reason while the goal it was written for stands", () => {
    expect(whyNow({why: " finish with my brother ", whyFor: "2027-04-04", raceDate: "2027-04-04"})).toBe("finish with my brother");
    expect(whyNow({why: "for my head", whyFor: "", raceDate: ""})).toBe("for my head");
  });

  it("is silent once the goal changed: another race, or no race at all", () => {
    expect(whyNow({why: "finish Behobia", whyFor: "2027-04-04", raceDate: "2027-10-10"})).toBe("");
    expect(whyNow({why: "finish Behobia", whyFor: "2027-04-04", raceDate: ""})).toBe("");
  });

  it("is empty when none was given", () => {
    expect(whyNow({raceDate: "2027-04-04"})).toBe("");
    expect(whyNow({raceDate: ""})).toBe("");
  });
});
