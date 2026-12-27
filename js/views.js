import {
  $,
  S,
  ui,
  esc,
  money,
  signed,
  cls,
  cur,
  unit,
  paidIn,
  val,
  cardImgUrl,
  save,
  getGemBundlePriceInCur,
  boxPriceToGems,
  sessionsFor,
  sessionPlatform,
  signedGems,
  gemsToUserPriceStr,
  arenaSessionValueGems,
  arenaSessionNetGems,
  ARENA_FORMAT_LABELS,
  arenaSessionLabel,
  getActualArenaWinRate,
} from "./state.js";
import { backfillMissingImages } from "./scryfall.js";
import { getAuth } from "./auth.js";

function formatRecord(s, includePct = false) {
  const w = s.wins || 0;
  const l = s.losses || 0;
  const d = s.draws || 0;
  const total = w + l + d;
  if (!total) return "–";
  const base = `${w}–${l}${d ? `–${d}` : ""}`;
  if (!includePct) return base;
  const pct = Math.round((w / total) * 100);
  return `${base} (${pct}%)`;
}

function buildArenaEvChartSvg(evKey, currentWr, isDirect) {
  const pts = [];
  for (let wr = 30; wr <= 80; wr += 1) {
    const r = calcArenaEv(evKey, wr);
    pts.push({ wr, net: r.expNetGems });
  }
  const curRes = calcArenaEv(evKey, currentWr);

  const W = 760,
    H = 220,
    padL = 68,
    padR = 20,
    padT = 18,
    padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = [...pts.map((p) => p.net), curRes.expNetGems, 0];
  let minY = Math.min(...allVals);
  let maxY = Math.max(...allVals);
  const span = Math.max(200, maxY - minY);
  minY -= span * 0.1;
  maxY += span * 0.1;

  const xAt = (wr) => padL + ((wr - 30) / 50) * plotW;
  const yAt = (v) => padT + plotH - ((v - minY) / (maxY - minY)) * plotH;

  const zeroY = yAt(0);
  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((t) => {
      const yVal = minY + (maxY - minY) * t;
      const y = yAt(yVal);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--bd)" stroke-dasharray="3,3"/>
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="11">${Math.round(yVal).toLocaleString()}g</text>`;
    })
    .join("");

  const zeroLine = `<line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="var(--mut)" stroke-width="1.25" opacity="0.7"/>`;

  const xLabels = [30, 40, 50, 60, 70, 80]
    .map(
      (wr) =>
        `<text x="${xAt(wr).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--mut)" font-size="11">${wr}%</text>`,
    )
    .join("");

  const lineCoords = pts
    .map((p) => `${xAt(p.wr).toFixed(1)},${yAt(p.net).toFixed(1)}`)
    .join(" ");

  const clampedWr = Math.max(30, Math.min(80, currentWr));
  const curX = xAt(clampedWr).toFixed(1);
  const curY = yAt(curRes.expNetGems).toFixed(1);

  const guideDots = pts
    .filter((p) => p.wr % 2 === 0)
    .map(
      (p) =>
        `<circle cx="${xAt(p.wr).toFixed(1)}" cy="${yAt(p.net).toFixed(1)}" r="2.5" fill="var(--acc)" opacity="0.35" pointer-events="none"/>`,
    )
    .join("");

  return `
    <div id="arenaEvChartWrap" class="chart-wrap" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--bd);user-select:none">
      <div id="arenaEvTip" class="chart-tip"></div>
      <svg id="arenaEvSvg" class="chart-svg" viewBox="0 0 ${W} ${H}" style="cursor:ew-resize;touch-action:none" role="img" aria-label="Expected net value by game win rate — drag point to adjust">
        ${gridLines}
        ${zeroLine}
        <polyline fill="none" stroke="var(--acc)" stroke-width="2.5" points="${lineCoords}" pointer-events="none"/>
        <line id="arenaEvGuideLine" x1="${curX}" y1="${padT}" x2="${curX}" y2="${padT + plotH}" stroke="var(--acc)" stroke-dasharray="3,3" opacity="0.65" pointer-events="none"/>
        ${guideDots}
        <g id="arenaEvHandle" style="cursor:grab">
          <circle cx="${curX}" cy="${curY}" r="14" fill="var(--acc)" opacity="0.16"/>
          <circle cx="${curX}" cy="${curY}" r="6.5" fill="var(--acc)" stroke="var(--bg, #12161b)" stroke-width="2"/>
        </g>
        ${xLabels}
      </svg>
      <div class="chart-legend">
        <span><i class="legend-dot" style="background:var(--acc)"></i>Expected Net EV (<b id="arenaLegendWr">${currentWr}%</b> WR: <span id="arenaLegendVal">${signedGems(curRes.expNetGems)}${isDirect ? ` / ${gemsToUserPriceStr(curRes.expNetGems, true)}` : ""}</span>)</span>
        <span><i class="legend-dot" style="background:var(--mut)"></i>Drag point or click curve to adjust win rate</span>
      </div>
    </div>
  `;
}

function recordClass(s) {
  const w = s.wins || 0;
  const l = s.losses || 0;
  if (w > l) return "pos";
  if (l > w) return "neg";
  return "";
}

export function renderLandingHero(isSignedIn) {
  let hero = $("#landingHero");
  if (!hero) {
    hero = document.createElement("section");
    hero.id = "landingHero";
    hero.className = "card";
    hero.style.cssText = "text-align:center;padding:44px 24px;margin:24px 0";
    const host = document.querySelector("main") || document.body;
    const header = host.querySelector("header");
    if (header) header.insertAdjacentElement("afterend", hero);
    else host.prepend(hero);
  }

  const showLanding =
    !isSignedIn && S.sessions.length === 0 && !ui.guestDismissed;
  const nav = $("#sectionNav");
  const switcher = $("#sectionSwitch");
  const rateNote = $("#rate");

  if (!showLanding) {
    hero.style.display = "none";
    if (nav) nav.style.display = "";
    if (switcher) switcher.style.display = "";
    if (rateNote) rateNote.style.display = "";
    return false;
  }

  hero.style.display = "";
  if (nav) nav.style.display = "none";
  if (switcher) switcher.style.display = "none";
  if (rateNote) rateNote.style.display = "none";
  $("#view-drafts").style.display = "none";
  $("#view-overview").style.display = "none";
  $("#view-cards").style.display = "none";
  $("#view-arena").style.display = "none";
  $("#view-settings").style.display = "none";

  hero.innerHTML = `
    <h2 style="font-size:24px;margin-bottom:10px">Track Your MTG Draft Value &amp; Win Rate</h2>
    <p style="color:var(--mut);max-width:540px;margin:0 auto 24px">
      Switch seamlessly between <b>Paper Magic</b> (live Scryfall card prices &amp; collection gallery) and <b>Online (Arena)</b> (draft gem tracking &amp; Arena EV calculator).
    </p>
    <div class="stats" style="justify-content:center;margin-bottom:26px">
      <span>Paper Magic<b>Scryfall Prices &amp; My Cards</b></span>
      <span>Online (Arena)<b>Draft Gems &amp; Arena EV</b></span>
      <span>Cloud Sync<b>Saved to Your Account</b></span>
    </div>
    <div class="row-flex" style="justify-content:center;gap:10px;flex-wrap:wrap">
      <button type="button" class="primary" data-act="googleSignIn">Continue with Google</button>
      <button type="button" data-act="openAuth" data-mode="signin">Sign in / Create account</button>
      <button type="button" data-act="tryGuest">Try without signing in</button>
    </div>
  `;
  return true;
}

export function syncSectionSwitchOrder() {
  const switcher = $("#sectionSwitch");
  if (!switcher) return;

  const paperBtn = switcher.querySelector(
    '[data-section="paper"], [data-sec="paper"]',
  );
  const onlineBtn = switcher.querySelector(
    '[data-section="online"], [data-sec="online"]',
  );
  if (!paperBtn || !onlineBtn) return;

  const first = S.preferredSection === "online" ? onlineBtn : paperBtn;
  const second = S.preferredSection === "online" ? paperBtn : onlineBtn;

  switcher.appendChild(first);
  switcher.appendChild(second);
}

export function renderSettingsView() {
  const host = $("#view-settings");
  if (!host) return;

  const curCode = (S.cur || "dkk").toUpperCase();
  const bundlePrice = getGemBundlePriceInCur();
  const useMyWr = !!S.useMyWinrate;
  const auth = getAuth();
  const wrValFor = (evKey) => {
    if (useMyWr) {
      const actual = getActualArenaWinRate(evKey);
      return actual !== null ? actual : (S.arenaWinRates?.[evKey] ?? "");
    }
    return S.arenaWinRates?.[evKey] ?? "";
  };

  host.innerHTML = `
    <section class="card">
      <h2>General Settings</h2>
      <div class="row-flex" style="margin:14px 0 4px;flex-wrap:wrap;gap:14px;align-items:end">
        <label style="max-width:200px">
          Display Currency
          <select id="cur" data-act="cur">
            <option value="dkk" ${S.cur === "dkk" ? "selected" : ""}>DKK (kr)</option>
            <option value="eur" ${S.cur === "eur" ? "selected" : ""}>EUR (€)</option>
            <option value="usd" ${S.cur === "usd" ? "selected" : ""}>USD ($)</option>
          </select>
        </label>

        <label style="max-width:200px">
          Default Platform
          <select id="preferredSection" data-act="preferredSection">
            <option value="paper" ${(S.preferredSection || "paper") === "paper" ? "selected" : ""}>Paper Magic</option>
            <option value="online" ${S.preferredSection === "online" ? "selected" : ""}>Online (Arena)</option>
          </select>
        </label>

        <div style="display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--mut);max-width:160px">
          <span>Theme</span>
          <button type="button" data-act="toggleTheme">
            ${(S.theme || "dark") === "dark" ? "Dark Mode" : "Light Mode"}
          </button>
        </div>
      </div>
    </section>

    <section class="card">
      <h2>Paper Magic</h2>
      <div class="row-flex" style="margin:14px 0 4px;flex-wrap:wrap;gap:14px;align-items:end">
        <label style="max-width:220px">
          Price Source (Cards &amp; Boxes)
          <select id="priceSource" data-act="priceSource">
            <option value="eur" ${(S.priceSource || "eur") === "eur" ? "selected" : ""}>Cardmarket (EUR)</option>
            <option value="usd" ${S.priceSource === "usd" ? "selected" : ""}>TCGplayer (USD)</option>
          </select>
        </label>
        <button type="button" id="cacheImgsBtn" data-act="cacheImgs">Cache Missing Card Images</button>
      </div>
    </section>

    <section class="card">
      <h2>Online (Arena)</h2>
      <div class="row-flex" style="margin:14px 0;flex-wrap:wrap;gap:14px;align-items:end">
        <label style="max-width:190px">
          Price for 20,000 Gems (${curCode})
          <input type="number" min="1" max="100000" step="1" value="${bundlePrice}" data-act="arenaGemBundlePrice">
        </label>

        <label style="max-width:170px">
          Default Pack Value (gems)
          <input type="number" min="0" max="10000" step="10" value="${ui.arenaPackVal}" data-act="arenaPackVal">
        </label>
      </div>
      <small id="gemRatePreview" style="color:var(--mut)">
        Equals <b>${Math.round(ui.arenaGemsPerDollar)} gems</b> per $1 USD
      </small>

      <h3 style="font-size:14px;margin:18px 0 6px;color:var(--tx)">Expected Arena Win Rates (%)</h3>
      <label style="display:inline-flex;flex-direction:row;align-items:center;gap:8px;margin:6px 0 10px;cursor:pointer;color:var(--tx)">
        <input type="checkbox" ${useMyWr ? "checked" : ""} data-act="toggleUseMyWinrate" style="width:auto;margin:0">
        <span>Use my winrate</span>
      </label>
      <div class="row-flex" style="margin:4px 0 12px;flex-wrap:wrap;gap:14px;align-items:end">
        <label style="max-width:155px">
          Arena Direct
          <input type="number" min="0" max="100" step="0.5" placeholder="50" value="${wrValFor("direct")}" ${useMyWr ? "disabled" : ""} data-act="arenaDefaultWr" data-ev="direct">
        </label>
        <label style="max-width:155px">
          Premier Draft
          <input type="number" min="0" max="100" step="0.5" placeholder="50" value="${wrValFor("premier")}" ${useMyWr ? "disabled" : ""} data-act="arenaDefaultWr" data-ev="premier">
        </label>
        <label style="max-width:155px">
          Quick Draft
          <input type="number" min="0" max="100" step="0.5" placeholder="50" value="${wrValFor("quick")}" ${useMyWr ? "disabled" : ""} data-act="arenaDefaultWr" data-ev="quick">
        </label>
        <label style="max-width:155px">
          Traditional Draft
          <input type="number" min="0" max="100" step="0.5" placeholder="50" value="${wrValFor("traditional")}" ${useMyWr ? "disabled" : ""} data-act="arenaDefaultWr" data-ev="traditional">
        </label>
      </div>
      <small class="help-text">
        ${
          useMyWr
            ? "Automatically sets each event's starting win rate in the Arena EV calculator from your logged match history (falls back to 50% if an event has no logged matches)."
            : "Sets the starting win-rate position for each event in the Arena EV calculator (defaults to 50% if blank)."
        }
      </small>
      <div class="row-flex" style="margin-top:14px;flex-wrap:wrap;gap:10px">
        <button type="button" onclick="this.nextElementSibling.click()">Import 17Lands CSV</button>
        <input type="file" accept=".csv,text/csv" data-act="import17lands" style="display:none">
      </div>
    </section>

    <section class="card">
      <h2>Account</h2>
      ${
        auth?.uid
          ? `
            <p class="help-text" style="margin:0 0 12px">Signed in as <b>${esc(auth.email)}</b>.</p>
            <div class="row-flex" style="flex-wrap:wrap;gap:10px">
              <button type="button" data-act="setPassword">Set / Change Password</button>
            </div>
            <small class="help-text" style="display:block;margin-top:10px">
              Lets you sign in with your email and a password instead of Google &mdash; needed for the Arena Watcher tool below, which only supports email/password sign-in.
            </small>
          `
          : `<p class="help-text" style="margin:0">Sign in (top right) to sync your data across devices and use the Arena Watcher tool.</p>`
      }
    </section>

    <section class="card">
      <h2>Auto-Tracking (Windows)</h2>
      <p class="help-text" style="margin:0 0 12px">
        A small background tool that starts with Windows, watches MTG Arena while you play and syncs Premier/Quick/Traditional Draft and Arena Direct results to this account automatically &mdash; no manual entry.
      </p>
      <div class="row-flex" style="flex-wrap:wrap;gap:10px;align-items:center">
        <button type="button" class="primary" onclick="this.nextElementSibling.click()">Download Arena Watcher (.exe)</button>
        <a href="downloads/MagicTrackerArenaWatcher.exe" download style="display:none"></a>
        <a href="https://github.com/BastianGram/MagicTracker/blob/main/arena-watcher/README.md" target="_blank" rel="noopener">Setup instructions</a>
      </div>
      <small class="help-text" style="display:block;margin-top:10px">
        Requires Windows. Before running it, enable <b>Options &rarr; Account &rarr; Detailed Logs (Plugin Support)</b> in Arena, then sign in with your MagicTracker email/password when it asks (Google sign-in isn&rsquo;t supported there). You only do this once, and can delete the downloaded file afterwards.
      </small>
    </section>

    <section class="card">
      <h2>Data &amp; Backups</h2>
      <div class="row-flex" style="margin-top:12px;flex-wrap:wrap;gap:10px">
        <button type="button" data-act="export">Export Backup (JSON)</button>
        <label class="btn" style="cursor:pointer">
          Import Backup
          <input type="file" accept=".json,application/json" data-act="import" style="display:none">
        </label>
      </div>
    </section>

    <section class="card">
      <h2>Danger Zone</h2>
      <p class="help-text" style="margin:0 0 12px">
        Permanently deletes drafts. This can&rsquo;t be undone &mdash; export a backup first if you want one. Signed in, the deletion also syncs to your account on other devices.
      </p>
      <div class="row-flex" style="flex-wrap:wrap;gap:10px">
        <button type="button" data-act="clearPaperData">Clear Paper Data (${sessionsFor("paper").length})</button>
        <button type="button" data-act="clearOnlineData">Clear Online Data (${sessionsFor("online").length})</button>
        <button type="button" data-act="clearAllData" style="border-color:var(--neg);color:var(--neg)">Clear All Data (${S.sessions.length})</button>
      </div>
    </section>
  `;
}

export function buildAllCards(groupIdentical = true) {
  const map = new Map();
  sessionsFor("paper").forEach((s) => {
    s.cards.forEach((c) => {
      const u = unit(c);
      const key = groupIdentical
        ? `${c.id}|${c.foil ? 1 : 0}`
        : `${s.id}|${c.id}|${c.foil ? 1 : 0}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          id: c.id,
          name: c.name,
          set: c.set,
          num: c.num,
          foil: !!c.foil,
          img: c.img || null,
          img2: c.img2 || null,
          qty: 0,
          unitPrice: u,
          totalPrice: 0,
          latestDate: s.date || "",
          drafts: [],
        });
      }
      const item = map.get(key);
      item.qty += c.qty;
      if (u != null) {
        item.unitPrice = u;
        item.totalPrice += u * c.qty;
      }
      if (!item.img && c.img) item.img = c.img;
      if (!item.img2 && c.img2) item.img2 = c.img2;
      if ((s.date || "") > item.latestDate) item.latestDate = s.date || "";
      const existingDraft = item.drafts.find((d) => d.id === s.id);
      if (existingDraft) {
        existingDraft.qty += c.qty;
      } else {
        item.drafts.push({ id: s.id, name: s.name, date: s.date, qty: c.qty });
      }
    });
  });
  return [...map.values()];
}

const formatPacks = (p) => {
  const n = Number(p) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
};

export function applyArenaPayout(s) {
  if (!s || sessionPlatform(s) !== "online") return null;
  const ev = getArenaEventDef(s.eventType || "premier", {
    arenaDirectUniverse: s.directUniverse || "uw",
    arenaDirectBooster: s.directBooster || "play",
    arenaDirectSet: s.name || "",
  });
  const maxTierWins = ev.tiers[ev.tiers.length - 1]?.wins ?? 0;
  const clampedWins = Math.min(maxTierWins, Math.max(0, s.wins || 0));
  const tier = ev.tiers.find((t) => t.wins === clampedWins) ||
    ev.tiers[ev.tiers.length - 1] || {
      gems: 0,
      packs: 0,
      boxes: 0,
    };
  s.gemsWon = tier.gems || 0;
  s.packsWon = tier.packs || 0;
  s.boxesWon = tier.boxes || 0;
  return { ev, tier, maxTierWins };
}

function matchRecordCardHtml(s, maxWins = 99) {
  const w = s.wins || 0;
  const l = s.losses || 0;
  const dr = s.draws || 0;
  const mTotal = w + l + dr;
  const mPct = mTotal > 0 ? Math.round((w / mTotal) * 100) + "%" : "–";
  const isOnline = sessionPlatform(s) === "online";
  return `
    <div class="card" style="margin-top:16px">
      <div class="section-head">
        <h2>Match Record</h2>
        <span id="recSummaryBadge" class="${recordClass(s)}" style="font-weight:700;font-size:15px">${formatRecord(s, true)}</span>
      </div>
      <div class="row-flex" style="margin-bottom:14px">
        <label style="max-width:110px">Wins<input type="number" min="0" max="${maxWins}" value="${w}" data-rec="wins"></label>
        <label style="max-width:110px">Losses<input type="number" min="0" max="99" value="${l}" data-rec="losses"></label>
        <label style="max-width:110px">Draws<input type="number" min="0" max="99" value="${dr}" data-rec="draws"></label>
      </div>
      <div class="stats">
        <span>Record<b id="recStatText" class="${recordClass(s)}">${formatRecord(s)}</b></span>
        <span>Win Rate<b id="recStatPct" class="${recordClass(s)}">${mPct}</b></span>
        <span>Matches Played<b id="recStatTotal">${mTotal}</b></span>
      </div>
      ${isOnline ? `<small class="help-text">Gems and packs won are automatically looked up from your Wins and Event Format.</small>` : ""}
    </div>
  `;
}

function updateOnlineLiveStats(s) {
  const v = arenaSessionValueGems(s);
  const entry = s.entryGems || 0;
  const net = v - entry;
  const gemNet = (s.gemsWon || 0) - entry;
  const packVal = Number(ui.arenaPackVal) || 0;

  const netEl = $("#onlineNetBig");
  if (netEl) {
    netEl.className = `big ${cls(net)}`;
    netEl.innerHTML = `${signedGems(net)} <span style="font-size:18px;font-weight:600">(${gemsToUserPriceStr(net, true)})</span>`;
  }
  const valEl = $("#onlineTotalVal");
  if (valEl) {
    valEl.textContent = `${Math.round(v).toLocaleString()}g (${gemsToUserPriceStr(v)})`;
  }
  const gemsWonEl = $("#onlineGemsWon");
  if (gemsWonEl) {
    gemsWonEl.textContent = `${(s.gemsWon || 0).toLocaleString()}g`;
  }
  const packsWonEl = $("#onlinePacksWon");
  if (packsWonEl) {
    const pkVal = Math.round((s.packsWon || 0) * packVal).toLocaleString();
    packsWonEl.textContent = `${formatPacks(s.packsWon)} (${pkVal}g)`;
  }
  const boxesWonEl = $("#onlineBoxesWon");
  if (boxesWonEl) {
    boxesWonEl.textContent = `${s.boxesWon || 0}`;
  }
  const rawNetEl = $("#onlineRawGemNet");
  if (rawNetEl) {
    rawNetEl.className = cls(gemNet);
    rawNetEl.textContent = signedGems(gemNet);
  }
}

function renderOnlineDraftListTable(list) {
  let tv = 0,
    tp = 0,
    tg = 0,
    tpk = 0,
    tb = 0,
    tw = 0,
    tl = 0,
    td = 0;

  const rows = list
    .map((s) => {
      applyArenaPayout(s);
      const v = arenaSessionValueGems(s);
      const entry = s.entryGems || 0;
      const net = v - entry;
      const fmtLabel = arenaSessionLabel(s);
      tv += v;
      tp += entry;
      tg += s.gemsWon || 0;
      tpk += s.packsWon || 0;
      tb += s.boxesWon || 0;
      tw += s.wins || 0;
      tl += s.losses || 0;
      td += s.draws || 0;
      const wonParts = [`${(s.gemsWon || 0).toLocaleString()}g`];
      if (s.packsWon) wonParts.push(`${formatPacks(s.packsWon)}p`);
      if (s.boxesWon) wonParts.push(`${s.boxesWon} box`);
      return `<tr class="row ${s.id === S.active ? "on" : ""}" data-act="open" data-id="${s.id}">
        <td>${esc(fmtLabel)}<br><small>${esc(s.date)}</small></td>
        <td class="${recordClass(s)}">${formatRecord(s)}</td>
        <td>${Math.round(v).toLocaleString()}g<br><small>${wonParts.join(" · ")}</small></td>
        <td>${entry.toLocaleString()}g</td>
        <td class="${cls(net)}">${signedGems(net)}</td>
      </tr>`;
    })
    .join("");

  const allRec = formatRecord({ wins: tw, losses: tl, draws: td });
  const allRecCls = recordClass({ wins: tw, losses: tl });

  $("#draftList").innerHTML = list.length
    ? `<div class="wrap"><table>
        <tr><th>Event</th><th>Record</th><th>Value Won</th><th>Entry</th><th>+/−</th></tr>
        <tr class="row all-row ${S.active === "ALL" ? "on" : ""}" data-act="all">
          <td><b>All Arena Drafts Combined</b><br><small>${list.length} event${list.length === 1 ? "" : "s"} · ${formatPacks(tpk)} packs${tb ? ` · ${tb} box${tb === 1 ? "" : "es"}` : ""}</small></td>
          <td class="${allRecCls}"><b>${allRec}</b></td>
          <td><b>${Math.round(tv).toLocaleString()}g</b></td>
          <td><b>${Math.round(tp).toLocaleString()}g</b></td>
          <td class="${cls(tv - tp)}"><b>${signedGems(tv - tp)}</b></td>
        </tr>
        ${rows}
      </table></div>`
    : `<div class="empty">No Arena drafts yet. Create one to log your entry and record.</div>`;

  return { tv, tp, tg, tpk, tb, tw, tl, td, allRec, allRecCls };
}

function bindMatchRecordInputs(s) {
  $("#sess")
    .querySelectorAll("[data-rec]")
    .forEach((inp) => {
      const updateRec = () => {
        const field = inp.dataset.rec;
        const maxAttr = parseInt(inp.max, 10);
        let nextVal = Math.max(0, parseInt(inp.value, 10) || 0);
        if (Number.isFinite(maxAttr)) nextVal = Math.min(maxAttr, nextVal);
        s[field] = nextVal;

        const isOnline = sessionPlatform(s) === "online";
        if (isOnline) {
          applyArenaPayout(s);
        }
        save();

        const nw = s.wins || 0;
        const nl = s.losses || 0;
        const nd = s.draws || 0;
        const nm = nw + nl + nd;
        const rc = recordClass(s);

        const badge = $("#recSummaryBadge");
        const stText = $("#recStatText");
        const stPct = $("#recStatPct");
        const stTot = $("#recStatTotal");
        if (badge) {
          badge.className = rc;
          badge.textContent = formatRecord(s, true);
        }
        if (stText) {
          stText.className = rc;
          stText.textContent = formatRecord(s);
        }
        if (stPct) {
          stPct.className = rc;
          stPct.textContent = nm > 0 ? Math.round((nw / nm) * 100) + "%" : "–";
        }
        if (stTot) {
          stTot.textContent = nm;
        }

        if (isOnline) {
          updateOnlineLiveStats(s);
          renderOnlineDraftListTable(sessionsFor("online"));
        } else {
          const sideCell = document.querySelector(
            `#draftList tr[data-id="${s.id}"] td:nth-child(2)`,
          );
          if (sideCell) {
            sideCell.className = rc;
            sideCell.textContent = formatRecord(s);
          }
        }
      };
      inp.addEventListener("input", updateRec);
      inp.addEventListener("change", updateRec);
    });
}

function renderOnlineDraftsView(list) {
  $("#addForm").style.display = "none";
  const { tv, tp, tg, tpk, tw, tl, td, allRecCls } =
    renderOnlineDraftListTable(list);

  if (S.active === "ALL") {
    if (!list.length) {
      $("#sess").innerHTML = "";
      return;
    }
    const net = tv - tp;
    const gemNet = tg - tp;
    const summaryRows = list
      .map((s) => {
        const v = arenaSessionValueGems(s);
        const entry = s.entryGems || 0;
        const d = v - entry;
        return `<tr class="row" data-act="open" data-id="${s.id}">
          <td>${esc(arenaSessionLabel(s))}</td>
          <td>${esc(s.date)}</td>
          <td class="${recordClass(s)}">${formatRecord(s, true)}</td>
          <td>${entry.toLocaleString()}g</td>
          <td>${(s.gemsWon || 0).toLocaleString()}g · ${formatPacks(s.packsWon)}p${s.boxesWon ? ` · ${s.boxesWon} box` : ""}</td>
          <td class="${cls(d)}"><b>${signedGems(d)}</b></td>
        </tr>`;
      })
      .join("");

    $("#sess").innerHTML = `<div class="card">
      <div class="section-head">
        <h2>All Arena Drafts Combined (${list.length} event${list.length === 1 ? "" : "s"})</h2>
      </div>
      <div class="big ${cls(net)}">${signedGems(net)} <span style="font-size:18px;font-weight:600">(${gemsToUserPriceStr(net, true)})</span></div>
      <div class="stats">
        <span>Total Value Won<b>${Math.round(tv).toLocaleString()}g (${gemsToUserPriceStr(tv)})</b></span>
        <span>Total Entry<b>${Math.round(tp).toLocaleString()}g (${gemsToUserPriceStr(tp)})</b></span>
        <span>Gems Won / Net<b>${tg.toLocaleString()}g (${signedGems(gemNet)})</b></span>
        <span>Packs Won<b>${formatPacks(tpk)}</b></span>
        <span>Record<b class="${allRecCls}">${formatRecord({ wins: tw, losses: tl, draws: td }, true)}</b></span>
      </div>
      <div class="wrap" style="margin-top:14px">
        <table>
          <tr><th>Event</th><th>Date</th><th>Record</th><th>Entry</th><th>Prizes</th><th>Net +/−</th></tr>
          ${summaryRows}
        </table>
      </div>
    </div>`;
    return;
  }

  const s = cur();
  if (!s) {
    $("#sess").innerHTML = "";
    return;
  }

  const payoutInfo = applyArenaPayout(s);
  const maxWins = payoutInfo?.maxTierWins ?? 7;
  const v = arenaSessionValueGems(s);
  const entry = s.entryGems || 0;
  const net = v - entry;
  const gemNet = (s.gemsWon || 0) - entry;
  const isDirect = s.eventType === "direct";

  $("#sess").innerHTML = `
    <div class="card">
      <div class="row-flex" style="margin-bottom:14px">
        <label>Format
          <select data-act="arenaSessionEventType">
            <option value="premier" ${s.eventType === "premier" ? "selected" : ""}>Premier Draft</option>
            <option value="quick" ${s.eventType === "quick" ? "selected" : ""}>Quick Draft</option>
            <option value="traditional" ${s.eventType === "traditional" ? "selected" : ""}>Traditional Draft</option>
            <option value="direct" ${s.eventType === "direct" ? "selected" : ""}>Arena Direct</option>
          </select>
        </label>
        <label>Date<input type="date" value="${esc(s.date)}" data-act="date"></label>
        <label style="max-width:130px">Entry (Gems)<input type="number" min="0" step="50" value="${entry}" data-act="entryGems"></label>
      </div>
      ${
        isDirect
          ? `<div class="row-flex" style="margin-bottom:14px">
              <label>Universe
                <select data-act="arenaSessionDirectUniverse">
                  <option value="uw" ${(s.directUniverse || "uw") === "uw" ? "selected" : ""}>Universes Within</option>
                  <option value="ub" ${s.directUniverse === "ub" ? "selected" : ""}>Universes Beyond</option>
                </select>
              </label>
              <label>Prize Box
                <select data-act="arenaSessionDirectBooster">
                  <option value="play" ${(s.directBooster || "play") === "play" ? "selected" : ""}>Play Boosters</option>
                  <option value="collector" ${s.directBooster === "collector" ? "selected" : ""}>Collector Boosters</option>
                </select>
              </label>
              <label style="max-width:140px">Box Value (USD $)<input type="number" min="0" step="1" value="${s.boxUsd ?? ui.arenaDirectBoxUsd}" data-act="boxUsd"></label>
            </div>`
          : ""
      }
      <div id="onlineNetBig" class="big ${cls(net)}">${signedGems(net)} <span style="font-size:18px;font-weight:600">(${gemsToUserPriceStr(net, true)})</span></div>
      <div class="stats">
        <span>Total Value Won<b id="onlineTotalVal">${Math.round(v).toLocaleString()}g (${gemsToUserPriceStr(v)})</b></span>
        <span>Entry Cost<b>${entry.toLocaleString()}g (${gemsToUserPriceStr(entry)})</b></span>
        <span>Gems Won<b id="onlineGemsWon">${(s.gemsWon || 0).toLocaleString()}g</b></span>
        <span>Packs Won<b id="onlinePacksWon">${formatPacks(s.packsWon)} (${Math.round((s.packsWon || 0) * (Number(ui.arenaPackVal) || 0)).toLocaleString()}g)</b></span>
        ${isDirect ? `<span>Boxes Won<b id="onlineBoxesWon">${s.boxesWon || 0}</b></span>` : ""}
        <span>Raw Gems Net<b id="onlineRawGemNet" class="${cls(gemNet)}">${signedGems(gemNet)}</b></span>
      </div>
      <div class="row-flex" style="margin-top:14px">
        <button data-act="delsess">Delete draft</button>
      </div>
    </div>
    ${matchRecordCardHtml(s, maxWins)}
  `;
  bindMatchRecordInputs(s);
}

export function renderDraftsView() {
  const section = S.section === "online" ? "online" : "paper";
  const titleEl = $("#draftsTitle");
  if (titleEl) {
    titleEl.textContent =
      section === "online" ? "Arena Drafts" : "Paper Drafts";
  }

  const list = sessionsFor(section);
  if (section === "online") {
    renderOnlineDraftsView(list);
    return;
  }

  let tv = 0,
    tp = 0,
    tc = 0,
    tw = 0,
    tl = 0,
    td = 0;
  const rows = list
    .map((s) => {
      const v = val(s);
      const pd = paidIn(s);
      const d = v - pd;
      tv += v;
      tp += pd;
      tc += s.cards.reduce((t, c) => t + c.qty, 0);
      tw += s.wins || 0;
      tl += s.losses || 0;
      td += s.draws || 0;
      return `<tr class="row ${s.id === S.active ? "on" : ""}" data-act="open" data-id="${s.id}">
      <td>${esc(s.name)}<br><small>${esc(s.date)}</small></td>
      <td class="${recordClass(s)}">${formatRecord(s)}</td>
      <td>${money(v)}</td>
      <td>${money(pd)}</td>
      <td class="${cls(d)}">${signed(d)}</td>
    </tr>`;
    })
    .join("");

  const allRec = formatRecord({ wins: tw, losses: tl, draws: td });
  const allRecCls = recordClass({ wins: tw, losses: tl });

  $("#draftList").innerHTML = list.length
    ? `<div class="wrap"><table>
        <tr><th>Draft</th><th>Record</th><th>Value</th><th>Paid</th><th>+/−</th></tr>
        <tr class="row all-row ${S.active === "ALL" ? "on" : ""}" data-act="all">
          <td><b>All Drafts Combined</b><br><small>${list.length} draft${list.length === 1 ? "" : "s"} · ${tc} cards</small></td>
          <td class="${allRecCls}"><b>${allRec}</b></td>
          <td><b>${money(tv)}</b></td>
          <td><b>${money(tp)}</b></td>
          <td class="${cls(tv - tp)}"><b>${signed(tv - tp)}</b></td>
        </tr>
        ${rows}
      </table></div>`
    : `<div class="empty">No paper drafts yet. Create one to start entering cards.</div>`;

  if (S.active === "ALL") {
    $("#addForm").style.display = "none";
    if (!list.length) {
      $("#sess").innerHTML = "";
      return;
    }
    const combined = buildAllCards(true).sort(
      (a, b) => b.totalPrice - a.totalPrice || a.name.localeCompare(b.name),
    );
    const d = tv - tp;
    const body = combined
      .map((c) => {
        const draftNames = c.drafts
          .map((x) => `${x.name}${x.qty > 1 ? ` (×${x.qty})` : ""}`)
          .join(", ");
        return `<tr>
        <td>${esc(c.name)} <small>${esc(c.set)}${c.num ? " #" + esc(c.num) : ""}</small>${c.foil ? '<span class="badge">Foil</span>' : ""}<br><small>${esc(draftNames)}</small></td>
        <td>${c.qty}</td>
        <td>${c.unitPrice == null ? "–" : money(c.unitPrice)}</td>
        <td>${c.unitPrice == null ? "–" : money(c.totalPrice)}</td>
      </tr>`;
      })
      .join("");

    $("#sess").innerHTML = `<div class="card">
      <div class="section-head">
        <h2>All Drafts Combined (${list.length} event${list.length === 1 ? "" : "s"})</h2>
        <button data-act="refreshAll">Refresh all prices</button>
      </div>
      <div class="big ${cls(d)}">${signed(d)}</div>
      <div class="stats">
        <span>Total Value<b>${money(tv)}</b></span>
        <span>Total Paid<b>${money(tp)}</b></span>
        <span>Record<b class="${allRecCls}">${formatRecord({ wins: tw, losses: tl, draws: td }, true)}</b></span>
        <span>Total Cards<b>${tc}</b></span>
        <span>Unique Cards<b>${combined.length}</b></span>
      </div>
      <div class="wrap" style="margin-top:14px">${
        combined.length
          ? `<table><tr><th>Card</th><th>Qty</th><th>Each</th><th>Total</th></tr>${body}</table>`
          : `<div class="empty">No cards across any drafts yet.</div>`
      }</div>
      <div id="statusAll" class="err" style="margin-top:8px"></div>
    </div>`;
    return;
  }

  const s = cur();
  $("#addForm").style.display = s ? "" : "none";
  if (!s) {
    $("#sess").innerHTML = "";
    return;
  }

  const v = val(s);
  const pd = paidIn(s);
  const d = v - pd;
  const n = s.cards.reduce((t, c) => t + c.qty, 0);
  const body = s.cards
    .map((c, i) => {
      const u = unit(c);
      return `<tr>
      <td>${esc(c.name)} <small>${esc(c.set)}${c.num ? " #" + esc(c.num) : ""}</small></td>
      <td><input type="number" min="1" value="${c.qty}" data-act="qty" data-i="${i}" aria-label="Quantity"></td>
      <td><input type="checkbox" ${c.foil ? "checked" : ""} data-act="foil" data-i="${i}" aria-label="Foil"></td>
      <td>${u == null ? "–" : money(u)}</td>
      <td>${u == null ? "–" : money(u * c.qty)}</td>
      <td><button data-act="del" data-i="${i}" aria-label="Remove card">×</button></td>
    </tr>`;
    })
    .join("");

  const w = s.wins || 0;
  const l = s.losses || 0;
  const dr = s.draws || 0;
  const mTotal = w + l + dr;
  const mPct = mTotal > 0 ? Math.round((w / mTotal) * 100) + "%" : "–";

  $("#sess").innerHTML = `
    <div class="card">
      <div class="row-flex" style="margin-bottom:14px">
        <label>Name<input value="${esc(s.name)}" data-act="name"></label>
        <label>Date<input type="date" value="${esc(s.date)}" data-act="date"></label>
        <label>Paid (DKK)<input type="number" min="0" step="0.01" value="${s.paidDkk}" data-act="paid"></label>
      </div>
      <div class="big ${cls(d)}">${signed(d)}</div>
      <div class="stats">
        <span>Value<b>${money(v)}</b></span>
        <span>Paid<b>${money(pd)}</b></span>
        <span>Cards<b>${n}</b></span>
      </div>
      <div class="wrap" style="margin-top:14px">${
        s.cards.length
          ? `<table><tr><th>Card</th><th>Qty</th><th>Foil</th><th>Each</th><th>Total</th><th></th></tr>${body}</table>`
          : `<div class="empty">No cards yet. Paste your picks below.</div>`
      }</div>
      <div class="row-flex" style="margin-top:14px">
        <button data-act="refresh">Refresh prices</button>
        <button data-act="delsess">Delete draft</button>
      </div>
      <div id="status2" class="err" style="margin-top:8px"></div>
    </div>

    ${matchRecordCardHtml(s)}
  `;

  bindMatchRecordInputs(s);
}

export function renderOverview() {
  const section = S.section === "online" ? "online" : "paper";
  const isOnline = section === "online";
  const allSectionSessions = sessionsFor(section);
  if (isOnline) allSectionSessions.forEach(applyArenaPayout);
  const evFilter = isOnline ? ui.arenaOverviewFilter || "all" : "all";
  const list =
    isOnline && evFilter !== "all"
      ? allSectionSessions.filter(
          (s) => (s.eventType || "premier") === evFilter,
        )
      : allSectionSessions;
  const fmt = isOnline ? (n) => Math.round(n).toLocaleString() + "g" : money;
  const fmtSigned = isOnline ? signedGems : signed;
  const sessionVal = (s) => (isOnline ? arenaSessionValueGems(s) : val(s));
  const sessionPaid = (s) => (isOnline ? s.entryGems || 0 : paidIn(s));
  const displayName = (s) => (isOnline ? arenaSessionLabel(s) : s.name);

  document
    .querySelectorAll('[data-act="chartMode"]')
    .forEach((b) =>
      b.classList.toggle("active", b.dataset.mode === S.chartMode),
    );

  const viewMode = S.overviewView || "performance";
  const summaryEl = $("#overviewSummary");
  const titleEl = $("#overviewChartTitle");
  if (titleEl) {
    const evPrefix =
      isOnline && evFilter !== "all"
        ? `${ARENA_FORMAT_LABELS[evFilter] || "Arena"} — `
        : "";
    if (viewMode === "performance") {
      titleEl.textContent = isOnline
        ? `${evPrefix}Arena Win Rate Over Time`
        : "Draft Win Rate Over Time";
    } else {
      titleEl.textContent = isOnline
        ? `${evPrefix}Gems Spent vs. Value Won Over Time`
        : "Money Spent vs. Card Value Over Time";
    }
  }

  let modeBar = $("#overviewModeBar");
  if (!modeBar && summaryEl?.parentElement) {
    modeBar = document.createElement("div");
    modeBar.id = "overviewModeBar";
    modeBar.style.cssText =
      "display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px";
    modeBar.innerHTML = `
      <div id="arenaOverviewFilter" class="seg" role="group" aria-label="Filter Arena events" style="display:none">
        <button type="button" class="seg-btn" data-act="arenaOverviewFilter" data-ev="all">All Events</button>
        <button type="button" class="seg-btn" data-act="arenaOverviewFilter" data-ev="premier">Premier</button>
        <button type="button" class="seg-btn" data-act="arenaOverviewFilter" data-ev="quick">Quick</button>
        <button type="button" class="seg-btn" data-act="arenaOverviewFilter" data-ev="traditional">Traditional</button>
        <button type="button" class="seg-btn" data-act="arenaOverviewFilter" data-ev="direct">Arena Direct</button>
      </div>
      <button type="button" id="overviewToggleBtn" style="margin-left:auto"></button>
    `;
    summaryEl.parentElement.insertBefore(modeBar, summaryEl);

    $("#overviewToggleBtn").addEventListener("click", () => {
      S.overviewView =
        (S.overviewView || "performance") === "performance"
          ? "value"
          : "performance";
      save(true);
      renderOverview();
    });
  }
  const filterWrap = $("#arenaOverviewFilter");
  if (filterWrap) {
    filterWrap.style.display = isOnline ? "" : "none";
    filterWrap.querySelectorAll("[data-ev]").forEach((b) => {
      b.classList.toggle("active", b.dataset.ev === evFilter);
    });
  }
  const toggleBtn = $("#overviewToggleBtn");
  if (toggleBtn) {
    toggleBtn.textContent = viewMode === "value" ? "Performance" : "Value";
  }

  let wrCard = $("#winrateOverview");
  if (!wrCard && $("#chartWrap")?.parentElement) {
    wrCard = document.createElement("div");
    wrCard.id = "winrateOverview";
    wrCard.className = "card";
    wrCard.style.marginTop = "16px";
    $("#chartWrap").parentElement.insertAdjacentElement("afterend", wrCard);
  }
  if (wrCard) wrCard.style.display = viewMode === "performance" ? "" : "none";

  if (!list.length) {
    summaryEl.innerHTML = "";
    const emptyMsg = !isOnline
      ? "Add some paper drafts to see your stats over time."
      : evFilter === "all"
        ? "Add some Arena drafts to see your stats over time."
        : `No ${ARENA_FORMAT_LABELS[evFilter] || "matching"} events logged yet.`;
    $("#chartWrap").innerHTML = `<div class="empty">${esc(emptyMsg)}</div>`;
    $("#bestEvents").innerHTML = `<div class="empty">No events yet.</div>`;
    $("#worstEvents").innerHTML = `<div class="empty">No events yet.</div>`;
    if (wrCard) wrCard.innerHTML = "";
    return;
  }

  const chrono = [...list].sort(
    (a, b) =>
      (a.date || "").localeCompare(b.date || "") || a.id.localeCompare(b.id),
  );
  let cumPaid = 0,
    cumVal = 0,
    totW = 0,
    totL = 0,
    totD = 0;

  const points = chrono.map((s) => {
    const p = sessionPaid(s);
    const v = sessionVal(s);
    const w = s.wins || 0;
    const l = s.losses || 0;
    const d = s.draws || 0;
    const m = w + l + d;

    cumPaid += p;
    cumVal += v;
    totW += w;
    totL += l;
    totD += d;

    const cumMatches = totW + totL + totD;
    const draftPct = m > 0 ? (w / m) * 100 : null;
    const cumPct = cumMatches > 0 ? (totW / cumMatches) * 100 : null;

    return {
      id: s.id,
      name: displayName(s),
      date: s.date || "No date",
      paid: S.chartMode === "cumulative" ? cumPaid : p,
      val: S.chartMode === "cumulative" ? cumVal : v,
      net: v - p,
      rec: formatRecord(s, true),
      cumRec: `${totW}–${totL}${totD ? `–${totD}` : ""}`,
      matches: m,
      winPct: S.chartMode === "cumulative" ? cumPct : draftPct,
      draftWinPct: draftPct,
    };
  });

  const totMatches = totW + totL + totD;
  const overallWinRate =
    totMatches > 0 ? ((totW / totMatches) * 100).toFixed(1) + "%" : "–";
  const overallRecStr =
    totMatches > 0 ? `${totW}–${totL}${totD ? `–${totD}` : ""}` : "–";
  const winRateCls =
    totMatches === 0 ? "" : totW > totL ? "pos" : totL > totW ? "neg" : "";

  const rankedEvents = list.map((s) => {
    const v = sessionVal(s);
    const p = sessionPaid(s);
    const w = s.wins || 0;
    const l = s.losses || 0;
    const d = s.draws || 0;
    const m = w + l + d;
    return {
      id: s.id,
      name: displayName(s),
      date: s.date,
      val: v,
      paid: p,
      net: v - p,
      wins: w,
      losses: l,
      matches: m,
      winPct: m > 0 ? (w / m) * 100 : -1,
      rec: formatRecord(s, true),
      recCls: recordClass(s),
    };
  });

  if (viewMode === "performance") {
    const playedEvents = rankedEvents.filter((e) => e.matches > 0);
    const winningDrafts = playedEvents.filter((e) => e.wins > e.losses).length;
    const trophies = playedEvents.filter((e) =>
      isOnline
        ? (e.losses === 0 && e.wins >= 3) || e.wins >= 7
        : e.losses === 0 && e.wins >= 3,
    ).length;
    const avgWins =
      playedEvents.length > 0 ? (totW / playedEvents.length).toFixed(1) : "–";

    summaryEl.innerHTML = `
      <span>Overall Record<b class="${winRateCls}">${overallRecStr}</b></span>
      <span>Match Win Rate<b class="${winRateCls}">${overallWinRate}</b></span>
      <span>Winning Drafts<b>${winningDrafts} / ${playedEvents.length}</b></span>
      <span>Avg Wins / Draft<b>${avgWins}</b></span>
      <span>${isOnline ? "Trophies (7-x / 3–0)" : "Undefeated (3–0+)"}<b>${trophies}</b></span>
    `;

    const perfPoints = points.filter((p) => p.winPct !== null);
    const MIN_EVENTS_FOR_CHART = 5;
    if (perfPoints.length < MIN_EVENTS_FOR_CHART) {
      const remaining = MIN_EVENTS_FOR_CHART - perfPoints.length;
      $("#chartWrap").innerHTML = perfPoints.length
        ? `<div class="empty">Log ${remaining} more event${remaining === 1 ? "" : "s"} with a recorded record to see your win rate trend (${perfPoints.length}/${MIN_EVENTS_FOR_CHART} so far).</div>`
        : `<div class="empty">Enter wins and losses on a draft to chart your win rate over time.</div>`;
    } else {
      // The cumulative running win rate is extremely noisy over the first
      // few events (e.g. 1-0 reads as "100%"), so don't plot those points
      // in cumulative mode -- start the line once it's had a chance to
      // settle. Per-draft mode isn't a running average, so it's unaffected.
      const SKIP_CUMULATIVE_LEAD_IN = 3;
      const chartPoints =
        S.chartMode === "cumulative"
          ? perfPoints.slice(SKIP_CUMULATIVE_LEAD_IN)
          : perfPoints;

      const W = 760,
        H = 250,
        padL = 54,
        padR = 20,
        padT = 18,
        padB = 34;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const xAt = (i) =>
        chartPoints.length === 1
          ? padL + plotW / 2
          : padL + (i / (chartPoints.length - 1)) * plotW;

      // Zoom the Y-axis to the actual spread of win rates shown, instead of
      // always spanning the full 0-100% range (e.g. a run of 59-70% results
      // shouldn't be squashed into the middle third of the chart).
      const wrValues = chartPoints.map((p) => p.winPct);
      const rawMin = Math.min(...wrValues);
      const rawMax = Math.max(...wrValues);
      const pad = Math.max(5, (rawMax - rawMin) * 0.25);
      let lo = Math.max(0, Math.floor((rawMin - pad) / 5) * 5);
      let hi = Math.min(100, Math.ceil((rawMax + pad) / 5) * 5);
      if (hi - lo < 10) {
        const mid = (hi + lo) / 2;
        lo = Math.max(0, mid - 5);
        hi = Math.min(100, mid + 5);
      }

      const yAt = (pct) => padT + plotH - ((pct - lo) / (hi - lo)) * plotH;

      const tickCount = 5;
      const ticks = Array.from(
        { length: tickCount },
        (_, i) => lo + (i / (tickCount - 1)) * (hi - lo),
      );
      const showBreakeven = lo <= 50 && 50 <= hi;
      const gridLines = ticks
        .map((pct) => {
          const y = yAt(pct);
          return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--bd)" stroke-dasharray="3,3"/>
          <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="11">${Math.round(pct)}%</text>`;
        })
        .join("");
      const breakevenLine = showBreakeven
        ? `<line x1="${padL}" y1="${yAt(50).toFixed(1)}" x2="${W - padR}" y2="${yAt(50).toFixed(1)}" stroke="var(--mut)" opacity="0.65"/>`
        : "";

      const wrCoords = chartPoints
        .map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.winPct).toFixed(1)}`)
        .join(" ");
      const areaCoords =
        chartPoints.length > 1
          ? `${xAt(0).toFixed(1)},${yAt(lo).toFixed(1)} ${wrCoords} ${xAt(chartPoints.length - 1).toFixed(1)},${yAt(lo).toFixed(1)}`
          : "";

      const step = Math.max(1, Math.ceil(chartPoints.length / 6));
      const xLabels = chartPoints
        .map((p, i) => {
          if (i % step !== 0 && i !== chartPoints.length - 1) return "";
          return `<text x="${xAt(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--mut)" font-size="11">${esc(p.date)}</text>`;
        })
        .join("");

      const dots = chartPoints
        .map((p, i) => {
          const cx = xAt(i).toFixed(1);
          const cy = yAt(p.winPct).toFixed(1);
          return `<g class="chart-pt" data-idx="${i}" style="cursor:pointer">
          <circle cx="${cx}" cy="${cy}" r="5" fill="var(--acc)"/>
          <rect x="${(xAt(i) - 18).toFixed(1)}" y="${padT}" width="36" height="${plotH}" fill="transparent"/>
        </g>`;
        })
        .join("");

      $("#chartWrap").innerHTML = `
        <div id="chartTip" class="chart-tip"></div>
        <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Match win rate over time">
          ${gridLines}
          ${breakevenLine}
          ${areaCoords ? `<polygon points="${areaCoords}" fill="var(--acc)" opacity="0.10"/>` : ""}
          ${chartPoints.length > 1 ? `<polyline fill="none" stroke="var(--acc)" stroke-width="2.5" points="${wrCoords}"/>` : ""}
          ${xLabels}
          ${dots}
        </svg>
        <div class="chart-legend">
          <span><i class="legend-dot" style="background:var(--acc)"></i>Match Win Rate (${S.chartMode === "cumulative" ? "Cumulative" : "Per Draft"})</span>
          ${showBreakeven ? `<span><i class="legend-dot" style="background:var(--mut)"></i>50% Break-Even Line</span>` : ""}
        </div>
      `;

      const tip = $("#chartTip");
      $("#chartWrap")
        .querySelectorAll(".chart-pt")
        .forEach((el) => {
          const show = () => {
            const p = chartPoints[+el.dataset.idx];
            const wrCls = p.winPct > 50 ? "pos" : p.winPct < 50 ? "neg" : "";
            tip.innerHTML = `<b>${esc(p.name)}</b> <small>(${esc(p.date)})</small><br>
            Draft Record: <b>${esc(p.rec)}</b><br>
            ${S.chartMode === "cumulative" ? `Running Record: <b>${esc(p.cumRec)}</b><br>` : ""}
            Win Rate: <b class="${wrCls}">${p.winPct.toFixed(1)}%</b>`;
            tip.style.display = "block";
            const pct = +el.dataset.idx / Math.max(1, chartPoints.length - 1);
            tip.style.left = pct > 0.65 ? "auto" : Math.max(8, pct * 75) + "%";
            tip.style.right = pct > 0.65 ? "8px" : "auto";
            tip.style.top = "8px";
          };
          el.addEventListener("mouseenter", show);
          el.addEventListener("click", () => {
            S.active = chartPoints[+el.dataset.idx].id;
            S.tab = "drafts";
            document.dispatchEvent(new CustomEvent("dvt:rerender"));
          });
        });
      $("#chartWrap").addEventListener("mouseleave", () => {
        tip.style.display = "none";
      });
    }

    const bestPerf = [...playedEvents]
      .sort((a, b) => b.winPct - a.winPct || b.wins - a.wins || b.net - a.net)
      .slice(0, 5);
    const worstPerf = [...playedEvents]
      .sort((a, b) => a.winPct - b.winPct || a.wins - b.wins || a.net - b.net)
      .slice(0, 5);

    const perfEventTable = (list) =>
      list.length
        ? `<div class="wrap"><table>
          <tr><th>Event</th><th>Record</th><th>Win %</th><th>Net +/−</th></tr>
          ${list
            .map(
              (
                e,
                idx,
              ) => `<tr class="row" data-act="openDraftFromOverview" data-id="${e.id}">
            <td><span class="rank-num">${idx + 1}.</span>${esc(e.name)}<br><small style="padding-left:22px">${esc(e.date)}</small></td>
            <td class="${e.recCls}"><b>${e.wins}–${e.losses}</b></td>
            <td class="${e.recCls}"><b>${Math.round(e.winPct)}%</b></td>
            <td class="${cls(e.net)}">${fmtSigned(e.net)}</td>
          </tr>`,
            )
            .join("")}
        </table></div>`
        : `<div class="empty">No recorded matches yet.</div>`;

    $("#bestEvents").innerHTML = perfEventTable(bestPerf);
    $("#worstEvents").innerHTML = perfEventTable(worstPerf);

    if (wrCard) {
      const perDraftRows = [...list]
        .sort(
          (a, b) =>
            (b.date || "").localeCompare(a.date || "") ||
            b.id.localeCompare(a.id),
        )
        .map((s) => {
          const w = s.wins || 0;
          const l = s.losses || 0;
          const d = s.draws || 0;
          const m = w + l + d;
          const pct = m > 0 ? ((w / m) * 100).toFixed(0) + "%" : "–";
          const net = sessionVal(s) - sessionPaid(s);
          return `<tr class="row" data-act="openDraftFromOverview" data-id="${s.id}">
            <td>${esc(displayName(s))}<br><small>${esc(s.date)}</small></td>
            <td class="${recordClass(s)}"><b>${formatRecord(s)}</b></td>
            <td class="${recordClass(s)}">${pct}</td>
            <td class="${cls(net)}">${fmtSigned(net)}</td>
          </tr>`;
        })
        .join("");

      wrCard.innerHTML = `
        <div class="section-head">
          <h2>${isOnline ? (evFilter !== "all" ? `${ARENA_FORMAT_LABELS[evFilter]} Performance` : "All Arena Drafts Performance") : "All Drafts Performance"}</h2>
          <span class="${winRateCls}" style="font-weight:600">${overallRecStr} · ${overallWinRate} overall</span>
        </div>
        <div class="wrap"><table>
          <tr><th>Draft</th><th>Record</th><th>Win Rate</th><th>Net +/−</th></tr>
          ${perDraftRows}
        </table></div>
      `;
    }
    return;
  }

  const netTotal = cumVal - cumPaid;
  const roi = cumPaid > 0 ? ((cumVal / cumPaid) * 100).toFixed(0) + "%" : "–";

  summaryEl.innerHTML = isOnline
    ? `
    <span>Total Value Won<b>${fmt(cumVal)} (${gemsToUserPriceStr(cumVal)})</b></span>
    <span>Total Gems Spent<b>${fmt(cumPaid)} (${gemsToUserPriceStr(cumPaid)})</b></span>
    <span>Net Gems<b class="${cls(netTotal)}">${fmtSigned(netTotal)} (${gemsToUserPriceStr(netTotal, true)})</b></span>
    <span>Gem Recovery<b>${roi}</b></span>
  `
    : `
    <span>Total Card Value<b>${money(cumVal)}</b></span>
    <span>Total Money Spent<b>${money(cumPaid)}</b></span>
    <span>Net Profit / Loss<b class="${cls(netTotal)}">${signed(netTotal)}</b></span>
    <span>Value Recovery<b>${roi}</b></span>
  `;

  const W = 760,
    H = 250,
    padL = 68,
    padR = 20,
    padT = 18,
    padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const safeNum = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const maxY =
    Math.max(10, ...points.flatMap((p) => [safeNum(p.paid), safeNum(p.val)])) *
    1.12;
  const xAt = (i) =>
    points.length === 1
      ? padL + plotW / 2
      : padL + (i / (points.length - 1)) * plotW;
  const yAt = (v) => padT + plotH - (safeNum(v) / maxY) * plotH;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((t) => {
      const yVal = maxY * t;
      const y = yAt(yVal);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--bd)" stroke-dasharray="${t === 0 ? "" : "3,3"}"/>
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="11">${esc(fmt(yVal))}</text>`;
    })
    .join("");

  const valCoords = points
    .map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.val).toFixed(1)}`)
    .join(" ");
  const paidCoords = points
    .map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.paid).toFixed(1)}`)
    .join(" ");
  const areaCoords =
    points.length > 1
      ? `${xAt(0).toFixed(1)},${yAt(0).toFixed(1)} ${valCoords} ${xAt(points.length - 1).toFixed(1)},${yAt(0).toFixed(1)}`
      : "";

  const step = Math.max(1, Math.ceil(points.length / 6));
  const xLabels = points
    .map((p, i) => {
      if (i % step !== 0 && i !== points.length - 1) return "";
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--mut)" font-size="11">${esc(p.date)}</text>`;
    })
    .join("");

  const dots = points
    .map((p, i) => {
      const cx = xAt(i).toFixed(1);
      return `<g class="chart-pt" data-idx="${i}" style="cursor:pointer">
      <circle cx="${cx}" cy="${yAt(p.paid).toFixed(1)}" r="4.5" fill="var(--spend)"/>
      <circle cx="${cx}" cy="${yAt(p.val).toFixed(1)}" r="4.5" fill="var(--acc)"/>
      <rect x="${(xAt(i) - 18).toFixed(1)}" y="${padT}" width="36" height="${plotH}" fill="transparent"/>
    </g>`;
    })
    .join("");

  const valSeriesLabel = isOnline ? "Value Won" : "Card Value";
  const spendSeriesLabel = isOnline ? "Gems Spent" : "Money Spent";

  $("#chartWrap").innerHTML = `
    <div id="chartTip" class="chart-tip"></div>
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${spendSeriesLabel} versus ${valSeriesLabel} over time">
      ${gridLines}
      ${areaCoords ? `<polygon points="${areaCoords}" fill="var(--acc)" opacity="0.10"/>` : ""}
      ${points.length > 1 ? `<polyline fill="none" stroke="var(--spend)" stroke-width="2.5" points="${paidCoords}"/>` : ""}
      ${points.length > 1 ? `<polyline fill="none" stroke="var(--acc)" stroke-width="2.5" points="${valCoords}"/>` : ""}
      ${xLabels}
      ${dots}
    </svg>
    <div class="chart-legend">
      <span><i class="legend-dot" style="background:var(--acc)"></i>${valSeriesLabel} (${S.chartMode === "cumulative" ? "Cumulative" : "Per Draft"})</span>
      <span><i class="legend-dot" style="background:var(--spend)"></i>${spendSeriesLabel} (${S.chartMode === "cumulative" ? "Cumulative" : "Per Draft"})</span>
    </div>
  `;

  const tip = $("#chartTip");
  $("#chartWrap")
    .querySelectorAll(".chart-pt")
    .forEach((el) => {
      const show = () => {
        const p = points[+el.dataset.idx];
        const diff = p.val - p.paid;
        tip.innerHTML = `<b>${esc(p.name)}</b> <small>(${esc(p.date)})</small><br>
        ${valSeriesLabel}: <b>${fmt(p.val)}</b><br>
        ${spendSeriesLabel}: <b>${fmt(p.paid)}</b><br>
        Difference: <b class="${cls(diff)}">${fmtSigned(diff)}</b>`;
        tip.style.display = "block";
        const pct = +el.dataset.idx / Math.max(1, points.length - 1);
        tip.style.left = pct > 0.65 ? "auto" : Math.max(8, pct * 75) + "%";
        tip.style.right = pct > 0.65 ? "8px" : "auto";
        tip.style.top = "8px";
      };
      el.addEventListener("mouseenter", show);
      el.addEventListener("click", () => {
        S.active = points[+el.dataset.idx].id;
        S.tab = "drafts";
        document.dispatchEvent(new CustomEvent("dvt:rerender"));
      });
    });
  $("#chartWrap").addEventListener("mouseleave", () => {
    tip.style.display = "none";
  });

  const best = [...rankedEvents].sort((a, b) => b.net - a.net).slice(0, 5);
  const worst = [...rankedEvents].sort((a, b) => a.net - b.net).slice(0, 5);

  const eventTable = (evtList) => `<div class="wrap"><table>
    <tr><th>Event</th><th>${isOnline ? "Won" : "Value"}</th><th>${isOnline ? "Entry" : "Paid"}</th><th>+/−</th></tr>
    ${evtList
      .map(
        (
          e,
          idx,
        ) => `<tr class="row" data-act="openDraftFromOverview" data-id="${e.id}">
      <td><span class="rank-num">${idx + 1}.</span>${esc(e.name)}<br><small style="padding-left:22px">${esc(e.date)}</small></td>
      <td>${fmt(e.val)}</td>
      <td>${fmt(e.paid)}</td>
      <td class="${cls(e.net)}"><b>${fmtSigned(e.net)}</b></td>
    </tr>`,
      )
      .join("")}
  </table></div>`;

  $("#bestEvents").innerHTML = eventTable(best);
  $("#worstEvents").innerHTML = eventTable(worst);
}

export function renderCardsView(renderFn) {
  const paperSessions = sessionsFor("paper");
  const filterSel = $("#cardFilter");
  const prevFilter = ui.filter;
  const draftOpts = paperSessions
    .map(
      (s) =>
        `<option value="draft:${esc(s.id)}">Draft: ${esc(s.name)} (${esc(s.date)})</option>`,
    )
    .join("");
  filterSel.innerHTML = `
    <option value="all">All finishes &amp; drafts</option>
    <option value="foil">Foil only</option>
    <option value="nonfoil">Non-foil only</option>
    ${draftOpts}
  `;
  if ([...filterSel.options].some((o) => o.value === prevFilter)) {
    filterSel.value = prevFilter;
  } else {
    ui.filter = "all";
    filterSel.value = "all";
  }

  $("#cardSearch").value = ui.search;
  $("#cardSort").value = ui.sort;
  $("#cardGroup").checked = ui.group;

  const missingCount = paperSessions
    .flatMap((s) => s.cards)
    .filter((c) => c.id && !c.img).length;
  const cacheBtn = $("#cacheImgsBtn");
  if (cacheBtn) cacheBtn.style.display = missingCount > 0 ? "" : "none";

  const allItems = buildAllCards(ui.group);
  const totalCopies = allItems.reduce((t, c) => t + c.qty, 0);
  const uniquePrintings = new Set(
    allItems.map((c) => `${c.id}|${c.foil ? 1 : 0}`),
  ).size;
  const totalValue = allItems.reduce((t, c) => t + c.totalPrice, 0);

  $("#cardsStats").innerHTML = `
    <span>Total Cards<b>${totalCopies}</b></span>
    <span>Unique Cards<b>${uniquePrintings}</b></span>
    <span>Collection Value<b>${money(totalValue)}</b></span>
  `;

  const q = ui.search.trim().toLowerCase();
  let filtered = allItems.filter((c) => {
    if (ui.filter === "foil" && !c.foil) return false;
    if (ui.filter === "nonfoil" && c.foil) return false;
    if (ui.filter.startsWith("draft:")) {
      const did = ui.filter.slice(6);
      if (!c.drafts.some((d) => d.id === did)) return false;
    }
    if (q) {
      const hay =
        `${c.name} ${c.set} ${c.num || ""} ${c.drafts.map((d) => d.name).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (ui.sort === "price-desc")
      return (
        (b.unitPrice ?? -1) - (a.unitPrice ?? -1) ||
        a.name.localeCompare(b.name)
      );
    if (ui.sort === "price-asc")
      return (
        (a.unitPrice ?? 1e9) - (b.unitPrice ?? 1e9) ||
        a.name.localeCompare(b.name)
      );
    if (ui.sort === "name-asc") return a.name.localeCompare(b.name);
    if (ui.sort === "qty-desc")
      return b.qty - a.qty || (b.unitPrice ?? -1) - (a.unitPrice ?? -1);
    if (ui.sort === "recent")
      return (
        (b.latestDate || "").localeCompare(a.latestDate || "") ||
        a.name.localeCompare(b.name)
      );
    return 0;
  });

  if (!paperSessions.length || !allItems.length) {
    $("#cardsGallery").innerHTML =
      `<div class="empty">No cards in your collection yet. Add cards to a draft to see their artwork here.</div>`;
    return;
  }

  if (!filtered.length) {
    $("#cardsGallery").innerHTML =
      `<div class="empty">No cards match your current search or filter.</div>`;
    return;
  }

  const tiles = filtered
    .map((c) => {
      const face = ui.flipped.has(c.key) && c.img2 ? 1 : 0;
      const src = cardImgUrl(c, face);
      const priceLabel = c.unitPrice == null ? "–" : money(c.unitPrice);
      const totalLabel =
        c.qty > 1 && c.unitPrice != null ? ` · ${money(c.totalPrice)}` : "";
      const subLeft = ui.group
        ? `${esc(c.set)}${c.num ? " #" + esc(c.num) : ""}`
        : `${esc(c.drafts[0]?.name || "")}`;

      return `<article class="mtg-tile" data-act="openModal" data-key="${esc(c.key)}">
      <div class="mtg-art">
        ${src ? `<img src="${esc(src)}" alt="${esc(c.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">` : ""}
        <div class="art-fallback" style="display:${src ? "none" : "flex"}">
          <b>${esc(c.name)}</b>
          <span>${esc(c.set)} ${c.num ? "#" + esc(c.num) : ""}</span>
        </div>
        ${c.foil ? '<div class="foil-sheen"></div><span class="tile-foil">Foil</span>' : ""}
        ${c.qty > 1 ? `<span class="tile-qty">×${c.qty}</span>` : ""}
        ${c.img2 ? `<button type="button" class="tile-flip" data-act="flipCard" data-key="${esc(c.key)}" title="Flip card" aria-label="Flip card">↻</button>` : ""}
      </div>
      <div class="mtg-meta">
        <div class="mtg-title" title="${esc(c.name)}">${esc(c.name)}</div>
        <div class="mtg-sub">
          <span>${subLeft}</span>
          <span class="mtg-price">${priceLabel}${totalLabel}</span>
        </div>
      </div>
    </article>`;
    })
    .join("");

  $("#cardsGallery").innerHTML = `<div class="card-grid">${tiles}</div>`;

  if (missingCount > 0 && !ui.autoBackfillTried) {
    ui.autoBackfillTried = true;
    backfillMissingImages($, renderFn, true);
  }
}

export function renderModal() {
  const modal = $("#cardModal");
  if (!ui.modalKey) {
    modal.style.display = "none";
    return;
  }
  const allItems = buildAllCards(ui.group);
  const c =
    allItems.find((x) => x.key === ui.modalKey) ||
    buildAllCards(true).find((x) => x.key === ui.modalKey);
  if (!c) {
    ui.modalKey = null;
    modal.style.display = "none";
    return;
  }

  const face = ui.modalFace === 1 && c.img2 ? 1 : 0;
  const src = cardImgUrl(c, face);
  const draftPills = c.drafts
    .map(
      (d) =>
        `<button type="button" class="draft-pill" data-act="jumpDraft" data-id="${esc(d.id)}">${esc(d.name)} (${esc(d.date)}) · ×${d.qty}</button>`,
    )
    .join("");

  $("#modalBody").innerHTML = `
    <div class="modal-art">
      ${src ? `<img src="${esc(src)}" alt="${esc(c.name)}">` : ""}
      ${c.foil ? '<div class="foil-sheen"></div>' : ""}
      ${c.img2 ? `<button type="button" class="tile-flip" data-act="flipModal" title="Flip card" aria-label="Flip card">↻</button>` : ""}
    </div>
    <div>
      <h2 id="modalTitle" style="margin-bottom:4px">${esc(c.name)} ${c.foil ? '<span class="badge">Foil</span>' : ""}</h2>
      <div style="color:var(--mut);font-size:13px;margin-bottom:14px">${esc(c.set)}${c.num ? " #" + esc(c.num) : ""}</div>
      <div class="stats" style="margin-bottom:16px">
        <span>Copies Owned<b>${c.qty}</b></span>
        <span>Unit Price<b>${c.unitPrice == null ? "–" : money(c.unitPrice)}</b></span>
        <span>Total Value<b>${c.unitPrice == null ? "–" : money(c.totalPrice)}</b></span>
      </div>
      ${c.img2 ? `<div style="margin-bottom:14px"><button type="button" data-act="flipModal">Flip to ${face === 0 ? "back" : "front"} face ↻</button></div>` : ""}
      <div style="font-size:13px;color:var(--mut);margin-bottom:4px">Pulled in drafts:</div>
      <div>${draftPills}</div>
    </div>
  `;
  modal.style.display = "flex";
}

const ARENA_EVENTS = {
  premier: {
    name: "Premier Draft",
    subtitle: "Best-of-One · Up to 7 wins or 3 losses · Human pod",
    type: "bo1_7_3",
    gemEntry: 1500,
    goldEntry: 10000,
    tiers: [
      { label: "0–3", wins: 0, gems: 50, packs: 1, playIn: 0, boxes: 0 },
      { label: "1–3", wins: 1, gems: 100, packs: 1, playIn: 0, boxes: 0 },
      { label: "2–3", wins: 2, gems: 250, packs: 2, playIn: 0, boxes: 0 },
      { label: "3–3", wins: 3, gems: 1000, packs: 2, playIn: 0, boxes: 0 },
      { label: "4–3", wins: 4, gems: 1400, packs: 3, playIn: 0, boxes: 0 },
      { label: "5–3", wins: 5, gems: 1600, packs: 4, playIn: 0, boxes: 0 },
      { label: "6–3", wins: 6, gems: 1800, packs: 5, playIn: 0, boxes: 0 },
      { label: "7–x", wins: 7, gems: 2200, packs: 6, playIn: 0, boxes: 0 },
    ],
  },
  quick: {
    name: "Quick Draft",
    subtitle: "Best-of-One · Up to 7 wins or 3 losses · Bot pod",
    type: "bo1_7_3",
    gemEntry: 750,
    goldEntry: 5000,
    tiers: [
      { label: "0–3", wins: 0, gems: 50, packs: 1.2, playIn: 0, boxes: 0 },
      { label: "1–3", wins: 1, gems: 100, packs: 1.22, playIn: 0, boxes: 0 },
      { label: "2–3", wins: 2, gems: 200, packs: 1.24, playIn: 0, boxes: 0 },
      { label: "3–3", wins: 3, gems: 300, packs: 1.26, playIn: 0, boxes: 0 },
      { label: "4–3", wins: 4, gems: 450, packs: 1.3, playIn: 0, boxes: 0 },
      { label: "5–3", wins: 5, gems: 650, packs: 1.35, playIn: 0, boxes: 0 },
      { label: "6–3", wins: 6, gems: 850, packs: 1.4, playIn: 0, boxes: 0 },
      { label: "7–x", wins: 7, gems: 950, packs: 2.0, playIn: 0, boxes: 0 },
    ],
  },
  traditional: {
    name: "Traditional Draft",
    subtitle: "Best-of-Three · 3 matches total · Unranked human pod",
    type: "bo3_3",
    gemEntry: 1500,
    goldEntry: 10000,
    tiers: [
      { label: "0–3", wins: 0, gems: 100, packs: 1, playIn: 0, boxes: 0 },
      { label: "1–2", wins: 1, gems: 250, packs: 1, playIn: 0, boxes: 0 },
      { label: "2–1", wins: 2, gems: 1000, packs: 3, playIn: 0, boxes: 0 },
      { label: "3–0", wins: 3, gems: 2500, packs: 6, playIn: 2, boxes: 0 },
    ],
  },
};

function getArenaEventDef(evKey, opts = ui) {
  if (evKey !== "direct") {
    return ARENA_EVENTS[evKey] || ARENA_EVENTS.premier;
  }

  const isUB = (opts.arenaDirectUniverse || "uw") === "ub";
  const isCollector = (opts.arenaDirectBooster || "play") === "collector";
  const setLabel = opts.arenaDirectSet?.trim()
    ? ` (${opts.arenaDirectSet.trim()})`
    : "";
  const boosterLabel = isCollector ? "Collector Booster" : "Play Booster";
  const univLabel = isUB ? "Universes Beyond" : "Universes Within";

  const gemEntry = isUB ? 8000 : 6000;
  const w3Gems = isUB ? 3600 : 2700;
  const w4Gems = isUB ? 7200 : 5400;
  const w5Gems = isUB ? 10800 : 8100;
  const w6GemsCollector = isUB ? 14400 : 10800;

  const tiers = [
    { label: "0–2", wins: 0, gems: 0, packs: 0, playIn: 0, boxes: 0 },
    { label: "1–2", wins: 1, gems: 0, packs: 0, playIn: 0, boxes: 0 },
    { label: "2–2", wins: 2, gems: 0, packs: 0, playIn: 0, boxes: 0 },
    { label: "3–2", wins: 3, gems: w3Gems, packs: 8, playIn: 0, boxes: 0 },
    { label: "4–2", wins: 4, gems: w4Gems, packs: 16, playIn: 0, boxes: 0 },
    { label: "5–2", wins: 5, gems: w5Gems, packs: 24, playIn: 0, boxes: 0 },
    isCollector
      ? {
          label: "6–2",
          wins: 6,
          gems: w6GemsCollector,
          packs: 32,
          playIn: 0,
          boxes: 0,
        }
      : { label: "6–2", wins: 6, gems: 0, packs: 0, playIn: 0, boxes: 1 },
    isCollector
      ? { label: "7–x", wins: 7, gems: 0, packs: 0, playIn: 0, boxes: 1 }
      : { label: "7–x", wins: 7, gems: 0, packs: 0, playIn: 0, boxes: 2 },
  ];

  return {
    name: `Arena Direct — ${univLabel}${setLabel}`,
    subtitle: `Best-of-One Sealed · ${boosterLabel} Box Prizes · Up to 7 wins or 2 losses`,
    type: "bo1_7_2",
    isDirect: true,
    boosterLabel,
    gemEntry,
    goldEntry: null,
    tiers,
  };
}

function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - i + 1)) / i;
  return r;
}

function outcomeProbs(type, gameWinPct) {
  const p = Math.max(0, Math.min(1, gameWinPct / 100));
  const q = 1 - p;

  if (type === "bo1_7_2") {
    const probs = [];
    for (let w = 0; w <= 6; w++) {
      // w wins and 2 losses, where the 2nd loss occurs on game (w + 2)
      probs.push((w + 1) * Math.pow(p, w) * Math.pow(q, 2));
    }
    // 7 wins with 0 or 1 loss
    probs.push(Math.pow(p, 7) * (1 + 7 * q));
    return probs;
  }

  if (type === "bo1_7_3") {
    const probs = [];
    for (let w = 0; w <= 6; w++) {
      probs.push(binom(w + 2, w) * Math.pow(p, w) * Math.pow(q, 3));
    }
    let p7 = 0;
    for (let l = 0; l <= 2; l++) {
      p7 += binom(6 + l, 6) * Math.pow(p, 7) * Math.pow(q, l);
    }
    probs.push(p7);
    return probs;
  }

  const pm = p * p * (3 - 2 * p);
  const qm = 1 - pm;
  return [0, 1, 2, 3].map(
    (w) => binom(3, w) * Math.pow(pm, w) * Math.pow(qm, 3 - w),
  );
}

function calcArenaEv(evKey, gameWinPct) {
  const ev = getArenaEventDef(evKey);
  const probs = outcomeProbs(ev.type, gameWinPct);
  const entryGems = ev.gemEntry;
  const packVal = Number(ui.arenaPackVal) || 0;
  // Sealed events give 6 packs of cards instead of 3 draft packs (approx 2x draft cards value)
  const draftVal = (Number(ui.arenaDraftCardsVal) || 0) * (ev.isDirect ? 2 : 1);
  const rate = Math.max(1, Number(ui.arenaGemsPerDollar) || 200);
  const boxValUsd = ev.isDirect ? Number(ui.arenaDirectBoxUsd) || 0 : 0;
  const boxValGems = ev.isDirect ? boxPriceToGems(ui.arenaDirectBoxUsd) : 0;
  const playInVal = ui.arenaIncludePlayIn ? 200 : 0;

  let expGems = 0;
  let expPacks = 0;
  let expPlayIn = 0;
  let expBoxes = 0;

  const rows = ev.tiers.map((t, i) => {
    const prob = probs[i] || 0;
    const boxes = t.boxes || 0;
    const rewardValueGems =
      t.gems + t.packs * packVal + t.playIn * playInVal + boxes * boxValGems;
    const totalReturnGems = rewardValueGems + draftVal;
    const netGems = totalReturnGems - entryGems;

    expGems += prob * t.gems;
    expPacks += prob * t.packs;
    expPlayIn += prob * t.playIn;
    expBoxes += prob * boxes;

    return {
      ...t,
      boxes,
      prob,
      rewardValueGems,
      totalReturnGems,
      netGems,
      netGemsOnly: t.gems - entryGems,
    };
  });

  const expTotalGems =
    expGems +
    expPacks * packVal +
    expPlayIn * playInVal +
    expBoxes * boxValGems +
    draftVal;
  const expNetGems = expTotalGems - entryGems;
  const expNetGemsOnly = expGems - entryGems;

  return {
    ev,
    entryGems,
    expGems,
    expPacks,
    expPlayIn,
    expBoxes,
    expTotalGems,
    expNetGems,
    expNetGemsOnly,
    rows,
  };
}

function gemsToUsdStr(gems, signedMode = false) {
  const rate = Math.max(1, Number(ui.arenaGemsPerDollar) || 200);
  const usd = gems / rate;
  const prefix = signedMode
    ? usd > 0.005
      ? "+"
      : usd < -0.005
        ? "−"
        : ""
    : "";
  return `${prefix}$${Math.abs(usd).toFixed(2)}`;
}

export function renderArenaEvView(resultsOnly = false) {
  const host = $("#view-arena");
  if (!host) return;

  const res = calcArenaEv(ui.arenaEvent, ui.arenaWinRate);
  const {
    ev,
    entryGems,
    expGems,
    expPacks,
    expPlayIn,
    expBoxes,
    expTotalGems,
    expNetGems,
    expNetGemsOnly,
    rows,
  } = res;

  let breakEvenTotal = null;
  let breakEvenInfinite = null;
  for (let wr = 0; wr <= 100; wr += 0.5) {
    const test = calcArenaEv(ui.arenaEvent, wr);
    if (breakEvenTotal === null && test.expNetGems >= 0) breakEvenTotal = wr;
    if (breakEvenInfinite === null && test.expNetGemsOnly >= 0)
      breakEvenInfinite = wr;
  }

  const benchmarks = [45, 50, 55, 60, 65, 70];
  const compRows = benchmarks
    .map((wr) => {
      const pRes = calcArenaEv("premier", wr);
      const qRes = calcArenaEv("quick", wr);
      const tRes = calcArenaEv("traditional", wr);
      const dRes = calcArenaEv("direct", wr);
      const isCurrent = Math.abs(wr - ui.arenaWinRate) < 0.5;
      return `<tr class="${isCurrent ? "on" : ""}">
      <td><b>${wr}%</b></td>
      <td class="${cls(pRes.expNetGems)}"><b>${signedGems(pRes.expNetGems)}</b><br><small>${Math.round(pRes.expGems)}g · ${pRes.expPacks.toFixed(1)}p</small></td>
      <td class="${cls(qRes.expNetGems)}"><b>${signedGems(qRes.expNetGems)}</b><br><small>${Math.round(qRes.expGems)}g · ${qRes.expPacks.toFixed(1)}p</small></td>
      <td class="${cls(tRes.expNetGems)}"><b>${signedGems(tRes.expNetGems)}</b><br><small>${Math.round(tRes.expGems)}g · ${tRes.expPacks.toFixed(1)}p</small></td>
      <td class="${cls(dRes.expNetGems)}"><b>${signedGems(dRes.expNetGems)}</b> (${gemsToUsdStr(dRes.expNetGems, true)})<br><small>${Math.round(dRes.expGems)}g · ${(dRes.expBoxes * 100).toFixed(1)}% box</small></td>
    </tr>`;
    })
    .join("");

  const outcomeRows = rows
    .map((r) => {
      const shortBoxLabel = (ev.boosterLabel || "").replace(
        /\s*Booster\b/i,
        "",
      );
      const boxStr =
        r.boxes > 0
          ? `<span class="badge" style="margin-left:0;white-space:nowrap">${r.boxes}× ${esc(shortBoxLabel)}</span>`
          : "–";
      return `<tr>
        <td style="white-space:nowrap"><b>${r.label}</b></td>
        <td>${(r.prob * 100).toFixed(1)}%</td>
        <td>${r.gems.toLocaleString()}</td>
        <td>${Number.isInteger(r.packs) ? r.packs : r.packs.toFixed(2)}</td>
        ${ev.isDirect ? `<td>${boxStr}</td>` : ""}
        <td style="white-space:nowrap">${Math.round(r.totalReturnGems).toLocaleString()}g</td>
        <td style="white-space:nowrap" class="${cls(r.netGems)}"><b>${signedGems(r.netGems)}</b>${ev.isDirect ? ` <small>(${gemsToUserPriceStr(r.netGems, true)})</small>` : ""}</td>
      </tr>`;
    })
    .join("");

  const resultsHtml = `
      <small style="font-size:14px;font-weight:400;color:var(--mut)">Expected net value per run</small>
      <div class="big ${cls(expNetGems)}">
        ${signedGems(expNetGems)}
        ${ev.isDirect ? `<span style="font-size:18px;margin-left:6px">(${gemsToUserPriceStr(expNetGems, true)})</span>` : ""}
      </div>

      <div class="stats" style="margin-top:12px">
        <span>Entry Cost<b>${Math.round(entryGems).toLocaleString()} gems${ev.isDirect ? ` (${gemsToUserPriceStr(entryGems)})` : ""}</b></span>
        <span>Expected Total Return<b>${Math.round(expTotalGems).toLocaleString()} gems${ev.isDirect ? ` (${gemsToUserPriceStr(expTotalGems)})` : ""}</b></span>
        <span>Avg Gems Won<b class="${cls(expNetGemsOnly)}">${Math.round(expGems).toLocaleString()} (${signedGems(expNetGemsOnly)})</b></span>
        <span>Break-Even Win Rate<b>${breakEvenTotal !== null ? breakEvenTotal.toFixed(1) + "%" : ">80%"}</b></span>
      </div>
      ${
        ev.type === "bo3_3"
          ? `<small style="display:block;margin-top:10px;color:var(--mut)">Traditional Draft uses Best-of-Three matches: a ${ui.arenaWinRate}% game win rate equals a <b>${(Math.pow(ui.arenaWinRate / 100, 2) * (3 - 2 * (ui.arenaWinRate / 100)) * 100).toFixed(1)}%</b> match win rate, plus ${expPlayIn.toFixed(2)} avg Play-In Points (valued at 200 gems/pt).</small>`
          : ""
      }
      ${buildArenaEvChartSvg(ui.arenaEvent, ui.arenaWinRate, ev.isDirect)}
    </section>

<div class="grid-2">
      <section class="card">
        <h2>Payout Breakdown (${esc(ev.name)} @ ${ui.arenaWinRate}%)</h2>
        <div class="wrap"><table>
          <tr><th>Record</th><th>Chance</th><th>Gems</th><th>Packs</th>${ev.isDirect ? "<th>Physical Prize</th>" : ""}<th>Total Value</th><th>Net +/−</th></tr>
          ${outcomeRows}
        </table></div>
      </section>

      <section class="card">
        <h2>Run Benchmarks &amp; Non-Gem Rewards</h2>
        <div class="stats" style="margin-top:12px">
          <span>Go Infinite (Gems Only)<b>${breakEvenInfinite !== null ? breakEvenInfinite.toFixed(1) + "%" : ">80%"}</b></span>
          <span>Avg Reward Packs<b>${expPacks.toFixed(2)}</b></span>
          ${
            ev.isDirect
              ? `<span>Avg Boxes / Run<b>${expBoxes.toFixed(3)} (${(expBoxes * 100).toFixed(1)}%)</b></span>`
              : ""
          }
        </div>
        <div style="margin-top:14px;display:flex;flex-direction:column;gap:4px">
          <small class="help-text">
            <b>Break-Even</b> is the win rate where gem prizes, reward packs (${ui.arenaPackVal}g each), opened pool cards${ev.type === "bo3_3" ? ", Play-In Points" : ""}${ev.isDirect ? `, and booster boxes (${Math.round(boxPriceToGems(ui.arenaDirectBoxUsd)).toLocaleString()}g each)` : ""} together cover the <b>${entryGems.toLocaleString()}g entry cost</b>.
          </small>
          <small class="help-text">
            <b>Go Infinite</b> is the win rate where raw gem prizes alone cover the ${entryGems.toLocaleString()}g entry cost (packs, pool cards, and boxes not counted).
          </small>
        </div>
      </section>
    </div>
  `;

  const bindEvChartInteraction = () => {
    const wrap = $("#arenaEvChartWrap");
    const svg = $("#arenaEvSvg");
    const tip = $("#arenaEvTip");
    if (!wrap || !svg || !tip) return;

    const padL = 68,
      padR = 20,
      W = 760;
    const plotW = W - padL - padR;

    const clientXToWr = (clientX) => {
      const currentSvg = $("#arenaEvSvg") || svg;
      const rect = currentSvg.getBoundingClientRect();
      if (!rect.width) return ui.arenaWinRate;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      const ratio = (svgX - padL) / plotW;
      return Math.round(Math.max(30, Math.min(80, 30 + ratio * 50)));
    };

    const showTipForWr = (wr) => {
      const currentTip = $("#arenaEvTip");
      if (!currentTip) return;
      const r = calcArenaEv(ui.arenaEvent, wr);
      currentTip.innerHTML = `Win Rate: <b>${wr}%</b><br>Expected Net EV: <b class="${cls(r.expNetGems)}">${signedGems(r.expNetGems)}</b>${ev.isDirect ? ` <small>(${gemsToUserPriceStr(r.expNetGems, true)})</small>` : ""}`;
      currentTip.style.display = "block";
      const pct = (wr - 30) / 50;
      currentTip.style.left = pct > 0.65 ? "auto" : Math.max(8, pct * 75) + "%";
      currentTip.style.right = pct > 0.65 ? "8px" : "auto";
      currentTip.style.top = "8px";
    };

    let dragging = false;

    const applyWrFromPointer = (clientX) => {
      const nextWr = clientXToWr(clientX);
      if (nextWr !== ui.arenaWinRate) {
        ui.arenaWinRate = nextWr;
        const wrInput = $("#arenaWrInput");
        if (wrInput) wrInput.value = nextWr;
        renderArenaEvView(true);
      }
      showTipForWr(nextWr);
    };

    svg.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dragging = true;
      applyWrFromPointer(e.clientX);

      const onMove = (evMove) => {
        if (dragging) applyWrFromPointer(evMove.clientX);
      };
      const onUp = () => {
        dragging = false;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    svg.addEventListener("pointermove", (e) => {
      if (!dragging) {
        showTipForWr(clientXToWr(e.clientX));
      }
    });

    wrap.addEventListener("mouseleave", () => {
      if (!dragging) tip.style.display = "none";
    });
  };

  if (resultsOnly) {
    const resHost = $("#arenaResults");
    if (resHost) {
      resHost.innerHTML = resultsHtml;
      bindEvChartInteraction();
      return;
    }
  }

  const directControls = ev.isDirect
    ? `
      <div class="row-flex" style="margin:0 0 18px;padding:12px;border:1px solid var(--bd);border-radius:8px;flex-wrap:wrap;gap:14px;align-items:end">
        <label style="max-width:190px">
          Universe Type
          <select data-act="arenaDirectUniverse">
            <option value="uw" ${ui.arenaDirectUniverse === "uw" ? "selected" : ""}>Universes Within</option>
            <option value="ub" ${ui.arenaDirectUniverse === "ub" ? "selected" : ""}>Universes Beyond</option>
          </select>
        </label>
        <label style="max-width:185px">
          Booster Box Type
          <select data-act="arenaDirectBooster">
            <option value="play" ${ui.arenaDirectBooster === "play" ? "selected" : ""}>Play Boosters (6 &amp; 7 wins)</option>
            <option value="collector" ${ui.arenaDirectBooster === "collector" ? "selected" : ""}>Collector Boosters (7 wins)</option>
          </select>
        </label>
        <label style="min-width:170px;flex:1">
          Specific Set
          <input type="text" placeholder="e.g. Edge of Eternities, Final Fantasy..." value="${esc(ui.arenaDirectSet || "")}" data-act="arenaDirectSet">
        </label>
        <div style="display:flex;gap:8px;align-items:end">
          <label style="max-width:130px">
            Box Price (USD $)
            <input type="number" min="0" max="5000" step="1" value="${ui.arenaDirectBoxUsd}" data-act="arenaDirectBoxUsd">
          </label>
          <button type="button" id="fetchBoxPriceBtn" data-act="fetchArenaBoxPrice">Fetch Price</button>
        </div>
      </div>
      <div id="arenaBoxStatus" style="margin:-10px 0 14px;font-size:13px;color:var(--mut)">${esc(ui.arenaDirectBoxSource || "")}</div>
    `
    : "";

  host.innerHTML = `
    <section class="card">
      <div class="section-head">
        <div class="seg" role="group" aria-label="Arena event type">
          <button type="button" class="seg-btn ${ui.arenaEvent === "direct" ? "active" : ""}" data-act="arenaEvent" data-ev="direct">Arena Direct</button>
          <button type="button" class="seg-btn ${ui.arenaEvent === "premier" ? "active" : ""}" data-act="arenaEvent" data-ev="premier">Premier Draft</button>
          <button type="button" class="seg-btn ${ui.arenaEvent === "quick" ? "active" : ""}" data-act="arenaEvent" data-ev="quick">Quick Draft</button>
          <button type="button" class="seg-btn ${ui.arenaEvent === "traditional" ? "active" : ""}" data-act="arenaEvent" data-ev="traditional">Traditional Draft</button>
        </div>
      </div>

      ${directControls}

      <div class="row-flex" style="margin:14px 0 18px;flex-wrap:wrap;gap:14px;align-items:end">
        <label style="max-width:155px">
          Game Win Rate (%)
          <input type="number" id="arenaWrInput" min="0" max="100" step="0.5" value="${ui.arenaWinRate}" data-act="arenaWinRate">
        </label>
        <label style="max-width:155px">
          Pack Value (gems)
          <input type="number" min="0" max="10000" step="10" value="${ui.arenaPackVal}" data-act="arenaPackVal">
        </label>
      </div>

      <div id="arenaResults">
        ${resultsHtml}
      </div>
  `;
  bindEvChartInteraction();
}
