import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent } from "@testing-library/react";
import PublicInvite from "./PublicInvite";
import type { InviteResult } from "../raceGroupInvite";
import { LANDING_INTENT_KEY } from "../utils/landingIntent";

const TOKEN = "0123456789abcdef0123456789abcdef";
const fetchInvitePreview = vi.hoisted(() => vi.fn<(t: string, o?: { open?: boolean }) => Promise<InviteResult>>());
vi.mock("../raceGroupInvite", async (orig) => ({ ...(await orig<typeof import("../raceGroupInvite")>()), fetchInvitePreview }));

const preview = (over: Record<string, unknown> = {}): InviteResult => ({
  kind: "preview",
  preview: { state: "ok", editionId: "bilbao-half-2027-04-11", inviter: "Marta G.", count: 3,
    race: { name: "Bilbao Half", date: "2027-04-11", distanceKm: 21.0975, city: "Bilbao" }, ...over } as never,
});

const assign = vi.fn();
beforeEach(() => {
  fetchInvitePreview.mockReset();
  assign.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("location", { ...window.location, assign });
  document.head.querySelectorAll('meta[name="robots"], meta[name="referrer"]').forEach(el => el.remove());
});

describe("PublicInvite", () => {
  it("names the inviter, the race and the count, and stores nothing on load", async () => {
    fetchInvitePreview.mockResolvedValue(preview());
    render(<PublicInvite token={TOKEN} />);
    expect(await screen.findByText("Marta G. invited you to run it together")).toBeInTheDocument();
    expect(screen.getByText("Bilbao Half")).toBeInTheDocument();
    expect(screen.getByText(/21\.1 km/)).toBeInTheDocument();
    expect(screen.getByText("Marta G. and 2 others are in")).toBeInTheDocument();
    expect(screen.getByText("A free training plan that ends on race day")).toBeInTheDocument();
    expect(screen.getByText("See who in your group is running it, and the time each is aiming for")).toBeInTheDocument();
    expect(screen.getByText("On the day, a live link so the others can follow you")).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(fetchInvitePreview).toHaveBeenCalledWith(TOKEN, { open: true });
  });

  it("is unlisted while mounted", async () => {
    fetchInvitePreview.mockResolvedValue(preview());
    render(<PublicInvite token={TOKEN} />);
    await screen.findByText("Bilbao Half");
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
    expect(document.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe("no-referrer");
  });

  it.each([["Create an account to join", "signup"], ["I already use Running Coach", "signin"]])("%s stores the token and edition, then leaves for the app", async (label, auth) => {
    fetchInvitePreview.mockResolvedValue(preview({ count: 1 }));
    render(<PublicInvite token={TOKEN} />);
    fireEvent.click(await screen.findByRole("button", { name: label }));
    const stored = JSON.parse(localStorage.getItem(LANDING_INTENT_KEY)!);
    expect(stored).toMatchObject({ v: 1, join: TOKEN, editionId: "bilbao-half-2027-04-11", auth });
    expect(assign).toHaveBeenCalledWith("/");
    expect(screen.queryByText(/others are in/)).toBeNull();
    expect(screen.getByText("Marta G. is in")).toBeInTheDocument();
  });

  it("says so, and waits for a tap, when the browser would not keep the invite", async () => {
    fetchInvitePreview.mockResolvedValue(preview());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      render(<PublicInvite token={TOKEN} />);
      fireEvent.click(await screen.findByRole("button", { name: "Create an account to join" }));
      expect(assign).not.toHaveBeenCalled();
      expect(screen.getByText("Your browser did not let us remember this invite. Create your account, then open this link again.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(assign).toHaveBeenCalledWith("/");
    } finally { vi.restoreAllMocks(); }
  });

  it("a full group offers no join and stores nothing", async () => {
    fetchInvitePreview.mockResolvedValue(preview({ state: "full", count: 12 }));
    render(<PublicInvite token={TOKEN} />);
    expect(await screen.findByText("This group is full")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create an account to join" })).toBeNull();
    expect(screen.queryByText(/free training plan/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Running Coach" }));
    expect(localStorage.length).toBe(0);
    expect(assign).toHaveBeenCalledWith("/");
  });

  it("a dead link says so", async () => {
    fetchInvitePreview.mockResolvedValue({ kind: "gone" });
    render(<PublicInvite token={TOKEN} />);
    expect(await screen.findByText("This link no longer works. Ask whoever sent it for a new one.")).toBeInTheDocument();
    expect(screen.queryByText(/Try again/)).toBeNull();
  });

  it("a failed read offers a retry that is not counted as a second open", async () => {
    fetchInvitePreview.mockResolvedValueOnce({ kind: "error" }).mockResolvedValueOnce(preview());
    render(<PublicInvite token={TOKEN} />);
    expect(await screen.findByText("We couldn't load this invite")).toBeInTheDocument();
    expect(screen.queryByText(/no longer works/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Bilbao Half")).toBeInTheDocument();
    expect(fetchInvitePreview.mock.calls.map(c => c[1])).toEqual([{ open: true }, { open: false }]);
  });

  it("never imports the supabase client", () => {
    for (const f of ["./PublicInvite.tsx", "../raceGroupInvite.ts", "../utils/landingIntent.ts"]) {
      expect(readFileSync(new URL(f, import.meta.url), "utf8")).not.toMatch(/from ["']\.\.?\/(\.\.\/)?supabase["']/);
    }
  });
});
