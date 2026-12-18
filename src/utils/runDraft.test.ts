// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { clearRunDraft, loadRunDraft, saveRunDraft } from "./runDraft";

describe("run draft", () => {
  beforeEach(() => localStorage.clear());

  it("survives a reload for the same user, without the preview trace", () => {
    saveRunDraft("u1", { source: "gps", km: 5.2, durationSec: 1860, routeId: "r1", previewTrack: [[1, 2, 3, 4]] });
    expect(loadRunDraft("u1")).toEqual({ source: "gps", km: 5.2, durationSec: 1860, routeId: "r1" });
  });

  it("is never handed to another account, and goes when cleared", () => {
    saveRunDraft("u1", { source: "gps", km: 5.2 });
    expect(loadRunDraft("u2")).toBeNull();
    expect(loadRunDraft(undefined)).toBeNull();
    clearRunDraft();
    expect(loadRunDraft("u1")).toBeNull();
  });

  it("reads garbage as no draft", () => {
    localStorage.setItem("rc:run-draft", "{not json");
    expect(loadRunDraft("u1")).toBeNull();
  });
});
