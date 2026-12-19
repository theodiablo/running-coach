import { describe, expect, it } from "vitest";
import { sessionTypeKey } from "./sessionLabel";

describe("sessionTypeKey", () => {
  it("names a run/walk interval session for what it is, and leaves a plain walk a walk", () => {
    expect(sessionTypeKey({ type: "WALK", desc: "", sd: { kind: "runwalk", runSec: 90, walkSec: 60 } } as never)).toBe("common.runWalkType");
    expect(sessionTypeKey({ type: "WALK", desc: "Recovery walk 30 min" } as never)).toBe("common.types.WALK");
    expect(sessionTypeKey({ type: "EASY", desc: "", sd: { kind: "runwalk", runSec: 90, walkSec: 60 } } as never)).toBe("common.types.EASY");
  });
});
