/**
 * The `chat` op: opening, prompting and stopping an ACP conversation.
 *
 * The ACP server is faked (`test/fake-acp.mjs`) and so is the Host's session
 * store, so the whole op runs in-process with no network and no real agent. What
 * it pins is the op's contract: where the conversation renders, which id the
 * agent knows it by, and the two cases it must refuse.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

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
    check(
      !(session.ways.some((way) => way.id === "chat") && session.agent === "dsh"),
      "dsh has no ACP server, so it must not offer a chat",
    );
  }
  const codexWays = (codex.ways ?? []).map((way) => way.id);
  check(codexWays.includes("app"), `codex declares a deep link, so its ways must include it: ${codexWays}`);
  console.log(`  ways: ${codexWays.join(" · ")}`);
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

// `dsh` has no ACP server — that is a fact about the agent, and the message has
// to say so rather than failing somewhere further in.
const dshCard = list.sessions.find((session) => session.agent === "dsh");
if (dshCard !== undefined) {
  const noServer = await call({ op: "chat", action: "open", key: dshCard.key });
  check(noServer.ok === false, "an agent with no ACP server must be refused");
  check(/no ACP server/.test(String(noServer.error)), `and say why: ${noServer.error}`);
  console.log(`  refusal: agent without a server → ${noServer.error}`);
}
check(created.length === createdBeforeRefusals, "a refused open must not create a session");

console.log("");
if (problems.length > 0) {
  console.error(`chat op test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`chat op test: all ${checks} assertions passed`);
