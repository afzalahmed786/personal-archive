// Where the site keeps your posts, projects, shelf items, comments and uploaded photos.
// - On Vercel: connect a Redis database (Vercel dashboard → Storage → Upstash Redis). Vercel then sets
//   KV_REST_API_URL and KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN) for you.
// - Anywhere else with a disk (your computer, Render, Fly): with no Redis settings, data goes in data/db.json.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COLLS = ['posts', 'projects', 'media', 'prefs']; // prefs: your Top 4 pins

const RURL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const RTOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(cmd) {
  const r = await fetch(RURL, { method: 'POST', headers: { Authorization: `Bearer ${RTOK}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Database error: ' + (j.error || r.status));
  return j.result;
}
const pairs = (arr) => { const o = {}; for (let i = 0; arr && i < arr.length; i += 2) o[arr[i]] = arr[i + 1]; return o; };

const redisStore = {
  kind: 'redis',
  async hgetall(h) { return pairs(await redis(['HGETALL', 'pa:' + h])); },
  async hget(h, k) { return redis(['HGET', 'pa:' + h, k]); },
  async hset(h, k, v) { await redis(['HSET', 'pa:' + h, k, v]); },
  async hdel(h, k) { await redis(['HDEL', 'pa:' + h, k]); },
  async incr(k, ttl) { const n = await redis(['INCR', 'pa:' + k]); if (n === 1) await redis(['EXPIRE', 'pa:' + k, ttl]); return n; },
};

const DIR = join(fileURLToPath(new URL('..', import.meta.url)), 'data');
const FILE = join(DIR, 'db.json');
let mem = null, chain = Promise.resolve();
const counters = new Map();
async function load() {
  if (mem) return mem;
  try { mem = JSON.parse(await readFile(FILE, 'utf8')); } catch { mem = {}; }
  return mem;
}
function persist() {
  chain = chain.then(async () => { await mkdir(DIR, { recursive: true }); await writeFile(FILE + '.tmp', JSON.stringify(mem)); await rename(FILE + '.tmp', FILE); });
  return chain;
}
const fileStore = {
  kind: 'file',
  async hgetall(h) { return { ...((await load())[h] || {}) }; },
  async hget(h, k) { return ((await load())[h] || {})[k] ?? null; },
  async hset(h, k, v) { const d = await load(); (d[h] ||= {})[k] = v; await persist(); },
  async hdel(h, k) { const d = await load(); if (d[h]) delete d[h][k]; await persist(); },
  async incr(k, ttl) { const now = Date.now(), c = counters.get(k); if (!c || c.exp < now) { counters.set(k, { n: 1, exp: now + ttl * 1000 }); return 1; } return ++c.n; },
};

export const store = RURL && RTOK ? redisStore : fileStore;
// Vercel's disk is read-only and resets, so without Redis there is nowhere safe to write.
export const writable = store.kind === 'redis' || !process.env.VERCEL;
