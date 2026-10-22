/**
 * Render regression test.
 *
 * The browser is the only place these components normally run, and this session
 * has no browser control — so this test renders them in Node against a minimal
 * React runtime. It exists because a `const` referenced from a `useMemo`
 * dependency array *above* its own declaration (a temporal dead zone) shipped
 * once: `node --check` cannot see it, and the slot system's only outward sign
 * was `active: false` on an occupant.
 *
 *   node test/render.mjs
 *
 * It loads the real `client.js` through its own `window.__ModuleLoader__`
 * handshake, drives `apply()` with a stub Cordis context to capture the
 * registered components, and then renders them. `fetch` is forwarded to the real
 * Host route, so the data path the components actually use is exercised too.
 *
 * The React stand-in is deliberately small: a component is a plain function, a
 * function element is invoked eagerly, and hook cells persist per component
 * identity so a second pass sees the state the first pass's effects produced.
 */

import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { parseSshConfig } from "../environments.js";
import { mkdtemp, readFile } from "node:fs/promises";
import vm from "node:vm";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ *
 * A minimal React
 * ------------------------------------------------------------------ */

const cells = new Map();
let frames = [];
let pathCounts = new Map();
let pendingEffects = [];
/**
 * Forces a specific `useState` initial value for the next render, so a branch
 * that a click normally reaches (the sidebar tab's mode) can be rendered
 * deterministically. Cleared by every ordinary render.
 */
let stateSeeds = null;

function useCell() {
  const frame = frames[frames.length - 1];
  const index = frame.index++;
  if (frame.cells[index] === undefined) frame.cells[index] = {};
  return frame.cells[index];
}

function renderComponent(type, props) {
  // React refuses an element whose type is neither a tag name nor a component,
  // and a component that crashes here is exactly what the Host reports as an
  // abdicated slot occupant (`active: false`). Without this check the harness
  // cheerfully rendered `h({...})` and hid a real crash.
  if (typeof type !== "string" && typeof type !== "function") {
    throw new TypeError(`invalid element type: ${Object.prototype.toString.call(type)}`);
  }
  const parent = frames.length > 0 ? frames[frames.length - 1].path : "";
  const path = `${parent}/${type.name || "anon"}`;
  const occurrence = (pathCounts.get(path) ?? 0) + 1;
  pathCounts.set(path, occurrence);
  const key = `${path}#${occurrence}`;

  let frame = cells.get(key);
  if (frame === undefined) {
    frame = { path, index: 0, cells: [] };
    cells.set(key, frame);
  }
  frame.index = 0;
  frames.push(frame);
  try {
    return type(props);
  } finally {
    frames.pop();
  }
}

const React = {
  Fragment: Symbol("Fragment"),
  createElement(type, props, ...children) {
    const merged = { ...(props ?? {}) };
    if (children.length === 1) merged.children = children[0];
    else if (children.length > 1) merged.children = children;
    if (typeof type === "function") return renderComponent(type, merged);
    return { type, props: merged };
  },
  useState(initial) {
    const cell = useCell();
    if (!("value" in cell)) {
      // Keyed by String(initial) so a null-initial state (the live tile selection)
      // is reachable as well as a string one (the sidebar tab's mode).
      const seeded = stateSeeds !== null ? stateSeeds.get(String(initial)) : undefined;
      cell.value = seeded !== undefined ? seeded : typeof initial === "function" ? initial() : initial;
    }
    return [
      cell.value,
      (next) => {
        cell.value = typeof next === "function" ? next(cell.value) : next;
      },
    ];
  },
  useMemo: (compute) => compute(),
  useCallback: (fn) => fn,
  useEffect(fn) {
    pendingEffects.push(fn);
  },
  useRef(initial) {
    const cell = useCell();
    if (!("ref" in cell)) cell.ref = { current: initial ?? null };
    return cell.ref;
  },
  useSyncExternalStore(_subscribe, get) {
    return get();
  },
  memo: (fn) => fn,
};

/** One render pass: fresh traversal bookkeeping, effects collected for later. */
function render(type, props, seeds = null) {
  frames = [];
  pathCounts = new Map();
  pendingEffects = [];
  stateSeeds = seeds;
  let tree;
  try {
    tree = React.createElement(type, props);
  } finally {
    stateSeeds = null;
  }
  return { tree, effects: pendingEffects.slice() };
}

/** Every host element in the produced tree, in order. */
function flatten(node, out = []) {
  if (node === null || node === undefined || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) flatten(child, out);
    return out;
  }
  out.push(node);
  flatten(node.props?.children, out);
  return out;
}

/** Host elements carrying an exact class token — `sh-row` must not match `sh-row-title`. */
const hostElements = (tree, className) =>
  flatten(tree).filter(
    (node) =>
      typeof node.type === "string" &&
      typeof node.props?.className === "string" &&
      node.props.className.split(/\s+/).includes(className),
  );

/** The concatenated text under a node, so a failure can quote what rendered. */
function textOf(node) {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node === null || node === undefined || typeof node !== "object") return "";
  return textOf(node.props?.children);
}

/* ------------------------------------------------------------------ *
 * The Host half, so `load()` has something real to talk to
 * ------------------------------------------------------------------ */

/**
 * Keep this plugin's own files out of the real ones.
 *
 * The environment file remembers which machine the panel is pointed at, and this
 * test reads the real session stores on purpose. Pointing both at the same place
 * made the suite depend on the person's last switch: the day a remote host
 * became a saved environment, `list` began failing on a dead tunnel instead of on
 * what was being tested. Only pins, the hook spool and the chosen environment
 * move — `sessions/` stays real.
 */
process.env.DSH_SESSION_HUB_HOME = await mkdtemp(join(tmpdir(), "dsh-session-hub-state-"));

/** Stand-in for the Host's session store, so a session handed to the panel has somewhere to render. */
const viewSessions = [];
const fakeSessions = {
  create(id, options) {
    const events = [];
    const session = {
      id: id ?? `session-${viewSessions.length + 1}`,
      header: { id: id ?? `session-${viewSessions.length + 1}`, ...(options?.meta ?? {}) },
      events,
      append(type, data, opts) {
        events.push({ type, data, opts });
        return { type, data };
      },
    };
    viewSessions.push(session);
    return session;
  },
};

const host = await import("../index.js");
let route = null;
host.apply({
  connection: { fetch: { register: (registered) => { route = registered; } } },
  effect: (callback) => {
    const dispose = callback();
    return () => {
      if (typeof dispose === "function") dispose();
    };
  },
  get: (name) => (name === "sessions" ? fakeSessions : undefined),
});
assert.ok(route !== null, "the Host half must register its route");

const realFetch = globalThis.fetch;
/** The bundle runs inside a vm sandbox, so `fetch` has to be handed to it too. */
/**
 * One synthetic running agent, so the live branch renders the same content on
 * every machine instead of depending on what happens to be running here.
 */
const FAKE_LIVE = {
  key: "claude:/tmp/render-fixture.jsonl",
  agent: "claude",
  agentLabel: "Claude Code",
  title: "render fixture session",
  project: "render-fixture",
  cwd: "/tmp/render-fixture",
  file: "/tmp/render-fixture.jsonl",
  sessionId: "00000000-0000-4000-8000-000000000000",
  resumeCommand: "claude --resume 00000000-0000-4000-8000-000000000000",
  input: "the prompt that started it",
  output: "the latest thing it said",
  phase: "working",
  at: Date.now(),
  source: "store",
  pid: 4242,
  startedAt: Date.now() - 5 * 60 * 1000,
  elapsedMs: 5 * 60 * 1000,
  model: "selftest-provider/selftest-model",
  models: {
    "selftest-provider/selftest-model": { input: 4719, output: 235, cacheRead: 1024, cacheWrite: 0, total: 5978 },
    "selftest-provider/other-model": { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, total: 1100 },
  },
  tokens: { input: 5719, output: 335, cacheRead: 1024, cacheWrite: 0, total: 7078 },
  pending: { kind: "approval", label: "plugin_manager", count: 1 },
  cpuPercent: 12.5,
  rssKb: 512 * 1024,
};

/**
 * A second running agent with no separate process to measure — a DSH session
 * lives inside this one. It exists so the "nothing to report" branch is
 * asserted rather than assumed: that tile must show no resource row at all.
 */
const FAKE_LIVE_PLAIN = {
  ...FAKE_LIVE,
  key: "dsh:/tmp/render-fixture-inapp.jsonl",
  agent: "dsh",
  agentLabel: "DSH",
  title: "in-app session",
  sessionId: "00000000-0000-4000-8000-000000000001",
  pid: null,
  startedAt: null,
  elapsedMs: null,
  model: null,
  models: null,
  tokens: null,
  pending: null,
  cpuPercent: null,
  rssKb: null,
};

const FAKE_MESSAGES = {
  ok: true,
  agent: "claude",
  agentLabel: "Selftest Agent",
  title: "selftest conversation",
  cwd: "/tmp/selftest",
  model: "selftest-provider/selftest-model",
  models: null,
  key: "selftest",
  total: 5,
  truncated: false,
  messages: [
    { role: "user", text: "第一个请求", at: "2026-10-02 10:00", collapsed: null },
    { role: "assistant", text: "先看一下\n\n> tool: `Read`", at: "2026-10-02 10:01", collapsed: null },
    {
      role: "assistant",
      text: [
        "第一个**最终回答**，带 `行内代码`。",
        "",
        "```js",
        "const answer = 42;",
        "```",
        "",
        "- 第一点",
        "- 第二点",
        "",
        "[安全链接](https://example.com/x) 与 [危险链接](javascript:alert(1))",
      ].join("\n"),
      at: "2026-10-02 10:02",
      collapsed: null,
    },
    {
      // What a widget handed the model: not a turn by either speaker, and the
      // reason the reader has a third kind at all.
      role: "context",
      source: "visualization",
      text: '```json\n{"path":"/tmp/…/conversation-ui-demo.html","state":{"project":"coffee","committed":true}}\n```',
      at: "2026-10-02 10:03",
      collapsed: null,
    },
    { role: "compacted", text: "CTX-SUMMARY-这段应该初始隐藏", at: "2026-10-02 10:30", collapsed: 2735 },
    { role: "user", text: "第二个请求", at: "2026-10-02 11:00", collapsed: null },
    { role: "assistant", text: "第二个最终回答", at: "2026-10-02 11:01", collapsed: null },
  ],
};

/**
 * When set, the client is told the panel is pointed at another machine.
 *
 * Only the `environment` answer is faked: every other operation still reaches
 * the real Host route, so the data path stays real. This is what makes the
 * client's remote-only branches — which are exactly the ones that must not fall
 * back to opening something local — reachable in a test at all.
 */
let answerAsRemote = false;
/** Answer `list` with one row that has nothing that can open it (see below). */
let answerListAsBlocked = false;
/** Overrides the reported active environment, so one render can be a dial-in. */
let envActive = null;
/**
 * A `list` that is refused while the machine is still being dialled, and answers
 * once it has: `"refused"` then `"answered"` is the case where a reader races the
 * switch, which is every switch.
 */
let answerListAsConnecting = null;
/** Every `list` the client sent, so a retry can be counted rather than assumed. */
let listCalls = 0;
/** What each of those was answered with, in order (see `answerListAsConnecting`). */
const listModes = [];

/**
 * Every `open` op the client sent, in order.
 *
 * The local/remote question ("does this click go to the Host, or is it taken
 * here?") is a question about what was *asked*, so it is asserted on this rather
 * than on the toast text: the toast lives in a component whose cells the stub
 * keeps, which makes a second read of it a read of the first.
 */
const openCalls = [];

const stubFetch = async (url, init) => {
  if (String(url).includes("/api/session-hub")) {
    const payload = (() => {
      try {
        return JSON.parse(init?.body ?? "{}");
      } catch {
        return {};
      }
    })();
    if (payload.op === "environment" && answerAsRemote) {
      return Response.json({
        ok: true,
        active: { id: "fake", kind: "remote", label: "Fake", alias: "fake", reachable: true, error: null, ...(envActive ?? {}) },
        environments: [
          { id: "local", kind: "local", label: "本机", alias: null },
          { id: "fake", kind: "remote", label: "Fake", alias: "fake" },
        ],
        problems: [],
      });
    }
    if (payload.op === "open") openCalls.push(payload);
    // A stop is answered here so the assertion is about what was asked without
    // this machine's process table being involved at all.
    if (payload.op === "kill") {
      killCalls.push(payload);
      if (killFailure !== null) return Response.json(killFailure.body, { status: killFailure.status });
      return Response.json({ ok: true, key: payload.key, pid: 4242, agent: "claude", agentLabel: "Claude Code" });
    }
    // A native answer is answered here too, so the assertion can be about what
    // was *asked* without this machine's Terminal.app actually opening.
    if (payload.op === "open" && payload.native === true) {
      return Response.json({ ok: true, kind: "terminal", terminal: "Terminal", command: "native", sessionId: "s" });
    }
    if (payload.op === "open" && answerOpenAsCmxFailed !== null) {
      return Response.json({
        ok: true,
        kind: "cmux-failed",
        reason: answerOpenAsCmxFailed,
        command: answerOpenAsCommand ?? "claude --resume abc",
        cwd: "/tmp",
        sessionId: "s",
        environment: "fake",
      });
    }
    if (payload.op === "open" && answerOpenAsCommand !== null && payload.launch !== true) {
      return Response.json({ ok: true, kind: "terminal-command", command: answerOpenAsCommand, cwd: "/tmp", sessionId: "s" });
    }
    // The row the panel used to offer a button for and then refuse: a session
    // that belongs to an application on another machine, where the agent server
    // cannot run either. The Host sends the facts and no ways at all — the words
    // belong to the client, and the client is what this exercises.
    if (payload.op === "list") {
      listCalls += 1;
      listModes.push(answerListAsConnecting);
    }
    if (payload.op === "list" && answerListAsConnecting === "refused") {
      return Response.json({ ok: false, code: "connecting", error: "resolving fake…" });
    }
    if (payload.op === "list" && answerListAsConnecting === "answered") {
      return Response.json({
        ok: true,
        generatedAt: Date.now(),
        runningCount: 0,
        cmux: false,
        pins: [],
        agents: [{ id: "dsh", label: "DSH" }],
        sessions: [
          {
            // A DSH row on purpose: an earlier section of this file clicks the
            // DSH agent filter, and a row of another agent would be filtered out
            // of `visible` and never render at all.
            key: "dsh:/tmp/after-the-wait.jsonl",
            agent: "dsh",
            agentLabel: "DSH",
            title: "came back after the wait",
            project: "after-the-wait",
            cwd: "/tmp/after-the-wait",
            file: "/tmp/after-the-wait/session.v4.jsonl.zstd",
            sessionId: "after-the-wait-1",
            createdAt: Date.now() - 60_000,
            updatedAt: Date.now() - 60_000,
            bytes: 10,
            messages: 1,
            partial: false,
            subagent: false,
            depth: 0,
            resumeCommand: null,
            ways: [],
            blocked: null,
          },
        ],
      });
    }
    if (payload.op === "list" && answerListAsBlocked) {
      return Response.json({
        ok: true,
        runningCount: 0,
        cmux: true,
        pins: [],
        sessions: [
          {
            key: "dsh:/tmp/blocked-dsh.jsonl",
            agent: "dsh",
            agentLabel: "DSH",
            title: "belongs to that machine",
            project: "215workspace",
            cwd: "/home/jiakui.zhang/215workspace",
            file: "/home/jiakui.zhang/.dsh/sessions/x/session.v4.jsonl.zstd",
            sessionId: "blocked-dsh-1",
            createdAt: Date.now() - 60_000,
            updatedAt: Date.now() - 60_000,
            bytes: 10,
            messages: 1,
            partial: false,
            subagent: false,
            depth: 0,
            resumeCommand: null,
            ways: [],
            // Facts only: the client owns the wording, and there is no second
            // half to explain now that the ACP server is gone.
            blocked: { clientOwned: true, remote: true },
          },
        ],
      });
    }
    if (payload.op === "preview") {
      return Response.json({ ok: true, runningCount: 2, sessions: [FAKE_LIVE, FAKE_LIVE_PLAIN] });
    }
    // The reader's shape is asserted here, so it is supplied here: one turn with
    // working-out, one compaction, one plain exchange.
    if (payload.op === "messages") {
      return Response.json(FAKE_MESSAGES);
    }
    return route.fetch(new Request("http://127.0.0.1/api/session-hub", init));
  }
  return realFetch(url, init);
};
globalThis.fetch = stubFetch;

/* ------------------------------------------------------------------ *
 * Load client.js exactly the way the browser module table does
 * ------------------------------------------------------------------ */

const source = await readFile(new URL("../client.js", import.meta.url), "utf8");
let factory = null;
const loadedIds = [];
const window = {
  // `useEscape` listens on the window; without this a dialog that renders fine
  // in a browser throws in the sandbox.
  addEventListener: () => {},
  removeEventListener: () => {},
  __ModuleLoader__: {
    load: ({ id, factory: register }) => {
      loadedIds.push(id);
      factory = register;
    },
  },
};
// `File` has to be handed in too: the drag payload builds one, and without it
// the sandbox throws where a browser would not.
vm.runInNewContext(source, { window, console, fetch: stubFetch, setTimeout, clearTimeout, setInterval, clearInterval, File });

assert.deepEqual(loadedIds, ["dsh-session-hub"], "the bundle must register itself under its package name");
assert.equal(typeof factory, "function");

const plugin = factory((specifier) => {
  if (specifier === "react") return React;
  throw new Error(`unexpected require("${specifier}")`);
});
assert.equal(plugin.name, "dsh-session-hub");
// Spread into this realm: the bundle's arrays come from the vm context.
assert.deepEqual([...plugin.inject], ["slots", "locale"]);

/* ------------------------------------------------------------------ *
 * Capture what the plugin registers
 * ------------------------------------------------------------------ */

const registered = new Map();
/** The dictionaries the bundle registers, kept so the copy itself can be checked. */
const registeredLocales = new Map();
/** Keyed by slot name *and* cell key: the right-Sidebar body and its chip share one key. */
const slotId = (options) => `${options.name}#${options.key ?? options.id}`;
/**
 * Slot declarations arrive after the plugin's own apply: the real framework
 * declares a slot in a *parent* entry (ui-layout owns `shell.overlay`), so a
 * `slots.inject` callback waits for that declaration and runs later. Modelling
 * it here keeps the one call shape that must never happen — registering from
 * `apply` itself, before the slot exists — an error instead of a silent pass.
 */
const declaredSlots = new Set();
const waitingInjections = [];
const slots = {
  inject: (key, callback) => {
    waitingInjections.push(() => {
      declaredSlots.add(key);
      callback();
    });
    return () => {};
  },
  register: (options, component) => {
    if (!declaredSlots.has(options.name)) {
      throw new Error(`slot "${options.name}" is not declared (a parent entry's children table must declare it)`);
    }
    registered.set(slotId(options), component);
    return () => {};
  },
};

/**
 * This window's built-in terminal, as the client reaches it.
 *
 * Stateful on purpose: the client tells the new tab apart by snapshotting the
 * open tabs *before* asking for one, so a stub that always showed the tab would
 * make every run look like "the terminal tab did not appear".
 */
const terminalCalls = { opened: [], written: [] };
let openTerminalTabs = [];
const terminalFaces = {
  sidebarRight: {
    commandTarget: () => ({ sessionId: "selftest" }),
    openTabs: { getSnapshot: () => openTerminalTabs },
    openTabFromTarget: (kind, target) => {
      terminalCalls.opened.push({ kind, sessionId: target?.sessionId });
      openTerminalTabs = [{ id: "tab-1", kind: "terminal", sessionId: "selftest", contentId: "content-1" }];
    },
    tabDomain: { occurrence: () => ({ navigation: { getSnapshot: () => ({ params: {}, address: "content-1" }) } }) },
  },
  webTerminals: {
    view: () => ({
      attachmentId: "attachment-1",
      state: { getSnapshot: () => ({ writable: true }) },
      write: (text) => terminalCalls.written.push(text),
    }),
  },
};

/** When set, `open` answers with a command for the terminal instead of acting. */
let answerOpenAsCommand = null;
/** When set, `open` answers the way cmux does when it refuses, with this reason. */
let answerOpenAsCmxFailed = null;
/** Every `kill` op the client sent, in order. */
const killCalls = [];
/**
 * When set, the next `kill` answers this way instead. Used with a 500 to hold the
 * one thing the route does that the client must not misreport: a server-side
 * throw still carries `{ok:false, error}` in the body, and the reason in it is
 * the whole message.
 */
let killFailure = null;

function makeContext() {
  const ctx = {
    slots,
    effect: (fn) => {
      const disposer = typeof fn === "function" ? fn() : undefined;
      return () => {
        if (typeof disposer === "function") disposer();
      };
    },
    inject: (names, fn) => {
      const scope = makeContext();
      for (const name of names) {
        if (name === "sidebarRightTabs") scope.sidebarRightTabs = { register: () => () => {} };
        if (name === "uiWorkspace") scope.uiWorkspace = undefined;
        if (name === "sidebarRight") scope.sidebarRight = terminalFaces.sidebarRight;
        if (name === "webTerminals") scope.webTerminals = terminalFaces.webTerminals;
      }
      fn(scope);
    },
    locale: {
      register: (namespace, dictionaries) => {
        registeredLocales.set(namespace, dictionaries);
        return () => {};
      },
      bind: () => (key) => key,
    },
    get: () => undefined,
  };
  return ctx;
}

plugin.apply(makeContext());
assert.ok(registered.size === 0, "apply() must not register into a slot before the framework declares it");

// The layout declares the plugin's slots, which runs the waiting contributions.
for (const run of waitingInjections.splice(0)) run();

const expected = [
  "sidebar.footer.action#session-hub",
  "shell.overlay#session-hub-panel",
  "shell.overlay#session-hub-confirm",
  "shell.overlay#session-hub-spawn",
  "shell.overlay#session-hub-preview",
  "shell.overlay#session-hub-config",
  "shell.overlay#session-hub-hosts",
  "shell.overlay#session-hub-ways",
  "shell.overlay#session-hub-fallback",
  "shell.overlay#session-hub-kill",
  "conversation.composer.dock#session-hub-bridge",
  "sidebar.right.pane.tab#dsh-session-hub",
  "sidebar.right.pane.tab.title#dsh-session-hub",
];
for (const id of expected) assert.ok(registered.has(id), `apply() must register "${id}"`);
assert.equal(registered.size, expected.length, "apply() must not register anything else");
console.log(`registered ${registered.size} components`);


/* ------------------------------------------------------------------ *
 * Render everything that can render
 * ------------------------------------------------------------------ */

const SidebarTab = registered.get("sidebar.right.pane.tab#dsh-session-hub");
const TabTitle = registered.get("sidebar.right.pane.tab.title#dsh-session-hub");
const Overlay = registered.get("shell.overlay#session-hub-panel");
const Confirm = registered.get("shell.overlay#session-hub-confirm");
const Spawn = registered.get("shell.overlay#session-hub-spawn");
const Preview = registered.get("shell.overlay#session-hub-preview");
const Config = registered.get("shell.overlay#session-hub-config");
const Hosts = registered.get("shell.overlay#session-hub-hosts");
const Fallback = registered.get("shell.overlay#session-hub-fallback");
const Kill = registered.get("shell.overlay#session-hub-kill");
const Bridge = registered.get("conversation.composer.dock#session-hub-bridge");
assert.equal(typeof SidebarTab, "function");
assert.equal(typeof TabTitle, "function");
assert.equal(typeof Overlay, "function");
assert.equal(typeof Confirm, "function");
assert.equal(typeof Spawn, "function");
assert.equal(typeof Preview, "function");
assert.equal(typeof Config, "function");
assert.equal(typeof Hosts, "function");
assert.equal(typeof Fallback, "function");
assert.equal(typeof Kill, "function");
assert.equal(typeof Bridge, "function");

// The bridge and the confirm dialog are legitimately null-rendering here.
assert.equal(render(Confirm, {}).tree, null, "no pending delete means no dialog");
assert.equal(render(Spawn, {}).tree, null, "no pending project means no spawn dialog");
assert.equal(render(Preview, {}).tree, null, "no selected session means no reader");
assert.equal(render(Config, {}).tree, null, "the config editor is closed by default");
assert.equal(render(Hosts, {}).tree, null, "the machine manager is closed by default");
assert.equal(render(Fallback, {}).tree, null, "no cmux refusal means no fallback prompt");
assert.equal(render(Kill, {}).tree, null, "nothing to stop means no confirmation");
assert.equal(render(Bridge, { sessionId: "s", inputActions: null }).tree, null, "the bridge renders nothing");
// `Overlay` is gated on its store, which starts closed.
assert.equal(render(Overlay, {}).tree, null, "the overlay is closed by default");
// The chip is a small leaf component.
assert.ok(render(TabTitle, {}).tree !== null, "the tab chip must render");

// The first pass runs the component bodies with no data yet, which is exactly
// where a temporal-dead-zone reference in a dependency array throws.
const first = render(SidebarTab, { sessionId: "selftest", inputActions: null });
assert.ok(first.tree !== null, "the sidebar tab must render a tree");

// Run the effects the first pass scheduled — `load()` fetches the real inventory.
// Their cleanups matter: the live-state poll leaves an interval behind.
const cleanups = [];
for (const effect of first.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}

// The first `list` of a process walks every session store, so give it room and
// re-render until the data lands rather than guessing at one delay.
let second = null;
for (let attempt = 0; attempt < 10; attempt += 1) {
  // A scan reads every session's store, so leave room for a whole one: rendering
  // in a tight loop just issues another scan before the last has answered, and
  // then nothing ever settles.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  second = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  for (const effect of second.effects) {
    const cleanup = effect();
    if (typeof cleanup === "function") cleanups.push(cleanup);
  }
  if (hostElements(second.tree, "sh-group-head").length > 0) break;
}
assert.ok(second !== null, "the second pass must produce a tree");

// One more pass: state an effect wrote (the group collapse default) only shows
// on the render after it ran.
second = render(SidebarTab, { sessionId: "selftest", inputActions: null });
for (const effect of second.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}

const rows = hostElements(second.tree, "sh-row");
const groups = hostElements(second.tree, "sh-group-head");
const carets = hostElements(second.tree, "sh-caret-btn");
const pins = hostElements(second.tree, "sh-pin-btn");

if (process.env.RENDER_DEBUG === "1") {
  for (const node of flatten(second.tree)) {
    if (typeof node.type === "string") console.log(`  <${node.type} class="${node.props?.className ?? ""}"> ${JSON.stringify(textOf(node).slice(0, 60))}`);
  }
}
const said = hostElements(second.tree, "sh-empty").map(textOf).join(" | ");
assert.ok(groups.length > 0, `the second pass must render project groups — the panel said: ${JSON.stringify(said)}`);
assert.ok(rows.length > 0, "the second pass must render session rows");
assert.ok(pins.length >= rows.length, "every row must offer a pin toggle");

// The row cap is part of the contract: a group opens on its newest page.
const perGroup = new Map();
for (const row of rows) {
  perGroup.set(row, (perGroup.get(row) ?? 0) + 1);
}
console.log(`rendered: ${groups.length} group headers, ${rows.length} rows, ${carets.length} disclosure toggles, ${pins.length} pin toggles`);

// The right Sidebar tab must offer both modes, and the project header must keep
// its controls on the header line rather than wrapping them below it.
const modes = hostElements(second.tree, "sh-modes");
assert.equal(modes.length, 1, "the sidebar tab must render exactly one mode switch");
assert.equal(hostElements(second.tree, "sh-chip").filter((node) => modes[0].props.children.includes(node)).length, 2, "the switch must hold two modes");
assert.equal(hostElements(second.tree, "sh-group-line").length, 0, "the stray group separator must be gone");
const groupActions = hostElements(second.tree, "sh-group-actions");
assert.ok(groupActions.length > 0, "every project header must carry its controls");
assert.equal(groupActions.length, groups.length, "one control cluster per project header");
for (const cluster of groupActions) {
  const controls = flatten(cluster).filter((node) => node.type === "button");
  const titles = controls.map((control) => String(control.props.title ?? ""));
  assert.ok(
    controls.every((control) => typeof control.props.title === "string" && control.props.title !== ""),
    `every project control needs a tooltip: ${JSON.stringify(titles)}`,
  );
  // Pin and delete are always offered. The other two need a project directory on
  // *this* machine: a session whose workspace is gone (or that never had one) has
  // nothing to open in an editor and nowhere to start a new session, and the
  // header must not offer a button that can only fail.
  assert.ok(
    titles.includes("pinProject") || titles.includes("unpinProject"),
    `every project header must be pinnable: ${JSON.stringify(titles)}`,
  );
  assert.ok(titles.includes("removeGroup"), `and removable: ${JSON.stringify(titles)}`);
  assert.ok(
    controls.length === 2 || controls.length === 4,
    `a project header offers pin and delete, plus editor and new-session when the directory exists: ${JSON.stringify(titles)}`,
  );
  if (controls.length === 4) {
    assert.ok(
      titles.includes("openInVscode") && titles.includes("newSession"),
      `the other two are the editor and a new session: ${JSON.stringify(titles)}`,
    );
  } else {
    assert.ok(
      !titles.includes("openInVscode") && !titles.includes("newSession"),
      `a group with no directory must not offer a button that needs one: ${JSON.stringify(titles)}`,
    );
  }
}

// Every project header states when that project was last touched, so a
// collapsed group still says how recent it is.
const groupTimes = hostElements(second.tree, "sh-group-time");
assert.equal(groupTimes.length, groups.length, "every project header must show its last-activity time");
for (const node of groupTimes) {
  const text = textOf(node);
  assert.ok(text.length > 0 && text !== "\u2014", `a project time must be a real reading: ${JSON.stringify(text)}`);
  assert.ok(
    typeof node.props.title === "string" && node.props.title.length > 0,
    "the project time must explain itself on hover",
  );
}

// ---- what a drag actually carries ----------------------------------
// A dropped `File` has no path — the browser never gives a synthetic file one —
// so the composer could only ever show its name, and the agent got an export
// instead of the store its own agent wrote. The payload is therefore the
// artifact path written as a reference, plus the prompt that says to read it.
// This drives the real handler against the real Host route and inspects it.
const dragRow = rows[0];
assert.ok(dragRow, "a row is needed to test the drag payload");

// Hover first: `dragstart` cannot await, so the hand-off has to be cached
// before the drag begins. That ordering is the whole point of the prefetch.
const transferFor = (captured) => ({
  effectAllowed: null,
  items: { add: (file) => captured.files.push(file) },
  setData: (type, value) => {
    if (type === "text/plain") captured.plain = value;
  },
});

dragRow.props.onPointerEnter();
const captured = { plain: null, files: [] };
for (let attempt = 0; attempt < 40; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  captured.plain = null;
  captured.files.length = 0;
  dragRow.props.onDragStart({ dataTransfer: transferFor(captured) });
  // The Host's own prompt is the signal the prefetch landed; the fallback is
  // the one-line `@path` form, so waiting for the long form is what proves the
  // ordering was exercised rather than skipped.
  if (typeof captured.plain === "string" && captured.plain.includes("\n")) break;
}

assert.equal(typeof captured.plain, "string", "a drag must set a text payload");
assert.ok(
  captured.plain.includes("@"),
  `the payload must cite the store as a reference: ${captured.plain.slice(0, 160)}`,
);
assert.ok(
  !/\(history still loading/.test(captured.plain),
  "a drag must never carry the old loading placeholder",
);
assert.equal(captured.files.length, 0, "a drag must not attach a nameless file blob");
assert.ok(captured.plain.length > 0, "the payload must not be empty");
console.log(`drag: ${captured.plain.split("\n")[0].slice(0, 90)}`);

// ---- the `@` button and a drag must produce the same thing ----------
// They are the same verb: one payload, one resolver. The button used to write a
// native DSH mention that arrived as plain text (`@[label](dsh-session:…)`) and
// so carried no path at all; now it asks the Host for the same hand-off the drag
// carries. The bug this guards is subtler than a wrong string, though: a caret
// insertion can be *refused* by the composer (revision moved, phase locked), and
// the old helper read a promise as a boolean — `=== true` — so the refusal was
// swallowed and a whole-draft fallback ran invisibly. These drive the real
// handler with a stub composer that refuses, to prove the fallback is chosen and
// reported rather than silently dropped.
const firstRow = rows[0];
assert.ok(firstRow, "a row is needed to test the `@` button");

/** A composer stub whose caret insertion is refused, recording the calls. */
function stubComposer(answer) {
  const calls = { insert: 0, set: [], rev: 0 };
  return {
    calls,
    actions: {
      captureInsertion: () => ({ start: 0, end: 0, draftRev: calls.rev++ }),
      insertText: () => {
        calls.insert += 1;
        return answer;
      },
      setDraft: (text) => calls.set.push(text),
    },
  };
}

/** The row's `@` button, from a tree rendered with a given composer face. */
function atButtonIn(tree) {
  const row = hostElements(tree, "sh-row")[0];
  assert.ok(row, "the sidebar must render a row");
  const button = flatten(row).find(
    (node) => typeof node.type === "string" && node.type === "button" && flatten(node).some((n) => n.props?.children === "@"),
  );
  assert.ok(button, "the row must carry its `@` reference button");
  return button;
}

{
  const stub = stubComposer(false);
  const tree = render(SidebarTab, { sessionId: "selftest", inputActions: stub.actions }).tree;
  await atButtonIn(tree).props.onClick();
  assert.equal(stub.calls.insert, 2, "a refused caret insertion must be retried once");
  assert.equal(stub.calls.set.length, 1, "and then the draft must be replaced instead");
  assert.ok(
    stub.calls.set[0].includes("@"),
    `the replacement must still carry the reference: ${stub.calls.set[0].slice(0, 120)}`,
  );
  console.log("at: refused caret insertion fell back to the draft, with the reference intact");
}

{
  // The boolean reading was the actual defect: a thenable satisfies `!== false`,
  // so it must count as accepted rather than trigger a redundant replacement.
  const stub = stubComposer(Promise.resolve(true));
  const tree = render(SidebarTab, { sessionId: "selftest", inputActions: stub.actions }).tree;
  await atButtonIn(tree).props.onClick();
  assert.equal(stub.calls.insert, 1, "a thenable answer must be accepted on the first attempt");
  assert.equal(stub.calls.set.length, 0, "and must not trigger the whole-draft fallback");
  console.log("at: a promise-answering composer is accepted, not mistaken for a refusal");
}

{
  // And the happy path must insert at the caret without touching the draft.
  const stub = stubComposer(true);
  const tree = render(SidebarTab, { sessionId: "selftest", inputActions: stub.actions }).tree;
  await atButtonIn(tree).props.onClick();
  assert.equal(stub.calls.insert, 1, "an accepted insertion must not be retried");
  assert.equal(stub.calls.set.length, 0, "and must not replace the draft");
  console.log("at: the `@` button inserts at the caret when the composer accepts");
}

// Only the topmost group opens by default; the rest start collapsed, or a
// corpus of hundreds of sessions across dozens of projects is just noise.
const opened = groups.filter((head) =>
  flatten(head).some(
    (node) => typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes("sh-group-arrow-open"),
  ),
);
assert.equal(opened.length, 1, "exactly one project must be expanded on open");
assert.equal(hostElements(second.tree, "sh-rowlist").length, 1, "only the expanded group may render rows");
assert.ok(rows.length > 0, "the expanded group must render its page");
assert.ok(rows.length <= 400, "the render must stay bounded by paging");

// No element may carry a NaN or an `undefined` child where text belongs.
for (const node of flatten(second.tree)) {
  if (typeof node.props?.className !== "string") continue;
  if (node.props.className.includes("sh-row-title")) {
    assert.ok(typeof node.props.children === "string", "a row title must be a string");
    assert.ok(!node.props.children.includes("undefined"), `a row title leaked undefined: ${node.props.children}`);
  }
}

// ---- the live mode: same verbs, same drag --------------------------
// Reached by seeding the mode state, since a click cannot be dispatched here.
// The preview payload is synthetic so this asserts the same thing everywhere.
// Hook cells are cleared first: a seed only applies to a state's first render.
cells.clear();
const liveSeeds = new Map([
  ["sessions", "live"],
  // Seed the tile selection too: a click cannot be dispatched here, and the
  // detail panel is only reachable through it.
  ["null", FAKE_LIVE.key],
]);
let live = render(SidebarTab, { sessionId: "selftest", inputActions: null }, liveSeeds);
for (const effect of live.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
for (let attempt = 0; attempt < 20; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 50));
  live = render(SidebarTab, { sessionId: "selftest", inputActions: null }, liveSeeds);
  if (hostElements(live.tree, "sh-lp-card").length > 0) break;
}

const tiles = hostElements(live.tree, "sh-tile");
assert.equal(tiles.length, 2, "every running agent must render a tile");
assert.equal(tiles[0].props.draggable, true, "a tile must drag into the composer");
assert.equal(typeof tiles[0].props.onDragStart, "function");
assert.equal(typeof tiles[0].props.onPointerEnter, "function", "a tile must prefetch on hover");
assert.equal(tiles[0].props.role, "button", "a tile must be clickable and focusable");
assert.ok(
  flatten(tiles[0]).some((node) => node.props?.className === "sh-tile-badge sh-tile-badge-wait"),
  "a session waiting on approval must be badged on its tile",
);
// What a running agent is costing belongs on the tile that says what it is
// doing, and the kilobytes the process table reports must read as memory.
const resourceRows = hostElements(live.tree, "sh-tile-res");
assert.equal(resourceRows.length, 1, "only the session with its own process reports resources");
assert.ok(flatten(tiles[0]).includes(resourceRows[0]), "and that row is on that session's tile");
const resourceText = textOf(resourceRows[0]);
assert.ok(resourceText.includes("12.5%"), `the tile must show CPU: ${resourceText}`);
assert.ok(resourceText.includes("512 MB"), `the tile must show resident memory: ${resourceText}`);
assert.ok(
  hostElements(tiles[1], "sh-tile-res").length === 0,
  "a session with no separate process must show no resource row, not a zero",
);
// The title is what makes a tile useful: without it the grid only says that
// something is running, not what.
const tileTitleNodes = flatten(live.tree).filter(
  (node) => typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes("sh-tile-title"),
);
assert.equal(tileTitleNodes.length, 2, "every tile must carry the session title");
assert.equal(textOf(tileTitleNodes[0]), FAKE_LIVE.title, "the tile must show that session's own title");
assert.equal(textOf(tileTitleNodes[1]), FAKE_LIVE_PLAIN.title, "and the plain one its own");
assert.ok(
  flatten(live.tree).some((node) => typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes("sh-tile-head")),
  "a tile must lay its agent and duration out on a head row",
);

// The detail panel is what a click opens; the selection is seeded above.
// A tile jumps straight out, so the grid answers "where is it" without a detour
// through the detail panel — and that click must not also select the tile. The
// session with a process of its own also offers the stop control there.
const tileButtons = flatten(tiles[0]).filter((node) => node.type === "button");
assert.equal(tileButtons.length, 2, "a live tile must offer a quick jump and, with a pid, a stop");
const jump = tileButtons.find((node) => !/sh-icon-btn-danger/.test(node.props.className));
assert.ok(jump !== undefined, "the tile must keep its quick jump");
assert.ok(
  typeof jump.props.title === "string" && jump.props.title !== "",
  "the jump needs a tooltip, because the same icon means focus or resume",
);
const stop = tileButtons.find((node) => /sh-icon-btn-danger/.test(node.props.className));
assert.ok(stop !== undefined, "a session with its own process must be stoppable from the tile");
assert.equal(stop.props.title, "killSession", "the stop control must say what it does");
assert.equal(
  flatten(tiles[1]).filter((node) => node.type === "button").length,
  1,
  "a session with no process of its own must offer no stop control",
);
let jumpStopped = false;
jump.props.onClick({ stopPropagation: () => { jumpStopped = true; } });
assert.equal(jumpStopped, true, "the jump must not also toggle the tile selection");
let stopStopped = false;
stop.props.onClick({ stopPropagation: () => { stopStopped = true; } });
assert.equal(stopStopped, true, "the stop control must not also toggle the tile selection");

const detail = hostElements(live.tree, "sh-lp-card");
assert.equal(detail.length, 1, "selecting a tile must render its detail panel");
assert.equal(detail[0].props.draggable, true, "the detail panel must drag too");

const liveActions = hostElements(live.tree, "sh-lp-actions");
assert.equal(liveActions.length, 1, "the detail panel must carry its own action cluster");
const liveButtons = flatten(liveActions[0]).filter((node) => node.type === "button");
assert.equal(liveButtons.length, 4, "the detail panel must offer continue, resume, stop and close");
for (const button of liveButtons) assert.equal(typeof button.props.title, "string", "each action needs a tooltip");

// Every fact the detail panel exists for must actually be on it.
const lineText = hostElements(live.tree, "sh-lp-v").map(textOf);
// Labels as well as values: the per-model rows put the model name in the label
// and its usage in the value, so reading only the values hides the name.
const joined = [...lineText, ...hostElements(live.tree, "sh-lp-k").map(textOf)].join(" | ");
assert.ok(joined.includes(FAKE_LIVE.cwd), `the detail must show the directory: ${joined}`);
assert.ok(/5m/.test(joined), `the detail must show how long it has been up: ${joined}`);
// CPU and memory are the same process row's other two columns, so they belong
// next to the uptime and must be formatted, not printed raw.
assert.ok(joined.includes("12.5%"), `the detail must show CPU usage: ${joined}`);
assert.ok(joined.includes("512 MB"), `the detail must show resident memory: ${joined}`);
for (const label of ["tokIn", "tokOut", "tokTotal"]) {
  assert.ok(joined.includes(label), `the detail must break the token total down: ${joined}`);
}
assert.ok(joined.includes("7.1k") || joined.includes("7078"), `the detail must show the total it spent: ${joined}`);
// A session that switched models must name each one and show its own usage.
assert.ok(joined.includes(FAKE_LIVE.model), `the detail must name the model in effect: ${joined}`);
assert.ok(
  joined.includes("selftest-provider/other-model"),
  `the detail must show every model the session used, not only the last: ${joined}`,
);
assert.ok(joined.includes("plugin_manager"), `the detail must name what it waits on: ${joined}`);
assert.deepEqual(
  lineText.slice(-2),
  [FAKE_LIVE.input, FAKE_LIVE.output],
  "the detail must still show the input and the latest output",
);
const kinds = hostElements(live.tree, "sh-lp-kind").map(textOf);
assert.equal(kinds.length, 1, "the detail must state its source");
assert.ok(kinds[0].length > 0, `the source line must not be empty: ${JSON.stringify(kinds[0])}`);
assert.ok(
  flatten(detail[0]).some((node) => typeof node.props?.className === "string" && node.props.className.includes("sh-lp-mono")),
  "the directory must be rendered as a path, not prose",
);
console.log(`live: 2 tiles, 1 detail panel, ${liveButtons.length} actions, drag enabled, CPU/memory shown, source stated`);

/* ------------------------------------------------------------------ *
 * Stopping a running agent
 * ------------------------------------------------------------------ */

/**
 * The live view's other verb: `SIGTERM` to the process the tile is about.
 *
 * The confirmation is the point — a kill is not undoable — so the assertions are
 * that the stop control opens a dialog carrying the pid and the agent's name,
 * that *nothing* is signalled before the confirmation, and that confirming asks
 * the Host for exactly this session's key.
 */
assert.equal(killCalls.length, 0, "opening a tile must not signal anything");
stop.props.onClick({ stopPropagation: () => {} });
const stopPrompt = render(Kill, {});
for (const effect of stopPrompt.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
assert.ok(stopPrompt.tree !== null, "the stop control must open a confirmation");
assert.ok(
  textOf(stopPrompt.tree).includes(FAKE_LIVE.title),
  `the confirmation must name the session it stops: ${textOf(stopPrompt.tree)}`,
);
assert.ok(
  textOf(stopPrompt.tree).includes("killBody"),
  "the confirmation must say what signal it sends and to which process",
);
assert.equal(killCalls.length, 0, "a rendered confirmation must not have signalled anything yet");

const confirmStop = flatten(stopPrompt.tree).find((node) => node.type === "button" && textOf(node) === "killAction");
assert.ok(confirmStop !== undefined, "the confirmation must offer the stop itself");
confirmStop.props.onClick();
await new Promise((resolve) => setTimeout(resolve, 250));
assert.equal(killCalls.length, 1, "confirming must ask the Host once");
assert.equal(killCalls[0].key, FAKE_LIVE.key, "and it must ask for the session whose tile was clicked");
console.log("live/stop: the pid's session is named, nothing is signalled before the confirmation, and the Host is asked once");

// A Host-side throw is answered as `{ok:false, error}` with a 500, and the body
// is the message. Throwing on the status alone is what once turned a precise
// "the agent exited (127 — npx: not found) during initialize" into "HTTP 500".
killFailure = { status: 400, body: { ok: false, code: "in-use", error: 'session "session-80a11642" is already owned by an active write handle' } };
stop.props.onClick({ stopPropagation: () => {} });
const failedPrompt = render(Kill, {});
flatten(failedPrompt.tree)
  .find((node) => node.type === "button" && textOf(node) === "killAction")
  .props.onClick();
await new Promise((resolve) => setTimeout(resolve, 250));
const failedAgain = render(Kill, {});
assert.ok(
  textOf(failedAgain.tree).includes("already owned by an active write handle"),
  `a 500 with a reason must show the reason, not the status: ${textOf(failedAgain.tree)}`,
);
assert.ok(
  !textOf(failedAgain.tree).includes("HTTP 500"),
  "the status code is not the message",
);
killFailure = null;
console.log("live/stop: a failure status still shows what the Host actually said");

// ---- the reader -----------------------------------------------------
// The payload is synthetic (see FAKE_MESSAGES), so the assertions below describe
// a shape rather than whatever this machine happens to hold.
const titleNode = flatten(rows[0]).find(
  (node) => typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes("sh-row-title-open"),
);
assert.ok(titleNode, "a row title must open the reader");
assert.equal(typeof titleNode.props.onClick, "function");
assert.equal(typeof titleNode.props.title, "string", "and say so on hover");
titleNode.props.onClick();

let reader = render(Preview, {});
for (const effect of reader.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
for (let attempt = 0; attempt < 40; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  reader = render(Preview, {});
  if (hostElements(reader.tree, "sh-turn").length > 0) break;
}

const turns = hostElements(reader.tree, "sh-turn");
assert.ok(turns.length > 0, "the reader must render the session's turns");
assert.equal(hostElements(reader.tree, "sh-read-body").length, 1, "and scroll inside its own body");
assert.ok(hostElements(reader.tree, "sh-turn-user").length > 0, "user turns must be marked as such");
for (const who of hostElements(reader.tree, "sh-turn-who").map(textOf)) {
  assert.ok(who.length > 0, "every turn must name its speaker");
}

// ---- what the app handed the model is not something either speaker said ----
const contextTurns = hostElements(reader.tree, "sh-turn-context");
assert.equal(contextTurns.length, 1, "an app context turn must be rendered as its own kind");
assert.ok(hostElements(reader.tree, "sh-turn-dot-context").length === 1, "and carry its own mark");
{
  const spoken = hostElements(reader.tree, "sh-turn-context").flatMap((node) => flatten(node).map(textOf).join(" "));
  const said = spoken.join("\n");
  assert.ok(!said.includes("you"), `it must not be attributed to the person, got: ${said}`);
  // `t()` in this sandbox answers with the key when no dictionary is registered,
  // so the label is asserted as the key it asks for rather than as copy.
  assert.ok(said.includes("appContext"), `it must name what it was, got: ${said}`);
  assert.ok(said.includes("coffee"), "and its payload must stay readable");
}
const prose = hostElements(reader.tree, "sh-turn-text").map(textOf).join("\n");
assert.ok(!/^>\s*tool:/m.test(prose), "no raw tool line may be left in what was said");
assert.ok(prose.includes("第一个"), "the agent's answer must be shown");

// ---- one turn is a request plus its answer ---------------------------
const turnGroups = hostElements(reader.tree, "sh-turn-group");
assert.equal(turnGroups.length, 4, "a request, a compaction, an app context and a second request are four turns");
assert.ok(
  !prose.includes("CTX-SUMMARY"),
  "a compaction summary starts hidden — it is a seam, not something that was said",
);

const toggles = hostElements(reader.tree, "sh-steps-toggle");
assert.equal(toggles.length, 2, "one turn has working-out and one is a compaction");
for (const toggle of toggles) {
  assert.equal(typeof toggle.props.onClick, "function");
  assert.equal(typeof toggle.props.title, "string", "the toggle needs a tooltip");
  assert.equal(toggle.props["aria-expanded"], false, "and starts collapsed");
}

const before = hostElements(reader.tree, "sh-turn").length;
toggles[0].props.onClick();
await new Promise((resolve) => setTimeout(resolve, 400));
reader = render(Preview, {});
assert.ok(
  hostElements(reader.tree, "sh-turn").length > before,
  "opening the working-out must reveal the messages it was hiding",
);

const compactionToggle = hostElements(reader.tree, "sh-steps-toggle").find((node) =>
  flatten(node).some((child) => typeof child.props?.className === "string" && child.props.className.includes("sh-compacted-label")),
);
assert.ok(compactionToggle, "the compaction must be its own labelled seam");
compactionToggle.props.onClick();
await new Promise((resolve) => setTimeout(resolve, 400));
reader = render(Preview, {});
assert.ok(
  hostElements(reader.tree, "sh-turn-text").map(textOf).join("\n").includes("CTX-SUMMARY"),
  "opening the compaction must show what the context was replaced with",
);
assert.ok(
  hostElements(reader.tree, "sh-compacted-count").length > 0,
  "and how much it folded away",
);
// ---- markdown is rendered, not printed raw ---------------------------
// A transcript is prose: code, lists and emphasis are the shape of what an agent
// said, and showing the asterisks instead of the emphasis makes it unreadable.
const all = flatten(reader.tree);
assert.ok(hostElements(reader.tree, "sh-md-code").length > 0, "inline code must be rendered");
assert.ok(all.some((node) => node.type === "strong"), "bold must be rendered as emphasis");
assert.ok(hostElements(reader.tree, "sh-md-list").length > 0, "a list must become a list");
assert.equal(
  all.filter((node) => node.type === "li").length,
  2,
  "two bullets must become two items",
);
// Two fences in this transcript now: the answer's own code block, and the
// payload the widget handed over — which is fenced on purpose, because a state
// snapshot reflowed into prose is a state snapshot nobody can read back.
const pre = hostElements(reader.tree, "sh-md-pre");
assert.equal(pre.length, 2, "each fenced block must become exactly one code block");
const answerPre = pre.find((node) => textOf(node).includes("const answer = 42;"));
const statePre = pre.find((node) => textOf(node).includes("committed"));
assert.ok(answerPre !== undefined, "the answer's code must survive the fence");
assert.ok(
  flatten(answerPre).some((node) => textOf(node) === "js"),
  "and label its language",
);
assert.ok(statePre !== undefined, "and so must the app's payload");

// Links are rendered, but only for schemes we will actually hand to the OS: a
// transcript holds whatever the session quoted, `javascript:` included.
const links = all.filter((node) => node.type === "a");
assert.equal(links.length, 1, `only the safe link may become a link: ${JSON.stringify(links.map((l) => l.props.href))}`);
assert.equal(links[0].props.href, "https://example.com/x");
assert.equal(links[0].props.rel, "noreferrer", "an external link must not carry the opener");
assert.equal(links[0].props.target, "_blank");
assert.ok(
  !all.some((node) => node.type === "a" && /^javascript:/i.test(String(node.props?.href ?? ""))),
  "a javascript: URL must never become a link",
);
assert.ok(
  hostElements(reader.tree, "sh-turn-text").map(textOf).join("\n").includes("危险链接"),
  "an unlinkable URL must still show its text, just not as a link",
);
console.log(`markdown: ${pre.length} code block(s), ${links.length} link(s), 1 unsafe URL kept as text`);

console.log(`turns: ${turnGroups.length} grouped, ${toggles.length} collapsible seams`);

// Every turn says when it happened.
const stamps = hostElements(reader.tree, "sh-turn-at").map(textOf);
assert.ok(stamps.length > 0, "turns must show their time");
for (const stamp of stamps) {
  assert.match(stamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, `a turn time must be a readable stamp: ${stamp}`);
}
// The reader names the model it is showing, beside the agent.
const readerModel = hostElements(reader.tree, "sh-read-model");
assert.equal(readerModel.length, 1, "the reader must name the model");
assert.ok(textOf(readerModel[0]).length > 0, "and the name must not be empty");
assert.equal(typeof readerModel[0].props.title, "string", "with a tooltip");

/* ---- the way picker -------------------------------------------------- */
// Driven the way a person drives it: press the row's open button and see whether
// the picker appears. A row with exactly one way must NOT ask — that would be a
// click in the way — so the walk stops at the first row that does ask.
{
  const WayDialog = registered.get("shell.overlay#session-hub-ways");
  let picker = null;
  let asked = 0;

  for (const row of rows.slice(0, 12)) {
    // The open button is the one whose tooltip comes from `sessionOpenTitle`:
    // with the fake `t` that is the raw key, so match on those rather than on a
    // translation nobody can depend on.
    const openButton = hostElements(row, "sh-icon-btn").find((node) =>
      /^(resumeIn|openInDsh|focusIn)/.test(String(node.props.title ?? "")),
    );
    if (openButton === undefined || typeof openButton.props.onClick !== "function") continue;
    asked += 1;
    // With the event, because that is what a click is: the picker anchors itself
    // to the button that was pressed instead of dimming the window.
    openButton.props.onClick({
      currentTarget: { getBoundingClientRect: () => ({ left: 240, bottom: 320, width: 22 }) },
    });
    const view = render(WayDialog, {});
    for (const effect of view.effects) {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
    if (hostElements(view.tree, "sh-way").length > 0) {
      picker = view;
      break;
    }
  }

  assert.ok(picker !== null, "a row with more than one way must open the picker");
  const buttons = hostElements(picker.tree, "sh-way");
  assert.ok(buttons.length >= 2, `the picker must list every way, got ${buttons.length}`);
  assert.ok(
    !buttons.some((button) => textOf(button).includes("wayChat")),
    "the chat way is gone with the ACP half, and must not be offered",
  );
  for (const button of buttons) {
    assert.equal(typeof button.props.title, "string", "each way needs a tooltip");
    assert.ok(textOf(button).length > 0, "and a label a person can read");
  }
  assert.equal(hostElements(picker.tree, "sh-backdrop").length, 1, "it must be a dismissible dialog");
  // Floating, not modal: the backdrop must not dim anything, and the panel must
  // be placed at the click rather than centred.
  const backdrop = hostElements(picker.tree, "sh-backdrop")[0];
  assert.ok(
    String(backdrop.props.className).includes("sh-backdrop-clear"),
    "the ways picker must not dim the window it floats over",
  );
  const pop = hostElements(picker.tree, "sh-pop")[0];
  assert.ok(pop !== undefined, "the picker must be a floating panel");
  assert.equal(pop.props["aria-modal"], "false", "and must not claim to be modal");
  assert.ok(/min\(240px/.test(String(pop.props.style?.left)), `it must land under the clicked button, got ${pop.props.style?.left}`);
  assert.ok(/min\(326px/.test(String(pop.props.style?.top)), `just below it, got ${pop.props.style?.top}`);
  console.log(`ways: the picker listed ${buttons.length} ways after ${asked} row(s)`);
}


// ---- every interactive control explains itself ------------------------
// Walked over everything that actually rendered, not over the source: a source
// grep cannot see which branch ran, and its window cuts off mid-props.
const buttons = flatten(second.tree).filter((node) => node.type === "button");
assert.ok(buttons.length > 0, "the panel must render buttons");
const bare = buttons.filter((node) => typeof node.props?.title !== "string" || node.props.title === "");
if (bare.length > 0) {
  const where = bare
    .map((node) => `${String(node.props?.className ?? "?")}[${JSON.stringify(textOf(node).slice(0, 24))}]`)
    .join(", ");
  assert.equal(bare.length, 0, `${bare.length} of ${buttons.length} buttons have no tooltip: ${where}`);
}
console.log(`tooltips: all ${buttons.length} rendered buttons explain themselves`);

// ---- which model answered last ---------------------------------------
// Read from the end of each store during the scan, so it is on the row itself
// rather than only in the live detail panel.
const models = hostElements(second.tree, "sh-row-model");
assert.ok(models.length > 0, "a row must name the model that answered last");
for (const chip of models) {
  const name = textOf(chip);
  assert.ok(name.length > 0, "the model name must not be empty");
  assert.equal(chip.props.title, name, "and must be readable in full on hover, since the row truncates it");
}
console.log(`model: ${models.length} rows name their model`);

// ---- the agent signs itself in the row head -------------------------
// The short tag replaces a plain-text name that sat among the hover actions and
// read as a stray label there.
const tags = hostElements(second.tree, "sh-agent-tag");
assert.ok(tags.length > 0, "rows must carry the agent tag");
const tagClasses = tags.map((tag) => String(tag.props.className));
for (const tag of tags) {
  assert.equal(typeof tag.props.title, "string", "the tag must name the agent in full on hover");
  assert.ok(tag.props.title.length > 0, "and the name must not be empty");
  assert.ok(
    ["claude", "codex", "gemini", "pi", "dsh", "opencode"].includes(textOf(tag)),
    `the tag must read as the agent id, not an abbreviation: ${JSON.stringify(textOf(tag))}`,
  );
}
assert.ok(
  tagClasses.every((cls) => /sh-agent-dot-[a-z]+/.test(cls)),
  "the tag must take its colour from the agent's own class rather than a second palette",
);
assert.ok(
  tagClasses.every((cls) => !cls.split(/\s+/).includes("sh-agent-dot")),
  "and only the colour class — the sizing one would make it a dot again",
);
assert.equal(
  hostElements(second.tree, "sh-row-agent").length,
  0,
  "the old plain-text label must be gone from the action cluster",
);
console.log(`tag: ${tags.length} agent tags in the row head`);

// ---- the config editor ----------------------------------------------
// A click cannot be dispatched, but the node carries its handler, and the
// component reads its open state from a store — so calling the handler is
// exactly what the seat does. This is the only route to a state that a click
// normally reaches, and it must not throw: a TDZ or a bad hook order here is
// what leaves the slot occupant `active: false` in the real app.
const configChips = flatten(second.tree).filter(
  (node) => node.type === "button" && textOf(node) === "configMode",
);
assert.ok(configChips.length >= 1, "the panel must offer a way into the config editor");
configChips[0].props.onClick();

const dialog = render(Config, {});
assert.ok(dialog.tree !== null, "an opened config editor must render");
assert.equal(hostElements(dialog.tree, "sh-card-config").length, 1, "it must render in its own wider frame");
for (const effect of dialog.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}

// The list is fetched from the real Host, so give it the same room the scan gets.
let filled = dialog;
for (let attempt = 0; attempt < 6; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 400));
  filled = render(Config, {});
  for (const effect of filled.effects) {
    const cleanup = effect();
    if (typeof cleanup === "function") cleanups.push(cleanup);
  }
  if (hostElements(filled.tree, "sh-config-file").length > 0) break;
}
const configFiles = hostElements(filled.tree, "sh-config-file");
assert.ok(configFiles.length > 0, "the config editor must list the declared files");
const configGroups = hostElements(filled.tree, "sh-config-agent-name");
assert.ok(configGroups.length >= 4, `every agent that declares config must be grouped: ${configGroups.length}`);

// Opening a file is the other half. The first file in the catalogue is DSH's
// credential store, which is deliberately masked until it is revealed — so this
// asserts the mask first, then the reveal, then an ordinary file.
const credentials = configFiles.find((node) => textOf(node).startsWith(".credentials.yaml"));
assert.ok(credentials !== undefined, "the credential store must be listed");

/**
 * Click, wait for the request the click starts, then render.
 *
 * Effects are deliberately *not* run here. This harness has no dependency
 * comparison and no `useCallback` memoisation, so the panel's one-shot load
 * effect would re-run on every pass and clear the selection the click just
 * made. Real React does not re-run it — the dependencies are `[load, envId]` and
 * neither changed — so rendering without effects is the faithful comparison.
 */
const afterClick = async (node, delay = 600) => {
  node.props.onClick();
  await new Promise((resolve) => setTimeout(resolve, delay));
  return render(Config, {});
};

const masked = await afterClick(credentials);
assert.equal(hostElements(masked.tree, "sh-config-editor").length, 0, "a credential file must not be shown just because it was opened");
const reveal = flatten(masked.tree).find((node) => node.type === "button" && textOf(node) === "configReveal");
assert.ok(reveal !== undefined, "a masked file must offer a way to reveal it");

const editor = await afterClick(reveal, 150);
const revealed = hostElements(editor.tree, "sh-config-editor");
assert.equal(revealed.length, 1, "revealing must open exactly one editor");
assert.ok(revealed[0].props.value.length > 0, "the revealed editor must hold the file's body");
assert.equal(typeof revealed[0].props.onChange, "function", "and must be editable");
assert.ok(hostElements(editor.tree, "sh-config-file").length === 0, "the list must give way to the editor");

// And an ordinary file opens directly, with no reveal step.
const back = flatten(editor.tree).find((node) => node.type === "button" && textOf(node).startsWith("‹ "));
assert.ok(back !== undefined, "the editor must offer a way back to the list");
const listed = await afterClick(back, 150);
const settings = hostElements(listed.tree, "sh-config-file").find((node) => textOf(node).startsWith("settings.json"));
assert.ok(settings !== undefined, "an ordinary file must be listed");
const ordinaryEditor = await afterClick(settings);
const ordinary = hostElements(ordinaryEditor.tree, "sh-config-editor");
assert.equal(ordinary.length, 1, "an ordinary file must open directly");
assert.ok(ordinary[0].props.value.includes("{"), "a JSON config must be readable as text");
console.log(`config: ${configGroups.length} agent groups, ${configFiles.length} files, ${ordinary[0].props.value.length} chars in settings.json`);

/* ------------------------------------------------------------------ *
 * A remote DSH session must not be opened as a local one
 * ------------------------------------------------------------------ */

/**
 * The client's DSH shortcut hands a session to *this* machine's workspace
 * registry. On a remote environment that is the worst possible answer: it opens
 * a local session with a remote id, which looks like it worked.
 *
 * The two branches are told apart by which toast they produce. This harness has
 * no `uiWorkspace` at all, so the local shortcut reports `failed`; going to the
 * Host instead reports `openNone`. Neither is a real outcome — the point is
 * *which* one happens.
 */
const dshOpenButton = (tree) =>
  flatten(tree).find(
    (node) => node.type === "button" && node.props?.title === "openInDsh",
  );

/**
 * A rendered DSH row to click.
 *
 * Three things have to be true, and all three are things a person does rather
 * than special cases for the test: the tab has to be in list mode (the live-view
 * section left it on the live view), the list has to be filtered to dsh (the
 * first page happens to be claude and codex), and each group has to be opened
 * (the list collapses all but one).
 *
 * Everything comes from a **fresh** render, and the inventory is refetched: the
 * live-view section clears the hook cells on purpose so its seed takes effect,
 * which wipes the panel's loaded sessions too — and a handler captured from a
 * tree built before that writes to an orphaned cell, so nothing would happen.
 */
async function findDshRow() {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 500));
  const runEffects = (tree) => {
    for (const effect of tree.effects) {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
  };

  let tree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  const listMode = flatten(tree.tree).find((node) => node.type === "button" && textOf(node) === "modeList");
  if (listMode !== undefined) listMode.props.onClick();
  tree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  runEffects(tree);

  for (let attempt = 0; attempt < 10 && hostElements(tree.tree, "sh-group-head").length === 0; attempt += 1) {
    await tick();
    tree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
    runEffects(tree);
  }
  assert.ok(hostElements(tree.tree, "sh-group-head").length > 0, "the list must load again after the cells were cleared");

  const chip = flatten(tree.tree).find((node) => node.type === "button" && textOf(node).startsWith("DSH"));
  assert.ok(chip !== undefined, "the agent filter must offer dsh");
  chip.props.onClick();
  tree = render(SidebarTab, { sessionId: "selftest", inputActions: null });

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const collapsed = hostElements(tree.tree, "sh-group-head").filter((node) => node.props?.["aria-expanded"] === false);
    if (collapsed.length === 0) break;
    for (const head of collapsed) head.props.onClick();
    tree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  }
  const button = dshOpenButton(tree.tree);
  // The row that button belongs to, so the picker can be checked against *this*
  // row rather than against whatever an earlier click left in the store.
  const row = hostElements(tree.tree, "sh-row").find((candidate) => flatten(candidate).includes(button));
  const title = row === undefined ? null : textOf(hostElements(row, "sh-row-title")[0] ?? row);
  return { tree, button, title };
}

/**
 * Open a row the way a person does.
 *
 * Press its open control, and when the row asks which way — it does whenever
 * more than one exists, and a cmux session has a focus way beside the terminal
 * one — pick the terminal way. The picker reads whatever the click left in the
 * store, so what is clicked here is always this row's own list.
 */
async function openViaTerminal(button, title = null) {
  button.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 240, bottom: 320, width: 22 }) } });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const WayDialog = registered.get("shell.overlay#session-hub-ways");
  const picker = render(WayDialog, {});
  for (const effect of picker.effects) {
    const cleanup = effect();
    if (typeof cleanup === "function") cleanups.push(cleanup);
  }
  const terminal = hostElements(picker.tree, "sh-way").find((node) => textOf(node).includes("terminal"));
  // One way means the click went straight through: no picker was opened, and the
  // store still holds whatever an earlier click left in it.
  if (terminal === undefined) return;
  // So the picker that is on screen must be *this* row's. Its header is
  // "agent · title"; clicking a stale card's way would open a second window for a
  // session nobody asked about.
  const header = hostElements(picker.tree, "sh-sub")[0];
  if (title !== null && header !== undefined && !textOf(header).includes(title)) return;
  terminal.props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 80));
}

// A DSH row has exactly one way here — hand it to the DSH window — so it must
// not ask which way, and the click must be taken locally rather than sent to a
// Host that would only refuse it.
{
  const row = await findDshRow();
  assert.ok(row.button !== undefined, "a DSH row must offer an open control");
  assert.ok(
    String(row.button.props.title).includes("openInDsh"),
    `a local DSH row's only way is the DSH window: ${row.button.props.title}`,
  );

  const opensBeforeLocal = openCalls.length;
  row.button.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 240, bottom: 320, width: 22 }) } });
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(
    openCalls.length,
    opensBeforeLocal,
    "on this machine the DSH shortcut is taken locally, so the Host is never asked",
  );

  // Now the client is told it is pointed at another machine. The same click must
  // go to the Host instead: there is no local DSH window holding a session that
  // lives over there.
  answerAsRemote = true;
  let remoteTree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  for (const effect of remoteTree.effects) {
    const cleanup = effect();
    if (typeof cleanup === "function") cleanups.push(cleanup);
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
  remoteTree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  assert.ok(remoteTree.tree !== null, "the sidebar must still render on a remote environment");

  const remoteRow = await findDshRow();
  assert.ok(remoteRow.button !== undefined, "the DSH row must still offer an open control on a remote environment");
  remoteRow.button.props.onClick({
    currentTarget: { getBoundingClientRect: () => ({ left: 240, bottom: 320, width: 22 }) },
  });
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(
    openCalls.length,
    opensBeforeLocal + 1,
    `a remote environment must NOT take the local DSH shortcut — it must ask the Host, which knows the machine: ${JSON.stringify(openCalls.at(-1) ?? null)}`,
  );
  answerAsRemote = false;
  console.log("remote: a DSH session is not opened in the local DSH; the Host is asked instead");
}

/* ---- a row nothing can open ------------------------------------------ */
// And the case the screenshot was: every way is gone, because the machine that
// owns the session has no interpreter to run its server either. "No button" is
// only an answer if the row *says* why — otherwise a session that cannot be
// opened looks exactly like a session that broke.
{
  answerListAsBlocked = true;
  // Polled rather than sampled once: the real store holds hundreds of sessions,
  // and a list that was already in flight can land *after* this stub and put real
  // rows on screen. The row is matched by its title, so a clobbering list is a
  // reason to ask again, not a wrong assertion.
  let view = null;
  let row = null;
  for (let attempt = 0; attempt < 20 && row === null; attempt += 1) {
    view = render(SidebarTab, { sessionId: "selftest", inputActions: null });
    for (const effect of view.effects) {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    view = render(SidebarTab, { sessionId: "selftest", inputActions: null });
    row = hostElements(view.tree, "sh-row").find((node) => textOf(node).includes("belongs to that machine")) ?? null;
  }

  assert.ok(row !== undefined, "the blocked session must still be listed — it is a record, not an error");
  // The open control says why, from the fact the Host sent: the application that
  // owns the session on the other machine.
  const button = hostElements(row, "sh-icon-btn").find((node) => String(node.props.title ?? "").includes("blocked"));
  assert.ok(
    button !== undefined,
    `the open control must carry the reason: ${hostElements(row, "sh-icon-btn").map((node) => node.props.title).join(" | ")}`,
  );
  assert.ok(String(button.props.title).includes("blockedOwned"), "naming whose session it is");

  // And the click explains rather than asking the Host for an answer the panel
  // already has — a round trip whose answer is "no" is the dead end this replaces.
  const before = openCalls.length;
  button.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 240, bottom: 320, width: 22 }) } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(openCalls.length, before, "a row with no way must not ask the Host to open it");

  // The picker is not offered either. Rendering it now shows whatever the earlier
  // click left in the store, so the assertion is about *this* row not being in it.
  const WayDialog = registered.get("shell.overlay#session-hub-ways");
  const picker = render(WayDialog, {});
  assert.ok(
    !textOf(picker.tree).includes("belongs to that machine"),
    "a row with no way must not open the picker",
  );
  answerListAsBlocked = false;
  console.log("client: a row with no way left says why, and asks nobody");
}

/* ---- the copy itself -------------------------------------------------- */
// The harness's `t` returns keys, so the words can only be checked here: both
// dictionaries must carry the same keys with the same placeholders. A `{label}`
// on one side and `{name}` on the other is a translation that renders a literal
// brace to somebody.
{
  const dictionaries = registeredLocales.get("session-hub");
  assert.ok(dictionaries !== undefined, "the bundle must register its dictionaries");
  const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  const missingInZh = Object.keys(dictionaries.en).filter((key) => !(key in dictionaries.zh));
  const missingInEn = Object.keys(dictionaries.zh).filter((key) => !(key in dictionaries.en));
  assert.deepEqual(missingInZh, [], "every English key must have a Chinese one");
  assert.deepEqual(missingInEn, [], "and the other way round");
  const mismatched = Object.keys(dictionaries.en).filter(
    (key) => JSON.stringify(placeholders(dictionaries.en[key])) !== JSON.stringify(placeholders(dictionaries.zh[key])),
  );
  assert.deepEqual(mismatched, [], "the two dictionaries must agree on every placeholder");
  assert.ok(dictionaries.zh.blockedOwned.includes("{agent}"), "the agent's name is a placeholder, filled by the row that has it");
  for (const gone of ["blockedChat", "chatHeld", "wayChat", "waysChatNote", "chatOpened", "acpSend", "acpStop", "permissionTitle"]) {
    assert.ok(!(gone in dictionaries.zh), `the ACP copy must be gone from the dictionaries: ${gone}`);
    assert.ok(!(gone in dictionaries.en), `and from the English one: ${gone}`);
  }
  assert.equal(
    Object.keys(dictionaries.zh).length,
    Object.keys(dictionaries.en).length,
    "one dictionary per language, the same size",
  );
  console.log(`client: ${Object.keys(dictionaries.zh).length} keys, same placeholders in both languages`);
}

/* ------------------------------------------------------------------ *
 * A machine being dialled is not a machine that failed
 * ------------------------------------------------------------------ */

// The switch lands before ssh answers, so there is a window where the Host has
// chosen a machine it cannot yet speak for. Reading that window as "unreachable"
// is a claim nobody has established — and the spinner right beside it says the
// opposite. What the panel must show is that it is still connecting.
envActive = { reachable: false, error: "resolving fake…", checking: true };
answerAsRemote = true;
let dialling = render(SidebarTab, { sessionId: "selftest", inputActions: null });
for (const effect of dialling.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
await new Promise((resolve) => setTimeout(resolve, 250));
dialling = render(SidebarTab, { sessionId: "selftest", inputActions: null });
assert.equal(
  hostElements(dialling.tree, "sh-env-progress").length,
  1,
  "a probe still in flight must render as connecting",
);
assert.equal(
  hostElements(dialling.tree, "sh-env-warn").length,
  0,
  "and must NOT be called unreachable while it is still being dialled",
);
assert.ok(
  /envConnecting/.test(textOf(hostElements(dialling.tree, "sh-env-progress-head")[0])),
  "the connecting line must name what it is doing",
);

// The same snapshot once the probe has answered: now it is a verdict, and the
// banner it belongs in is the red one.
envActive = { reachable: false, error: "ssh: Could not resolve hostname fake", checking: false };
let answered = render(SidebarTab, { sessionId: "selftest", inputActions: null });
for (const effect of answered.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
await new Promise((resolve) => setTimeout(resolve, 250));
answered = render(SidebarTab, { sessionId: "selftest", inputActions: null });
assert.equal(hostElements(answered.tree, "sh-env-warn").length, 1, "a machine that answered badly is unreachable");
assert.equal(hostElements(answered.tree, "sh-env-progress").length, 0, "and it is no longer connecting");
assert.ok(
  /Could not resolve hostname/.test(textOf(hostElements(answered.tree, "sh-env-warn-detail")[0])),
  "with ssh's own words, not a paraphrase",
);


/* ------------------------------------------------------------------ *
 * The command a Host hands back for this window's terminal
 * ------------------------------------------------------------------ */

/**
 * A command the Host hands back for this window's own terminal.
 *
 * That is no longer the panel's default — a remote open goes through cmux like
 * every other one — but the Host may still answer this way (a build whose
 * Sidebar terminal is the only drivable window), and the timing here is the part
 * that cannot be reasoned about from the source: `view.write()` is a SILENT
 * no-op until the terminal is mounted and writable, so the client polls, and a
 * test that skipped the poll would pass while the real thing did nothing.
 */
answerOpenAsCommand = `ssh -t 'pro14uu' 'exec "$SHELL" -lic "exec claude --resume abc"'`;
// On another machine even a DSH session is the Host's to open — there is no DSH
// window here holding it — so the environment is answered as remote and the click
// goes to the Host, which answers with a command for this window's terminal.
answerAsRemote = true;
let commandTree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
for (const effect of commandTree.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
await new Promise((resolve) => setTimeout(resolve, 250));
commandTree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
const commandRow = await findDshRow();
assert.ok(commandRow.button !== undefined, "the DSH row must still offer an open control");
await openViaTerminal(commandRow.button, commandRow.title);
await new Promise((resolve) => setTimeout(resolve, 400));

assert.equal(terminalCalls.opened.length, 1, "a terminal tab must be asked for exactly once");
assert.equal(terminalCalls.opened[0].kind, "terminal", "and it must be the built-in terminal kind");
assert.equal(terminalCalls.written.length, 1, "the command must be typed, not just copied");
assert.equal(terminalCalls.written[0], `${answerOpenAsCommand}\n`, "with a newline, so the shell runs it");
answerOpenAsCommand = null;
answerAsRemote = false;
console.log("terminal: a command handed back for this window is typed into its terminal tab");

/* ------------------------------------------------------------------ *
 * cmux refused: nothing else opens until the person says so
 * ------------------------------------------------------------------ */

/**
 * The panel prefers cmux, and when cmux says no, opening Terminal.app anyway is
 * exactly the second window that must not appear. What appears instead is a
 * prompt carrying cmux's own words, and its answers are the two transport
 * fallbacks: type it into this window's terminal, or ask the Host for a native
 * window. Both are asserted here because the alternative — a silent fallback —
 * is indistinguishable from "cmux worked".
 */
answerOpenAsCmxFailed = "访问被拒绝 - 只有在 cmux 内启动的进程才能连接";
// On another machine even a DSH session is the Host's to open, so the environment
// is answered as remote here — the same branch the panel takes for real.
answerAsRemote = true;
let refusalTree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
for (const effect of refusalTree.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
await new Promise((resolve) => setTimeout(resolve, 250));

const refusedRow = await findDshRow();
assert.ok(refusedRow.button !== undefined, "the DSH row must offer an open control");
await openViaTerminal(refusedRow.button, refusedRow.title);
await new Promise((resolve) => setTimeout(resolve, 250));

let refused = render(Fallback, {});
assert.ok(refused.tree !== null, "a cmux refusal must open the fallback prompt");
assert.ok(
  textOf(refused.tree).includes("访问被拒绝"),
  `the prompt must quote cmux rather than paraphrase it: ${textOf(refused.tree)}`,
);
// The panel asked for cmux; nothing may have been launched behind the prompt.
assert.equal(
  terminalCalls.opened.length,
  1,
  "a refusal must not open anything by itself — the terminal tab count must not move",
);

// "Type it into this window's terminal" is the remote-specific rung, and it is
// the same polled write the Host-driven path uses. The tab from the section above
// is closed first, because the client tells a *new* tab apart by snapshotting the
// open ones — a second run against the same tab would look like "it never
// appeared", which is the stub being right and the assertion being unfair.
openTerminalTabs = [];
const tabChoice = flatten(refused.tree).find((node) => node.type === "button" && textOf(node) === "typeInTab");
assert.ok(tabChoice !== undefined, "a remote refusal must offer this window's terminal");
tabChoice.props.onClick();
await new Promise((resolve) => setTimeout(resolve, 400));
assert.equal(terminalCalls.written.length, 2, "the fallback must type the command, not copy it");
assert.equal(terminalCalls.written[1], "claude --resume abc\n", "with the command the Host supplied");
assert.equal(render(Fallback, {}).tree, null, "a fallback that worked must close the prompt");

// And the other answer asks the Host for a native window, which is a *different*
// request: `native: true` is what skips cmux rather than retrying it.
const refusedAgainRow = await findDshRow();
assert.ok(refusedAgainRow.button !== undefined, "the DSH row must still be there to try again");
await openViaTerminal(refusedAgainRow.button, refusedAgainRow.title);
await new Promise((resolve) => setTimeout(resolve, 250));
refused = render(Fallback, {});
const nativeChoice = flatten(refused.tree).find((node) => node.type === "button" && textOf(node) === "useNative");
assert.ok(nativeChoice !== undefined, "the refusal must offer a native terminal");
nativeChoice.props.onClick();
await new Promise((resolve) => setTimeout(resolve, 250));
assert.equal(openCalls.at(-1)?.native, true, "answering with Terminal.app must ask the Host for a native window");
answerOpenAsCmxFailed = null;
answerAsRemote = false;
console.log("cmux refusal: nothing opens until the person picks a transport, and both fallbacks are reachable");

/* ------------------------------------------------------------------ *
 * The machine manager
 * ------------------------------------------------------------------ */

/**
 * The list is answered by the real Host, which reads this machine's actual
 * `~/.ssh/config` — so the assertion is that whatever aliases that file holds
 * are *offered*, not a fixed set. Row provenance is asserted too: an alias a
 * file owns is not removable from here, and a manager that did not say so would
 * look broken when "forget" did nothing.
 */
const managerEntry = flatten(render(SidebarTab, { sessionId: "selftest", inputActions: null }).tree).find(
  (node) => node.type === "button" && textOf(node) === "hostsMode",
);
assert.ok(managerEntry !== undefined, "the panel must offer a way into the machine manager");
managerEntry.props.onClick();

const manager = render(Hosts, {});
assert.ok(
  flatten(manager.tree).some((node) => node.type === "button" && node.props?.title === "close"),
  "the manager must render when opened",
);
for (const effect of manager.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}

let managerFilled = manager;
for (let attempt = 0; attempt < 8; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  managerFilled = render(Hosts, {});
  for (const effect of managerFilled.effects) {
    const cleanup = effect();
    if (typeof cleanup === "function") cleanups.push(cleanup);
  }
  if (hostElements(managerFilled.tree, "sh-hosts-row").length > 0) break;
}

const hostRows = hostElements(managerFilled.tree, "sh-hosts-row");
assert.ok(hostRows.length > 0, "the manager must list machines");
const hostText = hostRows.map(textOf).join(" | ");
const sshText = await readFile(join(homedir(), ".ssh", "config"), "utf8").catch(() => "");
const declared = parseSshConfig(sshText);
for (const host of declared) {
  assert.ok(hostText.includes(host.alias), `an alias ssh already knows must be listed: ${host.alias}`);
}
assert.ok(
  // The harness's `t` returns the key, so this is the locale key that must be
  // on the row — which is the point: a row that did not name its source would
  // make "forget" look broken on an alias a file owns.
  declared.length === 0 || hostText.includes("hostsSourceSsh"),
  "and each row must say which file it came from",
);

// The add form is how the first machine gets added at all.
const addButton = flatten(managerFilled.tree).find((node) => node.type === "button" && textOf(node) === "hostsAdd");
assert.ok(addButton !== undefined, "the manager must offer a way to add a machine");
addButton.props.onClick();
const adding = render(Hosts, {});
assert.ok(
  flatten(adding.tree).some((node) => node.type === "input" && node.props?.placeholder === "hostsAlias"),
  "opening the add form must ask for an ssh alias",
);
// The form asks for what a machine actually needs: where its home is, and where
// its own DSH keeps its store.
const placeholders = flatten(adding.tree)
  .filter((node) => node.type === "input")
  .map((node) => node.props?.placeholder);
for (const key of ["hostsLabel", "hostsHome", "hostsDshHome"]) {
  assert.ok(placeholders.includes(key), `the add form must ask for ${key}: ${JSON.stringify(placeholders)}`);
}
console.log(`hosts: ${hostRows.length} machines listed, ${declared.length} from ~/.ssh/config`);

// The half that reaches further than the banner: *reads* are refused during that
// same window (this machine's store must never be shown under another machine's
// name), and the refusal used to reach the screen as a red
// 「失败：resolving fake…」 underneath a banner still saying 「正在连接 fake…」 —
// two messages for one state, and one of them wrong. The reader waits out the
// probe instead and asks again; what is asserted here is the words that must
// never appear, and the retry that must.
//
// Last on purpose: it answers `list` itself, so any section after it would be
// reading this fixture rather than the real store.
envActive = { reachable: false, error: "resolving fake…", checking: true };
answerAsRemote = true;
answerListAsConnecting = "refused";
const listCallsBefore = listCalls;
let racing = render(SidebarTab, { sessionId: "selftest", inputActions: null });
for (const effect of racing.effects) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
// Mid-wait: the refusal has landed and the retry has not gone out yet.
await new Promise((resolve) => setTimeout(resolve, 300));
racing = render(SidebarTab, { sessionId: "selftest", inputActions: null });
const racingBodies = hostElements(racing.tree, "sh-empty").map((node) => textOf(node));
assert.ok(
  !racingBodies.some((text) => /^failed/.test(text) || /resolving fake/.test(text)),
  `a read refused while the machine is dialled must not be shown as a failure: ${JSON.stringify(racingBodies)}`,
);

// ssh answers while the reader is waiting. It asks again on its own.
envActive = { reachable: true, error: null, checking: false };
answerListAsConnecting = "answered";
await new Promise((resolve) => setTimeout(resolve, 1200));
// Polled rather than sampled: the retry lands when the retry lands, and a test
// that sampled once would be asserting the machine's speed.
let settled = null;
for (let attempt = 0; attempt < 40 && settled === null; attempt += 1) {
  const tree = render(SidebarTab, { sessionId: "selftest", inputActions: null });
  if (/came back after the wait/.test(textOf(tree.tree))) settled = tree;
  else await new Promise((resolve) => setTimeout(resolve, 100));
}
assert.ok(
  settled !== null,
  `the read that waited must come back with the answer, not with a failure: ${JSON.stringify(listModes)}`,
);
assert.equal(
  listCalls - listCallsBefore,
  2,
  "and it must have asked exactly twice: the read that raced, and the retry",
);
const settledBodies = hostElements(settled.tree, "sh-empty").map((node) => textOf(node));
assert.ok(
  !settledBodies.some((text) => /^failed/.test(text)),
  `with no failure anywhere in the panel: ${JSON.stringify(settledBodies)}`,
);
answerListAsConnecting = null;
envActive = null;
answerAsRemote = false;
console.log("environment: dialling is not failure, failure is not dialling, and a read that raced the switch waits");

// The status bar switch: in the panel footer, in the panel's words, off unless
// somebody turned it on. Its state comes over the route, so this renders until
// the answer has landed — render-only passes, so nothing else is asked.
if (process.platform === "darwin") {
  let footerTree = null;
  let toggles = [];
  for (let attempt = 0; attempt < 40 && toggles.length === 0; attempt += 1) {
    footerTree = render(SidebarTab, { sessionId: "selftest", inputActions: null }).tree;
    toggles = hostElements(footerTree, "sh-toggle");
    if (toggles.length === 0) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(toggles.length, 1, "the panel footer must offer the status bar switch");
  assert.equal(textOf(toggles[0]), "menubar", "labelled in the panel's own words");
  assert.equal(toggles[0].props.title, "menubarHint", "with the default-off explanation on hover");
  const checkbox = toggles[0].props.children?.[0];
  assert.equal(checkbox?.props?.checked, false, "and it starts off — the status bar is not something to turn off");
  console.log("status bar: a switch in the panel, off until asked for");
}

for (const cleanup of cleanups) cleanup();
globalThis.fetch = realFetch;
console.log("\nrender test: all assertions passed");
