import { describe, it, expect } from "vitest";
import { scrubEvent, scrubUrl } from "./scrub";

describe("telemetry URL scrubbing", () => {
  it("never sends a watch token", () => {
    expect(scrubUrl("https://run.example/watch/AbC123_-x")).toBe("https://run.example/watch/:token");
    expect(scrubUrl("/watch/AbC123_-x")).toBe("/watch/:token");
  });

  it("never sends an invite token", () => {
    expect(scrubUrl("https://run.example/join/0123456789abcdef0123456789abcdef")).toBe("https://run.example/join/:token");
    expect(scrubUrl("/join/0123456789abcdef0123456789abcdef?x=1")).toBe("/join/:token");
  });

  it.each([
    "https://run.example/c/AbC123_-xAbC123_-xAbC1",
    "/c/AbC123_-xAbC123_-xAbC1?x=1#frag",
    "/c/AbC123_-xAbC123_-xAbC1/",
    "https://run.example/C//AbC123_-xAbC123_-xAbC1",
  ])("never sends a shared card token: %s", url => {
    expect(scrubUrl(url)).not.toMatch(/AbC123/);
    expect(scrubUrl(url)).toMatch(/\/c\/:token/i);
  });

  it.each([
    "/JOIN/0123456789ABCDEF0123456789ABCDEF",
    "/join//0123456789abcdef0123456789abcdef",
    "/join/0123456789abcdef0123456789abcdef/",
    "/join/0123456789abcdef0123456789abcdef?x=1#frag",
    "https://run.example/pr/12/join/0123456789abcdef0123456789abcdef",
  ])("never sends an invite token, whatever the link shape: %s", url => {
    expect(scrubUrl(url)).not.toMatch(/[0-9a-f]{32}/i);
    expect(scrubUrl(url)).toMatch(/\/join\/:token/i);
  });

  it.each([
    "https://run.example/unsubscribe/AbC123_-xAbC123_-xAbC1",
    "/UNSUBSCRIBE//AbC123_-xAbC123_-xAbC1/?x=1#frag",
  ])("never sends a news-email unsubscribe token: %s", url => {
    expect(scrubUrl(url)).not.toMatch(/AbC123/);
    expect(scrubUrl(url)).toMatch(/\/unsubscribe\/:token/i);
  });

  it("drops query strings and fragments, where auth callbacks carry their secrets", () => {
    expect(scrubUrl("https://run.example/?code=abc&state=x")).toBe("https://run.example/");
    expect(scrubUrl("https://run.example/#type=recovery&access_token=a&refresh_token=r")).toBe("https://run.example/");
    expect(scrubUrl("/pr/12/index.html?code=abc")).toBe("/pr/12/index.html");
  });

  it("scrubs every URL-shaped property, including person properties, and nothing else", () => {
    const ev = scrubEvent({
      properties: {
        $current_url: "https://run.example/watch/tok?x=1",
        $pathname: "/watch/tok",
        $referrer: "https://mail.example/?q=secret",
        $initial_current_url: "https://run.example/#access_token=a",
        environment: "production",
      },
      $set_once: { $initial_pathname: "/watch/tok" },
    });
    expect(ev.properties).toEqual({
      $current_url: "https://run.example/watch/:token",
      $pathname: "/watch/:token",
      $referrer: "https://mail.example/",
      $initial_current_url: "https://run.example/",
      environment: "production",
    });
    expect(ev.$set_once).toEqual({ $initial_pathname: "/watch/:token" });
  });

  it("passes a dropped event through", () => {
    expect(scrubEvent(null)).toBeNull();
  });
});
