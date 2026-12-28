// One consent. Run this from the repo after the Google app is published.
// Desktop OAuth client. Scope is send-only.
//
//   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... GMAIL_FROM=you@gmail.com node scripts/gmail-auth.mjs
//
// The script stores the four values as Worker secrets. It does not print them.

import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const id = process.env.GMAIL_CLIENT_ID || '';
const secret = process.env.GMAIL_CLIENT_SECRET || '';
const from = process.env.GMAIL_FROM || '';
if (!id || !secret || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from)) {
  console.error('Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_FROM.');
  console.error('Do not paste them into chat.');
  process.exit(1);
}

const port = 8788;
const redirect = `http://127.0.0.1:${port}/`;
const cwd = join(dirname(fileURLToPath(import.meta.url)), '..');
const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
auth.searchParams.set('client_id', id);
auth.searchParams.set('redirect_uri', redirect);
auth.searchParams.set('response_type', 'code');
auth.searchParams.set('scope', 'https://www.googleapis.com/auth/gmail.send');
auth.searchParams.set('access_type', 'offline');
auth.searchParams.set('prompt', 'consent');

const server = http.createServer((req, res) => {
  const u = new URL(req.url || '/', redirect);
  const err = u.searchParams.get('error');
  const code = u.searchParams.get('code');
  if (!code && !err) {
    res.end('Waiting for Google.');
    return;
  }
  res.end(err ? 'Google refused. You can close this tab.' : 'Saved. You can close this tab.');
  server.close();
  if (err) {
    console.error('Google refused: ' + err);
    process.exit(1);
  }
  exchange(code).catch(e => {
    console.error(e.message || e);
    process.exit(1);
  });
});

async function exchange(code) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: 'authorization_code',
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.refresh_token) {
    console.error(j.error_description || j.error || 'Google did not return a refresh token.');
    process.exit(1);
  }
  await put('GMAIL_CLIENT_ID', id);
  await put('GMAIL_CLIENT_SECRET', secret);
  await put('GMAIL_REFRESH_TOKEN', j.refresh_token);
  await put('GMAIL_FROM', from);
  console.log('Stored the Gmail sender on artbenchmark-shop.');
}

function put(name, value) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['wrangler', 'secret', 'put', name], { cwd, stdio: ['pipe', 'inherit', 'inherit'] });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error('Could not store ' + name)));
    child.stdin.end(value);
  });
}

server.listen(port, '127.0.0.1', () => {
  console.log('Click the warning once and allow send.');
  console.log(auth.toString());
  execFile('open', [auth.toString()], () => {});
});
