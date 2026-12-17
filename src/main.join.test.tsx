import { describe, it, expect, vi, beforeEach } from "vitest";

// The invite page sends no analytics at all (docs/telemetry.md): only the watch page counts pageviews.
const t = vi.hoisted(() => ({ initTelemetry: vi.fn(), initPublicPageTelemetry: vi.fn(), installGlobalErrorHandlers: vi.fn() }));
vi.mock("./telemetry", () => t);
vi.mock("./App", () => ({ default: () => null }));
vi.mock("./join/PublicInvite", () => ({ default: () => null }));
vi.mock("./watch/PublicWatch", () => ({ default: () => null }));
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: vi.fn() }) }));
vi.mock("./i18n", () => ({ initI18n: () => Promise.resolve(), detectInitialLocale: () => "en" }));

const TOKEN = "0123456789abcdef0123456789abcdef";
const boot = async (path: string) => {
  window.history.replaceState({}, "", path);
  document.body.replaceChildren(Object.assign(document.createElement("div"), { id: "root" }));
  vi.resetModules();
  await import("./main");
};

beforeEach(() => { Object.values(t).forEach(f => f.mockClear()); });

describe("main: telemetry per route", () => {
  it("initialises nothing on the invite page", async () => {
    await boot(`/join/${TOKEN}`);
    expect(t.initPublicPageTelemetry).not.toHaveBeenCalled();
    expect(t.initTelemetry).not.toHaveBeenCalled();
  });

  it("keeps the cookieless counter on the watch page", async () => {
    await boot("/watch/" + "A".repeat(22));
    expect(t.initPublicPageTelemetry).toHaveBeenCalledTimes(1);
    expect(t.initTelemetry).not.toHaveBeenCalled();
  });

  it("starts the consent-gated telemetry for the app", async () => {
    await boot("/");
    expect(t.initTelemetry).toHaveBeenCalledTimes(1);
    expect(t.initPublicPageTelemetry).not.toHaveBeenCalled();
  });
});
