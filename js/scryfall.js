import { S, cur, sleep, ui } from './state.js';

const NETMSG = 'Could not reach Scryfall. Download this folder and serve it over HTTP (or check that no ad blocker is blocking api.scryfall.com).';

export const extractImgs = c => {
  if (c.image_uris && c.image_uris.normal) {
    return { img: c.image_uris.normal, img2: null };
  }
  if (Array.isArray(c.card_faces)) {
    const f0 = c.card_faces[0]?.image_uris?.normal || null;
    const f1 = c.card_faces[1]?.image_uris?.normal || null;
    return { img: f0, img2: f1 };
  }
  return { img: null, img2: null };
};

async function api(path) {
  let r;
  try {
    r = await fetch('https://api.scryfall.com' + path, {
      headers: { 'Accept': 'application/json' }
    });
  } catch (e) {
    const x = new Error(NETMSG);
    x.net = true;
    throw x;
  }
  return r.json();
}

async function look(name, set, num, tok) {
  const q = encodeURIComponent;
  const get = async p => {
    const c = await api(p);
    return c.object === 'error' ? null : c;
  };
  const same = c => {
    const a = name.toLowerCase();
    const b = c.name.toLowerCase();
    return b.includes(a) || a.includes(b.split(' // ')[0]);
  };

  let c = null;
  if (num) {
    c = await get(`/cards/${q(set.toLowerCase())}/${q(num.replace(/^0+(?=\d)/, ''))}`);
    if (!c) throw new Error(`No card found for ${set} ${num}`);
  } else if (tok) {
    if (/^[a-z0-9]{2,5}$/i.test(tok)) {
      c = await get(`/cards/named?fuzzy=${q(name)}&set=${q(tok)}`);
    }
    if (!c) {
      const m = tok.match(/^([a-z]*)0*(\d+[a-z★]*)$/i);
      if (m) {
        if (m[1]) {
          const x = await get(`/cards/${q(m[1].toLowerCase())}/${q(m[2])}`);
          if (x && same(x)) c = x;
        }
        if (!c) {
          const d = await api(`/cards/search?q=${q(`"${name}" cn:${m[2]}`)}&unique=prints`);
          if (d.object === 'list' && d.data.length === 1) c = d.data[0];
          else if (d.object === 'list' && d.data.length > 1) {
            throw new Error(`Several printings match #${m[2]}. Add the set code, e.g. (BLB ${m[2]})`);
          }
        }
      }
    }
    if (!c) throw new Error(`Could not find version “${tok}”`);
  } else {
    const x = await api(`/cards/named?fuzzy=${q(name)}${set ? '&set=' + q(set) : ''}`);
    if (x.object === 'error') throw new Error(x.details || 'Not found');
    c = x;
  }

  const imgs = extractImgs(c);
  return {
    id: c.id,
    name: c.name,
    set: (c.set || '').toUpperCase(),
    num: c.collector_number,
    prices: c.prices,
    foil: !(c.finishes || []).includes('nonfoil'),
    img: imgs.img,
    img2: imgs.img2
  };
}

export async function addCards($, render) {
  const s = cur();
  if (!s) return;
  const lines = $('#lines').value.split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return;

  const btn = $('#addBtn');
  const st = $('#status');
  const failed = [];
  const fixes = [];
  let netErr = '';

  const showErr = () => failed
    .filter(f => f.msg)
    .map(f => `${f.line}: ${f.msg}`)
    .concat(netErr ? [netErr] : [])
    .join('\n');

  const defSet = $('#setcode').value.trim();
  S.lastSet = defSet;
  btn.disabled = true;
  st.textContent = '';

  for (let i = 0; i < lines.length; i++) {
    $('#addBtn').textContent = `Looking up ${i + 1}/${lines.length}…`;
    let l = lines[i];
    let qty = 1;
    let set = '';
    let m = l.match(/^(\d+)\s*x?\s+(.+)$/i);
    if (m) {
      qty = +m[1];
      l = m[2];
    }
    l = l.replace(/:\s*(Failed to fetch|No cards found|Could not reach).*$/i, '');
    let foil = false;
    l = l.replace(/\s*\(?\bfoil\b\)?\s*$/i, () => {
      foil = true;
      return '';
    });
    let num = '';
    let tok = '';
    m = l.match(/^(.+?)\s*\(([^)]+)\)(?:\s+(\S+))?$/);
    if (m) {
      l = m[1].trim();
      const a = m[2].trim();
      if (m[3]) {
        set = a;
        num = m[3];
      } else {
        const sp = a.split(/[\s\-\/]+/);
        if (sp.length > 1) {
          set = sp[0];
          num = sp[1];
        } else {
          tok = a;
        }
      }
    }
    if (!set && !tok && !num) set = defSet;

    try {
      const c = await look(l, set, num, tok);
      if (c.name.toLowerCase() !== l.toLowerCase() || num || tok) {
        fixes.push(l + ' → ' + c.name + ' [' + c.set + ' #' + c.num + ']');
      }
      if (foil) c.foil = true;
      const ex = s.cards.find(x => x.id === c.id && x.foil === c.foil);
      if (ex) {
        ex.qty += qty;
        if (!ex.img && c.img) ex.img = c.img;
        if (!ex.img2 && c.img2) ex.img2 = c.img2;
      } else {
        s.cards.push({ ...c, qty });
      }
    } catch (e) {
      if (e.net) {
        netErr = e.message;
        for (let j = i; j < lines.length; j++) failed.push({ line: lines[j], msg: '' });
        break;
      }
      failed.push({ line: lines[i], msg: e.message });
    }
    await sleep(110);
  }

  btn.disabled = false;
  btn.textContent = 'Look up prices';
  $('#lines').value = failed.map(f => f.line).join('\n');
  $('#note').textContent = fixes.length ? 'Matched: ' + fixes.join(', ') : '';
  $('#status').textContent = showErr();
  render();
  if (failed.length) $('#status').textContent = showErr();
}

export async function refreshSessions(sessions, statusEl, render) {
  const allCards = sessions.flatMap(s => s.cards);
  if (!allCards.length) return;
  if (statusEl) statusEl.textContent = 'Refreshing prices & images…';
  try {
    const uniqueIds = [...new Set(allCards.map(c => c.id))];
    for (let i = 0; i < uniqueIds.length; i += 75) {
      const ids = uniqueIds.slice(i, i + 75);
      const r = await fetch('https://api.scryfall.com/cards/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ identifiers: ids.map(id => ({ id })) })
      });
      const d = await r.json();
      (d.data || []).forEach(n => {
        const imgs = extractImgs(n);
        allCards.filter(c => c.id === n.id).forEach(c => {
          c.prices = n.prices;
          if (imgs.img) c.img = imgs.img;
          if (imgs.img2) c.img2 = imgs.img2;
        });
      });
      await sleep(110);
    }
    render();
  } catch (e) {
    if (statusEl) statusEl.textContent = 'Could not refresh: ' + e.message;
  }
}

export async function backfillMissingImages($, render, silent = false) {
  const missingCards = S.sessions.flatMap(s => s.cards).filter(c => c.id && !c.img);
  if (!missingCards.length) return;
  const btn = $('#cacheImgsBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Caching images…';
  }
  try {
    const uniqueIds = [...new Set(missingCards.map(c => c.id))];
    for (let i = 0; i < uniqueIds.length; i += 75) {
      const ids = uniqueIds.slice(i, i + 75);
      const r = await fetch('https://api.scryfall.com/cards/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ identifiers: ids.map(id => ({ id })) })
      });
      const d = await r.json();
      (d.data || []).forEach(n => {
        const imgs = extractImgs(n);
        missingCards.filter(c => c.id === n.id).forEach(c => {
          if (imgs.img) c.img = imgs.img;
          if (imgs.img2) c.img2 = imgs.img2;
          if (!c.prices) c.prices = n.prices;
        });
      });
      await sleep(110);
    }
    render();
  } catch (e) {
    if (!silent) alert('Could not fetch missing images: ' + e.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Cache missing images';
    }
  }
}

export async function loadRates(render) {
  try {
    const r = await fetch('https://api.frankfurter.dev/v1/latest?base=DKK&symbols=EUR,USD');
    const d = await r.json();
    if (d.rates && d.rates.EUR && d.rates.USD) {
      S.rates = { dkk: 1, eur: d.rates.EUR, usd: d.rates.USD };
      render();
    }
  } catch (e) {}
}
