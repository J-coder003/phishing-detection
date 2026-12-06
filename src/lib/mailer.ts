import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from './logger';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** In tests, sent mail is captured here instead of being delivered. */
export const sentMail: Mail[] = [];

const transport = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : null;

export async function sendMail(mail: Mail): Promise<void> {
  if (env.NODE_ENV === 'test') {
    sentMail.push(mail);
    return;
  }
  if (!transport) {
    logger.info({ to: mail.to, subject: mail.subject }, `[mail:dev] ${mail.subject}\n${mail.text}`);
    return;
  }
  try {
    await transport.sendMail({ from: env.MAIL_FROM, ...mail });
  } catch (err) {
    // Never fail the user's request because email delivery failed.
    logger.error({ err, to: mail.to, subject: mail.subject }, 'Failed to send email');
  }
}

const link = (path: string, token: string) => `${env.FRONTEND_URL}${path}?token=${encodeURIComponent(token)}`;

export const Emails = {
  verifyEmail: (to: string, name: string, token: string): Mail => ({
    to,
    subject: 'Verify your email address',
    text: `Hi ${name},\n\nPlease confirm your email address by opening this link:\n${link('/verify-email', token)}\n\nThe link is valid for 48 hours. If you didn't create an account, you can ignore this email.`,
  }),
  resetPassword: (to: string, name: string, token: string): Mail => ({
    to,
    subject: 'Reset your password',
    text: `Hi ${name},\n\nUse this link to choose a new password:\n${link('/reset-password', token)}\n\nThe link is valid for 1 hour. If you didn't ask for this, you can ignore this email.`,
  }),
  setPassword: (to: string, name: string, token: string): Mail => ({
    to,
    subject: 'Your administrator account is ready',
    text: `Hi ${name},\n\nAn administrator account has been created for you. Set your password here:\n${link('/reset-password', token)}\n\nThe link is valid for 72 hours.`,
  }),
};
