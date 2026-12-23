// Form checks and email delivery, shared by the Static Web Apps function (api/src/form.mjs) and server.mjs.
//
// Env: RESEND_API_KEY, FORM_TO (default ctagronomy@gmail.com),
//      FORM_FROM (a sender on a Resend-verified domain; default website@ctagronomy.com)
const TO = process.env.FORM_TO || 'ctagronomy@gmail.com';
const FROM = process.env.FORM_FROM || 'CTA Website <website@ctagronomy.com>';
const LIMIT = 32_000;

const REQUIRED = { contact: ['fullname', 'email'], quote: ['fullname', 'email'], dealer: ['fullname', 'company', 'email', 'territory'] };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LABELS = { fullname: 'Name', org: 'Organization', company: 'Company', email: 'Email', phone: 'Phone', type: 'I manage', customers: 'Customers are mostly', territory: 'Territory', message: 'Message' };
const hits = new Map(); // naive per-IP rate limit: 8 posts / 10 min

const clip = (v, n = 4000) => String(v ?? '').slice(0, n);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function validate(data) {
  const kind = REQUIRED[data.form] ? data.form : null;
  if (!kind) return { ok: false, error: 'unknown form' };
  for (const f of REQUIRED[kind]) if (!clip(data[f]).trim()) return { ok: false, error: `missing ${f}` };
  if (!EMAIL.test(clip(data.email).trim())) return { ok: false, error: 'bad email' };
  return { ok: true, kind };
}

async function sendMail(kind, data) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY not set');
  const rows = Object.keys(LABELS).filter((k) => data[k]).map((k) => [LABELS[k], clip(data[k])]);
  const subject = { quote: 'Quote request (popup)', contact: 'Quote request (contact page)', dealer: 'Dealer application' }[kind] + ' — ' + clip(data.fullname, 80);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM, to: [TO], reply_to: clip(data.email, 200).trim(), subject,
      html: `<table>${rows.map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table><p>Sent from ${esc(clip(data.page, 200))}</p>`,
      text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    }),
  });
  if (!r.ok) throw new Error('mail provider ' + r.status);
}

// Returns { status, body } for one submission. readText is only called once the rate limit has passed.
export async function submitForm({ method, ip, readText }) {
  if (method !== 'POST') return { status: 405, body: { ok: false } };
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 600_000);
  if (recent.length >= 8) return { status: 429, body: { ok: false } };
  hits.set(ip, [...recent, now]);
  try {
    const text = await readText();
    if (text.length > LIMIT) return { status: 413, body: { ok: false } };
    const data = JSON.parse(text || '{}');
    if (data.website) return { status: 200, body: { ok: true } }; // honeypot: pretend success
    const v = validate(data);
    if (!v.ok) return { status: 400, body: v };
    await sendMail(v.kind, data);
    return { status: 200, body: { ok: true } };
  } catch (e) {
    console.error('form error:', e.message);
    return { status: e.code === 413 ? 413 : 502, body: { ok: false } };
  }
}
