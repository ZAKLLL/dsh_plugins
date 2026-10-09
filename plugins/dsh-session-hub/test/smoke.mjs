/**
 * Host-half smoke test.
 *
 * Drives `index.js` exactly the way the Cordis loader does — call `apply(ctx)`,
 * capture the Fetch route it registers, then send real `Request`s through it —
 * and asserts the inventory, the transcripts and the failure paths.
 *
 *   node test/smoke.mjs
 *
 * It reads the real session stores on this machine, so it is a live check
 * rather than a fixture test. Exit code 0 means every assertion held.
 */

import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Keep this plugin's own files out of the real ones.
 *
 * `environment.json` remembers which machine the panel is pointed at, and the
 * suite reads the real session stores on purpose. Pointing the two at the same
 * place made every test depend on the person's last switch: the day a remote
 * host became a saved environment, `list` began failing on a dead tunnel rather
 * than on anything the test was about. The session stores are untouched — only
 * pins, the hook spool and the chosen environment move.
 */
process.env.DSH_SESSION_HUB_HOME = await mkdtemp(join(tmpdir(), "dsh-session-hub-state-"));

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
});

assert.ok(route !== null, "apply() must register a Fetch route");
assert.equal(route.path, "/api/session-hub");
assert.deepEqual(route.methods, ["POST"]);

async function call(payload) {
  const request = new Request("http://127.0.0.1/api/session-hub", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const response = await route.fetch(request);
  return { status: response.status, body: await response.json() };
}

const started = Date.now();
const list = await call({ op: "list", refresh: true });
const elapsed = Date.now() - started;

assert.equal(list.status, 200);
assert.equal(list.body.ok, true, `list failed: ${JSON.stringify(list.body).slice(0, 300)}`);
assert.ok(Array.isArray(list.body.sessions), "sessions must be an array");
assert.ok(list.body.sessions.length > 0, "expected at least one session on this machine");

console.log(`list: ${list.body.sessions.length} sessions in ${elapsed}ms`);
console.log(`  cmux CLI: ${list.body.cmux === true ? "found" : "not found"}   running: ${list.body.runningCount}`);
for (const source of list.body.sources) {
  console.log(`  ${source.id.padEnd(7)} ${source.parsed}/${source.total}  skipped=${source.skipped}  ${source.root}`);
  assert.equal(
    source.parsed + source.skipped,
    source.total,
    `${source.id} must account for every value it found`,
  );
}

// A workspace named after a bare UUID is a tool's disposable scratch directory,
// not a project: leaving those in turned one tool's runs into 17 fake projects.
// The rule is asserted here so a future change cannot quietly let them back.
const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
for (const card of list.body.sessions) {
  const name = typeof card.cwd === "string" ? card.cwd.replace(/\/+$/, "").split("/").pop() : "";
  assert.ok(
    !UUID_ONLY.test(name),
    `a scratch workspace must not be listed as a project: ${card.cwd}`,
  );
}

// Every card must carry the fields the panel renders.
for (const card of list.body.sessions) {
  assert.equal(typeof card.key, "string");
  assert.ok(
    ["dsh", "claude", "codex", "gemini", "pi", "opencode"].includes(card.agent),
    `unknown agent ${card.agent}`,
  );
  assert.equal(typeof card.title, "string");
  assert.ok(card.title.length > 0, `empty title for ${card.key}`);
  assert.equal(typeof card.file, "string");
  assert.equal(typeof card.partial, "boolean");
  assert.equal(typeof card.messages, "number");
  assert.equal(typeof card.running, "boolean", `running must be boolean for ${card.key}`);
  assert.equal(typeof card.subagent, "boolean", `subagent must be boolean for ${card.key}`);
  assert.ok(card.parentKey === null || typeof card.parentKey === "string", `parentKey must be null or a key for ${card.key}`);
  assert.equal(typeof card.depth, "number");
  assert.ok(card.live === null || card.live === undefined || typeof card.live === "object");
}

// A nested session must point at a session that really is in the corpus, and a
// subagent must never be left dangling — the tree would silently lose it.
// A dialect may name a desktop deep link. It is only ever *tried*, so its shape
// must at least be a URL — and a session without an id must offer none.
for (const source of (await import("../sources/index.js").catch(() => ({ default: null })), [])) void source;
const adapters = {};
for (const id of ["dsh", "claude", "codex", "gemini", "pi", "opencode"]) {
  adapters[id] = (await import(`../sources/${id}.js`)).default;
}

for (const card of list.body.sessions) {
  const plan = adapters[card.agent]?.openPlan?.(card);
  if (plan === undefined) continue;
  assert.ok(Array.isArray(plan) && plan.length > 0, "a declared open plan must not be empty");
  for (const step of plan) {
    assert.ok(["app", "terminal"].includes(step.kind), `unknown open step: ${JSON.stringify(step)}`);
    if (step.kind !== "app") continue;
    assert.match(step.url, /^[a-z][a-z0-9+.-]*:\/\//, `an app step must be a URL: ${step.url}`);
    assert.ok(step.url.includes(card.sessionId), `an app link must carry its session: ${step.url}`);
    assert.equal(typeof step.label, "string", "and name the app it opens");
  }
  // The last step has to be one every machine can honour. A plan ending in an
  // app step would make the session unopenable wherever that app is absent.
  assert.equal(
    plan[plan.length - 1].kind,
    "terminal",
    `${card.agent}: a plan must end in a terminal step, or the session cannot be opened without the app`,
  );
}

const cardKeys = new Set(list.body.sessions.map((session) => session.key));
const bySessionId = new Map(list.body.sessions.map((session) => [session.sessionId, session]));
for (const card of list.body.sessions) {
  if (card.parentKey !== null) {
    assert.ok(cardKeys.has(card.parentKey), `dangling parentKey on ${card.key} -> ${card.parentKey}`);
    assert.notEqual(card.parentKey, card.key, "a session must not parent itself");
  }
  // A subagent whose parent IS in the corpus must be linked. One whose parent is
  // not (a deleted rollout, a thread outside the scanned range) is promoted to
  // the top instead — never dropped. The old form of this assertion demanded a
  // parent always, which only held while `subagent` was DSH-only.
  if (card.subagent && card.parentSessionId !== null && bySessionId.has(card.parentSessionId)) {
    assert.notEqual(card.parentKey, null, `subagent ${card.key} has a parent in the corpus but was not linked`);
  }
  if (card.subagent && card.parentKey === null) {
    assert.ok(cardKeys.has(card.key), "an orphaned subagent must still be listed, not silently dropped");
  }
}
const nested = list.body.sessions.filter((session) => session.parentKey !== null);
const orphans = list.body.sessions.filter((s) => s.subagent && s.parentKey === null).length;
console.log(`  nesting: ${nested.length} sessions linked to a parent` +
  (orphans > 0 ? `, ${orphans} orphaned subagents promoted to the top` : ""));

// Live state: the lightweight poll must cover every card the list returned.
const status = await call({ op: "status" });
assert.equal(status.body.ok, true, "status failed");
assert.equal(typeof status.body.running, "object");
for (const card of list.body.sessions) {
  assert.equal(typeof status.body.running[card.key], "boolean", `status missing ${card.key}`);
}
assert.equal(
  Object.values(status.body.running).filter(Boolean).length,
  status.body.runningCount,
  "runningCount must agree with the running map",
);
console.log(`  status: ${status.body.runningCount} running of ${Object.keys(status.body.running).length}`);

// A live session must never be claimed without evidence: DSH reads the agent
// registry, everything else needs cmux to report a live pid.
for (const card of list.body.sessions) {
  if (card.running !== true) continue;
  assert.ok(card.live.source !== null, `running ${card.key} must name its evidence source`);
}

// Newest first.
for (let index = 1; index < list.body.sessions.length; index += 1) {
  const previous = list.body.sessions[index - 1].updatedAt ?? 0;
  const current = list.body.sessions[index].updatedAt ?? 0;
  assert.ok(previous >= current, "sessions must be sorted newest first");
}

// One transcript per agent that has sessions, and it must reach the whole file.
const agents = [...new Set(list.body.sessions.map((session) => session.agent))];
for (const agent of agents) {
  const card = list.body.sessions.find((session) => session.agent === agent);
  const transcript = await call({ op: "transcript", key: card.key });
  assert.equal(transcript.body.ok, true, `transcript failed for ${agent}`);

  const markdown = transcript.body.markdown;
  assert.ok(markdown.startsWith("# Session: "), "transcript must open with a title");
  assert.ok(markdown.includes(`- **agent**: ${card.agentLabel}`), "transcript must name its agent");
  assert.ok(markdown.includes(`- **raw store**: \`${card.file}\``), "transcript must cite its raw store");

  // The reader splits that same body back into turns, and it must split on
  // exactly the headings the adapters emit — people write markdown in their
  // prompts, so a `## 场景路由` heading is part of a message, not a boundary.
  const turns = await call({ op: "messages", key: card.key });
  assert.equal(turns.body.ok, true, `messages failed for ${agent}`);
  // Re-derive the sections from the transcript here, so the comparison is
  // against the transcript rather than against the reader's own output — and so
  // the window below can be checked properly.
  const sections = [];
  {
    let role = null;
    let at = null;
    let collapsed = null;
    let lines = [];
    const flush = () => {
      if (role === null) return;
      const text = lines.join("\n").trim();
      if (text !== "" || role === "compacted") sections.push({ role, text, at, collapsed });
      lines = [];
    };
    for (const line of markdown.split("\n")) {
      // The same shape the adapters write, token count included.
      const heading = /^## (User|Assistant|Compacted)(?: · ([^·]+?))?(?: · (\d+) tokens)?$/.exec(line.trim());
      if (heading !== null) {
        flush();
        role = heading[1] === "User" ? "user" : heading[1] === "Assistant" ? "assistant" : "compacted";
        at = heading[2] ?? null;
        collapsed = heading[3] === undefined ? null : Number(heading[3]);
        continue;
      }
      // And the third kind: what an app handed the model, which is a boundary in
      // its own right rather than something the agent said.
      const context = /^## App context(?: · ([^·]+?))?(?: · ([^·]+?))?$/.exec(line.trim());
      if (context !== null) {
        flush();
        const [first, second] = [context[1] ?? null, context[2] ?? null];
        const loneStamp = second === null && first !== null && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(first);
        role = "context";
        at = second ?? (loneStamp ? first : null);
        collapsed = null;
        continue;
      }
      if (role !== null) lines.push(line);
    }
    flush();
  }

  assert.equal(
    turns.body.total,
    sections.length,
    `${agent}: the reported total must count every message in the transcript`,
  );

  if (turns.body.truncated === true) {
    // A long session is read as a window, and that window must be the *tail* —
    // the reader opens a conversation at its end. Comparing the window against
    // the whole transcript is what made this assertion wrong before: it read as
    // a parsing bug when the transcript had simply outgrown the cap.
    assert.ok(
      turns.body.messages.length < sections.length,
      `${agent}: a truncated read must return fewer messages than the transcript holds`,
    );
    const tail = sections.slice(sections.length - turns.body.messages.length);
    assert.deepEqual(
      turns.body.messages.map((message) => message.role),
      tail.map((section) => section.role),
      `${agent}: a truncated read must return the end of the conversation, not an arbitrary slice`,
    );
    assert.equal(
      turns.body.messages[turns.body.messages.length - 1].text,
      tail[tail.length - 1].text,
      `${agent}: and its last turn must be the transcript's last`,
    );
  } else {
    assert.deepEqual(
      turns.body.messages.map((message) => message.role),
      sections.map((section) => section.role),
      `${agent}: every heading must become exactly one turn, in order`,
    );
    assert.equal(
      turns.body.messages.filter((message) => message.role === "user").length,
      (markdown.match(/^## User(?: ·|$)/gm) ?? []).length,
      `${agent}: every "## User" heading must become exactly one turn`,
    );
    assert.equal(
      turns.body.messages.filter((message) => message.role === "assistant").length,
      (markdown.match(/^## Assistant(?: ·|$)/gm) ?? []).length,
      `${agent}: every "## Assistant" heading must become exactly one turn`,
    );
  }

  // Every turn says when it happened. The stamp rides on the heading so a turn
  // and its time cannot drift apart.
  // Not every store records a time on every event — a Codex rollout can carry
  // `response_item`s with no `timestamp` at all — so the invariant is that the
  // stamps survive the round trip, not that every turn has one. And it has to be
  // counted over the same window the reader returned: a truncated read is the
  // tail of the conversation, not all of it.
  const stamped = turns.body.messages.filter((message) => typeof message.at === "string");
  const window = turns.body.truncated === true ? sections.slice(sections.length - turns.body.messages.length) : sections;
  assert.equal(
    stamped.length,
    window.filter((section) => typeof section.at === "string").length,
    `${agent}: every heading that names a time must become a turn that carries it`,
  );
  // No separate "there must be at least one" check: a Codex rollout can record no
  // timestamps anywhere, and then the honest count is zero on both sides. The
  // equality above is what has teeth — it fails the moment a stamp is dropped.
  for (const message of stamped) {
    assert.match(message.at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, `${agent}: a stamp must be a readable local time, got ${message.at}`);
  }

  // Compaction is a seam in the record, not a turn: the summary is what the
  // context was replaced with, and the heading says how much was folded away.
  // Counted over the SAME window the reader returned. Comparing against the whole
  // transcript is the trap this file has fallen into three times now: a long
  // session is served as a tail, and the earlier headings are simply not in it.
  const compactedTurns = turns.body.messages.filter((message) => message.role === "compacted");
  assert.equal(
    compactedTurns.length,
    window.filter((section) => section.role === "compacted").length,
    `${agent}: every compaction heading in the window must become exactly one marker`,
  );
  for (const marker of compactedTurns) {
    assert.equal(typeof marker.at, "string", `${agent}: a compaction marker must be placed in time`);
    assert.ok(marker.text.length > 0, `${agent}: and must carry what it was replaced with`);
  }
  assert.equal(
    compactedTurns.filter((marker) => marker.collapsed !== null).length,
    window.filter((section) => section.collapsed !== null).length,
    `${agent}: a heading stating a token count must carry it through`,
  );
  if (compactedTurns.length > 0) {
    console.log(`  ${agent}: ${compactedTurns.length} compaction marker(s) in the window, ` +
      `${compactedTurns.filter((m) => m.collapsed !== null).length} with a token count`);
  }

  const users = (markdown.match(/^## User(?: ·|$)/gm) ?? []).length;
  const assistants = (markdown.match(/^## Assistant(?: ·|$)/gm) ?? []).length;
  assert.ok(users + assistants > 0, `transcript for ${agent} rendered no messages`);
  console.log(`  ${agent.padEnd(7)} partial=${String(card.partial).padEnd(5)} ${String(markdown.length).padStart(8)} chars  user=${users} assistant=${assistants}`);
}

// The prefix read must still yield a usable card for a file it did not finish.
const truncated = list.body.sessions.find((session) => session.partial === true);
if (truncated !== undefined) {
  assert.ok(truncated.title.length > 0, "a partially read session still needs a title");
  assert.ok(truncated.cwd !== null || truncated.project === null, "a partially read session keeps whatever cwd it saw");
}

// `continue` must land the transcript inside the asking session's workspace.
const dshSession = list.body.sessions.find((session) => session.agent === "dsh" && session.cwd !== null);
if (dshSession !== undefined) {
  const result = await call({
    op: "continue",
    key: dshSession.key,
    currentSessionId: dshSession.sessionId,
  });
  assert.equal(result.body.ok, true, "continue failed");
  assert.equal(result.body.inWorkspace, true, "continue must resolve the live workspace");
  assert.ok(result.body.path.startsWith(dshSession.cwd), `transcript must land under ${dshSession.cwd}`);
  assert.ok(result.body.prompt.includes(result.body.relative), "prompt must name the attached file");
  console.log(`  continue -> ${result.body.relative}`);
}

// Failure paths answer with a structured error, never a throw.
const unknownKey = await call({ op: "transcript", key: "nope:missing" });
assert.equal(unknownKey.status, 200);
assert.equal(unknownKey.body.ok, false);

const unknownOp = await call({ op: "bogus" });
assert.equal(unknownOp.body.ok, false);
assert.match(unknownOp.body.error, /unknown op/);

// A second apply() must not throw on the already-registered route. (The full
// two-module-instance reload scenario lives in `reload.mjs`, which needs a
// process where nothing has registered yet.)
mod.apply({
  effect: (callback) => {
    const dispose = callback();
    return () => {
      if (typeof dispose === "function") dispose();
    };
  },
  connection: {
    fetch: {
      register: () => {
        throw new Error('connection: exact Fetch route "/api/session-hub" is already registered');
      },
    },
  },
});

/* ------------------------------------------------------------------ *
 * The heading rules, stated against text
 * ------------------------------------------------------------------ */

// A real session may carry none of these, so the rules are checked against text
// rather than against whichever conversation happens to be on this machine.
{
  const { messagesFrom } = mod.__test;
  const split = messagesFrom(
    [
      "# Session: fixture",
      "",
      "## User · 2026-10-02 10:00",
      "",
      "第一个请求",
      "",
      "## Assistant · 2026-10-02 10:01",
      "",
      "## 场景路由 是消息里的标题，不是边界",
      "> tool: `Read`",
      "",
      "## App context · visualization · 2026-10-02 10:02",
      "",
      "```json",
      '{"state":{"project":"coffee"}}',
      "```",
      "",
      "## App context · mcp_app",
      "",
      "用户已在目录中选择 Skill。",
      "",
      "## App context · 2026-10-02 10:03",
      "",
      "只有时间的那一种",
      "",
      "## Compacted · 2026-10-02 10:30 · 2735 tokens",
      "",
      "摘要",
    ].join("\n"),
  );

  assert.deepEqual(
    split.map((message) => message.role),
    ["user", "assistant", "context", "context", "context", "compacted"],
    "each heading kind must become exactly one turn, and a markdown heading inside a message must not",
  );
  assert.equal(split[1].text.includes("场景路由"), true, "a `## …` heading that is not one of ours stays in the message");
  assert.equal(split[1].text.includes("> tool: `Read`"), true, "and so does a tool line under it");
  assert.equal(split[2].source, "visualization", "an app context turn must carry where it came from");
  assert.equal(split[2].at, "2026-10-02 10:02", "and when");
  assert.equal(split[2].text.includes('"project":"coffee"'), true, "and what it carried");
  assert.equal(split[3].source, "mcp_app", "a second source is named as itself");
  assert.equal(split[3].at, null, "and a turn with no stamp has none, rather than a wrong one");
  assert.equal(split[4].source, null, "a lone timestamp must not be mistaken for a source");
  assert.equal(split[4].at, "2026-10-02 10:03", "it is read as the time");
  assert.equal(split[5].collapsed, 2735, "the compaction count still parses");
  console.log(
    `  turns: ${split.length} headings, ${split.filter((message) => message.role === "context").length} of them handed over by an app`,
  );
}

console.log("\nsmoke: all assertions passed");
