import { describe, it, expect, vi } from "vitest";
import type { CardInput } from "./cardModel";
import type { Run, SettingsState } from "../types";
import { cardView, DEFAULT_TOGGLES } from "./cardView";

const native = vi.hoisted(() => ({ isIos: false }));
vi.mock("../native", async (original) => ({ ...await original<object>(), get isIos() { return native.isIos; } }));

function footer() {
  const run: Run = { id: "r", date: "2026-11-17", type: "EASY", km: 10, durationSec: 3000 };
  const input: CardInput = { run, runs: [run], plan: null, settings: {} as SettingsState, participations: [], today: run.date, hasRoute: true, raceLabel: null };
  const view = cardView(input, "route", null, false, DEFAULT_TOGGLES, k => k);
  return view.style === "route" ? view.footer.key : null;
}

describe("the route card's footer", () => {
  it.each([[false, "shareCard.footerStores"], [true, "shareCard.footer"]])("in the iOS app: %s, reads %s", (isIos, key) => {
    native.isIos = isIos;
    expect(footer()).toBe(key);
  });
});
