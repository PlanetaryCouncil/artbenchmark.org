// Buy panel on a specimen page. Prices on screen come from the shop server.
// If that server is quiet, the prices baked into the page stay, and the button says so.
(function () {
  const SIGNS = { GBP: '£', EUR: '€', USD: '$' };
  const MONEY = { GBP: 'Pounds', EUR: 'Euros', USD: 'Dollars' };
  const PLACES = {
    GB: 'the United Kingdom', US: 'the United States', CA: 'Canada', AU: 'Australia', NZ: 'New Zealand',
    IE: 'Ireland', FR: 'France', DE: 'Germany', NL: 'the Netherlands', BE: 'Belgium', LU: 'Luxembourg',
    AT: 'Austria', ES: 'Spain', PT: 'Portugal', IT: 'Italy', FI: 'Finland', GR: 'Greece',
    PL: 'Poland', CZ: 'Czechia', DK: 'Denmark', SE: 'Sweden', NO: 'Norway',
  };
  const STORE = 'artbenchmark-orders';
  const root = document.querySelector('[data-shop]');
  if (!root) return;

  const api = (new URLSearchParams(location.search).get('api') || 'https://api.artbenchmark.org').replace(/\/$/, '');
  const testKey = new URLSearchParams(location.search).get('test') || '';
  const baked = JSON.parse(document.getElementById('shop-prices').textContent);
  let shop = baked;
  let currency = baked.currency || 'GBP';
  const shape = root.dataset.shape || '';
  let fitShape = shape === 'square' ? 'square' : 'vertical';
  let sizeId = fitShape === 'square' ? 'S40' : 'A3';
  let full = shop.sizes || [];

  const labelEl = root.querySelector('[data-size-label]');
  const statusEls = () => [...root.querySelectorAll('[data-status]')];
  const buys = () => [...root.querySelectorAll('[data-buy]')];
  const sizesEl = root.querySelector('[data-sizes]');
  const cursEl = root.querySelector('[data-currencies]');
  const fitsEl = root.querySelector('[data-fits]');

  const sign = c => SIGNS[c] || c + ' ';
  const orders = () => { try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; } };
  const saveOrder = o => {
    const all = orders().filter(x => x.ref !== o.ref);
    all.unshift(o);
    localStorage.setItem(STORE, JSON.stringify(all.slice(0, 20)));
  };
  const say = t => { for (const el of statusEls()) el.textContent = t; };

  const offered = () => full.filter(s => s.shape === fitShape);

  function paint() {
    const list = offered();
    const size = list.find(s => s.id === sizeId) || list[0];
    if (!size) return;
    sizeId = size.id;
    const amount = sign(currency) + size.prices[currency];
    for (const el of root.querySelectorAll('[data-price]')) el.textContent = amount;
    for (const b of root.querySelectorAll('[data-buy-label]')) b.textContent = 'Buy now · ' + amount;
    labelEl.textContent = size.label + (shop.shipping && shop.shipping.prices[currency] === 0 ? ' · delivery included' : '');
    for (const b of sizesEl.querySelectorAll('[data-size]')) b.setAttribute('aria-pressed', String(b.dataset.size === sizeId));
    for (const b of cursEl.querySelectorAll('[data-currency]')) b.setAttribute('aria-pressed', String(b.dataset.currency === currency));
    for (const b of root.querySelectorAll('[data-fit]')) b.setAttribute('aria-pressed', String(b.dataset.fit === fitShape));
  }

  function chips(el, items, attr, on) {
    el.replaceChildren();
    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset[attr] = item.id;
      b.textContent = item.text;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => { on(item.id); paint(); });
      el.appendChild(b);
    }
  }

  function draw() {
    full = shop.sizes || full;
    if (fitsEl) chips(fitsEl, [{ id: 'square', text: 'Square' }, { id: 'vertical', text: 'Vertical' }], 'fit', id => {
      fitShape = id;
      sizeId = id === 'square' ? 'S40' : 'A3';
      draw();
    });
    const list = offered();
    chips(sizesEl, list.map(s => ({ id: s.id, text: s.shape === 'square' ? s.label.replace(' cm', '') : s.id })), 'size', id => { sizeId = id; });
    chips(cursEl, shop.currencies.map(c => ({ id: c, text: c })), 'currency', id => { currency = id; try { localStorage.setItem('artbenchmark-currency', id); } catch { /* ignore */ } });
    if (!list.some(s => s.id === sizeId)) sizeId = (list.find(s => s.id === 'S40' || s.id === 'A3') || list[0]).id;
    paint();
  }

  const plate = root.querySelector('.plate-img');
  const toggle = root.querySelector('.fit-toggle');
  if (toggle && plate) toggle.addEventListener('click', () => {
    const on = plate.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(on));
  });

  for (const buy of buys()) buy.addEventListener('click', async () => {
    if (!shop.live) {
      say('The till is not connected yet. These are the prices. Email ' + (shop.contact || 'marsxrobertson@gmail.com') + ' with №' + root.dataset.num + ' and the size.');
      return;
    }
    for (const b of buys()) b.disabled = true;
    say('Opening the payment page…');
    try {
      const res = await fetch(api + '/api/order', {
        signal: AbortSignal.timeout(15000),
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: root.dataset.id, size: sizeId, currency, testKey: testKey || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.url) throw new Error(j.error || 'no_url');
      saveOrder({ ref: j.ref, key: j.key, id: root.dataset.id, title: root.dataset.title });
      location.href = j.url;
    } catch (e) {
      for (const b of buys()) b.disabled = false;
      say('Payment did not open (' + (e.message || 'error') + '). Nothing was charged.');
    }
  });

  const copy = root.querySelector('[data-copy]');
  if (copy) copy.addEventListener('click', async () => {
    const url = location.origin + location.pathname;
    try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied'; }
    catch { copy.textContent = url; }
  });

  async function showReturn() {
    const q = new URLSearchParams(location.search);
    const ref = q.get('order');
    if (!ref) return;
    const known = orders().find(o => o.ref === ref);
    if (!known) { say('Order ' + ref + ' is not in this browser.'); return; }
    const res = await fetch(api + '/api/order/' + ref, { headers: { 'x-order-key': known.key } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { say('Could not read ' + ref + '.'); return; }
    if (j.status === 'paid' || j.status === 'printing' || j.status === 'shipped') {
      say('Paid. Thank you. ' + j.ref + (j.tracking ? ' · ' + j.tracking : '') + '.');
    } else if (q.get('cancelled')) {
      say('One step left: pay. ' + j.ref + '.');
      if (j.url) {
        for (const el of statusEls()) {
          const a = document.createElement('a');
          a.href = j.url; a.textContent = 'Continue to payment'; a.className = 'text-link';
          el.appendChild(document.createTextNode(' '));
          el.appendChild(a);
        }
      }
    } else say(j.ref + ' · ' + j.status.replaceAll('_', ' ') + '.');
  }

  (async () => {
    let remembered = false;
    try {
      const saved = localStorage.getItem('artbenchmark-currency');
      if (saved) { currency = saved; remembered = true; }
    } catch { /* ignore */ }
    try {
      const res = await fetch(api + '/api/shop' + (testKey ? '?test=' + encodeURIComponent(testKey) : ''), { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const live = await res.json();
        shop = live;
        if (!remembered && live.currency) currency = live.currency;
      }
    } catch { shop = { ...baked, live: false }; }
    if (shop.live == null) shop.live = false;
    draw();
    const till = shop.live ? 'Card payment. Stripe takes the address.' : 'Prices are live. The card till is not on this address yet.';
    const place = PLACES[shop.country] || '';
    const located = place ? (MONEY[currency] || currency) + ' for ' + place + '. ' : '';
    const fit = shape === 'wide' ? 'You pick the format. The artist rearranges the piece to fit. ' : '';
    say(located + fit + till);
    showReturn();
  })();
})();
