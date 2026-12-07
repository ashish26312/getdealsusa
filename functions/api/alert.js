// POST /api/alert  { id, email, target }  -> saves a price-drop alert in KV (key alert:<email>:<product id>).
import { alertKey, alertPrefix, EMAIL_RE } from '../../lib/token.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const MAX_PER_EMAIL = 10, MAX_PER_IP_HOUR = 10, TTL = 60 * 60 * 24 * 120; // alerts expire after 120 days

export async function onRequestPost({ request, env }) {
  let data = {};
  try {
    data = (request.headers.get('content-type') || '').includes('json')
      ? await request.json()
      : Object.fromEntries(new URLSearchParams(await request.text()));
  } catch { return json({ ok: false, message: 'Bad request.' }, 400); }

  if (data['bot-field']) return json({ ok: true }); // honeypot: pretend success

  const email = String(data.email || '').trim().toLowerCase();
  const id = String(data.id || '').replace(/[^A-Za-z0-9-]/g, '');
  if (!EMAIL_RE.test(email) || email.length > 254) return json({ ok: false, message: 'Please enter a valid email address.' }, 400);
  if (!id) return json({ ok: false, message: 'Missing product.' }, 400);

  // per-IP rate limit (KV counter, 1 hour window)
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const rlKey = `rl:${ip}:${new Date().toISOString().slice(0, 13)}`;
  const used = parseInt((await env.SUBSCRIBERS.get(rlKey)) || '0', 10);
  if (used >= MAX_PER_IP_HOUR) return json({ ok: false, message: 'Too many requests. Please try again later.' }, 429);
  await env.SUBSCRIBERS.put(rlKey, String(used + 1), { expirationTtl: 3700 });

  // the product must exist (current deals.json) so we can store its price now
  let deal;
  try {
    const feed = await (await env.ASSETS.fetch(new URL('/deals.json', request.url))).json();
    deal = (feed.deals || []).find(d => String(d.id).replace(/[^A-Za-z0-9-]/g, '-') === id);
  } catch { /* fall through */ }
  if (!deal) return json({ ok: false, message: 'This deal is no longer listed, so we cannot track it.' }, 404);

  const price = +deal.price;
  let target = parseFloat(data.target);
  if (!isFinite(target) || target <= 0) target = Math.round(price * 0.95 * 100) / 100;
  if (target > price * 1.5) target = price; // sanity cap

  const key = alertKey(email, id);
  const existing = await env.SUBSCRIBERS.get(key);
  if (!existing) {
    const n = (await env.SUBSCRIBERS.list({ prefix: alertPrefix(email), limit: MAX_PER_EMAIL + 1 })).keys.length;
    if (n >= MAX_PER_EMAIL) return json({ ok: false, message: `You can have up to ${MAX_PER_EMAIL} active alerts.` }, 400);
  }
  await env.SUBSCRIBERS.put(key, JSON.stringify({
    email, id, target, priceAtSignup: price, title: deal.title, store: deal.store,
    createdAt: new Date().toISOString(), lastNotifiedPrice: null, lastNotifiedAt: null,
  }), { expirationTtl: TTL });
  return json({ ok: true });
}

export const onRequest = () => json({ ok: false }, 405);
