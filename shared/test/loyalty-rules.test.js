import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cardOf, loyaltyRules } from '../loyalty.js';
import { chancesFor, pickWinners, rafflePhase } from '../raffle.js';

describe('loyalty card', () => {
  it('shows the bottles of a balance', () => {
    const rules = { visitsRequired: 10 };
    assert.deepEqual(cardOf(0, rules), { balance: 0, required: 10, filled: 0, missing: 10, canRedeem: false, extra: 0 });
    assert.equal(cardOf(9, rules).canRedeem, false);
    assert.equal(cardOf(10, rules).canRedeem, true);
    assert.deepEqual([cardOf(13, rules).filled, cardOf(13, rules).extra], [10, 3]);
    assert.deepEqual([cardOf(-2, rules).filled, cardOf(-2, rules).missing], [0, 10]);
  });

  it('a broken rule falls back to its default', () => {
    assert.equal(loyaltyRules(undefined).visitsRequired, 10);
    assert.equal(loyaltyRules({ visitsRequired: 500 }).visitsRequired, 10);
    assert.equal(loyaltyRules({ visitsRequired: 8 }).visitsRequired, 8);
  });
});

describe('raffle', () => {
  it('knows its phase', () => {
    const raffle = { status: 'open', startDate: '2026-12-01', endDate: '2026-12-31' };
    assert.equal(rafflePhase(raffle, '2026-11-30'), 'scheduled');
    assert.equal(rafflePhase(raffle, '2026-12-31'), 'open');
    assert.equal(rafflePhase(raffle, '2027-01-01'), 'ready');
    assert.equal(rafflePhase({ ...raffle, status: 'drawn' }, '2026-11-30'), 'drawn');
  });

  it('counts chances', () => {
    assert.equal(chancesFor(4, 'visits'), 4);
    assert.equal(chancesFor(4, 'client'), 1);
    assert.equal(chancesFor(0, 'visits'), 0);
    assert.equal(chancesFor(0, 'client', true), 1);
  });

  it('every chance weighs the same and nobody wins twice', () => {
    const entries = [{ id: 'a', chances: 1 }, { id: 'b', chances: 3 }];
    // Walks every possible ticket: «a» owns one of the four and «b» the other three.
    const first = [0, 1, 2, 3].map((ticket) => pickWinners(entries, 1, () => ticket)[0].id);
    assert.deepEqual(first, ['a', 'b', 'b', 'b']);
    assert.deepEqual(pickWinners(entries, 5, () => 0).map((e) => e.id), ['a', 'b']);
    assert.equal(entries.length, 2, 'the list is not touched');
  });
});
