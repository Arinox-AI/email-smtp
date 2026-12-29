// Arinox email layout. Table based with inline styles, because email apps ignore most modern CSS.
const FONT = "Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

export const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Puts a person's details in place of {firstname|fallback} and {lastname|fallback}. */
export const personalise = (text, contact) =>
  String(text).replace(/\{(firstname|lastname|email)(?:\|([^{}]*))?\}/g, (_, field, fallback) => contact?.[field] || fallback || '');

const fill = (value, contact) => typeof value === 'string' ? personalise(value, contact)
  : Array.isArray(value) ? value.map((v) => fill(v, contact))
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ['type', 'url'].includes(k) ? v : fill(v, contact)]))
  : value;

/**
 * @param {object} mail headline, subheadline, button, greeting, blocks, signature
 * @param {{contact: object, preheader: string, unsubscribeUrl: string, pixelUrl?: string}} options
 */
export function renderEmail(mail, { contact, preheader, unsubscribeUrl, pixelUrl }) {
  mail = fill(mail, contact);
  const link = (url, style, text) => `<a href="${escapeHtml(url)}" style="${style}">${text}</a>`;
  const inline = (text) => escapeHtml(text)
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, (_, t, u) =>
      `<a href="${u}" style="color:#a83c00;font-weight:600;">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
  const button = (b) => `<table role="presentation" class="btn" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#ff6301" style="background-color:#ff6301;border-radius:8px;mso-padding-alt:15px 26px;">${
    link(b.url, 'display:inline-block;padding:15px 26px;color:#0b0b0d;font-size:16px;line-height:20px;font-weight:600;text-decoration:none;', escapeHtml(b.text))}</td></tr></table>`;
  const row = (inner, padding) => `<tr><td class="pad" bgcolor="#fdfcf9" style="background-color:#fdfcf9;padding:${padding};color:#17171a;font-size:16px;line-height:25px;">${inner}</td></tr>`;

  const blocks = mail.blocks.map((b) => {
    if (b.type === 'button') return row(button(b), '8px 44px 16px');
    if (b.type === 'points') {
      return row(b.items.map((i) => `<div style="border-top:1px solid #cfc8c3;padding:18px 0;">${
        i.label ? `<p style="margin:0 0 4px;color:#5b5b60;font-size:14px;line-height:20px;">${inline(i.label)}</p>` : ''
      }<p style="margin:0 0 4px;font-size:18px;line-height:25px;font-weight:600;">${inline(i.title)}</p>${
        i.text ? `<p style="margin:0;">${inline(i.text)}</p>` : ''}</div>`).join(''), '8px 44px 0');
    }
    return row(`<p style="margin:0;">${inline(b.text)}</p>`, '8px 44px');
  }).join('\n');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>${escapeHtml(mail.headline)}</title>
<style>
body{margin:0;padding:0;width:100%;-webkit-text-size-adjust:100%}
table{border-collapse:collapse}
@media (max-width:620px){.wrap{width:100%!important}.outer{padding:0!important}.pad{padding-left:24px!important;padding-right:24px!important}.h1{font-size:34px!important;line-height:38px!important}}
</style></head>
<body style="margin:0;padding:0;background-color:#f5f3ec;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(personalise(preheader, contact))}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f5f3ec"><tr><td class="outer" align="center" style="padding:32px 12px;">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;font-family:${FONT};">
<tr><td class="pad" bgcolor="#0b0b0d" style="background-color:#0b0b0d;padding:32px 44px 44px;">
${link('https://www.arinox.ai/', 'color:#ff6301;font-size:20px;line-height:24px;font-weight:800;letter-spacing:3px;text-decoration:none;', 'ARINOX')}
<h1 class="h1" style="margin:52px 0 18px;color:#fdfcf9;font-size:44px;line-height:48px;font-weight:500;letter-spacing:-1.4px;">${escapeHtml(mail.headline)}</h1>
${mail.subheadline ? `<p style="margin:0 0 30px;color:#cfc8c3;font-size:17px;line-height:26px;">${escapeHtml(mail.subheadline)}</p>` : ''}
${mail.button ? button(mail.button) : ''}
</td></tr>
${row(`<p style="margin:0;">${inline(mail.greeting)}</p>`, '40px 44px 8px')}
${blocks}
${row(`<p style="margin:0;">${inline(mail.signature)}</p>`, '18px 44px 44px')}
<tr><td class="pad" style="padding:26px 44px 36px;color:#5b5b60;font-size:13px;line-height:20px;">Adisen Tech Private Limited, Bengaluru<br>
${link('https://www.arinox.ai/privacy', 'color:#5b5b60;', 'Privacy')} &nbsp;&middot;&nbsp; <a href="${escapeHtml(unsubscribeUrl)}" style="color:#5b5b60;">Unsubscribe</a></td></tr>
</table></td></tr></table>${pixelUrl ? `<img src="${escapeHtml(pixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;">` : ''}</body></html>`;
}

/** Plain text version, sent alongside the HTML. */
export function emailText(html) {
  return html
    .replace(/<div style="display:none[\s\S]*?<\/div>/, '')
    .replace(/<(style|title|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<\/(p|h1|h2|h3|tr|div|table)>|<br>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|&middot;|&zwnj;|&#847;/g, ' ').replace(/&ldquo;|&rdquo;|&quot;/g, '"').replace(/&rsquo;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/** Text for people to read, without personalisation codes. */
export const plainTokens = (text) => String(text ?? '')
  .replace(/\{(firstname|lastname|email)(\|[^{}]*)?\}/g, (_, f) => `[${{ firstname: 'first name', lastname: 'last name', email: 'email' }[f]}]`);
