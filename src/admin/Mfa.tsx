import { useState, type FormEvent } from "react";
import { INPUT_CLS } from "../constants";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Field } from "../components/ui/Field";
import { Notice } from "../components/ui/Notice";
import { call } from "./api";
import { Captcha } from "./Captcha";
import { toApiError } from "./useLoad";

const MESSAGE: Record<string, string> = {
  bad_code: "That code was not accepted. Wait for the next one and try again.",
  too_many: "Too many attempts. Try again in 15 minutes.",
  captcha_failed: "The security check did not go through. Try again.",
  network: "The server could not be reached.",
};

// The authenticator step: the admin function checks the code and the captcha itself, so the account is untouched
// and the app's own sign-in asks for neither.
export function Mfa({ onDone, onDenied, onSignOut }: { onDone: () => void; onDenied: () => void; onSignOut: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [round, setRound] = useState(0);

  const newCheck = () => { setToken(null); setCheckFailed(false); setRound((n) => n + 1); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await call("unlock", { code: code.trim(), captcha: token });
      onDone();
    } catch (err) {
      const c = toApiError(err).code;
      if (c === "forbidden" || c === "signed_out") { onDenied(); return; }
      setError(MESSAGE[c] ?? "Something went wrong. Try again.");
      setCode("");
      newCheck();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="bordered" padding="lg" className="w-full max-w-sm space-y-4">
      <h1 className="text-lg font-semibold">Authenticator code</h1>
      <p className="text-sm text-fg-muted">Enter the code your authenticator app shows for the admin panel.</p>
      <form onSubmit={(e) => { void submit(e); }} className="space-y-3">
        <Field id="admin-code" label="6-digit code">
          <input id="admin-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus
            value={code} onChange={(e) => setCode(e.target.value)} className={INPUT_CLS} />
        </Field>
        {checkFailed
          ? <Notice tone="error" live>{MESSAGE.captcha_failed}</Notice>
          : <Captcha key={round} onToken={setToken} onError={() => { setToken(null); setCheckFailed(true); }} />}
        {checkFailed && <Button variant="outline" fullWidth onClick={newCheck}>Run the check again</Button>}
        <Button type="submit" fullWidth disabled={busy || !token || code.trim().length !== 6}>Continue</Button>
      </form>
      {error && <Notice tone="error" live>{error}</Notice>}
      <Button variant="ghost" fullWidth onClick={onSignOut}>Sign out</Button>
    </Card>
  );
}
