// Outgoing e-mail. Two providers, chosen by environment variables:
// - Resend (RESEND_API_KEY): free plan, plain HTTPS call, no SMTP.
// - SMTP (SMTP_HOST, SMTP_USER, SMTP_PASS): for example a Gmail account with an app password.
// Resend wins when both are set. Tests swap the transport with setMailTransport.

import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

// Resend's shared sender: works without a verified domain, but then it only delivers to the
// e-mail address that owns the Resend account.
const RESEND_TEST_SENDER = 'Nails Art <onboarding@resend.dev>';

let override = null;

/** Tests only: a { sendMail(message) } stand-in, or null to go back to the real provider. */
export function setMailTransport(transport) {
  override = transport;
}

export function mailProvider() {
  if (override) return 'test';
  const { resendApiKey, smtp, mailFrom } = env();
  if (resendApiKey) return 'resend';
  if (smtp.host && smtp.user && smtp.pass && mailFrom) return 'smtp';
  return null;
}

export function mailConfigured() {
  return mailProvider() !== null;
}

async function sendWithResend({ from, to, subject, text, html }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env().resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: to.split(',').map((a) => a.trim()), subject, text, html }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    // Resend explains the cause (for example an unverified domain); never includes the key.
    throw new Error(`Resend ${response.status}: ${body.slice(0, 300)}`);
  }
  return response.json();
}

export async function sendMail({ to, subject, text, html }) {
  const provider = mailProvider();
  if (!provider) {
    throw new AppError(503, 'El correo no está configurado (RESEND_API_KEY, o SMTP_HOST, SMTP_USER, SMTP_PASS y MAIL_FROM).', { code: 'MAIL_NOT_CONFIGURED' });
  }
  const { mailFrom, smtp } = env();
  if (provider === 'test') return override.sendMail({ from: mailFrom, to, subject, text, html });
  if (provider === 'resend') return sendWithResend({ from: mailFrom || RESEND_TEST_SENDER, to, subject, text, html });
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
  });
  return transport.sendMail({ from: mailFrom, to, subject, text, html });
}
