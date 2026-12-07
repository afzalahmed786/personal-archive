// POST /api/upload {dataUrl} → stores a photo (owner only), returns {url}.
// GET  /api/upload?id=abc     → serves it.
import { randomBytes } from 'node:crypto';
import { store, writable } from '../lib/store.js';
import { isOwner, sameOrigin } from '../lib/auth.js';
import { json, body, fail } from '../lib/http.js';

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return json({ error: 'Bad request' }, 400);
    if (!isOwner(request)) return json({ error: 'Log in to upload.' }, 401);
    if (!writable) return json({ error: 'No database connected.' }, 503);
    const { dataUrl } = await body(request, 1_400_000);
    if (!/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(dataUrl || '')) return json({ error: 'Not an image' }, 400);
    const id = randomBytes(9).toString('base64url');
    await store.hset('images', id, dataUrl);
    return json({ url: 'api/upload?id=' + id });
  } catch (e) { return fail(e); }
}

export async function GET(request) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return new Response('Not found', { status: 404 });
  const d = await store.hget('images', id);
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(d || '');
  if (!m) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(m[2], 'base64'), { headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' } });
}
