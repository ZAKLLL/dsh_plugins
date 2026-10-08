/**
 * Stop-path test.
 *
 * The live view's stop control is the one verb that ends a *running* process, so
 * the guards around it are what this asserts: only a session the process table
 * can name, only the pid that table gave, and never a signal when the answer is
 * "nothing is running".
 *
 *   node test/kill.mjs
 *
 * Everything lives in a temporary home this test owns: the session fixtures, the
 * fake `claude` executable, and the plugin's own state. The process being
 * signalled is a real child of this test, so the signal is observed rather than
 * assumed. The *process table* is scripted — not because it is uninteresting, but
 * because a test may not depend on whatever happens to be running on this machine
 * — and `parseProcesses` builds the row, so the shape it hands back is the real
 * one.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { localHost, parseProcesses } from "../host.js";

const home = await mkdtemp(join(tmpdir(), "dsh-session-hub-kill-"));
process.env.HOME = home;
process.env.DSH_SESSION_HUB_HOME = join(home, "state");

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

const STAMP = `kill-selftest-${process.pid}-${Date.now()}`;
const IDLE_STAMP = `${STAMP}-idle`;
const projectDir = join(home, "projects", "kill-fixture");

/** The fake agent: a script whose *process name* is the one the scanner looks for. */
const fakeClaude = join(home, "bin", "claude");
let agent = null;

/** One Claude Code store line, with the session id and directory the adapter reads. */
function claudeFixture(sessionId, cwd) {
  return (
    [
      JSON.stringify({
        type: "user",
        sessionId,
        cwd,
        timestamp: new Date().toISOString(),
        message: { role: "user", content: "kill path self test" },
      }),
      JSON.stringify({ type: "ai-title", sessionId, aiTitle: "kill self test" }),
    ].join("\n") + "\n"
  );
}

async function cleanup() {
  try {
    agent?.kill("SIGKILL");
  } catch {
    /* Already gone, which is what half this test asserts. */
  }
  await rm(home, { recursive: true, force: true });
}

try {
  await mkdir(join(home, ".claude", "projects", "-kill-fixture"), { recursive: true });
  await mkdir(projectDir, { recursive: true });
  await writeFile(
    join(home, ".claude", "projects", "-kill-fixture", `${STAMP}.jsonl`),
    claudeFixture(STAMP, projectDir),
    "utf8",
  );
  await writeFile(
    join(home, ".claude", "projects", "-kill-fixture", `${IDLE_STAMP}.jsonl`),
    claudeFixture(IDLE_STAMP, projectDir),
    "utf8",
  );

  // The trap matters: `sleep` is a real child, and a signal that left it behind
  // would leak one process per run.
  await mkdir(join(home, "bin"), { recursive: true });
  await writeFile(
    fakeClaude,
    ["#!/bin/sh", "trap 'kill $child 2>/dev/null; exit 0' TERM", "sleep 60 &", "child=$!", "wait $child", ""].join("\n"),
    "utf8",
  );
  await chmod(fakeClaude, 0o755);

  agent = spawn(fakeClaude, ["--resume", STAMP], { cwd: projectDir, stdio: "ignore" });
  const agentPid = agent.pid;
  assert.ok(Number.isInteger(agentPid) && agentPid > 0, "the fake agent must have a pid");

  // The row `ps` would print for that child — parsed by the real parser, so the
  // fields the scanner reads are the fields the scanner actually gets.
  const liveRows = parseProcesses(`${agentPid} 00:07 1.5 2048 ${fakeClaude} --resume ${STAMP}\n`);
  assert.equal(liveRows.length, 1, "the scripted process table must parse");
  assert.equal(liveRows[0].executable, "claude", "the row must name the agent the scanner matches on");

  // A store and a shell from this machine, a process table from the test: only
  // the signal target is fake, and it is a real process.
  mod.setHost({
    ...localHost,
    processes: async () => (agent.exitCode === null && agent.signalCode === null ? liveRows : []),
  });

  const list = await call({ op: "list", refresh: true });
  assert.equal(list.ok, true);
  const runningCard = list.sessions.find((session) => session.sessionId === STAMP);
  const idleCard = list.sessions.find((session) => session.sessionId === IDLE_STAMP);
  assert.ok(runningCard !== undefined, "the running fixture must be listed");
  assert.ok(idleCard !== undefined, "the idle fixture must be listed");

  // The whole feature rests on this: the process table, not a claim, is what says
  // a session is running — and it is what supplies the pid that gets signalled.
  assert.equal(runningCard.running, true, "a session the table names must read as running");
  assert.equal(runningCard.process?.pid, agentPid, "and its pid must be the one the table gave");
  assert.equal(idleCard.running, false, "a session the table does not name must not read as running");
  console.log(`listed: running pid ${agentPid}, idle session present`);

  // ---- guard: unknown key -------------------------------------------
  const unknown = await call({ op: "kill", key: "claude:/definitely/not/here.jsonl" });
  assert.equal(unknown.ok, false);
  console.log(`guard unknown-key: refused (${unknown.error})`);

  // ---- guard: nothing running ---------------------------------------
  const idle = await call({ op: "kill", key: idleCard.key });
  assert.equal(idle.ok, false, "a session with no process must be refused");
  assert.equal(idle.code, "not-running");
  assert.equal(agent.exitCode, null, "a refused kill must not have signalled anything");
  console.log(`guard not-running: refused (${idle.error})`);

  // ---- the signal itself --------------------------------------------
  const killed = await call({ op: "kill", key: runningCard.key });
  assert.equal(killed.ok, true, `kill must succeed: ${killed.error ?? ""}`);
  assert.equal(killed.pid, agentPid, "and it must report the pid it signalled");
  assert.equal(killed.environment, null, "a local stop names no machine");

  const exited = await new Promise((resolve) => {
    const deadline = Date.now() + 5000;
    const poll = () => {
      if (agent.exitCode !== null || agent.signalCode !== null) return resolve(true);
      if (Date.now() >= deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  });
  assert.equal(exited, true, "SIGTERM must actually end the process");

  // And the next poll must not replay the process table that still contained it.
  const after = await call({ op: "status" });
  assert.equal(after.running[runningCard.key], false, "the stopped session must read as stopped");
  console.log(`stop: pid ${agentPid} ended on SIGTERM, and the next poll says so`);
} finally {
  await cleanup();
}

console.log("\nkill test: all assertions passed");
