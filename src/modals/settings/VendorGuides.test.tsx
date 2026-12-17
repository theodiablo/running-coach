import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../i18n";
import { VendorGuides } from "./VendorGuides";

describe("VendorGuides", () => {
  it("explains Garmin while it has no connection", () => {
    render(<VendorGuides garminConnects={false}/>);
    expect(screen.getByText("Garmin")).toBeTruthy();
    expect(screen.getByText("Strava, Zepp, Garmin & other apps")).toBeTruthy();
    expect(screen.getByText("Strava")).toBeTruthy();
  });

  it("drops the Garmin guide once Garmin connects for real", () => {
    render(<VendorGuides garminConnects/>);
    expect(screen.queryByText("Garmin")).toBeNull();
    expect(screen.getByText("Strava, Zepp & other apps")).toBeTruthy();
    expect(screen.getByText("Strava")).toBeTruthy();
  });
});
