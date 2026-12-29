import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from './config.js';
import { query } from './db.js';
import { sendDue, sendTest } from './engine.js';
import { UserError } from './errors.js';
import { checkSteps } from './sequence.js';
import * as store from './store.js';
import { plainTokens } from './template.js';

const httpsUrl = z.string().max(2000).regex(/^https:\/\/[^\s"<>]+$/, 'must be a full https:// address');
const button = z.strictObject({ text: z.string().min(1).max(60), url: httpsUrl });
const address = z.email().max(254);
const id = z.number().int().positive();
const line = (max) => z.string().min(1).max(max).regex(/^[^\r\n]*$/, 'must be one line');

export const person = z.strictObject({ email: address, firstname: z.string().max(60).optional(), lastname: z.string().max(60).optional() });

/** One entry per address. A repeat only fills in missing names. */
export function uniquePeople(contacts) {
  const byEmail = new Map();
  for (const c of contacts) {
    const email = c.email.toLowerCase();
    byEmail.set(email, { ...c, ...byEmail.get(email), email });
  }
  return [...byEmail.values()];
}

const block = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('paragraph'), text: z.string().min(1).max(3000) }),
  z.strictObject({
    type: z.literal('points'),
    items: z.array(z.strictObject({
      label: z.string().max(80).optional(), title: z.string().min(1).max(200), text: z.string().max(600).optional(),
    })).min(1).max(8),
  }),
  z.strictObject({ type: z.literal('button'), text: z.string().min(1).max(60), url: httpsUrl }),
]);

const step = z.strictObject({
  day: z.number().int().min(0).max(365).describe('Days after the person joins the list. 0 sends straight away.'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('Send time as HH:MM, 24-hour, in the platform timezone. Emails go out within about 15 minutes of it. Ignored on day 0.'),
  email_id: id,
  when: z.enum(['everyone', 'if_opened', 'if_not_opened'])
    .describe('if_opened and if_not_opened refer to the latest earlier step that goes to everyone.'),
});

/** Puts an approval card in front of the person. The action runs only when they press the button. */
async function propose(ctx, { title, lines, warning, button: label, emailIds = [], action, args }) {
  const card = { id: randomUUID(), title, lines, warning: warning || null, button: label, emailIds };
  await query('insert into approvals (id, session_id, card, action, args) values ($1,$2,$3,$4,$5)',
    [card.id, ctx.sessionId, JSON.stringify(card), action, JSON.stringify(args)]);
  ctx.emit('approval', card);
  return { status: 'waiting_for_approval', message: 'An approval card is on screen. Nothing has happened yet.', card: { title, lines, warning } };
}

/** What approving a card does. The AI cannot reach these. */
export const actions = {
  start_sequence: async ({ id, name }) => {
    await store.startSequence(id);
    const { error } = await sendDue({ budgetMs: 15_000 });
    return `"${name}" is running.${error ? ` Nothing has gone out yet: ${error}` : ''}`;
  },
  save_email: async ({ id, fields }) => { await store.saveEmail(id, fields); return `"${fields.name}" was updated.`; },
  send_test: async ({ email_id, to }) => { await sendTest(email_id, to); return `Test sent to ${to}.`; },
  add_contacts: async ({ list_id, list_name, people }) => {
    const { added, blocked } = await store.addContacts(list_id, people);
    await sendDue({ budgetMs: 15_000 });
    return `${added} added to "${list_name}".${blocked ? ` ${blocked} of them unsubscribed or bounced before, so they get no email.` : ''}`;
  },
};

const describeStep = (s, names) => {
  const who = { everyone: '', if_opened: ', only if they opened the previous email', if_not_opened: ', only if they did not open the previous email' }[s.when];
  return `Day ${s.day}${s.day && s.time ? ` at ${s.time}` : ''}: ${names.get(s.email_id) ?? `email ${s.email_id}`}${who}`;
};
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function proposeStart(ctx, sequenceId) {
  const seq = await store.sequence(sequenceId);
  if (seq.active) throw new UserError('This sequence is already running.');
  if (config.isPreview) throw new UserError('Sequences start only on the live site, not on a preview copy.');
  if (config.isLocal && !config.allowLocalSequences) {
    throw new UserError('Sequences cannot start on this local copy, because unsubscribe links only work on this computer.');
  }
  if (!config.mailReady) throw new UserError('Sequences cannot start until the mail settings are filled in.');
  if (!config.cronSecret) throw new UserError('Sequences cannot start until CRON_SECRET is set, because the later emails would never go out.');
  const names = new Map((await store.emails()).map((e) => [e.id, `"${plainTokens(e.subject)}"`]));
  const people = (await store.lists()).find((l) => l.id === seq.list_id).contacts;
  return propose(ctx, {
    title: `${seq.people ? 'Resume' : 'Start'} "${seq.name}"`,
    lines: [`Sends to ${seq.list_name} (${count(people, 'person', 'people')}), and to anyone added later`, ...seq.steps.map((s) => describeStep(s, names))],
    warning: people ? 'This sends real email. Only start it if these people agreed to hear from you.' : 'The list is empty, so nothing goes out until you add people.',
    button: 'Start sending', emailIds: seq.steps.map((s) => s.email_id),
    action: 'start_sequence', args: { id: seq.id, name: seq.name },
  });
}

const forAi = ({ list_id, list_name, next_due, ...s }) => ({ ...s, list: { id: list_id, name: list_name }, next_email_at: next_due });

const define = (name, description, schema, label, run) => ({ name, description, schema, label, run });

export const tools = [
  define('get_overview', 'Lists every sequence, email and contact list, with sent and open counts and whether each sequence is running. Use it before referring to existing items.',
    z.strictObject({}), () => 'Looking at your emails and sequences', async () => {
      const [sequences, emails, lists] = await Promise.all([store.sequences(), store.emails(), store.lists()]);
      return { sequences: sequences.map(forAi), emails, lists };
    }),

  define('get_email', 'Reads the full content of one email, in the same shape save_email takes.',
    z.strictObject({ email_id: id }), () => 'Reading the email', async (ctx, { email_id }) => {
      const { content, ...mail } = await store.email(email_id);
      return { ...mail, ...content };
    }),

  define('save_email', 'Creates an email in the Arinox design, or replaces the content of an existing one when email_id is given. It does not send anything. When replacing, supply the full content, not only the changes. The logo, footer and unsubscribe link are added for you.',
    z.strictObject({
      email_id: id.optional().describe('Only when changing an existing email.'),
      name: z.string().min(1).max(120).describe('Internal name, for example "Welcome". Recipients never see it.'),
      subject: line(150),
      preheader: line(130).describe('The short line inbox apps show after the subject. Must add to the subject, not repeat it.'),
      headline: z.string().min(1).max(120),
      subheadline: z.string().max(300).optional(),
      button: button.optional().describe('Main button, shown under the headline.'),
      greeting: z.string().min(1).max(200).describe('For example: Hi {firstname|there},'),
      blocks: z.array(block).min(1).max(15).describe('Text may use **bold** and [link text](https://address).'),
      signature: z.string().min(1).max(200),
      from_name: line(80).optional().describe('Sender name, only when the person asks for a different one than usual.'),
      reply_to: address.optional().describe('Only when the person asks for replies to go to another address.'),
      headers: z.array(z.strictObject({
        name: z.string().regex(/^X-[A-Za-z0-9-]{1,60}$/, 'must start with X-'), value: z.string().regex(/^[\x20-\x7e]{1,300}$/, 'must be one line of plain characters'),
      })).max(10).optional().describe('Custom email headers, only when the person asks for them.'),
    }), (i) => `Writing "${i.name}"`, async (ctx, { email_id, name, subject, preheader, ...content }) => {
      const fields = { name, subject, preheader, content };
      if (email_id) {
        await store.email(email_id);
        // An approval describes what the person saw, so it lapses when that email changes.
        const lapsed = await query(`delete from approvals where card->'emailIds' @> to_jsonb($1::int) returning id`, [email_id]);
        for (const { id: key } of lapsed) ctx.emit('approval_expired', { id: key });
        const live = (await store.sequences()).filter((s) => s.active && s.steps.some((x) => x.email_id === email_id));
        if (live.length) {
          return propose(ctx, {
            title: `Change "${name}" while it is being sent`,
            lines: [`New subject: ${plainTokens(subject)}`, `Used by: ${live.map((s) => s.name).join(', ')}`],
            warning: 'People who have not received this email yet will get the new version.',
            button: 'Save the change', emailIds: [email_id], action: 'save_email', args: { id: email_id, fields },
          });
        }
      }
      const saved = await store.saveEmail(email_id, fields);
      ctx.emit('email', { id: saved.id, name: saved.name, subject: plainTokens(saved.subject) });
      return { email_id: saved.id, status: 'saved', message: 'A preview is on screen.' };
    }),

  define('create_sequence', 'Creates a timed series of emails for one list. It is created paused: use request_start to ask for it to be switched on. A single email to a whole list is a sequence with one step on day 0.',
    z.strictObject({ name: z.string().min(1).max(120), list_id: id, steps: z.array(step).min(1).max(20) }),
    (i) => `Setting up "${i.name}"`, async (ctx, { name, list_id, steps }) => {
      const problems = checkSteps(steps);
      if (problems.length) throw new UserError(problems.join(' '));
      const known = new Set((await store.emails()).map((e) => e.id));
      const missing = steps.filter((s) => !known.has(s.email_id)).map((s) => s.email_id);
      if (missing.length) throw new UserError(`No email with id ${missing.join(', ')}.`);
      const seq = await store.createSequence({ name, listId: list_id, steps });
      ctx.emit('changed', {});
      return { sequence_id: seq.id, status: 'created_paused', steps: seq.steps };
    }),

  define('request_start', 'Shows the person an approval card to start or resume a sequence. It starts only if they approve.',
    z.strictObject({ sequence_id: id }), () => 'Preparing the start approval', (ctx, { sequence_id }) => proposeStart(ctx, sequence_id)),

  define('pause_sequence', 'Pauses a running sequence straight away. No further emails go out until it is started again.',
    z.strictObject({ sequence_id: id }), () => 'Pausing the sequence', async (ctx, { sequence_id }) => {
      await store.pauseSequence(sequence_id);
      ctx.emit('changed', {});
      return { status: 'paused' };
    }),

  define('request_test_email', 'Shows the person an approval card to send one copy of an email to one address.',
    z.strictObject({ email_id: id, to: address }), () => 'Preparing the test email', async (ctx, { email_id, to }) => {
      const mail = await store.email(email_id);
      return propose(ctx, {
        title: 'Send a test email', lines: [`To: ${to}`, `Subject: [Test] ${plainTokens(mail.subject)}`],
        warning: config.isLocal ? 'The unsubscribe link will only open on this computer.' : null,
        button: 'Send test', emailIds: [email_id], action: 'send_test', args: { email_id, to },
      });
    }),

  define('find_contacts', 'Searches contacts by name or email address. An empty search returns the newest ones.',
    z.strictObject({ search: z.string().max(200), limit: z.number().int().min(1).max(50) }),
    () => 'Looking up contacts', (ctx, { search, limit }) => store.contacts(search, limit)),

  define('unsubscribe_contact', 'Stops all future email to one address straight away. It cannot be undone here, so use it only when the person asks for it.',
    z.strictObject({ email: address }), (i) => `Unsubscribing ${i.email}`, async (ctx, { email }) => {
      if (!await store.unsubscribe(email)) throw new UserError(`${email} is not a contact.`);
      ctx.emit('changed', {});
      return { status: 'unsubscribed' };
    }),

  define('create_list', 'Creates an empty contact list.',
    z.strictObject({ name: z.string().min(1).max(120) }), (i) => `Creating the list "${i.name}"`, async (ctx, { name }) => {
      const made = await store.createList(name);
      ctx.emit('changed', {});
      return made;
    }),

  define('request_add_contacts', 'Shows the person an approval card to add people to a list. They are added only if approved. Up to 200 at a time.',
    z.strictObject({
      list_id: id, contacts: z.array(person).min(1).max(200),
    }), (i) => `Preparing ${count(i.contacts.length, 'contact', 'contacts')}`, async (ctx, { list_id, contacts }) => {
      const target = (await store.lists()).find((l) => l.id === list_id);
      if (!target) throw new UserError(`No list with id ${list_id}.`);
      const running = (await store.sequences()).filter((s) => s.active && s.list_id === list_id);
      const people = uniquePeople(contacts);
      const shown = people.slice(0, 10).map((c) => [c.firstname, c.lastname, `<${c.email}>`].filter(Boolean).join(' '));
      return propose(ctx, {
        title: `Add ${count(people.length, 'person', 'people')} to "${target.name}"`,
        lines: [...shown, ...(people.length > 10 ? [`and ${people.length - 10} more`] : [])],
        warning: running.length
          ? `They will start receiving ${running.map((s) => `"${s.name}"`).join(', ')}. Only add people who agreed to hear from you.`
          : 'Only add people who agreed to hear from you.',
        button: 'Add them', action: 'add_contacts', args: { list_id, list_name: target.name, people },
      });
    }),
];

export const toolByName = new Map(tools.map((t) => [t.name, t]));

export const toolDefinitions = tools.map((t) => {
  const { $schema, ...input_schema } = z.toJSONSchema(t.schema);
  return { name: t.name, description: t.description, input_schema, eager_input_streaming: true };
});
