export type Policy = { enabled: boolean; threads: string; accountEmail: string; beforeHours: number; maxResets: number; expiresAt: string };
export function eligible(p: Policy, threadId: string, spent: number, recovery: number | null, now: number): string | null {
  if (!p.enabled) return "disabled";
  if (!p.threads.split(/[\s,]+/).includes(threadId)) return "thread-not-authorized";
  if (!p.accountEmail.trim()) return "account-not-pinned";
  if (!Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= now) return "authorization-expired";
  if (!Number.isInteger(p.maxResets) || p.maxResets < 1 || spent >= p.maxResets) return "budget-exhausted";
  if (!Number.isFinite(p.beforeHours) || p.beforeHours <= 0) return "invalid-threshold";
  if (recovery === null || !Number.isFinite(recovery) || recovery <= now || recovery - now >= p.beforeHours * 3600000) return "outside-time-rule";
  return null;
}
