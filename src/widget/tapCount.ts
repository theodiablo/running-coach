// A widget tap, added to an anonymous weekly total. No consent gate and no analytics event:
// docs/telemetry.md ("Non-personal server counters"), docs/home-widget.md ("Tap counts").
import { supabase } from "../supabase";
import { platform } from "../native";
import type { WidgetLine, WidgetState } from "../utils/homeWidgetTypes";

// Best-effort: a failed count is dropped, never retried or surfaced.
export function countWidgetTap(tap: { state: WidgetState; line?: WidgetLine }): void {
  if (platform !== "android" && platform !== "ios") return;
  try {
    void supabase.rpc("widget_tap_count", { p_platform: platform, p_state: tap.state, p_line: tap.line ?? "" })
      .then(({ error }) => { if (error) console.warn("widget_tap_count failed", error.message); }, () => {});
  } catch {
    /* counting must never break opening the app */
  }
}
