import { describe, expect, it } from 'vitest';
import { ACTION_INPUTS } from '@/features/inputs/actionInputs';

describe('Action Inputs page data', () => {
  it('matches action.yml (regenerate with: node scripts/action-inputs.mjs)', async () => {
    // @ts-expect-error plain .mjs script without type declarations
    const { actionInputs } = (await import('../../../../scripts/action-inputs.mjs')) as { actionInputs: () => typeof ACTION_INPUTS };
    expect(ACTION_INPUTS).toEqual(actionInputs());
    expect(ACTION_INPUTS.map((i) => i.name)).toContain('test-outcome');
  });
});
