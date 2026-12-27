// Builds the specimen pages and the shared lexicon from the data files.
//
//   node scripts/build-specimens.mjs
//
// Source of truth: specimens/NNN[-slug]/specimen.json (+ the image, blocks/<symbol-id>.jpg).
// Generated:       specimens/NNN/index.html and specimens/lexicon.json.
// Never edit the generated files by hand; edit the JSON and re-run.

import { readdir, readFile, writeFile, access, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { SHOP, fileShape } from '../worker/shop.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, 'specimens');
// Where the pages are served. Internal links are relative, so the same files work
// at the domain root or under a GitHub Pages project path.
const SITE = process.env.SITE_URL || 'https://artbenchmark.org';
const LABELS = { 0: 'Sloppy', 1: 'Sloppy', 2: 'Sloppy', 3: 'Sloppy', 4: 'Acceptable', 5: 'Acceptable',
  6: 'Nice', 7: 'Really good', 8: 'Great', 9: 'Wow', 10: 'Ultra', 11: 'Beyond' };

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const exists = p => access(p).then(() => true, () => false);
const meter = n => `<span class="meter" role="img" aria-label="${n} of 11">${
  Array.from({ length: 11 }, (_, i) => `<i${i < n ? ' class="on"' : ''}></i>`).join('')}</span>`;

const ids = (await readdir(dir, { withFileTypes: true }))
  .filter(d => d.isDirectory() && /^\d{3,}[a-z]?(-[a-z0-9]+)*$/.test(d.name)).map(d => d.name).sort();
// A companion piece takes its parent's number plus a letter: 018b is shown as №18B.
// From №58 on, the folder (and so the address) also carries a slug: 058-memetic-atomic-bomb-of-peace.
// Older folders keep their bare number, so their links never change. A published slug never changes either.
const key = id => id.split('-')[0];
const label = id => String(Number(key(id).replace(/[a-z]$/, ''))) + (key(id).match(/[a-z]$/)?.[0].toUpperCase() ?? '');
// Cross-links name a specimen by number alone ("058/the-dove"); this finds its folder.
const folder = {};
for (const id of ids) {
  if (folder[key(id)]) throw new Error(`specimens: ${folder[key(id)]} and ${id} share a number`);
  folder[key(id)] = id;
}

const gbp = n => '£' + n;
const priceJson = JSON.stringify({
  currencies: SHOP.currencies,
  currency: SHOP.defaultCurrency,
  sizes: SHOP.sizes.map(({ id, label, w, h, prices, shape }) => ({ id, label, w, h, prices, shape })),
  shipping: SHOP.shipping,
  contact: SHOP.contact,
  live: false,
});
// Buy sits on the picture. Square files sell square. Vertical files sell vertical.
const formatNote = 'Prints are square or vertical. A piece that does not fit can still be bought. The artist rearranges it.';
const fitRule = 'This piece does not comply with print-on-demand size regulation. If you like it, you can still buy it. The artist will rearrange it to fit the format.';
const shopPanel = (s, id, url, shape) => {
  const num = label(id);
  const text = `Specimen №${num}: ${s.title}. Prints are open.`;
  const q = encodeURIComponent;
  const mine = SHOP.sizes.filter(z => z.shape === (shape === 'wide' ? 'vertical' : shape));
  const pick = mine.find(z => z.id === (shape === 'square' ? 'S40' : 'A3')) || mine[0];
  const price = pick ? gbp(pick.prices.GBP) : '';
  const ladder = mine.map(z => (z.shape === 'square' ? z.label.split(' ')[0] : z.id) + ' ' + gbp(z.prices.GBP)).join(' · ');
  const note = shape === 'wide'
    ? fitRule
    : `${shape === 'square' ? 'Square print.' : 'Vertical print.'} ${ladder}. Delivery included.`;
  return {
    button: shape === 'wide' ? '' : `<button class="button plate-buy" type="button" data-buy><span data-buy-label>Buy · ${price}</span></button>`,
    overlay: shape === 'wide' ? `<button type="button" class="fit-toggle" aria-expanded="false">Size rule</button><p class="fit-note">${fitRule}</p>` : '',
    panel: `
          <div class="shop-bar">
            ${shape === 'wide' ? '<div class="shop-row" data-fits role="radiogroup" aria-label="Format"></div>' : ''}
            <div class="shop-row" data-sizes role="radiogroup" aria-label="Size"></div>
            <div class="shop-row" data-currencies role="radiogroup" aria-label="Currency"></div>
            <p class="shop-price" data-price>${price}</p>
            <button class="button" type="button" data-buy><span data-buy-label>Buy · ${price}</span></button>
            <p class="shop-status" data-status role="status"></p>
          </div>
          <div class="shop">
            <p class="section-note">${note}</p>
            <p class="shop-size-label" data-size-label>${esc(pick.label)} · delivery included</p>
            <div class="share">
              <span>Send it on</span>
              <a href="https://twitter.com/intent/tweet?text=${q(text)}&amp;url=${q(url)}">X</a>
              <a href="https://t.me/share/url?url=${q(url)}&amp;text=${q(text)}">Telegram</a>
              <a href="https://wa.me/?text=${q(text + ' ' + url)}">WhatsApp</a>
              <button type="button" data-copy>Copy link</button>
            </div>
            <noscript><p>Email ${esc(SHOP.contact)} with №${esc(num)} and the size.</p></noscript>
          </div>
          <script type="application/json" id="shop-prices">${priceJson}</script>`,
  };
};

const lexicon = {};
const all = {};

// Pass 1: load and validate everything, so pages can link across specimens.
for (const id of ids) {
  const base = join(dir, id);
  const s = JSON.parse(await readFile(join(base, 'specimen.json'), 'utf8'));
  if (s.id !== id) throw new Error(`specimens/${id}: id field is "${s.id}"`);
  all[id] = s;
  for (const x of s.symbols) {
    if (!(await exists(join(base, 'blocks', `${x.id}.jpg`)))) throw new Error(`specimens/${id}: missing blocks/${x.id}.jpg`);
    const entry = lexicon[x.id] ??= { name: x.name, family: x.family, seen_in: [] };
    entry.seen_in.push({ specimen: id, name: x.name, block: `specimens/${id}/blocks/${x.id}.jpg`, box: x.box, reads: x.reads });
  }
}

// Pass 2: write the pages.
for (const [n, id] of ids.entries()) {
  const base = join(dir, id);
  const s = all[id];
  const byId = Object.fromEntries(s.symbols.map(x => [x.id, x]));
  // "face" → plain word; "crown" → this specimen's symbol; "001/crossed-arms" → link to another specimen.
  const name = v => {
    const m = /^(\d{3,}[a-z]?)\/(.+)$/.exec(v);
    if (!m) return esc(byId[v]?.name ?? v);
    const to = folder[m[1]];
    const other = all[to]?.symbols.find(x => x.id === m[2]);
    if (!other) throw new Error(`specimens/${id}: relation points at missing ${v}`);
    return `<a href="${R}specimens/${to}/#${esc(m[2])}">№${label(to)} · ${esc(other.name)}</a>`;
  };
  const prev = ids[n - 1], next = ids[n + 1];
  const R = '../../'; // from specimens/NNN/ back to the site root
  const url = `${SITE}/specimens/${id}/`;
  const num = label(id);

  // Largest first, so smaller outlines sit on top and stay hoverable.
  const hot = [...s.symbols].sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]).map(x => {
    const [l, t, w, h] = x.box;
    return `<a class="hot${l + w / 2 > 50 ? ' hot-r' : ''}" href="#${esc(x.id)}" data-id="${esc(x.id)}" style="left:${l}%;top:${t}%;width:${w}%;height:${h}%" aria-label="${esc(x.name)}"><span>${esc(x.name)}</span></a>`;
  }).join('\n            ');

  const alsoIn = x => {
    const others = lexicon[x.id].seen_in.filter(o => o.specimen !== id);
    return others.length ? `\n              <p class="also">Also in ${others.map(o =>
      `<a href="${R}specimens/${o.specimen}/#${esc(x.id)}">№${label(o.specimen)}</a>`).join(', ')}</p>` : '';
  };
  const palette = s.palette?.length ? `
      <section aria-labelledby="palette-title">
        <div class="figure-heading"><h2 id="palette-title">The palette</h2><span>${s.palette.length}</span></div>
        <ul class="palette">${s.palette.map(c => `
          <li><span class="swatch" style="background:${esc(c.hex)}"></span><strong>${esc(c.name)}</strong><code>${esc(c.hex)}</code><span>${esc(c.where)}</span></li>`).join('')}
        </ul>
      </section>
` : '';
  // Optional extras: companion images shown in full on the page, not scored and not taken apart.
  const extras = (s.extras || []).map((e, i) => `
      <section aria-labelledby="extra-${i}-title">
        <div class="figure-heading"><h2 id="extra-${i}-title">${esc(e.heading)}</h2><span>not scored</span></div>
        <figure style="margin:0">
          <img src="${esc(e.file)}" width="${e.width}" height="${e.height}" alt="${esc(e.alt)}" loading="lazy" style="display:block;width:100%;max-width:640px;height:auto">
          <figcaption class="section-note">${esc(e.caption)}</figcaption>
        </figure>
      </section>
`).join('');
  const pager = extras + ((prev || next) ? `
      <nav class="pager" aria-label="Specimens">
        ${prev ? `<a href="${R}specimens/${prev}/">← №${label(prev)} · ${esc(all[prev].title)}</a>` : '<span></span>'}
        ${next ? `<a href="${R}specimens/${next}/">№${label(next)} · ${esc(all[next].title)} →</a>` : '<span></span>'}
      </nav>
` : '');
  const cards = s.symbols.map((x, i) => `
          <li class="block" id="${esc(x.id)}" data-id="${esc(x.id)}">
            <img src="blocks/${esc(x.id)}.jpg" alt="" loading="lazy">
            <div>
              <p class="block-meta">${String(i + 1).padStart(2, '0')} · ${esc(x.family)}</p>
              <h3>${esc(x.name)}</h3>
              <p>${esc(x.reads)}</p>
              <p class="role">${esc(x.role)}</p>${alsoIn(x)}
            </div>
          </li>`).join('');

  const rel = s.relations.map(r => `
          <li><span class="rel">${name(r.from)} <em>${esc(r.type)}</em> ${[].concat(r.to).map(name).join(r.type === 'bridges' ? ' ↔ ' : ', ')}</span>${esc(r.note)}</li>`).join('');

  const crit = s.benchmark.criteria.map(c => `
            <tr><th scope="row">${esc(c.criterion)}<span>${esc(c.why)}</span></th><td>${meter(c.score)}<b>${c.score}</b></td></tr>`).join('');

  const ld = {
    '@context': 'https://schema.org', '@type': 'VisualArtwork', name: s.title, url,
    image: `${url}${s.image.file}`, width: `${s.image.width} px`, height: `${s.image.height} px`,
    artform: 'Digital image', description: s.reading[0],
    creator: { '@type': 'Organization', name: s.collection },
    keywords: s.symbols.map(x => x.name.replace(/^The /, '')).join(', '),
    offers: {
      '@type': 'Offer', priceCurrency: 'GBP', price: String(SHOP.sizes[0].prices.GBP),
      availability: 'https://schema.org/InStock', url: url + '#print',
    },
  };

  const shape = fileShape(s.image.width, s.image.height);
  const shop = shopPanel(s, id, url, shape);
  const wideArt = shape === 'wide';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#fffbee">
  <meta name="color-scheme" content="light">
  <title>Specimen №${num}: ${esc(s.title)} | Art Benchmark</title>
  <meta name="description" content="${esc(s.declaration)} ${esc(s.symbols.length)} building blocks, read and scored.">
  <link rel="canonical" href="${url}">
  <link rel="icon" href="${R}assets/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="${R}favicon.ico" sizes="32x32">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Art Benchmark">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="Specimen №${num}: ${esc(s.title)}">
  <meta property="og:description" content="${esc(s.declaration)}">
  <meta property="og:image" content="${url}${s.image.file}">
  <meta property="og:image:alt" content="${esc(s.image.alt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@PlanetCouncil">
  <link rel="stylesheet" href="${R}styles.css">
  <link rel="stylesheet" href="${R}specimens/specimen.css">
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="page">
    <header class="site-header">
      <a class="wordmark" href="${R}" aria-label="Art Benchmark home">
        <svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="m20 0 4.6 11.4L36 4l-7.4 11.4L40 20l-11.4 4.6L36 36l-11.4-7.4L20 40l-4.6-11.4L4 36l7.4-11.4L0 20l11.4-4.6L4 4l11.4 7.4Z"/></svg>
        <span>Art Benchmark<span class="wordmark-sub">An open question.</span></span>
      </a>
      <a class="status" href="${R}prints/"><span aria-hidden="true"></span> Open for prints</a>
    </header>

    <main id="main" class="specimen">
      <section class="specimen-head">
        <p class="eyebrow">Specimen №${num} · declared ${esc(s.declared)} · ${esc(s.symbols.length)} building blocks${(s.sections || []).includes('satire') ? ' · <a href="../../satire/">Satire</a>' : ''}</p>
        <h1>${esc(s.title)}</h1>
        <p class="description">${esc(s.declaration)}</p>
${(s.links || []).length ? `        <p class="description">Related: ${s.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} <span aria-hidden="true">↗</span></a>`).join(' · ')}</p>
` : ''}      </section>

      <section class="specimen-grid">
        <div class="plate-col" id="print" data-shop data-shape="${shape}" data-id="${esc(id)}" data-num="${esc(num)}" data-title="${esc(s.title)}">
        <figure class="plate">
          <input type="checkbox" id="show-blocks" checked>
          <div class="plate-img${wideArt ? ' is-wide' : ''}">
            <img src="${esc(s.image.file)}" width="${s.image.width}" height="${s.image.height}" fetchpriority="high" alt="${esc(s.image.alt)}">
            ${hot}
            ${shop.overlay || ''}
            ${shop.button}
          </div>
          <figcaption><label for="show-blocks">Outline the building blocks</label><a class="text-link" href="${esc(s.image.file)}">Full size <span aria-hidden="true">↗</span></a></figcaption>
        </figure>
        ${shop.panel}
        </div>

        <div class="reading">
          <h2>Reading</h2>
          ${s.reading.map(p => `<p>${esc(p)}</p>`).join('\n          ')}
          <div class="verdict">
            <span class="verdict-n">${s.benchmark.overall}</span>
            <span><strong>${esc(s.benchmark.overall_label || LABELS[s.benchmark.overall])}</strong><br>on the ${esc(s.benchmark.scale)} scale · ${esc(s.benchmark.assessor)}${s.benchmark.ai_overall != null ? `<br><b>⚑ Set by the artist.</b> The AI single pass gave ${esc(s.benchmark.ai_overall)}${s.benchmark.override_note ? `; ${esc(s.benchmark.override_note)}` : ''}` : ''}${s.benchmark.artist_score != null ? `<br>The artist's own score: <b>${esc(s.benchmark.artist_score)}</b>${s.benchmark.artist_note ? ` (“${esc(s.benchmark.artist_note)}”)` : ''}` : ''}</span>
          </div>
        </div>
      </section>

      <section aria-labelledby="blocks-title">
        <div class="figure-heading"><h2 id="blocks-title">The building blocks</h2><span>${esc(s.symbols.length)}</span></div>
        <p class="section-note">Each symbol cut out of the specimen, named and catalogued in the shared <a href="${R}specimens/lexicon.json">lexicon</a>. Future works are built from these blocks and traced back to them.</p>
        <ol class="blocks">${cards}
        </ol>
      </section>

      <section aria-labelledby="grammar-title">
        <div class="figure-heading"><h2 id="grammar-title">The grammar</h2><span>${esc(s.relations.length)}</span></div>
        <p class="section-note">The symbols are the vocabulary; the relations between them make the work.</p>
        <ul class="relations">${rel}
        </ul>
      </section>

${palette}      <section aria-labelledby="bench-title">
        <div class="figure-heading"><h2 id="bench-title">Against the benchmark</h2><span>${esc(s.benchmark.scale)}</span></div>
        <table class="bench">
          <thead><tr><th scope="col">Art should…</th><th scope="col">0–11</th></tr></thead>
          <tbody>${crit}
          </tbody>
          <tfoot><tr><th scope="row">Overall<span>${esc(s.benchmark.to_reach_next)}</span></th><td>${meter(s.benchmark.overall)}<b>${s.benchmark.overall}</b></td></tr></tfoot>
        </table>
        <h3 class="critique-title">Critique</h3>
        <ul class="critique">
          ${s.critique.map(c => `<li>${esc(c)}</li>`).join('\n          ')}
        </ul>
        <p class="section-note">Scored by AI in a single pass. Disagree? <a href="https://t.me/PlanetaryCouncil" target="_blank" rel="noopener noreferrer">Argue it in the Telegram ↗</a></p>
      </section>
${pager}    </main>

    <footer class="site-footer">
      <p>A question from<br><strong>Marsita the Ultra &amp; Planetary Council.</strong></p>
      <nav aria-label="Find us elsewhere">
        <a href="${R}">The benchmark</a>
        <a href="${R}prints/">Prints</a>
        <a href="${R}specimens/">All specimens</a>
        <a href="https://planetarycouncil.org/" target="_blank" rel="noopener noreferrer">Planetary Council <span aria-hidden="true">↗</span></a>
        <a href="https://t.me/PlanetaryCouncil" target="_blank" rel="noopener noreferrer">Telegram <span aria-hidden="true">↗</span></a>
      </nav>
    </footer>
  </div>
  <script>
    // Pair each outline on the plate with its card: hovering either lights both.
    for (const el of document.querySelectorAll('.hot[data-id], .block[data-id]')) {
      const pair = on => document.querySelectorAll('[data-id="' + el.dataset.id + '"]').forEach(n => n.classList.toggle('lit', on));
      el.addEventListener('mouseenter', () => pair(true));
      el.addEventListener('mouseleave', () => pair(false));
    }
  </script>
  <script src="${R}shop/shop.js"></script>
</body>
</html>
`;
  await writeFile(join(base, 'index.html'), html);
  console.log(`specimens/${id}/index.html  (${s.symbols.length} blocks, ${s.relations.length} relations)`);
}

// The collection page: every specimen, newest first.
const R = '../'; // from specimens/ back to the site root
const tile = (id, R) => {
  const s = all[id];
  return `
        <li><a href="${R}specimens/${id}/">
          <img src="${R}specimens/${id}/${esc(s.image.file)}" width="${s.image.width}" height="${s.image.height}" alt="${esc(s.image.alt)}" loading="lazy">
          <span class="block-meta">№${label(id)} · ${esc(s.declared)} · ${s.symbols.length} blocks</span>
          <strong>${esc(s.title)}</strong>
          <span class="tile-score">${meter(s.benchmark.overall)}<b>${s.benchmark.overall}</b> ${esc(s.benchmark.overall_label || LABELS[s.benchmark.overall])}</span>
        </a></li>`;
};
const tiles = [...ids].reverse().map(id => tile(id, R)).join('');
const recurring = Object.entries(lexicon).filter(([, v]) => v.seen_in.length > 1)
  .sort((a, b) => b[1].seen_in.length - a[1].seen_in.length)
  .map(([k, v]) => `<li><a href="${R}${v.seen_in[0].block.replace(/blocks\/.*$/, '')}#${esc(k)}"><img src="${R}${esc(v.seen_in.at(-1).block)}" alt="" loading="lazy"><span>${esc(v.name)}<em>${v.seen_in.map(o => '№' + label(o.specimen)).join(' · ')}</em></span></a></li>`).join('\n          ');
await writeFile(join(dir, 'index.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#fffbee">
  <meta name="color-scheme" content="light">
  <title>Specimens | Art Benchmark</title>
  <meta name="description" content="Works from Marsita the Ultra and Planetary Council, declared artifacts and taken apart into their building blocks: ${ids.length} specimens, ${Object.keys(lexicon).length} symbols.">
  <link rel="canonical" href="${SITE}/specimens/">
  <link rel="icon" href="${R}assets/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="${R}favicon.ico" sizes="32x32">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Art Benchmark">
  <meta property="og:url" content="${SITE}/specimens/">
  <meta property="og:title" content="Specimens: art taken apart into its building blocks">
  <meta property="og:image" content="${SITE}/specimens/${ids.at(-1)}/${all[ids.at(-1)].image.file}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="${R}styles.css">
  <link rel="stylesheet" href="${R}specimens/specimen.css">
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="page">
    <header class="site-header">
      <a class="wordmark" href="${R}" aria-label="Art Benchmark home">
        <svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="m20 0 4.6 11.4L36 4l-7.4 11.4L40 20l-11.4 4.6L36 36l-11.4-7.4L20 40l-4.6-11.4L4 36l7.4-11.4L0 20l11.4-4.6L4 4l11.4 7.4Z"/></svg>
        <span>Art Benchmark<span class="wordmark-sub">An open question.</span></span>
      </a>
      <a class="status" href="${R}prints/"><span aria-hidden="true"></span> Open for prints</a>
    </header>
    <main id="main" class="specimen">
      <section class="specimen-head">
        <p class="eyebrow">The collection · ${ids.length} specimens · ${Object.keys(lexicon).length} building blocks</p>
        <h1>Specimens</h1>
        <p class="description">Works declared artifacts and taken apart. Every symbol is cut out, named and read; the relations between symbols are recorded; each work is scored against the provisional benchmark. Symbols that recur become a vocabulary. The satirical works are also gathered in <a href="${R}satire/">the satire section</a>.</p>
      </section>
      <section aria-labelledby="all-title">
        <div class="figure-heading"><h2 id="all-title">All specimens</h2><span>newest first</span></div>
        <ol class="tiles">${tiles}
        </ol>
      </section>
      <section aria-labelledby="recur-title">
        <div class="figure-heading"><h2 id="recur-title">Recurring building blocks</h2><span>${Object.values(lexicon).filter(v => v.seen_in.length > 1).length}</span></div>
        <p class="section-note">Symbols that appear in more than one specimen. The full list is in the <a href="${R}specimens/lexicon.json">lexicon</a>.</p>
        <ul class="recurring">
          ${recurring}
        </ul>
      </section>
    </main>
    <footer class="site-footer">
      <p>A question from<br><strong>Marsita the Ultra &amp; Planetary Council.</strong></p>
      <nav aria-label="Find us elsewhere">
        <a href="${R}">The benchmark</a>
        <a href="${R}prints/">Prints</a>
        <a href="https://planetarycouncil.org/" target="_blank" rel="noopener noreferrer">Planetary Council <span aria-hidden="true">↗</span></a>
        <a href="https://t.me/PlanetaryCouncil" target="_blank" rel="noopener noreferrer">Telegram <span aria-hidden="true">↗</span></a>
      </nav>
    </footer>
  </div>
</body>
</html>
`);
console.log(`specimens/index.html  (${ids.length} specimens)`);

// The satire section: specimens tagged "satire" in specimen.json "sections".
const satireIds = ids.filter(id => (all[id].sections || []).includes('satire'));
const satireDir = join(root, 'satire');
await mkdir(satireDir, { recursive: true });
await writeFile(join(satireDir, 'index.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#fffbee">
  <meta name="color-scheme" content="light">
  <title>Satire | Art Benchmark</title>
  <meta name="description" content="Satire from Marsita the Ultra and Planetary Council: ${satireIds.length} works, taken apart into their building blocks and scored. Issued under the Department of Sufficiently Inadequate Satire.">
  <link rel="canonical" href="${SITE}/satire/">
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="../favicon.ico" sizes="32x32">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Art Benchmark">
  <meta property="og:url" content="${SITE}/satire/">
  <meta property="og:title" content="Satire: the Department of Sufficiently Inadequate Satire">
  <meta property="og:image" content="${SITE}/specimens/${satireIds.at(-1)}/${all[satireIds.at(-1)].image.file}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="../styles.css">
  <link rel="stylesheet" href="../specimens/specimen.css">
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="page">
    <header class="site-header">
      <a class="wordmark" href="../" aria-label="Art Benchmark home">
        <svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="m20 0 4.6 11.4L36 4l-7.4 11.4L40 20l-11.4 4.6L36 36l-11.4-7.4L20 40l-4.6-11.4L4 36l7.4-11.4L0 20l11.4-4.6L4 4l11.4 7.4Z"/></svg>
        <span>Art Benchmark<span class="wordmark-sub">An open question.</span></span>
      </a>
      <a class="status" href="../prints/"><span aria-hidden="true"></span> Open for prints</a>
    </header>
    <main id="main" class="specimen">
      <section class="specimen-head">
        <p class="eyebrow">The collection · Satire · ${satireIds.length} works</p>
        <h1>Satire</h1>
        <p class="description">Satire is art, so it lives here with the rest, taken apart and scored like every other specimen. Every work on this page is satire: exaggeration, parody and mockery, not statements of fact, offers or threats. It has come to this: reality is now absurd enough that an artist has to label his own jokes. So, for the record, a pink flamingo does not chop off balls in a courtroom. True story.</p>
        <p class="description">Issued, in order of founding, by the Joke Regulation Authority and its Inspectorate of Satire (№19), the Department of Public Information and Inadequate Satire (№24), the Department of Sufficiently Inadequate Satire (№35), the Inspectorate of Satire in person (№36) and the Slop Regulatoin Authority (№37), whose misspelling is intentional and part of the work.</p>
      </section>
      <section aria-labelledby="satire-title">
        <div class="figure-heading"><h2 id="satire-title">Satirical works</h2><span>newest first</span></div>
        <ol class="tiles">${[...satireIds].reverse().map(id => tile(id, '../')).join('')}
        </ol>
      </section>
    </main>
    <footer class="site-footer">
      <p>A question from<br><strong>Marsita the Ultra &amp; Planetary Council.</strong></p>
      <nav aria-label="Find us elsewhere">
        <a href="../">The benchmark</a>
        <a href="../prints/">Prints</a>
        <a href="../specimens/">All specimens</a>
        <a href="https://planetarycouncil.org/" target="_blank" rel="noopener noreferrer">Planetary Council <span aria-hidden="true">↗</span></a>
      </nav>
    </footer>
  </div>
</body>
</html>
`);
console.log(`satire/index.html  (${satireIds.length} satirical works)`);

// The shop landing. One address for a social bio: /prints/
const printsDir = join(root, 'prints');
await mkdir(printsDir, { recursive: true });
const from = gbp(SHOP.sizes[0].prices.GBP);
const offer = 'Square 30×30 £15, 40×40 £25, 50×50 £40. Vertical A4 £15, A3 £25, A2 £40.';
const printTile = id => {
  const s = all[id];
  const wide = fileShape(s.image.width, s.image.height) === 'wide';
  return `
        <li><a href="../specimens/${id}/#print">
          <span class="tile-frame${wide ? ' is-wide' : ''}">
            <img src="../specimens/${id}/${esc(s.image.file)}" width="${s.image.width}" height="${s.image.height}" alt="${esc(s.image.alt)}" loading="lazy">
            <span class="buy-pill">Buy</span>
            ${wide ? '<span class="fit-hover">This piece does not comply with print-on-demand size regulation. You can still buy it. The artist rearranges it.</span>' : ''}
          </span>
          <span class="block-meta">№${label(id)} · ${wide ? 'size rule' : 'from ' + from}</span>
          <strong>${esc(s.title)}</strong>
        </a></li>`;
};
const shopUrl = `${SITE}/prints/`;
const shopText = 'Art Benchmark prints are open.';
const qq = encodeURIComponent;
await writeFile(join(printsDir, 'index.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#fffbee">
  <meta name="color-scheme" content="light">
  <title>Prints are open | Art Benchmark</title>
  <meta name="description" content="Prints of the Art Benchmark specimens. ${offer} Delivery included.">
  <link rel="canonical" href="${shopUrl}">
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="../favicon.ico" sizes="32x32">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Art Benchmark">
  <meta property="og:url" content="${shopUrl}">
  <meta property="og:title" content="Prints are open">
  <meta property="og:description" content="${formatNote} ${offer}">
  <meta property="og:image" content="${SITE}/specimens/${ids.at(-1)}/${all[ids.at(-1)].image.file}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Prints are open">
  <meta name="twitter:description" content="${formatNote} ${offer}">
  <link rel="stylesheet" href="../styles.css">
  <link rel="stylesheet" href="../specimens/specimen.css">
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="page">
    <header class="site-header">
      <a class="wordmark" href="../" aria-label="Art Benchmark home">
        <svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="m20 0 4.6 11.4L36 4l-7.4 11.4L40 20l-11.4 4.6L36 36l-11.4-7.4L20 40l-4.6-11.4L4 36l7.4-11.4L0 20l11.4-4.6L4 4l11.4 7.4Z"/></svg>
        <span>Art Benchmark<span class="wordmark-sub">An open question.</span></span>
      </a>
      <a class="status" href="../prints/"><span aria-hidden="true"></span> Open for prints</a>
    </header>
    <main id="main" class="specimen">
      <section class="specimen-head">
        <p class="eyebrow">The shop · ${ids.length} works · delivery included</p>
        <h1>Prints are open.</h1>
        <p class="description">${formatNote} ${offer} Delivery included.</p>
        <div class="share">
          <span>Send the shop</span>
          <a href="https://twitter.com/intent/tweet?text=${qq(shopText)}&amp;url=${qq(shopUrl)}">X</a>
          <a href="https://t.me/share/url?url=${qq(shopUrl)}&amp;text=${qq(shopText)}">Telegram</a>
          <a href="https://wa.me/?text=${qq(shopText + ' ' + shopUrl)}">WhatsApp</a>
        </div>
      </section>
      <section aria-labelledby="prints-title">
        <div class="figure-heading"><h2 id="prints-title">Buy a print</h2><span>newest first</span></div>
        <ol class="tiles">${[...ids].reverse().map(printTile).join('')}
        </ol>
      </section>
    </main>
    <footer class="site-footer">
      <p>A question from<br><strong>Marsita the Ultra &amp; Planetary Council.</strong></p>
      <nav aria-label="Find us elsewhere">
        <a href="../">The benchmark</a>
        <a href="../specimens/">All specimens</a>
        <a href="https://t.me/PlanetaryCouncil" target="_blank" rel="noopener noreferrer">Telegram <span aria-hidden="true">↗</span></a>
      </nav>
    </footer>
  </div>
</body>
</html>
`);
console.log(`prints/index.html  (${ids.length} prints)`);

// The homepage shows the specimens too, between the SPECIMENS markers in /index.html.
const homePath = join(root, 'index.html');
const home = await readFile(homePath, 'utf8');
const marked = /(<!-- SPECIMENS:BEGIN -->)[\s\S]*?(\s*<!-- SPECIMENS:END -->)/;
if (!marked.test(home)) throw new Error('index.html: SPECIMENS markers missing');
await writeFile(homePath, home.replace(marked, (_, a, b) => a + [...ids].reverse().map(id => tile(id, '')).join('') + b));
console.log(`index.html  (${ids.length} specimens on the homepage)`);

const sorted = Object.fromEntries(Object.entries(lexicon).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(join(dir, 'lexicon.json'), JSON.stringify({
  about: 'Every symbol identified across the specimens: the building blocks of the collection. Generated by scripts/build-specimens.mjs; do not edit by hand.',
  specimens: ids.length,
  symbols: sorted
}, null, 2) + '\n');
console.log(`specimens/lexicon.json  (${Object.keys(sorted).length} symbols across ${ids.length} specimen${ids.length === 1 ? '' : 's'})`);

const mapPath = join(root, 'sitemap.xml');
const map = await readFile(mapPath, 'utf8');
if (!map.includes('https://artbenchmark.org/prints/')) {
  if (!map.includes('https://artbenchmark.org/satire/</loc>')) throw new Error('sitemap.xml: satire url missing');
  await writeFile(mapPath, map.replace(
    'https://artbenchmark.org/satire/</loc>',
    'https://artbenchmark.org/prints/</loc></url><url><loc>https://artbenchmark.org/satire/</loc>',
  ));
  console.log('sitemap.xml  (added /prints/)');
}
