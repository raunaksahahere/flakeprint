import { notFound } from 'next/navigation';
import { Badge, Panel, Table } from '@/components/ui';
import { ActionForm } from '@/features/admin/ActionForm';
import { REPO_RE, adminBackend, adminFetch, isAdmin, safeHref } from '@/features/admin/admin';
import type { AdminLogs, AdminRepo, AdminSettings } from '@/features/admin/admin';
import { checkToken, proposeFix, saveSettings, stressRepo, syncRepo } from '@/features/admin/actions';
import { requirePageSession } from '@/features/auth/guard';

export const dynamic = 'force-dynamic';

const when = (t: string | null | undefined) => (t ? t.slice(0, 16).replace('T', ' ') : '—');
const Ext = ({ href, children }: { href: unknown; children: React.ReactNode }) => {
  const h = safeHref(href);
  return h ? <a href={h}>{children}</a> : <>{children}</>;
};

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ repo?: string }> }) {
  const { session } = await requirePageSession('/admin');
  // Do not reveal that the page exists to non-admins.
  if (!isAdmin(session.user.login)) notFound();
  const backend = adminBackend();
  if (!backend) {
    return (
      <>
        <h1>Admin</h1>
        <Panel role="note">
          The admin panel talks to the Flakeprint backend. Set <code>FLAKEPRINT_BACKEND_URL</code> (the backend&apos;s URL) and <code>FLAKEPRINT_ADMIN_KEY</code> (the same value as the backend&apos;s <code>FLAKEPRINT_ADMIN_KEY</code>) in this app&apos;s environment, then redeploy.
        </Panel>
      </>
    );
  }
  const q = (await searchParams).repo;
  const filter = q && REPO_RE.test(q) ? q : undefined;
  const login = session.user.login;
  const [repos, logs, settings] = await Promise.all([
    adminFetch<{ repos?: AdminRepo[] }>(backend, login, 'GET', '/api/v1/admin/repos'),
    adminFetch<Partial<AdminLogs>>(backend, login, 'GET', `/api/v1/admin/logs${filter ? `?repo=${encodeURIComponent(filter)}` : ''}`),
    adminFetch<AdminSettings>(backend, login, 'GET', '/api/v1/admin/settings'),
  ]);
  const repoList = repos.ok ? (repos.body.repos ?? []) : [];

  return (
    <>
      <h1>Admin</h1>
      <p>Backend operations for every repository the backend tracks. Signed in as {login}.</p>

      <h2 id="repos">Repositories</h2>
      {!repos.ok ? (
        <Panel role="alert">Could not load repositories: {repos.error}</Panel>
      ) : !repoList.length ? (
        <Panel>The backend has no repositories yet.</Panel>
      ) : (
        <>
          <Table label="repositories" head={['Repository', 'Tracked', 'Flaky', 'Broken', 'Critical', 'CI minutes lost', 'Last recorded']}>
            {repoList.map((r) => (
              <tr key={r.repo}>
                <td>
                  <a href={`#repo-${r.repo}`}>{r.repo}</a>
                </td>
                <td>{r.tracked}</td>
                <td>{r.flaky}</td>
                <td>{r.broken}</td>
                <td>{r.critical}</td>
                <td>{r.ciMinutesLost}</td>
                <td>{when(r.lastRecordedAt)}</td>
              </tr>
            ))}
          </Table>
          {repoList.map((r) => (
            <section key={r.repo} id={`repo-${r.repo}`} aria-label={r.repo}>
              <h3>{r.repo}</h3>
              <ActionForm action={syncRepo} label="Sync" name={`Sync ${r.repo}`}>
                <input type="hidden" name="repo" value={r.repo} />
              </ActionForm>
              <ActionForm action={stressRepo} label="Run stress" name={`Run stress on ${r.repo}`}>
                <input type="hidden" name="repo" value={r.repo} />
                <label>
                  Runs <input type="number" name="runs" min={1} max={10} step={1} defaultValue={5} required style={{ width: '4em' }} />
                </label>{' '}
                <label>
                  Ref <input type="text" name="ref" defaultValue="main" required maxLength={100} />
                </label>
              </ActionForm>
              <form method="get" action="/admin#logs">
                <input type="hidden" name="repo" value={r.repo} />
                <button type="submit" aria-label={`Logs for ${r.repo}`}>
                  Logs
                </button>
              </form>
              <details>
                <summary>Flaky tests ({r.flakyTests?.length ?? 0})</summary>
                {r.flakyTests?.length ? (
                  <ul>
                    {r.flakyTests.map((t) => (
                      <li key={t.idHash}>
                        <b>{t.name}</b> {t.file ? <code>{t.file}</code> : null} <Badge>{t.health}</Badge> flake rate {t.flakeRate}
                        <ActionForm action={proposeFix} label="Propose fix" name={`Propose fix for ${t.name}`}>
                          <input type="hidden" name="repo" value={r.repo} />
                          <input type="hidden" name="idHash" value={t.idHash} />
                        </ActionForm>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No flaky tests.</p>
                )}
              </details>
            </section>
          ))}
        </>
      )}

      <h2 id="logs">Logs{filter ? `: ${filter}` : ''}</h2>
      {filter ? (
        <p>
          <a href="/admin#logs">Show all repositories</a>
        </p>
      ) : null}
      {!logs.ok ? (
        <Panel role="alert">Could not load logs: {logs.error}</Panel>
      ) : (
        <>
          {logs.body.errors?.length ? (
            <Panel role="alert">
              Some logs could not be loaded:
              <ul>
                {logs.body.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Panel>
          ) : null}
          <h3>Stress runs</h3>
          {logs.body.stressRuns?.length ? (
            <Table label="stress runs" head={['Repository', 'Run', 'Status', 'Conclusion', 'Ref', 'Created']}>
              {logs.body.stressRuns.map((s) => (
                <tr key={`${s.repo}#${s.runId}`}>
                  <td>{s.repo}</td>
                  <td>
                    <Ext href={s.url}>{s.runId}</Ext>
                  </td>
                  <td>{s.status}</td>
                  <td>{s.conclusion ?? '—'}</td>
                  <td>
                    <code>{s.ref}</code>
                  </td>
                  <td>{when(s.createdAt)}</td>
                </tr>
              ))}
            </Table>
          ) : (
            <p>No stress runs.</p>
          )}
          <h3>Fix PRs and issues</h3>
          {logs.body.fixes?.length ? (
            <Table label="fix PRs and issues" head={['Repository', 'Kind', 'Number', 'Title', 'State', 'Created']}>
              {logs.body.fixes.map((f) => (
                <tr key={`${f.repo}#${f.number}`}>
                  <td>{f.repo}</td>
                  <td>{f.kind === 'pr' ? 'PR' : 'issue'}</td>
                  <td>
                    <Ext href={f.url}>#{f.number}</Ext>
                  </td>
                  <td>{f.title}</td>
                  <td>
                    {f.state}
                    {f.draft ? (
                      <>
                        {' '}
                        <Badge>draft</Badge>
                      </>
                    ) : null}
                  </td>
                  <td>{when(f.createdAt)}</td>
                </tr>
              ))}
            </Table>
          ) : (
            <p>No fix PRs or issues.</p>
          )}
        </>
      )}

      <h2 id="settings">Settings</h2>
      {!settings.ok ? (
        <Panel role="alert">Could not load settings: {settings.error}</Panel>
      ) : (
        <>
          <p>
            Stored: <b>{settings.body.stored ? 'yes' : 'no'}</b>
            {settings.body.source ? ` (source: ${settings.body.source})` : ''}.
          </p>
          <ActionForm action={saveSettings} label="Save" name="Save settings">
            <label>
              Max open fix PRs <input type="number" name="fixPrLimit" min={0} max={50} step={1} required defaultValue={settings.body.settings?.fixPrLimit} style={{ width: '4em' }} />
            </label>{' '}
            <label>
              <input type="checkbox" name="autoFix" defaultChecked={settings.body.settings?.autoFix} /> Automatic fixes
            </label>
          </ActionForm>
        </>
      )}

      <h2 id="token">Token check</h2>
      <p>Checks the backend&apos;s GitHub token permissions for a repository.</p>
      {repoList.map((r) => (
        <ActionForm key={r.repo} action={checkToken} label="Check token" name={`Check token for ${r.repo}`}>
          <input type="hidden" name="repo" value={r.repo} />
          {r.repo}
        </ActionForm>
      ))}
    </>
  );
}
