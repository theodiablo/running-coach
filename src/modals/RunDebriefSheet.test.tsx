import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RunDebriefSheet } from "./RunDebriefSheet";

describe("RunDebriefSheet", () => {
  it("shows the coach's text and closes", () => {
    const onClose = vi.fn();
    render(<RunDebriefSheet text="A steady 8.4 km." onClose={onClose}/>);
    expect(screen.getByText("A steady 8.4 km.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /done|close|terminé|listo/i }));
    expect(onClose).toHaveBeenCalled();
  });
});
