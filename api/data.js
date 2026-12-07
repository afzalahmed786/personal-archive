// GET /api/data → everything public on the site.
// PUT /api/data?coll=posts&id=abc {item} → save one item (owner only).
// DELETE /api/data?coll=posts&id=abc → delete one item (owner only).
import { store, COLLS, writable } from '../lib/store.js';
import { isOwner, sameOrigin } from '../lib/auth.js';
import { json, body, fail } from '../lib/http.js';

const ID = /^[a-z0-9_-]{1,40}$/i;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

export async function GET() {
  try {
    const [comments, ...cols] = await Promise.all([store.hgetall('comments'), ...COLLS.map((c) => store.hgetall(c))]);
    const out = { ok: true };
    COLLS.forEach((c, i) => { out[c] = Object.values(cols[i]).map(parse).filter(Boolean); });
    for (const m of out.media) m.comments = parse(comments[m.id]) || [];
    out.comments = Object.fromEntries(Object.entries(comments).map(([k, v]) => [k, parse(v) || []]));
    return json(out);
  } catch (e) { return fail(e); }
}

function guard(request) {
  if (!sameOrigin(request)) return json({ error: 'Bad request' }, 400);
  if (!isOwner(request)) return json({ error: 'Log in to make changes.' }, 401);
  if (!writable) return json({ error: 'No database connected. See README: connect Upstash Redis in Vercel.' }, 503);
  return null;
}

export async function PUT(request) {
  const no = guard(request); if (no) return no;
  try {
    const q = new URL(request.url).searchParams, coll = q.get('coll'), id = q.get('id');
    if (!COLLS.includes(coll) || !ID.test(id || '')) return json({ error: 'Unknown item' }, 400);
    const item = await body(request, 400_000);
    if (typeof item !== 'object' || Array.isArray(item)) return json({ error: 'Bad item' }, 400);
    item.id = id; delete item.comments; delete item.src;
    if (typeof item.img === 'string' && item.img.startsWith('data:')) return json({ error: 'Upload the photo first' }, 400);
    await store.hset(coll, id, JSON.stringify(item));
    return json({ ok: true });
  } catch (e) { return fail(e); }
}

export async function DELETE(request) {
  const no = guard(request); if (no) return no;
  try {
    const q = new URL(request.url).searchParams, coll = q.get('coll'), id = q.get('id');
    if (!COLLS.includes(coll) || !ID.test(id || '')) return json({ error: 'Unknown item' }, 400);
    await store.hdel(coll, id);
    if (coll === 'media') await store.hdel('comments', id);
    return json({ ok: true });
  } catch (e) { return fail(e); }
}
