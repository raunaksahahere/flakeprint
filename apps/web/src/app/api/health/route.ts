import { NextResponse } from 'next/server';
import { DETECTOR_VERSION } from '@flakeprint/core';
import { getConfig } from '@/lib/config';
import { health } from '@/lib/github';

export const dynamic = 'force-dynamic';

/** Liveness + health signals. No secrets, no user data. */
export function GET() {
  let configured = true;
  try {
    getConfig();
  } catch {
    configured = false;
  }
  const errorRate = health.requests ? health.errors / health.requests : 0;
  const limited = health.rateLimit !== undefined && health.rateLimit.remaining === 0;
  const status = !configured ? 'misconfigured' : limited ? 'rate-limited' : errorRate > 0.2 ? 'degraded' : 'ok';
  return NextResponse.json(
    { status, detector: DETECTOR_VERSION, configured, github: { requests: health.requests, errors: health.errors, retries: health.retries, rateLimit: health.rateLimit ?? null, lastError: health.lastError ?? null } },
    { status: configured ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
