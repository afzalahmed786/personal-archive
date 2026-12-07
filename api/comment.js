// POST /api/comment {item, name, text, website} → anyone can comment on a shelf item.
// DELETE /api/comment?item=abc&i=2 → owner removes a comment.
import { store, writable } from '../lib/store.js';
import { isOwner, sameOrigin } from '../lib/auth.js';
import { json, body, fail } from '../lib/http.js';

const ID = /^[a-z0-9_-]{1,40}$/i;
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return json({ error: 'Bad request' }, 400);
    if (!writable) return json({ error: 'Comments are off until a database is connected.' }, 503);
    const ip = (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
    if ((await store.incr('cmt:' + ip, 3600)) > 20) return json({ error: 'Too many comments. Try again later.' }, 429);
    const b = await body(request, 5000);
    if (b.website) return json({ ok: true }); // a hidden field only bots fill in
    const item = String(b.item || ''), text = clean(b.text, 600);
    if (!ID.test(item) || !text) return json({ error: 'Write something first.' }, 400);
    const list = JSON.parse((await store.hget('comments', item)) || '[]');
    if (list.length >= 200) return json({ error: 'This item has enough comments.' }, 400);
    list.push({ n: clean(b.name, 40) || 'Anonymous', t: text, d: new Date().toISOString().slice(0, 10) });
    await store.hset('comments', item, JSON.stringify(list));
    return json({ ok: true, comments: list });
  } catch (e) { return fail(e); }
}

export async function DELETE(request) {
  if (!sameOrigin(request) || !isOwner(request)) return json({ error: 'Not allowed' }, 401);
  const q = new URL(request.url).searchParams, item = q.get('item') || '', i = +q.get('i');
  if (!ID.test(item)) return json({ error: 'Unknown item' }, 400);
  const list = JSON.parse((await store.hget('comments', item)) || '[]');
  list.splice(i, 1);
  await store.hset('comments', item, JSON.stringify(list));
  return json({ ok: true, comments: list });
}
