import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFY_POLICY, analyze, applyPolicy, badgeJson, buildTestStats, eventsFromReport, issueBody, parseTargets, payload, renderDigest, sendNotifications } from '../src/index.ts';
import { SHA_A, SHA_B, shard } from './helpers.ts';

describe('notifications', () => {
  it('parses targets and rejects non-https', () => {
    expect(parseTargets('slack=https://hooks.slack.com/x\nhttps://example.com/hook')).toEqual([
      { channel: 'slack', url: 'https://hooks.slack.com/x' },
      { channel: 'generic', url: 'https://example.com/hook' },
    ]);
    expect(() => parseTargets('slack=http://insecure')).toThrow();
  });

  it('notifies only first-time transitions', () => {
    const first = analyze([shard({ runId: 1, attempt: 1, tests: { a: 'F' } }), shard({ runId: 1, attempt: 2, tests: { a: 'P' } })], { repo: 'acme/app', sha: SHA_A });
    expect(eventsFromReport(first, 'u').map((e) => e.event)).toEqual(['new-flake']);
    const again = analyze(
      [shard({ sha: SHA_B, runId: 1, attempt: 1, tests: { a: 'F' } }), shard({ sha: SHA_B, runId: 1, attempt: 2, tests: { a: 'P' } }), shard({ runId: 5, attempt: 1, tests: { a: 'F' } }), shard({ runId: 5, attempt: 2, tests: { a: 'P' } })],
      { repo: 'acme/app', sha: SHA_A },
    );
    expect(eventsFromReport(again, 'u')).toEqual([]); // known flake: quiet
  });

  it('policy filters, dedupes and summarises bursts', () => {
    const n = (i: number) => ({ event: 'new-flake' as const, key: `k${i}`, title: `t${i}`, text: 'x', severity: 'warning' as const });
    expect(applyPolicy([n(1), n(1)], DEFAULT_NOTIFY_POLICY)).toHaveLength(1);
    expect(applyPolicy([n(1)], DEFAULT_NOTIFY_POLICY, new Set(['k1']))).toHaveLength(0);
    const burst = applyPolicy([1, 2, 3, 4, 5, 6, 7].map(n), DEFAULT_NOTIFY_POLICY);
    expect(burst).toHaveLength(1);
    expect(burst[0]!.title).toContain('7 test reliability events');
    expect(applyPolicy([{ ...n(1), event: 'recovery' }], DEFAULT_NOTIFY_POLICY)).toHaveLength(0);
  });

  it('payloads never ping @channel and neutralise markup', () => {
    const msg = { event: 'new-flake' as const, key: 'k', title: '<!channel> @here test', text: '<b>x</b>', severity: 'warning' as const };
    expect(JSON.stringify(payload(msg, 'slack'))).not.toMatch(/<!channel>|[^​]@here/);
    expect((payload(msg, 'discord') as any).allowed_mentions).toEqual({ parse: [] });
    expect((payload(msg, 'teams') as any)['@type']).toBe('MessageCard');
  });

  it('sends and reports failures without throwing', async () => {
    const f = (async (url: string) => (url.includes('bad') ? Promise.reject(new Error('down')) : new Response('ok'))) as unknown as typeof fetch;
    const r = await sendNotifications([{ channel: 'slack', url: 'https://ok' }, { channel: 'generic', url: 'https://bad' }], [{ event: 'new-flake', key: 'k', title: 't', text: 'x', severity: 'info' }], f);
    expect(r.map((x) => x.ok)).toEqual([true, false]);
  });
});

describe('badge, digest, issue body', () => {
  it('badge', () => {
    expect(badgeJson(0, 10)).toMatchObject({ message: '0 of 10', color: 'brightgreen' });
    expect(badgeJson(12, 100).color).toBe('red');
  });
  it('digest', () => {
    const shards = [shard({ runId: 1, attempt: 1, tests: { a: 'F', b: 'P' } }), shard({ runId: 1, attempt: 2, tests: { a: 'P', b: 'P' } })];
    const stats = buildTestStats(shards);
    const md = renderDigest({ repo: 'acme/app', from: '2026-11-01T00:00:00Z', to: '2026-11-08T00:00:00Z', stats, health: (s) => (s.flipCommits ? 'flaky' : 'healthy'), owners: () => ['@acme/qa'], issues: [{ number: 3, title: 'Flaky test: a', url: 'u', createdAt: '2026-10-01T00:00:00Z', assignees: [], acknowledged: false }], slaDays: 14 });
    expect(md).toContain('<!-- flakeprint:digest -->');
    expect(md).toMatch(/\| 1 \| 1 \| 0 \| 0 \|/);
    expect(md).toContain('#3 Flaky test: a');
    expect(md).toContain('acme/qa: 1');
  });
  it('issue body has the marker and evidence', () => {
    const r = analyze([shard({ runId: 1, attempt: 1, tests: { a: 'F' } }), shard({ runId: 1, attempt: 2, tests: { a: 'P' } })], { repo: 'acme/app', sha: SHA_A });
    const b = issueBody(r.findings[0]!, ['@acme/qa']);
    expect(b).toContain(`<!-- flakeprint:test:${r.findings[0]!.idHash} -->`);
    expect(b).toContain('run 1 attempt 2');
  });
});
