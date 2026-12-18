import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { ShareLinkPanel } from "./ShareLinkPanel";
import type { ShareLinkHandle } from "../hooks/useShareLink";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const TOKEN = "A".repeat(22);
const handle = (over: Partial<ShareLinkHandle> = {}): ShareLinkHandle => ({
  token: null, confirmed: false, checked: true, busy: false, error: false, copied: false,
  create: vi.fn().mockResolvedValue(TOKEN), replace: vi.fn(), send: vi.fn().mockResolvedValue(true), ...over,
});

afterEach(cleanup);

describe("ShareLinkPanel", () => {
  it("renders the not-sent tag only when asked to", () => {
    const { rerender } = render(<ShareLinkPanel link={handle()} active />);
    expect(screen.queryByText("liveShare.link.notSent")).toBeNull();
    rerender(<ShareLinkPanel link={handle()} active showNotSent />);
    expect(screen.getByText("liveShare.link.notSent")).toBeTruthy();
  });

  it("a flow with no link asks the create confirm first, then creates and sends", async () => {
    const link = handle();
    const onSent = vi.fn();
    render(<ShareLinkPanel link={link} active flow={1} onSent={onSent} />);
    expect(link.create).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText("liveShare.link.createAccept")); });
    expect(link.create).toHaveBeenCalledOnce();
    expect(link.send).toHaveBeenCalledWith(TOKEN);
    expect(onSent).toHaveBeenCalledOnce();
  });

  it("cancelling the confirm creates nothing", async () => {
    const link = handle();
    render(<ShareLinkPanel link={link} active flow={1} />);
    await act(async () => { fireEvent.click(screen.getByText(/cancel/i)); });
    expect(link.create).not.toHaveBeenCalled();
    expect(link.send).not.toHaveBeenCalled();
  });

  it("a flow with an unsent confirmed link sends straight away, once per bump", async () => {
    const link = handle({ token: TOKEN, confirmed: true });
    const { rerender } = render(<ShareLinkPanel link={link} active flow={1} />);
    await act(async () => { await Promise.resolve(); });
    expect(link.send).toHaveBeenCalledTimes(1);
    rerender(<ShareLinkPanel link={link} active flow={1} />);
    expect(link.send).toHaveBeenCalledTimes(1);
  });

  it("does nothing without a flow", async () => {
    const link = handle({ token: TOKEN, confirmed: true });
    render(<ShareLinkPanel link={link} active />);
    await act(async () => { await Promise.resolve(); });
    expect(link.send).not.toHaveBeenCalled();
  });
});
