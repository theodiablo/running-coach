import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import viteConfig from "../vite.config";

// WKWebView's engine IS the OS version. If Vite's build target outruns IPHONEOS_DEPLOYMENT_TARGET the
// bundler may emit syntax the oldest supported iOS cannot parse, killing the whole chunk.
// This keeps the two from drifting in either direction.

const pbxproj = readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8");

const deploymentTarget = Math.min(
  ...[...pbxproj.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g)].map(m => parseFloat(m[1]!)),
);

const target = viteConfig.build?.target;
const targets = Array.isArray(target) ? target : [target];

const versionOf = (prefix: string) => {
  const entry = targets.find((t): t is string => typeof t === "string" && t.startsWith(prefix));
  return entry ? parseFloat(entry.slice(prefix.length)) : null;
};

describe("iOS build-target floor", () => {
  it("reads a real deployment target out of the Xcode project", () => {
    expect(deploymentTarget).toBeGreaterThan(0);
  });

  // Both legs matter: `ios` covers the shell's WKWebView, `safari` covers iOS
  // Safari on the web build — both are pinned to the OS on an iPhone.
  it.each(["ios", "safari"])("does not let the %s build target outrun it", prefix => {
    const version = versionOf(prefix);
    expect(version, `vite.config.ts build.target must pin a "${prefix}<version>" entry`).not.toBeNull();
    expect(version!).toBeLessThanOrEqual(deploymentTarget);
  });
});

// The stylesheet keeps its lower floor: old Safari and WebViews cannot read range media queries.
describe("CSS target", () => {
  it("stays below Safari 16.4", () => {
    const css = viteConfig.build?.cssTarget;
    const safari = (Array.isArray(css) ? css : [css]).find((t) => typeof t === "string" && t.startsWith("safari"));
    expect(safari).toBeDefined();
    expect(Number(String(safari).slice("safari".length))).toBeLessThan(16.4);
  });
});

// Capacitor 9 builds from the installed @capacitor/ios sources, so package-lock.json is the only pin.
describe("Capacitor Swift package", () => {
  const manifest = readFileSync("ios/App/CapApp-SPM/Package.swift", "utf8");
  const resolved = JSON.parse(
    readFileSync("ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved", "utf8"),
  );

  it("CapApp-SPM uses the local package (run `npx cap sync ios`)", () => {
    expect(manifest).toContain('.package(name: "capacitor-ios", path: "symlinks/capacitor-ios")');
    expect(manifest).not.toContain("capacitor-swift-pm");
  });

  it("Package.resolved carries no binary capacitor-swift-pm pin", () => {
    expect(resolved.pins.some((p: { identity: string }) => p.identity === "capacitor-swift-pm")).toBe(false);
  });
});
