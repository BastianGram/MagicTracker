import {
  $,
  S,
  ui,
  cur,
  save,
  touchSettings,
  onSavePush,
  switchUserState,
  setGemsPerDollarFromBundle,
  applySavedWinRateForEvent,
  applyTheme,
  sessionsFor,
  sessionPlatform,
  ARENA_EVENT_ENTRY,
  ARENA_FORMAT_LABELS,
} from "./state.js";
import {
  addCards,
  refreshSessions,
  backfillMissingImages,
  loadRates,
  fetchSealedBoxPrice,
} from "./scryfall.js";
import {
  fillCfg,
  pull,
  push,
  exportBackup,
  importBackup,
  onSyncRender,
  import17LandsCsv,
} from "./sync.js";
import {
  signIn,
  signUp,
  signInWithGoogle,
  signOut,
  setPassword,
  onAuthChange,
  renderAuthBar,
  openAuthModal,
  closeAuthModal,
} from "./auth.js";
import {
  renderDraftsView,
  renderOverview,
  renderCardsView,
  renderArenaEvView,
  renderSettingsView,
  renderModal,
  renderLandingHero,
  applyArenaPayout,
  syncSectionSwitchOrder,
} from "./views.js";

let isSignedIn = !!JSON.parse(localStorage.getItem("dvt-auth") || "null")?.uid;
applyTheme();
function normalizeTabForSection(section, tab) {
  if (tab === "settings") return "settings";
  if (section === "online" && tab === "cards") return "overview";
  if (section === "paper" && tab === "arena") return "overview";
  const valid = new Set(["overview", "drafts", "cards", "arena", "settings"]);
  return valid.has(tab) ? tab : "overview";
}

function syncUrlFromState() {
  if (renderLandingHero(isSignedIn)) return;

  const sec = S.section === "online" ? "online" : "paper";
  const tab = normalizeTabForSection(sec, S.tab || "overview");
  let path = tab === "settings" ? "/settings" : `/${sec}/${tab}`;
  if (tab === "drafts" && S.active) {
    path += `/${encodeURIComponent(S.active)}`;
  } else if (tab === "arena" && ui.arenaEvent) {
    path += `/${encodeURIComponent(ui.arenaEvent)}`;
  }

  const nextHash = `#${path}`;
  if (window.location.hash !== nextHash) {
    history.pushState(null, "", nextHash);
  }
}

function applyStateFromUrl() {
  const raw = window.location.hash.replace(/^#\/?/, "");
  if (!raw) return false;

  const parts = raw.split("/").map(decodeURIComponent);
  const validTabs = new Set([
    "overview",
    "drafts",
    "cards",
    "arena",
    "settings",
  ]);

  let sec = S.section === "online" ? "online" : "paper";
  let tab = parts[0];
  let sub = parts[1];

  if (parts[0] === "paper" || parts[0] === "online") {
    sec = parts[0];
    tab = parts[1] || "overview";
    sub = parts[2];
  } else if (tab === "arena") {
    sec = "online";
  } else if (tab === "cards") {
    sec = "paper";
  }

  if (!validTabs.has(tab)) return false;

  ui.guestDismissed = true;
  S.section = sec;
  S.tab = normalizeTabForSection(sec, tab);

  if (S.tab === "drafts") {
    S.active = sub || null;
  } else if (S.tab === "arena" && sub) {
    const validEvents = new Set(["premier", "quick", "traditional", "direct"]);
    if (validEvents.has(sub)) {
      ui.arenaEvent = sub;
      applySavedWinRateForEvent(sub);
    }
  }

  return true;
}

export function render() {
  if ($("#cur")) $("#cur").value = S.cur;

  if (renderLandingHero(isSignedIn)) {
    syncUrlFromState();
    renderModal();
    save();
    return;
  }

  S.section = S.section === "online" ? "online" : "paper";
  S.tab = normalizeTabForSection(S.section, S.tab || "overview");
  if (S.tab !== "settings") {
    ui.sectionTab[S.section] = S.tab;
  }
  ui.activeBySection[S.section] = S.active || null;

  const totalCardCount = sessionsFor("paper").reduce(
    (t, s) => t + s.cards.reduce((ct, c) => ct + c.qty, 0),
    0,
  );
  $("#cardsTabBadge").textContent = totalCardCount;

  syncSectionSwitchOrder();
  document.querySelectorAll(".section-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.section === S.section);
  });

  document.querySelectorAll(".tab-btn").forEach((b) => {
    const only = b.dataset.onlySection;
    if (only) {
      b.style.display = only === S.section ? "" : "none";
    }
    const on = b.dataset.tab === S.tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });

  $("#view-drafts").style.display = S.tab === "drafts" ? "" : "none";
  $("#view-overview").style.display = S.tab === "overview" ? "" : "none";
  $("#view-cards").style.display =
    S.section === "paper" && S.tab === "cards" ? "" : "none";
  $("#view-arena").style.display =
    S.section === "online" && S.tab === "arena" ? "" : "none";
  $("#view-settings").style.display = S.tab === "settings" ? "" : "none";

  if (S.tab === "drafts") {
    renderDraftsView();
  } else if (S.tab === "overview") {
    renderOverview();
  } else if (S.section === "paper" && S.tab === "cards") {
    renderCardsView(render);
  } else if (S.section === "online" && S.tab === "arena") {
    renderArenaEvView();
  } else if (S.tab === "settings") {
    renderSettingsView();
  }

  syncUrlFromState();
  renderModal();
  save();
}

onSavePush(push);
onSyncRender(render);
onAuthChange((auth) => {
  isSignedIn = !!auth;
  switchUserState(auth?.uid || null);
  renderAuthBar();
  fillCfg();
  render();
  applyTheme();
  if (auth) pull();
});
document.addEventListener("dvt:rerender", render);

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "authForm") return;
  e.preventDefault();
  const modal = $("#authModal");
  const mode = modal.dataset.mode || "signin";
  const email = $("#authEmail").value.trim();
  const password = $("#authPassword").value;
  const btn = $("#authSubmitBtn");
  const errEl = $("#authErr");

  btn.disabled = true;
  errEl.textContent = "";
  try {
    if (mode === "signup") await signUp(email, password);
    else await signIn(email, password);
    $("#authPassword").value = "";
    closeAuthModal();
  } catch (err) {
    errEl.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

function clearSessionsWhere(predicate, label) {
  const matching = S.sessions.filter(predicate);
  if (!matching.length) return;
  const n = matching.length;
  if (
    !confirm(
      `Delete all ${n} ${label}${n === 1 ? "" : "s"}? This can't be undone.`,
    )
  ) {
    return;
  }
  const now = Date.now();
  matching.forEach((x) => {
    S.del[x.id] = now;
  });
  S.sessions = S.sessions.filter((x) => !predicate(x));
  if (!S.sessions.find((x) => x.id === S.active)) S.active = null;
  render();
}

document.addEventListener("click", async (e) => {
  if (e.target.id === "cardModal") {
    ui.modalKey = null;
    renderModal();
    return;
  }
  if (e.target.id === "authModal") {
    closeAuthModal();
    return;
  }

  const t = e.target.closest("[data-act]");
  if (!t || t.tagName === "INPUT" || t.tagName === "SELECT") return;

  const a = t.dataset.act;
  const s = cur();

  if (a === "openAuth") {
    openAuthModal(t.dataset.mode || "signin");
  } else if (a === "closeAuth") {
    closeAuthModal();
  } else if (a === "googleSignIn") {
    const errEl = $("#authErr");
    t.disabled = true;
    errEl.textContent = "";
    try {
      await signInWithGoogle();
      closeAuthModal();
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      t.disabled = false;
    }
  } else if (a === "signOut") {
    signOut();
  } else if (a === "tryGuest") {
    ui.guestDismissed = true;
    S.tab = "overview";
    render();
  } else if (a === "section") {
    const nextSec = t.dataset.section === "online" ? "online" : "paper";
    const prevSec = S.section === "online" ? "online" : "paper";
    if (nextSec !== prevSec || S.tab === "settings") {
      if (S.tab !== "settings") {
        ui.sectionTab[prevSec] = S.tab;
      }
      ui.activeBySection[prevSec] = S.active || null;
      S.section = nextSec;
      S.tab = normalizeTabForSection(
        nextSec,
        S.tab === "overview" || S.tab === "drafts"
          ? S.tab
          : ui.sectionTab[nextSec] || "overview",
      );
      S.active = ui.activeBySection[nextSec] || null;
      ui.showAddForm = false;
      render();
    }
  } else if (a === "tab") {
    S.tab = normalizeTabForSection(S.section, t.dataset.tab);
    render();
  } else if (a === "goHome") {
    const pref = S.preferredSection === "online" ? "online" : "paper";
    S.section = pref;
    S.tab = "overview";
    S.active = null;
    ui.showAddForm = false;
    render();
  } else if (a === "chartMode") {
    S.chartMode = t.dataset.mode;
    render();
  } else if (a === "arenaOverviewFilter") {
    ui.arenaOverviewFilter = t.dataset.ev || "all";
    render();
  } else if (a === "openDraftFromOverview") {
    const target = S.sessions.find((x) => x.id === t.dataset.id);
    if (target) S.section = sessionPlatform(target);
    S.active = t.dataset.id;
    S.tab = "drafts";
    render();
  } else if (a === "new") {
    const id = "d" + Date.now();
    const isOnline = S.section === "online";
    const count = sessionsFor(isOnline ? "online" : "paper").length;
    if (isOnline) {
      const nextSess = {
        id,
        platform: "online",
        eventType: "premier",
        directUniverse: ui.arenaDirectUniverse || "uw",
        directBooster: ui.arenaDirectBooster || "play",
        name: ARENA_FORMAT_LABELS.premier,
        date: new Date().toISOString().slice(0, 10),
        entryGems: 1500,
        gemsWon: 0,
        packsWon: 0,
        boxesWon: 0,
        boxUsd: null,
        wins: 0,
        losses: 0,
        draws: 0,
        cards: [],
      };
      applyArenaPayout(nextSess);
      S.sessions.unshift(nextSess);
    } else {
      S.sessions.unshift({
        id,
        platform: "paper",
        name: "Draft " + (count + 1),
        date: new Date().toISOString().slice(0, 10),
        paidDkk: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        cards: [],
      });
    }
    S.active = id;
    S.tab = "drafts";
    render();
  } else if (a === "open") {
    S.active = t.dataset.id;
    render();
  } else if (a === "all") {
    S.active = "ALL";
    render();
  } else if (a === "backToDrafts") {
    S.active = null;
    ui.showAddForm = false;
    render();
  } else if (a === "toggleAddForm") {
    ui.showAddForm = !ui.showAddForm;
    render();
  } else if (a === "add") {
    addCards($, render);
  } else if (a === "refresh") {
    if (s) refreshSessions([s], $("#status2"), render);
  } else if (a === "refreshAll") {
    refreshSessions(sessionsFor("paper"), $("#statusAll"), render);
  } else if (a === "cacheImgs") {
    backfillMissingImages($, render, false);
  } else if (a === "flipCard") {
    e.stopPropagation();
    const k = t.dataset.key;
    if (ui.flipped.has(k)) ui.flipped.delete(k);
    else ui.flipped.add(k);
    render();
  } else if (a === "openModal") {
    ui.modalKey = t.dataset.key;
    ui.modalFace = 0;
    renderModal();
  } else if (a === "arenaEvent") {
    ui.arenaEvent = t.dataset.ev;
    applySavedWinRateForEvent(ui.arenaEvent);
    render();
  } else if (a === "flipModal") {
    ui.modalFace = ui.modalFace === 1 ? 0 : 1;
    renderModal();
  } else if (a === "closeModal") {
    ui.modalKey = null;
    renderModal();
  } else if (a === "jumpDraft") {
    ui.modalKey = null;
    S.section = "paper";
    S.active = t.dataset.id;
    S.tab = "drafts";
    render();
  } else if (a === "export") {
    exportBackup();
  } else if (a === "del") {
    s.cards.splice(+t.dataset.i, 1);
    render();
  } else if (a === "delsess") {
    if (confirm("Delete this draft?")) {
      S.del[s.id] = Date.now();
      S.sessions = S.sessions.filter((x) => x.id !== s.id);
      S.active = null;
      render();
    }
  } else if (a === "clearPaperData") {
    clearSessionsWhere(
      (x) => sessionPlatform(x) === "paper",
      "paper draft",
    );
  } else if (a === "clearOnlineData") {
    clearSessionsWhere(
      (x) => sessionPlatform(x) === "online",
      "online (Arena) draft",
    );
  } else if (a === "clearAllData") {
    clearSessionsWhere(() => true, "draft (paper and online)");
  } else if (a === "fetchArenaBoxPrice") {
    await triggerFetchArenaBoxPrice();
  } else if (a === "toggleTheme") {
    S.theme = (S.theme || "dark") === "dark" ? "light" : "dark";
    touchSettings();
    applyTheme();
    render();
  } else if (a === "setPassword") {
    const pw1 = prompt(
      "Choose a password (at least 6 characters). You'll sign in with your email and this password anywhere email/password sign-in is used, including the Arena Watcher tool.",
    );
    if (pw1 === null) return;
    if (pw1.length < 6) {
      alert("Password must be at least 6 characters.");
      return;
    }
    const pw2 = prompt("Confirm the password.");
    if (pw2 === null) return;
    if (pw1 !== pw2) {
      alert("Passwords didn't match. Try again.");
      return;
    }
    try {
      await setPassword(pw1);
      alert(
        "Password set. You can now sign in with your email and this password.",
      );
    } catch (err) {
      alert(err.message);
    }
  }
});

async function triggerFetchArenaBoxPrice() {
  const statusEl = $("#arenaBoxStatus");
  const setQuery = (ui.arenaDirectSet || "").trim();
  const boosterType = ui.arenaDirectBooster || "play";

  if (!setQuery) {
    if (statusEl)
      statusEl.textContent =
        "Enter a set name first (e.g. Foundations, Duskmourn).";
    return;
  }

  if (statusEl)
    statusEl.textContent = `Fetching ${boosterType} box price for "${setQuery}"...`;

  try {
    const res = await fetchSealedBoxPrice(setQuery, boosterType);
    ui.arenaDirectBoxUsd = Math.round(res.usd * 100) / 100;
    ui.arenaDirectUniverse = res.isUb ? "ub" : "uw";
    ui.arenaDirectBoxSource = `${res.productName} — TCGplayer ($${ui.arenaDirectBoxUsd})`;
    save();
    render();
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (ui.modalKey) {
      ui.modalKey = null;
      renderModal();
    }
    closeAuthModal();
  } else if (e.key === "Enter" && e.target?.dataset?.act === "arenaDirectSet") {
    e.preventDefault();
    ui.arenaDirectSet = e.target.value;
    triggerFetchArenaBoxPrice();
  }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  const a = t.dataset.act;
  if (!a) return;

  if (a === "cardSearch") {
    ui.search = t.value;
    render();
  } else if (a === "arenaWinRate") {
    const parsed = parseFloat(t.value);
    if (Number.isFinite(parsed)) {
      ui.arenaWinRate = Math.max(0, Math.min(100, parsed));
      renderArenaEvView(true);
    }
  } else if (a === "arenaPackVal") {
    ui.arenaPackVal = Math.max(0, parseFloat(t.value) || 0);
    renderArenaEvView(true);
  } else if (a === "arenaDraftCardsVal") {
    ui.arenaDraftCardsVal = Math.max(0, parseFloat(t.value) || 0);
    renderArenaEvView(true);
  } else if (a === "arenaDirectPoolVal") {
    ui.arenaDirectPoolVal = Math.max(0, parseFloat(t.value) || 0);
    renderArenaEvView(true);
  } else if (a === "arenaDirectBoxUsd") {
    ui.arenaDirectBoxUsd = Math.max(0, parseFloat(t.value) || 0);
    ui.arenaDirectBoxSource = "";
    renderArenaEvView(true);
  } else if (a === "arenaDirectSet") {
    ui.arenaDirectSet = t.value;
    const h2 = document.querySelector("#view-arena h2");
    if (h2) {
      const univ =
        ui.arenaDirectUniverse === "ub"
          ? "Universes Beyond"
          : "Universes Within";
      const s = ui.arenaDirectSet.trim();
      h2.textContent = `Arena Direct — ${univ}${s ? ` (${s})` : ""}`;
    }
  } else if (a === "arenaGemBundlePrice") {
    const val = parseFloat(t.value);
    if (val > 0) {
      setGemsPerDollarFromBundle(val);
    }
  }
});

document.addEventListener("change", (e) => {
  const t = e.target;
  const a = t.dataset.act;
  const s = cur();
  if (!a) return;

  if (a === "import") {
    importBackup(t.files[0]);
    t.value = "";
    return;
  }
  if (a === "cur") {
    S.cur = t.value;
    touchSettings();
  } else if (a === "import17lands") {
    import17LandsCsv(t.files[0], applyArenaPayout, render);
    t.value = "";
    return;
  } else if (a === "toggleUseMyWinrate") {
    S.useMyWinrate = t.checked;
    touchSettings();
    applySavedWinRateForEvent(ui.arenaEvent);
    save();
    render();
    return;
  } else if (a === "preferredSection") {
    S.preferredSection = t.value === "online" ? "online" : "paper";
    S.section = S.preferredSection;
    touchSettings();
    save();
    render();
  } else if (a === "qty")
    s.cards[+t.dataset.i].qty = Math.max(1, parseInt(t.value) || 1);
  else if (a === "foil") s.cards[+t.dataset.i].foil = t.checked;
  else if (a === "paid") s.paidDkk = Math.max(0, parseFloat(t.value) || 0);
  else if (a === "arenaSessionEventType" && s) {
    const prevDefault =
      s.eventType === "direct"
        ? s.directUniverse === "ub"
          ? 8000
          : 6000
        : (ARENA_EVENT_ENTRY[s.eventType] ?? 0);
    s.eventType = t.value;
    const nextDefault =
      s.eventType === "direct"
        ? s.directUniverse === "ub"
          ? 8000
          : 6000
        : (ARENA_EVENT_ENTRY[s.eventType] ?? 0);
    if ((s.entryGems || 0) === prevDefault) {
      s.entryGems = nextDefault;
    }
    s.name = ARENA_FORMAT_LABELS[s.eventType] || "Premier Draft";
    applyArenaPayout(s);
  } else if (a === "arenaSessionDirectUniverse" && s) {
    const prevDefault = s.directUniverse === "ub" ? 8000 : 6000;
    s.directUniverse = t.value === "ub" ? "ub" : "uw";
    if ((s.entryGems || 0) === prevDefault) {
      s.entryGems = s.directUniverse === "ub" ? 8000 : 6000;
    }
    applyArenaPayout(s);
  } else if (a === "arenaSessionDirectBooster" && s) {
    s.directBooster = t.value === "collector" ? "collector" : "play";
    applyArenaPayout(s);
  } else if (a === "entryGems" && s)
    s.entryGems = Math.max(0, parseInt(t.value, 10) || 0);
  else if (a === "boxUsd" && s) {
    const raw = t.value.trim();
    s.boxUsd = raw === "" ? null : Math.max(0, parseFloat(raw) || 0);
  } else if (a === "name") s.name = t.value || "Draft";
  else if (a === "date") s.date = t.value;
  else if (a === "cardFilter") ui.filter = t.value;
  else if (a === "cardSort") ui.sort = t.value;
  else if (a === "cardGroup") ui.group = t.checked;
  else if (a === "arenaPackVal") {
    ui.arenaPackVal = Math.max(0, parseFloat(t.value) || 0);
    renderArenaEvView(true);
    return;
  } else if (a === "arenaDefaultWr") {
    const evKey = t.dataset.ev;
    if (!S.arenaWinRates) S.arenaWinRates = {};
    const raw = t.value.trim();
    if (raw === "") {
      S.arenaWinRates[evKey] = null;
    } else {
      const num = Math.max(0, Math.min(100, parseFloat(raw) || 0));
      S.arenaWinRates[evKey] = num;
      t.value = num;
    }
    touchSettings();
    if (ui.arenaEvent === evKey) applySavedWinRateForEvent(evKey);
  } else if (a === "priceSource") {
    S.priceSource = t.value === "usd" ? "usd" : "eur";
    touchSettings();
    render();
    return;
  } else if (a === "arenaDraftCardsVal") {
    ui.arenaDraftCardsVal = Math.max(0, parseFloat(t.value) || 0);
    renderArenaEvView(true);
    return;
  } else if (a === "arenaDirectPoolVal") {
    ui.arenaDirectPoolVal = Math.max(0, parseFloat(t.value) || 0);
    renderArenaEvView(true);
    return;
  } else if (a === "arenaDirectUniverse") {
    ui.arenaDirectUniverse = t.value;
    ui.arenaDirectBoxSource = "";
    if (ui.arenaDirectBooster === "collector") {
      ui.arenaDirectBoxUsd = t.value === "ub" ? 375 : 250;
    } else {
      ui.arenaDirectBoxUsd = t.value === "ub" ? 160 : 125;
    }
    render();
    if (ui.arenaDirectSet?.trim()) triggerFetchArenaBoxPrice();
    return;
  } else if (a === "arenaDirectBooster") {
    ui.arenaDirectBooster = t.value;
    ui.arenaDirectBoxSource = "";
    if (t.value === "collector") {
      ui.arenaDirectBoxUsd = ui.arenaDirectUniverse === "ub" ? 375 : 250;
    } else {
      ui.arenaDirectBoxUsd = ui.arenaDirectUniverse === "ub" ? 160 : 125;
    }
    render();
    if (ui.arenaDirectSet?.trim()) triggerFetchArenaBoxPrice();
    return;
  } else if (a === "arenaDirectSet") {
    ui.arenaDirectSet = t.value;
    return;
  } else if (a === "arenaDirectBoxUsd") {
    ui.arenaDirectBoxUsd = Math.max(0, parseFloat(t.value) || 0);
    ui.arenaDirectBoxSource = "";
    renderArenaEvView(true);
    return;
  } else if (a === "arenaGemBundlePrice") {
    const val = parseFloat(t.value);
    if (val > 0) setGemsPerDollarFromBundle(val);
    else return;
  }
  render();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) pull();
});

window.addEventListener("popstate", () => {
  if (applyStateFromUrl()) render();
});

$("#setcode").value = S.lastSet || "";
renderAuthBar();
fillCfg();
applyStateFromUrl();
syncSectionSwitchOrder();
render();
loadRates(render);
pull();
