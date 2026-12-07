// GET /api/cover?isbn=…&t=title&a=author → a real book cover, found by trying in turn:
// Open Library by ISBN, Google Books by title and author, then an Open Library title search.
// Answers are cached at Vercel's edge for a month, so each book is looked up about once.
const UA = 'PersonalArchive/1.0 (personal website cover lookup)';

async function image(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 2500 ? { b, type } : null; // skip 1×1 placeholders
  } catch { return null; }
}
async function json(url) {
  try { const r = await fetch(url, { headers: { 'User-Agent': UA } }); return r.ok ? await r.json() : null; } catch { return null; }
}

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const isbn = (q.get('isbn') || '').replace(/[^0-9X]/gi, '').slice(0, 13);
  const t = (q.get('t') || '').replace(/\s*[:(].*$/, '').trim().slice(0, 160); // "India After Gandhi: The History…" → main title
  const a = (q.get('a') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const tries = [];
  if (isbn) tries.push(() => image(`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`));
  if (t) {
    tries.push(async () => {
      const j = await json(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`intitle:${t}${a ? ` inauthor:${a}` : ''}`)}&maxResults=6&printType=books`);
      for (const v of j?.items || []) {
        const l = v.volumeInfo?.imageLinks; const u = l && (l.thumbnail || l.smallThumbnail);
        if (!u) continue;
        const base = u.replace(/^http:/, 'https:').replace(/&edge=curl/, '');
        const r = (await image(base.replace(/zoom=\d/, 'zoom=1') + '&fife=w800')) || (await image(base));
        if (r) return r;
      }
      return null;
    });
    tries.push(async () => {
      const j = await json(`https://openlibrary.org/search.json?title=${encodeURIComponent(t)}${a ? '&author=' + encodeURIComponent(a) : ''}&limit=6&fields=cover_i`);
      for (const d of j?.docs || []) if (d.cover_i) { const r = await image(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg?default=false`); if (r) return r; }
      return null;
    });
  }
  for (const f of tries) {
    const r = await f();
    if (r) return new Response(r.b, { headers: { 'Content-Type': r.type, 'Cache-Control': 'public, max-age=604800, s-maxage=2592000' } });
  }
  return new Response('No cover found', { status: 404, headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' } });
}
