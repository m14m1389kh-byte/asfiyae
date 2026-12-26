import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createBrotliCompress, createGzip, constants as zlibConstants } from 'node:zlib';
import { extname, join, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] || '');
const port = Number(process.argv[3]);
if (!process.argv[2] || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Usage: node scripts/performance-static-server.mjs <dist-directory> <port>');
}

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.woff2', 'font/woff2'],
  ['.ico', 'image/x-icon'],
]);

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const pathname = new URL(request.url || '/', 'http://localhost').pathname;
  if (pathname === '/api/site/theme') {
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : '{}');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end('Bad URL');
    return;
  }

  let file = resolve(root, `.${decoded}`);
  if (file !== root && !file.startsWith(root + sep)) {
    response.writeHead(403).end('Forbidden');
    return;
  }

  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      file = join(file, 'index.html');
      info = await stat(file);
    }
    if (!info.isFile()) throw new Error('Not a file');

    const hashedAsset = file.includes(`${sep}_astro${sep}`);
    const cacheControl = hashedAsset
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=600';
    const contentType = types.get(extname(file).toLowerCase()) || 'application/octet-stream';
    const compressible = /^(text\/|application\/(?:javascript|json|xml))/.test(contentType);
    const accepted = request.headers['accept-encoding'] || '';
    const encoding = compressible && /(?:^|,)\s*br(?:\s*[,;]|$)/.test(accepted)
      ? 'br'
      : compressible && /(?:^|,)\s*gzip(?:\s*[,;]|$)/.test(accepted) ? 'gzip' : '';
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Accept-Encoding',
    };
    if (encoding) headers['Content-Encoding'] = encoding;
    else headers['Content-Length'] = info.size;
    response.writeHead(200, headers);
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const source = createReadStream(file);
    if (encoding === 'br') {
      source.pipe(createBrotliCompress({
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
      })).pipe(response);
    } else if (encoding === 'gzip') {
      source.pipe(createGzip()).pipe(response);
    } else {
      source.pipe(response);
    }
  } catch {
    response.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    }).end('Not Found');
  }
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Serving ${root} on http://127.0.0.1:${port}\n`);
});
