import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { defineRpcContract, type BbPluginApi, type PluginTurnFailedEvent } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { inspect, redeem } from "./codex";
import { eligible } from "./policy";
const exec = promisify(execFile);
const contract = defineRpcContract({ status: { input: z.null(), output: z.unknown() } });
type Operation = { id: string; threadId: string; requestId: string; phase: string; at: number; outcome?: string };
type State = { reserved: number; operations: Operation[]; lastDecision: string };
export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: { type: "boolean", label: "Authorize automatic reset", default: false },
    threads: { type: "string", label: "Authorized thread IDs (comma separated)", default: "" },
    accountEmail: { type: "string", label: "Exact local Codex account email", default: "" },
    beforeHours: { type: "number", label: "Natural recovery must be less than this many hours away", default: 2 },
    maxResets: { type: "number", label: "Maximum total resets (reserved attempts included)", default: 1 },
    expiresAt: { type: "string", label: "Authorization expires at (ISO timestamp)", default: "" }
  });
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;
  const read = async (): Promise<State> => (await bb.storage.kv.get<State>("state")) ?? { reserved: 0, operations: [], lastDecision: "not-run" };
  const write = (s: State) => bb.storage.kv.set("state", s);
  const status = async () => ({ policy: await settings.get(), state: await read(), limitations: ["local server-host Codex only", "no Account Pooler", "no automatic goal resume", "unknown outcomes require manual review"] });
  const decide = async (reason: string) => { const s = await read(); s.lastDecision = reason; await write(s); bb.log.info(reason); };
  async function handle(event: PluginTurnFailedEvent) {
    const p = await settings.get();
    if (!p.enabled || !p.threads.split(/[\s,]+/).includes(event.threadId)) return;
    if (event.errorInfo?.category !== "rate-limit" && event.errorInfo?.httpStatusCode !== 429) return;
    if (event.originPluginId !== null) return decide("plugin-origin-not-supported");
    let s = await read();
    if (s.operations.some(o => o.requestId === event.requestId)) return;
    if (s.operations.some(o => o.phase === "reserved" || o.phase === "unknown")) return decide("unresolved-redemption-needs-review");
    const thread = await bb.sdk.threads.get({ threadId: event.threadId });
    if (thread.providerId !== "codex" || thread.status !== "error" || thread.archivedAt || thread.deletedAt) return decide("thread-not-eligible");
    if (!thread.environmentId) return decide("missing-environment");
    const environment = await bb.sdk.environments.get({ environmentId: thread.environmentId });
    const config = await bb.sdk.system.config();
    if (environment.hostId !== config.primaryHostId) return decide("remote-host-not-supported");
    const poolRaw = await exec(process.env.BB_CLI || "bb", ["pool", "status", "--json"], { timeout: 10000, maxBuffer: 1048576 });
    const pool = z.object({ routing: z.object({ codex: z.boolean() }), parent: z.unknown().optional() }).parse(JSON.parse(poolRaw.stdout));
    if (pool.routing.codex || pool.parent != null) return decide("account-pool-not-supported");
    const current = await inspect();
    if (current.email !== p.accountEmail) return decide("account-mismatch");
    const denied = eligible(p, event.threadId, s.reserved, current.recovery, Date.now());
    if (denied || !current.blocked || current.credits < 1) return decide(denied || "no-applicable-reset");
    const latest = await bb.sdk.threads.get({ threadId: event.threadId });
    if (latest.status !== "error" || latest.updatedAt !== thread.updatedAt) return decide("thread-changed");
    const fresh = await settings.get();
    if (JSON.stringify(fresh) !== JSON.stringify(p)) return decide("authorization-changed");
    const op: Operation = { id: randomUUID(), threadId: event.threadId, requestId: event.requestId, phase: "reserved", at: Date.now() };
    s.reserved++; s.operations = [...s.operations.slice(-99), op]; await write(s);
    try {
      op.outcome = await redeem(op.id, p.accountEmail);
      op.phase = "finished"; await write(s);
      const after = await inspect();
      if (after.email !== p.accountEmail || after.blocked || !["reset", "alreadyRedeemed"].includes(op.outcome)) return decide("redemption-did-not-confirm-recovery");
      const finalThread = await bb.sdk.threads.get({ threadId: event.threadId });
      if (disposed || !(await settings.get()).enabled || finalThread.status !== "error" || finalThread.updatedAt !== thread.updatedAt) return decide("recovered-but-thread-changed");
      await bb.sdk.threads.retry({ threadId: event.threadId, turnRequestId: event.requestId, sendAt: Date.now() + 2000, reason: "Quota Reset: confirmed recovery" });
      await decide("reset-confirmed-retry-requested");
    } catch (error) {
      if (op.phase === "reserved") op.phase = "unknown";
      await write(s); throw error;
    }
  }
  bb.events.on("turn.failed", event => {
    chain = chain.then(() => disposed ? undefined : handle(event)).catch(async e => { bb.log.error(String(e)); await decide("error: " + String(e).slice(0,300)); });
    return chain;
  });
  bb.rpc.register(contract, { status });
  bb.cli.register({ name: "quota-reset", summary: "Inspect automatic Codex reset policy and operation journal", commands: [{ name: "status", summary: "Show policy and journal", usage: "bb quota-reset status [--json]" }, { name: "inspect", summary: "Read local Codex reset availability without redemption", usage: "bb quota-reset inspect [--json]" }], async run(argv) {
    const args = argv.filter(a => a !== "--json");
    if (args.length !== 1 || !["status", "inspect"].includes(args[0])) return { exitCode: 1, stderr: "Usage: bb quota-reset status|inspect [--json]" };
    const value = args[0] === "inspect" ? await inspect() : await status();
    return { exitCode: 0, stdout: JSON.stringify(value, null, 2) };
  }});
  bb.onDispose(() => { disposed = true; });
}
