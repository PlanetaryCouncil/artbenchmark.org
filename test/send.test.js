import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { sendMessage } from '../worker/send.js';

const ADMIN = 'admin-token-with-20-characters';

function gmailEnv() {
  return {
    ADMIN_TOKEN: ADMIN,
    GMAIL_CLIENT_ID: 'cid',
    GMAIL_CLIENT_SECRET: 'csec',
    GMAIL_REFRESH_TOKEN: 'rtok',
    GMAIL_FROM: 'shop@gmail.com',
  };
}

function decodeRaw(raw) {
  const pad = raw.length % 4 === 0 ? '' : '='.repeat(4 - (raw.length % 4));
  return Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

test('a letter goes out through gmail to any address', async () => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body, headers: init.headers });
    if (String(url).includes('oauth2.googleapis.com')) return Response.json({ access_token: 'ya', expires_in: 3600 });
    if (String(url).includes('gmail.googleapis.com')) return Response.json({ id: 'm1' });
    throw new Error('unexpected ' + url);
  };
  const res = await worker.fetch(new Request('https://api.artbenchmark.org/api/admin/mail', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ADMIN, 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'buyer@example.com', subject: 'Hello £', text: 'Hi there' }),
  }), gmailEnv());
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.via, 'gmail');
  assert.equal(j.to, 'buyer@example.com');
  assert.match(calls[1].headers.authorization, /^Bearer ya$/);
  const text = decodeRaw(JSON.parse(calls[1].body).raw);
  assert.match(text, /To: buyer@example.com/);
  assert.match(text, /From: "Art Benchmark" <shop@gmail.com>/);
  assert.match(text, /Hi there/);
  assert.match(text, /Subject: =\?UTF-8\?B\?/);
});

test('mail without a sender is refused', async () => {
  const res = await worker.fetch(new Request('https://api.artbenchmark.org/api/admin/mail', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ADMIN, 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'buyer@example.com' }),
  }), { ADMIN_TOKEN: ADMIN });
  assert.equal(res.status, 503);
});

test('cloudflare remains the fallback when gmail is unset', async () => {
  const sent = [];
  const env = { EMAIL: { async send(msg) { sent.push(msg); } } };
  const out = await sendMessage(env, { to: 'a@b.co', subject: 'Hi', text: 'There', replyTo: 'shop@b.co', fromName: 'Art Benchmark' });
  assert.equal(out.via, 'cloudflare');
  assert.equal(sent[0].to, 'a@b.co');
  assert.equal(sent[0].from.email, 'orders@artbenchmark.org');
});
