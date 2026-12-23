// Writes dist/staticwebapp.config.json, so Azure Static Web Apps follows the same rules as server.mjs:
// the same 301 redirects, security headers, cache lifetimes and 404 page.
import { writeFile } from 'node:fs/promises';
import { REDIRECTS, SECURITY } from '../server.mjs';

const cache = (route, value) => ({ route, headers: { 'Cache-Control': value } });
const FOREVER = 'public, max-age=31536000, immutable';

const config = {
  trailingSlash: 'never',
  platform: { apiRuntime: 'node:22' },
  globalHeaders: { ...SECURITY, 'Cache-Control': 'public, max-age=0, must-revalidate' },
  // The first matching route wins. /index.html is left out: the host serves "/" from it, so a redirect would loop.
  routes: [
    ...Object.entries(REDIRECTS).filter(([from]) => from !== '/index.html').map(([route, redirect]) => ({ route, redirect, statusCode: 301 })),
    cache('/_astro/*', FOREVER),
    cache('/assets/fonts/*', FOREVER),
    cache('/assets/*.{pdf}', 'public, max-age=86400, must-revalidate'),
    cache('/assets/*', 'public, max-age=604800, stale-while-revalidate=86400'),
  ],
  responseOverrides: { 404: { rewrite: '/404.html' } },
  mimeTypes: { '.avif': 'image/avif', '.webp': 'image/webp', '.woff2': 'font/woff2' },
};

await writeFile(new URL('../dist/staticwebapp.config.json', import.meta.url), JSON.stringify(config, null, 2) + '\n');
console.log(`swa-config: ${config.routes.length} routes`);
