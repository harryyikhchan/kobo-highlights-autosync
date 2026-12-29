// Node mock tests for apps-script/Code.gs — no network, no Google account.
// Run: node tests/apps_script_mock_test.js
// Covers: hash + legacy secret compat, Sheet-only default (no Notion
// config), Notion forwarding, Sheet dedupe, Notion dedupe (no duplicate
// page on retry), failure leaves processed=FALSE, retry recovery,
// 429 backoff, and 2000-char rich-text chunking.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const code = fs.readFileSync(
  path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');

function makeEnv() {
  const props = {};
  const sheet = {
    rows: [],
    getLastRow() { return this.rows.length; },
    appendRow(r) { this.rows.push(r.slice()); },
    setFrozenRows() {},
    getRange(row, col, numRows, numCols) {
      const self = this;
      numRows = numRows || 1; numCols = numCols || 1;
      return {
        getValues() {
          const out = [];
          for (let i = 0; i < numRows; i++) {
            const r = self.rows[row - 1 + i] || [];
            const line = [];
            for (let j = 0; j < numCols; j++) {
              const v = r[col - 1 + j];
              line.push(v === undefined ? '' : v);
            }
            out.push(line);
          }
          return out;
        },
        setValues(values) {
          values.forEach((line, i) => {
            const idx = row - 1 + i;
            while (self.rows.length <= idx) self.rows.push([]);
            line.forEach((v, j) => { self.rows[idx][col - 1 + j] = v; });
          });
        },
        setValue(v) {
          const idx = row - 1;
          while (self.rows.length <= idx) self.rows.push([]);
          self.rows[idx][col - 1] = v;
        },
      };
    },
  };
  const env = {
    props, sheet,
    fetchCalls: [], sleeps: [], alerts: [],
    fetchHandler: () => { throw new Error('unexpected UrlFetchApp call'); },
  };
  const sandbox = {
    console,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: () => (sheet.rows.length ? sheet : null),
        insertSheet: () => sheet,
      }),
      getUi: () => ({
        createMenu: () => ({
          addItem() { return this; }, addSeparator() { return this; },
          addToUi() {},
        }),
        alert: (t, m) => env.alerts.push(t + ': ' + m),
        showModalDialog: () => {},
        ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
        Button: { OK: 'OK' },
        prompt: () => { throw new Error('prompt not mocked'); },
      }),
    },
    LockService: {
      getScriptLock: () => ({ waitLock() {}, releaseLock() {} }),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeDigest: (algo, text) =>
        Array.from(crypto.createHash('sha256').update(text, 'utf8')
          .digest()).map((b) => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      sleep: (ms) => env.sleeps.push(ms),
    },
    ScriptApp: { getService: () => ({ getUrl: () => null }) },
    HtmlService: {
      createHtmlOutput: () => ({ setWidth() { return this; },
        setHeight() { return this; } }),
    },
    ContentService: {
      createTextOutput: (s) => ({
        _s: s, setMimeType() { return this; },
        getContent() { return this._s; },
      }),
      MimeType: { JSON: 'JSON' },
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        env.fetchCalls.push({ url, options });
        const r = env.fetchHandler(url, options, env.fetchCalls.length);
        return {
          getResponseCode: () => r.code,
          getContentText: () => JSON.stringify(r.body || {}),
          getHeaders: () => r.headers || {},
        };
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  env.api = sandbox;
  return env;
}

function post(env, secret, highlights) {
  const out = env.api.doPost({
    postData: { contents: JSON.stringify({ secret, highlights }) },
  });
  return JSON.parse(out.getContent());
}
function hl(id, text) {
  return {
    dedupe_key: id + '|2026-12-20T10:00:00', bookmark_id: id,
    volume_id: 'vol-1', book_title: 'Test Book', author: 'An Author',
    chapter: 'Ch 1', text: text || ('highlight ' + id), note: 'a note',
    type: 'highlight', date_created: '2026-12-20T10:00:00',
    date_modified: '2026-12-20T10:00:00',
  };
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('ok - ' + name); }

// 1. Hash-stored secret accepted; wrong secret rejected; Sheet-only
//    default makes zero Notion calls and leaves processed = FALSE.
check('hash secret + Sheet-only default', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET_HASH = sha256('s3cret-value');
  assert.strictEqual(post(env, 'wrong', [hl('bm-1')]).ok, false);
  const r = post(env, 's3cret-value', [hl('bm-1')]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.count, 1);
  assert.strictEqual(env.fetchCalls.length, 0, 'no Notion call w/o config');
  assert.strictEqual(env.sheet.rows[1][12], false);
});

// 2. Legacy plain UPLOAD_SECRET still works (backward compatible).
check('legacy UPLOAD_SECRET compat', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET = 'legacy-secret';
  const r = post(env, 'legacy-secret', [hl('bm-1')]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.count, 1);
});

// 3. With Notion configured: query (empty) -> create -> processed TRUE.
//    Re-posting the same highlight dedupes in the Sheet, no new page.
check('forward success + sheet dedupe', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET_HASH = sha256('s3cret-value');
  env.props.NOTION_TOKEN = 'ntn_testtoken';
  env.props.NOTION_DATABASE_ID = 'a'.repeat(32);
  let creates = 0;
  env.fetchHandler = (url) => {
    if (url.endsWith('/query')) return { code: 200, body: { results: [] } };
    creates++;
    return { code: 200, body: { id: 'page-1' } };
  };
  const r = post(env, 's3cret-value', [hl('bm-1')]);
  assert.strictEqual(r.notion_forwarded, 1);
  assert.strictEqual(env.sheet.rows[1][12], true);
  const r2 = post(env, 's3cret-value', [hl('bm-1')]);
  assert.strictEqual(r2.count, 0);
  assert.strictEqual(r2.duplicates, 1);
  assert.strictEqual(creates, 1, 'no duplicate Notion page');
});

// 4. Notion already has the Dedupe Key: no create, still processed.
check('notion dedupe: already there', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET_HASH = sha256('s3cret-value');
  env.props.NOTION_TOKEN = 'ntn_testtoken';
  env.props.NOTION_DATABASE_ID = 'a'.repeat(32);
  let creates = 0;
  env.fetchHandler = (url) => {
    if (url.endsWith('/query')) {
      return { code: 200, body: { results: [{ id: 'existing' }] } };
    }
    creates++;
    return { code: 200, body: {} };
  };
  const r = post(env, 's3cret-value', [hl('bm-1')]);
  assert.strictEqual(r.notion_already_there, 1);
  assert.strictEqual(creates, 0);
  assert.strictEqual(env.sheet.rows[1][12], true);
});

// 5. Notion 401: row lands, doPost still ok, processed stays FALSE;
//    after fixing the token, retry forwards it exactly once.
check('401 leaves unprocessed; retry recovers', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET_HASH = sha256('s3cret-value');
  env.props.NOTION_TOKEN = 'ntn_badtoken';
  env.props.NOTION_DATABASE_ID = 'a'.repeat(32);
  env.fetchHandler = () => ({ code: 401, body: { message: 'unauthorized' } });
  const r = post(env, 's3cret-value', [hl('bm-1')]);
  assert.strictEqual(r.ok, true, 'Sheet landing still acknowledged');
  assert.strictEqual(r.notion_failed, 1);
  assert.strictEqual(env.sheet.rows[1][12], false);

  let creates = 0;
  env.fetchHandler = (url) => {
    if (url.endsWith('/query')) return { code: 200, body: { results: [] } };
    creates++;
    return { code: 200, body: { id: 'page-1' } };
  };
  env.api.retryUnprocessedToNotion();
  assert.strictEqual(creates, 1);
  assert.strictEqual(env.sheet.rows[1][12], true);
  // Second retry is a no-op (already processed).
  env.api.retryUnprocessedToNotion();
  assert.strictEqual(creates, 1);
});

// 6. 429 with Retry-After: backs off, then succeeds.
check('429 backoff honours Retry-After', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET_HASH = sha256('s3cret-value');
  env.props.NOTION_TOKEN = 'ntn_testtoken';
  env.props.NOTION_DATABASE_ID = 'a'.repeat(32);
  let queryCalls = 0;
  env.fetchHandler = (url) => {
    if (url.endsWith('/query')) {
      queryCalls++;
      if (queryCalls === 1) {
        return { code: 429, body: {}, headers: { 'Retry-After': '2' } };
      }
      return { code: 200, body: { results: [] } };
    }
    return { code: 200, body: { id: 'page-1' } };
  };
  const r = post(env, 's3cret-value', [hl('bm-1')]);
  assert.strictEqual(r.notion_forwarded, 1);
  assert.deepStrictEqual(env.sleeps, [2000]);
});

// 7. Long highlight (>4500 chars, no spaces): chunked to <=2000 each,
//    full text preserved when rejoined.
check('2000-char rich-text chunking', () => {
  const env = makeEnv();
  env.props.UPLOAD_SECRET_HASH = sha256('s3cret-value');
  env.props.NOTION_TOKEN = 'ntn_testtoken';
  env.props.NOTION_DATABASE_ID = 'a'.repeat(32);
  const long = '劃'.repeat(4500);
  let createPayload = null;
  env.fetchHandler = (url, options) => {
    if (url.endsWith('/query')) return { code: 200, body: { results: [] } };
    createPayload = JSON.parse(options.payload);
    return { code: 200, body: { id: 'page-1' } };
  };
  post(env, 's3cret-value', [hl('bm-long', long)]);
  const chunks = createPayload.properties.Highlight.rich_text
    .map((c) => c.text.content);
  assert.ok(chunks.length >= 3);
  chunks.forEach((c) => assert.ok(c.length <= 2000, 'chunk <= 2000'));
  assert.strictEqual(chunks.join(''), long, 'no text lost');
  assert.ok(createPayload.properties.Name.title[0].text.content.length
    <= 100, 'title snippet truncated');
});

// 8. Database ID extraction: raw, URL, and garbage.
check('extractDatabaseId_', () => {
  const env = makeEnv();
  const id = '0123456789abcdef0123456789abcdef';
  assert.strictEqual(env.api.extractDatabaseId_(id), id);
  assert.strictEqual(env.api.extractDatabaseId_(
    'https://www.notion.so/My-DB-' + id + '?v=xyz'), id);
  assert.strictEqual(env.api.extractDatabaseId_('not an id'), null);
});

console.log('\nALL ' + passed + ' MOCK TESTS PASSED');
