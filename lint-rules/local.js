// Oxlint JS plugin: project rules that turn CLAUDE.md conventions into lint
// errors. Each rule's message carries its reason, so the docs only point here.

const DOCS = "see CLAUDE.md";

const unwrap = (node) => {
  let n = node;
  while (n && ["TSAsExpression", "TSNonNullExpression", "ChainExpression", "TSSatisfiesExpression"].includes(n.parent?.type)) n = n.parent;
  return n;
};

const calleeName = (call) =>
  call.callee.type === "Identifier" ? call.callee.name
    : call.callee.type === "MemberExpression" && !call.callee.computed ? call.callee.property.name
      : null;

const IGNORED_COMMENT = /^\s*(oxlint-|eslint-|@vitest-environment|@ts-|global\s|<reference|prettier-ignore)/;

const maxCommentLines = {
  meta: {
    type: "suggestion",
    schema: [{ type: "object", properties: { max: { type: "integer", minimum: 1 } }, additionalProperties: false }],
    messages: {
      tooLong: "Comment block is {{lines}} lines (max {{max}}). Keep the constraint, drop the story: a paragraph belongs in docs/ with a one-line pointer here.",
    },
  },
  create(context) {
    const max = context.options[0]?.max ?? 4;
    const sc = context.sourceCode;
    return {
      Program() {
        const comments = sc.getAllComments().filter((c) => !IGNORED_COMMENT.test(c.value));
        let group = [];
        const flush = () => {
          if (!group.length) return;
          const lines = group.at(-1).loc.end.line - group[0].loc.start.line + 1;
          if (lines > max) context.report({ loc: group[0].loc, messageId: "tooLong", data: { lines, max } });
          group = [];
        };
        for (const c of comments) {
          const before = sc.getTokenBefore(c, { includeComments: false });
          const afterCode = before && before.loc.end.line === c.loc.start.line;
          const prev = group.at(-1);
          if (prev && !afterCode && c.loc.start.line === prev.loc.end.line + 1) group.push(c);
          else { flush(); group.push(c); if (afterCode) flush(); }
        }
        flush();
      },
    };
  },
};

const buildPlanStyle = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      missing: "buildPlan needs an inline opts object with `style:` (settings.planStyle). A missed site silently rebuilds as `balanced`.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== "Identifier" || node.callee.name !== "buildPlan") return;
        const opts = node.arguments[5];
        const ok = opts?.type === "ObjectExpression" && opts.properties.some((p) =>
          p.type === "Property" && !p.computed && (p.key.name ?? p.key.value) === "style");
        if (!ok) context.report({ node, messageId: "missing" });
      },
    };
  },
};

const DB_CALLS = new Set(["from", "rpc"]);
const chainHasDbCall = (expr) => {
  let n = expr;
  while (n) {
    if (n.type === "ChainExpression" || n.type === "TSAsExpression" || n.type === "TSNonNullExpression") n = n.expression;
    else if (n.type === "CallExpression") {
      if (n.callee.type === "MemberExpression" && !n.callee.computed && DB_CALLS.has(n.callee.property.name)) return true;
      n = n.callee;
    } else if (n.type === "MemberExpression") n = n.object;
    else return false;
  }
  return false;
};

const supabaseCheckError = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      unchecked: "Destructure and handle `error` too: supabase-js answers a denied or failed query with `{ data: null, error }`, which an unchecked read takes for \"no row\".",
    },
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || node.init?.type !== "AwaitExpression") return;
        const keys = node.id.properties.filter((p) => p.type === "Property" && !p.computed).map((p) => p.key.name);
        if (!keys.includes("data") || keys.includes("error")) return;
        if (node.id.properties.some((p) => p.type === "RestElement")) return;
        if (chainHasDbCall(node.init.argument)) context.report({ node: node.id, messageId: "unchecked" });
      },
    };
  },
};

const dynamicImportCatch = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      uncaught: "A fire-and-forget import() needs a .catch(): an unhandled chunk-load rejection paints ErrorBoundary's crash overlay over a working app.",
    },
  },
  create(context) {
    return {
      ImportExpression(node) {
        let n = unwrap(node);
        let caught = false;
        while (n.parent?.type === "MemberExpression" && n.parent.object === n && n.parent.parent?.type === "CallExpression") {
          const call = n.parent.parent;
          const name = n.parent.property.name;
          if (name === "catch" || (name === "then" && call.arguments.length >= 2)) caught = true;
          n = unwrap(call);
        }
        let stmt = n.parent;
        if (stmt?.type === "UnaryExpression" && stmt.operator === "void") stmt = stmt.parent;
        if (!caught && stmt?.type === "ExpressionStatement") context.report({ node, messageId: "uncaught" });
      },
    };
  },
};

const modalDismissable = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      missing: "A modal/sheet must call useDismissable in its own component so Android back, Escape and the header's go-Home reset can close it.",
    },
  },
  create(context) {
    let first = null;
    let registered = false;
    return {
      JSXOpeningElement(node) {
        if (!first && node.name.type === "JSXIdentifier" && node.name.name === "ModalOverlay") first = node;
      },
      CallExpression(node) {
        if (calleeName(node) === "useDismissable") registered = true;
      },
      "Program:exit"() {
        if (first && !registered) context.report({ node: first, messageId: "missing" });
      },
    };
  },
};

const noParseOrZeroInOnChange = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      coalesce: "Don't coalesce to 0 in onChange: keep an emptied number field empty while editing and coalesce at use time.",
    },
  },
  create(context) {
    const PARSERS = new Set(["parseFloat", "parseInt", "Number"]);
    return {
      LogicalExpression(node) {
        if (node.operator !== "||" || node.right.type !== "Literal" || node.right.value !== 0) return;
        if (node.left.type !== "CallExpression" || !PARSERS.has(calleeName(node.left))) return;
        const ancestors = context.sourceCode.getAncestors(node);
        const inOnChange = ancestors.some((a) => a.type === "JSXAttribute" && a.name.name === "onChange");
        const keepsEmpty = ancestors.some((a) => a.type === "ConditionalExpression"
          && a.consequent.type === "Literal" && a.consequent.value === "");
        if (inOnChange && !keepsEmpty) context.report({ node, messageId: "coalesce" });
      },
    };
  },
};

const noSummedHaversine = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      summed: "Never sum haversineM legs: distance has one definition, walkTrack (distanceKm / flattenTrack's cumKm) in src/utils/geo.ts.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (calleeName(node) !== "haversineM") return;
        let n = unwrap(node);
        while (n.parent?.type === "BinaryExpression" && ["/", "*"].includes(n.parent.operator)) n = n.parent;
        const p = n.parent;
        if ((p?.type === "AssignmentExpression" && p.operator === "+=" && p.right === n)
          || (p?.type === "BinaryExpression" && p.operator === "+")) context.report({ node, messageId: "summed" });
      },
    };
  },
};

const hrSamplesThroughExpand = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      raw: "stats.hrSamples is stored compacted: read it through expandHrSamples(...), never raw.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (node.computed || node.property.name !== "hrSamples") return;
        const obj = node.object;
        const isStats = (obj.type === "Identifier" && obj.name === "stats")
          || (obj.type === "MemberExpression" && !obj.computed && obj.property.name === "stats");
        if (!isStats) return;
        const n = unwrap(node);
        if (n.parent?.type === "AssignmentExpression" && n.parent.left === n) return;
        if (n.parent?.type === "CallExpression" && calleeName(n.parent) === "expandHrSamples" && n.parent.arguments.includes(n)) return;
        context.report({ node, messageId: "raw" });
      },
    };
  },
};

const forbidFile = {
  meta: {
    type: "problem",
    schema: [{ type: "string" }],
    messages: { forbidden: "{{why}}" },
  },
  create(context) {
    return { Program(node) { context.report({ node, loc: { line: 1, column: 0 }, messageId: "forbidden", data: { why: context.options[0] ?? DOCS } }); } };
  },
};

const ARBITRARY_SIZE = /(?:^|[\s:])!?(text-\[(?:length:)?\d+(?:\.\d+)?(?:px|rem)\])/;
const ARBITRARY_COLOUR = /(?:^|[\s:])!?([a-z]+(?:-[a-z]+)*-\[(?:color:)?(?:#|rgba?\(|hsla?\(|oklch\()[^\]]*\])/;
const noArbitraryDesignValues = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      size: "`{{cls}}` is off the type scale: use a text-* step (text-2xs is 11px). docs/design-system.md.",
      colour: "`{{cls}}` is an off-token colour: use a token from src/index.css @theme (or add one). docs/design-system.md.",
    },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text !== "string" || !text.includes("[")) return;
      const size = ARBITRARY_SIZE.exec(text);
      if (size) context.report({ node, messageId: "size", data: { cls: size[1] } });
      const colour = ARBITRARY_COLOUR.exec(text);
      if (colour) context.report({ node, messageId: "colour", data: { cls: colour[1] } });
    };
    return {
      Literal(node) { check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked); },
    };
  },
};

const RAW_PALETTE = /(?:^|[\s:])!?(-?[a-z]+(?:-[a-z]+)*-(?:slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)(?:\/[^\s]+)?)(?=$|[\s!])/g;
const noRawPalette = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      raw: "`{{cls}}` is a raw palette colour: use a token from src/index.css @theme (bg-surface, text-fg-muted, ...), or add one. docs/design-system.md.",
    },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text !== "string") return;
      for (const m of text.matchAll(RAW_PALETTE)) context.report({ node, messageId: "raw", data: { cls: m[1] } });
    };
    return {
      Literal(node) { check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked); },
    };
  },
};

const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const enclosingFunctions = (node) => {
  const out = [];
  for (let n = node.parent; n; n = n.parent) if (FUNCTION_TYPES.has(n.type)) out.push(n);
  return out;
};

const unwrapExpr = (e) => {
  let n = e;
  while (n && ["TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "ParenthesizedExpression"].includes(n.type)) n = n.expression;
  return n;
};
const propName = (m) => (m.computed ? (m.property.type === "Literal" ? m.property.value : null) : m.property.name);

const NATIVE_MODULE = /^(@capacitor|@[^/]+\/capacitor|capacitor)/;
const isNativeImport = (node) => node?.type === "ImportExpression" && node.source.type === "Literal"
  && typeof node.source.value === "string" && NATIVE_MODULE.test(node.source.value);
const awaitedNativeImport = (node) => node?.type === "AwaitExpression" && isNativeImport(node.argument);
const isPluginName = (name) => /^[A-Z]/.test(name) && name !== "Capacitor";

const noPluginProxyPromise = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      proxy: "`{{name}}` is a Capacitor plugin proxy: it answers `then`, so a promise resolved with it calls Plugin.then() and never settles. Box it (`{ plugin }`). CLAUDE.md, Native platforms.",
    },
  },
  create(context) {
    const proxies = new Set();
    const nativeModules = new Set();
    const addPattern = (pattern) => {
      if (pattern?.type === "Identifier") { nativeModules.add(pattern.name); return; }
      if (pattern?.type !== "ObjectPattern") return;
      for (const p of pattern.properties) {
        if (p.type === "Property" && p.value.type === "Identifier" && isPluginName(p.value.name)) proxies.add(p.value.name);
      }
    };
    const isRegisterPlugin = (n) => n?.type === "CallExpression" && calleeName(n) === "registerPlugin";
    const proxyName = (expr) => {
      const e = unwrapExpr(expr);
      if (e?.type === "Identifier" && proxies.has(e.name)) return e.name;
      if (e?.type === "MemberExpression" && e.object.type === "Identifier" && nativeModules.has(e.object.name)
        && !e.computed && isPluginName(e.property.name)) return e.property.name;
      if (isRegisterPlugin(e)) return "registerPlugin(…)";
      return null;
    };
    const resolvesPromise = (fn) => {
      if (fn.async) return true;
      const call = fn.parent;
      return call?.type === "CallExpression" && call.arguments[0] === fn && call.callee.type === "MemberExpression"
        && !call.callee.computed && call.callee.property.name === "then";
    };
    const thenParam = (fn) => {
      const call = fn.parent;
      if (call?.type === "CallExpression" && call.callee.type === "MemberExpression" && isNativeImport(call.callee.object)
        && fn.params[0]?.type === "Identifier") nativeModules.add(fn.params[0].name);
    };
    const check = (fn, expr, node) => {
      const name = resolvesPromise(fn) && proxyName(expr);
      if (name) context.report({ node, messageId: "proxy", data: { name } });
    };
    const fnEnter = (fn) => {
      thenParam(fn);
      if (fn.type === "ArrowFunctionExpression" && fn.expression) check(fn, fn.body, fn.body);
    };
    return {
      ImportDeclaration(node) {
        if (!NATIVE_MODULE.test(node.source.value)) return;
        for (const s of node.specifiers) if (s.type === "ImportSpecifier" && isPluginName(s.local.name)) proxies.add(s.local.name);
      },
      VariableDeclarator(node) {
        if (isRegisterPlugin(node.init) && node.id.type === "Identifier") proxies.add(node.id.name);
        if (awaitedNativeImport(node.init)) addPattern(node.id);
      },
      AssignmentExpression(node) {
        if (isRegisterPlugin(node.right) && node.left.type === "Identifier") proxies.add(node.left.name);
      },
      FunctionDeclaration: fnEnter,
      FunctionExpression: fnEnter,
      ArrowFunctionExpression: fnEnter,
      ReturnStatement(node) {
        const fn = enclosingFunctions(node)[0];
        if (fn && node.argument) check(fn, node.argument, node);
      },
      CallExpression(node) {
        const c = node.callee;
        if (c.type === "MemberExpression" && c.object.type === "Identifier" && c.object.name === "Promise"
          && propName(c) === "resolve") {
          const name = proxyName(node.arguments[0]);
          if (name) context.report({ node, messageId: "proxy", data: { name } });
        }
      },
    };
  },
};

const LABEL_ATTRS = new Set(["aria-label", "aria-labelledby", "title"]);
const BUTTONS = new Set(["button", "Button"]);
const isEmptyString = (v) => v?.type === "Literal" && typeof v.value === "string" && !v.value.trim();
const isBlank = (c) => (c.type === "JSXText" && !c.value.trim())
  || (c.type === "JSXExpressionContainer" && c.expression.type === "Literal" && typeof c.expression.value === "string" && !c.expression.value.trim());
const iconButtonLabel = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      label: "Icon-only button needs an aria-label (aria-pressed too if it toggles): a screen reader announces it as just \"button\". CLAUDE.md, Conventions.",
    },
  },
  create(context) {
    const icons = new Set();
    const isIcon = (child) => child.type === "JSXElement" && child.openingElement.name.type === "JSXIdentifier"
      && icons.has(child.openingElement.name.name);
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "lucide-react") return;
        for (const s of node.specifiers) if (s.type === "ImportSpecifier") icons.add(s.local.name);
      },
      JSXElement(node) {
        const open = node.openingElement;
        if (open.name.type !== "JSXIdentifier" || !BUTTONS.has(open.name.name)) return;
        if (open.attributes.some((a) => a.type === "JSXSpreadAttribute"
          || (a.name.type === "JSXIdentifier" && LABEL_ATTRS.has(a.name.name) && !isEmptyString(a.value)))) return;
        const kids = node.children.filter((c) => !isBlank(c));
        if (kids.length && kids.every(isIcon)) context.report({ node: open, messageId: "label" });
      },
    };
  },
};

const noRawButton = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      raw: "A hand-made <button> drifts in size, colour and focus ring: use a primitive from src/components/ui/ (Button, TextButton, Chip, Segmented, RowButton, RadioRow, RadioTile). A bespoke control says why in an oxlint-disable comment. docs/design-system.md.",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "button") context.report({ node, messageId: "raw" });
      },
    };
  },
};

export default {
  meta: { name: "local" },
  rules: {
    "max-comment-lines": maxCommentLines,
    "build-plan-style": buildPlanStyle,
    "supabase-check-error": supabaseCheckError,
    "dynamic-import-catch": dynamicImportCatch,
    "modal-dismissable": modalDismissable,
    "no-parse-or-zero-in-onchange": noParseOrZeroInOnChange,
    "no-summed-haversine": noSummedHaversine,
    "hr-samples-through-expand": hrSamplesThroughExpand,
    "forbid-file": forbidFile,
    "no-arbitrary-design-values": noArbitraryDesignValues,
    "no-raw-palette": noRawPalette,
    "no-plugin-proxy-promise": noPluginProxyPromise,
    "icon-button-label": iconButtonLabel,
    "no-raw-button": noRawButton,
  },
};
