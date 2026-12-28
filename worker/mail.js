// Paid and shipped notes. Sends only when the Worker has an EMAIL binding.
// Cloudflare's free plan delivers only to verified destination addresses.
import { SHOP } from './shop.js';

const FROM = { email: 'orders@artbenchmark.org', name: 'Art Benchmark' };

function money(order) {
  const sign = { GBP: '£', EUR: '€', USD: '$' }[order.currency] || '';
  return sign + order.price + (sign ? '' : ' ' + order.currency);
}

function postedTo(order) {
  const a = order.shippingAddress || {};
  return [order.name, a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(' '), a.country].filter(Boolean);
}

function lines(order, kind) {
  const price = money(order);
  const piece = [order.title, order.sizeLabel || order.size].filter(Boolean).join('\n');
  const who = [order.name, order.email].filter(Boolean).join('\n');
  const where = postedTo(order).join('\n');
  if (order.test) {
    return {
      buyerSubject: `Test payment, ${order.ref}`,
      buyer: [
        `This is a test payment of ${price}.`,
        'A draft is in Gelato. Nothing prints until you approve it.',
        '',
        piece,
        `Order ${order.ref}.`,
        'Reply to this email and it comes to the shop.',
      ].join('\n'),
      ownerSubject: `Test payment ${order.ref}, ${price}`,
      owner: [
        `Test payment of ${price}. A draft is in Gelato. Search Gelato for ${order.ref}.`,
        'Nothing prints until you approve it.',
        '',
        piece,
        `Order ${order.ref}.`,
        who,
        where,
      ].join('\n'),
    };
  }
  if (kind === 'paid') {
    return {
      buyerSubject: `Paid, ${order.title || order.ref}`,
      buyer: [
        `Paid. ${price}.`,
        '',
        piece,
        '',
        'We check the file, then it is printed and posted to:',
        '',
        where || 'the address you gave at checkout.',
        '',
        `Order ${order.ref}.`,
        'Reply if the address is wrong.',
      ].join('\n'),
      ownerSubject: `Paid ${price}, ${order.title || order.ref}`,
      owner: [
        `New order. ${price}. It waits in Gelato as a draft until you approve it.`,
        `Search Gelato for ${order.ref}.`,
        '',
        piece,
        who,
        where,
        '',
        'Reply goes to the buyer.',
      ].join('\n'),
    };
  }
  const track = order.tracking ? `Tracking: ${order.tracking}` : 'No tracking link yet.';
  return {
    buyerSubject: `On the way, ${order.title || order.ref}`,
    buyer: [
      `${order.title || 'Your print'} is on the way.`,
      '',
      track,
      `Order ${order.ref}.`,
    ].join('\n'),
    ownerSubject: `Posted ${order.ref}`,
    owner: [
      `${order.title || order.ref} is on the way.`,
      '',
      track,
      who,
      where,
    ].join('\n'),
  };
}

export async function mailOrder(env, order, kind, saveOrder) {
  if (!env.EMAIL || !order) return;
  order.mailed = order.mailed || {};
  const copy = lines(order, kind);
  const jobs = [];
  if (SHOP.notify && !order.mailed[kind + ':owner']) jobs.push(['owner', SHOP.notify, copy.ownerSubject, copy.owner]);
  // A test to the shop address still sends the buyer letter, so both can be read.
  const same = order.email && order.email === SHOP.notify;
  if (order.email && (order.test || !same) && !order.mailed[kind + ':buyer']) jobs.push(['buyer', order.email, copy.buyerSubject, copy.buyer]);
  let changed = false;
  for (const [who, to, subject, text] of jobs) {
    try {
      const replyTo = who === 'owner' && order.email ? order.email : SHOP.notify;
      await env.EMAIL.send({ to, from: FROM, replyTo, subject, text });
      order.mailed[kind + ':' + who] = Date.now();
      changed = true;
    } catch (e) {
      order.mailError = String(e && e.message || e).slice(0, 300);
      console.error('mail', who, order.ref, order.mailError);
    }
  }
  if (changed || order.mailError) await saveOrder(env, order);
}
