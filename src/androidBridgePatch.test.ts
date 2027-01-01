// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// docs/live-tracking.md "npm dependency patches": without the token any frame could call the native plugins,
// and with only half the patch nothing could.
const MAIN = join(process.cwd(), "node_modules/@capacitor/android/capacitor/src/main");
const src = (p: string) => readFileSync(join(MAIN, p), "utf8");

describe("the Android bridge patch", () => {
  it("refuses a message without the token, which only the app's start script carries", () => {
    const handler = src("java/com/getcapacitor/MessageHandler.java");
    expect(handler).toContain("!jsonStr.startsWith(token)");
    expect(handler).toContain("new JSObject(jsonStr.substring(token.length()))");
    expect(src("java/com/getcapacitor/Bridge.java")).toContain("window.CapacitorBridgeToken = '\" + msgHandler.getToken() + \"';");
  });

  it("sends the token in front of every plugin call", async () => {
    const sent: string[] = [];
    const win = window as unknown as Record<string, unknown>;
    win.CapacitorBridgeToken = "tok";
    win.androidBridge = { postMessage: (m: string) => sent.push(m) };
    win.Capacitor = { DEBUG: false, isLoggingEnabled: false, Plugins: {} };
    await import(/* @vite-ignore */ join(MAIN, "assets/native-bridge.js"));
    (win.Capacitor as { toNative: (p: string, m: string, o: object) => void }).toNative("Filesystem", "stat", {});
    expect(sent).toHaveLength(1);
    expect(sent[0]!.startsWith("tok{")).toBe(true);
    expect(JSON.parse(sent[0]!.slice(3))).toMatchObject({ pluginId: "Filesystem", methodName: "stat" });
  });
});
