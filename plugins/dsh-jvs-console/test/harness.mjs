/**
 * Scratch harness: mount the Host half with a fake Cordis context, capture the
 * registered route, and exercise every op. Not shipped.
 */
import { apply, inject } from "../index.js";
import { createServer } from "node:http";

let route = null;
const ctx = {
  effect(fn) {
    const dispose = fn();
    return () => dispose?.();
  },
  connection: {
    fetch: {
      register(spec) {
        route = spec;
        return () => {
          route = null;
        };
      },
    },
  },
};

apply(ctx);
console.log("inject =", inject);
console.log("route =", route?.path, route?.methods);

async function post(payload) {
  const request = { json: async () => payload };
  const response = await route.fetch(request);
  return { status: response.status, body: await response.json() };
}

const catalog = await post({ op: "catalog" });
const groups = (catalog.body.catalog ?? []).map((entry) => entry.group?.zh ?? String(entry.group));
console.log("catalog groups:", groups.join(" / "), "| allowed:", catalog.body.allowed?.length);
console.log("todo/cron present:", groups.some((name) => /待办|Cron/.test(name)));
console.log("sample item:", JSON.stringify(catalog.body.catalog?.[0]?.items?.[0]));

const tunnels = await post({ op: "tunnels" });
console.log("tunnels:", tunnels.body.tunnels.items.map((t) => `${t.name}=${t.running ? "on" : "off"}`).join(" "));

const overview = await post({ op: "overview" });
console.log("overview ok:", overview.body.ok, "| statusError:", overview.body.statusError, "| branch:", overview.body.status?.environment?.branch);

const run = await post({ op: "run", argv: ["status", "--env"] });
console.log("run code:", run.body.code, "ms:", run.body.ms, "| first line:", run.body.stdout.split("\n")[0]);

const files = await post({ op: "files" });
console.log("files:", files.body.items.map((f) => `${f.label?.zh ?? f.label}${f.exists ? "" : "(missing)"}`).join(" / "));

const functions = await post({ op: "functions" });
console.log("functions:", functions.body.items.length, "| first:", JSON.stringify(functions.body.items.slice(0, 3)));

const shown = await post({ op: "function-show", name: "xy_proxy" });
console.log("function-show xy_proxy: code", shown.body.code, "| bytes", shown.body.stdout.length);

const badFn = await post({ op: "function-show", name: "rm_rf" });
console.log("bad function:", JSON.stringify(badFn.body));

console.log(
  "runnable/usage:",
  functions.body.items
    .map((f) => `${f.name}${f.runnable ? "" : "✗"}${f.usage ? `(${f.usage})` : ""}`)
    .join(" "),
);

const fnRun = await post({ op: "function-run", name: "kill_port", argv: ["45999"] });
console.log("function-run kill_port 45999:", fnRun.body.code, JSON.stringify(fnRun.body.stdout.trim()));

const fnNoArgs = await post({ op: "function-run", name: "kill_port", argv: [] });
console.log("function-run kill_port (no args):", fnNoArgs.body.code);

const fnDenied = await post({ op: "function-run", name: "jvs", argv: ["status"] });
console.log("function-run denied:", fnDenied.body.error);

const fnInternal = await post({ op: "function-run", name: "_svc_tunnel" });
console.log("function-run internal:", fnInternal.body.error);

const skills = await post({ op: "skills" });
console.log("skills counts:", JSON.stringify(skills.body.counts));
for (const skill of skills.body.skills) {
  const bad = Object.entries(skill.links).filter(([, state]) => state !== "ok");
  console.log(
    " ",
    skill.id.padEnd(20),
    JSON.stringify(skill.links),
    bad.length > 0 ? `← ${bad.map(([k, v]) => `${k}:${v}`).join(", ")}` : "",
    skill.isLink ? "(external source)" : "",
  );
}
console.log("foreign:", skills.body.foreign.map((f) => `${f.name}@${f.destination}(${f.kind}${f.dangling ? ",dangling" : ""})`).join(" "));
console.log("stale:", JSON.stringify(skills.body.stale));

const skillDoc = await post({ op: "skill-show", id: "jvs" });
console.log("skill-show jvs:", skillDoc.body.ok, "|", skillDoc.body.command, "| bytes", skillDoc.body.stdout?.length);

const badSkill = await post({ op: "skill-show", id: "nope" });
console.log("bad skill:", JSON.stringify(badSkill.body));

const unconfirmed = await post({ op: "skill-sync" });
console.log("skill-sync unconfirmed:", JSON.stringify(unconfirmed.body));

const synced = await post({ op: "skill-sync", confirm: true });
console.log("skill-sync:", synced.body.ok, "| code", synced.body.code, "|", JSON.stringify(synced.body.output), "| counts", JSON.stringify(synced.body.counts));

// The `kill_port` self-guard, exercised the only safe way: hold a port in this
// very process and confirm `function-run` refuses to hand it to the shell.
const victim = createServer((_req, res) => res.end("x"));
await new Promise((resolve) => victim.listen(45997, "127.0.0.1", resolve));
const guarded = await post({ op: "function-run", name: "kill_port", argv: ["45997"] });
console.log("kill_port self-guard:", guarded.body.ok, "|", guarded.body.error);
console.log("victim survived the refusal:", victim.listening === true);
await new Promise((resolve) => victim.close(resolve));

const bad = await post({ op: "run", argv: ["agent"] });
console.log("blocked agent:", bad.body.error);

for (const name of ["todo", "cron"]) {
  const removed = await post({ op: "run", argv: [name, "list"] });
  console.log(`removed ${name}:`, removed.body.error);
}

const badTunnel = await post({ op: "tunnel", action: "start", names: ["nope"] });
console.log("bad tunnel:", badTunnel.body.error);

const unknown = await post({ op: "nope" });
console.log("unknown op:", JSON.stringify(unknown.body));
