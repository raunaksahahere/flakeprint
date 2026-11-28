import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyze, buildResults, countResults, jobKey, parseJUnitXml, settingsKey, DEFAULT_NOTIFY_POLICY } from '@flakeprint/core';
import type { AttemptShard, TestSettings } from '@flakeprint/core';
import { Api } from '../../src/api.ts';
import { runDigest } from '../../src/digest.ts';
import { syncFlakeIssues } from '../../src/issues.ts';
import { tmp } from './gitfixture.ts';

const settings: TestSettings = { workflow: 'ci.yml', job: 'test', os: 'Linux', arch: 'X64' };
function mk(sha: string, runId: number, attempt: number, outcome: 'P' | 'F', at: string): AttemptShard {
  const results = buildResults([parseJUnitXml(`<testsuite name="s"><testcase classname="c" name="t" file="t.test.ts">${outcome === 'F' ? '<failure message="boom"/>' : ''}</testcase></testsuite>`)]);
  const run = `https://github.com/acme/app/actions/runs/${runId}`;
  return { attempt: { schema: 'flakeprint.attempt/v1', detectorVersion: 't', repo: 'acme/app', sha, ref: 'refs/heads/main', event: 'push', runId: String(runId), runAttempt: attempt, workflow: 'ci.yml', job: 'test', jobKey: jobKey(settings), settings, settingsKey: settingsKey(settings), links: { run, attempt: `${run}/attempts/${attempt}` }, testOutcome: outcome === 'F' ? 'failure' : 'success', recordedAt: at, counts: countResults(results), reports: [] }, results };
}

function mockApi(issues: any[]) {
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  const f = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://api.test', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    if (method === 'GET' && path.startsWith('/repos/acme/app/issues?labels=flakeprint&')) return Response.json(issues);
    if (method === 'GET' && path.includes('/comments')) return Response.json([]);
    if (method === 'GET' && path.startsWith('/repos/acme/app/issues?labels=flakeprint-digest')) return Response.json([{ number: 1, body: '<!-- flakeprint:digest -->' }]);
    if (method === 'POST' && path === '/repos/acme/app/issues') return Response.json({ number: 50, html_url: 'https://github.com/acme/app/issues/50', node_id: 'I_1' });
    if (method === 'POST' && path === '/repos/acme/app/labels') return new Response('{"message":"exists"}', { status: 422 });
    return Response.json({});
  }) as unknown as typeof fetch;
  return { api: new Api({ apiUrl: 'https://api.test', token: 't', fetchImpl: f, sleep: async () => {} }), calls };
}

const SHA = 'a'.repeat(40);
const report = analyze([mk(SHA, 1, 1, 'F', '2026-11-01T00:00:00Z'), mk(SHA, 1, 2, 'P', '2026-11-01T00:01:00Z')], { repo: 'acme/app', sha: SHA });

describe('flaky-test issues', () => {
  it('creates one issue per flaky test with owners and project item', async () => {
    const { api, calls } = mockApi([]);
    const added: string[] = [];
    const r = await syncFlakeIssues({ api, repo: 'acme/app', findings: report.findings, owners: () => ['@alice', '@acme/qa'], assignOwners: true, projectItem: async (id) => void added.push(id) });
    expect(r).toEqual([{ number: 50, action: 'created' }]);
    const post = calls.find((c) => c.method === 'POST' && c.path === '/repos/acme/app/issues')!;
    expect(post.body.title).toBe('Flaky test: t');
    expect(post.body.assignees).toEqual(['alice']);
    expect(post.body.labels).toEqual(['flakeprint']);
    expect(added).toEqual(['I_1']);
  });

  it('comments on (and reopens) the existing issue instead of opening another', async () => {
    const f = report.findings[0]!;
    const { api, calls } = mockApi([{ number: 7, title: 'Flaky test: t', body: `<!-- flakeprint:test:${f.idHash} -->\nold`, state: 'closed', created_at: '2026-10-01T00:00:00Z', html_url: 'u' }]);
    const r = await syncFlakeIssues({ api, repo: 'acme/app', findings: report.findings, owners: () => [], assignOwners: false });
    expect(r).toEqual([{ number: 7, action: 'reopened' }]);
    expect(calls.some((c) => c.method === 'PATCH' && c.path === '/repos/acme/app/issues/7' && c.body.state === 'open')).toBe(true);
    expect(calls.find((c) => c.method === 'POST' && c.path === '/repos/acme/app/issues/7/comments')!.body.body).toContain('Flaky again');
  });
});

describe('digest', () => {
  it('closes verified recoveries, labels overdue issues, posts the digest and computes the badge', async () => {
    const shards = [mk(SHA, 1, 1, 'F', '2026-11-01T00:00:00Z'), mk(SHA, 1, 2, 'P', '2026-11-01T00:01:00Z')];
    for (let i = 0; i < 12; i++) shards.push(mk((i + 2).toString(16).padStart(40, '0'), 10 + i, 1, 'P', `2026-11-${String(10 + i).padStart(2, '0')}T00:00:00Z`));
    const f = report.findings[0]!;
    const { api, calls } = mockApi([
      { number: 7, title: 'Flaky test: t', body: `<!-- flakeprint:test:${f.idHash} -->`, created_at: '2026-11-01T00:00:00Z', html_url: 'u7' },
      { number: 8, title: 'Flaky test: other', body: '<!-- flakeprint:test:ffff0000ffff0000 -->', created_at: '2026-10-01T00:00:00Z', html_url: 'u8', assignees: [] },
    ]);
    const ws = tmp();
    mkdirSync(join(ws, '.flakeprint'));
    writeFileSync(join(ws, '.flakeprint/quarantine.yml'), 'entries:\n  - test: "x::y::z"\n    reason: r\n    owner: "@a"\n    approver: "@b"\n    since: 2026-11-01\n    expires: 2026-11-10\n');
    const r = await runDigest({ api, repo: 'acme/app', workspace: ws, shards, slaDays: 14, recoveryRuns: 10, now: new Date('2026-11-28T00:00:00Z'), dryRun: false, policy: DEFAULT_NOTIFY_POLICY, quarantineFile: '.flakeprint/quarantine.yml' });
    expect(r.closed).toEqual([7]);
    expect(r.overdue).toEqual([8]);
    expect(r.issue).toEqual({ number: 50, url: 'https://github.com/acme/app/issues/50' });
    expect(calls.some((c) => c.method === 'PATCH' && c.path === '/repos/acme/app/issues/1' && c.body.state === 'closed')).toBe(true);
    expect(r.badge.label).toBe('flaky tests');
    expect(r.notifications.map((n) => n.event).sort()).toEqual(['escalation', 'quarantine-expiry']);
    expect(r.markdown).toContain('weekly digest');
  });
});
