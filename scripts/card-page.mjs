// Writes dist/card.html: the built index.html with a generic title, a static noindex and no-referrer, and the
// sentinel the `c` function looks for. `c` serves it for /c/<token> with og:image swapped to that card's
// preview (supabase/functions/_shared/shareCard.mjs `cardPageHtml`); the app is the same bundle and routes on
// the URL. No canonical, og:url or JSON-LD: they describe the homepage. Usage: node scripts/card-page.mjs [dist]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function swap(html, pattern, replacement, label) {
  const matches = html.match(new RegExp(pattern.source, "g")) || [];
  if (matches.length !== 1) throw new Error(`card-page: expected one ${label} in index.html, found ${matches.length}`);
  return html.replace(pattern, replacement);
}

export function cardPageHtml(indexHtml, copy) {
  const title = esc(`${copy.ogCardTitle} · ${copy.brand}`);
  const desc = esc(copy.ogCardDescription);
  const meta = (attr, key) => new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*\\/?>`);
  let h = indexHtml;
  h = swap(h, /<title>[^<]*<\/title>/, `<title>${title}</title>`, "<title>");
  h = swap(h, meta("name", "description"), `<meta name="description" content="${desc}" />`, "description");
  h = swap(h, /\s*<link\s+rel="canonical"[^>]*>/, "", "canonical");
  h = swap(h, meta("property", "og:url"), "", "og:url");
  h = swap(h, meta("name", "robots"),
    `<meta name="robots" content="noindex, nofollow" />\n    <meta name="referrer" content="no-referrer" />\n    <meta name="rc-page" content="card">`, "robots");
  h = swap(h, meta("property", "og:title"), `<meta property="og:title" content="${title}" />`, "og:title");
  h = swap(h, meta("property", "og:description"), `<meta property="og:description" content="${desc}" />`, "og:description");
  h = swap(h, meta("property", "og:image:alt"), `<meta property="og:image:alt" content="${title}" />`, "og:image:alt");
  h = swap(h, meta("name", "twitter:title"), `<meta name="twitter:title" content="${title}" />`, "twitter:title");
  h = swap(h, meta("name", "twitter:description"), `<meta name="twitter:description" content="${desc}" />`, "twitter:description");
  // og:image and twitter:image stay: `c` swaps each (exactly once) for the card's own preview.
  h = swap(h, meta("property", "og:image"), (m) => m, "og:image");
  h = swap(h, meta("name", "twitter:image"), (m) => m, "twitter:image");
  h = swap(h, /\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/, "", "JSON-LD block");
  return h;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const dist = resolve(process.argv[2] || join(root, "dist"));
  const copy = JSON.parse(readFileSync(join(root, "src", "marketing", "copy.json"), "utf8"));
  writeFileSync(join(dist, "card.html"), cardPageHtml(readFileSync(join(dist, "index.html"), "utf8"), copy));
  console.log(`card-page: wrote ${join(dist, "card.html")}`);
}
