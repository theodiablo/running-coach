import { useEffect, useState, type FormEvent } from "react";
import { INPUT_CLS } from "../constants";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Field } from "../components/ui/Field";
import { Notice } from "../components/ui/Notice";
import { supabase } from "./client";

type Setup = { factorId: string; qr: string; secret: string };
type Mode = { kind: "loading" } | { kind: "challenge"; factorId: string } | { kind: "enroll"; setup: Setup | null };

// The authenticator step: a code from the enrolled app, or first-time enrolment.
export function Mfa({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  const [mode, setMode] = useState<Mode>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void supabase.auth.mfa.listFactors().then(({ data, error: err }) => {
      if (!live) return;
      const factor = data?.totp.find((f) => f.status === "verified");
      if (err) setError(err.message);
      setMode(factor ? { kind: "challenge", factorId: factor.id } : { kind: "enroll", setup: null });
    });
    return () => { live = false; };
  }, []);

  const startEnroll = async () => {
    setBusy(true);
    setError(null);
    // A half-finished enrolment would block a new one under the same name.
    const { data: factors } = await supabase.auth.mfa.listFactors();
    for (const f of factors?.all ?? []) {
      if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error: err } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Admin panel" });
    setBusy(false);
    if (err || !data) { setError(err?.message ?? "Could not start the setup."); return; }
    setMode({ kind: "enroll", setup: { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret } });
  };

  const factorId = mode.kind === "challenge" ? mode.factorId : mode.kind === "enroll" ? mode.setup?.factorId : undefined;

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    setBusy(false);
    if (err) { setError("That code was not accepted."); setCode(""); return; }
    onDone();
  };

  return (
    <Card variant="bordered" padding="lg" className="w-full max-w-sm space-y-4">
      <h1 className="text-lg font-semibold">Authenticator code</h1>
      {mode.kind === "enroll" && !mode.setup && (
        <>
          <p className="text-sm text-fg-muted">
            This account has no authenticator yet. Set one up to open the panel. The app keeps working without it.
          </p>
          <Button fullWidth disabled={busy} onClick={() => { void startEnroll(); }}>Set up authenticator</Button>
        </>
      )}
      {mode.kind === "enroll" && mode.setup && (
        <div className="space-y-2">
          <p className="text-sm text-fg-muted">Scan this with your authenticator app, then enter the code it shows.</p>
          <img src={mode.setup.qr} alt="Authenticator setup code" className="w-48 h-48 mx-auto bg-fg rounded-xl p-2" />
          <p className="text-2xs text-fg-faint break-all text-center">{mode.setup.secret}</p>
        </div>
      )}
      {factorId && (
        <form onSubmit={(e) => { void verify(e); }} className="space-y-3">
          <Field id="admin-code" label="6-digit code">
            <input id="admin-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
              value={code} onChange={(e) => setCode(e.target.value)} className={INPUT_CLS} />
          </Field>
          <Button type="submit" fullWidth disabled={busy || code.trim().length !== 6}>Continue</Button>
        </form>
      )}
      {error && <Notice tone="error" live>{error}</Notice>}
      <Button variant="ghost" fullWidth onClick={onSignOut}>Sign out</Button>
    </Card>
  );
}
