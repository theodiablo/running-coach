// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";

let uid: string | null = "u1";
vi.mock("../db", () => ({ currentUserId: () => uid }));
vi.mock("./registry", () => ({ importProviders: [] }));

import { cachedCloudStatus, setCloudStatus, refreshCloudStatus, clearCloudStatus } from "./cloudStatus";
import type { ImportProvider } from "./types";

const provider = (isConnected: () => Promise<boolean>): ImportProvider =>
  ({ id: "polar", label: "Polar", kind: "cloud", platform: "both", isAvailable: () => true, isConnected });

beforeEach(() => { uid = "u1"; clearCloudStatus(); });

describe("cloudStatus", () => {
  it("is unknown until answered, then remembers the answer", async () => {
    expect(cachedCloudStatus("polar")).toBeNull();
    await refreshCloudStatus(provider(async () => true));
    expect(cachedCloudStatus("polar")).toBe(true);
  });

  it("never shows one account's status to another", () => {
    setCloudStatus("polar", true);
    uid = "u2";
    expect(cachedCloudStatus("polar")).toBeNull();
    uid = null;
    expect(cachedCloudStatus("polar")).toBeNull();
  });

  it("survives a reload, and sign-out drops it", () => {
    setCloudStatus("polar", true);
    expect(JSON.parse(localStorage.getItem("rc_cloud_status")!).status.polar).toBe(true);
    clearCloudStatus();
    expect(cachedCloudStatus("polar")).toBeNull();
    expect(localStorage.getItem("rc_cloud_status")).toBeNull();
  });

  it("shares one request between the prefetch and the row", async () => {
    const isConnected = vi.fn(async () => false);
    const p = provider(isConnected);
    await Promise.all([refreshCloudStatus(p), refreshCloudStatus(p)]);
    expect(isConnected).toHaveBeenCalledTimes(1);
    expect(cachedCloudStatus("polar")).toBe(false);
  });
});
