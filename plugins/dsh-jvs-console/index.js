/**
 * dsh-jvs-console — Host half.
 *
 * Exposes the parts of the Zakl Agent repo (`~/zakl_jvs`) that are worth
 * poking at without a terminal, and serves them to the browser half over the
 * shared `/api` Fetch route:
 *
 *   overview  `jvs status --json` (environment / content / memory / system),
 *             plus the live state of every registered `xy_proxy` tunnel.
 *   tunnels   the tunnel registry parsed out of `config/zsh/zaklshell`, with
 *             each local port probed for a listener.
 *   tunnel    start / stop / restart one tunnel (or all of them) through
 *             `xy_proxy`, then re-probe.
 *   run       run one allow-listed `jvs` subcommand and return its output.
 *   catalog   the command chips the panel shows.
 *
 * Everything shells out to the user's own checkout. Nothing here writes inside
 * the repo; the only repository-mutating commands are the `jvs` subcommands a
 * person explicitly clicks (e.g. `todo add`), exactly as if typed in a shell.
 *
 * @module dsh-jvs-console
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readFile, readdir, readlink, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** The Cordis service this plugin requires to publish a browser route. */
export const inject = ["connection"];

/** The one exact Fetch route the client talks to; every call is a POST with an `op`. */
const ROUTE = "/api/jvs-console";

/* ------------------------------------------------------------------ *
 * Fixed environment
 * ------------------------------------------------------------------ */

/** zsh is what `zaklshell` is written for; macOS always has `/bin/zsh`. */
const ZSH = existsSync("/bin/zsh") ? "/bin/zsh" : "zsh";
/** `lib/stats.sh` is bash, so the skill sync has to be sourced by bash. */
const BASH = existsSync("/bin/bash") ? "/bin/bash" : "bash";
/** `lsof` is not always on PATH for a GUI-launched process. */
const LSOF = existsSync("/usr/sbin/lsof") ? "/usr/sbin/lsof" : "lsof";

/** A single shell-out never gets more than this long before it is killed. */
const DEFAULT_TIMEOUT_MS = 60_000;
/** `jvs status` and `lsof` probes answer fast; the short bound keeps polls cheap. */
const FAST_TIMEOUT_MS = 20_000;
/** Per-response output ceiling, so one runaway command cannot flood the browser. */
const MAX_OUTPUT_CHARS = 200_000;

/** The repo root; `JVS_ROOT` overrides it the same way the shell function does. */
function jvsRoot() {
  const configured = typeof process.env.JVS_ROOT === "string" ? process.env.JVS_ROOT.trim() : "";
  return configured === "" ? join(homedir(), "zakl_jvs") : configured;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** Strip SGR/OSC escape sequences and carriage-return redraws from terminal output. */
function stripAnsi(text) {
  return String(text ?? "")
    .replace(/\u001B\][^\u0007]*(\u0007|\u001B\\)/g, "")
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\u001B[@-Z\\-_]/g, "")
    .replace(/\r(?!\n)/g, "\n");
}

/** Single-quote a value for a `sh -c` script. */
function shq(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/** Run a command, never throwing; the outcome is always a plain record. */
async function run(file, args, options = {}) {
  const timeout = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      cwd: options.cwd,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      encoding: "utf8",
      env: process.env,
    });
    return { code: 0, stdout, stderr, ms: Date.now() - started, timedOut: false };
  } catch (error) {
    const code = typeof error?.code === "number" ? error.code : 1;
    return {
      code,
      stdout: typeof error?.stdout === "string" ? error.stdout : "",
      stderr:
        typeof error?.stderr === "string" && error.stderr !== ""
          ? error.stderr
          : String(error?.message ?? error),
      ms: Date.now() - started,
      timedOut: error?.killed === true || error?.signal != null,
    };
  }
}

/** Fold a run record into the wire shape the client renders. */
function shaped(result) {
  const stdout = stripAnsi(result.stdout);
  const stderr = stripAnsi(result.stderr);
  return {
    code: result.code,
    stdout: stdout.length > MAX_OUTPUT_CHARS ? `${stdout.slice(0, MAX_OUTPUT_CHARS)}\n… (输出已截断)` : stdout,
    stderr: stderr.length > MAX_OUTPUT_CHARS ? `${stderr.slice(0, MAX_OUTPUT_CHARS)}\n… (输出已截断)` : stderr,
    ms: result.ms,
    timedOut: result.timedOut === true,
  };
}

/* ------------------------------------------------------------------ *
 * Tunnel registry (`xy_proxy`)
 * ------------------------------------------------------------------ */

/**
 * Read the tunnel registry out of `zaklshell` instead of duplicating it here.
 *
 * The registry is a heredoc inside `_xy_tunnel_registry()`:
 *
 *     _xy_tunnel_registry() {
 *       cat <<'EOF'
 *     xy_pgt       215 vlc-…pgdb.domob-inc.com   5432 15432 pg
 *     EOF
 *     }
 *
 * Columns: name, jump host, target host, remote port, local port, kind.
 * Parsing the shell keeps one source of truth, so a tunnel added to the shell
 * shows up in the panel without touching this plugin.
 *
 * @param root - The repo root.
 */
async function readRegistry(root) {
  const file = join(root, "config", "zsh", "zaklshell");
  const text = await readFile(file, "utf8");
  const lines = text.split(/\r?\n/);
  const tunnels = [];
  let insideFunction = false;
  let insideHeredoc = false;

  for (const line of lines) {
    if (!insideFunction) {
      if (/^\s*_xy_tunnel_registry\s*\(\s*\)\s*\{?/.test(line)) insideFunction = true;
      continue;
    }
    if (!insideHeredoc) {
      if (/<<-?\s*'?"?EOF"?/.test(line)) insideHeredoc = true;
      continue;
    }
    if (/^\s*EOF\s*$/.test(line)) break;
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6) continue;
    const remotePort = Number(parts[3]);
    const localPort = Number(parts[4]);
    if (!Number.isFinite(remotePort) || !Number.isFinite(localPort)) continue;
    tunnels.push({
      name: parts[0],
      jump: parts[1],
      target: parts[2],
      remotePort,
      localPort,
      kind: parts[5],
      url:
        parts[5] === "redis"
          ? `redis://127.0.0.1:${localPort}`
          : `postgresql://<用户名>:<密码>@127.0.0.1:${localPort}/<库名>`,
    });
  }
  return tunnels;
}

/** Listening PIDs on a local TCP port; empty when nothing is bound. */
async function listeningPids(port) {
  const result = await run(LSOF, ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
    timeoutMs: 5_000,
  });
  if (result.code !== 0) return [];
  return result.stdout
    .split(/\s+/)
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
}

/** The registry plus live state, in the order the shell declares it. */
async function tunnelState(root) {
  let tunnels;
  try {
    tunnels = await readRegistry(root);
  } catch (error) {
    return { items: [], registryError: String(error?.message ?? error) };
  }
  const items = await Promise.all(
    tunnels.map(async (tunnel) => {
      const pids = await listeningPids(tunnel.localPort);
      return { ...tunnel, running: pids.length > 0, pids };
    }),
  );
  return { items, registryError: null };
}

/* ------------------------------------------------------------------ *
 * Small tools: shell functions, repo files
 * ------------------------------------------------------------------ */

/**
 * PIDs holding a TCP port, in `kill_port`'s own sense: `lsof -ti tcp:<port>`
 * matches every state, not just LISTEN.
 *
 * Only used as a guard — `function-run` refuses to hand a port to `kill_port`
 * when this very Host owns it, so a typo cannot take the Harness down.
 */
async function portOwners(port) {
  const result = await run(LSOF, ["-nP", `-tiTCP:${port}`], { timeoutMs: 5_000 });
  if (result.code !== 0) return [];
  return result.stdout
    .split(/\s+/)
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
}

/**
 * Parse `zaklshell`'s registration convention: a `# name — description` line
 * immediately above a `name() {` or `alias name=…` definition, with an optional
 * `#   用法: …` line under it.
 *
 * The same convention `zakl_shell ls` reads, so the two never disagree. The
 * usage line is what turns a function row into something the panel can prompt
 * for and run.
 */
function parseFunctions(text) {
  /** `用法: mdv <file.md>   # 用 glow 渲染` — drop the trailing comment. */
  const cleanUsage = (value) => {
    const cut = value.indexOf(" #");
    return (cut === -1 ? value : value.slice(0, cut)).trim();
  };

  const functions = [];
  let pending = null;
  let pendingUsage = null;

  for (const line of text.split(/\r?\n/)) {
    const comment = /^#\s*([A-Za-z_][A-Za-z0-9_]*)\s*—\s*(.*)$/.exec(line);
    if (comment !== null) {
      pending = comment[2].trim();
      pendingUsage = null;
      continue;
    }
    const usage = /^#\s+用法\s*[:：]\s*(.+)$/.exec(line);
    if (usage !== null && pending !== null && pendingUsage === null) {
      pendingUsage = cleanUsage(usage[1]);
      continue;
    }
    const declared = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(\)\s*\{?/.exec(line);
    if (declared !== null) {
      functions.push({
        name: declared[1],
        kind: "function",
        description: pending ?? "",
        usage: pendingUsage,
      });
      pending = null;
      pendingUsage = null;
      continue;
    }
    const alias = /^alias\s+([A-Za-z_][A-Za-z0-9_-]*)=/.exec(line);
    if (alias !== null) {
      functions.push({
        name: alias[1],
        kind: "alias",
        description: pending ?? "",
        usage: pendingUsage,
      });
      pending = null;
      pendingUsage = null;
    }
  }
  return functions;
}

/**
 * Functions the panel refuses to run, even though they are registered.
 *
 * `avpclaude` / `dclaude` / `jvs` all end in launching a Claude session, which
 * behind an HTTP route with no TTY just hangs until the timeout. Everything
 * else in the library is a plain command.
 */
const FUNCTION_DENYLIST = new Set(["avpclaude", "dclaude", "jvs"]);

/**
 * Usage hints for the few registered names whose source carries no `用法:`
 * line. Only a fallback: a parsed usage always wins, so this table cannot
 * shadow what `zaklshell` says about itself.
 */
const FUNCTION_USAGE_FALLBACK = {
  xy_proxy: "xy_proxy [list|status|start|stop|restart|url] [隧道名…]",
  xy_pgt: "xy_pgt [start|status|stop|url]",
  xy_pgt_pre: "xy_pgt_pre [start|status|stop|url]",
  xy_pgt_test: "xy_pgt_test [start|status|stop|url]",
  xy_redis: "xy_redis [start|status|stop|url]",
  cat: "cat <file>",
  zakl_shell: "zakl_shell [ls|show <名>|path|edit|reload]",
};

function isRunnableFunction(name) {
  return !name.startsWith("_") && !FUNCTION_DENYLIST.has(name);
}

/** The repo files worth one click, with existence already resolved. */
function repoFiles(root) {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}_${pad(now.getMonth() + 1)}_${pad(now.getDate())}`;
  const month = `${now.getFullYear()}_${pad(now.getMonth() + 1)}`;
  const candidates = [
    { id: "memory-today", label: { zh: "今日记忆", en: "Today's memory" }, path: join(root, "memory", month, `mem_${stamp}.md`) },
    { id: "memory-overview", label: { zh: "记忆总览", en: "Memory overview" }, path: join(root, "memory", "overview.md") },
    { id: "projects", label: { zh: "项目配置", en: "Projects" }, path: join(root, "config", "projects.json") },
    { id: "agents", label: { zh: "Agent 规则", en: "Agent rules" }, path: join(root, "AGENTS.md") },
    { id: "console-doc", label: { zh: "脚本控制台", en: "Script console" }, path: join(root, "🎛️脚本控制台.md") },
  ];
  return candidates.map((file) => ({ ...file, exists: existsSync(file.path) }));
}

/* ------------------------------------------------------------------ *
 * Skills (this machine's skill registry and its symlink health)
 * ------------------------------------------------------------------ */

/**
 * The destinations `sync_skills_symlinks()` writes to, mirrored exactly from
 * `lib/stats.sh`: `~/.claude/skills`, plus `~/.dsh/skills` when `~/.dsh` exists.
 */
/** Short chip ids for the destinations we know, keyed by the dot-dir above them. */
const SKILL_DESTINATION_IDS = {
  ".claude": "claude",
  ".dsh": "dsh",
  ".codex": "codex",
};

/**
 * The destinations `sync_skills_symlinks()` writes to.
 *
 * Asked of the repo rather than listed again here. This plugin was the third
 * place that needed the list, and the hand-copied versions are exactly how the
 * Codex target went missing for months — so the shell function stays the one
 * source of truth and this just reads it.
 */
async function skillDestinations(root) {
  const result = await run(
    BASH,
    ["-c", `. ${shq(join(root, "lib", "stats.sh"))}; skills_sync_destinations`],
    { cwd: root, timeoutMs: FAST_TIMEOUT_MS },
  );
  if (result.code !== 0) {
    return { list: [], error: stripAnsi(result.stderr).trim() || `退出码 ${result.code}` };
  }

  const list = stripAnsi(result.stdout)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((path) => {
      const parent = basename(dirname(path));
      return { id: SKILL_DESTINATION_IDS[parent] ?? parent.replace(/^\./, ""), path };
    });

  return { list, error: list.length === 0 ? "skills_sync_destinations 没有输出任何目标" : null };
}

/** `name` / `description` out of a `---` frontmatter block; single-line values only. */
function parseFrontmatter(text) {
  const out = { name: null, description: null };
  if (!text.startsWith("---")) return out;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return out;
  for (const line of text.slice(3, end).split(/\r?\n/)) {
    const match = /^(name|description)\s*:\s*(.*)$/.exec(line.trim());
    if (match === null) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value === "" ? null : value;
  }
  return out;
}

/** Every directory under `.agents/skills` that actually holds a `SKILL.md`. */
async function readSkillSources(root) {
  const skillsDir = join(root, ".agents", "skills");
  let entries;
  try {
    entries = await readdir(skillsDir, { withFileTypes: true });
  } catch (error) {
    return { skillsDir, skills: [], error: String(error?.message ?? error) };
  }

  const skills = [];
  for (const entry of entries) {
    const path = join(skillsDir, entry.name);
    const info = await lstat(path).catch(() => null);
    if (info === null) continue;

    const isLink = info.isSymbolicLink();
    const linkTarget = isLink ? await readlink(path).catch(() => null) : null;
    const resolved = isLink ? await realpath(path).catch(() => null) : path;

    let directory = false;
    if (resolved !== null) {
      const followed = await stat(path).catch(() => null);
      directory = followed !== null && followed.isDirectory();
    }
    if (!directory) {
      if (isLink) skills.push({ id: entry.name, path, isLink, linkTarget, broken: true });
      continue;
    }

    const skillFile = join(path, "SKILL.md");
    if (!existsSync(skillFile)) continue;

    let front = { name: null, description: null };
    let readError = null;
    try {
      front = parseFrontmatter(await readFile(skillFile, "utf8"));
    } catch (error) {
      readError = String(error?.message ?? error);
    }

    skills.push({
      id: entry.name,
      name: front.name ?? entry.name,
      description: front.description ?? "",
      path,
      skillFile,
      isLink,
      linkTarget,
      broken: false,
      readError,
    });
  }
  return { skillsDir, skills, error: null };
}

/**
 * How one skill stands at one destination.
 *
 * `shadowed` is the interesting one: a *real* directory with the skill's name
 * exists where the symlink should be, so the tool that reads that destination
 * sees the directory's contents, not the repo's skill — and re-running the sync
 * only drops a nested self-link inside it.
 */
async function skillLinkState(destination, sourcePath) {
  const link = join(destination, basename(sourcePath));
  const info = await lstat(link).catch(() => null);
  if (info === null) return { state: "missing", link, target: null };

  if (info.isSymbolicLink()) {
    const target = await readlink(link).catch(() => null);
    const [realLink, realSource] = await Promise.all([
      realpath(link).catch(() => null),
      realpath(sourcePath).catch(() => null),
    ]);
    if (realLink === null) return { state: "dangling", link, target };
    if (realSource !== null && realLink === realSource) return { state: "ok", link, target };
    return { state: "wrong", link, target };
  }

  if (info.isDirectory()) {
    // A shadowing directory: report whether the sync has been dropping nested
    // self-links into it, which is the fingerprint of this particular mess.
    const nested = await readdir(link, { withFileTypes: true }).catch(() => []);
    const nestedLinks = nested.filter((child) => child.isSymbolicLink()).map((child) => child.name);
    return { state: "shadowed", link, target: null, nestedLinks };
  }

  return { state: "wrong", link, target: null };
}

/** Symlinks under a destination that point into the repo but whose source is gone. */
async function staleSkillLinks(destinations, skillsSrc) {
  const stale = [];
  for (const destination of destinations) {
    const entries = await readdir(destination.path, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isSymbolicLink()) continue;
      const link = join(destination.path, entry.name);
      const target = await readlink(link).catch(() => null);
      if (target === null) continue;
      const owned = target.startsWith(`${skillsSrc}/`) || target.includes("/.agents/skills/");
      if (!owned) continue;
      const followed = await stat(link).catch(() => null);
      if (followed === null || !followed.isDirectory()) {
        stale.push({ name: entry.name, destination: destination.id, path: link, target });
      }
    }
  }
  return stale;
}

/** Entries in a destination that this repo does not own (the person's own skills). */
async function foreignSkillEntries(destinations, ownedNames) {
  const foreign = [];
  for (const destination of destinations) {
    const entries = await readdir(destination.path, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (ownedNames.has(entry.name)) continue;
      const path = join(destination.path, entry.name);
      const info = await lstat(path).catch(() => null);
      if (info === null) continue;
      if (info.isSymbolicLink()) {
        const target = await readlink(path).catch(() => null);
        const alive = (await stat(path).catch(() => null)) !== null;
        foreign.push({ name: entry.name, destination: destination.id, path, kind: "link", target, dangling: !alive });
      } else if (info.isDirectory()) {
        foreign.push({ name: entry.name, destination: destination.id, path, kind: "dir", target: null, dangling: false });
      }
    }
  }
  return foreign;
}

/** The whole skill picture: sources, per-destination link health, and anomalies. */
async function skillState(root) {
  const { list: declared, error: destinationError } = await skillDestinations(root);
  if (destinationError !== null) {
    return {
      skillsDir: join(root, ".agents", "skills"),
      destinations: [],
      skills: [],
      foreign: [],
      stale: [],
      error: `无法解析技能同步目标: ${destinationError}`,
    };
  }

  const destinations = declared.map((destination) => ({
    ...destination,
    exists: existsSync(destination.path),
  }));

  const { skillsDir, skills, error } = await readSkillSources(root);
  if (error !== null) return { skillsDir, destinations, skills: [], foreign: [], stale: [], error };

  const described = [];
  for (const skill of skills) {
    const links = {};
    for (const destination of destinations) {
      if (skill.broken) {
        links[destination.id] = "broken";
        continue;
      }
      const result = await skillLinkState(destination.path, skill.path);
      links[destination.id] = result.state;
      if (result.state === "shadowed") {
        skill.shadowedAt = [...(skill.shadowedAt ?? []), destination.id];
        skill.nestedLinks = result.nestedLinks;
      }
    }
    described.push({ ...skill, links });
  }

  const owned = new Set(described.map((skill) => skill.id));
  const [foreign, stale] = await Promise.all([
    foreignSkillEntries(destinations, owned),
    staleSkillLinks(destinations, skillsDir),
  ]);

  const healthy = described.filter(
    (skill) => Object.values(skill.links).every((value) => value === "ok"),
  ).length;

  return {
    skillsDir,
    destinations,
    skills: described,
    foreign,
    stale,
    error: null,
    counts: {
      skills: described.length,
      healthy,
      unhealthy: described.length - healthy,
      foreign: foreign.length,
      stale: stale.length,
    },
  };
}

/* ------------------------------------------------------------------ *
 * Command catalog
 * ------------------------------------------------------------------ */

/**
 * The chips the panel renders. `argv` is passed to `jvs.sh` verbatim, so every
 * entry is exactly what a person would type after `jvs`.
 *
 * Labels use the Client's `LocalizedText` shape, so the panel resolves them
 * through `ctx.locale.resolveText` instead of shipping two parallel tables.
 *
 * Interactive subcommands (`memory add`, `db register`) are absent on purpose —
 * they need a TTY, so the panel leaves them to a terminal.
 */
const CATALOG = [
  {
    group: { zh: "状态", en: "Status" },
    items: [
      { id: "status", label: { zh: "完整状态", en: "Full status" }, argv: ["status"] },
      { id: "status-env", label: { zh: "环境", en: "Environment" }, argv: ["status", "--env"] },
      { id: "status-memory", label: { zh: "记忆", en: "Memory" }, argv: ["status", "--memory"] },
      { id: "status-platform", label: { zh: "系统", en: "System" }, argv: ["status", "--platform"] },
    ],
  },
  {
    group: { zh: "记忆", en: "Memory" },
    items: [
      { id: "memory-recent", label: { zh: "最近 7 天", en: "Last 7 days" }, argv: ["memory", "search", "-r", "7"] },
      { id: "memory-all", label: { zh: "全部月目录", en: "All months" }, argv: ["memory", "search", "-a", "."] },
    ],
  },
  {
    group: { zh: "SSH", en: "SSH" },
    items: [
      { id: "ssh-local", label: { zh: "本机 Host", en: "Local hosts" }, argv: ["ssh", "list", "local"] },
      { id: "ssh-managed", label: { zh: "仓库模板", en: "Repo templates" }, argv: ["ssh", "list", "managed"] },
      { id: "ssh-both", label: { zh: "对比", en: "Compare" }, argv: ["ssh", "list", "both"] },
    ],
  },
  {
    group: { zh: "其他", en: "More" },
    items: [
      { id: "db-list", label: { zh: "DB 别名", en: "DB aliases" }, argv: ["db", "list"] },
      { id: "ai-usage", label: { zh: "AI 登记", en: "AI registry" }, argv: ["ai-usage", "manage", "list"] },
      { id: "feishu", label: { zh: "飞书授权", en: "Feishu auth" }, argv: ["feishu"] },
      { id: "weekly", label: { zh: "周报入口", en: "Weekly report" }, argv: ["weekly"] },
      { id: "help", label: { zh: "jvs 帮助", en: "jvs help" }, argv: ["help"] },
    ],
  },
];

/**
 * Top-level `jvs` subcommands the `run` op accepts.
 *
 * `agent` / `-n` are excluded: they replace the process with a terminal
 * session, which has no meaning behind an HTTP route and would simply hang.
 */
const ALLOWED_COMMANDS = new Set([
  "help",
  "-h",
  "--help",
  "status",
  "memory",
  "ai-usage",
  "ai_usage",
  "db",
  "db-query",
  "ssh",
  "scripts",
  "shell",
  "feishu",
  "weekly",
]);

/** Max arguments and per-argument length the `run` op accepts. */
const MAX_ARGS = 24;
const MAX_ARG_CHARS = 500;

/* ------------------------------------------------------------------ *
 * Route
 * ------------------------------------------------------------------ */

/**
 * The route's dispatch target lives in one process-global slot rather than in
 * module scope: the connection service owns the route's effect, so a reload
 * leaves the old route alive, and it must read the newest generation's handler
 * through a key both module instances agree on.
 */
const CONSOLE_STATE = Symbol.for("dsh-jvs-console/route-state");

function consoleState() {
  const existing = globalThis[CONSOLE_STATE];
  if (existing !== undefined) return existing;
  const created = { handler: null };
  globalThis[CONSOLE_STATE] = created;
  return created;
}

const OPS = [
  "overview",
  "tunnels",
  "tunnel",
  "run",
  "catalog",
  "functions",
  "function-show",
  "function-run",
  "files",
  "skills",
  "skill-show",
  "skill-sync",
];

async function dispatch(payload) {
  const op = typeof payload?.op === "string" ? payload.op : "overview";
  const root = jvsRoot();
  const jvs = join(root, "jvs.sh");
  const zaklshell = join(root, "config", "zsh", "zaklshell");
  const shellTool = join(root, "config", "zsh", "zakl_shell");

  if (op === "catalog") return { ok: true, catalog: CATALOG, allowed: [...ALLOWED_COMMANDS] };

  if (op === "functions") {
    let text;
    try {
      text = await readFile(zaklshell, "utf8");
    } catch (error) {
      return { ok: false, error: `无法读取 zaklshell: ${String(error?.message ?? error)}` };
    }
    const items = parseFunctions(text).map((entry) => ({
      ...entry,
      usage: entry.usage ?? FUNCTION_USAGE_FALLBACK[entry.name] ?? null,
      runnable: isRunnableFunction(entry.name),
    }));
    return { ok: true, path: zaklshell, items };
  }

  if (op === "function-show") {
    const name = typeof payload?.name === "string" ? payload.name.trim() : "";
    if (name === "") return { ok: false, error: "function-show 需要一个名字" };
    if (!existsSync(shellTool)) return { ok: false, error: `找不到 zakl_shell: ${shellTool}` };

    let text;
    try {
      text = await readFile(zaklshell, "utf8");
    } catch (error) {
      return { ok: false, error: `无法读取 zaklshell: ${String(error?.message ?? error)}` };
    }
    if (!parseFunctions(text).some((entry) => entry.name === name)) {
      return { ok: false, error: `未登记的快捷函数: ${name}` };
    }

    const result = await run(ZSH, [shellTool, "show", name], { cwd: root, timeoutMs: FAST_TIMEOUT_MS });
    return {
      ok: true,
      command: `zakl_shell show ${name}`,
      ...shaped(result),
    };
  }

  /**
   * Run one registered shell function with arguments.
   *
   * The name is checked against the parsed registry and the arguments are
   * quoted individually, so the only thing that reaches the shell script is a
   * known function name plus literal arguments.
   */
  if (op === "function-run") {
    const name = typeof payload?.name === "string" ? payload.name.trim() : "";
    if (name === "") return { ok: false, error: "function-run 需要一个函数名" };

    const raw = Array.isArray(payload?.argv) ? payload.argv : [];
    if (raw.length > MAX_ARGS) return { ok: false, error: `参数过多（最多 ${MAX_ARGS} 个）` };
    if (raw.some((value) => typeof value !== "string")) {
      return { ok: false, error: "argv 必须全是字符串" };
    }
    const argv = raw.map((value) => value.trim()).filter((value) => value !== "");
    if (argv.some((value) => value.length > MAX_ARG_CHARS)) {
      return { ok: false, error: `单个参数过长（最多 ${MAX_ARG_CHARS} 字符）` };
    }

    if (!existsSync(zaklshell)) return { ok: false, error: `找不到 zaklshell: ${zaklshell}` };
    let text;
    try {
      text = await readFile(zaklshell, "utf8");
    } catch (error) {
      return { ok: false, error: `无法读取 zaklshell: ${String(error?.message ?? error)}` };
    }
    if (!parseFunctions(text).some((entry) => entry.name === name)) {
      return { ok: false, error: `未登记的快捷函数: ${name}` };
    }
    if (!isRunnableFunction(name)) {
      return {
        ok: false,
        error: FUNCTION_DENYLIST.has(name)
          ? `${name} 会启动交互式 Claude 会话，面板里执行不了；请在终端运行`
          : `${name} 是内部函数，面板里不直接执行`,
      };
    }

    /**
     * `kill_port` is the one runnable function that destroys processes, and it
     * takes effect with no preview. The port-cleaner card used to refuse to
     * touch this Host; with that card gone the refusal has to live here, or a
     * typo like `kill_port 19387` would take the running Harness down.
     */
    if (name === "kill_port") {
      for (const argument of argv) {
        const port = Number(argument);
        if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
        const owners = await portOwners(port);
        if (owners.includes(process.pid)) {
          return {
            ok: false,
            error: `端口 ${port} 上是当前 Harness 进程（PID ${process.pid}），拒绝执行`,
          };
        }
      }
    }

    const script = `source ${shq(zaklshell)}; ${name}${argv.length > 0 ? ` ${argv.map(shq).join(" ")}` : ""}`;
    const result = await run(ZSH, ["-c", script], { cwd: root, timeoutMs: DEFAULT_TIMEOUT_MS });

    return {
      ok: true,
      command: `${name}${argv.length > 0 ? ` ${argv.join(" ")}` : ""}`,
      argv,
      ...shaped(result),
    };
  }

  if (op === "files") {
    return { ok: true, root, items: repoFiles(root), generatedAt: Date.now() };
  }

  if (op === "skills") {
    const state = await skillState(root);
    if (state.error !== null) return { ok: false, error: `无法读取技能目录: ${state.error}` };
    return { ok: true, root, generatedAt: Date.now(), ...state };
  }

  if (op === "skill-show") {
    const id = typeof payload?.id === "string" ? payload.id.trim() : "";
    if (id === "") return { ok: false, error: "skill-show 需要一个技能名" };

    const { skills } = await readSkillSources(root);
    const skill = skills.find((entry) => entry.id === id && entry.broken !== true);
    if (skill === undefined) return { ok: false, error: `未登记的技能: ${id}` };

    let text;
    try {
      text = await readFile(skill.skillFile, "utf8");
    } catch (error) {
      return { ok: false, error: `无法读取 SKILL.md: ${String(error?.message ?? error)}` };
    }
    return {
      ok: true,
      command: `cat .agents/skills/${id}/SKILL.md`,
      stdout: text,
      stderr: "",
      code: 0,
      ms: 0,
      timedOut: false,
    };
  }

  if (op === "skill-sync") {
    // Run the repo's own routine rather than a second implementation of it, so
    // the panel and `jvs status` can never drift apart.
    const statsScript = join(root, "lib", "stats.sh");
    if (!existsSync(statsScript)) return { ok: false, error: `找不到 lib/stats.sh: ${statsScript}` };
    if (typeof payload?.confirm !== "boolean") {
      return { ok: false, error: "skill-sync 需要 confirm: true" };
    }

    const result = await run(BASH, ["-c", `source ${shq(statsScript)}; sync_skills_symlinks`], {
      cwd: root,
      timeoutMs: FAST_TIMEOUT_MS,
    });

    const state = await skillState(root);
    if (state.error !== null) return { ok: false, error: `同步后无法读取技能目录: ${state.error}` };

    return {
      ok: true,
      command: "sync_skills_symlinks",
      output: stripAnsi(`${result.stdout}${result.stderr}`).trim(),
      code: result.code,
      ms: result.ms,
      timedOut: result.timedOut,
      generatedAt: Date.now(),
      ...state,
    };
  }

  if (op === "overview") {
    const [statusResult, tunnels] = await Promise.all([
      run(jvs, ["status", "--json"], { cwd: root, timeoutMs: FAST_TIMEOUT_MS }),
      tunnelState(root),
    ]);

    let status = null;
    let statusError = null;
    if (statusResult.code === 0) {
      try {
        status = JSON.parse(statusResult.stdout);
      } catch {
        statusError = "无法解析 `jvs status --json` 的输出";
      }
    } else {
      statusError =
        stripAnsi(statusResult.stderr).trim() ||
        stripAnsi(statusResult.stdout).trim() ||
        `jvs status 退出码 ${statusResult.code}`;
    }

    return {
      ok: true,
      root,
      jvsScript: jvs,
      executable: existsSync(jvs),
      generatedAt: Date.now(),
      status,
      statusError,
      tunnels,
    };
  }

  if (op === "tunnels") {
    return { ok: true, generatedAt: Date.now(), tunnels: await tunnelState(root) };
  }

  if (op === "tunnel") {
    const action = payload?.action;
    if (action !== "start" && action !== "stop" && action !== "restart") {
      return { ok: false, error: "action 必须是 start / stop / restart" };
    }

    const requested = Array.isArray(payload?.names)
      ? payload.names.filter((name) => typeof name === "string" && name !== "")
      : [];
    if (!existsSync(zaklshell)) {
      return { ok: false, error: `找不到 zaklshell: ${zaklshell}` };
    }

    let registry;
    try {
      registry = await readRegistry(root);
    } catch (error) {
      return { ok: false, error: `无法解析隧道清单: ${String(error?.message ?? error)}` };
    }
    if (registry.length === 0) return { ok: false, error: "隧道清单为空" };

    const known = new Set(registry.map((tunnel) => tunnel.name));
    const targets = requested.length > 0 ? requested : registry.map((tunnel) => tunnel.name);
    const unknown = targets.filter((name) => !known.has(name));
    if (unknown.length > 0) return { ok: false, error: `未知隧道: ${unknown.join(", ")}` };

    // `xy_proxy` is a zsh function, so it only exists after sourcing the library.
    const script = `source ${shq(zaklshell)}; xy_proxy ${action} ${targets.map(shq).join(" ")}`;
    const result = await run(ZSH, ["-c", script], { cwd: root, timeoutMs: DEFAULT_TIMEOUT_MS });
    const tunnels = await tunnelState(root);

    return {
      ok: true,
      action,
      names: targets,
      command: `xy_proxy ${action} ${targets.join(" ")}`,
      output: stripAnsi(`${result.stdout}${result.stderr}`).trim(),
      code: result.code,
      ms: result.ms,
      timedOut: result.timedOut,
      tunnels,
      generatedAt: Date.now(),
    };
  }

  if (op === "run") {
    const raw = Array.isArray(payload?.argv) ? payload.argv : null;
    if (raw === null || raw.length === 0) return { ok: false, error: "run 需要一个非空的 argv 数组" };
    if (raw.length > MAX_ARGS) return { ok: false, error: `参数过多（最多 ${MAX_ARGS} 个）` };
    if (raw.some((value) => typeof value !== "string")) return { ok: false, error: "argv 必须全是字符串" };
    const argv = raw.map((value) => value.trim()).filter((value) => value !== "");
    if (argv.length === 0) return { ok: false, error: "argv 不能全是空字符串" };
    if (argv.some((value) => value.length > MAX_ARG_CHARS)) {
      return { ok: false, error: `单个参数过长（最多 ${MAX_ARG_CHARS} 字符）` };
    }
    if (!ALLOWED_COMMANDS.has(argv[0])) {
      return { ok: false, error: `不允许的 jvs 子命令: ${argv[0]}`, allowed: [...ALLOWED_COMMANDS] };
    }
    if (!existsSync(jvs)) return { ok: false, error: `找不到 jvs 入口: ${jvs}` };

    const result = await run(jvs, argv, { cwd: root, timeoutMs: DEFAULT_TIMEOUT_MS });
    return {
      ok: true,
      command: `jvs ${argv.join(" ")}`,
      argv,
      ...shaped(result),
      generatedAt: Date.now(),
    };
  }

  return { ok: false, error: `unknown op: ${op}`, supported: OPS };
}

/* ------------------------------------------------------------------ *
 * Plugin
 * ------------------------------------------------------------------ */

export function apply(ctx) {
  consoleState().handler = (payload) => dispatch(payload);

  ctx.effect(() => {
    let dispose = null;
    try {
      dispose = ctx.connection.fetch.register({
        path: ROUTE,
        methods: ["POST"],
        requestBody: "buffered",
        fetch: async (request) => {
          let payload = {};
          try {
            payload = await request.json();
          } catch {
            payload = {};
          }
          // Read the handler at call time: this route may outlive the generation
          // that registered it.
          const handler = consoleState().handler;
          if (handler === null) return json({ ok: false, error: "jvs-console is not active" }, 503);
          try {
            return json(await handler(payload));
          } catch (error) {
            return json({ ok: false, error: String(error?.message ?? error) }, 500);
          }
        },
      });
    } catch (error) {
      const message = String(error?.message ?? error);
      if (!message.includes("already registered")) throw error;
      // Left behind by an older generation; the global slot covers it.
    }

    return () => {
      try {
        if (typeof dispose === "function") dispose();
      } catch {
        /* Already gone. */
      }
    };
  }, "jvs-console: /api route");
}
