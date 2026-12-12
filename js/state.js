export const $ = (s) => document.querySelector(s);

const DEFAULT_RATES = { dkk: 1, eur: 0.134, usd: 0.155 };
let currentOwner = "guest";

function storageKey(uid) {
  return uid ? `dvt-user-${uid}` : "dvt-guest";
}

function readStateFor(uid) {
  let raw = null;
  try {
    if (!uid) {
      const legacy = localStorage.getItem("dvt");
      if (legacy && !localStorage.getItem(storageKey(null))) {
        raw = JSON.parse(legacy);
        localStorage.removeItem("dvt");
      }
    }
    if (!raw) {
      raw = JSON.parse(localStorage.getItem(storageKey(uid)) || "null");
    }
  } catch (e) {}

  const next = raw || { cur: "dkk", sessions: [], active: null };
  next.rates = next.rates || { ...DEFAULT_RATES };
  next.tab = "overview";
  next.chartMode = next.chartMode || "cumulative";
  next.del = next.del || {};
  next.sessions = next.sessions || [];
  next.overviewView = next.overviewView || "value";

  next.sessions.forEach((s) => {
    if (s.paidDkk === undefined) {
      s.paidDkk = (s.paid || 0) / (next.rates[next.cur] || 1);
      delete s.paid;
    }
    s.wins = Number.isFinite(s.wins) ? s.wins : 0;
    s.losses = Number.isFinite(s.losses) ? s.losses : 0;
    s.draws = Number.isFinite(s.draws) ? s.draws : 0;
  });
  return next;
}

// Determine initial owner from saved auth session
let initialUid = null;
try {
  const savedAuth = JSON.parse(localStorage.getItem("dvt-auth") || "null");
  initialUid = savedAuth?.uid || null;
} catch (e) {}
currentOwner = initialUid || "guest";

export const S = readStateFor(initialUid);

export function switchUserState(uid) {
  currentOwner = uid || "guest";
  const loaded = readStateFor(uid);

  Object.keys(S).forEach((k) => delete S[k]);
  Object.assign(S, loaded);

  ui.flipped.clear();
  ui.modalKey = null;
  ui.autoBackfillTried = false;
  ui.guestDismissed = false;
  save(true);
}

export const ui = {
  search: "",
  filter: "all",
  sort: "price-desc",
  group: true,
  flipped: new Set(),
  modalKey: null,
  modalFace: 0,
  autoBackfillTried: false,
  guestDismissed: false,
  arenaEvent: "direct",
  arenaWinRates: {
    direct: null,
    premier: null,
    quick: null,
    traditional: null,
  },
  arenaEntryCurrency: "gems",
  arenaPackVal: 20,
  arenaDraftCardsVal: 60,
  arenaDirectPoolVal: 120,
  arenaIncludePlayIn: true,
  arenaDirectUniverse: "uw", // 'uw' (6,000 gems) or 'ub' (8,000 gems)
  arenaDirectBooster: "play", // 'play' or 'collector'
  arenaDirectSet: "", // e.g. "Lorwyn Eclipsed", "Final Fantasy"
  arenaDirectBoxUsd: 130, // Physical booster box value in USD ($)
  arenaDirectBoxSource: "", // Populated when fetched from TCGplayer/TCGCSV
  arenaGemsPerDollar: 200, // 20,000 gems = $100 bundle -> 200 gems/$
};

export const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
      })[c],
  );

export function applySavedWinRateForEvent(evKey) {
  const saved = S.arenaWinRates?.[evKey];
  ui.arenaWinRate =
    typeof saved === "number" && Number.isFinite(saved) ? saved : 50;
}

export const money = (n) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: S.cur.toUpperCase(),
  }).format(n);

export const signed = (n) =>
  (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));
export const cls = (n) => (n > 0.004 ? "pos" : n < -0.004 ? "neg" : "");
export const cur = () => S.sessions.find((s) => s.id === S.active);

export const unit = (c) => {
  const p = c.prices || {};
  const k = S.cur === "dkk" ? "eur" : S.cur;
  const a = c.foil ? [p[k + "_foil"], p[k]] : [p[k], p[k + "_foil"]];
  const v = a.find((x) => x != null);
  return v == null ? null : parseFloat(v) / (S.cur === "dkk" ? S.rates.eur : 1);
};

export const paidIn = (s) => s.paidDkk * S.rates[S.cur];
export const val = (s) =>
  s.cards.reduce((t, c) => t + (unit(c) || 0) * c.qty, 0);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const fallbackImgUrl = (c) =>
  c.id
    ? `https://cards.scryfall.io/normal/front/${c.id[0]}/${c.id[1]}/${c.id}.jpg`
    : "";

export const cardImgUrl = (c, face = 0) => {
  if (face === 1 && c.img2) return c.img2;
  return c.img || fallbackImgUrl(c);
};

const hsh = (s) => {
  const j = JSON.stringify([
    s.name,
    s.date,
    s.paidDkk,
    s.wins || 0,
    s.losses || 0,
    s.draws || 0,
    s.cards,
  ]);
  let h = 0;
  for (let i = 0; i < j.length; i++) h = (h * 31 + j.charCodeAt(i)) | 0;
  return h;
};

export const stamp = () =>
  S.sessions.forEach((s) => {
    const h = hsh(s);
    if (s.h !== h) {
      s.h = h;
      s.u = Date.now();
    }
  });

let pushCallback = () => {};
export const onSavePush = (fn) => {
  pushCallback = fn;
};

export const save = (skipPush = false) => {
  stamp();
  try {
    const key =
      currentOwner === "guest" ? storageKey(null) : storageKey(currentOwner);
    localStorage.setItem(key, JSON.stringify(S));
  } catch (e) {}
  if (!skipPush) pushCallback();
};

export function getGemBundlePriceInCur() {
  const rate = Math.max(1, Number(ui.arenaGemsPerDollar) || 200);
  const usdPrice = 20000 / rate; // e.g., 20000 / 200 = $100
  const curCode = (S.cur || "dkk").toLowerCase();

  if (curCode === "usd") return Math.round(usdPrice * 100) / 100;
  // S.rates is DKK-based: { dkk: 1, eur: ~0.134, usd: ~0.155 }
  const usdPerDkk = S.rates?.usd || DEFAULT_RATES.usd;
  const targetPerDkk = S.rates?.[curCode] || DEFAULT_RATES[curCode] || 1;
  const priceInCur = (usdPrice / usdPerDkk) * targetPerDkk;
  return Math.round(priceInCur * 100) / 100;
}

export function setGemsPerDollarFromBundle(bundlePriceInCur) {
  const price = Math.max(0.01, Number(bundlePriceInCur) || 0);
  const curCode = (S.cur || "dkk").toLowerCase();

  let usdPrice = price;
  if (curCode !== "usd") {
    const usdPerDkk = S.rates?.usd || DEFAULT_RATES.usd;
    const sourcePerDkk = S.rates?.[curCode] || DEFAULT_RATES[curCode] || 1;
    usdPrice = (price / sourcePerDkk) * usdPerDkk;
  }

  ui.arenaGemsPerDollar = Math.round((20000 / usdPrice) * 100) / 100;
}
