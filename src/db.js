import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';
import { config } from './config.js';
import { UserError } from './errors.js';

const SCHEMA = `
create table if not exists contacts (
  id int generated always as identity primary key,
  email text not null unique check (email = lower(email)),
  firstname text, lastname text,
  unsubscribed_at timestamptz, bounced_at timestamptz,
  created_at timestamptz not null default now());
create table if not exists lists (
  id int generated always as identity primary key, name text not null, created_at timestamptz not null default now());
create unique index if not exists lists_name on lists (lower(name));
create table if not exists list_members (
  list_id int not null references lists on delete cascade, contact_id int not null references contacts on delete cascade,
  primary key (list_id, contact_id));
create table if not exists emails (
  id int generated always as identity primary key,
  name text not null, subject text not null, preheader text not null, content jsonb not null,
  updated_at timestamptz not null default now());
create table if not exists sequences (
  id int generated always as identity primary key,
  name text not null, list_id int not null references lists, steps jsonb not null,
  active boolean not null default false, paused_at timestamptz, created_at timestamptz not null default now());
create table if not exists enrollments (
  sequence_id int not null references sequences on delete cascade, contact_id int not null references contacts on delete cascade,
  joined_at timestamptz not null default now(), primary key (sequence_id, contact_id));
-- One row per email per person. The unique key is what stops anyone getting the same step twice.
create table if not exists sends (
  id uuid primary key default gen_random_uuid(),
  sequence_id int references sequences on delete cascade, contact_id int references contacts on delete cascade,
  step int, email_id int not null references emails, address text,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  due_at timestamptz not null default now(), claimed_at timestamptz, sent_at timestamptz, opened_at timestamptz,
  attempts int not null default 0, error text,
  unique (sequence_id, contact_id, step));
create index if not exists sends_due on sends (due_at) where status in ('queued','sending');
create index if not exists sends_email on sends (email_id);
create index if not exists sends_contact on sends (contact_id, sent_at);
create table if not exists sessions (
  id text primary key, messages text not null default '[]', notes jsonb not null default '[]',
  busy_until timestamptz, expires_at timestamptz not null);
create table if not exists approvals (
  id uuid primary key, session_id text not null references sessions on delete cascade,
  card jsonb not null, action text not null, args jsonb not null, created_at timestamptz not null default now());
create table if not exists login_failures (ip text not null, at timestamptz not null default now());
create table if not exists state (key text primary key, value text, at timestamptz not null default now());
`;

let pool;
let ready;

function getPool() {
  if (pool) return pool;
  if (!config.databaseUrl) throw new UserError('No database is connected yet. Add one in Vercel under Storage, then redeploy.', 503);
  pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10_000 });
  pool.on('error', (err) => console.error('database connection lost:', err.message));
  attachDatabasePool(pool); // closes idle connections before Vercel pauses the function
  return pool;
}

/** Runs work in one transaction. */
export async function transaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const result = await work(async (sql, values) => (await client.query(sql, values)).rows);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally { client.release(); }
}

/** Creates missing tables, once per running copy. The lock stops two copies doing it together. */
const prepare = () => (ready ??= transaction(async (q) => {
  await q('select pg_advisory_xact_lock(914207)');
  await q(SCHEMA);
}).catch((err) => { ready = undefined; throw err; }));

export async function query(sql, values) {
  await prepare();
  return (await getPool().query(sql, values)).rows;
}
export const one = async (sql, values) => (await query(sql, values))[0];
export const closeDb = async () => { await pool?.end(); pool = ready = undefined; };
