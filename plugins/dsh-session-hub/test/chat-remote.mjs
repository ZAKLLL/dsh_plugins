/**
 * ACP on the other machine, over the real launcher, with a fake ssh.
 *
 * `test/ssh.mjs` checks the word the launcher builds; this checks that the word
 * is what actually gets sent, that a server really starts from it, and that the
 * questions that server asks come back to this machine's panel — the whole path,
 * minus the network.
 *
 * The machine is faked the way `test/remote.mjs` fakes one: an `ssh` on `PATH`
 * that runs the "remote" command right here. The agent is faked too
 * (`test/fake-acp.mjs`), with no `npx` and no download involved.
 *
 * A local spawn would pass every assertion in `test/chat-op.mjs` and still be
 * wrong here, which is the reason this file exists: on a remote row the agent's
 * workspace, its login and its own records are on the far side, and the only
 * thing that may cross the wire is stdio.
 */

import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { acpRemoteCommand } from "../ssh.js";

const HERE = dirname(fileURLToPath(import.meta.url));

let checks = 0;
const problems = [];
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

/* ---------------------------------------------------------------- *
 * A machine that is this one, wearing an alias
 * ---------------------------------------------------------------- */

const scratch = await mkdtemp(join(tmpdir(), "dsh-session-hub-acp-ssh-"));
const remoteHome = join(scratch, "remote-home");
const binDir = join(scratch, "bin");
const gnuBin = join(scratch, "gnubin");
await mkdir(binDir, { recursive: true });
await mkdir(gnuBin, { recursive: true });

// The remote store asks the far side for a GNU `stat -c '%s|%y|%w'`, which macOS
// `stat` does not speak. Translating it here keeps that script — the same one a
// real Linux machine answers — under test, instead of stubbing it out.
await writeFile(
  join(gnuBin, "stat"),
  `#!/bin/sh
# GNU \`stat -c '%s|%y|%w'\` on macOS, so the remote store's stat script can run.
if [ "$1" != "-c" ]; then exec /usr/bin/stat "$@"; fi
fmt="$2"; shift 2
[ "$1" = "--" ] && shift
if [ "$fmt" != "%s|%y|%w" ]; then
  echo "fake stat: unsupported format: $fmt" >&2
  exit 1
fi
status=0
for p in "$@"; do
  if [ ! -e "$p" ]; then
    echo "stat: $p: No such file or directory" >&2
    status=1
    continue
  fi
  size=$(/usr/bin/stat -f '%z' "$p")
  mtime="$(/usr/bin/stat -f '%Sm' -t '%Y-%m-%d %H:%M:%S' "$p")$(/usr/bin/stat -f '%Sm' -t '%z' "$p")"
  birth="$(/usr/bin/stat -f '%SB' -t '%Y-%m-%d %H:%M:%S' "$p")$(/usr/bin/stat -f '%SB' -t '%z' "$p")"
  printf '%s|%s|%s\\n' "$size" "$mtime" "$birth"
done
exit $status
`,
  "utf8",
);
await chmod(join(gnuBin, "stat"), 0o755);

// The same shape `test/remote.mjs` uses: ssh's own options first (`-o k v` and
// bare flags), then the alias, then the single remote word — which is run here.
await writeFile(
  join(binDir, "ssh"),
  `#!/bin/sh
# A stand-in for ssh: run the remote command on this machine.
if [ -n "$FAKE_SSH_LOG" ]; then
  { printf 'argc=%s\\n' "$#"; for a in "$@"; do printf 'arg=%s\\n' "$a"; done; } >> "$FAKE_SSH_LOG"
fi
while [ $# -gt 0 ]; do
  case "$1" in
    -o) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
[ $# -ge 2 ] || { echo "fake ssh: no command given" >&2; exit 255; }
alias_name="$1"; shift
[ -n "$FAKE_SSH_HOME" ] && HOME="$FAKE_SSH_HOME" && export HOME
[ -n "$FAKE_SSH_BIN" ] && PATH="$FAKE_SSH_BIN:$PATH" && export PATH
exec sh -c "$1"
`,
  "utf8",
);
await chmod(join(binDir, "ssh"), 0o755);
process.env.PATH = `${binDir}:${process.env.PATH}`;
process.env.FAKE_SSH_HOME = remoteHome;
process.env.FAKE_SSH_BIN = gnuBin;
// The remote word ends in `exec "$SHELL" -lc …`, so a shell has to be named.
process.env.SHELL = process.env.SHELL ?? "/bin/sh";

/* ---------------------------------------------------------------- *
 * The conversation that lives over there
 * ---------------------------------------------------------------- */

/**
 * A Claude session whose `cwd` is the synthetic remote home.
 *
 * Deliberately a directory that exists on the far side: the launcher `cd`s into
 * the workspace before starting the server, and a path like `/home/zakl/proj`
 * (which the real remote rows carry) does not exist on this machine at all — so
 * a launcher that got the two sides the wrong way round would fail right here
 * rather than pass by accident.
 */
const projectDir = join(remoteHome, ".claude", "projects", "-home-zakl-acp");
await mkdir(projectDir, { recursive: true });
await writeFile(
  join(projectDir, "remote-claude-acp.jsonl"),
  [
    JSON.stringify({
      type: "user",
      sessionId: "remote-claude-acp",
      cwd: remoteHome,
      timestamp: "2026-02-01T00:00:00.000Z",
      message: { content: [{ type: "text", text: "acp over ssh" }] },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId: "remote-claude-acp",
      cwd: remoteHome,
      timestamp: "2026-02-01T00:00:02.000Z",
      message: { content: [{ type: "text", text: "over ssh it is" }] },
    }),
    "",
  ].join("\n"),
  "utf8",
);

/* ---------------------------------------------------------------- *
 * The Host, pointed at that machine
 * ---------------------------------------------------------------- */

process.env.DSH_SESSION_HUB_HOME = join(scratch, "plugin-home");
process.env.DSH_HOME = join(scratch, "local-dsh");
await mkdir(process.env.DSH_HOME, { recursive: true });
// The override is a documented feature (a locally installed server) and the seam
// that keeps this off the network.
process.env.DSH_SESSION_HUB_ACP = JSON.stringify([process.execPath, join(HERE, "fake-acp.mjs")]);

/** Where the ACP conversation renders — a view session, like the real one. */
const viewSessions = [];
const fakeSessions = {
  create(id, options) {
    const events = [];
    const session = {
      id: id ?? `session-${viewSessions.length + 1}`,
      header: { id: id ?? `session-${viewSessions.length + 1}`, ...(options?.meta ?? {}) },
      events,
      append(type, data, opts) {
        events.push({ type, data, opts });
        return { type, data };
      },
    };
    viewSessions.push(session);
    return session;
  },
};

const mod = await import("../index.js");
let route = null;
mod.apply(
  {
    effect: (callback) => {
      const dispose = callback();
      return () => {
        if (typeof dispose === "function") dispose();
      };
    },
    connection: { fetch: { register: (registered) => { route = registered; } } },
    get: (name) => (name === "sessions" ? fakeSessions : undefined),
  },
  { environments: [{ id: "fake", alias: "fake", label: "Fake remote", home: remoteHome, dshHome: join(remoteHome, ".dsh") }] },
);

async function call(payload) {
  const response = await route.fetch(
    new Request("http://127.0.0.1/api/session-hub", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  return (await response.json()) ?? {};
}

const acpLog = join(scratch, "acp-ssh.log");
await writeFile(acpLog, "", "utf8");
process.env.FAKE_SSH_LOG = acpLog;

const switched = await call({ op: "environment", action: "set", id: "fake" });
check(switched.ok === true && switched.active?.id === "fake", `the switch must take effect: ${JSON.stringify(switched).slice(0, 200)}`);

const listed = await call({ op: "list" });
const card = listed.sessions?.find((one) => one.sessionId === "remote-claude-acp");
check(card !== undefined, `the remote session must be listed as remote: ${JSON.stringify(listed.sessions?.map((one) => one.key))}`);
check(card?.cwd === remoteHome, "and carry the workspace it will be started in");
check(
  (card?.ways ?? []).some((way) => way.id === "chat"),
  `claude declares an ACP server, so the chat way must be offered: ${JSON.stringify(card?.ways)}`,
);

/* ---- opening the conversation starts it over there ------------------ */
const opened = await call({ op: "chat", action: "open", key: card.key });
check(opened.ok === true, `opening a conversation on the far side must work: ${JSON.stringify(opened).slice(0, 300)}`);
check(opened.environment === "Fake remote", "and the panel must be told which machine the agent runs on");
check(opened.acpSessionId === "remote-claude-acp", "continuing a row keeps the agent's own session id");
check(viewSessions.length === 1, "exactly one view session is created, here");

const calls = (await readFile(acpLog, "utf8")).split("argc=").filter((part) => part.trim() !== "");
const argv = calls[calls.length - 1]
  .split("\n")
  .filter((line) => line.startsWith("arg="))
  .map((line) => line.slice(4));
check(argv.includes("-T"), `the transport must not allocate a tty: ${JSON.stringify(argv).slice(0, 240)}`);
check(argv.includes("-o") && argv.includes("BatchMode=yes"), "nor ever prompt for a password");
check(
  argv[argv.length - 1] === acpRemoteCommand(remoteHome, process.execPath, [join(HERE, "fake-acp.mjs")]),
  `the far side must be asked for exactly the word the launcher builds, got ${JSON.stringify(argv[argv.length - 1])}`,
);
check(
  !argv.some((part) => part.includes(remoteHome) && part.startsWith("cd ")),
  "and the workspace must travel in the remote word, not as a local working directory",
);
console.log(`  open: started over ${argv.length} ssh arguments, in ${card.cwd}`);

/* ---- a question from the far-side agent, answered here -------------- */
{
  let settled = false;
  const turn = call({ op: "chat", action: "prompt", key: card.key, text: "permission" }).finally(() => {
    settled = true;
  });

  const listPending = async () => (await call({ op: "chatPermission", action: "list", key: card.key })).pending ?? [];
  let pending = await listPending();
  for (let attempt = 0; attempt < 300 && pending.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    pending = await listPending();
  }
  check(pending.length === 1, `the far-side agent's question must reach this machine's panel: ${JSON.stringify(pending)}`);
  check(pending[0]?.toolCall?.title === "run tests", "carrying what it wants to do");
  check(settled === false, "and the agent must still be blocked on it");

  const answered = await call({ op: "chatPermission", action: "answer", id: pending[0].id, key: card.key, optionId: "allow" });
  check(answered.ok === true && answered.answered === true, `answering must settle it: ${JSON.stringify(answered)}`);
  const finished = await turn;
  check(finished.ok === true, `and the turn must finish: ${JSON.stringify(finished).slice(0, 200)}`);

  const said = viewSessions[0]
    .events.filter((event) => event.type === "assistant/message")
    .map((event) => (event.data.message?.content ?? []).map((block) => block.text ?? "").join(""))
    .join("");
  check(/decision: selected allow/.test(said), `the decision must reach the far-side agent, which said ${JSON.stringify(said.slice(-40))}`);
  console.log("  permission: asked over the wire, answered here, returned to the far-side agent");
}

/* ---- closing it closes the pipe ------------------------------------- */
{
  const stopped = await call({ op: "chat", action: "stop", key: card.key });
  check(stopped.ok === true && stopped.stopped === true, "stopping an open conversation must report it");
  const again = await call({ op: "chat", action: "stop", key: card.key });
  check(again.ok === true && again.stopped === false, "and stopping it twice must be harmless");
  console.log("  stop: reported, idempotent");
}

console.log("");
if (problems.length > 0) {
  console.error(`acp-over-ssh test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`acp-over-ssh test: all ${checks} assertions passed`);
