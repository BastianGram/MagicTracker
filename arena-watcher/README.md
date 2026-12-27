# MagicTracker Arena Watcher

A small background tool that watches MTG Arena's log file while you play and
automatically creates/updates "online" draft sessions in your MagicTracker
account — so Premier/Quick/Traditional Draft and Arena Direct results show up
without typing them in by hand.

## What it does (v1)

- Detects which draft/event you're in and your current win/loss record.
- Computes entry cost and gem/pack/box rewards using the **same deterministic
  payout tables as the website** (not parsed from the log — Arena's draft
  payouts are fixed per record, so this is exact).
- Pushes new/updated sessions to your MagicTracker account, merging with
  whatever's already there (nothing else — your drafts, settings — is
  touched).

It does **not** yet track individual draft picks or deck contents. That can
be added later if useful.

## One-time setup

1. In MTG Arena: **Options → Account → turn ON "Detailed Logs (Plugin
   Support)"**. Arena won't write the data this tool needs without it.
2. Download `MagicTrackerArenaWatcher.exe` and open it, from any folder. A
   setup window opens.
3. First run asks for your MagicTracker email/password (the same sign-in you
   use on the website) and signs you in. **Only email/password sign-in is
   supported** — if you normally use "Sign in with Google," go to
   **Settings → Account → Set / Change Password** on the website first (one
   time), then use that email/password here.
4. That's it. You can close the window and delete the downloaded file. The
   watcher keeps running in the background without a window, and starts by
   itself every time you sign in to Windows.

Setup copies the program to
`%LOCALAPPDATA%\Programs\MagicTrackerArenaWatcher`, which is why it doesn't
matter where you downloaded it. If you're offline while playing, results are
synced once you're back online.

**Updating:** download the new version and open it; it replaces the old one.
**Turning autostart off:** Windows Settings → Apps → Startup.
**Removing it:** Windows Settings → Apps → Installed apps → MagicTracker Arena
Watcher → Uninstall.

Your password is never stored — only a long-lived sign-in token, saved
locally at `%APPDATA%\MagicTrackerArenaWatcher\config.json`. Treat that file
like a saved login: anyone with access to it could sync to your account
(though not see your password). Run `MagicTrackerArenaWatcher.exe --sign-out`
to forget it.

## Options

```
MagicTrackerArenaWatcher.exe [--log-path PATH] [--dry-run] [--once] [--reset] [--sign-out] [--uninstall]
```

- `--dry-run` — parse and print what it would sync, without actually syncing.
  Useful to sanity-check before trusting it.
- `--log-path` — point at Player.log manually if it's not auto-detected.
- `--once` — process what's new in the log once, then exit (instead of
  watching continuously). Useful for testing.
- `--reset` — forget the saved read position and re-scan the whole log file
  from the start (e.g. if you think something was missed).
- `--sign-out` — forget the saved sign-in.
- `--uninstall` — stop starting with Windows, and remove the installed program
  and the saved sign-in.

What the background watcher does is written to
`%APPDATA%\MagicTrackerArenaWatcher\watcher.log`.

## If events aren't showing up

Arena's log format is unofficial and can change between game updates. Run
with `--dry-run` and watch the console output — if your event never prints a
line, the parser didn't recognize something in that run. Share what printed
(or didn't) so the matching logic can be adjusted; nothing in the log output
contains your password or sync token.

## Building it yourself from source

The source is `arena_watcher.py` (depends only on `requests`). To build the
`.exe` yourself instead of trusting a prebuilt binary:

```powershell
pip install -r requirements.txt pyinstaller
pyinstaller --onefile --noconsole --name MagicTrackerArenaWatcher arena_watcher.py
```

The output lands in `dist/MagicTrackerArenaWatcher.exe`.
