// GET /api/img?u=<url> — serves posters, covers and Substack images from known hosts, with long caching.
import { imageHostAllowed } from '../lib/feeds.js';

export async function GET(request) {
  const u = new URL(request.url).searchParams.get('u') || '';
  if (!imageHostAllowed(u)) return new Response('Image host not allowed', { status: 400 });
  try {
    const r = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': 'PersonalArchive/1.0' } });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/') || (r.url && !imageHostAllowed(r.url))) return new Response('No image', { status: 404 });
    return new Response(r.body, { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=604800, s-maxage=2592000, immutable' } });
  } catch {
    return new Response('Image fetch failed', { status: 502 });
  }
}
