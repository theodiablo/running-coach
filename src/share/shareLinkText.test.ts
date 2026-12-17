// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";

const h = vi.hoisted(() => ({ native: false, plugin: true, share: vi.fn() }));
vi.mock("../native", () => ({ get isNative() { return h.native; } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isPluginAvailable: () => h.plugin } }));
vi.mock("@capacitor/share", () => ({ Share: { share: h.share } }));

const { shareText } = await import("./shareLinkText");
const args = { text: "Join me: https://x/join/a", url: "https://x/join/a" };

const setNav = (nav: Partial<Navigator>) => Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
const realNav = globalThis.navigator;
afterEach(() => { h.native = false; h.plugin = true; h.share.mockReset(); setNav(realNav); });

describe("shareText", () => {
  it("opens the native sheet in a shell, never navigator.share", async () => {
    h.native = true;
    const web = vi.fn();
    setNav({ share: web } as unknown as Navigator);
    h.share.mockResolvedValue(undefined);
    expect(await shareText(args)).toBe("shared");
    expect(h.share).toHaveBeenCalledWith({ text: args.text });
    expect(web).not.toHaveBeenCalled();
  });

  it("reads a closed native sheet as dismissed, and a broken one as a copy", async () => {
    h.native = true;
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } } as unknown as Navigator);
    h.share.mockRejectedValueOnce(new Error("Share canceled"));
    expect(await shareText(args)).toBe("dismissed");
    h.share.mockRejectedValueOnce(new Error("boom"));
    expect(await shareText(args)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(args.text);
  });

  it("shares on the web where the browser can", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNav({ share } as unknown as Navigator);
    expect(await shareText(args)).toBe("shared");
    expect(share).toHaveBeenCalledWith({ text: args.text });
  });

  it("treats a dismissed web sheet as a no and a refused one as blocked, copying neither", async () => {
    const writeText = vi.fn();
    const share = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("x"), { name: "AbortError" }))
      .mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotAllowedError" }));
    setNav({ share, clipboard: { writeText } } as unknown as Navigator);
    expect(await shareText(args)).toBe("dismissed");
    expect(await shareText(args)).toBe("blocked");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies without a share sheet, and reports when even that fails", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
    setNav({ clipboard: { writeText } } as unknown as Navigator);
    expect(await shareText(args)).toBe("copied");
    expect(await shareText(args)).toBe("failed");
  });
});
