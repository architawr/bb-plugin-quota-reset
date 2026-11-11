import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";
const response = z.object({ id: z.number().optional(), result: z.unknown().optional(), error: z.object({ message: z.string().optional() }).optional() });
export function rpc(method: string, params: object = {}, expectedEmail?: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    for (const key of ["CODEX_OPENAI_BASE_URL", "CODEX_POOL_AUTH_TOKEN", "OPENAI_API_KEY"]) delete env[key];
    const child = spawn(process.env.CODEX_BIN || "codex", ["app-server", "--stdio"], { env, stdio: ["pipe", "pipe", "pipe"] });
    const lines = createInterface({ input: child.stdout });
    let done = false;
    const finish = (error: Error | null, value?: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lines.close();
      child.kill("SIGTERM");
      const kill = setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 500); kill.unref();
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("Codex RPC timeout; redemption outcome may be unknown")), 20000);
    child.stderr.resume();
    child.on("error", e => finish(e));
    child.on("close", () => finish(new Error("Codex RPC closed before response")));
    child.stdin.on("error", e => finish(e));
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    lines.on("line", line => {
      let raw: unknown; try { raw = JSON.parse(line); } catch { return; }
      const parsed = response.safeParse(raw); if (!parsed.success) return;
      const msg = parsed.data;
      if (msg.id !== 1 && msg.id !== 2 && msg.id !== 3) return;
      if (msg.error) { finish(new Error(msg.error.message || "Codex RPC error")); return; }
      if (msg.id === 1) { send({ method: "initialized" }); if (expectedEmail) send({ id: 3, method: "account/read", params: { refreshToken: false } }); else send({ id: 2, method, params }); }
      if (msg.id === 3) {
        const identity = z.object({ account: z.object({ type: z.literal("chatgpt"), email: z.string() }) }).safeParse(msg.result);
        if (!identity.success || identity.data.account.email !== expectedEmail) { finish(new Error("Account changed before redemption")); return; }
        send({ id: 2, method, params });
      }
      if (msg.id === 2) finish(null, msg.result);
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "bb-quota-reset", version: "0.1.0" }, capabilities: { experimentalApi: true } } });
  });
}
const windowSchema = z.object({ usedPercent: z.number(), resetsAt: z.number().nullable().optional() });
const bucket = z.object({ primary: windowSchema.nullable().optional(), secondary: windowSchema.nullable().optional() });
const limitsSchema = z.object({ rateLimits: bucket, rateLimitsByLimitId: z.record(z.string(), bucket).nullable().optional(), rateLimitResetCredits: z.object({ availableCount: z.number().int().nonnegative() }).nullable().optional() });
export async function inspect() {
  const account = z.object({ account: z.object({ type: z.literal("chatgpt"), email: z.string() }) }).parse(await rpc("account/read", { refreshToken: false }));
  const limits = limitsSchema.parse(await rpc("account/rateLimits/read"));
  const buckets = [limits.rateLimits, ...Object.values(limits.rateLimitsByLimitId || {})];
  const blocked = buckets.flatMap(b => [b.primary, b.secondary]).filter(w => w && w.usedPercent >= 100);
  const recovery = blocked.length && blocked.every(w => w?.resetsAt != null) ? Math.max(...blocked.map(w => w!.resetsAt! * 1000)) : null;
  return { email: account.account.email, credits: limits.rateLimitResetCredits?.availableCount ?? 0, blocked: blocked.length > 0, recovery };
}
export async function redeem(idempotencyKey: string, expectedEmail: string) {
  return z.object({ outcome: z.enum(["reset", "alreadyRedeemed", "noCredit", "nothingToReset"]) }).parse(await rpc("account/rateLimitResetCredit/consume", { idempotencyKey }, expectedEmail)).outcome;
}
