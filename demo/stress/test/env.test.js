// Deterministic stand-ins for real-world flakiness, driven by the run index and environment that
// `flakeprint stress` sets, so the demo always shows the same result.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const run = Number(process.env.FLAKEPRINT_STRESS_RUN ?? '1');

test('order total is stable', () => {
  assert.equal([3, 4, 5].reduce((a, b) => a + b, 0), 12);
});

test('cache warm-up race (flaky)', () => {
  // Loses the race on every second run: same code, same environment, different result.
  assert.ok(run % 2 === 1, `cache not warm after 50ms (stress run ${run})`);
});

test('invoice date uses local midnight (timezone dependent)', () => {
  // Bug: formats a UTC timestamp with the local date. Passes only where TZ is UTC.
  const d = new Date(Date.UTC(2026, 10, 28, 22, 30));
  assert.equal(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`, '2026-11-28');
});
