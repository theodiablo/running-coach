import { useState, type FormEvent } from "react";
import { INPUT_CLS } from "../constants";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Field } from "../components/ui/Field";
import { Notice } from "../components/ui/Notice";
import { call } from "./api";
import { toApiError } from "./useLoad";

const MESSAGE: Record<string, string> = {
  bad_code: "That code was not accepted. Wait for the next one and try again.",
  too_many: "Too many wrong codes. Try again in 15 minutes.",
  network: "The server could not be reached.",
};

// The authenticator step: the admin function checks the code itself, so the account is untouched.
export function Mfa({ onDone, onDenied, onSignOut }: { onDone: () => void; onDenied: () => void; onSignOut: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await call("unlock", { code: code.trim() });
      onDone();
    } catch (err) {
      const c = toApiError(err).code;
      if (c === "forbidden" || c === "signed_out") { onDenied(); return; }
      setError(MESSAGE[c] ?? "Something went wrong. Try again.");
      setCode("");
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
        <Button type="submit" fullWidth disabled={busy || code.trim().length !== 6}>Continue</Button>
      </form>
      {error && <Notice tone="error" live>{error}</Notice>}
      <Button variant="ghost" fullWidth onClick={onSignOut}>Sign out</Button>
    </Card>
  );
}
