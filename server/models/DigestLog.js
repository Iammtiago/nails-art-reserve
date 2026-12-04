import mongoose from 'mongoose';

const { Schema } = mongoose;

// One row per automatic e-mail and day: the cron may fire twice, the e-mail goes out once.
const digestLogSchema = new Schema(
  {
    kind: { type: String, enum: ['daily-agenda'], required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: ['sending', 'sent'], default: 'sending' },
    recipients: { type: [String], default: [] },
    appointments: { type: Number, default: 0 },
    sentAt: { type: Date },
  },
  { timestamps: true },
);

digestLogSchema.index({ kind: 1, date: 1 }, { unique: true });

export const DigestLog = mongoose.models.DigestLog || mongoose.model('DigestLog', digestLogSchema);
