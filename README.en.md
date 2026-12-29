# Kobo Highlights Autosync

[繁體中文](README.md) | English

I used to highlight passages on my Kobo and never look at them again.
This little plugin sends your highlights and notes to your own Google
Sheet automatically whenever the Kobo connects to Wi-Fi — no cable,
and nothing to remember to tap.

```
Kobo (auto-triggered or one manual tap) ──Wi-Fi──▶ Apps Script ──▶ Google Sheet "Inbox"
                                                                        │
                                                    your own next step ▼
                                                             Notion / other tools
```

This is a **self-hosted** tool: the Sheet and the Apps Script are
yours, and your data never passes through the author's server. The
Sheet is the endpoint; getting highlights from there into Notion is
your own step (by hand, with your own script, or with an AI tool),
and that part is not included in this repo.

GitHub: <https://github.com/harryyikhchan/kobo-highlights-autosync>

## Support (please read first)

- **Verified: Kobo Clara BW, firmware 6.1.286258.** Both manual sync
  and Wi-Fi autosync are tested and working on the author's device.
- **Other models and firmware versions are untested.** Installing on
  them may do nothing, or may require a factory reset. Don't try it
  on an unsupported device unless you know what you're doing.
- Requires the [NickelMenu Qt6 fork](https://github.com/nicoverbruggen/NickelMenu/releases)
  (for firmware 6.x; do not install the official 4.x `KoboRoot.tgz`).
- Requires a Google account (a free Sheet + Apps Script is enough).

## Security model

- **There is no Notion token on the device, and no Google account
  credentials either.** The Kobo only holds an "upload-only" secret:
  even if it leaks, the worst anyone can do is stuff junk rows into
  your Sheet inbox — they can't get into your Notion or your Google
  account. Change the secret in Apps Script and the old key stops
  working immediately.
- The plugin opens the Kobo reading database
  (`.kobo/KoboReader.sqlite`) **read-only**. It reads highlights,
  notes, book titles, authors, chapters, and timestamps; it writes
  nothing and doesn't touch your reading progress.
- The autosync plugin doesn't hook any Nickel functions. It only
  triggers a sync when the device wakes, when Wi-Fi connects, or
  after you've been reading for a while — at most once every
  20 minutes. It never wakes a sleeping device and never forces
  Wi-Fi on.
- All the source code is in this repo. Read it before you install.

## Installation

### Step 1: Create your own Sheet inbox (about 5 minutes)

1. Create a Google Sheet, e.g. named "Kobo Highlights Inbox".
2. Menu "Extensions → Apps Script", and replace the code in the
   editor with [`apps-script/Code.gs`](apps-script/Code.gs) from
   this repo.
3. On the left, "Project Settings → Script Properties", add a
   property: `UPLOAD_SECRET` = a long random string you make up
   (this is the upload-only secret; don't put it in the code and
   don't share it with anyone).
4. "Deploy → New deployment → Web app":
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Copy the `/exec` URL the deployment gives you; you'll need it in
   the next steps.
6. Open that URL in a browser. You should see
   `{"ok":true,"service":"kobo-highlights-inbox"}`.
   If you see a Google sign-in page instead, the access setting in
   step 4 wasn't set to "Anyone".

### Step 2: Install NickelMenu (Qt6 fork)

1. **Back up first**: connect the Kobo over USB and copy the entire
   `.kobo` and `.adds` folders to your computer.
2. From the [NickelMenu Qt6 fork releases](https://github.com/nicoverbruggen/NickelMenu/releases),
   download the `Kobo.tgz` that matches firmware 6.1.286258.
3. Put `Kobo.tgz` in the Kobo's `.kobo/` folder, eject the device,
   wait for it to reboot, and confirm NickelMenu appears in the menu.

> Note: this repo's `device/Kobo.tgz` is the autosync plugin. It is
> a different file from NickelMenu's `Kobo.tgz` — same name, don't
> mix them up. They are installed in two separate passes.

### Step 3: Install the sync program

1. Connect the Kobo over USB and copy the `.adds` folder from this
   repo's `device/` to the root of the Kobo, choosing **merge**
   (don't overwrite what's already in your `.adds`). This adds:
   - `.adds/kobo-sync/` (the sync program, `run.sh`, config example)
   - `.adds/nm/kobo-sync` (the NickelMenu menu items)
2. Open `.adds/kobo-sync/config.example.json`, copy it to
   `config.json`, and fill in:
   - `endpoint_url`: the `/exec` URL from step 1
   - `upload_secret`: the secret you set in step 1
3. Eject the device. Open the menu inside a book and tap
   **Sync Highlights**. The first run uploads all your existing
   highlights.
4. Open your Google Sheet; highlight rows should appear in the
   "Inbox" tab. **Sync Status** in the main menu shows the most
   recent sync log.

### Step 4: Turn on autosync

1. Put this repo's `device/Kobo.tgz` (the autosync plugin) in the
   Kobo's `.kobo/` folder, eject, and wait for the reboot.
2. The presence of `.adds/kobo-sync/auto.enabled` means autosync is
   on (it's included by default).
3. Verify: wait about 2 minutes after boot, then check
   **Sync Status** — the log should contain
   `autosync: autosync active`. After that, highlight something new,
   close the book or let the device sleep and wake it, and it should
   sync on its own within a few minutes, no tapping required.

## How do I get highlights into Notion afterwards?

The Sheet inbox is where this tool ends. Each row is one highlight,
with book title, author, chapter, highlighted text, your note, and
dates; the `processed` column is there for you to mark what's been
handled. You can:

- copy highlights into Notion by hand;
- write your own script that reads the Sheet and writes to Notion;
- use an AI tool to periodically read the inbox, sort highlights by
  theme, and write them into your note system.

The author does the last one, but that part isn't in this repo and
isn't guaranteed to fit your Notion structure.

## Pausing and uninstalling

- **Pause autosync**: delete `.adds/kobo-sync/auto.enabled`, or
  create `.adds/kobo-sync/auto.disabled`. Manual sync is unaffected.
- **Remove the autosync plugin**: create an empty file named
  `kobo-autosync_uninstall` in the root of the Kobo, eject, and
  reboot; the plugin deletes itself.
- **Remove the sync program**: connect over USB, delete
  `.adds/nm/kobo-sync` and `.adds/kobo-sync/`, then reboot.
- **Remove NickelMenu**: follow the Qt6 fork's instructions (usually
  placing an `uninstall` file in `.adds/nm/` and rebooting).
- **Revoke access**: change `UPLOAD_SECRET` in Apps Script; the old
  secret on the device stops working immediately.

## Firmware update warning

A Kobo firmware update may wipe NickelMenu and the autosync plugin,
and may clear the contents of `.adds` too. If syncing stops after an
update, first check that NickelMenu is still there, then redo steps
3 and 4; you may need to re-enter the config and secret. This tool
does not block or modify firmware updates.

## Troubleshooting

- **Mac doesn't see the Kobo**: try a different USB cable or port,
  and make sure you tapped "Connect" on the Kobo screen. If it still
  doesn't show up, restart the Mac and try again (the author hit
  this; a restart fixed it).
- **Opening the `/exec` URL shows a Google sign-in page**: the
  deployment's "Who has access" wasn't set to "Anyone". Fix it and
  redeploy as a new version.
- **Sync Status does nothing when tapped**: make sure
  `.adds/nm/kobo-sync` is the version from this repo. An older config
  used a `quiet:` prefix, which hides the popup by design.
- **Where's the sync log**: `.adds/kobo-sync/sync.log`. Sync Status
  shows the last 12 lines; connect over USB to read the full log.
- **Highlights not reaching the Sheet**: check the error in
  sync.log first. Common causes are a wrong URL or secret in
  `config.json`, or Wi-Fi not being connected (sync waits and
  retries for 90 seconds for Wi-Fi).
- **Duplicate highlights**: won't happen. The device only marks
  highlights as sent after the inbox confirms receipt, and the inbox
  dedupes by `dedupe_key`. An edited note is sent again as a new
  row; the old row is kept.

## Building from source

- Sync program (Go): `src/sync/build.sh` (needs Go; produces a
  static linux/arm binary in `device/.adds/kobo-sync/`).
- Autosync plugin (C++/Qt6): `src/plugin/build.sh` (needs Docker or
  Podman; uses a digest-pinned kobuild Qt6 SDK).
- Local tests: `tests/run_tests.sh` (build the host binary first;
  no network needed).

## License

MIT, see [LICENSE](LICENSE). Use at your own risk; do not install on
unsupported devices.
