import { $, S, C, cur, setConfig } from './state.js';

let renderCallback = () => {};
export const onSyncRender = fn => { renderCallback = fn; };

export const setSync = (m, state = '') => {
  const e = $('#sync');
  if (e) e.textContent = m;
  const pill = $('#syncPill');
  if (pill) {
    pill.className = 'sync-pill' + (state ? ' ' + state : '');
    if (!C.p || !C.a || !C.k) {
      pill.textContent = 'Not configured';
    } else if (state === 'ok') {
      pill.textContent = '● ' + m;
    } else if (state === 'err') {
      pill.textContent = '● Sync error';
    } else {
      pill.textContent = '● ' + m;
    }
  }
};

export const fillCfg = () => {
  $('#cp').value = C.p || '';
  $('#ca').value = C.a || '';
  $('#ck').value = C.k || '';
  if (!C.p || !C.a || !C.k) {
    setSync('Not syncing yet. Your data is stored in this browser only.');
  } else {
    setSync('Configured', 'ok');
  }
};

const furl = () => `https://firestore.googleapis.com/v1/projects/${C.p}/databases/(default)/documents/sync/${C.k}?key=${C.a}`;

export function merge(rem) {
  const del = { ...S.del };
  for (const k in (rem.del || {})) {
    del[k] = Math.max(del[k] || 0, rem.del[k]);
  }
  const m = {};
  [...S.sessions, ...(rem.sessions || [])].forEach(s => {
    if (!m[s.id] || (s.u || 0) > (m[s.id].u || 0)) m[s.id] = s;
  });
  S.del = del;
  S.sessions = Object.values(m)
    .filter(s => !(del[s.id] > (s.u || 0)))
    .sort((a, b) => b.id.localeCompare(a.id));
  if (S.active !== 'ALL' && !cur()) S.active = null;
  renderCallback();
}

async function put() {
  const r = await fetch(furl() + '&updateMask.fieldPaths=data', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        data: {
          stringValue: JSON.stringify({ sessions: S.sessions, del: S.del })
        }
      }
    })
  });
  if (!r.ok) throw new Error((await r.json()).error.message);
}

export async function pull() {
  if (!C.p || !C.a || !C.k) return;
  setSync('Syncing…');
  try {
    const r = await fetch(furl());
    let rem = { sessions: [], del: {} };
    if (r.ok) {
      const d = await r.json();
      rem = JSON.parse(d.fields.data.stringValue);
    } else if (r.status !== 404) {
      throw new Error((await r.json()).error.message);
    }
    merge(rem);
    await put();
    setSync('Synced ' + new Date().toLocaleTimeString(), 'ok');
  } catch (e) {
    setSync('Sync failed: ' + e.message, 'err');
  }
}

let pt;
export function push() {
  if (!C.k || !C.p || !C.a) return;
  clearTimeout(pt);
  pt = setTimeout(() => {
    put()
      .then(() => setSync('Synced ' + new Date().toLocaleTimeString(), 'ok'))
      .catch(e => setSync('Sync failed: ' + e.message, 'err'));
  }, 1500);
}

export function saveConfig() {
  const k = $('#ck').value.trim() || Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    b => b.toString(16).padStart(2, '0')
  ).join('');
  setConfig({
    p: $('#cp').value.trim(),
    a: $('#ca').value.trim(),
    k
  });
  fillCfg();
  pull();
  const det = $('#syncDetails');
  if (det) det.open = false;
}

export function copySetupLink() {
  const u = location.href.split('#')[0] + '#setup=' + btoa(JSON.stringify(C));
  (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject())
    .then(() => setSync('Setup link copied. Open it on your other device. Treat it like a password.', 'ok'))
    .catch(() => prompt('Copy this link (treat it like a password):', u));
}

export function exportBackup() {
  const b = new Blob([JSON.stringify({ sessions: S.sessions, del: S.del })], { type: 'application/json' });
  const l = document.createElement('a');
  l.href = URL.createObjectURL(b);
  l.download = 'draft-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  l.click();
}

export function importBackup(file) {
  if (!file) return;
  file.text().then(x => {
    try {
      merge(JSON.parse(x));
      setSync('Backup imported.', 'ok');
    } catch (err) {
      setSync('Could not read that backup file.', 'err');
    }
  });
}
