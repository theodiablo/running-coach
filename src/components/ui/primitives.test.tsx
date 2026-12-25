import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { dismissTop } from "../../utils/backDismiss";
import { Chip } from "./Chip";
import { Modal } from "./Modal";
import { Page } from "./Page";
import { PanelSheet } from "./PanelSheet";
import { RadioRow } from "./RowButton";
import { Sheet } from "./Sheet";
import { Segmented } from "./Segmented";
import { Disclosure } from "./Disclosure";

afterEach(cleanup);

describe("ui primitives", () => {
  it("Chip announces its state", () => {
    render(<><Chip on>On</Chip><Chip on={false}>Off</Chip></>);
    expect(screen.getByRole("button", { name: "On" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("a Chip can look on while announcing it is not pressed", () => {
    render(<Chip on pressed={false}>Start point</Chip>);
    expect(screen.getByRole("button")).toHaveAttribute("aria-pressed", "false");
  });

  it("an action Chip announces no pressed state", () => {
    render(<Chip action on>Remove</Chip>);
    expect(screen.getByRole("button", { name: "Remove" }).hasAttribute("aria-pressed")).toBe(false);
  });

  it("Segmented as tabs announces the selected view", () => {
    const onChange = vi.fn();
    render(<Segmented tabs variant="track" label="View" value="a" onChange={onChange} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />);
    expect(screen.getByRole("tablist", { name: "View" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "A" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "B" }));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("Disclosure renders its content only while open", () => {
    render(<Disclosure title="More"><p>body</p></Disclosure>);
    const btn = screen.getByRole("button", { name: "More" });
    expect(screen.queryByText("body")).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("body")).toBeTruthy();
    fireEvent.click(btn);
    expect(screen.queryByText("body")).toBeNull();
  });

  it("Segmented is a radiogroup that reports the picked value", () => {
    const onChange = vi.fn();
    render(<Segmented label="Units" value="km" onChange={onChange} options={[{ value: "km", label: "km" }, { value: "mi", label: "mi" }]} />);
    expect(screen.getByRole("radiogroup", { name: "Units" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "km" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "mi" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("radio", { name: "mi" }));
    expect(onChange).toHaveBeenCalledWith("mi");
  });

  it("Segmented is one tab stop; arrows move focus without picking", () => {
    const onChange = vi.fn();
    const opts = [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }] as const;
    render(<Segmented label="Pick" value="a" onChange={onChange} options={opts} />);
    expect(screen.getAllByRole("radio").map(r => r.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.keyDown(screen.getByRole("radio", { name: "A" }), { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "B" }));
    fireEvent.keyDown(screen.getByRole("radio", { name: "A" }), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "C" }));
    fireEvent.keyDown(screen.getByRole("radio", { name: "C" }), { key: "ArrowLeft", altKey: true });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "C" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Segmented takes numbers, zero included", () => {
    const onChange = vi.fn();
    render(<Segmented label="Warn" value={0} onChange={onChange} options={[{ value: -1, label: "Never" }, { value: 0, label: "Above" }, { value: 5, label: "5 above" }]} />);
    expect(screen.getByRole("radio", { name: "Above" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByRole("radio").map(r => r.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.click(screen.getByRole("radio", { name: "5 above" }));
    expect(onChange).toHaveBeenCalledWith(5);
  });

  it("Segmented stays reachable by Tab when the value matches no option", () => {
    render(<Segmented label="Pick" value="" onChange={() => {}} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />);
    expect(screen.getAllByRole("radio").map(r => r.tabIndex)).toEqual([0, -1]);
  });

  it("a disabled Segmented takes no pick", () => {
    const onChange = vi.fn();
    render(<Segmented disabled label="Warn" value={1} onChange={onChange} options={[{ value: 1, label: "One" }, { value: 2, label: "Two" }]} />);
    fireEvent.click(screen.getByRole("radio", { name: "Two" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("RadioRow is a radio", () => {
    render(<><RadioRow checked title="Count me in" /><RadioRow checked={false} title="Just me" /></>);
    expect(screen.getByRole("radio", { name: "Count me in" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Just me" }).getAttribute("aria-checked")).toBe("false");
  });

  it("PanelSheet closes from its button, its backdrop and Android back, not from its body", () => {
    const onClose = vi.fn();
    render(<PanelSheet title="Edit run" onClose={onClose}><p>body</p></PanelSheet>);
    const dialog = screen.getByRole("dialog", { name: "Edit run" });
    fireEvent.click(screen.getByText("body"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(dialog.parentElement!);
    act(() => { dismissTop(); });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("Page's back button and Android back both leave it", () => {
    const onBack = vi.fn();
    render(<Page title="Account" onBack={onBack}><p>body</p></Page>);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    act(() => { dismissTop(); });
    expect(onBack).toHaveBeenCalledTimes(2);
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

  it.each([["Sheet", <><input aria-label="note" /></>], ["PanelSheet", <><input aria-label="note" /></>]] as const)("%s closes on a backdrop press, not on a selection dragged out of it", (kind, body) => {
    const onClose = vi.fn();
    render(kind === "Sheet" ? <Sheet label="S" onClose={onClose}>{body}</Sheet> : <PanelSheet title="S" onClose={onClose}>{body}</PanelSheet>);
    const backdrop = screen.getByRole("dialog").parentElement!;
    fireEvent.pointerDown(screen.getByLabelText("note"));
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
