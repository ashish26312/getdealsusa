// GET  /api/unsubscribe?e=<email>&t=<token>  -> confirmation page (so email scanners can't unsubscribe anyone)
// POST /api/unsubscribe?e=<email>&t=<token>  -> removes that address's alerts and newsletter entry
// POST also serves the mail clients' one-click "List-Unsubscribe-Post" button.
import { unsubToken, alertPrefix } from '../../lib/token.js';

const page = (body, status = 200) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Unsubscribe | GetDealsUSA</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#14201A}button{font:inherit;font-weight:700;background:#1E4D38;color:#fff;border:0;border-radius:10px;padding:10px 18px;cursor:pointer}a{color:#1E4D38}</style></head><body>${body}</body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

async function check(request, env) {
  const u = new URL(request.url), email = (u.searchParams.get('e') || '').toLowerCase(), t = u.searchParams.get('t') || '';
  if (!email || !env.UNSUB_SECRET || t !== (await unsubToken(env.UNSUB_SECRET, email))) return null;
  return email;
}

export async function onRequestGet({ request, env }) {
  const email = await check(request, env);
  if (!email) return page('<h1>Link not valid</h1><p>This unsubscribe link is invalid or expired. Reply to any of our emails and we will remove you by hand.</p>', 400);
  return page(`<h1>Unsubscribe</h1><p>Stop all GetDealsUSA price alerts and emails to <b>${email.replace(/[<>&"]/g, '')}</b>?</p><form method="post"><button>Yes, unsubscribe me</button></form><p><a href="/">No, take me back</a></p>`);
}

export async function onRequestPost({ request, env }) {
  const email = await check(request, env);
  if (!email) return page('<h1>Link not valid</h1>', 400);
  let cursor, keys = [];
  do {
    const r = await env.SUBSCRIBERS.list({ prefix: alertPrefix(email), cursor });
    keys.push(...r.keys.map(k => k.name)); cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  keys.push(email); // newsletter entry is stored under the bare address
  await Promise.all(keys.map(k => env.SUBSCRIBERS.delete(k)));
  return page('<h1>You are unsubscribed</h1><p>We will not email you again. Sorry to see you go.</p><p><a href="/">Back to GetDealsUSA</a></p>');
}
