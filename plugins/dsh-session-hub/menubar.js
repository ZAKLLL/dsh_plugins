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
 *     is chosen. The one command that changes anything is an environment switch,
 *     and it goes through the `environment` op, so the choice is persisted and
 *     probed exactly as if it had been made in the panel.
 *
 * The native half (`menubar/SessionHubMenuBar.swift`) is built on first use with
 * the system `swiftc` and spawned as a child of the Host process, so it lives and
 * dies with DSH. Nothing is installed into the system.
 *
 * @module dsh-session-hub/menubar
 */

import { execFile, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sessionHubHome } from "./shared.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The Swift source this bridge builds. */
export const MENUBAR_SOURCE = join(HERE, "menubar", "SessionHubMenuBar.swift");

/**
 * Defaults, and why each is what it is.
 *
 * `enabled` is false: a plugin that put an item in every user's menu bar the
 * moment it was installed would be a surprise, and it is the one behaviour that
 * cannot be undone by not looking at it. The panel's config turns it on.
 *
 * `stateIntervalMs` matches the live view's own 2-second poll, so the menu and
 * the panel age together. `commandIntervalMs` is faster because it is the delay
 * a person feels after clicking a machine — and it only reads a tiny file.
 *
 * `chatIntervalMs` only applies while a conversation is open, and it is much
 * faster because it is typed into: a reply that shows up two seconds after the
 * agent stopped talking is the difference between a window and a toy.
 */
export const MENUBAR_DEFAULTS = {
  enabled: false,
  stateIntervalMs: 2000,
  commandIntervalMs: 500,
  chatIntervalMs: 800,
};

/** One message's worth of text on the wire; the window is a view, not an archive. */
const CHAT_TEXT_LIMIT = 2000;

/** How many trailing lines of a conversation the window renders. */
const CHAT_LINE_LIMIT = 10;

/**
 * How long a fast command may take before the bridge gives up on it.
 *
 * Everything except `chat-open` answers in well under a second (a switch probes
 * a machine; a turn is already running by the time it is sent). The deadline is
 * not there to be hit — it is there so that a wedged op cannot silently stop the
 * menu bar from reading any further command, which is a failure that looks
 * exactly like a broken menu.
 */
const COMMAND_DEADLINE_MS = 30000;

const STATE_FILE = "state.json";
const COMMAND_FILE = "command.json";

function boundedInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

/** Read `config.menubar` into the shape the bridge uses. Never throws. */
export function normalizeMenubarConfig(config) {
  const raw = config?.menubar;
  if (raw === true) return { ...MENUBAR_DEFAULTS, enabled: true };
  if (raw === null || raw === undefined || typeof raw !== "object") return { ...MENUBAR_DEFAULTS };
  return {
    enabled: raw.enabled === true,
    stateIntervalMs: boundedInt(raw.stateIntervalMs, MENUBAR_DEFAULTS.stateIntervalMs, 500, 60000),
    commandIntervalMs: boundedInt(raw.commandIntervalMs, MENUBAR_DEFAULTS.commandIntervalMs, 100, 10000),
    chatIntervalMs: boundedInt(raw.chatIntervalMs, MENUBAR_DEFAULTS.chatIntervalMs, 200, 10000),
  };
}

/** Every file this bridge touches, in one place, so a test can move them. */
export function menubarPaths(dir) {
  return {
    dir,
    state: join(dir, STATE_FILE),
    command: join(dir, COMMAND_FILE),
    binary: join(dir, "SessionHubMenuBar"),
    helperLog: join(dir, "helper.log"),
    buildLog: join(dir, "build.log"),
    source: MENUBAR_SOURCE,
  };
}

/**
 * Fold the op answers into the one document the helper reads.
 *
 * The sessions are copied field by field rather than spread, because this file
 * is the helper's whole vocabulary: a field that is not listed here does not
 * exist as far as the menu is concerned, and a stray large one (a preview's
 * `input` / `output`, say) would be rewritten every two seconds for nothing.
 *
 * Conversations are copied the same way and capped: a window needs the tail of
 * an answer, not every byte of it, and this document is rewritten on a timer.
 */
export function buildMenubarState({ environments, preview, chats, opening, failures, now = Date.now() }) {
  const failed = preview?.ok === false;
  const sessions = (failed ? [] : (preview?.sessions ?? [])).map((session) => ({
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
    canChat: session.canChat === true,
    pending: session.pending ?? null,
  }));
  const open = openChats(chats);
  const openKeys = new Set(open.map((chat) => chat.key));
  return {
    version: 1,
    generatedAt: now,
    active: environments?.active ?? null,
    environments: environments?.environments ?? [],
    runningCount: failed ? 0 : (preview?.runningCount ?? sessions.length),
    sessions,
    // An unreachable machine is stated, never drawn as an empty one.
    error: failed ? (preview.error ?? "the preview failed") : null,
    chats: open,
    // A conversation still coming up, and one that failed to. Without these the
    // window can only ever say "opening…", which after a minute is not a status
    // but a lie: the first `npx` of an agent's ACP server really can take that
    // long, and a failure has to be sayable.
    opening:
      opening === null || opening === undefined
        ? null
        : { key: opening.key, elapsedMs: Math.max(0, now - opening.at) },
    failures: (failures ?? [])
      .filter((entry) => entry !== null && entry !== undefined && !openKeys.has(entry.key))
      .map((entry) => ({ key: entry.key, message: entry.message, at: entry.at })),
  };
}

/**
 * The open conversations, trimmed for the wire.
 *
 * Nothing here is invented: `messages` is a fold of the view session's own log
 * and `options` are the agent's own, so the window offers exactly what the panel
 * would offer for the same decision.
 */
export function openChats(chats) {
  return (Array.isArray(chats) ? chats : []).map((chat) => ({
    key: chat.key ?? null,
    title: chat.title ?? null,
    agent: chat.agent ?? null,
    agentLabel: chat.agentLabel ?? null,
    environment: chat.environment ?? null,
    sessionId: chat.sessionId ?? null,
    cwd: chat.cwd ?? null,
    resumeCommand: chat.resumeCommand ?? null,
    busy: chat.busy === true,
    messages: (Array.isArray(chat.messages) ? chat.messages : []).slice(-CHAT_LINE_LIMIT).map((message) => ({
      role: message?.role ?? "assistant",
      text: truncate(message?.text, CHAT_TEXT_LIMIT),
    })),
    pending: (Array.isArray(chat.pending) ? chat.pending : []).map((entry) => ({
      id: entry?.id ?? null,
      expiresAt: entry?.expiresAt ?? null,
      toolCall: {
        title: entry?.toolCall?.title ?? null,
        kind: entry?.toolCall?.kind ?? null,
      },
      options: (Array.isArray(entry?.options) ? entry.options : [])
        .filter((option) => typeof option?.optionId === "string")
        .map((option) => ({
          optionId: option.optionId,
          name: option.name ?? option.optionId,
          kind: option.kind ?? null,
        })),
    })),
  }));
}

function truncate(text, limit) {
  const value = typeof text === "string" ? text : "";
  return value.length <= limit ? value : `${value.slice(0, limit)}…`;
}

/** What a parsed command must carry, and which actions exist at all. */
const COMMAND_FIELDS = {
  refresh: [],
  environment: ["id"],
  "chat-open": ["key"],
  "chat-stop": ["key"],
  "chat-prompt": ["key", "text"],
  "chat-permission": ["key", "id"],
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
  // Present but empty is meaningful for exactly one field: answering a decision
  // with no option id is how a surface says "refuse", and the permission op
  // already treats it that way. Everywhere else an absent field stays absent.
  if (raw.action === "chat-permission" && typeof raw.optionId === "string") command.optionId = raw.optionId;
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
    "/usr/local/bin/swiftc",
    "/opt/homebrew/bin/swiftc",
  ].filter((candidate) => typeof candidate === "string" && candidate !== "");
}

function statOrNull(path) {
  return stat(path).catch(() => null);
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

  let swiftc = null;
  for (const candidate of swiftcCandidates()) {
    if ((await statOrNull(candidate)) !== null) {
      swiftc = candidate;
      break;
    }
  }
  if (swiftc === null) {
    return { ok: false, reason: "no swiftc found (the Xcode command line tools provide it)" };
  }

  const result = await runSwiftc(swiftc, ["-swift-version", "5", "-O", "-o", paths.binary, paths.source]);
  if (!result.ok) {
    const message = (result.stderr || result.stdout).trim().split("\n").slice(0, 4).join("\n");
    try {
      await writeFile(paths.buildLog, `${new Date().toISOString()}\n${result.stderr || result.stdout}\n`, "utf8");
    } catch {
      /* The build failure itself is the finding; the log is a convenience. */
    }
    return { ok: false, reason: `swiftc failed: ${message.split("\n")[0] || "no output"}` };
  }
  return { ok: true, binary: paths.binary, built: true };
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
 * panel calls: the menu bar is a second client of the ACP mechanism, not a
 * second implementation of it. A missing entry means an action nobody wired,
 * which is better than one nobody can trace.
 */
const COMMAND_OPS = {
  environment: (command) => ({ op: "environment", action: "set", id: command.id }),
  refresh: () => null,
  "chat-open": (command) => ({ op: "chat", action: "open", key: command.key }),
  "chat-stop": (command) => ({ op: "chat", action: "stop", key: command.key }),
  "chat-prompt": (command) => ({ op: "chat", action: "prompt", key: command.key, text: command.text }),
  "chat-permission": (command) => ({
    op: "chatPermission",
    action: "answer",
    key: command.key,
    id: command.id,
    optionId: command.optionId ?? "",
  }),
};

/** The op call for one command; null when it needs no call at all. */
export function payloadFor(command) {
  const build = COMMAND_OPS[command?.action];
  return build === undefined ? null : build(command);
}

/**
 * Publish, consume, repeat — until the returned dispose is called.
 *
 * `deps` exists so a test can drive the whole loop with a fake dispatcher and a
 * fake spawner: the file protocol is the part worth asserting, and it is the part
 * that cannot be checked by reading the Swift.
 *
 * @returns {() => void} dispose
 */
export function startMenubar(ctx, config, deps = {}) {
  const settings = normalizeMenubarConfig(config);
  if (!settings.enabled) return () => {};
  if (process.platform !== "darwin") return () => {};

  const { dispatch, environmentInfo, onProblem } = deps;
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
  /** How many conversations are open, which is what sets the publish cadence. */
  let openCount = 0;
  /**
   * A conversation that is being started right now.
   *
   * Tracked separately from `switching` on purpose. Starting an ACP server can
   * take minutes the first time (`npx` fetching a package and its whole tree),
   * and holding the command channel for that long wedges everything behind it —
   * which is exactly what happened the first time this shipped: one slow open
   * and no click afterwards was ever read again.
   */
  let openInFlight = null;
  /** Conversations that failed to start, by key, until one succeeds. */
  const failures = new Map();

  const report = (reason) => {
    if (typeof onProblem === "function") onProblem(reason);
  };

  const publish = async () => {
    if (stopped || publishing) return;
    publishing = true;
    try {
      const environments = typeof environmentInfo === "function" ? environmentInfo() : null;
      const preview = typeof dispatch === "function" ? await dispatch({ op: "preview" }, ctx) : null;
      // The same ops the panel uses for a live conversation: `read` folds the
      // view session's own log, so the window cannot disagree with the chat box.
      const live = typeof dispatch === "function" ? await dispatch({ op: "chat", action: "read" }, ctx) : null;
      const chats = live?.ok === true ? live.chats : [];
      openCount = Array.isArray(chats) ? chats.length : 0;
      await writeMenubarState(
        paths,
        buildMenubarState({
          environments,
          preview,
          chats,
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
        now: Date.now(),
      });
      try {
        await writeMenubarState(paths, failed);
      } catch {
        /* Nothing left to report through. */
      }
    } finally {
      publishing = false;
    }
  };

  /**
   * Publish again, sooner while a conversation is open.
   *
   * A self-rescheduling timeout rather than an interval, because the right
   * cadence changes with the state: 2 seconds is fine for a row of numbers, and
   * far too slow for a reply someone is waiting to read.
   */
  const scheduleState = () => {
    if (stopped) return;
    const delay = openCount > 0 ? settings.chatIntervalMs : settings.stateIntervalMs;
    stateTimer = setTimeout(() => {
      void publish().then(scheduleState, scheduleState);
    }, delay);
  };

  /**
   * Start a conversation without blocking the command channel.
   *
   * The window learns the outcome from the snapshot, not from this promise, so
   * there is nothing to wait for here. A second click on the same row while it
   * is coming up is dropped rather than starting a second agent for one
   * conversation.
   */
  const startConversation = (command) => {
    if (openInFlight !== null && openInFlight.key === command.key) return;
    const entry = { key: command.key, at: Date.now() };
    openInFlight = entry;
    failures.delete(command.key);
    const payload = payloadFor(command);
    const started = payload === null || typeof dispatch !== "function" ? Promise.resolve(null) : dispatch(payload, ctx);
    Promise.resolve(started)
      .then(() => {
        failures.delete(command.key);
      })
      .catch((error) => {
        failures.set(command.key, { key: command.key, at: Date.now(), message: String(error?.message ?? error) });
        report(`menu bar could not open a conversation: ${String(error?.message ?? error)}`);
      })
      .finally(() => {
        if (openInFlight === entry) openInFlight = null;
        void publish();
      });
    void publish();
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

    // Opening a conversation is the one slow command, and it is fire-and-forget:
    // see `startConversation`.
    if (command.action === "chat-open") {
      startConversation(command);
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
    void publish();
  };

  const begin = async () => {
    try {
      await mkdir(dir, { recursive: true });
      const helper = await build(paths);
      if (helper.ok !== true) {
        report(helper.reason);
        return;
      }
      if (stopped) return;
      child = launch(helper.binary, dir, process.pid, paths);
      void publish().then(scheduleState, scheduleState);
      commandTimer = setInterval(() => {
        void pollCommand();
      }, settings.commandIntervalMs);
    } catch (error) {
      report(`menu bar bridge failed to start: ${String(error?.message ?? error)}`);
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
