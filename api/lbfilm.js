// GET /api/lbfilm?u=<letterboxd film URL>&u=… (owner only, up to 8 at a time)
// Fills in films imported from a Letterboxd export, which has no posters: reads each film's Letterboxd page
// for its poster, TMDB id, director and synopsis, then adds runtime/country/genre from Wikidata.
// Results are kept in the database, so each film is looked up once.
import { store } from '../lib/store.js';
import { isOwner } from '../lib/auth.js';
import { json } from '../lib/http.js';
import { enrichFilms } from '../lib/feeds.js';

const UA = 'PersonalArchive/1.0 (personal website)';
const okUrl = (u) => { try { const h = new URL(u).hostname; return /^https:/.test(u) && (h === 'letterboxd.com' || h === 'boxd.it'); } catch { return false; } };
const dec = (s) => String(s || '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

async function look(u) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: ctl.signal });
    if (!r.ok) return { miss: r.status };
    const h = await r.text();
    const pick = (re) => { const m = h.match(re); return m ? dec(m[1]) : ''; };
    return {
      url: pick(/<meta property="og:url" content="([^"]+)"/) || r.url,
      img: pick(/"image":"(https:\/\/a\.ltrbxd\.com\/[^"]+)"/),
      tmdb: pick(/data-tmdb-id="(\d+)"/),
      by: pick(/<meta name="twitter:data1" content="([^"]+)"/),
      synopsis: pick(/<meta property="og:description" content="([^"]*)"/).slice(0, 800),
    };
  } catch { return { miss: 'timeout' }; } finally { clearTimeout(t); }
}

export async function GET(request) {
  if (!isOwner(request)) return json({ error: 'Log in first.' }, 401);
  const us = new URL(request.url).searchParams.getAll('u').filter(okUrl).slice(0, 8);
  let saved = {};
  try { saved = await store.hgetall('lbfilm'); } catch {}
  const out = {};
  await Promise.all(us.map(async (u) => {
    if (saved[u]) { try { out[u] = JSON.parse(saved[u]); return; } catch {} }
    out[u] = await look(u);
  }));
  const fresh = Object.entries(out).filter(([u, f]) => !f.miss && !saved[u]).map(([u, f]) => Object.assign(f, { _u: u }));
  if (fresh.length) {
    await enrichFilms(fresh);
    for (const f of fresh) { const u = f._u; delete f._u; try { await store.hset('lbfilm', u, JSON.stringify(f)); } catch {} }
  }
  return json({ films: out });
}
