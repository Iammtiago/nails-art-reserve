// Outgoing e-mail over SMTP (a Gmail account with an app password works). Configured only by
// environment variables; tests swap the transport with setMailTransport.

import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

let override = null;

/** Tests only: a { sendMail(message) } stand-in, or null to go back to SMTP. */
export function setMailTransport(transport) {
  override = transport;
}

export function mailConfigured() {
  const { smtp, mailFrom } = env();
  return Boolean(override || (smtp.host && smtp.user && smtp.pass && mailFrom));
}

function transport() {
  if (override) return override;
  const { smtp } = env();
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
  });
}

export async function sendMail({ to, subject, text, html }) {
  if (!mailConfigured()) {
    throw new AppError(503, 'El correo no está configurado (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM).', { code: 'MAIL_NOT_CONFIGURED' });
  }
  return transport().sendMail({ from: env().mailFrom, to, subject, text, html });
}
