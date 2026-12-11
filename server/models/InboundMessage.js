import mongoose from 'mongoose';

const { Schema } = mongoose;

export const INBOUND_TYPES = ['text', 'audio', 'image', 'video', 'sticker', 'other'];

/**
 * WhatsApp messages clients send to the business number, kept only when the number has an
 * appointment today or tomorrow (the 6:00 job reads them to see who reconfirmed). Other chats are
 * never stored. Kept 30 days.
 */
const inboundMessageSchema = new Schema(
  {
    // WhatsApp's id for the message: the webhook may deliver one message more than once.
    providerId: { type: String, required: true, unique: true },
    phone: { type: String, required: true, match: /^\d{8,15}$/ },
    appointmentId: { type: Schema.Types.ObjectId, required: true, index: true },
    type: { type: String, enum: INBOUND_TYPES, required: true },
    text: { type: String, default: '', maxlength: 1000 },
    receivedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

inboundMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60, name: 'ttl_30_days' });

export const InboundMessage = mongoose.models.InboundMessage || mongoose.model('InboundMessage', inboundMessageSchema);
