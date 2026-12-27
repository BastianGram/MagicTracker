"""
MagicTracker Arena Watcher
==========================

Watches MTG Arena's Player.log while you play and automatically creates /
updates "online" draft sessions in your MagicTracker account (same account
you sign into on the website), so you don't have to enter Premier/Quick/
Traditional Draft or Arena Direct results by hand.

What it captures (v1, intentionally simple):
  - Event type (Premier / Quick / Traditional Draft, Arena Direct)
  - Current win/loss record for the event, updated as you play
  - Entry cost and gem/pack/box rewards -- computed the *same* deterministic
    payout tables the website uses (ARENA_EVENTS / getArenaEventDef in
    js/views.js), not parsed from the log. Arena's draft payouts are fixed
    per win/loss record, so this is exact, not a guess.

What it does NOT do yet:
  - Track individual draft picks / deck contents
  - Read your actual gem/gold balance deltas from the log

Arena's log format is unofficial and can change between client updates. This
script is defensive (it ignores anything it doesn't recognize instead of
crashing) but if events stop showing up after an Arena update, that's why --
run with --dry-run and send the output so the parser can be adjusted.

Setup required in MTG Arena:
  Options -> Account -> turn ON "Detailed Logs (Plugin Support)"
  (Arena will not write the data this tool needs without that setting.)

How it runs (the packaged .exe):
  Opening it from anywhere signs you in, copies the program to
  %LOCALAPPDATA%\\Programs\\MagicTrackerArenaWatcher, registers it to start at
  Windows sign-in and starts it in the background. The downloaded file is not
  needed after that. Run from source, it just watches in the current terminal.
"""

import argparse
import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import time
import getpass
from datetime import datetime

try:
    import winreg
except ImportError:  # not Windows: running from source still works
    winreg = None

try:
    import requests
except ImportError:
    print("Missing dependency 'requests'. Install it with: pip install requests")
    sys.exit(1)

FIREBASE_API_KEY = "AIzaSyDpf1gvv_aXosr6vDFWgnj62mD5W1Pe-Ms"
FIREBASE_PROJECT_ID = "draft-tracker-564da"

APP_NAME = "MagicTrackerArenaWatcher"
CONFIG_DIR = os.path.join(
    os.environ.get("APPDATA", os.path.expanduser("~")), APP_NAME
)
CONFIG_PATH = os.path.join(CONFIG_DIR, "config.json")

BACKGROUND_LOG_PATH = os.path.join(CONFIG_DIR, "watcher.log")

INSTALL_DIR = os.path.join(
    os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "Programs", APP_NAME
)
INSTALL_EXE = os.path.join(INSTALL_DIR, APP_NAME + ".exe")
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
UNINSTALL_KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall" + "\\" + APP_NAME

FROZEN = bool(getattr(sys, "frozen", False)) and winreg is not None

POLL_SECONDS = 5
RETRY_SECONDS = 30


class SignInExpired(Exception):
    """The saved sign-in no longer works; the user has to sign in again."""

# ---------------------------------------------------------------------------
# Payout tables -- ported 1:1 from js/views.js (ARENA_EVENTS / getArenaEventDef)
# so gem/pack/box rewards here always match what the website would show.
# If those tables change on the website, mirror the change here too.
# ---------------------------------------------------------------------------

ARENA_EVENTS = {
    "premier": {
        "name": "Premier Draft",
        "gemEntry": 1500,
        "tiers": [
            {"wins": 0, "gems": 50, "packs": 1, "boxes": 0},
            {"wins": 1, "gems": 100, "packs": 1, "boxes": 0},
            {"wins": 2, "gems": 250, "packs": 2, "boxes": 0},
            {"wins": 3, "gems": 1000, "packs": 2, "boxes": 0},
            {"wins": 4, "gems": 1400, "packs": 3, "boxes": 0},
            {"wins": 5, "gems": 1600, "packs": 4, "boxes": 0},
            {"wins": 6, "gems": 1800, "packs": 5, "boxes": 0},
            {"wins": 7, "gems": 2200, "packs": 6, "boxes": 0},
        ],
    },
    "quick": {
        "name": "Quick Draft",
        "gemEntry": 750,
        "tiers": [
            {"wins": 0, "gems": 50, "packs": 1.2, "boxes": 0},
            {"wins": 1, "gems": 100, "packs": 1.22, "boxes": 0},
            {"wins": 2, "gems": 200, "packs": 1.24, "boxes": 0},
            {"wins": 3, "gems": 300, "packs": 1.26, "boxes": 0},
            {"wins": 4, "gems": 450, "packs": 1.3, "boxes": 0},
            {"wins": 5, "gems": 650, "packs": 1.35, "boxes": 0},
            {"wins": 6, "gems": 850, "packs": 1.4, "boxes": 0},
            {"wins": 7, "gems": 950, "packs": 2.0, "boxes": 0},
        ],
    },
    "traditional": {
        "name": "Traditional Draft",
        "gemEntry": 1500,
        "tiers": [
            {"wins": 0, "gems": 100, "packs": 1, "boxes": 0},
            {"wins": 1, "gems": 250, "packs": 1, "boxes": 0},
            {"wins": 2, "gems": 1000, "packs": 3, "boxes": 0},
            {"wins": 3, "gems": 2500, "packs": 6, "boxes": 0},
        ],
    },
}

# Known Universes Beyond set codes that use the higher Arena Direct entry fee.
# Keep in sync with UB_SETS in js/sync.js.
UB_SETS = {"LTR", "ACR", "FIN", "SPM", "TLA", "MH3"}

_SET_CODE_IGNORE = {
    "DRAFT", "DIRECT", "SEALED", "QUICK", "PREMIER", "TRAD",
    "TRADITIONAL", "ARENA", "EVENT", "GAME",
}


def get_direct_event_def(is_ub, is_collector):
    gem_entry = 8000 if is_ub else 6000
    w3 = 3600 if is_ub else 2700
    w4 = 7200 if is_ub else 5400
    w5 = 10800 if is_ub else 8100
    w6_collector = 14400 if is_ub else 10800
    tiers = [
        {"wins": 0, "gems": 0, "packs": 0, "boxes": 0},
        {"wins": 1, "gems": 0, "packs": 0, "boxes": 0},
        {"wins": 2, "gems": 0, "packs": 0, "boxes": 0},
        {"wins": 3, "gems": w3, "packs": 8, "boxes": 0},
        {"wins": 4, "gems": w4, "packs": 16, "boxes": 0},
        {"wins": 5, "gems": w5, "packs": 24, "boxes": 0},
        (
            {"wins": 6, "gems": w6_collector, "packs": 32, "boxes": 0}
            if is_collector
            else {"wins": 6, "gems": 0, "packs": 0, "boxes": 1}
        ),
        (
            {"wins": 7, "gems": 0, "packs": 0, "boxes": 1}
            if is_collector
            else {"wins": 7, "gems": 0, "packs": 0, "boxes": 2}
        ),
    ]
    return {"name": "Arena Direct", "gemEntry": gem_entry, "tiers": tiers}


def get_event_def(event_type, is_ub=False, is_collector=False):
    if event_type == "direct":
        return get_direct_event_def(is_ub, is_collector)
    return ARENA_EVENTS.get(event_type, ARENA_EVENTS["premier"])


def apply_arena_payout(session):
    """Mutates session in place with gemsWon/packsWon/boxesWon, mirroring
    applyArenaPayout() in js/views.js."""
    ev = get_event_def(
        session["eventType"],
        is_ub=session.get("directUniverse") == "ub",
        is_collector=session.get("directBooster") == "collector",
    )
    max_tier_wins = ev["tiers"][-1]["wins"]
    clamped_wins = max(0, min(max_tier_wins, session.get("wins", 0)))
    tier = next((t for t in ev["tiers"] if t["wins"] == clamped_wins), ev["tiers"][-1])
    session["gemsWon"] = tier["gems"]
    session["packsWon"] = tier["packs"]
    session["boxesWon"] = tier["boxes"]
    session["entryGems"] = ev["gemEntry"]


def infer_event_type(event_name):
    low = (event_name or "").lower()
    if "quickdraft" in low:
        return "quick"
    if "premierdraft" in low:
        return "premier"
    if "traddraft" in low or "traditional" in low:
        return "traditional"
    if "direct" in low and "sealed" in low:
        return "direct"
    return None


def infer_set_code(event_name):
    for tok in re.findall(r"[A-Z0-9]{3,5}", event_name or ""):
        if tok not in _SET_CODE_IGNORE:
            return tok
    return ""


# ---------------------------------------------------------------------------
# Config (stores only the refresh token + sync bookkeeping, never a password)
# ---------------------------------------------------------------------------


def load_config():
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def save_config(cfg):
    # Write-then-replace, so a shutdown mid-write can't corrupt the sign-in.
    os.makedirs(CONFIG_DIR, exist_ok=True)
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    os.replace(tmp, CONFIG_PATH)


# ---------------------------------------------------------------------------
# Firebase auth (same REST endpoints / project as js/auth.js)
# ---------------------------------------------------------------------------


def sign_in_interactive():
    print("Sign in with your MagicTracker account (email/password sign-in).")
    print("Google sign-in isn't supported here directly -- if you normally")
    print("sign in with Google, use Account > 'Set / Change Password' in")
    print("Settings on the website first, then sign in here with that email")
    print("and password.")
    for attempt in range(3):
        email = input("Email: ").strip()
        password = getpass.getpass("Password: ")
        r = requests.post(
            f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={FIREBASE_API_KEY}",
            json={"email": email, "password": password, "returnSecureToken": True},
            timeout=20,
        )
        d = r.json()
        if r.ok:
            return {
                "uid": d["localId"],
                "email": d["email"],
                "refresh_token": d["refreshToken"],
            }
        print(f"Sign-in failed: {d.get('error', {}).get('message', r.text)}")
        if attempt < 2:
            print("Let's try again.\n")
    raise SystemExit("Could not sign in after 3 attempts.")


def refresh_id_token(refresh_token):
    r = requests.post(
        f"https://securetoken.googleapis.com/v1/token?key={FIREBASE_API_KEY}",
        data={"grant_type": "refresh_token", "refresh_token": refresh_token},
        timeout=20,
    )
    d = r.json()
    if not r.ok:
        message = d.get("error", {}).get("message", r.text)
        if any(
            code in message
            for code in (
                "TOKEN_EXPIRED",
                "INVALID_REFRESH_TOKEN",
                "USER_DISABLED",
                "USER_NOT_FOUND",
            )
        ):
            raise SignInExpired(message)
        raise RuntimeError(f"Could not refresh sign-in: {message}")
    return d["id_token"], d["refresh_token"]


class Session:
    def __init__(self, cfg):
        self.cfg = cfg
        self.id_token = None
        self.id_token_expires = 0

    def ensure_token(self):
        if self.id_token and time.time() < self.id_token_expires - 60:
            return self.id_token
        id_token, refresh_token = refresh_id_token(self.cfg["refresh_token"])
        self.id_token = id_token
        self.id_token_expires = time.time() + 3600
        if refresh_token != self.cfg.get("refresh_token"):
            self.cfg["refresh_token"] = refresh_token
            save_config(self.cfg)
        return self.id_token


# ---------------------------------------------------------------------------
# Firestore read/merge/write (same document shape as js/sync.js)
# ---------------------------------------------------------------------------


def doc_url(uid):
    return (
        f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}"
        f"/databases/(default)/documents/users/{uid}?key={FIREBASE_API_KEY}"
    )


def get_remote_doc(sess: Session):
    uid = sess.cfg["uid"]
    r = requests.get(
        doc_url(uid), headers={"Authorization": f"Bearer {sess.ensure_token()}"}, timeout=20
    )
    if r.status_code == 404:
        return {"sessions": [], "del": {}, "settings": {}, "updatedAt": 0}
    r.raise_for_status()
    data = r.json()
    raw = data.get("fields", {}).get("data", {}).get("stringValue")
    if not raw:
        return {"sessions": [], "del": {}, "settings": {}, "updatedAt": 0}
    doc = json.loads(raw)
    doc.setdefault("sessions", [])
    doc.setdefault("del", {})
    return doc


def put_remote_doc(sess: Session, doc):
    uid = sess.cfg["uid"]
    body = {"fields": {"data": {"stringValue": json.dumps(doc)}}}
    r = requests.patch(
        doc_url(uid) + "&updateMask.fieldPaths=data",
        json=body,
        headers={
            "Authorization": f"Bearer {sess.ensure_token()}",
            "Content-Type": "application/json",
        },
        timeout=20,
    )
    if not r.ok:
        raise RuntimeError(f"Failed to sync: HTTP {r.status_code} {r.text[:300]}")


def push_sessions(sess: Session, updated_sessions):
    """Merge updated_sessions into the remote doc by id, keeping everything
    else (other sessions, settings, del, updatedAt) untouched -- exactly like
    merge() in js/sync.js, just without also pulling local web-app state."""
    if not updated_sessions:
        return
    doc = get_remote_doc(sess)
    by_id = {s["id"]: s for s in doc["sessions"]}
    for s in updated_sessions:
        existing = by_id.get(s["id"])
        if not existing or s.get("u", 0) > existing.get("u", 0):
            by_id[s["id"]] = s
    doc["sessions"] = list(by_id.values())
    put_remote_doc(sess, doc)


# ---------------------------------------------------------------------------
# Player.log discovery & streaming JSON-object extraction
# ---------------------------------------------------------------------------


def find_player_log():
    candidates = []
    userprofile = os.environ.get("USERPROFILE")
    if userprofile:
        candidates.append(
            os.path.join(
                userprofile, "AppData", "LocalLow", "Wizards Of The Coast", "MTGA", "Player.log"
            )
        )
    localappdata = os.environ.get("LOCALAPPDATA")
    if localappdata:
        candidates.append(
            os.path.join(
                os.path.dirname(localappdata), "LocalLow", "Wizards Of The Coast", "MTGA", "Player.log"
            )
        )
    for c in candidates:
        if os.path.isfile(c):
            return c
    # Arena may not be installed or started yet; watch() waits for the file.
    return candidates[0] if candidates else "Player.log"


def iter_json_objects(text_chunk, carry):
    """Feed a chunk of newly-read log text through a tiny brace-counting
    accumulator (carried across calls via `carry`, a mutable dict with
    'buffer' and 'depth'), yielding each complete top-level JSON object
    found. Non-JSON log noise in between is skipped."""
    for ch in text_chunk:
        if carry["depth"] == 0:
            if ch == "{":
                carry["depth"] = 1
                carry["buffer"] = [ch]
            continue
        carry["buffer"].append(ch)
        if ch == "{":
            carry["depth"] += 1
        elif ch == "}":
            carry["depth"] -= 1
            if carry["depth"] == 0:
                text = "".join(carry["buffer"])
                carry["buffer"] = []
                try:
                    yield json.loads(text)
                except json.JSONDecodeError:
                    pass


def find_win_loss_gate(obj):
    """Recursively search a parsed JSON blob for an Arena-style win/loss
    record: a dict containing CurrentWins/CurrentLosses plus an event name."""
    if isinstance(obj, dict):
        keys = obj.keys()
        if (
            "CurrentWins" in keys
            and "CurrentLosses" in keys
            and ("EventName" in keys or "InternalEventName" in keys)
        ):
            yield obj
        for v in obj.values():
            yield from find_win_loss_gate(v)
    elif isinstance(obj, list):
        for item in obj:
            yield from find_win_loss_gate(item)


# ---------------------------------------------------------------------------
# Main watch loop
# ---------------------------------------------------------------------------


def make_session_record(event_name, wins, losses, draws):
    event_type = infer_event_type(event_name)
    if event_type is None:
        return None
    set_code = infer_set_code(event_name)
    is_ub = set_code in UB_SETS
    session = {
        "id": "arenawatch_" + re.sub(r"[^A-Za-z0-9_]+", "_", event_name),
        "extId": "arenawatch_" + event_name,
        "platform": "online",
        "eventType": event_type,
        "directUniverse": "ub" if is_ub else "uw",
        "directBooster": "play",
        "name": f"{ARENA_EVENTS.get(event_type, {}).get('name', 'Arena Direct')}"
        + (f" ({set_code})" if set_code else ""),
        "date": datetime.now().strftime("%Y-%m-%d"),
        "wins": wins,
        "losses": losses,
        "draws": draws,
        "cards": [],
        "u": int(time.time() * 1000),
    }
    apply_arena_payout(session)
    return session


def log_file_id(st):
    """Identifies the log file itself. Arena starts a new Player.log on every
    launch, and it can already be larger than our saved position in the old one."""
    return f"{st.st_dev}:{st.st_ino}"


def watch(sess: Session, log_path, dry_run=False, once=False, wait=None):
    """Follow the log until stopped. `wait(seconds)` sleeps between polls and
    returns True when the watcher should stop."""
    if wait is None:
        wait = lambda seconds: time.sleep(seconds)
    cfg = sess.cfg
    offset = cfg.get("log_offset", 0)
    file_id = cfg.get("log_file_id")
    known = dict(cfg.get("known_events", {}))  # event_name -> [wins, losses, draws]
    pending = {}  # session id -> newest record that isn't synced yet
    last_problem = None

    print(f"Watching: {log_path}")

    carry = {"buffer": [], "depth": 0}

    while True:
        delay = POLL_SECONDS
        problem = None
        try:
            st = os.stat(log_path)
            current_id = log_file_id(st)
            if st.st_size < offset or (file_id and file_id != current_id):
                offset = 0
                carry = {"buffer": [], "depth": 0}
            file_id = current_id
            chunk = ""
            if st.st_size > offset:
                with open(log_path, "r", encoding="utf-8", errors="ignore") as f:
                    f.seek(offset)
                    chunk = f.read()
                    offset = f.tell()
        except OSError:
            chunk = ""
            problem = "Waiting for MTG Arena's log file (has Arena been started yet?)"

        for obj in iter_json_objects(chunk, carry):
            for gate in find_win_loss_gate(obj):
                event_name = gate.get("EventName") or gate.get("InternalEventName")
                wins = gate.get("CurrentWins", 0)
                losses = gate.get("CurrentLosses", 0)
                draws = gate.get("CurrentDraws", 0)
                if known.get(event_name) == [wins, losses, draws]:
                    continue
                known[event_name] = [wins, losses, draws]
                record = make_session_record(event_name, wins, losses, draws)
                if record is None:
                    print(f"  (ignoring unrecognized event: {event_name})")
                    continue
                pending[record["id"]] = record
                print(
                    f"  {record['name']}: {wins}-{losses}"
                    + (f"-{draws}" if draws else "")
                    + f"  -> {record['gemsWon']}g, {record['packsWon']} packs"
                    + (f", {record['boxesWon']} box(es)" if record["boxesWon"] else "")
                )

        if pending and dry_run:
            print(f"[dry-run] would sync {len(pending)} session update(s), skipping push.\n")
            pending.clear()
        elif pending:
            try:
                push_sessions(sess, list(pending.values()))
                print(f"Synced {len(pending)} session update(s) to MagicTracker.\n")
                pending.clear()
            except SignInExpired:
                raise
            except Exception as e:  # offline, server trouble: keep and retry
                if once:
                    raise
                problem = f"Could not sync, will keep trying: {e}"
                delay = RETRY_SECONDS

        # Only move the saved position once everything up to it is synced, so
        # results survive a shutdown while offline.
        if not dry_run and not pending:
            progress = {
                "log_offset": offset,
                "log_file_id": file_id,
                "known_events": dict(known),
            }
            if any(cfg.get(k) != v for k, v in progress.items()):
                cfg.update(progress)
                try:
                    save_config(cfg)
                except OSError as e:
                    problem = f"Could not save progress, will keep trying: {e}"
                    for k in progress:
                        cfg.pop(k, None)

        if problem and problem != last_problem:
            print(problem)
        last_problem = problem

        if once or wait(delay):
            break


# ---------------------------------------------------------------------------
# Windows integration: background process, start at sign-in, uninstall
# ---------------------------------------------------------------------------

MUTEX_NAME = "Local\\" + APP_NAME + ".running"
STOP_EVENT_NAME = "Local\\" + APP_NAME + ".stop"
WAIT_OBJECT_0 = 0
WAIT_ABANDONED = 0x80

if winreg:
    from ctypes import wintypes

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _k32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
    _k32.CreateMutexW.restype = wintypes.HANDLE
    _k32.CreateEventW.argtypes = [
        wintypes.LPVOID, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR,
    ]
    _k32.CreateEventW.restype = wintypes.HANDLE
    _k32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    _k32.WaitForSingleObject.restype = wintypes.DWORD
    for _name in ("SetEvent", "ResetEvent", "ReleaseMutex", "CloseHandle"):
        getattr(_k32, _name).argtypes = [wintypes.HANDLE]


class SingleInstance:
    """Makes sure only one watcher syncs at a time, and lets a newly opened
    copy ask the running one to stop (for updates, sign-out and uninstall)."""

    def __init__(self):
        self.mutex = _k32.CreateMutexW(None, False, MUTEX_NAME)
        self.stop_event = _k32.CreateEventW(None, True, False, STOP_EVENT_NAME)

    def acquire(self, timeout=0):
        result = _k32.WaitForSingleObject(self.mutex, int(timeout * 1000))
        return result in (WAIT_OBJECT_0, WAIT_ABANDONED)

    def take_over(self):
        """Stop a running watcher, if any, and become the single instance."""
        if self.acquire():
            return
        _k32.SetEvent(self.stop_event)
        try:
            # Long enough for a sync that is already under way to finish.
            if not self.acquire(timeout=70):
                raise SystemExit(
                    "The Arena Watcher that's already running didn't stop. "
                    "Restart your PC and try again."
                )
        finally:
            _k32.ResetEvent(self.stop_event)

    def release(self):
        _k32.ReleaseMutex(self.mutex)

    def wait(self, seconds):
        return (
            _k32.WaitForSingleObject(self.stop_event, int(seconds * 1000))
            == WAIT_OBJECT_0
        )


def open_console():
    """The .exe is built without a console so nothing flashes up at sign-in;
    open one for the parts where the user types or reads something."""
    _k32.AllocConsole()
    _k32.SetConsoleTitleW("MagicTracker Arena Watcher")
    sys.stdin = sys.__stdin__ = open("CONIN$", "r", encoding="utf-8")
    sys.stdout = sys.__stdout__ = open("CONOUT$", "w", encoding="utf-8", buffering=1)
    sys.stderr = sys.__stderr__ = sys.stdout


def open_background_log():
    os.makedirs(CONFIG_DIR, exist_ok=True)
    try:
        too_big = os.path.getsize(BACKGROUND_LOG_PATH) > 1_000_000
    except OSError:
        too_big = False
    sys.stdout = sys.stderr = open(
        BACKGROUND_LOG_PATH, "w" if too_big else "a", encoding="utf-8", buffering=1
    )
    print(f"--- started {datetime.now():%Y-%m-%d %H:%M:%S}")


def spawn(*args):
    """Start the installed copy independently of this process."""
    env = dict(os.environ, PYINSTALLER_RESET_ENVIRONMENT="1")
    subprocess.Popen(
        [INSTALL_EXE, *args],
        cwd=os.path.expanduser("~"),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
    )


def is_installed_copy():
    return os.path.normcase(os.path.abspath(sys.executable)) == os.path.normcase(
        os.path.abspath(INSTALL_EXE)
    )


def install():
    """Copy this .exe to its permanent home and start it at Windows sign-in.
    Call while holding the single-instance lock, so the old copy isn't in use."""
    if not is_installed_copy():
        os.makedirs(INSTALL_DIR, exist_ok=True)
        tmp = INSTALL_EXE + ".new"
        # copyfile, not copy2: only the contents, without the "downloaded from
        # the internet" mark that would bring up a warning at every sign-in.
        shutil.copyfile(sys.executable, tmp)
        for attempt in range(20):
            try:
                os.replace(tmp, INSTALL_EXE)
                break
            except PermissionError:  # the old copy is still shutting down
                if attempt == 19:
                    raise
                time.sleep(0.5)

    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
        winreg.SetValueEx(
            key, APP_NAME, 0, winreg.REG_SZ, f'"{INSTALL_EXE}" --background'
        )
    # Lists it under Windows Settings > Apps, so it can be removed normally.
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY) as key:
        for name, value in {
            "DisplayName": "MagicTracker Arena Watcher",
            "DisplayIcon": INSTALL_EXE,
            "InstallLocation": INSTALL_DIR,
            "UninstallString": f'"{INSTALL_EXE}" --uninstall',
        }.items():
            winreg.SetValueEx(key, name, 0, winreg.REG_SZ, value)
        for name in ("NoModify", "NoRepair"):
            winreg.SetValueEx(key, name, 0, winreg.REG_DWORD, 1)


def uninstall():
    """Undo install(). The sign-in in CONFIG_DIR is removed too."""
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
        try:
            winreg.DeleteValue(key, APP_NAME)
        except FileNotFoundError:
            pass
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY)
    except FileNotFoundError:
        pass
    for path in (CONFIG_PATH, BACKGROUND_LOG_PATH):
        try:
            os.remove(path)
        except OSError:
            pass
    if is_installed_copy():
        # A running .exe can't delete itself, so let cmd keep trying (for up to
        # ten minutes) until this window has been closed.
        subprocess.Popen(
            f'cmd /c (for /l %i in (1,1,300) do @if exist "{INSTALL_EXE}" '
            f'(ping -n 3 127.0.0.1 >nul & del /q "{INSTALL_EXE}" 2>nul)) '
            f'& rmdir "{INSTALL_DIR}"',
            cwd=os.path.expanduser("~"),
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    else:
        try:
            os.remove(INSTALL_EXE)
            os.rmdir(INSTALL_DIR)
        except OSError:
            pass


def ask_to_sign_in_again():
    MB_OKCANCEL, MB_ICONWARNING, IDOK = 0x1, 0x30, 1
    answer = ctypes.windll.user32.MessageBoxW(
        None,
        "Your MagicTracker sign-in has expired, so Arena results aren't being "
        "saved.\n\nPress OK to sign in again.",
        "MagicTracker Arena Watcher",
        MB_OKCANCEL | MB_ICONWARNING,
    )
    if answer == IDOK:
        spawn()


def run_background():
    instance = SingleInstance()
    # The copy that started us may still be closing, so give it a moment.
    if not instance.acquire(timeout=10):
        return
    open_background_log()
    cfg = load_config()
    if "refresh_token" not in cfg or "uid" not in cfg:
        print("Not signed in; nothing to do.")
        return
    log_path = cfg.get("log_path") or find_player_log()
    while True:
        try:
            watch(Session(cfg), log_path, wait=instance.wait)
            print("Stopped.")
            return
        except SignInExpired as e:
            print(f"Sign-in expired: {e}")
            cfg.pop("refresh_token", None)
            save_config(cfg)
            instance.release()
            ask_to_sign_in_again()
            return
        except Exception as e:  # nobody is there to restart it, so carry on
            print(f"Unexpected error, restarting: {e!r}")
            if instance.wait(RETRY_SECONDS):
                return
            cfg = load_config() or cfg


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def run_interactive(args):
    """Everything that happens in a visible window."""
    installs = FROZEN and not (args.dry_run or args.once)

    if args.uninstall:
        if not FROZEN:
            raise SystemExit("--uninstall only applies to the packaged .exe.")
        SingleInstance().take_over()
        uninstall()
        print("MagicTracker Arena Watcher has been removed from this PC.")
        return

    # A dry run changes nothing, so it can run next to the background watcher.
    instance = None
    if FROZEN and not args.dry_run:
        instance = SingleInstance()
        instance.take_over()

    cfg = load_config()

    if args.sign_out:
        save_config({})
        print("Signed out locally. Run again to sign in to a different account.")
        return

    if args.reset:
        for key in ("log_offset", "log_file_id", "known_events"):
            cfg.pop(key, None)
        if not args.dry_run:
            save_config(cfg)

    if not args.dry_run and ("refresh_token" not in cfg or "uid" not in cfg):
        auth = sign_in_interactive()
        cfg.update(auth)
        save_config(cfg)
        print(f"Signed in as {auth['email']}.\n")

    if installs:
        if args.log_path:
            cfg["log_path"] = os.path.abspath(args.log_path)
            save_config(cfg)
        install()
        instance.release()
        spawn("--background")
        print("All set! The Arena Watcher is now running in the background and")
        print("will start by itself every time you sign in to Windows.")
        print("\nYou can close this window and delete the file you downloaded.")
        print("To remove it later: Windows Settings > Apps > MagicTracker Arena Watcher.")
        return

    log_path = args.log_path or cfg.get("log_path") or find_player_log()
    if not args.once:
        print("Leave this window open while you play. Ctrl+C to stop.\n")
    try:
        watch(Session(cfg), log_path, dry_run=args.dry_run, once=args.once)
    except SignInExpired:
        cfg.pop("refresh_token", None)
        save_config(cfg)
        raise SystemExit("Your sign-in has expired. Run this again to sign in.")
    finally:
        if instance and starts_with_windows():
            instance.release()
            spawn("--background")


def starts_with_windows():
    """Whether the watcher is set to start at Windows sign-in."""
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            winreg.QueryValueEx(key, APP_NAME)
            return os.path.isfile(INSTALL_EXE)
    except OSError:
        return False


def main():
    parser = argparse.ArgumentParser(description="MagicTracker Arena Watcher")
    parser.add_argument("--log-path", help="Override path to Player.log")
    parser.add_argument(
        "--dry-run", action="store_true", help="Parse and print only, never sync"
    )
    parser.add_argument(
        "--once", action="store_true", help="Process the log once then exit (for testing)"
    )
    parser.add_argument(
        "--reset", action="store_true", help="Forget sync position and re-scan the whole log"
    )
    parser.add_argument(
        "--sign-out", action="store_true", help="Forget the saved sign-in and exit"
    )
    parser.add_argument(
        "--uninstall", action="store_true",
        help="Stop starting with Windows and remove the installed copy",
    )
    parser.add_argument("--background", action="store_true", help=argparse.SUPPRESS)

    if FROZEN and "--background" in sys.argv[1:]:
        run_background()
        return

    if FROZEN:
        open_console()
    keep_open = FROZEN
    try:
        run_interactive(parser.parse_args())
    except KeyboardInterrupt:
        print("\nStopped.")
        keep_open = False
    except SystemExit as e:
        if e.code and isinstance(e.code, str):
            print(e.code)
        if not FROZEN:
            sys.exit(1 if e.code else 0)
    except Exception as e:
        print(f"\nUnexpected error: {e}")
        if not FROZEN:
            sys.exit(1)
    if keep_open:
        try:
            input("\nPress Enter to close this window...")
        except (EOFError, KeyboardInterrupt):
            pass


if __name__ == "__main__":
    main()
