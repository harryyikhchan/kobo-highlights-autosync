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
                                    ┌─────────────────────────┤
                                    ▼（預設）                  ▼（進階，可選）
                              Muse 讀 inbox、          Apps Script 直接
                              分類加標籤、寫入 Notion      轉送到 Notion
```

這是**自架**工具：Sheet 和 Apps Script 都是你自己的，資料不經過
作者的伺服器。劃線先落入 Sheet inbox（去重後才算收到），之後
導入 Notion 有兩條路：預設用 Muse（會幫你分類、加主題標籤、
重溫，不只是搬運），或者進階的 Apps Script 直接轉送（不經 AI，
純搬運）。兩條都不用改 Kobo 上的任何東西，見下面
「如何導入 Notion」。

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
  導入 Notion 的兩條路都一樣：Notion token 永遠不放上裝置，也
  永遠不要交給作者。Muse 路由的授權由 Muse 的 connector 處理；
  Apps Script 路由的 token 只存在你自己的 Script Properties。
- **secret 由 Apps Script 的 `setup()` 在 Google 伺服器上生成**，
  不經人手搬運；Apps Script 只儲存它的 SHA-256 hash，不存原文，
  就算有人看到 Script Properties 也還原不了。`setup()` 只會在
  顯示 `config.json` 時出現一次 secret——**不要分享那個對話框的
  截圖**。重跑 `setup()` 不會換掉 secret（它會拒絕並說明）；
  要撤銷就明確執行 `resetSecret()`，舊鑰匙立即失效。
  （舊版部署手動設定的 `UPLOAD_SECRET` 仍然有效，不受影響。）
- 插件以**唯讀**方式打開 Kobo 的閱讀資料庫
  （`.kobo/KoboReader.sqlite`），只讀劃線、筆記、書名、作者、
  章節和時間，不寫入、不修改閱讀進度。
- 自動同步插件不 hook 任何 Nickel 函數；它只在喚醒、Wi-Fi 連上、
  或讀完一段時間後觸發同步，最多 20 分鐘一次，不會喚醒睡著的
  裝置，也不會強制開 Wi-Fi。
- 原始碼全部在這個 repo，歡迎先看再裝。

## 安裝教學（3 步）

### 第 1 步：複製範本 Sheet

打開[範本複製連結](https://docs.google.com/spreadsheets/d/11N10W3VS2MokVDIXKHPHGY6_YXGPvmSrkVMPa2oYl2I/copy)。按「複製」，你自己的 Google Drive
就會多一份連 Apps Script 一起複製好的 Sheet。

### 第 2 步：部署，然後執行 setup 儲存 config.json

在複製好的 Sheet 裡：「擴充功能 → Apps Script → 部署 → 新增部署 →
網頁應用程式」，執行身分選**我**，誰可以存取選**所有人**（Anyone）。
用瀏覽器打開部署給你的 `/exec` 網址，應該看到
`{"ok":true,"service":"kobo-highlights-inbox"}`；看到 Google 登入頁
代表存取權沒設成「所有人」。

回到 Sheet，重新整理頁面，選單列會多一個「Kobo Sync」→
「Setup (generate secret + config.json)」（也可以在 Apps Script
編輯器裡選 `setup` 函數執行）。第一次執行 Google 會要求授權：
只應要求存取這份試算表，確認後允許。`setup()` 會在 Google
伺服器上生成 secret（Apps Script 只儲存它的 hash），並彈出
填好的 `config.json`——按「Download config.json」儲存。
**不要分享這個對話框的截圖**，裡面有你的 secret，而且之後
無法再顯示（遺失就執行 `resetSecret()` 重新生成）。

> 替代方法（不建議）：也可以用
> [config.json 產生器](https://harryyikhchan.github.io/kobo-highlights-autosync/)
> 在瀏覽器生成 secret，再手動貼進 Apps Script「專案設定 →
> 指令碼屬性」`UPLOAD_SECRET`。setup 方法不用人手搬 secret，
> 也不用自己想 secret，優先用它。

### 第 3 步：USB 複製檔案，重新開機

> `.adds` 和 `.kobo` 是隱藏資料夾（名稱以 `.` 開頭），預設看不到。
> **Mac**：在 Finder 按 `Cmd + Shift + .` 顯示隱藏檔案（再按一次隱藏）。
> **Windows**：在檔案總管「檢視」→「顯示」→ 勾選「隱藏的項目」
> （Windows 10：「檢視」→ 勾選「隱藏的項目」）。

1. **先備份**：USB 連接 Kobo，把整個 `.kobo` 和 `.adds` 資料夾
   複製到電腦。
2. 下載 [最新 release](https://github.com/harryyikhchan/kobo-highlights-autosync/releases)
   的 zip，解壓。裡面的 `COPY-TO-KOBO-ROOT/` 資料夾就是要複製到
   Kobo 根目錄的內容（`.adds` 和 `.kobo` 已按正確位置排好）。
   把第 2 步的 `config.json` 放進
   `COPY-TO-KOBO-ROOT/.adds/kobo-sync/`。
3. 把 `COPY-TO-KOBO-ROOT/` 裡的 `.adds` 和 `.kobo` 兩個資料夾複製到
   Kobo 根目錄，選擇**合併**（不要覆蓋原有內容）。這一步同時裝好
   同步程式、選單項目和自動同步插件（`.kobo/Kobo.tgz`）。
4. 如果還沒裝 NickelMenu：從
   [NickelMenu Qt6 fork releases](https://github.com/nicoverbruggen/NickelMenu/releases)
   下載對應 firmware 6.1.286258 的 `Kobo.tgz`，放進 Kobo 的
   `.kobo/`，退出裝置等它重新開機。注意它和第 3 小步的
   `Kobo.tgz` 是兩個不同檔案、名字相同，要分兩次安裝、中間重啟一次；
   官方 4.x 版的 `KoboRoot.tgz` 不要裝。
5. 退出裝置，等重新開機。開機後等約 2 分鐘，看主選單
   **Sync Status**，紀錄應出現 `autosync: autosync active`。
   在書裡按 **Sync Highlights** 可手動同步一次（第一次會上傳所有
   既有劃線）；之後連上 Wi-Fi 就會自動同步。打開你的 Google
   Sheet，「Inbox」分頁應該出現劃線列。

## 附錄：手動建立 Sheet（範本連結未就緒時）

1. 建立一個 Google Sheet，例如取名「Kobo Highlights Inbox」。
2. 「擴充功能 → Apps Script」，把編輯器裡的程式碼換成
   [`apps-script/Code.gs`](apps-script/Code.gs)。
3. 之後接上面第 2 步部署並執行 `setup()`（secret 由 Apps Script
   生成，不用自己想），第 3 步 USB 複製。

## 如何導入 Notion（Getting highlights into Notion）

劃線先落入 Sheet inbox：每一列是一條劃線，包含書名、作者、章節、
劃線文字、你的筆記和日期，`processed` 欄位標記是否已導入。
下面兩條路任選其一（也可以都不選，手動複製）；Kobo 那邊完全
不用改，3 步安裝照舊。

### 方法一（預設，推薦）：用 Muse 導入

作者自己的做法。Muse 不只是搬運：它會讀未處理的劃線、按主題
分類加標籤、寫入 Notion，之後還可以幫你重溫和整理——這是
script 轉送做不到的部分。

1. 在 Muse 連接你的 **Notion** 和 **Google Sheets**（Muse 的
   connector 設定裡授權；Notion token 由 Muse connector 處理，
   不用貼給任何人，也不用放上 Kobo）。
2. 在 Notion 準備一個放劃線的 database（欄位隨你喜歡，例如書名、
   作者、劃線、筆記、主題標籤 Tags、`bookmark_id`／`dedupe_key`
   用來去重）。
3. 把下面這段貼給 Muse，把括號換成你自己的 Sheet 和 database
   名稱：

> 請把我 Google Sheet「（你的 Sheet 名稱）」Inbox 分頁裡
> `processed` 不是 TRUE 的劃線，導入 Notion database
> 「（你的 database 名稱）」：每條劃線一頁，保留書名、作者、
> 章節、劃線原文和我的筆記，並按內容加主題標籤（Tags）。
> 寫入前先用 `bookmark_id`／`dedupe_key` 檢查 Notion 是否已有
> 同一條，已有就跳過，不要重複建立。全部寫入並逐條核對成功
> 之後，才把 Sheet 裡對應列的 `processed` 改成 TRUE；失敗的列
> 保持未處理，並告訴我哪幾列失敗、原因是什麼。

4. （可選）想全自動：在 Muse 設定每日定時檢查，用同一段
   指示，讓它每天自己讀 inbox、導入、標記，你只看結果。

### 方法二（進階）：Apps Script 直接轉送

不想用 AI、只想純搬運的話，Apps Script 可以在劃線落入 Sheet
之後，直接轉送到你的 Notion database。預設關閉，不設定就完全
維持原本的 Sheet-only 行為。

1. 到 [notion.so/my-integrations](https://www.notion.so/my-integrations)
   建立一個 internal integration，複製它的
   Internal Integration Secret。
2. 在 Notion 打開你的 database：「⋯」→ Connections，把剛建立的
   integration 加進去。**少了這一步，API 會回 404。**
3. 確認 database 有這些欄位（名稱大小寫要完全一致，詳細說明在
   [`apps-script/Code.gs`](apps-script/Code.gs) 檔案開頭）：
   `Name`（Title）、`Book`、`Author`、`Chapter`、`Highlight`、
   `Note`、`Bookmark ID`、`Dedupe Key`、`Type`（以上 Rich text）、
   `Date Created`、`Date Modified`（Date）。可加 `Tags`
   （Multi-select）留給自己或 AI 之後分類；script 不會填它。
4. 回到 Sheet：「Kobo Sync」選單 →
   「Setup Notion forwarding (advanced, optional)」，按提示貼上
   token 和 database ID（貼整個 database 網址也可以）。
   兩者只儲存在你自己的 Script Properties，永遠不上 Kobo，
   也不要交給作者。
5. 之後新劃線會先落 Sheet、去重，再轉送 Notion；只有 Notion
   確認成功（或發現同一 `dedupe_key` 已存在）才標記
   `processed = TRUE`。轉送失敗的列留在 Sheet 未處理，修好後用
   選單「Retry unprocessed rows → Notion」補送——補送前會先查
   `Dedupe Key`，不會在 Notion 建重複頁。想關閉就用
   「Clear Notion config」，即刻回到 Sheet-only。

常見錯誤：**401** = token 錯誤或已被撤銷，重新建立後再跑
`setupNotion()`；**404** = database ID 錯誤，或 integration
未連接到該 database（上面第 2 步）；**400** = 欄位名稱／類型
與上面清單不一致。

## 暫停與移除

- **暫停自動同步**：刪除 `.adds/kobo-sync/auto.enabled`，或建立
  `.adds/kobo-sync/auto.disabled`。手動同步不受影響。
- **移除自動同步插件**：在 Kobo 根目錄建立一個空檔案
  `kobo-autosync_uninstall`，退出裝置並重新開機，插件會自行刪除。
- **移除同步程式**：USB 連接，刪除 `.adds/nm/kobo-sync` 和
  `.adds/kobo-sync/`，重新開機。
- **移除 NickelMenu**：依 Qt6 fork 的說明（通常是在 `.adds/nm/`
  放一個 `uninstall` 檔案後重新開機）。
- **撤銷存取**：在 Sheet 的「Kobo Sync」選單執行
  `resetSecret()`（或刪掉 Script Properties 裡的
  `UPLOAD_SECRET_HASH`／舊版 `UPLOAD_SECRET`），裝置上的舊
  secret 立即失效；之後要用新顯示的 `config.json` 換掉 Kobo
  上那份才能再同步。

## Firmware 更新警告

Kobo 的 firmware 更新可能會清除 NickelMenu 和自動同步插件，
`.adds` 內容也可能被清掉。更新後如果同步停了，先確認 NickelMenu
還在，再重做第 3 步；`config.json` 可能需要重新放回去（secret 不用重新生成，除非你執行了 `resetSecret()`）。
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
  `config.json` 放錯位置、執行過 `resetSecret()` 但沒換 Kobo 上
  的 `config.json`，或 Wi-Fi 沒連上（同步會重試 90 秒等 Wi-Fi）。
- **setup 說「Deploy first」**：還沒部署網頁應用程式，或部署的
  不是 `/exec` 網址。先完成第 2 步部署，再執行 setup。
- **setup 說「Already set up」**：secret 已經設定好，setup 不會
  換掉它，你的 Kobo 不受影響。真的要換才執行 `resetSecret()`。
- **重複劃線**：不會。裝置只在 inbox 確認收到後才標記已送出，
  inbox 端也用 `dedupe_key` 去重；改過的筆記會以新列再送一次，
  舊列保留。Apps Script 轉送 Notion 前也會先查 `Dedupe Key`，
  補送不會建重複頁。
- **劃線進了 Sheet 但沒進 Notion**（只限方法二）：看該列
  `processed` 是否仍是 FALSE——是的話代表轉送未成功，劃線沒有
  遺失。401 查 token、404 查 database ID 和 integration 連接、
  400 查欄位名稱（見「如何導入 Notion」方法二），修好後用
  「Retry unprocessed rows → Notion」補送。用方法一的話，
  檢查 Muse 的 Notion／Google Sheets 連接是否還在。

## 從原始碼建置

- 同步程式（Go）：`src/sync/build.sh`（需要 Go；產出 linux/arm
  靜態 binary 到 `device/.adds/kobo-sync/`）。
- 自動同步插件（C++/Qt6）：`src/plugin/build.sh`（需要 Docker 或
  Podman，使用 digest 鎖定的 kobuild Qt6 SDK）。
- 本地測試：`tests/run_tests.sh`（先建置 host binary；不連網路）；
  Apps Script mock 測試：`node tests/apps_script_mock_test.js`
  （轉送、去重、補送、secret 相容；不連網路）。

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
                                                  ┌─────────────────────┤
                                                  ▼ (default)           ▼ (advanced, optional)
                                            Muse reads the      Apps Script forwards
                                            inbox, tags by        straight to Notion
                                            theme, writes Notion
```

This is a **self-hosted** tool: the Sheet and the Apps Script are
yours, and your data never passes through the author's server.
Highlights land in the Sheet inbox first (deduped before they're
acknowledged), then there are two ways into Notion: the default Muse
route (it classifies, adds theme tags, and helps you revisit — more
than just moving data), or the advanced Apps Script route (no AI,
pure forwarding). Neither changes anything on the Kobo; see
"Getting highlights into Notion" below.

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
  account. Both Notion routes keep it that way: the token never goes
  on the device and should never be given to the author. On the Muse
  route it's handled by Muse's connector; on the Apps Script route it
  lives only in your own Script Properties.
- **The secret is generated by Apps Script's `setup()` on Google's
  server**, never carried around by hand. Apps Script stores only
  its SHA-256 hash, not the secret itself, so even someone who sees
  your Script Properties can't recover it. The secret is shown once,
  in the `config.json` dialog — **don't share a screenshot of that
  dialog**. Re-running `setup()` won't rotate the secret (it refuses
  and explains); to revoke, explicitly run `resetSecret()` and the
  old key stops working immediately. (Legacy deployments with a
  hand-set `UPLOAD_SECRET` keep working untouched.)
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

## Installation (3 steps)

### Step 1: Copy the template Sheet

Open the [template copy link](https://docs.google.com/spreadsheets/d/11N10W3VS2MokVDIXKHPHGY6_YXGPvmSrkVMPa2oYl2I/copy). Click "Make a copy" and your own Google Drive gets
a Sheet with the Apps Script already attached.

### Step 2: Deploy, then run setup and save config.json

In your copied Sheet: "Extensions → Apps Script → Deploy → New
deployment → Web app", execute as **Me**, who has access **Anyone**.
Open the `/exec` URL in a browser; you should see
`{"ok":true,"service":"kobo-highlights-inbox"}`. A Google sign-in
page means access wasn't set to "Anyone".

Back in the Sheet, reload the page and use the new "Kobo Sync" menu →
"Setup (generate secret + config.json)" (or run the `setup` function
in the Apps Script editor). The first run asks for Google
authorization: it should only ask for access to this spreadsheet —
check that, then allow. `setup()` generates the secret on Google's
server (Apps Script stores only its hash) and pops up a ready-made
`config.json` — click "Download config.json" to save it. **Don't
share a screenshot of that dialog**: it contains your secret, and it
can't be shown again (if you lose it, run `resetSecret()`).

> Alternative (not recommended): the
> [config.json generator](https://harryyikhchan.github.io/kobo-highlights-autosync/)
> can generate a secret in your browser for you to paste into Apps
> Script "Project Settings → Script Properties" as `UPLOAD_SECRET`.
> The setup method needs no hand-carrying of the secret and no
> inventing one — prefer it.

### Step 3: Copy files over USB and reboot

> `.adds` and `.kobo` are hidden folders (names starting with `.`),
> so you won't see them by default.
> **Mac**: in Finder, press `Cmd + Shift + .` to show hidden files
> (press again to hide).
> **Windows**: in File Explorer, View → Show → tick "Hidden items"
> (Windows 10: View → tick "Hidden items").

1. **Back up first**: connect the Kobo over USB and copy the entire
   `.kobo` and `.adds` folders to your computer.
2. Download the zip from the
   [latest release](https://github.com/harryyikhchan/kobo-highlights-autosync/releases)
   and unzip it. The `COPY-TO-KOBO-ROOT/` folder inside is exactly
   what goes onto the Kobo root (`.adds` and `.kobo` already laid
   out in the right places). Put the `config.json` from step 2 into
   `COPY-TO-KOBO-ROOT/.adds/kobo-sync/`.
3. Copy the `.adds` and `.kobo` folders from `COPY-TO-KOBO-ROOT/` to
   the root of the Kobo, choosing **merge** (don't overwrite what's
   already there). This installs the sync program, the menu items,
   and the autosync plugin (`.kobo/Kobo.tgz`) in one copy.
4. If NickelMenu isn't installed yet: download the `Kobo.tgz` for
   firmware 6.1.286258 from the
   [NickelMenu Qt6 fork releases](https://github.com/nicoverbruggen/NickelMenu/releases),
   put it in the Kobo's `.kobo/`, eject, and let it reboot. Note it
   is a different file from the `Kobo.tgz` in sub-step 3 — same name,
   two separate installs with a reboot between them. Do not install
   the official 4.x `KoboRoot.tgz`.
5. Eject and let the Kobo reboot. Wait about 2 minutes after boot,
   then check **Sync Status** in the main menu — the log should
   contain `autosync: autosync active`. Tap **Sync Highlights**
   inside a book for a manual sync (the first run uploads all
   existing highlights); after that it syncs on its own over Wi-Fi.
   Highlight rows should appear in the "Inbox" tab of your Sheet.

## Appendix: Create the Sheet manually (until the template link is ready)

1. Create a Google Sheet, e.g. named "Kobo Highlights Inbox".
2. "Extensions → Apps Script", and replace the editor code with
   [`apps-script/Code.gs`](apps-script/Code.gs).
3. Continue with step 2 above (deploy, then run `setup()` — Apps
   Script generates the secret for you) and step 3 (USB copy).

## Getting highlights into Notion

Highlights land in the Sheet inbox first: each row is one highlight,
with book title, author, chapter, highlighted text, your note, and
dates, and the `processed` column marks what's been imported. Pick
either route below (or neither, and copy by hand); nothing on the
Kobo changes, and the 3-step install stays as it is.

### Route 1 (default, recommended): import with Muse

This is what the author does. Muse does more than move data: it
reads the unprocessed highlights, classifies them with theme tags,
writes them to Notion, and can help you revisit and organise them
afterwards — the part a forwarding script can't do.

1. Connect your **Notion** and **Google Sheets** in Muse (authorize
   them in Muse's connector settings; the Notion token is handled by
   the Muse connector — don't paste it to anyone, and it never goes
   on the Kobo).
2. Prepare a Notion database for highlights (fields are up to you —
   e.g. book, author, highlight, note, theme Tags, and
   `bookmark_id` / `dedupe_key` for dedupe).
3. Paste this prompt to Muse, replacing the brackets with your own
   Sheet and database names:

> Please import the highlights in the "Inbox" tab of my Google Sheet
> "(your Sheet name)" where `processed` is not TRUE into my Notion
> database "(your database name)": one page per highlight, keeping
> the book title, author, chapter, the highlighted text verbatim, and
> my note, and add theme tags (Tags) based on the content. Before
> writing, check Notion by `bookmark_id` / `dedupe_key` and skip any
> highlight that is already there — never create duplicates. Only
> after every page is written and verified, set `processed` to TRUE
> on the corresponding Sheet rows; leave failed rows unprocessed and
> tell me which ones failed and why.

4. (Optional) For full automation, set up a daily scheduled check in
   Muse with the same instruction, so it reads the inbox, imports,
   and marks rows processed on its own each day.

### Route 2 (advanced): Apps Script forwards directly

If you'd rather skip AI and just move data, Apps Script can forward
each row to your Notion database right after it lands in the Sheet.
It's off by default; without configuring it, behaviour is exactly
the original Sheet-only flow.

1. Create an internal integration at
   [notion.so/my-integrations](https://www.notion.so/my-integrations)
   and copy its Internal Integration Secret.
2. In Notion, open your database: "..." → Connections, and add the
   integration you just created. **Skip this and the API returns
   404.**
3. Make sure the database has these properties (names are
   case-sensitive; full details in the header of
   [`apps-script/Code.gs`](apps-script/Code.gs)): `Name` (Title),
   `Book`, `Author`, `Chapter`, `Highlight`, `Note`, `Bookmark ID`,
   `Dedupe Key`, `Type` (all Rich text), `Date Created`,
   `Date Modified` (Date). You may add `Tags` (Multi-select) for
   your own or an AI tool's later classification; the script leaves
   it empty.
4. Back in the Sheet: "Kobo Sync" menu → "Setup Notion forwarding
   (advanced, optional)", and paste the token and database ID when
   prompted (pasting the whole database URL works too). Both are
   stored only in your own Script Properties — never on the Kobo,
   and never give them to the author.
5. From then on, new highlights land in the Sheet, get deduped, then
   forward to Notion; `processed = TRUE` is set only after Notion
   confirms success (or the same `dedupe_key` is found to already
   exist). Rows that fail stay unprocessed in the Sheet — fix the
   cause and use "Retry unprocessed rows → Notion" to send the
   backlog; the retry checks `Dedupe Key` first, so it can't create
   duplicate pages. "Clear Notion config" turns it off and returns
   to Sheet-only immediately.

Common errors: **401** = token wrong or revoked — recreate it and
run `setupNotion()` again; **404** = wrong database ID, or the
integration isn't connected to the database (step 2 above);
**400** = a property name/type doesn't match the list above.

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
- **Revoke access**: run `resetSecret()` from the Sheet's "Kobo
  Sync" menu (or delete `UPLOAD_SECRET_HASH` / legacy
  `UPLOAD_SECRET` from Script Properties); the old secret on the
  device stops working immediately. Replace the Kobo's
  `config.json` with the newly shown one to sync again.

## Firmware update warning

A Kobo firmware update may wipe NickelMenu and the autosync plugin,
and may clear the contents of `.adds` too. If syncing stops after an
update, first check that NickelMenu is still there, then redo step 3; you may need to put `config.json` back (no need to regenerate the secret unless you ran `resetSecret()`). This tool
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
  sync.log first. Common causes are `config.json` in the wrong
  place, having run `resetSecret()` without replacing the Kobo's
  `config.json`, or Wi-Fi not being connected (sync waits and
  retries for 90 seconds for Wi-Fi).
- **setup says "Deploy first"**: the Web App isn't deployed yet, or
  not at an `/exec` URL. Finish the deployment in step 2, then run
  setup again.
- **setup says "Already set up"**: a secret is already configured
  and setup won't replace it; your Kobo is unaffected. Only run
  `resetSecret()` if you really want a new one.
- **Duplicate highlights**: won't happen. The device only marks
  highlights as sent after the inbox confirms receipt, and the inbox
  dedupes by `dedupe_key`. An edited note is sent again as a new
  row; the old row is kept. Apps Script forwarding also checks
  `Dedupe Key` in Notion before creating, so retries can't duplicate
  pages either.
- **Highlights reach the Sheet but not Notion** (route 2 only):
  check whether `processed` is still FALSE — if so, forwarding
  hasn't succeeded yet and nothing is lost. 401 → check the token;
  404 → check the database ID and the integration connection;
  400 → check property names (see route 2 under "Getting highlights
  into Notion"). Fix the cause, then "Retry unprocessed rows →
  Notion". On route 1, check that Muse's Notion / Google Sheets
  connections are still active.

## Building from source

- Sync program (Go): `src/sync/build.sh` (needs Go; produces a
  static linux/arm binary in `device/.adds/kobo-sync/`).
- Autosync plugin (C++/Qt6): `src/plugin/build.sh` (needs Docker or
  Podman; uses a digest-pinned kobuild Qt6 SDK).
- Local tests: `tests/run_tests.sh` (build the host binary first;
  no network needed); Apps Script mock tests:
  `node tests/apps_script_mock_test.js` (forwarding, dedupe, retry,
  secret compatibility; no network).

## License

MIT, see [LICENSE](LICENSE). Use at your own risk; do not install on
unsupported devices.
