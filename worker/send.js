// One sender. A caller passes a letter. Gmail can deliver to any customer.
// Cloudflare EMAIL is the fallback, and on the free plan it only reaches verified addresses.

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

let access = { token: '', exp: 0 };

export function gmailReady(env) {
  return !!(env && env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN && env.GMAIL_FROM);
}

export function canSend(env) {
  return gmailReady(env) || !!(env && env.EMAIL);
}

export async function sendMessage(env, { to, subject, text, replyTo, fromName }) {
  if (gmailReady(env)) return sendGmail(env, { to, subject, text, replyTo, fromName });
  if (env && env.EMAIL) {
    await env.EMAIL.send({
      to, subject, text, replyTo,
      from: { email: 'orders@artbenchmark.org', name: fromName || 'Art Benchmark' },
    });
    return { via: 'cloudflare' };
  }
  throw new Error('no sender');
}

async function sendGmail(env, { to, subject, text, replyTo, fromName }) {
  const token = await accessToken(env);
  const raw = base64url(enc(rawMessage({
    from: env.GMAIL_FROM,
    fromName: fromName || 'Art Benchmark',
    to, replyTo, subject, text,
  })));
  const res = await fetch(SEND_URL, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j.error && j.error.message) || `gmail send ${res.status}`);
  return { via: 'gmail', id: j.id || null };
}

async function accessToken(env) {
  if (access.token && access.exp > Date.now() + 30000) return access.token;
  const body = new URLSearchParams({
    client_id: env.GMAIL_CLIENT_ID,
    client_secret: env.GMAIL_CLIENT_SECRET,
    refresh_token: env.GMAIL_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(j.error_description || j.error || `gmail token ${res.status}`);
  access = { token: j.access_token, exp: Date.now() + ((j.expires_in || 3600) * 1000) };
  return access.token;
}

function rawMessage({ from, fromName, to, replyTo, subject, text }) {
  const lines = [
    `From: ${quoteName(fromName)} <${from}>`,
    `To: ${to}`,
    replyTo ? `Reply-To: ${replyTo}` : '',
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    text || '',
  ].filter(line => line !== '');
  return lines.join('\r\n');
}

function quoteName(name) {
  const clean = String(name || 'Art Benchmark').replace(/["\\]/g, '');
  return `"${clean}"`;
}

function encodeHeader(value) {
  const s = String(value || '');
  if (/^[\t\x20-\x7e]*$/.test(s)) return s;
  return `=?UTF-8?B?${btoa(bytesToBinary(enc(s)))}?=`;
}

function base64url(bytes) {
  return btoa(bytesToBinary(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesToBinary(bytes) {
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

function enc(s) {
  return new TextEncoder().encode(s);
}
