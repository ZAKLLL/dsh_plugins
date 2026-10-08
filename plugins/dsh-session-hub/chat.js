/**
 * Open a DSH conversation as a live view over an ACP agent.
 *
 * This is the glue the entry point needs, and it is deliberately thin: it
 * creates a session, pipes the agent's updates into a view, and forwards the
 * person's turns. The two hard parts live next door and are tested on their own
 * — `acp.js` speaks the protocol, `view.js` knows DSH's event shapes.
 *
 * ## The seam, again
 *
 * `sessions` and the ACP handle are **parameters**. The Host passes the real
 * ones; a test passes a fake session store and the fake ACP server. That is what
 * keeps "who owns the conversation" an honest question: this module never writes
 * a durable record, because the agent is the record and this is the view of it.
 *
 * @module dsh-session-hub/chat
 */

import { randomUUID } from "node:crypto";

import { createAcpView } from "./view.js";

/**
 * @param {object} options
 * @param {{ create: (id?: string, options?: object) => object }} options.sessions
 *   DSH's session store — or anything with the same `create`.
 * @param {object} options.acp A handle from `connectAcp`.
 * @param {string} options.cwd The agent's workspace.
 * @param {string} [options.sessionId] An existing session to continue. Omitted
 *   starts a new conversation instead.
 * @param {string} [options.provider] Recorded on every message, so the view says
 *   which agent answered.
 * @param {string} [options.model]
 * @param {string} [options.preset] Written to the session header — this is how a
 *   row in the session list says "codex" rather than showing an anonymous chat.
 * @param {(error: Error) => void} [options.onError]
 */
export async function openAcpChat(options) {
  const { sessions, acp, cwd, sessionId, provider = "acp", model, preset, onError } = options;

  // The id is minted here rather than left to `sessions.create`, and that is not
  // a style choice: with no id the store mints `session-<n>` from a counter that
  // restarts with the Host, while DSH's workspace registry remembers ids *across*
  // restarts — membership, and which ones were archived. So the first
  // conversation after a restart came back as `session-1`, an id the registry
  // already had (in the case that found this, already *archived*), and the window
  // treated a brand-new view as an archived one: no conversation on screen, and a
  // composer waiting for a workspace it was never going to be given. DSH's own
  // session controller mints exactly `session-${randomUUID()}`; this is that.
  const session = sessions.create(`session-${randomUUID()}`, {
    // The header is the only place provenance can live for a session the Host did
    // not create through its own loop.
    meta: { cwd, ...(preset === undefined ? {} : { agentPreset: preset }) },
  });

  const view = createAcpView({ session, provider, ...(model === undefined ? {} : { model }) });
  // Rendering one notification must not be able to end the process. `acp.js`
  // guards this too, as a last resort; catching here as well is what makes the
  // failure *this conversation's* failure, with a name attached, instead of an
  // anonymous line on the Host's stderr.
  const stopUpdates = acp.onUpdate((params) => {
    try {
      view.update(params);
    } catch (error) {
      if (typeof onError === "function") onError(error);
      else console.warn(`session-hub: could not render an ACP update: ${String(error?.message ?? error)}`);
    }
  });

  let acpSessionId = null;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopUpdates();
    acp.stop();
  };

  try {
    // The handshake first: ACP puts it before every other method, and its answer
    // is what says *how* an existing session can be continued. This client used
    // to skip it, which only works against an agent that happens to tolerate it.
    const hello = await acp.ensureInitialized();
    const capabilities = hello?.agentCapabilities ?? acp.capabilities ?? {};
    const continuing = sessionId !== undefined && sessionId !== null && sessionId !== "";

    let opened;
    if (!continuing) {
      opened = await acp.newSession(cwd);
    } else if (capabilities.loadSession === true) {
      opened = await acp.loadSession(sessionId, cwd);
      // `session/load` replays the whole history, one notification at a time, and
      // then stops — no "history over", and no turn end either. The first replayed
      // message opens a turn in the view, so leaving it open leaves the chat
      // looking like it is still thinking, forever.
      view.historyDone();
    } else if (capabilities.sessionCapabilities?.resume !== undefined) {
      // `session/resume` exists because replaying a whole transcript is not
      // always wanted — or implemented. DSH's own server is in this group, and it
      // answers `session/load` with "Method not found".
      opened = await acp.resumeSession(sessionId, cwd);
      // Resume hands back the tail of the conversation rather than all of it, and
      // closes nothing: whatever turn it opened in the view has to be closed by
      // the client, or the conversation reads as permanently in progress.
      view.historyDone();
    } else {
      throw new Error(
        `${provider} cannot continue an existing session: it offers neither session/load nor session/resume`,
      );
    }
    acpSessionId = opened?.sessionId ?? sessionId ?? null;
  } catch (error) {
    // A conversation that never opened must not leave a half-built view behind,
    // and the agent process must not be left running for it.
    stop();
    if (onError !== undefined) onError(error);
    throw error;
  }

  return {
    session,
    view,
    /** The id the agent knows this conversation by — native id when resumed. */
    get acpSessionId() {
      return acpSessionId;
    },
    /**
     * Send one turn and wait for the agent to finish answering it.
     *
     * The person's own words go into the view too: otherwise the conversation
     * reads as answers to questions nobody asked.
     */
    async prompt(text) {
      view.userTurn(text);
      try {
        const result = await acp.prompt(acpSessionId, text);
        view.endTurn(result?.stopReason);
        return result;
      } catch (error) {
        // An interrupted turn still shows what arrived; the error is the caller's
        // to report.
        view.interrupt();
        throw error;
      }
    },
    stop,
  };
}
