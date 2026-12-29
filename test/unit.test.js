import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorOf, checkSteps } from '../src/sequence.js';
import { emailText, personalise, plainTokens, renderEmail } from '../src/template.js';
import { buildMessage, classifyError } from '../src/mailer.js';
import { actions, toolByName, toolDefinitions, uniquePeople } from '../src/tools.js';

const step = (day, when = 'everyone', time) => ({ day, email_id: 1, when, ...(time && { time }) });

test('impossible sequences are refused', () => {
  assert.deepEqual(checkSteps([step(0), step(5, 'everyone', '10:00'), step(7, 'if_opened'), step(7, 'if_not_opened'), step(10)]), []);
  assert.match(checkSteps([step(3, 'if_opened')])[0], /no earlier step/);
  assert.match(checkSteps([step(5), step(3)])[0], /earlier day/);
  assert.match(checkSteps([step(5), step(5, 'if_opened')])[0], /one day after/);
  assert.match(checkSteps([step(5, 'everyone', '18:00'), step(5, 'everyone', '09:00')])[0], /earlier time/);
  assert.equal(anchorOf([step(0), step(5), step(7, 'if_opened'), step(7, 'if_not_opened')], 3), 1);
});

const content = {
  headline: 'Hello <b>', greeting: 'Hi {firstname|there},', signature: 'Anuvesh\nArinox',
  button: { text: 'Go', url: 'https://www.arinox.ai/?a=1&b=2' },
  blocks: [{ type: 'paragraph', text: 'See **this** [page](https://www.arinox.ai/x) <script>alert(1)</script>' }, { type: 'points', items: [{ title: 'One' }] }],
};
const options = { contact: { firstname: '<i>Asha</i>', email: 'a@example.test' }, preheader: 'Short line', unsubscribeUrl: 'https://m.test/u/1' };

test('neither email text nor contact names can inject HTML', () => {
  const html = renderEmail(content, options);
  assert.ok(!/<script>|Hello <b>|<i>/.test(html));
  assert.ok(html.includes('Hi &lt;i&gt;Asha&lt;/i&gt;,') && html.includes('<strong>this</strong>'));
  assert.ok(html.includes('href="https://m.test/u/1"') && html.includes('Short line'));
  assert.match(emailText(html), /page \(https:\/\/www\.arinox\.ai\/x\)/);
  assert.ok(!emailText(html).includes('Short line'));
  assert.match(renderEmail(content, { ...options, contact: { firstname: null } }), /Hi there,/);
  assert.equal(personalise('{firstname|there} {other}', {}), 'there {other}');
  assert.equal(plainTokens('{firstname|there}, hi'), '[first name], hi');
});

test('messages carry custom headers and one-click unsubscribe', () => {
  const mail = { subject: 'Hi {firstname|you}', preheader: 'p', content: { ...content, from_name: 'Team', reply_to: 'r@example.test', headers: [{ name: 'X-Campaign', value: 'roadmap' }] } };
  const m = buildMessage({ mail, contact: { email: 'a@example.test' }, sendId: 'abc' });
  assert.equal(m.subject, 'Hi you');
  assert.equal(m.from.name, 'Team');
  assert.equal(m.replyTo, 'r@example.test');
  assert.equal(m.headers['X-Campaign'], 'roadmap');
  assert.match(m.headers['List-Unsubscribe'], /\/u\/abc>$/);
});

test('a mail that may have gone out is never repeated', () => {
  assert.equal(classifyError({ code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }), 'setup');
  assert.equal(classifyError({ code: 'ECONNECTION', command: 'CONN' }), 'setup');
  assert.equal(classifyError({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 }), 'refused');
  assert.equal(classifyError({ code: 'EMESSAGE', command: 'DATA', responseCode: 451 }), 'later');
  assert.equal(classifyError({ code: 'ETIMEDOUT', command: 'DATA' }), 'unclear');
});

test('the AI cannot send, start or add people by itself', () => {
  const names = toolDefinitions.map((t) => t.name);
  assert.equal(names.length, 11);
  for (const action of Object.keys(actions)) assert.ok(action === 'save_email' || !names.includes(action));
  const save = toolByName.get('save_email').schema;
  const good = { name: 'n', subject: 's', preheader: 'p', ...content };
  assert.ok(save.safeParse(good).success);
  assert.ok(!save.safeParse({ ...good, subject: 'a\r\nBcc: x@example.test' }).success);
  assert.ok(!save.safeParse({ ...good, headers: [{ name: 'Bcc', value: 'x' }] }).success);
  assert.ok(!save.safeParse({ ...good, headers: [{ name: 'X-A', value: 'x\r\nBcc: y' }] }).success);
  assert.ok(!save.safeParse({ ...good, button: { text: 'x', url: 'javascript:alert(1)' } }).success);
  assert.equal(uniquePeople([{ email: 'A@x.test' }, { email: 'a@x.test', firstname: 'A' }])[0].firstname, 'A');
});
