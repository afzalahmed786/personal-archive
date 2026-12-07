// GET /api/google → sends you to Google to sign in; Google sends you back here with a code.
// Only the account(s) in OWNER_EMAIL get a login cookie; anyone else stays a guest.
import { randomBytes } from 'node:crypto';
import { googleReady, ownerEmails, sessionCookie, cookieFlags, readCookie, same, isOwner } from '../lib/auth.js';
import { saveYtToken } from '../lib/youtube.js';
import { writable } from '../lib/store.js';
const YT = 'https://www.googleapis.com/auth/youtube.readonly';

const STATE = 'pa_oauth';
const back = (request, query, cookies = []) => {
  const h = new Headers({ Location: new URL('/' + query, request.url).href, 'Cache-Control': 'no-store' });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
};

export async function GET(request) {
  const url = new URL(request.url);
  if (!googleReady()) return back(request, '?login=off');
  const redirect = url.origin + '/api/google';
  const clear = `${STATE}=; Max-Age=0; ${cookieFlags(request)}`;

  if (url.searchParams.get('error')) return back(request, '', [clear]); // cancelled on Google's page
  const code = url.searchParams.get('code');
  if (!code) {
    // ?music=1 (owner only): also ask to read YouTube likes, offline, so the site can refresh them on its own
    const music = url.searchParams.has('music');
    if (music && !isOwner(request)) return back(request, '?login=needed');
    if (music && !writable) return back(request, '?yt=nodb');
    const state = randomBytes(18).toString('base64url');
    const q = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: music ? 'openid email ' + YT : 'openid email', state, prompt: music ? 'consent' : 'select_account', ...(music ? { access_type: 'offline' } : {}) });
    const h = new Headers({ Location: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, 'Cache-Control': 'no-store' });
    h.append('Set-Cookie', `${STATE}=${state}.${music ? 'm' : 'l'}; Max-Age=600; ${cookieFlags(request)}`);
    return new Response(null, { status: 302, headers: h });
  }

  const [want, mode] = readCookie(request, STATE).split('.'), got = url.searchParams.get('state') || '';
  if (!want || !got || !same(want, got)) return back(request, '?login=expired', [clear]);
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' }),
    });
    const t = await r.json();
    if (!r.ok || !t.id_token) return back(request, '?login=failed', [clear]);
    // The token came straight from Google over HTTPS in exchange for our secret, so its claims can be read directly.
    const c = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString());
    const ok = c.aud === process.env.GOOGLE_CLIENT_ID && ['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)
      && c.exp * 1000 > Date.now() && c.email_verified === true && ownerEmails().includes(String(c.email).toLowerCase());
    if (!ok) return back(request, '?login=denied', [clear]);
    if (mode === 'm') {
      if (!String(t.scope || '').includes(YT) || !t.refresh_token) return back(request, '?yt=denied#shelf', [clear, sessionCookie(request)]);
      await saveYtToken(t.refresh_token);
      return back(request, '?yt=ok#shelf', [clear, sessionCookie(request)]);
    }
    return back(request, '?login=ok', [clear, sessionCookie(request)]);
  } catch {
    return back(request, '?login=failed', [clear]);
  }
}
