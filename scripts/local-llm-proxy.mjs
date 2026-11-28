#!/usr/bin/env node
// Bearer-token gate in front of a local Ollama, so only Flakeprint (LOCAL_LLM_KEY) can use it through a tunnel.
// Only POST /api/chat is forwarded, and always to LOCAL_LLM_MODEL, so callers cannot pull or run other models.
// Usage: LOCAL_LLM_KEY=... node scripts/local-llm-proxy.mjs   (env: PORT=8787, OLLAMA_URL, LOCAL_LLM_MODEL)
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

const KEY = process.env.LOCAL_LLM_KEY;
if (!KEY || KEY.length < 32) throw new Error('Set LOCAL_LLM_KEY to a random secret of at least 32 characters (openssl rand -hex 32).');
const OLLAMA = (process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
const MODEL = process.env.LOCAL_LLM_MODEL ?? 'minicpm5-1b';
const PORT = Number(process.env.PORT ?? 8787);
const MAX_BODY = 1_000_000;

const digest = (s) => createHash('sha256').update(s).digest();
const authorized = (h) => timingSafeEqual(digest(h ?? ''), digest(`Bearer ${KEY}`));
const send = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
  if (!authorized(req.headers.authorization)) return send(res, 401, { error: 'unauthorized' });
  if (req.method !== 'POST' || req.url !== '/api/chat') return send(res, 404, { error: 'not found' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY) return send(res, 413, { error: 'body too large' });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return send(res, 400, { error: 'invalid JSON' });
  }
  try {
    const up = await fetch(`${OLLAMA}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, model: MODEL, stream: false, keep_alive: -1 }) });
    res.writeHead(up.status, { 'content-type': 'application/json' }).end(await up.text());
  } catch (e) {
    send(res, 502, { error: `ollama unreachable: ${e.message}` });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`local-llm-proxy on http://127.0.0.1:${PORT} -> ${OLLAMA} (${MODEL})`));
