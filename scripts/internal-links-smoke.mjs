import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const site = JSON.parse(await fs.readFile(new URL('../data/site.json', import.meta.url), 'utf8'));
const siteBase = new URL(site.url);
const origin = siteBase.origin;
const basePath = siteBase.pathname.endsWith('/') ? siteBase.pathname : siteBase.pathname + '/';
async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  }));
  return nested.flat();
}
const files = await walk(dist);
const htmlFiles = files.filter((file) => file.endsWith('.html'));
assert.ok(htmlFiles.length, 'No generated HTML pages found.');
const missing = [];
let checked = 0;
for (const file of htmlFiles) {
  const html = await fs.readFile(file, 'utf8');
  const relativePage = path.relative(dist, file).replaceAll(path.sep, '/');
  const pageUrl = new URL(relativePage.replace(/index\.html$/, ''), siteBase);
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1/gi)) {
    const href = match[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/gi, "'");
    if (!href || /^(?:#|mailto:|tel:|sms:|javascript:|data:)/i.test(href)) continue;
    let target;
    try { target = new URL(href, pageUrl); } catch { missing.push({ page: relativePage, href, reason: 'invalid URL' }); continue; }
    if (target.origin !== origin) continue;
    if (!target.pathname.startsWith(basePath)) {
      missing.push({ page: relativePage, href, reason: 'internal URL escapes GitHub Pages project base path' });
      continue;
    }
    let pathname;
    try { pathname = decodeURIComponent(target.pathname.slice(basePath.length)); } catch { missing.push({ page: relativePage, href, reason: 'invalid path encoding' }); continue; }
    const candidates = pathname.endsWith('/')
      ? [path.join(dist, pathname, 'index.html')]
      : [path.join(dist, pathname), path.join(dist, pathname, 'index.html'), path.join(dist, pathname + '.html')];
    let exists = false;
    for (const candidate of candidates) {
      try { if ((await fs.stat(candidate)).isFile()) { exists = true; break; } } catch {}
    }
    checked++;
    if (!exists) missing.push({ page: relativePage, href, resolved: pathname });
  }
}
assert.deepEqual(missing, [], 'Broken internal links found: ' + JSON.stringify(missing.slice(0, 30), null, 2));
console.log('Internal-link smoke test passed: ' + checked + ' local links checked across ' + htmlFiles.length + ' generated HTML pages.');
