/**
 * dsh-open-here — Browser half.
 *
 * One job, no UI: learn from the Host half that a directory was asked for, then
 * do the two things only the Client can do — put that path in the Workspace
 * registry, and bring it on screen.
 *
 * The recipe is the one `dsh-session-hub` already uses for 「在 DSH 打开」: look
 * the path up in `workspaces.list` so an existing Workspace is never registered
 * twice, `workspaces.create({ path })` only when it is new, then
 * `uiWorkspace.openWorkspace(id)`, which reuses a blank Session in that
 * Workspace or starts one and shows it.
 *
 * Two things here were decided by measurement, not taste:
 *
 *   - **Long poll, never a timer.** The first version ticked every 800ms; this
 *     renderer throttles timers to roughly one per *minute* even with the DSH
 *     window frontmost, so `dso` could sit in the inbox for a minute. A held
 *     `fetch` is not a timer: the Host answers it the instant a request file
 *     lands, so the round trip is bounded by the Host, not by the page.
 *   - **The loop and its listeners belong to the module, not to a generation.**
 *     A row that contributes no UI is not materialized again when a
 *     recomposition settles, so anything armed in `ctx.effect` dies with that
 *     generation. The faces below are refreshed by whatever generation mounts
 *     and deliberately kept when one is disposed.
 *
 * @module dsh-open-here/client
 */

window.__ModuleLoader__.load({
  id: "dsh-open-here",
  factory() {
    const ROUTE = "/api/open-here";

    /** How long one held request waits before it is answered empty. */
    const WAIT_MS = 20000;

    /** After a transport failure, do not hammer a Host that is not answering. */
    const BACKOFF_MS = 5000;

    const basename = (path) => path.split("/").filter(Boolean).pop() ?? path;

    /** Faces refreshed by every generation; null until one mounts. */
    const faces = { uiWorkspace: null, workspaces: null };

    let started = false;
    let warned = false;

    async function call(op, payload) {
      const response = await fetch(ROUTE, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, ...payload }),
      });
      if (!response.ok) throw new Error(`open-here ${op}: HTTP ${response.status}`);
      const body = await response.json().catch(() => null);
      if (body?.ok !== true) throw new Error(body?.error ?? `open-here ${op} failed`);
      return body;
    }

    /** Turn one path into the Workspace that is on screen. */
    async function openRequest(request) {
      const uiWorkspace = faces.uiWorkspace;
      const workspaces = faces.workspaces;
      if (uiWorkspace === null || workspaces === null) {
        throw new Error("DSH workspace registry or navigation is unavailable");
      }

      const path = request.path;
      let workspaceId;
      let created = false;

      const items = workspaces.list?.getSnapshot?.().items;
      if (Array.isArray(items)) {
        workspaceId = items.find((item) => item.path === path)?.workspaceId;
      }
      if (workspaceId === undefined && typeof workspaces.create === "function") {
        const view = await workspaces.create({ path });
        workspaceId = view?.workspaceId ?? view?.id;
        created = true;
      }
      if (workspaceId === undefined) throw new Error(`no DSH workspace for ${path}`);

      await uiWorkspace.openWorkspace(workspaceId);
      return { workspaceId, created };
    }

    /** Open one request and tell the Host how it went (that is the debug trail). */
    async function deliver(request) {
      try {
        const result = await openRequest(request);
        await call("report", {
          path: request.path,
          status: result.created ? "created" : "reused",
          workspaceId: result.workspaceId,
          title: basename(request.path),
        }).catch(() => void 0);
      } catch (error) {
        await call("report", {
          path: request.path,
          status: "error",
          error: String(error?.message ?? error),
        }).catch(() => void 0);
      }
    }

    /** The standing long poll. Never returns; the page carries it for its life. */
    async function follow() {
      for (;;) {
        try {
          const body = await call("wait", { timeoutMs: WAIT_MS });
          const request = body?.request;
          if (request !== undefined && request !== null) await deliver(request);
          warned = false;
        } catch (error) {
          // A Host without this plugin answers 401/404 forever; say it once and
          // keep the cadence slow instead of spinning.
          if (!warned) {
            warned = true;
            console.warn(`dsh-open-here: ${String(error?.message ?? error)}`);
          }
          await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS));
        }
      }
    }

    /** A single immediate take: `dso` brings the window forward, so focus counts. */
    async function kick() {
      if (faces.uiWorkspace === null || faces.workspaces === null) return;
      try {
        const body = await call("take");
        const request = body?.request;
        if (request !== undefined && request !== null) await deliver(request);
      } catch {
        /* The standing poll reports transport trouble; this one stays quiet. */
      }
    }

    function start() {
      if (started) return;
      started = true;
      void follow();
      window.addEventListener("focus", () => void kick());
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void kick();
      });
    }

    function apply(ctx) {
      for (const name of ["uiWorkspace", "workspaces"]) {
        ctx.inject([name], (scoped) => {
          const read = () => scoped[name] ?? null;
          faces[name] = read();
          scoped.effect(() => {
            faces[name] = read();
            // No cleanup: a disposed generation must not disarm the poller.
            return () => void 0;
          }, `dsh-open-here: ${name} face`);
        });
      }

      ctx.effect(() => {
        start();
        return () => void 0;
      }, "dsh-open-here: poller");
    }

    return { name: "dsh-open-here", apply };
  },
});
