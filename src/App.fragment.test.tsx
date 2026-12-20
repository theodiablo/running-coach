import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Tokens in a URL fragment are never consumed under PKCE and must not linger in the address bar.

const h = vi.hoisted(() => {
  // Set before App is evaluated: App captures the URL at module load, because
  // supabase-js strips its own params as soon as it reads them.
  window.history.replaceState({}, "", "/?x=1#access_token=SECRET&refresh_token=R&token_type=bearer&expires_in=3600");
  return {
    session: { user: { id: "u1", email: "runner@example.com" } } as { user: { id: string; email: string } } | null,
    verifier: true,
    initialize: vi.fn(async () => ({ error: null as unknown })),
    verifyOtp: vi.fn(async () => ({ data: { user: { id: "u1" } as { id: string } | null }, error: null as unknown })),
    updateUser: vi.fn(async () => ({ error: null as unknown })),
  };
});

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      initialize: h.initialize,
      getSession: vi.fn(async () => ({ data: { session: h.session } })),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signOut: vi.fn(),
      exchangeCodeForSession: vi.fn(),
      verifyOtp: h.verifyOtp,
      updateUser: h.updateUser,
      signInWithOAuth: vi.fn(),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    channel: () => ({ on: () => ({ subscribe: (cb?: (s: string) => void) => { cb?.("SUBSCRIBED"); return {}; } }) }),
    removeChannel: vi.fn(),
  },
  get hadPkceVerifierAtBoot() { return h.verifier; },
  AUTH_DEEP_LINK: "x://auth",
  authRedirectTo: () => "x://auth",
}));

vi.mock("./native", () => ({ isNative: false, isIos: false, isAndroid: false, platform: "web" }));

vi.mock("./db", () => ({
  initStore: vi.fn(async () => "loaded"),
  clearStore: vi.fn(),
  db: { get: vi.fn(async () => null), set: vi.fn() },
  currentUserId: () => "u1",
  flushNow: vi.fn(async () => {}),
  isStoreLoaded: () => true,
  subscribeStoreRefresh: () => () => {},
  subscribeStoreReconciled: () => () => {},
  clearOfflineMirror: vi.fn(),
  forgetUnsyncedSnapshot: vi.fn(),
}));

vi.mock("./RunningCoach", () => ({ default: () => <div>The app</div> }));
vi.mock("./marketing/MarketingGate", () => ({ default: () => <div>Marketing landing</div> }));

import App from "./App";

describe("implicit-grant fragment", () => {
  it("is stripped from the address bar, keeping path and query", async () => {
    render(<App />);
    await screen.findByText("The app");
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?x=1");
  });
});
