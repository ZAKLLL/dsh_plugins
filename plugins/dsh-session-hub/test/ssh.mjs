/**
 * The SSH transport.
 *
 * Every remote fact this plugin has — where a machine's `$HOME` is, which stores
 * exist there, which sessions are running — travels as **one quoted word**
 * through `ssh host sh -c '<script>'`. Two properties are pinned here because
 * both have bitten elsewhere in this plugin:
 *
 *   Quoting. `ssh` joins its arguments with spaces and the remote login shell
 *     re-splits them, so a script containing a space has to arrive as a single
 *     argv element. `shq` is read back through a real `/bin/sh` rather than
 *     compared to a string this test also wrote.
 *
 *   Bytes. A session store can be zstd-framed, so stdout is collected as a
 *     Buffer with no encoding; a utf8-decoding helper here would quietly corrupt
 *     every frame it touched.
 *
 * No network and no ssh: `ssh` is replaced by a fixture on `PATH` that prints the
 * argv it was handed, which is what makes the quoting a checked fact.
 *
 *   node test/ssh.mjs
 */

import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bracketed, shq, sshExec, sshText, unwrapBracketed } from "../ssh.js";

let checks = 0;
const problems = [];
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

/** One `shq()` word as the remote shell would see it, or null when unquoted. */
function unquote(word) {
  if (!word.startsWith("'") || !word.endsWith("'")) return null;
  return word.slice(1, -1).replace(/'\\''/g, "'");
}

/** Run a whole ssh command line the way the remote login shell would. */
function remoteShell(command) {
  return execFileSync("/bin/sh", ["-c", command], { encoding: "utf8" });
}

/* ---- shorthand quoting ---------------------------------------------- */
{
  check(shq("plain") === "'plain'", "a plain word is one quoted word");
  check(shq("") === "''", "an empty word is still a word, not nothing");
  check(shq(42) === "'42'", "and a number is stringified rather than concatenated raw");
  check(shq("it's") === `'it'\\''s'`, "a quote inside is closed, escaped and reopened");

  // Not decoration: the whole remote half travels as argv through a shell, so
  // the test reads `shq`'s output back through a real `sh -c` and compares. A
  // payload that survives is the difference between reading a machine's sessions
  // and running something else there.
  for (const payload of ["/home/zakl/zakl_jvs", "/home/o'brien/my work", "a && rm -rf /; echo", "$HOME/`id`", 'quote"and\'both', "line\nbreak"]) {
    const seen = remoteShell(`printf '%s' ${shq(payload)}`);
    check(seen === payload, `a shell must read ${JSON.stringify(payload)} back verbatim, got ${JSON.stringify(seen)}`);
  }
  console.log("  shq: hostile payloads round-trip through a real /bin/sh");
}

/* ---- rc noise has to be separable from the answer ------------------- */
{
  const { mark, command } = bracketed("echo the-real-answer");
  check(command.includes(shq(mark)), "the sentinel is a quoted word, so nothing can split it");
  check(command.indexOf(mark) !== command.lastIndexOf(mark), "and it appears on both sides of the payload");
  check(command.includes("( echo the-real-answer )"), `the payload runs in a subshell: ${command}`);

  // The measured case this exists for: a login rc prints a motd, a version
  // manager's banner, a `git status`, and the probe must still read only its own
  // answer.
  const noisy = remoteShell(`echo "Welcome to the machine"; ${command}`);
  check(unwrapBracketed(mark, noisy) === "the-real-answer", `rc noise must not reach the answer: ${JSON.stringify(noisy)}`);

  // And the subshell is load-bearing: a probe script that ends in `exit 0` (so a
  // missing store does not fail the whole ssh) would otherwise kill the shell
  // before the closing sentinel was printed, turning a good answer into none.
  const exiting = bracketed("echo before; exit 0; echo after");
  const out = remoteShell(exiting.command);
  check(unwrapBracketed(exiting.mark, out) === "before", `an early exit must still be bracketed: ${JSON.stringify(out)}`);

  check(unwrapBracketed(mark, "no sentinel here") === null, "a stream with no sentinels is no answer");
  check(unwrapBracketed(mark, `${mark}\nonly one`) === null, "and neither is a stream with only one");
  check(unwrapBracketed(mark, `${mark}\n  padded  \n${mark}`) === "  padded  ", "the payload's own whitespace is kept");
  console.log("  bracketed: rc noise and an early exit both still yield the payload");
}

/* ---- the invocation itself ------------------------------------------ */
{
  // A fixture `ssh` on PATH that prints its own argv, one element per line, and
  // exits non-zero when the remote command says `fail`. This is what lets the
  // argv be asserted without a network.
  const fixtureDir = mkdtempSync(join(tmpdir(), "dsh-session-hub-ssh-"));
  const fixture = join(fixtureDir, "ssh");
  writeFileSync(
    fixture,
    ["#!/bin/sh", 'for arg in "$@"; do printf "ARG|%s\\n" "$arg"; done', 'case "$*" in *fail*) exit 3;; esac', "exit 0", ""].join("\n"),
    "utf8",
  );
  chmodSync(fixture, 0o755);
  const previousPath = process.env.PATH;
  process.env.PATH = `${fixtureDir}:${previousPath}`;
  try {
    const result = await sshExec("envy13", "printf '%s' \"$HOME\"");
    const argv = result.stdout
      .toString("utf8")
      .split("\n")
      .filter((line) => line.startsWith("ARG|"))
      .map((line) => line.slice(4));
    check(result.code === 0, `a successful call reports exit 0, got ${result.code}`);
    check(Buffer.isBuffer(result.stdout), "stdout is a Buffer, so a zstd frame cannot be decoded as text by accident");
    check(argv.includes("-o"), "the shared options are passed as separate words");
    check(argv.includes("BatchMode=yes"), "never an interactive password prompt");
    check(argv.includes("ConnectTimeout=8"), "with a bounded connect, so a dead machine is not a hang");
    check(argv.includes("ControlMaster=auto"), "reusing one multiplexed connection per machine");
    check(argv[argv.length - 2] === "envy13", `the alias is the second to last word, got ${argv[argv.length - 2]}`);
    const script = unquote(argv[argv.length - 1].slice("sh -c ".length));
    check(script === "printf '%s' \"$HOME\"", `the script arrives as one remote word: ${argv[argv.length - 1]}`);
    check(argv[argv.length - 1].startsWith("sh -c "), "and it is run by a plain sh, not a login shell, unless asked");

    // A login shell is opt-in: it costs a login and any noise the rc prints, and
    // it is the only way to see a command an interactive rc puts on PATH.
    const logged = await sshExec("envy13", "command -v claude", { login: true });
    const loggedArgv = logged.stdout.toString("utf8").split("\n").filter((line) => line.startsWith("ARG|")).map((line) => line.slice(4));
    check(
      loggedArgv[loggedArgv.length - 1].startsWith('exec "$SHELL" -lic '),
      `login:true must wrap it in a login shell: ${loggedArgv[loggedArgv.length - 1]}`,
    );

    // A non-zero exit is a *result*, not an exception: probing an agent that is
    // not installed, or reading a file that is not there, both exit non-zero and
    // both are answers.
    const failed = await sshExec("envy13", "this would fail");
    check(failed.code === 3, `a non-zero exit is reported, not thrown: ${failed.code}`);

    const text = await sshText("envy13", "echo hi");
    check(text.code === 0 && text.stdout.includes("ARG|"), "sshText is the same call, decoded");
    console.log("  sshExec: one remote word, shared options, opt-in login, non-zero is a result");
  } finally {
    process.env.PATH = previousPath;
  }
}

console.log("");
if (problems.length > 0) {
  console.error(`ssh test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`ssh test: all ${checks} assertions passed`);
