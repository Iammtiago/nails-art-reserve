// The Express API inside a Durable Object. On Workers a socket opened by one request cannot be
// used by another, except inside the same object: here the MongoDB connection stays open between
// requests, like in the Node.js server, and the app runs without changes.

import http from 'node:http';
import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from '../server/app.js';
import { forgetConnection } from '../server/lib/db.js';
import { watchWhatsApp } from './alert.js';

const PORT = 8788;
http.createServer(createApp()).listen(PORT);
const handler = httpServerHandler({ port: PORT });

export class NailsApi extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // The module can outlive the object: a new object must not touch the old one's sockets.
    forgetConnection();
  }

  fetch(request) {
    return handler.fetch(request, this.env, this.ctx);
  }

  /** Called by the health job (cloudflare/worker.js), never from outside: emails when WhatsApp goes down or comes back. */
  watchWhatsApp(check, now) {
    const { ALERTS, ALERT_EMAIL_TO, APP_URL } = this.env;
    return watchWhatsApp({ storage: this.ctx.storage, mailer: ALERTS, to: ALERT_EMAIL_TO, appUrl: APP_URL, check, now });
  }
}
