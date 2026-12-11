import mongoose from 'mongoose';

const { Schema } = mongoose;

export const NOTIFICATION_KINDS = ['confirmation', 'reminder', 'rescheduled', 'cancelled', 'test', 'agenda'];
export const NOTIFICATION_STATUSES = ['pending', 'sending', 'sent', 'failed', 'skipped'];

/**
 * Outbox of automatic WhatsApp messages. One document per message: the unique `key` makes
 * every message idempotent (a reminder for one appointment at one time exists once), and
 * failed sends are retried by the scheduled job while they are still useful (`expiresAt`).
 */
const notificationSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    kind: { type: String, enum: NOTIFICATION_KINDS, required: true },
    appointmentId: { type: Schema.Types.ObjectId, index: true },
    // Date and time the text talks about: a retry is dropped if the appointment moved since.
    appointmentDate: { type: String },
    appointmentTime: { type: String },
    clientName: { type: String, default: '' },
    phone: { type: String, required: true, match: /^\d{8,15}$/ },
    text: { type: String, required: true, maxlength: 4000 },
    status: { type: String, enum: NOTIFICATION_STATUSES, default: 'pending' },
    attempts: { type: Number, default: 0, min: 0 },
    lastError: { type: String, default: '' },
    // Failed with an unknown outcome (timeout or interrupted send): it may have arrived, so it is
    // only sent again from the panel («Reintentar»), never by the scheduled job.
    uncertain: { type: Boolean, default: false },
    // Sent because the salon acted from the panel: not counted toward the per-number cap, which
    // only guards the public routes. Older rows have no flag and still count.
    bySalon: { type: Boolean, default: false },
    // Went out as the QR ticket image with the text as its caption.
    withImage: { type: Boolean, default: false },
    providerMessageId: { type: String },
    sentAt: { type: Date },
    lockedUntil: { type: Date },
    // After this instant the message is no longer worth sending (no more retries).
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

notificationSchema.index({ status: 1, expiresAt: 1 });
// Notices one number got lately (per-phone cap against message floods).
notificationSchema.index({ phone: 1, createdAt: -1 });
// The log keeps 120 days; appointments themselves are never touched.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 120 * 24 * 60 * 60, name: 'ttl_120_days' });

export const Notification = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
