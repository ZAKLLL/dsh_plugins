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
  openChats,
  payloadFor,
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
 * 2a. A conversation that is starting, and one that failed to start
 * ------------------------------------------------------------------ */

// These two are the whole reason the window can be honest. Without them it can
// only ever say "opening…", which after a minute is not a status but a lie: the
// first `npx` of an agent's ACP server really can take that long.
const starting = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: PREVIEW,
  chats: [],
  opening: { key: "claude:/tmp/a.jsonl", at: 5000 },
  failures: [],
  now: 53000,
});
equal(starting.opening.key, "claude:/tmp/a.jsonl", "a conversation that is still starting must be reported");
equal(starting.opening.elapsedMs, 48000, "with how long it has been starting, so the window can say it out loud");
equal(starting.failures.length, 0, "and it is not a failure");
equal(starting.chats.length, 0);

const broken = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: PREVIEW,
  chats: [],
  opening: null,
  failures: [
    { key: "claude:/tmp/a.jsonl", message: "npx exited with code 1", at: 60000 },
    { key: "claude:/gone.jsonl", message: "no ACP server", at: 60000 },
  ],
  now: 60000,
});
equal(broken.failures.length, 2, "a start that failed must be reported");
equal(broken.failures[0].message, "npx exited with code 1", "with the reason, not just a flag");
equal(broken.opening, null, "and the two states are distinct — a failure is not still opening");

// Once a conversation is open, the failure it recovered from must not linger: a
// stale error next to a working transcript is worse than no error at all.
const recovered = buildMenubarState({
  environments: ENVIRONMENTS,
  preview: PREVIEW,
  chats: [
    {
      key: "claude:/tmp/a.jsonl",
      title: "a chat",
      messages: [],
      pending: [],
    },
  ],
  opening: null,
  failures: [{ key: "claude:/tmp/a.jsonl", message: "timed out", at: 60000 }],
  now: 61000,
});
equal(recovered.failures.length, 0, "a conversation that came up clears its own failure");
console.log("menubar: a start that is slow, and one that failed");

/* ------------------------------------------------------------------ *
 * 2b. The conversations in that snapshot
 * ------------------------------------------------------------------ */

const longText = "x".repeat(4000);
const trimmed = openChats([
  {
    key: "codex:/a.jsonl",
    title: "a chat",
    agent: "codex",
    agentLabel: "Codex",
    environment: "pro14",
    sessionId: "sess-1",
    cwd: "/tmp/work",
    resumeCommand: "codex resume def",
    busy: true,
    messages: Array.from({ length: 20 }, (_unused, index) => ({ role: "assistant", text: `line ${index}` })),
    pending: [
      {
        id: "perm-1",
        expiresAt: 99,
        toolCall: { title: "bash", kind: "execute" },
        options: [
          { optionId: "allow", name: "允许一次", kind: "allow_once" },
          { optionId: "reject", name: "拒绝" },
          { name: "没有 id 的选项" },
        ],
      },
    ],
    // A preview's prose must not ride along into the conversation document.
    input: "not for the wire",
  },
  { key: null },
]);
equal(trimmed.length, 2, "every open conversation is carried");
equal(trimmed[0].messages.length, 10, "but only the tail of a conversation — this file is rewritten on a timer");
equal(trimmed[0].messages[9].text, "line 19", "and it is the newest ten");
equal(trimmed[0].input, undefined, "a field nobody declared does not leak through");
equal(trimmed[0].busy, true, "the busy flag survives, so the window can say so");
equal(trimmed[0].options, undefined, "options belong to a decision, not to the conversation");
equal(trimmed[0].pending[0].options.length, 2, "an option without an id is not offered — it could not be answered");
equal(trimmed[0].pending[0].options[0].name, "允许一次", "and the agent's own wording is what is shown");
equal(trimmed[0].cwd, "/tmp/work", "the window can copy the working directory");
equal(trimmed[0].resumeCommand, "codex resume def");

const capped = openChats([{ key: "k", messages: [{ role: "assistant", text: longText }] }]);
ok(capped[0].messages[0].text.length < longText.length, "a very long answer is capped for the wire");
ok(capped[0].messages[0].text.endsWith("…"), "and says so, rather than looking truncated by accident");
equal(openChats(undefined).length, 0, "no conversations is a normal answer");
console.log("menubar: conversation trimming and option copying");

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

// The conversation commands, which is how the menu bar drives ACP.
equal(validMenubarCommand({ action: "chat-open", key: "k", seq: 7 }).key, "k", "a conversation can be opened");
equal(validMenubarCommand({ action: "chat-stop", key: "k", seq: 8 }).key, "k");
const prompt = validMenubarCommand({ action: "chat-prompt", key: "k", text: "hello", seq: 9 });
equal(prompt.text, "hello", "and a turn can be sent");
equal(validMenubarCommand({ action: "chat-prompt", key: "k", seq: 10 }), null, "an empty turn is refused");
equal(
  validMenubarCommand({ action: "chat-prompt", text: "hello", seq: 11 }),
  null,
  "a turn with no conversation is refused",
);
const answer = validMenubarCommand({ action: "chat-permission", key: "k", id: "perm-1", optionId: "allow", seq: 12 });
equal(answer.optionId, "allow", "a decision carries the option the agent offered");
equal(
  validMenubarCommand({ action: "chat-permission", key: "k", id: "perm-1", optionId: "", seq: 13 }).optionId,
  "",
  "and an empty option id survives, because that is how a surface says refuse",
);
equal(
  validMenubarCommand({ action: "chat-permission", key: "k", seq: 14 }),
  null,
  "but a decision with no request id is refused",
);
console.log("menubar: command validation, including the conversation commands");

equal(payloadFor({ action: "chat-prompt", key: "k", text: "hi" }).op, "chat", "a turn becomes the chat op");
equal(payloadFor({ action: "chat-prompt", key: "k", text: "hi" }).action, "prompt", "with the prompt action");
equal(payloadFor({ action: "chat-permission", key: "k", id: "p", optionId: "" }).op, "chatPermission");
equal(payloadFor({ action: "chat-permission", key: "k", id: "p" }).optionId, "", "an absent answer becomes a refusal");
equal(payloadFor({ action: "chat-open", key: "k" }).action, "open");
equal(payloadFor({ action: "environment", id: "e" }).op, "environment");
equal(payloadFor({ action: "refresh" }), null, "a refresh needs no op — publishing is the refresh");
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
  const PREVIEW_WITH_CHAT = {
    ...PREVIEW,
    sessions: PREVIEW.sessions.map((session, index) => ({ ...session, canChat: index === 0 })),
  };
  const OPEN_CHAT = {
    key: "claude:/tmp/a.jsonl",
    title: "a session",
    agent: "claude",
    agentLabel: "Claude Code",
    environment: null,
    sessionId: "sess-1",
    cwd: "/tmp/a",
    resumeCommand: "claude --resume abc",
    busy: false,
    messages: [
      { role: "user", text: "hello there" },
      { role: "assistant", text: "hi" },
    ],
    pending: [
      {
        id: "perm-1",
        expiresAt: 9,
        toolCall: { title: "bash", kind: "execute" },
        options: [{ optionId: "allow", name: "允许一次" }, { optionId: "reject", name: "拒绝" }],
      },
    ],
  };

  const seen = [];
  const spawned = [];
  const killed = [];
  const problems = [];

  // A conversation whose start never answers. This is not a hypothetical: the
  // first open of an agent's ACP server runs `npx`, which downloads a package
  // and its whole dependency tree, and it is the case that made the first
  // version of this bridge stop reading commands forever.
  let releaseHang = () => {};
  const hanging = new Promise((resolve) => {
    releaseHang = resolve;
  });

  const dispose = startMenubar(
    {},
    { menubar: { enabled: true, stateIntervalMs: 20, commandIntervalMs: 10, chatIntervalMs: 10 } },
    {
      dispatch: async (payload) => {
        seen.push(payload);
        if (payload.op === "preview") return PREVIEW_WITH_CHAT;
        if (payload.op === "chat" && payload.action === "read") return { ok: true, chats: [OPEN_CHAT] };
        if (payload.op === "chat" && payload.key === "slow:/tmp/slow.jsonl") return hanging;
        if (payload.op === "chat" && payload.key === "broken:/tmp/b.jsonl") throw new Error("npx exited with code 1");
        if (payload.op === "chat") return { ok: true, sessionId: "sess-1" };
        if (payload.op === "chatPermission") return { ok: true, answered: true };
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
  ok(
    seen.some((payload) => payload.op === "chat" && payload.action === "read"),
    "the bridge must ask for the open conversations, not just the sessions",
  );
  equal(written.chats.length, 1, "and publish them");
  equal(written.chats[0].messages.length, 2, "with their transcript");
  equal(written.chats[0].pending[0].options.length, 2, "and the decision the agent is waiting on");
  equal(written.sessions[0].canChat, true, "a session that can be answered says so");
  equal(written.sessions[1].canChat, false, "and one that cannot does not pretend it can");
  ok(
    await waitFor(() => seen.filter((payload) => payload.op === "chat" && payload.action === "read").length >= 3, "a faster cadence"),
    "the publish cadence must speed up while a conversation is open",
  );
  console.log("menubar: the bridge publishes the open conversations");

  // The three conversation commands, end to end through the file protocol.
  await writeFile(paths.command, JSON.stringify({ action: "chat-open", key: "claude:/tmp/a.jsonl", seq: 200 }), "utf8");
  ok(
    await waitFor(() => seen.some((payload) => payload.op === "chat" && payload.action === "open"), "the chat-open"),
    "opening a conversation from the menu must reach the chat op",
  );

  await writeFile(
    paths.command,
    JSON.stringify({ action: "chat-prompt", key: "claude:/tmp/a.jsonl", text: "接着写", seq: 201 }),
    "utf8",
  );
  ok(
    await waitFor(() => seen.some((payload) => payload.op === "chat" && payload.action === "prompt"), "the prompt"),
    "a reply typed in the window must reach the chat op",
  );
  equal(
    seen.find((payload) => payload.action === "prompt").text,
    "接着写",
    "with the text verbatim, including non-ASCII",
  );

  await writeFile(
    paths.command,
    JSON.stringify({ action: "chat-permission", key: "claude:/tmp/a.jsonl", id: "perm-1", optionId: "allow", seq: 202 }),
    "utf8",
  );
  ok(
    await waitFor(() => seen.some((payload) => payload.op === "chatPermission"), "the permission answer"),
    "answering a decision must reach the permission op",
  );
  const answered = seen.find((payload) => payload.op === "chatPermission");
  equal(answered.id, "perm-1", "naming the request");
  equal(answered.optionId, "allow", "and the agent's own option");
  console.log("menubar: open, prompt and answer all reach the chat ops");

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

  /* ---- the slow open, which is the bug this shape exists to prevent ---- */
  // One click on an agent whose ACP server has never been fetched starts an
  // `npx` that downloads a whole dependency tree. It must not be allowed to hold
  // the command channel: the next click has to be read while it is still going.
  await writeFile(paths.command, JSON.stringify({ action: "chat-open", key: "slow:/tmp/slow.jsonl", seq: 400 }), "utf8");
  ok(
    await waitFor(
      () => seen.some((payload) => payload.op === "chat" && payload.key === "slow:/tmp/slow.jsonl"),
      "the slow open to be dispatched",
    ),
    "a slow conversation must still be started",
  );
  ok(
    await waitFor(
      () => JSON.parse(readFileSync(paths.state, "utf8")).opening?.key === "slow:/tmp/slow.jsonl",
      "the snapshot to say it is still starting",
    ),
    "and the window must be told it is still starting, rather than left with a bare 'opening…'",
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
  // agent for one conversation.
  await writeFile(paths.command, JSON.stringify({ action: "chat-open", key: "slow:/tmp/slow.jsonl", seq: 402 }), "utf8");
  await new Promise((resolve) => setTimeout(resolve, 150));
  equal(
    seen.filter((payload) => payload.op === "chat" && payload.key === "slow:/tmp/slow.jsonl").length,
    1,
    "a duplicate open while one is in flight must be dropped, not started twice",
  );

  // A start that fails outright is published with its reason, so the window can
  // say what went wrong and offer to try again instead of spinning forever.
  await writeFile(paths.command, JSON.stringify({ action: "chat-open", key: "broken:/tmp/b.jsonl", seq: 403 }), "utf8");
  ok(
    await waitFor(
      () => (JSON.parse(readFileSync(paths.state, "utf8")).failures ?? []).some((f) => f.key === "broken:/tmp/b.jsonl"),
      "the failure to reach the snapshot",
    ),
    "a failed start must be published, not swallowed",
  );
  equal(
    JSON.parse(readFileSync(paths.state, "utf8")).failures.find((f) => f.key === "broken:/tmp/b.jsonl").message,
    "npx exited with code 1",
    "with the agent server's own reason",
  );
  ok(problems.some((reason) => /could not open a conversation/.test(reason)), "and reported to the host log too");

  // Releasing the hang is what a slow `npx` finally finishing looks like: the
  // window must stop saying "still starting".
  releaseHang();
  ok(
    await waitFor(() => JSON.parse(readFileSync(paths.state, "utf8")).opening === null, "the opening flag to clear"),
    "once the open settles, the window stops being told it is still starting",
  );
  console.log("menubar: a slow open, a duplicate click, a failed start, and the channel staying open");

  // A refresh asks for nothing but a fresh snapshot.
  const beforeRefresh = seen.filter((payload) => payload.op === "environment").length;
  await writeFile(paths.command, JSON.stringify({ action: "refresh", seq: 300 }), "utf8");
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
    const swiftState = buildMenubarState({
      environments: ENVIRONMENTS,
      preview: PREVIEW_WITH_CHAT,
      chats: [OPEN_CHAT],
      now: Date.now(),
    });
    await writeFile(paths.state, JSON.stringify(swiftState), "utf8");
    const dump = (await execFileAsync(paths.binary, ["--dir", dir, "--dump"])).stdout;
    ok(dump.includes("STATUS exclamationmark.triangle 2"), `a pending session must warn in the status item:\n${dump}`);
    ok(dump.includes("HEADER 运行中 2 · pro14"), `the header must name the count and the machine:\n${dump}`);
    ok(dump.includes("SESSION ⚠ in-app"), `a waiting session must be flagged:\n${dump}`);
    ok(
      dump.includes("Claude Code · work_tree_dev · 3.2% · 812 MB · 2m"),
      `a session line must spell out agent, project, CPU, memory and uptime:\n${dump}`,
    );
    ok(dump.includes("等确认 bash"), `and say what it is waiting on:\n${dump}`);
    ok(dump.includes("等你决定"), `a session with a live conversation must say so:\n${dump}`);
    ok(dump.includes(`CANCHAT claude:/tmp/a.jsonl`), `and only a session that can be answered is clickable:\n${dump}`);
    // The decision block: the agent's own options, verbatim.
    ok(dump.includes("DECISION bash | a session"), `a waiting decision must be named:\n${dump}`);
    ok(dump.includes("OPTION 允许一次") && dump.includes("OPTION 拒绝"), `with the agent's own options:\n${dump}`);
    ok(dump.includes("ENV * pro14"), `the active machine must be ticked in the switcher:\n${dump}`);
    ok(dump.includes("ENV   本机"), `and the others listed:\n${dump}`);
    // The transcript is rendered by the same function the window uses.
    ok(dump.includes("CHAT claude:/tmp/a.jsonl"), `the open conversation must be reported:\n${dump}`);
    ok(dump.includes("T|你") && dump.includes("T|hello there"), `with the person's own turn:\n${dump}`);
    ok(dump.includes("T|回答") && dump.includes("T|hi"), `and the agent's:\n${dump}`);
    console.log("menubar: the native helper builds, runs, and renders the snapshot");

    // And the window itself — built, laid out, and reporting its own controls.
    const window_ = (await execFileAsync(paths.binary, ["--dir", dir, "--dump-window"])).stdout;
    ok(window_.includes("TITLE a session"), `the window must be titled with the session:\n${window_}`);
    ok(window_.includes("STATUS 等你决定 · 本机"), `and say what it is waiting on:\n${window_}`);
    ok(window_.includes("PLACEHOLDER 回复…（回车发送）"), `with a reply field:\n${window_}`);
    ok(window_.includes("PERMVISIBLE 1"), `the decision row must be visible:\n${window_}`);
    ok(window_.includes("PROMPT ⚠ bash"), `naming the tool it is about:\n${window_}`);
    ok(
      window_.includes(`BUTTON 允许一次 -> claude:/tmp/a.jsonl|perm-1|allow`),
      `and each option must carry the key, request and option it answers:\n${window_}`,
    );
    ok(
      window_.includes(`BUTTON 拒绝 -> claude:/tmp/a.jsonl|perm-1|reject`),
      `so a click cannot answer the wrong question:\n${window_}`,
    );
    console.log("menubar: the quick reply window builds and carries its decision payloads");

    // The two empty states, which are the ones a person actually saw go wrong:
    // a slow first start has to look slow, and a failure has to look failed.
    await writeFile(
      paths.state,
      JSON.stringify({
        ...swiftState,
        chats: [],
        opening: { key: "claude:/tmp/a.jsonl", elapsedMs: 48000 },
        failures: [],
      }),
      "utf8",
    );
    const slow = (await execFileAsync(paths.binary, ["--dir", dir, "--dump-window"])).stdout;
    ok(
      slow.includes("STATUS 正在打开对话… 已 48s"),
      `a slow start must say how slow, not "a few seconds":\n${slow}`,
    );
    ok(slow.includes("SENDENABLED 0"), `and the reply field must be unusable until there is a conversation:\n${slow}`);
    ok(slow.includes("RETRYENABLED 0"), `with retry held back while it is genuinely still going:\n${slow}`);
    ok(slow.includes("PERMVISIBLE 0"), `and no decision row to answer yet:\n${slow}`);

    await writeFile(
      paths.state,
      JSON.stringify({
        ...swiftState,
        chats: [],
        opening: null,
        failures: [{ key: "claude:/tmp/a.jsonl", message: "npx exited with code 1", at: Date.now() }],
      }),
      "utf8",
    );
    const broken = (await execFileAsync(paths.binary, ["--dir", dir, "--dump-window"])).stdout;
    ok(
      broken.includes("STATUS 打开失败：npx exited with code 1"),
      `a failed start must say why, not keep spinning:\n${broken}`,
    );
    ok(broken.includes("RETRYENABLED 1"), `and offer to try again:\n${broken}`);
    const brokenMenu = (await execFileAsync(paths.binary, ["--dir", dir, "--dump"])).stdout;
    ok(brokenMenu.includes("打开失败"), `the menu row must say it too:\n${brokenMenu}`);
    console.log("menubar: the window says how slow a start is, and says when it failed");
  }
}

console.log("\nmenubar test: all assertions passed");
