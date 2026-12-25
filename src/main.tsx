// First: installs the APIs an old Android WebView lacks before any module can call one.
import './polyfills'
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// Sets window.__NATIVE_SHELL__ inside the Capacitor shell before the app renders
// (no-op in the browser). Imported first so the flag is ready for everything.
import './native'
// Captures a cloud provider's OAuth `?code=` return (Polar, …) and strips it
// BEFORE the Supabase client (imported via ./App below) can consume it as its
// own PKCE code. Must stay above ./App. No-op on every normal load. See
// src/cloudOauthPreinit.ts.
import './cloudOauthPreinit'
import { initI18n, detectInitialLocale } from './i18n'
import { initTelemetry, initPublicPageTelemetry, installGlobalErrorHandlers } from './telemetry'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ChunkLoadBoundary } from './components/ChunkLoadBoundary'
import { isWatchListPath, parseWatchToken } from './live/shareLink'
import { parseJoinToken } from './raceGroupInvite'
import { parseCardToken } from './card/cardToken'
import { parseUnsubscribeToken } from './unsubscribe/unsubscribeLink'
import { adoptLandingFromUrl } from './utils/landingIntent'
import App from './App'

// The app's one route. `/watch/:token` is public (maybe no account), so the branch happens
// BEFORE <App/> mounts: App's effects resolve auth and load the store, which a stranger
// must not trigger. Native shells have no such URL, so VITE_NATIVE_BUILD folds this to null
// and Rollup drops the chunk from the APK (same as MarketingGate).
const PublicWatch = import.meta.env.VITE_NATIVE_BUILD
  ? null
  : lazy(() => import('./watch/PublicWatch'))
const watchToken = PublicWatch ? parseWatchToken(window.location.pathname) : null
// `/watch/` is the follow list: the same public page, with no token.
const watchPage = !!PublicWatch && (watchToken !== null || isWatchListPath(window.location.pathname))
// `/join/:token` is the group invite page: public, so the same branch-before-App rule applies.
const PublicInvite = import.meta.env.VITE_NATIVE_BUILD
  ? null
  : lazy(() => import('./join/PublicInvite'))
const joinToken = PublicInvite ? parseJoinToken(window.location.pathname) : null
const joinPage = !!PublicInvite && joinToken !== null
// `/c/:token` is a shared run card: public too, so the same branch-before-App rule; sends no analytics.
const PublicCard = import.meta.env.VITE_NATIVE_BUILD
  ? null
  : lazy(() => import('./card/PublicCard'))
const cardToken = PublicCard ? parseCardToken(window.location.pathname) : null
const cardPage = !!PublicCard && cardToken !== null
// `/unsubscribe/:token` is the news email opt-out: public, the same branch-before-App rule; sends no analytics.
const PublicUnsubscribe = import.meta.env.VITE_NATIVE_BUILD
  ? null
  : lazy(() => import('./unsubscribe/PublicUnsubscribe'))
const unsubToken = PublicUnsubscribe ? parseUnsubscribeToken(window.location.pathname) : null
const unsubPage = !!PublicUnsubscribe && unsubToken !== null
// `?ds`: the design-system gallery, in dev and PR previews only (folded out of production and native).
const Gallery = (import.meta.env.DEV || import.meta.env.VITE_APP_ENV === 'preview') && !import.meta.env.VITE_NATIVE_BUILD
  ? lazy(() => import('./ds/Gallery'))
  : null
const galleryPage = !!Gallery && new URLSearchParams(window.location.search).has('ds')

// The watch page's "Start my plan" lands on `/?start=plan`: stash it before anything can
// navigate away (OAuth), and drop the param. Web only, on the app's own route.
if (!import.meta.env.VITE_NATIVE_BUILD && !watchPage && !joinPage && !cardPage && !unsubPage && !galleryPage) {
  const { search } = adoptLandingFromUrl(window.location.search)
  if (search !== window.location.search)
    window.history.replaceState(null, '', window.location.pathname + search + window.location.hash)
}

// Start telemetry (no-op until a provider is wired in and the user consents)
// and catch foreground errors that escape React. Both honour the consent flag.
// The public watch page instead counts anonymous, storage-free pageviews; the invite, card and unsubscribe pages send nothing.
if (watchPage) initPublicPageTelemetry()
else if (!galleryPage && !joinPage && !cardPage && !unsubPage) initTelemetry()
installGlobalErrorHandlers()

const root = document.getElementById('root')
if (!root) throw new Error('Root element not found')

// A failed chunk fetch falls back to the app rather than a white screen: the
// visitor lands on the marketing page, which is a worse answer than the run
// they clicked for, but it is an answer.
const tree = () =>
  galleryPage && Gallery ? (
    <Suspense fallback={<div className="h-screen bg-page" />}>
      <Gallery />
    </Suspense>
  ) : watchPage && PublicWatch ? (
    <ChunkLoadBoundary fallback={<App />}>
      <Suspense fallback={<div className="h-screen bg-page" />}>
        <PublicWatch token={watchToken} />
      </Suspense>
    </ChunkLoadBoundary>
  ) : joinToken !== null && PublicInvite ? (
    <ChunkLoadBoundary fallback={<App />}>
      <Suspense fallback={<div className="h-screen bg-page" />}>
        <PublicInvite token={joinToken} />
      </Suspense>
    </ChunkLoadBoundary>
  ) : cardToken !== null && PublicCard ? (
    <ChunkLoadBoundary fallback={<App />}>
      <Suspense fallback={<div className="h-screen bg-page" />}>
        <PublicCard token={cardToken} />
      </Suspense>
    </ChunkLoadBoundary>
  ) : unsubToken !== null && PublicUnsubscribe ? (
    <ChunkLoadBoundary fallback={<App />}>
      <Suspense fallback={<div className="h-screen bg-page" />}>
        <PublicUnsubscribe token={unsubToken} />
      </Suspense>
    </ChunkLoadBoundary>
  ) : (
    <App />
  )

const render = () =>
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        {tree()}
      </ErrorBoundary>
    </StrictMode>,
  )

// Locale first so every surface — including the ErrorBoundary — has strings.
// English resolves synchronously (bundled); for a returning es/fr visitor we
// await their chunk before the first paint so they never see English flash to
// their language. A failed load falls back to English and still renders.
void initI18n(detectInitialLocale()).finally(render)
