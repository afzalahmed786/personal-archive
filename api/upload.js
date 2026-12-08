// Photos and videos for posts, the shelf and lead images.
//   POST /api/upload {dataUrl}                 → stores a (resized) photo, returns {url}            (owner only)
//   POST /api/upload {video:{name,type,size}}  → a short-lived signed link to upload a video straight
//                                                 from the browser to Blob, returns {uploadUrl, url} (owner only)
//   GET  /api/upload?p=media/…                 → the file, by redirect to a signed Blob CDN link (fast, supports seeking)
//   GET  /api/upload?id=…                      → photos stored before Blob, kept in the database
// With a Vercel Blob store connected (BLOB_STORE_ID; auth via Vercel's OIDC token) files go to Blob.
// Without one (your own computer), photos go into the database as before.
import { randomBytes } from 'node:crypto';
import { store, writable } from '../lib/store.js';
import { isOwner, sameOrigin } from '../lib/auth.js';
import { json, body, fail } from '../lib/http.js';

const blobReady = () => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
const blob = () => import('@vercel/blob');
const PATH = /^media\/[A-Za-z0-9_-]{6,40}\.(jpg|png|webp|gif|mp4|mov|webm|m4v)$/;
const VIDEO = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' };
const MAX_VIDEO = 200 * 1024 * 1024;
const newName = (ext) => `media/${randomBytes(12).toString('base64url')}.${ext}`;

// one signing token, reused until close to expiry (issuing one is a network call)
let signer = null;
async function signedGet(pathname) {
  const { issueSignedToken, presignUrl } = await blob();
  if (!signer || signer.validUntil - Date.now() < 36e5) signer = await issueSignedToken({ pathname: '*', operations: ['get'], validUntil: Date.now() + 6 * 864e5 });
  return (await presignUrl(signer, { operation: 'get', pathname, access: 'private', validUntil: Date.now() + 12 * 36e5 })).presignedUrl;
}

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return json({ error: 'Bad request' }, 400);
    if (!isOwner(request)) return json({ error: 'Log in to upload.' }, 401);
    const b = await body(request, 1_400_000);
    if (b.video) {
      if (!blobReady()) return json({ error: 'Video uploads need the Blob store.' }, 503);
      const ext = VIDEO[b.video.type];
      if (!ext) return json({ error: 'Use an MP4, MOV or WebM video.' }, 400);
      if (!(b.video.size > 0) || b.video.size > MAX_VIDEO) return json({ error: 'Videos can be up to 200 MB.' }, 400);
      const pathname = newName(ext), { issueSignedToken, presignUrl } = await blob();
      const opts = { allowedContentTypes: [b.video.type], maximumSizeInBytes: MAX_VIDEO };
      const t = await issueSignedToken({ pathname, operations: ['put'], validUntil: Date.now() + 30 * 6e4, ...opts });
      const { presignedUrl } = await presignUrl(t, { operation: 'put', pathname, access: 'private', addRandomSuffix: false, allowOverwrite: false, cacheControlMaxAge: 31536000, ...opts });
      return json({ uploadUrl: presignedUrl, url: 'api/upload?p=' + pathname });
    }
    const m = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(b.dataUrl || '');
    if (!m) return json({ error: 'Not an image' }, 400);
    if (blobReady()) {
      const pathname = newName(m[1] === 'jpeg' ? 'jpg' : m[1]), { put } = await blob();
      await put(pathname, Buffer.from(m[2], 'base64'), { access: 'private', contentType: 'image/' + m[1], addRandomSuffix: false, cacheControlMaxAge: 31536000 });
      return json({ url: 'api/upload?p=' + pathname });
    }
    if (!writable) return json({ error: 'No database connected.' }, 503);
    const id = randomBytes(9).toString('base64url');
    await store.hset('images', id, b.dataUrl);
    return json({ url: 'api/upload?id=' + id });
  } catch (e) { return fail(e); }
}

export async function GET(request) {
  const q = new URL(request.url).searchParams, p = q.get('p') || '';
  if (p) {
    if (!PATH.test(p) || !blobReady()) return new Response('Not found', { status: 404 });
    try {
      return new Response(null, { status: 302, headers: { Location: await signedGet(p), 'Cache-Control': 'private, max-age=3600' } });
    } catch { return new Response('Not found', { status: 404 }); }
  }
  const id = q.get('id') || '';
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return new Response('Not found', { status: 404 });
  const d = await store.hget('images', id);
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(d || '');
  if (!m) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(m[2], 'base64'), { headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' } });
}
