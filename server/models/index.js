import { AdminUser } from './AdminUser.js';
import { AppSecret } from './AppSecret.js';
import { Appointment } from './Appointment.js';
import { Client } from './Client.js';
import { InboundMessage } from './InboundMessage.js';
import { Insight } from './Insight.js';
import { LoyaltyMove } from './LoyaltyMove.js';
import { Notification } from './Notification.js';
import { PurgeLog } from './PurgeLog.js';
import { Raffle } from './Raffle.js';
import { RateLimit } from './RateLimit.js';
import { Settings } from './Settings.js';

export { AdminUser, AppSecret, Appointment, Client, InboundMessage, Insight, LoyaltyMove, Notification, PurgeLog, Raffle, RateLimit, Settings };

export const ALL_MODELS = [Settings, Appointment, Client, AdminUser, RateLimit, AppSecret, PurgeLog, Notification, Insight, InboundMessage, LoyaltyMove, Raffle];

/** Creates the indexes declared in the schemas. Idempotent and cheap when they exist. */
export async function ensureIndexes() {
  await Promise.all(ALL_MODELS.map((model) => model.createIndexes()));
}
