import 'server-only';
import { ownersFor, parseCodeowners } from '@flakeprint/core';
import type { GitHubClient } from '@/lib/github';

/** Owner lookup from the repository's CODEOWNERS (GitHub's three locations, first found wins). */
export async function loadOwners(gh: GitHubClient, owner: string, repo: string): Promise<(file: string) => string[]> {
  for (const p of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
    const text = await gh.getTextFile(owner, repo, p);
    if (text !== undefined) {
      const rules = parseCodeowners(text);
      return (file) => (file ? ownersFor(rules, file) : []);
    }
  }
  return () => [];
}
