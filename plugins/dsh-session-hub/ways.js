/**
 * The ways one session can be opened, derived from declarations — never a list.
 *
 * This was `openWaysFor` inside `ops/chat.js`, and it is all that survived the
 * ACP removal: the chat way went with the ACP servers it started, and what is
 * left is what a terminal and an application can do.
 *
 *   `canFocus` says the session is running somewhere that can be brought to the
 *   front. That way comes **first** when it exists: a session already open
 *   somewhere is one you go back to, and it is the only way that works for an
 *   agent which refuses a second client while it runs.
 *
 *   `remote` is the *machine's* half of the terminal way, and it exists for one
 *   case: an adapter that declares `clientOwned` — a session that belongs to an
 *   application on its own machine rather than to a process a terminal can
 *   start. Locally that application is right here and the panel hands the
 *   session to it; remotely there is no such window on this side, and there is
 *   no CLI to resume a DSH session with either. Offering "resume in a terminal"
 *   there would be a button whose only possible answer is no — measured, not
 *   assumed: clicking it on a DSH row on an ssh machine produced exactly that,
 *   in a screenshot.
 *
 * @param {object|null|undefined} adapter
 * @param {object} card
 * @param {{canFocus?: boolean, remote?: boolean}} [options]
 * @returns {Array<{id: string, label: string}>}
 */
export function openWaysFor(adapter, card, { canFocus = false, remote = false } = {}) {
  const ways = [];
  if (canFocus === true) ways.push({ id: "focus", label: "focus", target: card?.jump?.label ?? null });

  const owned = adapter?.clientOwned === true && remote === true;
  // The same default the Host applies: an adapter with no plan can still be
  // opened in a terminal, so that way exists for every agent.
  for (const step of adapter?.openPlan?.(card) ?? [{ kind: "terminal" }]) {
    if (step.kind === "app") ways.push({ id: "app", label: step.label ?? "app" });
    if (step.kind === "terminal" && !owned) ways.push({ id: "terminal", label: "terminal" });
  }
  return ways;
}
