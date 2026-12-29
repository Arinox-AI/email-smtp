import { config } from './config.js';
import { one, query } from './db.js';
import { UserError } from './errors.js';
import { buildMessage, classifyError, openMailer } from './mailer.js';
import { anchorOf } from './sequence.js';
import { claimDue, enroll, setState } from './store.js';

const MAX_ATTEMPTS = 4;
const finish = (id, status, error = null) =>
  query(`update sends set status = $2, error = $3, sent_at = case when $2 = 'sent' then now() end where id = $1`, [id, status, error]);

/** Why this person should not get this email, or null. */
async function reasonToSkip(send, contact, steps) {
  if (contact.unsubscribed_at) return 'Unsubscribed';
  if (contact.bounced_at) return 'Address does not work';
  const { when } = steps[send.step];
  if (when === 'everyone') return null;
  const anchor = await one('select sent_at, opened_at from sends where sequence_id = $1 and contact_id = $2 and step = $3',
    [send.sequence_id, send.contact_id, anchorOf(steps, send.step)]);
  if (!anchor?.sent_at) return 'The email it depends on was not sent';
  if (when === 'if_opened' && !anchor.opened_at) return 'Did not open the email before it';
  if (when === 'if_not_opened' && anchor.opened_at) return 'Opened the email before it';
  return null;
}

/** Sends one email that has been claimed. Returns the error when mail is not working at all. */
async function deliver(mailer, send) {
  const [contact, sequence, mail] = await Promise.all([
    one('select * from contacts where id = $1', [send.contact_id]),
    one('select steps from sequences where id = $1', [send.sequence_id]),
    one('select subject, preheader, content from emails where id = $1', [send.email_id]),
  ]);
  const skip = await reasonToSkip(send, contact, sequence.steps);
  if (skip) { await finish(send.id, 'skipped', skip); return null; }
  try {
    await mailer.sendMail(buildMessage({ mail, contact, sendId: send.id }));
  } catch (err) {
    const kind = classifyError(err);
    if (kind === 'setup') {
      await query(`update sends set status = 'queued', attempts = attempts - 1 where id = $1`, [send.id]);
      return err;
    }
    if (kind === 'later' && send.attempts < MAX_ATTEMPTS) {
      await query(`update sends set status = 'queued', due_at = now() + interval '30 minutes', error = $2 where id = $1`, [send.id, err.message.slice(0, 500)]);
      return null;
    }
    await finish(send.id, 'failed', (kind === 'unclear' ? 'The connection dropped, so it may have been sent. ' : '') + err.message.slice(0, 500));
    if (kind === 'refused' && /\b5\.1\.\d+\b/.test(err.response ?? '')) await query('update contacts set bounced_at = now() where id = $1', [send.contact_id]);
    return null;
  }
  await finish(send.id, 'sent');
  // After a delay of days, keep the gaps between emails instead of sending the rest in a rush.
  const daysLate = Math.ceil((Date.now() - send.due_at.getTime()) / 86_400_000 - 0.5);
  if (daysLate > 0) {
    await query(`update sends set due_at = due_at + $4 * interval '1 day' where sequence_id = $1 and contact_id = $2 and step > $3 and status = 'queued'`,
      [send.sequence_id, send.contact_id, send.step, daysLate]);
  }
  return null;
}

/** Sends everything that is due, until done or out of time. Safe to run twice at once. */
export async function sendDue({ budgetMs }) {
  const result = { processed: 0, error: null };
  if (config.isPreview) return { ...result, error: 'Preview copies do not send.' };
  const until = Date.now() + budgetMs;
  await query(`update sends set status = 'failed', error = 'Interrupted, so it may already have been sent.'
    where status = 'sending' and claimed_at < now() - interval '15 minutes'`);
  await enroll();
  if (!config.mailReady) return { ...result, error: 'The mail settings are not complete.' };
  const mailer = openMailer();
  try {
    while (Date.now() < until && !result.error) {
      const batch = await claimDue(20);
      if (!batch.length) break;
      const lanes = [0, 1, 2, 3].map(async (lane) => {
        for (let i = lane; i < batch.length; i += 4) {
          if (result.error) { await query(`update sends set status = 'queued', attempts = attempts - 1 where id = $1`, [batch[i].id]); continue; }
          const problem = await deliver(mailer, batch[i]);
          if (problem) { console.error('mail is not working:', problem.code, problem.message); result.error = 'The mail server refused the connection or login. Check the SMTP settings.'; } else result.processed++;
        }
      });
      const failed = (await Promise.allSettled(lanes)).find((l) => l.status === 'rejected');
      if (failed) throw failed.reason;
    }
  } finally { mailer.close(); }
  if (result.processed || result.error) await setState('mail_error', result.error ?? '');
  return result;
}

export async function sendTest(emailId, to) {
  if (!config.mailReady) throw new UserError('The mail settings are not complete yet.', 503);
  const mail = await one('select subject, preheader, content from emails where id = $1', [emailId]);
  if (!mail) throw new UserError('That email was not found.', 404);
  const known = await one('select id, email, firstname, lastname, unsubscribed_at from contacts where email = lower($1)', [to]);
  if (known?.unsubscribed_at) throw new UserError(`${to} has unsubscribed, so it cannot be sent there.`);
  const { id } = await one(`insert into sends (email_id, contact_id, address, status, claimed_at) values ($1,$2,$3,'sending',now()) returning id`, [emailId, known?.id ?? null, to]);
  const mailer = openMailer();
  try {
    await mailer.sendMail(buildMessage({ mail, contact: known ?? { email: to }, sendId: id, test: true }));
    await finish(id, 'sent');
    await setState('mail_error', '');
  } catch (err) {
    console.error('test email failed:', err.code, err.message);
    await finish(id, 'failed', err.message.slice(0, 500));
    throw new UserError(classifyError(err) === 'setup'
      ? 'The mail server refused the connection or login. Check the SMTP settings.' : `The mail server did not accept it: ${err.message.slice(0, 200)}`, 502);
  } finally { mailer.close(); }
}
