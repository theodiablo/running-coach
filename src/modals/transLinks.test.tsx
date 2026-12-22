import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HrSensorDisclosure } from "./HrSensorDisclosure";
import { TrainingProfilePage } from "./settings/TrainingProfilePage";
import { PRIVACY_URL } from "../constants";
import type { ComponentProps } from "react";

afterEach(cleanup);

describe("links inside translated sentences hold their words", () => {
  it("the sensor disclosure's privacy policy", () => {
    render(<HrSensorDisclosure onAccept={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", PRIVACY_URL);
  });

  it("the training profile's coach conversations", () => {
    const onOpenCoach = vi.fn();
    const saveUserContext = vi.fn();
    const props = { settings: {}, saveSettings: () => {}, userContext: {}, saveUserContext, onOpenCoach } as unknown as ComponentProps<typeof TrainingProfilePage>;
    render(<TrainingProfilePage {...props} />);
    fireEvent.change(screen.getByRole("textbox", { name: "" }), { target: { value: "bad knee" } });
    fireEvent.click(screen.getByRole("button", { name: "AI Coach conversations" }));
    expect(saveUserContext).toHaveBeenCalledWith({ notes: "bad knee" });
    expect(onOpenCoach).toHaveBeenCalled();
  });
});
