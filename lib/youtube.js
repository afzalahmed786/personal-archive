// YouTube Music → the songs you like, read with your own Google sign-in.
// YouTube Music has no public API, but its likes land in your YouTube "Liked videos" list,
// which the YouTube Data API can read (scope youtube.readonly). Only music (category 10) is kept.
// The refresh token is stored server-side in the database; it is never sent to the browser.
import { store } from './store.js';

const KEY = 'yt_refresh';
export const ytConnected = async () => !!(await store.hget('secrets', KEY).catch(() => null));
export const saveYtToken = (t) => store.hset('secrets', KEY, t);
export const forgetYt = () => store.hdel('secrets', KEY);

async function accessToken() {
  const rt = await store.hget('secrets', KEY);
  if (!rt) return null;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: rt, grant_type: 'refresh_token' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (j.error === 'invalid_grant') await forgetYt(); throw new Error('YouTube: ' + (j.error === 'invalid_grant' ? 'access was removed, connect again' : j.error || r.status)); }
  return j.access_token;
}
async function yt(path, token) {
  const r = await fetch('https://www.googleapis.com/youtube/v3/' + path, { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('YouTube: ' + (j.error?.message || r.status));
  return j;
}
const tidy = (t) => String(t || '')
  .replace(/\s*[\[(](official|lyric|lyrics|audio|video|visuali[sz]er|music video|hd|4k|mv)[^\])]*[\])]/gi, '')
  .replace(/\s*\|\s*.*$/, '').trim();
const who = (c) => String(c || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
const pic = (th = {}) => (th.maxres || th.standard || th.high || th.medium || th.default || {}).url || '';

export async function youtubeMusic() {
  const token = await accessToken();
  if (!token) return null; // not connected
  const liked = [];
  let page = '';
  for (let i = 0; i < 4 && liked.length < 200; i++) {
    const j = await yt(`playlistItems?part=snippet,contentDetails&playlistId=LL&maxResults=50${page ? '&pageToken=' + page : ''}`, token);
    liked.push(...(j.items || []));
    page = j.nextPageToken; if (!page) break;
  }
  const ids = liked.map((it) => it.contentDetails?.videoId).filter(Boolean);
  const music = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const j = await yt('videos?part=snippet&id=' + ids.slice(i, i + 50).join(','), token);
    for (const v of j.items || []) if (v.snippet?.categoryId === '10') music.set(v.id, v.snippet);
  }
  const out = [];
  for (const it of liked) {
    const id = it.contentDetails?.videoId, v = music.get(id);
    if (!v) continue;
    const ch = it.snippet?.videoOwnerChannelTitle || v.channelTitle || '';
    let title = tidy(v.title), by = who(ch);
    const dash = title.indexOf(' - ');
    if (!/-\s*Topic$/i.test(ch) && dash > 0) { by = title.slice(0, dash).trim(); title = title.slice(dash + 3).trim(); } // "Artist - Song" uploads
    out.push({
      id: 'yt-' + id, type: 'music', src: 'youtube', url: 'https://music.youtube.com/watch?v=' + id,
      title, by, year: (v.publishedAt || '').slice(0, 4),
      rating: 0, date: (it.snippet?.publishedAt || '').slice(0, 10), status: out.length ? 'Liked' : 'Latest like', notes: '',
      img: pic(v.thumbnails),
    });
  }
  return out.slice(0, 60);
}
