/**
 * The macOS status bar's one switch.
 *
 * The surface lives in a separate process and can outlive a page, so whether it
 * is on cannot be a browser preference: it is Host state. This op is the only
 * way the panel asks about it, and the answer includes *why* it is not running
 * when the helper could not be built — a switch that silently refuses is worse
 * than one that explains.
 *
 * It reads no agent store, so it deliberately skips the environment guard: the
 * status item is about this Mac, not about whichever machine the panel is
 * pointed at.
 *
 * @module dsh-session-hub/ops/menubar
 */

import { defineOp } from "./op.js";

export const menubarOps = [
  defineOp({
    name: "menubar",
    store: false,
    async handle(payload, ctx, host) {
      const control = typeof host.menubar === "function" ? host.menubar() : host.menubar;
      if (control === null || control === undefined) {
        return { ok: false, error: "session-hub is not active" };
      }
      const action = typeof payload?.action === "string" ? payload.action : "status";
      if (action === "status") return { ok: true, ...control.status() };
      if (action === "enable" || action === "disable") {
        return await control.setEnabled(action === "enable");
      }
      return { ok: false, error: `unknown menubar action: ${action}` };
    },
  }),
];
