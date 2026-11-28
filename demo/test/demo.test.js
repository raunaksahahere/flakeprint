// Deterministic demo — no randomness. The "flaky" test depends only on the GitHub run attempt:
// attempt 1 fails, any re-run attempt passes. Same code, same settings, different result.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const attempt = Number(process.env.GITHUB_RUN_ATTEMPT ?? '1');

export function cartTotal(items) {
  return items.reduce((sum, i) => sum + i.price * i.qty, 0);
}

test('cart total adds line items', () => {
  assert.equal(cartTotal([{ price: 2, qty: 3 }, { price: 5, qty: 1 }]), 11);
});

test('demo flaky: payment webhook arrives before timeout', () => {
  // Simulates a race that loses on the first attempt only.
  assert.ok(attempt >= 2, `webhook not received within 500ms (deterministic demo flake on run attempt ${attempt})`);
});

test('demo control: always broken (applies 10% discount)', () => {
  // Consistently broken on purpose: the expected value is wrong. Flakeprint must call this
  // "broken", never "flaky".
  assert.equal(cartTotal([{ price: 100, qty: 1 }]) * 0.9, 80);
});
