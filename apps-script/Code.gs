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
 * Rows land in the "Inbox" sheet. Your own tooling reads unprocessed rows,
 * writes them to Notion, and marks processed = TRUE.
 */

var SHEET_NAME = 'Inbox';
var HEADERS = ['received_at', 'dedupe_key', 'bookmark_id', 'volume_id',
  'book_title', 'author', 'chapter', 'text', 'note', 'type',
  'date_created', 'date_modified', 'processed'];
var HASH_PROPERTY = 'UPLOAD_SECRET_HASH';
var LEGACY_PROPERTY = 'UPLOAD_SECRET';

/** Adds a "Kobo Sync" menu to the Sheet so setup needs no code editor. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Kobo Sync')
    .addItem('Setup (generate secret + config.json)', 'setup')
    .addItem('Reset secret (breaks current config.json)', 'resetSecret')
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
    if (rows.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, HEADERS.length)
        .setValues(rows);
    }
    return jsonOut({ ok: true, count: rows.length,
      duplicates: highlights.length - rows.length });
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

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
