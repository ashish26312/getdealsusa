// Handles the "Notify me" email signup (replaces the Netlify form).
// Emails are stored in the SUBSCRIBERS KV namespace: key = email, value = JSON.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function onRequestPost({ request, env }) {
  const ct = request.headers.get('content-type') || '';
  let data = {};
  try {
    data = ct.includes('application/json')
      ? await request.json()
      : Object.fromEntries(new URLSearchParams(await request.text()));
  } catch { return json({ ok: false }, 400); }

  // Honeypot: real visitors leave this empty. Pretend success for bots.
  if (data['bot-field']) return json({ ok: true });

  const email = String(data.email || '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) return json({ ok: false, error: 'invalid email' }, 400);

  const existing = await env.SUBSCRIBERS.get(email);
  if (!existing) {
    await env.SUBSCRIBERS.put(email, JSON.stringify({
      email,
      subscribedAt: new Date().toISOString(),
      source: 'home-notify-form',
      country: request.headers.get('cf-ipcountry') || null,
    }));
  }
  return json({ ok: true });
}

export const onRequest = () => json({ ok: false }, 405);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
