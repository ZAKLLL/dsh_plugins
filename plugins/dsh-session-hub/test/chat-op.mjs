/**
 * The `chat` op: opening, prompting and stopping an ACP conversation.
 *
 * The ACP server is faked (`test/fake-acp.mjs`) and so is the Host's session
 * store, so the whole op runs in-process with no network and no real agent. What
 * it pins is the op's contract: where the conversation renders, which id the
 * agent knows it by, and the two cases it must refuse.
 */

import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

import dshAdapter from "../sources/dsh.js";
import codexAdapter from "../sources/codex.js";
import opencodeAdapter from "../sources/opencode.js";
import { acpCommandFor, chatTranscript, openWaysFor, stopAllChats } from "../ops/chat.js";

// The plugin keeps its own files under this; a scratch directory keeps the test
// from reading the person's real pins and environment choice.
process.env.DSH_SESSION_HUB_HOME = await mkdtemp(join(tmpdir(), "dsh-session-hub-chatop-"));
// The one seam that makes this testable without npx: documented as a real
// feature (a locally installed server) and used here as the fake.
process.env.DSH_SESSION_HUB_ACP = JSON.stringify([process.execPath, join(HERE, "fake-acp.mjs")]);

let checks = 0;
const problems = [];
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

/** A stand-in for DSH's session store. */
const created = [];
const fakeSessions = {
  create(id, options) {
    const events = [];
    const session = {
      id: id ?? `session-${created.length + 1}`,
      header: { id: id ?? `session-${created.length + 1}`, ...(options?.meta ?? {}) },
      events,
      append(type, data, opts) {
        events.push({ type, data, opts });
        return { type, data };
      },
      ofType(type) {
        return events.filter((event) => event.type === type);
      },
    };
    created.push({ options, session });
    return session;
  },
};

const mod = await import("../index.js");
let route = null;
mod.apply({
  connection: { fetch: { register: (r) => (route = r) } },
  effect: (cb) => {
    const dispose = cb();
    return () => dispose?.();
  },
  get: (name) => (name === "sessions" ? fakeSessions : undefined),
});

const call = async (payload) =>
  (
    await route.fetch(
      new Request("http://127.0.0.1/api/session-hub", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    )
  ).json();

const list = await call({ op: "list", refresh: true });
const codex = list.sessions.find((session) => session.agent === "codex");
check(codex !== undefined, "the corpus must have a codex session to chat with");

/* ---- opening -------------------------------------------------------- */
const opened = await call({ op: "chat", action: "open", key: codex.key });
check(opened.ok === true, `opening must succeed: ${JSON.stringify(opened).slice(0, 200)}`);
check(typeof opened.sessionId === "string" && opened.sessionId !== "", "it must name the session the conversation renders in");
check(opened.acpSessionId === codex.sessionId, "continuing a row must keep the agent's own session id");
check(opened.agent === "codex", "and say which agent is answering");
check(String(opened.command).includes("acp"), "and report the command it started");

const made = created[0];
check(created.length === 1, "exactly one view session must be created");
// Without this the row in the session list is an anonymous chat.
check(made.options?.meta?.agentPreset === "codex", "the view must record which agent it came from");
check(made.options?.meta?.cwd === codex.cwd, "and which workspace it belongs to");
console.log(`  open: view session ${opened.sessionId}, agent session ${opened.acpSessionId}`);

/* ---- a turn --------------------------------------------------------- */
const sent = await call({ op: "chat", action: "prompt", key: codex.key, text: "hello there" });
check(sent.ok === true, `a prompt must be accepted: ${JSON.stringify(sent).slice(0, 200)}`);
check(sent.stopReason === "end_turn", `and report how the turn ended, got ${JSON.stringify(sent.stopReason)}`);

const view = made.session;
check(view.ofType("user/message").length === 1, "the person's words must land in the view");
check(view.ofType("user/message")[0].data.content[0].text === "hello there", "and be what they typed");
// Two chunks from the fake; one message is the buffering in view.js.
check(view.ofType("assistant/message").length === 1, "and the agent's answer must be one message");
check(view.ofType("turn/start").length === 1 && view.ofType("turn/end").length === 1, "one turn, opened and closed");
console.log(`  prompt: ${view.events.length} events in the view`);

/* ---- a permission request becomes a question for the person ---------- */
{
  // The agent *blocks* on this: the turn is not over until someone answers. So
  // the prompt is started without awaiting it, and the queue is polled the way
  // the panel polls it.
  let settled = null;
  const turn = call({ op: "chat", action: "prompt", key: codex.key, text: "permission" }).then(
    (value) => {
      settled = { value };
      return value;
    },
    (error) => {
      settled = { error: String(error) };
      return null;
    },
  );

  const pendingNow = async () => (await call({ op: "chatPermission", action: "list", key: codex.key })).pending ?? [];
  let pending = await pendingNow();
  for (let attempt = 0; attempt < 200 && pending.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    pending = await pendingNow();
  }

  check(pending.length === 1, `the request must appear in the queue, got ${pending.length}`);
  check(pending[0].toolCall?.title === "run tests", "carrying the tool the agent wants to run");
  check(pending[0].toolCall?.kind === "execute", "and what kind of thing it is");
  check(
    pending[0].options.map((option) => option.kind).join(",") === "allow_once,reject_once",
    "and the options the agent offered, not a menu we invented",
  );
  check(
    typeof pending[0].expiresAt === "number" && pending[0].expiresAt > Date.now(),
    "with a deadline, so an abandoned panel cannot block an agent forever",
  );
  check(settled === null, "and the turn must still be blocked while nobody has answered");
  console.log(`  permission: queued as ${pending[0].id} (${pending[0].toolCall.title}), turn blocked`);

  // An id nobody is waiting on is not an answer to anything, and neither is an
  // answer from a different conversation.
  const stray = await call({ op: "chatPermission", action: "answer", id: "perm-9999", key: codex.key, optionId: "allow" });
  check(stray.ok === true && stray.answered === false, "an unknown request must be reported as unanswered, not accepted");
  const foreign = await call({ op: "chatPermission", action: "answer", id: pending[0].id, key: "claude:/somewhere/else", optionId: "allow" });
  check(foreign.ok === false, `another conversation must not be able to answer it: ${foreign.error}`);
  check(settled === null, "and that refusal must not settle anything");

  const answered = await call({ op: "chatPermission", action: "answer", id: pending[0].id, key: codex.key, optionId: "allow" });
  check(answered.ok === true && answered.answered === true, "answering must settle it");
  const result = await turn;
  check(result?.ok === true, `and the turn must then finish: ${JSON.stringify(result).slice(0, 120)}`);
  const last = view.ofType("assistant/message").at(-1)?.data ?? {};
  const said = (last.message?.content ?? last.content ?? []).map((block) => block.text ?? "").join("");
  check(/decision: selected allow/.test(said), `the chosen option must reach the agent, which said ${JSON.stringify(said.slice(-40))}`);
  check((await pendingNow()).length === 0, "and the queue must be empty again");
  console.log("  permission: answered in the panel, the option reaches the agent, the turn ends");
}

/* ---- stopping a conversation cancels what it was waiting on --------- */
{
  const reopened = await call({ op: "chat", action: "open", key: codex.key });
  check(reopened.ok === true, `the conversation can be reopened: ${JSON.stringify(reopened).slice(0, 120)}`);

  let finished = false;
  const turn = call({ op: "chat", action: "prompt", key: codex.key, text: "permission" })
    .catch(() => null)
    .finally(() => {
      finished = true;
    });

  const listed = async () => (await call({ op: "chatPermission", action: "list", key: codex.key })).pending ?? [];
  let pending = await listed();
  for (let attempt = 0; attempt < 200 && pending.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    pending = await listed();
  }
  check(pending.length === 1, "a reopened conversation queues its own question");

  await call({ op: "chat", action: "stop", key: codex.key });
  await turn;
  check(finished, "stopping must settle the blocked turn rather than leave it waiting");
  check((await listed()).length === 0, "and take the question with it, instead of leaving it to be answered later");
  console.log("  permission: a stop cancels the queued question");

  // Leave an open conversation behind: stopping one is its own section below.
  const reopenedAgain = await call({ op: "chat", action: "open", key: codex.key });
  check(reopenedAgain.ok === true, `a conversation can be opened again after a stop: ${JSON.stringify(reopenedAgain).slice(0, 120)}`);
}

/* ---- stopping ------------------------------------------------------- */
const stopped = await call({ op: "chat", action: "stop", key: codex.key });
check(stopped.ok === true && stopped.stopped === true, "stopping an open conversation must report it");
const again = await call({ op: "chat", action: "stop", key: codex.key });
check(again.ok === true && again.stopped === false, "and stopping it twice must be harmless");

/* ---- prompting a conversation that is closed ------------------------ */
const orphan = await call({ op: "chat", action: "prompt", key: codex.key, text: "anyone there?" });
check(orphan.ok === false, "prompting a closed conversation must fail, not silently do nothing");
console.log(`  stop: reported, idempotent, and a closed conversation refuses`);

/* ---- the menu the client renders ------------------------------------ */
// Ways are derived from declarations, so the panel never decides for itself and
// never hardcodes a list.
{
  const withServer = list.sessions.filter((session) => (session.ways ?? []).some((way) => way.id === "chat"));
  check(withServer.length > 0, "an agent with an ACP server must offer the chat way");
  for (const session of list.sessions) {
    check(Array.isArray(session.ways), "every card must carry its ways");
    check(
      session.ways.some((way) => way.id === "terminal"),
      `${session.agent}: a terminal way must exist for every agent, since it is the default plan`,
    );
  }
  const codexWays = (codex.ways ?? []).map((way) => way.id);
  check(codexWays.includes("app"), `codex declares a deep link, so its ways must include it: ${codexWays}`);
  const dshCard = list.sessions.find((session) => session.agent === "dsh");
  check(dshCard !== undefined, "the corpus must have a DSH session");
  check(
    (dshCard.ways ?? []).some((way) => way.id === "chat"),
    `DSH ships its own ACP server, so its sessions must offer a chat: ${JSON.stringify(dshCard?.ways)}`,
  );
  // The declaration itself, read without the test's override: a panel on another
  // machine has no `dsh` to find, so it is started through `npx` like the rest —
  // behind a probe, because DSH's CLI exits *silently* on a runtime it cannot run
  // on, which from here looks exactly like an agent that hung.
  const dshDeclaration = acpCommandFor(dshAdapter, {});
  check(dshDeclaration?.command === "sh", `DSH's server must start through a shell probe, got ${JSON.stringify(dshDeclaration)}`);
  const dshScript = dshDeclaration?.args?.at(-1) ?? "";
  check(
    dshScript.includes("--package=@deepseek-ai/dsh@0.2.0-rc.2"),
    "pinned to the DSH this plugin is built against, because that is whose store it resumes",
  );
  check(/exec npx [\s\S]*dsh acp$/.test(dshScript), `and boot DSH's own acp profile: ${dshScript.slice(-60)}`);
  // Its cold start is minutes, measured (4m39s for `npx` to fetch DSH on a cold
  // npm cache, then its own profile install), and it must not be judged by the
  // clock that catches a hung agent.
  check(
    dshDeclaration.initializeTimeoutMs >= 300000,
    `DSH's first start needs a long clock, got ${dshDeclaration.initializeTimeoutMs}`,
  );
  check(codexWays.includes("chat"), "codex keeps its own server");
  check(
    acpCommandFor(codexAdapter, {}).initializeTimeoutMs === undefined,
    "a thin npx wrapper must keep the core's default clock",
  );
  // An adapter with no server still has to say so, which is what keeps this from
  // becoming a menu of things that cannot work.
  check(acpCommandFor(opencodeAdapter, {}) === null, "an agent with no ACP server must yield no command");
  check(
    !openWaysFor(opencodeAdapter, { key: "opencode:/x" }).some((way) => way.id === "chat"),
    "and must not be offered a chat",
  );
  console.log(`  ways: ${codexWays.join(" · ")} · dsh: chat + terminal`);
}

/* ---- the probe wrapper, run by a real shell ------------------------- */
{
  // Two fake `node`s and a fake `npx`, because this is the one part of the
  // declaration that is a *program*: it has to refuse on a runtime DSH cannot
  // run on (silently exiting is what it does there) and boot exactly the pinned
  // command when the runtime is fine.
  const bin = await mkdtemp(join(tmpdir(), "dsh-session-hub-dshprobe-"));
  for (const [name, body] of [
    ["old/node", "#!/bin/sh\nexit 1\n"],
    ["old/npx", "#!/bin/sh\necho should-not-run\nexit 9\n"],
    // Answers the probe silently, and `node -v` like a real one would.
    ["new/node", "#!/bin/sh\nif [ \"$1\" = \"-v\" ]; then echo v25.0.0; fi\nexit 0\n"],
    ["new/npx", "#!/bin/sh\nprintf '%s ' \"$@\"\n"],
  ]) {
    const at = join(bin, name);
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, body, { mode: 0o755 });
  }
  const declaration = acpCommandFor(dshAdapter, {});
  const script = declaration.args.at(-1);

  const refuse = spawnSync("/bin/sh", ["-c", script], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(bin, "old")}:${process.env.PATH}` },
  });
  check(refuse.status === 127, `a runtime without import.meta.main must refuse loudly, got ${refuse.status}`);
  check(
    /needs a Node with import\.meta\.main/.test(String(refuse.stderr)),
    `and say why, got ${JSON.stringify(String(refuse.stderr).slice(0, 160))}`,
  );

  const boot = spawnSync("/bin/sh", ["-c", script], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(bin, "new")}:${process.env.PATH}` },
  });
  check(boot.status === 0, `a good runtime must boot it, got ${boot.status}`);
  check(
    boot.stdout.trim() === "-y --package=@deepseek-ai/dsh@0.2.0-rc.2 dsh acp",
    `and pass the pinned argv through untouched: ${JSON.stringify(boot.stdout.trim())}`,
  );
  console.log("  dsh probe: refuses loudly on an old Node, boots the pinned command otherwise");
}

/* ---- a DSH session is driven over its own server -------------------- */
{
  // Over the fake server (the override above), but through the real op: this is
  // the path a session on another machine takes, end to end. The fake is put into
  // DSH's own shape here — `session/resume`, no `session/load` — because that is
  // what the real server declares, and it is the difference between opening and
  // "Method not found".
  const restore = process.env.DSH_SESSION_HUB_ACP;
  process.env.DSH_SESSION_HUB_ACP = JSON.stringify([process.execPath, join(HERE, "fake-acp.mjs"), "--resume-only"]);
  const dshCard = list.sessions.find((session) => session.agent === "dsh");
  const dsh = await call({ op: "chat", action: "open", key: dshCard.key });
  check(dsh.ok === true, `a DSH session must open a conversation: ${JSON.stringify(dsh).slice(0, 300)}`);
  check(dsh.acpSessionId === dshCard.sessionId, "resuming by the DSH session id, which is what the server lists");
  const turn = await call({ op: "chat", action: "prompt", key: dshCard.key, text: "hello there" });
  check(turn.ok === true && turn.stopReason === "end_turn", `and it must answer a turn: ${JSON.stringify(turn).slice(0, 200)}`);
  const closed = await call({ op: "chat", action: "stop", key: dshCard.key });
  check(closed.ok === true && closed.stopped === true, "and close it again");
  process.env.DSH_SESSION_HUB_ACP = restore;
  console.log(`  dsh: resumed over session/resume, answered, closed`);

  // A reload replaces `ops/chat.js` and takes its map of live conversations with
  // it, so the generation on its way out has to stop the agents it started —
  // otherwise every save leaks one agent per open conversation.
  const reopened = await call({ op: "chat", action: "open", key: dshCard.key });
  check(reopened.ok === true, "reopen it for the reload check");
  const before = await call({ op: "chat", action: "read" });
  check((before.chats ?? []).length === 1, "the conversation is listed while it is open");
  check(stopAllChats() === 1, "a reload must stop every live conversation");
  const after = await call({ op: "chat", action: "read" });
  check((after.chats ?? []).length === 0, "and leave none of them behind");
  check(stopAllChats() === 0, "stopping again is not an error");
  console.log("  reload: live conversations are stopped, not leaked");
}

/* ---- choosing a way, rather than falling through -------------------- */
{
  // `chat` is its own op, not an openPlan step — asking `open` for it must be
  // refused, and the refusal must list what there actually is.
  const refused = await call({ op: "open", key: codex.key, via: "chat" });
  check(refused.ok === false, "a way that is not an openPlan step must be refused");
  check(/via chat/.test(String(refused.error)), `and name it: ${refused.error}`);
  check(Array.isArray(refused.ways) && refused.ways.length > 0, "and report the ways that do exist");
  console.log(`  via: an impossible way is refused, with the real ones listed`);
}

/* ---- the two refusals ----------------------------------------------- */
// Counted from here: everything above this line was allowed to open a
// conversation, and everything below it must be refused before one is created.
const createdBeforeRefusals = created.length;
const unknown = await call({ op: "chat", action: "open", key: "no-such-session" });
check(unknown.ok === false && /unknown session/.test(unknown.error), `an unknown key must be refused: ${unknown.error}`);

// An agent that declares no server is still refused by name, not by falling over
// somewhere further in. Only reachable when the corpus has such an adapter.
const serverless = list.sessions.find(
  (session) => session.subagent !== true && !(session.ways ?? []).some((way) => way.id === "chat"),
);
if (serverless !== undefined) {
  const noServer = await call({ op: "chat", action: "open", key: serverless.key });
  check(noServer.ok === false, `an agent with no ACP server must be refused: ${serverless.agent}`);
  check(/no ACP server/.test(String(noServer.error)), `and say why: ${noServer.error}`);
  console.log(`  refusal: ${serverless.agent} without a server → ${noServer.error}`);
}

// A delegated subagent session is not a conversation at all, so it is refused
// before anything is started — and it is not offered the way in the first place.
const delegated = list.sessions.find((session) => session.subagent === true);
if (delegated !== undefined) {
  check(
    !(delegated.ways ?? []).some((way) => way.id === "chat"),
    `a session delegated from another must not offer a chat: ${delegated.agent}`,
  );
  const refusedSubagent = await call({ op: "chat", action: "open", key: delegated.key });
  check(refusedSubagent.ok === false, "and opening one must be refused");
  check(/delegated/.test(String(refusedSubagent.error)), `with the reason: ${refusedSubagent.error}`);
  console.log(`  refusal: a delegated session → ${refusedSubagent.error}`);
}
check(created.length === createdBeforeRefusals, "a refused open must not create a session");

/* ---- reading a conversation back ------------------------------------- */
// The menu bar window renders this fold, and what it shows must be what the
// panel shows — both come from the same view session, and this is the function
// that decides what "showing" means.
const folded = chatTranscript({
  events: [
    { type: "turn/start", data: {} },
    { type: "user/message", data: { content: [{ type: "text", text: "接着写" }] } },
    { type: "assistant/message", data: { message: { content: [{ type: "reasoning", text: "思考中" }] } } },
    { type: "assistant/message", data: { message: { content: [{ type: "text", text: "好" }] } } },
    { type: "tool/call", data: { name: "bash" } },
    { type: "tool/result", data: { error: { name: "bash" } } },
  ],
});
check(folded.length === 4, `a transcript folds to one line per event worth showing: ${JSON.stringify(folded)}`);
check(folded[0]?.role === "user" && folded[0]?.text === "接着写", "the person's turn comes first");
check(folded[1]?.text === "好", `reasoning is not shown in a menu bar window: ${JSON.stringify(folded[1])}`);
check(folded[2]?.role === "tool" && folded[2]?.text === "bash", "a tool call is one line");
check(folded[3]?.text === "✗ bash", "and a failed tool says so");
check(chatTranscript({ events: [] }).length === 0, "an empty conversation is empty, not a throw");
check(chatTranscript(undefined).length === 0, "and so is a missing one");

const readOpened = await call({ op: "chat", action: "open", key: codex.key });
check(readOpened.ok === true, `a conversation must open for the read check: ${readOpened.error}`);
await call({ op: "chat", action: "prompt", key: codex.key, text: "读一下" });
const read = await call({ op: "chat", action: "read", key: codex.key });
check(read.ok === true, "read must answer ok");
check(read.chats.length === 1, `and report exactly the open conversation: ${read.chats.length}`);
check(read.chats[0].key === codex.key, "named by the session key the menu bar knows");
check(read.chats[0].sessionId === readOpened.sessionId, "with the DSH session it renders in");
check(read.chats[0].cwd === codex.cwd, "and the working directory the window can copy");
check(
  read.chats[0].messages.some((line) => line.text === "读一下"),
  `including the turn that was just sent: ${JSON.stringify(read.chats[0].messages)}`,
);
check(read.chats[0].busy === false, "and not claiming to be busy once the turn is done");
const readAll = await call({ op: "chat", action: "read" });
check(readAll.chats.some((chat) => chat.key === codex.key), "a read with no key reports every open conversation");
const readClosed = await call({ op: "chat", action: "read", key: "claude:/not/open" });
check(readClosed.chats.length === 0, "and an unopened key is simply absent, not an error");
await call({ op: "chat", action: "stop", key: codex.key });
console.log("  read: the conversation folds back out of its own view session");

console.log("");
if (problems.length > 0) {
  console.error(`chat op test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`chat op test: all ${checks} assertions passed`);
