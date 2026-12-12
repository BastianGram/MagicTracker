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
  next.theme = next.theme || "dark";
  next.rates = next.rates || { ...DEFAULT_RATES };
  next.priceSource = next.priceSource || "eur";
  next.arenaWinRates = next.arenaWinRates || {
    direct: null,
    premier: null,
    quick: null,
    traditional: null,
  };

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
  applySavedWinRateForEvent(ui.arenaEvent);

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
  _arenaDraftCardsVal: null,
  _arenaDirectPoolVal: null,
  get arenaDraftCardsVal() {
    return this._arenaDraftCardsVal ?? this.arenaPackVal * 3;
  },
  set arenaDraftCardsVal(v) {
    this._arenaDraftCardsVal = v;
  },

  get arenaDirectPoolVal() {
    return this._arenaDirectPoolVal ?? this.arenaPackVal * 6;
  },
  set arenaDirectPoolVal(v) {
    this._arenaDirectPoolVal = v;
  },
  arenaIncludePlayIn: true,
  arenaDirectUniverse: "uw", // 'uw' (6,000 gems) or 'ub' (8,000 gems)
  arenaDirectBooster: "play", // 'play' or 'collector'
  arenaDirectSet: "", // e.g. "Lorwyn Eclipsed", "Final Fantasy"
  arenaDirectBoxUsd: 130, // Physical booster box value in USD ($)
  arenaDirectBoxSource: "", // Populated when fetched from TCGplayer/TCGCSV
  arenaGemsPerDollar: 200, // 20,000 gems = $100 bundle -> 200 gems/$
};

applySavedWinRateForEvent(ui.arenaEvent);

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

export function applyTheme() {
  document.documentElement.dataset.theme = S.theme || "dark";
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
  const src = (S.priceSource || "eur") === "eur" ? "eur" : "usd";
  const fallback = src === "eur" ? "usd" : "eur";

  const pick = (k) => {
    const arr = c.foil ? [p[k + "_foil"], p[k]] : [p[k], p[k + "_foil"]];
    return arr.find((x) => x != null);
  };

  let baseCur = src;
  let raw = pick(src);
  if (raw == null) {
    baseCur = fallback;
    raw = pick(fallback);
  }
  if (raw == null) return null;

  // Convert baseCur ("eur" or "usd") -> DKK -> S.cur
  const dkkVal =
    baseCur === "dkk"
      ? parseFloat(raw)
      : parseFloat(raw) / (S.rates[baseCur] || 1);
  return S.cur === "dkk" ? dkkVal : dkkVal * (S.rates[S.cur] || 1);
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

export function boxPriceToGems(boxUsd) {
  const usd = Number(boxUsd) || 0;
  if (usd <= 0) return 0;

  const userCur = S.cur || "dkk";
  const rates = S.rates || { dkk: 1, eur: 0.134, usd: 0.155 };

  // Convert USD -> DKK -> userCur
  const dkkVal = usd / (rates.usd || 1);
  const boxInUserCur =
    userCur === "dkk" ? dkkVal : dkkVal * (rates[userCur] || 1);

  // Convert userCur -> gems using user's configured 20,000-gem bundle price
  const bundlePriceInUserCur = getGemBundlePriceInCur();
  return bundlePriceInUserCur > 0
    ? (boxInUserCur / bundlePriceInUserCur) * 20000
    : 0;
}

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
