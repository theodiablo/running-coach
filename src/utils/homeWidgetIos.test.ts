import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WIDGET_LINES, WIDGET_PAYLOAD_VERSION, WIDGET_STATES, WIDGET_TARGETS, WIDGET_TINTS } from "./homeWidgetTypes";
import { classifyAuthUrl } from "./authCallback";

// The Swift side cannot be compiled or run here: pin what it copies from the contract.
const read = (path: string) => readFileSync(new URL(`../../ios/App/${path}`, import.meta.url), "utf8");
const shared = read("App/HomeWidgetShared.swift");
const widget = read("LiveActivityWidget/HomeWidget.swift");
const strings = (source: string, name: string) => {
  const body = new RegExp(`${name}: Set<String> = \\[([^\\]]*)\\]`, "s").exec(source)?.[1] ?? "";
  return [...body.matchAll(/"([^"]+)"/g)].map(m => m[1]);
};

describe("iPhone widget contract", () => {
  it("accepts exactly the states, lines and targets a tap is counted by", () => {
    expect(strings(shared, "states")).toEqual([...WIDGET_STATES]);
    expect(strings(shared, "lines")).toEqual([...WIDGET_LINES]);
    expect(strings(shared, "targets")).toEqual([...WIDGET_TARGETS]);
  });

  it("reads the payload version the app writes and has a ground for every tint", () => {
    expect(widget).toContain(`static let version = ${WIDGET_PAYLOAD_VERSION}`);
    for (const tint of WIDGET_TINTS) expect(widget).toContain(`"${tint}": (0x`);
  });

  it("shares one App Group between the app, the widget and the store", () => {
    const group = /static let group = "([^"]+)"/.exec(shared)?.[1];
    expect(group).toBeTruthy();
    for (const path of ["App/App.entitlements", "LiveActivityWidget/LiveActivityWidget.entitlements"]) expect(read(path)).toContain(`<string>${group}</string>`);
    expect(read("App.xcodeproj/project.pbxproj").match(/CODE_SIGN_ENTITLEMENTS = LiveActivityWidget\/LiveActivityWidget.entitlements;/g)).toHaveLength(2);
  });

  it("declares the widget's own use of the shared store, and matches dates on the Gregorian calendar", () => {
    expect(read("LiveActivityWidget/PrivacyInfo.xcprivacy")).toContain("NSPrivacyAccessedAPICategoryUserDefaults");
    expect(read("App.xcodeproj/project.pbxproj")).toContain("A1E5F2160000000000000216 /* PrivacyInfo.xcprivacy in Resources */,");
    expect(widget).not.toMatch(/Calendar\.current|= \.current\) ->/);
  });

  it("builds a tap link the auth classifier ignores", () => {
    const scheme = /scheme = "([^"]+)"/.exec(shared)?.[1];
    const host = /host = "([^"]+)"/.exec(shared)?.[1];
    expect(classifyAuthUrl(`${scheme}://${host}/comeback/changePlan/tooMuchPlan`)).toEqual({ kind: "none" });
  });
});
