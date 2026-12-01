import { $, S, ui, esc, money, signed, cls, cur, unit, paidIn, val, cardImgUrl, save } from './state.js';
import { backfillMissingImages } from './scryfall.js';

function formatRecord(s, includePct = false) {
  const w = s.wins || 0;
  const l = s.losses || 0;
  const d = s.draws || 0;
  const total = w + l + d;
  if (!total) return '–';
  const base = `${w}–${l}${d ? `–${d}` : ''}`;
  if (!includePct) return base;
  const pct = Math.round((w / total) * 100);
  return `${base} (${pct}%)`;
}

function recordClass(s) {
  const w = s.wins || 0;
  const l = s.losses || 0;
  if (w > l) return 'pos';
  if (l > w) return 'neg';
  return '';
}

export function renderLandingHero(isSignedIn) {
  let hero = $('#landingHero');
  if (!hero) {
    hero = document.createElement('section');
    hero.id = 'landingHero';
    hero.className = 'card';
    hero.style.cssText = 'text-align:center;padding:44px 24px;margin:24px 0';
    const host = document.querySelector('main') || document.body;
    const header = host.querySelector('header');
    if (header) header.insertAdjacentElement('afterend', hero);
    else host.prepend(hero);
  }

  const showLanding = !isSignedIn && S.sessions.length === 0 && !ui.guestDismissed;
  const nav = document.querySelector('header .tabs');
  const rateNote = $('#rate');

  if (!showLanding) {
    hero.style.display = 'none';
    if (nav) nav.style.display = '';
    if (rateNote) rateNote.style.display = '';
    return false;
  }

  hero.style.display = '';
  if (nav) nav.style.display = 'none';
  if (rateNote) rateNote.style.display = 'none';
  $('#view-drafts').style.display = 'none';
  $('#view-overview').style.display = 'none';
  $('#view-cards').style.display = 'none';

  hero.innerHTML = `
    <h2 style="font-size:24px;margin-bottom:10px">Track Your MTG Draft Value &amp; Win Rate</h2>
    <p style="color:var(--mut);max-width:520px;margin:0 auto 24px">
      Log your draft picks, compare live Scryfall card prices against entry fees, and track your match win rate across every event.
    </p>
    <div class="stats" style="justify-content:center;margin-bottom:26px">
      <span>Card Value<b>Live Scryfall Prices</b></span>
      <span>Performance<b>Match Win Rate &amp; ROI</b></span>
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

export function buildAllCards(groupIdentical = true) {
  const map = new Map();
  S.sessions.forEach(s => {
    s.cards.forEach(c => {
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
          latestDate: s.date || '',
          drafts: []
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
      if ((s.date || '') > item.latestDate) item.latestDate = s.date || '';
      const existingDraft = item.drafts.find(d => d.id === s.id);
      if (existingDraft) {
        existingDraft.qty += c.qty;
      } else {
        item.drafts.push({ id: s.id, name: s.name, date: s.date, qty: c.qty });
      }
    });
  });
  return [...map.values()];
}

export function renderDraftsView() {
  let tv = 0, tp = 0, tc = 0, tw = 0, tl = 0, td = 0;
  const rows = S.sessions.map(s => {
    const v = val(s);
    const pd = paidIn(s);
    const d = v - pd;
    tv += v;
    tp += pd;
    tc += s.cards.reduce((t, c) => t + c.qty, 0);
    tw += s.wins || 0;
    tl += s.losses || 0;
    td += s.draws || 0;
    return `<tr class="row ${s.id === S.active ? 'on' : ''}" data-act="open" data-id="${s.id}">
      <td>${esc(s.name)}<br><small>${esc(s.date)}</small></td>
      <td class="${recordClass(s)}">${formatRecord(s)}</td>
      <td>${money(v)}</td>
      <td>${money(pd)}</td>
      <td class="${cls(d)}">${signed(d)}</td>
    </tr>`;
  }).join('');

  const allRec = formatRecord({ wins: tw, losses: tl, draws: td });
  const allRecCls = recordClass({ wins: tw, losses: tl });

  $('#draftList').innerHTML = S.sessions.length
    ? `<div class="wrap"><table>
        <tr><th>Draft</th><th>Record</th><th>Value</th><th>Paid</th><th>+/−</th></tr>
        <tr class="row all-row ${S.active === 'ALL' ? 'on' : ''}" data-act="all">
          <td><b>All Drafts Combined</b><br><small>${S.sessions.length} draft${S.sessions.length === 1 ? '' : 's'} · ${tc} cards</small></td>
          <td class="${allRecCls}"><b>${allRec}</b></td>
          <td><b>${money(tv)}</b></td>
          <td><b>${money(tp)}</b></td>
          <td class="${cls(tv - tp)}"><b>${signed(tv - tp)}</b></td>
        </tr>
        ${rows}
      </table></div>`
    : `<div class="empty">No drafts yet. Create one to start entering cards.</div>`;

  if (S.active === 'ALL') {
    $('#addForm').style.display = 'none';
    if (!S.sessions.length) {
      $('#sess').innerHTML = '';
      return;
    }
    const combined = buildAllCards(true).sort((a, b) => (b.totalPrice - a.totalPrice) || a.name.localeCompare(b.name));
    const d = tv - tp;
    const body = combined.map(c => {
      const draftNames = c.drafts.map(x => `${x.name}${x.qty > 1 ? ` (×${x.qty})` : ''}`).join(', ');
      return `<tr>
        <td>${esc(c.name)} <small>${esc(c.set)}${c.num ? ' #' + esc(c.num) : ''}</small>${c.foil ? '<span class="badge">Foil</span>' : ''}<br><small>${esc(draftNames)}</small></td>
        <td>${c.qty}</td>
        <td>${c.unitPrice == null ? '–' : money(c.unitPrice)}</td>
        <td>${c.unitPrice == null ? '–' : money(c.totalPrice)}</td>
      </tr>`;
    }).join('');

    $('#sess').innerHTML = `<div class="card">
      <div class="section-head">
        <h2>All Drafts Combined (${S.sessions.length} event${S.sessions.length === 1 ? '' : 's'})</h2>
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
      <div class="wrap" style="margin-top:14px">${combined.length
        ? `<table><tr><th>Card</th><th>Qty</th><th>Each</th><th>Total</th></tr>${body}</table>`
        : `<div class="empty">No cards across any drafts yet.</div>`}</div>
      <div id="statusAll" class="err" style="margin-top:8px"></div>
    </div>`;
    return;
  }

  const s = cur();
  $('#addForm').style.display = s ? '' : 'none';
  if (!s) {
    $('#sess').innerHTML = '';
    return;
  }

  const v = val(s);
  const pd = paidIn(s);
  const d = v - pd;
  const n = s.cards.reduce((t, c) => t + c.qty, 0);
  const body = s.cards.map((c, i) => {
    const u = unit(c);
    return `<tr>
      <td>${esc(c.name)} <small>${esc(c.set)}${c.num ? ' #' + esc(c.num) : ''}</small></td>
      <td><input type="number" min="1" value="${c.qty}" data-act="qty" data-i="${i}" aria-label="Quantity"></td>
      <td><input type="checkbox" ${c.foil ? 'checked' : ''} data-act="foil" data-i="${i}" aria-label="Foil"></td>
      <td>${u == null ? '–' : money(u)}</td>
      <td>${u == null ? '–' : money(u * c.qty)}</td>
      <td><button data-act="del" data-i="${i}" aria-label="Remove card">×</button></td>
    </tr>`;
  }).join('');

  const w = s.wins || 0;
  const l = s.losses || 0;
  const dr = s.draws || 0;
  const mTotal = w + l + dr;
  const mPct = mTotal > 0 ? Math.round((w / mTotal) * 100) + '%' : '–';

  $('#sess').innerHTML = `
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
      <div class="wrap" style="margin-top:14px">${s.cards.length
        ? `<table><tr><th>Card</th><th>Qty</th><th>Foil</th><th>Each</th><th>Total</th><th></th></tr>${body}</table>`
        : `<div class="empty">No cards yet. Paste your picks below.</div>`}</div>
      <div class="row-flex" style="margin-top:14px">
        <button data-act="refresh">Refresh prices</button>
        <button data-act="delsess">Delete draft</button>
      </div>
      <div id="status2" class="err" style="margin-top:8px"></div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="section-head">
        <h2>Match Record</h2>
        <span id="recSummaryBadge" class="${recordClass(s)}" style="font-weight:700;font-size:15px">${formatRecord(s, true)}</span>
      </div>
      <div class="row-flex" style="margin-bottom:14px">
        <label style="max-width:110px">Wins<input type="number" min="0" max="99" value="${w}" data-rec="wins"></label>
        <label style="max-width:110px">Losses<input type="number" min="0" max="99" value="${l}" data-rec="losses"></label>
        <label style="max-width:110px">Draws<input type="number" min="0" max="99" value="${dr}" data-rec="draws"></label>
      </div>
      <div class="stats">
        <span>Record<b id="recStatText" class="${recordClass(s)}">${formatRecord(s)}</b></span>
        <span>Win Rate<b id="recStatPct" class="${recordClass(s)}">${mPct}</b></span>
        <span>Matches Played<b id="recStatTotal">${mTotal}</b></span>
      </div>
    </div>
  `;

  $('#sess').querySelectorAll('[data-rec]').forEach(inp => {
    const updateRec = () => {
      const field = inp.dataset.rec;
      s[field] = Math.max(0, parseInt(inp.value, 10) || 0);
      save();

      const nw = s.wins || 0;
      const nl = s.losses || 0;
      const nd = s.draws || 0;
      const nm = nw + nl + nd;
      const rc = recordClass(s);

      const badge = $('#recSummaryBadge');
      const stText = $('#recStatText');
      const stPct = $('#recStatPct');
      const stTot = $('#recStatTotal');
      if (badge) { badge.className = rc; badge.textContent = formatRecord(s, true); }
      if (stText) { stText.className = rc; stText.textContent = formatRecord(s); }
      if (stPct) { stPct.className = rc; stPct.textContent = nm > 0 ? Math.round((nw / nm) * 100) + '%' : '–'; }
      if (stTot) { stTot.textContent = nm; }

      const sideCell = document.querySelector(`#draftList tr[data-id="${s.id}"] td:nth-child(2)`);
      if (sideCell) {
        sideCell.className = rc;
        sideCell.textContent = formatRecord(s);
      }
    };
    inp.addEventListener('input', updateRec);
    inp.addEventListener('change', updateRec);
  });
}

export function renderOverview() {
  document.querySelectorAll('[data-act="chartMode"]').forEach(b => b.classList.toggle('active', b.dataset.mode === S.chartMode));

  const viewMode = S.overviewView || 'value';
  const summaryEl = $('#overviewSummary');

  let modeBar = $('#overviewModeBar');
  if (!modeBar && summaryEl?.parentElement) {
    modeBar = document.createElement('div');
    modeBar.id = 'overviewModeBar';
    modeBar.style.cssText = 'display:flex;justify-content:flex-end;margin-bottom:14px';
    modeBar.innerHTML = `<button type="button" id="overviewToggleBtn"></button>`;
    summaryEl.parentElement.insertBefore(modeBar, summaryEl);

    $('#overviewToggleBtn').addEventListener('click', () => {
      S.overviewView = (S.overviewView || 'value') === 'value' ? 'performance' : 'value';
      save(true);
      renderOverview();
    });
  }
  const toggleBtn = $('#overviewToggleBtn');
  if (toggleBtn) {
    toggleBtn.textContent = viewMode === 'value' ? 'Performance' : 'Value';
  }

  let wrCard = $('#winrateOverview');
  if (!wrCard && $('#chartWrap')?.parentElement) {
    wrCard = document.createElement('div');
    wrCard.id = 'winrateOverview';
    wrCard.className = 'card';
    wrCard.style.marginTop = '16px';
    $('#chartWrap').parentElement.insertAdjacentElement('afterend', wrCard);
  }
  if (wrCard) wrCard.style.display = viewMode === 'performance' ? '' : 'none';

  if (!S.sessions.length) {
    summaryEl.innerHTML = '';
    $('#chartWrap').innerHTML = `<div class="empty">Add some drafts to see your stats over time.</div>`;
    $('#bestEvents').innerHTML = `<div class="empty">No events yet.</div>`;
    $('#worstEvents').innerHTML = `<div class="empty">No events yet.</div>`;
    if (wrCard) wrCard.innerHTML = '';
    return;
  }

  const chrono = [...S.sessions].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id.localeCompare(b.id));
  let cumPaid = 0, cumVal = 0, totW = 0, totL = 0, totD = 0;

  const points = chrono.map(s => {
    const p = paidIn(s);
    const v = val(s);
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
      name: s.name,
      date: s.date || 'No date',
      paid: S.chartMode === 'cumulative' ? cumPaid : p,
      val: S.chartMode === 'cumulative' ? cumVal : v,
      net: v - p,
      rec: formatRecord(s, true),
      cumRec: `${totW}–${totL}${totD ? `–${totD}` : ''}`,
      matches: m,
      winPct: S.chartMode === 'cumulative' ? cumPct : draftPct,
      draftWinPct: draftPct
    };
  });

  const totMatches = totW + totL + totD;
  const overallWinRate = totMatches > 0 ? ((totW / totMatches) * 100).toFixed(1) + '%' : '–';
  const overallRecStr = totMatches > 0 ? `${totW}–${totL}${totD ? `–${totD}` : ''}` : '–';
  const winRateCls = totMatches === 0 ? '' : totW > totL ? 'pos' : totL > totW ? 'neg' : '';

  const rankedEvents = S.sessions.map(s => {
    const v = val(s);
    const p = paidIn(s);
    const w = s.wins || 0;
    const l = s.losses || 0;
    const d = s.draws || 0;
    const m = w + l + d;
    return {
      id: s.id,
      name: s.name,
      date: s.date,
      val: v,
      paid: p,
      net: v - p,
      wins: w,
      losses: l,
      matches: m,
      winPct: m > 0 ? (w / m) * 100 : -1,
      rec: formatRecord(s, true),
      recCls: recordClass(s)
    };
  });

  if (viewMode === 'performance') {
    const playedEvents = rankedEvents.filter(e => e.matches > 0);
    const winningDrafts = playedEvents.filter(e => e.wins > e.losses).length;
    const trophies = playedEvents.filter(e => e.losses === 0 && e.wins >= 3).length;
    const avgWins = playedEvents.length > 0 ? (totW / playedEvents.length).toFixed(1) : '–';

    summaryEl.innerHTML = `
      <span>Overall Record<b class="${winRateCls}">${overallRecStr}</b></span>
      <span>Match Win Rate<b class="${winRateCls}">${overallWinRate}</b></span>
      <span>Winning Drafts<b>${winningDrafts} / ${playedEvents.length}</b></span>
      <span>Avg Wins / Draft<b>${avgWins}</b></span>
      <span>Undefeated (3–0+)<b>${trophies}</b></span>
    `;

    const perfPoints = points.filter(p => p.winPct !== null);
    if (!perfPoints.length) {
      $('#chartWrap').innerHTML = `<div class="empty">Enter wins and losses on a draft to chart your win rate over time.</div>`;
    } else {
      const W = 760, H = 250, padL = 54, padR = 20, padT = 18, padB = 34;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const xAt = i => perfPoints.length === 1 ? padL + plotW / 2 : padL + (i / (perfPoints.length - 1)) * plotW;
      const yAt = pct => padT + plotH - (pct / 100) * plotH;

      const gridLines = [0, 25, 50, 75, 100].map(pct => {
        const y = yAt(pct);
        const isFifty = pct === 50;
        return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${isFifty ? 'var(--mut)' : 'var(--bd)'}" stroke-dasharray="${pct === 0 ? '' : '3,3'}" opacity="${isFifty ? '0.65' : '1'}"/>
          <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="11">${pct}%</text>`;
      }).join('');

      const wrCoords = perfPoints.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.winPct).toFixed(1)}`).join(' ');
      const areaCoords = perfPoints.length > 1
        ? `${xAt(0).toFixed(1)},${yAt(0).toFixed(1)} ${wrCoords} ${xAt(perfPoints.length - 1).toFixed(1)},${yAt(0).toFixed(1)}`
        : '';

      const step = Math.max(1, Math.ceil(perfPoints.length / 6));
      const xLabels = perfPoints.map((p, i) => {
        if (i % step !== 0 && i !== perfPoints.length - 1) return '';
        return `<text x="${xAt(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--mut)" font-size="11">${esc(p.date)}</text>`;
      }).join('');

      const dots = perfPoints.map((p, i) => {
        const cx = xAt(i).toFixed(1);
        const cy = yAt(p.winPct).toFixed(1);
        return `<g class="chart-pt" data-idx="${i}" style="cursor:pointer">
          <circle cx="${cx}" cy="${cy}" r="5" fill="var(--acc)"/>
          <rect x="${(xAt(i) - 18).toFixed(1)}" y="${padT}" width="36" height="${plotH}" fill="transparent"/>
        </g>`;
      }).join('');

      $('#chartWrap').innerHTML = `
        <div id="chartTip" class="chart-tip"></div>
        <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Match win rate over time">
          ${gridLines}
          ${areaCoords ? `<polygon points="${areaCoords}" fill="var(--acc)" opacity="0.10"/>` : ''}
          ${perfPoints.length > 1 ? `<polyline fill="none" stroke="var(--acc)" stroke-width="2.5" points="${wrCoords}"/>` : ''}
          ${xLabels}
          ${dots}
        </svg>
        <div class="chart-legend">
          <span><i class="legend-dot" style="background:var(--acc)"></i>Match Win Rate (${S.chartMode === 'cumulative' ? 'Cumulative' : 'Per Draft'})</span>
          <span><i class="legend-dot" style="background:var(--mut)"></i>50% Break-Even Line</span>
        </div>
      `;

      const tip = $('#chartTip');
      $('#chartWrap').querySelectorAll('.chart-pt').forEach(el => {
        const show = () => {
          const p = perfPoints[+el.dataset.idx];
          const wrCls = p.winPct > 50 ? 'pos' : p.winPct < 50 ? 'neg' : '';
          tip.innerHTML = `<b>${esc(p.name)}</b> <small>(${esc(p.date)})</small><br>
            Draft Record: <b>${esc(p.rec)}</b><br>
            ${S.chartMode === 'cumulative' ? `Running Record: <b>${esc(p.cumRec)}</b><br>` : ''}
            Win Rate: <b class="${wrCls}">${p.winPct.toFixed(1)}%</b>`;
          tip.style.display = 'block';
          const pct = +el.dataset.idx / Math.max(1, perfPoints.length - 1);
          tip.style.left = pct > 0.65 ? 'auto' : Math.max(8, pct * 75) + '%';
          tip.style.right = pct > 0.65 ? '8px' : 'auto';
          tip.style.top = '8px';
        };
        el.addEventListener('mouseenter', show);
        el.addEventListener('click', () => {
          S.active = perfPoints[+el.dataset.idx].id;
          S.tab = 'drafts';
          document.dispatchEvent(new CustomEvent('dvt:rerender'));
        });
      });
      $('#chartWrap').addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    }

    const bestPerf = [...playedEvents]
      .sort((a, b) => (b.winPct - a.winPct) || (b.wins - a.wins) || (b.net - a.net))
      .slice(0, 5);
    const worstPerf = [...playedEvents]
      .sort((a, b) => (a.winPct - b.winPct) || (a.wins - b.wins) || (a.net - b.net))
      .slice(0, 5);

    const perfEventTable = list => list.length
      ? `<div class="wrap"><table>
          <tr><th>Event</th><th>Record</th><th>Win %</th><th>Net +/−</th></tr>
          ${list.map((e, idx) => `<tr class="row" data-act="openDraftFromOverview" data-id="${e.id}">
            <td><span class="rank-num">${idx + 1}.</span>${esc(e.name)}<br><small style="padding-left:22px">${esc(e.date)}</small></td>
            <td class="${e.recCls}"><b>${e.wins}–${e.losses}</b></td>
            <td class="${e.recCls}"><b>${Math.round(e.winPct)}%</b></td>
            <td class="${cls(e.net)}">${signed(e.net)}</td>
          </tr>`).join('')}
        </table></div>`
      : `<div class="empty">No recorded matches yet.</div>`;

    $('#bestEvents').innerHTML = perfEventTable(bestPerf);
    $('#worstEvents').innerHTML = perfEventTable(worstPerf);

    if (wrCard) {
      const perDraftRows = [...S.sessions]
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id.localeCompare(a.id))
        .map(s => {
          const w = s.wins || 0;
          const l = s.losses || 0;
          const d = s.draws || 0;
          const m = w + l + d;
          const pct = m > 0 ? ((w / m) * 100).toFixed(0) + '%' : '–';
          const net = val(s) - paidIn(s);
          return `<tr class="row" data-act="openDraftFromOverview" data-id="${s.id}">
            <td>${esc(s.name)}<br><small>${esc(s.date)}</small></td>
            <td class="${recordClass(s)}"><b>${formatRecord(s)}</b></td>
            <td class="${recordClass(s)}">${pct}</td>
            <td class="${cls(net)}">${signed(net)}</td>
          </tr>`;
        }).join('');

      wrCard.innerHTML = `
        <div class="section-head">
          <h2>All Drafts Performance</h2>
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
  const roi = cumPaid > 0 ? ((cumVal / cumPaid) * 100).toFixed(0) + '%' : '–';

  summaryEl.innerHTML = `
    <span>Total Card Value<b>${money(cumVal)}</b></span>
    <span>Total Money Spent<b>${money(cumPaid)}</b></span>
    <span>Net Profit / Loss<b class="${cls(netTotal)}">${signed(netTotal)}</b></span>
    <span>Value Recovery<b>${roi}</b></span>
  `;

  const W = 760, H = 250, padL = 68, padR = 20, padT = 18, padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxY = Math.max(10, ...points.flatMap(p => [p.paid, p.val])) * 1.12;
  const xAt = i => points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
  const yAt = v => padT + plotH - (v / maxY) * plotH;

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map(t => {
    const yVal = maxY * t;
    const y = yAt(yVal);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--bd)" stroke-dasharray="${t === 0 ? '' : '3,3'}"/>
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="11">${esc(money(yVal))}</text>`;
  }).join('');

  const valCoords = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.val).toFixed(1)}`).join(' ');
  const paidCoords = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.paid).toFixed(1)}`).join(' ');
  const areaCoords = points.length > 1
    ? `${xAt(0).toFixed(1)},${yAt(0).toFixed(1)} ${valCoords} ${xAt(points.length - 1).toFixed(1)},${yAt(0).toFixed(1)}`
    : '';

  const step = Math.max(1, Math.ceil(points.length / 6));
  const xLabels = points.map((p, i) => {
    if (i % step !== 0 && i !== points.length - 1) return '';
    return `<text x="${xAt(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--mut)" font-size="11">${esc(p.date)}</text>`;
  }).join('');

  const dots = points.map((p, i) => {
    const cx = xAt(i).toFixed(1);
    return `<g class="chart-pt" data-idx="${i}" style="cursor:pointer">
      <circle cx="${cx}" cy="${yAt(p.paid).toFixed(1)}" r="4.5" fill="var(--spend)"/>
      <circle cx="${cx}" cy="${yAt(p.val).toFixed(1)}" r="4.5" fill="var(--acc)"/>
      <rect x="${(xAt(i) - 18).toFixed(1)}" y="${padT}" width="36" height="${plotH}" fill="transparent"/>
    </g>`;
  }).join('');

  $('#chartWrap').innerHTML = `
    <div id="chartTip" class="chart-tip"></div>
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Money spent versus card value over time">
      ${gridLines}
      ${areaCoords ? `<polygon points="${areaCoords}" fill="var(--acc)" opacity="0.10"/>` : ''}
      ${points.length > 1 ? `<polyline fill="none" stroke="var(--spend)" stroke-width="2.5" points="${paidCoords}"/>` : ''}
      ${points.length > 1 ? `<polyline fill="none" stroke="var(--acc)" stroke-width="2.5" points="${valCoords}"/>` : ''}
      ${xLabels}
      ${dots}
    </svg>
    <div class="chart-legend">
      <span><i class="legend-dot" style="background:var(--acc)"></i>Card Value (${S.chartMode === 'cumulative' ? 'Cumulative' : 'Per Draft'})</span>
      <span><i class="legend-dot" style="background:var(--spend)"></i>Money Spent (${S.chartMode === 'cumulative' ? 'Cumulative' : 'Per Draft'})</span>
    </div>
  `;

  const tip = $('#chartTip');
  $('#chartWrap').querySelectorAll('.chart-pt').forEach(el => {
    const show = () => {
      const p = points[+el.dataset.idx];
      const diff = p.val - p.paid;
      tip.innerHTML = `<b>${esc(p.name)}</b> <small>(${esc(p.date)})</small><br>
        Card Value: <b>${money(p.val)}</b><br>
        Money Spent: <b>${money(p.paid)}</b><br>
        Difference: <b class="${cls(diff)}">${signed(diff)}</b>`;
      tip.style.display = 'block';
      const pct = +el.dataset.idx / Math.max(1, points.length - 1);
      tip.style.left = pct > 0.65 ? 'auto' : Math.max(8, pct * 75) + '%';
      tip.style.right = pct > 0.65 ? '8px' : 'auto';
      tip.style.top = '8px';
    };
    el.addEventListener('mouseenter', show);
    el.addEventListener('click', () => {
      S.active = points[+el.dataset.idx].id;
      S.tab = 'drafts';
      document.dispatchEvent(new CustomEvent('dvt:rerender'));
    });
  });
  $('#chartWrap').addEventListener('mouseleave', () => { tip.style.display = 'none'; });

  const best = [...rankedEvents].sort((a, b) => b.net - a.net).slice(0, 5);
  const worst = [...rankedEvents].sort((a, b) => a.net - b.net).slice(0, 5);

  const eventTable = list => `<div class="wrap"><table>
    <tr><th>Event</th><th>Value</th><th>Paid</th><th>+/−</th></tr>
    ${list.map((e, idx) => `<tr class="row" data-act="openDraftFromOverview" data-id="${e.id}">
      <td><span class="rank-num">${idx + 1}.</span>${esc(e.name)}<br><small style="padding-left:22px">${esc(e.date)}</small></td>
      <td>${money(e.val)}</td>
      <td>${money(e.paid)}</td>
      <td class="${cls(e.net)}"><b>${signed(e.net)}</b></td>
    </tr>`).join('')}
  </table></div>`;

  $('#bestEvents').innerHTML = eventTable(best);
  $('#worstEvents').innerHTML = eventTable(worst);
}

export function renderCardsView(renderFn) {
  const filterSel = $('#cardFilter');
  const prevFilter = ui.filter;
  const draftOpts = S.sessions.map(s => `<option value="draft:${esc(s.id)}">Draft: ${esc(s.name)} (${esc(s.date)})</option>`).join('');
  filterSel.innerHTML = `
    <option value="all">All finishes &amp; drafts</option>
    <option value="foil">Foil only</option>
    <option value="nonfoil">Non-foil only</option>
    ${draftOpts}
  `;
  if ([...filterSel.options].some(o => o.value === prevFilter)) {
    filterSel.value = prevFilter;
  } else {
    ui.filter = 'all';
    filterSel.value = 'all';
  }

  $('#cardSearch').value = ui.search;
  $('#cardSort').value = ui.sort;
  $('#cardGroup').checked = ui.group;

  const missingCount = S.sessions.flatMap(s => s.cards).filter(c => c.id && !c.img).length;
  const cacheBtn = $('#cacheImgsBtn');
  if (cacheBtn) cacheBtn.style.display = missingCount > 0 ? '' : 'none';

  const allItems = buildAllCards(ui.group);
  const totalCopies = allItems.reduce((t, c) => t + c.qty, 0);
  const uniquePrintings = new Set(allItems.map(c => `${c.id}|${c.foil ? 1 : 0}`)).size;
  const totalValue = allItems.reduce((t, c) => t + c.totalPrice, 0);

  $('#cardsStats').innerHTML = `
    <span>Total Cards<b>${totalCopies}</b></span>
    <span>Unique Cards<b>${uniquePrintings}</b></span>
    <span>Collection Value<b>${money(totalValue)}</b></span>
  `;

  const q = ui.search.trim().toLowerCase();
  let filtered = allItems.filter(c => {
    if (ui.filter === 'foil' && !c.foil) return false;
    if (ui.filter === 'nonfoil' && c.foil) return false;
    if (ui.filter.startsWith('draft:')) {
      const did = ui.filter.slice(6);
      if (!c.drafts.some(d => d.id === did)) return false;
    }
    if (q) {
      const hay = `${c.name} ${c.set} ${c.num || ''} ${c.drafts.map(d => d.name).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (ui.sort === 'price-desc') return ((b.unitPrice ?? -1) - (a.unitPrice ?? -1)) || a.name.localeCompare(b.name);
    if (ui.sort === 'price-asc') return ((a.unitPrice ?? 1e9) - (b.unitPrice ?? 1e9)) || a.name.localeCompare(b.name);
    if (ui.sort === 'name-asc') return a.name.localeCompare(b.name);
    if (ui.sort === 'qty-desc') return (b.qty - a.qty) || ((b.unitPrice ?? -1) - (a.unitPrice ?? -1));
    if (ui.sort === 'recent') return (b.latestDate || '').localeCompare(a.latestDate || '') || a.name.localeCompare(b.name);
    return 0;
  });

  if (!S.sessions.length || !allItems.length) {
    $('#cardsGallery').innerHTML = `<div class="empty">No cards in your collection yet. Add cards to a draft to see their artwork here.</div>`;
    return;
  }

  if (!filtered.length) {
    $('#cardsGallery').innerHTML = `<div class="empty">No cards match your current search or filter.</div>`;
    return;
  }

  const tiles = filtered.map(c => {
    const face = ui.flipped.has(c.key) && c.img2 ? 1 : 0;
    const src = cardImgUrl(c, face);
    const priceLabel = c.unitPrice == null ? '–' : money(c.unitPrice);
    const totalLabel = c.qty > 1 && c.unitPrice != null ? ` · ${money(c.totalPrice)}` : '';
    const subLeft = ui.group
      ? `${esc(c.set)}${c.num ? ' #' + esc(c.num) : ''}`
      : `${esc(c.drafts[0]?.name || '')}`;

    return `<article class="mtg-tile" data-act="openModal" data-key="${esc(c.key)}">
      <div class="mtg-art">
        ${src ? `<img src="${esc(src)}" alt="${esc(c.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">` : ''}
        <div class="art-fallback" style="display:${src ? 'none' : 'flex'}">
          <b>${esc(c.name)}</b>
          <span>${esc(c.set)} ${c.num ? '#' + esc(c.num) : ''}</span>
        </div>
        ${c.foil ? '<div class="foil-sheen"></div><span class="tile-foil">Foil</span>' : ''}
        ${c.qty > 1 ? `<span class="tile-qty">×${c.qty}</span>` : ''}
        ${c.img2 ? `<button type="button" class="tile-flip" data-act="flipCard" data-key="${esc(c.key)}" title="Flip card" aria-label="Flip card">↻</button>` : ''}
      </div>
      <div class="mtg-meta">
        <div class="mtg-title" title="${esc(c.name)}">${esc(c.name)}</div>
        <div class="mtg-sub">
          <span>${subLeft}</span>
          <span class="mtg-price">${priceLabel}${totalLabel}</span>
        </div>
      </div>
    </article>`;
  }).join('');

  $('#cardsGallery').innerHTML = `<div class="card-grid">${tiles}</div>`;

  if (missingCount > 0 && !ui.autoBackfillTried) {
    ui.autoBackfillTried = true;
    backfillMissingImages($, renderFn, true);
  }
}

export function renderModal() {
  const modal = $('#cardModal');
  if (!ui.modalKey) {
    modal.style.display = 'none';
    return;
  }
  const allItems = buildAllCards(ui.group);
  const c = allItems.find(x => x.key === ui.modalKey) || buildAllCards(true).find(x => x.key === ui.modalKey);
  if (!c) {
    ui.modalKey = null;
    modal.style.display = 'none';
    return;
  }

  const face = ui.modalFace === 1 && c.img2 ? 1 : 0;
  const src = cardImgUrl(c, face);
  const draftPills = c.drafts.map(d =>
    `<button type="button" class="draft-pill" data-act="jumpDraft" data-id="${esc(d.id)}">${esc(d.name)} (${esc(d.date)}) · ×${d.qty}</button>`
  ).join('');

  $('#modalBody').innerHTML = `
    <div class="modal-art">
      ${src ? `<img src="${esc(src)}" alt="${esc(c.name)}">` : ''}
      ${c.foil ? '<div class="foil-sheen"></div>' : ''}
      ${c.img2 ? `<button type="button" class="tile-flip" data-act="flipModal" title="Flip card" aria-label="Flip card">↻</button>` : ''}
    </div>
    <div>
      <h2 id="modalTitle" style="margin-bottom:4px">${esc(c.name)} ${c.foil ? '<span class="badge">Foil</span>' : ''}</h2>
      <div style="color:var(--mut);font-size:13px;margin-bottom:14px">${esc(c.set)}${c.num ? ' #' + esc(c.num) : ''}</div>
      <div class="stats" style="margin-bottom:16px">
        <span>Copies Owned<b>${c.qty}</b></span>
        <span>Unit Price<b>${c.unitPrice == null ? '–' : money(c.unitPrice)}</b></span>
        <span>Total Value<b>${c.unitPrice == null ? '–' : money(c.totalPrice)}</b></span>
      </div>
      ${c.img2 ? `<div style="margin-bottom:14px"><button type="button" data-act="flipModal">Flip to ${face === 0 ? 'back' : 'front'} face ↻</button></div>` : ''}
      <div style="font-size:13px;color:var(--mut);margin-bottom:4px">Pulled in drafts:</div>
      <div>${draftPills}</div>
    </div>
  `;
  modal.style.display = 'flex';
}