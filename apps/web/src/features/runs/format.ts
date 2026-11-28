import type { Finding } from '@flakeprint/core';

export const STATE_LABEL: Record<Finding['state'], string> = {
  'confirmed-flaky': 'confirmed flaky',
  'suspected-flaky': 'suspected flaky',
  'new-failure': 'new failure',
  broken: 'broken',
  recovering: 'recovering',
};

/** GitHub status/conclusion → one word. */
export function statusText(s: { status: string | null; conclusion: string | null }): string {
  return s.status === 'completed' ? (s.conclusion ?? 'completed') : (s.status ?? 'unknown');
}

export function duration(start?: string | null, end?: string | null): string {
  if (!start) return '';
  const ms = (end ? Date.parse(end) : Date.now()) - Date.parse(start);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
