import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { MomentShareGate } from "./MomentShareGate";
import { dismissTop } from "../utils/backDismiss";

// An import that never settles: the gate stays on its loading fallback.
vi.mock("./MomentShareSheet", () => new Promise(() => {}));

afterEach(cleanup);

describe("MomentShareGate", () => {
  it("lets back / Escape close the builder while its chunk is still loading, and only the builder", () => {
    const onClose = vi.fn();
    render(<MomentShareGate moment={{ kind: "badges", badges: [] }} entry="toast" onClose={onClose} />);
    expect(dismissTop()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
