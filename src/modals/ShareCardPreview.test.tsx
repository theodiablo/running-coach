import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ShareCardPreview } from "./ShareCardPreview";
import type { SettingsState } from "../types";

afterEach(cleanup);

describe("ShareCardPreview", () => {
  it("is one labelled button that opens the builder, without closing the screen under it", () => {
    const onOpen = vi.fn(), onBackdrop = vi.fn();
    render(
      <div onClick={onBackdrop}>
        <ShareCardPreview width={126} onOpen={onOpen} run={{ date: "2026-11-20", km: 5, durationSec: 1800 }} runs={[]} plan={null}
          settings={{} as SettingsState} participations={[]} points={null} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Share this run" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onBackdrop).not.toHaveBeenCalled();
  });
});
