import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { LazyGate } from "./components/LazyGate";
import { surface } from "./lazySurfaces";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const chunkError = () => Object.assign(new Error("Failed to fetch dynamically imported module"), { name: "TypeError" });

describe("lazy surfaces", () => {
  it("retries the chunk on the next open after a failed load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const S = surface(async () => {
      calls++;
      if (calls === 1) throw chunkError();
      return { Sheet: () => <p>loaded</p> };
    }, m => m.Sheet);
    const onError = vi.fn(() => S.reset());

    const first = render(<LazyGate onError={onError}><S.C/></LazyGate>);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    first.unmount();

    render(<LazyGate onError={onError}><S.C/></LazyGate>);
    expect(await screen.findByText("loaded")).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});
