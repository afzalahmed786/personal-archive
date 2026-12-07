export const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
export async function body(request, limit = 3_000_000) {
  const text = await request.text();
  if (text.length > limit) throw Object.assign(new Error('Too large'), { status: 413 });
  try { return JSON.parse(text || '{}'); } catch { throw Object.assign(new Error('Bad JSON'), { status: 400 }); }
}
export const fail = (e) => json({ error: e.message || 'Server error' }, e.status || 500);
