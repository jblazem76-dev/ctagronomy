// Zero-dependency production server for Azure Container Apps.
// Serves the Astro build from ./dist, returns a real 404 status with the 404 page,
// applies 301 redirects, and delivers form submissions by email via Resend.
//
// Env: PORT (default 8080), RESEND_API_KEY, FORM_TO (default ctagronomy@gmail.com),
//      FORM_FROM (a sender on a Resend-verified domain; default website@ctagronomy.com)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { brotliCompress, gzip, constants as zc } from 'node:zlib';
import { promisify } from 'node:util';
import { join, extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { submitForm } from './api/src/lib/form.mjs';

export { validate } from './api/src/lib/form.mjs';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);
const DIST = resolve(fileURLToPath(new URL('./dist', import.meta.url)));
const PORT = Number(process.env.PORT) || 8080;

// Old URL -> new URL (301). The old site is static .html on GoDaddy, so the likely
// old paths are the page names with .html. Add real ones from the old site's file list.
export const REDIRECTS = {
  '/index.html': '/',
  '/home': '/',
  '/home.html': '/',
  '/product': '/products',
  '/products.html': '/products',
  '/product.html': '/products',
  '/programs.html': '/programs',
  '/science.html': '/science',
  '/resources.html': '/resources',
  '/dealer.html': '/dealer',
  '/dealers.html': '/dealer',
  '/contact.html': '/contact',
  '/contact-us': '/contact',
  '/contact-us.html': '/contact',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff',
};
export const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

async function exists(p) { try { return (await stat(p)).isFile(); } catch { return false; } }

async function resolveFile(pathname) {
  const clean = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  const base = join(DIST, clean);
  if (!base.startsWith(DIST)) return null;
  for (const c of [base, base + '.html', join(base, 'index.html')]) if (await exists(c)) return c;
  return null;
}

function cache(file) {
  if (file.includes('/_astro/') || file.includes('/assets/fonts/')) return 'public, max-age=31536000, immutable';
  if (/\.pdf$/.test(file)) return 'public, max-age=86400, must-revalidate';
  if (/\.(png|jpe?g|webp|avif|svg|ico|woff2?)$/.test(file)) return 'public, max-age=604800, stale-while-revalidate=86400';
  return 'public, max-age=0, must-revalidate'; // HTML/JSON/XML: always revalidate, but a 304 is tiny
}

const COMPRESSIBLE = /\.(html|css|js|json|xml|txt|svg)$/;
const zcache = new Map(); // `${etag}|${enc}` -> Buffer (the site is small and static, so this stays tiny)

async function body(file, buf, etag, enc) {
  const key = `${etag}|${enc}`;
  let out = zcache.get(key);
  if (!out) {
    out = enc === 'br'
      ? await brotli(buf, { params: { [zc.BROTLI_PARAM_QUALITY]: 9, [zc.BROTLI_PARAM_SIZE_HINT]: buf.length } })
      : await gz(buf, { level: 9 });
    zcache.set(key, out);
  }
  return out;
}

async function serve(req, res, pathname) {
  let status = 200;
  let file = await resolveFile(pathname);
  if (!file) { status = 404; file = join(DIST, '404.html'); }
  const st = await stat(file);
  const type = TYPES[extname(file)] || 'application/octet-stream';
  const headers = { ...SECURITY, 'Content-Type': type, 'Accept-Ranges': 'bytes' };

  if (status === 200) {
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    headers.ETag = etag;
    headers['Last-Modified'] = st.mtime.toUTCString();
    headers['Cache-Control'] = cache(file);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    if (COMPRESSIBLE.test(file)) headers.Vary = 'Accept-Encoding';

    // Byte ranges (PDF viewers fetch the catalog in pieces instead of all 12 MB up front).
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && !COMPRESSIBLE.test(file) && (range[1] || range[2])) {
      let start = range[1] === '' ? st.size - Number(range[2]) : Number(range[1]);
      let end = range[1] === '' || range[2] === '' ? st.size - 1 : Math.min(Number(range[2]), st.size - 1);
      if (start < 0) start = 0;
      if (start > end || start >= st.size) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      const buf = (await readFile(file)).subarray(start, end + 1);
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': buf.length });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }

    let buf = await readFile(file);
    const accept = String(req.headers['accept-encoding'] || '');
    const enc = COMPRESSIBLE.test(file) && buf.length > 1024 ? (/\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '') : '';
    if (enc) { buf = await body(file, buf, etag, enc); headers['Content-Encoding'] = enc; }
    headers['Content-Length'] = buf.length;
    res.writeHead(200, headers);
    return res.end(req.method === 'HEAD' ? undefined : buf);
  }

  const buf = await readFile(file);
  res.writeHead(404, { ...headers, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

/* ---- forms ---- */
async function readBody(req, limit = 32_000) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('too large'), { code: 413 }); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}

async function handleForm(req, res) {
  const { status, body: out } = await submitForm({
    method: req.method,
    ip: (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(),
    readText: () => readBody(req),
  });
  res.writeHead(status, { ...SECURITY, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(out));
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/form') return await handleForm(req, res);
    // Apex -> www (the canonical host used in canonical links and the sitemap).
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
    if (host === 'ctagronomy.com') { res.writeHead(301, { Location: 'https://www.ctagronomy.com' + req.url }); return res.end(); }
    if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    const to = REDIRECTS[url.pathname.replace(/(.)\/$/, '$1')];
    if (to) { res.writeHead(301, { Location: to + url.search }); return res.end(); }
    if (url.pathname.length > 1 && url.pathname.endsWith('/')) { res.writeHead(301, { Location: url.pathname.slice(0, -1) + url.search }); return res.end(); }
    await serve(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end('Server error');
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '0.0.0.0', () => console.log(`listening on ${PORT}`));
  // As the container's main process, node ignores SIGTERM unless told otherwise, and Azure would wait 30 s to kill it.
  process.on('SIGTERM', () => { server.close(() => process.exit(0)); server.closeIdleConnections(); });
}
