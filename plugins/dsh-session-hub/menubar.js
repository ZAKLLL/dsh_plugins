/**
 * dsh-session-hub — the macOS menu bar bridge.
 *
 * A menu bar item is the one surface that has to work while the panel is
 * closed, so this half does two things on a timer:
 *
 *   **publish** the live snapshot to `state.json`, from the very same `preview`
 *     op the browser polls — no second scanner, so the menu bar and the panel
 *     can never disagree about what is running.
 *
 *   **consume** `command.json`, which the native helper writes when a menu item
 *     is chosen. Every command goes through the same op the panel calls — a
 *     switch is persisted and probed exactly as if it had been made there, and
 *     opening a session goes through `open`, so cmux-first is decided in one
 *     place and the menu bar cannot invent a second answer.
 *
 * The native half (`menubar/SessionHubMenuBar.swift`) is built on first use with
 * the system `swiftc` and spawned as a child of the Host process, so it lives and
 * dies with DSH. Nothing is installed into the system.
 *
 * @module dsh-session-hub/menubar
 */

import { execFile, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sessionHubHome } from "./shared.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The Swift source this bridge builds. */
export const MENUBAR_SOURCE = join(HERE, "menubar", "SessionHubMenuBar.swift");

/**
 * Defaults, and why each is what it is.
 *
 * There is no `enabled` here on purpose. A plugin that put an item in every
 * user's menu bar the moment it was installed would be a surprise, and it is the
 * one behaviour that cannot be undone by not looking at it — so the surface is
 * **off** until somebody asks for it, and the only place to ask is the panel
 * (`createMenubarController` below owns that answer). The session-hub config is
 * timing, not a second switch: two switches would disagree the first time
 * someone edits the one they are not looking at.
 *
 * `stateIntervalMs` matches the live view's own 2-second poll, so the menu and
 * the panel age together. `commandIntervalMs` is faster because it is the delay
 * a person feels after clicking a machine — and it only reads a tiny file.
 *
 */
export const MENUBAR_DEFAULTS = {
  stateIntervalMs: 2000,
  commandIntervalMs: 500,
};

/**
 * How long a fast command may take before the bridge gives up on it.
 *
 * Everything except the window-opening commands answers in well under a second
 * (a switch probes a machine; a jump hands a URL to the OS). The deadline is
 * not there to be hit — it is there so that a wedged op cannot silently stop the
 * menu bar from reading any further command, which is a failure that looks
 * exactly like a broken menu.
 */
const COMMAND_DEADLINE_MS = 30000;

const STATE_FILE = "state.json";
const COMMAND_FILE = "command.json";
const PREFERENCE_FILE = "preference.json";

function boundedInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

/**
 * Read `config.menubar` into the shape the bridge uses. Never throws.
 *
 * Only the intervals are read. Whether the menu bar exists at all is a person's
 * choice, made in the panel and remembered next to the helper — not a profile
 * setting that would need a restart to change.
 */
export function normalizeMenubarConfig(config) {
  const raw = config?.menubar;
  if (raw === null || raw === undefined || typeof raw !== "object") return { ...MENUBAR_DEFAULTS };
  return {
    stateIntervalMs: boundedInt(raw.stateIntervalMs, MENUBAR_DEFAULTS.stateIntervalMs, 500, 60000),
    commandIntervalMs: boundedInt(raw.commandIntervalMs, MENUBAR_DEFAULTS.commandIntervalMs, 100, 10000),
  };
}

/** Every file this bridge touches, in one place, so a test can move them. */
export function menubarPaths(dir) {
  return {
    dir,
    state: join(dir, STATE_FILE),
    command: join(dir, COMMAND_FILE),
    preference: join(dir, PREFERENCE_FILE),
    binary: join(dir, "SessionHubMenuBar"),
    helperLog: join(dir, "helper.log"),
    buildLog: join(dir, "build.log"),
    source: MENUBAR_SOURCE,
  };
}

/**
 * Whether the person asked for the menu bar.
 *
 * Off unless a stored `yes` says otherwise: a missing, unreadable or malformed
 * file is "no", because the safe answer for a surface that starts a process is
 * the one that starts nothing.
 */
export async function readMenubarPreference(paths) {
  try {
    const raw = JSON.parse(await readFile(paths.preference, "utf8"));
    return raw?.enabled === true;
  } catch {
    return false;
  }
}

/** Remember the choice. Atomic, so a crash cannot leave a half-written answer. */
export async function writeMenubarPreference(paths, enabled) {
  await mkdir(dirname(paths.preference), { recursive: true });
  const temporary = `${paths.preference}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify({ version: 1, enabled: enabled === true }, null, 2), "utf8");
  await rename(temporary, paths.preference);
}

/**
 * One session row, as the helper's vocabulary has it.
 *
 * Copied field by field rather than spread, because this file *is* the helper's
 * whole vocabulary: a field that is not listed here does not exist as far as the
 * menu is concerned, and a stray large one (a preview's `input` / `output`, say)
 * would be rewritten every two seconds for nothing.
 */
function sessionRow(session) {
  return {
    key: session.key ?? null,
    agent: session.agent ?? null,
    agentLabel: session.agentLabel ?? null,
    title: session.title ?? null,
    project: session.project ?? null,
    cwd: session.cwd ?? null,
    pid: session.pid ?? null,
    elapsedMs: session.elapsedMs ?? null,
    cpuPercent: session.cpuPercent ?? null,
    rssKb: session.rssKb ?? null,
    resumeCommand: session.resumeCommand ?? null,
    // Where a jump would go, or null. Named rather than boolean because the menu
    // draws it on a button: "跳到 ChatGPT" is what the person is deciding.
    jump: session.jump ?? null,
    // And whether this row can be opened from here at all: the menu bar cannot
    // hand a session to a DSH window, and it cannot type into its own terminal
    // tab, so the Host says which rows it can actually finish.
    canOpen: session.canOpen === true,
    // Why it cannot, when it cannot, as facts rather than a sentence: the popup
    // has the language and the Host only has the reason.
    blocked: session.blocked ?? null,
    // The rest is what the detail popup shows about a row — a model name is
    // worth a line, and "when did it last do anything" is the question someone
    // opening the popup is usually asking.
    model: session.model ?? null,
    at: session.at ?? null,
    pending: session.pending ?? null,
  };
}

/**
 * Fold the op answers into the one document the helper reads.
 *
 * Two shapes of the same rows, on purpose. The flat `sessions` are the machine
 * the panel is pointed at — what the menu and the detail popup have always read
 * — and `machines` is every machine, which is what the panel shows: the menu bar
 * is the one surface that can answer "what is running everywhere" without anyone
 * switching between machines to ask.
 *
 * The machine the panel is on appears in `machines` with the **live** rows from
 * above rather than the sweep's copy of them. Both are the same Host code, but
 * one is a few seconds older, and a status bar disagreeing with the window
 * behind it about what is running is exactly the failure this plugin exists to
 * prevent.
 */
export function buildMenubarState({ environments, preview, machines, opening, failures, now = Date.now() }) {
  const failed = preview?.ok === false;
  const active = environments?.active ?? null;
  const activeId = active?.id ?? null;
  const sessions = (failed ? [] : (preview?.sessions ?? [])).map(sessionRow);

  const listed = (Array.isArray(machines) ? machines : []).map((machine) => {
    const mine = machine?.id === activeId;
    const rows = mine && !failed ? sessions : (machine?.sessions ?? []).map(sessionRow);
    return {
      id: machine?.id ?? null,
      kind: machine?.kind ?? null,
      label: machine?.label ?? null,
      alias: machine?.alias ?? null,
      active: mine,
      // The live read is the truth for the machine the panel is on: a machine the
      // sweep gave up on a moment ago and that has answered since is not down.
      reachable: mine && !failed ? true : machine?.reachable === true,
      // Which machine is down, and why, in the probe's own words: a machine that
      // is unreachable and a machine that is missing from the list are different
      // facts, and only one of them is answered by showing nothing.
      error: mine && !failed ? null : (machine?.reachable === true ? null : (machine?.error ?? null)),
      cmux: mine && !failed ? preview?.cmux === true : machine?.cmux === true,
      runningCount: mine && !failed ? (preview?.runningCount ?? rows.length) : (machine?.runningCount ?? rows.length),
      at: mine && !failed ? now : (machine?.at ?? null),
      sessions: rows,
    };
  });

  return {
    // 2: the machine list arrived. The flat fields below are unchanged, so a
    // helper that only understands them still draws the machine it always did.
    version: 2,
    // Whether cmux is on this machine, which is what decides the *word* on the
    // open button: "在 cmux 中打开" is a different promise from "在终端里继续",
    // and only the Host can tell which one it can keep.
    cmux: preview?.cmux === true,
    generatedAt: now,
    active,
    environments: environments?.environments ?? [],
    runningCount: failed ? 0 : (preview?.runningCount ?? sessions.length),
    sessions,
    machines: listed,
    // An unreachable machine is stated, never drawn as an empty one.
    error: failed ? (preview.error ?? "the preview failed") : null,
    // A session being opened right now, and one that failed to open. Without
    // these the popup can only ever say "opening…", which after a while is not a
    // status but a lie: cmux can genuinely take seconds to come up, and a
    // refusal has to be sayable where the click was made.
    opening:
      opening === null || opening === undefined
        ? null
        : { key: opening.key, elapsedMs: Math.max(0, now - opening.at) },
    failures: (failures ?? [])
      .filter((entry) => entry !== null && entry !== undefined)
      .map((entry) => ({ key: entry.key, message: entry.message, at: entry.at })),
  };
}

/** What a parsed command must carry, and which actions exist at all. */
const COMMAND_FIELDS = {
  refresh: [],
  // The menu's own "quit" is a *choice*, not a crash: it has to travel back to
  // the Host so the remembered answer becomes "off" too. A helper that simply
  // exited would be put back on the next DSH start, having been asked to leave.
  "menubar-off": [],
  environment: ["id"],
  "session-focus": ["key"],
  "session-open": ["key"],
};

/** A parsed command, or null for anything malformed. */
export function validMenubarCommand(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const fields = COMMAND_FIELDS[raw.action];
  if (fields === undefined) return null;
  const seq = Number(raw.seq);
  if (!Number.isFinite(seq)) return null;
  const command = { seq, action: raw.action };
  for (const field of fields) {
    const value = raw[field];
    if (typeof value !== "string" || value === "") return null;
    command[field] = value;
  }
  return command;
}

/** The helper's pending command, or null when there is none or it is unreadable. */
export async function readMenubarCommand(paths) {
  let text;
  try {
    text = await readFile(paths.command, "utf8");
  } catch {
    return null;
  }
  try {
    return validMenubarCommand(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Write the snapshot atomically, so the helper never reads half a document. */
export async function writeMenubarState(paths, state) {
  const temporary = `${paths.state}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2), "utf8");
  await rename(temporary, paths.state);
}

/** Whether the helper binary is missing or older than the source it came from. */
export function helperNeedsBuild(binaryStat, sourceStat) {
  if (binaryStat === null || binaryStat === undefined) return true;
  if (sourceStat === null || sourceStat === undefined) return false;
  return binaryStat.mtimeMs < sourceStat.mtimeMs;
}

/** Where a `swiftc` might be, in the order worth trying. */
export function swiftcCandidates(environment = process.env) {
  return [
    environment.DSH_SESSION_HUB_SWIFTC,
    "/usr/bin/swiftc",
    // The command line tools' own toolchain, which keeps working when the selected
    // developer directory is an Xcode that cannot be used.
    "/Library/Developer/CommandLineTools/usr/bin/swiftc",
    "/usr/local/bin/swiftc",
    "/opt/homebrew/bin/swiftc",
  ].filter((candidate) => typeof candidate === "string" && candidate !== "");
}

function statOrNull(path) {
  return stat(path).catch(() => null);
}

/** Where a command-line-tools toolchain keeps its SDKs. */
const CLT_SDK_ROOT = "/Library/Developer/CommandLineTools/SDKs";

/**
 * The newest macOS SDK a set of SDK directory names offers.
 *
 * A toolchain compiles for its *own* default target, which follows the running OS,
 * and loads the standard library out of whichever SDK it ships. When those two
 * disagree — an OS newer than the command line tools, which is the ordinary state
 * of a Mac that has been updated — every compile fails with "unable to load
 * standard library for target '…'". Naming the newest SDK the tools do have, and a
 * target no newer than it, is the difference between "cannot build a menu bar" and
 * a menu bar. Nothing here is a guess about which compiler is right: it is the
 * compiler's own directory listing.
 *
 * @returns {{path: string, target: string} | null}
 */
export function newestSdk(names, root = CLT_SDK_ROOT) {
  const found = [];
  for (const name of names ?? []) {
    const match = /^MacOSX([0-9]+(?:\.[0-9]+)*)\.sdk$/.exec(name);
    if (match === null) continue;
    found.push({ name, parts: match[1].split(".").map(Number) });
  }
  if (found.length === 0) return null;
  found.sort((left, right) => {
    for (let index = 0; index < Math.max(left.parts.length, right.parts.length); index += 1) {
      const difference = (right.parts[index] ?? 0) - (left.parts[index] ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  });
  const best = found[0];
  return { path: join(root, best.name), target: `macosx${best.parts[0]}.0` };
}

/** The architecture swiftc names for this machine, as a target triple component. */
function swiftArch() {
  return process.arch === "x64" ? "x86_64" : process.arch;
}

async function sdkForRetry() {
  const names = await readdir(CLT_SDK_ROOT).catch(() => []);
  return newestSdk(names);
}

function runSwiftc(swiftc, args) {
  return new Promise((resolve) => {
    execFile(swiftc, args, { timeout: 180000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: error === null, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/**
 * Build the helper if it is missing or stale.
 *
 * A missing `swiftc` is a normal outcome, not an error: a Mac without the Xcode
 * command line tools simply has no menu bar, and the panel keeps working.
 *
 * @returns {Promise<{ok: true, binary: string, built: boolean} | {ok: false, reason: string}>}
 */
export async function ensureMenubarHelper(paths) {
  const binaryStat = await statOrNull(paths.binary);
  const sourceStat = await statOrNull(paths.source);
  if (!helperNeedsBuild(binaryStat, sourceStat)) return { ok: true, binary: paths.binary, built: false };
  if (sourceStat === null) return { ok: false, reason: `helper source is missing: ${paths.source}` };

  // Existing is not the same as working. `/usr/bin/swiftc` is a shim for whatever
  // developer directory is selected, and a selected Xcode that has never had its
  // licence agreed refuses every invocation — on a machine whose command line
  // tools are installed and fine. So each candidate is tried, and only the first
  // failure is worth reporting.
  let firstFailure = null;
  let attempted = 0;

  /**
   * Every attempt worth explaining goes in the log, appended so a retry cannot
   * erase the failure that provoked it — that pair is the whole diagnosis.
   */
  const record = async (label, result) => {
    try {
      const previous = await readFile(paths.buildLog, "utf8").catch(() => "");
      const kept = previous.length > 16384 ? previous.slice(-16384) : previous;
      const body = result.ok ? "built" : result.stderr || result.stdout;
      await writeFile(paths.buildLog, `${kept}${new Date().toISOString()}\n[${label}]\n${body}\n`, "utf8");
    } catch {
      /* The build failure itself is the finding; the log is a convenience. */
    }
  };

  const attempt = async (candidate, extra) => {
    const args = ["-swift-version", "5", "-O", ...extra, "-o", paths.binary, paths.source];
    const result = await runSwiftc(candidate, args);
    // A plain compile that works is the ordinary case and leaves nothing to
    // diagnose, so it is the only attempt that is not written down.
    if (!result.ok || extra.length > 0) {
      await record(extra.length === 0 ? candidate : `${candidate} ${extra.join(" ")}`, result);
    }
    if (result.ok) return { ok: true };
    const message = (result.stderr || result.stdout).trim().split("\n").slice(0, 4).join("\n");
    if (firstFailure === null) firstFailure = message;
    return { ok: false, message };
  };

  for (const candidate of swiftcCandidates()) {
    if ((await statOrNull(candidate)) === null) continue;
    attempted += 1;
    const plain = await attempt(candidate, []);
    if (plain.ok) return { ok: true, binary: paths.binary, built: true };
    // Only the one failure that a named SDK actually fixes is retried: anything
    // else is a compiler with its own opinion, and repeating it with flags would
    // just bury the first message.
    if (!/unable to load standard library/.test(plain.message)) continue;
    const sdk = await sdkForRetry();
    if (sdk === null) continue;
    const pinned = await attempt(candidate, ["-sdk", sdk.path, "-target", `${swiftArch()}-apple-${sdk.target}`]);
    if (pinned.ok) return { ok: true, binary: paths.binary, built: true };
  }
  if (attempted === 0) {
    return { ok: false, reason: "no swiftc found (the Xcode command line tools provide it)" };
  }
  return { ok: false, reason: `swiftc failed: ${(firstFailure ?? "").split("\n")[0] || "no output"}` };
}

/**
 * Start the helper as a child of this process.
 *
 * `--host-pid` is the leash: the helper watches it and exits when DSH does, so a
 * crashed Host cannot leave a permanent orphan in the menu bar that the next
 * launch would then duplicate.
 */
export function spawnMenubarHelper(binary, dir, hostPid, paths) {
  let log = null;
  try {
    log = openSync(paths.helperLog, "a");
  } catch {
    log = null;
  }
  const child = spawn(binary, ["--dir", dir, "--host-pid", String(hostPid)], {
    detached: false,
    stdio: log === null ? "ignore" : ["ignore", log, log],
    env: { ...process.env, DSH_SESSION_HUB_MENUBAR_DIR: dir },
  });
  // The child holds its own copy; this process does not need to keep the pipe.
  if (log !== null) {
    try {
      closeSync(log);
    } catch {
      /* Nothing to close. */
    }
  }
  child.on("error", () => {
    /* Reported through the state file's absence, not a crash. */
  });
  return child;
}

/**
 * Every command the helper can send, as the op call it becomes.
 *
 * This is the whole bridge surface, and it is deliberately the *same* ops the
 * panel calls: the menu bar is a second client of one mechanism, not a second
 * implementation of it — which is what makes cmux-first, the remote-SSH ssh, and
 * the refusal wording identical on both surfaces. A missing entry means an
 * action nobody wired, which is better than one nobody can trace.
 */
const COMMAND_OPS = {
  environment: (command) => ({ op: "environment", action: "set", id: command.id }),
  refresh: () => null,
  // Opening a session by its *window* rather than by a transport: this is the
  // one action that starts nothing, which is what makes it the right answer for
  // a session whose agent is running and holding its own store.
  "session-focus": (command) => ({ op: "open", key: command.key, via: "focus" }),
  // And the transport way, exactly as the panel asks for it: cmux first when it
  // is there, a terminal otherwise. The Host decides which, the same way it does
  // for every other surface.
  "session-open": (command) => ({ op: "open", key: command.key, via: "terminal" }),
};

/** The op call for one command; null when it needs no call at all. */
export function payloadFor(command) {
  const build = COMMAND_OPS[command?.action];
  return build === undefined ? null : build(command);
}

/**
 * Publish, consume, repeat — until the returned dispose is called.
 *
 * Ownership is the caller's: this function starts the surface when it is called
 * and stops it when the dispose is called. Whether it *should* be running is the
 * controller's question (`createMenubarController`), which is the one answer the
 * panel and the remembered preference share.
 *
 * `deps` exists so a test can drive the whole loop with a fake dispatcher and a
 * fake spawner: the file protocol is the part worth asserting, and it is the part
 * that cannot be checked by reading the Swift.
 *
 * @returns {() => void} dispose
 */
export function startMenubar(ctx, config, deps = {}) {
  const settings = normalizeMenubarConfig(config);
  if (process.platform !== "darwin") return () => {};

  const { dispatch, environmentInfo, onProblem, onReady, onExit, onDisable, sweep } = deps;
  const build = deps.ensureHelper ?? ensureMenubarHelper;
  const launch = deps.spawnHelper ?? spawnMenubarHelper;

  const dir = join(sessionHubHome(), "menubar");
  const paths = menubarPaths(dir);

  let child = null;
  let stateTimer = null;
  let commandTimer = null;
  let stopped = false;
  let publishing = false;
  let switching = false;
  let lastSeq = 0;
  /**
   * A publish that arrived while one was already running.
   *
   * Skipping a publish that overlaps another is right — the snapshot is built
   * from scratch either way, so a second one in flight buys nothing. Skipping the
   * *reason* for it is not: "立即刷新" that lands during a publish used to be
   * dropped outright, which is a menu item that does nothing, and so did the
   * publish that announces an open settling, which is what the popup is waiting
   * for. So the request is kept, with the strongest urgency it was asked for, and
   * run the moment the current one finishes.
   */
  let queued = null;
  /**
   * A session being opened right now.
   *
   * Tracked separately from `switching` on purpose. Bringing up cmux, or an ssh
   * terminal, can honestly take seconds, and holding the command channel for
   * that long wedges everything behind it — which is exactly what happened the
   * first time this shipped: one slow open and no click afterwards was ever read
   * again. The popup learns the outcome from the snapshot instead.
   */
  let openInFlight = null;
  /** Sessions that failed to open, by key, until one succeeds. */
  const failures = new Map();
  /**
   * The last full sweep of every machine.
   *
   * Held so that a publish which could not take a new one — a sweep still
   * running, a Host that threw — still has the other machines to draw. The rows
   * carry their own snapshot time, so a surface can say how old they are instead
   * of presenting them as right now.
   */
  let lastMachines = null;

  const report = (reason) => {
    if (typeof onProblem === "function") onProblem(reason);
  };

  /**
   * Answer the owner exactly once: did the surface come up, and if not why not.
   *
   * `report` is the log line (a stale helper still draws, a command failed); this
   * is the verdict the panel's switch is allowed to show. Two different promises
   * on purpose: a build that failed but left an older binary running is a
   * *working* status item with a caveat, and turning the switch off for it would
   * take away the surface that does work.
   */
  let settled = false;
  const tellReady = (result) => {
    if (settled) return;
    settled = true;
    if (typeof onReady === "function") onReady(result);
  };

  /**
   * Every machine's rows, or null when this Host cannot sweep.
   *
   * The sweep is asked for rather than driven from here: it borrows the Host's
   * machine bindings for its whole length, so it is the Host that has to
   * serialize it against the panel's own reads. Failing is not fatal — the panel
   * still shows the machine the panel is on, which is exactly what this surface
   * did before it could show the others.
   */
  const machinesNow = async (force) => {
    if (typeof deps.sweep !== "function") return null;
    try {
      return await deps.sweep({ force });
    } catch (error) {
      report(`menu bar could not read every machine: ${String(error?.message ?? error)}`);
      return null;
    }
  };

  const publish = async (options = {}) => {
    if (stopped) return;
    if (publishing) {
      // Do not drop the request — see `queued`.
      queued = { force: options.force === true || queued?.force === true };
      return;
    }
    publishing = true;
    try {
      const environments = typeof environmentInfo === "function" ? environmentInfo() : null;
      const preview = typeof dispatch === "function" ? await dispatch({ op: "preview" }, ctx) : null;
      const swept = await machinesNow(options.force === true);
      if (swept !== null) lastMachines = swept;
      await writeMenubarState(
        paths,
        buildMenubarState({
          environments,
          preview,
          // The last sweep, when this publish could not afford a new one: a
          // machine that is down must not take the other machines' rows off the
          // surface with it.
          machines: swept ?? lastMachines,
          opening: openInFlight,
          failures: [...failures.values()],
          now: Date.now(),
        }),
      );
    } catch (error) {
      // Writing the failure keeps the menu honest: it says the environment is
      // unusable instead of freezing on the last good numbers.
      const failed = buildMenubarState({
        environments: null,
        preview: { ok: false, error: String(error?.message ?? error) },
        machines: lastMachines,
        now: Date.now(),
      });
      try {
        await writeMenubarState(paths, failed);
      } catch {
        /* Nothing left to report through. */
      }
    } finally {
      publishing = false;
      const next = queued;
      queued = null;
      // After a publish, never inside it: publishing is what this re-enters.
      if (next !== null && !stopped) void publish(next);
    }
  };

  /**
   * Publish again after the interval.
   *
   * A self-rescheduling timeout rather than an interval, so a publish that takes
   * longer than the period cannot stack up behind itself. Opening a session
   * publishes immediately when it starts and again when it settles (see
   * `startOpening`), so the popup never waits out a whole period to change.
   */
  const scheduleState = () => {
    if (stopped) return;
    stateTimer = setTimeout(() => {
      void publish().then(scheduleState, scheduleState);
    }, settings.stateIntervalMs);
  };

  /**
   * Open a session without blocking the command channel.
   *
   * The popup learns the outcome from the snapshot, not from this promise, so
   * there is nothing to wait for here. A second click on the same row while it
   * is coming up is dropped rather than starting a second window for one
   * session.
   */
  const startOpening = (command) => {
    if (openInFlight !== null && openInFlight.key === command.key) return;
    const entry = { key: command.key, at: Date.now() };
    openInFlight = entry;
    failures.delete(command.key);
    const payload = payloadFor(command);
    const started = payload === null || typeof dispatch !== "function" ? Promise.resolve(null) : dispatch(payload, ctx);
    Promise.resolve(started)
      .then((result) => {
        // An op reports an ordinary refusal as `{ok:false, error}` — a cmux that
        // refused, a session that is gone, a Host with no such row. Only a
        // *throw* used to count as a failure, so those answers were read as
        // success: the command was consumed, no window ever appeared, and the
        // popup sat on "正在打开…" forever with nothing to retry and no reason to
        // show. A result that says no is a failure too.
        if (result?.ok === false) {
          const message = String(result.error ?? "could not open the session");
          failures.set(command.key, { key: command.key, at: Date.now(), message });
          report(`menu bar could not open a session: ${message}`);
          return;
        }
        failures.delete(command.key);
      })
      .catch((error) => {
        failures.set(command.key, { key: command.key, at: Date.now(), message: String(error?.message ?? error) });
        report(`menu bar could not open a session: ${String(error?.message ?? error)}`);
      })
      .finally(() => {
        if (openInFlight === entry) openInFlight = null;
        void publish();
      });
    void publish();
  };

  /**
   * Jump to a session's window without blocking the command channel.
   *
   * A jump hands a URL to the OS or focuses an application, so it is quick
   * enough to sit on the command channel — but it is still fire-and-forget: the
   * window coming to the front *is* the answer, and it takes the focus away from
   * the popup that asked for it. Only a throw is worth a line in the log.
   */
  const openWindow = (command) => {
    const payload = payloadFor(command);
    if (payload === null || typeof dispatch !== "function") return;
    Promise.resolve(dispatch(payload, ctx))
      .catch((error) => report(`menu bar could not open a session: ${String(error?.message ?? error)}`))
      .finally(() => {
        void publish();
      });
  };

  /** Await something, but never longer than this. A wedged command is not an answer. */
  const withDeadline = (promise, ms, label) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} did not answer within ${Math.round(ms / 1000)}s`)), ms);
      timer.unref?.();
      Promise.resolve(promise).then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });

  const pollCommand = async () => {
    if (stopped || switching) return;
    const command = await readMenubarCommand(paths);
    if (command === null) return;
    // Consume before acting: a switch can take seconds, and re-applying a
    // half-observed command would be worse than losing one. A command older
    // than what we already applied is consumed too, so a stale file cannot sit
    // there being re-read forever.
    try {
      await unlink(paths.command);
    } catch {
      /* Already gone. */
    }
    if (command.seq <= lastSeq) return;
    lastSeq = command.seq;

    // The one command that ends this surface. It is answered by the owner, so
    // the choice is remembered and the helper is stopped by the same path the
    // panel's switch uses — no second "off" implementation.
    if (command.action === "menubar-off") {
      if (typeof onDisable === "function") await onDisable();
      return;
    }

    // Opening a window is the slow command, and it is fire-and-forget: see
    // `startOpening`.
    if (command.action === "session-open") {
      startOpening(command);
      return;
    }

    switching = true;
    try {
      const payload = payloadFor(command);
      if (payload !== null && typeof dispatch === "function") {
        await withDeadline(dispatch(payload, ctx), COMMAND_DEADLINE_MS, command.action);
      }
    } catch (error) {
      report(`menu bar command failed: ${String(error?.message ?? error)}`);
    } finally {
      switching = false;
    }
    // Every command is answered by a fresh snapshot: the window that asked for
    // it should not have to wait out the whole interval to see the effect.
    //
    // Two of them also earn a fresh *sweep*, which is the expensive half. A
    // refresh is someone saying the numbers are wrong, and a switch changes which
    // machine is active — so the machine just left has to be read again to stay
    // on the list, and the one just entered must not be shown from the sweep that
    // described it a moment ago. A jump or an open needs neither: both are about
    // a row that is already drawn.
    const reSweep = command.action === "refresh" || command.action === "environment";
    void publish({ force: reSweep });
  };

  const begin = async () => {
    try {
      await mkdir(dir, { recursive: true });
      const helper = await build(paths);
      if (helper.ok !== true) {
        // A helper that cannot be rebuilt is not a reason to take the menu bar off
        // someone's screen. An older build still draws the active machine — the
        // state document is shaped to stay readable for exactly this — so it is
        // started anyway, with the reason reported. A surface that is a version
        // behind is a worse surface, not a missing one.
        if ((await statOrNull(paths.binary)) === null) {
          report(helper.reason);
          tellReady({ ok: false, reason: helper.reason });
          return;
        }
        report(`${helper.reason} — the menu bar is running the helper that was already built`);
      }
      if (stopped) return;
      child = launch(paths.binary, dir, process.pid, paths);
      // A helper that goes away on its own — a crash, or the macOS "quit" — must
      // not leave the bridge polling a surface nobody can see. The owner decides
      // what that means for the remembered choice.
      if (child !== null && typeof child?.once === "function") {
        child.once("exit", () => {
          child = null;
          if (typeof onExit === "function") onExit();
        });
      }
      tellReady({
        ok: true,
        degraded: helper.ok !== true,
        reason: helper.ok === true ? null : helper.reason,
      });
      void publish().then(scheduleState, scheduleState);
      commandTimer = setInterval(() => {
        void pollCommand();
      }, settings.commandIntervalMs);
    } catch (error) {
      const reason = `menu bar bridge failed to start: ${String(error?.message ?? error)}`;
      report(reason);
      tellReady({ ok: false, reason });
    }
  };

  void begin();

  return () => {
    stopped = true;
    if (stateTimer !== null) clearTimeout(stateTimer);
    if (commandTimer !== null) clearInterval(commandTimer);
    if (child !== null) {
      try {
        child.kill();
      } catch {
        /* Already gone. */
      }
    }
  };
}

/**
 * The one owner of "is the menu bar on?".
 *
 * The panel draws a switch, the native menu draws a "quit", and a restart has to
 * remember the answer — three places that would otherwise each decide for
 * themselves whether the bridge is running. This turns all three into calls on
 * one piece of state:
 *
 *   - nothing is started until `setEnabled(true)` (or a remembered `yes` on
 *     start), because the default has to be *off*: this plugin must not put a
 *     status item on a menu bar its owner did not ask about;
 *   - the choice is written to `preference.json` before the helper is started,
 *     so a crash or a restart cannot silently change it;
 *   - a helper that cannot come up turns the switch back off and says why, rather
 *     than leaving a checked box promising a surface that is not there.
 *
 * `deps` carries the same Host facts `startMenubar` needs, plus `onProblem` for
 * the log line. `platform` is overridable for the tests, which otherwise could
 * not check the macOS-only refusal.
 */
export function createMenubarController({ ctx, config, deps = {} } = {}) {
  const settings = normalizeMenubarConfig(config);
  const paths = menubarPaths(join(sessionHubHome(), "menubar"));
  const supported = (deps.platform ?? process.platform) === "darwin";

  let enabled = false;
  let starting = false;
  let running = false;
  /** Why the surface could not be started, in the bridge's own words. */
  let problem = null;
  /** A caveat that did not stop the surface (a stale helper still drawing). */
  let notice = null;
  let stop = null;
  let disposed = false;
  /**
   * Which start the pending callbacks belong to.
   *
   * A disable that lands while a helper is still being built would otherwise be
   * followed by that build's "ready" and a status item nobody asked for any more.
   */
  let generation = 0;
  /** Serialised, so a double-click on the switch cannot start and stop at once. */
  let chain = Promise.resolve();

  const report = (reason) => {
    if (typeof deps.onProblem === "function") deps.onProblem(reason);
  };

  const status = () => ({
    supported,
    enabled,
    starting,
    running,
    problem,
    notice,
  });

  const remember = async (value) => {
    try {
      await writeMenubarPreference(paths, value);
    } catch (error) {
      // The surface can still run this session; only the memory failed, and a
      // switch that silently forgets is worth exactly this line in the log.
      report(`could not remember the status bar choice: ${String(error?.message ?? error)}`);
    }
  };

  /** Stop the bridge, if any, and invalidate its pending callbacks. */
  const halt = () => {
    generation += 1;
    starting = false;
    running = false;
    if (stop === null) return;
    const dispose = stop;
    stop = null;
    try {
      dispose();
    } catch {
      /* Already gone. */
    }
  };

  const startBridge = () => {
    if (disposed || !supported || stop !== null || starting) return;
    const mine = (generation += 1);
    starting = true;
    running = false;
    problem = null;
    notice = null;
    stop = startMenubar(ctx, { menubar: settings }, {
      ...deps,
      onProblem: report,
      onReady: (result) => {
        if (mine !== generation || disposed) return;
        starting = false;
        if (result?.ok === true) {
          running = true;
          notice = typeof result.reason === "string" && result.reason !== "" ? result.reason : null;
          return;
        }
        const reason =
          typeof result?.reason === "string" && result.reason !== "" ? result.reason : "the menu bar helper did not start";
        problem = reason;
        running = false;
        halt();
        enabled = false;
        void remember(false);
      },
      onExit: () => {
        if (mine !== generation || disposed) return;
        // The process is already gone, but the timers that fed it are not:
        // clearing them here is what lets the switch start a fresh bridge
        // instead of finding a stale dispose and silently doing nothing.
        halt();
        // A quit that came from the panel or the remembered preference was
        // already accounted for by `halt`; only an exit nobody asked for lands
        // here, and it must not come back on the next start.
        if (!enabled) return;
        enabled = false;
        problem = "the menu bar helper exited";
        void remember(false);
      },
      onDisable: () => {
        void setEnabled(false).catch(() => {});
      },
    });
    if (typeof stop !== "function") stop = null;
  };

  const apply = async (next) => {
    if (disposed) return { ok: false, error: "session-hub is not active", ...status() };
    if (next && !supported) {
      return { ok: false, error: "the status bar is only available on macOS", ...status() };
    }
    if (next) {
      enabled = true;
      problem = null;
      await remember(true);
      if (!starting && !running) startBridge();
      return { ok: true, ...status() };
    }
    enabled = false;
    problem = null;
    notice = null;
    await remember(false);
    halt();
    return { ok: true, ...status() };
  };

  const setEnabled = (next) => {
    const run = () => apply(next === true);
    const queued = chain.then(run, run);
    // A refusal is an answer, not a broken chain: the next click must still run.
    chain = queued.catch(() => {});
    return queued;
  };

  /**
   * Start what was on last time, and nothing else.
   *
   * Called once per Host generation. A remembered "off" — or no file at all —
   * must not touch the menu bar, which is the whole default this exists to keep.
   */
  const restore = async () => {
    if (disposed || !supported) return status();
    if (!(await readMenubarPreference(paths))) return status();
    if (disposed) return status();
    return setEnabled(true);
  };

  const dispose = () => {
    disposed = true;
    enabled = false;
    halt();
  };

  return { status, setEnabled, restore, dispose, paths };
}
