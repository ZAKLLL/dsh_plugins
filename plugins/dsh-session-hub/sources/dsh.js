/**
 * dsh-session-hub — DSH adapter.
 *
 * Zstandard in concatenated frames, then JSONL. Its store is not byte-addressable, so it is decoded whole.
 *
 * @module dsh-session-hub/sources/dsh
 */

import { basename, dirname, join } from "node:path";
import { defineAdapter } from "./adapter.js";
import {
  UNTITLED,
  decodeZstdFrames,
  dshHome,
  looksInjected,
  oneLine,
  parseJsonl,
  projectOf,
  textOf,
  toMs,
  handoffName,
  compactionHeading,
  turnHeading,
} from "../shared.js";

/** The one place this adapter spells its own name. */
const LABEL = "DSH";

/**
 * Build one DSH session from its whole store.
 *
 * The third argument is the store's bytes, not parsed events: DSH's store is
 * concatenated zstd frames, so it is not byte-addressable and there is no prefix
 * to parse (see `BuildValue`). The engine reads it through the active store —
 * this function must not reach for `node:fs`, or a remote environment would read
 * this machine's disk.
 *
 * Synchronous on purpose. It was `async` and read the file itself before the
 * environment switcher existed, which quietly made DSH the one adapter violating
 * the contract that `build` is synchronous.
 */
function buildDsh(file, stats, buffer) {
  const text = decodeZstdFrames(buffer).toString("utf8");
  const events = parseJsonl(text);

  const header = events.find((event) => event.type === "session") ?? {};
  // DSH titles are log-backed and "newest wins": a `provider` (LLM) title can
  // replace the `fallback`, and a `user` rename supersedes both. So the last
  // title event is the current one — except a fallback that merely echoed an
  // injected prompt, which is dropped in favour of this plugin's own reading.
  const titleEvents = events.filter(
    (event) => event.type === "session/title" && typeof event.data?.title === "string" && event.data.title !== "",
  );
  const dshTitle = titleEvents.length > 0 ? titleEvents[titleEvents.length - 1].data.title : "";

  const lines = [];
  let messages = 0;
  let assistantTitle = "";
  // How many tokens the next summary is about to fold away. `compaction/prune`
  // states it just before the summary arrives.
  let shadowed = 0;
  for (const event of events) {
    if (event.type === "user/message") {
      if (event.data?.role !== "user" && event.data?.source?.kind !== "user") continue;
      const body = textOf(event.data?.content);
      if (body === "" || looksInjected(body)) continue;
      messages += 1;
      lines.push(turnHeading("User", event.time), "", body, "");
    } else if (event.type === "assistant/message") {
      const body = textOf(event.data?.message?.content);
      if (body === "") continue;
      if (assistantTitle === "") assistantTitle = body;
      messages += 1;
      lines.push(turnHeading("Assistant", event.time), "", body, "");
    } else if (event.type === "tool/call") {
      lines.push(`> tool: \`${event.data?.name ?? "tool"}\``, "");
    } else if (event.type === "compaction/prune") {
      shadowed = Number(event.data?.shadowedTokenCount) || shadowed;
    } else if (event.type === "compaction/summary") {
      // The summary is what the context was replaced with, so it belongs in the
      // record at this point. The wrapper tags are this harness's own framing,
      // not part of the summary.
      const body = textOf(event.data?.summary).replace(/^<compacted-summary>\s*/, "").replace(/\s*<\/compacted-summary>$/, "");
      if (body !== "") lines.push(compactionHeading(event.time, shadowed), "", body, "");
      shadowed = 0;
    }
  }

  /**
   * A subagent session's first "human" message is the prompt its parent
   * delegated to it — instructions, not conversation. Titling from it produces
   * rows like "You are researching the DeepSeek…", so those sessions fall back
   * to what the subagent actually said it would do.
   */
  const isSubagent = header.origin === "subagent" || (Number(header.delegationDepth) || 0) > 0;

  const recorded = isSubagent || looksInjected(dshTitle) ? "" : oneLine(dshTitle, 140);
  const cwd = typeof header.cwd === "string" ? header.cwd : null;
  const createdAt = toMs(header.createdAt) ?? Math.round(stats.birthtimeMs ?? 0) ?? null;
  const human = isSubagent
    ? undefined
    : events.find((event) => event.type === "user/message" && !looksInjected(textOf(event.data?.content)));

  return {
    card: {
      key: `dsh:${file}`,
      agent: "dsh",
      agentLabel: LABEL,
      sessionId: typeof header.id === "string" ? header.id : basename(dirname(file)),
      title: recorded || oneLine(textOf(human?.data?.content), 140) || oneLine(assistantTitle, 140) || UNTITLED,
      cwd,
      project: projectOf(cwd),
      createdAt,
      updatedAt: Math.round(stats.mtimeMs ?? createdAt ?? 0) || null,
      bytes: stats.size ?? 0,
      messages,
      partial: false,
      subagent: isSubagent,
      parentSessionId: typeof header.parentSession === "string" ? header.parentSession : null,
      depth: Number(header.delegationDepth) || 0,
      file,
      resumeCommand: null,
    },
    body: lines.join("\n").trimEnd(),
    meta: { agentPreset: header.agentPreset ?? null, formatVersion: header.version ?? null },
  };
}

/* ------------------------------------------------------------------ *
 * Source: Claude Code
 * ------------------------------------------------------------------ */

/** Claude's first human message can carry a platform wrapper; keep the question. */

/**
 * A feature probe, not a version guess: `@deepseek-ai/dsh`'s CLI dispatches
 * through `import.meta.main`, so on a Node without it the process does nothing
 * at all — **exit 0, no output**, which from here is indistinguishable from an
 * agent that hung. Asking the runtime itself is exact and stays right if the
 * feature is ever backported.
 */
const NODE_PROBE = 'node --input-type=module -e "process.exit(import.meta.main === true ? 0 : 1)" 2>/dev/null';

/** What to say instead of exiting silently. Measured: homebrew node@22.16.0. */
const NEEDS_NEW_NODE =
  '{ printf "dsh acp needs a Node with import.meta.main (>=24.2, or >=22.19 if backported): found %s\\n" "$(node -v 2>/dev/null || echo no-node)" >&2; exit 127; }';

export default defineAdapter({
  id: "dsh",
  sessionFile: (card) => ({ path: dirname(card.file), kind: "directory", label: handoffName(card) }),
  label: LABEL,
  executables: [],
  spawnCommand: null,
  // A DSH session is opened in the DSH UI, not by launching anything.
  clientOwned: true,
  resumeCommand: () => null,
  /**
   * DSH's own ACP server — the `acp` profile the CLI ships.
   *
   * Declared so a session on another machine can be driven from here: over there
   * there is no DSH window to hand it to, and reading its store is all this panel
   * could do otherwise. Started through `npx` for the same reason the other four
   * are — the command exists wherever node does, rather than only where somebody
   * remembered to install DSH. The version is pinned to the one this plugin is
   * built against, because the session store it resumes is that version's format.
   *
   * What it is *not*: the live agent. A DSH agent is this process
   * (`liveness: "registry"`), so `dsh acp` is a second DSH process that resumes
   * the session from the store — the record, not the running turn. Locally the
   * DSH window is still the better client; the app says as much about this
   * profile ("automation-only … omits interactive UI features"), and it is why
   * the chat way is offered but the window is not taken away.
   *
   * `coldStartMs` is measured, not guessed: on a machine that has never had DSH,
   * `npx` took 4m39s to fetch it before the server could even print its first
   * frame (and then it installs its own profile with pnpm). The other four
   * declarations are thin wrappers and are up in seconds, so this clock is per
   * declaration rather than a bigger number for everyone.
   */
  acp: {
    command: "sh",
    args: ["-c", `${NODE_PROBE} || ${NEEDS_NEW_NODE}; exec npx -y --package=@deepseek-ai/dsh@0.2.0-rc.2 dsh acp`],
    coldStartMs: 10 * 60 * 1000,
  },
  root: () => join(dshHome(), "sessions"),
  // DSH keeps its provider keys here, so the body is marked sensitive: the panel
  // asks before putting a credential on screen.
  configFiles: () => [
    { path: join(dshHome(), ".credentials.yaml"), label: ".credentials.yaml", language: "yaml", sensitive: true },
  ],
  storeKind: "frames",
  // Liveness comes from the in-process agent registry, not the process table:
  // a DSH agent IS this process.
  liveness: "registry",
  match: (name) => name.endsWith(".jsonl.zstd"),
  concurrency: 4,
  build: buildDsh,
  /**
   * Two things come off a DSH store: the model in effect, and what is waiting.
   *
   * The model is named on every request header, so the last one seen wins. Its
   * `assistant/attempt` stream does carry `usage` chunks, but every one of them
   * is zero on this machine — the provider reports none — and their semantics
   * (per attempt or cumulative) cannot be read off zeros. So no tokens are taken
   * from them: guessing would put a number on screen that nothing measured.
   */
  readStoreEvent(event, reading) {
    if (event.type === "request/header") {
      const config = event.data?.header?.config;
      const key = [config?.provider, config?.model].filter((part) => typeof part === "string" && part !== "").join("/");
      if (key !== "") reading.model = key;
      return;
    }

    // Approval asks and decisions both carry an id, so an ask with no matching
    // decision is a request genuinely still waiting — not a guess about what a
    // tool happens to be doing.
    const data = event.data ?? {};
    if (event.type === "approval/asked") {
      if (typeof data.id === "string") {
        reading.asked.add(data.id);
        reading.approvalTools.set(data.id, typeof data.toolName === "string" ? data.toolName : null);
      }
    } else if (event.type === "approval/decided") {
      if (typeof data.id === "string") reading.decided.add(data.id);
    }
  },
  readPreview(events, state) {
    let input = state.input;
    let output = state.output;
    const stamp = (value) => {
      const ms = toMs(value);
      if (ms !== null) state.at = Math.max(state.at ?? 0, ms);
    };
    for (const event of events) {
      if (event.type === "user/message") {
        const body = textOf(event.data?.content);
        if (body !== "" && !looksInjected(body)) input = body;
      } else if (event.type === "assistant/message") {
        const body = textOf(event.data?.message?.content);
        if (body !== "") output = body;
      }
      stamp(event.time);
    }
    state.input = input;
    state.output = output;
  },
  deletePlan: (card) => ({ target: dirname(card.file), recursive: true }),
});
