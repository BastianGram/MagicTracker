export const $ = (s) => document.querySelector(s);

const DEFAULT_RATES = { dkk: 1, eur: 0.134, usd: 0.155 };
let currentOwner = "guest";

function storageKey(uid) {
  return uid ? `dvt-user-${uid}` : "dvt-guest";
}

export const ARENA_FORMAT_LABELS = {
  premier: "Premier Draft",
  quick: "Quick Draft",
  traditional: "Traditional Draft",
  direct: "Arena Direct",
};

export function arenaSessionLabel(s) {
  const base = s?.name || ARENA_FORMAT_LABELS[s?.eventType] || "Premier Draft";
  if (s?.eventType !== "direct") return base;
  const univ = s.directUniverse === "ub" ? "UB" : "UW";
  const box = s.directBooster === "collector" ? "Collector" : "Play";
  return `${base} (${univ} · ${box})`;
}

export const ARENA_EVENT_ENTRY = {
  premier: 1500,
  quick: 750,
  traditional: 1500,
  direct: 6000,
};

export const sessionPlatform = (s) =>
  s?.platform === "online" ? "online" : "paper";

export function normalizeSession(s, rates = DEFAULT_RATES, curCode = "dkk") {
  s.platform = sessionPlatform(s);
  s.cards = Array.isArray(s.cards) ? s.cards : [];
  if (s.platform === "paper" && s.paidDkk === undefined) {
    s.paidDkk = (s.paid || 0) / (rates[curCode] || 1);
    delete s.paid;
  }
  if (s.platform === "online") {
    s.eventType = s.eventType || "premier";
    s.directUniverse = s.directUniverse === "ub" ? "ub" : "uw";
    s.directBooster = s.directBooster === "collector" ? "collector" : "play";
    s.entryGems = Number.isFinite(s.entryGems) ? s.entryGems : 0;
    s.gemsWon = Number.isFinite(s.gemsWon) ? s.gemsWon : 0;
    s.packsWon = Number.isFinite(s.packsWon) ? s.packsWon : 0;
    s.boxesWon = Number.isFinite(s.boxesWon) ? s.boxesWon : 0;
    s.boxUsd = Number.isFinite(s.boxUsd) ? s.boxUsd : null;
  }
  s.wins = Number.isFinite(s.wins) ? s.wins : 0;
  s.losses = Number.isFinite(s.losses) ? s.losses : 0;
  s.draws = Number.isFinite(s.draws) ? s.draws : 0;
  return s;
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
  next.preferredSection =
    next.preferredSection === "online" ? "online" : "paper";
  next.section = next.preferredSection;
  next.useMyWinrate = !!next.useMyWinrate;
  next.theme = next.theme || "dark";
  next.rates = next.rates || { ...DEFAULT_RATES };
  next.priceSource = next.priceSource || "eur";
  next.del = next.del || {};
  next.arenaWinRates = next.arenaWinRates || {
    direct: null,
    premier: null,
    quick: null,
    traditional: null,
  };

  next.arenaEntryCurrency = next.arenaEntryCurrency === "usd" ? "usd" : "gems";
  next.arenaPackVal = Number.isFinite(next.arenaPackVal)
    ? next.arenaPackVal
    : 20;
  next.arenaDraftCardsVal = Number.isFinite(next.arenaDraftCardsVal)
    ? next.arenaDraftCardsVal
    : null;
  next.arenaDirectPoolVal = Number.isFinite(next.arenaDirectPoolVal)
    ? next.arenaDirectPoolVal
    : null;
  next.arenaIncludePlayIn = next.arenaIncludePlayIn !== false;
  next.arenaDirectUniverse = next.arenaDirectUniverse === "ub" ? "ub" : "uw";
  next.arenaDirectBooster =
    next.arenaDirectBooster === "collector" ? "collector" : "play";
  next.arenaDirectSet = next.arenaDirectSet || "";
  next.arenaDirectBoxUsd = Number.isFinite(next.arenaDirectBoxUsd)
    ? next.arenaDirectBoxUsd
    : 130;
  next.arenaDirectBoxSource = next.arenaDirectBoxSource || "";
  next.arenaGemsPerDollar = Number.isFinite(next.arenaGemsPerDollar)
    ? next.arenaGemsPerDollar
    : 200;
  next.cardFilter = next.cardFilter || "all";
  next.cardSort = next.cardSort || "price-desc";
  next.cardGroup = next.cardGroup !== false;
  next.updatedAt = Number.isFinite(next.updatedAt) ? next.updatedAt : 0;

  next.sessions = Array.isArray(next.sessions) ? next.sessions : [];
  next.sessions.forEach((s) => normalizeSession(s, next.rates, next.cur));
  return next;
}

// Settings persisted per-user to localStorage and synced across devices.
export const SETTINGS_KEYS = [
  "theme",
  "cur",
  "priceSource",
  "useMyWinrate",
  "preferredSection",
  "arenaWinRates",
  "arenaEntryCurrency",
  "arenaPackVal",
  "arenaDraftCardsVal",
  "arenaDirectPoolVal",
  "arenaIncludePlayIn",
  "arenaDirectUniverse",
  "arenaDirectBooster",
  "arenaDirectSet",
  "arenaDirectBoxUsd",
  "arenaDirectBoxSource",
  "arenaGemsPerDollar",
  "cardFilter",
  "cardSort",
  "cardGroup",
];

// Determine initial owner from saved auth session
let initialUid = null;
try {
  const savedAuth = JSON.parse(localStorage.getItem("dvt-auth") || "null");
  initialUid = savedAuth?.uid || null;
} catch (e) {}
currentOwner = initialUid || "guest";

export const S = readStateFor(initialUid);

export const sessionsFor = (section = S.section || "paper") =>
  S.sessions.filter((s) => sessionPlatform(s) === section);

export function getActualArenaWinRate(evKey) {
  const matching = sessionsFor("online").filter(
    (s) => (s.eventType || "premier") === evKey,
  );
  let wins = 0;
  let total = 0;
  for (const s of matching) {
    const w = s.wins || 0;
    const l = s.losses || 0;
    const d = s.draws || 0;
    wins += w;
    total += w + l + d;
  }
  if (total === 0) return null;
  return Math.round((wins / total) * 1000) / 10;
}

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
  ui.sectionTab = { paper: "overview", online: "overview" };
  ui.activeBySection = { paper: null, online: null };
  ui.arenaOverviewFilter = "all";
  save(true);
}

// Settings-backed fields live on S (persisted + synced per-user); these
// getters/setters let the rest of the app keep reading/writing them as
// ui.xxx without change, while saving them wherever S is saved.
function setS(key, v) {
  S[key] = v;
  touchSettings();
  save();
}

export const ui = {
  search: "",
  flipped: new Set(),
  modalKey: null,
  modalFace: 0,
  autoBackfillTried: false,
  guestDismissed: false,
  sectionTab: { paper: "overview", online: "overview" },
  activeBySection: { paper: null, online: null },
  arenaOverviewFilter: "all",
  arenaEvent: "direct",
  arenaWinRates: {
    direct: null,
    premier: null,
    quick: null,
    traditional: null,
  },
  arenaWinRate: 50,

  get filter() {
    return S.cardFilter;
  },
  set filter(v) {
    setS("cardFilter", v);
  },
  get sort() {
    return S.cardSort;
  },
  set sort(v) {
    setS("cardSort", v);
  },
  get group() {
    return S.cardGroup;
  },
  set group(v) {
    setS("cardGroup", !!v);
  },

  get arenaEntryCurrency() {
    return S.arenaEntryCurrency;
  },
  set arenaEntryCurrency(v) {
    setS("arenaEntryCurrency", v);
  },

  get arenaPackVal() {
    return S.arenaPackVal;
  },
  set arenaPackVal(v) {
    setS("arenaPackVal", v);
  },

  get arenaDraftCardsVal() {
    return S.arenaDraftCardsVal ?? this.arenaPackVal * 3;
  },
  set arenaDraftCardsVal(v) {
    setS("arenaDraftCardsVal", v);
  },

  get arenaDirectPoolVal() {
    return S.arenaDirectPoolVal ?? this.arenaPackVal * 6;
  },
  set arenaDirectPoolVal(v) {
    setS("arenaDirectPoolVal", v);
  },

  get arenaIncludePlayIn() {
    return S.arenaIncludePlayIn;
  },
  set arenaIncludePlayIn(v) {
    setS("arenaIncludePlayIn", !!v);
  },

  get arenaDirectUniverse() {
    return S.arenaDirectUniverse;
  }, // 'uw' (6,000 gems) or 'ub' (8,000 gems)
  set arenaDirectUniverse(v) {
    setS("arenaDirectUniverse", v);
  },

  get arenaDirectBooster() {
    return S.arenaDirectBooster;
  }, // 'play' or 'collector'
  set arenaDirectBooster(v) {
    setS("arenaDirectBooster", v);
  },

  get arenaDirectSet() {
    return S.arenaDirectSet;
  }, // e.g. "Lorwyn Eclipsed", "Final Fantasy"
  set arenaDirectSet(v) {
    setS("arenaDirectSet", v);
  },

  get arenaDirectBoxUsd() {
    return S.arenaDirectBoxUsd;
  }, // Physical booster box value in USD ($)
  set arenaDirectBoxUsd(v) {
    setS("arenaDirectBoxUsd", v);
  },

  get arenaDirectBoxSource() {
    return S.arenaDirectBoxSource;
  }, // Populated when fetched from TCGplayer/TCGCSV
  set arenaDirectBoxSource(v) {
    setS("arenaDirectBoxSource", v);
  },

  get arenaGemsPerDollar() {
    return S.arenaGemsPerDollar;
  }, // 20,000 gems = $100 bundle -> 200 gems/$
  set arenaGemsPerDollar(v) {
    setS("arenaGemsPerDollar", v);
  },
};

export function applySavedWinRateForEvent(evKey) {
  if (S?.useMyWinrate) {
    const actual = getActualArenaWinRate(evKey);
    if (actual !== null) {
      ui.arenaWinRate = actual;
      return;
    }
  }
  const saved = S?.arenaWinRates?.[evKey];
  ui.arenaWinRate =
    typeof saved === "number" && Number.isFinite(saved) ? saved : 50;
}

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
export const cur = () =>
  S.sessions.find(
    (s) => s.id === S.active && sessionPlatform(s) === (S.section || "paper"),
  );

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
  const payload =
    sessionPlatform(s) === "online"
      ? [
          s.platform,
          s.eventType,
          s.directUniverse || "uw",
          s.directBooster || "play",
          s.name,
          s.date,
          s.entryGems || 0,
          s.gemsWon || 0,
          s.packsWon || 0,
          s.boxesWon || 0,
          s.boxUsd ?? null,
          s.wins || 0,
          s.losses || 0,
          s.draws || 0,
        ]
      : [
          s.name,
          s.date,
          s.paidDkk,
          s.wins || 0,
          s.losses || 0,
          s.draws || 0,
          s.cards,
        ];
  const j = JSON.stringify(payload);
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

// Marks S's settings as changed "now", for last-write-wins merging across
// devices (see sync.js). Only call this when an actual setting changes —
// not on every save(), which also fires for session edits and on initial
// load, where bumping it would make freshly-loaded local settings look
// newer than genuinely newer settings saved from another device.
export function touchSettings() {
  S.updatedAt = Date.now();
}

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

export function signedGems(n) {
  const rounded = Math.round(n);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded).toLocaleString()} gems`;
}

export function gemsToUserPriceStr(gems, signedMode = false) {
  const bundlePrice = getGemBundlePriceInCur();
  const userCost = (gems / 20000) * bundlePrice;
  return signedMode ? signed(userCost) : money(userCost);
}

export function arenaSessionValueGems(s) {
  const packVal = Number(ui.arenaPackVal) || 0;
  const boxes = s.boxesWon || 0;
  const boxGems =
    boxes > 0 ? boxPriceToGems(s.boxUsd ?? ui.arenaDirectBoxUsd) : 0;
  return (s.gemsWon || 0) + (s.packsWon || 0) * packVal + boxes * boxGems;
}

export function arenaSessionNetGems(s) {
  return arenaSessionValueGems(s) - (s.entryGems || 0);
}
