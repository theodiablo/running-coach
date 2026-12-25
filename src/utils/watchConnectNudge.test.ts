import { describe, it, expect } from "vitest";
import { watchConnectDue } from "./watchConnectNudge";

const watcher = { watchConnectSeen: false, runsWith: "watch", watchBrand: "garmin" } as const;

describe("watchConnectDue", () => {
  it("shows for a runner who said a watch and has connected nothing", () => {
    expect(watchConnectDue({ ...watcher }, false)).toBe(true);
  });

  it("never shows when the flag is absent (an existing account) or already spent", () => {
    expect(watchConnectDue({ runsWith: "watch", watchBrand: "garmin" }, false)).toBe(false);
    expect(watchConnectDue({ ...watcher, watchConnectSeen: true }, false)).toBe(false);
  });

  it.each(["phone", "strap", "none", undefined] as const)("never shows for an answer of %s", runsWith => {
    const { runsWith: _watch, ...noAnswer } = watcher;
    expect(watchConnectDue(runsWith ? { ...noAnswer, runsWith } : noAnswer, false)).toBe(false);
  });

  it("needs the brand, because the copy names its path", () => {
    expect(watchConnectDue({ watchConnectSeen: false, runsWith: "watch" }, false)).toBe(false);
  });

  it("stays away once something is connected", () => {
    expect(watchConnectDue({ ...watcher, watchImport: true }, false)).toBe(false);
    expect(watchConnectDue({ ...watcher, imports: { polar: true } }, false)).toBe(false);
    expect(watchConnectDue({ ...watcher, imports: { polar: false } }, false)).toBe(true);
    expect(watchConnectDue({ ...watcher }, true)).toBe(false);
  });
});
