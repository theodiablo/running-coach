import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";
import { MomentShareGate } from "./MomentShareGate";

vi.mock("../share/fonts", () => ({ loadCardFonts: () => Promise.resolve() }));

afterEach(cleanup);

describe("MomentShareSheet", () => {
  it("loads through the gate and closes itself when the moment resolves to no card", async () => {
    const onClose = vi.fn();
    const { container } = render(<MomentShareGate moment={{ kind: "badges", badges: [] }} entry="progress" onClose={onClose} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(container.querySelector("[role=dialog]")).toBeNull();
  });
});
