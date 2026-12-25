import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

const native = vi.hoisted(() => ({ isNative: true }));
vi.mock("../native", () => native);

const { WhyField, WHY_MAX } = await import("./WhyField");

afterEach(cleanup);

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

  it("does not promise notifications in a browser, which has none", () => {
    native.isNative = false;
    render(<WhyField value="" onChange={() => {}} race/>);
    native.isNative = true;
    expect(screen.queryByText(/appears in your notifications/i)).toBeNull();
    expect(screen.getByText(/If you use the phone app/i)).toBeInTheDocument();
  });

  it("asks about training when there is no race", () => {
    render(<WhyField value="" onChange={() => {}} race={false}/>);
    expect(screen.getByLabelText(/Why are you training\?/i)).toBeInTheDocument();
  });
});
