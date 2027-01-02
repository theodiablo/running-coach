// The one seam that hands a card image to the OS. Web shares the file where the
// browser can, and downloads it otherwise; the shells write it to the cache and open
// the native share sheet. docs/share-card.md ("Sharing: web vs native").
import { Capacitor } from "@capacitor/core";
import { isAndroid, isNative } from "../native";
import { WEB_APP_ORIGIN } from "../constants";

export type ShareResult = "shared" | "saved" | "dismissed" | "failed";

const nativePluginsAvailable = () => Capacitor.isPluginAvailable("Share") && Capacitor.isPluginAvailable("Filesystem");

// Web always (share or download); a shell only once both plugins are in it, else the action is hidden.
export function canShareImage(): boolean {
  return !isNative || nativePluginsAvailable();
}

// Whether this browser takes files through the share sheet; otherwise we download.
export function sharesFiles(file?: File): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [file ?? new File([], "card.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

// Whether Share opens a sheet (vs a download), for the button's label.
export function opensShareSheet(): boolean {
  return isNative ? nativePluginsAvailable() : sharesFiles();
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// The /get redirect routes each phone to its store and counts the visit under `src`
// (docs/store-redirect.md); one tag per card style says which one brings people in.
export function shareLink(style: string): string {
  return `${WEB_APP_ORIGIN}/get?src=share-${style}`;
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Both plugins reject a closed sheet with "Share canceled".
const isCancel = (err: unknown) => /cancel/i.test(err instanceof Error ? err.message : String(err ?? ""));

// An image ready to hand off: in a shell, already written to the cache (`uri`).
export type PreparedImage = { blob: Blob; fileName: string; uri?: string };
// Where the time goes between Share and the sheet (docs/share-card.md, "Speed"); ms, numbers only.
export type ShareTimings = { writeMs?: number; sheetMs?: number };

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

// The shell writes the PNG to the cache ahead of the tap; the same name is overwritten, so the cache doesn't fill up.
export async function prepareImage(blob: Blob, fileName: string, timings: ShareTimings = {}): Promise<PreparedImage> {
  if (!isNative) return { blob, fileName };
  if (!Capacitor.isPluginAvailable("Filesystem")) throw new Error("Filesystem unavailable");
  const t0 = now();
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const { uri } = await Filesystem.writeFile({ path: fileName, data: await toBase64(blob), directory: Directory.Cache });
  timings.writeMs = Math.round(now() - t0);
  return { blob, fileName, uri };
}

// Resolves with the ms until the sheet covers the app. Android's chooser pauses the shell; the web blurs or hides
// (approximate). iOS presents its sheet without pausing or blurring the WebView: no reliable signal, so no figure.
function whenCovered(): { covered: Promise<number>; stop: () => void } {
  const t0 = now();
  let done: (ms: number) => void = () => {};
  const covered = new Promise<number>(res => { done = res; });
  const hit = () => done(Math.round(now() - t0));
  const onVisibility = () => { if (document.visibilityState === "hidden") hit(); };
  const web = !isNative;
  if (web) {
    window.addEventListener("blur", hit);
    document.addEventListener("visibilitychange", onVisibility);
  }
  let pause: Promise<{ remove: () => Promise<void> } | null> = Promise.resolve(null);
  if (isNative && isAndroid) pause = import("@capacitor/app").then(({ App }) => App.addListener("pause", hit), () => null);
  return {
    covered,
    stop: () => {
      if (web) {
        window.removeEventListener("blur", hit);
        document.removeEventListener("visibilitychange", onVisibility);
      }
      void pause.then(h => h?.remove()).catch(() => {});
    },
  };
}

// Android System WebView has no navigator.share, and WKWebView's file sharing isn't reliable.
async function shareNative(image: PreparedImage, text: string | undefined, timings: ShareTimings): Promise<ShareResult> {
  let uri = image.uri;
  if (!uri) {
    try {
      ({ uri } = await prepareImage(image.blob, image.fileName, timings));
    } catch {
      return "failed";
    }
  }
  if (!uri || !Capacitor.isPluginAvailable("Share")) return "failed";
  const watch = whenCovered();
  void watch.covered.then(ms => { timings.sheetMs ??= ms; });
  try {
    const { Share } = await import("@capacitor/share");
    await Share.share(text ? { files: [uri], text } : { files: [uri] });
    return "shared";
  } catch (err) {
    return isCancel(err) ? "dismissed" : "failed";
  } finally {
    watch.stop();
  }
}

// `text` rides along where the receiving app keeps it (messaging, mail); others drop it.
export async function shareImage(image: PreparedImage, text?: string, timings: ShareTimings = {}): Promise<ShareResult> {
  if (isNative) return shareNative(image, text, timings);
  const { blob, fileName } = image;
  const file = new File([blob], fileName, { type: blob.type || "image/png" });
  if (sharesFiles(file)) {
    const watch = whenCovered();
    void watch.covered.then(ms => { timings.sheetMs ??= ms; });
    try {
      await navigator.share(text ? { files: [file], text } : { files: [file] });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "dismissed";
      // The tap's activation expired before the sheet opened: the image still reaches the runner.
      if (!(err instanceof Error && err.name === "NotAllowedError")) return "failed";
    } finally {
      watch.stop();
    }
  }
  try {
    download(blob, fileName);
    return "saved";
  } catch {
    return "failed";
  }
}
