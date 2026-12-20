import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, isTerminal, assertTransition } from '../src/lib/signal-state.ts';
import { bearer, roleFor, allowed, safeEqual } from '../src/lib/auth.ts';
import { RateLimiter } from '../src/lib/rate-limit.ts';

test('signal state machine', () => {
  assert.ok(canTransition('WAITING', 'CONFIRMED'));
  assert.ok(canTransition('ACTIVE', 'TP1_HIT'));
  assert.ok(canTransition('TP1_HIT', 'TP2_HIT'));
  assert.ok(!canTransition('CONFIRMED', 'TP1_HIT'));
  assert.ok(!canTransition('SL_HIT', 'ACTIVE'));
  for (const s of ['TP3_HIT', 'SL_HIT', 'INVALIDATED', 'EXPIRED'] as const) assert.ok(isTerminal(s));
  assert.throws(() => assertTransition('EXPIRED', 'ACTIVE'));
});

test('auth roles', async () => {
  const t = { sender: 's'.repeat(20), viewer: 'v'.repeat(20), admin: 'a'.repeat(20) };
  assert.equal(await roleFor('s'.repeat(20), t), 'sender');
  assert.equal(await roleFor('a'.repeat(20), t), 'admin');
  assert.equal(await roleFor('x'.repeat(20), t), null);
  assert.equal(await roleFor(null, t), null);
  assert.equal(await roleFor('anything-long-enough', {}), null); // unset secrets never match
  assert.ok(allowed('admin', 'sender')); assert.ok(!allowed('viewer', 'sender')); assert.ok(!allowed(null, 'viewer'));
  assert.equal(bearer('Bearer ' + 'k'.repeat(20)), 'k'.repeat(20));
  assert.equal(bearer('Bearer short'), null);
  assert.ok(await safeEqual('abc', 'abc')); assert.ok(!(await safeEqual('abc', 'abd')));
});

test('rate limiter', () => {
  const r = new RateLimiter(2, 1000);
  assert.ok(r.allow('a', 0)); assert.ok(r.allow('a', 1)); assert.ok(!r.allow('a', 2));
  assert.ok(r.allow('b', 2)); assert.ok(r.allow('a', 1001));
});
