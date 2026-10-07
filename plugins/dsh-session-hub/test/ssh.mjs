/**
 * Running an ACP server on the other side of an SSH connection.
 *
 * Two things are pinned here, and both have bitten before elsewhere in this
 * plugin: the quoting (a script with a space must travel as *one* remote word)
 * and the fact that the local launcher gets **no** `cwd` — the agent's workspace
 * is a path on the other machine, and handing it to `spawn` here fails with
 * ENOENT before ssh ever starts.
 *
 * No network and no ssh: the launcher takes its spawn as a parameter.
 */

import { execFileSync } from "node:child_process";
import { acpRemoteCommand, shq, sshAcpSpawner } from "../ssh.js";
import dshAdapter from "../sources/dsh.js";
import { acpCommandFor } from "../ops/chat.js";

let checks = 0;
const problems = [];
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

/** Undo one `shq()` word, so the test can read what the remote shell would see. */
function unquote(word) {
  if (!word.startsWith("'") || !word.endsWith("'")) return null;
  return word.slice(1, -1).replace(/'\\''/g, "'");
}

/* ---- the remote word ------------------------------------------------ */
const command = acpRemoteCommand("/home/zakl/zakl_jvs", "npx", ["-y", "--package=@agentclientprotocol/claude-agent-acp@0.85.1", "claude-agent-acp"]);
{
  check(command.startsWith('exec "$SHELL" -lc '), `the login shell must be explicit: ${command.slice(0, 40)}`);
  // `-lic` would be interactive, and an interactive rc banners onto stdout —
  // which is the protocol stream. Measured on the machine this was written for.
  check(!command.includes("-lic"), "and it must not be interactive");

  const script = unquote(command.slice('exec "$SHELL" -lc '.length));
  check(script !== null, "the script must travel as a single quoted word");
  check(script.startsWith("cd '/home/zakl/zakl_jvs' && exec "), `the workspace is cd-ed remotely: ${script.slice(0, 60)}`);
  check(script.includes("'--package=@agentclientprotocol/claude-agent-acp@0.85.1'"), "every argv element is its own quoted word");
  check(script.endsWith("'claude-agent-acp'"), `the executable is last: ${script.slice(-40)}`);
  console.log(`  command: ${command.slice(0, 72)}…`);
}

/* ---- DSH's own server, on the other side ---------------------------- */
{
  // The declaration read from the adapter, not retyped: this is the word that
  // reaches a machine with no DSH on its PATH, and it has to be the `acp` profile
  // of the DSH this plugin targets. Pinned as a whole, because a typo here is a
  // launch that fails on someone else's computer.
  const declaration = acpCommandFor(dshAdapter, {});
  check(declaration !== null, "DSH must declare an ACP server for this to be worth testing");
  const remote = acpRemoteCommand("/home/zakl/zakl_jvs", declaration.command, declaration.args);
  const script = unquote(remote.slice('exec "$SHELL" -lc '.length));
  check(script !== null, "DSH's server travels as one quoted word like any other");
  // The wrapper is a *program* — a shell script with quotes, spaces and a
  // `$(...)` in it — so what matters is that the whole thing lands as one word
  // and that the pinned command is inside it.
  check(
    script.includes(`'sh' '-c' ${shq(declaration.args.at(-1))}`),
    `the probe script must arrive as one word: ${script.slice(-120)}`,
  );
  check(
    declaration.args.at(-1).includes("--package=@deepseek-ai/dsh@0.2.0-rc.2") &&
      script.includes("dsh acp"),
    "with the pinned command still in it",
  );
  check(script.startsWith("cd '/home/zakl/zakl_jvs' && exec "), "and run in that machine's workspace, not this one");
  console.log("  dsh: the probe + npx dsh acp arrives over ssh as one word");
}

/* ---- quoting that has to survive a round trip ----------------------- */
{
  const nasty = acpRemoteCommand("/home/o'brien/my work", "node", ["-e", "console.log('hi there')"]);
  const script = unquote(nasty.slice('exec "$SHELL" -lc '.length));
  check(script !== null, "a quote inside the workspace must not end the word early");
  check(script.startsWith("cd '/home/o'\\''brien/my work' && exec "), `and must escape it: ${script.slice(0, 50)}`);
  check(script.includes(`'console.log('\\''hi there'\\'')'`), "a quote inside an argument survives too");
  console.log("  quoting: spaces and quotes inside the workspace and argv survive");
}

/* ---- the one property quoting has to have --------------------------- */
{
  // Not decoration: this plugin's whole remote half travels as argv through a
  // shell, so the test reads `shq`'s output back through a real `sh -c` and
  // compares. A payload that survives is the difference between reading a
  // machine's sessions and running something else there.
  for (const payload of ["/home/zakl/zakl_jvs", "/home/o'brien/my work", "a && rm -rf /; echo", "$HOME/`id`", 'quote"and\'both']) {
    const seen = execFileSync("/bin/sh", ["-c", `printf '%s' ${shq(payload)}`], { encoding: "utf8" });
    check(seen === payload, `a shell must read ${JSON.stringify(payload)} back verbatim, got ${JSON.stringify(seen)}`);
  }
  console.log("  shq: five hostile payloads round-trip through a real /bin/sh");
}

/* ---- the launcher ---------------------------------------------------- */
{
  let seen = null;
  const spawnChild = sshAcpSpawner("envy13", {
    spawnImpl: (cmd, args, options) => {
      seen = { cmd, args, options };
      return { stdin: null, stdout: null, stderr: null, on: () => {} };
    },
  });
  spawnChild({ command: "npx", args: ["-y", "claude-agent-acp"], cwd: "/home/zakl/zakl_jvs", env: { PATH: "/usr/bin" } });

  check(seen?.cmd === "ssh", `it must be ssh, got ${seen?.cmd}`);
  check(seen?.args.includes("-T"), "with no tty: a prompt on stdout would corrupt the protocol");
  check(seen?.args.includes("BatchMode=yes"), "and never an interactive password prompt");
  check(seen?.args.includes("ControlMaster=auto"), "reusing the multiplexed connection, like every other call to this machine");
  check(seen?.args[seen.args.length - 2] === "envy13", `the alias is the second to last word, got ${seen?.args[seen.args.length - 2]}`);
  check(seen?.args[seen.args.length - 1] === acpRemoteCommand("/home/zakl/zakl_jvs", "npx", ["-y", "claude-agent-acp"]), "and the whole command is one remote word");
  check(seen?.options.stdio.join(",") === "pipe,pipe,pipe", `stdio must be pipes, got ${seen?.options.stdio}`);
  // The regression this test exists for.
  check(seen?.options.cwd === undefined, "the local process must not be given the remote workspace as its cwd");
  check(seen?.options.env?.PATH === "/usr/bin", "and the environment passes through");
  console.log("  launcher: ssh -T, one remote word, pipes, and no local cwd");
}

/* ---- an alias is not optional --------------------------------------- */
{
  let threw = null;
  try {
    sshAcpSpawner("");
  } catch (error) {
    threw = error;
  }
  check(threw instanceof TypeError, "an empty alias must be refused, not spawn a local process");
  console.log("  guard: an empty alias throws");
}

console.log("");
if (problems.length > 0) {
  console.error(`ssh test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`ssh test: all ${checks} assertions passed`);
