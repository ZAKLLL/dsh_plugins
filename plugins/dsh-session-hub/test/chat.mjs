/**
 * Chat glue test: a real protocol conversation driving a fake DSH session.
 *
 * The agent is the fake ACP server that `test/acp.mjs` uses, and the session is a
 * recorder with the same `append` the real `Session` has — so the whole path from
 * "open this conversation" to "a message lands in the view" runs without DSH and
 * without a network.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { connectAcp } from "../acp.js";
import { openAcpChat } from "../chat.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE = join(HERE, "fake-acp.mjs");

let checks = 0;
const problems = [];
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

/** A stand-in for DSH's session store. */
/**
 * A stand-in for DSH's session store.
 *
 * `taken` is the part that matters: DSH's workspace registry remembers ids
 * across restarts while the store's `session-<n>` counter restarts with the
 * Host, and DSH's real store refuses an id it already holds. Seeding a taken id
 * is what makes a collision fail here instead of in someone's window.
 */
function fakeSessions(taken = new Set()) {
  const created = [];
  return {
    created,
    create(id, options) {
      const minted = id ?? `session-${created.length + 1}`;
      if (taken.has(minted)) throw new Error(`session "${minted}" already exists`);
      const events = [];
      const session = {
        id: minted,
        header: { id: minted, ...(options?.meta ?? {}) },
        events,
        append(type, data, opts) {
          events.push({ type, data, opts });
          return { type, data };
        },
        ofType(type) {
          return events.filter((event) => event.type === type);
        },
      };
      created.push({ id, options, session });
      return session;
    },
  };
}

const agentFor = (sessionId, options = {}) =>
  connectAcp({
    command: process.execPath,
    args: [FAKE],
    cwd: HERE,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...options,
  });

/* ---- two conversations are two sessions ------------------------------- */
{
  const sessions = fakeSessions();
  const first = await openAcpChat({
    sessions,
    acp: agentFor(),
    cwd: "/tmp/selftest-workspace",
    provider: "codex-acp",
  });
  const second = await openAcpChat({
    sessions,
    acp: agentFor(),
    cwd: "/tmp/selftest-workspace",
    provider: "codex-acp",
  });
  check(sessions.created.length === 2, "two opens must be two sessions");
  check(first.session.id !== second.session.id, "and never the same id");
  // The hazard itself: `session-1` is what the store would have minted, and it is
  // an id a previous lifetime already handed out.
  const colliding = fakeSessions(new Set(["session-1"]));
  const survived = await openAcpChat({
    sessions: colliding,
    acp: agentFor(),
    cwd: "/tmp/selftest-workspace",
    provider: "codex-acp",
  });
  check(
    survived.session.id !== "session-1",
    `a conversation must not be born with an id the registry already knows, got ${JSON.stringify(survived.session.id)}`,
  );
  survived.stop();
  // The fake ACP servers are real child processes; Node will not exit while one
  // is alive, so a test that left them running would hang the suite instead of
  // failing it.
  first.stop();
  second.stop();
  console.log("  ids: two conversations never share one");
}

/* ---- continuing an existing conversation ---------------------------- */
{
  const sessions = fakeSessions();
  const acp = agentFor();
  const chat = await openAcpChat({
    sessions,
    acp,
    cwd: "/tmp/selftest-workspace",
    sessionId: "existing-session-1",
    provider: "codex-acp",
    model: "gpt-6-luna",
    preset: "codex",
  });

  const made = sessions.created[0];
  // The id has to be minted here, because DSH's registry remembers ids across
  // restarts while the store's own counter does not: an explicit id is the only
  // thing that keeps a new conversation from being born as an old, archived one.
  check(
    made.id !== undefined,
    "the view session's id must be minted by the caller: the store's `session-<n>` counter restarts with the Host, DSH's workspace registry does not, and a repeat id comes back already archived",
  );
  check(
    /^session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(made.session.id),
    `a view session needs a unique id, got ${JSON.stringify(made.session.id)}`,
  );
  check(sessions.created.length === 1, "opening a chat must create exactly one session");
  check(made.options?.meta?.cwd === "/tmp/selftest-workspace", "the session must record its workspace");
  // Without this a row shows an anonymous chat instead of saying which agent it is.
  check(made.options?.meta?.agentPreset === "codex", "and which agent it came from");
  check(chat.acpSessionId === "existing-session-1", "a resumed conversation keeps the native id");

  const result = await chat.prompt("hello");
  check(result.stopReason === "end_turn", `a turn must finish, got ${JSON.stringify(result)}`);

  const session = made.session;
  const users = session.ofType("user/message");
  check(users.length === 1, "the person's words must appear in the view");
  check(users[0].data.content?.[0]?.text === "hello", "and be what they actually said");

  // The fake streams two chunks; one message is the whole point of the buffering
  // in view.js.
  const answers = session.ofType("assistant/message");
  check(answers.length === 1, `streamed chunks must become one message, got ${answers.length}`);
  // The fake streams two chunks; the view must carry BOTH, joined — not just the
  // last one, which is the failure mode of appending per chunk.
  check(
    answers[0].data.message.content?.[0]?.text === "thinking…you said: hello",
    `the answer must be the joined chunks, got ${JSON.stringify(answers[0].data.message.content?.[0]?.text)}`,
  );
  check(answers[0].data.message.source?.provider === "codex-acp", "attributed to the agent that answered");

  check(session.ofType("turn/start").length === 1, "one turn must be opened");
  check(session.ofType("turn/end").length === 1, "and closed");
  console.log(`  resume: ${session.events.length} events in the view, one turn asked and answered`);

  chat.stop();
  chat.stop(); // idempotent: a second stop must not throw
  console.log("  stop: idempotent");
}

/* ---- an agent that offers only `session/resume` --------------------- */
// DSH's own server is this shape: it declares `sessionCapabilities.resume` and
// answers `session/load` with "Method not found". Which method is used is
// therefore a *capability* question, not a preference.
{
  const sessions = fakeSessions();
  const acp = agentFor(undefined, { args: [FAKE, "--resume-only"] });
  const chat = await openAcpChat({
    sessions,
    acp,
    cwd: "/tmp/selftest-workspace",
    sessionId: "existing-session-1",
    provider: "dsh",
    preset: "dsh",
  });
  check(chat.acpSessionId === "existing-session-1", "a resume keeps the native id, even with no transcript in the answer");
  check(sessions.created.length === 1, "and still creates exactly one view");
  await chat.prompt("hello");
  check(
    sessions.created[0].session.ofType("assistant/message").length === 1,
    "a resumed conversation must be able to answer the next turn",
  );
  console.log("  resume: an agent without session/load is continued by session/resume");
  chat.stop();
}

/* ---- an agent that cannot continue anything ------------------------- */
{
  const sessions = fakeSessions();
  const acp = agentFor(undefined, { args: [FAKE, "--no-continue"] });
  let threw = null;
  try {
    await openAcpChat({ sessions, acp, cwd: "/tmp/selftest-workspace", sessionId: "existing-1", provider: "mystery" });
  } catch (error) {
    threw = error;
  }
  check(threw !== null, "an agent that can continue nothing must refuse, not quietly start a new conversation");
  check(
    /neither session\/load nor session\/resume/.test(String(threw?.message)),
    `and name what is missing: ${threw?.message}`,
  );
  console.log(`  refusal: ${threw.message}`);
}

/* ---- starting a fresh conversation ---------------------------------- */
{
  const sessions = fakeSessions();
  const acp = agentFor();
  const chat = await openAcpChat({ sessions, acp, cwd: "/tmp/selftest-workspace", provider: "pi-acp" });

  check(chat.acpSessionId !== null, "a new conversation must learn its id from the agent");
  check(sessions.created[0].options?.meta?.agentPreset === undefined, "no preset when none was given");
  await chat.prompt("hello");
  check(sessions.created[0].session.ofType("assistant/message").length === 1, "and it must answer too");
  console.log(`  new: agent minted ${chat.acpSessionId}`);
  chat.stop();
}

/* ---- a conversation that never opens -------------------------------- */
{
  const sessions = fakeSessions();
  const errors = [];
  // Nonsense executable: the agent is gone before the handshake.
  const acp = connectAcp({ command: "/nonexistent/acp-server", args: [], cwd: HERE, timeoutMs: 800 });
  let threw = null;
  try {
    await openAcpChat({
      sessions,
      acp,
      cwd: "/tmp/selftest-workspace",
      sessionId: "existing-1",
      onError: (error) => errors.push(error),
    });
  } catch (error) {
    threw = error;
  }
  check(threw !== null, "an agent that cannot start must fail the open, not pretend to succeed");
  check(errors.length === 1, "and the caller's error hook must hear about it");
  console.log("  failure: opening reports, and does not leave a half-built chat");
}

console.log("");
if (problems.length > 0) {
  console.error(`chat test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`chat test: all ${checks} assertions passed`);
