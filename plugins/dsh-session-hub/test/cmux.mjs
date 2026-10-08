/**
 * cmux transport test.
 *
 * Opening a session now means *locating a workspace*, not just starting a
 * command: the session's own workspace when cmux already runs it, otherwise the
 * project's workspace (creating it when there is none), and on another machine a
 * workspace named `<alias>@<project>` so two projects on two hosts stay apart.
 *
 *   node test/cmux.mjs
 *
 * The cmux CLI is a script this test writes: it records the argv it was handed
 * and answers from files the test rewrites between phases. That is the only way
 * to assert *which* cmux verb was chosen without a cmux socket, and the verbs are
 * exactly what decides whether a person gets a second workspace or a second tab.
 */

import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { shq } from "../ssh.js";

const home = await mkdtemp(join(tmpdir(), "dsh-session-hub-cmux-"));
process.env.HOME = home;
process.env.DSH_SESSION_HUB_HOME = join(home, "state");

const logPath = join(home, "cmux.log");
const sessionsPath = join(home, "cmux-sessions.json");
const workspacesPath = join(home, "cmux-workspaces.json");
const cliPath = join(home, "bin", "cmux");
process.env.CMUX_BUNDLED_CLI_PATH = cliPath;
process.env.CMUX_TEST_LOG = logPath;
process.env.CMUX_TEST_SESSIONS = sessionsPath;
process.env.CMUX_TEST_WORKSPACES = workspacesPath;

const mod = await import("../index.js");

let route = null;
mod.apply({
  effect: (callback) => {
    const dispose = callback();
    return () => {
      if (typeof dispose === "function") dispose();
    };
  },
  connection: { fetch: { register: (registered) => { route = registered; } } },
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STAMP = `cmux-selftest-${process.pid}-${Date.now()}`;
const projectDir = join(home, "projects", "myproject");

/** Every cmux argv since the last `clear`, one call per line. */
let calls = [];
async function clearLog() {
  calls = [];
  await writeFile(logPath, "", "utf8");
}
async function readCalls() {
  const text = await readFile(logPath, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line.trim() !== "");
}
const last = (verb) => calls.filter((line) => line.split(/\s+/)[0] === verb);

async function answerSessions(sessions) {
  await writeFile(sessionsPath, JSON.stringify({ sessions }), "utf8");
}
async function answerWorkspaces(workspaces) {
  await writeFile(workspacesPath, JSON.stringify({ workspaces }), "utf8");
}

try {
  await mkdir(join(home, ".claude", "projects", "-myproject"), { recursive: true });
  await mkdir(projectDir, { recursive: true });
  await writeFile(
    join(home, ".claude", "projects", "-myproject", `${STAMP}.jsonl`),
    [
      JSON.stringify({
        type: "user",
        sessionId: STAMP,
        cwd: projectDir,
        timestamp: new Date().toISOString(),
        message: { role: "user", content: "cmux path self test" },
      }),
      JSON.stringify({ type: "ai-title", sessionId: STAMP, aiTitle: "cmux self test" }),
    ].join("\n") + "\n",
    "utf8",
  );

  // `sessions` and `list-workspaces` are the two queries; everything else is a
  // command whose effect this test asserts from the argv alone.
  await mkdir(join(home, "bin"), { recursive: true });
  await writeFile(
    cliPath,
    [
      "#!/bin/sh",
      'printf "%s\\n" "$*" >> "$CMUX_TEST_LOG"',
      'case "$1" in',
      '  sessions) cat "$CMUX_TEST_SESSIONS" 2>/dev/null || echo \'{"sessions":[]}\' ;;',
      '  list-workspaces) cat "$CMUX_TEST_WORKSPACES" 2>/dev/null || echo \'{"workspaces":[]}\' ;;',
      "  *) exit 0 ;;",
      "esac",
      "",
    ].join("\n"),
    "utf8",
  );
  await chmod(cliPath, 0o755);

  await answerSessions([]);
  await answerWorkspaces([]);

  // ---- the fixture, and the name it belongs under --------------------
  const list = await call({ op: "list", refresh: true });
  assert.equal(list.ok, true);
  const card = list.sessions.find((session) => session.sessionId === STAMP);
  assert.ok(card !== undefined, "the fixture must be listed");
  assert.equal(card.project, "myproject", "the workspace name comes from the project");
  console.log(`listed: ${card.key} in ${card.cwd}`);

  // ---- 1. no workspace yet: one is created, named after the project ---
  await clearLog();
  const created = await call({ op: "open", key: card.key, via: "terminal" });
  calls = await readCalls();
  assert.equal(created.kind, "cmux", `a fresh project must get a cmux workspace: ${JSON.stringify(created)}`);
  assert.equal(created.workspaceName, "myproject", "a local workspace is named after the project alone");
  const [workspaceCall] = last("new-workspace");
  assert.ok(workspaceCall !== undefined, `the workspace must be created with new-workspace: ${calls.join(" | ")}`);
  assert.ok(workspaceCall.includes("--name myproject"), `and carry the project name: ${workspaceCall}`);
  assert.ok(workspaceCall.includes(`--cwd ${projectDir}`), `and start in the session's directory: ${workspaceCall}`);
  assert.ok(workspaceCall.includes(`--command claude --resume ${STAMP}`), `and run the resume command: ${workspaceCall}`);
  assert.equal(last("new-surface").length, 0, "a brand new workspace needs no extra tab");
  // The session itself is not live, so nothing should have been focused.
  assert.equal(last("select-workspace").length, 0, "nothing to focus before the workspace exists");
  console.log("cmux/1 create: one project workspace, named after the project, in its directory");

  // ---- 2. the project's workspace exists: a second *tab* ------------
  // `setHost()` drops the caches derived from the previous answer, which is what a
  // real environment switch does — otherwise the 2s workspace cache would answer
  // this phase with phase 1's empty list.
  mod.setHost();
  await answerSessions([]);
  await answerWorkspaces([{ title: "myproject", id: "workspace:7" }]);
  await clearLog();
  const reused = await call({ op: "open", key: card.key, via: "terminal" });
  calls = await readCalls();
  assert.equal(reused.kind, "focus", `an existing project workspace must be reused: ${JSON.stringify(reused)}`);
  assert.equal(reused.reused, true, "and the answer must say it was a reuse");
  assert.equal(reused.workspaceId, "workspace:7", "naming the workspace that took the tab");
  assert.equal(last("new-workspace").length, 0, "reuse must not create a second workspace for one project");
  assert.deepEqual(
    last("select-workspace")[0],
    "select-workspace --workspace workspace:7",
    "the project's workspace must be brought forward",
  );
  const [surfaceCall] = last("new-surface");
  assert.ok(surfaceCall !== undefined, `the resume command needs a tab: ${calls.join(" | ")}`);
  assert.ok(surfaceCall.includes("--workspace workspace:7"), `in the project's workspace: ${surfaceCall}`);
  assert.ok(surfaceCall.includes("--focus true"), "and that tab must be the one in front");
  // The tab starts in the session's own directory, because a workspace matched by
  // title is not guaranteed to have been opened in it.
  assert.ok(
    surfaceCall.includes(`cd ${shq(projectDir)} && claude --resume ${STAMP}`),
    `the tab must start in the session's directory: ${surfaceCall}`,
  );
  console.log("cmux/2 reuse: the project's workspace takes a new tab, and no second workspace appears");

  // ---- 3. cmux is already running the session: focus only -----------
  mod.setHost();
  await answerSessions([{ agent: "claude", session_id: STAMP, workspace_id: "workspace:9", stored_pid_exists: true }]);
  await clearLog();
  const focused = await call({ op: "open", key: card.key, via: "terminal" });
  calls = await readCalls();
  assert.equal(focused.kind, "focus", `a session cmux is running must be focused: ${JSON.stringify(focused)}`);
  assert.equal(focused.workspaceId, "workspace:9", "on the workspace cmux recorded for it");
  assert.equal(focused.reused, undefined, "focusing a live session is not a reuse of a project workspace");
  assert.deepEqual(
    last("select-workspace")[0],
    "select-workspace --workspace workspace:9",
    "the session's own workspace is what comes forward",
  );
  assert.equal(last("new-surface").length, 0, "a running session must not be resumed into a second tab");
  assert.equal(last("new-workspace").length, 0, "and must not open a workspace of its own");
  console.log("cmux/3 focus: a session cmux already runs is brought forward, not started twice");

  // ---- 4. another machine: the workspace carries the machine ---------
  // A machine is *added* rather than discovered: `~/.ssh/config` offers candidates
  // in the manager, but only a saved or published host becomes something the panel
  // can switch to. It carries its own `home`/`dshHome` because a switch that has to
  // wait for a probe is not yet a switch — without them the panel stays local until
  // ssh answers. The ssh config entry is there so the probe this kicks off fails at
  // once instead of waiting on a name that never resolves.
  const saved = await call({
    op: "hosts",
    action: "save",
    alias: "faketest",
    label: "Fake Machine",
    home: "/home/nobody",
    dshHome: "/home/nobody/.dsh",
  });
  assert.equal(saved.ok, true, `saving the machine must succeed: ${saved.error ?? ""}`);
  await answerSessions([]);
  await mkdir(join(home, ".ssh"), { recursive: true });
  await writeFile(
    join(home, ".ssh", "config"),
    ["Host faketest", "  HostName 127.0.0.1", "  Port 1", "  User nobody", ""].join("\n"),
    "utf8",
  );

  const environments = await call({ op: "environment", action: "list" });
  assert.ok(
    (environments.environments ?? []).some((entry) => entry.id === "faketest"),
    `the saved machine must be switchable: ${JSON.stringify(environments.environments)}`,
  );
  const switched = await call({ op: "environment", action: "set", id: "faketest" });
  assert.equal(switched.ok, true, `switching must succeed: ${switched.error ?? ""}`);
  assert.equal(switched.active?.id, "faketest", "and the panel must say which machine it is on");

  await answerWorkspaces([]);
  await clearLog();
  const remote = await call({ op: "spawn", agent: "claude", cwd: projectDir, launch: true });
  calls = await readCalls();
  assert.equal(remote.ok, true, `a remote spawn must reach cmux: ${JSON.stringify(remote)}`);
  assert.equal(
    remote.workspaceName,
    "faketest@myproject",
    `a remote workspace is named <alias>@<project>: ${JSON.stringify(remote)}`,
  );
  const [remoteCall] = last("new-workspace");
  assert.ok(remoteCall !== undefined, `the remote workspace must be created: ${calls.join(" | ")}`);
  assert.ok(remoteCall.includes("--name faketest@myproject"), `carrying the machine: ${remoteCall}`);
  assert.ok(remoteCall.includes("--command ssh -t 'faketest'"), `and running the ssh invocation: ${remoteCall}`);
  assert.ok(!remoteCall.includes(`cd ${projectDir}`), "the directory is the far side's, so the command must not cd locally");
  console.log("cmux/4 remote: the workspace is named <alias>@<project> and runs the ssh command");

  // ---- 5. and that remote workspace, once it exists, takes the tab ---
  // The workspace list is cached for a beat, so this waits it out rather than
  // switching hosts — `setHost()` would drop the *machine*, not just the cache.
  await sleep(2100);
  await answerWorkspaces([{ title: "faketest@myproject", id: "workspace:12" }]);
  await clearLog();
  const remoteAgain = await call({ op: "spawn", agent: "claude", cwd: projectDir, launch: true });
  calls = await readCalls();
  assert.equal(remoteAgain.kind, "focus", `the remote project's workspace must be reused: ${JSON.stringify(remoteAgain)}`);
  assert.equal(remoteAgain.workspaceId, "workspace:12", "naming the workspace that took the tab");
  assert.equal(last("new-workspace").length, 0, "a known remote project must not get a second workspace");
  const [remoteSurface] = last("new-surface");
  assert.ok(remoteSurface !== undefined, `the remote command needs a tab: ${calls.join(" | ")}`);
  assert.ok(
    remoteSurface.includes("--command ssh -t 'faketest'"),
    `a remote tab must run the ssh invocation as the command: ${remoteSurface}`,
  );
  // The `cd` inside the ssh argument is the far side's, which is the point; what
  // must not appear is a *local* prefix, which would cd this machine into a path
  // that only exists over there.
  assert.ok(
    !remoteSurface.includes("--command cd "),
    `the tab must not cd locally before ssh: ${remoteSurface}`,
  );
  console.log("cmux/5 remote reuse: the machine's workspace takes a new tab, with no local cd");
} finally {
  await rm(home, { recursive: true, force: true });
}

console.log("\ncmux test: all assertions passed");
