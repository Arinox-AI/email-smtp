import nodemailer from 'nodemailer';
import { config } from './config.js';
import { emailText, personalise, renderEmail } from './template.js';

export function openMailer() {
  const { host, port, user, password } = config.smtp;
  return nodemailer.createTransport({
    pool: true, maxConnections: 4, host, port, secure: port === 465,
    // The password is never sent over an unencrypted connection.
    ...(user && { auth: { user, pass: password }, requireTLS: port !== 465 }),
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 45_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

/** The finished message for one person. `sendId` is random and identifies this copy in its links. */
export function buildMessage({ mail, contact, sendId, test = false }) {
  const { from_name, reply_to, headers = [], ...content } = mail.content;
  const unsubscribeUrl = `${config.publicUrl}/u/${sendId}`;
  const html = renderEmail(content, {
    contact, preheader: mail.preheader, unsubscribeUrl, pixelUrl: test || config.isLocal ? null : `${config.publicUrl}/o/${sendId}`,
  });
  const subject = personalise(mail.subject, contact);
  return {
    from: { name: from_name || config.fromName, address: config.fromEmail },
    to: { name: [contact.firstname, contact.lastname].filter(Boolean).join(' '), address: contact.email },
    replyTo: reply_to || config.replyTo || undefined,
    subject: test ? `[Test] ${subject}` : subject,
    html, text: emailText(html),
    headers: {
      ...Object.fromEntries(headers.map((h) => [h.name, personalise(h.value, contact)])),
      'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/**
 * What a sending error means:
 * setup   nothing was sent and nothing will be until the mail settings or connection work
 * later   the server asked to try again later
 * refused the server said no to this email
 * unclear the connection dropped midway, so it may have been sent and must not be repeated
 */
export function classifyError(err) {
  const command = err.command ?? '';
  if (err.code === 'EAUTH' || err.code === 'EDNS' || err.code === 'ETLS' || command === 'CONN' || command.startsWith('AUTH') || command === 'STARTTLS') return 'setup';
  if (command === 'MAIL FROM' && err.responseCode >= 500) return 'setup';
  if (err.responseCode >= 400 && err.responseCode < 500) return 'later';
  if (err.responseCode >= 500) return 'refused';
  return 'unclear';
}
