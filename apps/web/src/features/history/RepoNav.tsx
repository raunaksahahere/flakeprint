const TABS = [
  ['', 'Overview'],
  ['/tests?state=flaky', 'Flaky'],
  ['/tests?state=broken', 'Broken'],
  ['/tests', 'All tests'],
  ['/analytics', 'Analytics'],
  ['/runs', 'Runs'],
  ['/setup', 'Setup'],
] as const;

export function RepoNav({ owner, repo, current }: { owner: string; repo: string; current: string }) {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  return (
    <nav aria-label="repository" className="tabs">
      <a href="/repos">Repositories</a> / <b>{owner}/{repo}</b>:{' '}
      {TABS.map(([path, label]) => (
        <a key={label} href={base + path} aria-current={current === label ? 'page' : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}
