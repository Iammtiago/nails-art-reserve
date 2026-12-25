import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cardOf, countReturns, goldTicketMessage, isLoyaltyDemo, loyaltyRules, referralGifts, ticketExpiry, ticketPhase } from '../loyalty.js';
import { chancesFor, pickWinners, rafflePhase } from '../raffle.js';

describe('loyalty card', () => {
  const rules = loyaltyRules(undefined);

  it('shows the bottles of a balance and the prizes it reaches', () => {
    assert.deepEqual(cardOf(0, rules), { balance: 0, required: 10, filled: 0, missing: 10, full: false, extra: 0, options: [] });
    assert.deepEqual(cardOf(4, rules).options, []);
    assert.deepEqual(cardOf(9, rules).options.map((o) => o.at), [5]);
    assert.deepEqual(cardOf(10, rules).options.map((o) => o.at), [5, 10]);
    assert.deepEqual([cardOf(13, rules).filled, cardOf(13, rules).extra], [10, 3]);
    assert.deepEqual([cardOf(-2, rules).filled, cardOf(-2, rules).missing], [0, 10]);
  });

  it('a broken rule falls back to its default', () => {
    assert.equal(cardOf(0, loyaltyRules({ prizes: [{ at: 500, reward: 'x' }] })).required, 10);
    assert.equal(cardOf(0, loyaltyRules({ prizes: [{ at: 8, reward: 'x' }] })).required, 8);
    assert.equal(loyaltyRules({ referralEvery: 0 }).referralEvery, 0, 'zero is «off», not broken');
    assert.equal(loyaltyRules({ ticketMonths: 0 }).ticketMonths, 1);
  });

  it('is a demo until its first day', () => {
    assert.deepEqual(['', undefined, 'pronto', '2026-12-25'].map((d) => isLoyaltyDemo(d, '2026-12-24')), [true, true, true, true]);
    assert.equal(isLoyaltyDemo('2026-12-24', '2026-12-24'), false);
  });

  it('counts a return up to the last day of the period', () => {
    const opts = { returnDays: 30 };
    assert.equal(countReturns(['2026-11-01', '2026-12-01'], opts), 1);
    assert.equal(countReturns(['2026-11-01', '2026-12-02'], opts), 0);
    assert.equal(countReturns(['2026-12-01', '2026-11-01', '2026-11-01'], opts), 1, 'any order, same day once');
  });

  it('a gift every few recommended clients', () => {
    assert.deepEqual(referralGifts(3, 0, { referralEvery: 4 }), { gifts: 0, toward: 3 });
    assert.deepEqual(referralGifts(9, 4, { referralEvery: 4 }), { gifts: 1, toward: 1 });
    assert.deepEqual(referralGifts(3, 4, { referralEvery: 4 }), { gifts: 0, toward: 0 });
    assert.deepEqual(referralGifts(9, 0, { referralEvery: 0 }), { gifts: 0, toward: 0 });
  });
});

describe('golden ticket', () => {
  it('lasts whole months, also from the last days of one', () => {
    assert.equal(ticketExpiry('2026-12-24', 1), '2027-01-24');
    assert.equal(ticketExpiry('2027-01-31', 1), '2027-02-28');
    assert.equal(ticketExpiry('2026-12-31', 2), '2027-02-28');
  });

  it('knows its phase', () => {
    const ticket = { status: 'active', startsOn: '2026-12-24', expiresOn: '2027-01-24' };
    assert.deepEqual(['2026-12-23', '2026-12-24', '2027-01-24', '2027-01-25'].map((d) => ticketPhase(ticket, d)), ['scheduled', 'active', 'active', 'expired']);
    assert.equal(ticketPhase({ ...ticket, status: 'used' }, '2027-02-01'), 'used');
  });

  it('the message says the prize, the dates and the code', () => {
    const text = goldTicketMessage({ name: 'Ana Ruiz', reward: 'Manicura gratis', code: 'ABCDEFGH', startsOn: '2026-12-24', expiresOn: '2027-01-24' }, 'Nails Art');
    for (const part of ['Hola Ana!', 'Manicura gratis', 'del 24/12/2026 al 24/01/2027', 'ABCD-EFGH']) assert.ok(text.includes(part), part);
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
