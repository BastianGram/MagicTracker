import { $, S, cur, normalizeSession } from "./state.js";
import { FIREBASE_CONFIG, getAuth, getValidAuth } from "./auth.js";

let renderCallback = () => {};
export const onSyncRender = (fn) => {
  renderCallback = fn;
};

export const setSync = (m, state = "") => {
  const e = $("#sync");
  if (e) e.textContent = m;
  const pill = $("#syncPill");
  const auth = getAuth();
  if (pill) {
    pill.className = "sync-pill" + (state ? " " + state : "");
    if (!auth || !auth.uid) {
      pill.textContent = "Local only";
    } else if (state === "err") {
      pill.textContent = "● Sync error";
    } else {
      pill.textContent = "● " + m;
    }
  }
};

export const fillCfg = () => {
  const auth = getAuth();
  if (!auth || !auth.uid) {
    setSync("Signed out. Data is saved in this browser only.");
  } else {
    setSync(`Signed in as ${auth.email}`, "ok");
  }
};

const furl = (uid) =>
  `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/users/${uid}?key=${FIREBASE_CONFIG.apiKey}`;

export function merge(rem) {
  const del = { ...S.del };
  for (const k in rem.del || {}) {
    del[k] = Math.max(del[k] || 0, rem.del[k]);
  }
  const m = {};
  [...S.sessions, ...(rem.sessions || [])].forEach((s) => {
    if (!m[s.id] || (s.u || 0) > (m[s.id].u || 0)) m[s.id] = s;
  });
  S.del = del;
  S.sessions = Object.values(m)
    .filter((s) => !(del[s.id] > (s.u || 0)))
    .map((s) => normalizeSession(s, S.rates, S.cur))
    .sort((a, b) => b.id.localeCompare(a.id));
  if (S.active !== "ALL" && !cur()) S.active = null;
  renderCallback();
}

async function put(auth) {
  const r = await fetch(furl(auth.uid) + "&updateMask.fieldPaths=data", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.idToken}`,
    },
    body: JSON.stringify({
      fields: {
        data: {
          stringValue: JSON.stringify({ sessions: S.sessions, del: S.del }),
        },
      },
    }),
  });
  if (!r.ok) throw new Error((await r.json()).error?.message || "Save failed");
}

export async function pull() {
  const auth = await getValidAuth();
  if (!auth) return;
  setSync("Syncing…");
  try {
    const r = await fetch(furl(auth.uid), {
      headers: { Authorization: `Bearer ${auth.idToken}` },
    });
    let rem = { sessions: [], del: {} };
    if (r.ok) {
      const d = await r.json();
      if (d.fields?.data?.stringValue) {
        rem = JSON.parse(d.fields.data.stringValue);
      }
    } else if (r.status !== 404) {
      throw new Error((await r.json()).error?.message || "Sync failed");
    }
    merge(rem);
    await put(auth);
    setSync("Synced " + new Date().toLocaleTimeString(), "ok");
  } catch (e) {
    setSync("Sync failed: " + e.message, "err");
  }
}

let pt;
export function push() {
  if (!getAuth()) return;
  clearTimeout(pt);
  pt = setTimeout(async () => {
    const auth = await getValidAuth();
    if (!auth) return;
    put(auth)
      .then(() => setSync("Synced " + new Date().toLocaleTimeString(), "ok"))
      .catch((e) => setSync("Sync failed: " + e.message, "err"));
  }, 1500);
}

export function exportBackup() {
  const b = new Blob([JSON.stringify({ sessions: S.sessions, del: S.del })], {
    type: "application/json",
  });
  const l = document.createElement("a");
  l.href = URL.createObjectURL(b);
  l.download =
    "draft-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  l.click();
}

export function importBackup(file) {
  if (!file) return;
  file.text().then((x) => {
    try {
      merge(JSON.parse(x));
      setSync("Backup imported.", "ok");
    } catch (err) {
      setSync("Could not read that backup file.", "err");
    }
  });
}
