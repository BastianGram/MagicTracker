import { $, S, ui, esc, money, signed, cls, cur, unit, paidIn, val, cardImgUrl } from './state.js';
import { backfillMissingImages } from './scryfall.js';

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
  let tv = 0, tp = 0, tc = 0;
  const rows = S.sessions.map(s => {
    const v = val(s);
    const pd = paidIn(s);
    const d = v - pd;
    tv += v;
    tp += pd;
    tc += s.cards.reduce((t, c) => t + c.qty, 0);
    return `<tr class="row ${s.id === S.active ? 'on' : ''}" data-act="open" data-id="${s.id}">
      <td>${esc(s.name)}<br><small>${esc(s.date)}</small></td>
      <td>${money(v)}</td>
      <td>${money(pd)}</td>
      <td class="${cls(d)}">${signed(d)}</td>
    </tr>`;
  }).join('');

  $('#draftList').innerHTML = S.sessions.length
    ? `<div class="wrap"><table>
        <tr><th>Draft</th><th>Value</th><th>Paid</th><th>+/−</th></tr>
        <tr class="row all-row ${S.active === 'ALL' ? 'on' : ''}" data-act="all">
          <td><b>All Drafts Combined</b><br><small>${S.sessions.length} draft${S.sessions.length === 1 ? '' : 's'} · ${tc} cards</small></td>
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

  $('#sess').innerHTML = `<div class="card">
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
  </div>`;
}

export function renderOverview() {
  document.querySelectorAll('[data-act="chartMode"]').forEach(b => b.classList.toggle('active', b.dataset.mode === S.chartMode));
  document.querySelectorAll('[data-act="topSort"]').forEach(b => b.classList.toggle('active', b.dataset.sort === S.topSort));

  if (!S.sessions.length) {
    $('#overviewSummary').innerHTML = '';
    $('#chartWrap').innerHTML = `<div class="empty">Add some drafts to see your spending and card value over time.</div>`;
    $('#bestEvents').innerHTML = `<div class="empty">No events yet.</div>`;
    $('#worstEvents').innerHTML = `<div class="empty">No events yet.</div>`;
    $('#topCards').innerHTML = `<div class="empty">No cards yet.</div>`;
    return;
  }

  const chrono = [...S.sessions].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id.localeCompare(b.id));
  let cumPaid = 0, cumVal = 0;
  const points = chrono.map(s => {
    const p = paidIn(s);
    const v = val(s);
    cumPaid += p;
    cumVal += v;
    return {
      id: s.id,
      name: s.name,
      date: s.date || 'No date',
      paid: S.chartMode === 'cumulative' ? cumPaid : p,
      val: S.chartMode === 'cumulative' ? cumVal : v,
      net: v - p
    };
  });

  const netTotal = cumVal - cumPaid;
  const roi = cumPaid > 0 ? ((cumVal / cumPaid) * 100).toFixed(0) + '%' : '–';
  $('#overviewSummary').innerHTML = `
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

  const rankedEvents = S.sessions.map(s => {
    const v = val(s);
    const p = paidIn(s);
    return { id: s.id, name: s.name, date: s.date, val: v, paid: p, net: v - p };
  });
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

  const allCards = buildAllCards(true).filter(c => c.unitPrice != null);
  allCards.sort((a, b) => S.topSort === 'total'
    ? (b.totalPrice - a.totalPrice) || (b.unitPrice - a.unitPrice)
    : (b.unitPrice - a.unitPrice) || (b.totalPrice - a.totalPrice));
  const topList = allCards.slice(0, 15);

  $('#topCards').innerHTML = topList.length
    ? `<div class="wrap"><table>
        <tr><th>Card</th><th>Qty</th><th>Each</th><th>Total</th></tr>
        ${topList.map((c, idx) => {
          const draftNames = c.drafts.map(x => x.name).join(', ');
          return `<tr>
            <td><span class="rank-num">${idx + 1}.</span>${esc(c.name)} <small>${esc(c.set)}${c.num ? ' #' + esc(c.num) : ''}</small>${c.foil ? '<span class="badge">Foil</span>' : ''}<br><small style="padding-left:22px">${esc(draftNames)}</small></td>
            <td>${c.qty}</td>
            <td><b>${money(c.unitPrice)}</b></td>
            <td>${money(c.totalPrice)}</td>
          </tr>`;
        }).join('')}
      </table></div>`
    : `<div class="empty">No priced cards yet.</div>`;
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
