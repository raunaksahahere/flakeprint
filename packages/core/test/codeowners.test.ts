import { describe, expect, it } from 'vitest';
import { ownersFor, parseCodeowners, teamsOf } from '../src/index.ts';

const rules = parseCodeowners(`
# default
*                @acme/everyone
*.js             @js-owner
/docs/           @acme/docs   # trailing comment
apps/**/test/    @acme/qa
/src/payments/   @acme/payments @alice
src/payments/legacy.ts
`);

describe('CODEOWNERS', () => {
  it('last matching rule wins', () => {
    expect(ownersFor(rules, 'README.md')).toEqual(['@acme/everyone']);
    expect(ownersFor(rules, 'lib/a.js')).toEqual(['@js-owner']);
    expect(ownersFor(rules, 'docs/guide/x.md')).toEqual(['@acme/docs']);
    expect(ownersFor(rules, 'apps/web/test/a.test.ts')).toEqual(['@acme/qa']);
    expect(ownersFor(rules, 'src/payments/card.ts')).toEqual(['@acme/payments', '@alice']);
    expect(ownersFor(rules, 'src/payments/legacy.ts')).toEqual([]); // explicitly unowned
  });
  it('anchoring', () => {
    expect(ownersFor(rules, 'other/docs/x.md')).toEqual(['@acme/everyone']);
  });
  it('teams', () => expect(teamsOf(['@acme/payments', '@alice'])).toEqual(['@acme/payments']));
});
