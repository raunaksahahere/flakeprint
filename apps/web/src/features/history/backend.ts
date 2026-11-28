import 'server-only';

/** Optional Flakeprint backend (backend/ on Render) — where AI explanations run. Its API is public. */
export function backendConfig(env: Record<string, string | undefined> = process.env): { url: string } | undefined {
  const url = env.FLAKEPRINT_BACKEND_URL?.replace(/\/+$/, '');
  return url && /^https?:\/\//.test(url) ? { url } : undefined;
}

export interface AiExplanation {
  ai: { summary: string; hypotheses: Array<{ cause: string; supportingEvidence: string[]; evidenceAgainst: string[]; likelihood: string }>; investigationSteps: string[]; suggestedChanges?: string[]; confidence: string; caveats: string[] } | null;
  disclaimer: string;
  model?: string;
  servedBy?: string;
  refused?: boolean;
  cached?: boolean;
  aiStatus?: 'up' | 'down';
}

export async function askBackend(cfg: { url: string }, repo: string, facts: unknown): Promise<AiExplanation | { error: string }> {
  try {
    const res = await fetch(`${cfg.url}/api/v1/explain`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo, facts }), cache: 'no-store', signal: AbortSignal.timeout(120_000) });
    const body = (await res.json().catch(() => ({}))) as AiExplanation & { error?: string };
    return res.ok ? body : { error: body.error ?? `backend returned ${res.status}` };
  } catch (e) {
    return { error: `backend unreachable: ${(e as Error).message}` };
  }
}

/** POST JSON to a public backend endpoint. Errors and timeouts come back as `{ error }`. */
export async function postBackend<T extends object>(cfg: { url: string }, path: string, body: unknown, timeoutMs = 20_000): Promise<T | { error: string }> {
  try {
    const res = await fetch(`${cfg.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    return res.ok ? json : { error: `${json.error ?? 'request failed'} (backend returned ${res.status})` };
  } catch (e) {
    return { error: `backend unreachable: ${(e as Error).message}` };
  }
}
