'use strict';
// Generated cover art. Every provider/category gets a distinct, deterministic illustration (SVG, no external files).
// These are original graphics, not brand logos. Providers are identified by name and monogram only.
(function () {
  const CAT = { residential: '#3d6bff', datacenter: '#8a6bff', mobile: '#ff5a4e', isp: '#ffc21e', socks5: '#1fc47d', vpn: '#17b9c6', other: '#ff7ab6' };
  const PAL = ['#3d6bff', '#ff5a4e', '#ffc21e', '#1fc47d', '#8a6bff', '#17b9c6', '#ff7ab6', '#ff8a3d'];
  const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let uid = 0;

  function initials(name) {
    const s = String(name || '').trim();
    if (!s) return '?';
    const words = s.split(/[\s\-_()./]+/).filter(Boolean);
    if (words.length === 1) {
      const w = words[0];
      const m = /^\d+/.exec(w);
      return (m ? m[0].slice(0, 3) : w.slice(0, 2)).toUpperCase();
    }
    return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
  }

  // Pattern per category. Coordinates are in a 320x120 box.
  function pattern(cat, c1, c2) {
    switch (cat) {
      case 'residential': // concentric rings, like coverage areas
        return [26, 50, 76, 104, 134].map((r, i) => `<circle cx="262" cy="86" r="${r}" fill="none" stroke="${c1}" stroke-opacity="${0.5 - i * 0.08}" stroke-width="1"/>`).join('')
          + `<circle cx="262" cy="86" r="5" fill="${c2}"/>`;
      case 'datacenter': // server racks
        return [0, 1, 2, 3].map((i) => `<rect x="196" y="${12 + i * 26}" width="104" height="19" rx="3" fill="none" stroke="${c1}" stroke-opacity=".55"/>`
          + `<circle cx="210" cy="${21.5 + i * 26}" r="2.4" fill="${i % 2 ? c1 : c2}"/><path d="M222 ${21.5 + i * 26}h62" stroke="${c1}" stroke-opacity=".25" stroke-dasharray="3 4"/>`).join('');
      case 'mobile': // signal arcs from a handset
        return `<rect x="236" y="22" width="40" height="76" rx="8" fill="none" stroke="${c1}" stroke-opacity=".6"/><path d="M250 88h12" stroke="${c1}" stroke-opacity=".6"/>`
          + [0, 1, 2].map((i) => `<path d="M${224 - i * 16} ${44 - i * 6} q${-10 - i * 2} ${16 + i * 6} 0 ${32 + i * 12}" fill="none" stroke="${c2}" stroke-opacity="${0.9 - i * 0.25}" stroke-width="1.5" stroke-linecap="round"/>`).join('')
          + `<circle cx="256" cy="60" r="3" fill="${c2}"/>`;
      case 'isp': { // network graph
        const n = [[206, 28], [262, 20], [300, 52], [240, 62], [282, 98], [214, 96]];
        const e = [[0, 1], [1, 2], [0, 3], [1, 3], [3, 2], [3, 5], [3, 4], [2, 4]];
        return e.map(([a, b]) => `<path d="M${n[a][0]} ${n[a][1]}L${n[b][0]} ${n[b][1]}" stroke="${c1}" stroke-opacity=".45"/>`).join('')
          + n.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === 3 ? 6 : 4}" fill="${i === 3 ? c2 : '#0b0b0d'}" stroke="${c1}" stroke-opacity=".9"/>`).join('');
      }
      case 'socks5': // plug / diagonal channels
        return [0, 1, 2, 3, 4, 5].map((i) => `<path d="M${200 + i * 20} 128L${250 + i * 20} -8" stroke="${i % 3 === 0 ? c2 : c1}" stroke-opacity="${i % 3 === 0 ? 0.9 : 0.35}" stroke-width="${i % 3 === 0 ? 2 : 1}"/>`).join('');
      case 'vpn': // shield with check
        return `<path d="M262 14l40 14v28c0 26-18 42-40 50-22-8-40-24-40-50V28z" fill="none" stroke="${c1}" stroke-opacity=".65" stroke-width="1.4"/>`
          + `<path d="M244 62l13 13 24-26" fill="none" stroke="${c2}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
      default: // dot grid
        return Array.from({ length: 5 }, (_, r) => Array.from({ length: 8 }, (_, k) => `<circle cx="${204 + k * 14}" cy="${22 + r * 20}" r="${(r + k) % 4 === 0 ? 2.6 : 1.4}" fill="${(r + k) % 4 === 0 ? c2 : c1}" fill-opacity="${(r + k) % 4 === 0 ? 1 : 0.5}"/>`).join('')).join('');
    }
  }

  /** Wide cover. width/height come from CSS; the art always fills the box. */
  function cover(provider, category, label) {
    const id = 'c' + ++uid;
    const key = provider || label || category || 'x';
    const col = category && category !== 'other' && CAT[category] ? CAT[category] : PAL[hash(key) % PAL.length];
    const ink = '#141414';
    const mono = initials(provider || label);
    const size = mono.length >= 3 ? 42 : 52;
    return `<svg class="cover" viewBox="0 0 320 120" preserveAspectRatio="xMinYMid slice" role="img" aria-label="${esc(provider || label || category)} artwork" xmlns="http://www.w3.org/2000/svg">
      <defs><pattern id="${id}p" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="${ink}" fill-opacity=".16"/></pattern></defs>
      <rect width="320" height="120" fill="${col}"/><rect width="320" height="120" fill="url(#${id}p)"/>
      <g stroke-width="1.6">${pattern(category, ink, '#fffdf8')}</g>
      <rect x="14" y="${60 - size / 2 - 6}" width="${mono.length * size * 0.62 + 18}" height="${size + 12}" rx="10" fill="#fffdf8" stroke="${ink}" stroke-width="2.5"/>
      <text x="23" y="${60 + size / 3}" font-family="-apple-system,Segoe UI,Roboto,Arial,sans-serif" font-size="${size}" font-weight="900" letter-spacing="-2" fill="${ink}">${esc(mono)}</text>
    </svg>`;
  }
  window.Art = { cover, initials };
})();
