// One owner. Sign in with Google (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, OWNER_EMAIL)
// and/or a password (ADMIN_PASSWORD). SESSION_SECRET (any long random string) signs the login cookie.
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { store } from './store.js';

const COOKIE = 'pa_session';
const DAYS = 30;
const secret = () => process.env.SESSION_SECRET || '';
export const passwordReady = () => !!process.env.ADMIN_PASSWORD && secret().length >= 16;
export const googleReady = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.OWNER_EMAIL) && secret().length >= 16;
export const configured = () => passwordReady() || googleReady();
export const ownerEmails = () => (process.env.OWNER_EMAIL || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const sign = (v) => createHmac('sha256', secret()).update(v).digest('base64url');
export const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

export function readCookie(request, name) {
  const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}

export function isOwner(request) {
  if (!configured()) return false;
  const [exp, sig] = readCookie(request, COOKIE).split('.');
  return !!exp && !!sig && +exp > Date.now() && same(sig, sign('owner.' + exp));
}

export const cookieFlags = (request) => `Path=/; HttpOnly; SameSite=Lax${new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https' ? '; Secure' : ''}`;
export function sessionCookie(request) {
  const exp = String(Date.now() + DAYS * 864e5);
  return `${COOKIE}=${encodeURIComponent(exp + '.' + sign('owner.' + exp))}; Max-Age=${DAYS * 86400}; ${cookieFlags(request)}`;
}

export async function login(request, password) {
  const ip = (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  const tries = await store.incr('login:' + ip, 15 * 60);
  if (tries > 10) return { status: 429, error: 'Too many attempts. Try again in 15 minutes.' };
  if (!passwordReady()) return { status: 503, error: 'Password login is off. Use Google.' };
  if (!password || !same(password, process.env.ADMIN_PASSWORD)) { await new Promise((r) => setTimeout(r, 600)); return { status: 401, error: 'Wrong password.' }; }
  return { status: 200, cookie: sessionCookie(request) };
}
export const logoutCookie = (request) => `${COOKIE}=; Max-Age=0; ${cookieFlags(request)}`;

// Writes must come from this site's own pages (blocks cross-site form posts).
export const sameOrigin = (request) => request.headers.get('x-pa') === '1' && (request.headers.get('content-type') || '').startsWith('application/json');
