// Oxlint JS plugin: one named rule per seam, so the one file that owns a seam
// can switch its rule off without lifting the others (.oxlintrc.json).

const rule = (message, create) => ({
  meta: { type: "problem", schema: [], messages: { seam: message } },
  create: (context) => create((node) => context.report({ node, messageId: "seam" })),
});

// The static name of a member or pattern key: `a.b`, `a["b"]`, `this.#b`.
const keyName = (key, computed) =>
  key.type === "Literal" && typeof key.value === "string" ? key.value
    : !computed && (key.type === "Identifier" || key.type === "PrivateIdentifier") ? key.name
      : null;
const propName = (m) => keyName(m.property, m.computed);

const restrictedProperty = (object, property, message) => rule(message, (report) => {
  const destructured = (pattern, source) => {
    if (pattern.type !== "ObjectPattern" || source?.type !== "Identifier" || source.name !== object) return;
    for (const p of pattern.properties) {
      if (p.type === "Property" && keyName(p.key, p.computed) === property) report(p);
    }
  };
  return {
    MemberExpression(node) {
      if (node.object.type === "Identifier" && node.object.name === object && propName(node) === property) report(node);
    },
    VariableDeclarator(node) { destructured(node.id, node.init); },
    AssignmentExpression(node) { destructured(node.left, node.right); },
  };
});

const restrictedImport = (re, message) => rule(message, (report) => {
  const check = (node) => {
    if (node.source?.type === "Literal" && typeof node.source.value === "string" && re.test(node.source.value)) report(node);
  };
  return {
    ImportDeclaration: check,
    ImportExpression: check,
    ExportNamedDeclaration: check,
    ExportAllDeclaration: check,
  };
});

const ISO_DATE_CUTS = new Set(["slice", "substring", "split"]);

export default {
  meta: { name: "seams" },
  rules: {
    "gps-through-geo-source": restrictedProperty("navigator", "geolocation",
      "All GPS goes through geoSource (src/geo/source.ts) behind useRunTracker."),
    "tiles-through-cache": restrictedProperty("L", "tileLayer",
      "Use cachedTileLayer (or uncachedTileLayer on /watch/): a bare tile layer leaves the map blank offline."),
    "telemetry-sdk": restrictedImport(/^posthog/,
      "Only src/telemetry/posthog.ts imports the SDK; everything else goes through src/telemetry/index.ts."),
    "no-native-in-ui": restrictedImport(/^(?!@capacitor\/browser$)(@capacitor|@[^/]+\/capacitor|capacitor)/,
      "UI code never touches a native bridge: go through the seam (geoSource, getHrSource, src/imports/, src/native.ts)."),
    "keep-awake-hook": restrictedImport(/keep-awake/,
      "Hold the screen on only through useKeepAwake, and never from a recorder."),
    "css-only-animations": restrictedImport(/^(framer-motion|motion|react-spring|gsap|animejs)(\/|$)|^@react-spring\//,
      "Animations are CSS-only: keyframes + --animate-* tokens in src/index.css."),
    "npm-specifiers": restrictedImport(/^https?:/,
      "Import with an npm: specifier: the sandbox egress blocks esm.sh and deno.land, and each function has its own deno.json."),
    "goal-from-settings": rule(
      "The goal is settings.goalSec: buildPlan substitutes 7200 for an empty one in plan.goalSec.",
      (report) => ({
        MemberExpression(node) {
          if (propName(node) === "goalSec" && node.object.type === "Identifier" && node.object.name === "plan") report(node);
        },
      })),
    "best-efforts-through-helpers": rule(
      "Read best efforts through effortsFor / rankRunEfforts (src/utils/bestEfforts.ts): they fill the estimate and keep walks and OTHER out.",
      (report) => ({
        MemberExpression(node) { if (propName(node) === "bestEfforts") report(node); },
      })),
    "lazy-through-surfaces": rule(
      "Declare a lazy view or modal in src/lazySurfaces.ts and mount it through LazyGate: React caches a rejected lazy(), so a bare one never retries after a failed chunk.",
      (report) => {
        const lazyNames = new Set();
        const reactNames = new Set(["React"]);
        return {
          ImportDeclaration(node) {
            if (node.source.value !== "react") return;
            for (const s of node.specifiers) {
              if (s.type === "ImportSpecifier" && keyName(s.imported, false) === "lazy") lazyNames.add(s.local.name);
              else if (s.type !== "ImportSpecifier") reactNames.add(s.local.name);
            }
          },
          CallExpression(node) {
            const c = node.callee;
            if ((c.type === "Identifier" && lazyNames.has(c.name))
              || (c.type === "MemberExpression" && c.object.type === "Identifier" && reactNames.has(c.object.name) && propName(c) === "lazy")) report(node);
          },
        };
      }),
    "app-state-through-db": rule(
      "Only src/db.ts touches app_state: it pins the session token on reads and serialises the whole-blob upserts.",
      (report) => ({
        CallExpression(node) {
          const c = node.callee, a = node.arguments[0];
          const table = a?.type === "Literal" ? a.value
            : a?.type === "TemplateLiteral" && !a.expressions.length ? a.quasis[0].value.cooked : null;
          if (c.type === "MemberExpression" && propName(c) === "from" && table === "app_state") report(node);
        },
      })),
    "no-regex-lookbehind": rule(
      "No regex lookbehind: JavaScriptCore before iOS 16.4 cannot parse the module, and iOS 15.4 is the floor.",
      (report) => ({
        Literal(node) { if (node.regex && /\(\?<[=!]/.test(node.regex.pattern)) report(node); },
      })),
    "no-iso-date-slice": rule(
      "toISOString() is UTC, so east of GMT it can name the wrong day. Use ymd(date) for a local day, addDays(s, n) for date arithmetic (src/utils/format.ts).",
      (report) => ({
        CallExpression(node) {
          const callee = node.callee;
          if (callee.type !== "MemberExpression" || !ISO_DATE_CUTS.has(propName(callee))) return;
          const inner = callee.object;
          if (inner.type === "CallExpression" && inner.callee.type === "MemberExpression"
            && propName(inner.callee) === "toISOString") report(node);
        },
      })),
  },
};
