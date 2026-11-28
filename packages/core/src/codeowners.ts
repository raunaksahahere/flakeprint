/**
 * CODEOWNERS (GitHub syntax): later rules win, `#` comments, gitignore-style patterns.
 * Returns owners such as `@org/team` or `@user`, or an empty list.
 */
export interface OwnerRule {
  pattern: string;
  owners: string[];
  re: RegExp;
}

function globToRe(pattern: string): RegExp {
  let p = pattern.trim();
  const anchored = p.startsWith('/') || p.slice(0, -1).includes('/');
  if (p.startsWith('/')) p = p.slice(1);
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!;
    if (c === '*') {
      if (p[i + 1] === '*') {
        re += p[i + 2] === '/' ? '(?:.*/)?' : '.*';
        i += p[i + 2] === '/' ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // A pattern matches the path itself or anything below it.
  return new RegExp(`${anchored ? '^' : '(?:^|/)'}${re}(?:/.*)?$`);
}

export function parseCodeowners(text: string): OwnerRule[] {
  const rules: OwnerRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const [pattern, ...owners] = line.split(/\s+/);
    if (!pattern || pattern.startsWith('!') || pattern.startsWith('[')) continue;
    rules.push({ pattern, owners: owners.filter((o) => /^@|@/.test(o)), re: globToRe(pattern) });
  }
  return rules;
}

export function ownersFor(rules: OwnerRule[], file: string): string[] {
  const path = file.replace(/^\.?\//, '');
  for (let i = rules.length - 1; i >= 0; i--) if (rules[i]!.re.test(path)) return rules[i]!.owners;
  return [];
}

/** Teams are `@org/team`; individuals map to themselves. */
export function teamsOf(owners: string[]): string[] {
  return owners.filter((o) => o.includes('/'));
}
