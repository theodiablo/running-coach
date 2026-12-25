// Hands a message with a link to the OS (docs/race-group.md). A shell opens the native sheet
// (Android System WebView has no navigator.share); the web shares where it can, else copies.
import { Capacitor } from "@capacitor/core";
import { isNative } from "../native";

// blocked = the browser refused the share after an await (no live tap): ask for a second tap.
export type ShareTextResult = "shared" | "copied" | "dismissed" | "blocked" | "failed";

const isCancel = (err: unknown) => /cancel/i.test(err instanceof Error ? err.message : String(err ?? ""));

async function copy(text: string): Promise<ShareTextResult> {
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

export async function shareText({ text }: { text: string; url: string }): Promise<ShareTextResult> {
  if (isNative && Capacitor.isPluginAvailable("Share")) {
    try {
      const { Share } = await import("@capacitor/share");
      await Share.share({ text });
      return "shared";
    } catch (err) {
      return isCancel(err) ? "dismissed" : copy(text);
    }
  }
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ text });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "dismissed";
      if (err instanceof Error && err.name === "NotAllowedError") return "blocked";
    }
  }
  return copy(text);
}
