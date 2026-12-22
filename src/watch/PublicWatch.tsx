// The public /watch/:token page: the one surface strangers see, rendering without an
// account. A standalone leaf: never imports src/supabase.ts, reads auth or touches the
// store; the share token IS the authorization (src/live/shareLink.ts). main.tsx branches
// here BEFORE <App/> mounts. Reveals nothing about the runner (no name, avatar, user id).

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Flag, Loader, Radio } from "lucide-react";
import { BrandLogo } from "../components/BrandLogo";
import { LiveWatchDot, LiveWatchView, type LiveWatchStatus } from "../components/LiveWatchView";
import { fetchLiveWatch, type PublicLiveRun } from "../live/shareLink";
import { AboutSheet, AppFeatures, EndedCard, LivePromo, PinnedPromo, SiteLink, StoreButtons } from "./AppPromo";
import { siteLink, visitorPlatform } from "./storeLinks";
import { fmt } from "../utils/format";
import { useCheers } from "../live/cheers";
import { CheerButton } from "./CheerButton";
import { FollowControl } from "./Follow";
import MultiWatch from "./MultiWatch";
import { useEscapeDismiss, useUnlistedPage } from "./unlisted";
import { Button } from "../components/ui/Button";
import { Eyebrow } from "../components/ui/Eyebrow";

// Matches the publisher's cadence: reading faster than the phone writes can
// only return what we already have.
const LIVE_POLL_MS = 30000;
// Nothing live yet — a link shared before the run starts is a NORMAL state, not
// an error, so keep checking, just rarely enough to be free.
const IDLE_POLL_MS = 60000;

// Polling, not Realtime, and that is not a compromise: an anonymous viewer has
// no Realtime subscription to make (the table has no anon-readable policy at
// all, by design), and at the publisher's 30s write cadence a 30s read loses
// nothing.
function useWatchedRun(token: string) {
  const [run, setRun] = useState<PublicLiveRun | null>(null);
  // Distinct from `run === null`: before the first answer we must not claim
  // there is nothing to see.
  const [settled, setSettled] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const aliveRef = useRef(true);
  // The last snapshot with an explicit "ended" status (the Stop write, carrying the whole
  // trace). When the row is then swept, keep showing it instead of "nothing live". Latched
  // ONLY on a seen "ended", never a live->gone transition, so revoking mid-run goes dark.
  const endedRef = useRef<PublicLiveRun | null>(null);

  // Returns how long to wait before the next read — or null to stop reading
  // for good, so the caller's loop doesn't have to re-derive either from state
  // it may not have re-rendered with yet.
  const load = useCallback(async (): Promise<number | null> => {
    const res = await fetchLiveWatch(token);
    if (!aliveRef.current) return LIVE_POLL_MS;
    setSettled(true);
    if (res.kind === "error") {
      // Keep whatever is already on screen. A dropped connection must never
      // render as a finished run — that would be the one lie this page can tell.
      setUnreachable(true);
      return res.retryAfterMs ?? LIVE_POLL_MS;
    }
    setUnreachable(false);
    if (res.kind === "live") {
      // A live status clears the latch: a run recovered after the app was
      // killed republishes under the same token, and must take the page back.
      endedRef.current = res.run.status === "ended" ? res.run : null;
      setRun(res.run);
      return LIVE_POLL_MS;
    }
    if (endedRef.current) {
      // Row gone after we saw it end: hold the finished run on screen, but keep polling at the
      // idle cadence. The link is the RUNNER's, so it lights up again next run, and a page left
      // open must not sit on a finished run forever.
      setRun(endedRef.current);
      return IDLE_POLL_MS;
    }
    setRun(null);
    return IDLE_POLL_MS;
  }, [token]);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // A self-scheduling chain rather than setInterval: the delay changes with
  // what came back (live / idle / rate-limited), and a slow response must not
  // let a second read stack up behind the first. Paused entirely while the tab
  // is hidden — the visibility handler catches up on return.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    // Latched only if a load says to stop for good (none does today: the address is durable,
    // see load()). The one way to end the chain, and it survives visibility flips, which
    // would otherwise restart it.
    let done = false;
    const tick = async () => {
      if (stopped || done || document.visibilityState !== "visible") return;
      const wait = await load();
      if (stopped) return;
      if (wait == null) { done = true; return; }
      timer = setTimeout(() => void tick(), wait);
    };
    const onVis = () => {
      if (document.visibilityState !== "visible") {
        if (timer) clearTimeout(timer);
        timer = null;
        return;
      }
      if (!timer) void tick();
    };
    void tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  return { run, settled, unreachable, refresh: load };
}

// One lazy chunk for both public pages: `/watch/<token>` is one runner, and
// `/watch/` (token null) is everyone this browser follows.
export default function PublicWatch({ token }: { token: string | null }) {
  return token ? <OneRunnerWatch token={token} /> : <MultiWatch />;
}

// The finished run in one line: what was covered and how fast. Nothing else is known about it.
function EndedRecap({ stats, cheer }: { stats: PublicLiveRun["stats"]; cheer?: ReactNode }) {
  const { t } = useTranslation();
  const km = stats.km ?? 0;
  if (km <= 0) return cheer ? <div className="pt-0.5">{cheer}</div> : null;
  const sec = stats.durationSec ?? 0;
  return (
    <div className="px-1 pt-0.5 text-center">
      <p className="text-3xl font-extrabold leading-tight tabular-nums">
        {t("liveShare.public.recap.headline", { distance: `${km.toFixed(km < 10 ? 2 : 1)} km`, time: fmt.dur(sec) === "--" ? "0:00" : fmt.dur(sec) })}
      </p>
      {stats.avgPace != null && stats.avgPace > 0 && (
        <p className="mt-0.5 text-sm text-fg-muted">
          {t("liveShare.public.recap.pace", { pace: `${fmt.pace(Math.round(stats.avgPace))} /km` })}
        </p>
      )}
      {cheer && <div className="mt-2">{cheer}</div>}
    </div>
  );
}

function OneRunnerWatch({ token }: { token: string }) {
  const { t } = useTranslation();
  const { run, settled, unreachable, refresh } = useWatchedRun(token);
  const [status, setStatus] = useState<LiveWatchStatus | null>(null);
  const onStatus = useCallback((s: LiveWatchStatus) => setStatus(s), []);
  const [about, setAbout] = useState(false);
  const platform = useMemo(() => visitorPlatform(navigator.userAgent, navigator.maxTouchPoints), []);
  useUnlistedPage(t("liveShare.public.docTitle"));
  useEscapeDismiss();

  const ended = run?.status === "ended";
  const cheers = useCheers();
  // Only a broadcast that says it shows cheers afterwards (an older app never does) gets the button.
  const cheerButton = run?.accepts_cheers === true ? <CheerButton token={token} cheers={cheers} compact={ended} finish={ended} /> : undefined;
  const getApp = (
    // oxlint-disable-next-line local/no-raw-button -- watch page header pill
    <button onClick={() => setAbout(true)}
      className="shrink-0 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border border-accent/50 text-accent-fg hover:text-accent-fg-soft text-sm font-bold">
      <BrandLogo size={9} />{t("liveShare.public.getApp")}
    </button>
  );

  return (
    <div className="fixed inset-0 bg-page text-fg-strong flex flex-col">
      <header className="flex flex-wrap min-[360px]:flex-nowrap items-center justify-between gap-x-3 px-4 border-b border-line-subtle"
        style={{ minHeight: "calc(52px + var(--safe-top))", paddingTop: "var(--safe-top)" }}>
        {/* Nothing here names the runner: the link is theirs to hand out, not
            an introduction. The edge function never returns the account id. */}
        {run ? (
          <div className="flex items-center gap-2 min-w-0 py-1.5">
            {ended ? <Flag size={15} className="text-fg-faint" />
              : <LiveWatchDot ended={status?.ended ?? false} paused={status?.paused ?? false} />}
            <span className="text-base font-bold truncate">
              {t(ended ? "liveShare.public.finished" : "liveShare.public.title")}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0 text-accent">
            <BrandLogo size={16} />
            <span translate="no" className="text-base font-bold text-fg-strong truncate">Running Coach</span>
          </div>
        )}
        {run ? (ended ? null : <div className="shrink-0 flex items-center gap-2 ml-auto py-1.5"><FollowControl token={token} />{getApp}</div>) : settled && (
          <span className="shrink-0 flex items-center gap-1.5 text-xs text-fg-muted">
            <span className="w-1.5 h-1.5 rounded-full bg-fg-faint" aria-hidden />{t("liveShare.public.notLive")}
          </span>
        )}
      </header>

      {run ? (
        <>
          {ended ? (
            <LiveWatchView run={run} onStatus={onStatus} bottomInset={false} cacheTiles={false}
              recap={<EndedRecap stats={run.stats} cheer={cheerButton} />}
              panelFooter={<>
                <EndedCard platform={platform} />
                <div className="flex justify-center">
                  <FollowControl token={token} large label={t("liveShare.public.follow.endedCta")} />
                </div>
              </>} />
          ) : (
            <>
              <LiveWatchView run={run} onStatus={onStatus} bottomInset={false} cacheTiles={false} action={cheerButton}
                panelFooter={<div className="hidden @3xl:block"><LivePromo platform={platform} /></div>} />
              <div className="md:hidden">
                <PinnedPromo onAbout={() => setAbout(true)} />
              </div>
            </>
          )}
        </>
      ) : !settled ? (
        <div className="flex-1 grid place-items-center">
          <Loader className="text-accent-fg animate-spin" size={28} />
        </div>
      ) : (
        <main className="flex-1 overflow-y-auto">
          <div className="max-w-5xl mx-auto px-4 py-5 md:px-12 md:py-16 grid gap-6 md:grid-cols-2 md:gap-12 md:items-center">
            <section className="rounded-[20px] md:rounded-3xl border border-line-subtle bg-navy px-5 py-7 md:px-10 md:py-12 text-center flex flex-col items-center gap-2.5">
              <div className="grid place-items-center w-16 h-16 md:w-20 md:h-20 rounded-full bg-surface text-fg-muted">
                <Radio size={28} aria-hidden />
              </div>
              {/* The SAME message for a bad link, a run that hasn't started, and
                  one that is over. That indistinguishability is what makes
                  guessing URLs pointless — and it is also the honest answer for
                  a link shared the night before a race. */}
              <h1 className="mt-1.5 text-2xl md:text-3xl font-extrabold tracking-tight">{t("liveShare.public.nothing")}</h1>
              <p className="text-sm md:text-base leading-relaxed text-fg-subtle max-w-sm">{t("liveShare.public.nothingHint")}</p>
              <div className="mt-3"><FollowControl token={token} large /></div>
              {unreachable ? (
                <Button variant="secondary" onClick={() => { void refresh(); }} className="mt-1.5">
                  {t("liveShare.public.retry")}
                </Button>
              ) : (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-fg-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent" aria-hidden />{t("liveShare.public.checking")}
                </p>
              )}
            </section>
            <section className="flex flex-col gap-4 px-1 md:gap-5">
              <div className="space-y-1.5">
                <Eyebrow>{t("liveShare.public.eyebrow")}</Eyebrow>
                <h2 className="text-xl md:text-3xl font-extrabold leading-tight">{t("liveShare.public.headline")}</h2>
              </div>
              <AppFeatures />
              <div className="md:max-w-sm"><StoreButtons platform={platform} placement="idle" /></div>
              <SiteLink placement="idle" label={t("liveShare.public.learnMore")} />
            </section>
          </div>
        </main>
      )}

      {/* A phone watching a run has the pinned promo down here instead. */}
      <footer className={`px-4 py-3 border-t border-line-subtle text-center ${run ? "hidden md:block" : ""}`}
        style={{ paddingBottom: "calc(0.75rem + var(--safe-bottom))" }}>
        <a href={siteLink("footer")} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg-soft">
          <BrandLogo size={10} />{t("liveShare.public.madeWith")}
        </a>
      </footer>

      {about && <AboutSheet platform={platform} onClose={() => setAbout(false)} />}
    </div>
  );
}
