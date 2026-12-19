import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { isNative, nativeBuildLabel } from "../native";
import { getCrashConsent, captureError } from "../telemetry";
// Bound t (not the hook): ErrorBoundary is a class and renders only on crash,
// by which point initI18n has run, so the active language is available.
import { t } from "../i18n";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || "";

// App-wide crash guard: shows a reload fallback and auto-reports on web and native only when
// the crash channel is consented (getCrashConsent(), independent of analytics). Uses the bundled
// captureException (CSP blocks PostHog's remote autocapture); native also hooks window errors in
// componentDidMount. Class component because boundaries have no hooks equivalent.
type ErrorBoundaryProps = { children: ReactNode };
type ErrorBoundaryState = {
  error: Error | null;
  decision: "sent" | null;
  showDetails: boolean;
  copied: boolean;
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  info: ErrorInfo | null;
  kind: string;
  onWindowError?: (e: ErrorEvent) => void;
  onUnhandledRejection?: (e: PromiseRejectionEvent) => void;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    // decision: null = undecided (native prompt showing), "sent" | "declined".
    this.state = { error: null, decision: null, showDetails: false, copied: false };
    this.info = null;
    this.kind = "react";
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error, decision: null };
  }

  override componentDidCatch(_error: Error, info: ErrorInfo) {
    this.info = info;
    this.kind = "react";
    // Auto-report on web and native alike, consent permitting (state.error is
    // already set by getDerivedStateFromError before this runs).
    this.maybeReport();
  }

  override componentDidMount() {
    if (!isNative) return;
    this.onWindowError = (e) => {
      this.info = null;
      this.kind = "window.error";
      this.setState(
        { error: e.error || new Error(e.message || "Unknown error"), decision: null, showDetails: true, copied: false },
        () => this.maybeReport(),
      );
    };
    this.onUnhandledRejection = (e) => {
      this.info = null;
      this.kind = "unhandledrejection";
      const err = e.reason instanceof Error ? e.reason : new Error(String(e.reason));
      this.setState(
        { error: err, decision: null, showDetails: true, copied: false },
        () => this.maybeReport(),
      );
    };
    window.addEventListener("error", this.onWindowError);
    window.addEventListener("unhandledrejection", this.onUnhandledRejection);
  }

  // Send the current crash once, if crash-report consent is granted. Called after
  // state.error is populated (directly in componentDidCatch, via the setState
  // callback in the native window/rejection listeners).
  maybeReport() {
    if (this.state.decision === "sent" || !this.state.error || !getCrashConsent()) return;
    this.report();
    this.setState({ decision: "sent" });
  }

  override componentWillUnmount() {
    if (!isNative) return;
    if (this.onWindowError) window.removeEventListener("error", this.onWindowError);
    if (this.onUnhandledRejection) window.removeEventListener("unhandledrejection", this.onUnhandledRejection);
  }

  traceText() {
    const err = this.state.error;
    if (!err) return "";
    return [
      "Running Coach crash report",
      "Time: " + new Date().toISOString(),
      "Kind: " + this.kind,
      "Native: " + String(isNative),
      // Without this a native trace can't be tied to a released build, so a
      // crash from a stale install is indistinguishable from a regression.
      isNative ? "App: " + (nativeBuildLabel() || "unknown") : "",
      "URL: " + window.location.href,
      "User agent: " + navigator.userAgent,
      "",
      "Error: " + (err.name || "Error") + ": " + (err.message || String(err)),
      "",
      err.stack || "No JS stack available.",
      this.info?.componentStack ? "\nComponent stack:\n" + this.info.componentStack : "",
    ].filter(Boolean).join("\n");
  }

  report() {
    if (!this.state.error) return;
    captureError(this.state.error, {
      kind: this.kind,
      componentStack: this.info?.componentStack,
      trace: this.traceText(),
    });
  }

  toggleDetails = () => this.setState(prev => ({ showDetails: !prev.showDetails }));

  copyTrace = () => {
    const text = this.traceText();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => this.setState({ copied: true }))
        .catch(() => this.setState({ showDetails: true }));
    } else {
      this.setState({ showDetails: true });
    }
  };

  emailTrace = () => {
    if (!SUPPORT_EMAIL) return;
    const subject = encodeURIComponent("Running Coach crash trace");
    const body = encodeURIComponent(this.traceText());
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
  };

  // Full reload — after a render crash the React tree is in an unknown state.
  reload = () => window.location.reload();

  override render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="h-screen bg-page text-fg flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-surface rounded-2xl p-6 text-center space-y-4">
          <div className="flex justify-center">
            <AlertTriangle className="text-accent-fg" size={32} />
          </div>
          <div className="space-y-1">
            <p className="text-base font-semibold">{t("app.crash.title")}</p>
            <p className="text-sm text-fg-muted">
              {t("app.crash.body")}
            </p>
          </div>

          <div className="space-y-2 text-left">
            <button onClick={this.toggleDetails}
              className="w-full py-2 rounded-xl text-xs font-semibold bg-raised hover:bg-raised-hover text-fg-soft transition-colors">
              {this.state.showDetails ? t("app.crash.hideTrace") : t("app.crash.showTrace")}
            </button>
            {this.state.showDetails && (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 border border-line p-3 text-2xs text-fg-subtle text-left">
                {this.traceText()}
              </pre>
            )}
            <div className={"grid gap-2 " + (SUPPORT_EMAIL ? "grid-cols-2" : "grid-cols-1")}>
              <button onClick={this.copyTrace}
                className="py-2 rounded-xl text-xs font-semibold bg-raised hover:bg-raised-hover text-fg-soft transition-colors">
                {this.state.copied ? t("app.crash.copied") : t("app.crash.copyTrace")}
              </button>
              {SUPPORT_EMAIL ? (
                <button onClick={this.emailTrace}
                  className="py-2 rounded-xl text-xs font-semibold bg-raised hover:bg-raised-hover text-fg-soft transition-colors">
                  {t("app.crash.emailTrace")}
                </button>
              ) : null}
            </div>
          </div>

          {this.state.decision === "sent" && (
            <p className="text-xs text-ok-bright">{t("app.crash.sent")}</p>
          )}
          <button onClick={this.reload}
            className="w-full py-2.5 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-strong text-fg transition-colors">
            {t("app.crash.reload")}
          </button>
        </div>
      </div>
    );
  }
}
