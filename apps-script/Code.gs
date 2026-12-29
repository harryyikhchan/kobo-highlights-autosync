/**
 * Kobo highlights inbox.
 *
 * Setup (recommended): deploy as a Web App first (Execute as: Me,
 * Who has access: Anyone), then run setup() once from the Apps Script
 * editor — or use the "Kobo Sync" menu in the Sheet. setup() generates
 * the upload secret on Google's server, stores only its SHA-256 hash
 * in Script Properties (UPLOAD_SECRET_HASH), and shows you a ready-made
 * config.json to save onto the Kobo. The secret itself is never stored
 * here and never written to the log.
 *
 * Legacy deployments that set a plain UPLOAD_SECRET Script Property
 * keep working unchanged; doPost accepts either. Running setup() on
 * such a deployment refuses to rotate the secret — use resetSecret()
 * explicitly if you really want a new one (the Kobo will stop syncing
 * until you replace its config.json).
 *
 * The Kobo POSTs JSON {secret, device, sent_at, highlights:[...]}.
 * Apps Script cannot read request headers, so the shared secret travels
 * in the body. Never hardcode a secret in this file.
 *
 * Rows land in the "Inbox" sheet first, deduped by dedupe_key. That is
 * the whole behaviour by default, and it is unchanged if you never
 * configure Notion.
 *
 * OPTIONAL, OFF BY DEFAULT — direct Notion forwarding (advanced route):
 * run setupNotion() to store your own NOTION_TOKEN and
 * NOTION_DATABASE_ID in Script Properties (your properties, your token;
 * it never goes on the Kobo and is never sent to the author). After rows
 * land in the Sheet, each new row is forwarded to that Notion database.
 * processed is set to TRUE only after Notion confirms success (or after
 * a page with the same Dedupe Key is found to already exist). If Notion
 * fails, the row stays in the Sheet with processed = FALSE; run
 * retryUnprocessedToNotion() later to forward the backlog. Before
 * creating a page the script queries the database by Dedupe Key, so a
 * retry cannot create a duplicate Notion page. HTTP 429 / 5xx responses
 * are retried with backoff (honouring Retry-After when present).
 *
 * Expected Notion database schema (property names are case-sensitive;
 * create these exactly, or forwarding will fail with a 400):
 *   Name           (Title)     — short snippet of the highlight
 *   Book           (Rich text)
 *   Author         (Rich text)
 *   Chapter        (Rich text)
 *   Highlight      (Rich text) — full text; split into <=2000-char
 *                                rich-text chunks automatically
 *   Note           (Rich text) — your Kobo annotation, also chunked
 *   Bookmark ID    (Rich text)
 *   Dedupe Key     (Rich text) — used for the no-duplicates check
 *   Type           (Rich text)
 *   Date Created   (Date)
 *   Date Modified  (Date)
 * Optional: Tags (Multi-select) may exist for your own / an AI tool's
 * theme tags; this script leaves it empty — it only moves data, it does
 * not classify. Extra properties in your database are fine.
 *
 * Integration setup: notion.so/my-integrations → New integration →
 * copy the Internal Integration Secret; open your database in Notion →
 * "..." → Connections → add that integration (without this step the API
 * returns 404); copy the database ID from the database URL (the 32-char
 * hex part). Then run setupNotion() and paste both when prompted.
 * Troubleshooting: 401 = token wrong/revoked; 404 = database ID wrong
 * or the integration was not connected to the database; 400 = a property
 * name/type does not match the schema above.
 */

var SHEET_NAME = 'Inbox';
var HEADERS = ['received_at', 'dedupe_key', 'bookmark_id', 'volume_id',
  'book_title', 'author', 'chapter', 'text', 'note', 'type',
  'date_created', 'date_modified', 'processed'];
var HASH_PROPERTY = 'UPLOAD_SECRET_HASH';
var LEGACY_PROPERTY = 'UPLOAD_SECRET';
var NOTION_TOKEN_PROPERTY = 'NOTION_TOKEN';
var NOTION_DB_PROPERTY = 'NOTION_DATABASE_ID';
var PROCESSED_COLUMN = 13; // 1-based index of "processed" in HEADERS
var NOTION_API = 'https://api.notion.com/v1';
var NOTION_VERSION = '2022-06-28';
var RICH_TEXT_LIMIT = 2000; // Notion rejects longer rich-text objects
var FORWARD_CAP_PER_POST = 50; // rest stay unprocessed for the retry run
var FORWARD_CAP_PER_RETRY = 100;

/** Adds a "Kobo Sync" menu to the Sheet so setup needs no code editor. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Kobo Sync')
    .addItem('Setup (generate secret + config.json)', 'setup')
    .addItem('Reset secret (breaks current config.json)', 'resetSecret')
    .addSeparator()
    .addItem('Setup Notion forwarding (advanced, optional)', 'setupNotion')
    .addItem('Retry unprocessed rows → Notion', 'retryUnprocessedToNotion')
    .addItem('Clear Notion config (back to Sheet-only)', 'clearNotionConfig')
    .addToUi();
}

/**
 * One-time setup. Deploy the Web App BEFORE running this, so the
 * config.json can contain your real /exec URL.
 *
 * Refuses to run if a secret is already configured (hashed or legacy),
 * so re-running it can never silently break a working Kobo.
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(HASH_PROPERTY) || props.getProperty(LEGACY_PROPERTY)) {
    showMessage_('Already set up',
      'A secret is already configured, so setup() changed nothing — ' +
      'your Kobo keeps working with its current config.json.\n\n' +
      'If you really want a new secret, run resetSecret() instead. ' +
      'That immediately invalidates the config.json on the Kobo until ' +
      'you replace it with the new one.');
    return;
  }
  var url = deployedUrl_();
  if (!url) {
    showMessage_('Deploy first',
      'No deployed Web App URL was found, so no secret was generated.\n\n' +
      'Deploy first: Deploy → New deployment → Web app, execute as ' +
      '"Me", who has access "Anyone". Then run setup() again.');
    return;
  }
  var secret = generateSecret_();
  props.setProperty(HASH_PROPERTY, sha256Hex_(secret));
  showConfig_(url, secret);
}

/**
 * Explicitly generate a NEW secret, replacing any existing one
 * (hashed or legacy plain). The Kobo stops syncing until its
 * config.json is replaced with the one shown here. Use this to
 * revoke a leaked secret.
 */
function resetSecret() {
  var url = deployedUrl_();
  if (!url) {
    showMessage_('Deploy first',
      'No deployed Web App URL was found, so the secret was NOT ' +
      'changed. Deploy the Web App first, then run resetSecret() again.');
    return;
  }
  var props = PropertiesService.getScriptProperties();
  var secret = generateSecret_();
  props.setProperty(HASH_PROPERTY, sha256Hex_(secret));
  props.deleteProperty(LEGACY_PROPERTY);
  showConfig_(url, secret);
}

/**
 * OPTIONAL advanced route: forward new inbox rows to your own Notion
 * database. Prompts for your Notion integration token and database ID
 * and stores them ONLY in your Script Properties. Nothing is written to
 * the Kobo, and the token is never logged or shown again. Until you run
 * this (and it succeeds), behaviour is exactly the Sheet-only default.
 *
 * Before running: create an internal integration at
 * notion.so/my-integrations, then connect it to your database in Notion
 * (database "..." menu → Connections). See the schema in the file header.
 */
function setupNotion() {
  var ui = SpreadsheetApp.getUi();
  var tokenResp = ui.prompt('Notion forwarding (1 of 2)',
    'Paste your Notion Internal Integration Secret (starts with ntn_ ' +
    'or secret_). It is stored only in your Script Properties — never ' +
    'on the Kobo, never sent to the author. Cancel to change nothing.',
    ui.ButtonSet.OK_CANCEL);
  if (tokenResp.getSelectedButton() !== ui.Button.OK) return;
  var token = tokenResp.getResponseText().trim();
  if (!token) {
    showMessage_('Notion not configured', 'No token was entered, so ' +
      'nothing changed. Highlights keep landing in the Sheet only.');
    return;
  }
  var dbResp = ui.prompt('Notion forwarding (2 of 2)',
    'Paste your Notion database ID (the 32-character hex part of the ' +
    'database URL; pasting the whole URL also works). Make sure the ' +
    'integration is connected to that database first, or Notion ' +
    'returns 404.',
    ui.ButtonSet.OK_CANCEL);
  if (dbResp.getSelectedButton() !== ui.Button.OK) return;
  var dbId = extractDatabaseId_(dbResp.getResponseText());
  if (!dbId) {
    showMessage_('Notion not configured',
      'That did not contain a database ID, so nothing was stored.');
    return;
  }
  var props = PropertiesService.getScriptProperties();
  props.setProperty(NOTION_TOKEN_PROPERTY, token);
  props.setProperty(NOTION_DB_PROPERTY, dbId);
  // Verify token + database + connection in one query. The config stays
  // stored even if this fails, so you can fix the connection in Notion
  // and use "Retry unprocessed rows → Notion" without re-entering it.
  try {
    notionQueryByDedupeKey_('__kobo_sync_connection_test__');
    showMessage_('Notion forwarding on',
      'Connected. New highlights will land in the Sheet first, then be ' +
      'forwarded to your Notion database; processed is marked TRUE ' +
      'only after Notion confirms. Existing unprocessed rows are not ' +
      'sent automatically — use "Retry unprocessed rows → Notion" ' +
      'when you are ready.');
  } catch (err) {
    showMessage_('Stored, but Notion check failed',
      String(err && err.message || err) + '\n\nYour token and database ' +
      'ID are stored in Script Properties. Fix the issue above, then ' +
      'run "Retry unprocessed rows → Notion". Until forwarding ' +
      'succeeds, rows simply stay unprocessed in the Sheet — nothing ' +
      'is lost. Use "Clear Notion config" to turn this off.');
  }
}

/** Turn Notion forwarding off; back to the Sheet-only default. */
function clearNotionConfig() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty(NOTION_TOKEN_PROPERTY);
  props.deleteProperty(NOTION_DB_PROPERTY);
  showMessage_('Notion forwarding off',
    'NOTION_TOKEN and NOTION_DATABASE_ID were removed from Script ' +
    'Properties. Highlights land in the Sheet only, as before. ' +
    'Remember to also revoke the integration in Notion if you no ' +
    'longer use it.');
}

/**
 * Forward every row still marked processed != TRUE (oldest first, up to
 * FORWARD_CAP_PER_RETRY per run — just run it again for a bigger
 * backlog). Safe to re-run: rows already in Notion (matched by Dedupe
 * Key) are marked processed without creating a duplicate page.
 */
function retryUnprocessedToNotion() {
  if (!notionConfig_()) {
    showMessage_('Notion not configured',
      'Run "Setup Notion forwarding" first. Without it, highlights ' +
      'stay in the Sheet only (the default).');
    return;
  }
  var sheet = getOrCreateSheet_();
  var last = sheet.getLastRow();
  var rowNums = [];
  if (last >= 2) {
    var flags = sheet.getRange(2, PROCESSED_COLUMN, last - 1, 1)
      .getValues();
    for (var i = 0; i < flags.length &&
         rowNums.length < FORWARD_CAP_PER_RETRY; i++) {
      if (flags[i][0] !== true && flags[i][0] !== 'TRUE') {
        rowNums.push(i + 2);
      }
    }
  }
  var result = forwardRowsToNotion_(sheet, rowNums);
  showMessage_('Retry finished',
    'Forwarded to Notion: ' + result.forwarded +
    '\nAlready in Notion (marked processed, no duplicate): ' +
    result.alreadyThere +
    '\nFailed (still unprocessed, safe to retry): ' + result.failed +
    (result.errors.length
      ? '\n\nFirst error: ' + result.errors[0] : ''));
}

/** Accept a raw ID, a hyphenated UUID, or a full Notion database URL. */
function extractDatabaseId_(input) {
  var s = String(input || '').trim();
  var uuid = s.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-/);
  if (uuid) {
    var full = s.match(
      /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
    if (full) return full[0].replace(/-/g, '');
  }
  // Require a boundary (-, /, ?, end) so slug letters in a pasted URL
  // like ".../My-DB-<id>?v=..." can't merge into the ID.
  var bounded = s.match(/(?:^|[-/])([0-9a-fA-F]{32})(?:[?#/]|$)/);
  if (bounded) return bounded[1];
  var plain = s.replace(/-/g, '').match(/^[0-9a-fA-F]{32}$/);
  return plain ? plain[0] : null;
}

/** {token, databaseId} if BOTH are set, else null (Sheet-only mode). */
function notionConfig_() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty(NOTION_TOKEN_PROPERTY);
  var dbId = props.getProperty(NOTION_DB_PROPERTY);
  if (!token || !dbId) return null;
  return { token: token, databaseId: dbId };
}

/** Two random UUIDs, hyphens removed: 64 hex chars, ~244 bits. */
function generateSecret_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

/** Length-checked compare that does not bail out on first mismatch. */
function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) {
    diff |= (a.charCodeAt(i % a.length) || 0) ^
            (b.charCodeAt(i % b.length) || 0);
  }
  return diff === 0;
}

function secretAccepted_(presented) {
  if (!presented || typeof presented !== 'string') return false;
  var props = PropertiesService.getScriptProperties();
  var hash = props.getProperty(HASH_PROPERTY);
  if (hash && constantTimeEqual_(sha256Hex_(presented), hash)) return true;
  // Backward compatibility: pre-setup() deployments stored the plain
  // secret in UPLOAD_SECRET. Accept it so they keep working untouched.
  var legacy = props.getProperty(LEGACY_PROPERTY);
  if (legacy && constantTimeEqual_(presented, legacy)) return true;
  return false;
}

function isConfigured_() {
  var props = PropertiesService.getScriptProperties();
  return !!(props.getProperty(HASH_PROPERTY) ||
            props.getProperty(LEGACY_PROPERTY));
}

/** The deployed /exec URL, or null if not deployed yet. */
function deployedUrl_() {
  var url = ScriptApp.getService().getUrl();
  if (!url || url.indexOf('/exec') === -1) return null;
  return url;
}

function configJson_(url, secret) {
  return JSON.stringify({
    db_path: '/mnt/onboard/.kobo/KoboReader.sqlite',
    device_name: 'Kobo Clara BW',
    endpoint_url: url,
    state_path: '/mnt/onboard/.adds/kobo-sync/state.json',
    upload_secret: secret
  }, null, 2) + '\n';
}

/**
 * Shows config.json in a dialog with download + copy buttons.
 * This is the only place the secret is ever displayed; it is not
 * logged and not stored (only its hash is kept).
 */
function showConfig_(url, secret) {
  var config = configJson_(url, secret);
  var html = '<style>body{font-family:sans-serif;font-size:14px}' +
    'textarea{width:100%;height:170px;font-family:monospace;font-size:12px}' +
    'button{margin:8px 8px 0 0;padding:6px 14px}</style>' +
    '<p>Save this as <b>config.json</b> and put it in ' +
    '<b>.adds/kobo-sync/</b> on the Kobo (see the README, step 3).</p>' +
    '<p><b>Do not share a screenshot of this dialog</b> — it contains ' +
    'your upload secret. Only a hash of it is stored in Apps Script, ' +
    'so it cannot be shown again; run resetSecret() if you lose it.</p>' +
    '<textarea id="c" readonly>' + escapeHtml_(config) + '</textarea>' +
    '<br><button onclick="dl()">Download config.json</button>' +
    '<button onclick="cp()">Copy</button>' +
    '<script>' +
    'function dl(){var b=new Blob([document.getElementById("c").value],' +
    '{type:"application/json"});var a=document.createElement("a");' +
    'a.href=URL.createObjectURL(b);a.download="config.json";a.click();}' +
    'function cp(){var t=document.getElementById("c");t.select();' +
    'document.execCommand("copy");}' +
    '</' + 'script>';
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutput(html).setWidth(520).setHeight(420),
    'Kobo Sync setup — your config.json');
}

function showMessage_(title, message) {
  SpreadsheetApp.getUi().alert(title, message,
    SpreadsheetApp.getUi().ButtonSet.OK);
}

function escapeHtml_(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function doGet() {
  return jsonOut({ ok: true, service: 'kobo-highlights-inbox' });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var body = JSON.parse(e.postData.contents);
    if (!isConfigured_()) {
      return jsonOut({ ok: false,
        error: 'not set up: deploy, then run setup()' });
    }
    if (!secretAccepted_(body.secret)) {
      return jsonOut({ ok: false, error: 'bad secret' });
    }
    var highlights = body.highlights || [];
    if (!Array.isArray(highlights) || highlights.length > 500) {
      return jsonOut({ ok: false, error: 'bad highlights array' });
    }

    var sheet = getOrCreateSheet_();
    var seen = existingKeys_(sheet);
    var now = new Date().toISOString();
    var rows = [];
    highlights.forEach(function (h) {
      if (!h.dedupe_key || seen[h.dedupe_key]) return;
      seen[h.dedupe_key] = true;
      rows.push([now, h.dedupe_key, h.bookmark_id || '', h.volume_id || '',
        safe_(h.book_title), safe_(h.author), safe_(h.chapter),
        safe_(h.text), safe_(h.note), h.type || '',
        h.date_created || '', h.date_modified || '', false]);
    });
    var firstNewRow = sheet.getLastRow() + 1;
    if (rows.length) {
      sheet.getRange(firstNewRow, 1, rows.length, HEADERS.length)
        .setValues(rows);
    }
    // Sheet landing + dedupe above is the source of truth and has
    // already succeeded, so the Kobo is told "ok" even if Notion is
    // down: unforwarded rows stay processed = FALSE for the retry run
    // instead of being re-sent by the device. Forwarding only happens
    // when the user configured Notion (setupNotion); otherwise this is
    // exactly the original Sheet-only behaviour.
    var notion = null;
    if (rows.length && notionConfig_()) {
      var rowNums = [];
      for (var i = 0; i < rows.length &&
           i < FORWARD_CAP_PER_POST; i++) {
        rowNums.push(firstNewRow + i);
      }
      notion = forwardRowsToNotion_(sheet, rowNums);
    }
    var out = { ok: true, count: rows.length,
      duplicates: highlights.length - rows.length };
    if (notion) {
      out.notion_forwarded = notion.forwarded;
      out.notion_already_there = notion.alreadyThere;
      out.notion_failed = notion.failed;
    }
    return jsonOut(out);
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function existingKeys_(sheet) {
  var seen = {};
  var last = sheet.getLastRow();
  if (last < 2) return seen;
  var values = sheet.getRange(2, 2, last - 1, 1).getValues();
  values.forEach(function (r) { if (r[0]) seen[r[0]] = true; });
  return seen;
}

/** Stop Sheets treating highlight text as a formula. */
function safe_(v) {
  var s = (v == null) ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/**
 * Forward the given Sheet rows to Notion, one by one. A row is marked
 * processed = TRUE only after Notion confirms the page exists (created
 * now, or found by Dedupe Key). Any failure leaves processed untouched,
 * so the row can be retried later with no risk of a duplicate page:
 * the Dedupe Key query runs before every create, and if that query
 * itself fails we do NOT create blindly.
 */
function forwardRowsToNotion_(sheet, rowNums) {
  var result = { forwarded: 0, alreadyThere: 0, failed: 0, errors: [] };
  for (var i = 0; i < rowNums.length; i++) {
    var rowNum = rowNums[i];
    try {
      var values = sheet.getRange(rowNum, 1, 1, HEADERS.length)
        .getValues()[0];
      if (values[PROCESSED_COLUMN - 1] === true ||
          values[PROCESSED_COLUMN - 1] === 'TRUE') {
        continue; // already handled; never send twice
      }
      var h = rowToHighlight_(values);
      if (!h.dedupe_key) {
        result.failed++;
        result.errors.push('row ' + rowNum + ': missing dedupe_key');
        continue;
      }
      if (notionQueryByDedupeKey_(h.dedupe_key)) {
        sheet.getRange(rowNum, PROCESSED_COLUMN).setValue(true);
        result.alreadyThere++;
        continue;
      }
      notionCreatePage_(h);
      sheet.getRange(rowNum, PROCESSED_COLUMN).setValue(true);
      result.forwarded++;
    } catch (err) {
      result.failed++;
      var msg = String(err && err.message || err);
      result.errors.push('row ' + rowNum + ': ' + msg);
      // 401/404 will fail identically for every row; stop early instead
      // of hammering the API. Remaining rows stay unprocessed.
      if (/^Notion (401|404)\b/.test(msg)) {
        result.failed += (rowNums.length - i - 1);
        break;
      }
    }
  }
  return result;
}

/** Sheet row (HEADERS order) → highlight object. Undoes safe_() quoting. */
function rowToHighlight_(v) {
  function clean(x) {
    var s = (x == null) ? '' : String(x);
    return /^'[=+\-@]/.test(s) ? s.substring(1) : s;
  }
  return {
    dedupe_key: clean(v[1]),
    bookmark_id: clean(v[2]),
    volume_id: clean(v[3]),
    book_title: clean(v[4]),
    author: clean(v[5]),
    chapter: clean(v[6]),
    text: clean(v[7]),
    note: clean(v[8]),
    type: clean(v[9]),
    date_created: clean(v[10]),
    date_modified: clean(v[11])
  };
}

/** True if a page with this Dedupe Key already exists. Throws on error. */
function notionQueryByDedupeKey_(dedupeKey) {
  var cfg = notionConfig_();
  var resp = notionFetch_('/databases/' + cfg.databaseId + '/query', {
    filter: { property: 'Dedupe Key',
      rich_text: { equals: dedupeKey } },
    page_size: 1
  });
  if (resp.code !== 200) throw notionError_(resp);
  var results = (resp.body && resp.body.results) || [];
  return results.length > 0;
}

function notionCreatePage_(h) {
  var cfg = notionConfig_();
  var resp = notionFetch_('/pages', {
    parent: { database_id: cfg.databaseId },
    properties: buildNotionProperties_(h)
  });
  if (resp.code !== 200) throw notionError_(resp);
  return resp.body;
}

/**
 * Map a highlight to the documented database schema (see file header).
 * Long text is split across multiple rich-text objects of at most
 * RICH_TEXT_LIMIT characters each — Notion rejects a single object
 * longer than 2000 chars, and chunking keeps the full text instead of
 * truncating it. The Title is the only truncated field (a snippet).
 */
function buildNotionProperties_(h) {
  var props = {
    'Name': { title: richText_(truncate_(h.text || h.book_title ||
      'Kobo highlight', 100)) },
    'Book': { rich_text: richText_(h.book_title) },
    'Author': { rich_text: richText_(h.author) },
    'Chapter': { rich_text: richText_(h.chapter) },
    'Highlight': { rich_text: richText_(h.text) },
    'Note': { rich_text: richText_(h.note) },
    'Bookmark ID': { rich_text: richText_(h.bookmark_id) },
    'Dedupe Key': { rich_text: richText_(h.dedupe_key) },
    'Type': { rich_text: richText_(h.type) }
  };
  var created = notionDate_(h.date_created);
  if (created) props['Date Created'] = { date: { start: created } };
  var modified = notionDate_(h.date_modified);
  if (modified) props['Date Modified'] = { date: { start: modified } };
  return props;
}

/** Kobo timestamps look like 2026-12-20T10:00:00; pass ISO dates only. */
function notionDate_(s) {
  if (!s) return null;
  var m = String(s).match(
    /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?/);
  return m ? m[0].replace(' ', 'T') : null;
}

function truncate_(s, max) {
  s = String(s || '');
  return s.length <= max ? s : s.substring(0, max - 1) + '…';
}

/** Split into chunks of at most `limit` chars, preferring word breaks. */
function splitRichText_(text, limit) {
  limit = limit || RICH_TEXT_LIMIT;
  var s = String(text == null ? '' : text);
  var chunks = [];
  while (s.length > limit) {
    var cut = s.lastIndexOf(' ', limit);
    // Only honour a word break if it doesn't waste most of the chunk;
    // CJK text often has no spaces at all, so fall back to a hard cut.
    if (cut < limit * 0.5) cut = limit;
    chunks.push(s.substring(0, cut));
    s = s.substring(cut).replace(/^ /, '');
  }
  if (s.length || !chunks.length) chunks.push(s);
  return chunks;
}

function richText_(text) {
  if (!text) return [];
  return splitRichText_(text, RICH_TEXT_LIMIT).map(function (chunk) {
    return { type: 'text', text: { content: chunk } };
  });
}

/**
 * POST to the Notion API with backoff on 429 (rate limited) and 5xx.
 * Honours the Retry-After header when Notion sends one; otherwise
 * waits 1s, 2s, 4s. Other statuses return immediately for the caller
 * to report (401/404/400 will not fix themselves by retrying).
 */
function notionFetch_(path, payload) {
  var cfg = notionConfig_();
  var options = {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'Authorization': 'Bearer ' + cfg.token,
      'Notion-Version': NOTION_VERSION
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };
  var resp = null;
  for (var attempt = 0; attempt < 4; attempt++) {
    resp = UrlFetchApp.fetch(NOTION_API + path, options);
    var code = resp.getResponseCode();
    if (code !== 429 && code < 500) break;
    if (attempt === 3) break;
    var headers = resp.getHeaders() || {};
    var retryAfter = parseFloat(
      headers['Retry-After'] || headers['retry-after']);
    var waitMs = (!isNaN(retryAfter) && retryAfter >= 0)
      ? Math.min(retryAfter * 1000, 30000)
      : Math.pow(2, attempt) * 1000;
    Utilities.sleep(waitMs);
  }
  var body = null;
  try { body = JSON.parse(resp.getContentText()); } catch (e) { /* keep null */ }
  return { code: resp.getResponseCode(), body: body };
}

/** Human-actionable error, especially for the common 401/404 causes. */
function notionError_(resp) {
  var detail = (resp.body && (resp.body.message || resp.body.code)) || '';
  var hint = '';
  if (resp.code === 401) {
    hint = ' — token is wrong or was revoked. Create/check the ' +
      'Internal Integration Secret at notion.so/my-integrations, ' +
      'then run setupNotion() again.';
  } else if (resp.code === 404) {
    hint = ' — database not found. Check the database ID, and make ' +
      'sure the integration is connected to the database in Notion ' +
      '("..." menu → Connections); without that step Notion hides ' +
      'the database and returns 404.';
  } else if (resp.code === 400) {
    hint = ' — likely a property name/type mismatch. Compare your ' +
      'database with the schema in the Code.gs header (names are ' +
      'case-sensitive).';
  } else if (resp.code === 429) {
    hint = ' — still rate-limited after backoff. Wait a minute and ' +
      'run the retry; rows stay unprocessed meanwhile.';
  }
  return new Error('Notion ' + resp.code +
    (detail ? ': ' + detail : '') + hint);
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
