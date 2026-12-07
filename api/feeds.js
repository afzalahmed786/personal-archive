// GET /api/feeds — Letterboxd diary, YouTube Music likes, Last.fm albums and Substack posts as JSON.
// ?fresh=1 from the signed-in owner skips the 15-minute cache (used right after connecting a service).
import { allFeeds } from '../lib/feeds.js';
import { isOwner } from '../lib/auth.js';

let cache = null;
export async function GET(request) {
  const fresh = new URL(request.url).searchParams.has('fresh') && isOwner(request);
  if (fresh || !cache || Date.now() - cache.t > 15 * 60 * 1000) cache = { t: Date.now(), data: await allFeeds() };
  return Response.json(cache.data, { headers: { 'Cache-Control': fresh ? 'private, no-store' : 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400' } });
}
