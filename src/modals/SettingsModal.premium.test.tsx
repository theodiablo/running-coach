import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("../imports/cloudStatus", () => ({ prefetchCloudStatus: vi.fn() }));
const { SettingsModal } = await import("./SettingsModal");

afterEach(cleanup);

const base: Pick<React.ComponentProps<typeof SettingsModal>, "settings" | "saveSettings" | "userContext" | "saveUserContext" | "onBackup" | "onRestore" | "onClose" | "onFeedback"> = {
  settings: {} as never, saveSettings: vi.fn(), userContext: {} as never, saveUserContext: vi.fn(),
  onBackup: vi.fn(), onRestore: vi.fn(), onClose: vi.fn(), onFeedback: vi.fn(),
};

describe("SettingsModal premium entry", () => {
  it("is invisible to a free runner today", () => {
    render(<SettingsModal {...base} isPremium={false}/>);
    expect(screen.getByText("Account")).toBeInTheDocument();
    expect(screen.queryByText("Premium")).toBeNull();
  });

  it("shows for a free runner in the premium cohort", () => {
    render(<SettingsModal {...base} isPremium={false} premiumOpen/>);
    expect(screen.getByText("Premium")).toBeInTheDocument();
  });

  it("shows for a premium runner and opens the page", () => {
    render(<SettingsModal {...base} isPremium premiumUntil={new Date(Date.now() + 864e5 * 9).toISOString()}/>);
    expect(screen.getByText("Premium")).toBeInTheDocument();
  });

  it("a deep link to Premium falls back to the hub for a runner who cannot see it", () => {
    render(<SettingsModal {...base} initialPage="premium" isPremium={false}/>);
    expect(screen.getByText("Account")).toBeInTheDocument();
    expect(screen.queryByText("What Premium adds")).toBeNull();
  });

  it("a deep link to Premium opens the page for the cohort", () => {
    render(<SettingsModal {...base} initialPage="premium" premiumOpen/>);
    expect(screen.getByText("What Premium adds")).toBeInTheDocument();
  });
});
