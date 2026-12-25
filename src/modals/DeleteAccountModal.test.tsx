import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";

const { rpc, forgetUnsyncedSnapshot, signOut, getSession, revokeAppleGrants, deregisterGarmin, deregisterPolar, deregisterSuunto, deregisterCoros } = vi.hoisted(() => ({
  forgetUnsyncedSnapshot: vi.fn(),
  deregisterPolar: vi.fn(),
  deregisterSuunto: vi.fn(),
  deregisterCoros: vi.fn(),
  deregisterGarmin: vi.fn(),
  rpc: vi.fn(),
  signOut: vi.fn(),
  getSession: vi.fn(),
  revokeAppleGrants: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: { rpc, auth: { signOut, getSession } } }));
vi.mock("../db", () => ({ forgetUnsyncedSnapshot }));
vi.mock("../auth/appleSignIn", () => ({ revokeAppleGrants }));
vi.mock("../imports/providers/garmin", () => ({ deregisterGarmin }));
vi.mock("../imports/providers/polar", () => ({ deregisterPolar }));
vi.mock("../imports/providers/suunto", () => ({ deregisterSuunto }));
vi.mock("../imports/providers/coros", () => ({ deregisterCoros }));

import { DeleteAccountModal } from "./DeleteAccountModal";
import { dismissTop } from "../utils/backDismiss";
import { LANDING_INTENT_KEY, captureJoinIntent } from "../utils/landingIntent";

const session = { user: { identities: [{ provider: "apple" }] } };

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session } });
  rpc.mockResolvedValue({ error: null });
  signOut.mockResolvedValue({});
  revokeAppleGrants.mockResolvedValue(undefined);
  deregisterGarmin.mockResolvedValue(undefined);
  deregisterPolar.mockResolvedValue(undefined);
  deregisterSuunto.mockResolvedValue(undefined);
  deregisterCoros.mockResolvedValue(undefined);
});

describe("DeleteAccountModal", () => {
  it("closes on back when idle, and refuses to while the deletion runs", async () => {
    const onClose = vi.fn();
    let done: (v: { error: null }) => void = () => {};
    rpc.mockReturnValue(new Promise(r => { done = r; }));
    const onSignOut = vi.fn();
    render(<DeleteAccountModal onSignOut={onSignOut} onClose={onClose} />);
    act(() => { dismissTop(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    act(() => { dismissTop(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    done({ error: null });
    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
  });

  it("revokes Apple's grant before the account (and the stored grant) is deleted", async () => {
    const onSignOut = vi.fn();
    render(<DeleteAccountModal onSignOut={onSignOut} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
    expect(revokeAppleGrants).toHaveBeenCalledWith(session);
    expect(revokeAppleGrants.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]!);
    expect(rpc).toHaveBeenCalledWith("delete_my_account");
  });

  it("drops an invite still stashed on this device, so the next account does not inherit it", async () => {
    captureJoinIntent({ token: "0123456789abcdef0123456789abcdef", editionId: "bilbao-half-2027-04-11", auth: "signup" });
    const onSignOut = vi.fn();
    render(<DeleteAccountModal onSignOut={onSignOut} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
    expect(localStorage.getItem(LANDING_INTENT_KEY)).toBeNull();
  });

  it("deregisters Garmin before the account (and its connection row) is deleted", async () => {
    const onSignOut = vi.fn();
    render(<DeleteAccountModal onSignOut={onSignOut} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
    expect(deregisterGarmin.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]!);
  });

  it("deregisters Polar, Suunto and COROS before the account is deleted", async () => {
    const onSignOut = vi.fn();
    render(<DeleteAccountModal onSignOut={onSignOut} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
    for (const fn of [deregisterPolar, deregisterSuunto, deregisterCoros]) {
      expect(fn.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]!);
    }
  });

  it("forgets the unsynced local copy once the account is deleted, not when the delete fails", async () => {
    rpc.mockResolvedValueOnce({ error: { message: "boom" } });
    const onSignOut = vi.fn();
    render(<DeleteAccountModal onSignOut={onSignOut} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /delete/i })).toBeEnabled());
    expect(forgetUnsyncedSnapshot).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalled());
    expect(forgetUnsyncedSnapshot).toHaveBeenCalled();
  });
});
