import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { rpc, signOut, getSession, revokeAppleGrants, deregisterGarmin } = vi.hoisted(() => ({
  deregisterGarmin: vi.fn(),
  rpc: vi.fn(),
  signOut: vi.fn(),
  getSession: vi.fn(),
  revokeAppleGrants: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: { rpc, auth: { signOut, getSession } } }));
vi.mock("../auth/appleSignIn", () => ({ revokeAppleGrants }));
vi.mock("../imports/providers/garmin", () => ({ deregisterGarmin }));

import { DeleteAccountModal } from "./DeleteAccountModal";
import { LANDING_INTENT_KEY, captureJoinIntent } from "../utils/landingIntent";

const session = { user: { identities: [{ provider: "apple" }] } };

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session } });
  rpc.mockResolvedValue({ error: null });
  signOut.mockResolvedValue({});
  revokeAppleGrants.mockResolvedValue(undefined);
  deregisterGarmin.mockResolvedValue(undefined);
});

describe("DeleteAccountModal", () => {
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
});
