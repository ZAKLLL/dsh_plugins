/**
 * The `chat` op: hold a live ACP conversation as a DSH session.
 *
 * ## What this op is
 *
 * It opens a conversation with an agent's own ACP server and projects it into a
 * DSH session — so the conversation renders in DSH's chat, while the **record
 * stays with the agent**. This op writes no durable history of its own: the
 * history lives where it always did, and the session here is the view of it.
 *
 * ## Three decisions worth stating
 *
 * **The server runs next to the conversation.** On this machine it is a plain
 * child process; in a remote environment it is started over SSH, because that is
 * where the workspace, the agent's login and its own session store are. ACP is
 * newline-delimited JSON-RPC over stdio, so both cases are the same pipe with a
 * different launcher — see `acpRemoteCommand` in `ssh.js`.
 *
 * **The command can be overridden.** `DSH_SESSION_HUB_ACP` takes a JSON argv
 * array and wins over the adapter's declaration. That is not only a test seam: a
 * person who installed the server themselves, or who wants a pinned local build
 * instead of `npx` fetching one, needs exactly this.
 *
 * **Permissions are asked here, not in DSH's approval service.** DSH routes an
 * approval by *agent scope* (`dsh-client-ui-approval` reads `ctx.sessions.scopeOf`),
 * and an ACP conversation is a view session with no DSH agent behind it — routing
 * one there fails closed with `unavailable` and the person is never asked. So the
 * question is queued on this op's own surface and answered by the panel. An
 * unanswered request is cancelled, never allowed.
 *
 * @module dsh-session-hub/ops/chat
 */

import { connectAcp } from "../acp.js";
import { openAcpChat } from "../chat.js";
import { sshAcpSpawner } from "../ssh.js";
import { defineOp } from "./op.js";

/** Live conversations by session key, so a follow-up turn finds the same agent. */
const chats = new Map();

/**
 * Decisions waiting for a person, by id.
 *
 * An agent that asks for permission is *blocked* until this is answered, so the
 * queue is the thing that turns a hang into a question. The entry holds the
 * resolver: whoever answers — the panel, a stop, or the deadline — settles the
 * same promise exactly once.
 */
const permissions = new Map();
let nextPermissionId = 1;

/**
 * How long an unanswered permission waits before it becomes a refusal.
 *
 * There is no correct number: too short and a person loses a turn they were
 * reading, too long and an abandoned panel holds an agent forever. Five minutes
 * is long enough to read a command and decide, and short enough that walking
 * away does not leave a process blocked on a question nobody will answer.
 */
const PERMISSION_TTL_MS = 5 * 60 * 1000;

/** The ACP reply for one chosen option; an id we did not offer is not an approval. */
function permissionReply(optionId, options) {
  const option = options.find((one) => one.optionId === optionId);
  if (option === undefined) return { outcome: { outcome: "cancelled" } };
  return { outcome: { outcome: "selected", optionId: option.optionId } };
}

/**
 * One queued decision, as every reader needs it.
 *
 * The menu bar and the panel must offer the *same* options, and the options are
 * the agent's own — neither surface may invent an "allow". So the projection
 * lives here rather than being written twice.
 */
function permissionView(entry) {
  return {
    id: entry.id,
    at: entry.at,
    expiresAt: entry.expiresAt,
    toolCall: entry.toolCall,
    options: entry.options,
  };
}

/** The text of a DSH content-block list, ignoring anything not meant to be read. */
function textOfContent(content) {
  const list = Array.isArray(content) ? content : content === undefined ? [] : [content];
  return list
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("");
}

/**
 * Fold a live view session's event log into the few lines a menu bar can show.
 *
 * The conversation's record lives in the agent; the DSH session is a *view* of
 * it, and this reads that view's own log — so the menu bar shows what the panel
 * shows without a second copy that could drift. DSH's own event shapes are the
 * input here (`user/message`, `assistant/message`, `tool/call`), which is why
 * this is a fold and not a format.
 *
 * Reasoning is deliberately dropped: the panel folds it away by default, and a
 * menu-bar window is the wrong place to expand it. Tool calls are kept as one
 * line each, because "what is it doing right now" is most of the question.
 *
 * Accepts either a real `Session` (`log`) or the test double (`events`).
 *
 * @param {object} session
 * @param {number} [limit] How many trailing lines to keep.
 * @returns {Array<{role: "user"|"assistant"|"tool", text: string}>}
 */
export function chatTranscript(session, limit = 10) {
  const events = Array.isArray(session?.log) ? session.log : Array.isArray(session?.events) ? session.events : [];
  const lines = [];
  for (const event of events) {
    const data = event?.data ?? {};
    if (event?.type === "user/message") {
      const text = textOfContent(data.content);
      if (text !== "") lines.push({ role: "user", text });
      continue;
    }
    if (event?.type === "assistant/message") {
      const text = textOfContent(data.message?.content);
      if (text === "") continue;
      const previous = lines[lines.length - 1];
      // The view publishes one event per block, so one answer can arrive as
      // several. Joining them keeps the window from breaking a paragraph in two.
      if (previous?.role === "assistant") previous.text += text;
      else lines.push({ role: "assistant", text });
      continue;
    }
    if (event?.type === "tool/call") {
      lines.push({ role: "tool", text: String(data.name ?? "tool") });
      continue;
    }
    if (event?.type === "tool/result" && data.error !== undefined) {
      lines.push({ role: "tool", text: `✗ ${String(data.error?.name ?? "tool")}` });
    }
  }
  const count = Number.isFinite(limit) && limit > 0 ? Math.round(limit) : lines.length;
  return lines.slice(-count);
}

/** Settle every waiting decision for one conversation — a stop is not an answer, it is a refusal. */
function cancelPermissionsFor(key) {
  for (const entry of [...permissions.values()]) {
    if (entry.key === key) entry.settle({ outcome: { outcome: "cancelled" } });
  }
}

/**
 * Queue one permission request and hand back the promise the agent waits on.
 *
 * Only what the panel needs to render a decision is kept: the tool call, and the
 * options the agent itself offered. The panel does not invent an "allow": it can
 * only return an option id that arrived in this request.
 */
function askPermissionFor(key) {
  return (params) =>
    new Promise((resolve) => {
      const id = `perm-${nextPermissionId++}`;
      const options = Array.isArray(params?.options)
        ? params.options.filter((option) => typeof option?.optionId === "string")
        : [];
      let timer = null;
      const settle = (outcome) => {
        if (!permissions.has(id)) return;
        permissions.delete(id);
        if (timer !== null) clearTimeout(timer);
        resolve(outcome);
      };
      timer = setTimeout(() => settle({ outcome: { outcome: "cancelled" } }), PERMISSION_TTL_MS);
      timer.unref?.();
      permissions.set(id, {
        id,
        key,
        at: Date.now(),
        expiresAt: Date.now() + PERMISSION_TTL_MS,
        toolCall: {
          toolCallId: typeof params?.toolCall?.toolCallId === "string" ? params.toolCall.toolCallId : null,
          title: typeof params?.toolCall?.title === "string" ? params.toolCall.title : null,
          kind: typeof params?.toolCall?.kind === "string" ? params.toolCall.kind : null,
          rawInput: params?.toolCall?.rawInput ?? null,
        },
        options,
        settle,
      });
    });
}

/**
 * Where this conversation's agent will run.
 *
 * Local unless the panel is pointed at a reachable remote environment: a broken
 * one is already refused before this is reached, because a conversation on an
 * unreachable machine would fail as a confusing "the agent exited".
 *
 * @returns {{kind: "local"}|{kind: "remote", alias: string, label: string|null}}
 */
function acpTarget(host) {
  const state = host.environmentState;
  if (state.activeId === host.LOCAL_ENVIRONMENT.id) return { kind: "local" };
  const environment = host.findEnvironment(state.list, state.activeId);
  if (environment === null || environment.kind !== "remote") return { kind: "local" };
  return { kind: "remote", alias: environment.alias, label: environment.label ?? environment.alias };
}

/**
 * The command that starts an agent's ACP server.
 *
 * @returns {{command: string, args: string[], source: string}|null} Null when the
 *   agent has no ACP server, which is a fact about the agent, not an error.
 */
export function acpCommandFor(adapter, env = process.env) {
  // **Whether** an agent has a server is the adapter's declaration, and an
  // override must not be able to invent one: opencode has no ACP server, and a
  // command from the environment must not silently make the panel offer a chat
  // that cannot work. The override only changes *how* the declared server starts.
  if (adapter?.acp === undefined || adapter.acp === null) return null;

  const declared = {
    command: adapter.acp.command,
    args: [...adapter.acp.args],
    // How long this server may take to answer `initialize` on a cold machine —
    // the declaration's own weight, not one shared number. An `npx` wrapper is up
    // in seconds; DSH's own profile install is minutes (measured here: 4m39s for
    // `npx` to fetch it on a cold npm cache). Undefined means the core's default.
    initializeTimeoutMs: adapter.acp.coldStartMs,
    source: "adapter declaration",
  };

  const override = env?.DSH_SESSION_HUB_ACP;
  if (typeof override === "string" && override.trim() !== "") {
    try {
      const parsed = JSON.parse(override);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((part) => typeof part === "string")) {
        // The override replaces *what* runs; how heavy the launch is stays the
        // declaration's business, so the clock does not change with it.
        return { ...declared, command: parsed[0], args: parsed.slice(1), source: "DSH_SESSION_HUB_ACP" };
      }
    } catch {
      /* A malformed override falls back to the declaration rather than throwing
         in the middle of a click. */
    }
  }
  return declared;
}

/**
 * The ways this session can be opened, derived from declarations — never a list.
 *
 * The card is required: `openPlan` builds a deep link out of the session's own
 * id, so calling it without one throws.
 */
export function openWaysFor(adapter, card) {
  const ways = [];
  const acp = acpCommandFor(adapter);
  // A subagent session is not a conversation: it is one delegation inside its
  // parent's record, and none of the servers will resume it (DSH refuses one by
  // name — `session is not resumable`). Offering the way and then failing is the
  // menu this plugin promised not to build.
  if (acp !== null && card?.subagent !== true) ways.push({ id: "chat", label: "chat", source: acp.source });
  // The same default the Host applies: an adapter with no plan can still be
  // opened in a terminal, so that way exists for every agent.
  for (const step of adapter?.openPlan?.(card) ?? [{ kind: "terminal" }]) {
    if (step.kind === "app") ways.push({ id: "app", label: step.label ?? "app" });
    if (step.kind === "terminal") ways.push({ id: "terminal", label: "terminal" });
  }
  return ways;
}

/**
 * Stop every live conversation.
 *
 * A reload replaces this module, and the `chats` map goes with it: whatever
 * generation started those agent processes is gone, and nothing else knows they
 * exist. Without this, every save leaks one agent per open conversation.
 *
 * @returns {number} How many conversations were stopped.
 */
export function stopAllChats() {
  let stopped = 0;
  for (const [key, live] of chats) {
    // A decision this conversation was waiting on is over with it.
    cancelPermissionsFor(key);
    try {
      live.chat.stop();
      stopped += 1;
    } catch {
      /* Already gone. */
    }
    chats.delete(key);
  }
  return stopped;
}

export const chatOps = [
  defineOp({
    name: "chat",
    store: false,
    async handle(payload, ctx, host) {
      const action = typeof payload?.action === "string" ? payload.action : "open";
      const key = typeof payload?.key === "string" ? payload.key : "";

      // What the menu bar window renders: the open conversations, folded from
      // their own view logs, plus whatever they are waiting on. A read is a read
      // — it opens nothing and starts no agent, so a window can poll it.
      if (action === "read") {
        const keys = key === "" ? [...chats.keys()] : [key];
        const open = [];
        for (const one of keys) {
          const live = chats.get(one);
          if (live === undefined) continue;
          const card = host.findCard(one);
          open.push({
            key: one,
            // The card may be gone (the session was deleted) while the agent is
            // still running; the conversation is still readable either way.
            title: card?.title ?? null,
            agent: live.agent,
            agentLabel: card?.agentLabel ?? live.agent,
            environment: live.environment,
            sessionId: live.sessionId,
            // The window offers the same two copy actions the panel does, and
            // they come from the same card.
            cwd: card?.cwd ?? null,
            resumeCommand: card?.resumeCommand ?? null,
            busy: live.busy === true,
            messages: chatTranscript(live.chat.session, 12),
            pending: [...permissions.values()].filter((entry) => entry.key === one).map(permissionView),
          });
        }
        return { ok: true, chats: open };
      }

      if (action === "stop") {
        const live = chats.get(key);
        // A decision this conversation was waiting on is over with it. Leaving it
        // queued would let an answer arrive for an agent that is already gone.
        cancelPermissionsFor(key);
        if (live === undefined) return { ok: true, stopped: false };
        live.chat.stop();
        chats.delete(key);
        return { ok: true, stopped: true };
      }

      const card = host.findCard(key);
      if (card === null) return { ok: false, error: "unknown session key" };

      const adapter = host.adapterOf(card.agent);
      const command = acpCommandFor(adapter);
      if (command === null) {
        return { ok: false, error: `${card.agentLabel} has no ACP server this panel can start` };
      }

      const sessions = typeof ctx?.get === "function" ? ctx.get("sessions") : undefined;
      if (sessions === undefined || typeof sessions.create !== "function") {
        return { ok: false, error: "this Host has no session store to render the conversation in" };
      }

      if (card.subagent === true) {
        return { ok: false, error: `${card.agentLabel} delegated this session from another one, so there is nothing to resume` };
      }

      const live = chats.get(key);

      if (action === "prompt") {
        if (live === undefined) return { ok: false, error: "this conversation is not open" };
        const text = typeof payload?.text === "string" ? payload.text : "";
        if (text.trim() === "") return { ok: false, error: "nothing to send" };
        // Published so the menu bar can say "正在回答…" while the turn runs: the
        // op is awaited the whole time, and a silent window looks broken.
        live.busy = true;
        try {
          const result = await live.chat.prompt(text);
          return { ok: true, sessionId: live.sessionId, stopReason: result?.stopReason ?? null };
        } finally {
          live.busy = false;
        }
      }

      // A second open on the same row replaces the first: two agents writing into
      // one conversation would interleave two histories.
      if (live !== undefined) {
        cancelPermissionsFor(key);
        live.chat.stop();
        chats.delete(key);
      }

      /** A failure that is about this conversation, and must not be fatal. */
      const reportChatProblem = (key, error) => {
        console.warn(
          `session-hub: could not render an ACP update for ${key}: ${String(error?.message ?? error)}`,
        );
      };

      const target = acpTarget(host);
      const cwd = card.cwd ?? host.home();
      const acp = connectAcp({
        command: command.command,
        args: command.args,
        // A cold start may be minutes (see the declaration), and it must not be
        // judged by the clock that catches a hung agent.
        ...(command.initializeTimeoutMs === undefined ? {} : { initializeTimeoutMs: command.initializeTimeoutMs }),
        cwd,
        // The workspace, the agent's login and its own records are all on the
        // other machine, so the server is started there and only its stdio
        // crosses the wire.
        ...(target.kind === "remote" ? { spawnChild: sshAcpSpawner(target.alias) } : {}),
        // A permission request from the agent becomes a question in the panel.
        // Nothing else can answer it: DSH's approval service routes by agent
        // scope, and this conversation has no DSH agent behind it.
        askPermission: askPermissionFor(key),
        // Reading the agent runs inside socket handlers, where a throw is an
        // uncaught exception and DSH treats that as fatal — one malformed
        // notification killed the whole Host once. So a failure there is logged
        // against this conversation and the conversation carries on.
        onError: (error) => reportChatProblem(key, error),
      });
      const chat = await openAcpChat({
        sessions,
        acp,
        cwd,
        sessionId: card.sessionId,
        provider: card.agent,
        model: card.model ?? undefined,
        preset: card.agent,
        onError: (error) => reportChatProblem(key, error),
      });

      const sessionId = chat.session?.id ?? null;
      chats.set(key, { chat, sessionId, agent: card.agent, key, environment: target.kind === "remote" ? target.label : null });
      return {
        ok: true,
        // The DSH session the conversation renders in — the client navigates here.
        sessionId,
        // The id the agent knows it by: the same one when continued, a new one otherwise.
        acpSessionId: chat.acpSessionId,
        agent: card.agent,
        agentLabel: card.agentLabel,
        // Which machine the agent actually runs on — the dock says so, because a
        // conversation about `/home/zakl` on a Mac is a surprising thing to see.
        environment: target.kind === "remote" ? target.label : null,
        command: [command.command, ...command.args].join(" "),
      };
    },
  }),
  defineOp({
    name: "chatPermission",
    store: false,
    /**
     * The queued permission requests, and the answers to them.
     *
     * A poll, not a push: the panel already asks the Host for live state on a
     * timer, and a decision that is a second late is a second of waiting, not a
     * wrong answer. `list` is scoped to one conversation so two open chats cannot
     * answer each other's questions.
     */
    async handle(payload) {
      const action = typeof payload?.action === "string" ? payload.action : "list";
      const key = typeof payload?.key === "string" ? payload.key : "";

      if (action === "answer") {
        const id = typeof payload?.id === "string" ? payload.id : "";
        const entry = permissions.get(id);
        // Already settled — by the deadline, by a stop, or by a second click.
        if (entry === undefined) return { ok: true, answered: false };
        if (entry.key !== key) return { ok: false, error: "that decision belongs to another conversation" };
        const optionId = typeof payload?.optionId === "string" ? payload.optionId : "";
        if (optionId === "") {
          entry.settle({ outcome: { outcome: "cancelled" } });
          return { ok: true, answered: true, outcome: "cancelled" };
        }
        const reply = permissionReply(optionId, entry.options);
        entry.settle(reply);
        return { ok: true, answered: true, outcome: reply.outcome.outcome };
      }

      const pending = [...permissions.values()]
        .filter((entry) => entry.key === key)
        .map(permissionView);
      return { ok: true, pending };
    },
  }),
];
