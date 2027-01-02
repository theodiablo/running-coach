import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), call }));
vi.mock("./client", () => ({ supabase: {} }));

import { ApiError } from "./api";
import { Mfa } from "./Mfa";

const frame = () => screen.getByTitle<HTMLIFrameElement>("Security check");
const submit = () => screen.getByRole("button", { name: "Continue" });
const type = () => fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "123456" } });

// Plays the framed page: answers on the port the panel sends.
async function answer(reply: unknown) {
  const post = vi.spyOn(frame().contentWindow!, "postMessage").mockImplementation(() => {});
  fireEvent.load(frame());
  const [, target, ports] = post.mock.calls[0] as unknown as [unknown, string, MessagePort[]];
  expect(target).toBe(new URL(frame().src).origin);
  await act(async () => {
    ports[0]!.postMessage(reply);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  });
  ports[0]!.close();
}

describe("the code step's captcha", () => {
  const onDone = vi.fn();
  beforeEach(() => { call.mockReset(); onDone.mockReset(); });
  const show = () => render(<Mfa onDone={onDone} onDenied={vi.fn()} onSignOut={vi.fn()} />);

  it("holds the code back until the check passes, then sends both", async () => {
    call.mockResolvedValue({ ok: true });
    show();
    type();
    expect(submit()).toBeDisabled();
    await answer({ type: "token", token: "t1" });
    await act(async () => { fireEvent.click(submit()); });
    expect(call).toHaveBeenCalledWith("unlock", { code: "123456", captcha: "t1" });
    expect(onDone).toHaveBeenCalled();
  });

  it("runs a fresh check after a refused code: a token works once", async () => {
    call.mockRejectedValue(new ApiError("bad_code"));
    show();
    type();
    const first = frame();
    await answer({ type: "token", token: "t1" });
    await act(async () => { fireEvent.click(submit()); });
    expect(frame()).not.toBe(first);
    type();
    expect(submit()).toBeDisabled();
  });

  it("offers another check when one fails", async () => {
    show();
    type();
    await answer({ type: "error", code: "script_blocked" });
    expect(submit()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Run the check again" }));
    expect(frame()).toBeInTheDocument();
  });
});
