export const $ = s => document.querySelector(s);

let S = null;
try {
  S = JSON.parse(localStorage.getItem('dvt') || 'null');
} catch (e) {}

S = S || { cur: 'dkk', sessions: [], active: null };
S.rates = S.rates || { dkk: 1, eur: 0.134, usd: 0.155 };
S.tab = S.tab || 'drafts';
S.chartMode = S.chartMode || 'cumulative';
S.topSort = S.topSort || 'unit';

// Migrate legacy drafts that stored paid amount in display currency
S.sessions.forEach(s => {
  if (s.paidDkk === undefined) {
    s.paidDkk = (s.paid || 0) / (S.rates[S.cur] || 1);
    delete s.paid;
  }
});
S.del = S.del || {};

export let C = {};
if (location.hash.startsWith('#setup=')) {
  try {
    C = JSON.parse(atob(location.hash.slice(7)));
    localStorage.setItem('dvt-cfg', JSON.stringify(C));
  } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
} else {
  try {
    C = JSON.parse(localStorage.getItem('dvt-cfg') || '{}');
  } catch (e) {}
}

export function setConfig(cfg) {
  C = cfg;
  try {
    localStorage.setItem('dvt-cfg', JSON.stringify(C));
  } catch (e) {}
}

export const ui = {
  search: '',
  filter: 'all',
  sort: 'price-desc',
  group: true,
  flipped: new Set(),
  modalKey: null,
  modalFace: 0,
  autoBackfillTried: false
};

export { S };

export const esc = s => String(s).replace(/[&<>"]/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;'
}[c]));

export const money = n => new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: S.cur.toUpperCase()
}).format(n);

export const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
export const cls = n => n > 0.004 ? 'pos' : n < -0.004 ? 'neg' : '';
export const cur = () => S.sessions.find(s => s.id === S.active);

export const unit = c => {
  const p = c.prices || {};
  const k = S.cur === 'dkk' ? 'eur' : S.cur;
  const a = c.foil ? [p[k + '_foil'], p[k]] : [p[k], p[k + '_foil']];
  const v = a.find(x => x != null);
  return v == null ? null : parseFloat(v) / (S.cur === 'dkk' ? S.rates.eur : 1);
};

export const paidIn = s => s.paidDkk * S.rates[S.cur];
export const val = s => s.cards.reduce((t, c) => t + (unit(c) || 0) * c.qty, 0);
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export const fallbackImgUrl = c => c.id
  ? `https://cards.scryfall.io/normal/front/${c.id[0]}/${c.id[1]}/${c.id}.jpg`
  : '';

export const cardImgUrl = (c, face = 0) => {
  if (face === 1 && c.img2) return c.img2;
  return c.img || fallbackImgUrl(c);
};

const hsh = s => {
  const j = JSON.stringify([s.name, s.date, s.paidDkk, s.cards]);
  let h = 0;
  for (let i = 0; i < j.length; i++) h = (h * 31 + j.charCodeAt(i)) | 0;
  return h;
};

export const stamp = () => S.sessions.forEach(s => {
  const h = hsh(s);
  if (s.h !== h) {
    s.h = h;
    s.u = Date.now();
  }
});

let pushCallback = () => {};
export const onSavePush = fn => { pushCallback = fn; };

export const save = () => {
  stamp();
  try {
    localStorage.setItem('dvt', JSON.stringify(S));
  } catch (e) {}
  pushCallback();
};
