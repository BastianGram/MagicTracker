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
"""

import argparse
import json
import os
import re
import sys
import time
import getpass
from datetime import datetime, timezone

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

POLL_SECONDS = 5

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
    os.makedirs(CONFIG_DIR, exist_ok=True)
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)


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
        raise SystemExit(
            f"Could not refresh sign-in (you may need to sign in again): "
            f"{d.get('error', {}).get('message', r.text)}"
        )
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
        raise SystemExit(f"Failed to sync: {r.json().get('error', {}).get('message', r.text)}")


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
    raise SystemExit(
        "Could not find MTG Arena's Player.log in the usual location:\n  "
        + "\n  ".join(candidates)
        + "\nPass --log-path to point at it manually, and make sure Arena has "
        "been run at least once."
    )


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


def watch(sess: Session, log_path, dry_run=False, once=False):
    cfg = sess.cfg
    offset = cfg.get("log_offset", 0)
    known = cfg.get("known_events", {})  # event_name -> (wins, losses, draws)

    file_size = os.path.getsize(log_path)
    if file_size < offset:
        # Log was rotated/cleared (e.g. Arena restarted) -- start over.
        offset = 0

    print(f"Watching: {log_path}")
    print("Leave this window open while you play. Ctrl+C to stop.\n")

    carry = {"buffer": [], "depth": 0}

    while True:
        file_size = os.path.getsize(log_path)
        if file_size < offset:
            offset = 0
            carry = {"buffer": [], "depth": 0}

        pending = []
        if file_size > offset:
            with open(log_path, "r", encoding="utf-8", errors="ignore") as f:
                f.seek(offset)
                chunk = f.read()
                offset = f.tell()

            for obj in iter_json_objects(chunk, carry):
                for gate in find_win_loss_gate(obj):
                    event_name = gate.get("EventName") or gate.get("InternalEventName")
                    wins = gate.get("CurrentWins", 0)
                    losses = gate.get("CurrentLosses", 0)
                    draws = gate.get("CurrentDraws", 0)
                    prev = known.get(event_name)
                    if prev == [wins, losses, draws]:
                        continue
                    known[event_name] = [wins, losses, draws]
                    record = make_session_record(event_name, wins, losses, draws)
                    if record is None:
                        print(f"  (ignoring unrecognized event: {event_name})")
                        continue
                    pending.append(record)
                    print(
                        f"  {record['name']}: {wins}-{losses}"
                        + (f"-{draws}" if draws else "")
                        + f"  -> {record['gemsWon']}g, {record['packsWon']} packs"
                        + (f", {record['boxesWon']} box(es)" if record["boxesWon"] else "")
                    )

        if not dry_run:
            cfg["log_offset"] = offset
            cfg["known_events"] = known
            save_config(cfg)

        if pending:
            if dry_run:
                print(f"[dry-run] would sync {len(pending)} session update(s), skipping push.\n")
            else:
                push_sessions(sess, pending)
                print(f"Synced {len(pending)} session update(s) to MagicTracker.\n")

        if once:
            break
        time.sleep(POLL_SECONDS)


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
    args = parser.parse_args()

    cfg = load_config()

    if args.sign_out:
        save_config({})
        print("Signed out locally. Run again to sign in to a different account.")
        return

    if args.reset:
        cfg.pop("log_offset", None)
        cfg.pop("known_events", None)
        save_config(cfg)

    if "refresh_token" not in cfg or "uid" not in cfg:
        auth = sign_in_interactive()
        cfg.update(auth)
        save_config(cfg)
        print(f"Signed in as {auth['email']}.\n")

    sess = Session(cfg)
    log_path = args.log_path or find_player_log()

    try:
        watch(sess, log_path, dry_run=args.dry_run, once=args.once)
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped.")
    except SystemExit as e:
        if e.code:
            print(e.code if isinstance(e.code, str) else f"Exited with code {e.code}")
            input("\nPress Enter to close this window...")
    except Exception as e:
        print(f"\nUnexpected error: {e}")
        input("\nPress Enter to close this window...")
