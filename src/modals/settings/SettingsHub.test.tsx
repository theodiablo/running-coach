import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { SettingsHub } from "./SettingsHub";
import { canShowPremiumTeaser } from "../../premium";

afterEach(cleanup);

describe("SettingsHub premium row", () => {
  it("stays hidden for a free runner while the tier is not unveiled", () => {
    expect(canShowPremiumTeaser).toBe(false);
    render(<SettingsHub onOpen={vi.fn()} showPremium={false}/>);
    expect(screen.queryByText("Premium")).toBeNull();
    expect(screen.getByText("Account")).toBeInTheDocument();
  });

  it("shows for a premium runner", () => {
    render(<SettingsHub onOpen={vi.fn()} showPremium/>);
    expect(screen.getByText("Premium")).toBeInTheDocument();
  });
});
