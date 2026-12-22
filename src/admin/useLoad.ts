import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, call } from "./api";

// Views report a failed call here; the shell sends an expired code back to the authenticator screen.
export const AuthFailure = createContext<(err: ApiError) => void>(() => {});

const AUTH_CODES = new Set(["signed_out", "forbidden", "code_required", "code_stale"]);
export const isAuthError = (err: ApiError): boolean => AUTH_CODES.has(err.code);

export const toApiError = (err: unknown): ApiError =>
  err instanceof ApiError ? err : new ApiError("unknown", err instanceof Error ? err.message : String(err));

type Loaded<T> = { key: string; data?: T; error?: ApiError };

export function useLoad<T>(action: string, params: Record<string, unknown> = {}) {
  const fail = useContext(AuthFailure);
  const [nonce, setNonce] = useState(0);
  const key = JSON.stringify([action, params, nonce]);
  const [res, setRes] = useState<Loaded<T> | null>(null);

  useEffect(() => {
    let live = true;
    const [a, p] = JSON.parse(key) as [string, Record<string, unknown>];
    call<T>(a, p).then(
      (data) => { if (live) setRes({ key, data }); },
      (err: unknown) => {
        const e = toApiError(err);
        if (isAuthError(e)) fail(e);
        if (live) setRes({ key, error: e });
      },
    );
    return () => { live = false; };
  }, [key, fail]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = res?.key === key ? res : null;
  // The last good answer stays on screen while the next one loads.
  return { data: current?.data ?? res?.data, error: current?.error, loading: current === null, reload };
}

// Runs one write and reports how it went; auth failures go to the shell.
export function useAction() {
  const fail = useContext(AuthFailure);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      const e = toApiError(err);
      if (isAuthError(e)) fail(e);
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [fail]);
  return { busy, error, run, clearError: useCallback(() => setError(null), []) };
}
