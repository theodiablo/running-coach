#!/usr/bin/env node
// Pushes store-assets/listing/<lang>.md and the generated screenshots to Google
// Play and App Store Connect. See docs/release.md ("Store listing").
//
// Env: STORE both|play|appstore, WHAT all|text|images, LANGS (default en,fr,es),
//   DRY_RUN anything but "false" = Play validates and discards its edit, App Store only reads,
//   SHOTS_DIR (default store-assets/screenshots), plus the promote scripts' keys.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasReleased, tokenFactory } from "./asc-promote.mjs";
import { accessToken } from "./play-promote.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAY = "https://androidpublisher.googleapis.com";
const ASC = "https://api.appstoreconnect.apple.com/v1";
const DEFAULT_LOCALE = { en: "en-US", fr: "fr-FR", es: "es-ES" };
const PLAY_SHOTS_MAX = 8, ASC_SHOTS_MAX = 10;
// App Store Connect's slot for each generated size.
export const ASC_SHOT_SETS = { APP_IPHONE_67: "ios", APP_IPHONE_61: "ios-6.3in" };
const ASC_EDITABLE = new Set(["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"]);
const ASC_LIVE = new Set(["READY_FOR_SALE", "READY_FOR_DISTRIBUTION"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FIELDS = {
  play: { title: ["Title", 30], short: ["Short description", 80], full: ["Full description", 4000] },
  appStore: {
    name: ["Name", 30], subtitle: ["Subtitle", 30], promo: ["Promotional text", 170],
    keywords: ["Keywords", 100, "bytes"], description: ["Description", 4000], whatsNew: ["What's New", 4000],
  },
};

/** The paste blocks of one listing file, keyed by store and field. */
export function parseListing(md) {
  const section = (title) => md.split(/^## /m).find((s) => s.startsWith(title)) ?? "";
  const block = (text, heading) => {
    const part = text.split(/^### /m).find((s) => s.split("\n")[0].trim() === heading);
    const m = part?.match(/```\n([\s\S]*?)\n```/);
    if (!m) throw new Error(`No "${heading}" block in the listing file.`);
    return m[1];
  };
  const read = (text, fields) => Object.fromEntries(Object.entries(fields).map(([k, [heading]]) => [k, block(text, heading)]));
  return { play: read(section("Google Play"), FIELDS.play), appStore: read(section("App Store"), FIELDS.appStore) };
}

/** Every field over its store limit, as readable lines. */
export function listingProblems(listing) {
  const out = [];
  for (const [store, fields] of Object.entries(FIELDS)) {
    for (const [k, [heading, max, unit]] of Object.entries(fields)) {
      const v = listing[store][k], n = unit === "bytes" ? Buffer.byteLength(v) : [...v].length;
      if (!v.trim()) out.push(`${store} ${heading} is empty`);
      if (n > max) out.push(`${store} ${heading} is ${n} ${unit ?? "characters"}, limit ${max}`);
      // App Store Connect refuses emoji in listing text.
      if (store === "appStore" && /\p{Extended_Pictographic}|\uFE0F/u.test(v)) out.push(`${store} ${heading} contains an emoji`);
    }
  }
  return out;
}

/** The store locales one of our languages feeds: every one the listing already has, else the default. */
export function localesFor(lang, existing) {
  const hits = existing.filter((l) => l.toLowerCase().split("-")[0] === lang);
  return hits.length ? hits : [DEFAULT_LOCALE[lang] ?? lang];
}

export function screenshotFiles(dir, max) {
  if (!fs.existsSync(dir)) throw new Error(`No screenshots in ${dir}: run npm run store:screenshots first.`);
  const files = fs.readdirSync(dir).filter((f) => /^\d\d-.*\.png$/.test(f)).sort().slice(0, max).map((f) => path.join(dir, f));
  if (!files.length) throw new Error(`No screenshots in ${dir}.`);
  return files;
}

// Reads and chunk uploads retry; a write that timed out may still have landed.
async function http(method, url, opts = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await httpOnce(method, url, opts);
    } catch (err) {
      const transient = err.status === undefined || err.status === 429 || err.status >= 500;
      if (!(method === "GET" || opts.retry) || !transient || attempt === 4) throw err;
      console.log(`${err.message.split("\n")[0]}; retrying...`);
      await sleep(2_000 * 2 ** attempt);
    }
  }
}

async function httpOnce(method, url, { token, json, body, headers = {} }) {
  const res = await fetch(url, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json && { "content-type": "application/json" }), ...headers },
    body: json ? JSON.stringify(json) : body,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${method} ${url.replace(/\?.*/, "")} failed (${res.status}): ${text.slice(0, 600)}`), { status: res.status });
  return text ? JSON.parse(text) : {};
}

async function syncPlay(env, { listings, text, images, dryRun, shotsDir, log }) {
  const key = JSON.parse(env.PLAY_SERVICE_ACCOUNT_JSON || "{}");
  if (!key.client_email || !key.private_key) throw new Error("PLAY_SERVICE_ACCOUNT_JSON is missing or not a service-account key.");
  const token = await accessToken(key), pkg = env.PACKAGE_NAME || "solutions.camboulive.run";
  const call = (method, p, json) => http(method, `${PLAY}/androidpublisher/v3/applications/${pkg}/${p}`, { token, json });
  const { id: edit } = await call("POST", "edits");
  try {
    const current = (await call("GET", `edits/${edit}/listings`)).listings ?? [];
    for (const [lang, l] of Object.entries(listings)) {
      for (const locale of localesFor(lang, current.map((c) => c.language))) {
        if (!text && !current.some((c) => c.language === locale)) throw new Error(`Play has no ${locale} listing yet: run with what=all first.`);
        if (text) {
          const was = current.find((c) => c.language === locale);
          await call("PUT", `edits/${edit}/listings/${locale}`, { ...was, language: locale, title: l.play.title, shortDescription: l.play.short, fullDescription: l.play.full });
          log(`Play ${locale}: title, short and full description`);
        }
        if (images) {
          const sets = { phoneScreenshots: screenshotFiles(path.join(shotsDir, "android", lang), PLAY_SHOTS_MAX), featureGraphic: [path.join(shotsDir, "android", lang, "feature-graphic.png")] };
          for (const [type, files] of Object.entries(sets)) {
            await call("DELETE", `edits/${edit}/listings/${locale}/${type}`);
            for (const f of files) {
              await http("POST", `${PLAY}/upload/androidpublisher/v3/applications/${pkg}/edits/${edit}/listings/${locale}/${type}?uploadType=media`, { token, body: fs.readFileSync(f), headers: { "content-type": "image/png" } });
            }
            log(`Play ${locale}: ${files.length} ${type}`);
          }
        }
      }
    }
    await call("POST", `edits/${edit}:validate`);
    if (dryRun) { await call("DELETE", `edits/${edit}`); log("Play: dry run, edit validated and discarded"); return; }
    await call("POST", `edits/${edit}:commit`);
    log("Play: committed (Play reviews listing changes before they show)");
  } catch (err) {
    await call("DELETE", `edits/${edit}`).catch(() => {});
    throw err;
  }
}

async function syncAppStore(env, { listings, text, images, dryRun, shotsDir, log }) {
  const p8 = Buffer.from(env.ASC_API_KEY_P8_BASE64 || "", "base64").toString("utf8");
  if (!env.ASC_API_KEY_ID || !env.ASC_API_ISSUER_ID || !p8.includes("BEGIN PRIVATE KEY")) throw new Error("ASC_API_KEY_P8_BASE64 / ASC_API_KEY_ID / ASC_API_ISSUER_ID are not all set.");
  const jwt = tokenFactory({ keyId: env.ASC_API_KEY_ID, issuerId: env.ASC_API_ISSUER_ID, p8 });
  const get = (p) => http("GET", `${ASC}${p}`, { token: jwt() });
  const write = async (what, method, p, json) => {
    log(`App Store${dryRun ? " (dry run)" : ""}: ${what}`);
    return dryRun ? { data: { id: "dry-run", attributes: {} } } : http(method, `${ASC}${p}`, { token: jwt(), json });
  };
  const uploaded = [];
  const stateOf = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState ?? v.attributes.state;
  const rel = (type, id) => ({ data: { type, id } });

  const bundleId = env.BUNDLE_ID || "solutions.camboulive.run";
  const app = (await get(`/apps?filter[bundleId]=${bundleId}`)).data.find((x) => x.attributes.bundleId === bundleId);
  if (!app) throw new Error("App not found in App Store Connect.");
  const versions = (await get(`/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=200`)).data;
  const released = hasReleased(versions.map((v) => v.attributes));
  const editable = versions.find((v) => ASC_EDITABLE.has(stateOf(v))), live = versions.find((v) => ASC_LIVE.has(stateOf(v)));
  const target = editable ?? live;
  if (!target) throw new Error("No App Store version is editable or live; nothing to update.");
  if (!editable) log(`App Store: no version is being prepared, so only the promotional text can change on ${target.attributes.versionString}. Run this again once a version is in "Prepare for Submission".`);
  else log(`App Store: updating version ${editable.attributes.versionString} (${stateOf(editable)})`);

  const locs = (await get(`/appStoreVersions/${target.id}/appStoreVersionLocalizations?limit=50`)).data;
  const infos = (await get(`/apps/${app.id}/appInfos`)).data;
  const info = infos.find((i) => ASC_EDITABLE.has(stateOf(i)));
  const readInfoLocs = async () => (info ? (await get(`/appInfos/${info.id}/appInfoLocalizations?limit=50`)).data : []);
  let infoLocs = await readInfoLocs();
  const privacyUrl = (infoLocs.find((x) => x.attributes.locale === "en-US") ?? infoLocs[0])?.attributes.privacyPolicyUrl;
  const urls = locs.find((x) => x.attributes.locale === "en-US")?.attributes ?? locs[0]?.attributes ?? {};
  if (text && !info) log("App Store: name and subtitle are locked until a new version is being prepared");

  for (const [lang, l] of Object.entries(listings)) {
    const a = l.appStore;
    for (const locale of localesFor(lang, locs.map((x) => x.attributes.locale))) {
      let loc = locs.find((x) => x.attributes.locale === locale);
      if (text) {
        const attributes = editable
          ? { description: a.description, keywords: a.keywords, promotionalText: a.promo, ...(released && { whatsNew: a.whatsNew }) }
          : { promotionalText: a.promo };
        if (loc) await write(`${locale} ${Object.keys(attributes).join(", ")}`, "PATCH", `/appStoreVersionLocalizations/${loc.id}`, { data: { type: "appStoreVersionLocalizations", id: loc.id, attributes } });
        else if (editable) {
          const copied = { ...(urls.supportUrl && { supportUrl: urls.supportUrl }), ...(urls.marketingUrl && { marketingUrl: urls.marketingUrl }) };
          loc = (await write(`${locale} created with ${Object.keys(attributes).join(", ")}`, "POST", "/appStoreVersionLocalizations", { data: { type: "appStoreVersionLocalizations", attributes: { locale, ...copied, ...attributes }, relationships: { appStoreVersion: rel("appStoreVersions", editable.id) } } })).data;
          // App Store Connect may add the matching app-info localization on its own.
          if (!dryRun) infoLocs = await readInfoLocs();
        } else log(`App Store ${locale}: not on the live version, nothing to update`);
        if (info) {
          const il = infoLocs.find((x) => x.attributes.locale === locale), attrs = { name: a.name, subtitle: a.subtitle };
          if (il) await write(`${locale} name, subtitle`, "PATCH", `/appInfoLocalizations/${il.id}`, { data: { type: "appInfoLocalizations", id: il.id, attributes: { ...attrs, ...(privacyUrl && !il.attributes.privacyPolicyUrl && { privacyPolicyUrl: privacyUrl }) } } });
          else await write(`${locale} name, subtitle (new)`, "POST", "/appInfoLocalizations", { data: { type: "appInfoLocalizations", attributes: { locale, ...attrs, ...(privacyUrl && { privacyPolicyUrl: privacyUrl }) }, relationships: { appInfo: rel("appInfos", info.id) } } });
        }
      }
      if (!images) continue;
      if (!editable) { log(`App Store ${locale}: screenshots skipped, they need a version being prepared`); continue; }
      if (!loc) throw new Error(`The App Store version has no ${locale} localization yet: run with what=all first.`);
      const sets = loc.id === "dry-run" ? [] : (await get(`/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`)).data;
      for (const [type, dir] of Object.entries(ASC_SHOT_SETS)) {
        const files = screenshotFiles(path.join(shotsDir, dir, lang), ASC_SHOTS_MAX);
        let set = sets.find((s) => s.attributes.screenshotDisplayType === type);
        if (set) {
          for (const old of (await get(`/appScreenshotSets/${set.id}/appScreenshots?limit=50`)).data) await write(`${locale} ${type} remove ${old.attributes.fileName}`, "DELETE", `/appScreenshots/${old.id}`);
        } else set = (await write(`${locale} ${type} set created`, "POST", "/appScreenshotSets", { data: { type: "appScreenshotSets", attributes: { screenshotDisplayType: type }, relationships: { appStoreVersionLocalization: rel("appStoreVersionLocalizations", loc.id) } } })).data;
        for (const f of files) {
          const bytes = fs.readFileSync(f), fileName = path.basename(f);
          const shot = (await write(`${locale} ${type} upload ${fileName}`, "POST", "/appScreenshots", { data: { type: "appScreenshots", attributes: { fileName, fileSize: bytes.length }, relationships: { appScreenshotSet: rel("appScreenshotSets", set.id) } } })).data;
          if (dryRun) continue;
          for (const op of shot.attributes.uploadOperations ?? []) {
            await http(op.method, op.url, { retry: true, body: bytes.subarray(op.offset, op.offset + op.length), headers: Object.fromEntries((op.requestHeaders ?? []).map((h) => [h.name, h.value])) });
          }
          await http("PATCH", `${ASC}/appScreenshots/${shot.id}`, { token: jwt(), json: { data: { type: "appScreenshots", id: shot.id, attributes: { uploaded: true, sourceFileChecksum: crypto.createHash("md5").update(bytes).digest("hex") } } } });
          uploaded.push({ id: shot.id, name: `${locale} ${type} ${fileName}` });
        }
      }
    }
  }
  // Apple checks each image after the upload; a refused one must not read as success.
  for (const u of uploaded) {
    for (let i = 0; ; i++) {
      const state = (await get(`/appScreenshots/${u.id}`)).data.attributes.assetDeliveryState ?? {};
      if (state.state === "COMPLETE") break;
      if (state.state === "FAILED" || i === 30) throw new Error(`App Store refused or never finished ${u.name}: ${JSON.stringify(state.errors ?? state.state)}. Running again replaces the set.`);
      await sleep(4_000);
    }
  }
  if (uploaded.length) log(`App Store: ${uploaded.length} screenshots processed`);
  log("App Store: creative assets (header, search, universal) are not uploaded here; add them in App Store Connect under Asset Library");
}

async function main(env) {
  const store = env.STORE || "both", what = env.WHAT || "all", dryRun = env.DRY_RUN !== "false";
  if (!["both", "play", "appstore"].includes(store)) throw new Error(`Unknown store '${store}'.`);
  if (!["all", "text", "images"].includes(what)) throw new Error(`Unknown what '${what}'.`);
  const listings = {}, problems = [];
  for (const lang of (env.LANGS || "en,fr,es").split(",").map((s) => s.trim()).filter(Boolean)) {
    listings[lang] = parseListing(fs.readFileSync(path.join(root, `store-assets/listing/${lang}.md`), "utf8"));
    problems.push(...listingProblems(listings[lang]).map((p) => `${lang}: ${p}`));
  }
  if (problems.length) throw new Error(`Listing text is over a limit:\n${problems.join("\n")}`);
  const lines = [], log = (s) => { console.log(s); lines.push(s); };
  const opts = { listings, text: what !== "images", images: what !== "text", dryRun, shotsDir: path.resolve(root, env.SHOTS_DIR || "store-assets/screenshots"), log };
  // Every image must be on disk before either store is touched.
  if (opts.images) {
    for (const lang of Object.keys(listings)) {
      if (store !== "appstore") { screenshotFiles(path.join(opts.shotsDir, "android", lang), PLAY_SHOTS_MAX); if (!fs.existsSync(path.join(opts.shotsDir, "android", lang, "feature-graphic.png"))) throw new Error(`No feature graphic for ${lang}.`); }
      if (store !== "play") for (const dir of Object.values(ASC_SHOT_SETS)) screenshotFiles(path.join(opts.shotsDir, dir, lang), ASC_SHOTS_MAX);
    }
  }
  try {
    // Play publishes in one commit, so it goes last: an App Store failure then leaves Play untouched.
    if (store !== "play") await syncAppStore(env, opts);
    if (store !== "appstore") await syncPlay(env, opts);
  } finally {
    if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `## Store listing${dryRun ? " (dry run)" : ""}\n\n${lines.map((l) => `- ${l}`).join("\n")}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.env).catch((err) => { console.error(`::error::${err.message}`); process.exit(1); });
}
