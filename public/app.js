'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (paise) => {
  const v = Number(paise) / 100;
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
};
const num = (n) => Number(n).toLocaleString('en-IN');
const ago = (s) => {
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 90) return 'just now'; if (d < 3600) return Math.round(d / 60) + ' min ago';
  if (d < 86400) return Math.round(d / 3600) + ' h ago'; if (d < 86400 * 30) return Math.round(d / 86400) + ' d ago';
  return new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const state = { config: { categories: {} }, user: null };
let stopGlobe = null;
const KNOWN_PROVIDERS = ['NordVPN', 'ExpressVPN', 'Surfshark', 'ProtonVPN', 'CyberGhost', 'Mullvad', 'PIA S5 Proxy', '922 S5 Proxy', 'ABCProxy', 'LunaProxy', 'IPIDEA', 'ProxyEmpire', 'Private Internet Access', '711Proxy', 'Bright Data', 'Oxylabs', 'Decodo', 'IPRoyal', 'SOAX', 'NetNut', 'Webshare', 'Proxy-Seller', 'Rayobyte', 'Geonode', 'Proxy-Cheap', 'Infatica', 'PacketStream'];

// ---------- api ----------
async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !data) {
    const e = new Error((data && data.error) || `Server error ${res.status} on ${url.split('?')[0]}. Check the deployment logs.`);
    e.status = res.status; throw e;
  }
  return data;
}
async function refreshUser() { state.user = (await api('/api/me')).user; renderNav(); }

// ---------- ui helpers ----------
function toast(msg, ms = 3200) {
  $$('.toast').forEach((x) => x.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t); setTimeout(() => t.remove(), ms);
}
const closeModal = () => { $('#modal').innerHTML = ''; };
function openModal(html) {
  $('#modal').innerHTML = `<div class="overlay" data-act="overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const f = $('#modal input,#modal select,#modal textarea'); if (f) f.focus();
}
const ICON = {
  residential: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  datacenter: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>',
  mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>',
  isp: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/>',
  socks5: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
  vpn: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5L15.5 10"/>',
  other: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5L15.5 10"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2"/><path d="M6 6l9-3v3"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};
const icon = (n, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n] || ICON.other}</svg>`;
const starSvg = (fill) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" fill="${fill ? '#ffc21e' : 'none'}" stroke="${fill ? '#141414' : '#b8b0a0'}" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
const stars = (r) => `<span class="stars" role="img" aria-label="${r ?? 0} out of 5">${[1, 2, 3, 4, 5].map((i) => starSvg(r !== null && r !== undefined && r >= i - 0.5)).join('')}</span>`;
const rating = (r, n) => (n ? `<span class="rate">${stars(r)} ${r.toFixed(1)} <span style="color:var(--mute)">(${n})</span></span>` : '<span class="rate" style="color:var(--mute)">No reviews yet</span>');
const catName = (c) => state.config.categories[c] || c;
const STATUS_LABEL = { completed: 'Delivered', paid: 'Paid', processing: 'Processing', review: 'Confirming', failed: 'Failed, refunded', refunded: 'Refunded', open: 'Open' };
const statusTag = (s) => `<span class="st ${['completed', 'paid', 'approved', 'active'].includes(s) ? 'ok' : ['pending', 'paused', 'processing', 'review', 'open'].includes(s) ? 'warn' : 'bad'}">${esc(STATUS_LABEL[s] || s)}</span>`;
const initial = (s) => esc((s || '?').trim().charAt(0).toUpperCase());

function stockLabel(n) {
  if (n <= 0) return '<span class="stock out">Sold out</span>';
  if (n <= 10) return `<span class="stock low">${n} left</span>`;
  return `<span class="stock">${num(n)} in stock</span>`;
}
const pic = (l) => (Number(l.image_v) ? `<img src="/api/images/${l.id}?v=${l.image_v}" alt="${esc(l.title)}" loading="lazy">` : Art.cover(l.provider, l.category, l.title));
const FEATURES = {
  residential: ['Real household IPs that rotate', 'Country and city targeting', 'HTTP(S) and SOCKS5', 'Sticky sessions for logins'],
  datacenter: ['Fast, low-latency servers', 'Large bandwidth allowance', 'IP whitelisting or user/pass', 'Best value per IP'],
  mobile: ['Real 4G/5G carrier IPs', 'Rotate IP on demand', 'Highest trust on strict sites', 'Sticky sessions'],
  isp: ['Static IP that stays the same', 'Residential ASN, datacenter speed', 'Good for long sessions', 'Dedicated to you'],
  socks5: ['SOCKS5 with username/password', 'Works with any app or tool', 'UDP support on most plans', 'Private pool'],
  vpn: ['Encrypted connection', 'Servers in many countries', 'Multiple devices', 'Apps for phone and desktop'],
  other: ['Key shown in your Orders', 'Works with common tools', 'Support from our team', 'Refund review if faulty'],
};
const official = (l) => (l.official ? '<span class="badge" title="Sourced live at checkout">Live</span>' : '');
function listingCard(l) {
  return `<div class="card tilt c-${esc(l.category)}" data-tilt="9" data-go="#/l/${l.id}" tabindex="0" role="link" aria-label="${esc(l.title)}">
    <i class="glare"></i>
    <div class="art">${pic(l)}</div>
    <div class="top"><span class="cat">${icon(l.category)}${esc(catName(l.category))}</span>${stockLabel(l.stock)}</div>
    <h3>${esc(l.title)}</h3>
    <div class="by">${l.provider ? `<span class="prov">${esc(l.provider)}</span>` : ''}${official(l)}${state.config.sellersEnabled ? `<span data-go="#/s/${l.seller_id}" class="seller-link">${esc(l.seller)}</span>` : ''}</div>
    <div class="foot"><div class="price">${inr(l.price_paise)}</div>${rating(l.rating, l.reviews)}</div>
  </div>`;
}

// ---------- 3D tilt + reveal ----------
function initTilt(root) {
  if (reduceMotion || matchMedia('(hover: none)').matches) return;
  $$('.tilt', root).forEach((el) => {
    const max = Number(el.dataset.tilt || 8);
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      el.classList.add('live');
      el.style.transform = `perspective(900px) rotateX(${((0.5 - py) * max).toFixed(2)}deg) rotateY(${((px - 0.5) * max * 1.4).toFixed(2)}deg)`;
      el.style.setProperty('--mx', px * 100 + '%'); el.style.setProperty('--my', py * 100 + '%');
    });
    el.addEventListener('pointerleave', () => { el.classList.remove('live'); el.style.transform = ''; });
  });
}
let io = null;
function initReveal(root) {
  if (io) io.disconnect();
  io = new IntersectionObserver((en) => en.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { threshold: 0.12 });
  $$('.rv,.steps', root).forEach((el) => io.observe(el));
}
function afterRender() { const app = $('#app'); initTilt(app); initReveal(app); }

// ---------- nav ----------
function renderNav() {
  const u = state.user, h = location.hash || '#/';
  const on = (p) => (h === p || h.startsWith(p + '/') || h.startsWith(p + '?') ? 'on' : '');
  $('#menu').innerHTML = `<a href="#/browse" class="${on('#/browse')}">Browse</a>${state.config.sellersEnabled ? `<a href="#/sell" class="${on('#/sell')}">Sell</a>` : ''}
    ${u ? `<a href="#/orders" class="${on('#/orders')}">Orders</a>` : ''}${u && u.isAdmin ? `<a href="#/admin" class="${on('#/admin')}">Admin</a>` : ''}
    <a href="#faq" data-act="faq">FAQ</a>`;
  $('#navr').innerHTML = u
    ? `<a class="chip" href="#/wallet" title="Wallet"><i></i>${inr(u.balance)}</a><a class="btn ghost sm" href="#/account">Account</a>`
    : `<button class="btn ghost sm" data-act="login">Log in</button><button class="btn sm" data-act="signup">Sign up</button>`;
}

// ---------- views ----------
// ---------- shared wording (home, FAQ and product page use the same lines) ----------
const COPY = {
  report: (d) => `Open the order in Orders and press "Report a problem" within ${d} days. We review it and refund approved reports to your wallet.`,
  deliveryOwn: 'Reserved from our stock and shown in Orders as soon as payment completes.',
  deliveryLive: 'Bought from our supplier when you pay, usually within seconds. If the supplier cannot deliver, the full amount returns to your wallet.',
  soldOut: 'Sold out. You can still compare the details. Purchase opens when stock returns.',
};
const skel = (w = '3ch') => `<span class="sk" style="width:${w}" aria-hidden="true"></span><span class="sr">Loading</span>`;
const failChip = (what) => `<span class="failchip">Could not load ${esc(what)} <button class="link" data-act="reloadhome">Retry</button></span>`;
const plansWord = (n) => `${num(n)} ${n === 1 ? 'plan' : 'plans'}`;

async function viewHome() {
  const SE = state.config.sellersEnabled, shop = esc(state.config.siteName || 'our store');
  const cats = Object.entries(state.config.categories);
  $('#app').innerHTML = `
  <section class="hero"><div class="wrap">
    <div class="hero-copy">
      <span class="label eyebrow">${SE ? 'Proxy and VPN key marketplace' : 'Proxy and VPN key store'}</span>
      <h1>Compare proxy and VPN <em>plans</em></h1>
      <p class="lead">Residential, datacenter, mobile, ISP and VPN plans from the providers you know. See what is in stock and the total price before you add money.</p>
      <div class="avail" id="h-avail" aria-live="polite">${skel('16ch')}</div>
      <div class="hero-actions"><a class="btn lg" href="#/browse">Browse plans</a></div>
      <form class="search" data-form="hero-search" role="search">
        <select name="cat" aria-label="Category"><option value="">All</option>${cats.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
        <input name="q" placeholder="Search a provider, plan or location" aria-label="Search plans" autocomplete="off">
        <button class="btn ghost">Search</button>
      </form>
      <div class="quick"><span class="label" style="align-self:center;margin-right:4px">Jump to</span>
        ${cats.filter(([k]) => k !== 'other').map(([k, v]) => `<a class="c-${k}" href="#/browse?cat=${k}">${esc(v)}</a>`).join('')}</div>
    </div>
    <div class="stage" id="stage" aria-hidden="true">
      <div class="globe" id="globe">${GLOBE_FALLBACK}</div>
      <div class="float f1 c-residential" data-depth="26"><div class="fc"><span class="t">Example delivery</span><b>RES-7F2A-91C0</b><span>How a key appears in Orders</span></div></div>
      <div class="float f2 c-vpn" data-depth="40"><div class="fc"><span class="t">Catalogue</span><b id="f-plans">${skel('8ch')}</b><span id="f-avail">&nbsp;</span></div></div>
      <div class="float f3 c-isp" data-depth="18"><div class="fc"><span class="t">Providers</span><b id="f-prov">${skel('6ch')}</b><span>compared side by side</span></div></div>
      <span class="tag3d" id="drag-hint">Drag the globe</span>
    </div>
  </div></section>
  <div class="strip"><div class="wrap" id="h-strip">
    ${['Plans listed', 'Available now', 'Providers', 'Categories'].map((t) => `<div class="cell"><span class="label">${t}</span><div class="num">${skel('2.2ch')}</div></div>`).join('')}
  </div></div>
  <div id="h-marquee"></div>
  <section class="s" id="h-prov-sec"><div class="wrap">
    <div class="s-head"><div><span class="label">Providers</span><h2>Compare by provider</h2></div><a class="btn ghost" href="#/browse">All plans</a></div>
    <div class="brands" id="h-prov">${'<div class="skel" style="height:170px"></div>'.repeat(5)}</div>
  </div></section>
  <section class="s" style="padding-top:0"><div class="wrap">
    <div class="s-head rv"><div><span class="label">Categories</span><h2>Find the right kind of plan</h2></div></div>
    <div class="cats" id="h-cats">${cats.map(([k, v]) => `<a class="cattile c-${k}" href="#/browse?cat=${k}">${icon(k)}<div><b>${esc(v)}</b><span data-cat-count="${k}">${skel('9ch')}</span></div></a>`).join('')}</div>
  </div></section>
  <section class="s" style="padding-top:0"><div class="wrap" id="h-plans">
    <div class="s-head"><div><span class="label" id="h-plans-label">Plans</span><h2 id="h-plans-title">Explore plans</h2></div><a class="btn ghost" href="#/browse">Browse plans</a></div>
    <div class="grid">${'<div class="skel"></div>'.repeat(4)}</div>
  </div></section>
  <section class="s band"><div class="wrap">
    <div class="s-head rv"><div><span class="label">How it works</span><h2>Check first, pay only when you are ready</h2></div></div>
    <div class="steps four">
      <div class="step"><span class="n">01</span><h3>Choose a plan</h3><p>Filter by category or provider and open any plan to read its details.</p></div>
      <div class="step"><span class="n">02</span><h3>Check stock and total</h3><p>Each plan shows how many are in stock and the total for your quantity. Sold-out plans cannot be bought.</p></div>
      <div class="step"><span class="n">03</span><h3>Fund your wallet if needed</h3><p>Only if your balance is short. Pay by UPI and submit the transaction ID. We credit it after checking the transfer.</p></div>
      <div class="step"><span class="n">04</span><h3>Get your key</h3><p>Your key appears in Orders. If it does not work, report it within ${state.config.disputeDays} days.</p></div>
    </div>
  </div></section>
  <section class="s"><div class="wrap">
    <div class="trust rv">
      <div>${icon('shield')}${SE ? '<h4>Approved sellers only</h4><p>Every shop is reviewed before it can list a single key.</p>' : `<h4>Sold by ${shop}</h4><p>We stock, sell and support every plan on this site ourselves.</p>`}</div>
      <div>${icon('check')}<h4>Stock shown up front</h4><p>Plans that are sold out say so, and the buy button stays off.</p></div>
      <div>${icon('star')}<h4>Verified reviews</h4><p>Only buyers who purchased a plan can rate it.</p></div>
      <div>${icon('wallet')}<h4>Problem reports</h4><p>Report a faulty key within ${state.config.disputeDays} days. Approved reports are refunded to your wallet.</p></div>
    </div>
  </div></section>
  <section class="s" style="padding-top:0"><div class="wrap"><div class="cta rv">
    ${SE ? `<div><span class="label">For sellers</span><h2 style="margin-top:14px">Sell your proxy keys to a ready audience.</h2><p class="note" style="margin:10px 0 0">Flat ${state.config.commissionPct}% fee. No listing or monthly charges.</p></div>
    <a class="btn lg" href="#/sell">Open your shop</a>` : `<div><span class="label">Compare before you pay</span><h2 style="margin-top:14px">See every plan, price and stock level in one place.</h2></div>
    <a class="btn lg" href="#/browse">Browse plans</a>`}
  </div></div></section>
  <section class="s" id="faq" style="padding-top:0"><div class="wrap" style="max-width:860px">
    <div class="s-head rv"><div><span class="label">FAQ</span><h2>Questions, answered</h2></div></div>
    <details><summary>How do I know a plan is in stock?</summary><p>Every plan card and product page shows its stock. Sold-out plans are marked "Sold out" and cannot be bought. You can still read their details and compare prices.</p></details>
    <details><summary>Who sells these plans?</summary><p>${SE ? 'Each plan shows its seller on the product page. Sellers are approved before they can list.' : `${shop} sells every plan directly. Provider names describe which service a key is for.`}</p></details>
    <details><summary>How is my key delivered?</summary><p>Plans from our own stock: ${COPY.deliveryOwn.toLowerCase()} Plans marked "Live": ${COPY.deliveryLive.charAt(0).toLowerCase() + COPY.deliveryLive.slice(1)}</p></details>
    <details><summary>What if a key does not work?</summary><p>${COPY.report(state.config.disputeDays)}</p></details>
    <details><summary>How do I add money to my wallet?</summary><p>Only add money once you have found a plan in stock. Open Wallet, pay by UPI using the details shown, and submit the transaction ID. We credit your balance after checking the transfer.</p></details>
    <details><summary>Are provider names affiliated with this store?</summary><p>No. Provider names describe what a plan gives access to. All trademarks belong to their owners.</p></details>
  </div></section>`;

  // Globe: static fallback stays until WebGL is drawing; the drag hint appears only when the globe can be dragged.
  const g = $('#globe');
  if (g && window.Globe) stopGlobe = window.Globe.mount(g, () => { $('#stage')?.classList.add('ready'); });
  initParallax();
  loadHomeData();
}
async function loadHomeData() {
  const SE = state.config.sellersEnabled;
  const summaryP = api('/api/catalog-summary');
  const provP = api('/api/providers');
  // 1. availability + category counts (same published catalogue as Browse)
  summaryP.then((d) => {
    const t = d.totals;
    let msg;
    if (t.plans === 0) msg = '<b>No plans are listed yet.</b> Check back soon.';
    else if (t.available === 0) msg = `<b>All ${plansWord(t.plans)} are sold out right now.</b> You can still compare providers, prices and details.`;
    else msg = `<b>${num(t.available)} of ${plansWord(t.plans)} in stock now</b> across ${num(d.providers)} providers.`;
    $('#h-avail') && ($('#h-avail').className = 'avail ' + (t.plans === 0 ? 'none' : t.available === 0 ? 'out' : 'ok'), $('#h-avail').innerHTML = msg);
    $('#f-plans') && ($('#f-plans').textContent = plansWord(t.plans));
    $('#f-avail') && ($('#f-avail').textContent = t.available ? `${num(t.available)} in stock` : 'all sold out');
    $('#f-prov') && ($('#f-prov').textContent = `${num(d.providers)} providers`);
    const cells = [['Plans listed', t.plans], ['Available now', t.available], ['Providers', d.providers],
      d.completedOrders > 0 ? ['Orders completed', d.completedOrders] : ['Categories', Object.values(d.categories).filter((c) => c.plans > 0).length]];
    $('#h-strip') && ($('#h-strip').innerHTML = cells.map(([k, v]) => `<div class="cell"><span class="label">${k}</span><div class="num">${num(v)}</div></div>`).join(''));
    for (const [k, c] of Object.entries(d.categories)) {
      const el = document.querySelector(`[data-cat-count="${k}"]`); if (!el) continue;
      el.textContent = c.plans === 0 ? 'No plans yet' : `${plansWord(c.plans)} · ${c.available ? num(c.available) + ' in stock' : 'sold out'}`;
    }
    // 2. plans grid: ranking only when completed sales exist
    const ranked = d.completedOrders > 0;
    $('#h-plans-label') && ($('#h-plans-label').textContent = ranked ? 'Best sellers' : 'Plans');
    $('#h-plans-title') && ($('#h-plans-title').textContent = ranked ? 'What buyers are choosing' : 'Explore plans');
    return api('/api/listings?sort=' + (ranked ? 'popular' : 'newest')).then((r) => {
      const grid = $('#h-plans .grid'); if (!grid) return;
      if (!r.listings.length) { grid.outerHTML = emptyStore(); return; }
      grid.innerHTML = r.listings.slice(0, 8).map(listingCard).join('');
      initTilt(grid);
    }).catch(() => { const grid = $('#h-plans .grid'); if (grid) grid.innerHTML = `<div class="empty" style="grid-column:1/-1">${failChip('plans')}</div>`; });
  }).catch(() => {
    $('#h-avail') && ($('#h-avail').className = 'avail err', $('#h-avail').innerHTML = failChip('availability'));
    ['#f-plans', '#f-prov'].forEach((s) => { const e = $(s); if (e) e.textContent = '—'; });
    $('#h-strip') && ($('#h-strip').innerHTML = `<div class="cell" style="grid-column:1/-1">${failChip('catalogue numbers')}</div>`);
    $$('[data-cat-count]').forEach((el) => (el.textContent = 'Counts unavailable'));
    const grid = $('#h-plans .grid'); if (grid) grid.innerHTML = `<div class="empty" style="grid-column:1/-1">${failChip('plans')}</div>`;
  });
  // 3. providers (marquee + tiles)
  provP.then(({ providers }) => {
    if (!providers.length) { $('#h-prov-sec')?.remove(); return; }
    $('#h-marquee') && ($('#h-marquee').innerHTML = `<div class="marquee" aria-label="Providers"><div class="track">${[0, 1].map(() => providers.map((p, i) => `<a class="c-${['residential', 'datacenter', 'mobile', 'isp', 'socks5', 'vpn', 'other'][i % 7]}" href="#/browse?provider=${encodeURIComponent(p.provider)}"${i >= 0 && !reduceMotion ? '' : ''}><em>${esc(Art.initials(p.provider))}</em>${esc(p.provider)}</a>`).join('')).join('')}</div></div>`);
    const tiles = $('#h-prov'); if (!tiles) return;
    tiles.innerHTML = providers.slice(0, 12).map((p) => `<a class="brand tilt" data-tilt="10" href="#/browse?provider=${encodeURIComponent(p.provider)}">${Art.cover(p.provider, 'other')}
      <div class="bt"><b>${esc(p.provider)}</b><span>${plansWord(Number(p.listings))} · from ${inr(p.from_paise)}</span></div></a>`).join('');
    initTilt(tiles);
  }).catch(() => { const t = $('#h-prov'); if (t) t.innerHTML = `<div class="empty" style="grid-column:1/-1">${failChip('providers')}</div>`; });
  if (SE) { /* seller section intentionally omitted from the redesigned homepage */ }
}
const GLOBE_FALLBACK = `<svg class="globe-fallback" viewBox="0 0 200 200" aria-hidden="true">
  <circle cx="100" cy="100" r="78" fill="#1d2a73" stroke="#fffdf8" stroke-opacity=".35"/>
  ${[-56, -28, 0, 28, 56].map((y) => `<ellipse cx="100" cy="${100 + y}" rx="${Math.sqrt(78 * 78 - y * y).toFixed(1)}" ry="${(Math.sqrt(78 * 78 - y * y) * 0.18).toFixed(1)}" fill="none" stroke="#fffdf8" stroke-opacity=".22"/>`).join('')}
  ${[0, 26, 50, 68].map((rx) => `<ellipse cx="100" cy="100" rx="${rx}" ry="78" fill="none" stroke="#fffdf8" stroke-opacity=".22"/>`).join('')}
  <path d="M58 92 Q100 40 146 84" fill="none" stroke="#ffc21e" stroke-width="2"/><path d="M70 130 Q110 96 150 120" fill="none" stroke="#17b9c6" stroke-width="2"/>
  ${[[58, 92], [146, 84], [70, 130], [150, 120], [104, 70]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.6" fill="#ffc21e" stroke="#141414"/>`).join('')}
</svg>`;
function emptyStore() {
  const admin = state.user && state.user.isAdmin;
  return `<div class="empty"><h3>${admin ? 'Your store has no products yet' : 'New plans are on the way'}</h3>
    <p style="margin:0 auto 18px;max-width:520px">${admin ? 'Add your first product, load the starter catalog, or sync your supplier. Products appear here as soon as they are active.' : 'We are stocking the shelves. Check back shortly.'}</p>
    ${admin ? '<div class="acts" style="justify-content:center"><a class="btn" href="#/admin" data-act="goproducts">Open Admin → Products</a></div>' : ''}</div>`;
}
function initParallax() {
  const stage = $('#stage'); if (!stage || reduceMotion || matchMedia('(hover: none)').matches) return;
  const floats = $$('.float', stage);
  const hero = stage.closest('.hero');
  hero.addEventListener('pointermove', (e) => {
    const r = hero.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    floats.forEach((f) => { const d = Number(f.dataset.depth || 20);
      f.style.setProperty('--px', (x * d).toFixed(1) + 'px'); f.style.setProperty('--py', (y * d).toFixed(1) + 'px');
      f.style.setProperty('--ry', (x * 18).toFixed(1) + 'deg'); f.style.setProperty('--rx', (-y * 14).toFixed(1) + 'deg'); });
  });
  hero.addEventListener('pointerleave', () => floats.forEach((f) => ['--px', '--py', '--rx', '--ry'].forEach((k) => f.style.removeProperty(k))));
}

const SORTS = { popular: 'Most popular', newest: 'Newest', price_asc: 'Price: low to high', price_desc: 'Price: high to low', rating: 'Top rated' };
function parseHash() {
  const [path, qs] = (location.hash || '#/').slice(1).split('?');
  return { path, q: new URLSearchParams(qs || '') };
}
async function viewBrowse() {
  const { q } = parseHash();
  const f = { cat: q.get('cat') || '', provider: q.get('provider') || '', q: q.get('q') || '', sort: q.get('sort') || 'popular', instock: q.get('instock') === '1' };
  const cats = Object.entries(state.config.categories);
  let provs = []; try { provs = (await api('/api/providers')).providers; } catch { /* optional */ }
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Browse</div><h1>Browse plans</h1>
  <div class="browse">
    <aside class="filters" aria-label="Filters">
      <div class="grp"><span class="label">Category</span>
        <button class="opt" data-cat="">All categories</button>${cats.map(([k, v]) => `<button class="opt" data-cat="${k}">${esc(v)}</button>`).join('')}</div>
      ${provs.length ? `<div class="grp"><span class="label">Provider</span><button class="opt" data-prov="">All providers</button>${provs.slice(0, 14).map((p) => `<button class="opt" data-prov="${esc(p.provider)}"><span>${esc(p.provider)}</span><span class="mono" style="font-size:11px;color:var(--mute)">${p.listings}</span></button>`).join('')}</div>` : ''}
      <div class="grp"><span class="label">Availability</span><button class="opt" id="instock">In stock only</button></div>
    </aside>
    <div>
      <div class="bar"><form class="search" id="bsearch" role="search"><input name="q" placeholder="Search listings" value="${esc(f.q)}" aria-label="Search listings" autocomplete="off"><button class="btn">Search</button></form>
        <select id="sort" style="width:auto;min-width:180px" aria-label="Sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === f.sort ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="count" id="count" aria-live="polite">${skel('14ch')}</div><div id="bnote"></div><div class="grid" id="results"></div>
      <div style="text-align:center;margin-top:24px"><button class="btn ghost" id="more" hidden>Load more</button></div>
    </div>
  </div></div>`;
  const paint = () => {
    $$('.opt[data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === f.cat));
    $$('.opt[data-prov]').forEach((b) => b.classList.toggle('on', b.dataset.prov === f.provider));
    $('#instock').classList.toggle('on', f.instock);
  };
  let seq = 0, shown = 0;
  async function load(append = false) {
    paint();
    const p = new URLSearchParams(); if (f.cat) p.set('cat', f.cat); if (f.provider) p.set('provider', f.provider); if (f.q) p.set('q', f.q); if (f.sort !== 'popular') p.set('sort', f.sort); if (f.instock) p.set('instock', '1');
    history.replaceState(null, '', '#/browse' + (p.toString() ? '?' + p : ''));
    const mine = ++seq;
    if (!append) { shown = 0; $('#count').innerHTML = skel('14ch'); $('#bnote').innerHTML = ''; $('#results').innerHTML = '<div class="skel"></div>'.repeat(4); $('#more').hidden = true; }
    try {
      const a = new URLSearchParams(p); a.set('sort', f.sort); a.set('offset', shown);
      const res = await api('/api/listings?' + a); const { listings, more } = res;
      if (mine !== seq) return;
      shown += listings.length;
      const t = res.totals;
      // Totals ignore the "In stock only" toggle, so they always match the homepage category counts.
      $('#count').innerHTML = t.plans === 0 ? 'No plans match' : `<b>${plansWord(t.plans)}</b> · ${t.available ? `${num(t.available)} in stock` : 'all sold out'}${f.instock ? ` · showing ${num(shown)}${more ? '+' : ''} in stock` : ''}`;
      if (!append) $('#bnote').innerHTML = t.plans > 0 && t.available === 0 ? `<div class="callout" style="margin:0 0 16px">Every plan here is sold out right now. You can still open them to compare details and prices. Buying is turned off until stock returns.</div>` : '';
      const html = listings.map(listingCard).join('');
      if (append) $('#results').insertAdjacentHTML('beforeend', html);
      else $('#results').innerHTML = html || `<div class="empty" style="grid-column:1/-1">${f.instock && t.plans ? 'None of these plans are in stock right now. Turn off "In stock only" to compare them anyway.' : 'No plans match. Try another category, provider or search.'}</div>`;
      $('#more').hidden = !more;
      initTilt($('#results'));
    } catch (e) {
      if (mine !== seq) return;
      $('#count').innerHTML = '<span class="failchip">Could not load plans</span>';
      $('#results').innerHTML = `<div class="empty" style="grid-column:1/-1"><p>${esc(e.message)}</p><button class="btn ghost" id="bretry">Try again</button></div>`;
      $('#bretry').addEventListener('click', () => load());
    }
  }
  $$('.opt[data-cat]').forEach((b) => b.addEventListener('click', () => { f.cat = b.dataset.cat; load(); }));
  $$('.opt[data-prov]').forEach((b) => b.addEventListener('click', () => { f.provider = b.dataset.prov; load(); }));
  $('#instock').addEventListener('click', () => { f.instock = !f.instock; load(); });
  $('#sort').addEventListener('change', (e) => { f.sort = e.target.value; load(); });
  $('#bsearch').addEventListener('submit', (e) => { e.preventDefault(); f.q = new FormData(e.target).get('q').trim(); load(); });
  $('#more').addEventListener('click', () => load(true));
  load();
}

async function viewListing(id) {
  const { listing: l, reviews, seller } = await api('/api/listings/' + id);
  const u = state.user, out = l.stock <= 0, own = u && u.id === l.seller_id, active = l.status === 'active';
  const max = Math.max(1, Math.min(50, l.stock));
  const options = l.official ? `<details class="opts"><summary>Plan options</summary>
      <p class="note">Only needed if this plan asks for them. Leave empty otherwise.</p>
      <label>Country code (2 to 3 letters)</label><input id="o-code" maxlength="3" placeholder="e.g. US" autocomplete="off">
      <div class="two"><div><label>Country ID</label><input id="o-cid" type="number" min="1" placeholder="IPv4 country"></div><div><label>IPv4 type</label><input id="o-type" maxlength="20" placeholder="type"></div></div>
      <div class="two"><div><label>Traffic (GB)</label><input id="o-gb" type="number" min="0" step="any" placeholder="optional"></div><div><label>Proxy ID</label><input id="o-pid" type="number" min="1" placeholder="elusive"></div></div></details>` : '';
  const SE = state.config.sellersEnabled, days = state.config.disputeDays;
  const sellerName = SE ? seller.shop_name : state.config.siteName;
  const delivery = l.official ? COPY.deliveryLive : COPY.deliveryOwn;
  const buyable = active && !out && !own;
  const walletNote = () => {
    if (!u) return `<div class="note">Log in to buy. ${esc(delivery)}</div>`;
    return `<div class="note" id="walletnote"></div>`;
  };
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / <a href="#/browse?cat=${l.category}">${esc(catName(l.category))}</a> / ${esc(l.title)}</div>
  <div class="detail c-${esc(l.category)}"><div>
    <div class="hero-art">${pic(l)}</div>
    <span class="cat" style="margin-top:22px">${icon(l.category)}${esc(catName(l.category))}${l.provider ? ' · ' + esc(l.provider) : ''}</span>
    <h1>${esc(l.title)} ${official(l)}</h1>
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">${rating(l.rating, l.reviews)}${l.sold ? `<span class="mono" style="font-size:12px;color:var(--mute)">${num(l.sold)} sold</span>` : ''}${stockLabel(l.stock)}</div>
    <p class="desc" style="margin-top:20px">${esc(l.description) || 'No description provided.'}</p>
    <div class="facts"><div><span class="label">Price per key</span><b>${inr(l.price_paise)}</b></div>
      <div><span class="label">Availability</span><b>${!active ? 'Unavailable' : out ? 'Sold out' : `${num(l.stock)} in stock`}</b></div>
      <div><span class="label">If a key fails</span><b>Report within ${days} days</b></div></div>
    <div class="dlv">
      <div><span class="label">Seller</span><b>${SE ? `<a class="link" href="#/s/${seller.id}">${esc(sellerName)}</a>` : esc(sellerName)}</b><p>${SE ? esc(seller.bio || 'Approved seller.') : 'We stock, sell and support this plan ourselves.'}</p></div>
      <div><span class="label">Delivery method</span><b>${l.official ? 'Live from our supplier' : 'From our stock'}</b><p>${buyable ? '' : 'When back in stock: '}${esc(delivery)}</p></div>
      <div><span class="label">If a key does not work</span><b>Report a problem</b><p>${esc(COPY.report(days))}</p></div>
    </div>
    <div class="info2">
      <div class="infobox"><span class="label">What you get</span><ul class="ticks">${(FEATURES[l.category] || FEATURES.other).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
        <p class="note" style="margin:10px 0 0">Typical for ${esc(catName(l.category))} plans. The description above lists this plan's exact limits.</p></div>
      <div class="infobox"><span class="label">${buyable ? 'How to use your key' : 'Buying this plan'}</span>${buyable ? `<ol class="howto"><li>Check the total for your quantity on the right.</li>
        <li>Buy with your wallet. ${l.official ? 'We buy it from our supplier right away.' : 'The key is reserved from our stock.'}</li>
        <li>Copy the key from <b>Orders</b> and redeem it in ${l.provider ? esc(l.provider) + "'s" : "the provider's"} app or dashboard.</li>
        <li>Not working? Press <b>Report a problem</b> on the order within ${days} days.</li></ol>`
        : `<p style="margin:14px 0 0">${!active ? 'This plan is not for sale right now.' : own ? 'This is your own listing.' : esc(COPY.soldOut)}</p><p class="note">Compare it with <a class="link" href="#/browse?cat=${l.category}&instock=1">${esc(catName(l.category))} plans in stock</a>.</p>`}</div>
    </div>
    <h2 style="font-size:30px">Reviews</h2>
    <div class="reviews">${reviews.length ? reviews.map((r) => `<div class="review">${stars(r.rating)}<span class="who">${esc(r.name)} · ${esc(ago(r.created_at))}</span>${r.body ? `<p>${esc(r.body)}</p>` : ''}</div>`).join('') : '<div class="empty" style="margin-top:14px">No reviews yet.</div>'}</div>
  </div>
  <aside class="buybox">
    <div class="keycard-wrap"><div class="keycard tilt" data-tilt="16">
      <div class="row"><span class="label">${esc(l.provider || catName(l.category))} key</span>${icon(l.category)}</div>
      <div class="row"><span class="code">XXXX-XXXXX-XXXXX</span></div></div></div>
    <div class="sum"><span class="label">${buyable ? 'Total' : 'Price per key'}</span><b id="total">${inr(l.price_paise)}</b></div>
    ${buyable ? `<div><span class="label">Quantity · ${num(l.stock)} in stock</span><div class="qty" style="margin-top:8px"><button data-act="qty" data-d="-1" aria-label="Less">&minus;</button><input id="qty" type="number" min="1" max="${max}" value="1" aria-label="Quantity"><button data-act="qty" data-d="1" aria-label="More">+</button></div></div>
      ${options}
      <button class="btn lg block" data-act="purchase" data-id="${l.id}" data-price="${l.price_paise}" data-max="${max}" data-official="${l.official ? 1 : 0}">Buy with wallet</button>
      ${walletNote()}`
      : `<div class="soldout" role="status">${!active ? 'This plan is unavailable.' : own ? 'You cannot buy your own listing.' : esc(COPY.soldOut)}</div>
      <button class="btn lg block" disabled aria-disabled="true">${own ? 'This is your listing' : !active ? 'Unavailable' : 'Sold out'}</button>
      <a class="btn ghost block" href="#/browse?cat=${l.category}&instock=1">See ${esc(catName(l.category))} plans in stock</a>`}
    <div class="note">${buyable ? esc(l.official ? 'Live plan. Price and stock are checked again when you pay.' : 'The price shown is the total you pay. No extra fees.') : 'No payment is taken for sold-out plans.'}</div>
  </aside></div></div>`;
  updateTotal();
  $('#qty')?.addEventListener('input', updateTotal);
  if (l.provider) {
    try {
      const rel = (await api('/api/listings?provider=' + encodeURIComponent(l.provider))).listings.filter((x) => x.id !== l.id).slice(0, 4);
      if (rel.length) $('#app .page').insertAdjacentHTML('beforeend', `<section style="margin-top:70px"><div class="s-head"><div><span class="label">More from ${esc(l.provider)}</span><h2>Other ${esc(l.provider)} plans</h2></div>
        <a class="btn ghost" href="#/browse?provider=${encodeURIComponent(l.provider)}">See all</a></div><div class="grid">${rel.map(listingCard).join('')}</div></section>`);
    } catch { /* optional */ }
  }
}
function updateTotal() {
  const b = $('[data-act="purchase"]'); if (!b) return;
  const q = Math.max(1, Math.min(Number(b.dataset.max), Number($('#qty').value) || 1));
  const total = q * Number(b.dataset.price);
  $('#total').textContent = inr(total);
  const n = $('#walletnote'); if (!n || !state.user) return;
  const bal = state.user.balance;
  n.innerHTML = bal >= total ? `Your wallet balance <b class="mono">${inr(bal)}</b> covers this.`
    : `Your wallet balance is <b class="mono">${inr(bal)}</b>. Add <b class="mono">${inr(total - bal)}</b> to buy. <a class="link" href="#/wallet">Add funds</a>`;
}
function readOptions() {
  const o = {}, v = (id) => ($('#' + id)?.value || '').trim();
  if (v('o-code')) o.code = v('o-code');
  if (v('o-cid') || v('o-type')) { o.ipv4 = { countryId: v('o-cid'), type: v('o-type') }; if (v('o-gb')) o.ipv4.trafficGb = v('o-gb'); }
  if (v('o-pid')) o.elusive = { proxyId: v('o-pid') };
  return o;
}

async function viewSeller(id) {
  if (!state.config.sellersEnabled) { location.replace('#/browse'); return; }
  const [{ seller: s }, { listings }] = await Promise.all([api('/api/sellers/' + id), api('/api/listings?seller=' + encodeURIComponent(id))]);
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Sellers / ${esc(s.shop_name)}</div>
  <div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap"><div class="avatar" style="width:72px;height:72px;font-size:30px;border-radius:18px">${initial(s.shop_name)}</div>
    <div><h1>${esc(s.shop_name)}</h1><p class="sub" style="max-width:620px">${esc(s.bio)}</p></div></div>
  <div class="kpis"><div class="kpi"><span class="label">Keys sold</span><b>${num(s.sold)}</b></div><div class="kpi"><span class="label">Rating</span><b>${s.rating ? s.rating.toFixed(1) + ' / 5' : 'New'}</b></div>
    <div class="kpi"><span class="label">Reviews</span><b>${num(s.reviews)}</b></div><div class="kpi"><span class="label">Member since</span><b style="font-size:20px;margin-top:14px">${esc(new Date(s.created_at).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }))}</b></div></div>
  <div class="count">${listings.length} active listings</div>
  <div class="grid">${listings.map(listingCard).join('') || '<div class="empty" style="grid-column:1/-1">No active listings.</div>'}</div></div>`;
}

async function viewWallet() {
  if (!state.user) return gate('Log in to use your wallet.');
  await refreshUser();
  const { deposits } = await api('/api/wallet');
  const c = state.config;
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Wallet</div><h1>Wallet</h1>
  <div class="walletbig"><div><span class="label">Available balance</span><b>${inr(state.user.balance)}</b></div>
    ${c.demoMode ? '<button class="btn" data-act="demofunds">Add demo funds (₹5,000)</button>' : ''}</div>
  <div class="split"><form id="depform" style="border:1px solid var(--line);border-radius:14px;padding:24px;background:var(--panel)">
    <h3 style="font-size:20px">Add funds</h3><div class="callout">${esc(c.paymentInstructions)}</div>
    <label>Amount (₹)</label><input name="amount" type="number" min="${c.minDeposit / 100}" max="50000" step="1" required placeholder="1000">
    <label>Transaction ID / UTR</label><input name="utr" required maxlength="60" placeholder="e.g. 4083xxxxxxxx" autocomplete="off">
    <div class="err" id="err"></div><button class="btn block" style="margin-top:6px">Submit for approval</button>
    <p class="note" style="margin:12px 0 0">Minimum ${inr(c.minDeposit)}. Credited after an admin confirms the transfer.</p></form>
  <div><h3 style="font-size:20px;margin-bottom:14px">Deposit history</h3>${deposits.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>Amount</th><th>UTR</th><th>Status</th></tr></thead><tbody>
    ${deposits.map((d) => `<tr><td>${esc(ago(d.created_at))}</td><td>${inr(d.amount_paise)}</td><td class="mono">${esc(d.utr)}</td><td>${statusTag(d.status)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No deposits yet.</div>'}</div></div></div>`;
}

function itemRow(it) {
  return `<div class="key"><div class="kc"><span>${esc(it.code || '(see details)')}</span>${it.extra ? `<details class="xt"><summary>Details</summary><pre>${esc(prettyExtra(it.extra))}</pre></details>` : ''}${it.endDate ? `<span class="note">Valid until ${esc(new Date(it.endDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))}</span>` : ''}</div>
    <button data-act="copy" data-v="${esc(it.code + (it.extra ? '\n' + prettyExtra(it.extra) : ''))}">Copy</button></div>`;
}
function prettyExtra(s) { try { const j = JSON.parse(s); return typeof j === 'object' ? Object.entries(j).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n') : String(j); } catch { return s; } }
async function viewOrders() {
  if (!state.user) return gate('Log in to see your orders.');
  const { orders } = await api('/api/orders');
  window.__orders = orders;
  const pending = orders.some((o) => ['processing', 'review'].includes(o.status));
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Orders</div><h1>My orders</h1><p class="sub">Your keys are listed under each order. Copy them into the provider's dashboard to activate.</p>
  <div style="margin-top:28px">${orders.length ? orders.map((o) => `<div class="order"><div class="h"><div><span class="label">Order #${o.id} · ${esc(ago(o.created_at))}</span>
    <h3 style="margin-top:8px"><a href="#/l/${o.listing_id}">${esc(o.listing)}</a> ${statusTag(o.status)}</h3><div class="note" style="margin-top:4px">${state.config.sellersEnabled ? esc(o.seller) + ' · ' : ''}${o.provider ? esc(o.provider) + ' · ' : ''}${o.qty} × ${esc(catName(o.category))} · ${inr(o.total_paise)}</div></div>
    <div class="acts">${o.status === 'completed' ? `${o.my_rating ? `<span class="rate">${stars(o.my_rating)} your rating</span>` : `<button class="btn ghost sm" data-act="review" data-id="${o.id}" data-title="${esc(o.listing)}">Leave a review</button>`}
      ${o.dispute ? `<span class="st ${o.dispute === 'open' ? 'warn' : o.dispute === 'refunded' ? 'ok' : 'bad'}">Report: ${esc(o.dispute)}</span>` : `<button class="btn ghost sm" data-act="dispute" data-id="${o.id}" data-title="${esc(o.listing)}">Report a problem</button>`}` : ''}</div></div>
    ${['processing', 'review'].includes(o.status) ? '<div class="callout">This order is being confirmed with the supplier. The key will appear here shortly, or the full amount returns to your wallet automatically.</div>' : ''}
    ${o.status === 'failed' ? '<div class="callout">The supplier could not deliver this order. The full amount was returned to your wallet.</div>' : ''}
    ${o.status === 'refunded' ? '<div class="callout">This order was refunded to your wallet.</div>' : ''}
    <div class="keys">${o.items.map(itemRow).join('')}</div>
    ${o.items.length ? `<div class="acts" style="margin-top:12px"><button class="link mono" style="font-size:12px" data-act="download" data-id="${o.id}">Download .txt</button>${o.items.length > 1 ? `<button class="link mono" style="font-size:12px" data-act="copy" data-v="${esc(o.items.map((k) => k.code).join('\n'))}">Copy all ${o.items.length}</button>` : ''}</div>` : ''}</div>`).join('')
    : '<div class="empty">No orders yet. <a class="link" href="#/browse">Browse keys</a></div>'}</div></div>`;
  if (pending) setTimeout(() => { if (location.hash === '#/orders') viewOrders(); }, 6000);
}

function viewAccount() {
  if (!state.user) return gate('Log in to manage your account.');
  const u = state.user;
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Account</div><h1>Account</h1>
  <div class="kpis"><div class="kpi"><span class="label">Name</span><b style="font-size:20px;margin-top:14px">${esc(u.name)}</b></div><div class="kpi"><span class="label">Email</span><b style="font-size:18px;margin-top:15px">${esc(u.email)}</b></div>
    <div class="kpi"><span class="label">Wallet</span><b>${inr(u.balance)}</b></div></div>
  <div class="split"><form id="pwform" style="border:1px solid var(--line);border-radius:14px;padding:24px;background:var(--panel)"><h3 style="font-size:20px">Change password</h3>
    <label>Current password</label><input name="current" type="password" autocomplete="current-password" required>
    <label>New password (8+ characters)</label><input name="next" type="password" autocomplete="new-password" minlength="8" required>
    <div class="err" id="err"></div><button class="btn block" style="margin-top:6px">Update password</button><p class="note" style="margin:12px 0 0">You will be signed out on other devices.</p></form>
    <div><h3 style="font-size:20px;margin-bottom:14px">Shortcuts</h3><div class="acts" style="flex-wrap:wrap"><a class="btn ghost" href="#/orders">My orders</a><a class="btn ghost" href="#/wallet">Wallet</a>${state.config.sellersEnabled ? `<a class="btn ghost" href="#/sell">${u.sellerStatus === 'approved' ? 'Seller dashboard' : 'Become a seller'}</a>` : ''}${u.isAdmin ? '<a class="btn ghost" href="#/admin">Admin</a>' : ''}</div>
    <div style="margin-top:26px"><button class="btn danger" data-act="logout">Log out</button></div></div></div></div>`;
}

let sellTab = 'listings';
async function viewSell() {
  if (!state.config.sellersEnabled) { location.replace('#/browse'); return; }
  const u = state.user;
  if (!u) {
    $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Sell</div><h1>Sell your proxy keys</h1><p class="sub" style="max-width:560px">Open a shop, list your plans, upload keys and get paid per sale. ${state.config.commissionPct}% fee, no monthly charge.</p>
    <div class="row" style="max-width:340px"><button class="btn lg" data-act="signup">Create account</button><button class="btn ghost lg" data-act="login">Log in</button></div></div>`;
    return;
  }
  await refreshUser();
  const me = state.user;
  if (me.sellerStatus === 'none' || me.sellerStatus === 'rejected') {
    $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Sell</div><h1>Open your shop</h1>
    <p class="sub" style="max-width:560px">${me.sellerStatus === 'rejected' ? 'Your last application was not approved. You can apply again with more detail.' : 'Tell buyers who you are. An admin reviews every application before you can list.'}</p>
    <form id="applyform" style="max-width:480px;margin-top:20px"><label>Shop name</label><input name="shopName" required maxlength="40" placeholder="e.g. Nimbus Proxies">
    <label>About your shop</label><textarea name="bio" maxlength="300" style="font-family:var(--sans);min-height:100px" placeholder="What you sell, where your IPs come from, your replacement policy"></textarea>
    <div class="err" id="err"></div><button class="btn lg" style="margin-top:8px">Submit application</button></form></div>`;
    return;
  }
  if (me.sellerStatus === 'pending') {
    $('#app').innerHTML = `<div class="wrap page"><h1>Application under review</h1><p class="sub" style="max-width:560px">Thanks, ${esc(me.shopName)} is in the queue. You will be able to create listings as soon as an admin approves it.</p></div>`;
    return;
  }
  const [{ listings }, sales] = await Promise.all([api('/api/seller/listings'), api('/api/seller/sales')]);
  const body = {
    listings: () => listings.length ? `<div class="tw"><table><thead><tr><th>Listing</th><th>Price</th><th>Stock</th><th>Sold</th><th>Status</th><th></th></tr></thead><tbody>
      ${listings.map((l) => `<tr><td class="wrapc"><a href="#/l/${l.id}"><b>${esc(l.title)}</b></a><div class="note">${esc(catName(l.category))}${l.provider ? ' · ' + esc(l.provider) : ''}</div></td><td>${inr(l.price_paise)}</td><td class="mono">${l.stock}</td><td class="mono">${l.sold}</td><td>${statusTag(l.status)}</td>
      <td><div class="acts"><button class="btn sm" data-act="addkeys" data-id="${l.id}" data-title="${esc(l.title)}">Add keys</button><button class="btn ghost sm" data-act="editprice" data-id="${l.id}" data-price="${l.price_paise / 100}">Price</button>
      <button class="btn ghost sm" data-act="pause" data-id="${l.id}" data-to="${l.status === 'active' ? 'paused' : 'active'}">${l.status === 'active' ? 'Pause' : 'Resume'}</button></div></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No listings yet. Create your first one.</div>',
    sales: () => sales.sales.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>Listing</th><th>Buyer</th><th>Qty</th><th>Sale</th><th>You earn</th><th>Status</th></tr></thead><tbody>
      ${sales.sales.map((s) => `<tr><td>${esc(ago(s.created_at))}</td><td class="wrapc">${esc(s.listing)}</td><td>${esc(s.buyer)}</td><td class="mono">${s.qty}</td><td>${inr(s.total_paise)}</td><td>${inr(s.total_paise - s.fee_paise)}</td><td>${statusTag(s.status)}${s.dispute ? ` <span class="st warn">report: ${esc(s.dispute)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No sales yet.</div>',
    payouts: () => `<div class="split"><form id="wdform" style="border:1px solid var(--line);border-radius:14px;padding:24px;background:var(--panel)"><h3 style="font-size:20px">Request payout</h3>
      <label>Amount (₹)</label><input name="amount" type="number" min="${state.config.minWithdraw / 100}" step="1" required placeholder="${Math.floor(me.sellerBalance / 100)}">
      <label>UPI ID or bank details</label><input name="payout" required maxlength="120" placeholder="name@upi"><div class="err" id="err"></div>
      <button class="btn block" style="margin-top:6px">Request payout</button><p class="note" style="margin:12px 0 0">Minimum ${inr(state.config.minWithdraw)}. Processed by an admin.</p></form>
      <div>${sales.withdrawals.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>Amount</th><th>To</th><th>Status</th></tr></thead><tbody>${sales.withdrawals.map((w) => `<tr><td>${esc(ago(w.created_at))}</td><td>${inr(w.amount_paise)}</td><td class="mono">${esc(w.payout)}</td><td>${statusTag(w.status)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No payouts yet.</div>'}</div></div>`,
  };
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Seller dashboard</div>
  <div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-end"><div><h1>${esc(me.shopName)}</h1><p class="sub">Seller dashboard · <a class="link" href="#/s/${me.id}">View public shop</a></p></div><button class="btn" data-act="newlisting">+ New listing</button></div>
  <div class="kpis"><div class="kpi"><span class="label">Available balance</span><b>${inr(me.sellerBalance)}</b></div><div class="kpi"><span class="label">Total earned</span><b>${inr(sales.earned)}</b></div>
    <div class="kpi"><span class="label">Keys sold</span><b>${num(sales.units)}</b></div><div class="kpi"><span class="label">Keys in stock</span><b>${num(listings.reduce((a, l) => a + l.stock, 0))}</b></div></div>
  <div class="tabs">${['listings', 'sales', 'payouts'].map((t) => `<button class="${t === sellTab ? 'on' : ''}" data-act="selltab" data-t="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>${body[sellTab]()}</div>`;
}

let adminTab = 'overview';
let supplierInfo = null;
async function viewAdmin() {
  if (!state.user || !state.user.isAdmin) return gate('Admins only.');
  const d = await api('/api/admin/overview');
  const badge = (n) => (n ? `<span class="dot">${n}</span>` : '');
  const SE = state.config.sellersEnabled;
  const tabs = [['overview', 'Overview', 0], ['products', 'Products', 0], ['orders', 'Orders', d.stuckOrders], ['disputes', 'Disputes', d.openDisputes], ['deposits', 'Deposits', d.pendingDeposits],
    ...(SE ? [['withdrawals', 'Payouts', d.pendingWithdrawals], ['sellers', 'Sellers', d.pendingSellers], ['listings', 'Listings', 0]] : []), ['supplier', 'Supplier', 0]];
  if (!tabs.some((t) => t[0] === adminTab)) adminTab = 'overview';
  let prods = [];
  if (adminTab === 'products') prods = (await api('/api/admin/products')).products;
  const act = (b) => `<div class="acts">${b}</div>`;
  if (adminTab === 'supplier' && !supplierInfo) { try { supplierInfo = await api('/api/admin/supplier'); } catch (e) { supplierInfo = { error: e.message }; } }
  const body = {
    overview: () => `<div class="kpis"><div class="kpi"><span class="label">Total revenue</span><b>${inr(d.gmv_paise)}</b></div><div class="kpi"><span class="label">Last 30 days</span><b>${inr(d.revenue30_paise)}</b></div>
      <div class="kpi"><span class="label">Supplier margin</span><b>${inr(d.margin_paise)}</b></div><div class="kpi"><span class="label">Orders</span><b>${num(d.orderCount)}</b></div><div class="kpi"><span class="label">Keys in stock</span><b>${num(d.stock)}</b></div><div class="kpi"><span class="label">Customers</span><b>${num(d.users)}</b></div>${SE ? `<div class="kpi"><span class="label">Seller fees</span><b>${inr(d.fees_paise)}</b></div>` : ''}</div>
      <p class="note">Needs attention: ${d.stuckOrders} supplier orders, ${d.openDisputes} problem reports, ${d.pendingDeposits} deposits${SE ? `, ${d.pendingWithdrawals} payouts, ${d.pendingSellers} seller applications` : ''}.</p>
      <div class="acts" style="margin-top:18px"><button class="btn" data-act="newproduct">+ New product</button><button class="btn ghost" data-act="admtab" data-t="products">Manage products</button><button class="btn ghost" data-act="admtab" data-t="supplier">Supplier sync</button></div>`,
    products: () => `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px"><p class="note" style="margin:0">Your own products use keys you upload. <b>Live</b> products come from the supplier sync and are fulfilled automatically.</p><div class="acts"><button class="btn ghost" data-act="starter">Load starter catalog</button><button class="btn" data-act="newproduct">+ New product</button></div></div>
      ${prods.some((l) => !l.official && l.stock === 0 && l.status === 'active') ? '<div class="callout" style="margin:0 0 16px">Some active products have <b>0 keys</b>, so customers see them as out of stock. Use <b>Add keys</b> to start selling them.</div>' : ''}
      ${prods.length ? `<div class="tw"><table><thead><tr><th></th><th>Product</th><th>Type</th><th>Price</th><th>Stock</th><th>Sold</th><th>Status</th><th></th></tr></thead><tbody>${prods.map((l) => `<tr><td><div class="thumb">${pic(l)}</div></td><td class="wrapc"><a href="#/l/${l.id}"><b>${esc(l.title)}</b></a><div class="note">${esc(catName(l.category))}${l.provider ? ' · ' + esc(l.provider) : ''}</div></td>
        <td>${l.official ? '<span class="badge">Live</span>' : '<span class="st">Own keys</span>'}</td><td>${inr(l.price_paise)}</td><td class="mono">${l.stock}</td><td class="mono">${l.sold}</td><td>${statusTag(l.status)}</td>
        <td>${act(`${l.official ? '' : `<button class="btn sm" data-act="addkeys" data-id="${l.id}" data-title="${esc(l.title)}">Add keys</button>`}${l.official ? '' : `<button class="btn ghost sm" data-act="editprice" data-id="${l.id}" data-price="${l.price_paise / 100}">Price</button>`}<button class="btn ghost sm" data-act="image" data-id="${l.id}" data-title="${esc(l.title)}" data-has="${Number(l.image_v) ? 1 : 0}">Image</button><button class="btn ghost sm" data-act="pause" data-id="${l.id}" data-to="${l.status === 'active' ? 'paused' : 'active'}">${l.status === 'active' ? 'Pause' : 'Resume'}</button><button class="btn danger sm" data-act="adm" data-u="listings/${l.id}" data-b='{"status":"removed"}'>Remove</button>`)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><h3>No products yet</h3><p>Create one, load the starter catalog, or sync the supplier.</p><div class="acts" style="justify-content:center"><button class="btn ghost" data-act="starter">Load starter catalog</button><button class="btn" data-act="newproduct">+ New product</button></div></div>'}`,
    orders: () => d.orders.length ? `<div class="tw"><table><thead><tr><th>#</th><th>Date</th><th>Buyer</th><th>Listing</th><th>Qty</th><th>Paid</th><th>Cost</th><th>Status</th><th></th></tr></thead><tbody>${d.orders.map((o) => `<tr><td>${o.id}</td><td>${esc(ago(o.created_at))}</td><td>${esc(o.email)}</td><td class="wrapc">${esc(o.title)}</td><td class="mono">${o.qty}</td><td>${inr(o.total_paise)}</td><td>${o.cost_paise ? inr(o.cost_paise) : '-'}</td>
      <td>${statusTag(o.status)}${o.note ? `<div class="note mono">${esc(o.note.split('|')[0])}</div>` : ''}</td>
      <td>${['processing', 'review'].includes(o.status) ? act(`<button class="btn sm" data-act="adm" data-u="orders/${o.ref}/retry">Retry</button><button class="btn danger sm" data-act="adm" data-u="orders/${o.ref}/refund">Refund</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No orders.</div>',
    disputes: () => d.disputes.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>Buyer</th><th>Order</th><th>Seller</th><th>Problem</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>${d.disputes.map((x) => `<tr><td>${esc(ago(x.created_at))}</td><td>${esc(x.email)}</td><td class="wrapc">#${x.order_id} ${esc(x.title)}</td><td>${esc(x.shop_name)}</td><td class="wrapc">${esc(x.reason)}</td><td>${inr(x.total_paise)}</td><td>${statusTag(x.status)}</td>
      <td>${x.status === 'open' ? act(`<button class="btn sm" data-act="adm" data-u="disputes/${x.id}/refund">Refund buyer</button><button class="btn danger sm" data-act="adm" data-u="disputes/${x.id}/reject">Reject</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No disputes.</div>',
    deposits: () => d.deposits.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>User</th><th>Amount</th><th>UTR</th><th>Status</th><th></th></tr></thead><tbody>${d.deposits.map((x) => `<tr><td>${esc(ago(x.created_at))}</td><td>${esc(x.email)}</td><td>${inr(x.amount_paise)}</td><td class="mono">${esc(x.utr)}</td><td>${statusTag(x.status)}</td>
      <td>${x.status === 'pending' ? act(`<button class="btn sm" data-act="adm" data-u="deposits/${x.id}/approve">Approve</button><button class="btn danger sm" data-act="adm" data-u="deposits/${x.id}/reject">Reject</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No deposits.</div>',
    withdrawals: () => d.withdrawals.length ? `<div class="tw"><table><thead><tr><th>Date</th><th>Seller</th><th>Amount</th><th>Pay to</th><th>Status</th><th></th></tr></thead><tbody>${d.withdrawals.map((x) => `<tr><td>${esc(ago(x.created_at))}</td><td>${esc(x.shop_name || x.email)}</td><td>${inr(x.amount_paise)}</td><td class="mono">${esc(x.payout)}</td><td>${statusTag(x.status)}</td>
      <td>${x.status === 'pending' ? act(`<button class="btn sm" data-act="adm" data-u="withdrawals/${x.id}/paid">Mark paid</button><button class="btn danger sm" data-act="adm" data-u="withdrawals/${x.id}/reject">Reject</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No payout requests.</div>',
    sellers: () => d.sellers.length ? `<div class="tw"><table><thead><tr><th>Shop</th><th>Owner</th><th>About</th><th>Status</th><th></th></tr></thead><tbody>${d.sellers.map((x) => `<tr><td><b>${esc(x.shop_name)}</b></td><td>${esc(x.email)}</td><td class="wrapc">${esc(x.bio)}</td><td>${statusTag(x.seller_status)}</td>
      <td>${act(`${x.seller_status !== 'approved' ? `<button class="btn sm" data-act="adm" data-u="sellers/${x.id}" data-b='{"status":"approved"}'>Approve</button>` : ''}${x.seller_status !== 'rejected' ? `<button class="btn danger sm" data-act="adm" data-u="sellers/${x.id}" data-b='{"status":"rejected"}'>${x.seller_status === 'approved' ? 'Suspend' : 'Reject'}</button>` : ''}`)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No applications.</div>',
    listings: () => `<div class="tw"><table><thead><tr><th>Listing</th><th>Seller</th><th>Price</th><th>Stock</th><th>Status</th><th></th></tr></thead><tbody>${d.listings.map((l) => `<tr><td class="wrapc"><a href="#/l/${l.id}">${esc(l.title)}</a>${l.provider ? `<div class="note">${esc(l.provider)}</div>` : ''}</td><td>${esc(l.seller)}</td><td>${inr(l.price_paise)}</td><td class="mono">${l.stock}</td><td>${statusTag(l.status)}</td>
      <td>${l.status === 'removed' ? act(`<button class="btn ghost sm" data-act="adm" data-u="listings/${l.id}" data-b='{"status":"active"}'>Restore</button>`) : act(`<button class="btn danger sm" data-act="adm" data-u="listings/${l.id}" data-b='{"status":"removed"}'>Remove</button>`)}</td></tr>`).join('')}</tbody></table></div>`,
    supplier: () => { const s = supplierInfo || {}; return `<div class="split"><div style="border:1px solid var(--line);border-radius:14px;padding:24px;background:var(--panel)"><h3 style="font-size:20px">ProxyUniverse supplier</h3>
      ${s.error && !s.baseUrl ? `<div class="callout">${esc(s.error)}</div>` : `<div class="kv" style="flex-direction:column;gap:8px;margin-top:14px">
      <span>Status: <b>${s.configured ? 'configured' : 'not configured'}</b></span>
      ${s.missing && s.missing.length ? `<span>Missing env: <b>${esc(s.missing.join(', '))}</b></span>` : ''}
      <span>API reachable: <b>${s.ping === null ? 'not checked' : s.ping ? 'yes' : 'no'}</b>${s.error ? ' (' + esc(s.error) + ')' : ''}</span>
      <span>Supplier balance: <b>${s.balance == null ? '-' : esc(s.balance)}</b></span>
      <span>Margin: <b>${esc(s.markupPct)}%</b> · rate <b>${esc(s.rate)}</b> INR per supplier unit</span>
      <span>Imported plans: <b>${esc(s.imported ?? 0)}</b></span></div>`}
      <div class="row"><button class="btn" data-act="syncsupplier" ${s.configured ? '' : 'disabled'}>Sync catalog</button><button class="btn ghost" data-act="refreshsupplier">Refresh status</button></div><p class="note" id="syncmsg" style="margin-top:12px"></p></div>
      <div class="callout" style="margin-top:0">Sync imports every supplier plan as an official listing, with price = cost × rate × (1 + margin). Prices and stock are also re-checked live on each purchase. Hide a plan with <b>Listings → Remove</b>.</div></div>`; },
  };
  $('#app').innerHTML = `<div class="wrap page"><div class="crumbs"><a href="#/">Home</a> / Admin</div><h1>Admin</h1>
  <div class="tabs" style="margin-top:22px">${tabs.map(([k, n, c]) => `<button class="${k === adminTab ? 'on' : ''}" data-act="admtab" data-t="${k}">${n}${badge(c)}</button>`).join('')}</div>${body[adminTab]()}</div>`;
}

function gate(msg) {
  $('#app').innerHTML = `<div class="wrap page"><h1>${esc(msg)}</h1><div class="row" style="max-width:300px;margin-top:20px"><button class="btn" data-act="login">Log in</button><button class="btn ghost" data-act="signup">Sign up</button></div></div>`;
}

// ---------- modals ----------
function authModal(mode) {
  const su = mode === 'signup';
  openModal(`<h3>${su ? 'Create your account' : 'Welcome back'}</h3><p class="sub">${su ? 'Buy keys, or open a shop and sell.' : 'Log in to your account.'}</p>
  <form id="authform" data-mode="${mode}">${su ? '<label>Name</label><input name="name" autocomplete="name" required maxlength="80">' : ''}
  <label>Email</label><input name="email" type="email" autocomplete="email" required>
  <label>Password</label><input name="password" type="password" autocomplete="${su ? 'new-password' : 'current-password'}" required minlength="8">
  ${state.config.demoMode && !su ? '<div class="callout">Demo buyer: <span class="mono">demo@keyport.test</span> / <span class="mono">demo12345</span></div>' : ''}
  <div class="err" id="err"></div><div class="row"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">${su ? 'Create account' : 'Log in'}</button></div>
  <p class="note" style="margin:16px 0 0;text-align:center">${su ? 'Have an account?' : 'New here?'} <button type="button" class="link" data-act="${su ? 'login' : 'signup'}">${su ? 'Log in' : 'Sign up'}</button></p></form>`);
}
function formModal(id, title, sub, fields, submit, extra = '') {
  openModal(`<h3>${esc(title)}</h3><p class="sub">${sub}</p><form id="${id}" ${extra}>${fields}<div class="err" id="err"></div>
  <div class="row"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">${esc(submit)}</button></div></form>`);
}
// Crop any picture to a 1280x720 banner and compress it in the browser before upload.
function toBanner(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('Choose a JPG, PNG or WebP image'));
    if (file.size > 15 * 1024 * 1024) return reject(new Error('Image is larger than 15 MB'));
    const img = new Image(), fr = new FileReader();
    fr.onerror = () => reject(new Error('Could not read that file'));
    fr.onload = () => { img.src = fr.result; };
    img.onload = () => {
      const W = 1280, H = 720, c = document.createElement('canvas'); c.width = W; c.height = H;
      const sc = Math.max(W / img.width, H / img.height), w = img.width * sc, h = img.height * sc;
      c.getContext('2d').drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      let q = 0.86, out = c.toDataURL('image/jpeg', q);
      while (out.length > 650000 && q > 0.4) { q -= 0.12; out = c.toDataURL('image/jpeg', q); }
      resolve(out);
    };
    img.onerror = () => reject(new Error('Could not read that image'));
    fr.readAsDataURL(file);
  });
}
function refreshManage() { return parseHash().path === '/admin' ? viewAdmin() : viewSell(); }
function newListingModal(formId = 'listform') {
  formModal(formId, formId === 'prodform' ? 'New product' : 'New listing', 'You can add keys right after creating it.',
    `<label>Title</label><input name="title" required maxlength="90" placeholder="Residential Rotating 5 GB">
    <label>Category</label><select name="category" required>${Object.entries(state.config.categories).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
    <label>Provider (optional)</label><input name="provider" maxlength="40" list="provlist" placeholder="Which service the key is for"><datalist id="provlist">${KNOWN_PROVIDERS.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
    <label>Description</label><input name="description" maxlength="800" placeholder="Locations, protocol, validity, replacement policy">
    <label>Price per key (₹)</label><input name="price" type="number" min="1" step="0.01" required>
    <div class="callout">Only list keys you actually hold and are allowed to resell. Provider names are descriptive and do not imply an affiliation.</div>`, formId === 'prodform' ? 'Create product' : 'Create listing');
}

// ---------- events ----------
function downloadOrder(id) {
  const o = (window.__orders || []).find((x) => String(x.id) === String(id)); if (!o) return;
  const text = o.items.map((i) => i.code + (i.extra ? '\t' + prettyExtra(i.extra).replace(/\n/g, ' | ') : '')).join('\n') + '\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = `order-${o.id}-keys.txt`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function syncSupplier() {
  const msg = $('#syncmsg'); let offset = 0, tag = '', total = 0, upserted = 0;
  $$('[data-act=syncsupplier]').forEach((b) => (b.disabled = true));
  try {
    for (;;) {
      const r = await api('/api/admin/supplier/sync', 'POST', { offset, tag });
      tag = r.tag; total = r.total; upserted += r.upserted;
      if (msg) msg.textContent = `Syncing... ${Math.min(r.next ?? total, total)} of ${total} categories, ${upserted} plans`;
      if (r.next === null) break;
      offset = r.next;
    }
    toast(`Catalog synced: ${upserted} plans`); supplierInfo = null; viewAdmin();
  } catch (e) { if (msg) msg.textContent = e.message; toast('Sync failed'); $$('[data-act=syncsupplier]').forEach((b) => (b.disabled = false)); }
}

document.addEventListener('click', async (e) => {
  const go = e.target.closest('[data-go]');
  const el = e.target.closest('[data-act]');
  if (go && !el) { e.preventDefault(); e.stopPropagation(); location.hash = go.dataset.go; return; }
  if (!el) return;
  const a = el.dataset.act;
  if (a === 'overlay') { if (e.target === el) closeModal(); return; }
  try {
    switch (a) {
      case 'close': closeModal(); break;
      case 'reload': location.reload(); break;
      case 'reloadhome': loadHomeData(); break;
      case 'burger': $('#menu').classList.toggle('open'); break;
      case 'login': authModal('login'); break;
      case 'signup': authModal('signup'); break;
      case 'faq': {
        e.preventDefault(); $('#menu').classList.remove('open');
        if (!$('#faq')) { location.hash = '#/'; await new Promise((r) => setTimeout(r, 600)); }
        $('#faq')?.scrollIntoView({ behavior: 'smooth' }); break;
      }
      case 'logout': { await api('/api/logout', 'POST'); state.user = null; renderNav(); const same = !location.hash || location.hash === '#/'; location.hash = '#/'; if (same) route(); toast('Logged out'); break; }
      case 'copy': await navigator.clipboard.writeText(el.dataset.v); toast('Copied'); break;
      case 'download': downloadOrder(el.dataset.id); break;
      case 'qty': { const i = $('#qty'), b = $('[data-act="purchase"]'); i.value = Math.max(1, Math.min(Number(b.dataset.max), (Number(i.value) || 1) + Number(el.dataset.d))); updateTotal(); break; }
      case 'purchase': {
        if (!state.user) { authModal('login'); break; }
        el.disabled = true; const label = el.textContent; el.textContent = el.dataset.official === '1' ? 'Contacting supplier...' : 'Processing...';
        try {
          const qty = Math.max(1, Math.min(Number(el.dataset.max), Number($('#qty').value) || 1));
          const r = await api('/api/purchase', 'POST', { listingId: Number(el.dataset.id), qty, options: readOptions() });
          await refreshUser(); toast(r.status === 'review' ? r.message : 'Purchase complete. Your keys are in Orders.', r.status === 'review' ? 6000 : 3200); location.hash = '#/orders';
        } catch (err) { el.disabled = false; el.textContent = label; throw err; }
        break;
      }
      case 'demofunds': await api('/api/wallet/demo-funds', 'POST'); toast('Added ₹5,000 demo funds'); viewWallet(); break;
      case 'review':
        formModal('reviewform', 'Rate this purchase', esc(el.dataset.title),
          `<label>Rating</label><div class="starsel" id="starsel" data-v="5">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-act="star" data-i="${i}" aria-label="${i} stars">${starSvg(true)}</button>`).join('')}</div>
          <label>Review (optional)</label><textarea name="body" maxlength="600" style="font-family:var(--sans);min-height:90px" placeholder="How was the speed, stability and support?"></textarea>`, 'Post review', `data-id="${el.dataset.id}"`);
        break;
      case 'dispute':
        formModal('disputeform', 'Report a problem', esc(el.dataset.title) + '. Tell us what went wrong. An admin will review it and refund your wallet if the key is faulty.',
          '<label>What happened?</label><textarea name="reason" required maxlength="600" style="font-family:var(--sans);min-height:110px" placeholder="e.g. The key says invalid when I redeem it"></textarea>', 'Send report', `data-id="${el.dataset.id}"`);
        break;
      case 'star': { const s = $('#starsel'); s.dataset.v = el.dataset.i; $$('button', s).forEach((b, i) => (b.innerHTML = starSvg(i < Number(el.dataset.i)))); break; }
      case 'selltab': sellTab = el.dataset.t; viewSell(); break;
      case 'newlisting': newListingModal(); break;
      case 'addkeys': formModal('keysform', 'Add keys', esc(el.dataset.title) + '. One key per line. Duplicates are skipped.', '<textarea name="keys" required placeholder="KEY-AAAA-1111&#10;KEY-BBBB-2222"></textarea>', 'Upload keys', `data-id="${el.dataset.id}"`); break;
      case 'editprice': formModal('priceform', 'Change price', 'New price per key in rupees.', `<label>Price (₹)</label><input name="price" type="number" min="1" step="0.01" required value="${esc(el.dataset.price)}">`, 'Save', `data-id="${el.dataset.id}"`); break;
      case 'pause': await api('/api/seller/listings/' + el.dataset.id, 'PUT', { status: el.dataset.to }); refreshManage(); break;
      case 'newproduct': newListingModal('prodform'); break;
      case 'goproducts': adminTab = 'products'; break;
      case 'image':
        openModal(`<h3>Product image</h3><p class="sub">${esc(el.dataset.title)}. JPG, PNG or WebP. It is cropped to a wide 16:9 banner.</p>
          <div class="imgprev" id="imgprev"><span class="note">No image selected</span></div>
          <label>Choose image</label><input type="file" id="imgfile" accept="image/jpeg,image/png,image/webp">
          <div class="err" id="err"></div>
          <div class="row">${el.dataset.has === '1' ? `<button type="button" class="btn danger" data-act="imgremove" data-id="${el.dataset.id}">Remove image</button>` : '<button type="button" class="btn ghost" data-act="close">Cancel</button>'}<button type="button" class="btn" data-act="imgsave" data-id="${el.dataset.id}" disabled>Save image</button></div>`);
        $('#imgfile').addEventListener('change', async (ev) => {
          const f = ev.target.files[0]; if (!f) return;
          try { window.__img = await toBanner(f); $('#imgprev').innerHTML = `<img src="${window.__img}" alt="">`; $('[data-act=imgsave]').disabled = false; $('#err').textContent = ''; }
          catch (er) { $('#err').textContent = er.message; }
        });
        break;
      case 'imgsave': el.disabled = true; await api(`/api/admin/products/${el.dataset.id}/image`, 'POST', { image: window.__img }); closeModal(); toast('Image saved'); viewAdmin(); break;
      case 'imgremove': await api(`/api/admin/products/${el.dataset.id}/image`, 'POST', { image: null }); closeModal(); toast('Image removed'); viewAdmin(); break;
      case 'starter': {
        if (!confirm('Add any starter products that are missing? They are created without keys. You then add keys and set your own prices.')) break;
        const r = await api('/api/admin/products/starter', 'POST'); toast(`Created ${r.created} products` + (r.skipped ? `, ${r.skipped} already existed` : '')); adminTab = 'products'; viewAdmin(); break;
      }
      case 'admtab': adminTab = el.dataset.t; viewAdmin(); break;
      case 'refreshsupplier': supplierInfo = null; viewAdmin(); break;
      case 'syncsupplier': syncSupplier(); break;
      case 'adm': {
        if (/reject|removed|Suspend|refund/i.test(el.textContent + (el.dataset.b || '') + el.dataset.u) && !confirm('Are you sure?')) break;
        const r = await api('/api/admin/' + el.dataset.u, 'POST', el.dataset.b ? JSON.parse(el.dataset.b) : {});
        toast(r.state ? (r.state === 'completed' ? 'Delivered' : 'Still waiting on the supplier') : 'Done'); viewAdmin(); break;
      }
    }
  } catch (err) { toast(err.message, 5000); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
  if (e.key === 'Enter') { const go = e.target.closest?.('[data-go]'); if (go && e.target === go) location.hash = go.dataset.go; }
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, fd = Object.fromEntries(new FormData(f)), err = (m) => { const x = $('#err'); if (x) x.textContent = m; };
  if (f.dataset.form === 'hero-search') { const p = new URLSearchParams(); if (fd.cat) p.set('cat', fd.cat); if (fd.q.trim()) p.set('q', fd.q.trim()); location.hash = '#/browse' + (p.toString() ? '?' + p : ''); return; }
  if (f.id === 'bsearch') return;
  const btn = f.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
  try {
    switch (f.id) {
      case 'authform': await api(f.dataset.mode === 'signup' ? '/api/signup' : '/api/login', 'POST', fd); await refreshUser(); closeModal(); route(); toast(f.dataset.mode === 'signup' ? 'Account created' : 'Welcome back'); break;
      case 'depform': await api('/api/wallet/deposit', 'POST', fd); toast('Submitted. We will credit your wallet after confirming.'); viewWallet(); break;
      case 'applyform': { const r = await api('/api/seller/apply', 'POST', fd); toast(r.status === 'approved' ? 'Your shop is live' : 'Application submitted'); viewSell(); break; }
      case 'listform': { const r = await api('/api/seller/listings', 'POST', fd); closeModal(); toast('Listing created. Now add keys.'); await viewSell(); formModal('keysform', 'Add keys', esc(fd.title) + '. One key per line.', '<textarea name="keys" required placeholder="KEY-AAAA-1111&#10;KEY-BBBB-2222"></textarea>', 'Upload keys', `data-id="${r.id}"`); break; }
      case 'keysform': { const r = await api(`/api/seller/listings/${f.dataset.id}/keys`, 'POST', { keys: fd.keys }); closeModal(); toast(`Added ${r.added} keys` + (r.skippedDuplicates ? `, skipped ${r.skippedDuplicates} duplicates` : '')); refreshManage(); break; }
      case 'priceform': await api('/api/seller/listings/' + f.dataset.id, 'PUT', { price: fd.price }); closeModal(); toast('Price updated'); refreshManage(); break;
      case 'prodform': { const r = await api('/api/admin/products', 'POST', fd); closeModal(); toast('Product created. Now add keys.'); adminTab = 'products'; await viewAdmin(); formModal('keysform', 'Add keys', esc(fd.title) + '. One key per line.', '<textarea name="keys" required placeholder="KEY-AAAA-1111&#10;KEY-BBBB-2222"></textarea>', 'Upload keys', `data-id="${r.id}"`); break; }
      case 'wdform': await api('/api/seller/withdraw', 'POST', fd); toast('Payout requested'); await refreshUser(); viewSell(); break;
      case 'reviewform': await api('/api/reviews', 'POST', { orderId: Number(f.dataset.id), rating: Number($('#starsel').dataset.v), body: fd.body }); closeModal(); toast('Thanks for your review'); viewOrders(); break;
      case 'disputeform': await api('/api/disputes', 'POST', { orderId: Number(f.dataset.id), reason: fd.reason }); closeModal(); toast('Report sent. We will review it.'); viewOrders(); break;
      case 'pwform': await api('/api/account/password', 'POST', fd); f.reset(); toast('Password updated'); if (btn) btn.disabled = false; break;
    }
  } catch (ex) { err(ex.message); if (btn) btn.disabled = false; }
});

// ---------- router ----------
async function route() {
  if (stopGlobe) { stopGlobe(); stopGlobe = null; }
  $('#menu').classList.remove('open');
  const { path } = parseHash();
  renderNav();
  try {
    let m;
    if (path === '/browse') await viewBrowse();
    else if ((m = /^\/l\/(\d+)$/.exec(path))) await viewListing(m[1]);
    else if ((m = /^\/s\/(\d+)$/.exec(path))) await viewSeller(m[1]);
    else if (path === '/wallet') await viewWallet();
    else if (path === '/orders') await viewOrders();
    else if (path === '/account') viewAccount();
    else if (path === '/sell') await viewSell();
    else if (path === '/admin') await viewAdmin();
    else await viewHome();
  } catch (e) {
    const setup = !state.config.siteName || /DATABASE_URL|database|Server error 404|Server error 5/i.test(e.message);
    $('#app').innerHTML = setup ? `<div class="wrap page setup"><span class="label">Setup check</span><h1 style="margin-top:12px">The store cannot load yet</h1>
      <div class="callout" style="margin:18px 0"><b>Error:</b> ${esc(e.message)}</div>
      <ol><li>Vercel → Settings → Environment Variables: <code>DATABASE_URL</code> (from Neon), <code>ADMIN_EMAIL</code>, <code>ADMIN_PASSWORD</code>.</li>
      <li>Vercel → Settings → General → Framework Preset: <b>Other</b>. Root Directory empty.</li>
      <li>Deployments → latest → ⋯ → <b>Redeploy</b> (env vars only apply to new deployments).</li>
      <li>Open <code>/api/health</code>. It should say <code>"ok": true</code>.</li></ol>
      <p><button class="btn" data-act="reload">Try again</button></p></div>`
      : `<div class="wrap page"><h1>${e.status === 404 ? 'Not found' : 'Something went wrong'}</h1><p class="sub">${esc(e.message)}</p><p><a class="link" href="#/">Back to home</a></p></div>`;
  }
  afterRender();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

(async function init() {
  $('#year').textContent = new Date().getFullYear();
  try { state.config = await api('/api/config'); await refreshUser(); } catch { /* shown by route */ }
  const n = state.config.siteName || 'Store';
  $('#brand').textContent = n; $('#brand2').textContent = n; $('#brand3').textContent = n; document.title = `${n}: proxy and VPN key marketplace`;
  route();
})();
