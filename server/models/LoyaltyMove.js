import mongoose from 'mongoose';
import { GOLD_CODE_REGEX, LOYALTY_LIMITS } from '../../shared/loyalty.js';

const { Schema } = mongoose;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// The golden ticket lives inside the move that pays for it: one insert charges the bottles and
// creates the ticket, so neither can exist without the other.
const ticketSchema = new Schema(
  {
    code: { type: String, required: true, match: GOLD_CODE_REGEX },
    // 'card' = paid with bottles; 'referrals' = paid with recommended clients.
    source: { type: String, enum: ['card', 'referrals'], required: true },
    // Recommended clients it used up (0 for the card ones).
    referrals: { type: Number, default: 0, min: 0 },
    reward: { type: String, required: true, maxlength: LOYALTY_LIMITS.rewardMax },
    startsOn: { type: String, required: true, match: DATE_RE },
    expiresOn: { type: String, required: true, match: DATE_RE },
    // Expiring is not a status: it is read from expiresOn. A cancelled ticket stops costing anything.
    status: { type: String, enum: ['active', 'used', 'cancelled'], default: 'active' },
    closedAt: { type: Date },
    closedBy: { type: String },
  },
  { _id: false },
);

// Everything on a loyalty card that is not earned by itself: golden tickets and hand adjustments.
// Visits, returns and recommended clients are never copied here: they are counted live, so
// «Quitar asistencia» or moving an appointment can never leave the card out of step.
const loyaltyMoveSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, required: true },
    // 1, 2, 3… per client. Two claims at once compute the same number and the index refuses one.
    seq: { type: Number, required: true, min: 1 },
    kind: { type: String, enum: ['ticket', 'adjust'], required: true },
    // Bottles it adds or takes.
    delta: { type: Number, required: true },
    reason: { type: String, default: '', maxlength: LOYALTY_LIMITS.reasonMax },
    ticket: { type: ticketSchema },
    by: { type: String, required: true },
    // Made while the program was a demo: kept, but it never counts once it starts.
    demo: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

loyaltyMoveSchema.index({ clientId: 1, seq: 1 }, { unique: true });
loyaltyMoveSchema.index({ 'ticket.code': 1 }, { unique: true, partialFilterExpression: { 'ticket.code': { $exists: true } } });

export const LoyaltyMove = mongoose.models.LoyaltyMove || mongoose.model('LoyaltyMove', loyaltyMoveSchema);
