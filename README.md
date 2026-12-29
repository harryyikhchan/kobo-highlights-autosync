# Kobo 劃線自動同步（Kobo Highlights Autosync）

[繁體中文](#traditional-chinese) | [English](#english)

<a id="traditional-chinese"></a>

## 繁體中文

在 Kobo 劃下的重點，以前從來沒有再看過。這個小插件讓 Kobo 連上
Wi-Fi 時，自動把劃線和筆記送進你自己的 Google Sheet，不用插線，
也不用記得按什麼。

```
Kobo（自動觸發或手動一按）──Wi-Fi──▶ Apps Script ──▶ Google Sheet「Inbox」
                                                              │
                                              你自己的整理步驟 ▼
                                                   Notion／其他工具
```

這是**自架**工具：Sheet 和 Apps Script 都是你自己的，資料不經過
作者的伺服器。Sheet 是終點；之後把劃線整理進 Notion 是你自己的
步驟（手動、自己的 script，或 AI 工具都可以），本 repo 不包含
那一部分。

GitHub：<https://github.com/harryyikhchan/kobo-highlights-autosync>

## 支援範圍（請先看）

- **已驗證：Kobo Clara BW，firmware 6.1.286258。** 作者的裝置上
  手動同步和 Wi-Fi 自動同步都實測成功。
- **其他型號和 firmware 未經測試。** 裝了可能沒反應，也可能需要
  重置裝置。不要在不支援的裝置上試，除非你知道自己在做什麼。
- 需要 [NickelMenu 的 Qt6 fork](https://github.com/nicoverbruggen/NickelMenu/releases)
  （firmware 6.x 用；官方 4.x 版的 `KoboRoot.tgz` 不要裝）。
- 需要一個 Google 帳戶（免費的 Sheet + Apps Script 就夠）。

## 安全模型

- **裝置上沒有 Notion token，也沒有你的 Google 帳戶憑證。**
  Kobo 上只放一把「只能上傳」的 secret：就算洩漏，別人最多往你的
  Sheet inbox 塞垃圾列，進不了你的 Notion 或 Google 帳戶。
  換掉 Apps Script 裡的 secret，舊鑰匙立即失效。
- 插件以**唯讀**方式打開 Kobo 的閱讀資料庫
  （`.kobo/KoboReader.sqlite`），只讀劃線、筆記、書名、作者、
  章節和時間，不寫入、不修改閱讀進度。
- 自動同步插件不 hook 任何 Nickel 函數；它只在喚醒、Wi-Fi 連上、
  或讀完一段時間後觸發同步，最多 20 分鐘一次，不會喚醒睡著的
  裝置，也不會強制開 Wi-Fi。
- 原始碼全部在這個 repo，歡迎先看再裝。

## 安裝教學

### 第一步：建立你自己的 Sheet inbox（約 5 分鐘）

1. 建立一個 Google Sheet，例如取名「Kobo Highlights Inbox」。
2. 選單「擴充功能 → Apps Script」，把編輯器裡的程式碼換成
   本 repo 的 [`apps-script/Code.gs`](apps-script/Code.gs)。
3. 左邊「專案設定 → 指令碼屬性」，新增屬性：
   `UPLOAD_SECRET` = 一串你自己想的長隨機字串（這就是只能上傳的
   secret，不要寫進程式碼，不要分享給別人）。
4. 「部署 → 新增部署 → 網頁應用程式」：
   - 執行身分：**我**
   - 誰可以存取：**所有人**（Anyone）
5. 複製部署給你的 `/exec` 網址，下一步要用。
6. 用瀏覽器打開該網址，應該看到
   `{"ok":true,"service":"kobo-highlights-inbox"}`。
   如果看到 Google 登入頁，代表第 4 步的存取權沒設成「所有人」。

### 第二步：安裝 NickelMenu（Qt6 fork）

1. **先備份**：USB 連接 Kobo，把整個 `.kobo` 和 `.adds` 資料夾
   複製到電腦。
2. 從 [NickelMenu Qt6 fork releases](https://github.com/nicoverbruggen/NickelMenu/releases)
   下載對應 firmware 6.1.286258 的 `Kobo.tgz`。
3. 把 `Kobo.tgz` 放進 Kobo 的 `.kobo/` 資料夾，退出裝置，
   等它重新開機，確認選單出現 NickelMenu。

> 注意：本 repo 的 `device/Kobo.tgz` 是自動同步插件，和
> NickelMenu 的 `Kobo.tgz` 是兩個不同檔案，名字相同但不要搞混，
> 要分兩次安裝。

### 第三步：安裝同步程式

1. USB 連接 Kobo，把本 repo `device/` 裡的 `.adds` 資料夾複製到
   Kobo 根目錄，選擇**合併**（不要覆蓋你原有的 `.adds` 內容）。
   這會加入：
   - `.adds/kobo-sync/`（同步程式、`run.sh`、設定範例）
   - `.adds/nm/kobo-sync`（NickelMenu 選單項目）
2. 打開 `.adds/kobo-sync/config.example.json`，複製成
   `config.json`，填入：
   - `endpoint_url`：第一步的 `/exec` 網址
   - `upload_secret`：第一步你自己設的 secret
3. 退出裝置。在書裡打開選單，按 **Sync Highlights**。
   第一次會上傳所有既有劃線。
4. 打開你的 Google Sheet，應該看到「Inbox」分頁出現劃線列。
   主選單的 **Sync Status** 會顯示最近的同步紀錄。

### 第四步：開啟自動同步

1. 把本 repo 的 `device/Kobo.tgz`（自動同步插件）放進 Kobo 的
   `.kobo/` 資料夾，退出裝置，等它重新開機。
2. `.adds/kobo-sync/auto.enabled` 這個檔案存在就代表自動同步
   已開啟（repo 裡預設附上）。
3. 驗證：開機後等約 2 分鐘，看 **Sync Status**，紀錄應出現
   `autosync: autosync active`。之後劃一條新線，闔上書或讓裝置
   睡眠再喚醒，幾分鐘內應該自動同步，不用按任何東西。

## 之後怎麼整理進 Notion？

Sheet inbox 是這個工具的終點。每一列是一條劃線，包含書名、作者、
章節、劃線文字、你的筆記和日期，`processed` 欄位留給你標記
處理狀態。你可以：

- 手動把劃線複製進 Notion；
- 寫自己的 script 讀 Sheet、寫 Notion；
- 用 AI 工具定期讀 inbox、分類、寫入你的筆記系統。

作者自己的做法是最後一種，但那部分不在本 repo 內，也不保證
適用於你的 Notion 結構。

## 暫停與移除

- **暫停自動同步**：刪除 `.adds/kobo-sync/auto.enabled`，或建立
  `.adds/kobo-sync/auto.disabled`。手動同步不受影響。
- **移除自動同步插件**：在 Kobo 根目錄建立一個空檔案
  `kobo-autosync_uninstall`，退出裝置並重新開機，插件會自行刪除。
- **移除同步程式**：USB 連接，刪除 `.adds/nm/kobo-sync` 和
  `.adds/kobo-sync/`，重新開機。
- **移除 NickelMenu**：依 Qt6 fork 的說明（通常是在 `.adds/nm/`
  放一個 `uninstall` 檔案後重新開機）。
- **撤銷存取**：改掉 Apps Script 的 `UPLOAD_SECRET`，裝置上的
  舊 secret 立即失效。

## Firmware 更新警告

Kobo 的 firmware 更新可能會清除 NickelMenu 和自動同步插件，
`.adds` 內容也可能被清掉。更新後如果同步停了，先確認 NickelMenu
還在，再重做第三、四步；設定和 secret 可能需要重新填。
本工具不會阻擋或修改 firmware 更新。

## 疑難排解

- **Mac 看不到 Kobo**：換一條 USB 線或換一個 USB 埠，確認 Kobo
  螢幕有按「連接」。還是不行，重新啟動 Mac 再試（作者遇過，
  重啟後就好了）。
- **打開 `/exec` 網址看到 Google 登入頁**：部署的「誰可以存取」
  沒設成「所有人」。改好後要重新部署新版本。
- **Sync Status 按了沒反應**：確認 `.adds/nm/kobo-sync` 是本 repo
  的版本。舊版設定用了 `quiet:` 前綴，會把彈出視窗藏起來。
- **同步紀錄在哪裡**：`.adds/kobo-sync/sync.log`，Sync Status
  顯示最後 12 行，完整紀錄用 USB 連接電腦看。
- **劃線沒進 Sheet**：先看 sync.log 的錯誤訊息；常見原因是
  `config.json` 的網址或 secret 填錯，或 Wi-Fi 沒連上
  （同步會重試 90 秒等 Wi-Fi）。
- **重複劃線**：不會。裝置只在 inbox 確認收到後才標記已送出，
  inbox 端也用 `dedupe_key` 去重；改過的筆記會以新列再送一次，
  舊列保留。

## 從原始碼建置

- 同步程式（Go）：`src/sync/build.sh`（需要 Go；產出 linux/arm
  靜態 binary 到 `device/.adds/kobo-sync/`）。
- 自動同步插件（C++/Qt6）：`src/plugin/build.sh`（需要 Docker 或
  Podman，使用 digest 鎖定的 kobuild Qt6 SDK）。
- 本地測試：`tests/run_tests.sh`（先建置 host binary；不連網路）。

## 授權

MIT，見 [LICENSE](LICENSE)。使用風險自負；不支援的裝置請勿安裝。

---

<a id="english"></a>

## English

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
