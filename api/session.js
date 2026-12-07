// GET /api/session → who is looking.   POST /api/session {password} → log in.   DELETE /api/session → log out.
import { isOwner, login, logoutCookie, configured, sameOrigin, passwordReady, googleReady } from '../lib/auth.js';
import { writable, store } from '../lib/store.js';
import { ytConnected, forgetYt } from '../lib/youtube.js';
import { json, body, fail } from '../lib/http.js';

export async function GET(request) {
  const owner = isOwner(request);
  return json({ owner, youtube: owner && googleReady() ? await ytConnected() : undefined, loginReady: configured(), password: passwordReady(), google: googleReady(), writable, db: store.kind });
}
export async function POST(request) {
  try {
    if (!sameOrigin(request)) return json({ error: 'Bad request' }, 400);
    const { password } = await body(request, 2000);
    const r = await login(request, password);
    return r.cookie ? json({ owner: true }, 200, { 'Set-Cookie': r.cookie }) : json({ error: r.error }, r.status);
  } catch (e) { return fail(e); }
}
export async function DELETE(request) {
  const q = new URL(request.url).searchParams;
  if (q.has('youtube')) { if (!sameOrigin(request) || !isOwner(request)) return json({ error: 'Not allowed' }, 401); await forgetYt(); return json({ ok: true }); }
  return json({ owner: false }, 200, { 'Set-Cookie': logoutCookie(request) });
}
