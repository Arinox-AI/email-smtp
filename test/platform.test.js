// Runs the whole platform against a real database and a test inbox. Start them with: docker compose -f dev/compose.yml up -d
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { mockAi, seen } from '../dev/mock-ai.js';

const DB = 'postgres://postgres:local@127.0.0.1:5433/';
const INBOX = 'http://127.0.0.1:8026/api/v1';
Object.assign(process.env, {
  DATABASE_URL: `${DB}mail_test`, APP_PASSWORD: 'test-password-1', CRON_SECRET: 'cron', WEBHOOK_SECRET: 'hook', PORT: '3999',
  SMTP_HOST: '127.0.0.1', SMTP_PORT: '1026', FROM_NAME: 'Anuvesh', FROM_EMAIL: 'anuvesh@example.test', PUBLIC_URL: 'https://mail.example.test',
  ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: 'http://127.0.0.1:4999',
});
const BASE = 'http://127.0.0.1:3999';
let cookie = ''; let db; let server; let sql;

const post = (path, body = {}, headers = { 'X-Assistant': '1', cookie }) => fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
const overview = async () => (await fetch(`${BASE}/api/overview`, { headers: { cookie } })).json();
const cron = (secret = 'cron') => fetch(`${BASE}/api/cron`, { headers: { authorization: `Bearer ${secret}` } });
const inbox = async () => (await (await fetch(`${INBOX}/messages?limit=200`)).json()).messages;
const got = async (address) => (await inbox()).filter((m) => m.To[0].Address === address).map((m) => m.Subject).reverse();
const hook = (path, body, secret = 'hook') => post(path, body, { authorization: `Bearer ${secret}` });
async function ask(text) {
  const events = (await (await post('/api/chat', { text })).text()).split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6)));
  return { events, card: events.find((e) => e.event === 'approval'), text: events.filter((e) => e.event === 'text').map((e) => e.delta).join('') };
}
const approve = (card) => post(`/api/approvals/${card.id}/approve`);
/** Moves everything that happened, and everything planned, into the past. */
const travel = (days) => sql(`update sends set due_at = due_at - $1 * interval '1 day', sent_at = sent_at - $1 * interval '1 day';`.replaceAll('$1', days)
  + `update enrollments set joined_at = joined_at - ${days} * interval '1 day'; update sequences set paused_at = paused_at - ${days} * interval '1 day'`);

before(async () => {
  const admin = new pg.Client(`${DB}postgres`); await admin.connect();
  await admin.query('drop database if exists mail_test with (force)'); await admin.query('create database mail_test'); await admin.end();
  await fetch(`${INBOX}/messages`, { method: 'DELETE' });
  await new Promise((r) => { mockAi.listen(4999, '127.0.0.1', r); });
  ({ server } = await import('../dev/server.js'));
  db = new pg.Client(process.env.DATABASE_URL); await db.connect();
  sql = async (text, values) => (await db.query(text, values)).rows;
});
after(async () => { await (await import('../src/db.js')).closeDb(); await db.end(); server.close(); server.closeAllConnections(); mockAi.close(); mockAi.closeAllConnections(); });

test('sign-in and private routes are protected', async () => {
  assert.equal((await fetch(`${BASE}/api/overview`)).status, 401);
  assert.equal((await post('/api/login', { password: 'x' }, {})).status, 403);
  assert.equal((await post('/api/chat', { text: 'hi' })).status, 401);
  for (const secret of ['', 'nope']) { assert.equal((await cron(secret)).status, 401); assert.equal((await hook('/hooks/contacts', {}, secret)).status, 401); }
  for (let i = 0; i < 8; i++) assert.equal((await post('/api/login', { password: 'wrong' })).status, 401);
  assert.equal((await post('/api/login', { password: 'test-password-1' })).status, 429);
  await sql('delete from login_failures');
  const res = await post('/api/login', { password: 'test-password-1' });
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly; SameSite=Strict; .*Secure/);
  cookie = set.split(';')[0];
  assert.equal((await sql('select id from sessions'))[0].id.includes(cookie.split('=')[1]), false);
  assert.deepEqual((await overview()).notices, []);
});

test('chat builds a paused sequence, and nothing is sent', async () => {
  const { events, text } = await ask('Create a sequence for roadmap requests');
  assert.equal(events.some((e) => e.event === 'error'), false, JSON.stringify(events));
  assert.match(text, /ready and paused/);
  const o = await overview();
  assert.equal(o.emails.length, 5);
  assert.equal(o.sequences[0].active, false);
  assert.equal(o.sequences[0].steps.length, 5);
  assert.equal(seen[0].model, 'claude-opus-5-6');
  await cron();
  assert.equal((await inbox()).length, 0);
});

test('people are added only after approval, once', async () => {
  const { card } = await ask('add people Asha and Ravi');
  assert.equal(card.title, 'Add 2 people to "Roadmap requests"');
  assert.equal((await overview()).lists[0].contacts, 0);
  const [a, b] = await Promise.all([approve(card), approve(card)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 410]);
  assert.equal((await overview()).lists[0].contacts, 2);
});

test('a test email arrives with working personalisation and headers', async () => {
  const { card } = await ask('send a test please');
  assert.equal((await inbox()).length, 0);
  assert.equal((await approve(card)).status, 200);
  const [m] = await inbox();
  assert.match(m.Subject, /^\[Test\] .*there/);
  const raw = await (await fetch(`${INBOX}/message/${m.ID}/raw`)).text();
  assert.ok(/List-Unsubscribe:\s+<https:\/\/mail\.example\.test\/u\//.test(raw));
  assert.match(raw, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
});

test('editing an email cancels approvals that showed the old one', async () => {
  const { card } = await ask('start it');
  const { events } = await ask('edit the welcome email');
  assert.ok(events.some((e) => e.event === 'approval_expired' && e.id === card.id));
  assert.equal((await approve(card)).status, 410);
  assert.equal((await overview()).sequences[0].active, false);
});

test('starting sends day 0 straight away, and never twice', async () => {
  const { card } = await ask('start it');
  assert.equal((await approve(card)).status, 200);
  await Promise.all([cron(), cron(), cron()]);
  assert.deepEqual(await got('asha@example.test'), ['Changed subject']);
  assert.deepEqual(await got('ravi@example.test'), ['Changed subject']);
});

test('later emails land on the right day, at the set time in India', async () => {
  const rows = await sql(`select step, to_char(due_at at time zone 'Asia/Kolkata', 'HH24:MI') as time,
    (due_at at time zone 'Asia/Kolkata')::date - (e.joined_at at time zone 'Asia/Kolkata')::date as day
    from sends s join enrollments e using (sequence_id, contact_id) join contacts c on c.id = s.contact_id where c.email = 'asha@example.test' order by step`);
  assert.deepEqual(rows.map((r) => r.day), [0, 5, 7, 7, 10]);
  assert.equal(rows[1].time, '10:00');
  assert.equal(rows[4].time, '10:00');
});

test('a pause stops sending and moves the rest back', async () => {
  await post('/api/sequences/1/pause');
  await travel(6);
  await cron();
  assert.equal((await got('asha@example.test')).length, 1);
  // The sequence was paused 6 days ago in this story, so day 5 is again about 5 days away.
  assert.equal((await approve((await (await post('/api/sequences/1/start')).json()).card)).status, 200);
  assert.equal((await got('asha@example.test')).length, 1);
  const [{ days }] = await sql(`select extract(epoch from min(due_at) - now()) / 86400 as days from sends where status = 'queued'`);
  assert.ok(days > 3.9 && days < 6.1, `day 5 is ${days} days away`);
});

test('opening an email decides which day 7 email comes next', async () => {
  await travel(6.1);
  await cron();
  assert.equal((await got('asha@example.test')).at(-1), 'What each review asks');
  const [m] = (await inbox()).filter((x) => x.To[0].Address === 'asha@example.test');
  const { HTML } = await (await fetch(`${INBOX}/message/${m.ID}`)).json();
  const pixel = HTML.match(/https:\/\/mail\.example\.test(\/o\/[0-9a-f-]+)/)[1];
  assert.equal((await fetch(BASE + pixel)).headers.get('content-type'), 'image/gif');
  await travel(2.1);
  await cron();
  assert.equal((await got('asha@example.test')).at(-1), 'Your next step');
  assert.equal((await got('ravi@example.test')).at(-1), 'Did you see this?');
});

test('unsubscribing needs a click, then stops everything', async () => {
  const [{ id }] = await sql(`select s.id from sends s join contacts c on c.id = s.contact_id where c.email = 'ravi@example.test' and s.step = 1`);
  assert.match(await (await fetch(`${BASE}/u/${id}`)).text(), /<button/);
  assert.equal((await sql('select count(*)::int as n from contacts where unsubscribed_at is not null'))[0].n, 0);
  assert.match(await (await fetch(`${BASE}/u/${id}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' })).text(), /You are unsubscribed/);
  await travel(4);
  await cron();
  assert.equal((await got('asha@example.test')).at(-1), 'Last note from me');
  assert.equal((await got('ravi@example.test')).length, 3);
  assert.equal((await fetch(`${BASE}/u/00000000-0000-4000-8000-000000000000`)).status, 404);
});

test('a website can add people, who start at day 0', async () => {
  const add = (contacts) => hook('/hooks/contacts', { list: 'roadmap requests', contacts });
  assert.deepEqual(await (await add([{ email: 'Zoya@example.test', firstname: 'Zoya' }, { email: 'ravi@example.test' }])).json(), { added: 2, blocked: 1 });
  assert.deepEqual(await got('zoya@example.test'), ['Changed subject']);
  assert.equal((await got('ravi@example.test')).length, 3, 'still unsubscribed');
  assert.equal((await add([{ email: 'no' }])).status, 400);
  assert.equal((await hook('/hooks/contacts', { list: 'nope', contacts: [{ email: 'a@example.test' }] })).status, 404);
});

test('MSG91 reports stop mail to bad addresses', async () => {
  await hook('/hooks/msg91', { recipient: 'zoya@example.test', eventId: '9', eventName: 'Failed', enhancedStatusCode: '5.1.1' });
  await travel(6);
  await cron();
  assert.equal((await got('zoya@example.test')).length, 1);
});

test('long delays do not cause a rush, and mail trouble loses nothing', async () => {
  await hook('/hooks/contacts', { list: 'Roadmap requests', contacts: [{ email: 'kabir@example.test' }] });
  await travel(30);
  const { config } = await import('../src/config.js');
  config.smtp.port = 1; // nothing listens here
  assert.match((await (await cron()).json()).error, /SMTP/);
  assert.match((await overview()).notices.join(), /not going out/);
  config.smtp.port = 1026;
  await cron(); await cron();
  assert.equal((await got('kabir@example.test')).length, 2, 'only the first overdue email');
  assert.deepEqual((await overview()).notices, []);
});

test('changing the password signs everyone out, and signing out works', async () => {
  const { config } = await import('../src/config.js');
  const old = config.appPassword; config.appPassword = 'another-password';
  assert.equal((await fetch(`${BASE}/api/overview`, { headers: { cookie } })).status, 401);
  config.appPassword = old;
  await ask('bad calls');
  assert.deepEqual(seen.at(-1).results, ['ERR to: Invalid email address', 'ERR There is no tool called send_now.', 'ERR That email was not found.']);
  assert.equal((await post('/api/logout')).status, 200);
  assert.equal((await fetch(`${BASE}/api/overview`, { headers: { cookie } })).status, 401);
});
