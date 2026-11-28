import 'server-only';
import { notFound } from 'next/navigation';
import { requirePageSession } from '@/features/auth/guard';
import { NotAccessible, requireRepo } from '@/features/repos/repos';
import type { AccessibleRepo } from '@/features/repos/repos';

/** Session + access check shared by every repository page. Anything outside the user ∩ app set is a 404. */
export async function repoPage(params: Promise<{ owner: string; repo: string }>, sub: string) {
  const { owner, repo } = await params;
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) notFound();
  const { gh, cfg, session } = await requirePageSession(`/repos/${owner}/${repo}${sub}`);
  let access: AccessibleRepo;
  try {
    access = await requireRepo(gh, owner, repo);
  } catch (e) {
    if (e instanceof NotAccessible) notFound();
    throw e;
  }
  return { owner, repo, gh, cfg, session, access, base: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` };
}
