'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const when = (s) => new Date(s).toLocaleString();

const state = { config: {}, user: null, products: [] };

async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2800);
}
const closeModal = () => { $('#modal').innerHTML = ''; };
function openModal(html) {
  $('#modal').innerHTML = `<div class="overlay" data-act="overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const first = $('#modal input, #modal select'); if (first) first.focus();
}

// ---------- nav ----------
function renderNav() {
  const u = state.user;
  $('#nav').innerHTML = u
    ? `<a href="#/">Shop</a><a href="#/orders">My orders</a>${u.isAdmin ? '<a href="#/admin">Admin</a>' : ''}
       <button class="link" data-act="logout">Log out</button>`
    : `<a href="#/">Shop</a><a href="#faq" data-act="faq">FAQ</a>
       <button class="btn sm ghost" data-act="login">Log in</button><button class="btn sm" data-act="signup">Sign up</button>`;
}

// ---------- views ----------
function stockTag(n) {
  if (n <= 0) return '<span class="tag bad">Out of stock</span>';
  if (n <= 10) return `<span class="tag warn">Only ${n} left</span>`;
  return `<span class="tag ok">${n} in stock</span>`;
}

async function viewHome() {
  const { products } = await api('/api/products');
  state.products = products;
  const totalStock = products.reduce((a, p) => a + p.stock, 0);
  $('#app').innerHTML = `
  <div class="wrap">
    <div class="hero">
      <span class="pill">⚡ Instant key delivery</span>
      <h1>Premium proxy <span class="grad">CDK keys</span>, delivered in seconds</h1>
      <p>Buy redeem codes for fast, reliable proxy plans. Pay once, get your keys in your dashboard right after approval.</p>
      <div class="cta"><a class="btn" href="#products">Browse keys</a>
        ${state.user ? '<a class="btn ghost" href="#/orders">My orders</a>' : '<button class="btn ghost" data-act="signup">Create account</button>'}</div>
      <div class="stats">
        <div class="stat"><b>${products.length}</b><span>Plans</span></div>
        <div class="stat"><b>${totalStock}</b><span>Keys in stock</span></div>
        <div class="stat"><b>24/7</b><span>Dashboard access</span></div>
      </div>
    </div>
    <section id="products">
      <h2>Choose your plan</h2><p class="sub">All keys are unique, one-time redeem codes.</p>
      ${products.length ? `<div class="grid">${products.map((p) => `
        <div class="card">
          ${stockTag(p.stock)}
          <h3>${esc(p.name)}</h3>
          <p>${esc(p.description)}</p>
          <div class="price">${inr(p.price_paise)} <small>${p.duration ? '/ ' + esc(p.duration) : 'per key'}</small></div>
          <button class="btn" data-act="buy" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>${p.stock <= 0 ? 'Sold out' : 'Buy now'}</button>
        </div>`).join('')}</div>` : '<div class="empty">No plans available yet. Check back soon.</div>'}
    </section>
    <section>
      <h2>Why buy from us</h2><p class="sub">Simple, fast and secure.</p>
      <div class="features">
        <div class="feat"><div class="ic">⚡</div><h4>Instant delivery</h4><p>Approved orders show keys in your dashboard immediately.</p></div>
        <div class="feat"><div class="ic">🔒</div><h4>Secure accounts</h4><p>Passwords are hashed and keys are visible only to you.</p></div>
        <div class="feat"><div class="ic">🧾</div><h4>Order history</h4><p>Every key you bought stays in your account, any time.</p></div>
        <div class="feat"><div class="ic">💬</div><h4>Support</h4><p>Issue with a key? Contact us with your order number.</p></div>
      </div>
    </section>
    <section id="faq">
      <h2>FAQ</h2><p class="sub">Quick answers.</p>
      <details><summary>How do I get my key?</summary><p>Place an order, pay using the instructions shown, and enter your transaction ID. Once we verify the payment, your key appears under My orders.</p></details>
      <details><summary>How long does approval take?</summary><p>Usually a few minutes during working hours.</p></details>
      <details><summary>What if my key does not work?</summary><p>Contact support with your order number and we will replace it.</p></details>
    </section>
  </div>`;
}

async function viewOrders() {
  if (!state.user) { $('#app').innerHTML = '<div class="wrap page"><div class="empty">Please log in to see your orders.</div></div>'; return; }
  const { orders } = await api('/api/orders');
  $('#app').innerHTML = `<div class="wrap page"><h1>My orders</h1><p class="sub">Your purchased keys appear here once an order is approved.</p>
    ${orders.length ? `<div class="tablewrap"><table><thead><tr><th>#</th><th>Product</th><th>Qty</th><th>Total</th><th>Status</th><th>Keys</th></tr></thead><tbody>
    ${orders.map((o) => `<tr><td>${o.id}<br><small style="color:var(--muted)">${esc(when(o.created_at))}</small></td><td>${esc(o.product)}</td><td>${o.qty}</td><td>${inr(o.total_paise)}</td>
      <td>${statusTag(o.status)}</td><td>${keysHtml(o.keys)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No orders yet. <a href="#/" style="color:var(--brand2)">Browse keys</a></div>'}</div>`;
}
const statusTag = (s) => `<span class="tag ${s === 'paid' ? 'ok' : s === 'pending' ? 'warn' : 'bad'}">${s === 'paid' ? 'Delivered' : esc(s)}</span>`;
const keysHtml = (keys) => keys.length
  ? keys.map((k) => `<div class="keybox"><span>${esc(k)}</span><button data-act="copy" data-v="${esc(k)}">Copy</button></div>`).join('') : '<span style="color:var(--muted)">-</span>';

let adminTab = 'orders';
async function viewAdmin() {
  if (!state.user || !state.user.isAdmin) { $('#app').innerHTML = '<div class="wrap page"><div class="empty">Admins only.</div></div>'; return; }
  const [stats, ord, prod] = await Promise.all([api('/api/admin/stats'), api('/api/admin/orders'), api('/api/admin/products')]);
  const tabs = ['orders', 'products'];
  $('#app').innerHTML = `<div class="wrap page"><h1>Admin</h1>
    <div class="kpis">
      <div class="kpi"><b>${inr(stats.revenue_paise)}</b><span>Revenue</span></div>
      <div class="kpi"><b>${stats.pending}</b><span>Pending orders</span></div>
      <div class="kpi"><b>${stats.sold}</b><span>Keys sold</span></div>
      <div class="kpi"><b>${stats.stock}</b><span>Keys in stock</span></div>
      <div class="kpi"><b>${stats.users}</b><span>Users</span></div></div>
    <div class="tabs">${tabs.map((t) => `<button class="${t === adminTab ? 'on' : ''}" data-act="tab" data-t="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
    ${adminTab === 'orders' ? adminOrders(ord.orders) : adminProducts(prod.products)}</div>`;
}
function adminOrders(orders) {
  if (!orders.length) return '<div class="empty">No orders yet.</div>';
  return `<div class="tablewrap"><table><thead><tr><th>#</th><th>User</th><th>Product</th><th>Qty</th><th>Total</th><th>Payment ref</th><th>Status</th><th></th></tr></thead><tbody>
  ${orders.map((o) => `<tr><td>${o.id}</td><td>${esc(o.email)}</td><td>${esc(o.product)}</td><td>${o.qty}</td><td>${inr(o.total_paise)}</td>
    <td>${esc(o.payment_ref)}</td><td>${statusTag(o.status)}</td>
    <td>${o.status === 'pending' ? `<div class="inline"><button class="btn sm ok" data-act="approve" data-id="${o.id}">Approve</button><button class="btn sm bad" data-act="reject" data-id="${o.id}">Reject</button></div>` : ''}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function adminProducts(products) {
  return `<div style="margin-bottom:14px"><button class="btn" data-act="newproduct">+ New product</button></div>
  ${products.length ? `<div class="tablewrap"><table><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Active</th><th></th></tr></thead><tbody>
  ${products.map((p) => `<tr><td><b>${esc(p.name)}</b><br><small style="color:var(--muted)">${esc(p.duration)}</small></td><td>${inr(p.price_paise)}</td><td>${p.stock}</td>
    <td>${p.active ? '<span class="tag ok">Yes</span>' : '<span class="tag bad">Hidden</span>'}</td>
    <td><div class="inline"><button class="btn sm" data-act="addkeys" data-id="${p.id}" data-name="${esc(p.name)}">Add keys</button>
    <button class="btn sm ghost" data-act="toggle" data-id="${p.id}" data-active="${p.active ? 0 : 1}">${p.active ? 'Hide' : 'Show'}</button></div></td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty">No products yet.</div>'}`;
}

// ---------- router ----------
async function route() {
  const h = location.hash || '#/';
  try {
    if (h === '#/orders') await viewOrders();
    else if (h === '#/admin') await viewAdmin();
    else if (h.startsWith('#/') || h === '') { await viewHome(); }
  } catch (e) { $('#app').innerHTML = `<div class="wrap page"><div class="empty">${esc(e.message)}</div></div>`; }
  window.scrollTo(0, 0);
}

// ---------- modals ----------
function authModal(mode) {
  const signup = mode === 'signup';
  openModal(`<h3>${signup ? 'Create account' : 'Welcome back'}</h3><p class="sub">${signup ? 'Sign up to buy and manage your keys.' : 'Log in to your account.'}</p>
  <form id="authform" data-mode="${mode}">
    ${signup ? '<label>Name</label><input name="name" autocomplete="name" required maxlength="80">' : ''}
    <label>Email</label><input name="email" type="email" autocomplete="email" required>
    <label>Password</label><input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="8">
    <div class="err" id="err"></div>
    <div class="row"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">${signup ? 'Sign up' : 'Log in'}</button></div>
  </form>`);
}
function buyModal(id) {
  if (!state.user) return authModal('login');
  const p = state.products.find((x) => x.id === id); if (!p) return;
  const demo = state.config.demoMode;
  openModal(`<h3>${esc(p.name)}</h3><p class="sub">${inr(p.price_paise)} per key · ${p.stock} available</p>
  <form id="buyform" data-id="${p.id}" data-price="${p.price_paise}" data-max="${Math.min(50, p.stock)}">
    <label>Quantity</label><input name="qty" type="number" min="1" max="${Math.min(50, p.stock)}" value="1" required>
    <div class="sum"><span>Total</span><span id="total">${inr(p.price_paise)}</span></div>
    ${demo ? '<div class="note">Demo mode: keys are delivered without payment.</div>' : `
    <div class="note">${esc(state.config.paymentInstructions)}</div>
    <label>Transaction ID / UTR</label><input name="ref" required maxlength="100" placeholder="e.g. 4083xxxxxxxx">`}
    <div class="err" id="err"></div>
    <div class="row"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">${demo ? 'Get key' : 'Place order'}</button></div>
  </form>`);
}
function newProductModal() {
  openModal(`<h3>New product</h3><p class="sub">Add a plan, then upload keys for it.</p>
  <form id="prodform"><label>Name</label><input name="name" required maxlength="100" placeholder="Residential Proxy 10GB">
  <label>Description</label><input name="description" maxlength="500">
  <label>Duration (optional)</label><input name="duration" maxlength="50" placeholder="30 days">
  <label>Price (₹)</label><input name="price" type="number" min="1" step="0.01" required>
  <div class="err" id="err"></div>
  <div class="row"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">Create</button></div></form>`);
}
function addKeysModal(id, name) {
  openModal(`<h3>Add keys</h3><p class="sub">${esc(name)}. One key per line. Duplicates are skipped.</p>
  <form id="keysform" data-id="${id}"><textarea name="keys" required placeholder="KEY-AAAA-1111&#10;KEY-BBBB-2222"></textarea>
  <div class="err" id="err"></div>
  <div class="row"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn">Upload</button></div></form>`);
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  if (act === 'overlay') { if (e.target === el) closeModal(); return; }
  try {
    switch (act) {
      case 'close': closeModal(); break;
      case 'login': authModal('login'); break;
      case 'signup': authModal('signup'); break;
      case 'faq': e.preventDefault(); if (location.hash && location.hash !== '#/') location.hash = '#/'; setTimeout(() => $('#faq')?.scrollIntoView({ behavior: 'smooth' }), 80); break;
      case 'logout': await api('/api/logout', 'POST'); state.user = null; renderNav(); location.hash = '#/'; route(); break;
      case 'buy': buyModal(Number(el.dataset.id)); break;
      case 'copy': await navigator.clipboard.writeText(el.dataset.v); toast('Copied'); break;
      case 'tab': adminTab = el.dataset.t; viewAdmin(); break;
      case 'approve': await api(`/api/admin/orders/${el.dataset.id}/approve`, 'POST'); toast('Order approved, keys delivered'); viewAdmin(); break;
      case 'reject': if (confirm('Reject this order?')) { await api(`/api/admin/orders/${el.dataset.id}/reject`, 'POST'); viewAdmin(); } break;
      case 'newproduct': newProductModal(); break;
      case 'addkeys': addKeysModal(el.dataset.id, el.dataset.name); break;
      case 'toggle': await api(`/api/admin/products/${el.dataset.id}`, 'PUT', { active: el.dataset.active === '1' }); viewAdmin(); break;
    }
  } catch (err) { toast(err.message); }
});

document.addEventListener('input', (e) => {
  const f = e.target.closest('#buyform'); if (!f || e.target.name !== 'qty') return;
  const q = Math.max(0, Math.min(Number(e.target.value) || 0, Number(f.dataset.max)));
  $('#total').textContent = inr(q * Number(f.dataset.price));
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target; const fd = Object.fromEntries(new FormData(f));
  const err = (m) => { const x = $('#err'); if (x) x.textContent = m; };
  const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
  try {
    if (f.id === 'authform') {
      await api(f.dataset.mode === 'signup' ? '/api/signup' : '/api/login', 'POST', fd);
      state.user = (await api('/api/me')).user; closeModal(); renderNav(); route(); toast('Welcome!');
    } else if (f.id === 'buyform') {
      const r = await api('/api/orders', 'POST', { productId: Number(f.dataset.id), qty: Number(fd.qty), paymentRef: fd.ref });
      closeModal(); toast(state.config.demoMode ? 'Key delivered' : `Order #${r.orderId} placed. Waiting for approval.`);
      location.hash = '#/orders'; route();
    } else if (f.id === 'prodform') {
      await api('/api/admin/products', 'POST', fd); closeModal(); viewAdmin();
    } else if (f.id === 'keysform') {
      const r = await api(`/api/admin/products/${f.dataset.id}/keys`, 'POST', { keys: fd.keys });
      closeModal(); toast(`Added ${r.added} keys` + (r.skippedDuplicates ? `, skipped ${r.skippedDuplicates} duplicates` : '')); viewAdmin();
    }
  } catch (ex) { err(ex.message); btn.disabled = false; }
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
window.addEventListener('hashchange', route);

(async function init() {
  $('#year').textContent = new Date().getFullYear();
  try {
    state.config = await api('/api/config');
    state.user = (await api('/api/me')).user;
  } catch { /* shown by route */ }
  const name = state.config.siteName || 'Store';
  $('#brand').textContent = name; $('#brand2').textContent = name;
  document.title = `${name}: Proxy CDK Keys`;
  renderNav(); route();
})();
