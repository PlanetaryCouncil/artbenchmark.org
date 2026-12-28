// Art Benchmark order server. The pages stay on GitHub Pages.
// This Worker only answers /api and lives at api.artbenchmark.org.
//
//   GET  /api/shop
//   POST /api/order                 { id, size, currency, testKey? }  size "test" is the £1 check
//   GET  /api/order/<ref>           header x-order-key
//   POST /api/stripe/webhook
//   POST /api/gelato/webhook/<key>
//   GET  /api/admin/orders          Authorization: Bearer <ADMIN_TOKEN>
//   GET  /api/admin/order/<ref>
//   POST /api/admin/order/<ref>     { status, note, tracking }
//   POST /api/admin/order/<ref>/print
//   GET  /api/admin/gelato/products
//   GET  /api/admin/gelato/check
//   POST /api/admin/mail          { to, subject?, text? }
//
// Secrets (npx wrangler secret put NAME): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET,
// ADMIN_TOKEN, GELATO_API_KEY, GELATO_WEBHOOK_KEY, TEST_KEY,
// GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_FROM.
// Binding: ORDERS (KV). Var: SITE_URL (https://artbenchmark.org).

import { SHOP, fileShape } from './shop.js';
import { sendToPrinter, gelatoWebhook, gelatoProducts, gelatoCheck } from './printer.js';
import { mailOrder } from './mail.js';
import { canSend, sendMessage } from './send.js';

const REF_ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const REF_RE = /^AB-[2-9A-HJKMNP-Z]{6}$/;
const ID_RE = /^\d{3,}[a-z]?(-[a-z0-9]+)*$/;
const IMAGE_RE = /^[a-z0-9][a-z0-9_-]*\.(jpe?g|png|webp)$/i;
const PRINT_RE = /^[a-z0-9][a-z0-9_-]*-print\.jpe?g$/i;
const STATUSES = ['awaiting_payment', 'paid', 'printing', 'shipped', 'cancelled', 'refunded'];
const MAX_BODY = 64 * 1024;
const enc = new TextEncoder();

const ALLOW = new Set(['https://artbenchmark.org', 'https://www.artbenchmark.org']);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    if (request.method === 'OPTIONS') return cors(request, new Response(null, { status: 204 }));
    try {
      return cors(request, await route(request, env, url, ctx));
    } catch (e) {
      if (e instanceof Response) return cors(request, e);
      console.error(e && e.stack || e);
      return cors(request, json({ error: 'server_error' }, 500));
    }
  },
};

async function route(request, env, url, ctx) {
  const p = url.pathname, m = request.method;
  let r;
  if (p === '/api/shop' && m === 'GET') return shopInfo(request, env, url);
  if (p === '/api/order' && m === 'POST') return createOrder(request, env, url);
  if ((r = p.match(/^\/api\/order\/(AB-[A-Z0-9]{6})$/)) && m === 'GET') return orderStatus(request, env, url, r[1], ctx);
  if (p === '/api/stripe/webhook' && m === 'POST') return webhook(request, env, ctx);
  if ((r = p.match(/^\/api\/gelato\/webhook\/([A-Za-z0-9_-]+)$/)) && m === 'POST') {
    const res = await gelatoWebhook(request, env, r[1], { loadOrder, saveOrder, safeEqual });
    return json({ ok: res.status === 200 }, res.status);
  }
  if (p.startsWith('/api/admin/')) {
    await requireAdmin(request, env);
    if (p === '/api/admin/orders' && m === 'GET') return adminList(env, url);
    if ((r = p.match(/^\/api\/admin\/order\/(AB-[A-Z0-9]{6})$/))) {
      if (m === 'GET') return adminGet(env, r[1]);
      if (m === 'POST') return adminUpdate(request, env, r[1]);
    }
    if ((r = p.match(/^\/api\/admin\/order\/(AB-[A-Z0-9]{6})\/print$/)) && m === 'POST')
      return json(await sendToPrinter(env, r[1], { loadOrder, saveOrder }, true));
    if (p === '/api/admin/gelato/products' && m === 'GET') return json(await gelatoProducts(env, url));
    if (p === '/api/admin/gelato/check' && m === 'GET') return json(await gelatoCheck(env, url));
    if (p === '/api/admin/mail' && m === 'POST') return adminMail(request, env);
  }
  return json({ error: 'not_found' }, 404);
}

function shopInfo(request, env, url) {
  const country = ((request.cf && request.cf.country) || request.headers.get('cf-ipcountry') || '').toUpperCase();
  const guess = SHOP.countryCurrency[country] || SHOP.defaultCurrency;
  const sizes = isTester(env, url.searchParams.get('test')) ? [...SHOP.sizes, SHOP.testSize] : SHOP.sizes;
  return json({
    currencies: SHOP.currencies,
    currency: SHOP.currencies.includes(guess) ? guess : SHOP.defaultCurrency,
    sizes: sizes.map(({ id, label, w, h, prices, shape }) => ({ id, label, w, h, prices, shape })),
    shipping: SHOP.shipping,
    countries: SHOP.countries,
    country: /^[A-Z]{2}$/.test(country) ? country : '',
    contact: SHOP.contact,
    live: !!env.STRIPE_SECRET_KEY,
    test: /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || ''),
  }, 200, { 'cache-control': 'no-store' });
}

const isTester = (env, k) => !!(env.TEST_KEY && env.TEST_KEY.length >= 12 && typeof k === 'string' && safeEqual(k, env.TEST_KEY));

async function createOrder(request, env, url) {
  if (!env.STRIPE_SECRET_KEY) return json({ error: 'payments_off' }, 503);
  const body = await readJson(request);
  const size = [...SHOP.sizes, ...((isTester(env, body.testKey) || body.size === 'test') ? [SHOP.testSize] : [])].find(s => s.id === body.size);
  if (!size) return json({ error: 'bad_size' }, 400);
  const currency = SHOP.currencies.includes(body.currency) ? body.currency : SHOP.defaultCurrency;
  const price = size.prices[currency];
  if (typeof price !== 'number') return json({ error: 'bad_currency' }, 400);
  const specimen = await loadSpecimen(env, body.id);
  if (!specimen) return json({ error: 'unknown_work' }, 404);
  const file = fileShape(specimen.width, specimen.height);
  const rearrange = file === 'wide';
  if (!size.test) {
    if (rearrange ? (size.shape !== 'square' && size.shape !== 'vertical') : size.shape !== file) return json({ error: 'bad_size' }, 400);
  }

  let ref;
  for (let i = 0; i < 5 && !ref; i++) {
    const r = newRef();
    if (!(await env.ORDERS.get('order:' + r))) ref = r;
  }
  if (!ref) return json({ error: 'server_error' }, 500);
  const key = randomKey();
  const order = {
    ref, specimen: specimen.id, title: specimen.title, imageUrl: specimen.imageUrl,
    width: specimen.width, height: specimen.height,
    size: size.id, sizeLabel: size.label, price, currency, test: !!size.test, rearrange: rearrange && !size.test,
    shipping: SHOP.shipping.prices[currency] || 0, status: 'awaiting_payment', keyHash: await sha256(key),
    at: Date.now(), sessionId: null, email: null, shippingAddress: null, paidAt: null, amountPaid: null,
  };
  const session = await newSession(env, order);
  order.sessionId = session.id;
  await saveOrder(env, order);
  return json({ ...publicOrder(order), key, url: session.url });
}

async function orderStatus(request, env, url, ref, ctx) {
  const order = await loadOrder(env, ref);
  const key = request.headers.get('x-order-key') || '';
  if (!order || !key || !safeEqual(await sha256(key), order.keyHash)) return json({ error: 'not_found' }, 404);
  let payUrl = null;
  if (order.status === 'awaiting_payment' && order.sessionId && env.STRIPE_SECRET_KEY) {
    const s = await stripe(env, 'GET', 'checkout/sessions/' + order.sessionId);
    if (s.payment_status === 'paid' || s.payment_status === 'no_payment_required') await markPaid(env, order, s);
    else if (s.status === 'open') payUrl = s.url;
    else if (s.status === 'expired') {
      const fresh = await newSession(env, order);
      order.sessionId = fresh.id;
      await saveOrder(env, order);
      payUrl = fresh.url;
    }
  }
  if (order.status === 'paid' || order.status === 'printing') {
    const job = sendToPrinter(env, ref, { loadOrder, saveOrder }).catch(e => console.error('printer', e));
    if (ctx && ctx.waitUntil) ctx.waitUntil(job);
    else await job;
  }
  return json({ ...publicOrder(order), url: payUrl }, 200, { 'cache-control': 'no-store' });
}

function newSession(env, order) {
  const site = (env.SITE_URL || 'https://artbenchmark.org').replace(/\/+$/, '');
  const back = `${site}/specimens/${order.specimen}/?order=${order.ref}`;
  const num = specimenLabel(order.specimen);
  const product = order.test
    ? { name: 'Test order (Gelato draft)', description: `£1 check. A draft, not a print, until you approve it · ${order.ref}` }
    : { name: `№${num} ${order.title}`, description: `${order.sizeLabel}${order.rearrange ? ' · the artist fits this piece to the format' : ''} · ${order.ref}` };
  if (order.imageUrl && order.imageUrl.startsWith('https://') && !order.test) product.images = [order.imageUrl];
  const params = {
    mode: 'payment',
    client_reference_id: order.ref,
    metadata: { ref: order.ref, size: order.size, specimen: order.specimen, test: order.test ? 'yes' : 'no' },
    payment_intent_data: { metadata: { ref: order.ref } },
    line_items: [{ quantity: 1, price_data: { currency: order.currency.toLowerCase(), unit_amount: Math.round(order.price * 100), product_data: product } }],
    shipping_address_collection: { allowed_countries: SHOP.countries },
    phone_number_collection: { enabled: true },
    shipping_options: [{ shipping_rate_data: { type: 'fixed_amount', display_name: SHOP.shipping.label, fixed_amount: { amount: Math.round((order.shipping || 0) * 100), currency: order.currency.toLowerCase() } } }],
    success_url: back + '&paid=1',
    cancel_url: back + '&cancelled=1',
  };
  return stripe(env, 'POST', 'checkout/sessions', params);
}

function specimenLabel(id) {
  const stem = String(id).split('-')[0];
  return String(Number(stem.replace(/[a-z]$/, ''))) + (stem.match(/[a-z]$/)?.[0].toUpperCase() ?? '');
}

async function loadSpecimen(env, id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const site = (env.SITE_URL || 'https://artbenchmark.org').replace(/\/+$/, '');
  const res = await fetch(`${site}/specimens/${id}/specimen.json`);
  if (!res.ok) return null;
  const s = await res.json().catch(() => null);
  if (!s || s.id !== id || typeof s.title !== 'string' || !s.image || typeof s.image.file !== 'string') return null;
  if (!IMAGE_RE.test(s.image.file)) return null;
  const printFile = typeof s.image.print === 'string' && PRINT_RE.test(s.image.print) ? s.image.print : null;
  return {
    id,
    title: s.title.slice(0, 140),
    imageUrl: `${site}/specimens/${id}/${printFile || s.image.file}`,
    width: s.image.width || null,
    height: s.image.height || null,
  };
}

async function webhook(request, env, ctx) {
  const body = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verifyStripe(body, request.headers.get('stripe-signature') || '', env.STRIPE_WEBHOOK_SECRET)))
    return json({ error: 'bad_signature' }, 400);
  const event = JSON.parse(body);
  const s = event.data && event.data.object;
  const ref = s && (s.client_reference_id || (s.metadata && s.metadata.ref));
  if (ref && REF_RE.test(ref)) {
    const order = await loadOrder(env, ref);
    if (order) {
      if ((event.type === 'checkout.session.completed' && s.payment_status === 'paid') || event.type === 'checkout.session.async_payment_succeeded') {
        await markPaid(env, order, s);
        const job = sendToPrinter(env, ref, { loadOrder, saveOrder }).catch(e => console.error('printer', e));
        if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
      } else if (event.type === 'checkout.session.async_payment_failed' && order.status === 'awaiting_payment') {
        order.note = 'Payment failed';
        await saveOrder(env, order);
      }
    }
  }
  return json({ received: true });
}

async function markPaid(env, order, s) {
  if (order.status !== 'awaiting_payment') return;
  const cd = s.customer_details || {};
  const ship = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || null;
  Object.assign(order, {
    status: 'paid', paidAt: Date.now(), email: cd.email || null, phone: cd.phone || null,
    name: (ship && ship.name) || cd.name || null,
    shippingAddress: (ship && ship.address) || null,
    amountPaid: typeof s.amount_total === 'number' ? s.amount_total / 100 : null,
    paymentIntent: s.payment_intent || null,
  });
  await saveOrder(env, order);
  await mailOrder(env, order, 'paid', saveOrder);
}

async function verifyStripe(body, header, secret) {
  let t = 0; const sigs = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('='), k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = +v; else if (k === 'v1') sigs.push(v);
  }
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(`${t}.${body}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
  return sigs.some(v => safeEqual(v, mac));
}

async function requireAdmin(request, env) {
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 20 || !safeEqual(await sha256(got), await sha256(env.ADMIN_TOKEN)))
    throw json({ error: 'unauthorised' }, 401);
}

async function adminMail(request, env) {
  const body = await readJson(request);
  const to = String(body.to || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json({ error: 'bad_address' }, 400);
  if (!canSend(env)) return json({ error: 'no_sender' }, 503);
  const subject = String(body.subject || 'Art Benchmark').slice(0, 200);
  const text = String(body.text || 'Test from the shop.').slice(0, 8000);
  const sent = await sendMessage(env, { to, subject, text, replyTo: SHOP.notify, fromName: 'Art Benchmark' });
  return json({ ok: true, via: sent.via, to });
}

async function adminList(env, url) {
  const want = url.searchParams.get('status');
  const out = [];
  let cursor;
  do {
    const page = await env.ORDERS.list({ prefix: 'order:', cursor });
    for (const k of page.keys) if (!want || (k.metadata && k.metadata.status === want)) out.push({ ref: k.name.slice(6), ...k.metadata });
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && out.length < 1000);
  out.sort((a, b) => (b.at || 0) - (a.at || 0));
  return json({ orders: out });
}

async function adminGet(env, ref) {
  const order = await loadOrder(env, ref);
  if (!order) return json({ error: 'not_found' }, 404);
  const { keyHash, ...rest } = order;
  return json(rest);
}

async function adminUpdate(request, env, ref) {
  const order = await loadOrder(env, ref);
  if (!order) return json({ error: 'not_found' }, 404);
  const body = await readJson(request);
  if (body.status != null) {
    if (!STATUSES.includes(body.status)) return json({ error: 'bad_status', allowed: STATUSES }, 400);
    order.status = body.status;
  }
  if (typeof body.note === 'string') order.note = body.note.slice(0, 500);
  if (typeof body.tracking === 'string') order.tracking = body.tracking.slice(0, 200);
  await saveOrder(env, order);
  return json(publicOrder(order));
}

async function loadOrder(env, ref) { return REF_RE.test(ref) ? env.ORDERS.get('order:' + ref, 'json') : null; }
function saveOrder(env, order) {
  const opts = { metadata: { status: order.status, size: order.size, price: String(order.price), currency: order.currency, specimen: order.specimen, at: String(order.at) } };
  if (order.status === 'awaiting_payment') opts.expirationTtl = SHOP.unpaidDays * 86400;
  return env.ORDERS.put('order:' + order.ref, JSON.stringify(order), opts);
}
function publicOrder(o) {
  return {
    ref: o.ref, specimen: o.specimen, title: o.title, size: o.size, sizeLabel: o.sizeLabel,
    test: !!o.test, rearrange: !!o.rearrange, price: o.price, currency: o.currency, shipping: o.shipping,
    status: o.status, at: o.at, paidAt: o.paidAt || null, tracking: o.tracking || null,
  };
}

async function stripe(env, method, path, params) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method,
    headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: params ? formEncode(params).toString() : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw json({ error: 'payment_provider', detail: j.error && j.error.message }, 502);
  return j;
}

function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, name, out); else out.append(name, String(v));
  }
  return out;
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw json({ error: 'too_large' }, 413);
  try { const v = JSON.parse(text); if (v && typeof v === 'object') return v; } catch { /* fall through */ }
  throw json({ error: 'bad_json' }, 400);
}

const newRef = () => 'AB-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => REF_ABC[b % REF_ABC.length]).join('');
function randomKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}

function cors(request, res) {
  const origin = request.headers.get('origin');
  const local = typeof origin === 'string' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!origin || (!ALLOW.has(origin) && !local)) return res;
  const h = new Headers(res.headers);
  h.set('access-control-allow-origin', origin);
  h.set('access-control-allow-methods', 'GET, POST, OPTIONS');
  h.set('access-control-allow-headers', 'content-type, authorization, x-order-key');
  h.set('vary', 'origin');
  return new Response(res.body, { status: res.status, headers: h });
}
