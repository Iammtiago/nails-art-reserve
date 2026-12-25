import mongoose from 'mongoose';
import { LOYALTY_LIMITS } from '../../shared/loyalty.js';

const { Schema } = mongoose;

// Everything on a loyalty card that is not a visit: claimed gifts, hand adjustments and undone
// claims. Visits are never copied here: they are counted from the appointments, so «Quitar
// asistencia» or moving an appointment can never leave the card out of step. Rows are never edited.
const loyaltyMoveSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, required: true },
    // 1, 2, 3… per client. Two claims at once compute the same number and the index refuses one.
    seq: { type: Number, required: true, min: 1 },
    kind: { type: String, enum: ['redeem', 'adjust', 'undo'], required: true },
    delta: { type: Number, required: true },
    reason: { type: String, default: '', maxlength: LOYALTY_LIMITS.reasonMax },
    // The claim an 'undo' gives back.
    undoes: { type: Schema.Types.ObjectId },
    by: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

loyaltyMoveSchema.index({ clientId: 1, seq: 1 }, { unique: true });
loyaltyMoveSchema.index({ undoes: 1 }, { unique: true, partialFilterExpression: { undoes: { $exists: true } } });

export const LoyaltyMove = mongoose.models.LoyaltyMove || mongoose.model('LoyaltyMove', loyaltyMoveSchema);
