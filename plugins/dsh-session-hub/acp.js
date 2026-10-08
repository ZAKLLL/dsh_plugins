/**
 * ACP client core — drive an agent that speaks the Agent Client Protocol.
 *
 * This is the third transport. `store.js` answers "where do the bytes live" and
 * `openPlan` hands a session to the agent's own tool; this one *is* the agent's
 * partner, holding a conversation over its stdio.
 *
 * ## Where the wire details come from
 *
 * Not from memory. Method names are taken verbatim from the protocol's own
 * machine-readable `schema/v1/meta.json`, and every request body below was read
 * off `schema/v1/schema.json`:
 *
 *   InitializeRequest    protocolVersion*, clientCapabilities, clientInfo
 *   NewSessionRequest    cwd*, mcpServers*
 *   LoadSessionRequest   sessionId*, cwd*, mcpServers*
 *   PromptRequest        sessionId*, prompt*
 *   SessionNotification  sessionId*, update*      (the `session/update` params)
 *
 * **Version 1, deliberately.** v2 renames `authenticate` to `auth/login` and
 * replaces `session/load` with `session/resume`; the published capability matrix
 * still reports the v1 capability name `loadSession` for today's adapters, so v1
 * is what they actually speak.
 *
 * ## What is injected, and why
 *
 * `spawnChild` and `askPermission` are parameters rather than imports. The Host
 * owns "start a process" and "ask the person" — DSH exposes both (`subprocess`,
 * `approval`) — and a test can supply a fake without a network or a real agent.
 * Nothing in here reaches for a global.
 *
 * @module dsh-session-hub/acp
 */

import { spawn as nodeSpawn } from "node:child_process";

/** Client → agent methods, verbatim from schema/v1/meta.json. */
export const AGENT_METHOD = {
  initialize: "initialize",
  authenticate: "authenticate",
  newSession: "session/new",
  loadSession: "session/load",
  setMode: "session/set_mode",
  setConfigOption: "session/set_config_option",
  prompt: "session/prompt",
  cancel: "session/cancel",
  list: "session/list",
  resume: "session/resume",
  close: "session/close",
};

/** Agent → client methods, verbatim from schema/v1/meta.json. */
export const CLIENT_METHOD = {
  update: "session/update",
  requestPermission: "session/request_permission",
  readTextFile: "fs/read_text_file",
  writeTextFile: "fs/write_text_file",
};

/** The protocol version this client speaks — v1, see the note above. */
export const PROTOCOL_VERSION = 1;

/** The default launcher, when the Host does not supply one. */
function defaultSpawn({ command, args, cwd, env }) {
  return nodeSpawn(command, args, {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/**
 * Start an ACP server and return a handle to talk to it.
 *
 * @param {object} options
 * @param {string} options.command Executable to run (e.g. `npx`).
 * @param {string[]} [options.args] Its arguments.
 * @param {string} [options.cwd] Working directory — the agent's workspace.
 * @param {object} [options.env]
 * @param {(spec: object) => object} [options.spawnChild] The Host's process
 *   launcher. Defaults to plain child_process, which is what tests use.
 * @param {(request: object) => Promise<object>} [options.askPermission] Answers
 *   `session/request_permission`. Without one every request is **cancelled** —
 *   never silently allowed, because a permission prompt is a person's decision
 *   and a client that guesses has removed the only thing standing there.
 * @param {(error: Error) => void} [options.onError] Where a failure *while
 *   reading the agent* is reported. Every one of those call sites is a socket
 *   handler, where an exception is an uncaught one and DSH treats that as fatal,
 *   so nothing there is ever allowed to throw; without this they go to
 *   `console.warn`.
 */
export function connectAcp(options) {
  const {
    command,
    args = [],
    cwd,
    env,
    spawnChild = defaultSpawn,
    askPermission,
    // A request that never answers must not hang its caller forever. Measured
    // against a real server: `session/load` on an unauthenticated agent simply
    // never replied — no result, no error. Waiting on that is what a person sees
    // as a frozen panel.
    timeoutMs = 30000,
    // `initialize` is the cold start, and a cold start is not a hung agent: the
    // command may have to download itself (`npx`) and install its own profile
    // before it can say a word. DSH's own server does exactly that on a machine
    // that has never run it, and judging that by the handshake clock made the
    // first click fail and the second one work, which reads as a bug. Everything
    // *after* initialize is a live agent, and keeps the strict deadline.
    initializeTimeoutMs = 180000,
    // A *turn*, though, is not a handshake. The agent may work for minutes, and
    // it spends part of that time waiting for the person: a permission prompt is
    // answered here, by hand. Judging that against the handshake deadline is how
    // a conversation dies while somebody is still reading the question — found by
    // watching the permission panel, whose five-minute wait outlives the 30s the
    // handshake allows. So a prompt gets its own, deliberately generous, deadline,
    // and its other exits (the agent exits, or the person stops) are what ends it
    // early.
    promptTimeoutMs = 30 * 60 * 1000,
  } = options;

  const child = spawnChild({ command, args, cwd, env });
  const pending = new Map();
  const listeners = { update: [], stderr: [], exit: [] };
  let nextId = 1;
  let buffer = "";
  let closed = false;

  /**
   * Report something that went wrong *while reading the agent*, never by throwing.
   *
   * Every call site is inside a socket handler, where a throw is fatal to the
   * whole Host rather than to one conversation.
   */
  const noteFailure = (error) => {
    const reason = String(error?.stack ?? error?.message ?? error);
    if (typeof options.onError === "function") options.onError(error);
    else console.warn(`session-hub: ACP reader failed: ${reason}`);
  };

  const write = (message) => {
    if (closed) return;
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch {
      /* The child is gone; the exit handler is already reporting that. */
    }
  };

  const request = (method, params, deadlineMs = timeoutMs) =>
    new Promise((resolve, reject) => {
      // A request against a session that is already over must fail now: writing
      // into a dead pipe and waiting for a reply nobody will send is the hang
      // this core exists to avoid.
      if (closed) {
        reject(new Error(`the ACP session is closed (${method})`));
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        // Drop it rather than leave it pending: a late result must not resolve a
        // request the caller has already given up on.
        pending.delete(id);
        reject(new Error(`${method} did not answer within ${deadlineMs}ms`));
      }, deadlineMs);
      timer.unref?.();
      pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      write({ jsonrpc: "2.0", id, method, params });
    });

  const notify = (method, params) => write({ jsonrpc: "2.0", method, params });

  const settle = (id, outcome) => {
    const entry = pending.get(id);
    if (entry === undefined) return;
    pending.delete(id);
    if (outcome.error !== undefined && outcome.error !== null) {
      // Agents put the actionable half of a failure in `data.details` (a state
      // name, a refused path, a driver stack). "Internal error" on its own is a
      // dead end, and this is the message a person will read in the panel:
      // DSH says `session "…" is already owned by an active write handle` there,
      // which is the whole explanation of why a chat could not open.
      const details = outcome.error.data?.details;
      const error = new Error(
        `${outcome.error.message ?? `${entry.method} failed`}${typeof details === "string" && details !== "" ? ` — ${details}` : ""}`,
      );
      error.code = outcome.error.code;
      error.data = outcome.error.data;
      entry.reject(error);
    } else {
      entry.resolve(outcome.result);
    }
  };

  /**
   * A request from the agent that needs an answer.
   *
   * These must always be answered — a JSON-RPC request with no reply leaves the
   * agent waiting forever, which reads to the person as a hang.
   */
  const onAgentRequest = async (message) => {
    if (message.method === CLIENT_METHOD.requestPermission) {
      let outcome = { outcome: { outcome: "cancelled" } };
      try {
        if (askPermission !== undefined) outcome = await askPermission(message.params);
      } catch {
        /* An answerer that throws is a refusal, not an approval. */
      }
      write({ jsonrpc: "2.0", id: message.id, result: outcome });
      return;
    }
    // Anything else is answered "not supported" rather than left hanging, so the
    // agent can fall back to its own tools instead of waiting on us.
    write({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32601, message: `the client does not implement ${message.method}` },
    });
  };

  const handleLine = (line) => {
    const text = line.trim();
    if (text === "") return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      // ACP is newline-delimited JSON; a malformed line is noise, not a reason to
      // tear the conversation down.
      return;
    }
    if (message.method !== undefined) {
      if (message.id === undefined) {
        if (message.method === CLIENT_METHOD.update) {
          for (const listener of listeners.update) {
            try {
              listener(message.params);
            } catch (error) {
              // This is the last line of defence, and it is load-bearing.
              //
              // `handleLine` runs inside a socket `data` handler, so anything that
              // throws here is an *uncaught* exception — and DSH treats one of
              // those as fatal, taking every other conversation down with it. A
              // view that refused one malformed notification did exactly that
              // once. An agent must not be able to kill the Host by sending a
              // notification we render badly; it gets reported instead.
              noteFailure(error);
            }
          }
        }
        return;
      }
      Promise.resolve()
        .then(() => onAgentRequest(message))
        .catch(noteFailure);
      return;
    }
    if (message.id !== undefined) settle(message.id, message);
  };

  child.stdout.setEncoding?.("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at = buffer.indexOf("\n");
    while (at >= 0) {
      handleLine(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      at = buffer.indexOf("\n");
    }
  });
  child.stderr?.setEncoding?.("utf8");
  // The first thing a server says, kept small and unparsed. When a launch fails,
  // the reason is in there and nowhere else — `zsh: command not found: dsh` on a
  // machine that has no DSH, or the npm error of a download that did not happen.
  // Reporting only "exited (127)" leaves a person with nothing to act on; the
  // first line is exactly what they would have seen in a terminal.
  let stderrHead = "";
  child.stderr?.on("data", (chunk) => {
    const text = String(chunk);
    if (stderrHead.length < 400) stderrHead += text;
    // Same rule as the update listeners: this timeline is a socket handler, and
    // an agent printing something we render badly must not be fatal.
    for (const listener of listeners.stderr) {
      try {
        listener(text);
      } catch (error) {
        noteFailure(error);
      }
    }
  });

  /** `agentCapabilities` from the handshake, once there has been one. */
  let capabilities = {};

  const onExit = (code, signal) => {
    closed = true;
    const firstLine = stderrHead.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";
    const why = firstLine === "" ? `${signal ?? code}` : `${signal ?? code} — ${firstLine.slice(0, 200)}`;
    // Every in-flight request dies with the process. Leaving them pending would
    // hang the caller on an agent that is no longer there.
    for (const [, entry] of pending) entry.reject(new Error(`the agent exited (${why}) during ${entry.method}`));
    pending.clear();
    for (const listener of listeners.exit) {
      try {
        listener({ code, signal });
      } catch (error) {
        noteFailure(error);
      }
    }
  };
  child.on("exit", onExit);
  child.on("error", (error) => onExit(null, error.message));

  /**
   * The handshake, sent once and remembered.
   *
   * ACP puts `initialize` before everything else, and the answer is where the
   * agent says what it can do — `loadSession` or `session/resume`, and which of
   * them exists decides how an existing session is continued. Asking twice would
   * be a protocol violation; never asking (which this client used to do) works
   * only against agents that happen to tolerate it.
   */
  let handshake = null;
  const ensureInitialized = () => {
    if (handshake === null) {
      handshake = handle.initialize().catch((error) => {
        // A failed handshake is not remembered: a retry should ask again rather
        // than hand back the same rejection forever.
        handshake = null;
        throw error;
      });
    }
    return handshake;
  };

  const handle = {
    child,
    ensureInitialized,
    /** What the agent said it can do, once the handshake has happened. */
    get capabilities() {
      return handshake === null ? null : capabilities;
    },
    /** Agent progress: `session/update` notifications, as they arrive. */
    onUpdate(listener) {
      listeners.update.push(listener);
      return () => {
        listeners.update = listeners.update.filter((one) => one !== listener);
      };
    },
    /** The agent's own stderr — its diagnostics, not ours. */
    onStderr(listener) {
      listeners.stderr.push(listener);
      return () => {
        listeners.stderr = listeners.stderr.filter((one) => one !== listener);
      };
    },
    onExit(listener) {
      listeners.exit.push(listener);
      return () => {
        listeners.exit = listeners.exit.filter((one) => one !== listener);
      };
    },

    /** The handshake. Everything else waits on this — and it may be a cold start. */
    async initialize(clientInfo = { name: "dsh-session-hub", version: "0.0.0" }) {
      const answer = await request(
        AGENT_METHOD.initialize,
        {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {},
          clientInfo,
        },
        initializeTimeoutMs,
      );
      capabilities = answer?.agentCapabilities ?? {};
      return answer;
    },
    authenticate(methodId) {
      return request(AGENT_METHOD.authenticate, { methodId });
    },
    newSession(sessionCwd, mcpServers = []) {
      return request(AGENT_METHOD.newSession, { cwd: sessionCwd, mcpServers });
    },
    /** Continue a session that already exists on the agent's side, replaying it. */
    loadSession(sessionId, sessionCwd, mcpServers = []) {
      return request(AGENT_METHOD.loadSession, { sessionId, cwd: sessionCwd, mcpServers });
    },
    /**
     * Continue an existing session *without* replaying it.
     *
     * The v1 successor to `session/load`, and not an alias: the answer has no
     * transcript in it, so the view stays empty until the agent speaks. DSH's own
     * server offers exactly this one — it declares `sessionCapabilities.resume`
     * and answers `session/load` with "Method not found".
     */
    resumeSession(sessionId, sessionCwd, mcpServers = []) {
      return request(AGENT_METHOD.resume, { sessionId, cwd: sessionCwd, mcpServers });
    },
    listSessions() {
      return request(AGENT_METHOD.list, {});
    },
    /**
     * Send one turn. Resolves when the agent has finished answering it — which
     * may be long after the handshake deadline, and may include time spent
     * waiting for the person to answer a permission prompt.
     */
    prompt(sessionId, text) {
      return request(AGENT_METHOD.prompt, { sessionId, prompt: [{ type: "text", text }] }, promptTimeoutMs);
    },
    /** A notification, not a request: cancelling does not answer the prompt. */
    cancel(sessionId) {
      notify(AGENT_METHOD.cancel, { sessionId });
    },
    stop() {
      closed = true;
      try {
        child.kill();
      } catch {
        /* Already gone. */
      }
    },
  };

  return handle;
}
