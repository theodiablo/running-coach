import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import { useShareLink } from "./useShareLink";
import { LINK_SENT_EVENT } from "../live/linkSent";

const OLD = "A".repeat(22);
let cached: string | null = OLD;
const NEW = "B".repeat(22);
let ledger: () => Promise<string | null> = () => Promise.resolve(OLD);
vi.mock("../live/shareLinkStore", () => ({
  readCachedShareLink: () => cached,
  fetchShareLink: () => ledger(),
  ensureShareLink: () => Promise.resolve(OLD),
  rotateShareLink: () => Promise.resolve({ token: NEW }),
}));

afterEach(() => { cleanup(); cached = OLD; ledger = () => Promise.resolve(OLD); });

function Sender() {
  const link = useShareLink(undefined, "settings");
  return (
    <div>
      <button onClick={() => { void link.create(); }}>create</button>
      <button onClick={() => { void link.replace(); }}>replace</button>
      <button onClick={() => { void link.send(); }}>send</button>
    </div>
  );
}

function View({ id }: { id: string }) {
  const link = useShareLink();
  return (
    <div>
      <span data-testid={id}>{link.token}</span>
      <button onClick={() => { void link.replace(); }}>{"replace-" + id}</button>
    </div>
  );
}

describe("useShareLink", () => {
  // The recorder stays mounted over Home: a link replaced in one view must not
  // stay sendable as the revoked address in the other.
  it("carries a replaced link to every mounted view", async () => {
    render(<><View id="recorder"/><View id="home"/></>);
    await waitFor(() => expect(screen.getByTestId("home").textContent).toBe(OLD));
    await act(async () => { fireEvent.click(screen.getByText("replace-recorder")); });
    await waitFor(() => expect(screen.getByTestId("recorder").textContent).toBe(NEW));
    expect(screen.getByTestId("home").textContent).toBe(NEW);
  });

  describe("liveLinkSent transitions", () => {
    const record = () => {
      const seen: boolean[] = [];
      const on = (e: Event) => seen.push((e as CustomEvent<boolean>).detail);
      window.addEventListener(LINK_SENT_EVENT, on);
      return { seen, stop: () => window.removeEventListener(LINK_SENT_EVENT, on) };
    };

    it("creating a link marks it unsent, sending it marks it sent, replacing it unsent again", async () => {
      cached = null;
      ledger = () => Promise.resolve(null);
      Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
      const { seen, stop } = record();
      render(<Sender />);
      await act(async () => { await Promise.resolve(); });
      await act(async () => { fireEvent.click(screen.getByText("create")); });
      expect(seen).toEqual([false]);
      await act(async () => { fireEvent.click(screen.getByText("send")); });
      expect(seen).toEqual([false, true]);
      await act(async () => { fireEvent.click(screen.getByText("replace")); });
      expect(seen).toEqual([false, true, false]);
      stop();
    });

    it("does not mark an existing link unsent when it is claimed before the ledger answered", async () => {
      cached = null;
      ledger = () => new Promise(() => {});
      const { seen, stop } = record();
      render(<Sender />);
      await act(async () => { fireEvent.click(screen.getByText("create")); });
      expect(seen).toEqual([]);
      stop();
    });

    it("emits nothing on mount or revalidation: an absent flag stays absent", async () => {
      const { seen, stop } = record();
      render(<Sender />);
      await act(async () => { await Promise.resolve(); });
      expect(seen).toEqual([]);
      stop();
    });
  });
});
