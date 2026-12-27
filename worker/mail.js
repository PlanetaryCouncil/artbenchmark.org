// Paid and shipped notes. Sends only when the Worker has an EMAIL binding.
// Cloudflare's free plan delivers only to verified destination addresses.
import { SHOP } from './shop.js';

const FROM = { email: 'orders@artbenchmark.org', name: 'Art Benchmark' };

function money(order) {
  const sign = { GBP: '£', EUR: '€', USD: '$' }[order.currency] || '';
  return sign + order.price + (sign ? '' : ' ' + order.currency);
}

function lines(order, kind) {
  const where = [order.shippingAddress && order.shippingAddress.city, order.shippingAddress && order.shippingAddress.country].filter(Boolean).join(', ');
  const head = [order.ref, order.title || '', order.sizeLabel || order.size, money(order), order.name || '', order.email || '', where].filter(Boolean);
  if (kind === 'paid') {
    return {
      buyerSubject: `Your print is paid, ${order.ref}`,
      buyer: ['Your print is paid.', ...head, 'We print it and post it to the address you gave.'].join('\n'),
      ownerSubject: `New print ${order.ref}, ${money(order)}`,
      owner: ['New paid print. It waits in Gelato as a draft until you approve it.', ...head, `Search Gelato for ${order.ref}.`].join('\n'),
    };
  }
  const track = order.tracking ? `Tracking: ${order.tracking}` : 'No tracking link yet.';
  return {
    buyerSubject: `Your print is on the way, ${order.ref}`,
    buyer: ['Your print is on the way.', ...head, track].join('\n'),
    ownerSubject: `Posted ${order.ref}`,
    owner: ['This print is on the way.', ...head, track].join('\n'),
  };
}

export async function mailOrder(env, order, kind, saveOrder) {
  if (!env.EMAIL || !order || order.test) return;
  order.mailed = order.mailed || {};
  const copy = lines(order, kind);
  const jobs = [];
  if (SHOP.notify && !order.mailed[kind + ':owner']) jobs.push(['owner', SHOP.notify, copy.ownerSubject, copy.owner]);
  if (order.email && order.email !== SHOP.notify && !order.mailed[kind + ':buyer']) jobs.push(['buyer', order.email, copy.buyerSubject, copy.buyer]);
  let changed = false;
  for (const [who, to, subject, text] of jobs) {
    try {
      await env.EMAIL.send({ to, from: FROM, replyTo: SHOP.notify, subject, text });
      order.mailed[kind + ':' + who] = Date.now();
      changed = true;
    } catch (e) {
      order.mailError = String(e && e.message || e).slice(0, 300);
      console.error('mail', who, order.ref, order.mailError);
    }
  }
  if (changed || order.mailError) await saveOrder(env, order);
}
