import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const enc = new TextEncoder();

function kv() {
  const map = new Map();
  return {
    async get(k, type) {
      if (!map.has(k)) return null;
      const v = map.get(k);
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v) { map.set(k, typeof v === 'string' ? v : new TextDecoder().decode(v)); },
    async list({ prefix }) {
      const keys = [...map.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name, metadata: {} }));
      return { keys, list_complete: true };
    },
  };
}

function env(over = {}) {
  const sent = [];
  return {
    ORDERS: kv(),
    STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    ADMIN_TOKEN: 'admin-token-with-20-characters',
    GELATO_API_KEY: 'gelato-key',
    SITE_URL: 'https://artbenchmark.org',
    sent,
    EMAIL: { async send(msg) { sent.push(msg); return { messageId: 'm' + sent.length }; } },
    ...over,
  };
}

const sessions = new Map();
let gelatoBody = null;

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith('/specimens/053/specimen.json')) {
    return new Response(JSON.stringify({
      id: '053', title: 'Love Unifies Dimensions',
      image: { file: 'specimen.jpg', width: 2000, height: 2000 },
    }));
  }
  if (u.endsWith('/specimens/011/specimen.json')) {
    return new Response(JSON.stringify({
      id: '011', title: 'System Is a Game',
      image: { file: 'specimen.jpg', width: 1179, height: 1782 },
    }));
  }
  if (u.endsWith('/specimens/024/specimen.json')) {
    return new Response(JSON.stringify({
      id: '024', title: 'Wide',
      image: { file: 'specimen.jpg', width: 1586, height: 430 },
    }));
  }
  if (u.endsWith('/specimens/058-memetic-atomic-bomb-of-peace/specimen.json')) {
    return new Response(JSON.stringify({
      id: '058-memetic-atomic-bomb-of-peace', title: 'The Memetic Atomic Bomb of Peace',
      image: { file: 'memetic-atomic-bomb-of-peace.webp', width: 1254, height: 1254 },
    }));
  }
  if (u.endsWith('/specimens/057/specimen.json')) {
    return new Response(JSON.stringify({
      id: '057', title: 'Webp vertical',
      image: { file: 'specimen.webp', width: 1000, height: 1500 },
    }));
  }
  if (u.endsWith('/specimens/055/specimen.json')) {
    return new Response(JSON.stringify({
      id: '055', title: 'Print jpeg',
      image: { file: 'specimen.webp', print: 'specimen-print.jpg', width: 1000, height: 1500 },
    }));
  }
  if (u.includes('/specimens/999/')) return new Response('no', { status: 404 });
  if (u.startsWith('https://api.stripe.com/v1/checkout/sessions')) {
    if (init.method === 'POST') {
      const id = 'cs_' + sessions.size;
      const body = init.body || '';
      const session = { id, url: 'https://checkout.stripe.com/c/pay/' + id, status: 'open', payment_status: 'unpaid', body };
      sessions.set(id, session);
      return Response.json(session);
    }
    const id = u.split('/').pop();
    return Response.json(sessions.get(id) || { status: 'missing' });
  }
  if (u.startsWith('https://order.gelatoapis.com/')) {
    gelatoBody = JSON.parse(init.body);
    assert.equal(init.headers['x-api-key'], 'gelato-key');
    return Response.json({ id: 'gel-1' });
  }
  throw new Error('unexpected fetch ' + u);
};

async function post(path, body, headers = {}, e = env(), ctx) {
  return worker.fetch(new Request('https://api.artbenchmark.org' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://artbenchmark.org', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }), e, ctx);
}

async function sign(body, secret = 'whsec_test', t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${body}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
  return `t=${t},v1=${mac}`;
}

test('shop info is public and does not trust a missing key as live', async () => {
  const res = await worker.fetch(new Request('https://api.artbenchmark.org/api/shop', {
    headers: { origin: 'https://artbenchmark.org', 'cf-ipcountry': 'GB' },
  }), env({ STRIPE_SECRET_KEY: '' }));
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://artbenchmark.org');
  const j = await res.json();
  assert.equal(j.live, false);
  assert.equal(j.currency, 'GBP');
  assert.equal(j.country, 'GB');
  assert.equal(j.sizes.find(s => s.id === 'A3').prices.GBP, 25);
  const fr = await (await worker.fetch(new Request('https://api.artbenchmark.org/api/shop', {
    headers: { origin: 'https://artbenchmark.org', 'cf-ipcountry': 'FR' },
  }), env({ STRIPE_SECRET_KEY: '' }))).json();
  assert.equal(fr.currency, 'EUR');
  const us = await (await worker.fetch(new Request('https://api.artbenchmark.org/api/shop', {
    headers: { origin: 'https://artbenchmark.org', 'cf-ipcountry': 'US' },
  }), env({ STRIPE_SECRET_KEY: '' }))).json();
  assert.equal(us.currency, 'USD');
});

test('order uses the server price and the public specimen image', async () => {
  const e = env();
  const res = await post('/api/order', { id: '053', size: 'S40', currency: 'GBP', price: 1 }, {}, e);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.price, 25);
  assert.equal(j.currency, 'GBP');
  assert.equal(j.specimen, '053');
  assert.match(j.ref, /^AB-/);
  assert.ok(j.url.startsWith('https://checkout.stripe.com/'));
  const stored = await e.ORDERS.get('order:' + j.ref, 'json');
  assert.equal(stored.imageUrl, 'https://artbenchmark.org/specimens/053/specimen.jpg');
  assert.equal(stored.price, 25);
  const sent = decodeURIComponent([...sessions.values()].at(-1).body);
  assert.match(sent, /unit_amount\]=2500/);
  assert.match(sent, /client_reference_id=AB-/);
  assert.doesNotMatch(sent, /unit_amount\]=100(?:&|$)/);
});

test('unknown work and a bad size are refused', async () => {
  assert.equal((await post('/api/order', { id: '999', size: 'A3', currency: 'GBP' })).status, 404);
  assert.equal((await post('/api/order', { id: '053', size: 'A0', currency: 'GBP' })).status, 400);
  assert.equal((await post('/api/order', { id: '053', size: 'A3', currency: 'GBP' })).status, 400);
  const wide = await post('/api/order', { id: '024', size: 'A3', currency: 'GBP' });
  assert.equal(wide.status, 200);
  assert.equal((await wide.json()).rearrange, true);
  assert.equal((await post('/api/order', { id: 'https://evil', size: 'A3', currency: 'GBP' })).status, 404);
});

test('payments stay off without a Stripe key', async () => {
  const res = await post('/api/order', { id: '053', size: 'A4', currency: 'GBP' }, {}, env({ STRIPE_SECRET_KEY: '' }));
  assert.equal(res.status, 503);
});

test('a paid webhook sends the specimen file to Gelato once', async () => {
  const e = env();
  const created = await (await post('/api/order', { id: '011', size: 'A2', currency: 'USD' }, {}, e)).json();
  const session = [...sessions.values()].at(-1);
  session.payment_status = 'paid';
  session.amount_total = 5200;
  session.customer_details = { email: 'buyer@example.com', name: 'Ada Lovelace' };
  session.shipping_details = { name: 'Ada Lovelace', address: { line1: '1 Road', city: 'London', postal_code: 'E1', country: 'GB' } };
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...session, client_reference_id: created.ref } } });
  const jobs = [];
  const res = await post('/api/stripe/webhook', body, { 'stripe-signature': await sign(body), 'content-type': 'application/json' }, e, { waitUntil: p => jobs.push(p) });
  assert.equal(res.status, 200);
  await Promise.all(jobs);
  const order = await e.ORDERS.get('order:' + created.ref, 'json');
  assert.equal(order.status, 'printing');
  assert.equal(order.print.status, 'draft');
  assert.equal(gelatoBody.items[0].files[0].url, 'https://artbenchmark.org/specimens/011/specimen.jpg');
  assert.equal(gelatoBody.orderReferenceId, created.ref);
  const again = await post('/api/stripe/webhook', body, { 'stripe-signature': await sign(body) }, e, { waitUntil() {} });
  assert.equal(again.status, 200);
  assert.equal((await e.ORDERS.get('order:' + created.ref, 'json')).print.gelatoId, 'gel-1');
});

test('coming back from Stripe drafts the print', async () => {
  const e = env();
  gelatoBody = null;
  const created = await (await post('/api/order', { id: '055', size: 'A3', currency: 'GBP' }, {}, e)).json();
  const session = [...sessions.values()].at(-1);
  session.payment_status = 'paid';
  session.amount_total = 2500;
  session.customer_details = { email: 'buyer@example.com', name: 'Ada Lovelace' };
  session.shipping_details = { name: 'Ada Lovelace', address: { line1: '1 Road', city: 'London', postal_code: 'E1', country: 'GB' } };
  const res = await worker.fetch(new Request('https://api.artbenchmark.org/api/order/' + created.ref, {
    headers: { origin: 'https://artbenchmark.org', 'x-order-key': created.key },
  }), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'paid');
  const order = await e.ORDERS.get('order:' + created.ref, 'json');
  assert.equal(order.status, 'printing');
  assert.equal(order.print.status, 'draft');
  assert.equal(gelatoBody.orderType, 'draft');
  assert.equal(gelatoBody.items[0].files[0].url, 'https://artbenchmark.org/specimens/055/specimen-print.jpg');
  const buyer = e.sent.find(m => m.to === 'buyer@example.com');
  const owner = e.sent.find(m => m.to === 'moneyfromthefuture@gmail.com');
  assert.equal(buyer.subject, 'Paid, Print jpeg');
  assert.match(buyer.text, /printed and posted/);
  assert.equal(owner.replyTo, 'buyer@example.com');
  assert.match(owner.text, /Gelato/);
});

test('a wide piece can be bought and is not sent to the printer', async () => {
  const e = env();
  gelatoBody = null;
  const created = await (await post('/api/order', { id: '024', size: 'S40', currency: 'GBP' }, {}, e)).json();
  assert.equal(created.rearrange, true);
  const session = [...sessions.values()].at(-1);
  session.payment_status = 'paid';
  session.amount_total = 2500;
  session.customer_details = { email: 'buyer@example.com', name: 'Ada Lovelace' };
  session.shipping_details = { name: 'Ada Lovelace', address: { line1: '1 Road', city: 'London', postal_code: 'E1', country: 'GB' } };
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...session, client_reference_id: created.ref } } });
  const jobs = [];
  const res = await post('/api/stripe/webhook', body, { 'stripe-signature': await sign(body), 'content-type': 'application/json' }, e, { waitUntil: p => jobs.push(p) });
  assert.equal(res.status, 200);
  await Promise.all(jobs);
  const order = await e.ORDERS.get('order:' + created.ref, 'json');
  assert.equal(order.print.status, 'manual');
  assert.equal(gelatoBody, null);
});

test('a slug webp can be bought under its specimen number', async () => {
  const e = env();
  const res = await post('/api/order', { id: '058-memetic-atomic-bomb-of-peace', size: 'S40', currency: 'GBP' }, {}, e);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.rearrange, false);
  assert.equal(j.specimen, '058-memetic-atomic-bomb-of-peace');
  const stored = await e.ORDERS.get('order:' + j.ref, 'json');
  assert.equal(stored.imageUrl, 'https://artbenchmark.org/specimens/058-memetic-atomic-bomb-of-peace/memetic-atomic-bomb-of-peace.webp');
  const sent = decodeURIComponent([...sessions.values()].at(-1).body);
  assert.match(sent, /product_data\]\[name\]=№58\+The\+Memetic\+Atomic\+Bomb\+of\+Peace/);
  assert.equal((await post('/api/order', { id: '058-memetic-atomic-bomb-of-peace', size: 'A3', currency: 'GBP' }, {}, e)).status, 400);
});

test('a vertical webp is payable and is not sent to Gelato', async () => {
  const e = env();
  gelatoBody = null;
  const created = await (await post('/api/order', { id: '057', size: 'A3', currency: 'GBP' }, {}, e)).json();
  assert.equal(created.rearrange, false);
  const session = [...sessions.values()].at(-1);
  session.payment_status = 'paid';
  session.amount_total = 2500;
  session.customer_details = { email: 'buyer@example.com', name: 'Ada Lovelace' };
  session.shipping_details = { name: 'Ada Lovelace', address: { line1: '1 Road', city: 'London', postal_code: 'E1', country: 'GB' } };
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...session, client_reference_id: created.ref } } });
  const jobs = [];
  const res = await post('/api/stripe/webhook', body, { 'stripe-signature': await sign(body), 'content-type': 'application/json' }, e, { waitUntil: p => jobs.push(p) });
  assert.equal(res.status, 200);
  await Promise.all(jobs);
  const order = await e.ORDERS.get('order:' + created.ref, 'json');
  assert.equal(order.print.status, 'manual');
  assert.match(order.print.reason, /JPEG or PNG/);
  assert.equal(gelatoBody, null);
});

test('a print jpeg is what the printer receives', async () => {
  const e = env();
  gelatoBody = null;
  const created = await (await post('/api/order', { id: '055', size: 'A3', currency: 'GBP' }, {}, e)).json();
  const session = [...sessions.values()].at(-1);
  session.payment_status = 'paid';
  session.amount_total = 2500;
  session.customer_details = { email: 'buyer@example.com', name: 'Ada Lovelace' };
  session.shipping_details = { name: 'Ada Lovelace', address: { line1: '1 Road', city: 'London', postal_code: 'E1', country: 'GB' } };
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...session, client_reference_id: created.ref } } });
  const jobs = [];
  const res = await post('/api/stripe/webhook', body, { 'stripe-signature': await sign(body), 'content-type': 'application/json' }, e, { waitUntil: p => jobs.push(p) });
  assert.equal(res.status, 200);
  await Promise.all(jobs);
  const order = await e.ORDERS.get('order:' + created.ref, 'json');
  assert.equal(order.imageUrl, 'https://artbenchmark.org/specimens/055/specimen-print.jpg');
  assert.equal(order.print.status, 'draft');
  assert.equal(gelatoBody.items[0].files[0].url, order.imageUrl);
});

test('a test size is £1 and opens a Gelato draft', async () => {
  const e = env();
  gelatoBody = null;
  const res = await post('/api/order', { id: '011', size: 'test', currency: 'GBP' }, {}, e);
  assert.equal(res.status, 200);
  const created = await res.json();
  assert.equal(created.price, 1);
  assert.equal(created.currency, 'GBP');
  assert.equal(created.test, true);
  const sent = decodeURIComponent([...sessions.values()].at(-1).body);
  assert.match(sent, /unit_amount\]=100/);
  assert.match(sent, /Test\+order\+\(Gelato\+draft\)/);
  const session = [...sessions.values()].at(-1);
  session.payment_status = 'paid';
  session.amount_total = 100;
  session.customer_details = { email: 'buyer@example.com', name: 'Ada Lovelace' };
  session.shipping_details = { name: 'Ada Lovelace', address: { line1: '1 Road', city: 'London', postal_code: 'E1', country: 'GB' } };
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...session, client_reference_id: created.ref } } });
  const jobs = [];
  const res2 = await post('/api/stripe/webhook', body, { 'stripe-signature': await sign(body), 'content-type': 'application/json' }, e, { waitUntil: p => jobs.push(p) });
  assert.equal(res2.status, 200);
  await Promise.all(jobs);
  const order = await e.ORDERS.get('order:' + created.ref, 'json');
  assert.equal(order.print.status, 'draft');
  assert.equal(gelatoBody.orderType, 'draft');
  assert.equal(gelatoBody.items[0].productUid, 'flat_product_pf_a4_pt_200-gsm-uncoated_cl_4-0_ct_none_prt_none_sft_none_set_none_ver');
  assert.match(gelatoBody.items[0].files[0].url, /specimen\.jpg$/);
  const buyer = e.sent.find(m => m.to === 'buyer@example.com');
  const owner = e.sent.find(m => m.to === 'moneyfromthefuture@gmail.com');
  assert.equal(buyer.subject, 'Test payment, ' + created.ref);
  assert.match(buyer.text, /Nothing prints until you approve it/);
  assert.equal(buyer.replyTo, 'moneyfromthefuture@gmail.com');
  assert.match(owner.subject, /Test payment/);
  assert.equal(owner.replyTo, 'buyer@example.com');
  assert.match(owner.text, /Search Gelato for/);
});

test('a bad Stripe signature is refused', async () => {
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: {} } });
  assert.equal((await post('/api/stripe/webhook', body, { 'stripe-signature': 't=1,v1=nope' })).status, 400);
});
