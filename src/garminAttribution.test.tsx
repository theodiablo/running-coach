import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { RunRow } from "./components/RunRow";
import { CoachChat } from "./modals/CoachChat";
import type { Plan, Run } from "./types";

vi.mock("./coach", () => ({
  coachPing: () => Promise.resolve(),
  coachUsage: () => Promise.resolve(null),
  CoachServerError: class extends Error {},
}));

Element.prototype.scrollIntoView = () => {};
afterEach(cleanup);

// Garmin's brand guidelines make this attribution a licence condition (docs/integrations-garmin.md).
describe("Garmin attribution", () => {
  const run = { id: "r1", date: "2026-12-01", type: "EASY", km: 8, durationSec: 2700 } as Run;

  it("names the device on a run row", () => {
    render(<RunRow run={{ ...run, device: "Garmin Forerunner 965" }}/>);
    expect(screen.getByText("Garmin Forerunner 965")).toBeInTheDocument();
  });

  it("shows no device line for a run without one", () => {
    render(<RunRow run={run}/>);
    expect(screen.queryByText(/Garmin/)).toBeNull();
  });

  const plan = { weeks: [] } as unknown as Plan;
  const chat = (garminData: boolean) => render(
    <CoachChat plan={plan} garminData={garminData} onApplyPlan={() => {}} appendUserContext={() => true}
      showToast={() => {}} onFeedback={() => {}} onClose={() => {}} onNavigate={() => {}} onSuspend={() => {}}/>,
  );

  it("says the coach draws on Garmin data only when a Garmin run is logged", () => {
    chat(true);
    expect(screen.getByText(/data from your Garmin device/)).toBeInTheDocument();
    cleanup();
    chat(false);
    expect(screen.queryByText(/data from your Garmin device/)).toBeNull();
  });
});
