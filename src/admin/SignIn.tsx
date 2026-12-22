import { useState, type FormEvent } from "react";
import { INPUT_CLS } from "../constants";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Field } from "../components/ui/Field";
import { Notice } from "../components/ui/Notice";
import { supabase } from "./client";

export function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailed(false);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setFailed(true);
  };

  const google = async () => {
    setFailed(false);
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin } });
    if (error) setFailed(true);
  };

  return (
    <Card variant="bordered" padding="lg" className="w-full max-w-sm space-y-4">
      <h1 className="text-lg font-semibold">Running Coach admin</h1>
      <form onSubmit={(e) => { void submit(e); }} className="space-y-3">
        <Field id="admin-email" label="Email">
          <input id="admin-email" type="email" autoComplete="username" required value={email}
            onChange={(e) => setEmail(e.target.value)} className={INPUT_CLS} />
        </Field>
        <Field id="admin-password" label="Password">
          <input id="admin-password" type="password" autoComplete="current-password" required value={password}
            onChange={(e) => setPassword(e.target.value)} className={INPUT_CLS} />
        </Field>
        {failed && <Notice tone="error" live>Sign-in failed. Check the details and try again.</Notice>}
        <Button type="submit" fullWidth disabled={busy}>Sign in</Button>
      </form>
      <Button variant="outline" fullWidth onClick={() => { void google(); }}>Continue with Google</Button>
    </Card>
  );
}
