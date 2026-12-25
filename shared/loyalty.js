// Loyalty card (beta, panel only): every attended visit fills one polish bottle; with all the
// bottles full the client can claim her gift. Pure rules shared by the server and the panel.

export const LOYALTY_LIMITS = Object.freeze({ visitsMin: 3, visitsMax: 20, rewardMax: 80, reasonMin: 3, reasonMax: 120, adjustMax: 20 });

/**
 * visitsRequired: bottles on the card; reward: what she gets (free text, may be empty);
 * since: only visits from this day on count ('' = all of them).
 */
export const DEFAULT_LOYALTY = Object.freeze({ visitsRequired: 10, reward: '', since: '' });

/** The saved rules with every missing or broken value replaced by its default. */
export function loyaltyRules(saved) {
  const n = saved?.visitsRequired;
  const valid = Number.isInteger(n) && n >= LOYALTY_LIMITS.visitsMin && n <= LOYALTY_LIMITS.visitsMax;
  return {
    visitsRequired: valid ? n : DEFAULT_LOYALTY.visitsRequired,
    reward: typeof saved?.reward === 'string' ? saved.reward : DEFAULT_LOYALTY.reward,
    since: typeof saved?.since === 'string' ? saved.since : DEFAULT_LOYALTY.since,
  };
}

/**
 * The card as it is shown. `balance` = visits + hand adjustments - claimed gifts. It can go below
 * zero (a visit undone after its gift was claimed): the card shows empty and the debt is paid
 * by the next visits.
 */
export function cardOf(balance, rules) {
  const { visitsRequired } = loyaltyRules(rules);
  const usable = Math.max(0, balance);
  const filled = Math.min(usable, visitsRequired);
  return {
    balance,
    required: visitsRequired,
    filled,
    missing: visitsRequired - filled,
    canRedeem: usable >= visitsRequired,
    // Bottles already filled for the next card.
    extra: Math.max(0, usable - visitsRequired),
  };
}
