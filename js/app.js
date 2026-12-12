import {
  $,
  S,
  ui,
  cur,
  save,
  onSavePush,
  switchUserState,
  setGemsPerDollarFromBundle,
  applySavedWinRateForEvent,
  applyTheme,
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
} from "./sync.js";
import {
  signIn,
  signUp,
  signInWithGoogle,
  signOut,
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
} from "./views.js";

let isSignedIn = !!JSON.parse(localStorage.getItem("dvt-auth") || "null")?.uid;
applyTheme();
function syncUrlFromState() {
  if (renderLandingHero(isSignedIn)) return;

  let path = `/${S.tab || "overview"}`;
  if (S.tab === "drafts" && S.active) {
    path += `/${encodeURIComponent(S.active)}`;
  } else if (S.tab === "arena" && ui.arenaEvent) {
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

  const [tab, sub] = raw.split("/").map(decodeURIComponent);
  const validTabs = new Set([
    "overview",
    "drafts",
    "cards",
    "arena",
    "settings",
  ]);
  if (!validTabs.has(tab)) return false;

  ui.guestDismissed = true;
  S.tab = tab;

  if (tab === "drafts") {
    S.active = sub || null;
  } else if (tab === "arena" && sub) {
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

  const totalCardCount = S.sessions.reduce(
    (t, s) => t + s.cards.reduce((ct, c) => ct + c.qty, 0),
    0,
  );
  $("#cardsTabBadge").textContent = totalCardCount;

  document.querySelectorAll(".tab-btn").forEach((b) => {
    const on = b.dataset.tab === S.tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });

  $("#view-drafts").style.display = S.tab === "drafts" ? "" : "none";
  $("#view-overview").style.display = S.tab === "overview" ? "" : "none";
  $("#view-cards").style.display = S.tab === "cards" ? "" : "none";
  $("#view-arena").style.display = S.tab === "arena" ? "" : "none";
  $("#view-settings").style.display = S.tab === "settings" ? "" : "none";

  if (S.tab === "drafts") {
    renderDraftsView();
  } else if (S.tab === "overview") {
    renderOverview();
  } else if (S.tab === "cards") {
    renderCardsView(render);
  } else if (S.tab === "arena") {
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
  } else if (a === "tab") {
    S.tab = t.dataset.tab;
    render();
  } else if (a === "chartMode") {
    S.chartMode = t.dataset.mode;
    render();
  } else if (a === "openDraftFromOverview") {
    S.active = t.dataset.id;
    S.tab = "drafts";
    render();
  } else if (a === "new") {
    const id = "d" + Date.now();
    S.sessions.unshift({
      id,
      name: "Draft " + (S.sessions.length + 1),
      date: new Date().toISOString().slice(0, 10),
      paidDkk: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      cards: [],
    });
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
    refreshSessions(S.sessions, $("#statusAll"), render);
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
  } else if (a === "fetchArenaBoxPrice") {
    await triggerFetchArenaBoxPrice();
  } else if (a === "toggleTheme") {
    S.theme = (S.theme || "dark") === "dark" ? "light" : "dark";
    applyTheme();
    render();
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
    ui.arenaWinRate = parseInt(t.value, 10) || 50;
    const lbl = $("#arenaWrLabel");
    if (lbl) lbl.textContent = `${ui.arenaWinRate}%`;
    renderArenaEvView(true);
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
  if (a === "cur") S.cur = t.value;
  else if (a === "qty")
    s.cards[+t.dataset.i].qty = Math.max(1, parseInt(t.value) || 1);
  else if (a === "foil") s.cards[+t.dataset.i].foil = t.checked;
  else if (a === "paid") s.paidDkk = Math.max(0, parseFloat(t.value) || 0);
  else if (a === "name") s.name = t.value || "Draft";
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
    if (ui.arenaEvent === evKey) applySavedWinRateForEvent(evKey);
  } else if (a === "priceSource") {
    S.priceSource = t.value === "usd" ? "usd" : "eur";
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
render();
loadRates(render);
pull();
