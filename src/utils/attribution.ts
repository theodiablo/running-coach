import type { Run } from "../types";

// Garmin's API brand rules: anything derived from Garmin device data says so (docs/integrations-garmin.md).
export const hasGarminData = (runs: readonly Run[] | null | undefined): boolean =>
  (runs || []).some(r => typeof r.device === "string" && r.device.startsWith("Garmin"));
