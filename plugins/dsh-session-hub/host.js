/**
 * dsh-session-hub — how to *use* one machine.
 *
 * `store.js` answered "where are the bytes". This answers "how do I do
 * something over there", and for the same reason: nothing above this file should
 * branch on whether the panel is pointed at this machine or another one.
 *
 * The split inside is deliberate, because "local vs remote" turns out to be two
 * different questions:
 *
 *   `exec` / `invocation` are about the **other** machine. Running a command
 *     there, and phrasing a command for a terminal here, genuinely differ.
 *
 *   Opening a window — a cmux workspace, Terminal, VS Code — is always about
 *     **this** machine. A host does not do that; it only says which cwd and
 *     which command the window should carry. That stays in `index.js`, because
 *     it is the one part of "open a session" that cannot be remote.
 *
 * A host is built once per environment and reused, so switching back and forth
 * does not tear down the ssh connection multiplexing underneath it.
 *
 * @module dsh-session-hub/host
 */

import { execFile } from "node:child_process";
import { basename } from "node:path";
import { createRemoteStore, localStore } from "./store.js";
import { shq, sshExec } from "./ssh.js";
import { localHome } from "./shared.js";

/**
 * One process as a machine reports it.
 *
 * @typedef {object} ProcessRow
 * @property {number} pid
 * @property {string} etime `ps` elapsed-time field, as printed.
 * @property {number|null} cpuPercent `ps` CPU percentage; null when unreadable.
 * @property {number|null} rssKb Resident set size in kilobytes, as `ps` reports
 *   it on both platforms; null when the process is gone or reports `-`.
 * @property {string} executable Basename of the command's first token.
 * @property {string} args Everything after it.
 */

/**
 * How to run one command on a machine, and what it can tell you about itself.
 *
 * @typedef {object} Host
 * @property {string} id
 * @property {"local"|"remote"} kind
 * @property {string} label
 * @property {object} store Byte access, from `store.js`.
 * @property {(script: string, options?: object) => Promise<{code: number, stdout: Buffer, stderr: string}>} exec
 *   Run a POSIX shell script on that machine. A non-zero exit is a result, not
 *   an exception.
 * @property {(command: string, options?: {cwd?: string|null}) => {cwd: string, command: string}} invocation
 *   How a terminal *here* must be asked to open something that lives *there*.
 * @property {() => Promise<ProcessRow[]>} processes What is running there.
 * @property {(pid: number|string) => Promise<string|null>} cwdOf One process's
 *   working directory there, which is how a session with no recorded id is
 *   matched to the run that is producing it.
 */

/**
 * Run a script through the local shell.
 *
 * A shell rather than an argv array, because that is exactly what the remote
 * implementation does — one way to say "run this" is the whole point of the
 * interface, and a local call that took argv would be a second dialect to keep
 * in step.
 */
function localExec(script, { timeoutMs = 20000, maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      "/bin/sh",
      ["-c", script],
      { timeout: timeoutMs, maxBuffer, encoding: "buffer" },
      (error, stdout, stderr) => {
        // A string `code` means the process never ran (ENOENT, EACCES); a number
        // is just a non-zero exit, which callers treat as an answer.
        if (error !== null && error.code === undefined) return reject(error);
        resolve({
          code: typeof error?.code === "number" ? error.code : 0,
          stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? ""),
          stderr: Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? ""),
        });
      },
    );
  });
}

/**
 * The process table, as one command on every platform this runs on.
 *
 * Verified to print the same five fields with the same shapes on macOS and on
 * Linux, so there is no platform branch here — and `etime` is one of `MM:SS`,
 * `HH:MM:SS` or `DD-HH:MM:SS` on both. `pcpu` and `rss` are the resource
 * columns: CPU percentage and resident kilobytes, printed as `-` for a process
 * that has no rusage to report (a zombie), which is why they are parsed as
 * nullable numbers rather than assumed.
 */
const PS_COMMAND = "ps -eo pid=,etime=,pcpu=,rss=,args= 2>/dev/null";

/** A `ps` numeric column, or null when it is `-` / not a number. */
function psNumber(text) {
  const value = Number(String(text ?? "").trim());
  return Number.isFinite(value) ? value : null;
}

/**
 * Parse `ps` output into rows.
 *
 * `ps` prints ` <pid> <etime> <pcpu> <rss> <executable> <args…>`. The
 * executable is taken separately from the arguments because the caller matches
 * on both: macOS reports a shebang script as `/bin/sh /path/to/agent`, so the
 * first token is `sh` and matches nothing.
 *
 * @param {string} text
 * @returns {ProcessRow[]}
 */
export function parseProcesses(text) {
  const rows = [];
  for (const line of String(text ?? "").split("\n")) {
    const match = /^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
    if (match === null) continue;
    const pid = Number(match[1]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    rows.push({
      pid,
      etime: match[2],
      cpuPercent: psNumber(match[3]),
      rssKb: psNumber(match[4]),
      executable: basename(match[5]),
      args: match[6] ?? "",
    });
  }
  return rows;
}

/** Every process's parent, for the one question that needs a family tree. */
export const ANCESTRY_COMMAND = "ps -eo pid=,ppid=,args= 2>/dev/null";

/**
 * Parse `ps -eo pid=,ppid=,args=` into `pid -> { ppid, args }`.
 *
 * The command line is kept whole rather than reduced to a basename, because the
 * question this answers — *which application bundle* owns a process — is a
 * property of the path, and `comm` reports only the last component.
 *
 * @param {string} text
 * @returns {Map<number, {ppid: number, args: string}>}
 */
export function parseAncestry(text) {
  const rows = new Map();
  for (const line of String(text ?? "").split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s*(.*)$/.exec(line);
    if (match === null) continue;
    const pid = Number(match[1]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    rows.set(pid, { ppid: Number(match[2]), args: match[3] ?? "" });
  }
  return rows;
}

/**
 * The macOS application bundle that owns a process.
 *
 * Found by walking up the parents until a command line mentions a path inside a
 * `.app`, which is the only general answer to "which window is this session in?"
 * for an agent that some *application* is running rather than a terminal — the
 * Codex CLI inside ChatGPT.app, an agent embedded in an IDE.
 *
 * The **outermost** bundle wins, and it is the first one met on the way up:
 * `/Applications/ChatGPT.app/…/CodexCLI.app/…/codex` is a window of ChatGPT.app,
 * and that is the app worth bringing forward.
 *
 * @param {Map<number, {ppid: number, args: string}>} ancestry
 * @param {number} pid
 * @returns {{path: string, name: string}|null}
 */
export function owningApplication(ancestry, pid) {
  let current = Number(pid);
  for (let depth = 0; depth < 16 && Number.isInteger(current) && current > 1; depth += 1) {
    const row = ancestry instanceof Map ? ancestry.get(current) : undefined;
    if (row === undefined) return null;
    const bundle = /(\/[^\s]*?\.app)\//.exec(row.args ?? "");
    if (bundle !== null) return { path: bundle[1], name: basename(bundle[1]).replace(/\.app$/, "") };
    current = row.ppid;
  }
  return null;
}

/**
 * Which terminal device each process is attached to, in one command.
 *
 * This is the other half of "which window is this". `owningApplication` says
 * which *application* owns a process, and on a machine with eleven Terminal tabs
 * that is not yet an answer — every one of them belongs to Terminal.app. The
 * controlling terminal is the tab: it is the one handle both Terminal and iTerm
 * will match on, and it is what makes a jump land on the session rather than on
 * the window that happens to be in front.
 *
 * `ps -eo pid=,tty=` prints identically on macOS and Linux; a process with no
 * controlling terminal (a daemon, or anything launchd started) reports `??`.
 */
export const TTY_COMMAND = "ps -eo pid=,tty= 2>/dev/null";

/**
 * Parse `ps -eo pid=,tty=` into `pid -> "/dev/<tty>"`.
 *
 * The device path is built here rather than by each caller because that is the
 * form both terminals' scripting dictionaries compare against. `??`, `-` and an
 * empty field all mean "no controlling terminal" and are left out of the table
 * rather than given a made-up device: a jump built on one would be a jump to
 * nowhere, offered as a button.
 *
 * @param {string} text
 * @returns {Map<number, string>}
 */
export function parseTtyTable(text) {
  const rows = new Map();
  for (const line of String(text ?? "").split("\n")) {
    const match = /^\s*(\d+)\s+(\S*)\s*$/.exec(line);
    if (match === null) continue;
    const pid = Number(match[1]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const tty = match[2];
    if (tty === "" || tty === "??" || tty === "?" || tty === "-") continue;
    rows.set(pid, tty.startsWith("/dev/") ? tty : `/dev/${tty}`);
  }
  return rows;
}

/**
 * One process's working directory, portably enough for both ends.
 *
 * `/proc` first, because it is free and present on the machines this connects
 * to; `lsof` after, because macOS has no `/proc`. The `-d /proc/self` test is
 * about the *filesystem*, not the target process — `[ -e /proc/1/cwd ]` is false
 * for a normal user even on Linux, and branching on that would send every
 * request down the `lsof` path.
 */
function cwdScript(pid) {
  const id = Number(pid);
  return [
    `p=${id}`,
    `out=""`,
    `[ -d /proc/self ] && out=$(readlink "/proc/$p/cwd" 2>/dev/null)`,
    `[ -z "$out" ] && out=$(lsof -a -p "$p" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)`,
    `printf '%s\\n' "$out"`,
  ].join("\n");
}

/** Read the one path a `cwdScript` run prints, or null. */
function firstPath(text) {
  for (const line of String(text ?? "").split("\n")) {
    const trimmed = line.trim().replace(/ \(deleted\)$/, "");
    if (trimmed !== "") return trimmed;
  }
  return null;
}

/** This machine, as a host. */
export const localHost = {
  id: "local",
  kind: "local",
  label: "本机",
  store: localStore,
  exec: localExec,
  invocation(command, { cwd } = {}) {
    // A local terminal can be started in the project itself. A path that is not
    // one — or none at all — falls back to the home directory rather than
    // handing `cd` something it will refuse.
    const start = typeof cwd === "string" && cwd.startsWith("/") ? cwd : localHome();
    return { cwd: start, command };
  },
  async processes() {
    const { stdout } = await localExec(PS_COMMAND, { timeoutMs: 8000, maxBuffer: 8 * 1024 * 1024 });
    return parseProcesses(stdout.toString("utf8"));
  },
  async cwdOf(pid) {
    const { code, stdout } = await localExec(cwdScript(pid), { timeoutMs: 5000, maxBuffer: 1024 * 1024 });
    return code === 0 ? firstPath(stdout.toString("utf8")) : null;
  },
};

/**
 * Another machine, as a host.
 *
 * @param {{id?: string, label?: string, alias: string}} environment
 * @returns {Host}
 */
export function createRemoteHost({ id, label, alias }) {
  return {
    id: id ?? alias,
    kind: "remote",
    label: label ?? alias,
    store: createRemoteStore({ alias, id: id ?? alias }),
    exec: (script, options) => sshExec(alias, script, options),
    /**
     * A terminal here runs an `ssh -t` that carries the command there.
     *
     * Two things have to happen on the far side, and both were bugs waiting to
     * be written the obvious way:
     *
     *   `cd`. The session's stored `cwd` is a path *there*. Running the command
     *   locally with a remote `cwd` at best fails, and at worst succeeds in a
     *   directory that happens to share the name.
     *
     *   A login shell. The agent binary has to be looked up by an **interactive**
     *   shell — `claude` sits in `~/.bun/bin`, which only a login rc puts on
     *   `PATH`. Through a non-interactive shell it is "command not found", which
     *   reads as "that agent is not installed on that machine".
     */
    invocation(command, { cwd } = {}) {
      const inner =
        typeof cwd === "string" && cwd.startsWith("/") ? `cd ${shq(cwd)} && exec ${command}` : `exec ${command}`;
      return { cwd: localHome(), command: `ssh -t ${shq(alias)} ${shq(`exec "$SHELL" -lic ${shq(inner)}`)}` };
    },
    async processes() {
      const { code, stdout } = await sshExec(alias, PS_COMMAND, { timeoutMs: 15000, maxBuffer: 16 * 1024 * 1024 });
      return code === 0 ? parseProcesses(stdout.toString("utf8")) : [];
    },
    async cwdOf(pid) {
      const { code, stdout } = await sshExec(alias, cwdScript(pid), { timeoutMs: 8000 });
      return code === 0 ? firstPath(stdout.toString("utf8")) : null;
    },
  };
}
