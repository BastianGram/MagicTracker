import {
  $,
  S,
  cur,
  normalizeSession,
  save,
  applyTheme,
  applySavedWinRateForEvent,
  ui,
  SETTINGS_KEYS,
  ARENA_EVENT_ENTRY,
  ARENA_FORMAT_LABELS,
} from "./state.js";
import { FIREBASE_CONFIG, getAuth, getValidAuth } from "./auth.js";

let renderCallback = () => {};
export const onSyncRender = (fn) => {
  renderCallback = fn;
};

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const EVENT_TYPE_MAP = {
  PremierDraft: "premier",
  QuickDraft: "quick",
  TradDraft: "traditional",
  ArenaDirect_Sealed: "direct",
};

// Known Universes Beyond set codes (expand as needed)
const UB_SETS = new Set(["LTR", "ACR", "FIN", "SPM", "TLA", "MH3"]);

export async function import17LandsCsv(file, applyArenaPayoutFn, renderFn) {
  if (!file) return;
  const text = await file.text();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    alert("The CSV file appears to be empty.");
    return;
  }

  const headers = parseCsvLine(lines[0]);
  const col = (name) =>
    headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());

  const iDate = col("Date (UTC)");
  const iExp = col("Expansion");
  const iType = col("Event Type");
  const iWins = col("Wins");
  const iLosses = col("Losses");

  if (iDate === -1 || iType === -1 || iWins === -1 || iLosses === -1) {
    alert(
      "Could not find expected 17Lands columns (Date (UTC), Event Type, Wins, Losses).",
    );
    return;
  }

  const existingKeys = new Set(S.sessions.map((s) => s.extId).filter(Boolean));

  let imported = 0;
  let skippedDupes = 0;
  let skippedUnsupported = 0;
  const newSessions = [];

  for (let r = 1; r < lines.length; r++) {
    const cells = parseCsvLine(lines[r]);
    const rawDate = cells[iDate] || "";
    const exp = (iExp !== -1 ? cells[iExp] : "") || "";
    const rawType = cells[iType] || "";
    const wins = Math.max(0, parseInt(cells[iWins], 10) || 0);
    const losses = Math.max(0, parseInt(cells[iLosses], 10) || 0);

    const eventType =
      EVENT_TYPE_MAP[rawType] ||
      (rawType.startsWith("ArenaDirect") ? "direct" : null);

    if (!eventType) {
      skippedUnsupported++;
      continue;
    }

    const extId = `17l_${rawDate}_${exp}_${rawType}_${wins}_${losses}`;
    if (existingKeys.has(extId)) {
      skippedDupes++;
      continue;
    }
    existingKeys.add(extId);

    const dateOnly =
      rawDate.slice(0, 10) || new Date().toISOString().slice(0, 10);
    const isUb = UB_SETS.has(exp.toUpperCase());
    const entryGems =
      eventType === "direct"
        ? isUb
          ? 8000
          : 6000
        : (ARENA_EVENT_ENTRY[eventType] ?? 1500);

    const sess = {
      id: "d" + Date.now() + "_" + r,
      extId,
      platform: "online",
      eventType,
      directUniverse: isUb ? "ub" : "uw",
      directBooster: "play",
      name: exp
        ? `${ARENA_FORMAT_LABELS[eventType]} (${exp})`
        : ARENA_FORMAT_LABELS[eventType],
      date: dateOnly,
      entryGems,
      gemsWon: 0,
      packsWon: 0,
      boxesWon: 0,
      boxUsd: null,
      wins,
      losses,
      draws: 0,
      cards: [],
    };

    if (applyArenaPayoutFn) applyArenaPayoutFn(sess);
    newSessions.push(sess);
    imported++;
  }

  if (newSessions.length) {
    // Keep newest first
    newSessions.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    S.sessions = [...newSessions, ...S.sessions];
    S.section = "online";
    save();
    if (renderFn) renderFn();
  }

  alert(
    `17Lands import complete:\n` +
      `• Imported: ${imported} event${imported === 1 ? "" : "s"}\n` +
      (skippedDupes ? `• Skipped duplicates: ${skippedDupes}\n` : "") +
      (skippedUnsupported
        ? `• Skipped unsupported formats (e.g. PickTwo/Contender): ${skippedUnsupported}`
        : ""),
  );
}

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

function pickSettings() {
  const out = {};
  for (const k of SETTINGS_KEYS) out[k] = S[k];
  return out;
}

export function merge(rem) {
  if (
    rem.settings &&
    Number.isFinite(rem.updatedAt) &&
    rem.updatedAt > (S.updatedAt || 0)
  ) {
    Object.assign(S, rem.settings);
    S.updatedAt = rem.updatedAt;
    applyTheme();
    applySavedWinRateForEvent(ui.arenaEvent);
  }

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
          stringValue: JSON.stringify({
            sessions: S.sessions,
            del: S.del,
            settings: pickSettings(),
            updatedAt: S.updatedAt || 0,
          }),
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
