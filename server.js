// Runs the site with Node 18+ and no dependencies: `node server.js` (PORT defaults to 3000).
// On Vercel the files in /api are used directly and this file is not needed.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import * as feeds from './api/feeds.js';
import * as img from './api/img.js';
import * as session from './api/session.js';
import * as data from './api/data.js';
import * as upload from './api/upload.js';
import * as comment from './api/comment.js';
import * as google from './api/google.js';
import * as coverApi from './api/cover.js';
import * as lbfilm from './api/lbfilm.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const routes = { '/api/feeds': feeds, '/api/img': img, '/api/session': session, '/api/data': data, '/api/upload': upload, '/api/comment': comment, '/api/google': google, '/api/cover': coverApi, '/api/lbfilm': lbfilm };
const types = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };
const files = { '/': 'index.html', '/index.html': 'index.html', '/favicon.svg': 'favicon.svg', '/manifest.webmanifest': 'manifest.webmanifest', '/book3d.js': 'book3d.js', '/shelf3d.js': 'shelf3d.js', '/vendor/three.module.min.js': 'vendor/three.module.min.js', '/vendor/three.core.min.js': 'vendor/three.core.min.js' };
types['.js'] = 'text/javascript; charset=utf-8';
types['.webmanifest'] = 'application/manifest+json';
const readBody = (req) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n > 5e6) { no(new Error('Too large')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (routes[url.pathname]) {
      const handler = routes[url.pathname][req.method];
      if (!handler) return res.writeHead(405).end('Method not allowed');
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const b = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : undefined;
      const r = await handler(new Request(url, { method: req.method, headers, body: b && b.length ? b : undefined }));
      const out = Object.fromEntries(r.headers);
      const set = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
      if (set.length) out['set-cookie'] = set;
      res.writeHead(r.status, out);
      return r.body ? Readable.fromWeb(r.body).pipe(res) : res.end();
    }
    const f = files[url.pathname];
    if (!f) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': types[extname(f)], 'Cache-Control': 'no-cache' });
    res.end(await readFile(join(root, f)));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end('Server error');
  }
}).listen(process.env.PORT || 3000, () => console.log(`Personal Archive on http://localhost:${process.env.PORT || 3000}`));
