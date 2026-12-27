// Paid orders go to Gelato as drafts. The print file is the public specimen JPEG.
// Secret: GELATO_API_KEY. Without it, a paid order waits for you.
import { SHOP } from './shop.js';
import { mailOrder } from './mail.js';

const GELATO_ORDERS = 'https://order.gelatoapis.com/v4/orders';
const GELATO_PRODUCTS = 'https://product.gelatoapis.com/v3/catalogs';

export async function sendToPrinter(env, ref, { loadOrder, saveOrder }, force = false) {
  const order = await loadOrder(env, ref);
  if (!order || order.status === 'cancelled' || order.status === 'refunded') return null;
  if (order.print && !force && order.print.status !== 'failed') return order.print;
  const done = async print => { order.print = { ...print, at: Date.now() }; await saveOrder(env, order); return order.print; };

  if (order.test) return done({ status: 'skipped', reason: 'Test order: not printed' });
  if (order.status !== 'paid' && !force) return done({ status: 'waiting', reason: 'Not paid' });
  if (order.rearrange) return done({ status: 'manual', reason: 'Artist rearranges this piece to fit the format' });
  if (!/\.(jpe?g|png)(\?|$)/i.test(order.imageUrl || '')) return done({ status: 'manual', reason: 'Print file is not a JPEG or PNG. Send this order by hand' });
  if (!env.GELATO_API_KEY) return done({ status: 'manual', reason: 'No GELATO_API_KEY set: send this order by hand' });
  const productUid = SHOP.printer.products[order.size];
  if (!productUid) return done({ status: 'manual', reason: `No Gelato product set for ${order.size}` });
  if (!order.imageUrl || !order.imageUrl.startsWith('https://')) return done({ status: 'failed', reason: 'No public image for this specimen' });
  const a = order.shippingAddress || {};
  if (!a.line1 || !a.country) return done({ status: 'failed', reason: 'No delivery address from Stripe' });

  await done({ status: 'sending' });
  const [firstName, ...rest] = String(order.name || 'Customer').trim().split(/\s+/);
  const body = {
    orderType: SHOP.printer.orderType === 'order' ? 'order' : 'draft',
    orderReferenceId: order.ref,
    customerReferenceId: order.email || order.ref,
    currency: order.currency,
    items: [{
      itemReferenceId: order.ref + '-1',
      productUid,
      files: [{ type: 'default', url: order.imageUrl }],
      quantity: 1,
    }],
    shippingAddress: {
      firstName, lastName: rest.join(' ') || firstName,
      addressLine1: a.line1, addressLine2: a.line2 || '', city: a.city || '', postCode: a.postal_code || '',
      state: a.state || '', country: a.country, email: order.email || '', phone: order.phone || '',
    },
  };
  if (SHOP.printer.shipmentMethodUid) body.shipmentMethodUid = SHOP.printer.shipmentMethodUid;
  try {
    const r = await fetch(GELATO_ORDERS, {
      method: 'POST',
      headers: { 'x-api-key': env.GELATO_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return done({ status: 'failed', reason: `Gelato said ${r.status}: ${String(j.message || j.error || JSON.stringify(j)).slice(0, 300)}` });
    if (order.status === 'paid') order.status = 'printing';
    return done({ status: body.orderType === 'draft' ? 'draft' : 'sent', gelatoId: j.id || null });
  } catch (e) {
    return done({ status: 'failed', reason: 'Could not reach Gelato: ' + String(e && e.message || e).slice(0, 200) });
  }
}

export async function gelatoWebhook(request, env, key, { loadOrder, saveOrder, safeEqual }) {
  if (!env.GELATO_WEBHOOK_KEY || env.GELATO_WEBHOOK_KEY.length < 16 || !safeEqual(key, env.GELATO_WEBHOOK_KEY)) return { status: 404 };
  const e = await request.json().catch(() => null);
  const ref = e && (e.orderReferenceId || (e.order && e.order.orderReferenceId));
  const order = typeof ref === 'string' ? await loadOrder(env, ref) : null;
  if (!order) return { status: 200 };
  const fs = String(e.fulfillmentStatus || (e.order && e.order.fulfillmentStatus) || e.status || '').toLowerCase();
  const tracks = [];
  const push = v => { if (typeof v === 'string' && v) tracks.push(v); };
  push(e.trackingUrl); push(e.trackingCode);
  for (const it of e.items || []) {
    push(it.trackingUrl); push(it.trackingCode);
    for (const f of it.fulfillments || []) push(f.trackingUrl || f.trackingCode);
  }
  const tracking = tracks.find(t => t.startsWith('http')) || tracks[0];
  if (['shipped', 'in_transit', 'delivered'].includes(fs) || (e.event === 'order_item_tracking_code_updated' && tracking)) order.status = 'shipped';
  else if (['printed', 'in_production', 'passed', 'created', 'uploading'].includes(fs) && order.status === 'paid') order.status = 'printing';
  else if (['canceled', 'cancelled', 'failed'].includes(fs)) order.note = 'Gelato: ' + fs;
  if (tracking) order.tracking = tracking.slice(0, 300);
  order.print = { ...(order.print || {}), gelatoStatus: fs || null, updated: Date.now() };
  await saveOrder(env, order);
  if (order.status === 'shipped') await mailOrder(env, order, 'shipped', saveOrder);
  return { status: 200 };
}

export async function gelatoCheck(env, url) {
  if (!env.GELATO_API_KEY) return { error: 'Set GELATO_API_KEY first: npx wrangler secret put GELATO_API_KEY' };
  const country = (url.searchParams.get('country') || 'GB').replace(/[^A-Z]/gi, '').toUpperCase().slice(0, 2);
  const h = { 'x-api-key': env.GELATO_API_KEY };
  const get = async u => { const r = await fetch(u, { headers: h }); return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) }; };
  const out = { country, sizes: {} };
  let catalogue = null;
  for (const [size, uid] of Object.entries(SHOP.printer.products)) {
    const res = { productUid: uid || null };
    if (uid) {
      const p = await get(`https://product.gelatoapis.com/v3/products/${encodeURIComponent(uid)}`);
      res.exists = p.ok; res.status = p.status;
      if (p.ok) {
        const pr = await get(`https://product.gelatoapis.com/v3/products/${encodeURIComponent(uid)}/prices?country=${country}`);
        res.prices = pr.ok ? pr.body : `prices: Gelato said ${pr.status}`;
      }
    }
    if (!res.exists) {
      if (!catalogue) catalogue = (await gelatoProducts(env, new URL('https://x/?catalog=posters'))).productUids || [];
      res.candidates = catalogue.filter(u => u.includes(`pf_${size.toLowerCase()}_`) && /_ver$/.test(u)).slice(0, 30);
    }
    out.sizes[size] = res;
  }
  return out;
}

export async function gelatoProducts(env, url) {
  if (!env.GELATO_API_KEY) return { error: 'Set GELATO_API_KEY first' };
  const catalog = (url.searchParams.get('catalog') || 'posters').replace(/[^a-z0-9-]/gi, '');
  const q = (url.searchParams.get('q') || '').toLowerCase();
  const found = [];
  for (let offset = 0; offset < 2000 && found.length < 200; offset += 100) {
    const r = await fetch(`${GELATO_PRODUCTS}/${catalog}/products:search`, {
      method: 'POST',
      headers: { 'x-api-key': env.GELATO_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 100, offset }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: `Gelato said ${r.status}`, detail: j };
    const list = j.products || [];
    for (const p of list) if (!q || String(p.productUid).toLowerCase().includes(q)) found.push(p.productUid);
    if (list.length < 100) break;
  }
  return { catalog, count: found.length, productUids: found };
}
