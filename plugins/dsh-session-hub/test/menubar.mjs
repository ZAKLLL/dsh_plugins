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
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

process.env.DSH_SESSION_HUB_HOME = await mkdtemp(join(tmpdir(), "dsh-session-hub-menubar-"));

const {
  buildMenubarState,
  ensureMenubarHelper,
  helperNeedsBuild,
  menubarPaths,
  normalizeMenubarConfig,
  readMenubarCommand,
  startMenubar,
  swiftcCandidates,
  validMenubarCommand,
} = await import("../menubar.js");

const equal = (actual, expected, message) => assert.equal(actual, expected, message);
const ok = (value, message) => assert.ok(value, message);

/* ------------------------------------------------------------------ *
 * 1. The config turns it on, and only then
 * ------------------------------------------------------------------ */

equal(normalizeMenubarConfig(undefined).enabled, false, "the menu bar is off unless it is asked for");
equal(normalizeMenubarConfig({}).enabled, false, "and an unrelated config does not switch it on");
equal(normalizeMenubarConfig({ menubar: true }).enabled, true, "`menubar: true` is the short form");
equal(normalizeMenubarConfig({ menubar: { enabled: true } }).enabled, true);
equal(
  normalizeMenubarConfig({ menubar: { enabled: true, stateIntervalMs: 1 } }).stateIntervalMs,
  500,
  "an interval below the floor is clamped, so a typo cannot hammer the stores",
);
equal(
  normalizeMenubarConfig({ menubar: { enabled: true, stateIntervalMs: 10 ** 9 } }).stateIntervalMs,
  60000,
  "and one above the ceiling is clamped too",
);
equal(normalizeMenubarConfig({ menubar: "yes" }).enabled, false, "a non-object config is not a yes");
console.log("menubar: config normalization");

/* ------------------------------------------------------------------ *
 * 2. The snapshot the helper reads
 * ------------------------------------------------------------------ */

const PREVIEW = {
  ok: true,
  runningCount: 2,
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
equal(snapshot.version, 1, "the document is versioned, because the helper is compiled against it");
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
 * 3. The command protocol
 * ------------------------------------------------------------------ */

equal(validMenubarCommand({ action: "environment", id: "pro14uu", seq: 1 }).id, "pro14uu");
equal(validMenubarCommand({ action: "refresh", seq: 2 }).id, null, "a refresh needs no machine");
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
console.log("menubar: command validation");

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
equal(
  swiftcCandidates({ DSH_SESSION_HUB_SWIFTC: "/tmp/my-swiftc" })[0],
  "/tmp/my-swiftc",
  "an override is tried first, and an empty one is dropped",
);
console.log("menubar: rebuild rule");

/* ------------------------------------------------------------------ *
 * 5. The bridge loop, with a fake dispatcher and a fake spawner
 * ------------------------------------------------------------------ */

const isDarwin = process.platform === "darwin";
if (!isDarwin) {
  console.log("menubar: not macOS — skipping the bridge loop and the native rendering check");
} else {
  const seen = [];
  const spawned = [];
  const killed = [];
  const problems = [];

  const dispose = startMenubar(
    {},
    { menubar: { enabled: true, stateIntervalMs: 20, commandIntervalMs: 10 } },
    {
      dispatch: async (payload) => {
        seen.push(payload);
        if (payload.op === "preview") return PREVIEW;
        if (payload.op === "environment") return { ok: true, active: { id: payload.id }, environments: ENVIRONMENTS.environments };
        return { ok: false, error: `unexpected op ${payload.op}` };
      },
      environmentInfo: () => ENVIRONMENTS,
      ensureHelper: async () => ({ ok: true, binary: join(dir, "fake-helper"), built: false }),
      spawnHelper: (binary, spawnedDir, hostPid, spawnPaths) => {
        spawned.push({ binary, spawnedDir, hostPid, spawnPaths });
        return { kill: () => killed.push(binary) };
      },
      onProblem: (reason) => problems.push(reason),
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

  // A switch from the menu goes through the environment op, exactly as a click
  // in the panel would, so the choice is persisted the same way.
  await writeFile(paths.command, JSON.stringify({ action: "environment", id: "pro14uu", seq: 100 }), "utf8");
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

  // A refresh asks for nothing but a fresh snapshot.
  const beforeRefresh = seen.filter((payload) => payload.op === "environment").length;
  await writeFile(paths.command, JSON.stringify({ action: "refresh", seq: 101 }), "utf8");
  await new Promise((resolve) => setTimeout(resolve, 150));
  equal(
    seen.filter((payload) => payload.op === "environment").length,
    beforeRefresh,
    "a refresh must not switch anything",
  );

  // A stale command is consumed and dropped rather than re-read forever.
  await writeFile(paths.command, JSON.stringify({ action: "environment", id: "local", seq: 5 }), "utf8");
  ok(await waitFor(() => missing(paths.command), "the stale command to be dropped"), "a stale command must be consumed");
  equal(
    seen.filter((payload) => payload.op === "environment").length,
    beforeRefresh,
    "and must not be applied, because it predates the switch already made",
  );
  console.log("menubar: publish, switch, refresh, and stale-command handling");

  dispose();
  equal(killed.length, 1, "disposing the plugin must kill the helper");
  const afterDispose = seen.length;
  await new Promise((resolve) => setTimeout(resolve, 80));
  equal(seen.length, afterDispose, "and stop publishing, so a reload cannot leave two loops running");
  console.log("menubar: dispose kills the helper and stops the loop");

  /* ---------------------------------------------------------------- *
   * 6. The native half actually builds and renders
   * ---------------------------------------------------------------- */

  const swiftc = await (async () => {
    for (const candidate of swiftcCandidates()) {
      if (await stat(candidate).then(() => true, () => false)) return candidate;
    }
    return null;
  })();

  if (swiftc === null) {
    console.log("menubar: swiftc not found — skipping the native build and rendering check");
  } else {
    const built = await ensureMenubarHelper(paths);
    ok(built.ok === true, `the helper must build from its source: ${built.reason ?? ""}`);
    equal(built.built, true, "and it must actually have been built");
    const rebuild = await ensureMenubarHelper(paths);
    equal(rebuild.built, false, "a second call must reuse the fresh binary instead of recompiling");

    const version = await execFileAsync(paths.binary, ["--version"]);
    equal(version.stdout.trim(), "dsh-session-hub-menubar 1", "the helper must run outside the GUI");

    // The dump is the menu, as text. Asserting it here is what makes the Swift
    // formatting — two lines, units, the pending warning — a checked fact rather
    // than something only a pair of eyes on a menu bar would notice.
    await writeFile(
      paths.state,
      JSON.stringify(buildMenubarState({ environments: ENVIRONMENTS, preview: PREVIEW, now: Date.now() })),
      "utf8",
    );
    const dump = (await execFileAsync(paths.binary, ["--dir", dir, "--dump"])).stdout;
    ok(dump.includes("STATUS exclamationmark.triangle 2"), `a pending session must warn in the status item:\n${dump}`);
    ok(dump.includes("HEADER 运行中 2 · pro14"), `the header must name the count and the machine:\n${dump}`);
    ok(dump.includes("SESSION ⚠ in-app"), `a waiting session must be flagged:\n${dump}`);
    ok(
      dump.includes("Claude Code · work_tree_dev · 3.2% · 812 MB · 2m"),
      `a session line must spell out agent, project, CPU, memory and uptime:\n${dump}`,
    );
    ok(dump.includes("等确认 bash"), `and say what it is waiting on:\n${dump}`);
    ok(dump.includes("ENV * pro14"), `the active machine must be ticked in the switcher:\n${dump}`);
    ok(dump.includes("ENV   本机"), `and the others listed:\n${dump}`);
    console.log("menubar: the native helper builds, runs, and renders the snapshot");
  }
}

console.log("\nmenubar test: all assertions passed");
