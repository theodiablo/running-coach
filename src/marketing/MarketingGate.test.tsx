import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import MarketingGate from "./MarketingGate";
import { TIP_JAR_URL } from "../constants";
import { LANDING_INTENT_KEY, captureJoinIntent, capturePlanIntent } from "../utils/landingIntent";

const TOKEN = "0123456789abcdef0123456789abcdef";

describe("MarketingGate", () => {
  beforeEach(() => localStorage.clear());

  it.each([["signup", "Create your account"], ["signin", "Sign in or create your account"]] as const)(
    "opens the form straight away for an invite stashed with auth %s, without spending it", (auth, heading) => {
      captureJoinIntent({ token: TOKEN, editionId: "bilbao-half-2027-04-11", auth });
      render(<MarketingGate />);
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
      expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
    });

  it("opens the sign-up form on arrival from the watch page's Start my plan, without spending it", () => {
    capturePlanIntent();
    render(<MarketingGate />);
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeInTheDocument();
    expect(localStorage.getItem(LANDING_INTENT_KEY)).not.toBeNull();
  });

  it("ignores an expired stash", () => {
    captureJoinIntent({ token: TOKEN, editionId: "bilbao-half-2027-04-11", auth: "signup" }, Date.now() - 25 * 3600 * 1000);
    render(<MarketingGate />);
    expect(screen.queryByPlaceholderText(/you@example.com/i)).toBeNull();
  });

  it("renders the marketing landing without a login form until asked", () => {
    render(<MarketingGate />);
    expect(screen.getByText(/Train for your race/i)).toBeInTheDocument();
    // The login form (reused LoginScreen) is not mounted until the user opts in.
    expect(screen.queryByPlaceholderText(/you@example.com/i)).toBeNull();
  });

  it("opens the login modal when the visitor chooses to log in", () => {
    render(<MarketingGate />);
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(screen.getByPlaceholderText(/you@example.com/i)).toBeInTheDocument();
  });

  it("links to the Play Store listing and the iOS beta", () => {
    render(<MarketingGate />);

    expect(screen.getAllByRole("link", { name: /iOS beta|TestFlight/i })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: /iOS beta|TestFlight/i })[0]).toHaveAttribute(
      "href",
      "https://testflight.apple.com/join/T73yu15A",
    );
    const androidLinks = screen.getAllByRole("link", { name: /Google Play/i });
    expect(androidLinks).toHaveLength(2);
    expect(androidLinks[0]).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=solutions.camboulive.run",
    );
  });

  it("shows the tip-jar link in the footer", () => {
    render(<MarketingGate />);
    const support = screen.getByRole("link", { name: /buy me a coffee/i });
    expect(support).toHaveAttribute("href", TIP_JAR_URL);
    expect(support).toHaveAttribute("target", "_blank");
  });

  it("hides the tip-jar link when TIP_JAR_URL is empty", async () => {
    vi.resetModules();
    vi.doMock("../constants", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../constants")>()),
      TIP_JAR_URL: "",
    }));
    const { default: GateWithoutTipJar } = await import("./MarketingGate");
    render(<GateWithoutTipJar />);
    expect(screen.queryByRole("link", { name: /buy me a coffee/i })).toBeNull();
    vi.doUnmock("../constants");
    vi.resetModules();
  });
});
