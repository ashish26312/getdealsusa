// Signed unsubscribe tokens: HMAC-SHA256(secret, email) so nobody can unsubscribe someone else.
const enc = new TextEncoder();
export async function unsubToken(secret, email) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(String(email).toLowerCase())));
  return [...sig].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
export const alertKey = (email, id) => `alert:${encodeURIComponent(String(email).toLowerCase())}:${id}`;
export const alertPrefix = email => `alert:${encodeURIComponent(String(email).toLowerCase())}:`;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
