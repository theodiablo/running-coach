import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ isNative: false }));
vi.mock("../native", () => ({ get isNative() { return env.isNative; } }));

import { captchaUrl } from "./captchaUrl";
import { useCaptcha } from "./useCaptcha";

type Res = { error: unknown };
const refused: Res = { error: { code: "captcha_failed", message: "captcha protection: request disallowed" } };
const send = vi.fn<(token?: string) => Promise<Res>>();
const settled = vi.fn();

function Harness() {
  const { withCaptcha, challenge } = useCaptcha();
  return <><button onClick={() => void withCaptcha(send).then(r => settled("ok", r), (e: unknown) => settled("err", e))}>go</button>{challenge}</>;
}

const go = () => act(async () => { fireEvent.click(screen.getByText("go")); });
const frame = () => screen.queryByTitle<HTMLIFrameElement>("Security check");
// Plays the framed page: takes the port the login screen sends and answers on it.
async function answer(...replies: unknown[]) {
  const post = vi.spyOn(frame()!.contentWindow!, "postMessage").mockImplementation(() => {});
  fireEvent.load(frame()!);
  const port = (post.mock.calls[0] as unknown as [unknown, string, MessagePort[]])[2][0]!;
  await act(async () => {
    replies.forEach(r => port.postMessage(r));
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
  });
  port.close();
  return post;
}

describe("useCaptcha", () => {
  beforeEach(() => { send.mockReset(); settled.mockReset(); env.isNative = false; });
  afterEach(() => vi.useRealTimers());

  it("does nothing while the server doesn't ask", async () => {
    send.mockResolvedValue({ error: null });
    render(<Harness />);
    await go();
    expect(send.mock.calls).toEqual([[]]);
    expect(frame()).toBeNull();
    expect(settled).toHaveBeenCalledWith("ok", { error: null });
  });

  it("runs a check when asked, sends again with the token, and brings a fresh one next time", async () => {
    send.mockResolvedValueOnce(refused).mockResolvedValue({ error: null });
    render(<Harness />);
    await go();
    const post = await answer({ type: "token", token: "t1" });
    expect(post.mock.calls[0]![1]).toBe(window.location.origin);
    expect(send.mock.calls).toEqual([[], ["t1"]]);
    expect(frame()).toBeNull();
    await go();
    await answer({ type: "token", token: "t2" });
    expect(send.mock.calls).toEqual([[], ["t1"], ["t2"]]);
  });

  it("gives up with a captcha error, then asks the server again", async () => {
    send.mockResolvedValueOnce(refused).mockResolvedValue({ error: null });
    render(<Harness />);
    await go();
    await answer({ type: "error", code: "script_blocked" });
    expect(settled).toHaveBeenCalledWith("err", expect.objectContaining({ code: "captcha_failed" }));
    await go();
    expect(send.mock.calls).toEqual([[], []]);
  });

  it("stops waiting for a page that never answers, but not for a runner solving it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    send.mockResolvedValue(refused);
    render(<Harness />);
    await go();
    await answer({ type: "interactive" });
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(settled).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Tap the box");
    await go();
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(settled).toHaveBeenCalledWith("err", expect.objectContaining({ code: "captcha_failed" }));
  });

  it("is called off with Cancel, without sending again", async () => {
    send.mockResolvedValue(refused);
    render(<Harness />);
    await go();
    await act(async () => { fireEvent.click(screen.getByText("Cancel")); });
    expect(settled).toHaveBeenCalledWith("err", expect.objectContaining({ code: "captcha_cancelled" }));
    expect(frame()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("frames the live site from the apps, its own copy on the web", () => {
    expect(captchaUrl()).toBe(`${window.location.origin}/captcha.html`);
    env.isNative = true;
    expect(captchaUrl()).toBe("https://run.camboulive.solutions/captcha.html");
  });
});
