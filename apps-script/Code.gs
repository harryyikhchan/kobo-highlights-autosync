/**
 * Kobo highlights inbox.
 *
 * Deploy as a Web App (Execute as: Me, Who has access: Anyone).
 * The Kobo POSTs JSON {secret, device, sent_at, highlights:[...]}.
 * Apps Script cannot read request headers, so the shared secret travels
 * in the body and is checked against Script Properties — set it under
 * Project Settings > Script Properties:  UPLOAD_SECRET = <long random>
 * Never hardcode the secret here.
 *
 * Rows land in the "Inbox" sheet. Your own tooling reads unprocessed rows,
 * writes them to Notion, and marks processed = TRUE.
 */

var SHEET_NAME = 'Inbox';
var HEADERS = ['received_at', 'dedupe_key', 'bookmark_id', 'volume_id',
  'book_title', 'author', 'chapter', 'text', 'note', 'type',
  'date_created', 'date_modified', 'processed'];

function doGet() {
  return jsonOut({ ok: true, service: 'kobo-highlights-inbox' });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var body = JSON.parse(e.postData.contents);
    var expected = PropertiesService.getScriptProperties()
      .getProperty('UPLOAD_SECRET');
    if (!expected) return jsonOut({ ok: false, error: 'UPLOAD_SECRET not set' });
    if (!body.secret || body.secret !== expected) {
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
