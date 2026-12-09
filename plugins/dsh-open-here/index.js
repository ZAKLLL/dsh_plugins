/**
 * dsh-open-here — Host half.
 *
 * Answers one question for the Browser half: "did somebody just ask to open a
 * directory here?" The request itself never travels over this route — a shell
 * command cannot reach it, because every `/api` route is fenced by the browser
 * launch token and its signed cookie (measured: `POST /api/jvs-console` from a
 * terminal answers 401). So the shell drops a file, and this half harvests it.
 *
 *   shell (`dso .`)  →  ~/.dsh/open-here/requests/<ts>.req   (content: the path)
 *   Browser half     →  POST /api/open-here {op:"take"} every ~800ms
 *   this half        →  newest request, then deletes the whole batch
 *
 * The newest file wins on purpose: two `dso` calls a second apart mean the
 * second one is where the person wants to end up, not a queue to drain in order.
 *
 * Nothing here opens a workspace. Registering and switching belong to the
 * Client (`workspaces.create` + `uiWorkspace.openWorkspace`), which this half
 * cannot reach; the Browser half does that and reports the outcome back through
 * `op:"report"`, which lands in state.json for whoever debugs a failed open.
 *
 * @module dsh-open-here
 */

import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export const name = "dsh-open-here";

/** The route is served by the connection's Fetch owner, so this is required. */
export const inject = ["connection"];

const ROUTE = "/api/open-here";

/** `~/.dsh/open-here` — beside the other DSH state, and created lazily. */
const ROOT = join(homedir(), ".dsh", "open-here");
const REQUESTS = join(ROOT, "requests");
const STATE = join(ROOT, "state.json");

/** Requests older than this are dropped instead of replayed at next boot. */
const STALE_MS = 10 * 60 * 1000;

/**
 * The counters a person needs when a `dso` "did nothing".
 *
 * `polls` proves the Browser half is alive at all; without it the shell half
 * looks innocent and the plugin looks broken. `lastRequest` is what was taken,
 * `lastReport` is what the Client managed to do with it.
 */
const state = {
  polls: 0,
  lastPollAt: null,
  lastRequest: null,
  lastReport: null,
  errors: [],
};

let stateWrite = Promise.resolve();

/** Best effort: the counters are diagnostics, never a reason to fail a poll. */
function publish() {
  stateWrite = stateWrite
    .then(async () => {
      await fs.mkdir(ROOT, { recursive: true, mode: 0o700 });
      await fs.writeFile(STATE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    })
    .catch(() => void 0);
  return stateWrite;
}

function remember(error) {
  const message = String(error?.message ?? error);
  state.errors = [...state.errors, { at: new Date().toISOString(), message }].slice(-10);
}

/**
 * Read the newest request and clear the batch.
 *
 * A path is only returned when it is absolute and still a directory: the shell
 * writes whatever the person typed, and a stale file must not resurrect a
 * directory that has since been deleted or unmounted.
 *
 * @returns {Promise<{path: string, at: string} | null>} the request, if any.
 */
async function take() {
  let names;
  try {
    names = await fs.readdir(REQUESTS);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    remember(error);
    return null;
  }

  const files = names.filter((entry) => entry.endsWith(".req"));
  if (files.length === 0) return null;

  const stamped = [];
  for (const entry of files) {
    const file = join(REQUESTS, entry);
    try {
      const stat = await fs.stat(file);
      stamped.push({ file, mtimeMs: stat.mtimeMs });
    } catch {
      /* Gone between readdir and stat: somebody else's problem. */
    }
  }
  stamped.sort((a, b) => b.mtimeMs - a.mtimeMs);

  let request = null;
  for (const { file, mtimeMs } of stamped) {
    let content = "";
    try {
      content = await fs.readFile(file, "utf8");
    } catch (error) {
      remember(error);
    }
    try {
      await fs.unlink(file);
    } catch {
      /* Already gone. */
    }
    if (request !== null) continue;
    const path = content.split("\n")[0].trim();
    if (path === "" || !isAbsolute(path)) {
      remember(new Error(`ignored request without an absolute path: ${JSON.stringify(path)}`));
      continue;
    }
    if (Date.now() - mtimeMs > STALE_MS) {
      remember(new Error(`ignored stale request for ${path}`));
      continue;
    }
    try {
      const stat = await fs.stat(path);
      if (!stat.isDirectory()) {
        remember(new Error(`ignored non-directory request for ${path}`));
        continue;
      }
    } catch (error) {
      remember(error);
      continue;
    }
    request = { path, at: new Date(mtimeMs).toISOString() };
  }

  if (request !== null) state.lastRequest = request;
  return request;
}

/**
 * Long-poll waiters.
 *
 * The first design had the browser poll every 800ms. Measured on this machine
 * that cadence does not survive: the renderer is throttled to one timer tick
 * per *minute* even with the DSH window frontmost, so `dso` could sit for a
 * minute. A pending `fetch` is not a timer, though — a response delivered by
 * the network arrives whenever the Host sends it. So the Browser half holds one
 * request open, and this half answers it the moment a request file lands.
 */
const waiters = new Set();

function wakeWaiters() {
  for (const waiter of [...waiters]) void waiter();
}

/**
 * Answer with the next request, or after `timeoutMs` with nothing.
 *
 * File arrivals come through `fs.watch`; a slow sweep covers a missed event
 * (FSEvents coalescing, a directory replaced under us).
 *
 * @param {number} timeoutMs - how long to hold the response open.
 * @returns {Promise<{path: string, at: string} | null>} the request, if any.
 */
async function waitForRequest(timeoutMs) {
  const first = await take();
  if (first !== null) return first;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      waiters.delete(check);
      resolve(value);
    };
    const check = async () => {
      if (settled) return;
      const request = await take();
      if (request !== null) finish(request);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    waiters.add(check);
  });
}

async function handle(payload) {
  const op = payload?.op ?? "take";
  if (op === "take") {
    state.polls += 1;
    state.lastPollAt = new Date().toISOString();
    const request = await take();
    await publish();
    return { ok: true, request };
  }
  if (op === "wait") {
    const requested = Number(payload?.timeoutMs);
    const timeoutMs = Number.isFinite(requested) ? Math.min(Math.max(requested, 1000), 30000) : 20000;
    state.polls += 1;
    state.lastPollAt = new Date().toISOString();
    const request = await waitForRequest(timeoutMs);
    await publish();
    return { ok: true, request };
  }
  if (op === "report") {
    state.lastReport = {
      at: new Date().toISOString(),
      path: typeof payload.path === "string" ? payload.path : null,
      status: typeof payload.status === "string" ? payload.status : "unknown",
      workspaceId: typeof payload.workspaceId === "string" ? payload.workspaceId : null,
      error: typeof payload.error === "string" ? payload.error : null,
    };
    await publish();
    return { ok: true };
  }
  if (op === "ping") {
    return { ok: true, root: ROOT, requests: REQUESTS, state };
  }
  return { ok: false, error: `unknown op: ${op}`, supported: ["take", "wait", "report", "ping"] };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function apply(ctx) {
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
          try {
            return json(await handle(payload));
          } catch (error) {
            remember(error);
            return json({ ok: false, error: String(error?.message ?? error) }, 500);
          }
        },
      });
    } catch (error) {
      // Left behind by an older generation of this plugin: the route outlives
      // it, and the new generation answers through the same one.
      const message = String(error?.message ?? error);
      if (!message.includes("already registered")) throw error;
    }

    return () => {
      try {
        if (typeof dispose === "function") dispose();
      } catch {
        /* Already gone. */
      }
    };
  }, "open-here: /api route");

  ctx.effect(() => {
    fs.mkdir(REQUESTS, { recursive: true, mode: 0o700 }).catch((error) => remember(error));

    // React to a request file the moment it lands: a long-poll answered on the
    // next sweep would put a second of latency on every `dso`.
    let watcher = null;
    try {
      watcher = fs.watch(REQUESTS, () => wakeWaiters());
      watcher.on?.("error", () => void 0);
    } catch (error) {
      remember(error);
    }
    // The sweep covers a missed FSEvents notification and a watcher that could
    // not be created at all. It costs one readdir per second, on the Host.
    const sweep = setInterval(() => wakeWaiters(), 1000);

    return () => {
      clearInterval(sweep);
      try {
        watcher?.close();
      } catch {
        /* Already gone. */
      }
    };
  }, "open-here: inbox watcher");
}
