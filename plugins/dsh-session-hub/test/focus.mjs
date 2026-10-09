/**
 * Jump-to-window test.
 *
 * "Quick reply" cannot work for an agent that is *running*: codex answers
 * `This Codex session is in use by another client`, and a second writer is
 * refused by design rather than by accident. What can work is going back to the
 * window that already has the session — so this asserts the three things that
 * decide whether offering that is honest:
 *
 *   where a jump would go (cmux's own workspace record, or the application
 *     bundle that owns the process), discovered *before* the click so a surface
 *     can name it rather than find out afterwards,
 *
 *   what a jump does: `select-workspace`, or activating that app — and never a
 *     terminal, never a resume, because starting something is the outcome a
 *     running session must not get, and
 *
 *   what happens when there is nowhere to go: nothing at all, said out loud.
 *
 *   node test/focus.mjs
 *
 * The process table, the family tree and `cmux` are all scripted — a test may not
 * depend on what happens to be running on this machine, and it must never really
 * activate an application. `open` is a fake on `PATH`, so the argv it would have
 * been given is what gets asserted.
 */

import assert from "node:assert/strict";
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { localHost, owningApplication, parseAncestry, parseProcesses } from "../host.js";

const home = await mkdtemp(join(tmpdir(), "dsh-session-hub-focus-"));
process.env.HOME = home;
process.env.DSH_SESSION_HUB_HOME = join(home, "state");

const claudeDir = join(home, ".claude", "projects", "-focus-fixture");
const projectDir = join(home, "projects", "focus-fixture");
const STAMP = `focus-selftest-${process.pid}-${Date.now()}`;

/** Every command either fake tool was asked to run, in order. */
const log = join(home, "calls.log");
const fakeBin = join(home, "bin");

await mkdir(fakeBin, { recursive: true });
await mkdir(claudeDir, { recursive: true });
await mkdir(projectDir, { recursive: true });

await writeFile(
  join(fakeBin, "open"),
  ["#!/bin/sh", `printf 'open %s\\n' "$*" >> ${JSON.stringify(log)}`, "exit 0", ""].join("\n"),
  "utf8",
);
await chmod(join(fakeBin, "open"), 0o755);

// ---- the four sessions, and the four answers they stand for ------------

/** cmux-hosted: a record that names this pid but not this session id. */
const STAMP_KEY_PID = 41234;
/** Owned by an application: no cmux record at all, ancestors inside a `.app`. */
const STAMP_KEY_APP = 41500;
/** Running with nothing that owns a window: a bare child of launchd. */
const STAMP_KEY_BARE = 51500;
/** Running on another machine, which cmux launched and still has a record for. */
const STAMP_KEY_REMOTE = 77777;

const cmuxRecords = [
  // Matched by pid: the session was started outside cmux's agent hooks, or by a
  // build of cmux that recorded a different session id.
  { session_id: "cmux-internal-1", agent: "claude", pid: STAMP_KEY_PID, workspace_id: "W-BY-PID", surface_id: "S-1", stored_pid_exists: true },
  // Matched by session id, with a pid that means nothing on this machine.
  { session_id: `${STAMP}-remote`, agent: "claude", pid: 424242, workspace_id: "W-BY-SESSION", surface_id: "S-2", stored_pid_exists: true },
];

await writeFile(
  join(fakeBin, "cmux"),
  [
    "#!/bin/sh",
    `printf 'cmux %s\\n' "$*" >> ${JSON.stringify(log)}`,
    'case "$*" in',
    `  *"sessions list"*) printf '%s\\n' ${JSON.stringify(JSON.stringify({ sessions: cmuxRecords }))};;`,
    "  *) ;;",
    "esac",
    "exit 0",
    "",
  ].join("\n"),
  "utf8",
);
await chmod(join(fakeBin, "cmux"), 0o755);

process.env.CMUX_BUNDLED_CLI_PATH = join(fakeBin, "cmux");
process.env.PATH = `${fakeBin}:${process.env.PATH}`;

/** The Codex CLI inside ChatGPT.app, as the real machine was measured to have it. */
const CHATGPT_PID = 40001;
const NODE_PID = 40002;
const ancestryText = [
  "  1  0  /sbin/launchd",
  `${CHATGPT_PID}  1  /Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl`,
  `${NODE_PID}  ${CHATGPT_PID}  node /usr/local/bin/wrapper`,
  `${STAMP_KEY_PID}  ${NODE_PID}  /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}`,
  `${STAMP_KEY_APP}  ${NODE_PID}  /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}-app`,
  `${STAMP_KEY_REMOTE}  ${NODE_PID}  /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}-remote`,
  `${STAMP_KEY_BARE}  1  /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}-bare`,
].join("\n");

const processText = [
  `${STAMP_KEY_PID} 00:07 1.5 2048 /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}`,
  `${STAMP_KEY_APP} 00:07 1.5 2048 /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}-app`,
  `${STAMP_KEY_REMOTE} 00:07 1.5 2048 /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}-remote`,
  `${STAMP_KEY_BARE} 00:07 1.5 2048 /bin/sh ${join(fakeBin, "claude")} --resume ${STAMP}-bare`,
].join("\n");

const mod = await import("../index.js");

let route = null;
mod.apply({
  effect: (callback) => {
    const dispose = callback();
    return () => {
      if (typeof dispose === "function") dispose();
    };
  },
  connection: {
    fetch: {
      register: (registered) => {
        route = registered;
      },
    },
  },
  get: () => undefined,
});

async function call(payload) {
  const request = new Request("http://127.0.0.1/api/session-hub", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const response = await route.fetch(request);
  return await response.json();
}

const calls = async () => await readFile(log, "utf8").catch(() => "");
const clearCalls = async () => await writeFile(log, "", "utf8");

/** One Claude Code store line, with the session id and directory the adapter reads. */
function claudeFixture(sessionId, cwd) {
  return (
    [
      JSON.stringify({
        type: "user",
        sessionId,
        cwd,
        timestamp: new Date().toISOString(),
        message: { role: "user", content: "focus path self test" },
      }),
      JSON.stringify({ type: "ai-title", sessionId, aiTitle: "focus self test" }),
    ].join("\n") + "\n"
  );
}

const realExec = localHost.exec;
/** The scripted machine: a process table, a family tree, and nothing else faked. */
const scripted = (extra = {}) => ({
  ...localHost,
  processes: async () => parseProcesses(processText),
  exec: async (command, options) =>
    String(command).includes("pid=,ppid=,args=")
      ? { stdout: ancestryText, stderr: "" }
      : realExec(command, options),
  ...extra,
});

/** The machine that must never be asked where a *remote* process's window is. */
const remote = {
  ...scripted(),
  id: "focus-remote",
  kind: "remote",
  label: "远端的假机器",
  exec: async (command, options) => {
    if (String(command).includes("pid=,ppid=,args=")) {
      await appendFile(log, "remote-ancestry\n", "utf8");
      throw new Error("a remote pid has no window on this machine");
    }
    return realExec(command, options);
  },
};

mod.setHost(scripted());

try {
  for (const suffix of ["", "-app", "-remote", "-bare"]) {
    await writeFile(join(claudeDir, `${STAMP}${suffix}.jsonl`), claudeFixture(`${STAMP}${suffix}`, projectDir), "utf8");
  }

  // ---- the family tree and the bundle walk ---------------------------
  const ancestry = parseAncestry(ancestryText);
  assert.equal(ancestry.get(STAMP_KEY_PID).ppid, NODE_PID, "a parent is read from the table");
  assert.equal(
    owningApplication(ancestry, STAMP_KEY_PID)?.name,
    "ChatGPT",
    "the outermost bundle wins: CodexCLI.app inside ChatGPT.app is a window of ChatGPT.app",
  );
  assert.equal(owningApplication(ancestry, STAMP_KEY_BARE), null, "a child of launchd belongs to no bundle");
  assert.equal(owningApplication(ancestry, 999999), null, "and a pid the table does not know belongs to none either");
  console.log("family tree: a parent is read, and the outermost .app is the window");

  // ---- where each jump would go -------------------------------------
  const list = await call({ op: "list", refresh: true });
  assert.equal(list.ok, true, `list must answer: ${list.error ?? ""}`);
  const byKey = (sessionId) => list.sessions.find((session) => session.sessionId === sessionId);
  const byPid = byKey(STAMP);
  const byApp = byKey(`${STAMP}-app`);
  const bare = byKey(`${STAMP}-bare`);
  assert.ok(byPid && byApp && bare, "every fixture must be listed");
  assert.equal(byPid.running, true, "the session the table names must read as running");

  // A cmux record matched by *pid* names the exact workspace, and it wins over
  // the app bundle the process also lives inside.
  assert.equal(byPid.jump?.kind, "cmux", `a cmux-hosted session must offer a cmux jump: ${JSON.stringify(byPid.jump)}`);
  assert.equal(byPid.jump?.workspaceId, "W-BY-PID", "and it must name cmux's own workspace id");
  assert.equal(byPid.jump?.label, "focus-fixture", "with the project as what the button says");
  assert.equal(byPid.ways?.[0]?.id, "focus", `the focus way comes first: ${JSON.stringify(byPid.ways)}`);

  // No cmux record, so the answer is the app that owns the process — the only
  // answer for an agent an application is running rather than a terminal.
  assert.equal(byApp.jump?.kind, "app", `an app-owned session must offer an app jump: ${JSON.stringify(byApp.jump)}`);
  assert.equal(byApp.jump?.label, "ChatGPT", "named by its bundle, not by a question mark");

  // Running, but nothing owns a window. No button, because there is nowhere to go.
  assert.equal(bare.jump ?? null, null, "a running session with no window must offer no jump");
  assert.equal(bare.ways?.some((way) => way.id === "focus") ?? false, false, "and must not be offered the way");
  console.log("jump target: cmux by pid, then the owning app, and nothing when neither exists");

  // ---- going there: cmux --------------------------------------------
  await clearCalls();
  const toCmux = await call({ op: "open", key: byPid.key, via: "focus" });
  assert.equal(toCmux.ok ?? true, true, `focusing must answer: ${toCmux.error ?? ""}`);
  assert.equal(toCmux.kind, "focus", `and it must be a jump, not a launch: ${JSON.stringify(toCmux)}`);
  assert.equal(toCmux.via, "cmux", "through cmux for a cmux-hosted session");
  assert.equal(toCmux.workspaceId, "W-BY-PID", "at the workspace the record named");
  const cmuxCalls = await calls();
  assert.match(cmuxCalls, /cmux select-workspace --workspace W-BY-PID/, `cmux must be asked to select it:\n${cmuxCalls}`);
  assert.doesNotMatch(cmuxCalls, /new-workspace|new-surface/, `and nothing must be launched:\n${cmuxCalls}`);
  assert.doesNotMatch(cmuxCalls, /(^|\n)open /, `nor any application opened:\n${cmuxCalls}`);
  console.log("jump: cmux select-workspace, and nothing launched");

  // ---- going there: the app that owns the process --------------------
  await clearCalls();
  const toApp = await call({ op: "open", key: byApp.key, via: "focus" });
  assert.equal(toApp.ok ?? true, true, `focusing must answer: ${toApp.error ?? ""}`);
  assert.equal(toApp.kind, "focus", "an app-owned session is still a jump");
  assert.equal(toApp.via, "app", "through the application");
  assert.equal(toApp.label, "ChatGPT", "and it says which one, so the surface can say it too");
  assert.equal(toApp.terminal, null, "a jump never names a terminal");
  assert.match(await calls(), /open -a ChatGPT/, "the app must be brought forward by name");
  console.log("jump: open -a ChatGPT, and no terminal");

  // ---- nowhere to go: nothing happens, and says so -------------------
  await clearCalls();
  const toNowhere = await call({ op: "open", key: bare.key, via: "focus" });
  assert.equal(toNowhere.ok ?? true, true, `the op answers even when there is nowhere to go: ${toNowhere.error ?? ""}`);
  assert.equal(toNowhere.kind, "focus-unavailable", `and says exactly that: ${JSON.stringify(toNowhere)}`);
  assert.match(String(toNowhere.reason), /不在 cmux 里|没有窗口/, "with a reason a person can act on");
  // The one outcome that must never happen: a jump that opens a Terminal with a
  // resume command. That is the "second copy of a live session" bug in a new hat.
  assert.equal(await calls(), "", "a jump to nowhere must not run anything at all");
  console.log("jump: nowhere to go means nothing runs, and the reason is the answer");

  // ---- another machine: a pid there is not a window here -------------
  mod.setHost(remote);
  await clearCalls();
  const remoteList = await call({ op: "list", refresh: true });
  const onRemote = remoteList.sessions.find((session) => session.sessionId === STAMP);
  const remoteSession = remoteList.sessions.find((session) => session.sessionId === `${STAMP}-remote`);
  assert.ok(onRemote && remoteSession, "the fixtures must be listed on the remote machine too");

  // The pid matched a cmux record when the machine was local. On another machine
  // that number is a stranger's: matching it would select a workspace that has
  // nothing to do with this session, so the record must be ignored — and the
  // family tree must not even be asked for.
  assert.equal(onRemote.jump ?? null, null, `a remote pid must not match a local cmux record: ${JSON.stringify(onRemote.jump)}`);
  // A record matched by *session id* is cmux's own claim about which workspace
  // this session is in, and it is about the window on this machine, so it holds.
  assert.equal(remoteSession.jump?.kind, "cmux", `a session-id match holds remotely: ${JSON.stringify(remoteSession.jump)}`);
  assert.equal(remoteSession.jump?.workspaceId, "W-BY-SESSION", "at the workspace cmux named");
  const remoteCalls = await calls();
  assert.doesNotMatch(remoteCalls, /remote-ancestry/, `a remote machine must not be asked for its window:\n${remoteCalls}`);
  assert.doesNotMatch(remoteCalls, /(^|\n)open /, `and no app may be activated for it:\n${remoteCalls}`);
  console.log("jump: a remote pid is never matched against this machine's cmux records");
} finally {
  await rm(home, { recursive: true, force: true });
}

console.log("\nfocus test: all assertions passed");
