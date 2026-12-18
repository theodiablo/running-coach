import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

afterEach(cleanup);
const post = vi.hoisted(() => vi.fn());
vi.mock("./unsubscribeLink", () => ({ postUnsubscribe: post }));
const { default: PublicUnsubscribe } = await import("./PublicUnsubscribe");
const { parseUnsubscribeToken } = await vi.importActual<typeof import("./unsubscribeLink")>("./unsubscribeLink");

const TOKEN = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
beforeEach(() => post.mockReset());

describe("PublicUnsubscribe", () => {
  it("opening the link only reads; the button unsubscribes", async () => {
    post.mockResolvedValueOnce("subscribed").mockResolvedValueOnce("unsubscribed");
    render(<PublicUnsubscribe token={TOKEN}/>);
    fireEvent.click(await screen.findByRole("button", { name: "Unsubscribe" }));
    expect(await screen.findByText("You're unsubscribed")).toBeInTheDocument();
    expect(post.mock.calls).toEqual([[TOKEN, "status"], [TOKEN, "unsubscribe"]]);
  });

  it("offers a way back on", async () => {
    post.mockResolvedValueOnce("unsubscribed").mockResolvedValueOnce("subscribed");
    render(<PublicUnsubscribe token={TOKEN}/>);
    fireEvent.click(await screen.findByRole("button", { name: "Subscribe again" }));
    expect(await screen.findByText("You're back on the list")).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith(TOKEN, "resubscribe");
  });

  it("tells a dead link from an outage", async () => {
    post.mockResolvedValueOnce("gone");
    render(<PublicUnsubscribe token={TOKEN}/>);
    expect(await screen.findByText("This link doesn't work any more")).toBeInTheDocument();
    cleanup();
    post.mockResolvedValueOnce("error").mockResolvedValueOnce("subscribed");
    render(<PublicUnsubscribe token={TOKEN}/>);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Unsubscribe" })).toBeInTheDocument();
  });
});

describe("parseUnsubscribeToken", () => {
  it("takes the path's token and nothing else", () => {
    expect(parseUnsubscribeToken(`/unsubscribe/${TOKEN}`)).toBe(TOKEN);
    expect(parseUnsubscribeToken(`/unsubscribe/${TOKEN.toUpperCase()}/`)).toBe(TOKEN);
    expect(parseUnsubscribeToken("/unsubscribe/abc")).toBeNull();
    expect(parseUnsubscribeToken(`/join/${TOKEN}`)).toBeNull();
  });
});
