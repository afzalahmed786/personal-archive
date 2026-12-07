// Reads public RSS feeds from Letterboxd, Goodreads and Substack and turns them into plain JSON.
// No API keys: these feeds are public. Configure with environment variables:
//   LETTERBOXD_USER     your Letterboxd username            (https://letterboxd.com/<user>/rss/)
//   GOODREADS_USER_ID   the number in your Goodreads profile URL (https://www.goodreads.com/user/show/<id>)
//   SUBSTACK_URL        your publication, e.g. https://yourname.substack.com
//   LASTFM_USER + LASTFM_API_KEY   your Last.fm username and a free API key (https://www.last.fm/api/account/create)
// Read-only: none of these services lets other sites write to your account.

import { youtubeMusic } from './youtube.js';
import { store } from './store.js';

const UA = 'PersonalArchive/1.0 (personal website feed reader)';

const decode = (s) =>
  String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name.replace(':', '\\:')}(?:\\s[^>]*)?>([\\s\\S]*?)</${name.replace(':', '\\:')}>`, 'i'));
  return m ? decode(m[1]) : '';
};
const attr = (xml, name, a) => {
  const m = xml.match(new RegExp(`<${name.replace(':', '\\:')}\\s[^>]*${a}="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : '';
};
const items = (xml) => (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []);
const textOf = (html) => decode(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
const isoDate = (s) => {
  const m = String(s || '').match(/(\d{4})-(\d\d)-(\d\d)/);
  if (m) return m[0];
  const d = new Date(s);
  return isNaN(d) ? '' : d.toISOString().slice(0, 10);
};
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml' } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.text();
}

export async function letterboxd(user) {
  const xml = await getText(`https://letterboxd.com/${encodeURIComponent(user)}/rss/`);
  return items(xml)
    .filter((it) => tag(it, 'letterboxd:filmTitle')) // skip list entries
    .map((it) => {
      const desc = tag(it, 'description');
      const img = (desc.match(/<img[^>]+src="([^"]+)"/i) || [])[1] || '';
      const review = textOf(desc.replace(/<p>\s*<img[^>]*>\s*<\/p>/i, '')).replace(/^Watched on [^\n]*$/m, '').trim();
      const rating = parseFloat(tag(it, 'letterboxd:memberRating')) || 0;
      const rewatch = /yes/i.test(tag(it, 'letterboxd:rewatch'));
      const title = tag(it, 'letterboxd:filmTitle'), year = tag(it, 'letterboxd:filmYear');
      return {
        id: 'lb-' + slug(title + '-' + year), type: 'film', src: 'letterboxd', url: tag(it, 'link'),
        title, year, by: '', rating: Math.round(rating * 2), date: isoDate(tag(it, 'letterboxd:watchedDate') || tag(it, 'pubDate')),
        status: rewatch ? 'Rewatched' : 'Watched', notes: review, img, tmdb: tag(it, 'tmdb:movieId'),
      };
    });
}

// Films carry a TMDB id in the Letterboxd feed. Wikidata (free, no key) maps it to director, runtime,
// country, genre and IMDb id — the film equivalent of looking a book up by its ISBN.
const filmFacts = new Map(); // tmdb id → facts, kept between feed refreshes
const COUNTRY = { 'United States': 'USA', 'United Kingdom': 'UK', India: 'IND', France: 'FRA', Japan: 'JPN', 'South Korea': 'KOR', Germany: 'GER', Italy: 'ITA', Spain: 'ESP', Canada: 'CAN', Australia: 'AUS', China: 'CHN', 'Hong Kong': 'HK', Taiwan: 'TWN', Mexico: 'MEX', Brazil: 'BRA', Iran: 'IRN', Sweden: 'SWE', Denmark: 'DEN', Ireland: 'IRL', 'New Zealand': 'NZ' };
export async function enrichFilms(list) {
  const want = [...new Set(list.map((f) => f.tmdb).filter((id) => /^\d+$/.test(id || '') && !filmFacts.has(id)))];
  if (want.length) {
    const q = `SELECT ?id ?dirLabel ?runtime ?countryLabel ?genreLabel ?imdb ?article WHERE { VALUES ?id { ${want.map((i) => `"${i}"`).join(' ')} } ?film wdt:P4947 ?id. OPTIONAL{?film wdt:P57 ?dir} OPTIONAL{?film wdt:P2047 ?runtime} OPTIONAL{?film wdt:P495 ?country} OPTIONAL{?film wdt:P136 ?genre} OPTIONAL{?film wdt:P345 ?imdb} OPTIONAL{?article schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>} SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
      const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' }, signal: ctl.signal });
      clearTimeout(t);
      if (r.ok) {
        const acc = {};
        for (const b of (await r.json()).results?.bindings || []) {
          const id = b.id.value, a = (acc[id] ||= { dir: new Set(), country: new Set(), genre: new Set() });
          if (b.dirLabel && !/^Q\d+$/.test(b.dirLabel.value)) a.dir.add(b.dirLabel.value);
          if (b.countryLabel) a.country.add(b.countryLabel.value);
          if (b.genreLabel && !/^Q\d+$/.test(b.genreLabel.value)) a.genre.add(b.genreLabel.value.replace(/ film$/, ''));
          if (b.runtime) a.runtime = Math.round(+b.runtime.value);
          if (b.imdb) a.imdb = b.imdb.value;
          if (b.article) a.wiki = decodeURIComponent(b.article.value.split('/wiki/')[1] || '');
        }
        for (const id of want) {
          const a = acc[id];
          filmFacts.set(id, a ? { by: [...a.dir].slice(0, 2).join(', '), runtime: a.runtime || 0, country: [...a.country][0] || '', genre: [...a.genre].slice(0, 2).join(', '), imdb: a.imdb || '', wiki: a.wiki || '' } : {});
        }
      }
    } catch { /* Wikidata slow or down: the films still show, just without the extra facts */ }
  }
  for (const f of list) {
    const x = filmFacts.get(f.tmdb); if (!x) continue;
    if (x.by && !f.by) f.by = x.by;
    if (x.runtime) f.runtime = x.runtime;
    if (x.country) { f.country = x.country; f.cc = COUNTRY[x.country] || x.country.slice(0, 3).toUpperCase(); }
    if (x.genre) f.genre = x.genre;
    if (x.imdb) f.imdb = x.imdb;
    if (x.wiki) f.wiki = x.wiki;
  }
  await synopses(list);
  for (const f of list) delete f.wiki;
  return list;
}

// The synopsis for the back of the DVD: Letterboxd's own (from the film's page), else Wikipedia's summary.
// Each one is fetched once and kept in the database.
async function timed(url, ms = 6000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }, signal: ctl.signal }); } finally { clearTimeout(t); }
}
async function lbSynopsis(url) {
  const page = String(url || '').replace(/letterboxd\.com\/[^/]+\/film\//, 'letterboxd.com/film/');
  if (!/^https:\/\/letterboxd\.com\/film\//.test(page)) return '';
  const r = await timed(page); if (!r.ok) throw new Error('letterboxd ' + r.status);
  const html = await r.text();
  const m = html.match(/<meta property="og:description" content="([^"]*)"/i) || html.match(/<meta name="description" content="([^"]*)"/i);
  return m ? decode(m[1]) : '';
}
async function wikiSynopsis(title) {
  if (!title) return '';
  const r = await timed('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title));
  if (!r.ok) return '';
  return (await r.json()).extract || '';
}
async function synopses(list) {
  let saved = {};
  try { saved = await store.hgetall('synopsis'); } catch {}
  const todo = [];
  for (const f of list) {
    if (!f.tmdb) continue;
    const s = saved[f.tmdb];
    if (f.synopsis) { if (!s) { try { await store.hset('synopsis', f.tmdb, f.synopsis); } catch {} } continue; }
    if (s) { if (s !== '-') f.synopsis = s; } else todo.push(f);
  }
  await Promise.all(todo.slice(0, 15).map(async (f) => { // a few per refresh, so nobody gets hammered
    let t = '', reached = true;
    try { t = await lbSynopsis(f.url); } catch { reached = false; }
    if (!t) { try { t = await wikiSynopsis(f.wiki); } catch {} }
    t = t.replace(/\s+/g, ' ').trim().slice(0, 800);
    if (t) f.synopsis = t;
    if (t || reached) { try { await store.hset('synopsis', f.tmdb, t || '-'); } catch {} }
  }));
}

export async function goodreads(userId) {
  const out = [];
  for (const shelf of ['currently-reading', 'read']) {
    const xml = await getText(`https://www.goodreads.com/review/list_rss/${encodeURIComponent(userId)}?shelf=${shelf}`);
    for (const it of items(xml)) {
      const title = tag(it, 'title').replace(/\s*\([^()]*#\s*[\d.]+\)\s*$/, '');
      out.push({
        id: 'gr-' + (tag(it, 'book_id') || slug(title)), type: 'book', src: 'goodreads', url: tag(it, 'link'),
        title, by: tag(it, 'author_name'), year: tag(it, 'book_published'),
        rating: (parseInt(tag(it, 'user_rating')) || 0) * 2,
        date: isoDate(tag(it, 'user_read_at') || tag(it, 'user_date_added')),
        status: shelf === 'read' ? 'Finished' : 'Reading',
        notes: textOf(tag(it, 'user_review')),
        img: tag(it, 'book_large_image_url') || tag(it, 'book_image_url'),
      });
    }
  }
  return out;
}

export async function substack(base) {
  const root = base.replace(/\/+$/, '');
  const xml = await getText(root + '/feed');
  return items(xml).map((it) => {
    const html = tag(it, 'content:encoded');
    const title = tag(it, 'title');
    return {
      id: 'ss-' + slug(title), src: 'substack', url: tag(it, 'link'),
      title, sub: tag(it, 'description'), date: isoDate(tag(it, 'pubDate')),
      html, body: textOf(html).slice(0, 4000),
      img: attr(it, 'enclosure', 'url') || (html.match(/<img[^>]+src="([^"]+)"/i) || [])[1] || '',
      tags: [...it.matchAll(/<category>([\s\S]*?)<\/category>/gi)].map((m) => decode(m[1]).toLowerCase()).slice(0, 4),
    };
  });
}

// Last.fm: your most-played albums of the last three months, and what's playing now.
const FM_BLANK = '2a96cbd8b46e442fc41c2b86b821562f'; // Last.fm's grey placeholder star
async function fm(method, user, key, extra = '') {
  const r = await fetch(`https://ws.audioscrobbler.com/2.0/?method=${method}&user=${encodeURIComponent(user)}&api_key=${encodeURIComponent(key)}&format=json${extra}`, { headers: { 'User-Agent': UA } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Last.fm: ' + (j.message || 'answered ' + r.status)); // never echo the URL: it holds the key
  return j;
}
const fmImg = (imgs) => { const u = ((imgs || []).find((i) => i.size === 'extralarge') || (imgs || []).slice(-1)[0] || {})['#text'] || ''; return u.includes(FM_BLANK) ? '' : u.replace(/\/\d+x\d+s?\//, '/600x600/'); };
export async function lastfm(user, key) {
  const [top, recent, tracks] = await Promise.all([
    fm('user.gettopalbums', user, key, '&period=3month&limit=30'),
    fm('user.getrecenttracks', user, key, '&limit=20'),
    fm('user.gettoptracks', user, key, '&period=3month&limit=40'),
  ]);
  const last = {}; // album → date you last played it
  let playing = '', playingBy = '';
  for (const t of [].concat(recent.recenttracks?.track || [])) {
    const k = slug((t.artist?.['#text'] || '') + '-' + (t.album?.['#text'] || ''));
    if (t['@attr']?.nowplaying && !playing) { playing = k; playingBy = slug(t.artist?.['#text'] || ''); }
    const d = t.date?.uts ? new Date(+t.date.uts * 1000).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    if (!last[k]) last[k] = d;
  }
  const albums = [].concat(top.topalbums?.album || []).filter((a) => a.name && a.name !== '(null)').map((a) => {
    const by = a.artist?.name || '', k = slug(by + '-' + a.name), n = +a.playcount || 0;
    return { k, n, it: { id: 'fm-' + k.slice(0, 37), type: 'music', src: 'lastfm', url: a.url, title: a.name, by, year: '', rating: 0,
      date: last[k] || '', notes: `${n} play${n === 1 ? '' : 's'} in the last three months.`, img: fmImg(a.image) } };
  });
  // Plays from YouTube Music usually arrive without an album, so they never reach "top albums": add top songs too.
  const byArtist = new Set(albums.map((a) => slug(a.it.by)));
  const songs = [].concat(tracks.toptracks?.track || []).filter((t) => t.name && !byArtist.has(slug(t.artist?.name || ''))).map((t) => {
    const by = t.artist?.name || '', k = slug(by + '-' + t.name), n = +t.playcount || 0;
    const lk = Object.keys(last).find((x) => x === slug(by) || x.startsWith(slug(by) + '-')); // recent plays are keyed by album; match on artist
    return { k, n, it: { id: 'fm-' + k.slice(0, 37), type: 'music', src: 'lastfm', url: t.url, title: t.name, by, year: '', rating: 0,
      date: lk ? last[lk] : '', notes: `${n} play${n === 1 ? '' : 's'} in the last three months.`, img: fmImg(t.image) } };
  });
  const all = [...albums, ...songs].sort((a, b) => b.n - a.n).slice(0, 40);
  const albumPlaying = albums.some((a) => a.k === playing);
  let shown = false;
  return all.map(({ k, n, it }, i) => {
    const now = !shown && playing && (k === playing || (!albumPlaying && slug(it.by) === playingBy));
    if (now) shown = true;
    return Object.assign(it, { status: now ? 'Playing now' : i === 0 ? 'On repeat' : `${n} plays` });
  });
}

export async function allFeeds(env = process.env) {
  const jobs = {
    letterboxd: env.LETTERBOXD_USER && letterboxd(env.LETTERBOXD_USER).then(enrichFilms),
    goodreads: env.GOODREADS_USER_ID && goodreads(env.GOODREADS_USER_ID),
    substack: env.SUBSTACK_URL && substack(env.SUBSTACK_URL),
    youtube: youtubeMusic(),
    lastfm: env.LASTFM_USER && env.LASTFM_API_KEY && lastfm(env.LASTFM_USER, env.LASTFM_API_KEY),
  };
  const out = { at: new Date().toISOString(), sources: {}, errors: {} };
  await Promise.all(Object.entries(jobs).map(async ([k, job]) => {
    if (!job) return;
    try { const v = await job; if (v === null) return; out[k] = v; out.sources[k] = k === 'youtube' ? 'https://music.youtube.com/playlist?list=LM' : k === 'substack' ? env.SUBSTACK_URL : k === 'lastfm' ? `https://www.last.fm/user/${env.LASTFM_USER}` : k === 'letterboxd' ? `https://letterboxd.com/${env.LETTERBOXD_USER}/` : `https://www.goodreads.com/user/show/${env.GOODREADS_USER_ID}`; }
    catch (e) { out.errors[k] = e.message; }
  }));
  return out;
}

export const IMAGE_HOSTS = ['a.ltrbxd.com', 's.ltrbxd.com', 'i.gr-assets.com', 'images.gr-assets.com', 'm.media-amazon.com', 'substackcdn.com', 'substack-post-media.s3.amazonaws.com', 'bucketeer-e05bbc84-baa3-437e-9518-adb32be77984.s3.amazonaws.com', 'lastfm.freetls.fastly.net', 'covers.openlibrary.org', 'archive.org', 'i.ytimg.com'];
export const imageHostAllowed = (u) => {
  try { const { protocol, hostname } = new URL(u); return protocol === 'https:' && IMAGE_HOSTS.some((h) => hostname === h || hostname.endsWith('.' + h)); }
  catch { return false; }
};
