import { describe, it, expect } from "vitest";
import { coverCrop } from "./photo";

describe("coverCrop", () => {
  it("crops a landscape photo to the card's portrait, centred, without stretching", () => {
    const c = coverCrop(4000, 3000, 1080, 1920);
    expect(c.sh).toBeCloseTo(3000);
    expect(c.sw / c.sh).toBeCloseTo(1080 / 1920);
    expect(c.sx).toBeCloseTo((4000 - c.sw) / 2);
    expect(c.sy).toBeCloseTo(0);
  });

  it("crops the top and bottom of a photo taller than the card", () => {
    const c = coverCrop(1000, 4000, 1080, 1920);
    expect(c.sw).toBeCloseTo(1000);
    expect(c.sy).toBeGreaterThan(0);
    expect(c.sw / c.sh).toBeCloseTo(1080 / 1920);
  });
});
