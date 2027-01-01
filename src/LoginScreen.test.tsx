import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const { signUp, signInWithPassword, signInWithOAuth, resetPasswordForEmail, nativeAppleSignIn, browserOpen, browserListeners, track, env } = vi.hoisted(() => ({
  env: { isNative: false, isAndroid: false },
  browserOpen: vi.fn(),
  browserListeners: new Map<string, () => void>(),
  track: vi.fn(),
  nativeAppleSignIn: vi.fn(),
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signInWithOAuth: vi.fn(),
  resetPasswordForEmail: vi.fn(),
}));
vi.mock("./supabase", () => ({
  supabase: { auth: { signUp, signInWithPassword, signInWithOAuth, resetPasswordForEmail } },
  authRedirectTo: () => "http://localhost/",
}));
vi.mock("./native", () => ({ get isNative() { return env.isNative; }, get isAndroid() { return env.isAndroid; } }));
vi.mock("@capacitor/browser", () => ({
  Browser: {
    open: browserOpen,
    addListener: vi.fn(async (event: string, cb: () => void) => {
      browserListeners.set(event, cb);
      return { remove: vi.fn(async () => { browserListeners.delete(event); }) };
    }),
  },
}));
vi.mock("./telemetry", () => ({ track }));
vi.mock("./auth/appleSignIn", () => ({ nativeAppleSignIn }));

import LoginScreen from "./LoginScreen";
import { settleOAuth } from "./auth/authTelemetry";

const submitButton = () => document.querySelector("form button[type=submit]") as HTMLButtonElement;
const STRONG = "Correct9Horse";

const type = (email = "runner@example.com", password = STRONG) => {
  fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: email } });
  fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: password } });
};
const invalidCredentials = () => ({
  error: Object.assign(new Error("Invalid login credentials"), { code: "invalid_credentials", status: 400 }),
});

beforeEach(() => {
  vi.clearAllMocks();
  browserListeners.clear();
  env.isNative = false;
  env.isAndroid = false;
  signUp.mockResolvedValue({ error: null });
  signInWithPassword.mockResolvedValue({ error: null });
  resetPasswordForEmail.mockResolvedValue({ error: null });
  nativeAppleSignIn.mockResolvedValue(null);
});

describe("LoginScreen — one form", () => {
  it("tries to sign in first, so a returning user never picks a branch", async () => {
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());

    expect(signInWithPassword).toHaveBeenCalledWith({ email: "runner@example.com", password: STRONG });
    expect(signUp).not.toHaveBeenCalled();
    // Nothing to choose before submitting: the old tab bar is gone.
    expect(screen.queryByRole("button", { name: "Sign up" })).not.toBeInTheDocument();
  });

  it("offers both ways out when the credentials don't match, without guessing which", async () => {
    // GoTrue answers the same for "no account" and "wrong password" on purpose,
    // so the screen asks the one party who knows.
    signInWithPassword.mockResolvedValue(invalidCredentials());
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());

    await screen.findByText(/don't match an account/);
    expect(screen.getByRole("button", { name: "Create an account with this email" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send me a reset link" })).toBeInTheDocument();
    // Never the raw server string, and never a claim about which half was wrong.
    expect(screen.queryByText(/Invalid login credentials/)).not.toBeInTheDocument();
  });

  it("creates the account from the fork with the credentials already typed", async () => {
    signInWithPassword.mockResolvedValue(invalidCredentials());
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());

    fireEvent.click(await screen.findByRole("button", { name: "Create an account with this email" }));

    await screen.findByText("Check your inbox");
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ email: "runner@example.com", password: STRONG }));
  });

  it("holds a weak password back from sign-up rather than letting the server reject it", async () => {
    signInWithPassword.mockResolvedValue(invalidCredentials());
    render(<LoginScreen />);
    type("runner@example.com", "hunter2");
    fireEvent.click(submitButton());

    fireEvent.click(await screen.findByRole("button", { name: "Create an account with this email" }));

    expect(signUp).not.toHaveBeenCalled();
    expect(screen.getAllByText(/At least 12 characters/).length).toBeGreaterThan(0);
  });

  it("drops the fork as soon as the pair it was about changes", async () => {
    signInWithPassword.mockResolvedValue(invalidCredentials());
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());
    await screen.findByText(/don't match an account/);

    fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: "AnotherOne99" } });

    expect(screen.queryByText(/don't match an account/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Forgot your password/ })).toBeInTheDocument();
  });

  it("offers a way in when sign-up hits an address that already has an account", async () => {
    signUp.mockResolvedValue({
      error: Object.assign(new Error("User already registered"), { code: "email_exists", status: 422 }),
    });
    render(<LoginScreen intent="signup" />);
    type();
    fireEvent.click(submitButton());

    fireEvent.click(await screen.findByRole("button", { name: "Sign in instead" }));

    expect(signInWithPassword).toHaveBeenCalledWith({ email: "runner@example.com", password: STRONG });
  });

  it("never says 'check your inbox' for the decoy GoTrue returns on a repeated sign-up", async () => {
    // A forgotten password on an existing account: sign-in fails, the fork's
    // "create" hits the existing address, and GoTrue answers 200 with a user
    // that has no identities — and sends no email.
    signInWithPassword.mockResolvedValue(invalidCredentials());
    signUp.mockResolvedValue({ data: { user: { id: "decoy", identities: [] }, session: null }, error: null });
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());

    fireEvent.click(await screen.findByRole("button", { name: "Create an account with this email" }));

    await screen.findByText("That address already has an account.");
    expect(screen.queryByText("Check your inbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send me a reset link" })).toBeInTheDocument();
  });
});

describe("LoginScreen — password reset", () => {
  it("never claims an email was sent to an address the server won't confirm exists", async () => {
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: /Forgot your password/ }));
    fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: "runner@example.com" } });
    fireEvent.click(submitButton());

    await screen.findByText("Check your inbox");
    expect(resetPasswordForEmail).toHaveBeenCalledWith("runner@example.com", { redirectTo: "http://localhost/" });
    expect(screen.getByText(/If an account uses runner@example\.com/)).toBeInTheDocument();
    // Same anti-retry rule as sign-up: the mailer is capped, so leave nothing
    // to press again.
    expect(screen.queryByRole("button", { name: "Send reset link" })).not.toBeInTheDocument();
  });

  it("says an email is on its way instead of the raw cooldown string", async () => {
    resetPasswordForEmail.mockResolvedValue({
      error: Object.assign(new Error("For security purposes, you can only request this after 52 seconds."), {
        code: "over_email_send_rate_limit",
        status: 429,
      }),
    });
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: /Forgot your password/ }));
    fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: "runner@example.com" } });
    fireEvent.click(submitButton());

    const note = await screen.findByText(/We just sent you an email/);
    expect(note.parentElement).toHaveClass("text-warn-fg");
    expect(screen.getByText(/52s/)).toBeInTheDocument();
  });

  it("opens on the reset form when the link that brought the user here was dead", () => {
    render(<LoginScreen resetLinkFailed />);

    expect(screen.getByText(/expired or has already been used/)).toBeInTheDocument();
    expect(submitButton()).toHaveTextContent("Send reset link");
  });

  it("surfaces a dead link that is judged dead after the screen is already up", () => {
    // The native shell's order of events: LoginScreen is mounted, then the deep
    // link is redeemed and refused.
    const { rerender } = render(<LoginScreen />);
    expect(screen.queryByText(/expired or has already been used/)).not.toBeInTheDocument();

    rerender(<LoginScreen resetLinkFailed />);

    expect(screen.getByText(/expired or has already been used/)).toBeInTheDocument();
    expect(submitButton()).toHaveTextContent("Send reset link");
  });
});

describe("LoginScreen — sign-up", () => {
  const signUpAndSubmit = (email = "runner@example.com") => {
    type(email);
    fireEvent.click(submitButton());
  };

  it("replaces the form with where the link went, leaving nothing to press again", async () => {
    // The regression: a one-line "check your email" note under a live Create
    // account button. One user pressed it six more times and collected a 429
    // each time, ending on "email rate limit exceeded".
    render(<LoginScreen intent="signup" />);
    signUpAndSubmit();

    await screen.findByText("Check your inbox");
    expect(screen.getByText(/runner@example\.com/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
  });

  it("offers a way back to fix a typo'd address", async () => {
    render(<LoginScreen intent="signup" />);
    signUpAndSubmit("typo@exmaple.com");
    await screen.findByText("Check your inbox");

    fireEvent.click(screen.getByRole("button", { name: "Use a different address" }));

    expect(screen.queryByText("Check your inbox")).not.toBeInTheDocument();
    // The address is still in the field, so it can be corrected rather than retyped.
    expect(screen.getByPlaceholderText("you@example.com")).toHaveValue("typo@exmaple.com");
  });

  it("says an email is already on its way instead of the raw cooldown string", async () => {
    signUp.mockResolvedValue({
      error: Object.assign(new Error("For security purposes, you can only request this after 52 seconds."), {
        code: "over_email_send_rate_limit",
        status: 429,
      }),
    });

    render(<LoginScreen intent="signup" />);
    signUpAndSubmit();

    await screen.findByText(/We just sent you an email/);
    expect(screen.getByText(/52s/)).toBeInTheDocument();
    expect(screen.queryByText(/For security purposes/)).not.toBeInTheDocument();
    // Still on the form: the send failed, so there is nothing to wait for.
    expect(screen.getByRole("button", { name: "Create account" })).toBeInTheDocument();
  });

  it("styles a cooldown as a wait, not as a failure", async () => {
    // "We just sent you an email" printed in error red reads as "it went
    // wrong", which sends the user straight back to the button.
    signUp.mockResolvedValue({
      error: Object.assign(new Error("For security purposes, you can only request this after 9 seconds."), {
        code: "over_email_send_rate_limit",
        status: 429,
      }),
    });

    render(<LoginScreen intent="signup" />);
    signUpAndSubmit();

    const note = await screen.findByText(/We just sent you an email/);
    expect(note.parentElement).toHaveClass("text-warn-fg");
    expect(note.parentElement).not.toHaveClass("text-danger-fg");
    expect(screen.getByRole("status")).toContainElement(note);
  });

  it("still styles a real failure as one", async () => {
    signUp.mockResolvedValue({
      error: Object.assign(new Error("Error sending confirmation email"), {
        code: "unexpected_failure",
        status: 500,
      }),
    });

    render(<LoginScreen intent="signup" />);
    signUpAndSubmit();

    expect((await screen.findByText(/couldn't send that email/)).parentElement).toHaveClass("text-danger-fg");
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't send that email/);
  });

  it("keeps the server's own message when nothing maps", async () => {
    signUp.mockResolvedValue({
      error: Object.assign(new Error("Signups not allowed for this instance"), {
        code: "signup_disabled",
        status: 422,
      }),
    });

    render(<LoginScreen intent="signup" />);
    signUpAndSubmit();

    await screen.findByText("Signups not allowed for this instance");
  });

  it("does not claim an email was sent when the failure is a sign-in limiter", async () => {
    signInWithPassword.mockResolvedValue({
      error: Object.assign(new Error("Request rate limit reached"), {
        code: "over_request_rate_limit",
        status: 429,
      }),
    });

    render(<LoginScreen />);
    type("runner@example.com", "hunter2");
    fireEvent.click(submitButton());

    await screen.findByText("Too many attempts just now. Wait a moment and try again.");
  });
});

describe("LoginScreen — social sign-in", () => {
  it.each([["Google", "google"], ["Apple", "apple"]])("%s goes through the shared OAuth redirect", async (label, provider) => {
    signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null });
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: `Continue with ${label}` }));
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalledWith({
      provider,
      options: { redirectTo: "http://localhost/", skipBrowserRedirect: false },
    }));
  });
});

describe("LoginScreen — sign-in telemetry", () => {
  it("records a failed password sign-in by code only", async () => {
    signInWithPassword.mockResolvedValue(invalidCredentials());
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());
    await vi.waitFor(() => expect(track).toHaveBeenCalledWith("auth_failed", { method: "password", stage: "request", code: "invalid_credentials" }));
    expect(track).toHaveBeenCalledWith("auth_started", { method: "password" });
    expect(JSON.stringify(track.mock.calls)).not.toContain("runner@example.com");
  });

  it("on iOS, records a Google sheet the user closed without coming back", async () => {
    env.isNative = true;
    signInWithOAuth.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize?provider=google" }, error: null });
    browserOpen.mockResolvedValue(undefined);
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await vi.waitFor(() => expect(browserOpen).toHaveBeenCalled());
    browserListeners.get("browserFinished")?.();
    expect(track).toHaveBeenCalledWith("auth_cancelled", expect.objectContaining({ method: "google", loaded: false }));
    expect(browserListeners.size).toBe(0);
  });

  it("on iOS, a browser that won't open is a failure, not a pending sign-in", async () => {
    env.isNative = true;
    signInWithOAuth.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize?provider=google" }, error: null });
    browserOpen.mockRejectedValue(Object.assign(new Error("Unable to display URL"), { code: "UNAVAILABLE" }));
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await vi.waitFor(() => expect(track).toHaveBeenCalledWith("auth_failed", { method: "google", stage: "browser", code: "unknown" }));
    expect(browserListeners.size).toBe(0);
    expect(settleOAuth()).toBe("deeplink");
  });

  it("on Android, credits the callback to the provider tapped", async () => {
    env.isNative = true;
    env.isAndroid = true;
    signInWithOAuth.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize?provider=google" }, error: null });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    try {
      render(<LoginScreen />);
      fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
      await vi.waitFor(() => expect(assign).toHaveBeenCalled());
      expect(settleOAuth()).toBe("google");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["signed-in", "auth_completed"],
    ["cancelled", "auth_cancelled"],
  ])("counts the native Apple sheet once when it answers %s", async (outcome, event) => {
    nativeAppleSignIn.mockResolvedValue(outcome);
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Apple" }));
    await vi.waitFor(() => expect(track).toHaveBeenCalledWith(event, { method: "apple_native" }));
    expect(track.mock.calls.filter(([e]) => e === "auth_started")).toEqual([["auth_started", { method: "apple_native" }]]);
  });

  it("counts a device that can't show the Apple sheet as the browser flow only", async () => {
    nativeAppleSignIn.mockResolvedValue(null);
    signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null });
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Apple" }));
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
    expect(track.mock.calls.filter(([e]) => e === "auth_started")).toEqual([["auth_started", { method: "apple" }]]);
  });

  it("records a sign-up whose address already has an account as email_exists", async () => {
    signUp.mockResolvedValue({ data: { user: { identities: [] } }, error: null });
    render(<LoginScreen intent="signup" />);
    type();
    fireEvent.click(submitButton());
    await vi.waitFor(() => expect(track).toHaveBeenCalledWith("auth_failed", { method: "signup", stage: "request", code: "email_exists" }));
  });
});

describe("LoginScreen — Apple's native sheet", () => {
  const apple = () => screen.getByRole("button", { name: "Continue with Apple" });

  it("says nothing and frees the form when the sheet is dismissed", async () => {
    nativeAppleSignIn.mockResolvedValue("cancelled");
    render(<LoginScreen />);
    fireEvent.click(apple());
    await vi.waitFor(() => expect(apple()).not.toBeDisabled());
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(document.querySelector(".text-danger-fg")).toBeNull();
  });

  it("shows a real failure and frees the form", async () => {
    nativeAppleSignIn.mockRejectedValue(new Error("Apple is unavailable"));
    render(<LoginScreen />);
    fireEvent.click(apple());
    expect(await screen.findByText("Apple is unavailable")).toBeInTheDocument();
    expect(apple()).not.toBeDisabled();
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });

  it("on iOS, falls back to the in-app browser when the sheet can't sign in", async () => {
    env.isNative = true;
    signInWithOAuth.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize?provider=apple" }, error: null });
    browserOpen.mockResolvedValue(undefined);
    render(<LoginScreen />);
    fireEvent.click(apple());
    await vi.waitFor(() => expect(browserOpen).toHaveBeenCalledWith({ url: "https://example.supabase.co/auth/v1/authorize?provider=apple" }));
    await vi.waitFor(() => expect(apple()).not.toBeDisabled());
  });

  it("on iOS, shows a browser that can't open rather than throwing it", async () => {
    env.isNative = true;
    signInWithOAuth.mockResolvedValue({ data: { url: "https://example.supabase.co/auth/v1/authorize?provider=apple" }, error: null });
    browserOpen.mockRejectedValue(new Error("Unable to display URL"));
    render(<LoginScreen />);
    fireEvent.click(apple());
    expect(await screen.findByText("Unable to display URL")).toBeInTheDocument();
    expect(apple()).not.toBeDisabled();
  });

  it("leaves a native sign-in to the auth listener, without the browser flow", async () => {
    nativeAppleSignIn.mockResolvedValue("signed-in");
    render(<LoginScreen />);
    fireEvent.click(apple());
    await vi.waitFor(() => expect(apple()).not.toBeDisabled());
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
});

// docs/captcha.md: each email request must be able to carry a token, or turning the switch on locks that door.
describe("LoginScreen — captcha", () => {
  const refused = { data: {}, error: Object.assign(new Error("captcha protection"), { code: "captcha_failed", status: 400 }) };
  const pass = async () => {
    const frame = await screen.findByTitle<HTMLIFrameElement>("Security check");
    const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
    fireEvent.load(frame);
    const port = (post.mock.calls[0] as unknown as [unknown, string, MessagePort[]])[2][0]!;
    port.postMessage({ type: "token", token: "tok" });
    await vi.waitFor(() => expect(screen.queryByTitle("Security check")).toBeNull());
    port.close();
  };

  it("signs in with the token", async () => {
    signInWithPassword.mockResolvedValueOnce(refused);
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());
    await pass();
    expect(signInWithPassword).toHaveBeenLastCalledWith({ email: "runner@example.com", password: STRONG, options: { captchaToken: "tok" } });
  });

  it("signs up with the token", async () => {
    signUp.mockResolvedValueOnce(refused);
    render(<LoginScreen intent="signup" />);
    type();
    fireEvent.click(submitButton());
    await pass();
    expect(signUp).toHaveBeenLastCalledWith(expect.objectContaining({ options: { emailRedirectTo: "http://localhost/", captchaToken: "tok" } }));
    expect(await screen.findByText("Check your inbox")).toBeInTheDocument();
  });

  it("asks for a reset link with the token", async () => {
    resetPasswordForEmail.mockResolvedValueOnce(refused);
    render(<LoginScreen resetLinkFailed />);
    fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: "runner@example.com" } });
    fireEvent.click(submitButton());
    await pass();
    expect(resetPasswordForEmail).toHaveBeenLastCalledWith("runner@example.com", { redirectTo: "http://localhost/", captchaToken: "tok" });
  });

  it("holds the form while the check runs, and gives it back without a message on Cancel", async () => {
    signInWithPassword.mockResolvedValueOnce(refused);
    render(<LoginScreen />);
    type();
    fireEvent.click(submitButton());
    await screen.findByTitle("Security check");
    const email = screen.getByPlaceholderText<HTMLInputElement>("you@example.com");
    const forgot = screen.getByRole("button", { name: "Forgot your password?" });
    expect(email.readOnly).toBe(true);
    expect(forgot).toBeDisabled();
    fireEvent.click(screen.getByText("Cancel"));
    await vi.waitFor(() => expect(forgot).toBeEnabled());
    expect(email).toMatchObject({ readOnly: false, value: "runner@example.com" });
    expect(screen.queryByText(/security check/i)).toBeNull();
    expect(signInWithPassword).toHaveBeenCalledTimes(1);
  });
});
