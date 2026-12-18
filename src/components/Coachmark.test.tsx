import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Coachmark } from "./Coachmark";
import { dismissTop } from "../utils/backDismiss";

const track = vi.hoisted(() => vi.fn());
vi.mock("../telemetry", () => ({ track }));

afterEach(cleanup);

const setup = () => {
  const onDismiss = vi.fn();
  render(<Coachmark hint="coach_intro" title="Your coach lives here" body="Tell it what happened." cta="Got it" onDismiss={onDismiss}/>);
  return onDismiss;
};

describe("Coachmark", () => {
  it("shows what it is pointing at and how to answer it", () => {
    setup();
    expect(screen.getByText("Your coach lives here")).toBeInTheDocument();
    expect(screen.getByText("Tell it what happened.")).toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Got it"})).toBeInTheDocument();
  });

  it.each([
    ["Got it", "the CTA"],
    ["Dismiss", "the close button"],
  ])("dismisses on %s", label => {
    const onDismiss = setup();
    fireEvent.click(screen.getByRole("button", {name: label}));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("reports itself shown, then dismissed", () => {
    track.mockClear();
    setup();
    expect(track).toHaveBeenCalledWith("hint_shown", { hint: "coach_intro" });
    fireEvent.click(screen.getByRole("button", {name: "Got it"}));
    expect(track).toHaveBeenCalledWith("hint_resolved", { hint: "coach_intro", how: "dismissed" });
  });

  it("offers exactly one named dismiss control", () => {
    // The dimmer duplicates the close button for anyone who can see it, so it
    // stays out of the accessibility tree rather than announcing a second,
    // indistinguishable "Dismiss".
    setup();
    expect(screen.getAllByRole("button", {name: "Dismiss"})).toHaveLength(1);
  });

  it("dismisses on Android back / Escape", () => {
    // A pointer the hardware back button can't clear would trap the user on it.
    const onDismiss = setup();
    expect(dismissTop()).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps the control it points at above the dimmer", () => {
    // The whole design: the anchored control stays lit and tappable, so tapping
    // it is a valid way to answer the pointer. A dimmer at or above the control
    // would swallow that tap. The bubble in turn clears both anchors — the
    // header at z-20 and the feedback pill at z-30.
    const { container } = render(
      <Coachmark hint="coach_intro" title="t" body="b" cta="c" onDismiss={vi.fn()}/>);
    const dimmer = container.querySelector("button[aria-hidden]")!;
    expect(dimmer.className).toContain("z-10");
    expect(screen.getByRole("dialog").className).toContain("z-40");
  });

  it("points its arrow at whichever control it was given", () => {
    // Two anchors, one overlay: the header's Coach pill hangs the bubble from
    // the top, the feedback pill from the bottom. Getting this wrong puts an
    // arrow on empty screen, which reads as a rendering bug.
    const { container: header } = render(
      <Coachmark hint="coach_intro" title="t" body="b" cta="c" onDismiss={vi.fn()}/>);
    expect(header.querySelector(".-top-1\\.5")).not.toBeNull();
    expect(header.querySelector(".-bottom-1\\.5")).toBeNull();

    const { container: feedback } = render(
      <Coachmark hint="feedback_intro" anchor="feedback" title="t" body="b" cta="c" onDismiss={vi.fn()}/>);
    expect(feedback.querySelector(".-bottom-1\\.5")).not.toBeNull();
    expect(feedback.querySelector(".-top-1\\.5")).toBeNull();
  });
});
