const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c));
  return node;
};
const log = $('log');
const welcome = $('welcome');
let busy = false;

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Assistant': '1' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== 'api/login') showLogin();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function showLogin() { $('login').hidden = false; $('app').hidden = true; $('top').hidden = true; }

const scroll = () => { log.scrollTop = log.scrollHeight; };
const put = (node) => { welcome.hidden = true; log.append(node); scroll(); return node; };

/** Bold, links, dash lists and paragraphs. Built from text nodes, so nothing in a reply can run as HTML. */
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^\s)]+\))/).map((part) => {
    const link = part.match(/^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/);
    if (link) return el('a', { href: link[2], target: '_blank', rel: 'noopener', textContent: link[1] });
    return part.startsWith('**') && part.endsWith('**') && part.length > 4 ? el('strong', { textContent: part.slice(2, -2) }) : part;
  });
}
function format(text) {
  const out = [];
  let ul = null;
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*[-•]\s+(.*)/);
    if (item) { if (!ul) out.push(ul = el('ul')); ul.append(el('li', {}, ...inline(item[1]))); continue; }
    ul = null;
    if (line.trim()) out.push(el('p', {}, ...inline(line)));
  }
  return out;
}

function approvalCard(card) {
  const node = el('div', { className: 'card approval' });
  node.dataset.id = card.id;
  const settle = (message, ok) => {
    node.classList.add('settled');
    node.querySelector('.row')?.remove(); node.querySelector('.warn')?.remove(); node.querySelector('.error')?.remove();
    node.append(el('p', { className: ok ? 'result' : 'result no', textContent: message }));
  };
  node.settle = settle;
  const error = el('p', { className: 'error' });
  const yes = el('button', { type: 'button', className: 'primary', textContent: card.button });
  const no = el('button', { type: 'button', textContent: 'Cancel' });
  const decide = async (action) => {
    yes.disabled = no.disabled = true;
    if (action === 'approve') yes.textContent = 'Working…';
    try { settle((await api(`api/approvals/${card.id}/${action}`, {})).message, action === 'approve'); refresh(); }
    catch (err) { settle(err.message, false); }
  };
  yes.onclick = () => decide('approve');
  no.onclick = () => decide('decline');
  node.append(el('h3', { textContent: card.title }), el('ul', {}, ...card.lines.map((l) => el('li', { textContent: l }))),
    card.warning && el('p', { className: 'warn', textContent: card.warning }), error, el('div', { className: 'row' }, yes, no));
  return node;
}

function mailCard(mail) {
  return el('div', { className: 'card mail' },
    el('div', {}, el('strong', { textContent: mail.name }), el('span', { textContent: mail.subject })),
    el('button', { type: 'button', textContent: 'Preview', onclick: () => preview(mail.id) }));
}

async function preview(id) {
  try {
    const mail = await api(`api/emails/${id}`);
    $('preview-subject').textContent = mail.subject;
    $('preview-preheader').textContent = mail.preheader;
    $('frame').srcdoc = mail.html;
    $('preview').showModal();
  } catch (err) { notice(err.message); }
}

function notice(text) { $('notice').textContent = text || ''; $('notice').hidden = !text; }

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function refresh() {
  const data = await api('api/overview');
  const names = new Map(data.emails.map((e) => [e.id, e.name]));
  $('setup').replaceChildren(...data.notices.map((n) => el('li', { textContent: n })));
  $('setup').hidden = !data.notices.length;
  const fill = (id, items, empty, draw) =>
    $(id).replaceChildren(...(items.length ? items.map(draw) : [el('p', { className: 'none', textContent: empty })]));

  fill('sequences', data.sequences, 'No sequences yet.', (s) => {
    const action = el('button', { type: 'button', textContent: s.active ? 'Pause' : s.people ? 'Resume' : 'Start' });
    action.onclick = async () => {
      action.disabled = true;
      try {
        const { card } = await api(`api/sequences/${s.id}/${s.active ? 'pause' : 'start'}`, {});
        if (card) { put(approvalCard(card)); $('panel').classList.remove('open'); }
        notice('');
        await refresh();
      } catch (err) { notice(err.message); $('panel').classList.remove('open'); action.disabled = false; }
    };
    return el('div', { className: 'item' }, el('div', {},
      el('b', { textContent: s.name }),
      el('small', { className: s.active ? 'on' : '', textContent: `${s.active ? 'Running' : s.people ? 'Paused' : 'Not started'}, ${s.list_name}` }),
      s.active && s.next_due && el('small', { textContent: `Next email ${new Date(s.next_due).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` }),
      ...s.steps.map((x) => el('small', { textContent: `Day ${x.day}${x.time ? `, ${x.time}` : ''}: ${names.get(x.email_id) ?? 'missing email'}${{ if_opened: ' (if opened)', if_not_opened: ' (if not opened)' }[x.when] ?? ''}` }))), action);
  });
  fill('emails', data.emails, 'No emails yet.', (m) => el('div', { className: 'item' }, el('div', {},
    el('b', { textContent: m.name }),
    el('small', { textContent: m.sent || m.failed ? `Sent ${m.sent}, opened ${m.opened}${m.failed ? `, failed ${m.failed}` : ''}` : 'Not sent yet' })),
    el('button', { type: 'button', textContent: 'Preview', onclick: () => preview(m.id) })));
  fill('lists', data.lists, 'No lists yet.', (l) => el('div', { className: 'item' },
    el('b', { textContent: l.name }), el('small', { textContent: plural(l.contacts, 'person', 'people') })));
  return data;
}

async function ask(text) {
  if (busy || !text.trim()) return;
  busy = true; $('send').disabled = true; notice('');
  put(el('div', { className: 'me' }, el('p', { textContent: text })));
  let current = null;
  let said = '';
  let step = put(el('div', { className: 'step now', textContent: 'Thinking' }));
  const settleStep = () => { if (step) { if (step.textContent === 'Thinking') step.remove(); else step.classList.remove('now'); step = null; } };
  const think = () => { settleStep(); step = put(el('div', { className: 'step now', textContent: 'Thinking' })); };
  const on = {
    text: ({ delta }) => { if (!current) { settleStep(); current = put(el('div', { className: 'say' })); said = ''; } said += delta; current.replaceChildren(...format(said)); scroll(); },
    reset_text: () => { current?.remove(); current = null; },
    text_break: () => { current = null; think(); },
    tool: ({ label }) => { current = null; settleStep(); step = put(el('div', { className: 'step now', textContent: label })); },
    approval: (card) => { settleStep(); put(approvalCard(card)); },
    approval_expired: ({ id }) => document.querySelector(`[data-id="${id}"]`)?.settle('Out of date, because the email changed.', false),
    email: (mail) => { settleStep(); put(mailCard(mail)); refresh().catch(() => {}); },
    changed: () => refresh().catch(() => {}),
    error: ({ message }) => { settleStep(); put(el('p', { className: 'error', textContent: message })); },
  };
  try {
    const res = await fetch('api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Assistant': '1' }, body: JSON.stringify({ text }) });
    if (!res.ok) { const e = await res.json().catch(() => ({})); if (res.status === 401) showLogin(); throw new Error(e.error || 'Something went wrong.'); }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) if (part.startsWith('data: ')) { const data = JSON.parse(part.slice(6)); on[data.event]?.(data); }
    }
  } catch (err) { on.error({ message: err instanceof TypeError ? 'The connection dropped. Try again.' : err.message }); }
  settleStep();
  busy = false; $('send').disabled = false; $('text').focus();
}

$('login-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button');
  button.disabled = true; $('login-error').textContent = '';
  try { await api('api/login', Object.fromEntries(new FormData(form))); form.reset(); await start(); }
  catch (err) { $('login-error').textContent = err.message; }
  button.disabled = false;
};
const box = $('text');
const fit = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; };
box.oninput = fit;
box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); } };
$('composer').onsubmit = (e) => { e.preventDefault(); if (busy) return; const text = box.value; box.value = ''; fit(); ask(text); };
$('ideas').onclick = (e) => { if (e.target.tagName === 'BUTTON') { box.value = e.target.textContent; fit(); box.focus(); } };
$('reset').onclick = async () => { try { await api('api/reset', {}); log.replaceChildren(welcome); welcome.hidden = false; notice(''); } catch (err) { notice(err.message); } };
$('logout').onclick = async () => { await api('api/logout', {}).catch(() => {}); location.reload(); };
$('toggle-panel').onclick = () => $('toggle-panel').setAttribute('aria-expanded', $('panel').classList.toggle('open'));
$('close-preview').onclick = () => $('preview').close();
document.querySelector('.sizes').onclick = (e) => {
  if (!e.target.dataset.width) return;
  $('frame').style.width = e.target.dataset.width;
  for (const b of document.querySelectorAll('.sizes [data-width]')) b.setAttribute('aria-pressed', b === e.target);
};

async function start() {
  try {
    const data = await refresh();
    $('login').hidden = true; $('app').hidden = false; $('top').hidden = false;
    for (const card of data.approvals) if (!document.querySelector(`[data-id="${card.id}"]`)) put(approvalCard(card));
  } catch (err) { showLogin(); if (err.message !== 'Please sign in.') $('login-error').textContent = err.message; }
}
start();
