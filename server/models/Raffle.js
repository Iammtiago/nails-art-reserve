import mongoose from 'mongoose';
import { RAFFLE_ENTRY_MODES, RAFFLE_LIMITS } from '../../shared/raffle.js';

const { Schema } = mongoose;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const entrySchema = new Schema(
  { clientId: { type: Schema.Types.ObjectId, required: true }, name: String, phone: String, chances: { type: Number, min: 1, required: true } },
  { _id: false },
);

const winnerSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    // The prize she won (1 = first). A replacement keeps the position of the one she replaces.
    position: { type: Number, required: true, min: 1 },
    drawnAt: { type: Date, required: true },
    deliveredAt: { type: Date, default: null },
    replacedAt: { type: Date, default: null },
    replacedReason: { type: String, default: '', maxlength: RAFFLE_LIMITS.reasonMax },
  },
  { _id: false },
);

const raffleSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: RAFFLE_LIMITS.titleMax },
    prize: { type: String, required: true, trim: true, maxlength: RAFFLE_LIMITS.prizeMax },
    // Attended visits from startDate to endDate (both included) take part.
    startDate: { type: String, required: true, match: DATE_RE },
    endDate: { type: String, required: true, match: DATE_RE },
    entryMode: { type: String, enum: RAFFLE_ENTRY_MODES, required: true },
    winnersCount: { type: Number, required: true, min: 1, max: RAFFLE_LIMITS.winnersMax },
    status: { type: String, enum: ['open', 'drawn', 'cancelled'], default: 'open' },
    // Hand changes to the list, by client id.
    added: { type: [Schema.Types.ObjectId], default: [] },
    excluded: { type: [Schema.Types.ObjectId], default: [] },
    // Frozen when drawn: who took part and with how many chances.
    entries: { type: [entrySchema], default: [] },
    winners: { type: [winnerSchema], default: [] },
    drawnAt: { type: Date, default: null },
    drawnBy: { type: String, default: '' },
    // Bumped on every change; each write pins the one it read, so two at once cannot both win.
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);

raffleSchema.index({ createdAt: -1 });

export const Raffle = mongoose.models.Raffle || mongoose.model('Raffle', raffleSchema);
