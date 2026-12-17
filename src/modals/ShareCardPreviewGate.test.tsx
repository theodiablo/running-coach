import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { ShareCardPreviewGate } from "./ShareCardGate";
import type { SettingsState } from "../types";

// A card whose data or drawing throws, as a real render error would.
vi.mock("./ShareCardPreview", () => ({ default: () => { throw new Error("bad stat"); } }));
vi.mock("./ShareCardSheet", () => new Promise(() => {}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("ShareCardPreviewGate", () => {
  it("goes blank when the card fails, and the screen around it stays up", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <div>
        <ShareCardPreviewGate width={126} onOpen={vi.fn()} run={{ date: "2026-11-20", km: 5, durationSec: 1800 }} runs={[]} plan={null}
          settings={{} as SettingsState} participations={[]} points={null} />
        <button type="button">Share this run</button>
      </div>,
    );
    await waitFor(() => expect(warn).toHaveBeenCalledWith("share preview failed", expect.any(Error)));
    expect(screen.getByRole("button", { name: "Share this run" })).toBeInTheDocument();
    expect(container.querySelector("canvas")).toBeNull();
  });
});
