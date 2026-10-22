/**
 * Menu bar bridge test.
 *
 * The menu bar is the one surface with two halves in two languages, so this test
 * covers both sides of the file protocol the same way the remote test covers the
 * ssh protocol: the Host half is driven with a fake dispatcher and a fake
 * spawner, and the native half is *built and run* (with `--dump`) rather than
 * trusted, because a rendering bug there has no other way to show itself.
 *
 *   node test/menubar.mjs
 *
 * The plugin's own state directory is relocated to a scratch directory, so this
 * never writes into a real `~/.dsh/session-hub/menubar`.
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

process.env.DSH_SESSION_HUB_HOME = await mkdtemp(join(tmpdir(), "dsh-session-hub-menubar-"));

const {
  buildMenubarState,
  createMenubarController,
  ensureMenubarHelper,
  helperNeedsBuild,
  menubarPaths,
  newestSdk,
  normalizeMenubarConfig,
  payloadFor,
  readMenubarCommand,
  readMenubarPreference,
  startMenubar,
  swiftcCandidates,
  validMenubarCommand,
  writeMenubarPreference,
} = await import("../menubar.js");

const equal = (actual, expected, message) => assert.equal(actual, expected, message);
const ok = (value, message) => assert.ok(value, message);

/* ------------------------------------------------------------------ *
 * 1. Off by default, and only the panel's switch changes that
 * ------------------------------------------------------------------ */

equal(normalizeMenubarConfig(undefined).stateIntervalMs, 2000, "the snapshot cadence has a default");
equal(normalizeMenubarConfig({}).commandIntervalMs, 500, "and so does the command poll");
equal(
  normalizeMenubarConfig({ menubar: { stateIntervalMs: 1 } }).stateIntervalMs,
  500,
  "an interval below the floor is clamped, so a typo cannot hammer the stores",
);
equal(
  normalizeMenubarConfig({ menubar: { stateIntervalMs: 10 ** 9 } }).stateIntervalMs,
  60000,
  "and one above the ceiling is clamped too",
);
equal(
  normalizeMenubarConfig({ menubar: "yes" }).stateIntervalMs,
  2000,
  "a non-object config is ignored rather than guessed at",
);
equal(
  "enabled" in normalizeMenubarConfig({ menubar: { enabled: true } }),
  false,
  "the profile cannot switch it on: the panel is the only switch, so there is one answer",
);

const preferencePaths = menubarPaths(join(process.env.DSH_SESSION_HUB_HOME, "menubar"));
equal(await readMenubarPreference(preferencePaths), false, "no remembered choice means off");
await writeMenubarPreference(preferencePaths, true);
equal(await readMenubarPreference(preferencePaths), true, "a remembered yes is read back");
await writeMenubarPreference(preferencePaths, false);
equal(await readMenubarPreference(preferencePaths), false, "and so is a no");

/* ---- the controller is the only thing that may start it ---- */
const controllerSpawns = [];
const controllerKills = [];
const controllerProblems = [];
const makeController = (deps = {}) =>
  createMenubarController({
    config: { menubar: { stateIntervalMs: 20, commandIntervalMs: 10 } },
    deps: {
      platform: "darwin",
      dispatch: async (payload) => (payload.op === "preview" ? { ok: true, runningCount: 0, sessions: [] } : { ok: true }),
      environmentInfo: () => ({ active: null, environments: [], problems: [] }),
      sweep: async () => [],
      ensureHelper: async () => ({ ok: true }),
      spawnHelper: (binary) => {
        controllerSpawns.push(binary);
        return { kill: () => controllerKills.push(binary) };
      },
      onProblem: (reason) => controllerProblems.push(reason),
      ...deps,
    },
  });
const waitForStatus = async (controller, predicate, message) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate(controller.status())) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for: ${message}`);
};
const waitForPreference = async (value) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if ((await readMenubarPreference(preferencePaths)) === value) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`the remembered choice never became ${value}`);
};

const off = makeController();
equal(off.status().enabled, false, "creating the controller puts nothing on the menu bar");
equal(off.status().running, false, "and starts no helper");
equal(controllerSpawns.length, 0, "which is the default this whole surface has to keep");
await off.restore();
equal(off.status().enabled, false, "restoring with no remembered yes leaves it off");

await off.setEnabled(true);
await waitForStatus(off, (s) => s.running === true, "the helper to start");
equal(off.status().enabled, true, "asking for it starts it");
equal(await readMenubarPreference(preferencePaths), true, "the yes is remembered, so a restart keeps the surface");
await off.setEnabled(false);
await waitForStatus(off, (s) => s.running === false, "the helper to stop");
equal(controllerKills.length, 1, "turning it off kills the helper");
await waitForPreference(false);
off.dispose();

const failing = makeController({ ensureHelper: async () => ({ ok: false, reason: "no swiftc found" }) });
await failing.setEnabled(true);
await waitForStatus(failing, (s) => s.starting === false, "the failed start to settle");
equal(failing.status().enabled, false, "a helper that cannot be built turns the switch back off");
equal(failing.status().problem, "no swiftc found", "and says why, in the bridge's own words");
await waitForPreference(false);
failing.dispose();

// A helper that dies on its own must not wedge the switch. The regression this
// guards: the controller kept the dead bridge's dispose, so the next "on" found
// a stale handle and spawned nothing while claiming to be on.
const children = [];
const crashy = createMenubarController({
  config: { menubar: { stateIntervalMs: 20, commandIntervalMs: 10 } },
  deps: {
    platform: "darwin",
    dispatch: async (payload) => (payload.op === "preview" ? { ok: true, runningCount: 0, sessions: [] } : { ok: true }),
    environmentInfo: () => ({ active: null, environments: [], problems: [] }),
    sweep: async () => [],
    ensureHelper: async () => ({ ok: true }),
    spawnHelper: (binary) => {
      const child = {
        binary,
        killed: false,
        exit: null,
        once(event, callback) {
          if (event === "exit") this.exit = callback;
        },
        kill() {
          this.killed = true;
        },
      };
      children.push(child);
      return child;
    },
  },
});
await crashy.setEnabled(true);
await waitForStatus(crashy, (s) => s.running === true, "the first helper");
children[0].exit();
await waitForStatus(crashy, (s) => s.enabled === false, "the crash to turn the switch off");
equal(crashy.status().problem, "the menu bar helper exited", "and to say the helper went away");
await waitForPreference(false);
await crashy.setEnabled(true);
await waitForStatus(crashy, (s) => s.running === true, "a fresh helper after the crash");
equal(children.length, 2, "turning it back on must spawn a new helper, not reuse the dead one");
await crashy.setEnabled(false);
crashy.dispose();

// macOS only: elsewhere the op refuses instead of pretending.
const notMac = createMenubarController({ deps: { platform: "linux" } });
equal(notMac.status().supported, false, "a non-macOS Host has no status bar to offer");
const refused = await notMac.setEnabled(true);
equal(refused.ok, false, "so the switch refuses rather than silently doing nothing");
notMac.dispose();

console.log("menubar: off by default, and only the panel's switch starts it");

/* ------------------------------------------------------------------ *
 * 2. The snapshot the helper reads
 * ------------------------------------------------------------------ */

const PREVIEW = {
  ok: true,
  runningCount: 2,
  // cmux is on this machine, which is what decides the *word* on the open button
  // ("在 cmux 中打开" rather than "在终端里继续").
  cmux: true,
  sessions: [
    {
      key: "claude:/tmp/a.jsonl",
      agent: "claude",
      agentLabel: "Claude Code",
      title: "a session",
      project: "work_tree_dev",
      cwd: "/Users/zakl/projects/work_tree_dev",
      pid: 4242,
      elapsedMs: 132000,
      cpuPercent: 3.2,
      rssKb: 831488,
      resumeCommand: "claude --resume abc",
      pending: null,
      // The detail popup's own facts: a model name and the last time the row did
      // anything. `blocked` is null here and set on the row below.
      model: "claude-sonnet-4-5",
      at: 1760000000000,
      blocked: null,
      jump: { kind: "app", label: "ChatGPT" },
      canOpen: true,
      // Present in a real preview and deliberately dropped from the menu
      // document: it would be rewritten every couple of seconds for nothing.
      input: "the prompt that started it",
      output: "the latest thing it said",
    },
    {
      key: "dsh:/tmp/b.jsonl",
      agent: "dsh",
      agentLabel: "DSH",
      title: "in-app",
      project: null,
      cwd: null,
      pid: null,
      elapsedMs: null,
      cpuPercent: null,
      rssKb: null,
      resumeCommand: null,
      pending: { kind: "approval", label: "bash", count: 1 },
      model: null,
      at: null,
      // A DSH row on another machine: the popup must be able to say why it has no
      // button, from facts rather than from a sentence the Host wrote.
      blocked: { clientOwned: true, remote: true },
      jump: null,
      canOpen: false,
    },
  ],
};

const ENVIRONMENTS = {
  active: { id: "pro14uu", kind: "remote", label: "pro14", reachable: true, error: null },
  environments: [
    { id: "local", kind: "local", label: "本机", alias: null },
    { id: "pro14uu", kind: "remote", label: "pro14", alias: "pro14" },
  ],
  problems: [],
};

const snapshot = buildMenubarState({ environments: ENVIRONMENTS, preview: PREVIEW, now: 1234 });
equal(snapshot.version, 2, "the document is versioned, because the helper is compiled against it");
equal(snapshot.generatedAt, 1234, "the caller's clock is what stamps it");
equal(snapshot.runningCount, 2);
equal(snapshot.sessions.length, 2);
equal(snapshot.sessions[0].input, undefined, "a preview's prose must not be copied into the menu document");
equal(snapshot.sessions[0].cpuPercent, 3.2, "the resource reading survives");
equal(snapshot.sessions[1].cpuPercent, null, "a missing reading is null, not undefined");
equal(snapshot.sessions[1].elapsedMs, null, "and so is a missing uptime");
equal(snapshot.active.id, "pro14uu", "the active machine is named");
equal(snapshot.environments.length, 2, "and the whole list comes along, for the switcher");
equal(snapshot.error, null);
equal(snapshot.sessions[0].model, "claude-sonnet-4-5", "the model travels, because the detail popup shows it");
equal(snapshot.sessions[0].at, 1760000000000, "and so does when the row last did anything");
equal(snapshot.sessions[0].blocked, null, "a row with a way to open it has nothing to explain");
equal(
  snapshot.sessions[1].blocked.clientOwned,
  true,
  "and one without carries the facts that say why, for the popup to word",
);
equal(snapshot.sessions[0].jump.label, "ChatGPT", "the popup can name where a jump goes");
equal(snapshot.sessions[0].canOpen, true, "and whether it can be opened from here at all");
equal(snapshot.sessions[1].canOpen, false, "which a DSH row on another machine cannot");
equal(snapshot.chats, undefined, "there is no conversation document any more — the ACP half is gone");
// Version 1 had one machine in it. A Host that cannot sweep — a test, an older
// composition — must still produce a document the helper draws, which is what
// this says: no machine rows, and the flat ones unchanged.
equal(snapshot.machines.length, 0, "without a sweep there are no machine rows, and the flat list is the machine");

const failed = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: { ok: false, error: "cannot reach pro14" },
  now: 5,
});
equal(failed.error, "cannot reach pro14", "an unreachable machine is reported");
equal(failed.runningCount, 0);
equal(failed.sessions.length, 0);
equal(failed.active.id, "pro14uu", "but the switcher still knows where the panel is");
console.log("menubar: snapshot shape, including the unreachable case");

/* ------------------------------------------------------------------ *
 * 2b. Every machine, which is the whole point of the panel
 * ------------------------------------------------------------------ */

// The panel shows what is running *everywhere*, so the document carries every
// machine rather than the one the panel is pointed at. The machine the panel is
// on is drawn from the live answer in the same publish, never from the sweep's
// copy of it: two surfaces disagreeing about what is running is the failure this
// plugin exists to prevent.
const MACHINES = [
  {
    id: "local",
    kind: "local",
    label: "本机",
    alias: null,
    reachable: true,
    error: null,
    // The sweep saw three here, one of which it did not list — `runningCount` is
    // the count and `sessions` is what fits, which is why both travel.
    runningCount: 3,
    cmux: false,
    at: 1000,
    sessions: [{ key: "claude:/tmp/stale.jsonl", agent: "claude", agentLabel: "Claude Code", title: "swept" }],
  },
  {
    id: "pro14uu",
    kind: "remote",
    label: "pro14",
    alias: "pro14",
    reachable: true,
    error: null,
    runningCount: 9,
    cmux: true,
    at: 900,
    sessions: [{ key: "dsh:/tmp/elsewhere.jsonl", agent: "dsh", agentLabel: "DSH", title: "elsewhere" }],
  },
  {
    id: "pro22",
    kind: "remote",
    label: "pro22",
    alias: "pro22",
    reachable: false,
    error: "ssh: connect to host pro22 port 22: Operation timed out",
    runningCount: 0,
    cmux: false,
    at: 800,
    sessions: [],
  },
];

const swept = buildMenubarState({ environments: ENVIRONMENTS, preview: PREVIEW, machines: MACHINES, now: 4321 });
equal(swept.machines.length, 3, "every machine is listed, not just the active one");
equal(swept.machines[0].active, false, "the machine the panel is not on is not called active");
equal(swept.machines[1].active, true, "the one it is on is");
equal(swept.machines[1].sessions.length, 2, "and it is drawn from the live answer, not the sweep's copy");
equal(swept.machines[1].sessions[0].key, "claude:/tmp/a.jsonl", "which is the same rows the flat list has");
equal(swept.machines[1].runningCount, 2, "with the live count");
equal(swept.machines[1].cmux, true, "and the live machine facts, which decide the words on its buttons");
equal(swept.machines[1].at, 4321, "stamped now, because that is when its rows were read");
equal(swept.machines[0].sessions[0].title, "swept", "another machine keeps the rows the sweep read for it");
equal(swept.machines[0].runningCount, 3, "and how many there were, which is not always how many are listed");
equal(swept.machines[0].at, 1000, "with the time they were read, so the surface can say how old they are");
equal(swept.machines[0].sessions[0].jump, null, "a row without a jump is null rather than absent");
equal(swept.machines[0].sessions[0].canOpen, false, "and the row fields are copied the same way for every machine");
// A machine that is down is a row too. "Unreachable" and "not in the list" are
// different facts, and only one of them is answered by showing nothing.
equal(swept.machines[2].reachable, false, "a machine that cannot be reached is still listed");
equal(swept.machines[2].error, "ssh: connect to host pro22 port 22: Operation timed out", "with the reason it could not be");
equal(swept.machines[2].runningCount, 0, "and no invented rows for it");

// The live read failing must not take the other machines off the surface.
const sweptFailed = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: { ok: false, error: "cannot reach pro14" },
  machines: MACHINES,
  now: 5000,
});
equal(sweptFailed.error, "cannot reach pro14", "the failure is still the flat error");
equal(sweptFailed.machines.length, 3, "and the machines the sweep read are still there");
equal(sweptFailed.machines[1].sessions.length, 1, "with the active one falling back to what the sweep saw");
equal(sweptFailed.machines[1].runningCount, 9, "including how many it saw");
console.log("menubar: every machine, with the active one drawn live");

/* ------------------------------------------------------------------ *
 * 2a. A session that is opening, and one that failed to open
 * ------------------------------------------------------------------ */

// These two are the whole reason the popup can be honest. Without them it can
// only ever say "opening…", which after a while is not a status but a lie: cmux
// can genuinely take seconds to come up, and a refusal has to be sayable where
// the click was made.
const starting = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: PREVIEW,
  opening: { key: "claude:/tmp/a.jsonl", at: 5000 },
  failures: [],
  now: 53000,
});
equal(starting.opening.key, "claude:/tmp/a.jsonl", "a session that is still opening must be reported");
equal(starting.opening.elapsedMs, 48000, "with how long it has been opening, so the popup can say it out loud");
equal(starting.failures.length, 0, "and it is not a failure");

const broken = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: PREVIEW,
  opening: null,
  failures: [
    { key: "claude:/tmp/a.jsonl", message: "cmux refused", at: 60000 },
    { key: "claude:/gone.jsonl", message: "no way to open it", at: 60000 },
  ],
  now: 60000,
});
equal(broken.failures.length, 2, "an open that failed must be reported");
equal(broken.failures[0].message, "cmux refused", "with the reason, not just a flag");
equal(broken.opening, null, "and the two states are distinct — a failure is not still opening");
console.log("menubar: an open that is slow, and one that failed");

/* ------------------------------------------------------------------ *
 * 3. The command protocol
 * ------------------------------------------------------------------ */

equal(validMenubarCommand({ action: "environment", id: "pro14uu", seq: 1 }).id, "pro14uu");
equal(validMenubarCommand({ action: "refresh", seq: 2 }).id, undefined, "a refresh needs no machine");
equal(
  validMenubarCommand({ action: "environment", id: "pro14uu", seq: 1.5 }).seq,
  1.5,
  "a fractional wall-clock seq is fine",
);
equal(validMenubarCommand({ action: "environment", seq: 3 }), null, "a switch with no machine is refused");
equal(validMenubarCommand({ action: "quit", seq: 4 }), null, "an unknown action is refused, not forwarded");
equal(validMenubarCommand({ action: "environment", id: "x", seq: "soon" }), null, "a non-numeric seq is refused");
equal(validMenubarCommand({ action: "environment", id: "", seq: 5 }), null, "an empty id is refused");
equal(validMenubarCommand(null), null);
equal(validMenubarCommand([{ action: "refresh", seq: 6 }]), null, "an array is not a command");

// The conversation commands are gone with the ACP half: the menu bar's whole
// vocabulary is a switch, a refresh, a jump and an open.
for (const action of ["chat-open", "chat-stop", "chat-prompt", "chat-permission"]) {
  equal(
    validMenubarCommand({ action, key: "k", id: "i", text: "t", seq: 7 }),
    null,
    `a removed conversation command must be refused, not forwarded: ${action}`,
  );
}
console.log("menubar: command validation");

// Jumping to a session's window. It is the action that starts nothing, which is
// why it is the one offered for a session whose agent is already running.
equal(
  validMenubarCommand({ action: "session-focus", key: "k", seq: 15 }).key,
  "k",
  "a session can be jumped to by its window",
);
equal(validMenubarCommand({ action: "session-focus", seq: 16 }), null, "but a jump with no session is refused");
equal(payloadFor({ action: "session-focus", key: "k" }).op, "open", "a jump is the open op");
equal(payloadFor({ action: "session-focus", key: "k" }).via, "focus", "asked for the focus way specifically");

// And opening it, which is the same command the panel sends for its terminal
// way: the Host owns the ladder (cmux first, then a terminal), so the surface
// only has to name the way. Two surfaces, one ladder.
equal(validMenubarCommand({ action: "session-open", key: "k", seq: 17 }).key, "k", "a session can be opened");
equal(validMenubarCommand({ action: "session-open", seq: 18 }), null, "but not without naming which one");
equal(payloadFor({ action: "session-open", key: "k" }).op, "open", "opening is the open op");
equal(payloadFor({ action: "session-open", key: "k" }).via, "terminal", "on the transport way the panel uses");
console.log("menubar: a jump is a command like any other, and carries no transport");

equal(payloadFor({ action: "environment", id: "e" }).op, "environment");
equal(payloadFor({ action: "refresh" }), null, "a refresh needs no op — publishing is the refresh");
// The menu's quit is a command, not a stray exit: the Host has to hear it so the
// remembered answer becomes off and the switch agrees with what is on screen.
equal(
  validMenubarCommand({ action: "menubar-off", seq: 19 })?.action,
  "menubar-off",
  "the menu can ask for the status bar to be turned off",
);
equal(payloadFor({ action: "menubar-off" }), null, "and that needs no op: it is the bridge's own lifecycle");
console.log("menubar: command to op mapping");

const dir = join(process.env.DSH_SESSION_HUB_HOME, "menubar");
const paths = menubarPaths(dir);
await mkdir(dir, { recursive: true });

equal(await readMenubarCommand(paths), null, "no command file means no command");
await writeFile(paths.command, "{ this is not json", "utf8");
equal(await readMenubarCommand(paths), null, "a half-written command is ignored, not guessed at");
await writeFile(paths.command, JSON.stringify({ action: "environment", id: "pro14uu", seq: 7 }), "utf8");
equal((await readMenubarCommand(paths)).id, "pro14uu", "a well-formed command is read back");
await rm(paths.command);
console.log("menubar: command file round trip");

/* ------------------------------------------------------------------ *
 * 4. When the helper has to be rebuilt
 * ------------------------------------------------------------------ */

equal(helperNeedsBuild(null, { mtimeMs: 1 }), true, "a missing binary must be built");
equal(helperNeedsBuild({ mtimeMs: 5 }, { mtimeMs: 1 }), false, "a binary newer than its source is kept");
equal(helperNeedsBuild({ mtimeMs: 1 }, { mtimeMs: 5 }), true, "an edited source must rebuild it");
equal(helperNeedsBuild({ mtimeMs: 1 }, null), false, "with no source there is nothing to rebuild from");
ok(swiftcCandidates({}).includes("/usr/bin/swiftc"), "the system toolchain is always a candidate");
// Existing is not the same as working: `/usr/bin/swiftc` is a shim for whichever
// developer directory is selected, and a selected Xcode whose licence has never
// been agreed refuses every invocation. The command line tools' own toolchain is
// the one that still works, so it has to be on the list.
ok(
  swiftcCandidates({}).includes("/Library/Developer/CommandLineTools/usr/bin/swiftc"),
  "the command line tools' toolchain must be a candidate of its own",
);
equal(
  swiftcCandidates({ DSH_SESSION_HUB_SWIFTC: "/tmp/my-swiftc" })[0],
  "/tmp/my-swiftc",
  "an override is tried first, and an empty one is dropped",
);
console.log("menubar: rebuild rule");

/* ------------------------------------------------------------------ *
 * 4b. A toolchain whose default target is newer than the SDK it ships
 * ------------------------------------------------------------------ */

// The SDK a compiler can use is a fact about a directory, so it is read off one:
// newest first, whatever else is in there ignored, nothing named when there is
// nothing to name.
ok(
  newestSdk(["MacOSX14.4.sdk", "MacOSX26.2.sdk", "MacOSX.sdk", "README"]).path.endsWith("/MacOSX26.2.sdk"),
  "the newest SDK is the one named",
);
equal(newestSdk(["MacOSX14.4.sdk", "MacOSX9.3.sdk"]).path.endsWith("/MacOSX14.4.sdk"), true, "by number, not by text");
equal(newestSdk(["MacOSX14.4.sdk"]).target, "macosx14.0", "and the target is no newer than it");
equal(newestSdk([]), null, "an empty directory names nothing");
equal(newestSdk(null), null, "and so does one that could not be read");

if (process.platform !== "darwin") {
  console.log("menubar: not macOS — skipping the SDK retry");
} else {
  const sdkRoot = "/Library/Developer/CommandLineTools/SDKs";
  const sdkNames = await readdir(sdkRoot).catch(() => []);
  const sdk = newestSdk(sdkNames);
  if (sdk === null) {
    console.log("menubar: no command line tools SDK on this machine — skipping the SDK retry");
  } else {
    // A compiler that behaves exactly like the real one does on a machine whose OS
    // is newer than its tools: it loads no standard library unless it is told which
    // SDK to use. The retry has to be what turns that into a built helper.
    const probeDir = join(process.env.DSH_SESSION_HUB_HOME, "sdk-retry");
    await mkdir(probeDir, { recursive: true });
    const fake = join(probeDir, "swiftc-under-test");
    await writeFile(
      fake,
      [
        "#!/bin/sh",
        'sdk=""',
        'out=""',
        'want_out=""',
        'for arg in "$@"; do',
        '  if [ "$want_out" = "1" ]; then out="$arg"; want_out=""; continue; fi',
        '  if [ "$arg" = "-o" ]; then want_out="1"; continue; fi',
        '  if [ "$arg" = "-sdk" ]; then sdk="yes"; fi',
        "done",
        'if [ -z "$sdk" ]; then',
        `  echo "error: unable to load standard library for target '${process.arch === "x64" ? "x86_64" : process.arch}-apple-macosx99.0'" >&2`,
        "  exit 1",
        "fi",
        'printf "#!/bin/sh\\nexit 0\\n" > "$out"',
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const probePaths = menubarPaths(probeDir);
    const previous = process.env.DSH_SESSION_HUB_SWIFTC;
    process.env.DSH_SESSION_HUB_SWIFTC = fake;
    try {
      const built = await ensureMenubarHelper(probePaths);
      equal(built.ok, true, `a toolchain that ships SDKs must be usable with the SDK it has: ${built.reason ?? ""}`);
      equal(built.built, true, "and that counts as a build, because it is one");
      const log = await readFile(probePaths.buildLog, "utf8");
      ok(log.includes("-sdk"), `with both attempts on the record:\n${log}`);
      ok(log.includes("unable to load standard library"), "the first failure included, not hidden by the retry");
    } finally {
      if (previous === undefined) delete process.env.DSH_SESSION_HUB_SWIFTC;
      else process.env.DSH_SESSION_HUB_SWIFTC = previous;
    }
    console.log("menubar: an SDK-pinned retry builds where the plain compile cannot");
  }
}

/* ------------------------------------------------------------------ *
 * 5. The bridge loop, with a fake dispatcher and a fake spawner
 * ------------------------------------------------------------------ */

const isDarwin = process.platform === "darwin";
if (!isDarwin) {
  console.log("menubar: not macOS — skipping the bridge loop and the native rendering check");
} else {
  const PREVIEW_WITH_WINDOWS = {
    ...PREVIEW,
    // Whether cmux is here changes the *word* on the open button, so the machine
    // fact travels with the answer rather than being assumed by the surface.
    cmux: true,
  };

  const seen = [];
  const spawned = [];
  const killed = [];
  const problems = [];
  /** When the helper's own "quit" reached the bridge. */
  const menuBarOff = [];
  /**
   * Every sweep this bridge asked the Host for.
   *
   * The sweep is a Host dep rather than an op because it borrows the Host's
   * machine bindings for its whole length — which machine the panel is on lives
   * in module state — so what the menu bar can be held to here is when it asks
   * for one, and with what urgency.
   */
  const sweeps = [];
  let sweepFails = false;
  const MACHINE_ROWS = [
    {
      id: "local",
      kind: "local",
      label: "本机",
      alias: null,
      reachable: true,
      error: null,
      runningCount: 1,
      cmux: false,
      at: 11,
      sessions: [{ key: "local:/tmp/only.jsonl", agent: "claude", agentLabel: "Claude Code", title: "swept here" }],
    },
    {
      // The machine the panel is on, as the sweep saw it a moment ago: it looked
      // unreachable then. The live answer below says otherwise, and the live
      // answer is what the surface must show.
      id: "pro14uu",
      kind: "remote",
      label: "pro14",
      alias: "pro14",
      reachable: false,
      error: "timed out a moment ago",
      runningCount: 0,
      cmux: false,
      at: 12,
      sessions: [],
    },
  ];

  // A window that takes its time. This is not a hypothetical: a cmux that has to
  // start waits up to fifteen seconds before it is usable, and it is the case
  // that made the first version of this bridge stop reading commands forever.
  let releaseWindow = () => {};
  const hangingWindow = new Promise((resolve) => {
    releaseWindow = resolve;
  });

  const dispose = startMenubar(
    {},
    { menubar: { stateIntervalMs: 20, commandIntervalMs: 10 } },
    {
      dispatch: async (payload) => {
        seen.push(payload);
        if (payload.op === "preview") return PREVIEW_WITH_WINDOWS;
        if (payload.op === "open" && payload.key === "slow:/tmp/window.jsonl") return hangingWindow;
        // An op that *throws*, which is how a cmux that cannot be started fails.
        if (payload.op === "open" && payload.key === "broken:/tmp/b.jsonl") throw new Error("cmux refused to start");
        // And one that *answers* no, rather than throwing: this is how the open
        // op reports an ordinary refusal — a row that is gone, or a way the
        // machine cannot honour. Reading that as success is what left the popup
        // on "正在打开…" forever.
        if (payload.op === "open" && payload.key === "refused:/tmp/r.jsonl") {
          return { ok: false, error: "no way to open this session here" };
        }
        if (payload.op === "environment") return { ok: true, active: { id: payload.id }, environments: ENVIRONMENTS.environments };
        return { ok: true };
      },
      environmentInfo: () => ENVIRONMENTS,
      sweep: async (options = {}) => {
        sweeps.push({ force: options.force === true, at: Date.now() });
        if (sweepFails) throw new Error("a machine took too long");
        return MACHINE_ROWS;
      },
      ensureHelper: async () => ({ ok: true, binary: join(dir, "fake-helper"), built: false }),
      spawnHelper: (binary, spawnedDir, hostPid, spawnPaths) => {
        spawned.push({ binary, spawnedDir, hostPid, spawnPaths });
        return { kill: () => killed.push(binary) };
      },
      onProblem: (reason) => problems.push(reason),
      // The menu's own quit arrives as a command; the bridge hands it to its
      // owner instead of inventing a second "off".
      onDisable: async () => {
        menuBarOff.push(Date.now());
      },
    },
  );

  const waitFor = async (predicate, message) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (await predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`timed out waiting for: ${message}`);
  };
  const exists = (path) => stat(path).then(() => true, () => false);
  const missing = (path) => readFile(path, "utf8").then(() => false, () => true);

  ok(await waitFor(() => seen.some((payload) => payload.op === "preview"), "the first preview"), "the bridge must publish");
  equal(spawned.length, 1, "the helper must be spawned exactly once");
  equal(spawned[0].spawnedDir, dir, "with the state directory it should read");
  equal(spawned[0].hostPid, process.pid, "and the host pid it watches, so an orphan cannot outlive DSH");
  equal(problems.length, 0, `the bridge must start cleanly: ${problems.join("; ")}`);

  ok(await waitFor(() => exists(paths.state), "the state file"), "the bridge must write the snapshot");
  const written = JSON.parse(await readFile(paths.state, "utf8"));
  equal(written.runningCount, PREVIEW.runningCount, "the state file must carry the preview's count");
  equal(written.sessions.length, 2, "and its sessions");
  ok(written.generatedAt > 0, "stamped with a real clock");
  equal(written.chats, undefined, "no conversation document at all: the ACP half is gone");
  equal(written.sessions[0].jump?.label, "ChatGPT", "a session with somewhere to go publishes where");
  equal(written.sessions[1].jump ?? null, null, "and one without publishes nothing, not a false flag");
  equal(written.cmux, true, "whether cmux is here travels with the answer, so the button can say it");
  equal(written.sessions[0].canOpen, true, "and so does whether this row can be opened from here at all");
  equal(written.sessions[1].canOpen, false, "which a DSH row cannot: only the panel can hand it to a DSH window");
  equal(written.sessions[0].model, "claude-sonnet-4-5", "the detail popup's facts travel with the row");
  equal(written.sessions[1].blocked.clientOwned, true, "including the reason a row has no button");
  console.log("menubar: the bridge publishes the sessions the popup details");

  /* ---- every machine, which is the panel's whole subject ---- */
  equal(written.version, 2, "the document says which shape it is, because the helper is compiled against it");
  equal(written.machines.length, 2, "every machine the Host swept must reach the helper");
  ok(
    sweeps.length > 0 && sweeps.every((sweep) => sweep.force === false),
    "a publish takes the sweep the Host already has rather than forcing a fresh one every two seconds",
  );
  const sweptLocal = written.machines.find((machine) => machine.id === "local");
  equal(sweptLocal.sessions[0].title, "swept here", "another machine keeps the rows the sweep read for it");
  equal(sweptLocal.active, false, "and is not called the active one");
  const sweptActive = written.machines.find((machine) => machine.id === "pro14uu");
  equal(sweptActive.active, true, "the machine the panel is on is the active one");
  equal(sweptActive.sessions.length, 2, "and is drawn from the live answer, not the sweep's stale copy of it");
  equal(
    sweptActive.error,
    null,
    "so a machine the sweep called unreachable a moment ago is not called unreachable once it answers",
  );
  equal(sweptActive.reachable, true, "the live read is the truth for the machine the panel is on");
  console.log("menubar: every machine reaches the helper, with the active one drawn live");

  // The window-opening command, end to end through the file protocol.
  await writeFile(paths.command, JSON.stringify({ action: "session-open", key: "claude:/tmp/a.jsonl", seq: 200 }), "utf8");
  ok(
    await waitFor(() => seen.some((payload) => payload.op === "open" && payload.key === "claude:/tmp/a.jsonl"), "the open"),
    "opening a session from the menu must reach the open op",
  );
  equal(seen.find((payload) => payload.key === "claude:/tmp/a.jsonl").via, "terminal", "on the transport way the panel uses");

  await writeFile(paths.command, JSON.stringify({ action: "session-focus", key: "claude:/tmp/a.jsonl", seq: 201 }), "utf8");
  ok(
    await waitFor(() => seen.some((payload) => payload.op === "open" && payload.via === "focus"), "the jump"),
    "jumping to a session's window must reach the open op",
  );
  console.log("menubar: both open and jump reach the same op the panel calls");

  // A switch from the menu goes through the environment op, exactly as a click
  // in the panel would, so the choice is persisted the same way.
  await writeFile(paths.command, JSON.stringify({ action: "environment", id: "pro14uu", seq: 203 }), "utf8");
  ok(
    await waitFor(
      () => seen.some((payload) => payload.op === "environment" && payload.action === "set"),
      "the environment switch",
    ),
    "a menu switch must reach the host",
  );
  const applied = seen.find((payload) => payload.op === "environment");
  equal(applied.id, "pro14uu", "and name the machine that was chosen");
  ok(await waitFor(() => missing(paths.command), "the command file to be consumed"), "the command must be consumed");

  // A switch earns a fresh sweep: the machine just left has to be read again to
  // stay on the list with an honest count, and the one just entered must not be
  // described by a sweep from before the click.
  ok(
    await waitFor(
      () => sweeps.some((sweep) => sweep.force === true),
      "the forced sweep a switch asks for",
    ),
    "switching machines must ask for a fresh sweep, not leave the other machine on a stale count",
  );

  /* ---- the slow open, which is the bug this shape exists to prevent ---- */
  // A cmux that has to be started waits up to fifteen seconds. It must not be
  // allowed to hold the command channel: the next click has to be read while it
  // is still going.
  await writeFile(paths.command, JSON.stringify({ action: "session-open", key: "slow:/tmp/window.jsonl", seq: 400 }), "utf8");
  ok(
    await waitFor(
      () => seen.some((payload) => payload.op === "open" && payload.key === "slow:/tmp/window.jsonl"),
      "the slow open to be dispatched",
    ),
    "a slow open must still be started",
  );
  ok(
    await waitFor(
      () => JSON.parse(readFileSync(paths.state, "utf8")).opening?.key === "slow:/tmp/window.jsonl",
      "the snapshot to say it is still opening",
    ),
    "and the popup must be told it is still opening, rather than left with a bare 'opening…'",
  );
  const envBefore = seen.filter((payload) => payload.op === "environment").length;
  await writeFile(paths.command, JSON.stringify({ action: "environment", id: "local", seq: 401 }), "utf8");
  ok(
    await waitFor(
      () => seen.filter((payload) => payload.op === "environment").length > envBefore,
      "the next command to be read while the open is still hanging",
    ),
    "a slow open must not wedge the command channel — this is the exact regression that shipped once",
  );
  // A second click on the same row while it is coming up must not start a second
  // window for one session.
  await writeFile(paths.command, JSON.stringify({ action: "session-open", key: "slow:/tmp/window.jsonl", seq: 402 }), "utf8");
  await new Promise((resolve) => setTimeout(resolve, 150));
  equal(
    seen.filter((payload) => payload.op === "open" && payload.key === "slow:/tmp/window.jsonl").length,
    1,
    "a duplicate open while one is in flight must be dropped, not started twice",
  );

  // An open that fails outright is published with its reason, so the popup can
  // say what went wrong and offer to try again instead of spinning forever.
  await writeFile(paths.command, JSON.stringify({ action: "session-open", key: "broken:/tmp/b.jsonl", seq: 403 }), "utf8");
  ok(
    await waitFor(
      () => (JSON.parse(readFileSync(paths.state, "utf8")).failures ?? []).some((f) => f.key === "broken:/tmp/b.jsonl"),
      "the failure to reach the snapshot",
    ),
    "a failed open must be published, not swallowed",
  );
  equal(
    JSON.parse(readFileSync(paths.state, "utf8")).failures.find((f) => f.key === "broken:/tmp/b.jsonl").message,
    "cmux refused to start",
    "with the op's own reason",
  );
  ok(problems.some((reason) => /could not open a session/.test(reason)), "and reported to the host log too");

  // ...and the same holds for an op that *answers* `{ok:false}` instead of
  // throwing, which is how the open op reports an ordinary refusal — a way this
  // machine cannot honour, a row that is gone. Treating that answer as success
  // is what left the popup on "正在打开…" forever: the command was consumed, no
  // window appeared, and there was nothing to retry.
  await writeFile(paths.command, JSON.stringify({ action: "session-open", key: "refused:/tmp/r.jsonl", seq: 404 }), "utf8");
  ok(
    await waitFor(
      () => (JSON.parse(readFileSync(paths.state, "utf8")).failures ?? []).some((f) => f.key === "refused:/tmp/r.jsonl"),
      "an answered refusal to reach the snapshot",
    ),
    "an op that answers {ok:false} must be published as a failure, not read as success",
  );
  equal(
    JSON.parse(readFileSync(paths.state, "utf8")).failures.find((f) => f.key === "refused:/tmp/r.jsonl").message,
    "no way to open this session here",
    "with the op's own words, verbatim",
  );
  ok(
    await waitFor(() => JSON.parse(readFileSync(paths.state, "utf8")).opening === null, "the refused open to settle"),
    "and it is a failure, not an open still coming up",
  );
  console.log("menubar: an op that answers no is a failure too, with its reason in the popup");

  // Releasing the hang is what a slow cmux finally finishing looks like: the
  // popup must stop saying "still opening".
  releaseWindow();
  ok(
    await waitFor(() => JSON.parse(readFileSync(paths.state, "utf8")).opening === null, "the opening flag to clear"),
    "once the open settles, the popup stops being told it is still opening",
  );
  console.log("menubar: a slow open, a duplicate click, a failed open, and the channel staying open");

  // A refresh asks for nothing but a fresh snapshot — and, because someone
  // clicked it, for a fresh *sweep*: the numbers being wrong is the reason the
  // click happened, and a five-second-old cache is not a refresh.
  const beforeRefresh = seen.filter((payload) => payload.op === "environment").length;
  const forcedBefore = sweeps.filter((sweep) => sweep.force === true).length;
  await writeFile(paths.command, JSON.stringify({ action: "refresh", seq: 500 }), "utf8");
  ok(
    await waitFor(
      () => sweeps.filter((sweep) => sweep.force === true).length > forcedBefore,
      "the forced sweep a refresh asks for",
    ),
    "a refresh must force a sweep, or it would answer with the cache it was asked to replace",
  );
  equal(
    seen.filter((payload) => payload.op === "environment").length,
    beforeRefresh,
    "a refresh must not switch anything",
  );

  // And the sweep failing is not the bridge failing: the machines the last sweep
  // read stay on the surface, and the reason goes to the log. A sweep spans
  // machines the Host may not be able to reach, so this is a normal Tuesday
  // rather than an exception.
  const problemsBefore = problems.length;
  const forcedNow = sweeps.filter((sweep) => sweep.force === true).length;
  sweepFails = true;
  await writeFile(paths.command, JSON.stringify({ action: "refresh", seq: 501 }), "utf8");
  ok(
    await waitFor(
      () => sweeps.filter((sweep) => sweep.force === true).length > forcedNow && problems.length > problemsBefore,
      "the failing sweep to be reported and the refresh to still be answered",
    ),
    "a sweep that throws must be reported rather than silently swallowing the menu bar's rows",
  );
  const surviving = JSON.parse(await readFile(paths.state, "utf8"));
  equal(surviving.machines.length, 2, "and the machines the last good sweep read must still be published");
  sweepFails = false;

  // A stale command is consumed and dropped rather than re-read forever.
  await writeFile(paths.command, JSON.stringify({ action: "environment", id: "local", seq: 5 }), "utf8");
  ok(await waitFor(() => missing(paths.command), "the stale command to be dropped"), "a stale command must be consumed");
  equal(
    seen.filter((payload) => payload.op === "environment").length,
    beforeRefresh,
    "and must not be applied, because it predates the switch already made",
  );
  console.log("menubar: publish, switch, refresh, and stale-command handling");

  // The helper's own "quit" is a command like any other. It has to reach the
  // owner — which remembers the off and stops the bridge — rather than only
  // ending a process and leaving a checked switch behind.
  await writeFile(paths.command, JSON.stringify({ action: "menubar-off", seq: 601 }), "utf8");
  ok(
    await waitFor(() => menuBarOff.length === 1, "the menu's quit to reach the bridge"),
    "the menu's quit must be handed to the owner",
  );
  ok(await waitFor(() => missing(paths.command), "the quit to be consumed"), "and consumed like every other command");
  console.log("menubar: the menu's quit travels back as a command");

  dispose();
  equal(killed.length, 1, "disposing the plugin must kill the helper");
  const afterDispose = seen.length;
  await new Promise((resolve) => setTimeout(resolve, 80));
  equal(seen.length, afterDispose, "and stop publishing, so a reload cannot leave two loops running");
  console.log("menubar: dispose kills the helper and stops the loop");

  /* ---- a toolchain that cannot build must not take the menu bar away ---- */
  // The crash this is about: someone's Xcode has never had its licence agreed, so
  // every compile fails. This drives the bridge's own directory, which is empty of
  // a binary right now — section 6 builds the real one there.
  {
    const failingBridge = (reason, spawns, reported) =>
      startMenubar(
        {},
        { menubar: { stateIntervalMs: 20, commandIntervalMs: 10 } },
        {
          dispatch: async (payload) => (payload.op === "preview" ? PREVIEW : { ok: true }),
          environmentInfo: () => ENVIRONMENTS,
          sweep: async () => MACHINE_ROWS,
          ensureHelper: async () => ({ ok: false, reason }),
          spawnHelper: (binary) => {
            spawns.push(binary);
            return { kill: () => {} };
          },
          onProblem: (problem) => reported.push(problem),
        },
      );

    // Nothing to run and nothing that can build one: the reason is all there is to
    // report, and reporting it is not optional.
    const emptySpawns = [];
    const emptyProblems = [];
    const stopEmpty = failingBridge(
      "no swiftc found (the Xcode command line tools provide it)",
      emptySpawns,
      emptyProblems,
    );
    ok(
      await waitFor(() => emptyProblems.length > 0, "the build failure to be reported"),
      "with no binary and no compiler, the reason must reach the host log",
    );
    ok(emptyProblems.some((reason) => /no swiftc found/.test(reason)), "in its own words");
    await new Promise((resolve) => setTimeout(resolve, 60));
    equal(emptySpawns.length, 0, "and nothing may be started, because nothing can be");
    stopEmpty();

    // The binary already on disk still runs, and the state document is shaped to
    // stay readable by an older helper — so the choice is between a surface a
    // version behind and no surface at all. It starts, and the reason goes with it.
    await writeFile(paths.binary, "#!/bin/sh\n", "utf8");
    const staleSpawns = [];
    const staleProblems = [];
    const stopStale = failingBridge(
      "swiftc failed: You have not agreed to the Xcode license agreements.",
      staleSpawns,
      staleProblems,
    );
    ok(
      await waitFor(() => staleSpawns.length === 1, "the helper already on disk to be started"),
      "a helper that cannot be rebuilt must not take the status item away",
    );
    equal(staleSpawns[0], paths.binary, "and the binary that starts must be the one on disk");
    ok(
      staleProblems.some((reason) => /license agreements/.test(reason)),
      `with the reason still reported, so the toolchain gets fixed: ${staleProblems.join("; ")}`,
    );
    stopStale();
    // Section 6 builds the real helper here, and must find nothing.
    await rm(paths.binary);
  }

  /* ---------------------------------------------------------------- *
   * 6. The native half actually builds and renders
   * ---------------------------------------------------------------- */

  const swiftc = await (async () => {
    for (const candidate of swiftcCandidates()) {
      if (await stat(candidate).then(() => true, () => false)) return candidate;
    }
    return null;
  })();

  // A compiler that exists but cannot run is a fact about the machine, not about
  // this source: a selected Xcode whose licence has not been agreed, or a command
  // line tools install older than the system it is building for. It is reported as
  // its own outcome rather than as a Swift error that is not there.
  const built = swiftc === null ? null : await ensureMenubarHelper(paths);
  const toolchainUnusable =
    built !== null && !built.ok && /licence|license agreements|unable to load standard library/.test(built.reason ?? "");

  if (swiftc === null || toolchainUnusable) {
    console.log(
      built === null
        ? "menubar: swiftc not found — skipping the native build and rendering check"
        : `menubar: no usable swiftc on this machine — skipping the native check (${built.reason})`,
    );
  } else {
    ok(built.ok === true, `the helper must build from its source: ${built.reason ?? ""}`);
    equal(built.built, true, "and it must actually have been built");
    const rebuild = await ensureMenubarHelper(paths);
    equal(rebuild.built, false, "a second call must reuse the fresh binary instead of recompiling");

    const version = await execFileAsync(paths.binary, ["--version"]);
    equal(version.stdout.trim(), "dsh-session-hub-menubar 1", "the helper must run outside the GUI");

    // The dump is the menu, as text. Asserting it here is what makes the Swift
    // formatting — two lines, units, the pending warning — a checked fact rather
    // than something only a pair of eyes on a menu bar would notice.
    const writeState = (state) => writeFile(paths.state, JSON.stringify(state), "utf8");
    const dumpMenu = async () => (await execFileAsync(paths.binary, ["--dir", dir, "--dump"])).stdout;
    const dumpWindow = async () => (await execFileAsync(paths.binary, ["--dir", dir, "--dump-window"])).stdout;

    // Rebuilt through the real builder for each case: `opening` carries a
    // timestamp into the document and an elapsed time out of it, so spreading a
    // *built* state and editing one field would hand the helper a shape it cannot
    // read.
    const swiftArgs = { environments: ENVIRONMENTS, preview: PREVIEW, now: Date.now() };
    // A row with nowhere to jump to: the open button is the only action there, so
    // the states below (a slow start, a failure) are *its* states rather than the
    // jump's.
    const noJumpPreview = {
      ...PREVIEW,
      sessions: PREVIEW.sessions.map((session) => ({ ...session, jump: null })),
    };
    const swiftState = buildMenubarState({
      ...swiftArgs,
      opening: { key: "claude:/tmp/a.jsonl", at: Date.now() - 1200 },
    });
    await writeState(swiftState);
    const dump = await dumpMenu();
    ok(dump.includes("STATUS exclamationmark.triangle 2"), `a session waiting on a person must warn in the status item:\n${dump}`);
    ok(dump.includes("HEADER 运行中 2 · pro14"), `the header must name the count and the machine:\n${dump}`);
    ok(dump.includes("HEADER2 更新于"), `and say when the snapshot was taken:\n${dump}`);
    ok(dump.includes("SESSION a session"), `a row must be titled with the session:\n${dump}`);
    ok(
      dump.includes("Claude Code · work_tree_dev · 3.2% · 812 MB · 2m · 正在打开…"),
      `a row must spell out agent, project, CPU, memory, uptime and what it is doing:\n${dump}`,
    );
    ok(dump.includes("SESSION ⚠ in-app"), `a session waiting on a person must be flagged in the menu:\n${dump}`);
    ok(dump.includes("等确认 bash"), `and say what it is waiting on:\n${dump}`);
    ok(dump.includes("无法从这里打开"), `a row with no way to open it must say so:\n${dump}`);
    ok(
      dump.includes("OPEN claude:/tmp/a.jsonl 在 cmux 中打开"),
      `the openable row must name the transport it uses, cmux first:\n${dump}`,
    );
    ok(
      dump.includes("JUMP claude:/tmp/a.jsonl 跳到 ChatGPT"),
      `and the window a live session can be jumped to, named rather than implied:\n${dump}`,
    );
    ok(
      dump.includes("BLOCKED dsh:/tmp/b.jsonl DSH 会话由那台机器上的 DSH 自己打开，这里没有窗口可以承载它"),
      `while the row nothing can open carries the reason, worded by this half:\n${dump}`,
    );
    ok(dump.includes("ENV * pro14"), `the active machine must be ticked in the switcher:\n${dump}`);
    ok(dump.includes("ENV   本机"), `and the others listed:\n${dump}`);
    console.log("menubar: the native helper builds, runs, and reads back the menu");

    // And the detail popup — built, laid out, and reporting its own controls. It
    // is one session's detail, so the first row is the one it shows.
    const window_ = await dumpWindow();
    ok(window_.includes("TITLE a session"), `the popup must be titled with the session:\n${window_}`);
    ok(window_.includes("STATUS 正在打开…"), `and be in the state the snapshot reports:\n${window_}`);
    for (const line of [
      "DETAIL 代理 Claude Code",
      "DETAIL 项目 work_tree_dev",
      "DETAIL 目录 /Users/zakl/projects/work_tree_dev",
      "DETAIL PID 4242",
      "DETAIL 运行 2m",
      "DETAIL CPU 3.2%",
      "DETAIL 内存 812 MB",
      "DETAIL 模型 claude-sonnet-4-5",
      "DETAIL 将输入 claude --resume abc",
    ]) {
      ok(window_.includes(line), `the popup must carry this row's own facts — ${line}:\n${window_}`);
    }
    ok(/DETAIL 最近活动 \S+/.test(window_), `including when it last did anything:\n${window_}`);
    // Both are possible in the snapshot, and only the jump is offered: a session
    // that is already running somewhere must not also offer to start a second copy.
    ok(
      window_.includes("JUMP 1 跳到 ChatGPT enabled"),
      `a session with a window must offer the jump, named:\n${window_}`,
    );
    ok(
      window_.includes("OPEN 0"),
      `and must not also offer to open one of its own:\n${window_}`,
    );
    ok(window_.includes("NOTE 0 "), `a row with a button needs no explanation:\n${window_}`);
    // The surface itself: a popover hanging off the menu bar icon, not a floating
    // window to find and close. `.transient` is what makes it go away when the
    // person looks away, which is the whole reason for the change.
    ok(
      window_.includes("POPOVER 1 transient"),
      `the detail surface must be anchored to the icon and transient, not a window:\n${window_}`,
    );
    console.log("menubar: the detail popup builds and reads back this row's facts");

    // A row nothing can open: both buttons gone, and the reason where they would
    // have been. "No button" is only an answer if the popup says why — otherwise
    // a session that cannot be opened looks exactly like one that broke.
    await writeState(
      buildMenubarState({
        environments: ENVIRONMENTS,
        preview: { ...PREVIEW, sessions: [PREVIEW.sessions[1]] },
        now: Date.now(),
      }),
    );
    const blockedWindow = await dumpWindow();
    ok(blockedWindow.includes("TITLE in-app"), `the blocked row must still name itself:\n${blockedWindow}`);
    ok(blockedWindow.includes("STATUS 等待输入"), `and say what it is waiting on:\n${blockedWindow}`);
    ok(blockedWindow.includes("OPEN 0") && blockedWindow.includes("JUMP 0"), `with neither button offered:\n${blockedWindow}`);
    ok(
      blockedWindow.includes("NOTE 1 DSH 会话由那台机器上的 DSH 自己打开"),
      `and the reason on screen instead:\n${blockedWindow}`,
    );

    // And that it can actually be *drawn*. The dump proves the controls exist;
    // only a render proves the thing holding them has a size — an unconstrained
    // stack view lays out to nothing and looks exactly like a popover with no
    // content. Four layout bugs were found this way, so it is a check now.
    await writeState(swiftState);
    const png = join(dir, "popover.png");
    const rendered = (await execFileAsync(paths.binary, ["--dir", dir, "--render", png])).stdout;
    const size = /RENDER (\d+)x(\d+)/.exec(rendered);
    ok(size !== null, `the popup must render to a PNG: ${rendered}`);
    ok(size[1] === "360", `at the width it is built for, got ${rendered}`);
    ok(
      Number(size[2]) >= 200 && Number(size[2]) <= 480,
      `and a height that fits its contents, not a fixed one: ${rendered}`,
    );
    const bytes = await readFile(png);
    ok(bytes.length > 1000, "the PNG must have something in it, not be an empty frame");
    // Straight out of the IHDR chunk: the file really is the size it claimed,
    // at the display's scale (the rep is retina-aware, so 2x here).
    const scale = bytes.readUInt32BE(16) / Number(size[1]);
    ok(scale === 1 || scale === 2, `the PNG must be a whole scale of that size, got ${scale}`);
    ok(
      bytes.readUInt32BE(20) === Number(size[2]) * scale,
      `and both axes at the same scale: ${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`,
    );
    console.log(`menubar: the detail popup renders to a ${size[1]}x${size[2]} PNG`);

    /* ---------------------------------------------------------------- *
     * The panel: every machine, in one list off the same icon
     * ---------------------------------------------------------------- */

    // Its subject is the machines, so its fixture has three of them: the one this
    // DSH is on, one that is reachable but elsewhere, and one that is down. A
    // panel that shows two of the three is the exact failure this asserts against.
    const panelPreview = {
      ...PREVIEW,
      sessions: [
        // One row per kind of destination a live session can have: a cmux
        // workspace, a terminal tab (with the tty that makes the jump exact), a
        // terminal with no scripting dictionary, and no window at all.
        {
          ...PREVIEW.sessions[0],
          key: "cmux:1",
          title: "cmux 里的会话",
          jump: { kind: "cmux", label: "cmux", workspaceId: "w1", surfaceId: "s1" },
        },
        {
          ...PREVIEW.sessions[0],
          key: "term:1",
          title: "Terminal 的标签页",
          jump: {
            kind: "terminal",
            label: "Terminal",
            app: "/System/Applications/Utilities/Terminal.app",
            tty: "/dev/ttys003",
          },
        },
        {
          ...PREVIEW.sessions[0],
          key: "warp:1",
          title: "没有脚本接口的终端",
          jump: { kind: "app", label: "Warp", path: "/Applications/Warp.app" },
        },
        { ...PREVIEW.sessions[0], key: "plain:1", title: "没有窗口的会话", jump: null },
        PREVIEW.sessions[1],
      ],
    };
    // The count is the machine's own answer, not the length of the list: keep the
    // two equal here so this fixture is not arguing with itself, and let the swept
    // machine below be the one that shows fewer rows than it is running.
    panelPreview.runningCount = panelPreview.sessions.length;
    // And one machine long enough that the list cannot fit its window, because that
    // is the ordinary case — several machines, several rows each — and a machine
    // below the fold that cannot be scrolled to is a machine that is not on the
    // panel. None of these rows has anywhere to go, so the buttons stay countable.
    const panelMachines = MACHINES.map((machine) =>
      machine.id === "local"
        ? {
            ...machine,
            runningCount: 12,
            sessions: Array.from({ length: 10 }, (_, index) => ({
              key: `claude:/tmp/elsewhere-${index}.jsonl`,
              agent: "claude",
              agentLabel: "Claude Code",
              title: `别的机器上的第 ${index + 1} 条`,
            })),
          }
        : machine,
    );
    await writeState(buildMenubarState({ ...swiftArgs, preview: panelPreview, machines: panelMachines }));
    const dumpPanel = async () => (await execFileAsync(paths.binary, ["--dir", dir, "--dump-panel"])).stdout;
    const panel = await dumpPanel();

    ok(panel.includes("PANEL 460x560"), `the panel must be the one fixed surface it is built as:\n${panel}`);
    ok(/^SUBTITLE 3 台机器/m.test(panel), `and say how many machines it is showing:\n${panel}`);
    // Every machine's running count, not the number of rows on screen: this one has
    // a machine running three and listing one, and a header that says five while
    // eight are running is the same lie as leaving a machine off the list.
    ok(panel.includes("TITLE 运行中的会话 17"), `the title must count every machine's sessions:\n${panel}`);
    equal(
      (panel.match(/^MACHINE /gm) ?? []).length,
      3,
      "all three machines must be listed, the unreachable one included",
    );
    ok(/^MACHINE \* pro14 /m.test(panel), `the machine this DSH is on must be the marked one:\n${panel}`);
    ok(/^MACHINE\s+本机 /m.test(panel), `and a reachable machine elsewhere must be there, unmarked:\n${panel}`);
    ok(
      /^MACHINE\s+pro22 /m.test(panel),
      `and so must the one that is down: "unreachable" and "not on the list" are different facts:\n${panel}`,
    );
    ok(
      panel.includes("ERROR pro22 ssh: connect to host pro22 port 22: Operation timed out"),
      `with its own reason beside it, not a bare silence:\n${panel}`,
    );
    // A machine that is running more than it could list says both numbers: the one
    // worth acting on is the count, and hiding the shortfall would make a truncated
    // list look like an idle machine.
    ok(
      panel.includes("运行中 12 · 列出 10"),
      `a machine running more than it listed must say both numbers:\n${panel}`,
    );

    // The button says where it goes. A destination discovered after the click is
    // not one anybody could have chosen to jump to, so it is named in the row.
    ok(
      panel.includes("ACTION jump 定位 cmux 切到它在 cmux 里的工作区"),
      `a cmux row must offer the workspace jump, named:\n${panel}`,
    );
    ok(
      panel.includes("ACTION jump 定位 Terminal 切到它在 Terminal 里的那个标签页 · /dev/ttys003"),
      `a terminal row must name the tab it goes to, tty and all:\n${panel}`,
    );
    ok(
      panel.includes("ACTION jump 定位 Warp 把 Warp 切到前面"),
      `a terminal with no scripting dictionary gets the app jump, said as what it is:\n${panel}`,
    );
    ok(panel.includes("ACTION open 在 cmux 中打开"), `a row with no window must offer the transport way:\n${panel}`);
    ok(
      panel.includes("NOTE DSH 会话由那台机器上的 DSH 自己打开"),
      `and a row nothing here can open must say why instead of offering a button that cannot work:\n${panel}`,
    );

    // The boundary, asserted rather than assumed. Everything a press sends is
    // resolved by the Host against the machine it is bound to, so a button on
    // another machine's row could only ever answer "unknown session key". So the
    // foreign rows carry the reason and no control.
    const activeBlock = panel.slice(panel.search(/^MACHINE \* pro14 /m), panel.search(/^MACHINE\s+本机 /m));
    const foreignBlock = panel.slice(panel.search(/^MACHINE\s+本机 /m));
    equal(
      (activeBlock.match(/^ACTION /gm) ?? []).length,
      4,
      "each row on this machine that has something to do must offer exactly that",
    );
    equal(
      (foreignBlock.match(/^ACTION /gm) ?? []).length,
      0,
      "and no row on another machine may offer one",
    );
    ok(
      foreignBlock.includes("NOTE 在另一台机器上，只能在这里看"),
      `the foreign rows must say why they are read-only:\n${foreignBlock}`,
    );
    ok(
      panel.includes("FOOTER 定位和打开只对当前机器有效——别的机器上的窗口，要在那台机器上按"),
      `said once for the whole panel rather than on every row:\n${panel}`,
    );

    // A list longer than the window it hangs in has to be reachable, and that is a
    // question about geometry: a machine below the fold that cannot be scrolled to
    // is a machine that is not on the panel.
    const scrollLine = /SCROLL content=(\d+) viewport=(\d+)/.exec(panel);
    ok(scrollLine !== null, `the panel must report its own geometry:\n${panel}`);
    ok(
      Number(scrollLine[1]) > Number(scrollLine[2]),
      `and the rows past the fold must be reachable by scrolling: ${scrollLine[0]}`,
    );

    const panelPng = join(dir, "panel.png");
    const renderedPanel = (await execFileAsync(paths.binary, ["--dir", dir, "--render-panel", panelPng])).stdout;
    ok(renderedPanel.includes("RENDER 460x560"), `the panel must draw to a PNG at the size it claims: ${renderedPanel}`);
    const panelBytes = await readFile(panelPng);
    ok(panelBytes.length > 1000, "with something in it, not an empty frame");
    const panelScale = panelBytes.readUInt32BE(16) / 460;
    ok(panelScale === 1 || panelScale === 2, `at a whole display scale, got ${panelScale}`);
    ok(
      panelBytes.readUInt32BE(20) === 560 * panelScale,
      `with both axes at that scale: ${panelBytes.readUInt32BE(16)}x${panelBytes.readUInt32BE(20)}`,
    );

    // A panel opened before the first sweep lands is the first thing anyone sees,
    // so the empty document has to be drawn rather than crash or come up blank.
    await writeFile(paths.state, "null", "utf8");
    const emptyPanel = await dumpPanel();
    ok(!/^MACHINE /m.test(emptyPanel), `an empty document must produce no machine rows:\n${emptyPanel}`);
    ok(emptyPanel.includes("FOOTER hidden"), `and nothing to explain:\n${emptyPanel}`);
    const emptyPng = join(dir, "panel-empty.png");
    ok(
      (await execFileAsync(paths.binary, ["--dir", dir, "--render-panel", emptyPng])).stdout.includes("RENDER 460x560"),
      "an empty panel must still render",
    );
    ok(!(await readFile(emptyPng)).equals(panelBytes), "and must not look like one with machines in it");

    // One machine, which is also the shape an older Host publishes: no machine
    // list at all. The panel must draw it, mark it, and drop the footer — there is
    // nothing out of reach to explain.
    await writeState(
      buildMenubarState({
        ...swiftArgs,
        preview: noJumpPreview,
        now: Date.now(),
        opening: { key: "claude:/tmp/a.jsonl", at: Date.now() - 5000 },
      }),
    );
    const soloPanel = await dumpPanel();
    ok(/^MACHINE \* pro14\b/m.test(soloPanel), `with no machine list the one machine must still be drawn:\n${soloPanel}`);
    equal((soloPanel.match(/^MACHINE /gm) ?? []).length, 1, "and it must be the only one");
    ok(soloPanel.includes("FOOTER hidden"), `with no boundary to explain:\n${soloPanel}`);
    ok(
      soloPanel.includes("NOTE 正在打开… 已 5s"),
      `and a row that is coming up must say how long for:\n${soloPanel}`,
    );

    // "Reachable, and nothing is running there" is not the same fact as "that
    // machine did not answer", and both are shown in words: an empty section under
    // a machine's name would otherwise read as a machine that failed to load —
    // which is the one thing this panel exists to tell apart. So the sentence is
    // named once and the dump carries it too, rather than the view holding a string
    // the snapshot has never heard of.
    await writeState(
      buildMenubarState({
        ...swiftArgs,
        preview: panelPreview,
        machines: [MACHINES[1], { ...MACHINES[2], reachable: true, error: null, runningCount: 0, sessions: [] }],
      }),
    );
    const idlePanel = await dumpPanel();
    ok(!/^ERROR /m.test(idlePanel), `a machine that answered must have nothing to report:\n${idlePanel}`);
    ok(
      idlePanel.includes("EMPTY pro22 没有在跑的会话"),
      `and one with nothing running must say so, in words:\n${idlePanel}`,
    );
    ok(
      !/^EMPTY /m.test(panel),
      `while a machine that failed says what went wrong and nothing else:\n${panel}`,
    );
    console.log("menubar: the panel lists every machine, names each destination, and buttons only what works");

    // The two states a person actually saw go wrong: a slow first start has to
    // look slow — "opening…" after a minute reads as a hang — and a failure has
    // to look failed rather than keep spinning.
    // Fresh clock: the elapsed time is `now - at`, and the shared `now` was
    // captured before this line, which would make "48s" come out as "47s".
    await writeState(
      buildMenubarState({
        ...swiftArgs,
        preview: noJumpPreview,
        now: Date.now(),
        opening: { key: "claude:/tmp/a.jsonl", at: Date.now() - 48000 },
      }),
    );
    const slow = await dumpWindow();
    ok(
      slow.includes("STATUS 正在打开… 已 48s"),
      `a slow start must say how slow, not "a few seconds":\n${slow}`,
    );
    ok(slow.includes("OPEN 1 在 cmux 中打开 disabled"), `and hold the button back while it is genuinely still going:\n${slow}`);

    await writeState(
      buildMenubarState({
        ...swiftArgs,
        preview: noJumpPreview,
        failures: [{ key: "claude:/tmp/a.jsonl", message: "npx exited with code 1", at: Date.now() }],
      }),
    );
    const broken = await dumpWindow();
    ok(
      broken.includes("STATUS 打开失败：npx exited with code 1"),
      `a failed open must say why, not keep spinning:\n${broken}`,
    );
    ok(broken.includes("TITLE a session"), `and still name the session it is about:\n${broken}`);
    ok(broken.includes("OPEN 1 在 cmux 中打开 enabled"), `with the button usable again, so retrying is possible:\n${broken}`);
    const brokenMenu = await dumpMenu();
    ok(brokenMenu.includes("打开失败"), `the menu row must say it too, not only the popup:\n${brokenMenu}`);

    // And the other half of that rule: a session with nowhere to go gets no jump,
    // because one that cannot happen must not look like an action.
    await writeState(
      buildMenubarState({
        ...swiftArgs,
        preview: { ...PREVIEW, sessions: PREVIEW.sessions.map((session) => ({ ...session, jump: null })) },
        failures: [{ key: "claude:/tmp/a.jsonl", message: "npx exited with code 1", at: Date.now() }],
      }),
    );
    const noJump = await dumpWindow();
    ok(noJump.includes("JUMP 0 "), `a session with nowhere to go must offer no jump at all:\n${noJump}`);
    ok(noJump.includes("OPEN 1 在 cmux 中打开"), `and the open button is still the way in:\n${noJump}`);

    // The transport's *word* follows the machine: "在 cmux 中打开" where cmux can
    // be the window, and the honest "在终端里继续" where it cannot.
    const openable = {
      ...swiftArgs,
      preview: { ...PREVIEW, sessions: PREVIEW.sessions.map((session) => ({ ...session, jump: null, canOpen: true })) },
      failures: [{ key: "claude:/tmp/a.jsonl", message: "npx exited with code 1", at: Date.now() }],
    };
    await writeState(buildMenubarState(openable));
    const withCmux = await dumpWindow();
    ok(
      withCmux.includes("OPEN 1 在 cmux 中打开 enabled"),
      `a session that can be opened must say where it opens:\n${withCmux}`,
    );
    ok(withCmux.includes("JUMP 0 "), `and must not claim a window it does not have:\n${withCmux}`);

    await writeState(buildMenubarState({ ...openable, preview: { ...openable.preview, cmux: false } }));
    const withoutCmux = await dumpWindow();
    ok(
      withoutCmux.includes("OPEN 1 在终端里继续 enabled"),
      `without cmux the same command is a terminal, and the button must say so:\n${withoutCmux}`,
    );

    // A long reason must be *readable*, not cut off at one line. Only a render can
    // say so: the dump prints the string either way. The short reason above is the
    // baseline — the same surface with a sentence instead of a phrase must come
    // out taller, which is what "it wrapped instead of truncating" means.
    const shortPng = join(dir, "broken-short.png");
    const shortSize = /RENDER \d+x(\d+)/.exec(
      (await execFileAsync(paths.binary, ["--dir", dir, "--render", shortPng])).stdout,
    );
    // A real failure this plugin showed on screen, verbatim: the point of the
    // check is a sentence with a session id in it, which is what actually arrives.
    const longMessage =
      'resume failed for session "session-613d9857-d16c-4e40-b444-bc9b7ec2dec7": RemoteError: Unknown agent preset: codex';
    await writeState(
      buildMenubarState({
        ...swiftArgs,
        failures: [{ key: "claude:/tmp/a.jsonl", message: longMessage, at: Date.now() }],
      }),
    );
    const longPng = join(dir, "broken-long.png");
    const longSize = /RENDER \d+x(\d+)/.exec(
      (await execFileAsync(paths.binary, ["--dir", dir, "--render", longPng])).stdout,
    );
    ok(shortSize !== null && longSize !== null, "both failure states must render");
    ok(
      Number(longSize[1]) > Number(shortSize[1]),
      `a sentence-long reason must wrap and grow the surface, not truncate: ${shortSize[1]} vs ${longSize[1]}`,
    );
    // And the whole reason reaches the status line: a shortened one would hide the
    // session id, which is the part a person needs to act on it.
    const longDump = await dumpWindow();
    ok(
      longDump.includes(`STATUS 打开失败：${longMessage}`),
      `the whole reason must reach the label, not a shortened one:\n${longDump}`,
    );
    console.log("menubar: the popover says how slow a start is, and says when it failed");
  }
}

console.log("\nmenubar test: all assertions passed");
