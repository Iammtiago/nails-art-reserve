// Raffles (beta, panel only). Pure rules: the server passes the visits and the random source.

export const RAFFLE_LIMITS = Object.freeze({ titleMin: 3, titleMax: 60, prizeMin: 3, prizeMax: 120, winnersMax: 10, rangeMaxDays: 366, reasonMax: 120, addedMax: 200 });

/** 'visits': one chance per attended visit. 'client': one chance per client, however often she came. */
export const RAFFLE_ENTRY_MODES = Object.freeze(['visits', 'client']);

export const RAFFLE_PHASE_LABELS = Object.freeze({
  scheduled: 'Programado',
  open: 'En curso',
  ready: 'Listo para sortear',
  drawn: 'Sorteado',
  cancelled: 'Cancelado',
});

/** What the panel shows: an open raffle is scheduled, running or ready depending on today. */
export function rafflePhase({ status, startDate, endDate }, today) {
  if (status !== 'open') return status;
  if (today < startDate) return 'scheduled';
  return today > endDate ? 'ready' : 'open';
}

/** Chances of a client with this many visits. One added by hand always has at least one. */
export function chancesFor(visits, entryMode, addedByHand = false) {
  const earned = entryMode === 'client' ? Math.min(1, visits) : visits;
  return addedByHand ? Math.max(1, earned) : earned;
}

/**
 * Picks `count` different entries; each one weighs its `chances`.
 * randomInt(max) must return a uniform whole number in [0, max): crypto.randomInt on the server.
 */
export function pickWinners(entries, count, randomInt) {
  const pool = entries.filter((e) => e.chances > 0);
  const winners = [];
  while (winners.length < count && pool.length) {
    const total = pool.reduce((sum, e) => sum + e.chances, 0);
    let ticket = randomInt(total);
    const index = pool.findIndex((e) => {
      ticket -= e.chances;
      return ticket < 0;
    });
    winners.push(...pool.splice(index, 1));
  }
  return winners;
}
