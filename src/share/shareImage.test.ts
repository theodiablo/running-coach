// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { shareImage, shareLink, sharesFiles } from "./shareImage";

const blob = new Blob(["png"], { type: "image/png" });
const nav = navigator as unknown as { share?: unknown; canShare?: unknown };

afterEach(() => {
  delete nav.share;
  delete nav.canShare;
  vi.restoreAllMocks();
});

describe("shareImage", () => {
  it("hands the file and the text to the share sheet when the browser takes files", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(nav, { share, canShare: () => true });
    expect(await shareImage({ blob: blob, fileName: "run.png" }, "Tracked with Running Coach: https://x")).toBe("shared");
    const payload = share.mock.calls[0]![0];
    expect(payload.files[0].name).toBe("run.png");
    expect(payload.text).toBe("Tracked with Running Coach: https://x");
  });

  it("tags the link with the card style for the /get redirect's counts", () => {
    expect(shareLink("number")).toBe("https://run.camboulive.solutions/get?src=share-number");
  });

  it("reads a dismissed sheet as a decision, not a failure", async () => {
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    Object.assign(nav, { share: vi.fn().mockRejectedValue(abort), canShare: () => true });
    expect(await shareImage({ blob: blob, fileName: "run.png" })).toBe("dismissed");
  });

  it("downloads when the share sheet refuses an expired tap", async () => {
    const denied = Object.assign(new Error("no activation"), { name: "NotAllowedError" });
    Object.assign(nav, { share: vi.fn().mockRejectedValue(denied), canShare: () => true });
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(await shareImage({ blob: blob, fileName: "run.png" })).toBe("saved");
    expect(click).toHaveBeenCalled();
  });

  it("reports any other share error as failed", async () => {
    Object.assign(nav, { share: vi.fn().mockRejectedValue(new Error("nope")), canShare: () => true });
    expect(await shareImage({ blob: blob, fileName: "run.png" })).toBe("failed");
  });

  it("prepares nothing on the web: the browser takes the blob as it is", async () => {
    const { prepareImage } = await import("./shareImage");
    expect(await prepareImage(blob, "run.png")).toEqual({ blob, fileName: "run.png" });
  });

  it("downloads where files can't be shared", async () => {
    Object.assign(nav, { share: vi.fn(), canShare: () => false });
    const created = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(sharesFiles()).toBe(false);
    expect(await shareImage({ blob: blob, fileName: "run.png" })).toBe("saved");
    expect(click).toHaveBeenCalled();
    expect(nav.share).not.toHaveBeenCalled();
  });
});

// Like registerPlugin's proxy: every property is a method, `then` included, and an
// unknown one rejects, so a promise resolved with the bare proxy never settles.
function capacitorProxy(name: string, methods: Record<string, unknown>) {
  return new Proxy({}, {
    get: (_, prop) => methods[prop as string]
      ?? (() => Promise.reject(new Error(`"${name}.${String(prop)}()" is not implemented on android`))),
  });
}

describe("shareImage in a native shell", () => {
  const writeFile = vi.fn();
  const share = vi.fn();
  const addListener = vi.fn();
  let available: Record<string, boolean>;

  // isNative is a module-level const, so each case loads the seam fresh inside a shell.
  async function load(platform: "android" | "ios" = "android") {
    vi.resetModules();
    vi.doMock("../native", () => ({ isNative: true, isAndroid: platform === "android" }));
    vi.doMock("@capacitor/core", () => ({ Capacitor: { isPluginAvailable: (n: string) => !!available[n] } }));
    vi.doMock("@capacitor/filesystem", () => ({ Filesystem: capacitorProxy("Filesystem", { writeFile }), Directory: { Cache: "CACHE" } }));
    vi.doMock("@capacitor/share", () => ({ Share: capacitorProxy("Share", { share }) }));
    vi.doMock("@capacitor/app", () => ({ App: capacitorProxy("App", { addListener }) }));
    return await import("./shareImage");
  }

  afterEach(() => {
    vi.doUnmock("../native");
    vi.doUnmock("@capacitor/core");
    vi.doUnmock("@capacitor/filesystem");
    vi.doUnmock("@capacitor/share");
    vi.doUnmock("@capacitor/app");
    writeFile.mockReset();
    share.mockReset();
    addListener.mockReset();
  });

  it("writes the image ahead of the tap, so Share only opens the sheet", async () => {
    available = { Share: true, Filesystem: true };
    writeFile.mockResolvedValue({ uri: "file:///cache/run.png" });
    share.mockResolvedValue({});
    const seam = await load();
    const timings: { writeMs?: number } = {};
    const image = await seam.prepareImage(new Blob(["png"]), "run.png", timings);
    expect(image.uri).toBe("file:///cache/run.png");
    expect(typeof timings.writeMs).toBe("number");
    expect(await seam.shareImage(image, "text")).toBe("shared");
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ files: ["file:///cache/run.png"], text: "text" });
  });

  it("times the tap to the moment the sheet covers the app", async () => {
    available = { Share: true, Filesystem: true };
    let onPause: () => void = () => {};
    const remove = vi.fn().mockResolvedValue(undefined);
    addListener.mockImplementation((event: string, cb: () => void) => { if (event === "pause") onPause = cb; return Promise.resolve({ remove }); });
    share.mockImplementation(async () => {
      await new Promise(r => setTimeout(r, 0));
      onPause();
      return {};
    });
    const seam = await load();
    const timings: { sheetMs?: number } = {};
    expect(await seam.shareImage({ blob, fileName: "run.png", uri: "file:///cache/run.png" }, undefined, timings)).toBe("shared");
    await new Promise(r => setTimeout(r, 0));
    expect(typeof timings.sheetMs).toBe("number");
    expect(writeFile).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });

  it("records no sheet time on iOS, where nothing reliably says the sheet came up", async () => {
    available = { Share: true, Filesystem: true };
    share.mockResolvedValue({});
    const seam = await load("ios");
    const timings: { sheetMs?: number } = {};
    window.dispatchEvent(new Event("blur"));
    expect(await seam.shareImage({ blob, fileName: "run.png", uri: "file:///cache/run.png" }, undefined, timings)).toBe("shared");
    expect(timings.sheetMs).toBeUndefined();
    expect(addListener).not.toHaveBeenCalled();
  });

  it("writes the PNG to the cache and hands its file URI and the text to the share sheet", async () => {
    available = { Share: true, Filesystem: true };
    writeFile.mockResolvedValue({ uri: "file:///cache/run.png" });
    share.mockResolvedValue({ activityType: "" });
    const seam = await load();
    expect(seam.canShareImage()).toBe(true);
    expect(seam.opensShareSheet()).toBe(true);
    expect(await seam.shareImage({ blob: new Blob(["png"]), fileName: "run.png" }, "Tracked with Running Coach")).toBe("shared");
    expect(writeFile).toHaveBeenCalledWith({ path: "run.png", data: btoa("png"), directory: "CACHE" });
    expect(share).toHaveBeenCalledWith({ files: ["file:///cache/run.png"], text: "Tracked with Running Coach" });
  });

  it("never reaches for the browser's share or download inside a shell", async () => {
    available = { Share: true, Filesystem: true };
    writeFile.mockResolvedValue({ uri: "file:///cache/run.png" });
    share.mockResolvedValue({});
    const webShare = vi.fn();
    Object.assign(nav, { share: webShare, canShare: () => true });
    const seam = await load();
    expect(await seam.shareImage({ blob: blob, fileName: "run.png" })).toBe("shared");
    expect(webShare).not.toHaveBeenCalled();
  });

  it("reads a closed sheet as a decision, not a failure", async () => {
    available = { Share: true, Filesystem: true };
    writeFile.mockResolvedValue({ uri: "file:///cache/run.png" });
    share.mockRejectedValue(new Error("Share canceled"));
    expect(await (await load()).shareImage({ blob: blob, fileName: "run.png" })).toBe("dismissed");
  });

  it("fails when the file can't be written, without opening the sheet", async () => {
    available = { Share: true, Filesystem: true };
    writeFile.mockRejectedValue(new Error("disk full"));
    expect(await (await load()).shareImage({ blob: blob, fileName: "run.png" })).toBe("failed");
    expect(share).not.toHaveBeenCalled();
  });

  it.each<Record<string, boolean>>([{ Share: true }, { Filesystem: true }, {}])("hides the share action when a plugin is missing (%o)", async (a) => {
    available = a;
    const seam = await load();
    expect(seam.canShareImage()).toBe(false);
    expect(seam.opensShareSheet()).toBe(false);
    expect(await seam.shareImage({ blob: blob, fileName: "run.png" })).toBe("failed");
    expect(share).not.toHaveBeenCalled();
  });
});

describe("share text", () => {
  it.each(["en", "fr", "es"])("keeps the link alone on the last line in %s", async (lng) => {
    const { default: card } = await import(`../i18n/locales/${lng}/shareCard.json`);
    const lines = (card.shareText as string).split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("{{url}}");
    expect(lines[0]).not.toMatch(/\{\{|\u2014/);
  });
});
