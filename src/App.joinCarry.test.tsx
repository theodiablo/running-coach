import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor, fireEvent } from "@testing-library/react";

const h = vi.hoisted(() => {
  const state: { authCb: ((e: string, s: unknown) => void) | null; currentSession: unknown } = { authCb: null, currentSession: null };
  const signOut = vi.fn(async () => {
    state.currentSession = null;
    state.authCb?.("SIGNED_OUT", null);
    return { error: null };
  });
  return { state, signOut };
});

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: h.state.currentSession } })),
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        h.state.authCb = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      signOut: h.signOut,
      exchangeCodeForSession: vi.fn(),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    channel: () => ({ on: () => ({ subscribe: (cb?: (s: string) => void) => { cb?.("SUBSCRIBED"); return {}; } }) }),
    removeChannel: vi.fn(),
  },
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
  isStoreReconciled: () => true,
  subscribeStoreRefresh: () => () => {},
  subscribeStoreReconciled: () => () => {},
  clearOfflineMirror: vi.fn(),
  forgetUnsyncedSnapshot: vi.fn(),
}));
// The lazy chunk fails to load, as after a mid-session redeploy.
vi.mock("./marketing/MarketingGate", () => ({
  default: () => { throw new Error("Failed to fetch dynamically imported module: /assets/MarketingGate-a1b2c3.js"); },
}));
vi.mock("./RunningCoach", () => ({
  default: ({ onSignOut }: { onSignOut: () => void }) => <button onClick={onSignOut}>sign out now</button>,
}));

import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LANDING_INTENT_KEY, captureJoinIntent } from "./utils/landingIntent";

const TOKEN = "0123456789abcdef0123456789abcdef";
const stash = (auth: "signup" | "signin") => captureJoinIntent({ token: TOKEN, editionId: "bilbao-half-2027-04-11", auth });

describe("invite carried to the signed-out form when the marketing chunk fails", () => {
  beforeEach(() => { localStorage.clear(); h.state.currentSession = null; });

  it("opens the sign-up form for a signup intent", async () => {
    stash("signup");
    render(<ErrorBoundary><App /></ErrorBoundary>);
    expect(await screen.findByRole("heading", { name: "Create your account" })).toBeInTheDocument();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
  });

  it("opens the sign-in form for a signin intent", async () => {
    stash("signin");
    render(<ErrorBoundary><App /></ErrorBoundary>);
    expect(await screen.findByRole("heading", { name: "Sign in or create your account" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Create your account" })).toBeNull();
  });

  it("clears the stash on sign-out", async () => {
    h.state.currentSession = { user: { id: "u1" } };
    stash("signup");
    render(<ErrorBoundary><App /></ErrorBoundary>);
    fireEvent.click(await screen.findByText("sign out now"));
    await act(async () => { await Promise.resolve(); });
    await waitFor(() => expect(h.signOut).toHaveBeenCalled());
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });
});
