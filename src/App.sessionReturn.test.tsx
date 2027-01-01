import { describe, it, expect, vi } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";

// A session that goes null and comes back must not mount the app before its store is loaded
// again: a hub booted on the cleared cache reads as an empty account and can write that back.

const h = vi.hoisted(() => {
  const state: {
    authCb: ((event: string, session: unknown) => void) | null;
    loaded: boolean;
    finishLoad: (() => void) | null;
    mountedUnloaded: number;
  } = { authCb: null, loaded: false, finishLoad: null, mountedUnloaded: 0 };
  return { state };
});

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: { user: { id: "u1" } } } })),
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        h.state.authCb = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      signOut: vi.fn(),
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
  initStore: vi.fn(() => new Promise<string>(res => {
    h.state.loaded = false;
    h.state.finishLoad = () => { h.state.loaded = true; res("loaded"); };
  })),
  clearStore: vi.fn(() => { h.state.loaded = false; }),
  db: { get: vi.fn(async () => null), set: vi.fn() },
  currentUserId: () => "u1",
  flushNow: vi.fn(async () => {}),
  isStoreLoaded: () => h.state.loaded,
  subscribeStoreRefresh: () => () => {},
  subscribeStoreReconciled: () => () => {},
  clearOfflineMirror: vi.fn(),
  forgetUnsyncedSnapshot: vi.fn(),
}));

vi.mock("./RunningCoach", () => ({
  default: () => {
    if (!h.state.loaded) h.state.mountedUnloaded++;
    return <div>The app</div>;
  },
}));

vi.mock("./marketing/MarketingGate", () => ({ default: () => <div>Marketing landing</div> }));

import App from "./App";

describe("a session that returns after a null one", () => {
  it("waits for the store again before mounting the app", async () => {
    render(<App />);
    await waitFor(() => expect(h.state.finishLoad).not.toBeNull());
    await act(async () => { h.state.finishLoad!(); });
    await screen.findByText("The app");

    h.state.finishLoad = null;
    await act(async () => { h.state.authCb!("TOKEN_REFRESHED", null); });
    expect(screen.queryByText("The app")).not.toBeInTheDocument();

    await act(async () => { h.state.authCb!("SIGNED_IN", { user: { id: "u1" } }); });
    expect(screen.queryByText("The app")).not.toBeInTheDocument();

    await waitFor(() => expect(h.state.finishLoad).not.toBeNull());
    await act(async () => { h.state.finishLoad!(); });
    await screen.findByText("The app");
    expect(h.state.mountedUnloaded).toBe(0);
  });
});
