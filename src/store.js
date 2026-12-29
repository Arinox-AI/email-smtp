import { config } from './config.js';
import { one, query, transaction } from './db.js';
import { UserError } from './errors.js';

/** When a step is due: the same clock time as joining, or the set time on that day, in the platform's timezone. */
const DUE = (joined, step) => `(case
  when (${step}->>'day')::int > 0 and ${step}->>'time' is not null
  then ((${joined} at time zone $1)::date + (${step}->>'day')::int + (${step}->>'time')::time) at time zone $1
  else ((${joined} at time zone $1) + (${step}->>'day')::int * interval '1 day') at time zone $1 end)`;

const found = (row, what) => { if (!row) throw new UserError(`${what} was not found.`, 404); return row; };

export const emails = () => query(`
  select e.id, e.name, e.subject, e.preheader, count(s.sent_at)::int as sent, count(s.opened_at)::int as opened,
    count(*) filter (where s.status = 'failed')::int as failed
  from emails e left join sends s on s.email_id = e.id and s.sequence_id is not null group by e.id order by e.id desc`);
export const email = async (id) => found(await one('select id, name, subject, preheader, content from emails where id = $1', [id]), 'That email');

export async function saveEmail(id, { name, subject, preheader, content }) {
  const values = [name, subject, preheader, JSON.stringify(content)];
  return found(id
    ? await one('update emails set name=$1, subject=$2, preheader=$3, content=$4, updated_at=now() where id=$5 returning id, name, subject', [...values, id])
    : await one('insert into emails (name, subject, preheader, content) values ($1,$2,$3,$4) returning id, name, subject', values), 'That email');
}

export const lists = () => query(`
  select l.id, l.name, count(c.id)::int as contacts from lists l
  left join list_members m on m.list_id = l.id
  left join contacts c on c.id = m.contact_id and c.unsubscribed_at is null and c.bounced_at is null
  group by l.id order by l.name`);

export async function createList(name) {
  const made = await one('insert into lists (name) values ($1) on conflict do nothing returning id, name', [name]);
  if (!made) throw new UserError(`There is already a list called "${name}".`);
  return made;
}

export const contacts = (search, limit) => query(`
  select id, email, firstname, lastname, unsubscribed_at is not null as unsubscribed, bounced_at is not null as bounced
  from contacts where $1 = '' or strpos(lower(concat_ws(' ', firstname, lastname, email)), lower($1)) > 0
  order by id desc limit $2`, [search.trim(), limit]);

/** Adds people to a list. Someone who unsubscribed earlier stays unsubscribed. */
export async function addContacts(listId, people) {
  await query('select 1');
  return transaction(async (q) => {
    if (!(await q('select 1 from lists where id = $1', [listId])).length) throw new UserError('That list was not found.', 404);
    const rows = await q(`
      insert into contacts (email, firstname, lastname)
      select lower(p.email), nullif(p.firstname, ''), nullif(p.lastname, '') from jsonb_to_recordset($1::jsonb) as p(email text, firstname text, lastname text)
      on conflict (email) do update set firstname = coalesce(excluded.firstname, contacts.firstname), lastname = coalesce(excluded.lastname, contacts.lastname)
      returning id, unsubscribed_at is not null or bounced_at is not null as blocked`, [JSON.stringify(people)]);
    await q('insert into list_members select $1, unnest($2::int[]) on conflict do nothing', [listId, rows.map((r) => r.id)]);
    return { added: rows.length, blocked: rows.filter((r) => r.blocked).length };
  });
}

/** Stops all future email to one address. */
export async function unsubscribe(email) {
  const row = await one('update contacts set unsubscribed_at = coalesce(unsubscribed_at, now()) where email = lower($1) returning id', [email]);
  return Boolean(row);
}

const SEQUENCES = `select s.id, s.name, s.active, s.steps, s.list_id, l.name as list_name,
  (select count(*)::int from enrollments e where e.sequence_id = s.id) as people,
  (select min(due_at) from sends x where x.sequence_id = s.id and x.status = 'queued') as next_due
  from sequences s join lists l on l.id = s.list_id`;
export const sequences = () => query(`${SEQUENCES} order by s.id desc`);
export const sequence = async (id) => found(await one(`${SEQUENCES} where s.id = $1`, [id]), 'That sequence');
export async function createSequence({ name, listId, steps }) {
  found(await one('select 1 from lists where id = $1', [listId]), 'That list');
  return one('insert into sequences (name, list_id, steps) values ($1,$2,$3) returning id, name, steps', [name, listId, JSON.stringify(steps)]);
}

export async function pauseSequence(id) {
  found(await one('select 1 from sequences where id = $1', [id]), 'That sequence');
  await query('update sequences set active = false, paused_at = now() where id = $1 and active', [id]);
}

/** Starts or resumes. A pause moves the remaining emails back by as long as it lasted, so nobody gets several at once. */
export async function startSequence(id) {
  await query('select 1');
  await transaction(async (q) => {
    const [seq] = await q('select active, paused_at from sequences where id = $1 for update', [id]);
    found(seq, 'That sequence');
    if (seq.active) return;
    if (seq.paused_at) {
      await q('update enrollments set joined_at = joined_at + (now() - $2::timestamptz) where sequence_id = $1', [id, seq.paused_at]);
      await q(`update sends x set due_at = greatest(x.due_at, ${DUE('e.joined_at', '(s.steps->x.step)')})
        from enrollments e, sequences s where x.sequence_id = $2 and x.status = 'queued' and s.id = x.sequence_id
        and e.sequence_id = x.sequence_id and e.contact_id = x.contact_id`, [config.timezone, id]);
    }
    await q('update sequences set active = true, paused_at = null where id = $1', [id]);
  });
}

/** Schedules every step for people who are on a running sequence's list and not in it yet. */
export const enroll = () => query(`
  with joined as (
    insert into enrollments (sequence_id, contact_id)
    select s.id, m.contact_id from sequences s join list_members m on m.list_id = s.list_id join contacts c on c.id = m.contact_id
    where s.active and c.unsubscribed_at is null and c.bounced_at is null
    on conflict do nothing returning sequence_id, contact_id, joined_at)
  insert into sends (sequence_id, contact_id, step, email_id, due_at)
  select j.sequence_id, j.contact_id, t.n - 1, (t.step->>'email_id')::int, ${DUE('j.joined_at', 't.step')}
  from joined j join sequences s on s.id = j.sequence_id cross join lateral jsonb_array_elements(s.steps) with ordinality as t(step, n)`, [config.timezone]);

/**
 * Takes the next due emails. Two runs can never take the same one, and a person's steps always go in order.
 * The lock on the sequence means a pause waits for this to finish, and nothing is taken after it.
 */
export const claimDue = (limit) => query(`
  update sends set status = 'sending', claimed_at = now(), attempts = attempts + 1 where id in (
    select s.id from sends s join sequences q on q.id = s.sequence_id
    where s.status = 'queued' and s.due_at <= now() and q.active
    and not exists (select 1 from sends p where p.sequence_id = s.sequence_id and p.contact_id = s.contact_id and p.step < s.step and p.status in ('queued','sending'))
    order by s.due_at limit $1 for update of s skip locked for share of q)
  returning id, sequence_id, contact_id, step, email_id, attempts, due_at`, [limit]);

export const setState = (key, value) =>
  query('insert into state (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value, at = now()', [key, value]);
export const getState = async (key) => one('select value, at from state where key = $1', [key]);
