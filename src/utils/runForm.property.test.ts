import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { DUR_MAX_SEC, canonicalDur, durToSec, formatDur, normalizeDur, secToDur } from "./runForm";

// Anything a keyboard, a paste or an autofill can put in the field, plus h/m/s
// fields built explicitly so out-of-range minutes and seconds (99:75:80) come up often.
// Hours lean on 99, the only place six digits can overflow.
const field = fc.integer({ min: 0, max: 99 }).map(n => String(n).padStart(2, "0"));
const hours = fc.oneof(field, fc.constant("99"));
const typed = fc.oneof(
  fc.string(),
  fc.stringMatching(/^\d{0,9}$/),
  fc.tuple(hours, field, field).map(([h, m, s]) => h + m + s),
);
const seconds = fc.integer({ min: 0, max: DUR_MAX_SEC });

describe("duration digits (properties)", () => {
  it("round-trips every duration the field can hold", async () => {
    await fc.assert(fc.property(seconds, sec => { expect(durToSec(secToDur(sec))).toBe(sec); }));
  });

  it("parses anything typed to a whole number of seconds", async () => {
    await fc.assert(fc.property(typed, raw => {
      const sec = durToSec(raw);
      expect(Number.isInteger(sec)).toBe(true);
      expect(sec).toBeGreaterThanOrEqual(0);
    }));
  });

  it("canonicalises to a value it then leaves alone", async () => {
    await fc.assert(fc.property(typed, raw => {
      const c = canonicalDur(raw);
      expect(canonicalDur(c)).toBe(c);
      expect(normalizeDur(c)).toBe(c);
    }));
  });

  // 99:60:00 used to wrap past 100 h to "" (0:00); the field must never shrink a long time to a short one.
  it("never canonicalises a duration to a shorter one than it can hold", async () => {
    await fc.assert(fc.property(typed, raw => {
      expect(durToSec(canonicalDur(raw))).toBe(Math.min(durToSec(raw), DUR_MAX_SEC));
    }));
  });

  it("shows exactly the digits it stores", async () => {
    await fc.assert(fc.property(typed, raw => {
      const shown = formatDur(raw);
      expect(shown.replace(/\D/g, "").replace(/^0+(?=\d)/, "")).toBe(normalizeDur(raw));
      if (shown) expect(shown).toMatch(/^\d{1,2}(:\d{2}){1,2}$/);
    }));
  });
});
