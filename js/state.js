export const $ = s => document.querySelector(s);

const DEFAULT_RATES = { dkk: 1, eur: 0.134, usd: 0.155 };
let currentOwner = 'guest';

function storageKey(uid) {
  return uid ? `dvt-user-${uid}` : 'dvt-guest';
}

function readStateFor(uid) {
  let raw = null;
  try {
    // Migrate legacy 'dvt' key once into guest storage if present
    const legacy = localStorage.getItem('dvt');
    if (legacy && !localStorage.getItem(storageKey(uid))) {
      raw = JSON.parse(legacy);
      localStorage.removeItem('dvt');
    } else {
      raw = JSON.parse(localStorage.getItem(storageKey(uid)) || 'null');
    }
  } catch (e) {}

  const next = raw || { cur: 'dkk', sessions: [], active: null };
  next.rates = next.rates || { ...DEFAULT_RATES };
  next.tab = next.tab || 'drafts';
  next.chartMode = next.chartMode || 'cumulative';
  next.topSort = next.topSort || 'unit';
  next.del = next.del || {};
  next.sessions = next.sessions || [];

  next.sessions.forEach(s => {
    if (s.paidDkk === undefined) {
      s.paidDkk = (s.paid || 0) / (next.rates[next.cur] || 1);
      delete s.paid;
    }
  });
  return next;
}

// Determine initial owner from saved auth session
let initialUid = null;
try {
  const savedAuth = JSON.parse(localStorage.getItem('dvt-auth') || 'null');
  initialUid = savedAuth?.uid || null;
} catch (e) {}
currentOwner = initialUid || 'guest';

export const S = readStateFor(initialUid);

export function switchUserState(uid, importGuestDrafts = false) {
  const prevOwner = currentOwner;
  const guestSessions = importGuestDrafts && prevOwner === 'guest' ? [...S.sessions] : [];
  const guestDel = importGuestDrafts && prevOwner === 'guest' ? { ...S.del } : {};

  if (importGuestDrafts && prevOwner === 'guest' && guestSessions.length) {
    try {
      localStorage.removeItem(storageKey(null));
    } catch (e) {}
  }

  currentOwner = uid || 'guest';
  const loaded = readStateFor(uid);

  // Replace S properties in-place so all modules keep the same reference
  Object.keys(S).forEach(k => delete S[k]);
  Object.assign(S, loaded);

  if (guestSessions.length) {
    const byId = {};
    [...S.sessions, ...guestSessions].forEach(s => {
      if (!byId[s.id] || (s.u || 0) > (byId[s.id].u || 0)) byId[s.id] = s;
    });
    S.del = { ...S.del, ...guestDel };
    S.sessions = Object.values(byId)
      .filter(s => !(S.del[s.id] > (s.u || 0)))
      .sort((a, b) => b.id.localeCompare(a.id));
  }

  ui.flipped.clear();
  ui.modalKey = null;
  ui.autoBackfillTried = false;
  save(true); // Save locally without pushing before initial pull()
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

export const save = (skipPush = false) => {
  stamp();
  try {
    const key = currentOwner === 'guest' ? storageKey(null) : storageKey(currentOwner);
    localStorage.setItem(key, JSON.stringify(S));
  } catch (e) {}
  if (!skipPush) pushCallback();
};