import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import viteConfig from "../vite.config";

// WKWebView's engine IS the OS version. If Vite's build target outruns IPHONEOS_DEPLOYMENT_TARGET the
// bundler may emit syntax iOS 15 cannot parse, killing the whole chunk (the ios16.4 default did).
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

// Dependabot scans the committed SPM lockfile, not what `cap sync` resolves in CI, so keep it current.
describe("Capacitor Swift package pin", () => {
  const iosVersion = JSON.parse(readFileSync("node_modules/@capacitor/ios/package.json", "utf8")).version;
  const manifest = readFileSync("ios/App/CapApp-SPM/Package.swift", "utf8");
  const resolved = JSON.parse(
    readFileSync("ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved", "utf8"),
  );

  it("CapApp-SPM pins the installed @capacitor/ios (run `npx cap sync ios`)", () => {
    expect(manifest).toMatch(/capacitor-swift-pm\.git", exact: "([^"]+)"/);
    expect(manifest.match(/capacitor-swift-pm\.git", exact: "([^"]+)"/)![1]).toBe(iosVersion);
  });

  it("Package.resolved locks the same capacitor-swift-pm version", () => {
    const pin = resolved.pins.find((p: { identity: string }) => p.identity === "capacitor-swift-pm");
    expect(pin?.state.version).toBe(iosVersion);
  });
});
