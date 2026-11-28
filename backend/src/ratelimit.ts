/**
 * The public API spends the operator's resources (Gemini quota, GitHub Actions minutes, Jira/Linear
 * issues), so each costly action has an hourly limit per client IP and an hourly limit overall.
 * Signed-in admins are not limited. In memory: limits reset when the service restarts.
 */
export type Bucket = 'ai' | 'stress' | 'ticket' | 'sync' | 'analyze';
export type Limits = Record<Bucket, { perIp: number; total: number }>;

export const DEFAULT_LIMITS: Limits = {
  ai: { perIp: 20, total: 200 },
  stress: { perIp: 3, total: 20 },
  ticket: { perIp: 5, total: 30 },
  sync: { perIp: 20, total: 200 },
  analyze: { perIp: 60, total: 600 },
};

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private limits: Limits = DEFAULT_LIMITS,
    private windowMs = 3600_000,
  ) {}

  /** Records a hit if both limits allow it; otherwise returns the seconds until one frees up. */
  take(bucket: Bucket, ip: string): { ok: true } | { ok: false; retryAfter: number; scope: 'you' | 'everyone' } {
    const now = Date.now();
    const l = this.limits[bucket];
    const keys: Array<[string, number, 'you' | 'everyone']> = [
      [`${bucket}|${ip}`, l.perIp, 'you'],
      [`${bucket}|*`, l.total, 'everyone'],
    ];
    for (const [k, cap, scope] of keys) {
      const recent = (this.hits.get(k) ?? []).filter((t) => t > now - this.windowMs);
      this.hits.set(k, recent);
      if (recent.length >= cap) return { ok: false, retryAfter: Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000)), scope };
    }
    for (const [k] of keys) this.hits.get(k)!.push(now);
    if (this.hits.size > 20_000) for (const [k, v] of this.hits) if (!v.some((t) => t > now - this.windowMs)) this.hits.delete(k);
    return { ok: true };
  }
}
