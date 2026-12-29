import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { chat, friendlyError } from './agent.js';
import { config, missingSettings } from './config.js';
import { one, query } from './db.js';
import { sendDue } from './engine.js';
import { UserError } from './errors.js';
import * as store from './store.js';
import { personalise, plainTokens, renderEmail } from './template.js';
import { actions, person, proposeStart, uniquePeople } from './tools.js';

const SESSION_HOURS = 12;
const COOKIE = 'arinox_mail';
const CHAT_SECONDS = 270; // Vercel stops a request at 300
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const sha = (text) => createHash('sha256').update(text).digest();
const same = (a, b) => timingSafeEqual(sha(a), sha(b));
const bearer = (req, secret) => Boolean(secret) && same(req.headers.authorization ?? '', `Bearer ${secret}`);

const json = (res, status, data, headers = {}) => {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(data));
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 500_000) throw new UserError('That is too long.', 413);
    chunks.push(chunk);
  }
  try {
    const body = size ? JSON.parse(Buffer.concat(chunks).toString()) : req.body ?? {}; // Vercel may have read it already
    if (body && typeof body === 'object') return body;
  } catch { /* answered below */ }
  throw new UserError('Bad request.');
}

// Sessions: the browser holds a random token, the database only its hash. Changing APP_PASSWORD signs everyone out.
const sessionId = (token) => sha(`${token}.${sha(config.appPassword).toString('hex')}`).toString('hex');
const cookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.publicUrl.startsWith('https://') ? '; Secure' : ''}`;

async function getSession(req) {
  const token = req.headers.cookie?.match(new RegExp(`(?:^|; )${COOKIE}=([a-f0-9]{64})`))?.[1];
  const row = token && await one('select id from sessions where id = $1 and expires_at > now()', [sessionId(token)]);
  if (!row) throw new UserError('Please sign in.', 401);
  return row.id;
}

async function login(req, res) {
  if (config.appPassword.length < 12) throw new UserError('Set APP_PASSWORD in Vercel to at least 12 characters, then redeploy.', 503);
  const { password } = await readBody(req);
  if (typeof password !== 'string' || !password) throw new UserError('Enter the password.');
  const ip = String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown');
  const { tries } = await one(`select count(*)::int as tries from login_failures where ip = $1 and at > now() - interval '15 minutes'`, [ip]);
  if (tries >= 8) throw new UserError('Too many tries. Wait 15 minutes and try again.', 429);
  if (!same(password, config.appPassword)) {
    await query('insert into login_failures (ip) values ($1)', [ip]);
    throw new UserError('That password is not right.', 401);
  }
  await query('delete from login_failures where ip = $1', [ip]);
  const token = randomBytes(32).toString('hex');
  await query(`insert into sessions (id, expires_at) values ($1, now() + $2 * interval '1 hour')`, [sessionId(token), SESSION_HOURS]);
  json(res, 200, { ok: true }, { 'Set-Cookie': cookie(token, SESSION_HOURS * 3600) });
}

const addNote = (session, note) => query('update sessions set notes = notes || to_jsonb($2::text) where id = $1', [session, note]);

async function streamChat(req, res, session) {
  const { text } = await readBody(req);
  if (typeof text !== 'string' || !text.trim()) throw new UserError('Type a message first.');
  if (!config.aiReady) throw new UserError('The AI is not connected yet. Add ANTHROPIC_API_KEY in Vercel, then redeploy.', 503);
  const state = await one(`update sessions set busy_until = now() + interval '300 seconds'
    where id = $1 and (busy_until is null or busy_until < now()) returning messages, notes`, [session]);
  if (!state) throw new UserError('Still working on your last message.', 409);
  const messages = JSON.parse(state.messages);
  const limit = AbortSignal.timeout(CHAT_SECONDS * 1000);
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
  const emit = (event, data) => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify({ event, ...data })}\n\n`); };
  const beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': waiting\n\n'); }, 15_000);
  try {
    await chat({ sessionId: session, messages, notes: state.notes, emit }, text.trim(), AbortSignal.any([limit, gone.signal]));
    // Notes added while this was running stay for the next message.
    await query(`update sessions set messages = $2, notes = (select coalesce(jsonb_agg(n order by i), '[]') from jsonb_array_elements(notes) with ordinality as t(n, i) where i > $3)
      where id = $1`, [session, JSON.stringify(messages), state.notes.length]);
  } catch (err) {
    if (limit.aborted) emit('error', { message: 'That took too long, so I stopped. Drafts already saved are kept. Ask for a smaller part.' });
    else if (!gone.signal.aborted) { console.error('chat failed:', err.name, err.status ?? '', err.message); emit('error', { message: friendlyError(err) }); }
  } finally {
    clearInterval(beat);
    await query('update sessions set busy_until = null where id = $1', [session]).catch((err) => console.error(err.message));
    emit('done', {});
    res.end();
  }
}

async function decide(res, session, id, approve) {
  // Deleted first, so a double click cannot run it twice.
  const row = await one('delete from approvals where id = $1 and session_id = $2 returning card, action, args', [id, session]);
  if (!row) throw new UserError('This request is out of date. Ask the assistant again.', 410);
  const { title } = row.card;
  if (!approve) {
    await addNote(session, `The person declined "${title}". Nothing was done.`);
    return json(res, 200, { message: 'Cancelled. Nothing was sent.' });
  }
  try {
    const message = await actions[row.action](row.args);
    await addNote(session, `The person approved "${title}". Result: ${message}`);
    json(res, 200, { message });
  } catch (err) {
    const message = err instanceof UserError ? err.message : 'Something went wrong.';
    if (!(err instanceof UserError)) console.error(err);
    await addNote(session, `The person approved "${title}", but it failed: ${message}`);
    throw new UserError(message, 502);
  }
}

async function overview(session) {
  const [sequences, emails, lists, approvals, lastRun, mailError] = await Promise.all([
    store.sequences(), store.emails(), store.lists(),
    query('select card from approvals where session_id = $1 order by created_at', [session]), store.getState('last_run'), store.getState('mail_error')]);
  const running = sequences.some((s) => s.active);
  const quiet = running && (!lastRun || Date.now() - lastRun.at > 60 * 60_000);
  return {
    sequences, emails: emails.map((e) => ({ ...e, subject: plainTokens(e.subject) })), lists, approvals: approvals.map((a) => a.card),
    notices: [
      ...(missingSettings().length ? [`Still to set in Vercel: ${missingSettings().join(', ')}.`] : []),
      ...(mailError?.value ? [`Email is not going out. ${mailError.value}`] : []),
      ...(quiet ? ['Timed sending has not run in the last hour. Check Schedules in Vercel.'] : []),
    ],
  };
}

const page = (res, status, title, text, form = '') => {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/style.css"></head><body><main class="notice-page"><div><strong class="mark">ARINOX</strong><h1>${title}</h1><p>${text}</p>${form}</div></main></body></html>`);
};

/** Opening the link only asks. Security scanners open links, and must not unsubscribe people. */
async function unsubscribe(req, res, id) {
  const send = await one('select s.id, s.contact_id from sends s where s.id = $1', [id]);
  if (!send) return page(res, 404, 'This link does not work', 'Reply to the email instead and ask to be removed.');
  if (req.method === 'POST') {
    if (send.contact_id) {
      await query('update contacts set unsubscribed_at = coalesce(unsubscribed_at, now()) where id = $1', [send.contact_id]);
      await query(`update sends set status = 'skipped', error = 'Unsubscribed' where contact_id = $1 and status = 'queued'`, [send.contact_id]);
    }
    return page(res, 200, 'You are unsubscribed', 'You will not get any more of these emails.');
  }
  page(res, 200, 'Stop these emails?', 'You will not get any more emails from us.', '<form method="post"><button class="primary">Unsubscribe</button></form>');
}

/** Adds one person or several to a list from a website form, n8n or any other tool. */
async function contactHook(req, res) {
  const body = z.object({ list: z.string().min(1), contacts: z.array(person).min(1).max(500) }).safeParse(await readBody(req));
  if (!body.success) throw new UserError(body.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  const list = await one('select id from lists where lower(name) = lower($1)', [body.data.list]);
  if (!list) throw new UserError(`There is no list called "${body.data.list}".`, 404);
  const result = await store.addContacts(list.id, uniquePeople(body.data.contacts));
  await sendDue({ budgetMs: 10_000 });
  json(res, 200, result);
}

/** MSG91 reports one event for one address at a time. */
async function msg91Hook(req, res) {
  const body = await readBody(req);
  const email = String(body.recipient ?? '').toLowerCase();
  const event = `${body.eventId ?? ''} ${body.eventName ?? ''}`.toLowerCase();
  const last = (set, extra = '') => query(`update sends set ${set} where id = (
    select s.id from sends s join contacts c on c.id = s.contact_id join emails e on e.id = s.email_id
    where c.email = $1 and s.sent_at > now() - interval '30 days' ${extra} order by s.sent_at desc limit 1)`, [email]);
  if (/unsub|complain|spam/.test(event)) await store.unsubscribe(email);
  else if (/^5\b|open/.test(event)) await last('opened_at = coalesce(opened_at, now())');
  else if (/^9\b|fail|bounce|reject/.test(event)) {
    await last(`status = 'failed', error = 'Reported as failed by MSG91'`);
    // 5.1.x means the address does not exist. Other failures can be temporary.
    if (/^5\.1\./.test(String(body.enhancedStatusCode ?? ''))) await query('update contacts set bounced_at = coalesce(bounced_at, now()) where email = $1', [email]);
  }
  json(res, 200, { ok: true });
}

async function cron(req, res) {
  if (!bearer(req, config.cronSecret)) throw new UserError('Not allowed.', 401);
  if (config.isPreview) return json(res, 200, { skipped: 'preview' });
  await store.setState('last_run', '');
  const result = await sendDue({ budgetMs: 230_000 });
  await query('delete from sessions where expires_at < now()');
  await query(`delete from login_failures where at < now() - interval '1 day'`);
  json(res, 200, result);
}

async function route(req, res) {
  const { pathname } = new URL(req.url, 'http://local');
  const { method } = req;
  let match = pathname.match(new RegExp(`^/([uo])/(${UUID})$`));
  if (match) {
    if (match[1] === 'u' && ['GET', 'POST'].includes(method)) return unsubscribe(req, res, match[2]);
    if (match[1] === 'o' && method === 'GET') {
      await query('update sends set opened_at = now() where id = $1 and opened_at is null and sent_at is not null', [match[2]]).catch((err) => console.error(err.message));
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'image/gif' });
      return res.end(PIXEL);
    }
  }
  if (pathname === '/api/cron' && method === 'GET') return cron(req, res);
  if (pathname.startsWith('/hooks/') && method === 'POST') {
    if (!bearer(req, config.webhookSecret)) throw new UserError('Not allowed.', 401);
    if (pathname === '/hooks/contacts') return contactHook(req, res);
    if (pathname === '/hooks/msg91') return msg91Hook(req, res);
  }
  if (method === 'GET') {
    if (pathname === '/api/overview') return json(res, 200, await overview(await getSession(req)));
    match = pathname.match(/^\/api\/emails\/(\d{1,9})$/);
    if (match) {
      await getSession(req);
      const mail = await store.email(Number(match[1]));
      const contact = { firstname: 'Asha', lastname: 'Rao', email: 'asha@example.com' };
      return json(res, 200, {
        id: mail.id, name: mail.name, subject: personalise(mail.subject, contact), preheader: personalise(mail.preheader, contact),
        html: renderEmail(mail.content, { contact, preheader: mail.preheader, unsubscribeUrl: '#' }),
      });
    }
  }
  if (method === 'POST' && pathname.startsWith('/api/')) {
    // Browsers do not let another website add this header, which blocks forged requests.
    if (req.headers['x-assistant'] !== '1') throw new UserError('Request blocked.', 403);
    if (pathname === '/api/login') return login(req, res);
    const session = await getSession(req);
    if (pathname === '/api/logout') {
      await query('delete from sessions where id = $1', [session]);
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }
    if (pathname === '/api/chat') return streamChat(req, res, session);
    if (pathname === '/api/reset') {
      const done = await one(`update sessions set messages = '[]', notes = '[]' where id = $1 and (busy_until is null or busy_until < now()) returning id`, [session]);
      if (!done) throw new UserError('Still working on your last message.', 409);
      await query('delete from approvals where session_id = $1', [session]);
      return json(res, 200, { ok: true });
    }
    match = pathname.match(new RegExp(`^/api/approvals/(${UUID})/(approve|decline)$`));
    if (match) return decide(res, session, match[1], match[2] === 'approve');
    match = pathname.match(/^\/api\/sequences\/(\d{1,9})\/(start|pause)$/);
    if (match) {
      const id = Number(match[1]);
      if (match[2] === 'pause') {
        await store.pauseSequence(id);
        await addNote(session, `The person paused sequence ${id}.`);
        return json(res, 200, { ok: true });
      }
      const { card } = await new Promise((resolve, reject) => {
        proposeStart({ sessionId: session, emit: (_, c) => resolve({ card: c }) }, id).catch(reject);
      });
      return json(res, 200, { card });
    }
  }
  throw new UserError('Not found.', 404);
}

export default async function handler(req, res) {
  try { await route(req, res); } catch (err) {
    const known = err instanceof UserError;
    if (!known) console.error(err);
    if (res.headersSent) return res.end();
    json(res, known ? err.status : 500, { error: known ? err.message : 'Something went wrong.' });
  }
}
