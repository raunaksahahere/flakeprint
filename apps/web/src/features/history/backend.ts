import 'server-only';

/** Optional Flakeprint backend (backend/ on Render) — where AI explanations run. */
export function backendConfig(env: Record<string, string | undefined> = process.env): { url: string; key: string } | undefined {
  const url = env.FLAKEPRINT_BACKEND_URL?.replace(/\/+$/, '');
  const key = env.FLAKEPRINT_BACKEND_KEY;
  return url && key && /^https?:\/\//.test(url) ? { url, key } : undefined;
}

export interface AiExplanation {
  ai: { summary: string; hypotheses: Array<{ cause: string; supportingEvidence: string[]; evidenceAgainst: string[]; likelihood: string }>; investigationSteps: string[]; confidence: string; caveats: string[] } | null;
  disclaimer: string;
  model?: string;
  servedBy?: string;
  refused?: boolean;
  cached?: boolean;
}

export async function askBackend(cfg: { url: string; key: string }, repo: string, facts: unknown): Promise<AiExplanation | { error: string }> {
  try {
    const res = await fetch(`${cfg.url}/api/v1/explain`, { method: 'POST', headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ repo, facts }), cache: 'no-store', signal: AbortSignal.timeout(120_000) });
    const body = (await res.json().catch(() => ({}))) as AiExplanation & { error?: string };
    return res.ok ? body : { error: body.error ?? `backend returned ${res.status}` };
  } catch (e) {
    return { error: `backend unreachable: ${(e as Error).message}` };
  }
}
