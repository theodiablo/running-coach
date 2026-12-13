import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { dismissTop } from "../../utils/backDismiss";
import { Chip } from "./Chip";
import { Modal } from "./Modal";
import { RadioRow } from "./RowButton";
import { Segmented } from "./Segmented";

afterEach(cleanup);

describe("ui primitives", () => {
  it("Chip announces its state", () => {
    render(<><Chip on>On</Chip><Chip on={false}>Off</Chip></>);
    expect(screen.getByRole("button", { name: "On" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("Segmented is a radiogroup that reports the picked value", () => {
    const onChange = vi.fn();
    render(<Segmented label="Units" value="km" onChange={onChange} options={[{ value: "km", label: "km" }, { value: "mi", label: "mi" }]} />);
    expect(screen.getByRole("radiogroup", { name: "Units" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "km" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "mi" }));
    expect(onChange).toHaveBeenCalledWith("mi");
  });

  it("RadioRow is a radio", () => {
    render(<RadioRow checked title="Count me in" />);
    expect(screen.getByRole("radio", { name: "Count me in" }).getAttribute("aria-checked")).toBe("true");
  });

  it("Modal is a named dialog that back closes", () => {
    const onClose = vi.fn();
    render(<Modal onClose={onClose} label="Discard?"><p>body</p></Modal>);
    expect(screen.getByRole("dialog", { name: "Discard?" })).toBeTruthy();
    act(() => { dismissTop(); });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("a gate Modal registers nothing for back to close", () => {
    render(<Modal onClose={null} label="Gate"><p>body</p></Modal>);
    expect(dismissTop()).toBe(false);
  });
});
