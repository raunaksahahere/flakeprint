/**
 * Header of every repository sub-page: back to the project overview and where you are. The
 * pages themselves are in the left rail.
 */
export function RepoNav({ owner, repo, current }: { owner: string; repo: string; current: string }) {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  return (
    <nav aria-label="repository" className="repo-crumbs no-print">
      <a className="tab-pill pill-dark" href={base}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M13 8H3M3 8L7.5 3.5M3 8L7.5 12.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>{repo} Overview</span>
      </a>
      <span className="repo-crumbs-path">
        <a href="/repos">Projects</a> / <a href={base}>{owner}/{repo}</a> / <b aria-current="page">{current}</b>
      </span>
    </nav>
  );
}
