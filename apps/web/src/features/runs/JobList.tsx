import { Badge } from '@/components/ui';
import type { LiveRunView } from './runview';
import { duration, statusText } from './format';

/** Jobs of one run attempt with their steps, straight from the GitHub Actions API. */
export function JobList({ jobs }: { jobs: LiveRunView['jobs'] }) {
  if (jobs.length === 0) return <p>No jobs yet.</p>;
  return (
    <ul className="jobs">
      {jobs.map((j) => (
        <li key={j.id}>
          <b>{j.html_url ? <a href={j.html_url}>{j.name}</a> : j.name}</b> <Badge>{statusText(j)}</Badge> {duration(j.started_at, j.completed_at)}
          <ol>
            {(j.steps ?? []).map((s) => (
              <li key={s.number}>
                {s.name} — <Badge>{statusText(s)}</Badge> {duration(s.started_at, s.completed_at)}
              </li>
            ))}
          </ol>
        </li>
      ))}
    </ul>
  );
}
