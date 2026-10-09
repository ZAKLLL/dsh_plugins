/**
 * The Codex transcript builder.
 *
 * A rollout is not only user and assistant messages: it also carries tool
 * calls, reasoning items, injected environment context, and — the reason this
 * file exists — what the *app* handed the model. Codex delivers a widget's
 * saved state and an MCP app's message as a synthetic `untrusted_input` tool
 * call whose payload rides on the **output** half, so a builder that filters on
 * `response_item` + `payload.type === "message"` drops them without a trace:
 * the panel then shows a conversation in which the model answers a question
 * about a selection nobody can see it was ever told about.
 *
 * Fixtures here are synthetic on purpose. The real rollout that exposed this is
 * a moving file, and these assertions are about the shapes Codex writes, not
 * about one session's content.
 *
 *   node test/codex.mjs
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import codex from "../sources/codex.js";

let checks = 0;
const problems = [];
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

const dir = mkdtempSync(join(tmpdir(), "dsh-session-hub-codex-"));
const file = join(dir, "rollout-2026-10-08T21-22-40-01a11bae-2626-7a73-8579-7acaedf78c88.jsonl");
const WIDGET = "/Users/zakl/.codex/visualizations/2026/10/08/01a11bae-2626-7a73-8579-7acaedf78c88/conversation-ui-demo.html";

const events = [
  {
    timestamp: "2026-10-08T13:22:48.656Z",
    type: "session_meta",
    payload: { id: "01a11bae-2626-7a73-8579-7acaedf78c88", cwd: "/Users/zakl/work_tree_dev", cli_version: "0.162.0-alpha.2", originator: "Codex Desktop" },
  },
  {
    timestamp: "2026-10-08T13:22:49.543Z",
    type: "response_item",
    payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n  <cwd>/Users/zakl/work_tree_dev</cwd>\n</environment_context>" }] },
  },
  {
    timestamp: "2026-10-08T13:22:50.000Z",
    type: "response_item",
    payload: { type: "message", role: "user", content: [{ type: "input_text", text: "你可以在会话流中输出ui是吗" }] },
  },
  {
    timestamp: "2026-10-08T13:22:59.447Z",
    type: "response_item",
    payload: { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "gAAAAAB-secret" },
  },
  {
    timestamp: "2026-10-08T13:23:00.429Z",
    type: "response_item",
    payload: { type: "custom_tool_call", name: "exec", call_id: "call_1", input: "const r = await tools.exec_command({cmd:\"rg -n ui\"});\ntext(r.output);" },
  },
  {
    timestamp: "2026-10-08T13:23:03.929Z",
    type: "response_item",
    payload: { type: "custom_tool_call_output", call_id: "call_1", output: [{ type: "input_text", text: "Script completed" }] },
  },
  {
    timestamp: "2026-10-08T13:23:48.592Z",
    type: "response_item",
    payload: { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "可以，我能输出可视化内容。" }] },
  },
  {
    timestamp: "2026-10-08T13:28:13.125Z",
    type: "response_item",
    payload: {
      type: "message",
      role: "assistant",
      phase: "final_answer",
      content: [{ type: "output_text", text: "\ue200visualize\ue202{\"path\":\"" + WIDGET + "\"}\ue201" }],
    },
  },
  // A widget's saved state: `arguments` is empty, everything rides on the output.
  {
    timestamp: "2026-10-08T13:29:47.404Z",
    type: "response_item",
    payload: { type: "function_call", name: "untrusted_input", arguments: "{}", call_id: "visualization_state_780ea4c1" },
    metadata: { client_authored: false, user_input_order: 6 },
  },
  {
    timestamp: "2026-10-08T13:29:47.404Z",
    type: "response_item",
    payload: {
      type: "function_call_output",
      call_id: "visualization_state_780ea4c1",
      output: [{ type: "input_text", text: JSON.stringify({ path: WIDGET, state: { project: "coffee", committed: true } }) }],
    },
  },
  {
    timestamp: "2026-10-08T13:29:47.500Z",
    type: "response_item",
    payload: { type: "message", role: "user", content: [{ type: "input_text", text: "你能看到我选了什么吗" }] },
  },
  // An app-initiated message: same call, a different payload, plus prose.
  {
    timestamp: "2026-10-08T13:30:00.000Z",
    type: "response_item",
    payload: { type: "function_call", name: "untrusted_input", arguments: "{}", call_id: "untrusted_input_e095e53d" },
  },
  {
    timestamp: "2026-10-08T13:30:00.000Z",
    type: "response_item",
    payload: {
      type: "function_call_output",
      call_id: "untrusted_input_e095e53d",
      output: [
        {
          type: "input_text",
          text: JSON.stringify({
            kind: "message",
            source: "mcp_app",
            sourceId: "session:25c755d3",
            text: "用户已在 IdeasWork Skill 目录中选择 Skill。",
            structuredContent: { skill_selected: true, skill: { id: "262", name: "黄金开场" } },
          }),
        },
      ],
    },
  },
  // Three shapes that must not become a heading: an output with no call before
  // it, one whose payload is not JSON, and one that parses but carries nothing.
  {
    timestamp: "2026-10-08T13:30:10.000Z",
    type: "response_item",
    payload: { type: "function_call_output", call_id: "visualization_state_orphan", output: [{ type: "input_text", text: "{\"state\":{\"project\":\"brand\"}}" }] },
  },
  {
    timestamp: "2026-10-08T13:30:20.000Z",
    type: "response_item",
    payload: { type: "function_call", name: "untrusted_input", arguments: "{}", call_id: "untrusted_input_broken" },
  },
  {
    timestamp: "2026-10-08T13:30:20.000Z",
    type: "response_item",
    payload: { type: "function_call_output", call_id: "untrusted_input_broken", output: [{ type: "input_text", text: "not json at all" }] },
  },
  {
    timestamp: "2026-10-08T13:30:30.000Z",
    type: "response_item",
    payload: { type: "function_call", name: "untrusted_input", arguments: "{}", call_id: "untrusted_input_empty" },
  },
  {
    timestamp: "2026-10-08T13:30:30.000Z",
    type: "response_item",
    payload: { type: "function_call_output", call_id: "untrusted_input_empty", output: [{ type: "input_text", text: "{}" }] },
  },
  {
    timestamp: "2026-10-08T13:30:41.000Z",
    type: "response_item",
    payload: { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "交互组件把状态回传到了会话里。" }] },
  },
];

// Written as JSONL and read back, so the fixture is byte-identical to what the
// walker hands `build` on a real machine.
writeFileSync(file, events.map((event) => JSON.stringify(event)).join("\n") + "\n");
const { readFileSync, statSync } = await import("node:fs");
const parsed = readFileSync(file, "utf8").split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
const stats = statSync(file);
const value = codex.build(file, stats, parsed, false);
const body = value.body;
const lines = body.split("\n");

/** The body between one heading and the next. */
function section(heading) {
  const start = lines.findIndex((line) => line === heading);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
}

check(value.card.sessionId === "01a11bae-2626-7a73-8579-7acaedf78c88", `the thread id must come from session_meta, got ${value.card.sessionId}`);
check(value.card.cwd === "/Users/zakl/work_tree_dev", `cwd must come from session_meta, got ${value.card.cwd}`);
check(value.card.messages === 5, `only user/assistant turns count as messages: two user turns, three assistant turns, got ${value.card.messages}`);
check(value.card.title === "你可以在会话流中输出ui是吗", `the first real user turn is the fallback title, got ${value.card.title}`);

check(!body.includes("environment_context"), "injected environment context must not appear as a user turn");
check(!body.includes("secret"), "a reasoning item must not leak its encrypted payload into the transcript");
check(!body.includes("rg -n ui"), "the tool call's own script must not be dumped into the transcript");

const tools = body.match(/^> tool: `exec`$/gm) ?? [];
check(tools.length === 1, `one tool call, one line, got ${tools.length}`);

const headings = lines.filter((line) => line.startsWith("## "));
check(
  headings.join(" | ") ===
    [
      "## User · 2026-10-08 21:22",
      "## Assistant · 2026-10-08 21:23",
      "## Assistant · 2026-10-08 21:28",
      "## App context · visualization · 2026-10-08 21:29",
      "## User · 2026-10-08 21:29",
      "## App context · mcp_app · 2026-10-08 21:30",
      "## Assistant · 2026-10-08 21:30",
    ].join(" | "),
  `the app context must land where it happened, between the turns around it:\n  ${headings.join("\n  ")}`,
);

const widget = section("## App context · visualization · 2026-10-08 21:29");
check(widget !== null, "a widget's state must produce an App context heading");
check(widget?.includes(WIDGET), `the widget's file must be named, got:\n${widget}`);
check(widget?.includes('"project":"coffee"'), `the selection itself must survive, got:\n${widget}`);
check(widget?.includes('"committed":true'), `and every field the app sent, got:\n${widget}`);
check(widget?.includes("```json"), "the payload must be fenced as JSON, so a Markdown reader does not reflow it");

const app = section("## App context · mcp_app · 2026-10-08 21:30");
check(app !== null, "an app message must produce an App context heading");
check(app?.includes("用户已在 IdeasWork Skill 目录中选择 Skill。"), `the app's own words must be kept as prose, got:\n${app}`);
check(app?.includes('"skill_selected":true'), `and its structured content kept too, got:\n${app}`);

check(!body.includes("visualization_state_orphan"), "an output with no call before it must be ignored");
check(!body.includes("not json at all"), "an unparseable payload must be ignored, not thrown at the caller");
check(
  (body.match(/^## App context/gm) ?? []).length === 2,
  `only the two well-formed payloads become headings, got ${(body.match(/^## App context/gm) ?? []).length}`,
);

// A prefix read can stop mid-pair. The call alone must not produce a heading,
// and the output alone must not either — the second case is checked above.
const truncated = codex.build(file, stats, parsed.slice(0, 9), true);
check(!truncated.body.includes("## App context"), `a lone function_call must not become a heading:\n${truncated.body.split("\n").slice(-6).join("\n")}`);
check(truncated.card.partial === true, "a prefix read must still say it was partial");

console.log("");
if (problems.length > 0) {
  console.error(`codex test: ${problems.length} problem(s) out of ${checks}\n`);
  for (const problem of problems) console.error(`  FAIL: ${problem}`);
  process.exit(1);
}
console.log(`codex test: all ${checks} assertions passed`);
