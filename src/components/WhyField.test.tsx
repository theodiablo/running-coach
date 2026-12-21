import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { WhyField, WHY_MAX } from "./WhyField";

describe("WhyField", () => {
  it("asks about the race, says where the answer shows, and caps its length", () => {
    const onChange = vi.fn();
    render(<WhyField value="" onChange={onChange} race/>);
    const input = screen.getByLabelText(/Why this race\?/i);
    expect(input).toHaveAttribute("maxLength", String(WHY_MAX));
    expect(screen.getByText(/appears in your notifications/i)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "finish with my brother" } });
    expect(onChange).toHaveBeenCalledWith("finish with my brother");
  });

  it("asks about training when there is no race", () => {
    render(<WhyField value="" onChange={() => {}} race={false}/>);
    expect(screen.getByLabelText(/Why are you training\?/i)).toBeInTheDocument();
  });
});
