// Checks a published copy of the site: node scripts/smoke.mjs https://host
import { readdir } from 'node:fs/promises';
import { REDIRECTS } from '../server.mjs';

const base = process.argv[2]?.replace(/\/$/, '');
if (!base) { console.error('usage: node scripts/smoke.mjs https://host'); process.exit(2); }

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`); };
const get = (path, opts = {}) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...opts });
const path = (res) => { const l = res.headers.get('location'); return l && new URL(l, base).pathname; };
const post = (data) => get('/api/form', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

const t0 = performance.now();
const first = await get('/courses/springbrook');
await first.text();
check('first page', first.status === 200, `${Math.round(performance.now() - t0)} ms`);

const dist = new URL('../dist/', import.meta.url);
const pages = (await readdir(dist, { recursive: true })).filter((f) => f.endsWith('.html') && f !== '404.html')
  .map((f) => '/' + f.replaceAll('\\', '/').replace(/(^|\/)index\.html$/, '').replace(/\.html$/, ''));
for (const p of pages) { const r = await get(p); check(`page ${p}`, r.status === 200 && /<title>/.test(await r.text()), String(r.status)); }

const home = await get('/', { headers: { 'accept-encoding': 'br, gzip' } });
check('home is compressed', /br|gzip/.test(home.headers.get('content-encoding') || ''), home.headers.get('content-encoding'));
check('security headers', home.headers.get('x-content-type-options') === 'nosniff' && home.headers.get('x-frame-options') === 'SAMEORIGIN');
check('pages revalidate', /must-revalidate/.test(home.headers.get('cache-control') || ''), home.headers.get('cache-control'));

for (const [from, to] of Object.entries(REDIRECTS)) {
  const r = await get(from);
  // Static Web Apps answers /index.html itself, with a redirect to "/" or with the page.
  check(`redirect ${from}`, from === '/index.html' ? r.status < 400 : r.status === 301 && path(r) === to, `${r.status} ${path(r)}`);
}
const slash = await get('/products/');
check('trailing slash', [301, 302, 308].includes(slash.status) && path(slash) === '/products', `${slash.status} ${path(slash)}`);
const nf = await get('/nope');
check('404 page', nf.status === 404 && /the press\./.test(await nf.text()), String(nf.status));

for (const [p, type, cache] of [
  ['/assets/fonts/source-serif-4-italic.woff2', /font\/woff2/, /immutable/],
  ['/assets/opt/result-fairway-sun-800.avif', /image\/avif/, /max-age=604800/],
  ['/assets/CTA-Catalog-2026.pdf', /application\/pdf/, /max-age=86400/],
  ['/search-index.json', /json/, /must-revalidate/],
  ['/sitemap.xml', /xml/, /must-revalidate/],
  ['/robots.txt', /text\/plain/, /must-revalidate/],
]) {
  const r = await get(p, { method: 'HEAD' });
  check(p, r.status === 200 && type.test(r.headers.get('content-type')) && cache.test(r.headers.get('cache-control')), `${r.status} ${r.headers.get('content-type')} | ${r.headers.get('cache-control')}`);
}

// None of these sends an email: the first is incomplete and the second trips the honeypot.
const bad = await post({ form: 'quote' });
check('form rejects an incomplete entry', bad.status === 400, String(bad.status));
const trap = await post({ website: 'x' });
check('form answers', trap.status === 200 && (await trap.json()).ok === true, String(trap.status));

console.log(failed ? `${failed} checks failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
