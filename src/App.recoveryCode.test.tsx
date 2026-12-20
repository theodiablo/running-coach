import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

// A ?code= recovery link only counts when a PKCE verifier was stored at boot.

const h = vi.hoisted(() => {
  // Set before App is evaluated: App captures the URL at module load, because
  // supabase-js strips its own params as soon as it reads them.
  window.history.replaceState({}, "", "/?code=abc&type=recovery");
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
import { takeAuthNotice } from "./utils/authNotice";

describe("recovery ?code= without a PKCE verifier", () => {
  beforeEach(() => {
    h.session = { user: { id: "u1", email: "runner@example.com" } };
    h.initialize.mockClear();
    takeAuthNotice();
  });

  it("fails instead of offering the new-password screen for the held account", async () => {
    h.verifier = false;
    render(<App />);

    await screen.findByText("The app");
    await waitFor(() => expect(takeAuthNotice()).toEqual({ key: "app.toasts.resetLinkFailed", type: "err", vars: undefined }));
    expect(screen.queryByText("Choose a new password")).not.toBeInTheDocument();
  });

  it("opens the new-password screen when the verifier was there", async () => {
    h.verifier = true;
    render(<App />);

    await screen.findByText("Choose a new password");
    expect(h.initialize).toHaveBeenCalled();
  });
});
