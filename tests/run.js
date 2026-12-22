'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

// ====== IN-MEMORY INDEXEDDB SHIM ======
function createMockIndexedDB() {
  const dbs = new Map();

  function makeReq(executor) {
    const req = { result: undefined, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try {
        executor(req);
      } catch (e) {
        req.error = e;
        if (typeof req.onerror === 'function') req.onerror({ target: req });
      }
    });
    return req;
  }

  return {
    open(dbName) {
      return makeReq((req) => {
        const isNew = !dbs.has(dbName);
        if (isNew) {
          dbs.set(dbName, { stores: new Map() });
        }
        const meta = dbs.get(dbName);
        const db = {
          objectStoreNames: {
            contains: (s) => meta.stores.has(s)
          },
          createObjectStore: (s, opts = {}) => {
            const storeData = new Map();
            meta.stores.set(s, { keyPath: opts.keyPath || 'id', data: storeData });
            return { name: s };
          },
          transaction: (storeName) => {
            const storeMeta = meta.stores.get(storeName) || { keyPath: 'id', data: new Map() };
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore: () => ({
                put: (record) => {
                  const key = record && record[storeMeta.keyPath];
                  storeMeta.data.set(key, record);
                  return makeReq((r) => { r.result = key; if (r.onsuccess) r.onsuccess({ target: r }); });
                },
                get: (key) => makeReq((r) => {
                  r.result = storeMeta.data.get(key);
                  if (r.onsuccess) r.onsuccess({ target: r });
                }),
                getAll: () => makeReq((r) => {
                  r.result = [...storeMeta.data.values()];
                  if (r.onsuccess) r.onsuccess({ target: r });
                }),
                delete: (key) => {
                  storeMeta.data.delete(key);
                  return makeReq((r) => { r.result = undefined; if (r.onsuccess) r.onsuccess({ target: r }); });
                },
                clear: () => {
                  storeMeta.data.clear();
                  return makeReq((r) => { r.result = undefined; if (r.onsuccess) r.onsuccess({ target: r }); });
                }
              })
            };
            queueMicrotask(() => {
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') tx.oncomplete({ target: tx });
              });
            });
            return tx;
          }
        };
        req.result = db;
        if (isNew && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        if (typeof req.onsuccess === 'function') {
          req.onsuccess({ target: req });
        }
      });
    }
  };
}

// ====== 1. SANDBOX LOADER FOR CLASSIC BROWSER MODULES ======
function createAppSandbox(options = {}) {
  const lsStore = new Map(Object.entries(options.localStorage || {}));
  const elements = new Map();

  function makeEl(id, tag = 'div') {
    const cls = new Set();
    const dataset = {};
    const style = {};
    const attrs = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      checked: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      offsetWidth: 0,
      offsetParent: null,
      style,
      dataset,
      children: [],
      options: [],
      classList: {
        add: (...names) => names.forEach(n => cls.add(n)),
        remove: (...names) => names.forEach(n => cls.delete(n)),
        toggle: (n, force) => {
          if (force === undefined) {
            if (cls.has(n)) { cls.delete(n); return false; }
            cls.add(n); return true;
          }
          if (force) cls.add(n); else cls.delete(n);
          return !!force;
        },
        contains: (n) => cls.has(n)
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild: (ch) => { el.children.push(ch); return ch; },
      remove: () => {},
      focus: () => {},
      click: () => {},
      closest: () => null,
      querySelector: (sel) => (sel === '.acc-bar-name' ? ensureEl((id || 'el') + '__acc_bar_name__') : null),
      querySelectorAll: () => [],
      insertAdjacentHTML: (_pos, html) => { el.innerHTML = String(html) + (el.innerHTML || ''); },
      getClientRects: () => []
    };
    return el;
  }

  function ensureEl(id, tag) {
    if (!elements.has(id)) elements.set(id, makeEl(id, tag));
    return elements.get(id);
  }

  [
    'dark-mode-toggle', 'dark-mode-desc', 'hdr-theme-btn', 'rail-theme-btn',
    'toast', 'upload-btn', 'upload-validation', 'upload-mode-wrap', 'upload-prog-box',
    'upload-account-bar', 'upload-acc-sheet', 'upload-admin-note', 'upload-dropzone',
    'sampling-require-tag', 'offline-banner', 'about-app-version', 'page-dashboard',
    'dashboard-root', 'page-sampling', 'sampling-result-wrap', 'page-home', 'login-overlay',
    'calc-display', 'page-mutasi', 'mut-root', 'mut-hero-banner', 'mut-activity-box',
    'mut-bal-preview', 'modal-stock-card', 'stock-card-title', 'modal-stock-card-body',
    'home-mutasi-slot', 'smp-filter-kategori'
  ].forEach(id => ensureEl(id));

  const documentStub = {
    title: '',
    readyState: 'complete',
    body: makeEl('body', 'body'),
    head: makeEl('head', 'head'),
    activeElement: null,
    getElementById: (id) => ensureEl(id),
    createElement: (tag) => makeEl('', tag),
    querySelector: (sel) => {
      if (sel === 'input[name="upload-mode"]:checked') {
        return { value: options.uploadMode || 'upsert' };
      }
      if (sel === 'input[name="sampling-mode"]:checked') {
        const z = ensureEl('__sampling_mode_zone__', 'input');
        return z.checked ? z : { value: options.samplingMode || 'full' };
      }
      if (sel === 'input[name="sampling-mode"][value="zone"]') {
        const z = ensureEl('__sampling_mode_zone__', 'input');
        z.value = 'zone';
        return z;
      }
      if (sel === 'main') return ensureEl('__main__');
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {}
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Map,
    Set,
    RegExp,
    Error,
    Promise,
    AbortController: globalThis.AbortController,
    indexedDB: createMockIndexedDB(),
    HTMLElement: function HTMLElement() {},
    Element: function Element() {},
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    document: documentStub,
    navigator: { onLine: true, userAgent: 'node-test' },
    localStorage: {
      get length() { return lsStore.size; },
      key: (i) => {
        const keys = Array.from(lsStore.keys());
        return i >= 0 && i < keys.length ? keys[i] : null;
      },
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(k, String(v)); },
      removeItem: (k) => { lsStore.delete(k); }
    },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    location: { hash: '', reload: () => {} },
    scrollTo: () => {},
    fetch: options.fetch || (async () => ({ ok: true, json: async () => ({ ok: true }) })),
    __RDI_TEST_NO_AUTO_INIT__: true
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  const files = [
    'js/core/config.js',
    'js/core/storage.js',
    'js/core/api.js',
    'js/core/projection.js',
    'js/features/sampling.js',
    'js/features/mutations.js',
    'js/features/reports-upload.js',
    'js/features/dashboard.js',
    'js/features/app.js',
    'js/core/events.js'
  ];
  for (const rel of files) {
    vm.runInContext(readRel(rel), ctx, { filename: rel });
  }
  return { ctx, ensureEl, lsStore };
}

async function main() {
  // ====== SYNTAX & HYGIENE TESTS ======
  await test('All JS modules compile cleanly with vm.Script', () => {
    const jsFiles = [
      'Code.gs',
      'server.js',
      'sw.js',
      'xlsx-worker.js',
      'js/core/config.js',
      'js/core/storage.js',
      'js/core/api.js',
      'js/core/projection.js',
      'js/core/events.js',
      'js/features/sampling.js',
      'js/features/mutations.js',
      'js/features/reports-upload.js',
      'js/features/dashboard.js',
      'js/features/app.js'
    ];
    for (const rel of jsFiles) {
      const code = readRel(rel);
      new vm.Script(code, { filename: rel });
    }
  });

  await test('index.html has strict CSP, no inline styles/scripts, and no inline on*= handlers', () => {
    const html = readRel('index.html');
    assert.ok(!/<style[\s>]/i.test(html), 'Found inline <style> tag in index.html');
    assert.ok(/href="styles\/app\.css"/i.test(html), 'Missing external styles/app.css link');
    assert.ok(!/script-src[^;]*'unsafe-inline'/i.test(html), 'CSP still allows script-src unsafe-inline');

    const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.ok(scriptTags.length >= 10, 'Expected external script tags in index.html');
    for (const m of scriptTags) {
      assert.ok(/\bsrc\s*=/i.test(m[1]), `Found <script> without src: ${m[0].slice(0, 80)}`);
      assert.strictEqual(m[2].trim(), '', `Found inline code inside <script src>: ${m[0].slice(0, 80)}`);
    }

    const inlineOn = html.match(/\son[a-z]+\s*=/gi);
    assert.strictEqual(inlineOn, null, `Found inline event handlers in index.html: ${inlineOn}`);
  });

  await test('JS modules have no inline on*= HTML handlers, direct localStorage, or silent catches', () => {
    const allJs = [
      'js/core/config.js',
      'js/core/storage.js',
      'js/core/api.js',
      'js/core/projection.js',
      'js/core/events.js',
      'js/features/sampling.js',
      'js/features/mutations.js',
      'js/features/reports-upload.js',
      'js/features/dashboard.js',
      'js/features/app.js'
    ];
    for (const rel of allJs) {
      const src = readRel(rel);
      const inlineEvt = src.match(/\son(?:click|input|change|keydown|keyup|focus|blur|submit)\s*=/gi);
      assert.strictEqual(inlineEvt, null, `Inline event handler in ${rel}: ${inlineEvt}`);

      if (rel !== 'js/core/config.js') {
        const directLs = src.match(/\blocalStorage\.(getItem|setItem|removeItem|clear)\b/g);
        assert.strictEqual(directLs, null, `Direct localStorage call in ${rel}: ${directLs}`);
      }

      const silentCatch = src.match(/\}\s*catch\s*\([^)]*\)\s*\{\s*(?:void\s+\w+\s*;?\s*)?\}/g);
      if (rel !== 'js/core/config.js') {
        assert.strictEqual(silentCatch, null, `Silent empty catch block in ${rel}: ${silentCatch}`);
      }
    }
  });

  await test('Every data-act / data-input / data-change in HTML & JS maps to events.js', () => {
    const eventsSrc = readRel('js/core/events.js');
    const actCases = new Set([...eventsSrc.matchAll(/case\s+'([^']+)'\s*:/g)].map(m => m[1]));
    const sources = [
      'index.html',
      'js/core/config.js',
      'js/core/projection.js',
      'js/features/sampling.js',
      'js/features/mutations.js',
      'js/features/reports-upload.js',
      'js/features/dashboard.js',
      'js/features/app.js'
    ];
    const missing = [];
    for (const rel of sources) {
      const txt = readRel(rel);
      for (const m of txt.matchAll(/data-(?:act|input|change|backdrop-act)="([^"$]+)"/g)) {
        if (!actCases.has(m[1])) missing.push(`${rel}: ${m[1]}`);
      }
    }
    assert.deepStrictEqual(missing, [], `Unregistered delegated actions: ${missing.join(', ')}`);
  });

  // ====== RUNTIME LOGIC TESTS ======
  await test('classifyVariance, evalUnits & computeIRA follow tolerance & multi-bin batch summation rules', () => {
    const { ctx } = createAppSandbox();
    vm.runInContext(`appState.config.tolerancePercent = 2;`, ctx);

    const exact = vm.runInContext(`classifyVariance(100, 100)`, ctx);
    assert.strictEqual(exact.status, 'match');
    assert.strictEqual(exact.needRecount, false);

    const minor = vm.runInContext(`classifyVariance(99, 100)`, ctx);
    assert.strictEqual(minor.status, 'minor');
    assert.strictEqual(minor.needRecount, false);

    const major = vm.runInContext(`classifyVariance(95, 100)`, ctx);
    assert.strictEqual(major.status, 'major');
    assert.strictEqual(major.needRecount, true);

    // Multi-lokasi walk mode per kode+batch sums systematic & physical bins into one unit
    const res = vm.runInContext(`
      (() => {
        const rows = [
          { 'Material Code': 'A1', 'Material Name': 'Item A', Batch: 'B1', Lokasi: 'Rak-1', walk: true, stokSistem: 60, stokFisik: 70 },
          { 'Material Code': 'A1', 'Material Name': 'Item A', Batch: 'B1', Lokasi: 'Rak-2', walk: true, stokSistem: 40, stokFisik: 30 },
          { 'Material Code': 'A2', 'Material Name': 'Item B', Batch: 'B1', Lokasi: 'Rak-3', stokSistem: 100, stokFisik: 90 }
        ];
        const units = evalUnits(rows);
        const ira = computeIRA(rows, 2, units);
        return { unitCount: units.length, firstStatus: units[0].c.status, ira };
      })()
    `, ctx);
    assert.strictEqual(res.unitCount, 2);
    assert.strictEqual(res.firstStatus, 'match');
    assert.strictEqual(res.ira.counted, 2);
    assert.strictEqual(res.ira.needRecount, 1);
    assert.strictEqual(res.ira.ira, 50);
  });

  await test('safeEvalMath and calcEquals evaluate expressions safely and reject injection/zero division', () => {
    const { ctx, ensureEl } = createAppSandbox();
    assert.strictEqual(ctx.safeEvalMath('12*4+6'), 54);
    assert.strictEqual(ctx.safeEvalMath('100/4-5'), 20);
    assert.ok(Math.abs(ctx.safeEvalMath('0.1+0.2') - 0.3) < 1e-9);
    assert.throws(() => ctx.safeEvalMath('10/0'), /invalid/);
    assert.throws(() => ctx.safeEvalMath('process.exit(1)'), /invalid/);
    assert.throws(() => ctx.safeEvalMath('alert(1)'), /invalid/);

    vm.runInContext(`calcExpr = '12×4+6'; calcEquals();`, ctx);
    assert.strictEqual(ensureEl('calc-display').textContent, '54');

    vm.runInContext(`calcExpr = '10÷0'; calcEquals();`, ctx);
    assert.strictEqual(ensureEl('calc-display').textContent, 'Error');
  });

  await test('Tag token parsing, formatting & cross-row duplicate detection work accurately', () => {
    const { ctx } = createAppSandbox();
    assert.deepStrictEqual([...ctx.parseTagTokens(' tag-01, TAG-02 ; tag-01 ')], ['TAG-01', 'TAG-02']);
    assert.strictEqual(ctx.formatTagTokens('tag-01, tag-02, tag-01'), 'TAG-01, TAG-02');

    const conflict = vm.runInContext(`
      (() => {
        appState.rows = [
          { 'Material Code': 'M1', 'Material Name': 'Pipa', Batch: 'B1', Lokasi: 'R1', tagNo: 'TAG-10, TAG-11' },
          { 'Material Code': 'M2', 'Material Name': 'Kabel', Batch: 'B2', Lokasi: 'R2', tagNo: '' }
        ];
        appState.shared = false;
        invalidateTagIndex();
        return findTagConflict('tag-11', 1);
      })()
    `, ctx);
    assert.ok(conflict);
    assert.strictEqual(conflict.tag, 'TAG-11');
    assert.strictEqual(conflict['Material Code'] || conflict.code, 'M1');
  });

  await test('Compact __v:2 session serialization roundtrips cleanly for large sessions (>350 rows)', () => {
    const { ctx } = createAppSandbox();
    const out = vm.runInContext(`
      (() => {
        const small = [
          { 'Material Code': 'X1', 'Material Name': 'Cat', Lokasi: 'R1', stokSistem: 10, 'Stok Inventory': 10, stokFisik: 10, status: 'match', needRecount: false }
        ];
        const smallJson = encodeSessionDataJson(small, true);

        const large = Array.from({ length: 400 }, (_, i) => ({
          'Material Code': 'X-' + i,
          'Material Name': 'Item ' + i,
          Lokasi: 'R' + (i % 5),
          stokSistem: i + 1,
          'Stok Inventory': i + 1,
          stokFisik: i === 0 ? 1 : '',
          status: i === 0 ? 'match' : 'pending',
          needRecount: false
        }));
        const v2Json = encodeSessionDataJson(large, true);
        const parsed = JSON.parse(v2Json);
        const unpacked = unpackSessionRowsClient(v2Json);
        return {
          smallIsArray: Array.isArray(JSON.parse(smallJson)),
          version: parsed.__v,
          colCount: Array.isArray(parsed.cols) ? parsed.cols.length : 0,
          unpacked
        };
      })()
    `, ctx);
    assert.strictEqual(out.smallIsArray, true);
    assert.strictEqual(out.version, 2);
    assert.ok(out.colCount >= 5);
    assert.strictEqual(out.unpacked.length, 400);
    assert.strictEqual(out.unpacked[0]['Material Code'], 'X-0');
    assert.strictEqual(out.unpacked[0].stokFisik, 1);
    assert.strictEqual(out.unpacked[1].stokSistem, 2);
    assert.strictEqual(out.unpacked[0]['Stok Inventory'], undefined);
  });

  await test('fetchAllMasterRows hits StoMasterCache on signature match and paginates on mismatch', async () => {
    const apiCalls = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      apiCalls.push(body);
      if (body.action === 'getMasterMeta') {
        return {
          ok: true,
          json: async () => ({ ok: true, signature: body.sheetName === 'Gudang_Cache' ? 'sig-cached' : 'sig-new', total: 3 })
        };
      }
      if (body.action === 'getMaster') {
        const offset = Number(body.offset || 0);
        if (offset === 0) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              rows: [{ 'Material Code': 'A1' }, { 'Material Code': 'A2' }],
              total: 3,
              hasMore: true,
              nextOffset: 2
            })
          };
        }
        return {
          ok: true,
          json: async () => ({
            ok: true,
            rows: [{ 'Material Code': 'A3' }],
            total: 3,
            hasMore: false
          })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };

    const { ctx } = createAppSandbox({ fetch: mockFetch });
    vm.runInContext(`
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
      appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
    `, ctx);

    await vm.runInContext(`StoMasterCache.put('Gudang_Cache', 'sig-cached', [{ 'Material Code': 'C1' }, { 'Material Code': 'C2' }])`, ctx);

    const cachedRes = await ctx.fetchAllMasterRows('Gudang_Cache');
    assert.strictEqual(cachedRes.ok, true);
    assert.strictEqual(cachedRes.fromCache, true);
    assert.strictEqual(cachedRes.rows.length, 2);
    assert.strictEqual(apiCalls.filter(c => c.action === 'getMaster').length, 0);

    const freshRes = await ctx.fetchAllMasterRows('Gudang_Fresh', { limit: 100 });
    assert.strictEqual(freshRes.ok, true);
    assert.strictEqual(freshRes.fromCache, false);
    assert.deepStrictEqual(Array.from(freshRes.rows, r => r['Material Code']), ['A1', 'A2', 'A3']);
    assert.strictEqual(apiCalls.filter(c => c.action === 'getMaster').length, 2);

    const storedFresh = await vm.runInContext(`StoMasterCache.get('Gudang_Fresh')`, ctx);
    assert.ok(storedFresh);
    assert.strictEqual(storedFresh.signature, 'sig-new');
    assert.strictEqual(storedFresh.rows.length, 3);
  });

  await test('confirmAndUploadExcel chunks 800 rows into 350-row batches and invalidates StoMasterCache', async () => {
    const upsertCalls = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'upsertMaster') {
        upsertCalls.push({ count: body.rows.length, mode: body.mode, sheetName: body.sheetName });
        return {
          ok: true,
          json: async () => ({ ok: true, updated: 0, inserted: body.rows.length, removed: body.mode === 'replace' ? 10 : 0 })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };

    const { ctx, ensureEl } = createAppSandbox({ fetch: mockFetch, uploadMode: 'replace' });
    ctx.confirmDialog = async () => 'ok';

    await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
        appState.currentAccount = { id: 'a1', name: 'Gudang A', sheetName: 'Gudang_A' };
        await StoMasterCache.put('Gudang_A', 'stale-sig', [{ 'Material Code': 'OLD' }]);
        appState.excelData = Array.from({ length: 800 }, (_, i) => ({
          'Material Code': 'M-' + i,
          'Material Name': 'Item ' + i,
          'Lokasi': 'R1',
          'Stok Inventory': 10,
          'Unit': 'PCS'
        }));
      })()
    `, ctx);

    await ctx.confirmAndUploadExcel();

    assert.strictEqual(upsertCalls.length, 3);
    assert.deepStrictEqual(upsertCalls.map(c => c.count), [350, 350, 100]);
    assert.deepStrictEqual(upsertCalls.map(c => c.mode), ['replace', 'upsert', 'upsert']);
    const afterCache = await vm.runInContext(`StoMasterCache.get('Gudang_A')`, ctx);
    assert.strictEqual(afterCache, null);
    assert.ok(ensureEl('upload-prog-box').innerHTML.includes('100%'));
  });

  await test('dashCollectLoadedRows memoizes repeated calls and invalidates on dashInvalidateMemo', () => {
    const { ctx } = createAppSandbox();
    const res = vm.runInContext(`
      (() => {
        appState.accounts = [{ id: 'a1', name: 'Gudang Utama', sheetName: 'Gudang_Utama' }];
        _dash.warehouseKey = 'Gudang_Utama';
        _dash.sessions = [{ sessionId: 's1', status: 'final', dateKey: '2026-10-01', operator: 'budi', updatedAt: '2026-10-01T10:00:00Z' }];
        _dash.cache.set('s1', {
          sessionId: 's1',
          status: 'final',
          dateKey: '2026-10-01',
          updatedAt: '2026-10-01T10:00:00Z',
          rows: [{ 'Material Code': 'K1', 'Material Name': 'Baut', Batch: 'B1', Lokasi: 'R1', stokSistem: 10, stokFisik: 10 }]
        });
        const first = dashCollectLoadedRows();
        const second = dashCollectLoadedRows();
        dashInvalidateMemo();
        const third = dashCollectLoadedRows();
        return { sameRef: first === second, invalidatedRef: first !== third, rowCount: third.flatRows.length };
      })()
    `, ctx);
    assert.strictEqual(res.sameRef, true);
    assert.strictEqual(res.invalidatedRef, true);
    assert.strictEqual(res.rowCount, 1);
  });

  await test('Smart Excel Importer parses ERP hierarchy CSV (Lv-4 filter, SERV exclusion, multiline clean, Pc->Pcs, Dual-Mode)', () => {
    const fixturePath = path.join(ROOT, 'tests/fixtures/erp_hierarchy_sample.csv');
    const legacyPath = path.join(ROOT, 'public/assets/aistudio/Tools___Spare_Part_Inventory_2026.11_2e6a4f9e.30');
    const csvPath = fs.existsSync(fixturePath) ? fixturePath : legacyPath;
    const csvText = fs.readFileSync(csvPath, 'utf8');
    // RFC-4180 CSV parser supporting multiline quoted cells
    const aoa = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < csvText.length; i++) {
      const ch = csvText[i];
      if (inQuotes) {
        if (ch === '"' && csvText[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else field += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\r' && csvText[i + 1] === '\n') { row.push(field); aoa.push(row); row = []; field = ''; i++; }
        else if (ch === '\n' || ch === '\r') { row.push(field); aoa.push(row); row = []; field = ''; }
        else field += ch;
      }
    }
    if (field.length || row.length) { row.push(field); aoa.push(row); }

    const { ctx } = createAppSandbox();
    ctx.__testAoa = aoa;
    const out = vm.runInContext(`
      (() => {
        const hdrIdx = detectHeaderRowIndex(__testAoa);
        const rawHdr = __testAoa[hdrIdx].map(x => String(x || '').trim());
        const objs = __testAoa.slice(hdrIdx + 1).map(r => {
          const o = {};
          rawHdr.forEach((h, idx) => { if (h) o[h] = r[idx] !== undefined ? r[idx] : ''; });
          return o;
        });
        const inf = inferSmartColumnMapping(rawHdr, objs);
        const norm = buildNormalizedMasterRows(objs, inf.mapping, {
          leafOnly: true,
          excludeServ: true,
          cleanMultiline: true,
          normalizeUnits: true,
          defaultLokasi: 'GUDANG-TOOLS',
          defaultQty: 0
        });
        const normFlatServ = buildNormalizedMasterRows(objs, inf.mapping, {
          leafOnly: false,
          excludeServ: true,
          cleanMultiline: true,
          normalizeUnits: true
        });
        const hasServ = norm.rows.some(r => /^SERV/i.test(r['Material Code']));
        const hasNewline = norm.rows.some(r => /[\\r\\n]/.test(r['Material Name'] + ' ' + r['Spesifikasi']));
        return {
          hdrIdx,
          mapping: inf.mapping,
          hasHierarchyLevels: inf.hasHierarchyLevels,
          missingStock: inf.missingStock,
          missingLokasi: inf.missingLokasi,
          keptCount: norm.stats.keptCount,
          excludedLevel: norm.stats.excludedLevel,
          excludedServFlat: normFlatServ.stats.excludedServ,
          normalizedUnits: norm.stats.normalizedUnits,
          duplicateDescCount: norm.stats.duplicateDescGroups.length,
          hasServ,
          hasNewline,
          sampleFirst: norm.rows[0]
        };
      })()
    `, ctx);

    assert.strictEqual(out.hdrIdx, 0);
    assert.strictEqual(out.mapping['Material Code'], 'CODE');
    assert.strictEqual(out.mapping['Material Name'], 'CATEGORY_DESCRIPTION');
    assert.strictEqual(out.mapping['Spesifikasi'], 'SPECIFICATION');
    assert.strictEqual(out.mapping['Kategori'], 'KATEGORI');
    assert.strictEqual(out.mapping['Unit'], 'UNIT');
    assert.strictEqual(out.mapping.__level, 'LEVEL');
    assert.strictEqual(out.hasHierarchyLevels, true);
    assert.strictEqual(out.missingStock, true);
    assert.strictEqual(out.missingLokasi, true);
    assert.ok(out.keptCount > 1500 && out.keptCount < 2100, `Unexpected keptCount: ${out.keptCount}`);
    assert.ok(out.excludedLevel > 150);
    assert.ok(out.excludedServFlat >= 10);
    assert.strictEqual(out.hasServ, false);
    assert.strictEqual(out.hasNewline, false);
    assert.ok(out.duplicateDescCount >= 1);
    assert.strictEqual(out.sampleFirst['Lokasi'], 'GUDANG-TOOLS');
    assert.strictEqual(out.sampleFirst['Stok Inventory'], 0);
    assert.ok(out.sampleFirst['Kategori']);
  });

  await test('Ledger Projection computes IN/OUT/MOVE/REJECT, respects cutOffAt, VOID, periodId, negative bins & injected bins', () => {
    const { ctx } = createAppSandbox();
    const res = vm.runInContext(`
      (() => {
        const master = [
          { 'Material Code': 'P1', 'Material Name': 'Bearing', Batch: 'B1', Lokasi: 'RAK-A', 'Stok Inventory': 10, Unit: 'Pcs', Kategori: 'Mechanical' },
          { 'Material Code': 'P2', 'Material Name': 'Belt', Batch: '', Lokasi: 'RAK-B', 'Stok Inventory': 5, Unit: 'Pcs', Kategori: 'Mechanical' }
        ];
        const muts = [
          { mutId: 'm1', periodId: 'PER-1', sheetName: 'WH1', effectiveAt: '2026-12-01T08:00:00Z', type: 'IN', code: 'P1', batch: 'B1', toLokasi: 'RAK-A', qty: 4, status: 'ACTIVE' },
          { mutId: 'm2', periodId: 'PER-1', sheetName: 'WH1', effectiveAt: '2026-12-01T09:00:00Z', type: 'OUT', code: 'P1', batch: 'B1', fromLokasi: 'RAK-A', qty: 2, status: 'ACTIVE' },
          { mutId: 'm3', periodId: 'PER-1', sheetName: 'WH1', effectiveAt: '2026-12-01T09:30:00Z', type: 'MOVE', code: 'P1', batch: 'B1', fromLokasi: 'RAK-A', toLokasi: 'RAK-Z', qty: 3, status: 'ACTIVE' },
          { mutId: 'm4', periodId: 'PER-1', sheetName: 'WH1', effectiveAt: '2026-12-01T10:00:00Z', type: 'REJECT', code: 'P2', batch: '', fromLokasi: 'RAK-B', qty: 7, status: 'ACTIVE' },
          { mutId: 'm5', periodId: 'PER-1', sheetName: 'WH1', effectiveAt: '2026-12-01T10:30:00Z', type: 'IN', code: 'P1', batch: 'B1', toLokasi: 'RAK-A', qty: 99, status: 'VOID' },
          { mutId: 'm6', periodId: 'PER-OLD', sheetName: 'WH1', effectiveAt: '2026-11-01T10:00:00Z', type: 'IN', code: 'P1', batch: 'B1', toLokasi: 'RAK-A', qty: 50, status: 'ACTIVE' },
          { mutId: 'm7', periodId: 'PER-1', sheetName: 'WH1', effectiveAt: '2026-12-01T15:00:00Z', type: 'IN', code: 'P1', batch: 'B1', toLokasi: 'RAK-A', qty: 20, status: 'ACTIVE' }
        ];
        const out = applyLedgerProjectionToStoRows(master, muts, {
          sheetName: 'WH1',
          periodId: 'PER-1',
          cutOffAt: '2026-12-01T12:00:00Z'
        });
        const p1A = out.rows.find(r => r['Material Code'] === 'P1' && r['Lokasi'] === 'RAK-A');
        const p1Z = out.rows.find(r => r['Material Code'] === 'P1' && r['Lokasi'] === 'RAK-Z');
        const p2B = out.rows.find(r => r['Material Code'] === 'P2' && r['Lokasi'] === 'RAK-B');
        const grpP1 = out.projection.grpMap.get(skuBatchKey('P1', 'B1'));
        return {
          rowCount: out.rows.length,
          p1AMaster: p1A.stokMaster,
          p1AProj: p1A.stokSistem,
          p1APostCut: p1A.postCutOffCount,
          p1ZFromLedger: !!p1Z.fromLedger,
          p1ZProj: p1Z.stokSistem,
          p2BProj: p2B.stokSistem,
          negCount: out.projection.negativeBins.length,
          grpP1Proj: grpP1.projectedQty
        };
      })()
    `, ctx);

    assert.strictEqual(res.rowCount, 3);
    assert.strictEqual(res.p1AMaster, 10);
    assert.strictEqual(res.p1AProj, 9);
    assert.strictEqual(res.p1APostCut, 1);
    assert.strictEqual(res.p1ZFromLedger, true);
    assert.strictEqual(res.p1ZProj, 3);
    assert.strictEqual(res.p2BProj, -2);
    assert.strictEqual(res.negCount, 1);
    assert.strictEqual(res.grpP1Proj, 12);
  });

  await test('Offline StoLedgerDB queue flushes, enforces VOID permissions, and hides numbers in Blind Mode', async () => {
    const apiActions = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      apiActions.push(body.action);
      if (body.action === 'pushMutations') {
        const list = Array.isArray(body.entries) ? body.entries : [];
        return {
          ok: true,
          json: async () => ({ ok: true, accepted: list.map(m => m.mutId), periodId: 'PER-TEST' })
        };
      }
      if (body.action === 'listMutations') {
        return {
          ok: true,
          json: async () => ({ ok: true, mutations: [], activePeriod: { periodId: 'PER-TEST', sheetName: body.sheetName, status: 'OPEN' }, mutVer: '1' })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const { ctx, ensureEl } = createAppSandbox({ fetch: mockFetch });
    vm.runInContext(`
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
      appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
      appState.currentAccount = { id: 'a1', name: 'Gudang Test', sheetName: 'WH_TEST' };
      appState.sessionId = 'SESS-BLIND-1';
      appState.sessionDocConfig = { blindCount: true, cutOffAt: '2026-12-01T12:00:00Z' };
      appState.rows = [{
        'Material Code': 'BRG-1',
        'Material Name': 'Baut Baja',
        'Lokasi': 'RAK-1',
        'Batch': '',
        'Unit': 'Pcs',
        stokMaster: 100,
        stokSistem: 110,
        stokFisik: '',
        mutCount: 1,
        mutSummary: '+10 masuk',
        postCutOffCount: 0
      }];
    `, ctx);

    const check = await vm.runInContext(`
      (async () => {
        await StoLedgerDB.enqueueMutation({
          mutId: 'MUT-OFF-1',
          periodId: 'PER-TEST',
          sheetName: 'WH_TEST',
          type: 'IN',
          code: 'BRG-1',
          name: 'Baut Baja',
          toLokasi: 'RAK-1',
          qty: 10,
          createdBy: 'budi',
          status: 'ACTIVE'
        });
        const pendingBefore = await StoLedgerDB.getPendingQueue('WH_TEST');
        const flushRes = await flushPendingMutations('WH_TEST');
        const pendingAfter = await StoLedgerDB.getPendingQueue('WH_TEST');

        const canVoidOwn = canVoidMutationRecord({ createdBy: 'budi', status: 'ACTIVE' });
        const canVoidOther = canVoidMutationRecord({ createdBy: 'andi', status: 'ACTIVE' });
        appState.auth.role = 'admin';
        const adminCanVoidOther = canVoidMutationRecord({ createdBy: 'andi', status: 'ACTIVE' });
        appState.auth.role = 'operator';

        const detailHtml = renderItemDetailPanel(0);
        await openStockCardModal('BRG-1', '', 'RAK-1', { sheetName: 'WH_TEST', blind: true });
        return {
          pendingBefore: pendingBefore.length,
          synced: flushRes.synced,
          pendingAfter: pendingAfter.length,
          canVoidOwn,
          canVoidOther,
          adminCanVoidOther,
          detailHasBlindHint: detailHtml.includes('Hitung Tertutup / Blind Count'),
          detailLeaksMasterNum: detailHtml.includes('Master ERP:')
        };
      })()
    `, ctx);

    assert.strictEqual(check.pendingBefore, 1);
    assert.strictEqual(check.synced, 1);
    assert.strictEqual(check.pendingAfter, 0);
    assert.strictEqual(check.canVoidOwn, true);
    assert.strictEqual(check.canVoidOther, false);
    assert.strictEqual(check.adminCanVoidOther, true);
    assert.strictEqual(check.detailHasBlindHint, true);
    assert.strictEqual(check.detailLeaksMasterNum, false);
    assert.ok(ensureEl('modal-stock-card-body').innerHTML.includes('Mode Blind Count aktif'));
  });

  await test('api.js & app.js block untrusted cloudSyncUrl origins on startup, callApi, _runCloudSend & doLogout', async () => {
    let fetchCalls = 0;
    const mockFetch = async () => { fetchCalls++; return { ok: true, json: async () => ({ ok: true }) }; };
    const { ctx, lsStore } = createAppSandbox({
      fetch: mockFetch,
      localStorage: {
        sto_cloud_sync_url: 'https://evil.attacker.example/collect',
        sto_auth_token: 'secret-tok',
        sto_auth_username: 'admin',
        sto_auth_role: 'admin'
      }
    });

    const initialUrl = vm.runInContext(`appState.config.cloudSyncUrl`, ctx);
    assert.strictEqual(initialUrl, vm.runInContext(`CLOUD_URL`, ctx));
    assert.strictEqual(ctx.isValidGasUrl(initialUrl), true);
    assert.notStrictEqual(initialUrl, 'https://evil.attacker.example/collect');
    assert.strictEqual(lsStore.get('sto_cloud_sync_url'), undefined);

    vm.runInContext(`appState.config.cloudSyncUrl = 'http://script.google.com/macros/s/insecure/exec';`, ctx);
    const apiRes = await ctx.callApi('getMaster', { sheetName: 'Gudang_A' });
    assert.strictEqual(apiRes.ok, false);
    assert.strictEqual(fetchCalls, 0);

    await assert.rejects(
      () => ctx.fetchJsonTimeout('https://evil.attacker.example/hook', '{"token":"secret"}'),
      /tidak diizinkan/
    );
    assert.strictEqual(fetchCalls, 0);

    const queuedRes = await ctx.sendSessionQueued({ sessionId: 'S1', status: 'draft', sheetName: 'Gudang_A', dataJson: '[]' });
    assert.strictEqual(queuedRes.ok, false);
    assert.strictEqual(fetchCalls, 0);

    ctx.confirmDialog = async () => 'ok';
    await ctx.doLogout();
    assert.strictEqual(fetchCalls, 0);
  });

  await test('dashStartCycleCountForSku drives real DOM IDs (#smp-search, radio[name=sampling-mode], #sampling-zone-filter)', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    vm.runInContext(`
      appState.accounts = [{ id: 'a1', name: 'Gudang Utama', sheetName: 'Gudang_Utama' }];
      appState.currentAccount = { id: 'a1', name: 'Gudang Utama', sheetName: 'Gudang_Utama' };
      appState.sessionId = 'S-ACTIVE-1';
      appState.rows = [
        { 'Material Code': 'SKU-77', 'Material Name': 'Valve', Batch: 'B1', Lokasi: 'RAK-C2', stokSistem: 12, stokFisik: '' }
      ];
      _dash.warehouseKey = 'Gudang_Utama';
    `, ctx);
    await ctx.dashStartCycleCountForSku('SKU-77', 'Gudang_Utama');
    assert.strictEqual(ensureEl('smp-search').value, 'SKU-77');

    // Now test inactive session branch -> Zone Cycle Count prefill from master + ledger mutations
    vm.runInContext(`
      appState.rows = [];
      appState.sessionId = null;
      _dash.mutMasterRows = [{ 'Material Code': 'SKU-88', Lokasi: 'RAK-A1' }];
      _dash.mutations = [{ mutId: 'M1', code: 'SKU-88', type: 'MOVE', fromLokasi: 'RAK-A1', toLokasi: 'RAK-B9', qty: 2, status: 'ACTIVE' }];
      _dash.mutProjection = null;
    `, ctx);
    await ctx.dashStartCycleCountForSku('SKU-88', 'Gudang_Utama');
    assert.strictEqual(ensureEl('__sampling_mode_zone__').checked, true);
    assert.strictEqual(ensureEl('sampling-zone-filter').value, 'RAK-A1, RAK-B9');
    if (typeof ctx.stopSamplingVisibilityRefresh === 'function') ctx.stopSamplingVisibilityRefresh();
    if (typeof ctx.stopHomeLivePoll === 'function') ctx.stopHomeLivePoll();
  });

  await test('Code.gs blocks reserved system sheets and projects daily ledger into Sesi Bersama baseline & fallback', () => {
    function makeMockSpreadsheet(initialSheets) {
      const sheets = new Map();
      function makeSheet(name, rows) {
        const data = rows.map(r => r.slice());
        return {
          getName: () => name,
          getLastRow: () => data.length,
          getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
          getMaxRows: () => Math.max(100, data.length),
          getMaxColumns: () => Math.max(26, data.reduce((m, r) => Math.max(m, r.length), 0)),
          appendRow: (row) => { data.push(row.slice()); },
          setColumnWidth: () => {},
          setFrozenRows: () => {},
          getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }),
          getRange: (r1, c1, nr, nc) => ({
            getValues: () => {
              const out = [];
              for (let r = 0; r < nr; r++) {
                const row = data[r1 - 1 + r] || [];
                const sl = [];
                for (let c = 0; c < nc; c++) sl.push(row[c1 - 1 + c] !== undefined ? row[c1 - 1 + c] : '');
                out.push(sl);
              }
              return out;
            },
            setValues: (vals) => {
              for (let r = 0; r < vals.length; r++) {
                const ri = r1 - 1 + r;
                while (data.length <= ri) data.push([]);
                for (let c = 0; c < vals[r].length; c++) data[ri][c1 - 1 + c] = vals[r][c];
              }
            },
            setValue: (v) => {
              const ri = r1 - 1;
              while (data.length <= ri) data.push([]);
              data[ri][c1 - 1] = v;
            },
            setNumberFormat: () => {},
            setBackground: () => {},
            setFontColor: () => {},
            setFontWeight: () => {},
            setHorizontalAlignment: () => {},
            setVerticalAlignment: () => {},
            setWrap: () => {},
            setWrapStrategy: () => {},
            setBorder: () => {},
            clearContent: () => {},
            clearFormat: () => {}
          })
        };
      }
      Object.entries(initialSheets).forEach(([k, v]) => sheets.set(k, makeSheet(k, v)));
      return {
        getSpreadsheetTimeZone: () => 'Asia/Jakarta',
        getSheets: () => [...sheets.values()],
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => { const s = makeSheet(n, []); sheets.set(n, s); return s; },
        deleteSheet: (sh) => { if (sh && typeof sh.getName === 'function') sheets.delete(sh.getName()); }
      };
    }

    const cacheStore = new Map();
    const propsStore = new Map();
    let seqUuid = 0;
    const ssMock = makeMockSpreadsheet({
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'], ['admin', 'h', 's', 'admin', true, '2026-01-01']],
      _Periods: [['periodId', 'sheetName', 'status', 'openedAt', 'openedBy', 'closedAt', 'closedBy', 'closeReason'], ['PRD-202612-01', 'Gudang_A', 'OPEN', '2026-12-01T00:00:00Z', 'admin', '', '', '']],
      _Mutasi: [
        ['mutId', 'periodId', 'sheetName', 'type', 'code', 'name', 'spek', 'unit', 'kategori', 'batch', 'fromLokasi', 'toLokasi', 'qty', 'refNo', 'reason', 'note', 'status', 'createdAt', 'createdBy', 'effectiveAt', 'voidedAt', 'voidedBy', 'voidReason'],
        ['MUT-0001-AAA', 'PRD-202612-01', 'Gudang_A', 'IN', 'MAT-1', 'Baut', '', 'Pcs', 'Fastener', 'B1', '', 'RAK-1', 5, '', '', '', 'ACTIVE', '2026-12-02T08:00:00Z', 'budi', '2026-12-02T08:00:00Z', '', '', ''],
        ['MUT-0002-BBB', 'PRD-202612-01', 'Gudang_A', 'MOVE', 'MAT-1', 'Baut', '', 'Pcs', 'Fastener', 'B1', 'RAK-1', 'RAK-NEW', 4, '', '', '', 'ACTIVE', '2026-12-02T09:00:00Z', 'budi', '2026-12-02T09:00:00Z', '', '', ''],
        ['MUT-0003-VOID', 'PRD-202612-01', 'Gudang_A', 'OUT', 'MAT-1', 'Baut', '', 'Pcs', 'Fastener', 'B1', 'RAK-1', '', 99, '', '', '', 'VOID', '2026-12-02T09:30:00Z', 'budi', '2026-12-02T09:30:00Z', '2026-12-02T09:35:00Z', 'budi', 'salah']
      ],
      Gudang_A: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'],
        ['MAT-1', 'Baut', 'M8', 'Fastener', '2026-11-01', 'B1', 'RAK-1', 10, 'Pcs', 'PT A']
      ]
    });

    const gasCtx = vm.createContext({
      console, Date, Math, Number, String, Boolean, Array, Object, JSON, RegExp, Error, isFinite, isNaN,
      Utilities: {
        getUuid: () => 'uuid-' + (++seqUuid),
        formatDate: (d) => new Date(d).toISOString().slice(0, 10)
      },
      SpreadsheetApp: {
        getActiveSpreadsheet: () => ssMock,
        WrapStrategy: { CLIP: 'CLIP' },
        BorderStyle: { SOLID: 'SOLID' }
      },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
          put: (k, v) => cacheStore.set(k, String(v)),
          remove: (k) => cacheStore.delete(k)
        })
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
          setProperty: (k, v) => propsStore.set(k, String(v))
        })
      }
    });

    vm.runInContext(readRel('Code.gs'), gasCtx, { filename: 'Code.gs' });
    const authAdmin = { username: 'admin', role: 'admin' };

    // 1. Reserved sheet access bypass must be rejected across handlers (including safeSheetName('[Users') -> '_Users')
    ['_Users', '_Tokens', '[Users', '*Sessions', '_Mutasi'].forEach(target => {
      assert.strictEqual(gasCtx.handleGetMaster({ sheetName: target }).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleGetMasterMeta({ sheetName: target }).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleCreateAccount({ sheetName: target }, authAdmin).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleUpsertMaster({ sheetName: target, rows: [{ 'Material Code': 'X', 'Material Name': 'X', Lokasi: 'R1', Unit: 'Pcs', 'Stok Inventory': 1 }] }, authAdmin).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleSaveSession({ sheetName: target, dataJson: '[]' }, authAdmin).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleSharedStart({ sheetName: target }, authAdmin).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleSharedList({ sheetName: target }).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleListPeriods({ sheetName: target }).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleClosePeriod({ sheetName: target }, authAdmin).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handlePushMutations({ sheetName: target, entries: [] }, authAdmin).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleListMutations({ sheetName: target }).code, 'FORBIDDEN');
      assert.strictEqual(gasCtx.handleGetMutationSummary({ sheetName: target }).code, 'FORBIDDEN');
    });

    // 2. handleSharedStart projects active-period mutations into baseline & preserves them across loadSession + fallback
    const started = gasCtx.handleSharedStart({ sheetName: 'Gudang_A' }, authAdmin);
    assert.strictEqual(started.ok, true);
    assert.strictEqual(started.docConfig.periodId, 'PRD-202612-01');
    assert.strictEqual(started.docConfig.hasBaseline, true);

    const loaded = gasCtx.handleLoadSession({ sessionId: started.sessionId });
    assert.strictEqual(loaded.ok, true);
    const rRak1 = loaded.rows.find(r => r['Material Code'] === 'MAT-1' && r['Lokasi'] === 'RAK-1');
    const rRakNew = loaded.rows.find(r => r['Material Code'] === 'MAT-1' && r['Lokasi'] === 'RAK-NEW');
    assert.ok(rRak1 && rRakNew);
    assert.strictEqual(rRak1.stokMaster, 10);
    assert.strictEqual(rRak1.stokSistem, 11); // 10 + 5 IN - 4 MOVE
    assert.strictEqual(rRakNew.stokSistem, 4); // +4 MOVE_IN
    assert.strictEqual(rRakNew.fromLedger, true);

    // Fallback when baseline is null (large master mode) must also project active-period mutations
    const fallbackRows = gasCtx.shBuildAuthoritativeRows('Gudang_A', started.sessionId, 2, null, started.docConfig);
    const fbRak1 = fallbackRows.find(r => r['Material Code'] === 'MAT-1' && r['Lokasi'] === 'RAK-1');
    const fbRakNew = fallbackRows.find(r => r['Material Code'] === 'MAT-1' && r['Lokasi'] === 'RAK-NEW');
    assert.strictEqual(fbRak1.stokSistem, 11);
    assert.strictEqual(fbRakNew.stokSistem, 4);
  });

  // ====== TEST 18: PWA, VERSION SYNC, STATIC ASSET COMPLETENESS & EXPORT SYMBOLS ======
  await test('PWA assets, version sync (5.3.0), sw.js APP_SHELL, and PDF/Excel export functions exist & match', () => {
    const pkg = JSON.parse(readRel('package.json'));
    const html = readRel('index.html');
    const swSrc = readRel('sw.js');
    assert.strictEqual(pkg.version, '5.3.0');
    const manifest = JSON.parse(readRel('manifest.json'));
    const { ctx } = createAppSandbox();

    const appVer = vm.runInContext('APP_VERSION', ctx);
    const aboutMatch = html.match(/id="about-app-version"[^>]*>([^<]+)</);
    const swCacheMatch = swSrc.match(/const\s+CACHE_NAME\s*=\s*'sto-app-v([^']+)'/);
    assert.ok(aboutMatch, 'Missing #about-app-version in index.html');
    assert.ok(swCacheMatch, 'Missing CACHE_NAME sto-app-v... in sw.js');
    assert.strictEqual(pkg.version, appVer);
    assert.strictEqual(aboutMatch[1].trim(), appVer);
    assert.strictEqual(swCacheMatch[1].trim(), appVer);

    // Every APP_SHELL entry in sw.js exists on disk
    const shellBlock = swSrc.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(shellBlock, 'Missing APP_SHELL array in sw.js');
    const shellEntries = [...shellBlock[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    assert.ok(shellEntries.length >= 20);
    for (const entry of shellEntries) {
      const rel = entry === './' ? 'index.html' : entry.replace(/^\.\//, '');
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing APP_SHELL file on disk: ${rel}`);
    }

    // Every icon in manifest.json exists on disk
    for (const ic of (manifest.icons || [])) {
      const rel = String(ic.src || '').replace(/^\//, '');
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing manifest icon: ${rel}`);
    }

    // Offline page references valid stylesheet & icon
    const offlineHtml = readRel('offline.html');
    assert.ok(offlineHtml.includes('styles/app.css'));
    assert.ok(offlineHtml.includes('icon.svg'));

    // Critical PDF & Excel export functions are loaded and callable
    ['exportPdf', 'exportExcel', 'exportErpReconciliationExcel', 'dashExportPdf', 'dashExportExcel', 'dashExportReconcile'].forEach(fn => {
      assert.strictEqual(vm.runInContext(`typeof ${fn}`, ctx), 'function', `Expected global function ${fn}`);
    });
  });

  // ====== TEST 19: FULL-STACK E2E FLOW (FRONTEND VM + DOM + IDB <-> LIVE CODE.GS DOPOST) ======
  await test('End-to-End Multi-User Business Flow: Auth/RBAC, Importer, Mutasi+Void, Solo+PDF/Excel, Sesi Bersama+STALE, Dashboard & Close Period', async () => {
    function createStatefulGasBackend() {
      const sheets = new Map();
      function makeSheet(name, rows = []) {
        const data = rows.map(r => r.slice());
        const obj = {
          getName: () => name,
          getLastRow: () => data.length,
          getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
          getMaxRows: () => Math.max(100, data.length),
          getMaxColumns: () => Math.max(64, data.reduce((m, r) => Math.max(m, r.length), 0)),
          appendRow: (row) => { data.push(row.slice()); },
          deleteRow: (rowNum) => { if (rowNum >= 1 && rowNum <= data.length) data.splice(rowNum - 1, 1); },
          setColumnWidth: () => {},
          setFrozenRows: () => {},
          setFrozenColumns: () => {},
          insertColumnsAfter: () => {},
          autoResizeColumn: () => {},
          getColumnWidth: () => 120,
          setTabColor: () => {},
          getFilter: () => null,
          getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }),
          getRange: (r1, c1, nr = 1, nc = 1) => {
            const rng = {
              getValue: () => {
                const row = data[r1 - 1] || [];
                return row[c1 - 1] !== undefined ? row[c1 - 1] : '';
              },
              getValues: () => {
                const out = [];
                for (let r = 0; r < nr; r++) {
                  const row = data[r1 - 1 + r] || [];
                  const sl = [];
                  for (let c = 0; c < nc; c++) sl.push(row[c1 - 1 + c] !== undefined ? row[c1 - 1 + c] : '');
                  out.push(sl);
                }
                return out;
              },
              setValues: (vals) => {
                for (let r = 0; r < vals.length; r++) {
                  const ri = r1 - 1 + r;
                  while (data.length <= ri) data.push([]);
                  for (let c = 0; c < vals[r].length; c++) data[ri][c1 - 1 + c] = vals[r][c];
                }
                return rng;
              },
              setValue: (v) => {
                const ri = r1 - 1;
                while (data.length <= ri) data.push([]);
                data[ri][c1 - 1] = v;
                return rng;
              },
              clearContent: () => {
                for (let r = 0; r < nr; r++) {
                  const ri = r1 - 1 + r;
                  if (data[ri]) for (let c = 0; c < nc; c++) data[ri][c1 - 1 + c] = '';
                }
                return rng;
              },
              clearFormat: () => rng,
              createFilter: () => ({ remove: () => {} }),
              setNumberFormat: () => rng,
              setBackground: () => rng,
              setBackgrounds: () => rng,
              setFontColor: () => rng,
              setFontColors: () => rng,
              setFontWeight: () => rng,
              setFontWeights: () => rng,
              setHorizontalAlignment: () => rng,
              setVerticalAlignment: () => rng,
              setWrap: () => rng,
              setWrapStrategy: () => rng,
              setBorder: () => rng
            };
            return rng;
          }
        };
        return obj;
      }

      const ss = {
        getSpreadsheetTimeZone: () => 'Asia/Jakarta',
        getSheets: () => [...sheets.values()],
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => { const s = makeSheet(n, []); sheets.set(n, s); return s; },
        deleteSheet: (sh) => { if (sh && typeof sh.getName === 'function') sheets.delete(sh.getName()); },
        setActiveSheet: () => {},
        moveActiveSheet: () => {}
      };

      const cacheStore = new Map();
      const propsStore = new Map();
      let uuidSeq = 0;

      const gasCtx = vm.createContext({
        console, Date, Math, Number, String, Boolean, Array, Object, JSON, RegExp, Error, isFinite, isNaN,
        Logger: { log: () => {} },
        ContentService: {
          MimeType: { JSON: 'JSON' },
          createTextOutput: (txt) => ({
            _txt: txt,
            setMimeType() { return this; },
            getContent() { return this._txt; }
          })
        },
        Utilities: {
          DigestAlgorithm: { SHA_256: 'SHA_256' },
          getUuid: () => 'u-' + (++uuidSeq) + '-' + crypto.randomBytes(6).toString('hex'),
          formatDate: (d) => new Date(d).toISOString().slice(0, 19).replace('T', ' '),
          computeDigest: (_alg, str) => {
            const buf = crypto.createHash('sha256').update(String(str)).digest();
            return [...buf].map(b => (b > 127 ? b - 256 : b));
          }
        },
        LockService: {
          getScriptLock: () => ({
            waitLock: () => {},
            tryLock: () => true,
            releaseLock: () => {}
          })
        },
        SpreadsheetApp: {
          getActiveSpreadsheet: () => ss,
          WrapStrategy: { CLIP: 'CLIP' },
          BorderStyle: { SOLID: 'SOLID' }
        },
        CacheService: {
          getScriptCache: () => ({
            get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
            getAll: (arr) => {
              const res = {};
              (arr || []).forEach(k => { if (cacheStore.has(k)) res[k] = cacheStore.get(k); });
              return res;
            },
            put: (k, v) => cacheStore.set(k, String(v)),
            putAll: (obj) => { Object.keys(obj || {}).forEach(k => cacheStore.set(k, String(obj[k]))); },
            remove: (k) => cacheStore.delete(k),
            removeAll: (arr) => (arr || []).forEach(k => cacheStore.delete(k))
          })
        },
        PropertiesService: {
          getScriptProperties: () => ({
            getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
            setProperty: (k, v) => propsStore.set(k, String(v))
          })
        }
      });

      vm.runInContext(readRel('Code.gs'), gasCtx, { filename: 'Code.gs' });
      // Seed Admin & Operator accounts cleanly using lexical constants + real hashPw inside gasCtx
      vm.runInContext(`
        (function () {
          const usersSh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
          const sAdmin = genSalt();
          const sOp = genSalt();
          usersSh.appendRow(['admin', hashPw('Admin#2026', sAdmin), sAdmin, 'admin', true, new Date().toISOString()]);
          usersSh.appendRow(['budi', hashPw('Budi#2026', sOp), sOp, 'operator', true, new Date().toISOString()]);
        })();
      `, gasCtx);
      return { gasCtx, ss };
    }

    const { gasCtx, ss } = createStatefulGasBackend();
    const gasFetch = async (_url, init) => {
      const out = gasCtx.doPost({ postData: { contents: init.body } });
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(out.getContent())
      };
    };

    function attachMockExportLibs(ctx) {
      const pdfSaves = [];
      const xlsxSaves = [];
      ctx.jspdf = {
        jsPDF: function JsPdfMock() {
          const pages = [[]];
          let curPage = 0;
          return {
            internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
            setFont() {},
            setFontSize() {},
            setTextColor() {},
            setFillColor() {},
            setDrawColor() {},
            rect() {},
            roundedRect() {},
            line() {},
            getTextWidth: (s) => String(s || '').length * 1.6,
            text(txt, x, y) { pages[curPage].push({ txt: String(txt), x, y }); },
            addPage() { pages.push([]); curPage = pages.length - 1; },
            getNumberOfPages: () => pages.length,
            setPage(p) { curPage = Math.max(0, p - 1); },
            save(filename) { pdfSaves.push({ filename, pages }); }
          };
        }
      };
      ctx.XLSX = {
        utils: {
          book_new: () => ({ SheetNames: [], Sheets: {} }),
          aoa_to_sheet: (aoa) => ({ aoa }),
          book_append_sheet: (wb, ws, name) => { wb.SheetNames.push(name); wb.Sheets[name] = ws; }
        },
        writeFile: (wb, filename) => { xlsxSaves.push({ filename, wb }); }
      };
      return { pdfSaves, xlsxSaves };
    }

    // Spin up 2 real client device sandboxes (Admin + Operator B)
    const devAdmin = createAppSandbox({ fetch: gasFetch });
    const devOpB = createAppSandbox({ fetch: gasFetch });
    const adminExports = attachMockExportLibs(devAdmin.ctx);

    const GAS_URL = 'https://script.google.com/macros/s/e2e-test/exec';
    [devAdmin, devOpB].forEach(d => {
      vm.runInContext(`
        appState.config.cloudSyncUrl = '${GAS_URL}';
        initAppAfterLogin = function () { loadConfig(); };
      `, d.ctx);
      d.ctx.confirmDialog = async () => 'ok';
    });

    // 1. Login + RBAC verification
    devAdmin.ensureEl('login-username').value = 'admin';
    devAdmin.ensureEl('login-password').value = 'WRONG';
    await devAdmin.ctx.doLogin();
    assert.strictEqual(vm.runInContext('appState.auth.token', devAdmin.ctx), '');

    devAdmin.ensureEl('login-username').value = 'admin';
    devAdmin.ensureEl('login-password').value = 'Admin#2026';
    await devAdmin.ctx.doLogin();
    assert.ok(vm.runInContext('appState.auth.token', devAdmin.ctx));
    assert.strictEqual(vm.runInContext('appState.auth.role', devAdmin.ctx), 'admin');

    devOpB.ensureEl('login-username').value = 'budi';
    devOpB.ensureEl('login-password').value = 'Budi#2026';
    await devOpB.ctx.doLogin();
    assert.strictEqual(vm.runInContext('appState.auth.role', devOpB.ctx), 'operator');

    // Operator cannot call admin-only actions
    const rbacDeny = await devOpB.ctx.callApi('createAccount', { sheetName: 'Illegal_Wh' });
    assert.strictEqual(rbacDeny.ok, false);
    assert.strictEqual(rbacDeny.code, 'FORBIDDEN');

    // 2. Admin creates Warehouse + Uploads Smart Excel Master -> Period auto-opened
    const createAccRes = await devAdmin.ctx.callApi('createAccount', { sheetName: 'Gudang_E2E' });
    assert.strictEqual(createAccRes.ok, true);
    vm.runInContext(`
      appState.accounts = [{ id: 'e2e1', name: 'Gudang E2E', sheetName: 'Gudang_E2E' }];
      appState.currentAccount = appState.accounts[0];
      appState.excelData = [
        { 'Material Code': 'MAT-01', 'Material Name': 'Baut <script>x</script> M8', 'Spesifikasi': 'Stainless', 'Kategori': 'Fastener', 'Tanggal Kedatangan': '2026-01-10', 'Batch': 'B1', 'Lokasi': 'RAK-1', 'Stok Inventory': 10, 'Unit': 'Pcs', 'Supplier': 'PT Alpha' },
        { 'Material Code': 'MAT-02', 'Material Name': 'Mur M8', 'Spesifikasi': 'Galvanis', 'Kategori': 'Fastener', 'Tanggal Kedatangan': '2026-10-01', 'Batch': 'B2', 'Lokasi': 'RAK-2', 'Stok Inventory': 20, 'Unit': 'Pcs', 'Supplier': 'PT Beta' }
      ];
    `, devAdmin.ctx);
    devAdmin.ctx.confirmDialog = async () => 'ok';
    await devAdmin.ctx.confirmAndUploadExcel();
    const fetchedMaster = await devAdmin.ctx.fetchAllMasterRows('Gudang_E2E');
    assert.strictEqual(fetchedMaster.ok, true);
    assert.strictEqual(fetchedMaster.rows.length, 2);

    // 3. Offline Buku Mutasi Harian -> Queue -> Flush to Code.gs -> Void Ownership Check -> Kartu Stok DOM
    vm.runInContext(`
      appState.currentAccount = { id: 'e2e1', name: 'Gudang E2E', sheetName: 'Gudang_E2E' };
      navigator.onLine = false;
    `, devAdmin.ctx);
    await devAdmin.ctx.enterMutasiPage();
    vm.runInContext(`
      _mutState.formType = 'IN';
      _mutState.code = 'MAT-01';
      _mutState.name = 'Baut <script>x</script> M8';
      _mutState.batch = 'B1';
      _mutState.toLokasi = 'RAK-1';
      _mutState.qty = '6';
    `, devAdmin.ctx);
    await devAdmin.ctx.submitMutasiForm();

    vm.runInContext(`
      _mutState.formType = 'MOVE';
      _mutState.code = 'MAT-01';
      _mutState.batch = 'B1';
      _mutState.fromLokasi = 'RAK-1';
      _mutState.toLokasi = 'RAK-9';
      _mutState.qty = '4';
    `, devAdmin.ctx);
    await devAdmin.ctx.submitMutasiForm();

    vm.runInContext(`
      _mutState.formType = 'OUT';
      _mutState.code = 'MAT-01';
      _mutState.batch = 'B1';
      _mutState.fromLokasi = 'RAK-1';
      _mutState.qty = '2';
    `, devAdmin.ctx);
    await devAdmin.ctx.submitMutasiForm();

    // Still offline -> 3 queued locally
    const mutPendingOff = await vm.runInContext(`StoLedgerDB.getPendingQueue('Gudang_E2E')`, devAdmin.ctx);
    assert.strictEqual(mutPendingOff.length, 3);

    // Reconnect & flush
    vm.runInContext(`navigator.onLine = true;`, devAdmin.ctx);
    const flMut = await devAdmin.ctx.flushPendingMutations('Gudang_E2E');
    assert.strictEqual(flMut.synced, 3);
    const listedMuts = await devAdmin.ctx.callApi('listMutations', { sheetName: 'Gudang_E2E' });
    assert.strictEqual(listedMuts.ok, true);
    assert.strictEqual(listedMuts.mutations.length, 3);

    // Operator budi CANNOT void Admin's mutation; Admin CAN void mistaken OUT mutation -> net = +6 -4 = +2 (projected RAK-1 = 12, RAK-9 = 4)
    const outMut = listedMuts.mutations.find(m => m.type === 'OUT');
    const voidOpDeny = await devOpB.ctx.callApi('voidMutation', { mutId: outMut.mutId, reason: 'coba' });
    assert.strictEqual(voidOpDeny.ok, false);
    assert.strictEqual(voidOpDeny.code, 'FORBIDDEN');
    const voidAdminOk = await devAdmin.ctx.callApi('voidMutation', { mutId: outMut.mutId, reason: 'batal salah' });
    assert.strictEqual(voidAdminOk.ok, true);

    // Kartu Stok modal renders Master ERP (10), Net Mutasi (+2), Proyeksi (12), and escapes XSS payload
    await devAdmin.ctx.openStockCardModal('MAT-01', 'B1', 'RAK-1', { sheetName: 'Gudang_E2E' });
    const scHtml = devAdmin.ensureEl('modal-stock-card-body').innerHTML;
    assert.ok(scHtml.includes('&lt;script&gt;x&lt;/script&gt;'), 'Material Name must be XSS escaped in Stock Card');
    assert.ok(!scHtml.includes('<script>x</script>'), 'Unescaped script tag in Stock Card');
    assert.ok(scHtml.includes('12'), 'Projected qty 12 expected in Stock Card');

    // 4. Solo STO Flow -> Ledger Projection + Duplicate Tag Validation + Finalize -> _Ringkasan_STO & _Hasil_STO + exportPdf/Excel
    vm.runInContext(`
      appState.sessionId = 'SOLO-E2E-1';
      appState.sessionDocConfig = { tolerancePercent: 2, blindCount: false, requireTag: true, cutOffAt: '2026-12-09T12:00:00Z', periodId: 'PRD-E2E' };
      const proj = applyLedgerProjectionToStoRows(appState.currentAccount ? ${JSON.stringify([
        { 'Material Code': 'MAT-01', 'Material Name': 'Baut <script>x</script> M8', 'Batch': 'B1', 'Lokasi': 'RAK-1', 'Stok Inventory': 10, 'Unit': 'Pcs' },
        { 'Material Code': 'MAT-02', 'Material Name': 'Mur M8', 'Batch': 'B2', 'Lokasi': 'RAK-2', 'Stok Inventory': 20, 'Unit': 'Pcs' }
      ])} : [], []);
    `, devAdmin.ctx);
    const liveMutRes = await devAdmin.ctx.callApi('listMutations', { sheetName: 'Gudang_E2E', activeOnly: true });
    devAdmin.ctx.__liveMuts = liveMutRes.mutations;
    vm.runInContext(`
      const mBase = [
        { 'Material Code': 'MAT-01', 'Material Name': 'Baut <script>x</script> M8', 'Batch': 'B1', 'Lokasi': 'RAK-1', 'Stok Inventory': 10, 'Unit': 'Pcs' },
        { 'Material Code': 'MAT-02', 'Material Name': 'Mur M8', 'Batch': 'B2', 'Lokasi': 'RAK-2', 'Stok Inventory': 20, 'Unit': 'Pcs' }
      ];
      appState.rows = applyLedgerProjectionToStoRows(mBase, __liveMuts, { sheetName: 'Gudang_E2E', periodId: liveMutResPeriod = '${liveMutRes.activePeriod.periodId}' }).rows;
      // MAT-01@RAK-1 projected=12, MAT-01@RAK-9 projected=4, MAT-02@RAK-2=20
      appState.rows.forEach((r, idx) => {
        if (r['Material Code'] === 'MAT-01' && r['Lokasi'] === 'RAK-1') { r.stokFisik = 12; r.tagNo = 'T-001'; }
        else if (r['Material Code'] === 'MAT-01' && r['Lokasi'] === 'RAK-9') { r.stokFisik = 4; r.tagNo = 'T-002'; }
        else { r.stokFisik = 18; r.tagNo = 'T-003'; r.reasonCode = 'Selisih qty'; r.recounted = true; }
      });
      invalidateTagIndex();
    `, devAdmin.ctx);

    const saveSoloRes = await devAdmin.ctx.saveSamplingSession('final', true);
    assert.strictEqual(saveSoloRes.ok, true);
    assert.ok(ss.getSheetByName('_Ringkasan_STO').getLastRow() >= 2);
    assert.ok(ss.getSheetByName('_Hasil_STO').getLastRow() >= 4);

    // Verify restored exportPdf(), Blind Count PDF masking, buildStoAuditData iraMaster, exportExcel(), and exportErpReconciliationExcel()
    const soloAudit = vm.runInContext(`buildStoAuditData(appState.rows, { tolerancePercent: 2, warehouseName: 'Gudang E2E', sheetName: 'Gudang_E2E', status: 'final' })`, devAdmin.ctx);
    assert.strictEqual(soloAudit.hasLedgerProjection, true);
    assert.strictEqual(typeof soloAudit.iraMaster, 'number');
    assert.strictEqual(soloAudit.iraMaster, 0);

    await devAdmin.ctx.exportPdf();
    assert.strictEqual(adminExports.pdfSaves.length, 1);
    const soloPdfText = adminExports.pdfSaves[0].pages[0].map(p => p.txt).join(' | ');
    assert.ok(soloPdfText.includes('Laporan Stock Take Opname (STO)'));
    assert.ok(soloPdfText.includes('MAT-01'));
    assert.ok(soloPdfText.includes('IRA: 66.7%'));

    await devAdmin.ctx.exportPdf(vm.runInContext('appState.rows', devAdmin.ctx), { sheetName: 'Gudang_E2E', status: 'draft', blindCount: true });
    assert.strictEqual(adminExports.pdfSaves.length, 2);
    const blindPdfText = adminExports.pdfSaves[1].pages[0].map(p => p.txt).join(' | ');
    assert.ok(blindPdfText.includes('Mode Blind Count aktif'));
    assert.ok(!blindPdfText.includes('IRA: 66.7%'));

    await devAdmin.ctx.exportExcel();
    await devAdmin.ctx.exportErpReconciliationExcel();
    assert.strictEqual(adminExports.xlsxSaves.length, 2);
    assert.deepStrictEqual(adminExports.xlsxSaves[1].wb.SheetNames, ['Rekonsiliasi Lengkap', 'Usulan Adjustment ERP']);

    // 5. Multi-Device Sesi Bersama (Admin Starts -> OpB Joins -> Duplicate Tag Reject -> STALE Guard -> Shared Finish -> History & Dashboard)
    const shStart = await devAdmin.ctx.callApi('sharedStart', { sheetName: 'Gudang_E2E', requireTag: true });
    assert.strictEqual(shStart.ok, true);

    const shJoinOpB = await devOpB.ctx.callApi('sharedPull', { sessionId: shStart.sessionId, since: 0 });
    assert.strictEqual(shJoinOpB.ok, true);
    assert.strictEqual(shJoinOpB.docConfig.hasBaseline, true);

    // Operator B pushes count for MAT-01@RAK-1 with TAG-100
    const pushOpB1 = await devOpB.ctx.callApi('sharedPush', {
      sessionId: shStart.sessionId,
      entries: [{ eid: 'opb_entry_0001', code: 'MAT-01', name: 'Baut', batch: 'B1', lokasi: 'RAK-1', qty: 12, tagNo: 'TAG-100' }]
    });
    assert.strictEqual(pushOpB1.ok, true);
    assert.deepStrictEqual(pushOpB1.accepted, ['opb_entry_0001']);

    // Operator B tries duplicate TAG-100 on MAT-02 -> server rejects!
    const pushOpB2 = await devOpB.ctx.callApi('sharedPush', {
      sessionId: shStart.sessionId,
      entries: [{ eid: 'opb_entry_0002', code: 'MAT-02', name: 'Mur', batch: 'B2', lokasi: 'RAK-2', qty: 20, tagNo: 'tag-100' }]
    });
    assert.strictEqual(pushOpB2.ok, true);
    assert.deepStrictEqual(pushOpB2.rejected, ['opb_entry_0002']);

    // Admin tries sharedFinish with stale seq=0 -> server returns STALE!
    const finStale = await devAdmin.ctx.callApi('sharedFinish', { sessionId: shStart.sessionId, seq: 0 });
    assert.strictEqual(finStale.ok, false);
    assert.strictEqual(finStale.code, 'STALE');

    // Admin pulls latest seq then finishes cleanly
    const adminPull = await devAdmin.ctx.callApi('sharedPull', { sessionId: shStart.sessionId, since: 0 });
    const finOk = await devAdmin.ctx.callApi('sharedFinish', { sessionId: shStart.sessionId, seq: adminPull.seq });
    assert.strictEqual(finOk.ok, true);
    assert.ok(finOk.rows.find(r => r['Material Code'] === 'MAT-01' && r['Lokasi'] === 'RAK-1').stokFisik === 12);

    // listGroupSessions & getTrend return the finished sessions (testing Code.gs fixed 5th docCfg arg & reserved guard)
    const grpList = await devAdmin.ctx.callApi('listGroupSessions', { groupId: 'Gudang_E2E' });
    assert.strictEqual(grpList.ok, true);
    assert.strictEqual(grpList.sessions.length, 2);
    assert.strictEqual((await devAdmin.ctx.callApi('listGroupSessions', { groupId: '_Users' })).code, 'FORBIDDEN');
    assert.strictEqual((await devAdmin.ctx.callApi('getTrend', { groupId: '[Users' })).code, 'FORBIDDEN');

    // Dashboard loads sessions + mutations -> renders UI -> exports Dashboard PDF & Excel
    vm.runInContext(`appState.currentAccount = { id: 'e2e1', name: 'Gudang E2E', sheetName: 'Gudang_E2E' };`, devAdmin.ctx);
    await devAdmin.ctx.enterDashboardPage(true);
    assert.ok(devAdmin.ensureEl('dashboard-root').innerHTML.includes('Gudang E2E'));
    await devAdmin.ctx.dashExportPdf();
    await devAdmin.ctx.dashExportExcel();
    assert.strictEqual(adminExports.pdfSaves.length, 3);
    assert.strictEqual(adminExports.xlsxSaves.length, 3);

    // Admin closes period -> moves active mutations to _Mutasi_Arsip and opens a new OPEN period
    const closePer = await devAdmin.ctx.callApi('closePeriod', { sheetName: 'Gudang_E2E', reason: 'E2E_CLOSE' });
    assert.strictEqual(closePer.ok, true);
    assert.strictEqual(closePer.archivedCount, 3);
    assert.ok(ss.getSheetByName('_Mutasi_Arsip').getLastRow() >= 4);
    assert.strictEqual(ss.getSheetByName('_Mutasi').getLastRow(), 1); // header only after archive

    [devAdmin, devOpB].forEach(d => {
      if (typeof d.ctx.stopSamplingVisibilityRefresh === 'function') d.ctx.stopSamplingVisibilityRefresh();
      if (typeof d.ctx.stopHomeLivePoll === 'function') d.ctx.stopHomeLivePoll();
    });
  });

  // ====== TEST 20: LIVE EXPRESS HTTP SERVER E2E ROUTES & SECURITY HEADERS ======
  await test('Express server serves static/PWA routes & /app-config.json with security headers and blocks internal files with 404', async () => {
    const testPort = await new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const port = srv.address().port;
        srv.close(() => resolve(port));
      });
      srv.on('error', reject);
    });
    const testCloudUrl = 'https://script.google.com/macros/s/runtime-test/exec';
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      env: { ...process.env, PORT: String(testPort), STO_CLOUD_URL: testCloudUrl },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const waitReady = () => new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('Server start timeout: ' + out)), 5000);
      child.stdout.on('data', chunk => {
        out += chunk.toString();
        if (out.includes(`:${testPort}`)) { clearTimeout(timer); resolve(); }
      });
      child.stderr.on('data', chunk => { out += chunk.toString(); });
      child.on('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited early: ' + code + ' ' + out)); });
    });

    const httpGet = (reqPath, headers = {}) => new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port: testPort, path: reqPath, headers }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
    });

    try {
      await waitReady();
      const publicPaths = [
        '/', '/index.html', '/offline.html', '/manifest.json', '/sw.js', '/styles/app.css',
        '/xlsx.min.js', '/xlsx-worker.js', '/jspdf.min.js', '/icon.svg',
        '/pwa-192x192.png', '/pwa-512x512.png', '/pwa-maskable-512x512.png', '/apple-touch-icon.png',
        '/js/core/config.js', '/js/core/storage.js', '/js/core/api.js', '/js/core/projection.js', '/js/core/events.js',
        '/js/features/sampling.js', '/js/features/mutations.js', '/js/features/reports-upload.js', '/js/features/dashboard.js', '/js/features/app.js'
      ];
      for (const p of publicPaths) {
        const r = await httpGet(p);
        assert.strictEqual(r.status, 200, `Expected HTTP 200 for ${p}, got ${r.status}`);
        assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
        assert.strictEqual(r.headers['referrer-policy'], 'strict-origin-when-cross-origin');
      }
      const swRes = await httpGet('/sw.js');
      assert.ok(String(swRes.headers['cache-control'] || '').includes('no-store'));

      const gzipRes = await new Promise((resolve, reject) => {
        const req = http.get({ host: '127.0.0.1', port: testPort, path: '/js/features/sampling.js', headers: { 'Accept-Encoding': 'gzip' } }, res => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
      });
      assert.strictEqual(gzipRes.status, 200);
      assert.strictEqual(gzipRes.headers['content-encoding'], 'gzip', 'Express wajib mengirim Content-Encoding: gzip untuk aset JS besar');
      assert.ok(zlib.gunzipSync(gzipRes.raw).toString('utf8').includes('shPersistQueue'));

      const cfgRes = await httpGet('/app-config.json');
      assert.strictEqual(cfgRes.status, 200);
      assert.ok(String(cfgRes.headers['cache-control'] || '').includes('no-store'));
      assert.strictEqual(JSON.parse(cfgRes.body).cloudSyncUrl, testCloudUrl);

      const blockedPaths = ['/Code.gs', '/server.js', '/AGENT.md', '/package.json', '/tests/run.js'];
      for (const bp of blockedPaths) {
        const r = await httpGet(bp);
        assert.strictEqual(r.status, 404, `Expected HTTP 404 for internal file ${bp}, got ${r.status}`);
      }
    } finally {
      child.kill('SIGTERM');
    }
  });

  // ====== TEST 21: SOUND PREF, EXCEL SANITIZATION, ZONE PROGRESS & TAG SPOTLIGHT ======
  await test('Sound preferences, sanitizeExcelCell, computeRakProgress & Tag Lookup/Spotlight work cleanly', () => {
    const { ctx } = createAppSandbox();

    // 1. Sound preferences
    assert.strictEqual(ctx.isSoundEnabled(), true);
    ctx.setSoundEnabled(false, true);
    assert.strictEqual(ctx.isSoundEnabled(), false);
    assert.strictEqual(ctx.playTxSound('count', 't1'), false);
    ctx.setSoundEnabled(true, true);
    assert.strictEqual(ctx.isSoundEnabled(), true);

    // 2. Excel formula injection neutralization
    assert.strictEqual(ctx.sanitizeExcelCell('=CMD|"/C calc"!A0'), "'=CMD|\"/C calc\"!A0");
    assert.strictEqual(ctx.sanitizeExcelCell('+1+1'), "'+1+1");
    assert.strictEqual(ctx.sanitizeExcelCell('-2+3'), "'-2+3");
    assert.strictEqual(ctx.sanitizeExcelCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
    assert.strictEqual(ctx.sanitizeExcelCell('\t=1'), "'\t=1");
    assert.strictEqual(ctx.sanitizeExcelCell('Normal Material 123'), 'Normal Material 123');
    assert.strictEqual(ctx.sanitizeExcelCell(42), 42);

    // 3. Zone progress + Tag Lookup + buildTagSpotlightHtml (CSP safe & XSS escaped)
    const tagTest = vm.runInContext(`
      (() => {
        const rows = [
          { 'Material Code': 'SKU-1', 'Material Name': 'Baut <img src=x onerror=alert(1)>', Batch: 'B1', Lokasi: 'RAK-A', stokSistem: 10, stokFisik: 10, tagNo: 'TAG-001, TAG-002' },
          { 'Material Code': 'SKU-2', 'Material Name': 'Mur M10', Batch: 'B2', Lokasi: 'RAK-A', stokSistem: 5, stokFisik: 5, tagNo: 'TAG-010' },
          { 'Material Code': 'SKU-3', 'Material Name': 'Ring', Batch: '', Lokasi: 'RAK-B', stokSistem: 8, stokFisik: '', tagNo: '' }
        ];
        const prog = computeRakProgress(rows);
        const tagHits = findRowsByTagQuery(rows, 'TAG-001');
        const allTagged = findRowsByTagQuery(rows, '', true);
        const audit = buildStoAuditData(rows, { status: 'final', blindCount: false });
        const spotlight = buildTagSpotlightHtml(audit.items, 'TAG-001', { showSessionBtn: true });
        return { prog, tagHitsCount: tagHits.length, firstHitCode: tagHits[0] && tagHits[0].r['Material Code'], allTaggedCount: allTagged.length, spotlight };
      })()
    `, ctx);

    assert.strictEqual(tagTest.prog.totalRacks, 2);
    assert.strictEqual(tagTest.prog.doneRacks, 1);
    assert.strictEqual(tagTest.prog.racks[0].done, true);
    assert.strictEqual(tagTest.prog.racks[1].done, false);
    assert.strictEqual(tagTest.tagHitsCount, 1);
    assert.strictEqual(tagTest.firstHitCode, 'SKU-1');
    assert.strictEqual(tagTest.allTaggedCount, 2);
    assert.ok(tagTest.spotlight.includes('TAG-001'));
    assert.ok(!tagTest.spotlight.includes('<img src=x'), 'Unescaped HTML tag in spotlight');
    assert.ok(!/\son[a-z]+\s*=/i.test(tagTest.spotlight.replace(/&lt;[^&]+&gt;/g, '')), 'Unexpected inline event handler in spotlight');
  });

  // ====== TEST 22: BLIND COUNT MASKING (FRONTEND + BACKEND) & DRAFT OWNERSHIP ======
  await test('Blind Count live masking & Code.gs draft ownership enforcement protect blind & private sessions', () => {
    const { ctx } = createAppSandbox();

    // Frontend blind masking: operator viewing draft/shared session with blindCount:true sees masked audit
    const feMask = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'budi', role: 'operator' };
        const opLive = isBlindLiveSession('shared', { blindCount: true });
        const opFinal = isBlindLiveSession('final', { blindCount: true });
        const rows = [{ 'Material Code': 'M1', 'Material Name': 'Item 1', Lokasi: 'R1', stokSistem: 50, stokFisik: 45 }];
        const maskedAudit = buildStoAuditData(rows, { status: 'shared', blindMask: opLive });
        appState.auth.role = 'admin';
        const adminLive = isBlindLiveSession('shared', { blindCount: true });
        return { opLive, opFinal, adminLive, maskedIra: maskedAudit.summary.ira, maskedSis: maskedAudit.totalSistem, maskedNet: maskedAudit.netSelisih, firstMasked: maskedAudit.items[0].blindMasked, firstStatus: maskedAudit.items[0].statusLabel };
      })()
    `, ctx);
    assert.strictEqual(feMask.opLive, true);
    assert.strictEqual(feMask.opFinal, false);
    assert.strictEqual(feMask.adminLive, false);
    assert.strictEqual(feMask.maskedIra, null);
    assert.strictEqual(feMask.maskedSis, null);
    assert.strictEqual(feMask.maskedNet, null);
    assert.strictEqual(feMask.firstMasked, true);
    assert.ok(feMask.firstStatus.includes('Blind'));

    // Backend Code.gs: maskBlindStats, handleLoadSession, handleListGroupSessions, handleListActiveSessions & draft ownership
    function makeMockSs(initial) {
      const sheets = new Map();
      function mk(name, rows) {
        const data = rows.map(r => r.slice());
        return {
          getName: () => name,
          getLastRow: () => data.length,
          getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
          getMaxRows: () => Math.max(50, data.length),
          getMaxColumns: () => Math.max(20, data.reduce((m, r) => Math.max(m, r.length), 0)),
          appendRow: (row) => data.push(row.slice()),
          getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }),
          getRange: (r1, c1, nr = 1, nc = 1) => ({
            getValues: () => {
              const out = [];
              for (let r = 0; r < nr; r++) {
                const row = data[r1 - 1 + r] || [];
                const sl = [];
                for (let c = 0; c < nc; c++) sl.push(row[c1 - 1 + c] !== undefined ? row[c1 - 1 + c] : '');
                out.push(sl);
              }
              return out;
            }
          })
        };
      }
      Object.entries(initial).forEach(([k, v]) => sheets.set(k, mk(k, v)));
      return {
        getSpreadsheetTimeZone: () => 'Asia/Jakarta',
        getSheets: () => [...sheets.values()],
        getSheetByName: (n) => sheets.get(n) || null,
        insertSheet: (n) => { const s = mk(n, []); sheets.set(n, s); return s; },
        deleteSheet: (sh) => { if (sh && typeof sh.getName === 'function') sheets.delete(sh.getName()); }
      };
    }

    const blindRows = JSON.stringify([
      { 'Material Code': 'K1', 'Material Name': 'Kabel', Lokasi: 'R1', stokSistem: 20, stokFisik: 15, countedBy: 'andi' },
      { 'Material Code': 'K2', 'Material Name': 'Pipa', Lokasi: 'R2', stokSistem: 10, stokFisik: '' }
    ]);
    const ssBlind = makeMockSs({
      _Config: [['key', 'value'], ['blindCount', 'true'], ['tolerancePercent', '2']],
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['DR-ANDI', 'Gudang_B', 'draft', JSON.stringify({ blindCount: true }), blindRows, 'andi', 'Gudang_B', '', 'full', 'yes', '2026-12-05T10:00:00Z'],
        ['FIN-ANDI', 'Gudang_B', 'final', JSON.stringify({ blindCount: true }), blindRows, 'andi', 'Gudang_B', '', 'full', 'yes', '2026-12-04T10:00:00Z']
      ]
    });
    const gasCtx = vm.createContext({
      console, Date, Math, Number, String, Boolean, Array, Object, JSON, RegExp, Error, isFinite, isNaN,
      Utilities: { getUuid: () => 'u1', formatDate: (d) => new Date(d).toISOString().slice(0, 10) },
      SpreadsheetApp: { getActiveSpreadsheet: () => ssBlind, WrapStrategy: { CLIP: 'CLIP' }, BorderStyle: { SOLID: 'SOLID' } },
      CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) }
    });
    vm.runInContext(readRel('Code.gs'), gasCtx, { filename: 'Code.gs' });

    // Other operator cannot load Andi's private draft
    const denyDraft = gasCtx.handleLoadSession({ sessionId: 'DR-ANDI' }, { username: 'budi', role: 'operator' });
    assert.strictEqual(denyDraft.ok, false);
    assert.strictEqual(denyDraft.code, 'FORBIDDEN');

    // Owner (andi) loading blind live draft receives masked stats (counted=1, pending=1, ira=null, blindMasked=true)
    const ownerDraft = gasCtx.handleLoadSession({ sessionId: 'DR-ANDI' }, { username: 'andi', role: 'operator' });
    assert.strictEqual(ownerDraft.ok, true);
    assert.strictEqual(ownerDraft.stats.blindMasked, true);
    assert.strictEqual(ownerDraft.stats.ira, null);
    assert.strictEqual(ownerDraft.stats.counted, 1);
    assert.strictEqual(ownerDraft.stats.pending, 1);

    // Admin sees unmasked stats even on draft, and final session is unmasked for operators too
    const adminDraft = gasCtx.handleLoadSession({ sessionId: 'DR-ANDI' }, { username: 'admin', role: 'admin' });
    assert.strictEqual(adminDraft.stats.blindMasked, undefined);
    assert.strictEqual(adminDraft.stats.ira, 0);

    const opFinal = gasCtx.handleLoadSession({ sessionId: 'FIN-ANDI' }, { username: 'budi', role: 'operator' });
    assert.strictEqual(opFinal.ok, true);
    assert.strictEqual(opFinal.stats.blindMasked, undefined);

    // List endpoints filter out private drafts of other operators & mask blind drafts
    const activeForBudi = gasCtx.handleListActiveSessions({ sheetName: 'Gudang_B' }, { username: 'budi', role: 'operator' });
    assert.strictEqual(activeForBudi.sessions.some(s => s.sessionId === 'DR-ANDI'), false);
    const activeForAndi = gasCtx.handleListActiveSessions({ sheetName: 'Gudang_B' }, { username: 'andi', role: 'operator' });
    assert.strictEqual(activeForAndi.sessions[0].stats.blindMasked, true);
    const trendForAndi = gasCtx.handleGetTrend({ groupId: 'Gudang_B' }, { username: 'andi', role: 'operator' });
    assert.strictEqual(trendForAndi.trend.length, 1);
    assert.strictEqual(trendForAndi.trend[0].date, '2026-12-04');
    assert.strictEqual(trendForAndi.trend[0].short, 1);
  });

  // ====== REGRESSION TESTS Reg-01..Reg-09 (PHASE 1-3 FIXES) ======
  function createGasHarness(initialSheets = {}) {
    const sheets = new Map();
    function makeSheet(name, rows = []) {
      const data = rows.map(r => r.slice());
      const obj = {
        getName: () => name,
        getLastRow: () => data.length,
        getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
        getMaxRows: () => Math.max(100, data.length),
        getMaxColumns: () => Math.max(64, data.reduce((m, r) => Math.max(m, r.length), 0)),
        appendRow: (row) => { data.push(row.slice()); },
        deleteRow: (rowNum) => { if (rowNum >= 1 && rowNum <= data.length) data.splice(rowNum - 1, 1); },
        setColumnWidth: () => {},
        setFrozenRows: () => {},
        setFrozenColumns: () => {},
        insertColumnsAfter: () => {},
        autoResizeColumn: () => {},
        getColumnWidth: () => 120,
        setTabColor: () => {},
        getFilter: () => null,
        getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }),
        getRange: (r1, c1, nr = 1, nc = 1) => {
          const rng = {
            getValue: () => {
              const row = data[r1 - 1] || [];
              return row[c1 - 1] !== undefined ? row[c1 - 1] : '';
            },
            getValues: () => {
              const out = [];
              for (let r = 0; r < nr; r++) {
                const row = data[r1 - 1 + r] || [];
                const sl = [];
                for (let c = 0; c < nc; c++) sl.push(row[c1 - 1 + c] !== undefined ? row[c1 - 1 + c] : '');
                out.push(sl);
              }
              return out;
            },
            setValues: (vals) => {
              for (let r = 0; r < vals.length; r++) {
                const ri = r1 - 1 + r;
                while (data.length <= ri) data.push([]);
                for (let c = 0; c < vals[r].length; c++) data[ri][c1 - 1 + c] = vals[r][c];
              }
              return rng;
            },
            setValue: (v) => {
              const ri = r1 - 1;
              while (data.length <= ri) data.push([]);
              data[ri][c1 - 1] = v;
              return rng;
            },
            clearContent: () => {
              for (let r = 0; r < nr; r++) {
                const ri = r1 - 1 + r;
                if (data[ri]) for (let c = 0; c < nc; c++) data[ri][c1 - 1 + c] = '';
              }
              return rng;
            },
            clearFormat: () => rng,
            createFilter: () => ({ remove: () => {} }),
            setNumberFormat: () => rng,
            setBackground: () => rng,
            setBackgrounds: () => rng,
            setFontColor: () => rng,
            setFontColors: () => rng,
            setFontWeight: () => rng,
            setFontWeights: () => rng,
            setHorizontalAlignment: () => rng,
            setVerticalAlignment: () => rng,
            setWrap: () => rng,
            setWrapStrategy: () => rng,
            setBorder: () => rng
          };
          return rng;
        }
      };
      return obj;
    }
    Object.entries(initialSheets).forEach(([k, v]) => sheets.set(k, makeSheet(k, v)));
    const ss = {
      getSpreadsheetTimeZone: () => 'Asia/Jakarta',
      getSheets: () => [...sheets.values()],
      getSheetByName: (n) => sheets.get(n) || null,
      insertSheet: (n) => { const s = makeSheet(n, []); sheets.set(n, s); return s; },
      deleteSheet: (sh) => { if (sh && typeof sh.getName === 'function') sheets.delete(sh.getName()); },
      setActiveSheet: () => {},
      moveActiveSheet: () => {}
    };
    const cacheStore = new Map();
    const propsStore = new Map();
    let uuidSeq = 0;
    const gasCtx = vm.createContext({
      console, Date, Math, Number, String, Boolean, Array, Object, JSON, RegExp, Error, isFinite, isNaN,
      Logger: { log: () => {} },
      ContentService: {
        MimeType: { JSON: 'JSON' },
        createTextOutput: (txt) => ({ _txt: txt, setMimeType() { return this; }, getContent() { return this._txt; } })
      },
      Utilities: {
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        getUuid: () => 'r-' + (++uuidSeq) + '-' + crypto.randomBytes(4).toString('hex'),
        formatDate: (d) => new Date(d).toISOString().slice(0, 10),
        computeDigest: (_alg, str) => [...crypto.createHash('sha256').update(String(str)).digest()].map(b => (b > 127 ? b - 256 : b))
      },
      LockService: { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) },
      SpreadsheetApp: { getActiveSpreadsheet: () => ss, WrapStrategy: { CLIP: 'CLIP' }, BorderStyle: { SOLID: 'SOLID' } },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
          getAll: (arr) => { const r = {}; (arr || []).forEach(k => { if (cacheStore.has(k)) r[k] = cacheStore.get(k); }); return r; },
          put: (k, v) => cacheStore.set(k, String(v)),
          putAll: (obj) => Object.keys(obj || {}).forEach(k => cacheStore.set(k, String(obj[k]))),
          remove: (k) => cacheStore.delete(k),
          removeAll: (arr) => (arr || []).forEach(k => cacheStore.delete(k))
        })
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
          setProperty: (k, v) => propsStore.set(k, String(v))
        })
      }
    });
    vm.runInContext(readRel('Code.gs'), gasCtx, { filename: 'Code.gs' });
    return { gasCtx, ss, cacheStore };
  }

  await test('Reg-01 (AUD-S2-001): handleLoadSession strips system stock for operator blind draft & handleSaveSession restores server stokSistem', () => {
    const blindRows = JSON.stringify([
      { 'Material Code': 'BL-1', 'Material Name': 'Bearing', Lokasi: 'R1', stokSistem: 42, 'Stok Inventory': 42, stokMaster: 40, stokProyeksi: 42, mutNet: 2, mutSummary: '+2 IN', stokFisik: 38, selisih: -4, variancePercent: -9.5, needRecount: true, countedBy: 'andi' }
    ]);
    const { gasCtx } = createGasHarness({
      _Config: [['key', 'value'], ['blindCount', 'true'], ['tolerancePercent', '2']],
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['BLIND-DR-1', 'Gudang_A', 'draft', JSON.stringify({ blindCount: true }), blindRows, 'andi', 'Gudang_A', '', 'full', 'yes', '2026-12-05T10:00:00Z']
      ]
    });

    const opLoad = gasCtx.handleLoadSession({ sessionId: 'BLIND-DR-1' }, { username: 'andi', role: 'operator' });
    assert.strictEqual(opLoad.ok, true);
    const opRow = opLoad.rows[0];
    assert.strictEqual(opRow.stokSistem, undefined);
    assert.strictEqual(opRow['Stok Inventory'], undefined);
    assert.strictEqual(opRow.stokMaster, undefined);
    assert.strictEqual(opRow.stokProyeksi, undefined);
    assert.strictEqual(opRow.selisih, undefined);
    assert.strictEqual(opRow.variancePercent, undefined);
    assert.strictEqual(opRow.needRecount, undefined);
    assert.strictEqual(opRow.mutNet, undefined);
    assert.strictEqual(opRow.stokFisik, 38);

    // Operator saves updated physical count (with client-side stokSistem zeroed/stripped) -> server restores stokSistem=42
    const opSave = gasCtx.handleSaveSession({
      sessionId: 'BLIND-DR-1',
      sheetName: 'Gudang_A',
      groupId: 'Gudang_A',
      status: 'final',
      docConfig: { blindCount: true },
      dataJson: JSON.stringify([{ 'Material Code': 'BL-1', 'Material Name': 'Bearing', Lokasi: 'R1', stokSistem: 0, stokFisik: 40 }])
    }, { username: 'andi', role: 'operator' });
    assert.strictEqual(opSave.ok, true);

    const afterAdmin = gasCtx.handleLoadSession({ sessionId: 'BLIND-DR-1' }, { username: 'admin', role: 'admin' });
    assert.strictEqual(afterAdmin.rows[0].stokSistem, 42);
    assert.strictEqual(afterAdmin.rows[0].stokFisik, 40);
  });

  await test('Reg-02 (AUD-S2-002): Staged atomic replace preserves live master & open period on chunk failure and swaps cleanly on finalizeReplace', async () => {
    const { gasCtx, ss } = createGasHarness({
      _Periods: [['periodId', 'sheetName', 'status', 'openedAt', 'openedBy', 'closedAt', 'closedBy', 'closeReason'], ['PRD-OLD', 'Gudang_A', 'OPEN', '2026-12-01T00:00:00Z', 'admin', '', '', '']],
      _Mutasi: [['mutId', 'periodId', 'sheetName', 'type', 'code', 'name', 'spek', 'unit', 'kategori', 'batch', 'fromLokasi', 'toLokasi', 'qty', 'refNo', 'reason', 'note', 'status', 'createdAt', 'createdBy', 'effectiveAt', 'voidedAt', 'voidedBy', 'voidReason']],
      Gudang_A: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'],
        ['OLD-1', 'Old Item', '', '', '', '', 'R1', 99, 'Pcs', '']
      ]
    });

    let callIdx = 0;
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'upsertMaster') {
        callIdx++;
        // Fail persistently on 2nd chunk (all 3 retry attempts)
        if (body.chunkIndex === 1) {
          return { ok: true, status: 200, json: async () => ({ ok: false, error: 'Simulated mid-chunk failure' }) };
        }
        const res = gasCtx.handleUpsertMaster(body, { username: 'admin', role: 'admin' });
        return { ok: true, status: 200, json: async () => res };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const { ctx } = createAppSandbox({ fetch: mockFetch, uploadMode: 'replace' });
    ctx.confirmDialog = async () => 'ok';
    await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
        appState.currentAccount = { id: 'a1', name: 'Gudang A', sheetName: 'Gudang_A' };
        appState.excelData = Array.from({ length: 800 }, (_, i) => ({
          'Material Code': 'NEW-' + i, 'Material Name': 'New Item ' + i, Lokasi: 'R1', 'Stok Inventory': 5, Unit: 'Pcs'
        }));
      })()
    `, ctx);
    await ctx.confirmAndUploadExcel();

    // Production master & open period MUST remain completely intact after chunk-2 abort!
    const liveRows = ss.getSheetByName('Gudang_A').getDataRange().getValues();
    assert.strictEqual(liveRows.length, 2);
    assert.strictEqual(liveRows[1][0], 'OLD-1');
    assert.strictEqual(ss.getSheetByName('_Periods').getDataRange().getValues()[1][0], 'PRD-OLD');
    assert.strictEqual(ss.getSheetByName('_Periods').getDataRange().getValues()[1][2], 'OPEN');

    // Now test full 2-chunk staged replace completion -> swaps atomically and deletes _Stage_* sheet
    const s1 = gasCtx.handleUpsertMaster({
      sheetName: 'Gudang_A', mode: 'replace', uploadId: 'upl-ok', chunkIndex: 0, totalChunks: 2, finalizeReplace: false,
      rows: [{ 'Material Code': 'STG-1', 'Material Name': 'Staged 1', Lokasi: 'R1', 'Stok Inventory': 10, Unit: 'Pcs' }]
    }, { username: 'admin', role: 'admin' });
    assert.strictEqual(s1.ok, true);
    assert.strictEqual(s1.staged, true);
    assert.ok(ss.getSheetByName('_Stage_upl-ok'));
    assert.strictEqual(ss.getSheetByName('Gudang_A').getDataRange().getValues()[1][0], 'OLD-1');

    const s2 = gasCtx.handleUpsertMaster({
      sheetName: 'Gudang_A', mode: 'upsert', uploadId: 'upl-ok', chunkIndex: 1, totalChunks: 2, finalizeReplace: true,
      rows: [{ 'Material Code': 'STG-2', 'Material Name': 'Staged 2', Lokasi: 'R2', 'Stok Inventory': 20, Unit: 'Pcs' }]
    }, { username: 'admin', role: 'admin' });
    assert.strictEqual(s2.ok, true);
    assert.strictEqual(ss.getSheetByName('_Stage_upl-ok'), null);
    const swapped = ss.getSheetByName('Gudang_A').getDataRange().getValues();
    assert.strictEqual(swapped.length, 3);
    assert.strictEqual(swapped[1][0], 'STG-1');
    assert.strictEqual(swapped[2][0], 'STG-2');
    assert.ok(s2.periodRotated && s2.periodRotated.newPeriod);
  });

  await test('Reg-03 (AUD-S2-005): Rejected offline mutations quarantine into mutasiRejected & do not retry', async () => {
    let pushCalls = 0;
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'pushMutations') {
        pushCalls++;
        return {
          ok: true,
          json: async () => ({
            ok: true,
            accepted: ['MUT-GOOD'],
            rejected: ['MUT-BAD'],
            rejectReasons: { 'MUT-BAD': 'Alasan wajib diisi' }
          })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const { ctx } = createAppSandbox({ fetch: mockFetch });
    await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
        appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
        await StoLedgerDB.enqueueMutation({ mutId: 'MUT-GOOD', sheetName: 'Gudang_A', createdBy: 'budi', type: 'IN', code: 'A1', qty: 5, toLokasi: 'R1' });
        await StoLedgerDB.enqueueMutation({ mutId: 'MUT-BAD', sheetName: 'Gudang_A', createdBy: 'budi', type: 'OUT', code: 'A1', qty: 99, fromLokasi: 'R1' });
      })()
    `, ctx);

    const fl1 = await ctx.flushPendingMutations('Gudang_A');
    assert.strictEqual(fl1.synced, 1);
    assert.strictEqual(fl1.rejectedCount, 1);
    assert.strictEqual(fl1.pendingLeft, 0);

    const rejectedList = await vm.runInContext(`StoLedgerDB.getRejectedMutations('Gudang_A')`, ctx);
    assert.strictEqual(rejectedList.length, 1);
    assert.strictEqual(rejectedList[0].mutId, 'MUT-BAD');
    assert.strictEqual(rejectedList[0].rejectedReason, 'Alasan wajib diisi');

    // Second flush makes zero server calls because MUT-BAD was quarantined out of mutasiQueue
    const fl2 = await ctx.flushPendingMutations('Gudang_A');
    assert.strictEqual(fl2.synced, 0);
    assert.strictEqual(pushCalls, 1);

    await vm.runInContext(`StoLedgerDB.dismissRejectedMutation('MUT-BAD')`, ctx);
    const afterDismiss = await vm.runInContext(`StoLedgerDB.getRejectedMutations('Gudang_A')`, ctx);
    assert.strictEqual(afterDismiss.length, 0);
  });

  await test('Reg-04 (Decision Z.3): Negative projected stock on OUT/REJECT requires mandatory reason on frontend & Code.gs', async () => {
    const { gasCtx } = createGasHarness({
      _Periods: [['periodId', 'sheetName', 'status', 'openedAt', 'openedBy', 'closedAt', 'closedBy', 'closeReason'], ['PRD-1', 'Gudang_A', 'OPEN', '2026-12-01T00:00:00Z', 'admin', '', '', '']],
      _Mutasi: [['mutId', 'periodId', 'sheetName', 'type', 'code', 'name', 'spek', 'unit', 'kategori', 'batch', 'fromLokasi', 'toLokasi', 'qty', 'refNo', 'reason', 'note', 'status', 'createdAt', 'createdBy', 'effectiveAt', 'voidedAt', 'voidedBy', 'voidReason']],
      Gudang_A: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'],
        ['M-10', 'Bolt', '', '', '', 'B1', 'RAK-1', 5, 'Pcs', '']
      ]
    });

    // Backend rejects negative OUT without reason
    const rejNoReason = gasCtx.handlePushMutations({
      sheetName: 'Gudang_A',
      entries: [{ mutId: 'MUT-NEG-01', type: 'OUT', code: 'M-10', batch: 'B1', fromLokasi: 'RAK-1', qty: 8, reason: '' }]
    }, { username: 'budi', role: 'operator' });
    assert.strictEqual(rejNoReason.ok, true);
    assert.deepStrictEqual(Array.from(rejNoReason.rejected), ['MUT-NEG-01']);

    // Backend accepts negative OUT when reason is provided
    const accWithReason = gasCtx.handlePushMutations({
      sheetName: 'Gudang_A',
      entries: [{ mutId: 'MUT-NEG-02', type: 'OUT', code: 'M-10', batch: 'B1', fromLokasi: 'RAK-1', qty: 8, reason: 'Pemakaian Produksi / Teknisi' }]
    }, { username: 'budi', role: 'operator' });
    assert.strictEqual(accWithReason.ok, true);
    assert.deepStrictEqual(Array.from(accWithReason.accepted), ['MUT-NEG-02']);

    // Frontend blocks negative OUT when _mutState.reason is empty, allows when set
    const { ctx } = createAppSandbox();
    await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
        appState.currentAccount = { id: 'a1', name: 'Gudang A', sheetName: 'Gudang_A' };
        _mutState.sheetName = 'Gudang_A';
        _mutState.masterRows = [{ 'Material Code': 'M-10', 'Material Name': 'Bolt', Batch: 'B1', Lokasi: 'RAK-1', 'Stok Inventory': 5, Unit: 'Pcs' }];
        _mutState.mutations = [];
        _mutState.activePeriod = { periodId: 'PRD-1' };
        rebuildMutProjection();
        _mutState.formType = 'OUT';
        _mutState.code = 'M-10';
        _mutState.name = 'Bolt';
        _mutState.batch = 'B1';
        _mutState.fromLokasi = 'RAK-1';
        _mutState.qty = '8';
        _mutState.reason = '';
        await submitMutasiForm();
      })()
    `, ctx);
    const qEmpty = await vm.runInContext(`StoLedgerDB.getPendingQueue('Gudang_A')`, ctx);
    assert.strictEqual(qEmpty.length, 0);
    assert.strictEqual(vm.runInContext(`_mutState.showExtra`, ctx), true);

    await vm.runInContext(`
      (async () => {
        _mutState.reason = 'Pemakaian Produksi / Teknisi';
        await submitMutasiForm();
      })()
    `, ctx);
    const qOk = await vm.runInContext(`StoLedgerDB.getPendingQueue('Gudang_A')`, ctx);
    assert.strictEqual(qOk.length, 1);
  });

  await test('Reg-05 (Decision Z.4 & AUD-S2-006): Admin-only sharedFinish, _Config.enforceRequireTag lock, and iterated v2 password hashing', () => {
    const { gasCtx } = createGasHarness({
      _Config: [['key', 'value'], ['enforceRequireTag', '1']],
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt']],
      Gudang_A: [['Material Code', 'Material Name', 'Lokasi', 'Stok Inventory', 'Unit'], ['X1', 'Item X', 'R1', 5, 'Pcs']]
    });

    // 1. Password min length 8 & v2 hash format
    const shortRes = gasCtx.handleAdminAddUser({ newUsername: 'op1', newPassword: '1234567', newRole: 'operator' }, { username: 'admin', role: 'admin' });
    assert.strictEqual(shortRes.ok, false);
    const goodRes = gasCtx.handleAdminAddUser({ newUsername: 'op1', newPassword: 'Password#8', newRole: 'operator' }, { username: 'admin', role: 'admin' });
    assert.strictEqual(goodRes.ok, true);
    const usersData = gasCtx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('_Users').getDataRange().getValues();
    assert.ok(String(usersData[1][1]).startsWith('v2$1000$'));

    // 2. sharedStart locks requireTag:true when _Config.enforceRequireTag is active
    const sh = gasCtx.handleSharedStart({ sheetName: 'Gudang_A', requireTag: false }, { username: 'op1', role: 'operator' });
    assert.strictEqual(sh.ok, true);
    assert.strictEqual(sh.docConfig.requireTag, true);

    // 3. Creator operator CANNOT call sharedFinish (Admin-only via ADMIN_ONLY_ACTIONS & handleSharedFinish)
    assert.strictEqual(vm.runInContext("ADMIN_ONLY_ACTIONS.includes('sharedFinish')", gasCtx), true);
    const opFinish = gasCtx.handleSharedFinish({ sessionId: sh.sessionId, seq: 0 }, { username: 'op1', role: 'operator' });
    assert.strictEqual(opFinish.ok, false);
    assert.strictEqual(opFinish.code, 'FORBIDDEN');
    const admFinish = gasCtx.handleSharedFinish({ sessionId: sh.sessionId, seq: 0 }, { username: 'admin', role: 'admin' });
    assert.strictEqual(admFinish.ok, true);
    assert.strictEqual(admFinish.readableSynced, true);

    // 4. Frontend sharedFinish guard & #sampling-require-tag lock
    const { ctx, ensureEl } = createAppSandbox();
    vm.runInContext(`
      appState.auth = { token: 't', username: 'op1', role: 'operator' };
      appState.config.enforceRequireTag = true;
      appState.currentAccount = { id: 'a1', name: 'Gudang A', sheetName: 'Gudang_A' };
      SH = { sid: shid = 'SH-1', creator: 'op1', status: 'shared', master: [], entries: new Map(), queue: new Map(), parts: [] };
      shUpdateFinishBtn();
    `, ctx);
    assert.strictEqual(ensureEl('smp-finish-btn').disabled, true);
    vm.runInContext(`SH = null; enterSamplingPage();`, ctx);
    assert.strictEqual(ensureEl('sampling-require-tag').checked, true);
    assert.strictEqual(ensureEl('sampling-require-tag').disabled, true);
  });

  await test('Reg-06 (AUD-S2-004): listGroupSessions normalizes groupId ("Gudang:A" -> "Gudang_A") and uses shsum cache without shBuildAuthoritativeRows', () => {
    const rowsJson = JSON.stringify([{ 'Material Code': 'G1', 'Material Name': 'Item G1', Lokasi: 'R1', stokSistem: 10, stokFisik: 10 }]);
    const { gasCtx } = createGasHarness({
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['SH-SUM-1', 'Gudang_A', 'shared', JSON.stringify({ blindCount: false, hasBaseline: true }), rowsJson, 'op1', 'Gudang_A', '', 'shared', 'yes', '2026-12-06T10:00:00Z']
      ],
      _Counts: [
        ['eid', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'isNew', 'deleted', 'operator', 'updatedAt', 'tagNo'],
        ['e1', 'SH-SUM-1', 1, 'G1', 'Item G1', '', 'Pcs', '', '', 'R1', 10, '', 'no', 'no', 'op1', '2026-12-06T10:01:00Z', 'T-1']
      ]
    });

    const first = gasCtx.handleListGroupSessions({ groupId: 'Gudang:A', summaryOnly: true }, { username: 'admin', role: 'admin' });
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.sessions.length, 1);
    assert.strictEqual(first.sessions[0].stats.counted, 1);

    // Stub shBuildAuthoritativeRows to verify second cached call bypasses expensive rebuild
    gasCtx.shBuildAuthoritativeRows = () => { throw new Error('Should not call shBuildAuthoritativeRows on cached summaryOnly call'); };
    const second = gasCtx.handleListGroupSessions({ groupId: 'Gudang_A', summaryOnly: true }, { username: 'admin', role: 'admin' });
    assert.strictEqual(second.ok, true);
    assert.strictEqual(second.sessions[0].stats.counted, 1);
  });

  await test('Reg-07 (AUD-S2-007 & AUD-S2-011): Locale-aware decimal parser handles "1,5"/"1.250,5" & sanitizeCell handles leading whitespace', () => {
    const { ctx } = createAppSandbox();
    const normalized = vm.runInContext(`
      buildNormalizedMasterRows([
        { 'Material Code': 'D1', 'Material Name': 'Kawat', 'Lokasi': 'R1', 'Unit': 'Kg', 'Stok Inventory': '1,5' },
        { 'Material Code': 'D2', 'Material Name': 'Pelat', 'Lokasi': 'R1', 'Unit': 'Kg', 'Stok Inventory': '1.250,5' },
        { 'Material Code': 'D3', 'Material Name': 'Baut', 'Lokasi': 'R1', 'Unit': 'Pcs', 'Stok Inventory': '1,250' },
        { 'Material Code': 'D4', 'Material Name': 'Mur', 'Lokasi': 'R1', 'Unit': 'Pcs', 'Stok Inventory': '1.250.500' }
      ], {
        'Material Code': 'Material Code', 'Material Name': 'Material Name', 'Lokasi': 'Lokasi', 'Unit': 'Unit', 'Stok Inventory': 'Stok Inventory'
      })
    `, ctx);
    assert.deepStrictEqual(Array.from(normalized.rows, r => r['Stok Inventory']), [1.5, 1250.5, 1250, 1250500]);

    const { gasCtx } = createGasHarness();
    assert.strictEqual(gasCtx.sanitizeCell(' =1+1'), "' =1+1");
    assert.strictEqual(gasCtx.sanitizeCell('\t=CMD'), "'\t=CMD");
    assert.strictEqual(gasCtx.sanitizeCell(' -SUM(A1)'), "' -SUM(A1)");
    assert.strictEqual(gasCtx.sanitizeCell('Normal text'), 'Normal text');
  });

  await test('Reg-08 (AUD-S2-008 & AUD-S2-009): sendSessionQueued keeps multi-session payloads independent & doLogout clears StoLedgerDB caches while keeping pending queues', async () => {
    const sentPayloads = [];
    let releaseFirst;
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'saveSession' && body.sessionId) {
        sentPayloads.push({ sessionId: body.sessionId, status: body.status });
        if (sentPayloads.length === 1) {
          await new Promise(r => { releaseFirst = r; });
        }
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const { ctx } = createAppSandbox({ fetch: mockFetch });
    vm.runInContext(`
      appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
    `, ctx);

    const pA = ctx.sendSessionQueued({ action: 'saveSession', sessionId: 'S-A', status: 'final', dataJson: '[]' });
    const pB = ctx.sendSessionQueued({ action: 'saveSession', sessionId: 'S-B', status: 'draft', dataJson: '[]' });
    while (!releaseFirst) await new Promise(r => setTimeout(r, 5));
    releaseFirst();
    await Promise.all([pA, pB]);
    assert.deepStrictEqual(sentPayloads, [
      { sessionId: 'S-A', status: 'final' },
      { sessionId: 'S-B', status: 'draft' }
    ]);

    // Logout clears cached mutations/periods across shifts while preserving operator's offline pending queue
    await vm.runInContext(`
      (async () => {
        await StoLedgerDB.putCache('Gudang_A', { periodId: 'P1', mutVer: '1', mutations: [{ mutId: 'C1' }] });
        await StoLedgerDB.putPeriods('Gudang_A', { activePeriod: { periodId: 'P1' }, periods: [{ periodId: 'P1' }] });
        await StoLedgerDB.enqueueMutation({ mutId: 'Q-KEEP', sheetName: 'Gudang_A', createdBy: 'budi', type: 'IN', code: 'A1', qty: 3, toLokasi: 'R1' });
        navigator.onLine = false;
      })()
    `, ctx);
    ctx.confirmDialog = async () => 'ok';
    await ctx.doLogout();
    const cacheAfter = await vm.runInContext(`StoLedgerDB.getCache('Gudang_A')`, ctx);
    const periodsAfter = await vm.runInContext(`StoLedgerDB.getPeriods('Gudang_A')`, ctx);
    const queueAfter = await vm.runInContext(`StoLedgerDB.getPendingQueue('Gudang_A')`, ctx);
    assert.strictEqual(cacheAfter, null);
    assert.strictEqual(periodsAfter, null);
    assert.strictEqual(queueAfter.length, 1);
    assert.strictEqual(queueAfter[0].mutId, 'Q-KEEP');
  });

  await test('Reg-09 (AUD-S2-010 & Void Guard): HTTP 500/HTML server error sets offline:false serverError:true & handleVoidMutation blocks active STO conflict', async () => {
    const htmlFetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'text/html; charset=utf-8' },
      json: async () => ({})
    });
    const { ctx } = createAppSandbox({ fetch: htmlFetch });
    vm.runInContext(`
      appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
    `, ctx);
    const htmlErrRes = await ctx.callApi('getMaster', { sheetName: 'Gudang_A' });
    assert.strictEqual(htmlErrRes.ok, false);
    assert.strictEqual(htmlErrRes.offline, false);
    assert.strictEqual(htmlErrRes.serverError, true);

    const { gasCtx } = createGasHarness({
      _Periods: [['periodId', 'sheetName', 'status', 'openedAt', 'openedBy', 'closedAt', 'closedBy', 'closeReason'], ['PRD-1', 'Gudang_A', 'OPEN', '2026-12-01T00:00:00Z', 'admin', '', '', '']],
      _Mutasi: [
        ['mutId', 'periodId', 'sheetName', 'type', 'code', 'name', 'spek', 'unit', 'kategori', 'batch', 'fromLokasi', 'toLokasi', 'qty', 'refNo', 'reason', 'note', 'status', 'createdAt', 'createdBy', 'effectiveAt', 'voidedAt', 'voidedBy', 'voidReason'],
        ['MUT-LIVE-1', 'PRD-1', 'Gudang_A', 'IN', 'X1', 'Item', '', 'Pcs', '', '', '', 'R1', 5, '', '', '', 'ACTIVE', '2026-12-01T08:00:00Z', 'budi', '2026-12-01T08:00:00Z', '', '', '']
      ],
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['SH-OPEN-1', 'Gudang_A', 'shared', JSON.stringify({ periodId: 'PRD-1' }), '[]', 'budi', 'Gudang_A', '', 'shared', 'yes', '2026-12-01T09:00:00Z']
      ]
    });
    const voidBlocked = gasCtx.handleVoidMutation({ mutId: 'MUT-LIVE-1', voidReason: 'batal' }, { username: 'budi', role: 'operator' });
    assert.strictEqual(voidBlocked.ok, false);
    assert.strictEqual(voidBlocked.code, 'ACTIVE_STO_EXISTS');
  });

  await test('Reg-10 (Operational Dashboard Scenarios A-L): 3-level Item->Location->CountRecords hierarchy, live walk strictness, mixed-UOM, shared operators, & scope non-doubling', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    const out = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'budi', role: 'operator' };
        appState.accounts = [{ id: 'a1', name: 'Gudang Ops', sheetName: 'Gudang_Ops' }];
        _dash.warehouseKey = 'Gudang_Ops';

        // Two sessions: older final s_old + newer live shared s_live (must default to latest only!)
        _dash.sessions = [
          { sessionId: 's_live', sheetName: 'Gudang_Ops', status: 'shared', dateKey: '2026-12-10', operator: 'budi', updatedAt: '2026-12-10T10:00:00Z', hasLocalUnsynced: true },
          { sessionId: 's_old', sheetName: 'Gudang_Ops', status: 'final', dateKey: '2026-12-01', operator: 'admin', updatedAt: '2026-12-01T10:00:00Z' }
        ];
        _dash.cache.set('s_old', {
          sessionId: 's_old', sheetName: 'Gudang_Ops', status: 'final', dateKey: '2026-12-01', updatedAt: '2026-12-01T10:00:00Z',
          rows: [
            { 'Material Code': 'ITEM-A', 'Material Name': 'Item Alpha', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 10, stokFisik: 99 }
          ]
        });
        _dash.cache.set('s_live', {
          sessionId: 's_live', sheetName: 'Gudang_Ops', status: 'shared', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z',
          rows: [
            // Scenario A + G: Shared operators[] (del excluded on server/rebuild, active summed)
            {
              'Material Code': 'ITEM-A', 'Material Name': 'Item Alpha', Batch: 'B1', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 10, stokFisik: 15,
              operators: [
                { op: 'budi', qty: 10, ts: '2026-12-10T09:50:00Z', tagNo: 'TAG-1' },
                { op: 'sari', qty: 5, ts: '2026-12-10T09:55:00Z', tagNo: 'TAG-2' },
                { op: 'deluser', qty: 99, del: true }
              ]
            },
            // Scenario D: Live walk sibling untouched bin MUST stay NOT_COUNTED (not 0!)
            { 'Material Code': 'ITEM-A', 'Material Name': 'Item Alpha', Batch: 'B1', Lokasi: 'R2', Unit: 'Pcs', stokSistem: 5, stokFisik: '', walk: true },
            // Scenario B: Explicit COUNTED_ZERO
            { 'Material Code': 'ITEM-Z', 'Material Name': 'Item Zero', Batch: '', Lokasi: 'R3', Unit: 'Pcs', stokSistem: 4, stokFisik: 0, countedBy: 'budi', countedAt: '2026-12-10T09:40:00Z' },
            // Scenario C: Completely uncounted item
            { 'Material Code': 'ITEM-U', 'Material Name': 'Item Uncounted', Batch: '', Lokasi: 'R4', Unit: 'Pcs', stokSistem: 8, stokFisik: '' },
            // Scenario F: rakAdded discovered rack
            { 'Material Code': 'ITEM-A', 'Material Name': 'Item Alpha', Batch: 'B1', Lokasi: 'R9-TEMUAN', Unit: 'Pcs', stokSistem: 0, stokFisik: 3, rakAdded: true, countedBy: 'sari' },
            // Scenario I + J: Multi-batch in same rack + Different UOM on same Material Code + Walk countRecords
            {
              'Material Code': 'ITEM-I', 'Material Name': 'Kabel', Batch: 'LOT-1', Lokasi: 'R5', Unit: 'Meter', stokSistem: 20, stokFisik: 12,
              countRecords: [
                { op: 'budi', qty: 7, ts: '2026-12-10T09:30:00Z', method: 'Walk Mode' },
                { op: 'budi', qty: 5, ts: '2026-12-10T09:32:00Z', method: 'Walk Mode' }
              ]
            },
            { 'Material Code': 'ITEM-I', 'Material Name': 'Kabel', Batch: 'LOT-2', Lokasi: 'R5', Unit: 'Meter', stokSistem: 10, stokFisik: 8, countedBy: 'budi' },
            { 'Material Code': 'ITEM-I', 'Material Name': 'Kabel', Batch: '', Lokasi: 'R6', Unit: 'Roll', stokSistem: 2, stokFisik: 2, countedBy: 'budi' }
          ]
        });

        renderDashboard();
        const opModel = _dash.lastOpModel;
        const findItem = (k, u) => opModel.items.find(x => x.kode === k && x.unit === u);
        const itemA = findItem('ITEM-A', 'Pcs');
        const itemZ = findItem('ITEM-Z', 'Pcs');
        const itemU = findItem('ITEM-U', 'Pcs');
        const itemIMeter = findItem('ITEM-I', 'Meter');
        const itemIRoll = findItem('ITEM-I', 'Roll');

        // Also verify finalized walk sibling inference (isFinal === true)
        const finWalkNorm = dashNormalizeRowCoverage(
          { 'Material Code': 'W1', Lokasi: 'R-OTHER', stokFisik: '', walk: true },
          { hasValue: true, notFoundAtLoc: true, lokasi: 'R-OTHER', lokasiKey: 'r-other', opNames: [] },
          { sessionStatus: 'final', sessionOperator: 'admin', groupCounted: true }
        );

        // Verify collapsed by default, then interactive Level 1 -> Level 2 -> Level 3 expand
        const initExpandedCount = _dash.expandedItems.size;
        const initHasLvl2Dom = document.getElementById('dashboard-root').innerHTML.includes('dash-lvl2-panel');
        dashHandleClick({ dataset: { val: itemA.itemKey } }, 'toggleItem');
        const afterLvl1ClickHasLvl2 = document.getElementById('dashboard-root').innerHTML.includes('dash-lvl2-panel');
        const r1Loc = itemA.locations.find(l => l.lokasi === 'R1');
        dashHandleClick({ dataset: { val: r1Loc.compositeKey } }, 'toggleLoc');
        const afterLvl2ClickHasLvl3 = document.getElementById('dashboard-root').innerHTML.includes('dash-lvl3-rec');

        // Verify explicit multi-session scope adds s_old (99 + 18 = 117)
        dashHandleClick({ dataset: { val: 'multi' } }, 'scopeMode');
        const multiItemA = _dash.lastOpModel.items.find(x => x.kode === 'ITEM-A' && x.unit === 'Pcs');

        return {
          kpis: opModel.kpis,
          hasMixedUnits: opModel.hasMixedUnits,
          unitTotals: opModel.unitTotals,
          itemA: { status: itemA.itemStatus, qty: itemA.totalFisik, countedBins: itemA.countedBins, totalBins: itemA.totalBins, r1Count: r1Loc.countRecords.length, r1Qty: r1Loc.displayQty, r2Status: itemA.locations.find(l => l.lokasi === 'R2').locStatus, r9Added: itemA.locations.find(l => l.lokasi === 'R9-TEMUAN').rakAdded },
          itemZ: { status: itemZ.itemStatus, qty: itemZ.displayQty },
          itemU: { status: itemU.itemStatus, qty: itemU.displayQty },
          itemIMeter: { status: itemIMeter.itemStatus, qty: itemIMeter.displayQty, batchLen: itemIMeter.locations[0].batches.length, recLen: itemIMeter.locations[0].countRecords.length },
          itemIRoll: { status: itemIRoll.itemStatus, qty: itemIRoll.displayQty },
          finWalkStatus: finWalkNorm.rowStatus,
          initExpandedCount,
          initHasLvl2Dom,
          afterLvl1ClickHasLvl2,
          afterLvl2ClickHasLvl3,
          multiItemAQty: multiItemA.totalFisik
        };
      })()
    `, ctx);

    assert.strictEqual(out.itemA.status, 'PARTIALLY_COUNTED');
    assert.strictEqual(out.itemA.qty, 18); // 15 (R1) + 3 (R9), NOT doubled with s_old (99)!
    assert.strictEqual(out.itemA.countedBins, 2);
    assert.strictEqual(out.itemA.totalBins, 3);
    assert.strictEqual(out.itemA.r1Count, 2); // deluser excluded
    assert.strictEqual(out.itemA.r1Qty, 15);
    assert.strictEqual(out.itemA.r2Status, 'NOT_COUNTED'); // live walk sibling stays NOT_COUNTED
    assert.strictEqual(out.itemA.r9Added, true);
    assert.strictEqual(out.itemZ.status, 'COUNTED_ZERO');
    assert.strictEqual(out.itemZ.qty, 0);
    assert.strictEqual(out.itemU.status, 'NOT_COUNTED');
    assert.strictEqual(out.itemU.qty, null);
    assert.strictEqual(out.itemIMeter.qty, 20); // 12 + 8
    assert.strictEqual(out.itemIMeter.batchLen, 2);
    assert.strictEqual(out.itemIMeter.recLen, 3); // 2 countRecords + 1 batch scalar
    assert.strictEqual(out.itemIRoll.qty, 2); // mixed UOM kept separate
    assert.strictEqual(out.hasMixedUnits, true);
    assert.strictEqual(out.finWalkStatus, 'COUNTED_ZERO');
    assert.strictEqual(out.initExpandedCount, 0);
    assert.strictEqual(out.initHasLvl2Dom, false);
    assert.strictEqual(out.afterLvl1ClickHasLvl2, true);
    assert.strictEqual(out.afterLvl2ClickHasLvl3, true);
    assert.strictEqual(out.multiItemAQty, 117);
  });

  await test('Reg-11: dashEnsureMatchingSessionsLoaded fetches live shared sessions & dashReadLocalSessionsForWarehouse merges offline sh_snap + sto_shq', async () => {
    let loadedSid = '';
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'loadSession') {
        loadedSid = body.sessionId;
        return {
          ok: true,
          json: async () => ({
            ok: true,
            status: 'shared',
            updatedAt: '2026-12-10T11:00:00Z',
            docConfig: { blindCount: false, samplingType: 'shared' },
            rows: [{ 'Material Code': 'SH-1', 'Material Name': 'Shared Item', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 5, stokFisik: 7, operators: [{ op: 'sari', qty: 7 }] }]
          })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const { ctx } = createAppSandbox({ fetch: mockFetch });
    vm.runInContext(`
      appState.auth = { token: 't', username: 'budi', role: 'operator' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
      _dash.warehouseKey = 'Gudang_Sh';
      _dash.sessions = [{ sessionId: 'SH-LIVE-9', sheetName: 'Gudang_Sh', status: 'shared', updatedAt: '2026-12-10T11:00:00Z', dateKey: '2026-12-10' }];
    `, ctx);
    await ctx.dashEnsureMatchingSessionsLoaded(10);
    assert.strictEqual(loadedSid, 'SH-LIVE-9');
    const cached = vm.runInContext(`_dash.cache.get('SH-LIVE-9')`, ctx);
    assert.strictEqual(cached.rows.length, 1);
    assert.strictEqual(cached.rows[0].stokFisik, 7);

    // Offline snapshot + pending queue merge
    await vm.runInContext(`
      (async () => {
        lsSet('sto_shq_SH-OFF-1_budi', JSON.stringify([
          { eid: 'e-off-1', code: 'OFF-1', name: 'Offline Barang', unit: 'Pcs', batch: '', lokasi: 'R2', qty: 4, op: 'budi', ts: '2026-12-10T12:00:00Z' }
        ]));
        await StoLocalDB.put({
          sessionId: 'sh_snap_SH-OFF-1_budi',
          isSharedSnapshot: true,
          sid: 'SH-OFF-1',
          creator: 'sari',
          user: 'budi',
          sheetName: 'Gudang_Sh',
          status: 'shared',
          master: [{ 'Material Code': 'OFF-1', 'Material Name': 'Offline Barang', Lokasi: 'R2', Unit: 'Pcs', 'Stok Inventory': 10 }],
          entries: [],
          updatedAt: Date.now(),
          synced: true
        });
      })()
    `, ctx);
    const localMap = await ctx.dashReadLocalSessionsForWarehouse('Gudang_Sh');
    const offSess = localMap.get('SH-OFF-1');
    assert.ok(offSess);
    assert.strictEqual(offSess.synced, false);
    assert.strictEqual(offSess.rows[0].stokFisik, 4);
    assert.strictEqual(offSess.rows[0].operators.length, 1);
  });

  await test('Reg-12 (Scenario M — Blind Count Zero Leakage): Code.gs handleGetMaster, Dashboard DOM, Stock Card, zeroSistem filter, & ERP Reconcile guard', async () => {
    // 1. Backend handleGetMaster strips Stok Inventory for operator during blind lock while preserving hasPositiveStock
    const { gasCtx } = createGasHarness({
      _Config: [['key', 'value'], ['blindCount', '1']],
      Gudang_B: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'],
        ['BL-POS', 'Item Positif', '', '', '', '', 'R1', 42, 'Pcs', ''],
        ['BL-ZERO', 'Item Kosong', '', '', '', '', 'R2', 0, 'Pcs', '']
      ]
    });
    const opMaster = gasCtx.handleGetMaster({ sheetName: 'Gudang_B' }, { username: 'budi', role: 'operator' });
    assert.strictEqual(opMaster.ok, true);
    assert.strictEqual(opMaster.blindMasked, true);
    assert.strictEqual(opMaster.rows[0]['Stok Inventory'], '');
    assert.strictEqual(opMaster.rows[0].stokSistem, undefined);
    assert.strictEqual(opMaster.rows[0].hasPositiveStock, true);
    assert.strictEqual(opMaster.rows[1].hasPositiveStock, false);

    const admMaster = gasCtx.handleGetMaster({ sheetName: 'Gudang_B' }, { username: 'admin', role: 'admin' });
    assert.strictEqual(admMaster.blindMasked, false);
    assert.strictEqual(admMaster.rows[0]['Stok Inventory'], 42);

    // 2. startSampling (!includeZero) filters accurately using hasPositiveStock when Stok Inventory is redacted
    const { ctx, ensureEl } = createAppSandbox({
      fetch: async (_u, init) => {
        const b = JSON.parse(init.body);
        if (b.action === 'getMaster') return { ok: true, json: async () => opMaster };
        if (b.action === 'listMutations') return { ok: true, json: async () => ({ ok: true, mutations: [], activePeriod: null }) };
        return { ok: true, json: async () => ({ ok: true }) };
      }
    });
    const toasts = [];
    ctx.showToast = (msg, type) => { toasts.push({ msg, type }); };
    vm.runInContext(`
      appState.auth = { token: 't', username: 'budi', role: 'operator' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test/exec';
      appState.config.blindCount = true;
      appState.accounts = [{ id: 'ab', name: 'Gudang Blind', sheetName: 'Gudang_B' }];
      appState.currentAccount = appState.accounts[0];
    `, ctx);
    ensureEl('sampling-include-zero').checked = false;
    await ctx.startSampling();
    const smpRows = vm.runInContext(`appState.rows`, ctx);
    assert.strictEqual(smpRows.length, 1);
    assert.strictEqual(smpRows[0]['Material Code'], 'BL-POS');

    // 3. Dashboard blind context: redacts system stock, hides Mutasi & Anomali + Rekonsiliasi ERP, blocks Reconcile export, masks mut* in buildStoExportRows, and passes blind:true to Stock Card
    vm.runInContext(`
      _dash.warehouseKey = 'Gudang_B';
      _dash.sessions = [{ sessionId: 'S-BLIND', sheetName: 'Gudang_B', status: 'draft', dateKey: '2026-12-10', operator: 'budi', updatedAt: '2026-12-10T10:00:00Z', docConfig: { blindCount: true } }];
      _dash.cache.set('S-BLIND', {
        sessionId: 'S-BLIND', sheetName: 'Gudang_B', status: 'draft', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z',
        docConfig: { blindCount: true },
        rows: [{ 'Material Code': 'BL-POS', 'Material Name': 'Item Positif', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 4299, stokMaster: 4299, stokFisik: 35, mutNet: 17, countedBy: 'budi' }]
      });
      _dash.opTab = 'ledger'; // should auto-fallback away from ledger!
      renderDashboard();
    `, ctx);
    const dashHtml = ensureEl('dashboard-root').innerHTML;
    assert.ok(!dashHtml.includes('4299') && !dashHtml.includes('4.299'));
    assert.ok(!dashHtml.includes('Rekonsiliasi ERP'));
    assert.ok(!dashHtml.includes('Mutasi &amp; Anomali') && !dashHtml.includes('Mutasi & Anomali'));
    assert.ok(!dashHtml.includes('value="selisih"') && !dashHtml.includes('value="zeroSistem"') && !dashHtml.includes('value="unverifiedRecount"'));
    assert.strictEqual(vm.runInContext(`_dash.opTab`, ctx), 'actual');
    assert.strictEqual(vm.runInContext(`dashMatchesCondition({ blindMasked: true, sistem: null }, 'zeroSistem')`, ctx), false);

    // Block dashExportReconcile
    await ctx.dashExportReconcile();
    assert.ok(toasts.some(t => t.type === 'error' && t.msg.includes('Blind Count')));

    // Mask mut* in buildStoExportRows
    const maskedExp = vm.runInContext(`buildStoExportRows([{ 'Material Code': 'BL-POS', Lokasi: 'R1', stokSistem: 4299, stokFisik: 35, mutNet: 17, mutIn: 20, mutOut: 3, mutReject: 1 }], { blindMask: true })`, ctx);
    assert.strictEqual(maskedExp[0].sistem, 'Tertutup');
    assert.strictEqual(maskedExp[0].mutNet, 'Tertutup');
    assert.strictEqual(maskedExp[0].mutIn, 'Tertutup');
    assert.strictEqual(maskedExp[0].mutOut, 'Tertutup');
    assert.strictEqual(maskedExp[0].mutReject, 'Tertutup');

    // Enforce blind=true when opening Stock Card from Dashboard
    let capturedScOpts = null;
    ctx.openStockCardModal = (_c, _b, _l, opts) => { capturedScOpts = opts; };
    ensureEl('page-dashboard').classList.add('active');
    ctx.handleDelegatedAction({ dataset: { act: 'open-stock-card', code: 'BL-POS', sheet: 'Gudang_B' } });
    assert.ok(capturedScOpts && capturedScOpts.blind === true);
  });

  await test('Reg-13 (Dashboard Refinement): Same-location partial multi-batch, covTab exports, Blind PDF column omission, single-session fetch isolation, & Cycle Count Blind fallback', async () => {
    // 1. Same-location partial multi-batch must classify Level 1 & Level 2 as PARTIALLY_COUNTED, and uncounted totalFisik must be null
    const { ctx, ensureEl } = createAppSandbox();
    const res1 = vm.runInContext(`
      (() => {
        const model = dashBuildOperationalModel([
          {
            kode: 'PART-1', nama: 'Seal Kit', unit: 'Pcs', batch: 'LOT-A', lokasi: 'R1', lokasiKey: 'r1',
            hasValue: true, fisik: 6, sistem: 10, _rawRow: { 'Material Code': 'PART-1', 'Material Name': 'Seal Kit', Batch: 'LOT-A', Lokasi: 'R1', Unit: 'Pcs', stokFisik: 6, countedBy: 'budi' }
          },
          {
            kode: 'PART-1', nama: 'Seal Kit', unit: 'Pcs', batch: 'LOT-B', lokasi: 'R1', lokasiKey: 'r1',
            hasValue: false, fisik: null, sistem: 5, _rawRow: { 'Material Code': 'PART-1', 'Material Name': 'Seal Kit', Batch: 'LOT-B', Lokasi: 'R1', Unit: 'Pcs', stokFisik: '' }
          },
          {
            kode: 'ZERO-1', nama: 'O-Ring', unit: 'Pcs', batch: '', lokasi: 'R2', lokasiKey: 'r2',
            hasValue: true, fisik: 0, sistem: 3, _rawRow: { 'Material Code': 'ZERO-1', 'Material Name': 'O-Ring', Lokasi: 'R2', Unit: 'Pcs', stokFisik: 0, countedBy: 'budi' }
          },
          {
            kode: 'UNCOUNT-1', nama: 'Gasket', unit: 'Pcs', batch: '', lokasi: 'R3', lokasiKey: 'r3',
            hasValue: false, fisik: null, sistem: 8, _rawRow: { 'Material Code': 'UNCOUNT-1', 'Material Name': 'Gasket', Lokasi: 'R3', Unit: 'Pcs', stokFisik: '' }
          }
        ], { blindContext: false });
        const partItem = model.items.find(x => x.kode === 'PART-1');
        const uncountItem = model.items.find(x => x.kode === 'UNCOUNT-1');
        return {
          partItemStatus: partItem.itemStatus,
          partLocStatus: partItem.locations[0].locStatus,
          partDisplayQty: partItem.displayQty,
          uncountTotalFisik: uncountItem.totalFisik,
          uncountDisplayQty: uncountItem.displayQty
        };
      })()
    `, ctx);
    assert.strictEqual(res1.partItemStatus, 'PARTIALLY_COUNTED');
    assert.strictEqual(res1.partLocStatus, 'PARTIALLY_COUNTED');
    assert.strictEqual(res1.partDisplayQty, 6);
    assert.strictEqual(res1.uncountTotalFisik, null);
    assert.strictEqual(res1.uncountDisplayQty, null);

    // 2. Scope fetch isolation in latest mode (loads only authoritative latest session, never historical ones)
    const fetchedSessionIds = [];
    const { ctx: fetchCtx, ensureEl: fetchEnsureEl } = createAppSandbox({
      fetch: async (_u, init) => {
        const b = JSON.parse(init.body);
        if (b.action === 'loadSession') {
          fetchedSessionIds.push(b.sessionId);
          return {
            ok: true,
            json: async () => ({
              ok: true,
              status: 'final',
              updatedAt: '2026-12-10T10:00:00Z',
              docConfig: { blindCount: false },
              rows: [{ 'Material Code': 'NEW-1', 'Material Name': 'Item Terbaru', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 5, stokFisik: 5 }]
            })
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      }
    });
    vm.runInContext(`
      appState.auth = { token: 't', username: 'admin', role: 'admin' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test/exec';
      appState.accounts = [{ id: 'w1', name: 'Gudang Iso', sheetName: 'Gudang_Iso' }];
      _dash.warehouseKey = 'Gudang_Iso';
      _dash.opTab = 'actual';
      _dash.f.scopeMode = 'latest';
      _dash.sessions = [
        { sessionId: 'S-NEW', sheetName: 'Gudang_Iso', status: 'final', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z' },
        { sessionId: 'S-OLD-1', sheetName: 'Gudang_Iso', status: 'final', dateKey: '2026-12-01', updatedAt: '2026-12-01T10:00:00Z' },
        { sessionId: 'S-OLD-2', sheetName: 'Gudang_Iso', status: 'final', dateKey: '2026-11-20', updatedAt: '2026-11-20T10:00:00Z' }
      ];
    `, fetchCtx);
    await fetchCtx.dashEnsureMatchingSessionsLoaded(12);
    assert.deepStrictEqual(fetchedSessionIds, ['S-NEW']);

    // Unified dashboard: no 3-tab switcher, no duplicate Excel/PDF buttons in header, shows STO % KPI and inline session selector in single mode
    vm.runInContext(`dashUpdateFilter({ scopeMode: 'single' }, true); _dash.showTrend = true; renderDashboard();`, fetchCtx);
    const dashDom = fetchEnsureEl('dashboard-root').innerHTML;
    assert.ok(dashDom.includes('id="dash-f-session-inline"'));
    assert.ok(dashDom.includes('Progres Hitung STO'));
    assert.ok(dashDom.includes('dash-kpi-pct-num'));
    assert.ok(!dashDom.includes('dash-op-tabs'));
    assert.ok(!dashDom.includes('dash-export-excel'));
    assert.ok(!dashDom.includes('dash-export-pdf'));
    assert.ok(!dashDom.includes('data-kind="viewMode"'));

    // 3. Export Excel honors f.covTab ('zero') and Blind PDF omits Sistem/Selisih columns + Cycle Count falls back to lastOpModel
    const pdfCapturedTexts = [];
    const xlsxCapturedSheets = [];
    fetchCtx.jspdf = {
      jsPDF: function MockPdf() {
        return {
          internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
          setFont() {}, setFontSize() {}, setTextColor() {}, setFillColor() {}, setDrawColor() {},
          rect() {}, line() {}, getTextWidth: (s) => String(s || '').length * 1.5,
          text(t) { pdfCapturedTexts.push(String(t)); },
          addPage() {},
          save() {}
        };
      }
    };
    fetchCtx.XLSX = {
      utils: {
        book_new: () => ({ SheetNames: [], Sheets: {} }),
        aoa_to_sheet: (aoa) => ({ aoa }),
        book_append_sheet: (wb, ws, n) => { wb.SheetNames.push(n); wb.Sheets[n] = ws; }
      },
      writeFile: (wb) => xlsxCapturedSheets.push(wb)
    };
    vm.runInContext(`
      appState.auth = { token: 't', username: 'budi', role: 'operator' };
      appState.config.blindCount = true;
      appState.accounts = [{ id: 'wb', name: 'Gudang Blind 2', sheetName: 'Gudang_B2' }];
      appState.currentAccount = appState.accounts[0];
      _dash.warehouseKey = 'Gudang_B2';
      _dash.mutMasterRows = [];
      _dash.mutations = [];
      _dash.mutProjection = null;
      _dash.opTab = 'actual';
      _dash.f.scopeMode = 'latest';
      _dash.f.covTab = 'zero';
      _dash.sessions = [{ sessionId: 'S-B2', sheetName: 'Gudang_B2', status: 'draft', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z', docConfig: { blindCount: true } }];
      _dash.cache.set('S-B2', {
        sessionId: 'S-B2', sheetName: 'Gudang_B2', status: 'draft', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z',
        docConfig: { blindCount: true },
        rows: [
          { 'Material Code': 'POS-1', 'Material Name': 'Item Ada', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 10, stokFisik: 7, countedBy: 'budi' },
          { 'Material Code': 'ZER-1', 'Material Name': 'Item Nol', Spesifikasi: 'NBR 70 Shore', Lokasi: 'RAK-Z9', Unit: 'Pcs', stokSistem: 4, stokFisik: 0, countedBy: 'budi' }
        ]
      });
      renderDashboard();
    `, fetchCtx);
    const blindDom = fetchEnsureEl('dashboard-root').innerHTML;
    assert.ok(blindDom.includes('dash-item-spek') && blindDom.includes('NBR 70 Shore'));
    assert.ok(blindDom.includes('mcard-spek') && blindDom.includes('NBR 70 Shore'));
    await fetchCtx.dashExportExcel();
    await fetchCtx.dashExportPdf();
    const expItemsRows = xlsxCapturedSheets[0].Sheets['Item Aktual'].aoa.slice(5);
    assert.strictEqual(expItemsRows.length, 1);
    assert.strictEqual(expItemsRows[0][1], 'ZER-1');
    assert.ok(!pdfCapturedTexts.includes('Sistem'));
    assert.ok(!pdfCapturedTexts.includes('Selisih'));
    assert.ok(pdfCapturedTexts.includes('ZER-1'));
    assert.ok(!pdfCapturedTexts.includes('POS-1'));

    // Cycle Count location fallback from _dash.lastOpModel when _dash.mutMasterRows is empty during Blind Count
    vm.runInContext(`appState.rows = []; appState.sessionId = null;`, fetchCtx);
    await fetchCtx.dashStartCycleCountForSku('ZER-1', 'Gudang_B2');
    assert.strictEqual(fetchEnsureEl('sampling-zone-filter').value, 'RAK-Z9');
    if (typeof fetchCtx.stopSamplingVisibilityRefresh === 'function') fetchCtx.stopSamplingVisibilityRefresh();
    if (typeof fetchCtx.stopHomeLivePoll === 'function') fetchCtx.stopHomeLivePoll();
  });

  await test('Reg-14 (Dashboard Responsiveness): focused zTop button updates immediately, non-scope filters preserve memo, mobile filter toggles without full render, & trend toggle skips history fetch in latest mode', async () => {
    let fetchCalls = 0;
    const { ctx, ensureEl } = createAppSandbox({
      fetch: async () => {
        fetchCalls++;
        return { ok: true, json: async () => ({ ok: true, rows: [] }) };
      }
    });

    // Wire zoned elements onto dashboard-root so zoned render path is exercised directly
    const root = ensureEl('dashboard-root');
    const zTop = ensureEl('__zTop', 'div');
    const zMob = ensureEl('__zMob', 'div');
    const zCov = ensureEl('__zCov', 'div');
    const zAdv = ensureEl('dash-filter-advanced', 'div');
    const zSec1 = ensureEl('__zSec1', 'div');
    const zLok = ensureEl('__zLok', 'div');
    const zOp = ensureEl('__zOp', 'div');
    const zKat = ensureEl('__zKat', 'div');
    const zCond = ensureEl('__zCond', 'div');
    const zSec3 = ensureEl('__zSec3', 'div');
    const zRes = ensureEl('__zRes', 'div');
    const deskInp = ensureEl('dash-f-search', 'input');
    const mobFilterBtn = ensureEl('dash-mobile-filter-btn', 'button');
    mobFilterBtn.dataset.filterCount = '0';

    const focusedTopBtn = { tagName: 'BUTTON' };
    const focusedInput = { tagName: 'INPUT' };
    zTop.contains = (el) => el === focusedTopBtn;
    zSec1.contains = (el) => el === focusedInput;

    const zoneMap = {
      '[data-dash-zone="top"]': zTop,
      '[data-dash-zone="mob-actions"]': zMob,
      '[data-dash-zone="cov-bar"]': zCov,
      '[data-dash-zone="adv-sec1"]': zSec1,
      '[data-dash-zone="adv-lokasi"]': zLok,
      '[data-dash-zone="adv-operator"]': zOp,
      '[data-dash-zone="adv-kategori"]': zKat,
      '[data-dash-zone="adv-cond"]': zCond,
      '[data-dash-zone="adv-sec3"]': zSec3,
      '[data-dash-zone="results"]': zRes
    };
    root.querySelector = (sel) => zoneMap[sel] || null;

    vm.runInContext(`
      appState.auth = { token: 't', username: 'admin', role: 'admin' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test/exec';
      appState.accounts = [{ id: 'w1', name: 'Gudang Fast', sheetName: 'Gudang_Fast' }];
      _dash.warehouseKey = 'Gudang_Fast';
      _dash.opTab = 'actual';
      _dash.showTrend = false;
      _dash.f.scopeMode = 'latest';
      _dash.sessions = [
        { sessionId: 'S-FAST-1', sheetName: 'Gudang_Fast', status: 'final', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z' },
        { sessionId: 'S-FAST-OLD', sheetName: 'Gudang_Fast', status: 'final', dateKey: '2026-12-01', updatedAt: '2026-12-01T10:00:00Z' }
      ];
      _dash.cache.set('S-FAST-1', {
        sessionId: 'S-FAST-1', sheetName: 'Gudang_Fast', status: 'final', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z',
        rows: [
          { 'Material Code': 'F-1', 'Material Name': 'Item Cepat', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 10, stokFisik: 10, countedBy: 'admin' },
          { 'Material Code': 'F-2', 'Material Name': 'Item Nol', Lokasi: 'R2', Unit: 'Pcs', stokSistem: 5, stokFisik: 0, countedBy: 'admin' }
        ]
      });
      renderDashboard();
    `, ctx);

    // 1. Focused BUTTON in zTop MUST still update zTop.innerHTML immediately when switching scopeMode -> single
    ctx.document.activeElement = focusedTopBtn;
    ctx.dashHandleClick({ dataset: { val: 'single' } }, 'scopeMode');
    assert.ok(zTop.innerHTML.includes('id="dash-f-session-inline"'));

    // 2. Focused INPUT in zSec1 must hold zSec1 during async render (typing protection)
    const prevSec1 = zSec1.innerHTML;
    zSec1.innerHTML = 'TYPING_SENTINEL';
    ctx.document.activeElement = focusedInput;
    ctx.dashHandleClick({ dataset: { val: 'latest' } }, 'scopeMode');
    assert.strictEqual(zSec1.innerHTML, 'TYPING_SENTINEL');
    ctx.document.activeElement = null;
    assert.ok(prevSec1.includes('dash-f-status'));

    // 3. Non-scope filter updates (covTab, query) MUST NOT increment _dash.memoVersion AND MUST preserve stable session KPIs in zTop
    const memoBefore = vm.runInContext(`_dash.memoVersion`, ctx);
    const zTopBeforeFilter = zTop.innerHTML;
    ctx.dashUpdateFilter({ covTab: 'zero' }, true);
    ctx.dashUpdateFilter({ query: 'F-2', lokasi: 'R2' }, true);
    const memoAfter = vm.runInContext(`_dash.memoVersion`, ctx);
    assert.strictEqual(memoAfter, memoBefore);
    assert.strictEqual(zTop.innerHTML, zTopBeforeFilter);
    assert.ok(zRes.innerHTML.includes('Lokasi: R2'));
    assert.ok(zRes.innerHTML.includes('class="dash-lvl1-row dash-table-clickrow') && zRes.innerHTML.includes('data-act="dash-click" data-kind="toggleItem"'));

    // 4. dashToggleMobileFilter toggles classes directly without rewriting zRes
    zRes.innerHTML = 'ZRES_SENTINEL';
    ctx.dashToggleMobileFilter();
    assert.strictEqual(zAdv.classList.contains('is-open'), true);
    assert.strictEqual(mobFilterBtn.classList.contains('on'), true);
    assert.strictEqual(zRes.innerHTML, 'ZRES_SENTINEL');

    // 5. Toggling Grafik Tren in latest mode when S-FAST-1 is cached does NOT fetch S-FAST-OLD and shows multi-session hint
    fetchCalls = 0;
    ctx.dashHandleClick({ dataset: {} }, 'toggleTrend');
    assert.strictEqual(vm.runInContext(`_dash.showTrend`, ctx), true);
    assert.ok(zRes.innerHTML.includes('dash-chart-card'));
    assert.ok(zRes.innerHTML.includes('dash-trend-hint'));
    assert.strictEqual(fetchCalls, 0);
  });

  await test('Reg-15 (Dashboard UI & UX): single page header, sorting modes + Blind guard, progressive +100 pagination, & 1-point trend chart behavior', async () => {
    const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const dashPageBlock = indexHtml.slice(indexHtml.indexOf('id="page-dashboard"'), indexHtml.indexOf('id="page-history"'));
    assert.ok(!dashPageBlock.includes('class="page-title"'));
    assert.ok(dashPageBlock.includes('class="sr-only"'));

    const { ctx, ensureEl } = createAppSandbox();
    const rows120 = [];
    for (let i = 1; i <= 120; i++) {
      rows120.push({
        'Material Code': `ITEM-${String(i).padStart(3, '0')}`,
        'Material Name': `Barang ${i}`,
        Lokasi: `R-${i}`,
        Unit: 'Pcs',
        stokSistem: i * 2,
        stokFisik: i === 1 ? 500 : (i === 2 ? 0 : (i === 3 ? 5 : (i <= 30 ? '' : i))),
        countedBy: 'admin'
      });
    }
    // Add extra uncounted rack for ITEM-003 so uncountedBins & totalBins differ
    rows120.push({
      'Material Code': 'ITEM-003',
      'Material Name': 'Barang 3',
      Lokasi: 'R-3B',
      Unit: 'Pcs',
      stokSistem: 10,
      stokFisik: '',
      countedBy: ''
    });

    vm.runInContext(`
      appState.auth = { token: 't', username: 'admin', role: 'admin' };
      appState.accounts = [{ id: 'w1', name: 'Gudang UX', sheetName: 'Gudang_UX' }];
      _dash.warehouseKey = 'Gudang_UX';
      _dash.showTrend = true;
      _dash.f.scopeMode = 'latest';
      _dash.sessions = [{ sessionId: 'S-UX-1', sheetName: 'Gudang_UX', status: 'final', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z' }];
      _dash.cache.set('S-UX-1', {
        sessionId: 'S-UX-1', sheetName: 'Gudang_UX', status: 'final', dateKey: '2026-12-10', updatedAt: '2026-12-10T10:00:00Z',
        rows: ${JSON.stringify(rows120)}
      });
      renderDashboard();
    `, ctx);

    const dom1 = ensureEl('dashboard-root').innerHTML;
    assert.ok(dom1.includes('id="dash-f-sort"'));
    assert.ok(dom1.includes('value="selisih_desc"'));
    // 120 unique items -> 100 shown, 20 remaining -> "Tampilkan 20 Sisa"
    assert.ok(dom1.includes('Tampilkan 20 Sisa'));
    // 1-point trend chart should be non-clickable (is-static) and clicking dateExact must not apply dateExact filter
    assert.ok(dom1.includes('dash-chart-pt is-static'));
    ctx.dashHandleClick({ dataset: { val: '2026-12-10' } }, 'dateExact');
    assert.strictEqual(vm.runInContext(`_dash.f.dateExact`, ctx), '');

    // Opsi B structure: separated mobile cards + mini grid (including rack preview & Ulang chip) + desktop zebra/status accent
    assert.ok(dom1.includes('dash-mcards-list'));
    assert.ok(dom1.includes('dash-mcard-grid'));
    assert.ok(dom1.includes('R-3, R-3B'));
    assert.ok(dom1.includes('1 Ulang'));
    assert.ok(dom1.includes('dash-lvl1-row dash-table-clickrow is-st-ok'));
    assert.ok(dom1.includes('is-alt'));
    assert.ok(dom1.includes('<th class="num dash-col-num">Sistem</th>'));
    assert.ok(dom1.includes('<th class="num dash-col-num">Fisik</th>'));
    assert.ok(dom1.includes('<th class="num dash-col-num">Selisih</th>'));
    assert.ok(dom1.includes('dash-diff-badge'));
    assert.ok(dom1.includes('Sistem &amp; Selisih'));

    // Sort by code_asc -> ITEM-001 first, qty_asc -> ITEM-002 (0) first, bins_desc / uncounted_desc -> ITEM-003 (2 bins, 1 uncounted)
    ctx.dashUpdateFilter({ sortBy: 'qty_asc' }, true);
    assert.strictEqual(vm.runInContext(`_dash.lastFilteredOpItems[0].kode`, ctx), 'ITEM-002');
    ctx.dashUpdateFilter({ sortBy: 'uncounted_desc' }, true);
    assert.strictEqual(vm.runInContext(`_dash.lastFilteredOpItems[0].kode`, ctx), 'ITEM-003');
    ctx.dashUpdateFilter({ sortBy: 'selisih_desc' }, true);
    assert.strictEqual(vm.runInContext(`_dash.lastFilteredOpItems[0].kode`, ctx), 'ITEM-001'); // |500 - 2| = 498

    // Blind mode hides selisih_desc option, hides Sistem & Selisih columns/cell & Ulang chip, & falls back safely to default
    vm.runInContext(`appState.auth = { token: 't', username: 'op1', role: 'operator' }; appState.config.blindCount = true; renderDashboard();`, ctx);
    const blindDom = ensureEl('dashboard-root').innerHTML;
    assert.ok(!blindDom.includes('value="selisih_desc"'));
    assert.ok(!blindDom.includes('<th class="num dash-col-num">Sistem</th>'));
    assert.ok(!blindDom.includes('<th class="num dash-col-num">Selisih</th>'));
    assert.ok(blindDom.includes('<th class="num dash-col-num">Qty Fisik</th>'));
    assert.ok(!blindDom.includes('Sistem &amp; Selisih'));
    assert.ok(!blindDom.includes('1 Ulang'));
    assert.strictEqual(vm.runInContext(`_dash.f.sortBy`, ctx), 'default');
  });

  await test('Reg-16 (Simulasi Lapangan Multi-Operator): 4 perangkat paralel, mutasi offline/negatif/void, Sesi Bersama Blind + offline corridor, Dashboard Opsi B, export, Cycle Count & HTTP routes', async () => {
    // 1. Setup 1 shared Code.gs backend with realistic warehouse master + Config Blind Count
    const { gasCtx, ss } = createGasHarness({
      _Config: [['key', 'value'], ['blindCount', 'true'], ['tolerancePercent', '2'], ['requireTag', 'false']],
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt']],
      _Accounts: [
        ['id', 'name', 'sheetName', 'createdAt', 'createdBy'],
        ['acc-lap', 'Gudang Lapangan', 'Gudang_Lapangan', '2026-12-01T00:00:00Z', 'admin']
      ],
      _Periods: [
        ['periodId', 'sheetName', 'status', 'openedAt', 'openedBy', 'closedAt', 'closedBy', 'closeReason'],
        ['PRD-LAP-1', 'Gudang_Lapangan', 'OPEN', '2026-12-01T00:00:00Z', 'admin', '', '', '']
      ],
      _Mutasi: [['mutId', 'periodId', 'sheetName', 'type', 'code', 'name', 'spek', 'unit', 'kategori', 'batch', 'fromLokasi', 'toLokasi', 'qty', 'refNo', 'reason', 'note', 'status', 'createdAt', 'createdBy', 'effectiveAt', 'voidedAt', 'voidedBy', 'voidReason']],
      Gudang_Lapangan: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'],
        ['MAT-01', 'Bearing 6205', '25x52x15mm', 'Sparepart', '2025-05-01', 'B24', 'A-01', 10, 'Pcs', 'SKF'],
        ['MAT-01', 'Bearing 6205', '25x52x15mm', 'Sparepart', '2026-11-01', 'B25', 'A-02', 15, 'Pcs', 'SKF'],
        ['MAT-02', 'Kabel NYA 2.5', '450/750V Hitam', 'Listrik', '2026-10-15', '', 'B-01', 50, 'Meter', 'Supreme'],
        ['MAT-02', 'Kabel NYA 2.5', '450/750V Hitam', 'Listrik', '2026-10-15', '', 'B-02', 2, 'Roll', 'Supreme'],
        ['MAT-03', 'Filter Oli', 'Hino 500', 'Consumable', '2026-09-20', 'F1', 'C-01', 20, 'Pcs', 'Denso'],
        ['MAT-04', 'Seal Kit', 'Hydraulic 40mm', 'Sparepart', '2026-08-01', 'S1', 'D-01', 0, 'Pcs', 'NOK']
      ]
    });

    // Seed real users in _Users via admin bootstrap
    assert.strictEqual(gasCtx.handleAdminAddUser({ newUsername: 'admin', newPassword: 'Admin#123', newRole: 'admin' }, { username: 'bootstrap', role: 'admin' }).ok, true);
    assert.strictEqual(gasCtx.handleAdminAddUser({ newUsername: 'andi', newPassword: 'Andi#1234', newRole: 'operator' }, { username: 'admin', role: 'admin' }).ok, true);
    assert.strictEqual(gasCtx.handleAdminAddUser({ newUsername: 'budi', newPassword: 'Budi#1234', newRole: 'operator' }, { username: 'admin', role: 'admin' }).ok, true);
    assert.strictEqual(gasCtx.handleAdminAddUser({ newUsername: 'citra', newPassword: 'Citra#123', newRole: 'operator' }, { username: 'admin', role: 'admin' }).ok, true);

    // Build shared fetch bridge routing each device's HTTP requests to Code.gs doPost(e)
    function makeDevice(username, password) {
      let devOnline = true;
      const exportedFiles = [];
      const devFetch = async (_url, init) => {
        if (!devOnline) throw new Error('Network offline');
        const out = gasCtx.doPost({ postData: { contents: init && init.body ? init.body : '{}' } });
        const json = JSON.parse(out.getContent());
        return { ok: true, json: async () => json };
      };
      const box = createAppSandbox({ fetch: devFetch });
      const { ctx, ensureEl } = box;
      const loginOut = gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username, password }) } });
      const loginRes = JSON.parse(loginOut.getContent());
      assert.strictEqual(loginRes.ok, true, `Login gagal untuk ${username}: ${loginRes.error}`);

      vm.runInContext(`
        appState.auth = ${JSON.stringify({ token: loginRes.token, username: loginRes.username, role: loginRes.role })};
        appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/field-sim/exec';
        appState.config.username = ${JSON.stringify(loginRes.username)};
        appState.config.blindCount = true;
        appState.config.tolerancePercent = 2;
        appState.accounts = [{ id: 'acc-lap', name: 'Gudang Lapangan', sheetName: 'Gudang_Lapangan' }];
        appState.currentAccount = { id: 'acc-lap', name: 'Gudang Lapangan', sheetName: 'Gudang_Lapangan' };
        appState.serverCaps = { compactSession: true };
        confirmDialog = async () => 'ok';
      `, ctx);

      // Stub XLSX / jsPDF / chart/export readiness inside sandbox to test real export invocation & row shaping
      ctx.__exportedFiles = exportedFiles;
      ctx.ensureXlsxReady = async () => true;
      ctx.ensureJspdfReady = async () => true;
      ctx.XLSX = {
        utils: {
          book_new: () => ({ SheetNames: [], Sheets: {} }),
          aoa_to_sheet: (aoa) => ({ _aoa: aoa }),
          book_append_sheet: (wb, ws, nm) => { wb.SheetNames.push(nm); wb.Sheets[nm] = ws; }
        },
        writeFile: (wb, filename) => { exportedFiles.push({ type: 'xlsx', filename, wb }); }
      };
      ctx.window.jspdf = {
        jsPDF: function MockJsPdf() {
          const pdfDoc = {
            internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
            _texts: [],
            setFont() {}, setFontSize() {}, setTextColor() {}, setFillColor() {}, setDrawColor() {},
            rect() {}, line() {}, addPage() {},
            getTextWidth(t) { return String(t || '').length * 2; },
            text(t) { this._texts.push(String(t)); },
            save(filename) { exportedFiles.push({ type: 'pdf', filename, texts: this._texts }); }
          };
          return pdfDoc;
        }
      };

      const setOnline = (val) => {
        devOnline = !!val;
        ctx.navigator.onLine = !!val;
      };
      return { ...box, username, role: loginRes.role, setOnline, exportedFiles };
    }

    const devAdmin = makeDevice('admin', 'Admin#123');
    const devAndi = makeDevice('andi', 'Andi#1234');
    const devBudi = makeDevice('budi', 'Budi#1234');
    const devCitra = makeDevice('citra', 'Citra#123');

    try {
      // 2. SKENARIO A: Mutasi Harian Sebelum STO (Operator ditolak server, Admin offline queue -> Flush, Negative stock validation + Void)
      const opPushDenied = await devAndi.ctx.callApi('pushMutations', { sheetName: 'Gudang_Lapangan', entries: [] });
      assert.strictEqual(opPushDenied.ok, false);
      assert.strictEqual(opPushDenied.code, 'FORBIDDEN');

      await devAdmin.ctx.enterMutasiPage();
      devAdmin.setOnline(false);
      await vm.runInContext(`
        (async () => {
          _mutState.formType = 'OUT';
          _mutState.code = 'MAT-01'; _mutState.name = 'Bearing 6205'; _mutState.unit = 'Pcs';
          _mutState.batch = 'B24'; _mutState.fromLokasi = 'A-01'; _mutState.qty = '2';
          _mutState.reason = 'Pemakaian Produksi / Teknisi'; _mutState.refNo = 'WO-01';
          await submitMutasiForm();

          _mutState.formType = 'MOVE';
          _mutState.code = 'MAT-03'; _mutState.name = 'Filter Oli'; _mutState.unit = 'Pcs';
          _mutState.batch = 'F1'; _mutState.fromLokasi = 'C-01'; _mutState.toLokasi = 'C-02'; _mutState.qty = '5';
          _mutState.reason = 'Penataan Rak'; _mutState.refNo = 'MV-01';
          await submitMutasiForm();
        })()
      `, devAdmin.ctx);
      // Signal returns -> flush offline mutations to Code.gs
      assert.strictEqual(await vm.runInContext(`StoLedgerDB.getPendingQueue('Gudang_Lapangan').then(q => q.length)`, devAdmin.ctx), 2);

      devAdmin.setOnline(true);
      const flMut = await devAdmin.ctx.flushPendingMutations('Gudang_Lapangan');
      assert.strictEqual(flMut.synced, 2);
      assert.strictEqual(flMut.rejectedCount, 0);

      // Admin tries negative OUT on MAT-01 A-01 (projected 8, attempts 12 -> -4) WITHOUT reason -> blocked!
      await devAdmin.ctx.enterMutasiPage({ force: true });
      await vm.runInContext(`
        (async () => {
          _mutState.formType = 'OUT';
          _mutState.code = 'MAT-01'; _mutState.name = 'Bearing 6205'; _mutState.unit = 'Pcs';
          _mutState.batch = 'B24'; _mutState.fromLokasi = 'A-01'; _mutState.qty = '12';
          _mutState.reason = '';
          await submitMutasiForm();
        })()
      `, devAdmin.ctx);
      assert.strictEqual(await vm.runInContext(`StoLedgerDB.getPendingQueue('Gudang_Lapangan').then(q => q.length)`, devAdmin.ctx), 0);
      assert.strictEqual(vm.runInContext(`_mutState.showExtra`, devAdmin.ctx), true);

      // Admin adds valid reason -> accepted -> then Admin voids erroneous mutation
      await vm.runInContext(`
        (async () => {
          _mutState.reason = 'Pemakaian Internal';
          _mutState.refNo = 'ERR-99';
          await submitMutasiForm();
        })()
      `, devAdmin.ctx);
      await devAdmin.ctx.flushPendingMutations('Gudang_Lapangan');
      await devAdmin.ctx.enterMutasiPage({ force: true });
      const errMutId = vm.runInContext(`(_mutState.mutations.find(m => m.refNo === 'ERR-99') || {}).mutId`, devAdmin.ctx);
      assert.ok(errMutId, 'Mutasi ERR-99 harus tercatat di server');
      await devAdmin.ctx.confirmVoidMutation(errMutId);
      const afterVoidStatus = vm.runInContext(`(_mutState.mutations.find(m => m.refNo === 'ERR-99') || {}).status`, devAdmin.ctx);
      assert.strictEqual(afterVoidStatus, 'VOID');

      // Verify projected inventory on master before STO: A-01=8, C-01=15, C-02=5
      const projMap = vm.runInContext(`
        (() => {
          const b1 = getBinBalancePreview('MAT-01', 'B24', 'A-01');
          const c1 = getBinBalancePreview('MAT-03', 'F1', 'C-01');
          const c2 = getBinBalancePreview('MAT-03', 'F1', 'C-02');
          return { a01: b1 ? b1.projectedQty : null, c01: c1 ? c1.projectedQty : null, c02: c2 ? c2.projectedQty : null };
        })()
      `, devAdmin.ctx);
      assert.deepStrictEqual({ ...projMap }, { a01: 8, c01: 15, c02: 5 });

      // 3. SKENARIO B: Sesi Bersama Live (4 Perangkat: Admin start, Andi/Citra/Budi join + Blind Count + Budi offline)
      await devAdmin.ctx.sharedStartOrJoin();
      const sid = vm.runInContext(`SH && SH.sid`, devAdmin.ctx);
      assert.ok(sid && sid.length > 3);
      assert.strictEqual(vm.runInContext(`SH.master.length`, devAdmin.ctx), 7); // 6 master bins + C-02 bin from MOVE mutation!

      await devAndi.ctx.sharedStartOrJoin(sid);
      await devBudi.ctx.sharedStartOrJoin(sid);
      await devCitra.ctx.sharedStartOrJoin(sid);
      assert.strictEqual(vm.runInContext(`SH.sid`, devAndi.ctx), sid);
      assert.strictEqual(vm.runInContext(`SH.sid`, devBudi.ctx), sid);
      assert.strictEqual(vm.runInContext(`SH.sid`, devCitra.ctx), sid);

      // Verify Blind Count hides system stock in Andi's Walk Mode UI
      assert.strictEqual(vm.runInContext(`isSessionBlind()`, devAndi.ctx), true);
      devAndi.ensureEl('wk-q').value = 'MAT-01';
      devAndi.ctx.walkSearch();
      devAndi.ctx.walkPick(0);
      assert.ok(!devAndi.ensureEl('wk-entry').innerHTML.includes('Sistem'), 'Mode Blind tidak boleh bocorkan stok sistem ke operator');

      // Andi (Online): counts MAT-01 B24 A-01 = 8 (Tag T-101) & MAT-03 F1 C-01 = 7 (Tag T-102)
      devAndi.ensureEl('wk-batch').value = 'B24';
      devAndi.ensureEl('wk-lok').value = 'A-01';
      devAndi.ensureEl('wk-qty').value = '8';
      devAndi.ensureEl('wk-tag').value = 'T-101';
      await devAndi.ctx.walkSave();

      devAndi.ensureEl('wk-q').value = 'MAT-03';
      devAndi.ctx.walkSearch();
      devAndi.ctx.walkPick(0);
      devAndi.ensureEl('wk-batch').value = 'F1';
      devAndi.ensureEl('wk-lok').value = 'C-01';
      devAndi.ensureEl('wk-qty').value = '7';
      devAndi.ensureEl('wk-tag').value = 'T-102';
      await devAndi.ctx.walkSave();
      await devAndi.ctx.shFlush();
      assert.strictEqual(vm.runInContext(`SH.queue.size`, devAndi.ctx), 0);

      // Citra (Online): counts MAT-02 Meter B-01 using calculator expression (45+5 = 50), Tag T-201; leaves Roll B-02 untouched
      vm.runInContext(`calcExpr = '45+5'; calcEquals();`, devCitra.ctx);
      assert.strictEqual(devCitra.ensureEl('calc-display').textContent, '50');
      devCitra.ensureEl('wk-q').value = 'MAT-02';
      devCitra.ctx.walkSearch();
      devCitra.ctx.walkPick(0);
      devCitra.ensureEl('wk-batch').value = '';
      devCitra.ensureEl('wk-lok').value = 'B-01';
      devCitra.ensureEl('wk-qty').value = devCitra.ensureEl('calc-display').textContent;
      devCitra.ensureEl('wk-tag').value = 'T-201';
      await devCitra.ctx.walkSave();
      await devCitra.ctx.shFlush();

      // Budi polls Andi's & Citra's counts, then loses signal inside warehouse aisle
      await devBudi.ctx.shPoll();
      assert.strictEqual(vm.runInContext(`appState.rows.find(r => r['Material Code']==='MAT-03' && r.Lokasi==='C-01').stokFisik`, devBudi.ctx), 7);
      devBudi.setOnline(false);

      // Budi (Offline):
      // 1) Duplicate Tag T-102 is blocked by findTagConflict
      devBudi.ensureEl('wk-q').value = 'MAT-01';
      devBudi.ctx.walkSearch();
      devBudi.ctx.walkPick(0);
      devBudi.ensureEl('wk-batch').value = 'B25';
      devBudi.ensureEl('wk-lok').value = 'A-02';
      devBudi.ensureEl('wk-qty').value = '14';
      devBudi.ensureEl('wk-tag').value = 'T-102';
      await devBudi.ctx.walkSave();
      assert.ok(devBudi.ensureEl('wk-status').innerHTML.includes('sudah dipakai'), 'Tag duplikat T-102 wajib ditolak');

      // 2) Retries with valid Tag T-302 -> MAT-01 B25 A-02 qty 14 (selisih -1 vs projected 15) -> queued offline
      devBudi.ensureEl('wk-tag').value = 'T-302';
      await devBudi.ctx.walkSave();

      // 3) Budi also counts MAT-03 F1 C-01 qty 8 (Tag T-301) alongside Andi (7 + 8 = 15)
      devBudi.ensureEl('wk-q').value = 'MAT-03';
      devBudi.ctx.walkSearch();
      devBudi.ctx.walkPick(0);
      devBudi.ensureEl('wk-batch').value = 'F1';
      devBudi.ensureEl('wk-lok').value = 'C-01';
      devBudi.ensureEl('wk-qty').value = '8';
      devBudi.ensureEl('wk-tag').value = 'T-301';
      await devBudi.ctx.walkSave();

      // 4) Budi discovers stray MAT-03 F1 in A-02 (rakAdded=true, qty 2, Tag T-303)
      devBudi.ensureEl('wk-q').value = 'MAT-03';
      devBudi.ctx.walkSearch();
      devBudi.ctx.walkPick(0);
      devBudi.ensureEl('wk-batch').value = 'F1';
      devBudi.ensureEl('wk-lok').value = 'A-02';
      devBudi.ensureEl('wk-qty').value = '2';
      devBudi.ensureEl('wk-tag').value = 'T-303';
      await devBudi.ctx.walkSave();

      // 5) Budi finds uncatalogued external item NEW-99 (isNewItem=true, qty 3, Tag T-304)
      devBudi.ensureEl('newitem-code').value = 'NEW-99';
      devBudi.ensureEl('newitem-name').value = 'Palu Karet';
      devBudi.ensureEl('newitem-spek').value = '16oz';
      devBudi.ensureEl('newitem-unit').value = 'Pcs';
      devBudi.ensureEl('newitem-lokasi').value = 'E-01';
      devBudi.ensureEl('newitem-batch').value = '';
      devBudi.ensureEl('newitem-fisik').value = '3';
      devBudi.ensureEl('newitem-tag').value = 'T-304';
      devBudi.ctx.saveNewItem();
      await devBudi.ctx.shFlush(); // Offline -> stays in queue!
      assert.strictEqual(vm.runInContext(`SH.queue.size`, devBudi.ctx), 4);
      devBudi.ctx.shSaveLocalSnap();
      await new Promise(r => setTimeout(r, 30));

      // Verify Budi's OFFLINE Dashboard merges local snapshot + pending queue, masks blind data, and renders Opsi B
      await devBudi.ctx.enterDashboardPage();
      const budiOfflineDash = devBudi.ensureEl('dashboard-root').innerHTML;
      assert.ok(budiOfflineDash.includes('NEW-99'), 'Item baru offline NEW-99 harus tampil di Dashboard offline Budi');
      assert.ok(budiOfflineDash.includes('Belum sinkron'), 'Status Belum sinkron wajib muncul saat offline queue ada');
      assert.ok(budiOfflineDash.includes('Mode Blind Count aktif'), 'Notice Blind Count wajib aktif untuk operator');
      assert.ok(!budiOfflineDash.includes('Sistem &amp; Selisih'), 'Operator blind offline tidak boleh melihat Sistem & Selisih');
      assert.ok(budiOfflineDash.includes('dash-mcards-list'), 'Layout Opsi B mobile cards harus ter-render saat offline');

      // Budi cannot export ERP reconciliation while Blind Count is active
      await devBudi.ctx.dashExportReconcile();
      assert.strictEqual(devBudi.exportedFiles.length, 0);

      // Budi regains signal -> flushes all 4 offline entries -> Andi & Admin poll merged counts!
      devBudi.setOnline(true);
      await devBudi.ctx.shFlush();
      assert.strictEqual(vm.runInContext(`SH.queue.size`, devBudi.ctx), 0);

      await devAndi.ctx.shPoll();
      await devAdmin.ctx.shPoll();

      const mergedC01 = vm.runInContext(`appState.rows.find(r => r['Material Code']==='MAT-03' && r.Lokasi==='C-01')`, devAdmin.ctx);
      assert.strictEqual(mergedC01.stokFisik, 15);
      assert.ok(String(mergedC01.calcNote).includes('andi 7 + budi 8') || String(mergedC01.calcNote).includes('budi 8'), 'Catatan tim harus menggabungkan hitungan Andi & Budi');
      assert.ok(String(mergedC01.tagNo).includes('T-102') && String(mergedC01.tagNo).includes('T-301'));

      // 4. SKENARIO C: Non-admin blocked from sharedFinish, Admin Supervisor Dashboard Opsi B + Filters + Exports + Cycle Count + Finalize
      const budiToken = vm.runInContext(`appState.auth.token`, devBudi.ctx);
      const opFinishRes = gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'sharedFinish', sessionId: sid, token: budiToken }) } });
      assert.strictEqual(JSON.parse(opFinishRes.getContent()).code, 'FORBIDDEN');
      await devBudi.ctx.sharedFinish();
      assert.strictEqual(vm.runInContext(`SH.status`, devBudi.ctx), 'shared');

      // Admin opens Dashboard while live shared session runs -> full visibility (no Blind masking for admin)
      await devAdmin.ctx.enterDashboardPage();
      const adminDash = devAdmin.ensureEl('dashboard-root').innerHTML;
      assert.ok(adminDash.includes('Sistem &amp; Selisih'), 'Supervisor Admin harus melihat kolom Sistem & Selisih meski Blind aktif');
      assert.ok(adminDash.includes('MAT-02 (Meter)') || (adminDash.includes('MAT-02') && adminDash.includes('Meter') && adminDash.includes('Roll')), 'Mixed UOM Meter & Roll tidak boleh digabung');
      assert.ok(adminDash.includes('NEW-99'), 'Item baru NEW-99 harus tampil di Dashboard Admin');
      assert.ok(adminDash.includes('dash-mcards-list') && adminDash.includes('dash-lvl1-row'), 'Opsi B desktop & mobile markup harus aktif');

      // Admin inspects Level 2 & Level 3 traceability on MAT-03 C-01 (multi-operator Andi + Budi)
      const mat03OpKey = vm.runInContext(`_dash.lastFilteredOpItems.find(x => x.kode === 'MAT-03').itemKey`, devAdmin.ctx);
      const mat03C01LocKey = vm.runInContext(`_dash.lastFilteredOpItems.find(x => x.kode === 'MAT-03').locations.find(l => l.lokasi === 'C-01').compositeKey`, devAdmin.ctx);
      devAdmin.ctx.dashHandleClick({ dataset: { item: mat03OpKey } }, 'toggleItem');
      devAdmin.ctx.dashHandleClick({ dataset: { loc: mat03C01LocKey } }, 'toggleLoc');
      const traceDom = devAdmin.ensureEl('dashboard-root').innerHTML;
      assert.ok(traceDom.includes('C-01') && traceDom.includes('A-02') && traceDom.includes('andi') && traceDom.includes('budi'), 'Level 2 & Level 3 harus menampilkan lokasi & rincian per operator');

      // Test coverage & condition filters on Dashboard Admin
      devAdmin.ctx.dashUpdateFilter({ covTab: 'rak_added' }, true);
      assert.deepStrictEqual(Array.from(vm.runInContext(`_dash.lastFilteredOpItems.map(x => x.kode).sort()`, devAdmin.ctx)), ['MAT-03', 'NEW-99']);
      devAdmin.ctx.dashUpdateFilter({ covTab: 'all', rowCondition: 'aged180' }, true);
      assert.deepStrictEqual(Array.from(vm.runInContext(`_dash.lastFilteredOpItems.map(x => x.kode)`, devAdmin.ctx)), ['MAT-01']);
      devAdmin.ctx.dashUpdateFilter({ rowCondition: '', sortBy: 'selisih_desc' }, true);

      // Admin exports Excel, PDF & ERP Reconciliation while unmasked
      await devAdmin.ctx.dashExportExcel();
      await devAdmin.ctx.dashExportPdf();
      await devAdmin.ctx.dashExportReconcile();
      assert.strictEqual(devAdmin.exportedFiles.length, 3, 'Excel, PDF, dan Rekonsiliasi ERP Admin harus berhasil diexport');
      assert.strictEqual(devAdmin.exportedFiles[0].wb.SheetNames[0], 'Item Aktual');
      assert.strictEqual(devAdmin.exportedFiles[0].wb.SheetNames[1], 'Distribusi Lokasi');

      // Admin tests Cycle Count trigger for untouched MAT-04 -> switches to Sampling & searches MAT-04
      await devAdmin.ctx.dashStartCycleCountForSku('MAT-04', 'Gudang_Lapangan');
      assert.strictEqual(devAdmin.ensureEl('wk-q').value, 'MAT-04');

      // Admin finalizes shared session -> writes _Ringkasan_STO & _Hasil_STO -> marks session final
      await devAdmin.ctx.sharedFinish();
      assert.ok(!vm.runInContext(`SH`, devAdmin.ctx), 'SH lokal harus ditutup setelah final');
      const sessSheet = ss.getSheetByName('_Sessions').getDataRange().getValues();
      const targetSessRow = sessSheet.find(r => r[0] === sid);
      assert.strictEqual(targetSessRow[2], 'final');
      assert.ok(ss.getSheetByName('_Ringkasan_STO').getLastRow() >= 2, '_Ringkasan_STO harus terisi ringkasan final');
      assert.ok(ss.getSheetByName('_Hasil_STO').getLastRow() >= 5, '_Hasil_STO harus terisi detail item final');

      // Operator Andi polls -> detects session closed -> sampling-result-wrap shown; Dashboard keeps Blind guard while config.blindCount=true, Admin sees Final audit, & unmasks for Andi once Admin turns blindCount off
      await devAndi.ctx.shPoll();
      assert.ok(!vm.runInContext(`SH`, devAndi.ctx), 'Operator Andi harus keluar otomatis saat sesi ditutup Admin');
      assert.ok(devAndi.ensureEl('sampling-result-wrap').innerHTML.length > 0, 'Hasil akhir STO harus tampil di perangkat Andi');
      await devAndi.ctx.enterDashboardPage();
      const andiWhileBlindDash = devAndi.ensureEl('dashboard-root').innerHTML;
      assert.ok(!andiWhileBlindDash.includes('Sistem &amp; Selisih'), 'Operator tidak boleh melihat Sistem & Selisih selama config.blindCount masih aktif');

      await devAdmin.ctx.enterDashboardPage();
      const adminFinalDash = devAdmin.ensureEl('dashboard-root').innerHTML;
      assert.ok(adminFinalDash.includes('Final') && adminFinalDash.includes('Sistem &amp; Selisih'), 'Dashboard Admin menampilkan status Final beserta angka audit lengkap');

      vm.runInContext(`appState.config.blindCount = false;`, devAndi.ctx);
      await devAndi.ctx.enterDashboardPage();
      const andiFinalDash = devAndi.ensureEl('dashboard-root').innerHTML;
      assert.ok(andiFinalDash.includes('Sistem &amp; Selisih'), 'Sesi final dapat diaudit di Dashboard pasca-STO setelah Blind Count dinonaktifkan');

      // 5. SKENARIO D: Verifikasi server Express live di port acak/ephemeral (HTML, CSS, JS, PWA, & security guard)
      const simPort = await new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
          const port = srv.address().port;
          srv.close(() => resolve(port));
        });
        srv.on('error', reject);
      });
      const simServer = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
        env: { ...process.env, PORT: String(simPort) },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      try {
        await new Promise((resolve, reject) => {
          let out = '';
          const timer = setTimeout(() => reject(new Error('Reg-16 server start timeout: ' + out)), 5000);
          simServer.stdout.on('data', chunk => {
            out += chunk.toString();
            if (out.includes(`:${simPort}`)) { clearTimeout(timer); resolve(); }
          });
          simServer.stderr.on('data', chunk => { out += chunk.toString(); });
          simServer.on('exit', (code) => { clearTimeout(timer); reject(new Error('Reg-16 server exited early: ' + code + ' ' + out)); });
        });
        const checkHttp = (urlPath) => new Promise((resolve, reject) => {
          http.get(`http://127.0.0.1:${simPort}${urlPath}`, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
          }).on('error', reject);
        });
        const rHome = await checkHttp('/');
        const rCss = await checkHttp('/styles/app.css');
        const rDash = await checkHttp('/js/features/dashboard.js');
        const rSw = await checkHttp('/sw.js');
        const rGasBlocked = await checkHttp('/Code.gs');
        const rSrvBlocked = await checkHttp('/server.js');
        assert.strictEqual(rHome.status, 200);
        assert.strictEqual(rCss.status, 200);
        assert.ok(rCss.body.includes('.dash-mcards-list'));
        assert.strictEqual(rDash.status, 200);
        assert.strictEqual(rSw.status, 200);
        assert.strictEqual(rGasBlocked.status, 404);
        assert.strictEqual(rSrvBlocked.status, 404);
      } finally {
        try { simServer.kill('SIGTERM'); } catch (e) {}
      }
    } finally {
      [devAdmin, devAndi, devBudi, devCitra].forEach(d => {
        try { d.ctx.shStop(); } catch (e) {}
        try { if (d.ctx._mutPollT) clearInterval(d.ctx._mutPollT); } catch (e) {}
      });
    }
  });

  await test('Reg-17 (Boot Splash, Loading/Empty States, Recovery Banner & Stacked Toasts)', () => {
    const html = readRel('index.html');
    assert.ok(html.includes('id="app-boot-splash"'), 'index.html harus punya #app-boot-splash untuk first paint');
    assert.ok(html.includes('id="toast" class="toast-stack"'), 'index.html harus punya .toast-stack pada #toast');
    assert.ok(!html.includes('>Belum dipilih<'), 'HTML awal Home tidak boleh menampilkan "Belum dipilih" sebelum sync selesai');

    const { ctx, ensureEl } = createAppSandbox({
      localStorage: { sto_auth_token: 'tok-1', sto_auth_username: 'andi', sto_auth_role: 'operator' }
    });

    // 1. Boot splash transition
    const sp = ensureEl('app-boot-splash');
    ctx.setAppBootStatus('Memuat daftar gudang...');
    assert.strictEqual(ensureEl('app-boot-msg').textContent, 'Memuat daftar gudang...');
    ctx.finishAppBootSplash();
    assert.ok(sp.classList.contains('is-leaving'), 'finishAppBootSplash harus menandai splash is-leaving');

    // 2. While _pullAccountsInFlight active & accounts empty -> NO premature "Belum ada gudang"
    vm.runInContext(`_pullAccountsInFlight = Promise.resolve({ ok: true });`, ctx);
    assert.strictEqual(ctx.isWarehouseBootSyncing(), true);

    ctx.renderAccountsList();
    assert.ok(ensureEl('accounts-list').innerHTML.includes('skeleton-card'), 'Kelola Gudang harus tampil skeleton saat sync berjalan');
    assert.ok(!ensureEl('accounts-list').innerHTML.includes('Belum ada gudang'));

    ctx.renderHomeRecentList([]);
    assert.ok(ensureEl('home-recent-list').innerHTML.includes('skeleton-card'), 'Home recent harus tampil skeleton saat sync berjalan');

    ctx.enterDashboardPage();
    assert.ok(ensureEl('dashboard-root').innerHTML.includes('skeleton-kpi-grid'), 'Dashboard harus tampil skeleton KPI saat daftar gudang masih disinkron');
    assert.ok(!ensureEl('dashboard-root').innerHTML.includes('Belum ada gudang terdaftar'));

    ctx.enterHistoryPage();
    assert.ok(ensureEl('history-list').innerHTML.includes('skeleton-card'), 'Riwayat harus tampil skeleton saat daftar gudang masih disinkron');

    vm.runInContext(`appState.auth.role = 'admin';`, ctx);
    ctx.enterMutasiPage();
    assert.ok(ensureEl('mut-root').innerHTML.includes('skeleton-card'), 'Mutasi harus tampil skeleton saat daftar gudang masih disinkron');
    vm.runInContext(`appState.auth.role = 'operator';`, ctx);

    ctx.renderSamplingGudangPicker(true);
    assert.ok(ensureEl('sampling-gudang-picker').innerHTML.includes('skeleton-card'), 'Sampling picker harus tampil skeleton saat daftar gudang masih disinkron');

    // After sync resolves empty -> proper empty states render
    vm.runInContext(`_pullAccountsInFlight = null;`, ctx);
    ctx.renderAccountsList();
    assert.ok(ensureEl('accounts-list').innerHTML.includes('Belum ada gudang'));

    // History missing cloud URL shows setup state instead of blank page
    vm.runInContext(`appState.currentAccount = { id: 'a1', name: 'Gudang A', sheetName: 'Gudang_A' }; appState.config.cloudSyncUrl = '';`, ctx);
    ctx.enterHistoryPage();
    assert.ok(ensureEl('history-list').innerHTML.includes('Sinkronisasi Cloud belum diatur'), 'Riwayat tanpa cloudSyncUrl harus tampil empty state informatif, bukan blank');

    // 3. Stacked dismissible toast center (duplicate collapse + cap 3 + manual dismiss)
    const toastRoot = ensureEl('toast');
    const id1 = ctx.showToast('Sesi dimulai', 'success');
    const id1Dup = ctx.showToast('Sesi dimulai', 'success');
    assert.strictEqual(id1, id1Dup, 'Toast identik aktif harus digabung (tidak dobel)');
    ctx.showToast('Peringatan stok', 'warn');
    ctx.showToast('Simpan gagal', 'error');
    ctx.showToast('Info baru', 'info');
    assert.strictEqual(toastRoot.children.length, 3, 'Tumpukan toast dibatasi maksimal 3 item aktif');
    assert.ok(toastRoot.children[2].innerHTML.includes('data-act="dismiss-toast"'), 'Toast harus punya tombol tutup delegasi');
    ctx.dismissToast(toastRoot.children[2].dataset.toastId);
    assert.ok(toastRoot.children[2].classList.contains('is-leaving'), 'dismissToast harus memicu animasi keluar');

    // 4. Offline -> online recovery banner
    const banner = ensureEl('offline-banner');
    Object.defineProperty(ctx.navigator, 'onLine', { configurable: true, get: () => false });
    ctx.updateConnectionBanner();
    assert.ok(banner.classList.contains('is-visible') && !banner.classList.contains('is-online'));
    Object.defineProperty(ctx.navigator, 'onLine', { configurable: true, get: () => true });
    ctx.updateConnectionBanner();
    assert.ok(banner.classList.contains('is-visible') && banner.classList.contains('is-online'), 'Saat kembali online banner harus tampilkan status pemulihan singkat');
  });

  await test('Reg-18 (Mass-Readiness P1): 30-min token cache, adminResetUserPassword + token revocation, StoSharedDB IDB & migration, Reset PW UI', async () => {
    // 1. Backend: 30-min token cache (warmed on login) & adminResetUserPassword revokes active tokens
    const { gasCtx } = createGasHarness({
      _Users: [
        ['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'],
        ['admin', '', '', 'admin', true, '2026-12-01T00:00:00Z'],
        ['budi', '', '', 'operator', true, '2026-12-01T00:00:00Z']
      ]
    });
    vm.runInContext(`
      (() => {
        const sh = getSS().getSheetByName('_Users');
        const s1 = genSalt(); sh.getRange(2, 2).setValue(hashPw('AdminPass123', s1)); sh.getRange(2, 3).setValue(s1);
        const s2 = genSalt(); sh.getRange(3, 2).setValue(hashPw('BudiPass123', s2)); sh.getRange(3, 3).setValue(s2);
      })()
    `, gasCtx);

    assert.ok(vm.runInContext('TOKEN_CACHE_TTL_SEC', gasCtx) >= 1800, 'Token cache TTL minimal 30 menit (1800 detik)');

    const adminLogin = JSON.parse(gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username: 'admin', password: 'AdminPass123' }) } }).getContent());
    const budiLogin = JSON.parse(gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username: 'budi', password: 'BudiPass123' }) } }).getContent());
    assert.strictEqual(adminLogin.ok, true);
    assert.strictEqual(budiLogin.ok, true);

    // Cache should already be warmed immediately on login
    const warmedCache = vm.runInContext(`CacheService.getScriptCache().get('tok_' + ${JSON.stringify(budiLogin.token)})`, gasCtx);
    assert.ok(warmedCache, 'Token cache harus langsung terisi saat login');

    // Non-admin blocked from resetting passwords
    const nonAdminReset = JSON.parse(gasCtx.doPost({
      postData: { contents: JSON.stringify({ action: 'adminResetUserPassword', token: budiLogin.token, targetUsername: 'admin', newPassword: 'HackPassword99' }) }
    }).getContent());
    assert.strictEqual(nonAdminReset.ok, false);
    assert.strictEqual(nonAdminReset.code, 'FORBIDDEN');

    // Admin resets budi password -> old token revoked immediately & new password works
    const resetRes = JSON.parse(gasCtx.doPost({
      postData: { contents: JSON.stringify({ action: 'adminResetUserPassword', token: adminLogin.token, targetUsername: 'budi', newPassword: 'BudiBaru2026' }) }
    }).getContent());
    assert.strictEqual(resetRes.ok, true);
    assert.strictEqual(resetRes.revokedTokens, 1);

    const staleReq = JSON.parse(gasCtx.doPost({
      postData: { contents: JSON.stringify({ action: 'getConfig', token: budiLogin.token }) }
    }).getContent());
    assert.strictEqual(staleReq.ok, false);
    assert.strictEqual(staleReq.code, 'AUTH_EXPIRED', 'Token lama budi wajib ditolak setelah password direset');

    const oldPwRetry = JSON.parse(gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username: 'budi', password: 'BudiPass123' }) } }).getContent());
    assert.strictEqual(oldPwRetry.ok, false);
    const newPwLogin = JSON.parse(gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username: 'budi', password: 'BudiBaru2026' }) } }).getContent());
    assert.strictEqual(newPwLogin.ok, true);

    // 2. Frontend: StoSharedDB migrates legacy localStorage sto_shq_* & keeps new writes out of localStorage
    const legacyEntry = [{ eid: 'e_leg_1', code: 'SKU-LEG', qty: 9, op: 'budi', ts: '2026-12-11T10:00:00Z' }];
    let resetApiBody = null;
    const { ctx, ensureEl, lsStore } = createAppSandbox({
      localStorage: {
        sto_auth_token: 'adm-tok',
        sto_auth_username: 'admin',
        sto_auth_role: 'admin',
        'sto_shq_SH-MIG_budi': JSON.stringify(legacyEntry)
      },
      fetch: async (_u, init) => {
        const body = JSON.parse(init.body);
        if (body.action === 'adminResetUserPassword') {
          resetApiBody = body;
          return { ok: true, json: async () => ({ ok: true, username: body.targetUsername, revokedTokens: 1 }) };
        }
        return { ok: true, json: async () => ({ ok: true, logs: [] }) };
      }
    });
    await vm.runInContext(`StoSharedDB.preload()`, ctx);
    assert.strictEqual(lsStore.has('sto_shq_SH-MIG_budi'), false, 'Data legacy sto_shq_* harus dihapus dari localStorage setelah migrasi ke IndexedDB');
    const migrated = vm.runInContext(`StoSharedDB.getJson('sto_shq_SH-MIG_budi', [])`, ctx);
    assert.strictEqual(migrated.length, 1);
    assert.strictEqual(migrated[0].code, 'SKU-LEG');
    assert.strictEqual(vm.runInContext(`StoSharedDB.getPendingCountForUser('budi')`, ctx), 1);

    await vm.runInContext(`
      (() => {
        appState.auth = { token: 'adm-tok', username: 'budi', role: 'operator' };
        SH = { sid: 'SH-IDB', entries: new Map(), queue: new Map(), annotations: new Map(), master: [] };
        SH.queue.set('e1', { eid: 'e1', code: 'SKU-1', qty: 5, op: 'budi' });
        shPersistQueue();
        SH.annotations.set('k1', { reasonCode: 'Selisih Kemasan' });
        shSaveAnn();
      })()
    `, ctx);
    assert.strictEqual(lsStore.has('sto_shq_SH-IDB_budi'), false, 'Antrean baru Sesi Bersama tidak boleh membebani localStorage');
    assert.strictEqual(lsStore.has('sto_shann_SH-IDB_budi'), false, 'Anotasi Sesi Bersama tidak boleh membebani localStorage');
    assert.strictEqual(vm.runInContext(`StoSharedDB.getJson('sto_shq_SH-IDB_budi', []).length`, ctx), 1);

    // 3. Frontend UI: renderAdminUsers renders Reset PW button & submitResetPassword validates/calls API
    vm.runInContext(`appState.auth = { token: 'adm-tok', username: 'admin', role: 'admin' };`, ctx);
    ctx.renderAdminUsers([{ username: 'budi', role: 'operator', active: true }]);
    const usersHtml = ensureEl('admin-users-list').innerHTML;
    assert.ok(usersHtml.includes('data-act="open-reset-pw"'), 'Kelola Operator wajib menampilkan tombol Reset PW');
    assert.ok(usersHtml.includes('data-user="budi"'));

    ctx.openResetPasswordModal('budi');
    assert.strictEqual(ensureEl('reset-pw-username').value, 'budi');
    ensureEl('reset-pw-new').value = 'PasswordBaru123';
    ensureEl('reset-pw-confirm').value = 'PasswordBaru123';
    await ctx.submitResetPassword();
    assert.ok(resetApiBody && resetApiBody.targetUsername === 'budi' && resetApiBody.newPassword === 'PasswordBaru123');
    assert.strictEqual(ensureEl('modal-reset-pw').classList.contains('open'), false);
  });

  await test('Reg-19 (Counting Pace Analytics): rata-rata waktu per item & per lokasi in storage, Audit Report, & Dashboard', () => {
    const { ctx, ensureEl } = createAppSandbox();

    // 1. Direct helpers: formatPaceDurationId, calcCountingPaceMetrics, multi-session isolation, overnight gap cap
    const helperRes = vm.runInContext(`
      (() => {
        const pace1 = calcCountingPaceMetrics([{
          cutOffAt: '2026-12-10T09:00:00Z',
          tsList: ['2026-12-10T09:01:00Z', '2026-12-10T09:02:00Z', '2026-12-10T09:03:00Z', '2026-12-10T09:04:00Z'],
          itemCount: 4,
          locCount: 2
        }]);
        const multiPace = calcCountingPaceMetrics([
          {
            cutOffAt: '2026-12-01T09:00:00Z',
            tsList: ['2026-12-01T09:05:00Z', '2026-12-01T09:10:00Z'],
            itemCount: 2,
            locCount: 1
          },
          {
            cutOffAt: '2026-12-10T10:00:00Z',
            tsList: ['2026-12-10T10:05:00Z', '2026-12-10T10:10:00Z'],
            itemCount: 2,
            locCount: 1
          }
        ]);
        const singleNoCutoff = calcCountingPaceMetrics([{
          tsList: ['2026-12-10T09:01:00Z'],
          itemCount: 1,
          locCount: 1
        }]);
        return { pace1, multiPace, singleNoCutoff, fmt0: formatPaceDurationId(0) };
      })()
    `, ctx);

    assert.strictEqual(helperRes.pace1.activeMs, 240000);
    assert.strictEqual(helperRes.pace1.avgMsPerItem, 60000);
    assert.strictEqual(helperRes.pace1.avgPerItemLabel, '1 mnt');
    assert.strictEqual(helperRes.pace1.avgPerLocLabel, '2 mnt');
    assert.strictEqual(helperRes.multiPace.activeMs, 1200000); // 10m + 10m = 20m (NOT 9 days!)
    assert.strictEqual(helperRes.multiPace.avgPerItemLabel, '5 mnt');
    assert.strictEqual(helperRes.multiPace.avgPerLocLabel, '10 mnt');
    assert.strictEqual(helperRes.singleNoCutoff.hasMeasure, false);
    assert.strictEqual(helperRes.singleNoCutoff.avgPerItemLabel, '–');
    assert.strictEqual(helperRes.fmt0, '–');

    // 2. Audit Report (buildStoAuditData + renderStoAuditReport) & Dashboard (renderDashboard)
    const domRes = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'admin', role: 'admin' };
        appState.accounts = [{ id: 'g1', name: 'Gudang Pace', sheetName: 'Gudang_Pace' }];
        appState.rows = [
          { 'Material Code': 'P-1', 'Material Name': 'Baut', Lokasi: 'RAK-1', Unit: 'Pcs', stokSistem: 10, stokFisik: '' }
        ];
        updateStokFisik(0, 10);
        const hasStampedTs = !!appState.rows[0].countedAt;
        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;

        const rptRows = [
          { 'Material Code': 'M1', 'Material Name': 'Item 1', Lokasi: 'RAK-A', Unit: 'Pcs', stokSistem: 10, stokFisik: 10, countedBy: 'budi', countedAt: '2026-12-10T09:01:00Z' },
          { 'Material Code': 'M2', 'Material Name': 'Item 2', Lokasi: 'RAK-A', Unit: 'Pcs', stokSistem: 10, stokFisik: 10, countedBy: 'budi', countedAt: '2026-12-10T09:02:00Z' },
          { 'Material Code': 'M3', 'Material Name': 'Item 3', Lokasi: 'RAK-B', Unit: 'Pcs', stokSistem: 10, stokFisik: 10, countedBy: 'sari', countedAt: '2026-12-10T09:04:00Z' },
          { 'Material Code': 'M4', 'Material Name': 'Item 4', Lokasi: 'RAK-B', Unit: 'Pcs', stokSistem: 10, stokFisik: 10, countedBy: 'sari', countedAt: '2026-12-10T09:06:00Z' }
        ];
        const rptMeta = { warehouseName: 'Gudang Pace', sheetName: 'Gudang_Pace', status: 'shared', blindMask: true, cutOffAt: '2026-12-10T09:00:00Z', updatedAt: '2026-12-10T09:06:00Z' };
        const audit = buildStoAuditData(rptRows, rptMeta);
        renderStoAuditReport('sd-body', rptRows, rptMeta, {});
        const rptHtml = document.getElementById('sd-body').innerHTML;

        _dash.warehouseKey = 'Gudang_Pace';
        _dash.f.scopeMode = 'latest';
        _dash.sessions = [
          { sessionId: 'S-PACE-1', sheetName: 'Gudang_Pace', status: 'final', dateKey: '2026-12-10', updatedAt: '2026-12-10T09:06:00Z', docConfig: { cutOffAt: '2026-12-10T09:00:00Z' } }
        ];
        _dash.cache.set('S-PACE-1', {
          sessionId: 'S-PACE-1', sheetName: 'Gudang_Pace', status: 'final', dateKey: '2026-12-10',
          updatedAt: '2026-12-10T09:06:00Z', docConfig: { cutOffAt: '2026-12-10T09:00:00Z' }, rows: rptRows
        });
        renderDashboard();
        const dashHtml = document.getElementById('dashboard-root').innerHTML;
        const copySummary = _dash.lastSummaryText || '';
        if (typeof stopSamplingVisibilityRefresh === 'function') stopSamplingVisibilityRefresh();
        if (typeof stopHomeLivePoll === 'function') stopHomeLivePoll();
        return { hasStampedTs, auditPace: audit.pace, rptHtml, dashHtml, copySummary };
      })()
    `, ctx);

    assert.strictEqual(domRes.hasStampedTs, true);
    assert.strictEqual(domRes.auditPace.activeMs, 360000); // 6 min
    assert.strictEqual(domRes.auditPace.avgPerItemLabel, '1 mnt 30 dtk'); // 360s / 4
    assert.strictEqual(domRes.auditPace.avgPerLocLabel, '3 mnt'); // 360s / 2
    assert.ok(domRes.rptHtml.includes('Rata-rata / Item: <b>1 mnt 30 dtk</b>'));
    assert.ok(domRes.rptHtml.includes('Rata-rata / Lokasi: <b>3 mnt</b>'));
    assert.ok(domRes.rptHtml.includes('Durasi 1 mnt (~30 dtk/item)')); // RAK-A local span
    assert.ok(domRes.dashHtml.includes('Rata-rata / Item: <b>1 mnt 30 dtk</b>'));
    assert.ok(domRes.dashHtml.includes('Rata-rata / Lokasi: <b>3 mnt</b>'));
    assert.ok(domRes.copySummary.includes('Rata-rata Hitung: 1 mnt 30 dtk/item · 3 mnt/lokasi'));
  });

  await test('Reg-20 (Operator Mutasi Guard): hides Mutasi nav/home CTA/ledger prompts for operator & preserves full access for admin', async () => {
    const html = readRel('index.html');
    const css = readRel('styles/app.css');
    assert.ok(/<button[^>]*class="bnav-item admin-only-flex"[^>]*data-page="page-mutasi"/.test(html), 'Nav Mutasi wajib memiliki admin-only-flex');
    assert.ok(/<button[^>]*class="home-cta-btn admin-only-flex"[^>]*data-page="page-mutasi"/.test(html), 'Tombol Home Catat Mutasi wajib memiliki admin-only-flex');
    assert.ok(/<div id="home-mutasi-slot" class="admin-only"><\/div>/.test(html), 'Slot Buku Mutasi Home wajib memiliki class admin-only');
    assert.ok(css.includes('body:not(.is-admin) .bottom-nav{grid-template-columns:repeat(4,minmax(0,1fr))}'));
    assert.ok(css.includes('body:not(.is-admin) .home-cta-row{grid-template-columns:1fr}'));

    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('page-home');
    ensureEl('page-mutasi');

    // Operator: body not is-admin, home-mutasi-slot stays empty, showPage('page-mutasi') redirects to page-home, item detail hides smp-ledger-box
    vm.runInContext(`
      appState.auth = { token: 't', username: 'budi', role: 'operator' };
      appState.currentAccount = { id: 'a1', name: 'Gudang 1', sheetName: 'Gudang_1' };
      appState.rows = [{ 'Material Code': 'SKU-1', 'Material Name': 'Item 1', Lokasi: 'R1', stokSistem: 10, stokMaster: 5, mutCount: 1, mutNet: 5, mutSummary: '+5 IN', stokFisik: '' }];
      syncRoleBodyClass();
      showPage('page-mutasi');
    `, ctx);
    await ctx.renderHomeMutasiSlot(false);
    await ctx.enterMutasiPage();
    assert.strictEqual(vm.runInContext(`document.body.classList.contains('is-admin')`, ctx), false);
    assert.strictEqual(ensureEl('page-mutasi').classList.contains('active'), false);
    assert.strictEqual(ensureEl('home-mutasi-slot').innerHTML, '');
    const opItemDetail = vm.runInContext(`renderItemDetailPanel(0)`, ctx);
    assert.strictEqual(opItemDetail.includes('smp-ledger-box'), false);

    // Admin: body gets is-admin, home-mutasi-slot renders Buku Mutasi, page-mutasi opens, item detail keeps ledger box
    vm.runInContext(`
      appState.auth = { token: 't', username: 'admin', role: 'admin' };
      syncRoleBodyClass();
      showPage('page-mutasi');
    `, ctx);
    await ctx.renderHomeMutasiSlot(false);
    assert.strictEqual(vm.runInContext(`document.body.classList.contains('is-admin')`, ctx), true);
    assert.strictEqual(ensureEl('page-mutasi').classList.contains('active'), true);
    assert.ok(ensureEl('home-mutasi-slot').innerHTML.includes('Buku Mutasi'));
    const admItemDetail = vm.runInContext(`renderItemDetailPanel(0)`, ctx);
    assert.strictEqual(admItemDetail.includes('smp-ledger-box'), true);
    if (typeof ctx.stopSamplingVisibilityRefresh === 'function') ctx.stopSamplingVisibilityRefresh();
    if (typeof ctx.stopHomeLivePoll === 'function') ctx.stopHomeLivePoll();
  });

  await test('Reg-21 (Smooth STO Progress Animation): immediate progress update, advance glow class, fractional width & CSS transitions', () => {
    const css = readRel('styles/app.css');
    assert.ok(css.includes('@keyframes progAdvanceSweep'), 'CSS harus mendefinisikan @keyframes progAdvanceSweep');
    assert.ok(css.includes('transition:width .52s cubic-bezier(.22,1,.36,1)'), 'CSS .smp-prog-fill harus punya transisi width halus');
    assert.ok(css.includes('transition:width .46s cubic-bezier(.22,1,.36,1)'), 'CSS .smp-zone-meter>i harus punya transisi width halus');

    const { ctx, ensureEl } = createAppSandbox();
    const fillEl = ensureEl('smp-prog-fill');
    const trackEl = ensureEl('smp-prog-track');
    fillEl.parentElement = trackEl;
    const lblEl = ensureEl('smp-prog-label');

    vm.runInContext(`
      appState.auth = { token: 't', username: 'budi', role: 'operator' };
      appState.sessionId = 'S-ANIM-1';
      appState.rows = [
        { 'Material Code': 'A1', 'Material Name': 'Item 1', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 5, stokFisik: '' },
        { 'Material Code': 'A2', 'Material Name': 'Item 2', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 5, stokFisik: '' },
        { 'Material Code': 'A3', 'Material Name': 'Item 3', Lokasi: 'R2', Unit: 'Pcs', stokSistem: 5, stokFisik: '' }
      ];
      updateSamplingStatsUi(appState.rows);
    `, ctx);

    assert.strictEqual(fillEl.style.width, '0%');
    assert.strictEqual(fillEl.classList.contains('is-advancing'), false, 'Render awal sesi tidak boleh memicu is-advancing');

    vm.runInContext(`updateStokFisik(0, 5);`, ctx);
    assert.strictEqual(fillEl.style.width, '33.3%');
    assert.strictEqual(fillEl.classList.contains('is-advancing'), true, 'Menyelesaikan hitungan item harus memicu kelas is-advancing secara langsung');
    assert.strictEqual(trackEl.classList.contains('is-advancing'), true);
    assert.strictEqual(lblEl.textContent, '33% selesai (1/3)');

    // Complete remaining items -> reaches 100% done state
    vm.runInContext(`updateStokFisik(1, 5); updateStokFisik(2, 5);`, ctx);
    assert.strictEqual(fillEl.style.width, '100%');
    assert.strictEqual(fillEl.classList.contains('done'), true);
    assert.strictEqual(trackEl.classList.contains('is-done'), true);

    vm.runInContext(`
      clearTimeout(_progAdvanceTimer);
      clearTimeout(_localTimer);
      clearTimeout(samplingSaveTimer);
      _savePending = false;
    `, ctx);
  });

  await test('Reg-22 (Batchless Master + Batch Field Counting): core eval, Mode Daftar/Jalan, Sesi Bersama & Code.gs, Audit/PDF/Excel/ERP, Dashboard & Blind Count', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    const pdfTexts = [];
    const xlsxBooks = [];
    ctx.jspdf = {
      jsPDF: function MockPdf() {
        return {
          internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
          setFont() {}, setFontSize() {}, setTextColor() {}, setFillColor() {}, setDrawColor() {},
          rect() {}, roundedRect() {}, line() {}, getTextWidth: (s) => String(s || '').length * 1.5,
          text(t) { pdfTexts.push(String(t)); },
          addPage() {},
          getNumberOfPages: () => 1,
          setPage() {},
          save() {}
        };
      }
    };
    ctx.XLSX = {
      utils: {
        book_new: () => ({ SheetNames: [], Sheets: {} }),
        aoa_to_sheet: (aoa) => ({ aoa }),
        book_append_sheet: (wb, ws, n) => { wb.SheetNames.push(n); wb.Sheets[n] = ws; }
      },
      writeFile: (wb, fn) => xlsxBooks.push({ wb, fn })
    };

    // 1. Mixed warehouse: SKU-A (batchless across R1=60, R2=40) + SKU-B (has master batches B-A=50, B-B=50)
    const walkRes = await vm.runInContext(`
      (async () => {
        appState.auth = { token: 't', username: 'budi', role: 'operator' };
        appState.accounts = [{ id: 'g1', name: 'Gudang Batchless', sheetName: 'Gudang_BL' }];
        appState.currentAccount = appState.accounts[0];
        appState.sessionId = 'S-BL-1';
        appState.sessionDocConfig = { status: 'draft', tolerancePercent: 2, blindCount: false };
        appState.rows = [
          { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R1', Batch: '', Unit: 'Pcs', stokSistem: 60, stokFisik: '' },
          { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R2', Batch: '', Unit: 'Pcs', stokSistem: 40, stokFisik: '' },
          { 'Material Code': 'SKU-B', 'Material Name': 'Mur Karet', Lokasi: 'R1', Batch: 'B-A', Unit: 'Pcs', stokSistem: 50, stokFisik: 50 },
          { 'Material Code': 'SKU-B', 'Material Name': 'Mur Karet', Lokasi: 'R1', Batch: 'B-B', Unit: 'Pcs', stokSistem: 50, stokFisik: 50 }
        ];
        invalidateGroups();

        // Mode Jalan: enter B-01=60 & B-02=40 at R1 (relocated from R2 into R1, both with distinct batches)
        walkMode = true;
        walkSel = { code: 'SKU-A', name: 'Baut Baja', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-01';
        document.getElementById('wk-lok').value = 'R1';
        document.getElementById('wk-qty').value = '60';
        await walkSave();

        walkSel = { code: 'SKU-A', name: 'Baut Baja', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-02';
        document.getElementById('wk-lok').value = 'R1';
        document.getElementById('wk-qty').value = '40';
        await walkSave();

        const units = evalUnits(appState.rows, 2);
        const ira = computeIRA(appState.rows, 2, units);
        const prog = computeRakProgress(appState.rows);
        const sc = scopedCounts(appState.rows);
        const sm = sessionSummary(appState.rows, 2);
        const hintHtml = (() => {
          walkSel = { code: 'SKU-A', name: 'Baut Baja', spek: '', unit: 'Pcs', supplier: '' };
          document.getElementById('wk-batch').value = 'B-03';
          walkBatchHint();
          return document.getElementById('wk-bhint').innerHTML;
        })();

        // Mode Daftar rendering: collapsed 1 card per SKU-A + expanded breakdown
        walkMode = false;
        renderSamplingList();
        const collapsedHtml = document.getElementById('sampling-list').innerHTML;
        const gkA = materialGroupKey(appState.rows[0], 0);
        expandedGroups.add(gkA);
        renderSamplingList();
        const expandedHtml = document.getElementById('sampling-list').innerHTML;
        const wkLogHtml = (() => {
          renderWalkLog();
          return document.getElementById('wk-log').innerHTML;
        })();

        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return {
          rowCount: appState.rows.length,
          unitsCount: units.length,
          skuAUnit: units.find(u => u.r['Material Code'] === 'SKU-A'),
          ira,
          prog,
          sc,
          sm,
          hintHtml,
          collapsedHtml,
          expandedHtml,
          wkLogHtml
        };
      })()
    `, ctx);

    assert.strictEqual(walkRes.rowCount, 6, 'Walk Mode wajib membuat 2 baris baru B-01 & B-02 tanpa menimpa baris master');
    assert.strictEqual(walkRes.unitsCount, 3, 'SKU-A digabung jadi 1 unit, SKU-B tetap 2 unit terpisah per batch');
    assert.strictEqual(walkRes.skuAUnit.r.stokSistem, 100);
    assert.strictEqual(walkRes.skuAUnit.r.stokFisik, 100);
    assert.strictEqual(walkRes.skuAUnit.c.status, 'match');
    assert.strictEqual(walkRes.ira.ira, 100);
    assert.strictEqual(walkRes.sm.counted, 3);
    assert.strictEqual(walkRes.sm.pending, 0);
    assert.strictEqual(walkRes.prog.doneRacks, 2, 'Semua rak master tanpa batch (R1 & R2) terhitung selesai saat batch fisik selesai');
    assert.strictEqual(walkRes.sc.pending, 0);
    assert.ok(walkRes.hintHtml.includes('digabung ke total kode barang ini'));
    assert.ok(walkRes.collapsedHtml.includes('Buka rincian') || walkRes.collapsedHtml.includes('2 batch'));
    assert.ok(walkRes.expandedHtml.includes('Gabungan Barang:') && walkRes.expandedHtml.includes('Master Tanpa Batch · Digabung'));
    assert.ok(walkRes.wkLogHtml.includes('B-01') && walkRes.wkLogHtml.includes('B-02'));

    // 2. Mode Daftar "+ Tambah Batch Baru" preserves batchless master + sums cleanly
    const listAddRes = vm.runInContext(`
      (() => {
        appState.rows = [
          { 'Material Code': 'SKU-L', 'Material Name': 'Oli Mesin', Lokasi: 'R-OLI', Batch: '', Unit: 'Ltr', stokSistem: 50, stokFisik: '' }
        ];
        invalidateGroups();
        addNewBatchForGroup(0);
        appState.rows[1]['Batch'] = 'LOT-1';
        appState.rows[1]['Lokasi'] = 'R-OLI';
        appState.rows[1].stokFisik = 20;
        addNewBatchForGroup(0);
        appState.rows[2]['Batch'] = 'LOT-2';
        appState.rows[2]['Lokasi'] = 'R-OLI';
        appState.rows[2].stokFisik = 30;
        invalidateGroups();
        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        const u = evalUnits(appState.rows, 2);
        return { len: u.length, sis: u[0].r.stokSistem, fis: u[0].r.stokFisik, status: u[0].c.status };
      })()
    `, ctx);
    assert.strictEqual(listAddRes.len, 1);
    assert.strictEqual(listAddRes.sis, 50);
    assert.strictEqual(listAddRes.fis, 50);
    assert.strictEqual(listAddRes.status, 'match');

    // 3. Audit Report + PDF + Excel (2 sheets) + ERP Reconcile + Dashboard + Blind Count
    const reportRows = [
      { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R1', Batch: '', Unit: 'Pcs', stokSistem: 60, stokMaster: 60, stokFisik: '' },
      { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R2', Batch: '', Unit: 'Pcs', stokSistem: 40, stokMaster: 40, stokFisik: '' },
      { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R1', Batch: 'B-01', Unit: 'Pcs', stokSistem: 0, stokMaster: 0, stokFisik: 60, rakAdded: true, countedBy: 'budi', countedAt: '2026-12-12T08:00:00Z' },
      { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R1', Batch: 'B-02', Unit: 'Pcs', stokSistem: 0, stokMaster: 0, stokFisik: 40, rakAdded: true, countedBy: 'budi', countedAt: '2026-12-12T08:01:00Z' }
    ];
    vm.runInContext(`appState.rows = ${JSON.stringify(reportRows)}; invalidateGroups();`, ctx);
    const audit = vm.runInContext(`buildStoAuditData(appState.rows, { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'final', operator: 'budi' })`, ctx);
    assert.strictEqual(audit.itemSummaries.length, 1);
    assert.strictEqual(audit.itemSummaries[0].sistem, 100);
    assert.strictEqual(audit.itemSummaries[0].fisik, 100);
    assert.strictEqual(audit.itemSummaries[0].selisih, 0);
    assert.strictEqual(audit.itemSummaries[0].statusKey, 'match');
    assert.strictEqual(audit.itemSummaries[0].batchLabel, 'B-01, B-02');
    assert.strictEqual(audit.counts.pending, 0);
    assert.strictEqual(audit.items[0].isBatchlessMasterCovered, true);
    assert.strictEqual(audit.items[0].notFoundAtLoc, false);

    ctx.renderStoAuditReport('sd-body', vm.runInContext(`appState.rows`, ctx), { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'final' }, {});
    const rptCollapsedHtml = ensureEl('sd-body').innerHTML;
    assert.ok(rptCollapsedHtml.includes('Ringkasan Evaluasi per Barang (SKU)'));
    assert.ok(rptCollapsedHtml.includes('B-01, B-02'));
    assert.ok(!rptCollapsedHtml.includes('Master tanpa batch (digabung ke rincian batch)'), 'Rincian baris tidak boleh muncul ganda sebelum barang diklik');
    ctx.toggleStoReportSku('sd-body', audit.itemSummaries[0].key);
    const rptExpandedHtml = ensureEl('sd-body').innerHTML;
    assert.ok(rptExpandedHtml.includes('Master tanpa batch (digabung ke rincian batch)'), 'Saat SKU diklik, rincian batch/rak terbuka di dalam baris SKU');

    await ctx.exportPdf(vm.runInContext(`appState.rows`, ctx), { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'final' });
    assert.ok(pdfTexts.some(t => t.includes('1. Ringkasan Evaluasi per Barang (SKU)')));
    assert.ok(pdfTexts.some(t => t.includes('2. Rincian per Batch & Lokasi')));
    assert.ok(pdfTexts.includes('B-01, B-02'));

    await ctx.exportExcel(vm.runInContext(`appState.rows`, ctx), { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'final' });
    await ctx.exportErpReconciliationExcel(vm.runInContext(`appState.rows`, ctx), { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'final' });
    assert.strictEqual(xlsxBooks[0].wb.SheetNames[0], 'Ringkasan per Barang');
    assert.strictEqual(xlsxBooks[0].wb.SheetNames[1], 'Rincian Batch & Lokasi');
    assert.strictEqual(xlsxBooks[1].wb.Sheets['Usulan Adjustment ERP'].aoa.slice(4).length, 0, 'Total fisik == total master sehingga tidak ada baris adjustment ERP palsu (-100)');

    // Dashboard Operational Model for batchless multi-rack item
    const dashRes = vm.runInContext(`
      (() => {
        const auditItems = buildStoAuditData(appState.rows, { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'final', operator: 'budi' }).items;
        const m = dashBuildOperationalModel(auditItems.map((it, idx) => ({ ...it, _rawRow: appState.rows[idx], sessionId: 'S-BL-1', sessionStatus: 'final' })), { blindContext: false });
        return { sku: m.items[0], kpis: m.kpis };
      })()
    `, ctx);
    assert.strictEqual(dashRes.sku.itemStatus, 'COUNTED_WITH_QTY');
    assert.strictEqual(dashRes.sku.totalSistem, 100);
    assert.strictEqual(dashRes.sku.totalFisik, 100);
    assert.strictEqual(dashRes.sku.netSelisih, 0);
    assert.strictEqual(dashRes.kpis.uncountedBins, 0);
    assert.deepStrictEqual(Array.from(dashRes.sku.batches).sort(), ['B-01', 'B-02']);

    // Blind Count masking check on itemSummaries & Excel export
    const blindAudit = vm.runInContext(`buildStoAuditData(appState.rows, { warehouseName: 'Gudang Batchless', sheetName: 'Gudang_BL', status: 'draft', blindMask: true, operator: 'budi' })`, ctx);
    assert.strictEqual(blindAudit.itemSummaries[0].sistem, null);
    assert.strictEqual(blindAudit.itemSummaries[0].selisih, null);
    assert.strictEqual(blindAudit.itemSummaries[0].fisik, 100);
    assert.strictEqual(blindAudit.itemSummaries[0].statusKey, 'blind');

    // 4. Backend Code.gs: computeSessionStats + shBuildAuthoritativeRows + _Hasil_STO + client shRebuild
    const { gasCtx, ss } = createGasHarness({
      _Config: [['key', 'value'], ['blindCount', 'false'], ['tolerancePercent', '2'], ['requireTag', 'false']],
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt']],
      _Accounts: [['id', 'name', 'sheetName', 'createdAt', 'createdBy'], ['acc-bl', 'Gudang BL', 'Gudang_BL', '2026-12-10T00:00:00Z', 'admin']],
      Gudang_BL: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Unit', 'Supplier', 'Batch', 'Lokasi', 'Tanggal Kedatangan', 'Stok Inventory'],
        ['SKU-A', 'Baut Baja', 'M8', 'Pcs', 'Supp1', '', 'R1', '', 60],
        ['SKU-A', 'Baut Baja', 'M8', 'Pcs', 'Supp1', '', 'R2', '', 40]
      ],
      _Counts: [
        ['entryId', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'deviceId', 'deleted', 'op', 'ts', 'tagNo'],
        ['e1', 'SH-BL-1', 1, 'SKU-A', 'Baut Baja', 'M8', 'Pcs', 'Supp1', 'B-01', 'R1', 60, '', 'd1', 'no', 'budi', '2026-12-12T08:00:00Z', 'TAG-1'],
        ['e2', 'SH-BL-1', 2, 'SKU-A', 'Baut Baja', 'M8', 'Pcs', 'Supp1', 'B-02', 'R1', 40, '', 'd2', 'no', 'sari', '2026-12-12T08:01:00Z', 'TAG-2']
      ]
    });
    const gasRes = vm.runInContext(`
      (() => {
        const authRows = shBuildAuthoritativeRows('Gudang_BL', 'SH-BL-1', 2);
        const stats = computeSessionStats(authRows, 2);
        syncReadableSessionOutputs('FINAL_SH-BL-1', 'Gudang_BL', 'final', { operator: 'admin', tolerancePercent: 2, samplingType: 'shared' }, authRows, '2026-12-12T08:05:00Z', { operator: 'admin', samplingType: 'shared' });
        const resSheet = getSS().getSheetByName('_Hasil_STO');
        const resVals = resSheet ? resSheet.getDataRange().getValues() : [];
        return { authLen: authRows.length, authStatuses: authRows.map(r => r.status), stats, resRow: resVals[1] || [] };
      })()
    `, gasCtx);
    assert.strictEqual(gasRes.authLen, 4);
    assert.ok(gasRes.authStatuses.every(st => st === 'match'), 'Seluruh baris SKU-A (termasuk master R1/R2) dievaluasi match saat total fisik == total sistem');
    assert.strictEqual(gasRes.stats.total, 1);
    assert.strictEqual(gasRes.stats.counted, 1);
    assert.strictEqual(gasRes.stats.match, 1);
    assert.strictEqual(gasRes.stats.ira, 100);
    assert.strictEqual(gasRes.resRow[9], 'B-01, B-02', '_Hasil_STO wajib menggabungkan batch fisik ke kolom Batch');
    assert.strictEqual(gasRes.resRow[12], 100);
    assert.strictEqual(gasRes.resRow[13], 100);
    assert.strictEqual(gasRes.resRow[14], 0);

    // Client shRebuild consistency
    const shClientRes = vm.runInContext(`
      (() => {
        appState.shared = true;
        SH = {
          sid: 'SH-BL-C',
          master: [
            { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R1', Batch: '', Unit: 'Pcs', stokSistem: 60 },
            { 'Material Code': 'SKU-A', 'Material Name': 'Baut Baja', Lokasi: 'R2', Batch: '', Unit: 'Pcs', stokSistem: 40 }
          ],
          entries: new Map([
            ['e1', { eid: 'e1', code: 'SKU-A', name: 'Baut Baja', batch: 'B-01', lokasi: 'R1', qty: 60, op: 'budi', ts: '2026-12-12T08:00:00Z' }],
            ['e2', { eid: 'e2', code: 'SKU-A', name: 'Baut Baja', batch: 'B-02', lokasi: 'R1', qty: 40, op: 'sari', ts: '2026-12-12T08:01:00Z' }]
          ]),
          queue: new Map(),
          annotations: new Map(),
          recent: []
        };
        shRebuild();
        const sm = sessionSummary(appState.rows, 2);
        SH = null;
        appState.shared = false;
        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return { len: appState.rows.length, sm };
      })()
    `, ctx);
    assert.strictEqual(shClientRes.len, 4);
    assert.strictEqual(shClientRes.sm.total, 1);
    assert.strictEqual(shClientRes.sm.counted, 1);
    assert.strictEqual(shClientRes.sm.pending, 0);
    assert.strictEqual(shClientRes.sm.diffs.length, 0);
    assert.strictEqual(shClientRes.sm.ira, 100);

    // 5. Admin upload sum-by-item (aggregateMasterRowsByCode + onStdUploadSumToggle) + Operator quick batch entry
    const uploadAndOpRes = vm.runInContext(`
      (() => {
        const rawBatchRows = [
          { 'Material Code': 'SKU-SUM', 'Material Name': 'Mur M10', 'Spesifikasi': 'SS304', 'Kategori': 'Fastener', 'Batch': 'B-OLD1', 'Lokasi': 'R1', 'Stok Inventory': 60, 'Unit': 'Pcs', 'Supplier': 'S1' },
          { 'Material Code': 'SKU-SUM', 'Material Name': 'Mur M10', 'Spesifikasi': 'SS304', 'Kategori': 'Fastener', 'Batch': 'B-OLD2', 'Lokasi': 'R1', 'Stok Inventory': 40, 'Unit': 'Pcs', 'Supplier': 'S1' }
        ];
        _stdUploadState = {
          fileName: 'Master_Sum.xlsx',
          rawData: rawBatchRows,
          header: ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'],
          sumByCode: false
        };
        onStdUploadSumToggle(true);
        const uploaded = (appState.excelData || []).slice();
        resetUploadState();

        // Operator counts summed row in Mode Daftar: inline batch input + addNewBatchForGroup
        appState.shared = false;
        appState.rows = uploaded.map(r => ({ ...r, stokSistem: Number(r['Stok Inventory']) || 0, stokFisik: '' }));
        invalidateGroups();
        const qHtml = renderQuickRow(0);
        updateItemField(0, 'Batch', 'B-01');
        updateStokFisik(0, '60');
        addNewBatchForGroup(0);
        const newRowLok = appState.rows[1]['Lokasi'];
        updateItemField(1, 'Batch', 'B-02');
        updateStokFisik(1, '40');
        const iraAfter = computeIRA(appState.rows, 2);
        const evalAfter = evalUnits(appState.rows, 2);

        // Sesi Bersama Mode Daftar: commitItemField migrates entry when Batch is edited after Qty
        appState.shared = true;
        const meName = shMe() || 'budi';
        if (!appState.auth.username) appState.auth.username = meName;
        SH = {
          sid: 'SH-SUM-1',
          master: uploaded.map(r => ({ ...r, stokSistem: Number(r['Stok Inventory']) || 0 })),
          entries: new Map(),
          queue: new Map(),
          annotations: new Map(),
          recent: []
        };
        const initEid = shEid(meName, 'SKU-SUM', '', 'R1');
        SH.entries.set(initEid, { eid: initEid, code: 'SKU-SUM', name: 'Mur M10', batch: '', lokasi: 'R1', qty: 60, op: meName, ts: '2026-12-12T08:00:00Z' });
        shRebuild();
        const shIdx = appState.rows.findIndex(x => x['Material Code'] === 'SKU-SUM' && Number(x.stokFisik) === 60);
        updateItemField(shIdx, 'Batch', 'B-01');
        commitItemField(shIdx, 'Batch', 'B-01');
        const migratedEntry = SH.entries.get(shEid(meName, 'SKU-SUM', 'B-01', 'R1'));
        const oldEntry = SH.entries.get(initEid);
        SH = null;
        appState.shared = false;
        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return {
          uploadedLen: uploaded.length,
          uploadedBatch: uploaded[0]['Batch'],
          uploadedStok: uploaded[0]['Stok Inventory'],
          hasQBatch: qHtml.includes('smp-qbatch-0') && qHtml.includes('add-new-batch'),
          newRowLok,
          iraAfter,
          evalStatus: evalAfter[0] ? evalAfter[0].c.status : '',
          evalSelisih: evalAfter[0] ? evalAfter[0].c.selisih : null,
          migratedBatch: migratedEntry ? migratedEntry.batch : '',
          migratedQty: migratedEntry ? migratedEntry.qty : -1,
          oldDeleted: !!(oldEntry && oldEntry.del)
        };
      })()
    `, ctx);
    assert.strictEqual(uploadAndOpRes.uploadedLen, 1);
    assert.strictEqual(uploadAndOpRes.uploadedBatch, '');
    assert.strictEqual(uploadAndOpRes.uploadedStok, 100);
    assert.strictEqual(uploadAndOpRes.hasQBatch, true);
    assert.strictEqual(uploadAndOpRes.newRowLok, 'R1');
    assert.strictEqual(uploadAndOpRes.iraAfter.total, 1);
    assert.strictEqual(uploadAndOpRes.iraAfter.counted, 1);
    assert.strictEqual(uploadAndOpRes.iraAfter.ira, 100);
    assert.strictEqual(uploadAndOpRes.evalStatus, 'match');
    assert.strictEqual(uploadAndOpRes.evalSelisih, 0);
    assert.strictEqual(uploadAndOpRes.migratedBatch, 'B-01');
    assert.strictEqual(uploadAndOpRes.migratedQty, 60);
    assert.strictEqual(uploadAndOpRes.oldDeleted, true);
  });

  await test('Reg-23 (Navbar UI/UX & Active Parent Mapping): grouped sidebar without upload item, upload inside settings, rail user card sync, and subpage parent active highlight', () => {
    const html = readRel('index.html');
    const css = readRel('styles/app.css');
    const navMatch = html.match(/<nav class="bottom-nav"[\s\S]*?<\/nav>/);
    const settingsMatch = html.match(/<div id="page-settings"[\s\S]*?<div id="page-admin-users"/);
    const uploadMatch = html.match(/<div id="page-upload"[\s\S]*?<div id="upload-admin-note"/);
    assert.ok(html.includes('class="rail-group-label"'), 'Sidebar wajib memiliki label grup Kelola & Sistem');
    assert.ok(navMatch && !/data-page="page-upload"/.test(navMatch[0]), 'Navbar Admin tidak boleh menampilkan tombol Upload');
    assert.ok(settingsMatch && /data-page="page-upload"/.test(settingsMatch[0]), 'Menu Pengaturan wajib memuat tombol Upload Data Barang untuk Admin');
    assert.ok(uploadMatch && !uploadMatch[0].includes('topbar-root') && uploadMatch[0].includes('data-page="page-settings"'), 'Subpage Upload wajib memiliki tombol Kembali ke Pengaturan');
    assert.ok(html.includes('id="rail-user-btn"') && html.includes('data-page="page-settings"'), 'Sidebar footer wajib memiliki kartu akun pengguna');
    assert.ok(css.includes('.topbar.subpage-topbar.topbar-root .btn-back{display:none}'), 'Desktop >=768px wajib menyembunyikan tombol Kembali redundan pada halaman root');

    const { ctx, ensureEl } = createAppSandbox();
    const bnavHome = ensureEl('__bnav_home', 'button');
    bnavHome.dataset.page = 'page-home';
    const bnavSettings = ensureEl('__bnav_settings', 'button');
    bnavSettings.dataset.page = 'page-settings';

    const res = vm.runInContext(`
      (() => {
        const origQsa = document.querySelectorAll;
        document.querySelectorAll = (sel) => {
          if (sel === '.bnav-item') return [
            document.getElementById('__bnav_home'),
            document.getElementById('__bnav_settings')
          ];
          return origQsa(sel);
        };
        appState.auth = { token: 't', username: 'Rina Admin', role: 'admin' };
        syncRoleBodyClass();
        const userAfterAdmin = {
          av: document.getElementById('rail-user-avatar').textContent,
          nm: document.getElementById('rail-user-name').textContent,
          rl: document.getElementById('rail-user-role').textContent
        };
        showPage('page-admin-users');
        const settingsActiveOnSub = document.getElementById('__bnav_settings').classList.contains('active');
        const userCardActiveOnSub = document.getElementById('rail-user-btn').classList.contains('active');
        showPage('page-upload');
        const settingsActiveOnUpload = document.getElementById('__bnav_settings').classList.contains('active');
        const userCardActiveOnUpload = document.getElementById('rail-user-btn').classList.contains('active');
        setDarkMode(true);
        const darkLabel = document.getElementById('rail-theme-btn').getAttribute('aria-label');
        setDarkMode(false);
        const lightLabel = document.getElementById('rail-theme-btn').getAttribute('aria-label');
        if (typeof stopSamplingVisibilityRefresh === 'function') stopSamplingVisibilityRefresh();
        if (typeof stopHomeLivePoll === 'function') stopHomeLivePoll();
        return { userAfterAdmin, settingsActiveOnSub, userCardActiveOnSub, settingsActiveOnUpload, userCardActiveOnUpload, darkLabel, lightLabel };
      })()
    `, ctx);

    assert.strictEqual(res.userAfterAdmin.av, 'RA');
    assert.strictEqual(res.userAfterAdmin.nm, 'Rina Admin');
    assert.strictEqual(res.userAfterAdmin.rl, 'Admin');
    assert.strictEqual(res.settingsActiveOnSub, true);
    assert.strictEqual(res.userCardActiveOnSub, true);
    assert.strictEqual(res.settingsActiveOnUpload, true);
    assert.strictEqual(res.userCardActiveOnUpload, true);
    assert.strictEqual(res.darkLabel, 'Pindah ke Mode Terang');
    assert.strictEqual(res.lightLabel, 'Pindah ke Mode Malam');
  });

  await test('Reg-24 (End-to-End UX, Smart Importer 3-Step, SKU-First Audit Drawer & Shared Team Readiness): verify plain labels, drawer expand/search, and sharedReady sync', async () => {
    const html = readRel('index.html');
    const css = readRel('styles/app.css');
    assert.ok(!html.includes('acc-bar-dot'), 'index.html tidak boleh memakai decorative bar dot');
    assert.ok(!css.includes('.home-wh-card::before'), 'app.css tidak boleh memakai decorative corner blob');
    assert.ok(html.includes('Hitung Stok (STO)'), 'Navbar & menu utama harus memakai istilah jelas Hitung Stok (STO)');
    assert.ok(html.includes('Dasbor Stok'), 'Menu dasbor harus memakai label Dasbor Stok');

    const { ctx, ensureEl } = createAppSandbox();
    const validDiv = ensureEl('upload-validation', 'div');
    const upBtn = ensureEl('upload-btn', 'button');
    const mw = ensureEl('upload-mode-wrap', 'div');

    // 1. formatVariancePlain helper checks
    assert.strictEqual(ctx.formatVariancePlain(0, 'Pcs', 'match'), 'Sesuai');
    assert.strictEqual(ctx.formatVariancePlain(5, 'Pcs', 'diff'), 'Lebih 5 Pcs');
    assert.strictEqual(ctx.formatVariancePlain(-3, 'Kg', 'recount'), 'Kurang 3 Kg');
    assert.strictEqual(ctx.formatVariancePlain(null, 'Pcs', 'pending'), '–');

    // 2. Smart Importer 3-step simplification: auto-collapse when complete, auto-open when missing required field
    vm.runInContext(`
      _smartImport = {
        fileName: 'Master_3Step.xlsx',
        sheetName: 'Sheet1',
        headerRowIndex: 0,
        rawHeaders: ['Kode', 'Nama', 'Batch', 'Lokasi', 'Stok', 'Satuan'],
        rawRows: [
          { Kode: 'SKU-1', Nama: 'Baut M8', Batch: 'B01', Lokasi: 'R-A1', Stok: 10, Satuan: 'Pcs' },
          { Kode: 'SKU-1', Nama: 'Baut M8', Batch: 'B02', Lokasi: 'R-A1', Stok: 15, Satuan: 'Pcs' }
        ],
        mapping: { 'Material Code': 'Kode', 'Material Name': 'Nama', Batch: 'Batch', Lokasi: 'Lokasi', 'Stok Inventory': 'Stok', Unit: 'Satuan' },
        options: { headerRowIndex: 0, sumByCode: false, defaultLokasi: '', defaultUnit: 'Pcs', includeZero: true, skipTotalSummary: true },
        diagnostics: { hasServCodes: false },
        presets: [],
        activePresetId: ''
      };
      refreshSmartImportView();
    `, ctx);
    const completeHtml = validDiv.innerHTML;
    assert.ok(completeHtml.includes('smap-step-num">1') && completeHtml.includes('smap-step-num">2') && completeHtml.includes('smap-step-num">3'));
    assert.ok(completeHtml.includes('data-opt="sumByCode"'), 'Opsi gabungkan batch harus langsung terlihat di Langkah 2');
    assert.ok(!completeHtml.includes('<details class="smap-adv" open>'), 'Mapping lanjutan tertutup otomatis bila kolom wajib sudah lengkap');

    vm.runInContext(`
      _smartImport.mapping['Unit'] = '';
      refreshSmartImportView();
    `, ctx);
    assert.ok(validDiv.innerHTML.includes('<details class="smap-adv" open>'), 'Mapping lanjutan terbuka otomatis bila kolom wajib belum terpetakan');
    vm.runInContext(`_smartImport = null; appState.excelData = null;`, ctx);
    assert.ok(upBtn && mw);

    // 3. SKU-first Audit Report expand/collapse + search child auto-expand + single-table contract
    const skuRows = [
      { 'Material Code': 'SKU-10', 'Material Name': 'Bearing SKF', Batch: 'B-X1', Lokasi: 'RAK-01', Unit: 'Pcs', stokSistem: 10, stokFisik: 10 },
      { 'Material Code': 'SKU-10', 'Material Name': 'Bearing SKF', Batch: 'B-X2', Lokasi: 'RAK-02', Unit: 'Pcs', stokSistem: 5, stokFisik: 7, tagNo: 'TAG-SPECIAL' },
      { 'Material Code': 'SKU-20', 'Material Name': 'Seal O-Ring', Batch: 'B-Y1', Lokasi: 'RAK-03', Unit: 'Pcs', stokSistem: 20, stokFisik: 20 }
    ];
    vm.runInContext(`appState.rows = ${JSON.stringify(skuRows)}; invalidateGroups();`, ctx);
    ctx.renderStoAuditReport('sd-body', vm.runInContext(`appState.rows`, ctx), { warehouseName: 'Gudang Utama', sheetName: 'Gudang_Utama', status: 'final', operator: 'budi' }, {});
    const initRpt = ensureEl('sd-body').innerHTML;
    assert.ok(initRpt.includes('Ringkasan Evaluasi per Barang (SKU)'));
    assert.ok(!initRpt.includes('Rincian Item per Batch &amp; Lokasi'), 'Tabel baris duplikat bawah tidak boleh dirender lagi');
    assert.ok(!initRpt.includes('sto-sku-detail-row'), 'Sebelum diklik, drawer anak belum terbuka');

    const sku10Key = vm.runInContext(`buildStoAuditData(appState.rows, { status: 'final' }).itemSummaries.find(s => s.kode === 'SKU-10').key`, ctx);
    const sku20Key = vm.runInContext(`buildStoAuditData(appState.rows, { status: 'final' }).itemSummaries.find(s => s.kode === 'SKU-20').key`, ctx);
    ctx.toggleStoReportSku('sd-body', sku10Key);
    const openedRpt = ensureEl('sd-body').innerHTML;
    assert.ok(openedRpt.includes('sto-sku-detail-row'), 'Klik SKU wajib membuka drawer rincian batch/rak');
    assert.ok(openedRpt.includes('Lebih 2 Pcs'), 'Selisih di laporan wajib memakai bahasa awam Lebih/Kurang');
    ctx.toggleStoReportSku('sd-body', sku20Key);
    const switchedRpt = ensureEl('sd-body').innerHTML;
    assert.ok(switchedRpt.includes('Rincian Batch &amp; Lokasi untuk <b>SKU-20</b>') && !switchedRpt.includes('Rincian Batch &amp; Lokasi untuk <b>SKU-10</b>'), 'Membuka SKU lain wajib melipat kembali SKU sebelumnya');

    ctx.toggleStoReportSku('sd-body', sku20Key);
    assert.ok(!ensureEl('sd-body').innerHTML.includes('sto-sku-detail-row'), 'Klik ulang SKU wajib menutup drawer');

    // Dashboard accordion behavior check (toggleItem & toggleLoc)
    const dashAccRes = vm.runInContext(`
      (() => {
        _dash.expandedItems = new Set();
        _dash.expandedLocs = new Set();
        dashHandleClick({ dataset: { val: 'SKU-A||Pcs' } }, 'toggleItem');
        dashHandleClick({ dataset: { val: 'SKU-A||Pcs||R1' } }, 'toggleLoc');
        const afterA = { items: [..._dash.expandedItems], locs: [..._dash.expandedLocs] };
        dashHandleClick({ dataset: { val: 'SKU-B||Pcs' } }, 'toggleItem');
        const afterB = { items: [..._dash.expandedItems], locs: [..._dash.expandedLocs] };
        dashHandleClick({ dataset: { val: 'SKU-B||Pcs||R1' } }, 'toggleLoc');
        dashHandleClick({ dataset: { val: 'SKU-B||Pcs||R2' } }, 'toggleLoc');
        const afterLoc2 = [..._dash.expandedLocs];
        dashHandleClick({ dataset: { val: 'SKU-B||Pcs' } }, 'toggleItem');
        const afterCollapse = [..._dash.expandedItems];
        return JSON.stringify({ afterA, afterB, afterLoc2, afterCollapse });
      })()
    `, ctx);
    const dashAccParsed = JSON.parse(dashAccRes);
    assert.deepStrictEqual(dashAccParsed.afterA, { items: ['SKU-A||Pcs'], locs: ['SKU-A||Pcs||R1'] });
    assert.deepStrictEqual(dashAccParsed.afterB, { items: ['SKU-B||Pcs'], locs: [] }, 'Membuka item lain di Dasbor wajib otomatis melipat item dan lokasi sebelumnya');
    assert.deepStrictEqual(dashAccParsed.afterLoc2, ['SKU-B||Pcs||R2'], 'Membuka lokasi lain di Dasbor wajib otomatis melipat lokasi sebelumnya');
    assert.deepStrictEqual(dashAccParsed.afterCollapse, []);

    // Search matching child tag auto-expands SKU drawer and adds highlight
    ctx.updateStoReportState('sd-body', { query: 'TAG-SPECIAL' });
    const searchRpt = ensureEl('sd-body').innerHTML;
    assert.ok(searchRpt.includes('is-search-hit') && searchRpt.includes('sto-sku-detail-row'), 'Pencarian No Tag anak harus membuka drawer SKU otomatis dan memberi sorotan');
    assert.ok(!searchRpt.includes('SKU-20'), 'SKU lain yang tidak cocok pencarian harus tersaring');

    // 4. Shared Session Team Readiness (Backend Code.gs + Client sampling.js)
    const { gasCtx } = createGasHarness({
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'], ['admin', 'h', 's', 'admin', true, '2026-01-01'], ['budi', 'h', 's', 'operator', true, '2026-01-01']],
      _Accounts: [['id', 'name', 'sheetName', 'createdAt', 'createdBy'], ['acc-1', 'Gudang 1', 'Gudang_1', '2026-12-10T00:00:00Z', 'admin']],
      Gudang_1: [
        ['Material Code', 'Material Name', 'Spesifikasi', 'Unit', 'Supplier', 'Batch', 'Lokasi', 'Tanggal Kedatangan', 'Stok Inventory'],
        ['SKU-1', 'Baut', '', 'Pcs', 'PT A', 'B1', 'RAK-1', '', 10]
      ]
    });
    const authAdmin = { username: 'admin', role: 'admin' };
    const authOp = { username: 'budi', role: 'operator' };
    const stStart = gasCtx.handleSharedAction('sharedStart', { sheetName: 'Gudang_1' }, authAdmin);
    assert.strictEqual(stStart.ok, true);
    gasCtx.handleSharedAction('sharedPull', { sessionId: stStart.sessionId, since: 0 }, authAdmin);
    const opReady = gasCtx.handleSharedAction('sharedReady', { sessionId: stStart.sessionId, done: true, area: 'RAK-1' }, authOp);
    assert.strictEqual(opReady.ok, true);
    assert.strictEqual(opReady.done, true);
    const budiPart = opReady.participants.find(p => p.u === 'budi');
    assert.ok(budiPart && budiPart.done === true && budiPart.doneArea === 'RAK-1', 'shPresence harus mengembalikan done=true dan doneArea untuk petugas yang menandai selesai');

    // Finish clears readiness cache safely
    const finRes = gasCtx.handleSharedAction('sharedFinish', { sessionId: stStart.sessionId, seq: 0 }, authAdmin);
    assert.strictEqual(finRes.ok, true);
    const afterFinReady = gasCtx.handleSharedAction('sharedReady', { sessionId: stStart.sessionId, done: true }, authOp);
    assert.strictEqual(afterFinReady.ok, false);
    assert.strictEqual(afterFinReady.code, 'SESSION_CLOSED');

    // Client toggleSharedReady + shRenderBar
    const shBar = ensureEl('sh-bar', 'div');
    const { ctx: clientCtx, ensureEl: cEl } = createAppSandbox({
      fetch: async (_url, opts) => {
        const body = JSON.parse(opts.body);
        if (body.action === 'sharedReady') {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              done: body.done,
              participants: [
                { u: 'admin', ago: 1, done: false },
                { u: 'budi', ago: 1, done: body.done, doneArea: body.area || '' }
              ]
            })
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      }
    });
    const shBarClient = cEl('sh-bar', 'div');
    await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
        appState.config.cloudSyncUrl = CLOUD_URL;
        appState.shared = true;
        SH = {
          sid: 'SH-READY-1',
          creator: 'admin',
          status: 'shared',
          queue: new Map(),
          entries: new Map(),
          parts: [
            { u: 'admin', ago: 1, done: false },
            { u: 'budi', ago: 1, done: false }
          ],
          myDone: false,
          readyBusy: false,
          lastSync: Date.now()
        };
        shRenderBar();
      })()
    `, clientCtx);
    assert.ok(shBarClient.innerHTML.includes('0 dari 2 petugas selesai'));
    assert.ok(shBarClient.innerHTML.includes('Tandai Bagian Saya Selesai'));
    await clientCtx.toggleSharedReady();
    assert.ok(shBarClient.innerHTML.includes('1 dari 2 petugas selesai'));
    assert.ok(shBarClient.innerHTML.includes('Sudah Selesai ✓ (Batalkan)'));
    assert.ok(shBarClient.innerHTML.includes('budi ✓'));
    vm.runInContext(`shStop();`, clientCtx);
    assert.ok(shBar);
  });

  await test('Reg-25 (Separated Per-Item QTY): Master Upload, Solo/Shared Mode Jalan, Walk Log, Dashboard Lvl2, & Audit Drawer preserve same Code+Batch+Lokasi items', async () => {
    // 1. Backend Code.gs: replace (single & staged) + upsert preserve duplicate Code+Batch+Lokasi rows
    const { gasCtx, ss } = createGasHarness({
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'], ['admin', 'h', 's', 'admin', true, '2026-01-01'], ['budi', 'h', 's', 'operator', true, '2026-01-01']],
      _Accounts: [['id', 'name', 'sheetName', 'createdAt', 'createdBy'], ['acc-sep', 'Gudang Sep', 'Gudang_Sep', '2026-12-10T00:00:00Z', 'admin']],
      Gudang_Sep: [['Material Code', 'Material Name', 'Spesifikasi', 'Unit', 'Supplier', 'Batch', 'Lokasi', 'Tanggal Kedatangan', 'Stok Inventory']]
    });
    const authAdmin = { username: 'admin', role: 'admin' };
    const dupPayload = [
      { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', 'Stok Inventory': 40 },
      { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', 'Stok Inventory': 60 }
    ];
    const rSingle = gasCtx.handleUpsertMaster({ sheetName: 'Gudang_Sep', mode: 'replace', rows: dupPayload }, authAdmin);
    assert.strictEqual(rSingle.ok, true);
    const liveSingle = ss.getSheetByName('Gudang_Sep').getDataRange().getValues();
    assert.strictEqual(liveSingle.length, 3, 'Single replace wajib mempertahankan 2 baris dengan Kode+Batch+Lokasi sama');
    assert.strictEqual(liveSingle[1][8], 40);
    assert.strictEqual(liveSingle[2][8], 60);

    // Staged replace across chunks
    const sChunk1 = gasCtx.handleUpsertMaster({
      sheetName: 'Gudang_Sep', mode: 'replace', uploadId: 'upl-sep', chunkIndex: 0, totalChunks: 2, finalizeReplace: false,
      rows: [dupPayload[0]]
    }, authAdmin);
    assert.strictEqual(sChunk1.ok, true);
    const sChunk2 = gasCtx.handleUpsertMaster({
      sheetName: 'Gudang_Sep', mode: 'replace', uploadId: 'upl-sep', chunkIndex: 1, totalChunks: 2, finalizeReplace: true,
      rows: [dupPayload[1]]
    }, authAdmin);
    assert.strictEqual(sChunk2.ok, true);
    const liveStaged = ss.getSheetByName('Gudang_Sep').getDataRange().getValues();
    assert.strictEqual(liveStaged.length, 3, 'Staged replace wajib mempertahankan 2 baris dengan Kode+Batch+Lokasi sama');
    assert.strictEqual(liveStaged[1][8], 40);
    assert.strictEqual(liveStaged[2][8], 60);

    // Upsert updates 1-to-1 and appends extra 3rd item with same Code+Batch+Lokasi
    const rUpsert = gasCtx.handleUpsertMaster({
      sheetName: 'Gudang_Sep', mode: 'upsert',
      rows: [
        { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', 'Stok Inventory': 45 },
        { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', 'Stok Inventory': 55 },
        { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', 'Stok Inventory': 20 }
      ]
    }, authAdmin);
    assert.strictEqual(rUpsert.ok, true);
    const liveUpsert = ss.getSheetByName('Gudang_Sep').getDataRange().getValues();
    assert.strictEqual(liveUpsert.length, 4, 'Upsert wajib memperbarui 1-per-1 dan menambah item ke-3');
    assert.deepStrictEqual([liveUpsert[1][8], liveUpsert[2][8], liveUpsert[3][8]], [45, 55, 20]);

    // 2. Client Solo Mode Jalan + Walk Log + Dashboard Level 2 + Audit Report Drawer
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('wk-q', 'input');
    ensureEl('wk-batch', 'input');
    ensureEl('wk-lok', 'input');
    ensureEl('wk-qty', 'input');
    ensureEl('wk-tag', 'input');
    ensureEl('wk-bhint', 'div');
    ensureEl('wk-entry', 'div');
    ensureEl('wk-status', 'div');
    ensureEl('wk-log', 'div');
    ensureEl('sampling-list', 'div');
    ensureEl('sd-body', 'div');

    // Mock confirmDialog so 3rd extra pallet at already-counted rack auto-confirms separated row
    const soloRes = await vm.runInContext(`
      (async () => {
        confirmDialog = async () => 'ok';
        appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
        appState.sessionDocConfig = { status: 'draft', tolerancePercent: 2, blindCount: false };
        appState.rows = [
          { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', stokSistem: 40, stokFisik: '' },
          { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Baja', Lokasi: 'RAK-A1', Batch: 'B-99', Unit: 'Pcs', stokSistem: 60, stokFisik: '' }
        ];
        invalidateGroups();
        walkMode = true;

        // Input 1 -> fills first uncounted row (40)
        walkSel = { code: 'PAL-01', name: 'Pallet Baja', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-99';
        document.getElementById('wk-lok').value = 'RAK-A1';
        document.getElementById('wk-qty').value = '40';
        document.getElementById('wk-tag').value = 'TAG-01';
        await walkSave();

        // Input 2 -> fills second uncounted row (60)
        walkSel = { code: 'PAL-01', name: 'Pallet Baja', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-99';
        document.getElementById('wk-lok').value = 'RAK-A1';
        document.getElementById('wk-qty').value = '60';
        document.getElementById('wk-tag').value = 'TAG-02';
        await walkSave();

        // Input 3 -> same Code+Batch+Lokasi already counted -> adds separated 3rd row (25)
        walkSel = { code: 'PAL-01', name: 'Pallet Baja', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-99';
        document.getElementById('wk-lok').value = 'RAK-A1';
        document.getElementById('wk-qty').value = '25';
        document.getElementById('wk-tag').value = 'TAG-03';
        await walkSave();

        const qtysBeforeSlice = appState.rows.map(r => r.stokFisik);
        renderWalkLog();
        const wkHtml = document.getElementById('wk-log').innerHTML;

        // Reset to 2 rows (40 & 60) to verify exact 100% IRA & Dashboard Level 2 + Audit Drawer
        appState.rows = appState.rows.slice(0, 2);
        invalidateGroups();
        const units = evalUnits(appState.rows, 2);
        const ira = computeIRA(appState.rows, 2, units);
        const auditItems = buildStoAuditData(appState.rows, { warehouseName: 'Gudang Sep', sheetName: 'Gudang_Sep', status: 'final', operator: 'budi' }).items;
        const model = dashBuildOperationalModel(auditItems.map((it, idx) => ({ ...it, _rawRow: appState.rows[idx], sessionId: 'S-SEP-1', sessionStatus: 'final' })), { blindContext: false });
        const item = model.items[0];
        _dash.expandedLocs.add(item.locations[0].compositeKey);
        const lvl2Html = renderLevel2Html(item, { blind: false, useSelisih: false, useCountPct: false });
        _dash.expandedLocs.delete(item.locations[0].compositeKey);

        renderStoAuditReport('sd-body', appState.rows, { warehouseName: 'Gudang Sep', sheetName: 'Gudang_Sep', status: 'final' }, {});
        const skuKey = buildStoAuditData(appState.rows, { status: 'final' }).itemSummaries[0].key;
        toggleStoReportSku('sd-body', skuKey);
        const rptHtml = document.getElementById('sd-body').innerHTML;

        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return {
          qtysBeforeSlice,
          wkHtml,
          ira,
          detailCount: item.locations[0].detailEntries.length,
          detailQtys: item.locations[0].detailEntries.map(d => d.qty),
          lvl2Html,
          rptHtml
        };
      })()
    `, ctx);

    assert.deepStrictEqual(Array.from(soloRes.qtysBeforeSlice), [40, 60, 25], 'Mode Jalan wajib menyimpan 3 baris terpisah (40, 60, 25)');
    assert.ok(soloRes.wkHtml.includes('Item #1/3') && soloRes.wkHtml.includes('Item #2/3') && soloRes.wkHtml.includes('Item #3/3'), 'Log Mode Jalan wajib menampilkan label urutan Item #1/3 s.d #3/3');
    assert.ok(soloRes.wkHtml.includes('value="40"') && soloRes.wkHtml.includes('value="60"') && soloRes.wkHtml.includes('value="25"'), 'Log Mode Jalan wajib menampilkan setiap QTY item secara terpisah');
    assert.strictEqual(soloRes.ira.ira, 100, 'IRA gabungan untuk Kode+Batch+Lokasi yang sama tetap 100%');
    assert.strictEqual(soloRes.detailCount, 2, 'Dashboard Level 2 menyimpan 2 rincian item terpisah');
    assert.deepStrictEqual(Array.from(soloRes.detailQtys), [40, 60]);
    assert.ok(!soloRes.lvl2Html.includes('dash-lvl2-items'), 'Tidak boleh ada daftar ganda #1..#N di Level 2 di atas Level 3');
    assert.ok(soloRes.lvl2Html.includes('dash-lvl3-list') && soloRes.lvl2Html.includes('40 <span class="dash-qty-unit">Pcs</span>') && soloRes.lvl2Html.includes('60 <span class="dash-qty-unit">Pcs</span>'), 'Rincian tunggal Level 3 wajib menampilkan setiap QTY terpisah saat rak dibuka');
    assert.ok(soloRes.rptHtml.includes('Item #1/2') && soloRes.rptHtml.includes('Item #2/2') && soloRes.rptHtml.includes('40 Pcs') && soloRes.rptHtml.includes('60 Pcs'), 'Drawer Laporan STO wajib menampilkan tiap baris item terpisah');

    // 3. Shared Mode Jalan: same operator adds 2 pallets (40 + 60) at identical Code+Batch+Lokasi
    const { ctx: shCtx, ensureEl: shEl } = createAppSandbox({
      fetch: async (_url, opts) => {
        const b = JSON.parse(opts.body);
        if (b.action === 'sharedPush') return { ok: true, json: async () => ({ ok: true, seq: 1 }) };
        return { ok: true, json: async () => ({ ok: true }) };
      }
    });
    shEl('wk-batch', 'input');
    shEl('wk-lok', 'input');
    shEl('wk-qty', 'input');
    shEl('wk-tag', 'input');
    shEl('wk-status', 'div');
    shEl('wk-log', 'div');
    shEl('sd-body', 'div');

    const shRes = await vm.runInContext(`
      (async () => {
        confirmDialog = async () => 'ok';
        appState.auth = { token: 'tok', username: 'budi', role: 'operator' };
        appState.config.cloudSyncUrl = CLOUD_URL;
        appState.shared = true;
        appState.sessionDocConfig = { status: 'shared', tolerancePercent: 2, blindCount: false };
        const masterRows = [
          { 'Material Code': 'PAL-02', 'Material Name': 'Pallet Kayu', Lokasi: 'RAK-B1', Batch: 'B-10', Unit: 'Pcs', stokSistem: 100, stokFisik: '' }
        ];
        appState.rows = masterRows.map(x => ({ ...x }));
        invalidateGroups();
        SH = {
          sid: 'SH-SEP-1',
          creator: 'admin',
          status: 'shared',
          master: masterRows,
          queue: new Map(),
          entries: new Map(),
          annotations: new Map(),
          parts: [{ u: 'budi', ago: 1, done: false }],
          myDone: false,
          readyBusy: false,
          lastSync: Date.now()
        };
        walkMode = true;
        walkSel = { code: 'PAL-02', name: 'Pallet Kayu', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-10';
        document.getElementById('wk-lok').value = 'RAK-B1';
        document.getElementById('wk-qty').value = '40';
        document.getElementById('wk-tag').value = 'T-S1';
        await walkSave();

        walkSel = { code: 'PAL-02', name: 'Pallet Kayu', spek: '', unit: 'Pcs', supplier: '' };
        document.getElementById('wk-batch').value = 'B-10';
        document.getElementById('wk-lok').value = 'RAK-B1';
        document.getElementById('wk-qty').value = '60';
        document.getElementById('wk-tag').value = 'T-S2';
        await walkSave();

        const row = appState.rows[0];
        renderStoAuditReport('sd-body', appState.rows, { warehouseName: 'Gudang Sep', sheetName: 'Gudang_Sep', status: 'shared' }, {});
        const skuKey = buildStoAuditData(appState.rows, { status: 'shared' }).itemSummaries[0].key;
        toggleStoReportSku('sd-body', skuKey);
        const rptSplitHtml = document.getElementById('sd-body').innerHTML;
        shStop();
        return {
          stokFisik: row.stokFisik,
          opCount: (row.operators || []).length,
          opQtys: (row.operators || []).map(o => o.qty),
          rptSplitHtml
        };
      })()
    `, shCtx);

    assert.strictEqual(shRes.stokFisik, 100);
    assert.strictEqual(shRes.opCount, 2, 'Petugas yang sama menghitung 2 kali di titik sama wajib tersimpan sebagai 2 entri operator terpisah');
    assert.deepStrictEqual(Array.from(shRes.opQtys), [40, 60]);
    assert.ok(shRes.rptSplitHtml.includes('sto-child-split-sub') && shRes.rptSplitHtml.includes('40 Pcs') && shRes.rptSplitHtml.includes('60 Pcs'), 'Drawer Laporan STO wajib memecah rincian sub-entri operator');
  });

  await test('Reg-26 (Optional Lokasi/Batch/Tgl Upload & Per-Item Tag Tracking): allow blank Lokasi+Batch+Tanggal Kedatangan on upload and track individual items by No Tag STO', async () => {
    // 1. Backend Code.gs allows blank Tanggal Kedatangan, Batch, and Lokasi in handleValidateStructure & handleUpsertMaster
    const { gasCtx, ss } = createGasHarness({
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'], ['admin', 'h', 's', 'admin', true, '2026-01-01']],
      _Accounts: [['id', 'name', 'sheetName', 'createdAt', 'createdBy'], ['acc-opt', 'Gudang Opt', 'Gudang_Opt', '2026-12-10T00:00:00Z', 'admin']],
      Gudang_Opt: [['Material Code', 'Material Name', 'Spesifikasi', 'Unit', 'Supplier', 'Batch', 'Lokasi', 'Tanggal Kedatangan', 'Stok Inventory']]
    });
    const authAdmin = { username: 'admin', role: 'admin' };
    const blankLocPayload = [
      { 'Material Code': 'ITEM-1', 'Material Name': 'Kabel NYA', Unit: 'Meter', Batch: '', Lokasi: '', 'Tanggal Kedatangan': '', 'Stok Inventory': 40 },
      { 'Material Code': 'ITEM-1', 'Material Name': 'Kabel NYA', Unit: 'Meter', Batch: '', Lokasi: '', 'Tanggal Kedatangan': '', 'Stok Inventory': 60 }
    ];
    const valRes = gasCtx.handleValidateStructure({ sheetName: 'Gudang_Opt', rows: blankLocPayload });
    assert.strictEqual(valRes.ok, true, 'handleValidateStructure wajib menerima Lokasi, Batch, & Tanggal Kedatangan kosong');
    const upRes = gasCtx.handleUpsertMaster({ sheetName: 'Gudang_Opt', mode: 'replace', rows: blankLocPayload }, authAdmin);
    assert.strictEqual(upRes.ok, true, 'handleUpsertMaster wajib sukses meski Lokasi, Batch, & Tanggal Kedatangan kosong');
    const liveOpt = ss.getSheetByName('Gudang_Opt').getDataRange().getValues();
    assert.strictEqual(liveOpt.length, 3);

    // 2. Frontend Upload Validation & Smart Importer allow empty Lokasi, Batch, and Tanggal Kedatangan
    const { ctx, ensureEl } = createAppSandbox();
    const validDiv = ensureEl('upload-validation', 'div');
    const upBtn = ensureEl('upload-btn', 'button');
    const mw = ensureEl('upload-mode-wrap', 'div');
    ensureEl('sampling-list', 'div');
    ensureEl('smp-tag-search', 'input');
    ensureEl('smp-tag-clear', 'button');
    ensureEl('smp-tag-result', 'div');
    ensureEl('smp-tag-count-btn', 'button');

    const uploadRes = vm.runInContext(`
      (() => {
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        const hdr = ['Material Code', 'Material Name', 'Unit', 'Batch', 'Lokasi', 'Tanggal Kedatangan', 'Stok Inventory'];
        const rows = ${JSON.stringify(blankLocPayload)};
        const sum = buildMasterValidationSummary(rows, hdr);
        renderUploadPreviewAndGaps('Master_Tanpa_Lokasi.xlsx', rows, sum);
        const btnShown = document.getElementById('upload-btn').style.display !== 'none' && !document.getElementById('upload-btn').disabled;
        const excelReady = Array.isArray(appState.excelData) ? appState.excelData.length : 0;

        // Also test Smart Importer when Lokasi column is mapped to an all-blank column
        _smartImport = {
          fileName: 'ERP_Kosong_Lokasi.xlsx',
          headerRowIndex: 0,
          rawHeaders: ['Kode', 'Nama', 'Satuan', 'Batch', 'Rak', 'TglDatang', 'Stok'],
          rawRows: [
            { Kode: 'ITEM-1', Nama: 'Kabel NYA', Satuan: 'Meter', Batch: '', Rak: '', TglDatang: '', Stok: '40' },
            { Kode: 'ITEM-1', Nama: 'Kabel NYA', Satuan: 'Meter', Batch: '', Rak: '', TglDatang: '', Stok: '60' }
          ],
          mapping: { 'Material Code': 'Kode', 'Material Name': 'Nama', Unit: 'Satuan', Batch: 'Batch', Lokasi: 'Rak', 'Tanggal Kedatangan': 'TglDatang', 'Stok Inventory': 'Stok' },
          options: { headerRowIndex: 0, sumByCode: false, defaultLokasi: 'GUDANG-UTAMA', defaultQty: 0, cleanMultiline: true, normalizeUnits: true },
          diagnostics: { hasServCodes: false },
          presets: [],
          activePresetId: ''
        };
        refreshSmartImportView();
        const smartHtml = document.getElementById('upload-validation').innerHTML;
        const smartReady = Array.isArray(appState.excelData) ? appState.excelData.length : 0;
        _smartImport = null;
        return {
          problems: sum.problems.length,
          missingLok: sum.missingLokRows.length,
          missingBatch: sum.missingBatchRows.length,
          missingDate: sum.missingDateRows.length,
          previewHtml: document.getElementById('upload-validation').innerHTML,
          btnShown,
          excelReady,
          smartHtml,
          smartReady
        };
      })()
    `, ctx);

    assert.strictEqual(uploadRes.problems, 0, 'Lokasi, Batch, dan Tanggal Kedatangan kosong tidak boleh dianggap error upload');
    assert.strictEqual(uploadRes.missingLok, 2);
    assert.strictEqual(uploadRes.missingBatch, 2);
    assert.strictEqual(uploadRes.missingDate, 2);
    assert.strictEqual(uploadRes.btnShown, true, 'Tombol Upload wajib aktif saat Lokasi/Batch/Tgl kosong');
    assert.strictEqual(uploadRes.excelReady, 2);
    assert.strictEqual(uploadRes.smartReady, 2);
    assert.ok(!uploadRes.smartHtml.includes('error-box'), 'Smart Importer wajib mengizinkan upload tanpa error-box');

    // 3. Per-item No Tag STO tracking: splitItemTagRow (Mode Daftar), findRowsByTagQuery, refreshTagLookupUi, & buildTagSpotlightHtml
    const tagTrackRes = vm.runInContext(`
      (() => {
        appState.shared = false;
        appState.sessionDocConfig = { status: 'draft', tolerancePercent: 2, blindCount: false };
        appState.rows = [
          { 'Material Code': 'PAL-01', 'Material Name': 'Pallet Besi', Lokasi: 'RAK-01', Batch: 'B-01', Unit: 'Pcs', stokSistem: 100, stokFisik: 40, tagNo: 'TAG-P1' }
        ];
        invalidateGroups();
        invalidateTagIndex();
        splitItemTagRow(0);
        appState.rows[1].tagNo = 'TAG-P2';
        appState.rows[1].stokFisik = 60;
        invalidateTagIndex();

        renderSamplingList();
        const smpHtml = document.getElementById('sampling-list').innerHTML;

        const qSolo = findRowsByTagQuery(appState.rows, 'TAG-P1', false);
        onTagLookupInput('TAG-P1');
        const lookupSoloHtml = document.getElementById('smp-tag-result').innerHTML;

        // Shared merged row with 2 tagged operator records (40 & 60) -> searching TAG-S1 must track 40 (not 100!)
        const sharedLikeRows = [
          {
            'Material Code': 'PAL-02', 'Material Name': 'Pallet Kayu', Lokasi: 'RAK-02', Batch: 'B-02', Unit: 'Pcs',
            stokSistem: 100, stokFisik: 100, tagNo: 'TAG-S1, TAG-S2',
            operators: [
              { op: 'budi', qty: 40, tagNo: 'TAG-S1', ts: '2026-12-13T05:00:00Z' },
              { op: 'budi', qty: 60, tagNo: 'TAG-S2', ts: '2026-12-13T05:05:00Z' }
            ]
          }
        ];
        appState.rows = sharedLikeRows;
        invalidateTagIndex();
        const qShared = findRowsByTagQuery(sharedLikeRows, 'TAG-S1', false);
        onTagLookupInput('TAG-S1');
        const lookupSharedHtml = document.getElementById('smp-tag-result').innerHTML;

        const auditItems = buildStoAuditData(sharedLikeRows, { status: 'shared' }).items;
        const spotlightHtml = buildTagSpotlightHtml(auditItems, 'TAG-S1', { showSessionBtn: true });

        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return {
          splitRowCount: smpHtml.includes('split-item-row'),
          qSoloLen: qSolo.length,
          qSoloItemLabel: qSolo[0] && qSolo[0].itemLabel,
          lookupSoloHtml,
          qSharedSubQty: qShared[0] && qShared[0].subQty,
          lookupSharedHtml,
          spotlightHtml
        };
      })()
    `, ctx);

    assert.strictEqual(tagTrackRes.splitRowCount, true, 'Mode Daftar wajib menyediakan tombol + Tambah Tag / Palet Lain');
    assert.strictEqual(tagTrackRes.qSoloLen, 1);
    assert.strictEqual(tagTrackRes.qSoloItemLabel, 'Item #1/2');
    assert.ok(tagTrackRes.lookupSoloHtml.includes('TAG-P1') && tagTrackRes.lookupSoloHtml.includes('40 Pcs') && tagTrackRes.lookupSoloHtml.includes('Item #1/2'));
    assert.strictEqual(tagTrackRes.qSharedSubQty, 40, 'Pelacakan No Tag STO di entri gabungan wajib mengembalikan qty item TAG-S1 (40), bukan gabungan (100)');
    assert.ok(tagTrackRes.lookupSharedHtml.includes('40 Pcs') && !tagTrackRes.lookupSharedHtml.includes('>100 Pcs<'));
    assert.ok(tagTrackRes.spotlightHtml.includes('TAG-S1') && tagTrackRes.spotlightHtml.includes('<div class="smp-tag-qty">40 Pcs</div>') && !tagTrackRes.spotlightHtml.includes('<div class="smp-tag-qty">100 Pcs</div>'), 'Tag Spotlight Dasbor/Laporan wajib menampilkan rincian qty item per No Tag STO');
    assert.ok(validDiv && upBtn && mw);
  });

  await test('Reg-27 (Omitted Batch/Tgl/Lokasi Columns E2E): Excel without Batch, Tanggal Kedatangan & Lokasi passes worker, fallback, Smart Importer, Code.gs, SW & UI', async () => {
    const XLSX = require(path.join(ROOT, 'xlsx.min.js'));

    // 1. Real .xlsx buffer with BOM in header & NO Batch, Tanggal Kedatangan, or Lokasi columns
    const wbStd = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbStd, XLSX.utils.aoa_to_sheet([
      ['\uFEFFMaterial Code', 'Material Name', 'Stok Inventory', 'Unit'],
      ['SKU-A1', 'Baut Stainless', 25, 'Pcs'],
      ['SKU-A2', 'Mur Baja', 0, 'Pcs']
    ]), 'Master');
    const bufStd = XLSX.write(wbStd, { type: 'buffer', bookType: 'xlsx' });
    const abStd = new Uint8Array(bufStd).buffer;

    const workerCtx = vm.createContext({
      XLSX,
      importScripts: () => {},
      postMessage: () => {},
      Date, Math, Number, String, Boolean, Array, Object, Set, Map, RegExp, Error, isNaN, isFinite, console
    });
    workerCtx.self = workerCtx;
    vm.runInContext(readRel('xlsx-worker.js'), workerCtx, { filename: 'xlsx-worker.js' });
    const workerRes = workerCtx.parseAndValidateExcelBuffer(abStd);

    assert.strictEqual(workerRes.mode, 'standard');
    assert.deepStrictEqual(Array.from(workerRes.missing), []);
    assert.strictEqual(workerRes.summary.problems.length, 0);
    assert.strictEqual(workerRes.summary.hasTglCol, false);
    assert.strictEqual(workerRes.summary.hasBatchCol, false);
    assert.strictEqual(workerRes.summary.hasLokCol, false);
    assert.strictEqual(workerRes.data[0]['Batch'], '');
    assert.strictEqual(workerRes.data[0]['Lokasi'], '');
    assert.strictEqual(workerRes.data[0]['Tanggal Kedatangan'], '');

    // 2. Fallback parser + Smart Importer clearing defaultLokasi
    const { ctx, ensureEl } = createAppSandbox();
    ctx.XLSX = XLSX;
    ctx.__abStd = abStd;
    ensureEl('upload-validation', 'div');
    ensureEl('upload-btn', 'button');
    ensureEl('upload-mode-wrap', 'div');

    const feRes = vm.runInContext(`
      (() => {
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        const fb = parseExcelSyncFallback(__abStd);
        renderUploadPreviewAndGaps('Tanpa_Batch_Lok_Tgl.xlsx', fb.data, fb.summary);
        const stdReady = Array.isArray(appState.excelData) ? appState.excelData.length : 0;
        const stdBtnOn = document.getElementById('upload-btn').style.display !== 'none' && !document.getElementById('upload-btn').disabled;

        // Smart Importer path: non-standard headers omitting Batch, Tanggal Kedatangan, & Lokasi
        const inf = inferSmartColumnMapping(['Kode', 'Nama', 'Qty', 'Satuan'], [
          { Kode: 'ERP-01', Nama: 'Seal Karet', Qty: '15', Satuan: 'Pcs' }
        ]);
        _smartImport = {
          fileName: 'ERP_Tanpa_Batch_Lok_Tgl.xlsx',
          headerRowIndex: 0,
          rawHeaders: inf.headers,
          rawRows: [{ Kode: 'ERP-01', Nama: 'Seal Karet', Qty: '15', Satuan: 'Pcs' }],
          mapping: inf.mapping,
          diagnostics: inf,
          presets: [],
          activePresetId: '',
          options: { leafOnly: false, excludeServ: false, cleanMultiline: true, normalizeUnits: true, defaultLokasi: 'GUDANG-UTAMA', defaultQty: 0, sumByCode: false }
        };
        refreshSmartImportView();
        onSmartDefaultChange('defaultLokasi', '');
        const smartRows = Array.isArray(appState.excelData) ? appState.excelData : [];
        const smartHtml = document.getElementById('upload-validation').innerHTML;
        const smartBtnOn = document.getElementById('upload-btn').style.display !== 'none' && !document.getElementById('upload-btn').disabled;
        _smartImport = null;
        return {
          fbMode: fb.mode,
          fbProblems: fb.summary.problems.length,
          stdReady,
          stdBtnOn,
          smartCount: smartRows.length,
          smartLok: smartRows[0] ? smartRows[0]['Lokasi'] : null,
          smartBatch: smartRows[0] ? smartRows[0]['Batch'] : null,
          smartTgl: smartRows[0] ? smartRows[0]['Tanggal Kedatangan'] : null,
          smartHasError: smartHtml.includes('error-box'),
          smartBtnOn
        };
      })()
    `, ctx);

    assert.strictEqual(feRes.fbMode, 'standard');
    assert.strictEqual(feRes.fbProblems, 0);
    assert.strictEqual(feRes.stdReady, 2);
    assert.strictEqual(feRes.stdBtnOn, true);
    assert.strictEqual(feRes.smartCount, 1);
    assert.strictEqual(feRes.smartLok, '');
    assert.strictEqual(feRes.smartBatch, '');
    assert.strictEqual(feRes.smartTgl, '');
    assert.strictEqual(feRes.smartHasError, false);
    assert.strictEqual(feRes.smartBtnOn, true);

    // 3. Backend Code.gs handleUpsertMaster on an empty/headerless sheet with omitted Batch, Tanggal Kedatangan & Lokasi keys
    const { gasCtx, ss } = createGasHarness({
      _Users: [['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'], ['admin', 'h', 's', 'admin', true, '2026-01-01']],
      Gudang_Blank: [['']]
    });
    const authAdmin = { username: 'admin', role: 'admin' };
    const minimalRows = [
      { 'Material Code': 'SKU-A1', 'Material Name': 'Baut Stainless', 'Stok Inventory': 25, Unit: 'Pcs' },
      { 'Material Code': 'SKU-A2', 'Material Name': 'Mur Baja', 'Stok Inventory': 0, Unit: 'Pcs' }
    ];
    const upBlank = gasCtx.handleUpsertMaster({ sheetName: 'Gudang_Blank', mode: 'upsert', rows: minimalRows }, authAdmin);
    assert.strictEqual(upBlank.ok, true, 'handleUpsertMaster wajib sukses pada sheet kosong/tanpa header saat Batch/Tgl/Lokasi tidak dikirim');
    assert.strictEqual(ss.getSheetByName('Gudang_Blank').getDataRange().getValues().length, 3);

    // 4. SW Network-First for xlsx-worker.js & index.html marks Lokasi optional
    const swSrc = readRel('sw.js');
    const htmlSrc = readRel('index.html');
    assert.ok(swSrc.includes("url.pathname.endsWith('/xlsx-worker.js')"), 'sw.js wajib melayani xlsx-worker.js dengan Network-First');
    assert.ok(!htmlSrc.includes('<span class="template-col required">Lokasi</span>'), 'index.html tidak boleh menandai Lokasi sebagai kolom wajib');
  });

  await test('Reg-28 (Home Live Per-Operator & Counting Pace): Code.gs and app.js compute & render animated rak/transaksi/avg-per-item breakdown', async () => {
    // 1. Backend Code.gs: handleListActiveSessions & handleListGroupSessions for shared & solo draft + blind safety
    const sharedRows = [
      { 'Material Code': 'M-1', 'Material Name': 'Baut 10', Batch: 'B1', Lokasi: 'RAK-A1', stokSistem: 10, stokFisik: '' },
      { 'Material Code': 'M-2', 'Material Name': 'Mur 10', Batch: 'B2', Lokasi: 'RAK-A2', stokSistem: 5, stokFisik: '' },
      { 'Material Code': 'M-3', 'Material Name': 'Ring 10', Batch: 'B3', Lokasi: 'RAK-B1', stokSistem: 8, stokFisik: '' }
    ];
    const draftRows = [
      {
        'Material Code': 'D-1',
        'Material Name': 'Bearing',
        Batch: '',
        Lokasi: 'RAK-D1',
        stokSistem: 12,
        stokFisik: 12,
        countedBy: 'budi',
        countedAt: '2026-06-01T08:02:00.000Z',
        countRecords: [
          { op: 'budi', qty: 7, ts: '2026-06-01T08:01:00.000Z' },
          { op: 'budi', qty: 5, ts: '2026-06-01T08:02:00.000Z' }
        ]
      }
    ];
    const { gasCtx } = createGasHarness({
      _Users: [
        ['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'],
        ['admin', 'h', 's', 'admin', true, '2026-01-01'],
        ['satria', 'h', 's', 'operator', true, '2026-01-01'],
        ['budi', 'h', 's', 'operator', true, '2026-01-01']
      ],
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['SH-1', 'WH_A', 'shared', JSON.stringify({ blindCount: true, cutOffAt: '2026-06-01T08:00:00.000Z' }), JSON.stringify(sharedRows), 'satria', 'WH_A', 'ALL', 'shared', 'yes', '2026-06-01T08:03:00.000Z'],
        ['DR-1', 'WH_B', 'draft', JSON.stringify({ blindCount: false, cutOffAt: '2026-06-01T08:00:00.000Z' }), JSON.stringify(draftRows), 'budi', 'WH_B', 'ALL', 'full', 'yes', '2026-06-01T08:02:00.000Z']
      ],
      _Counts: [
        ['eid', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'reason', 'deleted', 'op', 'ts', 'tagNo'],
        ['e1', 'SH-1', 1, 'M-1', 'Baut 10', '', 'Pcs', '', 'B1', 'RAK-A1', 10, '', '', '', 'satria', '2026-06-01T08:01:00.000Z', ''],
        ['e2', 'SH-1', 2, 'M-2', 'Mur 10', '', 'Pcs', '', 'B2', 'RAK-A2', 5, '', '', '', 'satria', '2026-06-01T08:01:40.000Z', ''],
        ['e3', 'SH-1', 3, 'M-1', 'Baut 10', '', 'Pcs', '', 'B1', 'RAK-A1', 2, '', '', '', 'dewa', '2026-06-01T08:02:00.000Z', ''],
        ['e4', 'SH-1', 4, 'M-3', 'Ring 10', '', 'Pcs', '', 'B3', 'RAK-B1', 8, '', '', '', 'dewa', '2026-06-01T08:03:00.000Z', '']
      ],
      WH_A: [
        ['Material Code', 'Material Name', 'Batch', 'Lokasi', 'Stok Inventory'],
        ['M-1', 'Baut 10', 'B1', 'RAK-A1', 10],
        ['M-2', 'Mur 10', 'B2', 'RAK-A2', 5],
        ['M-3', 'Ring 10', 'B3', 'RAK-B1', 8]
      ],
      WH_B: [
        ['Material Code', 'Material Name', 'Batch', 'Lokasi', 'Stok Inventory'],
        ['D-1', 'Bearing', '', 'RAK-D1', 12]
      ]
    });

    gasCtx.shPresence('SH-1', 'rida'); // online in session, 0 counts so far
    const resOp = gasCtx.handleListActiveSessions({}, { username: 'satria', role: 'operator' });
    assert.strictEqual(resOp.ok, true);
    const shSess = resOp.sessions.find(s => s.sessionId === 'SH-1');
    assert.ok(shSess, 'Shared session wajib muncul di handleListActiveSessions');
    assert.strictEqual(shSess.stats.blindMasked, true, 'Stats tetap masked pada Blind Count untuk operator');
    assert.ok(Array.isArray(shSess.operatorStats) && shSess.operatorStats.length === 3, 'Harus mengembalikan 3 petugas (satria, dewa, + rida yang sedang online)');

    const stSatria = shSess.operatorStats.find(o => o.name.toLowerCase() === 'satria');
    const stDewa = shSess.operatorStats.find(o => o.name.toLowerCase() === 'dewa');
    const stRida = shSess.operatorStats.find(o => o.name.toLowerCase() === 'rida');
    assert.strictEqual(stSatria.rakCount, 2);
    assert.strictEqual(stSatria.txCount, 2);
    assert.strictEqual(stSatria.avgMsPerItem, 20000); // 40s across 2 items = 20s/item
    assert.strictEqual(stSatria.avgPerItemLabel, '20 dtk');
    assert.strictEqual(stDewa.rakCount, 2);
    assert.strictEqual(stDewa.txCount, 2);
    assert.strictEqual(stDewa.avgMsPerItem, 30000); // 60s across 2 items = 30s/item
    assert.strictEqual(stRida.activeNow, true);
    assert.strictEqual(stRida.txCount, 0);
    assert.ok(shSess.pace && shSess.pace.hasMeasure, 'Session pace wajib terukur');
    assert.strictEqual(shSess.pace.totalRaks, 3);
    assert.strictEqual(shSess.pace.totalTx, 4);
    assert.strictEqual(shSess.pace.avgPerItemLabel, '1 mnt'); // 180s (08:00 cutOff -> 08:03) / 3 items = 60s = 1 mnt

    // Admin list also checks solo draft pace & listGroupSessions activeOnly summaryOnly
    const resAdmin = gasCtx.handleListActiveSessions({}, { username: 'admin', role: 'admin' });
    const drSess = resAdmin.sessions.find(s => s.sessionId === 'DR-1');
    assert.ok(drSess && drSess.operatorStats.length === 1);
    assert.strictEqual(drSess.operatorStats[0].rakCount, 1);
    assert.strictEqual(drSess.operatorStats[0].txCount, 2); // 2 walk records on 1 item
    assert.strictEqual(drSess.operatorStats[0].itemCount, 1);
    assert.strictEqual(drSess.operatorStats[0].avgPerItemLabel, '2 mnt'); // 08:00 -> 08:02 = 2 mnt

    const grpRes = gasCtx.handleListGroupSessions({ groupId: 'WH_A', activeOnly: true, summaryOnly: true }, { username: 'admin', role: 'admin' });
    assert.strictEqual(grpRes.ok, true);
    assert.ok(grpRes.sessions[0] && grpRes.sessions[0].operatorStats.length === 3);
    assert.ok(grpRes.sessions[0].operatorStats.some(o => o.name.toLowerCase() === 'rida' && o.activeNow === true));

    // 2. Frontend app.js: computeHomeSessionActivity, renderHomeLiveList, bump animation, XSS escape & toggle expand
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('home-live-title', 'div');
    const liveBox = ensureEl('home-live-list', 'div');

    const uiRes = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'Satria', role: 'admin' };
        appState.accounts = [{ id: 'a1', name: 'Gudang Utama', sheetName: 'Sheet10' }];
        const rows = [
          { 'Material Code': 'A', Batch: 'B1', Lokasi: 'R1', stokSistem: 10, stokFisik: 10, countedBy: 'Satria', countedAt: '2026-06-01T08:00:30.000Z', operators: [{ op: 'Satria', qty: 10, ts: '2026-06-01T08:00:30.000Z' }] },
          { 'Material Code': 'B', Batch: 'B2', Lokasi: 'R2', stokSistem: 5, stokFisik: 5, countedBy: 'Satria', countedAt: '2026-06-01T08:01:00.000Z', operators: [{ op: 'Satria', qty: 5, ts: '2026-06-01T08:01:00.000Z' }] },
          { 'Material Code': 'C', Batch: 'B3', Lokasi: 'R3', stokSistem: 8, stokFisik: 8, countedBy: 'Dewa', countedAt: '2026-06-01T08:01:20.000Z', operators: [{ op: 'Dewa', qty: 8, ts: '2026-06-01T08:01:20.000Z' }] }
        ];
        const act = computeHomeSessionActivity(rows, { fallbackOp: 'Satria', cutOffAt: '2026-06-01T08:00:00.000Z', activeUsers: ['Satria'] });

        const op8 = [
          { name: 'Satria', rakCount: 4, txCount: 12, itemCount: 10, avgPerItemLabel: '14 dtk', activeNow: true, lastAt: '2026-06-01T08:05:00.000Z' },
          { name: 'Dewa', rakCount: 3, txCount: 9, itemCount: 8, avgPerItemLabel: '18 dtk', activeNow: true },
          { name: 'Yuli', rakCount: 2, txCount: 7, itemCount: 7, avgPerItemLabel: '22 dtk', activeNow: false },
          { name: 'Rida', rakCount: 2, txCount: 6, itemCount: 6, avgPerItemLabel: '19 dtk', activeNow: false },
          { name: 'Nadila', rakCount: 1, txCount: 5, itemCount: 5, avgPerItemLabel: '25 dtk', activeNow: false },
          { name: 'Titi', rakCount: 1, txCount: 4, itemCount: 4, avgPerItemLabel: '30 dtk', activeNow: false },
          { name: 'Kendro', rakCount: 1, txCount: 3, itemCount: 3, avgPerItemLabel: '35 dtk', activeNow: false },
          { name: 'Xss<img src=x onerror=alert(1)>', rakCount: 1, txCount: 1, itemCount: 1, avgPerItemLabel: '–', activeNow: false }
        ];
        const sessList = [{
          sessionId: 'SH-LIVE-1',
          sheetName: 'Sheet10',
          warehouseName: 'Sheet10',
          status: 'shared',
          mode: 'shared',
          operator: 'Satria',
          participants: op8.map(o => o.name),
          activeNow: 2,
          operatorStats: op8,
          pace: { totalRaks: 10, totalTx: 47, avgPerItemLabel: '19 dtk', activeLabel: '12 mnt', hasMeasure: true },
          updatedAt: '2026-06-01T08:05:00.000Z',
          stats: { match: 30, over: 10, short: 3, total: 100, counted: 43, ira: 69.8 }
        }];
        renderHomeLiveList(sessList);
        const firstHtml = document.getElementById('home-live-list').innerHTML;

        // Second render with Satria bumped txCount 12 -> 13 should mark is-bumped without is-entering
        sessList[0].operatorStats[0].txCount = 13;
        renderHomeLiveList(sessList);
        const secondHtml = document.getElementById('home-live-list').innerHTML;

        // Expand toggle via events.js delegated action
        const okToggle = handleDelegatedAction({ dataset: { act: 'home-toggle-live-ops', sid: 'SH-LIVE-1' } });
        const expandedHtml = document.getElementById('home-live-list').innerHTML;

        return {
          actOps: act.operatorStats.length,
          actSatriaTx: act.operatorStats[0].txCount,
          actPace: act.pace.avgPerItemLabel,
          firstHtml,
          secondHtml,
          okToggle,
          expandedHtml
        };
      })()
    `, ctx);

    assert.strictEqual(uiRes.actOps, 2);
    assert.strictEqual(uiRes.actSatriaTx, 2);
    assert.ok(uiRes.firstHtml.includes('Aktivitas Per Petugas'));
    assert.ok(uiRes.firstHtml.includes('<b>10</b> rak · <b>47</b> transaksi'));
    assert.ok(uiRes.firstHtml.includes('Rata-rata <b>~19 dtk</b>/item'));
    assert.ok(uiRes.firstHtml.includes('<b>4</b> rak · <b>12</b> transaksi'));
    assert.ok(uiRes.firstHtml.includes('~14 dtk/item'));
    assert.ok(uiRes.firstHtml.includes('home-live-op-row is-me is-active-now is-entering'));
    assert.ok(uiRes.firstHtml.includes('(+2 lainnya)'), 'Lebih dari 6 petugas harus dilipat dengan tombol expand');
    assert.ok(!uiRes.firstHtml.includes('Kendro'), 'Petugas ke-7 belum tampil sebelum expand');

    assert.ok(uiRes.secondHtml.includes('home-live-op-row is-me is-active-now is-bumped'), 'Petugas dengan kenaikan transaksi wajib mendapat efek bump');
    assert.ok(!uiRes.secondHtml.includes('is-entering'), 'Refresh berikutnya tidak boleh memutar ulang animasi masuk');

    assert.strictEqual(uiRes.okToggle, true);
    assert.ok(uiRes.expandedHtml.includes('Kendro'), 'Setelah expand seluruh petugas harus tampil');
    assert.ok(uiRes.expandedHtml.includes('Tampilkan lebih ringkas'));
    assert.ok(!uiRes.expandedHtml.includes('<img src=x'), 'Nama operator wajib di-escape untuk mencegah XSS');
  });

  await test('Reg-29 (Dashboard Per-Operator Animated Cards & Real-Time Polling): metrics accuracy, Walk Mode & Blind safety, enter/bump states, card click filtering, & 15s polling lifecycle', async () => {
    // 1. Backend Code.gs: handleListGroupSessions summaryOnly overlays shPresence online-only operators onto shared session without rebuilding authoritative rows
    const sharedRows = [
      { 'Material Code': 'M-1', 'Material Name': 'Baut 10', Batch: 'B1', Lokasi: 'RAK-A1', stokSistem: 10, stokFisik: '' },
      { 'Material Code': 'M-2', 'Material Name': 'Mur 10', Batch: 'B2', Lokasi: 'RAK-A2', stokSistem: 5, stokFisik: '' }
    ];
    const { gasCtx } = createGasHarness({
      _Users: [
        ['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'],
        ['admin', 'h', 's', 'admin', true, '2026-01-01'],
        ['satria', 'h', 's', 'operator', true, '2026-01-01']
      ],
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['SH-D1', 'WH_DASH', 'shared', JSON.stringify({ blindCount: true, cutOffAt: '2026-06-01T08:00:00.000Z' }), JSON.stringify(sharedRows), 'satria', 'WH_DASH', 'ALL', 'shared', 'yes', '2026-06-01T08:02:00.000Z']
      ],
      _Counts: [
        ['eid', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'reason', 'deleted', 'op', 'ts', 'tagNo'],
        ['ed1', 'SH-D1', 1, 'M-1', 'Baut 10', '', 'Pcs', '', 'B1', 'RAK-A1', 10, '', '', '', 'satria', '2026-06-01T08:01:00.000Z', ''],
        ['ed2', 'SH-D1', 2, 'M-2', 'Mur 10', '', 'Pcs', '', 'B2', 'RAK-A2', 5, '', '', '', 'satria', '2026-06-01T08:01:30.000Z', '']
      ],
      WH_DASH: [
        ['Material Code', 'Material Name', 'Batch', 'Lokasi', 'Stok Inventory'],
        ['M-1', 'Baut 10', 'B1', 'RAK-A1', 10],
        ['M-2', 'Mur 10', 'B2', 'RAK-A2', 5]
      ]
    });
    gasCtx.shPresence('SH-D1', 'yuli');
    const grpRes = gasCtx.handleListGroupSessions({ groupId: 'WH_DASH', summaryOnly: true }, { username: 'satria', role: 'operator' });
    assert.strictEqual(grpRes.ok, true);
    assert.strictEqual(grpRes.sessions[0].activeNow, 1);
    assert.strictEqual(grpRes.sessions[0].operatorStats.length, 2, 'Online zero-count operator harus ditambahkan dari shPresence');
    assert.ok(grpRes.sessions[0].operatorStats.some(o => o.name === 'yuli' && o.activeNow === true && o.txCount === 0));
    assert.strictEqual(grpRes.sessions[0].stats.blindMasked, true, 'Blind count mask wajib tetap berlaku pada ringkasan sesi');

    // 2. Frontend: dashComputeOperatorStats accuracy (excl. isWalkInferred), instant preview fallback, card rendering, enter vs bump animations, click-filter, expand >6, & live poll lifecycle
    let loadSessionCount = 0;
    let pollListCount = 0;
    const livePayloadRows = [
      {
        'Material Code': 'K-1', 'Material Name': 'Item 1', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 10, stokFisik: 10,
        operators: [
          { op: 'Satria', qty: 6, ts: '2026-06-01T08:00:20.000Z' },
          { op: 'Satria', qty: 4, ts: '2026-06-01T08:00:40.000Z' }
        ]
      },
      {
        'Material Code': 'K-2', 'Material Name': 'Item 2', Lokasi: 'R2', Unit: 'Pcs', stokSistem: 8, stokFisik: 8,
        operators: [
          { op: 'Dewa', qty: 8, ts: '2026-06-01T08:01:00.000Z' }
        ]
      },
      {
        // Walk Mode untouched bin auto-zeroed at finish (isWalkInferred = true via countRecords OR empty rawRow? Verify Walk flatRow with countRecords fallback)
        'Material Code': 'K-3', 'Material Name': 'Item Walk', Lokasi: 'R3', Unit: 'Pcs', stokSistem: 4, stokFisik: '', walk: true
      }
    ];
    const { ctx, ensureEl } = createAppSandbox({
      fetch: async (_u, init) => {
        const b = JSON.parse(init.body || '{}');
        if (b.action === 'listGroupSessions') {
          pollListCount++;
          return {
            ok: true,
            json: async () => ({
              ok: true,
              sessions: [{
                sessionId: 'SH-POLL-1',
                sheetName: 'WH_POLL',
                status: 'shared',
                operator: 'Satria',
                updatedAt: '2026-06-01T08:02:00.000Z',
                docConfig: { blindCount: true, cutOffAt: '2026-06-01T08:00:00.000Z' },
                activeNow: 2,
                operatorStats: [
                  { name: 'Satria', rakCount: 2, txCount: 3, itemCount: 2, activeMs: 40000, avgMsPerItem: 20000, avgPerItemLabel: '20 dtk', activeNow: true, lastAt: '2026-06-01T08:02:00.000Z' },
                  { name: 'Dewa', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: true, lastAt: '2026-06-01T08:01:00.000Z' }
                ]
              }]
            })
          };
        }
        if (b.action === 'loadSession') {
          loadSessionCount++;
          const rowsResp = livePayloadRows.slice();
          if (loadSessionCount >= 2) {
            rowsResp[0] = {
              ...rowsResp[0],
              stokFisik: 15,
              operators: [
                ...rowsResp[0].operators,
                { op: 'Satria', qty: 5, ts: '2026-06-01T08:02:00.000Z' }
              ]
            };
          }
          return {
            ok: true,
            json: async () => ({
              ok: true,
              status: 'shared',
              updatedAt: loadSessionCount >= 2 ? '2026-06-01T08:02:00.000Z' : '2026-06-01T08:01:00.000Z',
              docConfig: { blindCount: true, cutOffAt: '2026-06-01T08:00:00.000Z' },
              rows: rowsResp
            })
          };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      }
    });

    const dashEl = ensureEl('dashboard-root', 'div');
    ensureEl('page-dashboard').classList.add('active');

    const unitRes = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'Satria', role: 'admin' };
        appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test/exec';
        appState.accounts = [{ id: 'wp', name: 'Gudang Poll', sheetName: 'WH_POLL' }];
        _dash.warehouseKey = 'WH_POLL';

        // Preview mode when flatRows is still empty while session summary has operatorStats
        const prevM = dashComputeOperatorStats([], [{
          sessionId: 'SH-PREV', status: 'shared',
          operatorStats: [{ name: 'Satria', rakCount: 2, txCount: 4, itemCount: 3, activeMs: 45000, activeNow: true }]
        }], { hasNonOpFilter: false });

        // Excludes isWalkInferred flatRows
        const walkExcluded = dashComputeOperatorStats([
          {
            sessionId: 'S-W', hasValue: true, lokasi: 'R1',
            countRecords: [{ op: 'Dewa', qty: 5, ts: '2026-06-01T08:00:10.000Z' }]
          },
          {
            sessionId: 'S-W', hasValue: true, lokasi: 'R9',
            countRecords: [{ op: 'Dewa', qty: 0, isWalkInferred: true, ts: '2026-06-01T08:01:00.000Z' }]
          }
        ], [{ sessionId: 'S-W', status: 'final' }], {});

        // Direct 8-operator card HTML: initial entering, then bump on Satria, XSS escape, & expand toggle
        const sess = {
          sessionId: 'SH-POLL-1',
          sheetName: 'WH_POLL',
          status: 'shared',
          operator: 'Satria',
          dateKey: '2026-06-01',
          updatedAt: '2026-06-01T08:01:00.000Z',
          docConfig: { blindCount: true, cutOffAt: '2026-06-01T08:00:00.000Z' },
          activeNow: 2,
          operatorStats: [
            { name: 'Satria', rakCount: 2, txCount: 2, itemCount: 2, activeMs: 20000, avgMsPerItem: 10000, avgPerItemLabel: '10 dtk', activeNow: true },
            { name: 'Dewa', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: true },
            { name: 'Yuli', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: false },
            { name: 'Rida', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: false },
            { name: 'Nadila', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: false },
            { name: 'Titi', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: false },
            { name: 'Kendro', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: false },
            { name: 'Xss<img src=x onerror=alert(1)>', rakCount: 1, txCount: 1, itemCount: 1, activeMs: 0, avgMsPerItem: null, avgPerItemLabel: '–', activeNow: false }
          ]
        };
        _dash.sessions = [sess];
        _dash.cache.set('SH-POLL-1', {
          sessionId: 'SH-POLL-1',
          sheetName: 'WH_POLL',
          status: 'shared',
          dateKey: '2026-06-01',
          updatedAt: '2026-06-01T08:01:00.000Z',
          docConfig: { blindCount: true, cutOffAt: '2026-06-01T08:00:00.000Z' },
          rows: [
            { 'Material Code': 'K-1', 'Material Name': 'Item 1', Lokasi: 'R1', Unit: 'Pcs', stokSistem: 999, stokFisik: 10, operators: [{ op: 'Satria', qty: 6, ts: '2026-06-01T08:00:20.000Z' }, { op: 'Satria', qty: 4, ts: '2026-06-01T08:00:40.000Z' }] },
            { 'Material Code': 'K-2', 'Material Name': 'Item 2', Lokasi: 'R2', Unit: 'Pcs', stokSistem: 8, stokFisik: 8, operators: [{ op: 'Dewa', qty: 5, ts: '2026-06-01T08:00:50.000Z' }, { op: 'Dewa', qty: 3, ts: '2026-06-01T08:01:00.000Z' }] },
            { 'Material Code': 'K-3', 'Material Name': 'Item 3', Lokasi: 'R3', Unit: 'Pcs', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Yuli', qty: 2, ts: '2026-06-01T08:01:02.000Z' }, { op: 'Yuli', qty: 3, ts: '2026-06-01T08:01:05.000Z' }] },
            { 'Material Code': 'K-4', 'Material Name': 'Item 4', Lokasi: 'R4', Unit: 'Pcs', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Rida', qty: 2, ts: '2026-06-01T08:01:08.000Z' }, { op: 'Rida', qty: 3, ts: '2026-06-01T08:01:10.000Z' }] },
            { 'Material Code': 'K-5', 'Material Name': 'Item 5', Lokasi: 'R5', Unit: 'Pcs', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Nadila', qty: 2, ts: '2026-06-01T08:01:12.000Z' }, { op: 'Nadila', qty: 3, ts: '2026-06-01T08:01:15.000Z' }] },
            { 'Material Code': 'K-6', 'Material Name': 'Item 6', Lokasi: 'R6', Unit: 'Pcs', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Titi', qty: 2, ts: '2026-06-01T08:01:18.000Z' }, { op: 'Titi', qty: 3, ts: '2026-06-01T08:01:20.000Z' }] },
            { 'Material Code': 'K-7', 'Material Name': 'Item 7', Lokasi: 'R7', Unit: 'Pcs', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Kendro', qty: 5, ts: '2026-06-01T08:01:25.000Z' }] },
            { 'Material Code': 'K-8', 'Material Name': 'Item 8', Lokasi: 'R8', Unit: 'Pcs', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Xss<img src=x onerror=alert(1)>', qty: 5, ts: '2026-06-01T08:01:30.000Z' }] }
          ]
        });
        renderDashboard();
        const html1 = document.getElementById('dashboard-root').innerHTML;

        // Verify operator Blind Count view hides both system stock (999) and admin ops panel
        appState.auth.role = 'operator';
        renderDashboard();
        const htmlOpBlind = document.getElementById('dashboard-root').innerHTML;
        appState.auth.role = 'admin';
        renderDashboard();

        // Click Dewa card -> sets operator filter, expands Dewa detail, keeps other cards compact
        dashHandleClick({ dataset: { val: 'Dewa' } }, 'toggleOperatorCard');
        const opFilterAfterClick = _dash.f.operator;
        const filteredRowsCount = _dash.lastFilteredOpItems.length;
        const htmlSelected = document.getElementById('dashboard-root').innerHTML;

        // Clear filter back -> toggle all details via header Detail button
        dashHandleClick({ dataset: { val: 'Dewa' } }, 'toggleOperatorCard');
        dashHandleClick({ dataset: {} }, 'toggleOpsDetail');
        const htmlAllDetail = document.getElementById('dashboard-root').innerHTML;
        dashHandleClick({ dataset: {} }, 'toggleOpsDetail');

        // Toggle expand -> Kendro appears
        dashHandleClick({ dataset: {} }, 'toggleOpsExpand');
        const htmlExpanded = document.getElementById('dashboard-root').innerHTML;

        return { prevM, walkExcluded, html1, htmlOpBlind, opFilterAfterClick, filteredRowsCount, htmlSelected, htmlAllDetail, htmlExpanded };
      })()
    `, ctx);

    assert.strictEqual(unitRes.prevM.isPreview, true);
    assert.strictEqual(unitRes.prevM.list[0].avgPerItemLabel, '15 dtk');
    assert.strictEqual(unitRes.walkExcluded.list[0].txCount, 1, 'Row walk auto-zeroed (isWalkInferred) tidak boleh dihitung sebagai transaksi operator');
    assert.strictEqual(unitRes.walkExcluded.list[0].rakCount, 1);

    const opsPanel1 = unitRes.html1.slice(unitRes.html1.indexOf('class="dash-ops-panel'), unitRes.html1.indexOf('</section>'));
    const opsPanelAllDetail = unitRes.htmlAllDetail.slice(unitRes.htmlAllDetail.indexOf('class="dash-ops-panel'), unitRes.htmlAllDetail.indexOf('</section>'));
    const opsPanelExpanded = unitRes.htmlExpanded.slice(unitRes.htmlExpanded.indexOf('class="dash-ops-panel'), unitRes.htmlExpanded.indexOf('</section>'));
    assert.ok(opsPanel1.includes('dash-ops-panel'));
    assert.ok(opsPanel1.includes('Aktivitas Petugas Real-Time'));
    assert.ok(opsPanel1.includes('dash-op-card is-compact is-me is-active-now is-entering'));
    assert.ok(opsPanel1.includes('dash-op-bar-fill is-live is-me'));
    assert.ok(!opsPanel1.includes('dash-op-detail'), 'Tampilan default harus ringkas tanpa detail sebelum diklik');
    assert.ok(!opsPanel1.includes('<span>Transaksi</span>'), 'Label detail Transaksi hanya tampil setelah diklik');
    assert.ok(!opsPanel1.includes('<span>Rak Dihitung</span>'), 'Label detail Rak Dihitung hanya tampil setelah diklik');
    assert.ok(!opsPanel1.includes('<span>Rata² / Item</span>'), 'Label detail Rata² / Item hanya tampil setelah diklik');
    assert.ok(opsPanel1.includes('toggleOpsDetail'), 'Tombol Detail harus tersedia untuk membuka seluruh detail');
    assert.ok(opsPanel1.includes('(+2 lainnya)'), 'Lebih dari 6 petugas wajib dilipat dengan tombol Lihat semua');
    assert.ok(!opsPanel1.includes('Kendro'), 'Petugas ke-7 belum tampil sebelum expand');
    assert.ok(!opsPanel1.includes('999'), 'Nilai sistem tidak boleh bocor ke kartu saat Mode Blind Count');
    assert.ok(!unitRes.htmlOpBlind.includes('999'), 'Nilai sistem tidak boleh bocor ke operator saat Mode Blind Count');
    assert.ok(!unitRes.htmlOpBlind.includes('dash-ops-panel'), 'Panel petugas admin tidak tampil pada Dasbor operator');

    assert.strictEqual(unitRes.opFilterAfterClick, 'Dewa');
    assert.strictEqual(unitRes.filteredRowsCount, 1);
    assert.ok(unitRes.htmlSelected.includes('dash-op-card is-detail-open is-selected is-active-now'), 'Kartu petugas terpilih wajib membuka detail dan ditandai is-selected');
    assert.ok(unitRes.htmlSelected.includes('<span>Transaksi</span>') && unitRes.htmlSelected.includes('<span>Rak Dihitung</span>') && unitRes.htmlSelected.includes('<span>Rata² / Item</span>'), 'Detail metrik lengkap harus muncul saat kartu diklik');
    assert.ok(unitRes.htmlSelected.includes('Filter aktif'), 'Indikator filter aktif muncul pada detail kartu terpilih');
    assert.ok(unitRes.htmlSelected.includes('>Satria<'), 'Kartu petugas lain tetap terlihat agar operator bisa pindah filter');

    assert.ok(opsPanelAllDetail.includes('is-all-detail') && opsPanelAllDetail.includes('>Ringkas<'), 'Tombol header Detail membuka semua detail dan berganti label Ringkas');
    assert.ok(opsPanelAllDetail.includes('dash-op-detail') && opsPanelAllDetail.includes('Porsi '));

    assert.ok(opsPanelExpanded.includes('Kendro'));
    assert.ok(opsPanelExpanded.includes('Tampilkan lebih ringkas'));
    assert.ok(!unitRes.htmlExpanded.includes('<img src=x'), 'Nama operator wajib di-escape untuk XSS');

    // 3. Test silent live polling: reset cache & animation state, run dashPollLiveUpdate twice, verify no skeleton & bump happens on 2nd poll
    vm.runInContext(`
      _dash.cache.clear();
      _dash.opsExpanded = false;
      _dash.opsDetailOpen = false;
      _dashOpSeenKeys.clear();
      _dashOpPrevVals.clear();
      dashInvalidateMemo();
    `, ctx);
    await ctx.dashPollLiveUpdate();
    assert.strictEqual(vm.runInContext(`_dash.loadingList || _dash.loadingRows`, ctx), false);
    const poll1Html = dashEl.innerHTML;
    assert.ok(poll1Html.includes('data-to="2"') && poll1Html.includes('~20 dtk'));

    await ctx.dashPollLiveUpdate(); // loadSessionCount === 2 bumps Satria tx 2 -> 3
    const poll2Html = dashEl.innerHTML;
    assert.ok(poll2Html.includes('is-bumped'), 'Pembaruan real-time harus memicu animasi is-bumped pada petugas yang bertumbuh');
    assert.ok(poll2Html.includes('data-from="2" data-to="3"'), 'Counter transaksi harus menganimasikan angka dari nilai sebelumnya ke nilai baru');
    assert.ok(pollListCount >= 2 && loadSessionCount >= 2);

    // 4. Navigating away from dashboard stops live polling timer cleanly
    ctx.startDashLivePoll();
    const timerRunning = vm.runInContext(`_dashLivePollTimer !== null`, ctx);
    assert.strictEqual(timerRunning, true);
    ctx.showPage('page-home');
    const timerStopped = vm.runInContext(`_dashLivePollTimer === null`, ctx);
    assert.strictEqual(timerStopped, true);
    if (typeof ctx.stopHomeLivePoll === 'function') ctx.stopHomeLivePoll();
    ctx.stopDashLivePoll();
  });

  await test('Reg-30 (Empty Batch/Tgl/Lokasi Upload CTA + Animated Progress + Worker Fallback + Error Recovery)', async () => {
    const XLSX = require(path.join(ROOT, 'xlsx.min.js'));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Material Code', 'Material Name', 'Batch', 'Tanggal Kedatangan', 'Lokasi', 'Stok Inventory', 'Unit'],
      ['NB-01', 'Mur M10', '', '', '', 25, 'Pcs'],
      ['NB-02', 'Baut M10', '', '', '', 40, 'Pcs']
    ]), 'Master');
    const ab = new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })).buffer;

    // 1. Worker hang/timeout fallback never hangs forever & parses empty optional fields cleanly
    const origSetTimeout = global.setTimeout;
    const origClearTimeout = global.clearTimeout;
    const { ctx, ensureEl } = createAppSandbox({
      fetch: async () => {
        // Check mid-flight animated progress bar while request is still running!
        return new Promise((resolve) => {
          origSetTimeout(() => {
            resolve({
              ok: true,
              status: 200,
              json: async () => ({ ok: true, updated: 0, inserted: 2, removed: 0 })
            });
          }, 550);
        });
      }
    });
    ctx.XLSX = XLSX;
    ctx.__testAb = ab;
    let workerTerminated = false;
    ctx.Worker = function HangingWorker() {
      return {
        onmessage: null,
        onerror: null,
        postMessage: () => { /* intentionally silent hang */ },
        terminate: () => { workerTerminated = true; }
      };
    };
    // Compress the 15s watchdog in test only so fallback executes in 25ms
    ctx.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms >= 15000 ? 25 : ms, ...args);
    ctx.clearTimeout = (id) => origClearTimeout(id);

    vm.runInContext(`
      appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
      appState.currentAccount = { id: 'g1', name: 'Gudang Utama', sheetName: 'Gudang_Utama' };
    `, ctx);

    const parsed = await ctx.parseExcelInWorker(ab);
    assert.strictEqual(workerTerminated, true, 'Worker yang macet wajib dihentikan dan dialihkan ke parser cadangan');
    assert.strictEqual(parsed.mode, 'standard');
    assert.strictEqual(parsed.summary.problems.length, 0);
    assert.strictEqual(parsed.data.length, 2);

    // 2. Render preview & verify inline Lanjutkan Upload CTA appears BEFORE gap details
    ctx.__parsedData = parsed.data;
    ctx.__parsedSummary = parsed.summary;
    const previewRes = vm.runInContext(`
      (() => {
        renderUploadPreviewAndGaps('Tanpa_Batch_Tgl_Lok.xlsx', __parsedData, __parsedSummary);
        const valHtml = document.getElementById('upload-validation').innerHTML;
        const inlineBtn = document.getElementById('upload-inline-btn');
        const mainBtn = document.getElementById('upload-btn');
        return {
          valHtml,
          hasReadyBar: valHtml.includes('id="upload-ready-bar"'),
          readyBeforeGap: valHtml.indexOf('id="upload-ready-bar"') < valHtml.indexOf('class="upload-gap-card"'),
          hasInlineCta: valHtml.includes('id="upload-inline-btn"') && valHtml.includes('Lanjutkan Upload (2 Baris)') && valHtml.includes('data-act="confirm-upload-excel"'),
          inlineBtnReady: !!inlineBtn,
          mainBtnShown: mainBtn.style.display !== 'none' && !mainBtn.disabled && mainBtn.innerHTML.includes('Lanjutkan Upload (2 Baris)'),
          excelLen: Array.isArray(appState.excelData) ? appState.excelData.length : 0
        };
      })()
    `, ctx);

    assert.strictEqual(previewRes.hasReadyBar, true);
    assert.strictEqual(previewRes.readyBeforeGap, true, 'Tombol Lanjutkan Upload wajib tampil di atas daftar catatan kolom kosong');
    assert.strictEqual(previewRes.hasInlineCta, true, 'Wajib ada tombol inline Lanjutkan Upload di ringkasan validasi');
    assert.strictEqual(previewRes.mainBtnShown, true);
    assert.strictEqual(previewRes.excelLen, 2);

    // 3. Single-chunk upload starts non-zero with active shimmer animation (NEVER frozen at 0%) & reaches 100%
    const uploadPromise = ctx.confirmAndUploadExcel();
    await new Promise(r => origSetTimeout(r, 40));
    const midHtml = ensureEl('upload-prog-box').innerHTML;
    assert.ok(midHtml.includes('upload-prog-wrap is-active'), 'Upload aktif wajib memakai class is-active');
    assert.ok(midHtml.includes('upload-prog-fill is-active'), 'Bar progres upload wajib punya animasi aktif');
    assert.ok(!midHtml.includes('width:0%') && !midHtml.includes('>0%<'), 'Progres upload tidak boleh macet di 0% saat sedang mengirim');

    await uploadPromise;
    const doneHtml = ensureEl('upload-prog-box').innerHTML;
    assert.ok(doneHtml.includes('upload-prog-wrap is-done') && doneHtml.includes('100%'));
    assert.strictEqual(vm.runInContext(`_uploadInFlight === false && _uploadProgTimer === null`, ctx), true);

    // 4. API failure recovers buttons cleanly without leaving upload stuck
    const failBox = createAppSandbox({
      fetch: async () => { throw new Error('Network down'); }
    });
    vm.runInContext(`
      appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
      appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test123/exec';
      appState.currentAccount = { id: 'g1', name: 'Gudang Utama', sheetName: 'Gudang_Utama' };
      appState.excelData = [{ 'Material Code': 'NB-01', 'Material Name': 'Mur M10', Batch: '', 'Tanggal Kedatangan': '', Lokasi: '', 'Stok Inventory': 25, Unit: 'Pcs' }];
    `, failBox.ctx);
    await failBox.ctx.confirmAndUploadExcel();
    const errProgHtml = failBox.ensureEl('upload-prog-box').innerHTML;
    assert.ok(errProgHtml.includes('upload-prog-wrap is-error'), 'Gagal koneksi wajib menampilkan status error bukan diam');
    assert.strictEqual(failBox.ensureEl('upload-btn').disabled, false, 'Tombol upload wajib aktif lagi setelah gagal agar user bisa coba lagi');
    assert.strictEqual(vm.runInContext(`_uploadInFlight === false && _uploadProgTimer === null`, failBox.ctx), true);
  });

  await test('Reg-31 (Walk Mode In-Progress Counting Status & Mobile Card Structure): avoid premature Perlu Hitung Ulang when counting 1 rack while other items remain', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('wk-entry', 'div');
    ensureEl('wk-log', 'div');
    ensureEl('sampling-list', 'div');

    const res = await vm.runInContext(`
      (async () => {
        confirmDialog = async () => 'ok';
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        appState.shared = false;
        appState.sessionId = 'S-REG31';
        appState.sessionDocConfig = { status: 'draft', tolerancePercent: 2, blindCount: false };
        appState.rows = [
          { 'Material Code': 'A02010010140', 'Material Name': 'Paper Foil IKEA Basic White 25° 1250mm', Spesifikasi: 'JH 774P-25 SMB NF BC 70G', Lokasi: '', Batch: '', Unit: 'm', stokSistem: 37550, stokFisik: '' },
          { 'Material Code': 'B02010010999', 'Material Name': 'Item Lain Belum Dihitung', Spesifikasi: '', Lokasi: 'D1', Batch: 'B1', Unit: 'm', stokSistem: 500, stokFisik: '' }
        ];
        invalidateGroups();
        walkReset();
        walkMode = true;

        // 1. Entry search & selected item card structure
        renderWalkEntry();
        const searchHtml = document.getElementById('wk-entry').innerHTML;
        walkSel = { code: 'A02010010140', name: 'Paper Foil IKEA Basic White 25° 1250mm', spek: 'JH 774P-25 SMB NF BC 70G', unit: 'm', supplier: '' };
        renderWalkEntry();
        const entryHtml = document.getElementById('wk-entry').innerHTML;

        // 2. Count 1 rack (C8, Batch 2604, TAG-1, Qty 125) while 1 other item is still pending
        document.getElementById('wk-batch').value = '2604';
        document.getElementById('wk-lok').value = 'C8';
        document.getElementById('wk-tag').value = 'TAG-1';
        document.getElementById('wk-qty').value = '125';
        await walkSave();
        const logInProg = document.getElementById('wk-log').innerHTML;

        // 3. Expanding manual audit drawer shows Konfirmasi Hitung Ulang on demand (targeted #wk-gsum update + full render)
        const g1 = [...groupMap().values()].find(gr => gr.counted);
        walkToggleAudit(g1.key);
        const gsumTargetHtml = document.getElementById('wk-gsum-' + wkId(g1.key)).innerHTML;
        renderWalkLog();
        const logAuditOpen = document.getElementById('wk-log').innerHTML;
        walkToggleAudit(g1.key);

        // 4. Blind Count mode during in-progress shortage: must say Tercatat & leak zero system numbers
        appState.sessionDocConfig.blindCount = true;
        renderWalkLog();
        const logBlind = document.getElementById('wk-log').innerHTML;
        appState.sessionDocConfig.blindCount = false;

        // 5. Surplus (fisik > sistem) must warn immediately even while other items are still pending
        const countedRowIdx = appState.rows.findIndex(r => hasStokValue(r.stokFisik));
        appState.rows[countedRowIdx].stokFisik = 40000;
        invalidateGroups();
        renderWalkLog();
        const logSurplus = document.getElementById('wk-log').innerHTML;

        // 6. When ALL items are counted (pending === 0), shortage MUST surface Perlu Hitung Ulang
        appState.rows[countedRowIdx].stokFisik = 125;
        const otherRow = appState.rows.find(r => r['Material Code'] === 'B02010010999');
        otherRow.stokFisik = 500;
        otherRow.walk = true;
        invalidateGroups();
        renderWalkLog();
        const logCompleted = document.getElementById('wk-log').innerHTML;

        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return { searchHtml, entryHtml, logInProg, gsumTargetHtml, logAuditOpen, logBlind, logSurplus, logCompleted };
      })()
    `, ctx);

    assert.ok(res.searchHtml.includes('wk-search-wrap') && res.searchHtml.includes('wk-search-in'), 'Form pencarian Mode Jalan wajib memakai struktur wk-search-wrap');
    assert.ok(res.entryHtml.includes('wk-entry-card') && res.entryHtml.includes('wk-grid-2') && res.entryHtml.includes('wk-save-btn'), 'Form isi item Mode Jalan wajib terstruktur dengan grid Lokasi + No Tag dan CTA penuh');

    assert.ok(res.logInProg.includes('wk-log-card') && res.logInProg.includes('wk-line-meta') && res.logInProg.includes('wk-line-ctrls'), 'Kartu tersimpan wajib memakai struktur 2-baris rapi (meta + kontrol sejajar)');
    assert.ok(res.logInProg.includes('Hitung Berjalan') && res.logInProg.includes('37.425'), 'Saat baru hitung 1 rak dan masih ada item belum dihitung, wajib tampil status Hitung Berjalan + sisa');
    assert.ok(!res.logInProg.includes('Perlu Hitung Ulang') && !res.logInProg.includes('Konfirmasi Hitung Ulang'), 'Tidak boleh langsung menampilkan Perlu Hitung Ulang / tombol Konfirmasi saat penghitungan masih berjalan');
    assert.ok(res.logInProg.includes('walk-toggle-audit'), 'Wajib menyediakan toggle opsional untuk mencatat alasan/verifikasi bila semua rak sudah dicek');

    assert.ok(res.gsumTargetHtml.includes('Konfirmasi Hitung Ulang') && res.gsumTargetHtml.includes('Pilih alasan selisih'), 'Update parsial #wk-gsum saat mengetuk toggle wajib menampilkan Konfirmasi Hitung Ulang dan dropdown alasan');
    assert.ok(res.logAuditOpen.includes('Konfirmasi Hitung Ulang') && res.logAuditOpen.includes('Pilih alasan selisih'), 'Mengetuk toggle verifikasi wajib membuka tombol Konfirmasi Hitung Ulang dan dropdown alasan');

    assert.ok(res.logBlind.includes('Tercatat') && !res.logBlind.includes('37.550') && !res.logBlind.includes('37.425') && !res.logBlind.includes('Sistem'), 'Mode Blind Count wajib menampilkan Tercatat tanpa membocorkan angka sistem/sisa');

    assert.ok(res.logSurplus.includes('Melebihi Sistem') && res.logSurplus.includes('2.450') && res.logSurplus.includes('Konfirmasi Hitung Ulang'), 'Jika fisik sudah melebihi sistem, wajib langsung memperingatkan Melebihi Sistem');

    assert.ok(res.logCompleted.includes('Perlu Hitung Ulang') && res.logCompleted.includes('Konfirmasi Hitung Ulang'), 'Setelah seluruh item selesai dihitung (pending 0), selisih kurang wajib memunculkan Perlu Hitung Ulang');
  });

  await test('Reg-32 (E2E Hardening): SW subpath Network-First, balanced Audit Drawer HTML, escaped Unit placeholder, Shared reason refresh & calm in-progress sound', async () => {
    // 1. SW subpath Network-First matching
    const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert.ok(swCode.includes("/(?:^|\\\/)(?:js|styles)\\\//.test(url.pathname)"), 'sw.js wajib mencocokkan /js/ dan /styles/ termasuk pada subpath deployment');
    assert.ok(swCode.includes("url.pathname.endsWith('/app-config.json')"), 'sw.js wajib melewati cache untuk app-config.json pada root maupun subpath');

    // 2. Runtime E2E checks
    const { ctx, ensureEl } = createAppSandbox({
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, seq: 1 }) })
    });
    ensureEl('sd-body', 'div');
    ensureEl('wk-entry', 'div');
    ensureEl('wk-log', 'div');

    const res = await vm.runInContext(`
      (async () => {
        confirmDialog = async () => 'ok';
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        appState.config.cloudSyncUrl = CLOUD_URL;
        appState.currentAccount = { id: 'g1', name: 'Gudang E2E', sheetName: 'Gudang_E2E' };
        appState.sessionId = 'S-REG32';
        appState.sessionDocConfig = { status: 'draft', tolerancePercent: 2, blindCount: false };

        // Escaped Unit placeholder
        appState.rows = [
          { 'Material Code': 'QUOT-1', 'Material Name': 'Pipa 12"', Lokasi: 'A1', Batch: 'B1', Unit: '12" pcs', stokSistem: 50, stokFisik: '' }
        ];
        invalidateGroups();
        const detailHtml = renderItemDetailPanel(0);

        // Balanced Audit Drawer HTML with 3+ stacked cell parts
        const auditRows = [
          { 'Material Code': 'DIV-1', 'Material Name': 'Item Div', Lokasi: 'A1', Batch: 'B1', 'Tanggal Kedatangan': '2025-01-01', Unit: 'Pcs', stokSistem: 100, stokFisik: 40, tagNo: 'T-1', operators: [{ op: 'a', qty: 20, tagNo: 'T-1A' }, { op: 'b', qty: 20, tagNo: 'T-1B' }] },
          { 'Material Code': 'DIV-1', 'Material Name': 'Item Div', Lokasi: 'A1', Batch: 'B1', 'Tanggal Kedatangan': '2025-01-01', Unit: 'Pcs', stokSistem: 0, stokFisik: 60, tagNo: 'T-2' }
        ];
        renderStoAuditReport('sd-body', auditRows, { status: 'final' }, {});
        const skuKey = buildStoAuditData(auditRows, { status: 'final' }).itemSummaries[0].key;
        toggleStoReportSku('sd-body', skuKey);
        const rptHtml = document.getElementById('sd-body').innerHTML;
        const openDivs = (rptHtml.match(/<div(?:\\s|>)/g) || []).length;
        const closeDivs = (rptHtml.match(/<\\/div>/g) || []).length;

        // Shared Mode setRowReasonCode refreshes #wk-gsum immediately
        appState.shared = true;
        SH = {
          sid: 'SH-REG32', creator: 'admin', status: 'shared',
          master: [{ 'Material Code': 'A02010010140', 'Material Name': 'Paper Foil', Lokasi: '', Batch: '', Unit: 'm', stokSistem: 37550 }],
          docConfig: { status: 'shared', tolerancePercent: 2, blindCount: false },
          entries: new Map(), queue: new Map(), annotations: new Map(),
          parts: [{ u: 'admin', ago: 1, done: true }],
          myDone: true, readyBusy: false, lastSync: Date.now()
        };
        walkReset();
        walkMode = true;
        shRebuild();
        walkSel = { code: 'A02010010140', name: 'Paper Foil', spek: '', unit: 'm', supplier: '' };
        renderWalkEntry();
        document.getElementById('wk-batch').value = '2604';
        document.getElementById('wk-lok').value = 'C8';
        document.getElementById('wk-tag').value = 'TAG-1';
        document.getElementById('wk-qty').value = '125';
        await walkSave();
        const gSh = [...groupMap().values()][0];
        const pIdx = appState.rows.findIndex(r => hasStokValue(r.stokFisik));
        document.getElementById('wk-gsum-' + wkId(gSh.key)).innerHTML = '';
        setRowReasonCode(pIdx, 'Salah Satuan / Konversi');
        const gsumAfterReason = document.getElementById('wk-gsum-' + wkId(gSh.key)).innerHTML;
        shStop();

        // Calm sound during in-progress Walk Mode counting
        appState.shared = false;
        appState.rows = [
          { 'Material Code': 'A02010010140', 'Material Name': 'Paper Foil', Lokasi: '', Batch: '', Unit: 'm', stokSistem: 37550, stokFisik: '' },
          { 'Material Code': 'B02010010999', 'Material Name': 'Other', Lokasi: 'D1', Batch: 'B1', Unit: 'm', stokSistem: 500, stokFisik: '' }
        ];
        invalidateGroups();
        walkReset();
        walkMode = true;
        walkSel = { code: 'A02010010140', name: 'Paper Foil', spek: '', unit: 'm', supplier: '' };
        renderWalkEntry();
        document.getElementById('wk-batch').value = '2604';
        document.getElementById('wk-lok').value = 'C8';
        document.getElementById('wk-tag').value = 'TAG-1';
        document.getElementById('wk-qty').value = '125';
        await walkSave();
        let inProgSound = '';
        const origPlay = playTxSound;
        playTxSound = (kind) => { inProgSound = kind; return true; };
        const rIdx = appState.rows.findIndex(r => hasStokValue(r.stokFisik));
        _rowSoundAt.delete(appState.rows[rIdx]);
        notifyIfBadVariance(rIdx);
        playTxSound = origPlay;

        clearTimeout(_localTimer);
        clearTimeout(samplingSaveTimer);
        _savePending = false;
        return {
          unitEscaped: detailHtml.includes('placeholder="Jumlah 12&quot; pcs..."'),
          openDivs,
          closeDivs,
          gsumAfterReasonHasSelected: gsumAfterReason.includes('Salah Satuan / Konversi') && gsumAfterReason.includes('selected'),
          inProgSound
        };
      })()
    `, ctx);

    assert.strictEqual(res.unitEscaped, true, 'Atribut placeholder Unit wajib di-escape agar tanda kutip tidak merusak HTML');
    assert.strictEqual(res.openDivs, res.closeDivs, 'Drawer rincian Audit STO wajib memiliki tag <div> dan </div> yang seimbang');
    assert.strictEqual(res.gsumAfterReasonHasSelected, true, 'setRowReasonCode di Sesi Bersama wajib langsung menyegarkan ringkasan #wk-gsum');
    assert.strictEqual(res.inProgSound, 'count', 'notifyIfBadVariance wajib memakai bunyi normal (bukan warn) saat penghitungan Mode Jalan masih berjalan');
  });

  await test('Reg-33 (Polling Backoff, >=12px Typography, Semantic h1 & Version Sync)', async () => {
    const css = readRel('styles/app.css');
    const html = readRel('index.html');
    const gs = readRel('Code.gs');
    const cfg = readRel('js/core/config.js');
    const sw = readRel('sw.js');
    const pkg = JSON.parse(readRel('package.json'));

    const smallCss = css.match(/font-size\s*:\s*(?:[0-9]|10|11)(?:\.\d+)?px/gi) || [];
    assert.strictEqual(smallCss.length, 0, 'styles/app.css tidak boleh memiliki font-size < 12px');

    const h1Matches = html.match(/<h1\b/gi) || [];
    assert.ok(h1Matches.length >= 10, `index.html wajib memiliki <h1> untuk login & semua halaman utama (dapat: ${h1Matches.length})`);
    assert.strictEqual((html.match(/<div\s+class="page-title"/gi) || []).length, 0, 'Tidak boleh ada <div class="page-title"> tersisa');

    const gsHeader = (gs.match(/Backend Google Apps Script v([0-9]+\.[0-9]+(?:\.[0-9]+)?)/) || [])[1];
    const gsConst = (gs.match(/const BACKEND_VERSION = '([^']+)'/) || [])[1];
    assert.strictEqual(gsHeader, gsConst, 'Header komentar Code.gs wajib cocok dengan BACKEND_VERSION');
    assert.strictEqual((cfg.match(/const APP_VERSION = '([^']+)'/) || [])[1], pkg.version, 'APP_VERSION wajib cocok dengan package.json');
    assert.strictEqual((sw.match(/const CACHE_NAME = 'sto-app-v([^']+)'/) || [])[1], pkg.version, 'sw.js CACHE_NAME wajib cocok dengan package.json');

    const jsSmall = [];
    for (const rel of ['js/features/sampling.js', 'js/features/reports-upload.js', 'js/features/dashboard.js', 'js/features/mutations.js', 'js/features/app.js']) {
      const src = readRel(rel);
      const hits = src.match(/font-size\s*:\s*(?:[0-9]|10|11)(?:\.\d+)?px/gi) || [];
      if (hits.length) jsSmall.push(`${rel}: ${hits.join(', ')}`);
    }
    assert.strictEqual(jsSmall.length, 0, `Inline JS template tidak boleh memiliki font-size < 12px (${jsSmall.join('; ')})`);

    const { ctx } = createAppSandbox();
    const pollRes = await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'andi', role: 'operator' };
        appState.shared = true;
        SH = { sid: 's_backoff', status: 'shared', since: 0, pollFail: 0, parts: [{ u: 'andi', ago: 1 }], entries: new Map(), queue: new Map(), polling: false, pollT: null };
        document.hidden = false;
        navigator.onLine = true;
        const origDelay = shPollDelay;
        const d0 = shPollDelay();
        callApi = async () => ({ ok: false });
        await shPoll();
        const fail1 = SH.pollFail;
        const d1 = shPollDelay();
        await shPoll();
        const fail2 = SH.pollFail;
        const d2 = shPollDelay();
        // Reset on success
        callApi = async () => ({ ok: true, seq: 1, entries: [], participants: [{ u: 'andi', ago: 1 }], status: 'shared' });
        await shPoll();
        const failAfterOk = SH.pollFail;
        // Hidden stops timer without rescheduling
        document.hidden = true;
        shSchedulePoll();
        const timerWhenHidden = SH.pollT;
        // Restore
        document.hidden = false;
        shStopPoll();
        const timerAfterStop = SH.pollT;
        return { d0, fail1, d1, fail2, d2, failAfterOk, timerWhenHidden, timerAfterStop, hasOrigDelay: typeof origDelay === 'function' };
      })()
    `, ctx);

    assert.strictEqual(pollRes.d0, 5000);
    assert.strictEqual(pollRes.fail1, 1);
    assert.strictEqual(pollRes.d1, 5000);
    assert.strictEqual(pollRes.fail2, 2);
    assert.strictEqual(pollRes.d2, 10000);
    assert.strictEqual(pollRes.failAfterOk, 0);
    assert.strictEqual(pollRes.timerWhenHidden, null, 'shSchedulePoll wajib menghentikan timer saat document.hidden === true');
    assert.strictEqual(pollRes.timerAfterStop, null);
  });

  await test('Reg-34 (Mutasi Date Filter, Daily/Location Summary & Excel/PDF Export)', async () => {
    const { ctx } = createAppSandbox();
    const res = await vm.runInContext(`
      (() => {
        const sheetsWritten = [];
        let xlsxFile = '';
        let pdfFile = '';
        let pdfPages = 1;
        XLSX = {
          utils: {
            book_new: () => ({ sheets: {} }),
            json_to_sheet: (rows) => ({ rows }),
            book_append_sheet: (wb, ws, name) => { wb.sheets[name] = ws; sheetsWritten.push({ name, rows: ws.rows }); }
          },
          writeFile: (wb, fname) => { xlsxFile = fname; }
        };
        const pdfTexts = [];
        window.jspdf = {
          jsPDF: function() {
            this.setFontSize = () => {};
            this.setFont = () => {};
            this.setFillColor = () => {};
            this.setTextColor = () => {};
            this.rect = () => {};
            this.text = (t) => { pdfTexts.push(String(t)); };
            this.addPage = () => { pdfPages++; };
            this.getNumberOfPages = () => pdfPages;
            this.setPage = () => {};
            this.save = (fname) => { pdfFile = fname; };
          }
        };
        _mutState.sheetName = 'Gudang Utama';
        _mutState.warehouseName = 'Gudang Utama';
        _mutState.filterType = 'ALL';
        _mutState.filterStatus = 'ALL';
        _mutState.filterQuery = '';
        _mutState.filterFromDate = '2026-12-01';
        _mutState.filterToDate = '2026-12-02';
        _mutState.mutations = [
          { mutId: 'm1', type: 'IN', status: 'ACTIVE', code: 'A1', name: '=HYPERLINK("x")', toLokasi: 'R1', qty: 10, unit: 'Pcs', effectiveAt: '2026-12-01T08:00:00Z', createdBy: 'admin' },
          { mutId: 'm2', type: 'MOVE', status: 'ACTIVE', code: 'A1', name: 'Baut', fromLokasi: 'R1', toLokasi: 'R2', qty: 4, unit: 'Pcs', effectiveAt: '2026-12-02T09:00:00Z', createdBy: 'admin' },
          { mutId: 'm3', type: 'OUT', status: 'VOID', code: 'A1', name: 'Baut', fromLokasi: 'R2', qty: 2, unit: 'Pcs', effectiveAt: '2026-12-02T10:00:00Z', createdBy: 'admin', voidedBy: 'admin' },
          { mutId: 'm4', type: 'OUT', status: 'ACTIVE', code: 'B2', name: 'Mur', fromLokasi: 'R1', qty: 5, unit: 'Pcs', effectiveAt: '2026-11-28T08:00:00Z', createdBy: 'admin' },
          { mutId: 'm5', type: 'MOVE', status: 'VOID', code: 'A1', name: 'Baut', fromLokasi: 'R3', toLokasi: 'R4', qty: 1, unit: 'Pcs', effectiveAt: '2026-12-02T11:00:00Z', createdBy: 'admin', voidedBy: 'admin' }
        ];
        const filtered = getFilteredMutations();
        const sum = buildMutasiReconciliationSummary(filtered);
        exportMutasiExcel();
        exportMutasiPdf();
        const firstTxSheet = sheetsWritten.find(s => s.name === 'Riwayat Mutasi');
        const dateSheet = sheetsWritten.find(s => s.name === 'Rekap Tanggal');
        const totalRow = dateSheet ? dateSheet.rows[dateSheet.rows.length - 1] : null;
        const r3 = sum.locRows.find(r => r.lokasi === 'R3');
        const r4 = sum.locRows.find(r => r.lokasi === 'R4');

        // Reversed date range check
        _mutState.filterFromDate = '2026-12-05';
        _mutState.filterToDate = '2026-12-01';
        const revFlag = isMutDateRangeReversed();
        const revLen = getFilteredMutations().length;

        return {
          filteredLen: filtered.length,
          totals: sum.totals,
          dateCount: sum.dateRows.length,
          locCount: sum.locRows.length,
          sheetNames: sheetsWritten.map(s => s.name),
          sanitizedName: firstTxSheet && firstTxSheet.rows[0] ? firstTxSheet.rows[0].Nama : '',
          totalRowTanggal: totalRow ? totalRow.Tanggal : '',
          totalRowIn: totalRow ? totalRow['Masuk (+)'] : -1,
          r3Void: r3 ? r3.voidCount : 0,
          r4Void: r4 ? r4.voidCount : 0,
          hasPdfPageLabel: pdfTexts.some(t => t.includes('Halaman 1 /')),
          hasPdfTypeFilter: pdfTexts.some(t => t.includes('Tipe: Semua Tipe')),
          hasPdfSummary: pdfTexts.some(t => t === 'Rekap Harian') && pdfTexts.some(t => t === 'Rekap per Lokasi'),
          revFlag,
          revLen,
          xlsxFile,
          pdfFile,
          pdfPages
        };
      })()
    `, ctx);

    assert.strictEqual(res.filteredLen, 4, 'Filter tanggal wajib menyaring m4 (2026-11-28)');
    assert.strictEqual(res.totals.active, 2);
    assert.strictEqual(res.totals.voidCount, 2);
    assert.strictEqual(res.totals.inQty, 10);
    assert.strictEqual(res.totals.moveQty, 4);
    assert.strictEqual(res.dateCount, 2);
    assert.strictEqual(res.locCount, 4);
    assert.strictEqual(res.r3Void, 1, 'VOID MOVE wajib menghitung void di lokasi asal');
    assert.strictEqual(res.r4Void, 1, 'VOID MOVE wajib menghitung void di lokasi tujuan');
    assert.deepStrictEqual(Array.from(res.sheetNames), ['Riwayat Mutasi', 'Rekap Tanggal', 'Rekap Lokasi']);
    assert.strictEqual(res.totalRowTanggal, 'TOTAL', 'Sheet Rekap Tanggal wajib punya baris TOTAL');
    assert.strictEqual(res.totalRowIn, 10);
    assert.ok(String(res.sanitizedName).startsWith("'="), 'Export Excel mutasi wajib mengamankan formula injection');
    assert.strictEqual(res.hasPdfPageLabel, true, 'PDF mutasi wajib memuat penomoran Halaman X / Y');
    assert.strictEqual(res.hasPdfTypeFilter, true, 'PDF mutasi wajib mencantumkan filter Tipe');
    assert.strictEqual(res.hasPdfSummary, true, 'PDF mutasi wajib menyertakan Rekap Harian & Rekap per Lokasi');
    assert.strictEqual(res.revFlag, true, 'Rentang tanggal terbalik harus terdeteksi');
    assert.strictEqual(res.revLen, 0, 'Rentang tanggal terbalik tidak boleh mengembalikan baris');
    assert.ok(res.xlsxFile.startsWith('Mutasi_Gudang_Utama_') && res.xlsxFile.endsWith('.xlsx'));
    assert.ok(res.pdfFile.startsWith('Mutasi_Gudang_Utama_') && res.pdfFile.endsWith('.pdf'));
  });

  await test('Reg-35 (Offline Barcode/QR Scanner for Mode Daftar & Mode Jalan)', async () => {
    const serverSrc = readRel('server.js');
    assert.ok(serverSrc.includes("camera=(self)"), 'server.js wajib mengizinkan camera=(self) di Permissions-Policy');
    assert.ok(!serverSrc.includes('camera=()'), 'server.js tidak boleh lagi memblokir camera=()');

    const htmlSrc = readRel('index.html');
    ['id="smp-scan-btn"', 'id="modal-scanner"', 'id="scan-video"', 'id="scan-torch-btn"', 'id="scan-beep-btn"', 'id="scan-manual-input"', 'id="scan-status"'].forEach(tok => {
      assert.ok(htmlSrc.includes(tok), `index.html wajib memuat ${tok}`);
    });

    const appSrc = readRel('js/features/app.js');
    assert.ok(appSrc.includes('closeScanModal'), 'visibilitychange wajib menutup kamera scanner saat tab/aplikasi disembunyikan');
    assert.ok(/addEventListener\('offline'[\s\S]{0,120}shStopPoll/.test(appSrc), 'Event offline wajib langsung menghentikan polling Sesi Bersama');

    const { ctx } = createAppSandbox();
    const res = await vm.runInContext(`
      (async function () {
        const jumped = [];
        const toasts = [];
        const sounds = [];
        const modalEvents = [];
        const origJump = jumpToTagRow;
        const origToast = showToast;
        const origRenderList = renderSamplingList;
        const origRenderWalk = renderWalkEntry;
        const origSound = playTxSound;
        const origFocusOpen = focusModalOnOpen;
        const origRestoreFocus = restoreModalFocus;
        const origResetScroll = resetModalScroll;
        let listRenders = 0;
        let walkRenders = 0;

        jumpToTagRow = function (idx) { jumped.push(idx); };
        showToast = function (msg, type) { toasts.push({ msg, type }); };
        playTxSound = function (kind) { sounds.push(kind); return true; };
        renderSamplingList = function () { listRenders++; };
        renderWalkEntry = function () { walkRenders++; };
        focusModalOnOpen = function (id) { modalEvents.push('focus:' + id); };
        restoreModalFocus = function (id) { modalEvents.push('restore:' + id); };
        resetModalScroll = function (id) { modalEvents.push('scroll:' + id); };

        const fakeEls = {};
        function ensureEl(id) {
          if (!fakeEls[id]) {
            fakeEls[id] = {
              id, value: '', textContent: '', innerHTML: '', className: '', hidden: false, disabled: false,
              attrs: {},
              classList: {
                _set: new Set(),
                add(c) { this._set.add(c); },
                remove(c) { this._set.delete(c); },
                toggle(c, f) { if (f === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (f) this._set.add(c); else this._set.delete(c); },
                contains(c) { return this._set.has(c); }
              },
              setAttribute(k, v) { this.attrs[k] = String(v); },
              focus() {},
              pause() {},
              play() { return Promise.resolve(); }
            };
          }
          return fakeEls[id];
        }
        const origGet = document.getElementById.bind(document);
        document.getElementById = function (id) { return ensureEl(id); };

        appState.rows = [
          { 'Material Code': 'SKU-100', 'Material Name': 'Baut Baja M10', 'Lokasi': 'A-01', 'Batch': 'B1', stokFisik: 5, tagNo: 'TAG-01' },
          { 'Material Code': 'SKU-100', 'Material Name': 'Baut Baja M10', 'Lokasi': 'A-02', 'Batch': 'B2', stokFisik: '', tagNo: 'TAG-02' },
          { 'Material Code': '8991234567890', 'Material Name': 'Oli Mesin 1L', 'Lokasi': 'B-01', 'Batch': '', stokFisik: '', tagNo: '' }
        ];

        const cleaned = normalizeScannedCode('  SKU-100\\r\\n\\t ');
        walkMode = false;
        ensureEl('smp-filter-lokasi').value = 'B-01';
        const rListSku = applyScannedCode('SKU-100', 'list');
        const listSearchVal = ensureEl('smp-search').value;
        const listFilterCleared = ensureEl('smp-filter-lokasi').value === '';
        const listFilterToastNotified = toasts[toasts.length - 1] && toasts[toasts.length - 1].msg.includes('filter aktif dibuka');

        const rListTag = applyScannedCode('TAG-01', 'list');
        const soundsBeforeMiss = sounds.length;
        const rListMiss = applyScannedCode('NO-SUCH-CODE', 'list');
        const missSound = sounds[soundsBeforeMiss];

        walkMode = true;
        walkSel = null;
        const rWalkEan = applyScannedCode('8991234567890', 'walk');
        const walkSelectedCode = walkSel ? walkSel.code : '';
        const rWalkTag = applyScannedCode('TAG-02', 'walk');
        const rWalkMiss = applyScannedCode('ZZZ-MISSING', 'walk');

        // Modal lifecycle & guard when already closed
        closeScanModal();
        const modalEventsWhenClosed = modalEvents.length;

        const origMedia = navigator.mediaDevices;
        const origBD = typeof BarcodeDetector !== 'undefined' ? BarcodeDetector : undefined;

        // 1) Fallback when BarcodeDetector missing
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { throw new Error('Should not be called without BarcodeDetector'); } } });
        globalThis.BarcodeDetector = undefined;
        openScanModal('list');
        await new Promise(r => setTimeout(r, 10));
        const noBdMsg = ensureEl('scan-status').textContent;
        const lifecycleOnOpen = modalEvents.slice();
        closeScanModal();
        const lifecycleAfterClose = modalEvents.slice();

        // 2) Async race condition: close during getSupportedFormats -> getUserMedia MUST NOT be called
        let gumCalls = 0;
        globalThis.BarcodeDetector = function () { this.detect = async () => []; };
        globalThis.BarcodeDetector.getSupportedFormats = () => new Promise(r => setTimeout(() => r(['qr_code', 'code_128', 'ean_13']), 25));
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { gumCalls++; return { getTracks: () => [], getVideoTracks: () => [] }; } } });
        openScanModal('walk');
        closeScanModal();
        await new Promise(r => setTimeout(r, 40));

        // 3) Permission denied message + retry button revealed
        globalThis.BarcodeDetector.getSupportedFormats = async () => ['qr_code', 'code_128', 'ean_13'];
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { const err = new Error('denied'); err.name = 'NotAllowedError'; throw err; } } });
        openScanModal('list');
        await new Promise(r => setTimeout(r, 15));
        const deniedMsg = ensureEl('scan-status').textContent;
        const retryVisibleOnDenied = ensureEl('scan-retry-btn').hidden === false;
        closeScanModal();

        // 4) Torch toggle + close cleanup
        let stoppedTracks = 0;
        let torchConstraints = [];
        _scanState.open = true;
        _scanState.torchOn = false;
        _scanState.torchSupported = true;
        _scanState.track = {
          applyConstraints(c) { torchConstraints.push(c); return Promise.resolve(); },
          stop() { stoppedTracks++; }
        };
        _scanState.stream = { getTracks() { return [_scanState.track]; } };
        await toggleScanTorch();
        const torchOnAfterToggle = _scanState.torchOn;
        closeScanModal();

        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: origMedia });
        if (origBD !== undefined) globalThis.BarcodeDetector = origBD;
        else delete globalThis.BarcodeDetector;
        document.getElementById = origGet;
        jumpToTagRow = origJump;
        showToast = origToast;
        playTxSound = origSound;
        focusModalOnOpen = origFocusOpen;
        restoreModalFocus = origRestoreFocus;
        resetModalScroll = origResetScroll;
        renderSamplingList = origRenderList;
        renderWalkEntry = origRenderWalk;

        return {
          cleaned,
          rListSku,
          listSearchVal,
          listFilterCleared,
          listFilterToastNotified,
          rListTag,
          rListMiss,
          missSound,
          hitSound: sounds[0],
          rWalkEan,
          walkSelectedCode,
          rWalkTag,
          rWalkMiss,
          jumped,
          modalEventsWhenClosed,
          lifecycleOnOpen,
          lifecycleAfterClose,
          noBdMsg,
          gumCalls,
          deniedMsg,
          retryVisibleOnDenied,
          torchOnAfterToggle,
          stoppedTracks,
          torchOffCalled: torchConstraints.length >= 2 && torchConstraints[torchConstraints.length - 1].advanced[0].torch === false,
          scanOpenAfterClose: _scanState.open,
          formats: Array.from(SCAN_FORMATS),
          listRenders,
          walkRenders
        };
      })()
    `, ctx);

    assert.strictEqual(res.cleaned, 'SKU-100');
    assert.deepStrictEqual(Array.from(res.formats), ['code_128', 'ean_13', 'qr_code']);
    assert.strictEqual(res.rListSku.ok, true);
    assert.strictEqual(res.rListSku.idx, 1, 'Mode Daftar harus memprioritaskan baris belum dihitung untuk SKU duplikat');
    assert.strictEqual(res.listSearchVal, 'SKU-100');
    assert.strictEqual(res.listFilterCleared, true, 'Filter lokasi harus dibersihkan jika hasil scan ada di lokasi lain');
    assert.strictEqual(res.listFilterToastNotified, true, 'Toast harus memberi tahu jika filter aktif ikut dibuka');
    assert.strictEqual(res.hitSound, 'count', 'Scan cocok harus memutar nada count');
    assert.strictEqual(res.missSound, 'warn', 'Scan tidak ditemukan harus memutar nada warn');
    assert.strictEqual(res.rListTag.ok, true);
    assert.strictEqual(res.rListTag.action, 'open-tag');
    assert.strictEqual(res.rListTag.idx, 0);
    assert.strictEqual(res.rListMiss.ok, false);
    assert.strictEqual(res.rWalkEan.ok, true);
    assert.strictEqual(res.walkSelectedCode, '8991234567890');
    assert.strictEqual(res.rWalkTag.ok, true);
    assert.strictEqual(res.rWalkTag.idx, 1);
    assert.strictEqual(res.rWalkMiss.ok, false);
    assert.strictEqual(res.modalEventsWhenClosed, 0, 'closeScanModal saat modal tertutup tidak boleh memanggil restoreModalFocus');
    assert.deepStrictEqual(Array.from(res.lifecycleOnOpen), ['scroll:modal-scanner', 'focus:modal-scanner']);
    assert.ok(Array.from(res.lifecycleAfterClose).includes('restore:modal-scanner'));
    assert.ok(res.noBdMsg.includes('Android Chrome'), 'Fallback BarcodeDetector harus memberi panduan jelas');
    assert.strictEqual(res.gumCalls, 0, 'Tutup cepat saat getSupportedFormats pending tidak boleh memanggil getUserMedia');
    assert.ok(res.deniedMsg.includes('Izin kamera ditolak'));
    assert.strictEqual(res.retryVisibleOnDenied, true);
    assert.strictEqual(res.torchOnAfterToggle, true);
    assert.strictEqual(res.stoppedTracks, 1, 'Menutup modal scanner wajib menghentikan track kamera');
    assert.strictEqual(res.torchOffCalled, true, 'Menutup modal scanner wajib mematikan lampu kilat');
    assert.strictEqual(res.scanOpenAfterClose, false);
  });

  await test('Reg-36 (Large-List 5,000+ SKU Performance: Incremental Append, Cached Search/LokInfo, Lazy Tag BinTotals & History Pagination)', async () => {
    const cssSrc = readRel('styles/app.css');
    const smpSrc = readRel('js/features/sampling.js');
    const rptSrc = readRel('js/features/reports-upload.js');
    const evSrc = readRel('js/core/events.js');

    assert.ok(cssSrc.includes('content-visibility:auto'), 'CSS harus memakai content-visibility:auto untuk daftar panjang');
    assert.ok(smpSrc.includes('IntersectionObserver'), 'Mode Daftar harus mendukung auto-scroll via IntersectionObserver');
    assert.ok(smpSrc.includes('insertAdjacentHTML'), 'loadMoreSampling harus melakukan append inkremental tanpa rebuild penuh');
    assert.ok(evSrc.includes("case 'walk-search': onWalkSearchInput()"), 'walk-search harus ter-debounce via onWalkSearchInput');
    assert.ok(evSrc.includes("case 'load-more-history': loadMoreHistory()"), 'load-more-history harus terhubung di events.js');
    assert.ok(rptSrc.includes('const HIST_PAGE = 40;'), 'Riwayat sesi harus dipaginasi per 40 item');
    assert.ok(!rptSrc.includes('>Tampilkan Semua (${sumSorted.length})<'), 'Audit Report tidak boleh membuang semua 5,000+ baris sekaligus ke DOM');

    const { ctx } = createAppSandbox();
    const res = vm.runInContext(`(() => {
      const rows = [];
      for (let i = 0; i < 5000; i++) {
        rows.push({
          'Material Code': 'SKU-' + String(i).padStart(5, '0'),
          'Material Name': 'Item Uji ' + i,
          'Spesifikasi': 'Spec ' + (i % 50),
          'Batch': i === 10 || i === 11 ? 'B-DUP' : ('B-' + (i % 100)),
          'Lokasi': i === 10 || i === 11 ? 'A-01' : ('R-' + (i % 40)),
          'Unit': 'Pcs',
          stokSistem: 10,
          stokFisik: i === 10 ? 10 : '',
          tagNo: i === 10 ? 'TAG-900' : (i === 11 ? 'TAG-901' : '')
        });
      }
      // Make rows 10 and 11 share Material Code + Batch + Lokasi to verify lazy binTotals itemLabel
      rows[11]['Material Code'] = rows[10]['Material Code'];
      appState.rows = rows;
      invalidateGroups();

      const t0 = Date.now();
      const idx = walkCodeIndex();
      const missTags = findRowsByTagQuery(rows, 'NOTAG-ZZZ', false);
      const hitTags = findRowsByTagQuery(rows, 'TAG-90', false);
      const lok1 = getWalkLokInfo('A-01');
      const lok2 = getWalkLokInfo('A-01');
      const sameCacheRef = lok1 === lok2;
      invalidateGroups();
      const lok3 = getWalkLokInfo('A-01');
      const clearedAfterInvalidate = lok3 !== lok1;
      const elapsed = Date.now() - t0;

      // Verify incremental loadMoreSampling appends into sentinel instead of full innerHTML rebuild
      const domNodes = {
        'sampling-list': {
          innerHTML: '', dataset: {},
          _sentinel: null,
          get querySelector() { return () => null; }
        }
      };
      let insertCount = 0;
      let appendedChunkLen = 0;
      let removedSentinel = false;
      let updatedBtnText = '';
      const fakeBtn = { textContent: '' };
      const fakeSentinel = {
        parentElement: null,
        insertAdjacentHTML(pos, html) { insertCount++; appendedChunkLen += html.length; },
        remove() { removedSentinel = true; },
        querySelector() { return fakeBtn; }
      };
      fakeSentinel.parentElement = domNodes['sampling-list'];
      const origGetById = document.getElementById;
      document.getElementById = (id) => {
        if (id === 'sampling-list') return domNodes['sampling-list'];
        if (id === 'smp-load-more-sentinel') return fakeSentinel;
        return origGetById ? origGetById(id) : null;
      };
      walkMode = false;
      _smpLastGroups = new Array(200).fill(null).map((_, k) => ([{ r: rows[k], i: k }]));
      _smpShownCount = 80;
      smpRenderLimit = 80;
      loadMoreSampling();
      const shownAfterAppend = _smpShownCount;
      updatedBtnText = fakeBtn.textContent;
      loadMoreSampling();
      const shownAfterAppend2 = _smpShownCount;
      document.getElementById = origGetById;

      // Verify history pagination
      const fakeHistEl = { innerHTML: '' };
      const origGetById2 = document.getElementById;
      document.getElementById = (id) => (id === 'history-list' ? fakeHistEl : (origGetById2 ? origGetById2(id) : null));
      historySessions = new Array(95).fill(null).map((_, k) => ({
        sessionId: 'S-' + k,
        status: 'final',
        operator: 'op' + (k % 3),
        updatedAt: '2026-12-01T08:00:00Z',
        stats: { match: 5, over: 0, short: 0, total: 5, ira: 100, needRecount: 0 }
      }));
      resetHistoryRenderLimit();
      renderHistoryList();
      const histPage1HasMore = fakeHistEl.innerHTML.includes('data-act="load-more-history"') && fakeHistEl.innerHTML.includes('40 dari 95 sesi');
      loadMoreHistory();
      const histPage2HasMore = fakeHistEl.innerHTML.includes('80 dari 95 sesi');
      loadMoreHistory();
      const histPage3NoMore = !fakeHistEl.innerHTML.includes('data-act="load-more-history"');
      document.getElementById = origGetById2;

      return {
        idxLen: idx.length,
        hasCodeLow: idx[0].codeLow === idx[0].code.toLowerCase(),
        missCount: missTags.length,
        hitLabels: hitTags.map(h => h.itemLabel).sort(),
        sameCacheRef,
        clearedAfterInvalidate,
        elapsed,
        insertCount,
        appendedChunkLen,
        shownAfterAppend,
        updatedBtnText,
        shownAfterAppend2,
        removedSentinel,
        histPage1HasMore,
        histPage2HasMore,
        histPage3NoMore
      };
    })()`, ctx);

    assert.strictEqual(res.idxLen, 4999, '5000 baris dengan 1 kode duplikat harus menghasilkan 4999 SKU unik');
    assert.strictEqual(res.hasCodeLow, true, 'walkCodeIndex wajib menyimpan codeLow ter-precompute');
    assert.strictEqual(res.missCount, 0);
    assert.deepStrictEqual(Array.from(res.hitLabels), ['Item #1/2', 'Item #2/2'], 'Lazy binTotals wajib mempertahankan label Item #pos/total akurat');
    assert.strictEqual(res.sameCacheRef, true, 'getWalkLokInfo harus memakai cache untuk rak & rows yang sama');
    assert.strictEqual(res.clearedAfterInvalidate, true, 'invalidateGroups wajib menghapus cache walkLokInfo');
    assert.ok(res.elapsed < 1000, 'Operasi pencarian & indeks 5,000 baris harus cepat (<1s di VM test)');
    assert.strictEqual(res.insertCount, 2, 'loadMoreSampling harus memanggil insertAdjacentHTML secara inkremental');
    assert.ok(res.appendedChunkLen > 0);
    assert.strictEqual(res.shownAfterAppend, 160);
    assert.ok(res.updatedBtnText.includes('160 dari 200 item'));
    assert.strictEqual(res.shownAfterAppend2, 200);
    assert.strictEqual(res.removedSentinel, true, 'Sentinel harus dihapus setelah semua item termuat');
    assert.strictEqual(res.histPage1HasMore, true);
    assert.strictEqual(res.histPage2HasMore, true);
    assert.strictEqual(res.histPage3NoMore, true);
  });

  await test('Reg-37 (Non-Blocking Transaction Notifications: Top Anchor, Slot Key Replacement & No Stacking)', () => {
    const cssSrc = readRel('styles/app.css');
    const smpSrc = readRel('js/features/sampling.js');
    const mutSrc = readRel('js/features/mutations.js');
    const appSrc = readRel('js/features/app.js');

    assert.ok(cssSrc.includes('top:calc(12px + var(--offline-offset, 0px)'), 'Toast mobile harus berada di atas agar tidak menutup input/tombol Simpan/keyboard');
    assert.ok(cssSrc.includes('.toast-dur-xs .toast-prog'), 'Toast transaksi singkat harus punya progress bar toast-dur-xs');
    assert.ok(smpSrc.includes("dismissToastByKey('scan')"), 'Simpan item setelah scan harus menutup toast scan lama');
    assert.ok(smpSrc.includes("{ key: 'tx', duration: 2000 }"), 'Toast simpan STO harus memakai slot key tx singkat');
    assert.ok(mutSrc.includes("{ key: 'mut-tx'"), 'Toast simpan/sync/void Mutasi harus memakai slot key mut-tx');
    assert.ok(!appSrc.includes("triggerLoginShake();\n    showToast(msg, 'error');"), 'Error login inline tidak boleh dobel dengan toast melayang');

    const { ctx, ensureEl } = createAppSandbox();
    const toastRoot = ensureEl('toast');
    const idA = ctx.showToast('SKU-001: +10 · Total 10', 'success', { key: 'tx', duration: 2000 });
    const idB = ctx.showToast('SKU-002: +5 · Total 5', 'success', { key: 'tx', duration: 2000 });
    const idC = ctx.showToast('Qty tidak valid', 'error', { key: 'tx' });
    assert.strictEqual(idA, idB, 'Toast transaksi berturut-turut dengan key sama harus mengganti elemen yang sama');
    assert.strictEqual(idA, idC, 'Perubahan tipe di key yang sama harus tetap memakai slot yang sama');
    assert.strictEqual(toastRoot.children.length, 1, '3 transaksi cepat hanya boleh menampilkan 1 toast aktif');
    assert.ok(toastRoot.children[0].className.includes('toast-error'), 'Kelas tipe toast harus ikut berubah saat diganti in-place');
    assert.strictEqual(toastRoot.children[0].getAttribute('role'), 'alert');

    ctx.showToast('Tag ditemukan: TAG-01', 'info', { key: 'scan', duration: 1800 });
    assert.strictEqual(toastRoot.children.length, 2);
    ctx.dismissToastByKey('scan');
    assert.ok(toastRoot.children[1].classList.contains('is-leaving'), 'dismissToastByKey harus menutup toast scan saat item disimpan');
  });

  await test('Reg-38 (Web Audio Reliability): interrupted/suspended unlock, resume dedup, statechange, mute-on-resume, silentSound & call sites', async () => {
    const cfgSrc = readRel('js/core/config.js');
    const smpSrc = readRel('js/features/sampling.js');
    const mutSrc = readRel('js/features/mutations.js');
    const appSrc = readRel('js/features/app.js');

    // Static checks for mobile gesture & lifecycle listeners and call-site pre-unlock
    assert.ok(cfgSrc.includes("['pointerdown', 'touchend', 'click', 'keydown']"), 'unlock listeners harus mencakup touchend & click');
    assert.ok(cfgSrc.includes("visibilitychange"), 'harus ada listener visibilitychange untuk bangun audio');
    assert.ok(cfgSrc.includes("pageshow"), 'harus ada listener pageshow untuk bangun audio');
    assert.ok(smpSrc.includes("playTxSound('error', 'save-auth')"), 'authExpired pada saveItemNow harus memutar bunyi error');
    assert.ok(smpSrc.includes("playTxSound(pend ? 'error' : 'done', 'sh-closed-other')"), 'shOnClosedByOther tidak boleh mencampur done + error');
    assert.ok(smpSrc.includes("pend ? { silentSound: true } : {}"), 'shOnClosedByOther harus membungkam toast error ganda');
    assert.ok(smpSrc.includes("unlockTxAudio(true)"), 'sharedFinish/finishSampling/openScanModal harus pre-unlock audio');
    assert.ok(appSrc.includes("unlockTxAudio(true)"), 'doLogin harus pre-unlock audio sebelum fetch');
    assert.ok(mutSrc.includes("playTxSound('done', 'mut-sync')"), 'syncMutasiQueueNow sukses harus memutar nada done');

    const { ctx } = createAppSandbox();
    const res = await vm.runInContext(`
      (async () => {
        let resumeCalls = 0;
        let primeStarts = 0;
        let oscStarts = 0;
        let oscDisc = 0;
        let gainDisc = 0;
        let lastGain = 0;
        let fakeNow = 10000;
        let resolveDelayedResume = null;
        let nextResumeMode = 'fast';
        let lastOscOnEnded = null;
        let stateListeners = [];

        Date.now = () => fakeNow;
        window.AudioContext = function FakeAudioContext() {
          this.state = 'interrupted';
          this.currentTime = 0;
          this.destination = {};
          this.addEventListener = (ev, fn) => { if (ev === 'statechange') stateListeners.push(fn); };
          this.resume = () => {
            resumeCalls++;
            if (nextResumeMode === 'delayed') {
              return new Promise(resolve => { resolveDelayedResume = resolve; });
            }
            this.state = 'running';
            return Promise.resolve();
          };
          this.createBuffer = () => ({});
          this.createBufferSource = () => ({
            buffer: null,
            connect() {},
            disconnect() {},
            onended: null,
            start() { primeStarts++; }
          });
          this.createOscillator = () => {
            const osc = {
              type: 'sine',
              frequency: { setValueAtTime() {} },
              connect() {},
              disconnect() { oscDisc++; },
              start() { oscStarts++; },
              stop() {},
              onended: null
            };
            lastOscOnEnded = osc;
            return osc;
          };
          this.createGain = () => ({
            gain: {
              setValueAtTime() {},
              exponentialRampToValueAtTime(v) { if (v > lastGain) lastGain = v; }
            },
            connect() {},
            disconnect() { gainDisc++; }
          });
        };

        // 1. Resume deduplication on overlapping pointerdown/touchend/click while blocked
        _resetTxAudioCtx();
        nextResumeMode = 'delayed';
        unlockTxAudio(true);
        unlockTxAudio(true);
        unlockTxAudio(true);
        const dedupedResumeCalls = resumeCalls;
        const primedBeforeRunning = _txAudioPrimed;
        _txAudioCtx.state = 'running';
        if (resolveDelayedResume) resolveDelayedResume();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        const primedAfterRunning = _txAudioPrimed;
        const primeCountAfterWake = primeStarts;

        // 2. statechange resets _txAudioPrimed when context drops to interrupted
        _txAudioCtx.state = 'interrupted';
        stateListeners.forEach(fn => fn());
        const primedAfterInterrupt = _txAudioPrimed;

        // 3. Rapid consecutive sounds with same key: 120ms blocked, 300ms allowed
        _txAudioCtx.state = 'running';
        const firstPlay = playTxSound('error', 'toast-err');
        fakeNow += 120;
        const blockedDoubleTap = playTxSound('error', 'toast-err');
        fakeNow += 180; // total +300ms since firstPlay
        const secondRapidPlay = playTxSound('error', 'toast-err');

        // 4. Node cleanup on ended
        if (lastOscOnEnded && typeof lastOscOnEnded.onended === 'function') lastOscOnEnded.onended();

        // 5. Deferred resume: two overlapping calls play only ONCE, and 500ms cold wake succeeds
        _txAudioCtx.state = 'suspended';
        nextResumeMode = 'delayed';
        const beforeColdOsc = oscStarts;
        fakeNow += 500;
        playTxSound('done', 'cold-test');
        playTxSound('done', 'cold-test');
        fakeNow += 500; // within 750ms cold-wake window
        _txAudioCtx.state = 'running';
        if (resolveDelayedResume) resolveDelayedResume();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        const coldWakeOscPlayed = oscStarts - beforeColdOsc;

        // 6. Stale resume (>750ms) does NOT play a late ghost tone
        _txAudioCtx.state = 'suspended';
        nextResumeMode = 'delayed';
        const beforeStaleOsc = oscStarts;
        fakeNow += 500;
        playTxSound('done', 'late-test');
        fakeNow += 900; // exceeds 750ms max delay
        _txAudioCtx.state = 'running';
        if (resolveDelayedResume) resolveDelayedResume();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        const stalePlayed = oscStarts > beforeStaleOsc;

        // 7. Muting while resume is pending cancels the queued chime
        _txAudioCtx.state = 'suspended';
        nextResumeMode = 'delayed';
        const beforeMuteOsc = oscStarts;
        fakeNow += 500;
        playTxSound('done', 'mute-test');
        setSoundEnabled(false, true);
        _txAudioCtx.state = 'running';
        if (resolveDelayedResume) resolveDelayedResume();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        const mutedResumePlayed = oscStarts > beforeMuteOsc;
        setSoundEnabled(true, true);

        // 8. showToast silentSound prevents automatic toast-err sound
        const beforeSilentToast = oscStarts;
        fakeNow += 500;
        showToast('err custom', 'error', { silentSound: true });
        const silentToastPlayed = oscStarts > beforeSilentToast;

        return {
          dedupedResumeCalls,
          primedBeforeRunning,
          primedAfterRunning,
          primeCountAfterWake,
          primedAfterInterrupt,
          firstPlay,
          blockedDoubleTap,
          secondRapidPlay,
          oscDisc,
          gainDisc,
          lastGain,
          coldWakeOscPlayed,
          stalePlayed,
          mutedResumePlayed,
          silentToastPlayed
        };
      })()
    `, ctx);

    assert.strictEqual(res.dedupedResumeCalls, 1, '3 panggilan unlockTxAudio saat resume berjalan harus digabung menjadi 1 resume()');
    assert.strictEqual(res.primedBeforeRunning, false, '_txAudioPrimed tidak boleh true sebelum state running');
    assert.strictEqual(res.primedAfterRunning, true, '_txAudioPrimed harus true setelah resume ke running');
    assert.ok(res.primeCountAfterWake >= 1, 'unlockTxAudio harus memutar silent prime buffer');
    assert.strictEqual(res.primedAfterInterrupt, false, 'statechange interrupted harus mereset _txAudioPrimed');
    assert.strictEqual(res.firstPlay, true);
    assert.strictEqual(res.blockedDoubleTap, false, 'double-tap <260ms tetap di-debounce');
    assert.strictEqual(res.secondRapidPlay, true, 'transaksi beruntun >260ms tidak boleh dibungkam cooldown 1200ms lama');
    assert.ok(res.oscDisc >= 1 && res.gainDisc >= 1, 'node oscillator dan gain harus di-disconnect setelah selesai');
    assert.ok(res.lastGain >= 0.11, 'peakGain harus cukup terdengar untuk lingkungan gudang');
    assert.strictEqual(res.coldWakeOscPlayed, 3, '2 panggilan identik saat resume cold-wake 500ms hanya boleh memutar 1 pola done (3 nada)');
    assert.strictEqual(res.stalePlayed, false, 'resume yang tertunda >750ms tidak boleh memutar bunyi telat');
    assert.strictEqual(res.mutedResumePlayed, false, 'mematikan bunyi saat resume tertunda harus membatalkan nada');
    assert.strictEqual(res.silentToastPlayed, false, 'showToast dengan silentSound:true tidak boleh memutar nada error');
  });

  await test('Reg-39 (Operator Beranda Declutter): deduplicates active session, hides admin telemetry/IRA ring & keeps 2 simple recent rows', async () => {
    const html = readRel('index.html');
    const css = readRel('styles/app.css');

    assert.ok(!html.includes('id="home-op-account-sub"'), 'Kartu duplikat Akun & Pengaturan mobile operator harus dihapus dari Beranda');
    assert.ok(html.includes('class="admin-only mobile-home-only"'), 'Shortcut mobile Analitik & Laporan harus disembunyikan untuk operator');
    assert.ok(css.includes('body:not(.is-admin) #home-wh-meta-left{display:none}'), 'Meta jumlah gudang duplikat disembunyikan untuk operator');

    const { ctx, ensureEl } = createAppSandbox();
    const secEl = ensureEl('home-live-section', 'div');
    const titleEl = ensureEl('home-live-title', 'div');
    const liveBox = ensureEl('home-live-list', 'div');
    const recentBox = ensureEl('home-recent-list', 'div');
    const heroMetric = ensureEl('home-hero-metric', 'div');
    const heroSub = ensureEl('home-hero-sub', 'div');
    const heroRing = ensureEl('home-hero-ring', 'div');
    ensureEl('home-hero-ring-fg', 'div');
    ensureEl('home-hero-ring-val', 'div');

    const out = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'Budi', role: 'operator' };
        appState.currentAccount = { id: 'a1', name: 'Gudang Utama', sheetName: 'Sheet10' };
        appState.accounts = [{ id: 'a1', name: 'Gudang Utama', sheetName: 'Sheet10' }];

        // 1. Operator Hero hides IRA ring & accuracy jargon
        updateHomeHeroMetricFromSessions([{
          sessionId: 'S-OLD',
          status: 'final',
          updatedAt: '2026-06-01T08:00:00.000Z',
          stats: { match: 80, over: 10, short: 10, total: 100, counted: 100, ira: 80, needRecount: 5 }
        }]);
        const opHero = {
          metric: document.getElementById('home-hero-metric').textContent,
          sub: document.getElementById('home-hero-sub').textContent,
          ringHidden: document.getElementById('home-hero-ring').classList.contains('is-hidden')
        };

        // 2. Operator duplicate active session is hidden from live section
        _homeResumeSessionId = 'SH-OWN';
        renderHomeLiveList([{
          sessionId: 'SH-OWN',
          sheetName: 'Sheet10',
          warehouseName: 'Gudang Utama',
          status: 'shared',
          mode: 'shared',
          operator: 'Budi',
          participants: ['Budi'],
          stats: { match: 5, over: 0, short: 0, total: 20, counted: 5, ira: 100 }
        }]);
        const dupHidden = document.getElementById('home-live-section').style.display === 'none';
        const dupHtml = document.getElementById('home-live-list').innerHTML;

        // 3. Operator sees simplified card for another team session (no Aktivitas Per Petugas / KPI / Batalkan)
        renderHomeLiveList([{
          sessionId: 'SH-OTHER',
          sheetName: 'Sheet10',
          warehouseName: 'Gudang Utama',
          status: 'shared',
          mode: 'shared',
          operator: 'Sari',
          participants: ['Sari', 'Dewa'],
          operatorStats: [{ name: 'Sari', rakCount: 3, txCount: 9, itemCount: 8, avgPerItemLabel: '12 dtk', activeNow: true }],
          pace: { totalRaks: 3, totalTx: 9, avgPerItemLabel: '12 dtk', activeLabel: '5 mnt', hasMeasure: true },
          updatedAt: '2026-06-01T08:05:00.000Z',
          stats: { match: 10, over: 2, short: 1, total: 50, counted: 13, ira: 76.9 }
        }]);
        const opLiveTitle = document.getElementById('home-live-title').textContent;
        const opLiveHtml = document.getElementById('home-live-list').innerHTML;

        // 4. Operator Recent Activity caps at 2 rows without IRA% or perlu cek
        renderHomeRecentList([
          { sessionId: 'R1', status: 'final', operator: 'Budi', updatedAt: '2026-06-01T08:00:00.000Z', stats: { match: 9, over: 1, short: 0, total: 10, counted: 10, ira: 90, needRecount: 1 } },
          { sessionId: 'R2', status: 'final', operator: 'Sari', updatedAt: '2026-06-01T07:00:00.000Z', stats: { match: 5, over: 0, short: 0, total: 5, counted: 5, ira: 100, needRecount: 0 } },
          { sessionId: 'R3', status: 'final', operator: 'Dewa', updatedAt: '2026-05-31T08:00:00.000Z', stats: { match: 4, over: 0, short: 0, total: 4, counted: 4, ira: 100, needRecount: 0 } }
        ]);
        const opRecentHtml = document.getElementById('home-recent-list').innerHTML;

        return { opHero, dupHidden, dupHtml, opLiveTitle, opLiveHtml, opRecentHtml };
      })()
    `, ctx);

    assert.strictEqual(out.opHero.metric, 'Siap Hitung Stok');
    assert.ok(!out.opHero.sub.includes('IRA') && !out.opHero.sub.includes('selisih'), 'Hero operator tidak boleh penuh istilah IRA/selisih');
    assert.strictEqual(out.opHero.ringHidden, true, 'Ring IRA disembunyikan pada hero idle operator');
    assert.strictEqual(out.dupHidden, true, 'Sesi yang sudah muncul di Resume tidak boleh diduplikasi di Sesi Tim Aktif');
    assert.strictEqual(out.dupHtml, '');
    assert.strictEqual(out.opLiveTitle, 'Sesi Tim Aktif');
    assert.ok(out.opLiveHtml.includes('Gabung Hitung'), 'Kartu tim operator wajib punya 1 aksi utama Gabung Hitung');
    assert.ok(out.opLiveHtml.includes('Detail'), 'Kartu tim operator wajib punya aksi sekunder Detail');
    assert.ok(!out.opLiveHtml.includes('Aktivitas Per Petugas'), 'Grid per-petugas disembunyikan dari Beranda operator');
    assert.ok(!out.opLiveHtml.includes('transaksi'), 'Strip KPI transaksi disembunyikan dari Beranda operator');
    assert.ok(!out.opLiveHtml.includes('Batalkan'), 'Tombol Batalkan tidak tampil langsung di Beranda operator');
    assert.ok(out.opRecentHtml.includes('R1') && out.opRecentHtml.includes('R2'));
    assert.ok(!out.opRecentHtml.includes('R3'), 'Riwayat Beranda operator dibatasi maks 2 item');
    assert.ok(!out.opRecentHtml.includes('% Sesuai') && !out.opRecentHtml.includes('perlu cek'), 'Riwayat operator bebas jargon IRA & perlu cek');
    assert.ok(secEl && titleEl && liveBox && recentBox && heroMetric && heroSub && heroRing);
  });

  await test('Reg-40 (Beranda CTA & Dasbor Cleanup): single refresh, active STO Baru secondary, Belum Sinkron, progressive +100 & role-aware Dasbor', async () => {
    const html = readRel('index.html');
    const dashSrc = readRel('js/features/dashboard.js');

    // 1. Beranda: no duplicate Perbarui link inside home-live-section, hero CTA id exists
    const liveIdx = html.indexOf('id="home-live-section"');
    const liveHeadSlice = html.slice(liveIdx, liveIdx + 300);
    assert.ok(!liveHeadSlice.includes('data-act="home-refresh"'), 'Link Perbarui duplikat di header STO Sedang Berjalan harus dihapus');
    assert.ok(html.includes('id="home-hero-start-btn"'), 'Tombol Mulai STO di hero harus memiliki id home-hero-start-btn');

    // 2. Dasbor: Indonesian Belum Sinkron, no bulk Semua (totalCount) DOM dump, filter hint present
    assert.ok(!dashSrc.includes('>UNSYNCED<'), 'Label bahasa Inggris UNSYNCED harus diganti ke Belum Sinkron');
    assert.ok(dashSrc.includes('>Belum Sinkron<'), 'Chip status harus memakai Belum Sinkron');
    assert.ok(!dashSrc.includes('Semua (${totalCount})'), 'Tombol Semua (N) yang merender 5000+ baris sekaligus harus dihapus dari Dasbor');
    assert.ok(dashSrc.includes('Ketuk kartu untuk filter'), 'Panel aktivitas petugas di Dasbor Admin harus memberi petunjuk klik filter');

    // 3. Runtime check: Operator vs Admin Dasbor hero/KPI/controls + Beranda resume CTA demotion
    const { ctx, ensureEl } = createAppSandbox();
    const homePage = ensureEl('page-home', 'div');
    const startBtn = ensureEl('home-hero-start-btn', 'button');
    startBtn.classList.add('is-primary');
    const startSpan = { textContent: 'Mulai STO' };
    startBtn.querySelector = (sel) => sel === 'span' ? startSpan : null;
    ensureEl('home-resume-slot', 'div');
    ensureEl('home-live-list', 'div');
    ensureEl('home-live-section', 'div');
    ensureEl('dashboard-root', 'div');

    const rt = await vm.runInContext(`
      (async () => {
        appState.auth = { token: 't', username: 'Budi', role: 'operator' };
        appState.accounts = [{ id: 'a1', name: 'Gudang Utama', sheetName: 'Sheet10' }];
        appState.currentAccount = appState.accounts[0];
        appState.sessionId = 'S-ACTIVE-1';
        appState.rows = [{ 'Material Code': 'SKU1', stokFisik: 5, stokSistem: 5, Lokasi: 'A1' }];
        await renderHomeResumeSlot();
        const hasResumeCls = document.getElementById('page-home').classList.contains('is-has-resume');
        const btnPrimaryWhenActive = document.getElementById('home-hero-start-btn').classList.contains('is-primary');
        const btnLabelWhenActive = document.getElementById('home-hero-start-btn').querySelector('span').textContent;

        // Operator Dashboard render
        _dash.warehouseKey = 'Sheet10';
        _dash.sessions = [{
          sessionId: 'S-D1', sheetName: 'Sheet10', status: 'shared', operator: 'Sari',
          updatedAt: '2026-06-01T08:00:00.000Z', dateKey: '2026-06-01',
          stats: { total: 2, counted: 1, match: 1, over: 0, short: 0, ira: 100 }
        }];
        _dash.cache.set('S-D1', {
          sessionId: 'S-D1', sheetName: 'Sheet10', status: 'shared', operator: 'Sari',
          updatedAt: '2026-06-01T08:00:00.000Z', dateKey: '2026-06-01',
          rows: [
            { 'Material Code': 'M1', 'Material Name': 'Item 1', Lokasi: 'R1', stokSistem: 10, stokFisik: 10, countedBy: 'Sari', countedAt: '2026-06-01T08:00:00.000Z' },
            { 'Material Code': 'M2', 'Material Name': 'Item 2', Lokasi: 'R2', stokSistem: 5, stokFisik: '' }
          ],
          docConfig: { blindCount: false }
        });
        dashInvalidateMemo();
        renderDashboard();
        const opDashHtml = document.getElementById('dashboard-root').innerHTML;

        // Admin Dashboard render
        appState.auth = { token: 't', username: 'Admin', role: 'admin' };
        dashInvalidateMemo();
        renderDashboard();
        const admDashHtml = document.getElementById('dashboard-root').innerHTML;

        return { hasResumeCls, btnPrimaryWhenActive, btnLabelWhenActive, opDashHtml, admDashHtml };
      })()
    `, ctx);

    assert.strictEqual(rt.hasResumeCls, true);
    assert.strictEqual(rt.btnPrimaryWhenActive, false, 'Tombol Mulai STO di hero tidak boleh tetap is-primary saat sesi aktif tampil');
    assert.strictEqual(rt.btnLabelWhenActive, 'STO Baru');

    assert.ok(rt.opDashHtml.includes('dash-kpi-strip is-two-col'), 'KPI Dasbor Operator harus 2 kolom ringkas');
    assert.ok(!rt.opDashHtml.includes('dash-scope-bar'), 'Tab multi-sesi disembunyikan dari Dasbor Operator');
    assert.ok(!rt.opDashHtml.includes('dash-ops-panel'), 'Panel Aktivitas Petugas disembunyikan dari Dasbor Operator');
    assert.ok(!rt.opDashHtml.includes('Akurasi Stok (IRA)'), 'Kartu IRA disembunyikan dari Dasbor Operator');
    assert.ok(!rt.opDashHtml.includes('Grafik Tren'), 'Tombol Grafik Tren disembunyikan dari Dasbor Operator');
    assert.ok(!rt.opDashHtml.includes('Salin Ringkasan'), 'Tombol Salin Ringkasan disembunyikan dari Dasbor Operator');

    assert.ok(rt.admDashHtml.includes('dash-scope-bar'), 'Tab cakupan sesi tetap tersedia untuk Admin');
    assert.ok(rt.admDashHtml.includes('dash-ops-panel'), 'Panel Aktivitas Petugas tetap tersedia untuk Admin');
    assert.ok(rt.admDashHtml.includes('Akurasi Stok (IRA)'), 'Kartu IRA tetap tersedia untuk Admin');
    assert.ok(rt.admDashHtml.includes('Salin Ringkasan'), 'Tombol Salin Ringkasan tetap tersedia untuk Admin');
    assert.ok(homePage);
  });

  await test('Reg-41 (Dashboard Mobile Item Details UI/UX): clean unboxed status, Fisik label, structured Sistem & Selisih, flat mobile Level 2/3 & 44px touch targets', async () => {
    const css = readRel('styles/app.css');
    assert.ok(css.includes('.dash-lvl1-mcard.is-open{border-color:var(--blue);content-visibility:visible}'), 'Kartu terbuka wajib menonaktifkan content-visibility agar tinggi drilldown tidak meloncat');
    assert.ok(css.includes('.dash-lvl1-mcard .dash-lvl2-acts') && css.includes('min-height:44px;width:100%'), 'Tombol aksi Level 2 di mobile wajib 2 kolom dengan target sentuh >=44px');
    assert.ok(css.includes('.dash-lvl1-mcard .dash-lvl3-list') && css.includes('border-left:none'), 'Level 3 di mobile harus rata tanpa border kiri berlapis');
    assert.ok(css.includes('.dash-mfoot-card .sto-rpt-foot') && css.includes('flex-direction:column'), 'Footer daftar item mobile wajib tersusun vertikal rapi');

    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('dashboard-root', 'div');
    const res = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'Admin', role: 'admin' };
        appState.accounts = [{ id: 'a1', name: 'Gudang A', sheetName: 'WH_MOB' }];
        _dash.warehouseKey = 'WH_MOB';
        _dash.sessions = [{
          sessionId: 'SH-M1', sheetName: 'WH_MOB', status: 'shared', operator: 'Sari',
          updatedAt: '2026-06-01T09:00:00.000Z', dateKey: '2026-06-01',
          docConfig: { blindCount: false }
        }];
        _dash.cache.set('SH-M1', {
          sessionId: 'SH-M1', sheetName: 'WH_MOB', status: 'shared', operator: 'Sari',
          updatedAt: '2026-06-01T09:00:00.000Z', dateKey: '2026-06-01',
          docConfig: { blindCount: false },
          rows: [
            {
              'Material Code': 'BRG-01', 'Material Name': 'Baut Baja M8', Lokasi: 'A-01', Unit: 'Pcs',
              stokSistem: 100, stokFisik: 95,
              operators: [{ op: 'Sari', qty: 95, ts: '2026-06-01T09:00:00.000Z' }]
            }
          ]
        });
        dashInvalidateMemo();
        renderDashboard();
        const opItemKey = _dash.lastFilteredOpItems[0].itemKey;
        const locKey = _dash.lastFilteredOpItems[0].locations[0].compositeKey;
        _dash.expandedItems.add(opItemKey);
        _dash.expandedLocs.add(locKey);
        renderDashboard();
        const adminHtml = document.getElementById('dashboard-root').innerHTML;

        appState.auth = { token: 't', username: 'Budi', role: 'operator' };
        _dash.cache.get('SH-M1').docConfig = { blindCount: true };
        dashInvalidateMemo();
        renderDashboard();
        const blindHtml = document.getElementById('dashboard-root').innerHTML;
        return { adminHtml, blindHtml };
      })()
    `, ctx);

    const mWrap = res.adminHtml.slice(res.adminHtml.indexOf('class="mobile-cards-wrap"'), res.adminHtml.indexOf('class="desktop-table-wrap"'));
    assert.ok(mWrap.includes('dash-mcard-st-row'), 'Status kartu mobile harus tampil pada baris teks rapi tanpa tumpukan pill di header');
    assert.ok(mWrap.includes('dash-lvl1-mqty-lbl">Fisik<'), 'Qty kartu mobile harus diberi label Fisik');
    assert.ok(mWrap.includes('dash-sys-pair') && mWrap.includes('Sistem &amp; Selisih'), 'Baris Sistem & Selisih harus terstruktur rapi');
    assert.ok(mWrap.includes('dash-lvl2-head-info'), 'Header Level 2 harus terbungkus terpisah dari tombol aksi');
    assert.ok(mWrap.includes('dash-loc-st is-'), 'Status lokasi Level 2 harus berupa teks semantik rapi tanpa pill');
    assert.ok(mWrap.includes('aria-label="Hitung / Cycle Count BRG-01"'), 'Tombol aksi Cycle Count harus memiliki aria-label lengkap');
    assert.ok(mWrap.includes('dash-lvl3-rec'), 'Catatan Level 3 tetap ter-render saat dibuka');
    assert.ok(!res.blindHtml.includes('Sistem &amp; Selisih'), 'Mode Blind Count operator tidak boleh menampilkan Sistem & Selisih');
    assert.ok(!res.blindHtml.includes('stokSistem'), 'Data mentah sistem tidak bocor ke HTML mobile');
  });

  await test('Reg-42 (Smooth Live Poll & Scroll Anchor Preservation): skip no-op re-renders & keep item scroll pinned', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('dashboard-root', 'div');
    const dashPage = ensureEl('page-dashboard', 'div');
    dashPage.classList.add('active');
    ensureEl('home-live-list', 'div');
    ensureEl('wk-log', 'div');

    let renderCalls = 0;
    const origFetchRows = {
      sessionId: 'SH-SMOOTH-1',
      status: 'shared',
      updatedAt: '2026-06-01T10:00:00.000Z',
      docConfig: { blindCount: false },
      rows: [
        { 'Material Code': 'S-1', 'Material Name': 'Item 1', Lokasi: 'R1', stokSistem: 10, stokFisik: 10, operators: [{ op: 'Sari', qty: 10, ts: '2026-06-01T10:00:00.000Z' }] },
        { 'Material Code': 'S-2', 'Material Name': 'Item 2', Lokasi: 'R2', stokSistem: 5, stokFisik: 5, operators: [{ op: 'Sari', qty: 5, ts: '2026-06-01T10:00:05.000Z' }] }
      ]
    };

    ctx.callApi = async (action) => {
      if (action === 'listGroupSessions') {
        return {
          ok: true,
          sessions: [{
            sessionId: 'SH-SMOOTH-1',
            sheetName: 'WH_SMOOTH',
            status: 'shared',
            operator: 'Sari',
            updatedAt: '2026-06-01T10:00:00.000Z',
            activeNow: 1,
            stats: { total: 2, counted: 2, match: 2, over: 0, short: 0, ira: 100 },
            operatorStats: [{ name: 'Sari', txCount: 2, rakCount: 2, itemCount: 2, activeNow: true, avgPerItemLabel: '5 dtk' }]
          }]
        };
      }
      if (action === 'loadSession') return { ok: true, ...origFetchRows };
      return { ok: true };
    };

    vm.runInContext(`
      appState.auth = { token: 't', username: 'Admin', role: 'admin' };
      appState.config = { cloudSyncUrl: 'https://script.google.com/macros/s/test/exec', tolerancePercent: 0 };
      appState.accounts = [{ id: 'acc-sm', name: 'WH Smooth', sheetName: 'WH_SMOOTH' }];
      _dash.warehouseKey = 'WH_SMOOTH';
      _dash.sessions = [];
      _dash.cache.clear();
      _dashLastSummarySig = '';
      const _origRenderDash = renderDashboard;
      renderDashboard = (opts) => {
        globalThis.__smoothRenderCalls = (globalThis.__smoothRenderCalls || 0) + 1;
        return _origRenderDash(opts);
      };
    `, ctx);

    await ctx.dashPollLiveUpdate();
    const afterFirstPoll = vm.runInContext(`globalThis.__smoothRenderCalls || 0`, ctx);
    await ctx.dashPollLiveUpdate(); // Identical summary & rows -> must NOT re-render
    const afterNoOpPoll = vm.runInContext(`globalThis.__smoothRenderCalls || 0`, ctx);
    assert.strictEqual(afterFirstPoll, 1, 'Poll pertama harus me-render data baru sekali');
    assert.strictEqual(afterNoOpPoll, 1, 'Poll identik tanpa perubahan data tidak boleh memicu render ulang DOM');

    // Scroll anchor preservation check on async zone update
    const scrollRes = vm.runInContext(`
      (() => {
        let scrollYVal = 420;
        let scrolledTo = null;
        window.scrollY = scrollYVal;
        window.innerHeight = 800;
        window.scrollTo = (x, y) => { scrollYVal = y; window.scrollY = y; scrolledTo = y; };
        let phase = 'before';
        const makeItem = (key, topBefore, topAfter) => ({
          dataset: { dashItem: key },
          getBoundingClientRect: () => ({
            top: phase === 'before' ? topBefore : topAfter,
            bottom: (phase === 'before' ? topBefore : topAfter) + 90,
            height: 90
          })
        });
        const itemsBefore = [makeItem('I-1', -200, -160), makeItem('I-2', -80, -40), makeItem('I-3', 100, 140)];
        const itemsAfter = [makeItem('I-1', -200, -160), makeItem('I-2', -80, -40), makeItem('I-3', 100, 140)];
        const el = {
          dataset: { dashZone: 'results' },
          offsetHeight: 900,
          getBoundingClientRect: () => ({ top: 20, bottom: 920, height: 900 }),
          querySelectorAll: () => (phase === 'before' ? itemsBefore : itemsAfter),
          innerHTML: ''
        };
        dashPreserveScrollOnAsyncUpdate(el, () => { phase = 'after'; el.innerHTML = '<div>updated</div>'; });
        return { scrollYVal, scrolledTo };
      })()
    `, ctx);
    assert.strictEqual(scrollRes.scrollYVal, 460, 'Posisi scroll harus dikompensasi +40px mengikuti pergeseran Item 3 agar tampilan tidak loncat');

    // Verify Beranda live list skips redundant innerHTML write
    const homeWriteCount = vm.runInContext(`
      (() => {
        const box = document.getElementById('home-live-list');
        let writes = 0;
        let val = '';
        Object.defineProperty(box, 'innerHTML', {
          get() { return val; },
          set(v) { writes++; val = v; }
        });
        const sample = [{ sessionId: 'H1', sheetName: 'WH', status: 'shared', operator: 'Sari', updatedAt: '2026-06-01T10:00:00.000Z', stats: { total: 10, counted: 5, match: 5, over: 0, short: 0, ira: 100 } }];
        renderHomeLiveList(sample);
        renderHomeLiveList(sample);
        return writes;
      })()
    `, ctx);
    assert.strictEqual(homeWriteCount, 1, 'renderHomeLiveList tidak boleh menulis ulang innerHTML jika HTML identik');

    // Verify static guards exist in source files
    const sampSrc = fs.readFileSync(path.join(ROOT, 'js', 'features', 'sampling.js'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'features', 'app.js'), 'utf8');
    assert.ok(sampSrc.includes('_wkLogLastHtml.get(box) === html'), 'renderWalkLog harus melewati rewrite identik');
    assert.ok(sampSrc.includes('_shBarLastHtml.get(el) === nextBarHtml'), 'shRenderBar harus melewati rewrite identik');
    assert.ok(appSrc.includes('if (nextSig !== prevSig && appState.rows && appState.rows.length) renderSamplingList()'), 'syncServerConfig tidak boleh me-render ulang list jika config tidak berubah');
    void renderCalls;
  });

  await test('Reg-43 (Field Readability & Ambiguous Unit Separation): avoid "10.000 450" & deduplicate L1-L2-L3 details', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('dashboard-root', 'div');
    const out = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'Admin', role: 'admin' };
        appState.accounts = [{ id: 'a1', name: 'STO-WHRDI', sheetName: 'WHRDI' }];
        _dash.warehouseKey = 'WHRDI';
        _dash.sessions = [{
          sessionId: 'SH-R43', sheetName: 'WHRDI', status: 'shared', operator: 'Satria',
          dateKey: '2026-12-19', updatedAt: '2026-12-19T02:43:00.000Z',
          docConfig: { blindCount: false }
        }];
        _dash.cache.set('SH-R43', {
          sessionId: 'SH-R43', sheetName: 'WHRDI', status: 'shared', operator: 'Satria',
          dateKey: '2026-12-19', updatedAt: '2026-12-19T02:43:00.000Z',
          docConfig: { blindCount: false },
          rows: [
            {
              'Material Code': '10141712',
              'Material Name': 'Taizhou Guo Xuan Machinery Co , Ltd',
              'Spesifikasi': '5*300',
              'Batch': '261102',
              'Lokasi': 'F17',
              'Unit': '450',
              stokSistem: 0,
              stokFisik: 10000,
              tagNo: '2926',
              isNewItem: true,
              rakAdded: true,
              countedBy: 'Satria',
              countedAt: '2026-12-19T02:43:00.000Z',
              operators: [{ op: 'Satria', qty: 10000, ts: '2026-12-19T02:43:00.000Z', batch: '261102', tagNo: '2926', method: 'Sesi Bersama', note: 'Item baru' }]
            },
            {
              'Material Code': 'NORMAL-01',
              'Material Name': 'Baut M8',
              'Lokasi': 'A1',
              'Unit': 'Pcs',
              stokSistem: 5,
              stokFisik: 12,
              countedBy: 'Satria',
              countedAt: '2026-12-19T02:44:00.000Z',
              operators: [{ op: 'Satria', qty: 12, ts: '2026-12-19T02:44:00.000Z' }]
            }
          ]
        });
        dashInvalidateMemo();
        renderDashboard();
        const items = _dash.lastFilteredOpItems || [];
        const odd = items.find(x => x.kode === '10141712');
        const norm = items.find(x => x.kode === 'NORMAL-01');
        _dash.expandedItems.add(odd.itemKey);
        _dash.expandedLocs.add(odd.locations[0].compositeKey);
        _dash.expandedItems.add(norm.itemKey);
        renderDashboard();
        return {
          html: document.getElementById('dashboard-root').innerHTML,
          varOdd: formatVariancePlain(10000, '450', 'diff'),
          varOddLen: formatVariancePlain(10000, '10000m', 'diff'),
          varNorm: formatVariancePlain(7, 'Pcs', 'diff')
        };
      })()
    `, ctx);

    assert.strictEqual(out.varOdd, 'Lebih 10.000');
    assert.strictEqual(out.varOddLen, 'Lebih 10.000');
    assert.strictEqual(out.varNorm, 'Lebih 7 Pcs');
    const mWrap = out.html.slice(out.html.indexOf('class="mobile-cards-wrap"'), out.html.indexOf('class="desktop-table-wrap"'));
    assert.ok(!mWrap.includes('10.000 450'), 'Angka qty tidak boleh menempel langsung dengan unit numerik 450');
    assert.ok(!mWrap.includes('Lebih 10.000 450'), 'Selisih tidak boleh menempel langsung dengan unit numerik 450');
    assert.ok(mWrap.includes('Satuan: 450'), 'Nilai unit yang ambigu tetap ditampilkan terpisah dengan label Satuan:');
    assert.ok(mWrap.includes('12 <span class="dash-qty-unit">Pcs</span>'), 'Unit normal tetap ditampilkan rapi berdampingan dengan gaya sekunder');
    assert.ok(!mWrap.includes('Total lokasi:'), 'Saat hanya 1 catatan hitungan, Level 3 tidak perlu mengulang Total lokasi');
    assert.ok(!mWrap.includes('Batch 261102: 10.000'), 'Saat hanya 1 batch bernilai sama dengan total rak, jangan ulang angka batch');
    assert.ok(mWrap.includes('Lokasi baru') && !mWrap.includes('Temuan lokasi baru'), 'Label lokasi baru ringkas agar tidak pecah baris');
    assert.ok(mWrap.includes('dash-meta-tok'), 'Token metadata harus memakai kelas wrap-proof tanpa titik yatim');
    const cssSrc = fs.readFileSync(path.join(ROOT, 'styles', 'app.css'), 'utf8');
    assert.ok(cssSrc.includes('.dash-lvl1-mcard .dash-lvl2-sub,') && cssSrc.includes('.dash-lvl1-mcard .dash-lvl2-spek{display:none}'), 'Duplikasi header Level 2 disembunyikan di mobile');
  });

  await test('Reg-44 (No Duplicate Double-List on Multi-Count Rack): compact L2 summary + single chronological L3 list', async () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('dashboard-root', 'div');
    const out = vm.runInContext(`
      (() => {
        appState.auth = { token: 't', username: 'Admin', role: 'admin' };
        appState.accounts = [{ id: 'a1', name: 'STO-WHRDI', sheetName: 'WHRDI' }];
        _dash.warehouseKey = 'WHRDI';
        _dash.sessions = [{
          sessionId: 'SH-R44', sheetName: 'WHRDI', status: 'shared', operator: 'Satria',
          dateKey: '2026-12-19', updatedAt: '2026-12-19T07:22:00.000Z',
          docConfig: { blindCount: false }
        }];
        _dash.cache.set('SH-R44', {
          sessionId: 'SH-R44', sheetName: 'WHRDI', status: 'shared', operator: 'Satria',
          dateKey: '2026-12-19', updatedAt: '2026-12-19T07:22:00.000Z',
          docConfig: { blindCount: false },
          rows: [
            { 'Material Code': 'RDI-03-01-000-0012', 'Material Name': 'Basic white 25', 'Spesifikasi': '1,5*21*120', 'Batch': '261029', 'Lokasi': 'A30', 'Unit': '', stokSistem: 0, stokFisik: 21600, tagNo: 'C146', isNewItem: true, rakAdded: true, operators: [{ op: 'Satria', qty: 21600, ts: '2026-12-19T06:48:00.000Z', batch: '261029', tagNo: 'C146', method: 'Sesi Bersama' }] },
            { 'Material Code': 'RDI-03-01-000-0012', 'Material Name': 'Basic white 25', 'Spesifikasi': '1,5*21*120', 'Batch': '261029', 'Lokasi': 'C8', 'Unit': '', stokSistem: 0, stokFisik: 1536, tagNo: '4752', isNewItem: true, rakAdded: true, operators: [{ op: 'Satria', qty: 1536, ts: '2026-12-19T06:59:00.000Z', batch: '261029', tagNo: '4752', method: 'Sesi Bersama' }] },
            { 'Material Code': 'RDI-03-01-000-0012', 'Material Name': 'Basic white 25', 'Spesifikasi': '1,5*21*120', 'Batch': '261029', 'Lokasi': 'C8', 'Unit': '', stokSistem: 0, stokFisik: 21600, tagNo: '4765', isNewItem: true, rakAdded: true, operators: [{ op: 'Satria', qty: 21600, ts: '2026-12-19T07:15:00.000Z', batch: '261029', tagNo: '4765', method: 'Sesi Bersama' }] },
            { 'Material Code': 'RDI-03-01-000-0012', 'Material Name': 'Basic white 25', 'Spesifikasi': '1,5*21*120', 'Batch': '261029', 'Lokasi': 'C8', 'Unit': '', stokSistem: 0, stokFisik: 21600, tagNo: '4766', isNewItem: true, rakAdded: true, operators: [{ op: 'Satria', qty: 21600, ts: '2026-12-19T07:16:00.000Z', batch: '261029', tagNo: '4766', method: 'Sesi Bersama' }] },
            { 'Material Code': 'RDI-03-01-000-0012', 'Material Name': 'Basic white 25', 'Spesifikasi': '1,5*21*120', 'Batch': '261029', 'Lokasi': 'C8', 'Unit': '', stokSistem: 0, stokFisik: 21600, tagNo: '4771', isNewItem: true, rakAdded: true, operators: [{ op: 'Satria', qty: 21600, ts: '2026-12-19T07:22:00.000Z', batch: '261029', tagNo: '4771', method: 'Sesi Bersama' }] }
          ]
        });
        dashInvalidateMemo();
        renderDashboard();
        const it = _dash.lastFilteredOpItems[0];
        const c8 = it.locations.find(l => l.lokasi === 'C8');
        _dash.expandedItems.add(it.itemKey);
        renderDashboard();
        const collapsedHtml = document.getElementById('dashboard-root').innerHTML;
        _dash.expandedLocs.add(c8.compositeKey);
        renderDashboard();
        const openHtml = document.getElementById('dashboard-root').innerHTML;
        return { collapsedHtml, openHtml };
      })()
    `, ctx);

    const mCollapsed = out.collapsedHtml.slice(out.collapsedHtml.indexOf('class="mobile-cards-wrap"'), out.collapsedHtml.indexOf('class="desktop-table-wrap"'));
    const mOpen = out.openHtml.slice(out.openHtml.indexOf('class="mobile-cards-wrap"'), out.openHtml.indexOf('class="desktop-table-wrap"'));

    // Level 2 collapsed: compact summary only, no #1..#4 dump & no long comma-separated tag list
    assert.ok(mCollapsed.includes('4 hitungan') && mCollapsed.includes('4 tag'), 'Ringkasan C8 harus menampilkan 4 hitungan & 4 tag secara ringkas');
    assert.ok(!mCollapsed.includes('Tag 4752, 4765'), 'Tidak boleh menumpuk daftar tag panjang dipisah koma di ringkasan Level 2');
    assert.ok(!mCollapsed.includes('dash-lvl2-items'), 'Level 2 tidak boleh menumpuk daftar #1..#4 duplikat');

    // Level 3 opened: each tag appears ONCE (no double-list), ordered chronologically (#1 = 4752, #4 = 4771)
    assert.strictEqual((mOpen.match(/dash-lvl3-tags-val[^>]*>4752</g) || []).length, 1, 'Tag 4752 harus muncul tepat 1 kali (tidak dobel)');
    assert.strictEqual((mOpen.match(/dash-lvl3-tags-val[^>]*>4771</g) || []).length, 1, 'Tag 4771 harus muncul tepat 1 kali (tidak dobel)');
    assert.ok(mOpen.indexOf('>4752<') < mOpen.indexOf('>4765<') && mOpen.indexOf('>4765<') < mOpen.indexOf('>4766<') && mOpen.indexOf('>4766<') < mOpen.indexOf('>4771<'), 'Urutan rincian di C8 harus kronologis #1 (4752) sampai #4 (4771)');
    assert.ok(mOpen.includes('Rincian C8 (4 hitungan)') && mOpen.includes('Total: <b>66.336</b>'));
  });

  await test('Reg-45: Admin-only pushMutations/voidMutation di Code.gs & peringatan non-pemblokir Unit ambigu saat upload Excel', () => {
    const { gasCtx } = createGasHarness({
      _Tokens: [
        ['token', 'username', 'role', 'createdAt'],
        ['tok-op', 'budi', 'operator', new Date().toISOString()]
      ]
    });
    assert.strictEqual(vm.runInContext("ADMIN_ONLY_ACTIONS.includes('pushMutations')", gasCtx), true);
    assert.strictEqual(vm.runInContext("ADMIN_ONLY_ACTIONS.includes('voidMutation')", gasCtx), true);
    const opPush = gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'pushMutations', token: 'tok-op', sheetName: 'Gudang_A', entries: [] }) } });
    const opPushJson = JSON.parse(opPush.getContent());
    assert.strictEqual(opPushJson.ok, false);
    assert.strictEqual(opPushJson.code, 'FORBIDDEN');
    const opVoid = gasCtx.doPost({ postData: { contents: JSON.stringify({ action: 'voidMutation', token: 'tok-op', mutId: 'MUT-1' }) } });
    const opVoidJson = JSON.parse(opVoid.getContent());
    assert.strictEqual(opVoidJson.ok, false);
    assert.strictEqual(opVoidJson.code, 'FORBIDDEN');

    const { ctx, ensureEl } = createAppSandbox();
    const out = vm.runInContext(`
      (() => {
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        appState.currentAccount = { id: 'a1', name: 'Gudang A', sheetName: 'Gudang_A' };
        const hdr = ['Material Code', 'Material Name', 'Stok Inventory', 'Unit', 'Lokasi', 'Batch', 'Tanggal Kedatangan', 'Supplier', 'Spesifikasi'];
        const rows = [
          { 'Material Code': '10141712', 'Material Name': 'Taizhou', 'Stok Inventory': 10000, 'Unit': '450', 'Lokasi': 'F17', 'Batch': 'B1', 'Tanggal Kedatangan': '2026-12-01', 'Supplier': 'S1', 'Spesifikasi': '5*300' },
          { 'Material Code': 'RDI-09', 'Material Name': 'Beige', 'Stok Inventory': 10000, 'Unit': '10000m', 'Lokasi': 'C8', 'Batch': 'B2', 'Tanggal Kedatangan': '2026-12-01', 'Supplier': 'S2', 'Spesifikasi': '0.8*19' },
          { 'Material Code': 'RDI-01', 'Material Name': 'Bolt', 'Stok Inventory': 50, 'Unit': 'Pcs', 'Lokasi': 'A1', 'Batch': 'B3', 'Tanggal Kedatangan': '2026-12-01', 'Supplier': 'S3', 'Spesifikasi': 'M8' }
        ];
        const sum = buildMasterValidationSummary(rows, hdr);
        renderUploadPreviewAndGaps('master.xlsx', rows, sum);
        return {
          ambigCount: sum.ambiguousUnitRows.length,
          ambigUnits: sum.ambiguousUnitRows.map(x => x.raw),
          problemsCount: sum.problems.length,
          html: document.getElementById('upload-validation').innerHTML
        };
      })()
    `, ctx);

    assert.strictEqual(out.ambigCount, 2, 'Hanya Unit 450 dan 10000m yang dianggap ambigu');
    assert.deepStrictEqual(Array.from(out.ambigUnits), ['450', '10000m']);
    assert.strictEqual(out.problemsCount, 0, 'Unit ambigu harus non-pemblokir');
    assert.ok(out.html.includes('Nilai Unit tampak seperti angka atau dimensi'));
    assert.ok(out.html.includes('catatan pengecekan — tetap bisa diupload'));
    assert.ok(out.html.includes('upload-inline-btn'), 'Tombol lanjutkan upload tetap tersedia');
    assert.ok(out.html.includes('Satuan:'));

    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'xlsx-worker.js'), 'utf8');
    assert.ok(workerSrc.includes('ambiguousUnitRows'), 'xlsx-worker.js harus menyertakan deteksi ambiguousUnitRows');
    void ensureEl;
  });

  await test('Reg-46: Tag STO nol di depan tetap tersimpan sebagai teks & terdeteksi duplikat (04001 vs 4001)', () => {
    const { ctx } = createAppSandbox();
    const fe = vm.runInContext(`
      (() => {
        const keys = {
          z1: normalizeTagKey('04001'),
          z2: normalizeTagKey('4001'),
          z3: normalizeTagKey('004001'),
          z0: normalizeTagKey('000'),
          a1: normalizeTagKey('TAG-001'),
          a2: normalizeTagKey('TAG-1')
        };
        const dedup = parseTagTokens('04001, 4001, TAG-001, TAG-1');
        // Solo mode: row 0 saved as 4001, row 1 checks 04001
        appState.shared = false;
        appState.config = { requireTag: true };
        appState.rows = [
          { 'Material Code': 'M1', 'Material Name': 'Item 1', 'Lokasi': 'R1', stokFisik: 10, tagNo: '4001' },
          { 'Material Code': 'M2', 'Material Name': 'Item 2', 'Lokasi': 'R2', stokFisik: 5, tagNo: '04001' },
          { 'Material Code': 'M3', 'Material Name': 'Item 3', 'Lokasi': 'R3', stokFisik: 2, tagNo: 'TAG-001' },
          { 'Material Code': 'M4', 'Material Name': 'Item 4', 'Lokasi': 'R4', stokFisik: 3, tagNo: 'TAG-1' }
        ];
        invalidateTagIndex();
        const soloCf = findTagConflict('04001', 1);
        const soloAlphaCf = findTagConflict('TAG-1', 3);
        const soloLabel = formatTagConflictLabel(soloCf);
        const soloFinish = validateSessionTagsBeforeFinish();

        // Shared mode: SH.entries has 4001 (from Sheets), operator enters 04001
        appState.shared = true;
        SH = {
          sid: 'SH-TAG-1',
          entries: new Map([
            ['eid-11111111', { eid: 'eid-11111111', code: 'M1', lokasi: 'R1', qty: 10, tagNo: '4001', op: 'titi', del: false }],
            ['eid-22222222', { eid: 'eid-22222222', code: 'M2', lokasi: 'R2', qty: 5, tagNo: '04001', op: 'budi', del: false }]
          ])
        };
        invalidateTagIndex();
        const shCf = findTagConflict('04001', null, 'eid-22222222');
        const shFinish = validateSessionTagsBeforeFinish();

        return { keys, dedup, soloCf, soloAlphaCf, soloLabel, soloDupLen: soloFinish.duplicates.length, shCf, shDupLen: shFinish.duplicates.length };
      })()
    `, ctx);

    assert.strictEqual(fe.keys.z1, '4001');
    assert.strictEqual(fe.keys.z2, '4001');
    assert.strictEqual(fe.keys.z3, '4001');
    assert.strictEqual(fe.keys.z0, '0');
    assert.notStrictEqual(fe.keys.a1, fe.keys.a2, 'Tag alfanumerik TAG-001 vs TAG-1 harus tetap berbeda');
    assert.deepStrictEqual(Array.from(fe.dedup), ['04001', 'TAG-001', 'TAG-1'], 'Token pertama dengan nol di depan harus dipertahankan');
    assert.ok(fe.soloCf && fe.soloCf.existingTag === '4001', 'Solo mode harus memblokir 04001 jika 4001 sudah ada');
    assert.strictEqual(fe.soloAlphaCf, null, 'TAG-1 tidak boleh bentrok dengan TAG-001');
    assert.strictEqual(fe.soloLabel, '04001 (tercatat 4001)');
    assert.strictEqual(fe.soloDupLen, 1, 'validateSessionTagsBeforeFinish Solo harus menandai 04001 vs 4001');
    assert.ok(fe.shCf && fe.shCf.existingTag === '4001' && fe.shCf.op === 'titi', 'Shared mode harus mendeteksi 04001 vs 4001');
    assert.strictEqual(fe.shDupLen, 1, 'validateSessionTagsBeforeFinish Shared harus menandai 04001 vs 4001');

    // Backend Code.gs checks
    const { gasCtx } = createGasHarness({
      _Sessions: [
        ['sessionId', 'sheetName', 'status', 'docConfig', 'dataJson', 'operator', 'groupId', 'area', 'samplingType', 'cloudSynced', 'updatedAt'],
        ['SH-TAG-01', 'Gudang_A', 'shared', JSON.stringify({ requireTag: true, blindCount: false, hasBaseline: true }), '[]', 'titi', 'Gudang_A', '', 'shared', 'yes', '2026-12-20T01:00:00Z']
      ],
      _Counts: [
        ['eid', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'isNew', 'deleted', 'operator', 'updatedAt', 'tagNo'],
        ['eid_existing_01', 'SH-TAG-01', 1, 'M1', 'Item 1', '', 'Pcs', '', '', 'R1', 10, '', '', '', 'titi', '2026-12-20T01:01:00Z', 4001]
      ],
      _Tokens: [
        ['token', 'username', 'role', 'createdAt'],
        ['tok-titi', 'titi', 'operator', new Date().toISOString()]
      ]
    });

    // Spy on setNumberFormat('@') for _Counts column 17 writes
    const fmtCalls = [];
    const origGetSheetByName = gasCtx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName;
    const ss = gasCtx.SpreadsheetApp.getActiveSpreadsheet();
    const realCounts = origGetSheetByName.call(ss, '_Counts');
    const origGetRange = realCounts.getRange.bind(realCounts);
    realCounts.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      const origFmt = rng.setNumberFormat;
      rng.setNumberFormat = (fmt) => {
        fmtCalls.push({ row, col, numRows, numCols, fmt });
        return typeof origFmt === 'function' ? origFmt(fmt) : rng;
      };
      return rng;
    };

    const dupPush = gasCtx.handleSharedPush({
      sessionId: 'SH-TAG-01',
      entries: [{ eid: 'eid_dup_000001', code: 'M2', name: 'Item 2', unit: 'Pcs', lokasi: 'R2', qty: 5, tagNo: '04001' }]
    }, { username: 'titi', role: 'operator' });
    assert.strictEqual(dupPush.ok, true);
    assert.deepStrictEqual(Array.from(dupPush.rejected), ['eid_dup_000001'], 'Backend handleSharedPush harus menolak 04001 saat 4001 sudah ada');
    assert.ok(dupPush.rejectReasons.eid_dup_000001.includes('tercatat 4001'), 'Alasan penolakan harus menyebutkan tag tercatat 4001');

    const okPush = gasCtx.handleSharedPush({
      sessionId: 'SH-TAG-01',
      entries: [{ eid: 'eid_new_000002', code: 'M3', name: 'Item 3', unit: 'Pcs', lokasi: 'R3', qty: 3, tagNo: '04002' }]
    }, { username: 'titi', role: 'operator' });
    assert.strictEqual(okPush.ok, true);
    assert.deepStrictEqual(Array.from(okPush.accepted), ['eid_new_000002']);
    assert.ok(fmtCalls.some(c => c.col === 17 && c.fmt === '@'), 'handleSharedPush harus memasang format teks @ pada kolom tagNo (17) sebelum menulis');
    const savedTag = realCounts.getRange(3, 17, 1, 1).getValues()[0][0];
    assert.strictEqual(savedTag, '04002', 'Nilai tagNo 04002 harus tetap menyimpan nol di depan');

    // handleSaveSession TAG_DUPLICATE for 4001 vs 04001
    const saveDup = gasCtx.handleSaveSession({
      sessionId: 'SOLO-TAG-01',
      sheetName: 'Gudang_A',
      status: 'final',
      docConfig: { requireTag: true },
      dataJson: JSON.stringify([
        { 'Material Code': 'M1', 'Material Name': 'Item 1', 'Lokasi': 'R1', stokSistem: 10, stokFisik: 10, tagNo: '4001' },
        { 'Material Code': 'M2', 'Material Name': 'Item 2', 'Lokasi': 'R2', stokSistem: 5, stokFisik: 5, tagNo: '04001' }
      ])
    }, { username: 'titi', role: 'operator' });
    assert.strictEqual(saveDup.ok, false);
    assert.strictEqual(saveDup.code, 'TAG_DUPLICATE');
    assert.ok(saveDup.error.includes('4001') && saveDup.error.includes('04001'));
  });

  await test('Reg-47: Label gudang asal tampil jelas di Riwayat STO, Beranda, Rincian Sesi, Tag Spotlight & Dasbor L1-L3', () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('history-list', 'div');
    ensureEl('history-search', 'input');
    ensureEl('sd-body', 'div');
    ensureEl('home-recent-list', 'div');
    ensureEl('dashboard-root', 'div');

    const res = vm.runInContext(`
      (() => {
        appState.auth = { token: 'tok', username: 'admin', role: 'admin' };
        appState.accounts = [
          { id: 'w1', name: 'Gudang Bahan Baku', sheetName: 'WH_BB' },
          { id: 'w2', name: 'Gudang Barang Jadi', sheetName: 'WH_BJ' }
        ];
        appState.currentAccount = appState.accounts[0];

        // Helper resolution & XSS escape
        const resolvedBB = resolveWarehouseLabel('WH_BB', '');
        const xssBadge = whOriginBadgeHtml('Gudang <img src=x onerror=alert(1)>', 'WH_XSS');

        // 1) History STO table & mobile cards + search by warehouse
        historySessions = [
          { sessionId: 'S-BB', sheetName: 'WH_BB', warehouseName: 'Gudang Bahan Baku', status: 'final', operator: 'Titi', updatedAt: '2026-12-19T08:00:00Z', stats: { match: 2, total: 2, ira: 100, needRecount: 0 } },
          { sessionId: 'S-BJ', sheetName: 'WH_BJ', warehouseName: 'Gudang Barang Jadi', status: 'final', operator: 'Budi', updatedAt: '2026-12-19T09:00:00Z', stats: { match: 1, total: 2, ira: 50, needRecount: 1 } }
        ];
        document.getElementById('history-search').value = '';
        resetHistoryRenderLimit();
        renderHistoryList();
        const histAllHtml = document.getElementById('history-list').innerHTML;

        document.getElementById('history-search').value = 'barang jadi';
        renderHistoryList();
        const histFilteredHtml = document.getElementById('history-list').innerHTML;
        document.getElementById('history-search').value = '';

        // 2) Home recent list
        renderHomeRecentList(historySessions);
        const homeHtml = document.getElementById('home-recent-list').innerHTML;

        // 3) Session detail / StoAuditReport (hero, SKU summary, drawer, child row, Tag Spotlight)
        const rptRows = [
          { 'Material Code': 'MAT-01', 'Material Name': 'Cat Putih', 'Lokasi': 'FM1', 'Batch': 'B1', 'Unit': 'kg', stokSistem: 100, stokFisik: 95, tagNo: '04692', countedBy: 'Titi', countedAt: '2026-12-19T08:15:00Z' }
        ];
        const rptMeta = { warehouseName: 'Gudang Bahan Baku', sheetName: 'WH_BB', status: 'final', operator: 'Titi', updatedAt: '2026-12-19T08:20:00Z' };
        renderStoAuditReport('sd-body', rptRows, rptMeta, { mode: 'history' });
        const reg = _stoReportRegistry.get('sd-body');
        const firstSkuKey = reg.audit.itemSummaries[0].key;
        reg.state.expandedSkus.add(firstSkuKey);
        reg.state.query = '04692';
        paintStoAuditReport('sd-body');
        const rptHtml = document.getElementById('sd-body').innerHTML;

        // 4) Dashboard L1 -> L2 -> L3
        _dash.warehouseKey = 'WH_BB';
        _dash.sessions = [{ sessionId: 'D-BB', sheetName: 'WH_BB', status: 'final', operator: 'Titi', dateKey: '2026-12-19', updatedAt: '2026-12-19T08:20:00Z', docConfig: { blindCount: false } }];
        _dash.cache.set('D-BB', {
          sessionId: 'D-BB', sheetName: 'WH_BB', status: 'final', operator: 'Titi', dateKey: '2026-12-19', updatedAt: '2026-12-19T08:20:00Z', docConfig: { blindCount: false },
          rows: rptRows
        });
        dashInvalidateMemo();
        renderDashboard();
        const it = _dash.lastFilteredOpItems[0];
        const loc = it.locations[0];
        _dash.expandedItems.add(it.itemKey);
        _dash.expandedLocs.add(loc.compositeKey);
        renderDashboard();
        const dashHtml = document.getElementById('dashboard-root').innerHTML;

        return { resolvedBB, xssBadge, histAllHtml, histFilteredHtml, homeHtml, rptHtml, dashHtml };
      })()
    `, ctx);

    assert.strictEqual(res.resolvedBB, 'Gudang Bahan Baku');
    assert.ok(!res.xssBadge.includes('<img'), 'whOriginBadgeHtml wajib meng-escape karakter HTML');
    assert.ok(res.xssBadge.includes('&lt;img'), 'whOriginBadgeHtml wajib menampilkan teks HTML ter-escape');

    // History STO
    assert.ok(res.histAllHtml.includes('<th>Gudang</th>'), 'Tabel Riwayat STO harus memiliki kolom Gudang');
    assert.ok(res.histAllHtml.includes('colspan="8"'), 'Baris header tanggal harus span 8 kolom');
    assert.ok(res.histAllHtml.includes('wh-origin-badge') && res.histAllHtml.includes('Gudang Bahan Baku') && res.histAllHtml.includes('Gudang Barang Jadi'));
    assert.ok(res.histAllHtml.includes('WH_BB') && res.histAllHtml.includes('WH_BJ'));
    assert.ok(res.histFilteredHtml.includes('Gudang Barang Jadi') && !res.histFilteredHtml.includes('Gudang Bahan Baku'), 'Pencarian Riwayat STO harus bisa memfilter berdasarkan nama gudang');

    // Home recent list
    assert.ok(res.homeHtml.includes('wh-origin-badge') && res.homeHtml.includes('Gudang Bahan Baku'));

    // Session Detail / Audit Report
    assert.ok(res.rptHtml.includes('<b>Gudang:</b> Gudang Bahan Baku (WH_BB)'), 'Header Rincian Sesi harus mencantumkan Gudang');
    assert.ok(res.rptHtml.includes('sto-tag-spotlight') && res.rptHtml.includes('wh-origin-badge'), 'Tag Spotlight harus menampilkan badge gudang asal');
    assert.ok(res.rptHtml.includes('Gudang: </span><span class="wh-origin-txt">Gudang Bahan Baku</span>'), 'Drawer Rincian Batch & Lokasi harus menampilkan Gudang asal');

    // Dashboard L1-L3
    assert.ok(res.dashHtml.includes('dash-lvl1-table') && res.dashHtml.includes('wh-origin-badge'));
    assert.ok(res.dashHtml.includes('dash-lvl2-head-info') && res.dashHtml.includes('Gudang Bahan Baku'));
    assert.ok(res.dashHtml.includes('dash-lvl3-head') && res.dashHtml.includes('Gudang: Gudang Bahan Baku'), 'Level 3 rincian hitungan harus mencantumkan gudang asal tiap item');
  });

  await test('Reg-48 (Daftar Operator Mobile UI): struktur kartu responsif, ringkasan akun, urutan aktif/nonaktif, inisial & escape XSS', () => {
    const { ctx, ensureEl } = createAppSandbox();
    const res = vm.runInContext(`
      (() => {
        appState.auth = { token: 'adm-tok', username: 'admin.utama', role: 'admin' };
        renderAdminUsers([
          { username: 'zaki', role: 'operator', active: false },
          { username: 'budi.gudang', role: 'operator', active: true },
          { username: 'admin.utama', role: 'admin', active: true },
          { username: '<img src=x onerror=alert(1)>', role: 'operator', active: true }
        ]);
        const listHtml = document.getElementById('admin-users-list').innerHTML;
        renderAdminUsers([]);
        const emptyHtml = document.getElementById('admin-users-list').innerHTML;
        return { listHtml, emptyHtml };
      })()
    `, ctx);

    const h = res.listHtml;
    assert.ok(h.includes('admin-users-summary') && h.includes('4 akun · 3 aktif · 1 nonaktif · 1 admin'), 'Ringkasan akun harus akurat');
    assert.ok(h.includes('admin-user-row') && h.includes('admin-user-top') && h.includes('admin-user-actions'), 'Baris harus memakai struktur top + action bar responsif');
    assert.ok(!h.includes('style="display:flex;gap:6px'), 'Tidak boleh lagi memakai inline style pada wrapper tombol aksi');
    assert.ok(h.includes('admin-user-avatar') && h.includes('>AU<') && h.includes('>BG<'), 'Avatar harus menampilkan inisial yang sesuai');
    assert.ok(h.includes('· Anda'), 'Akun admin yang sedang login harus ditandai · Anda');
    assert.ok(h.includes('Akun Nonaktif (1)') && h.includes('is-inactive-group'), 'Akun nonaktif harus dikelompokkan terpisah');
    assert.ok(h.indexOf('admin.utama') < h.indexOf('budi.gudang') && h.indexOf('budi.gudang') < h.indexOf('zaki'), 'Urutan harus Admin aktif -> Operator aktif -> Nonaktif');
    assert.ok(h.includes('data-act="open-reset-pw"') && h.includes('data-act="toggle-admin-user"'), 'Atribut data-act aksi wajib dipertahankan');
    assert.ok(h.includes('is-disable') && h.includes('data-next-active="0"') && h.includes('Nonaktifkan'));
    assert.ok(h.includes('is-enable') && h.includes('data-next-active="1"') && h.includes('Aktifkan'));
    assert.ok(!h.includes('<img src=x'), 'Username harus di-escape untuk mencegah XSS');
    assert.ok(h.includes('&lt;img src=x'), 'Username berbahaya harus dirender sebagai teks ter-escape');
    assert.ok(res.emptyHtml.includes('Belum ada operator'), 'State kosong harus tetap tampil jika daftar kosong');
  });

  await test('Reg-49 (STO Sedang Berjalan Semua Gudang): pemisahan grup per gudang, kartu mandiri, filter cepat, escape XSS & urutan stabil', () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('home-live-section', 'div');
    ensureEl('home-live-title', 'div');
    ensureEl('home-live-list', 'div');

    const res = vm.runInContext(`
      (() => {
        appState.auth = { token: 'adm', username: 'Admin', role: 'admin' };
        appState.accounts = [
          { id: '1', name: 'Gudang Bahan Baku', sheetName: 'WH_BB' },
          { id: '2', name: 'Gudang Barang Jadi', sheetName: 'WH_BJ' }
        ];
        appState.currentAccount = appState.accounts[1]; // WH_BJ selected

        // Intentionally interleaved by timestamp: WH_BB newest, WH_BJ middle, WH_BB oldest
        const sessions = [
          { sessionId: 'S-BB-1', sheetName: 'WH_BB', warehouseName: 'Gudang Bahan Baku', status: 'shared', mode: 'shared', operator: 'Titi', updatedAt: '2026-12-20T09:05:00Z', stats: { total: 20, counted: 10, match: 10, over: 0, short: 0, ira: 100 } },
          { sessionId: 'S-BJ-1', sheetName: 'WH_BJ', warehouseName: 'Gudang Barang Jadi', status: 'shared', mode: 'shared', operator: 'Budi', updatedAt: '2026-12-20T09:03:00Z', stats: { total: 10, counted: 4, match: 4, over: 0, short: 0, ira: 100 } },
          { sessionId: 'S-BB-2', sheetName: 'WH_BB', warehouseName: 'Gudang Bahan Baku', status: 'draft', mode: 'solo', operator: 'Sari', updatedAt: '2026-12-20T09:01:00Z', stats: { total: 15, counted: 5, match: 5, over: 0, short: 0, ira: 100 } }
        ];
        renderHomeLiveList(sessions);
        const allHtml = document.getElementById('home-live-list').innerHTML;
        const titleTxt = document.getElementById('home-live-title').textContent;

        // Filter to WH_BB via delegated action
        const okFilter = handleDelegatedAction({ dataset: { act: 'home-filter-live-wh', wh: 'WH_BB' } });
        const bbOnlyHtml = document.getElementById('home-live-list').innerHTML;

        // If WH_BB disappears, filter auto-resets to ALL
        renderHomeLiveList([sessions[1]]);
        const afterDropHtml = document.getElementById('home-live-list').innerHTML;

        // XSS escape on warehouse name
        renderHomeLiveList([
          { sessionId: 'S-X1', sheetName: 'WH_X1', warehouseName: '<img src=x onerror=alert(1)>', status: 'shared', operator: 'A', updatedAt: '2026-12-20T09:00:00Z', stats: { total: 5, counted: 1, match: 1, over: 0, short: 0, ira: 100 } },
          { sessionId: 'S-X2', sheetName: 'WH_BJ', warehouseName: 'Gudang Barang Jadi', status: 'shared', operator: 'B', updatedAt: '2026-12-20T09:01:00Z', stats: { total: 5, counted: 2, match: 2, over: 0, short: 0, ira: 100 } }
        ]);
        const xssHtml = document.getElementById('home-live-list').innerHTML;

        // Operator view across 2 warehouses shows group headers without admin telemetry
        appState.auth = { token: 'op', username: 'Rina', role: 'operator' };
        _homeResumeSessionId = '';
        renderHomeLiveList(sessions);
        const opMultiHtml = document.getElementById('home-live-list').innerHTML;

        return { titleTxt, allHtml, okFilter, bbOnlyHtml, afterDropHtml, xssHtml, opMultiHtml };
      })()
    `, ctx);

    assert.strictEqual(res.titleTxt, 'STO Sedang Berjalan (Semua Gudang)');
    assert.ok(res.allHtml.includes('2 gudang · 3 sesi aktif'), 'Ringkasan cakupan gudang & sesi wajib tampil');
    assert.ok(res.allHtml.includes('home-live-wh-group') && res.allHtml.includes('home-live-wh-head') && res.allHtml.includes('home-live-item-card'), 'Harus memakai grup gudang terpisah dan kartu mandiri per sesi');
    assert.ok(!res.allHtml.includes('class="home-live-card"'), 'Tidak boleh lagi membungkus semua gudang ke dalam satu kotak home-live-card');
    assert.ok(res.allHtml.includes('· Gudang dipilih'), 'Gudang yang sedang dipilih harus diberi penanda halus');
    assert.ok(res.allHtml.includes('WH_BJ') && res.allHtml.includes('WH_BB'), 'Kode sheet gudang harus tampil di header grup');
    assert.ok(res.allHtml.includes('2 sesi') && res.allHtml.includes('1 sesi'), 'Jumlah sesi per gudang wajib tampil');
    assert.ok(res.allHtml.indexOf('Gudang Barang Jadi') < res.allHtml.indexOf('Gudang Bahan Baku'), 'Tab/grup gudang yang sedang dipilih harus muncul lebih dulu');
    assert.ok(res.allHtml.indexOf('S-BB-1') < res.allHtml.indexOf('S-BB-2') && res.allHtml.indexOf('S-BJ-1') < res.allHtml.indexOf('S-BB-1'), 'Sesi harus terkelompok utuh per gudang tanpa bercampur oleh timestamp');

    assert.strictEqual(res.okFilter, true);
    assert.ok(res.bbOnlyHtml.includes('S-BB-1') && res.bbOnlyHtml.includes('S-BB-2') && !res.bbOnlyHtml.includes('data-sid="S-BJ-1"'), 'Filter gudang harus menyaring hanya sesi gudang tersebut');
    assert.ok(res.afterDropHtml.includes('S-BJ-1'), 'Filter gudang harus otomatis kembali ke Semua bila gudang terpilih sudah selesai');

    assert.ok(!res.xssHtml.includes('<img src=x'), 'Nama gudang berbahaya wajib di-escape');
    assert.ok(res.xssHtml.includes('&lt;img src=x'), 'Nama gudang berbahaya dirender aman sebagai teks');

    assert.ok(res.opMultiHtml.includes('home-live-wh-head') && res.opMultiHtml.includes('Gabung Hitung'), 'Operator lintas gudang tetap melihat header pemisah gudang');
    assert.ok(!res.opMultiHtml.includes('home-live-wh-tabs') && !res.opMultiHtml.includes('Aktivitas Per Petugas') && !res.opMultiHtml.includes('Batalkan'), 'Beranda operator tetap ringkas tanpa filter/telemetri admin');
  });

  await test('Reg-50 (Riwayat STO Semua Gudang): ambil & gabungkan seluruh gudang, dedup, tab filter gudang, toleransi gagal parsial & lanjutkan lintas gudang', async () => {
    const calledGroups = [];
    const mkRes = (obj) => ({ ok: true, status: 200, json: async () => obj, text: async () => JSON.stringify(obj) });
    const mockFetch = async (_url, opts) => {
      const body = JSON.parse(opts.body || '{}');
      if (body.action === 'listGroupSessions') {
        calledGroups.push(body.groupId);
        if (body.groupId === 'WH_BB') {
          return mkRes({
            ok: true,
            sessions: [
              { sessionId: 'S-BB-1', sheetName: 'WH_BB', status: 'final', operator: 'Titi', updatedAt: '2026-12-19T08:00:00Z', stats: { match: 2, total: 2, ira: 100, needRecount: 0 } },
              { sessionId: 'S-SHARED-DUP', sheetName: 'WH_BB', status: 'draft', operator: 'Admin', updatedAt: '2026-12-20T07:00:00Z', stats: { match: 1, total: 5, ira: 100, needRecount: 0 } }
            ]
          });
        }
        if (body.groupId === 'WH_BJ') {
          return mkRes({
            ok: true,
            sessions: [
              { sessionId: 'S-BJ-1', sheetName: 'WH_BJ', status: 'final', operator: 'Budi', updatedAt: '2026-12-20T09:00:00Z', stats: { match: 4, total: 4, ira: 100, needRecount: 0 } },
              { sessionId: 'S-SHARED-DUP', sheetName: 'WH_BJ', status: 'draft', operator: 'Admin', updatedAt: '2026-12-20T08:00:00Z', stats: { match: 2, total: 5, ira: 100, needRecount: 0 } }
            ]
          });
        }
        if (body.groupId === 'WH_FAIL') {
          return mkRes({ ok: false, error: 'Timeout sementara' });
        }
      }
      return mkRes({ ok: true });
    };

    const { ctx, ensureEl } = createAppSandbox({ fetch: mockFetch });
    ensureEl('history-acc-name', 'div');
    ensureEl('history-search', 'input');
    ensureEl('history-wh-tabs', 'div');
    const noteEl = ensureEl('history-load-note', 'div');
    noteEl.hidden = true;
    ensureEl('history-list', 'div');

    const res = await vm.runInContext(`
      (async () => {
        appState.auth = { token: 'tok', username: 'Admin', role: 'admin' };
        appState.config.cloudSyncUrl = 'https://script.google.com/macros/s/test/exec';
        appState.accounts = [
          { id: '1', name: 'Gudang Bahan Baku', sheetName: 'WH_BB' },
          { id: '2', name: 'Gudang Barang Jadi', sheetName: 'WH_BJ' }
        ];
        appState.currentAccount = appState.accounts[0];

        // 1) All warehouses succeed (even with WH_BB selected, WH_BJ is also loaded)
        await enterHistoryPage();
        const label2 = document.getElementById('history-acc-name').textContent;
        const tabs2 = document.getElementById('history-wh-tabs').innerHTML;
        const allHtml = document.getElementById('history-list').innerHTML;
        const idsOrder = historySessions.map(s => s.sessionId);

        // 2) Warehouse filter tab isolates WH_BJ only
        const okFilter = handleDelegatedAction({ dataset: { act: 'history-filter-wh', wh: 'WH_BJ' } });
        const bjOnlyHtml = document.getElementById('history-list').innerHTML;

        // 3) Partial failure still renders healthy warehouses and warns cleanly
        appState.accounts.push({ id: '3', name: 'Gudang Kemasan', sheetName: 'WH_FAIL' });
        await enterHistoryPage();
        const partialWarn = document.getElementById('history-load-note').innerHTML;
        const partialHidden = document.getElementById('history-load-note').hidden;
        const partialCount = historySessions.length;

        // 4) Even without currentAccount selected, still loads all registered warehouses
        appState.currentAccount = null;
        await enterHistoryPage();
        const noCurCount = historySessions.length;

        return { label2, tabs2, allHtml, idsOrder, okFilter, bjOnlyHtml, partialWarn, partialHidden, partialCount, noCurCount };
      })()
    `, ctx);

    assert.ok(calledGroups.includes('WH_BB') && calledGroups.includes('WH_BJ'), 'enterHistoryPage wajib memanggil listGroupSessions untuk semua gudang');
    assert.strictEqual(res.label2, 'Semua Gudang (2 gudang)');
    assert.strictEqual(res.idsOrder.join(','), 'S-BJ-1,S-SHARED-DUP,S-BB-1', 'Riwayat harus digabung, didedup (ambil terbaru), dan diurutkan terbaru dahulu');
    assert.ok(res.tabs2.includes('Semua') && res.tabs2.includes('Gudang Bahan Baku') && res.tabs2.includes('Gudang Barang Jadi'), 'Tab filter gudang harus tampil di luar #history-list');
    assert.ok(res.allHtml.includes('S-BJ-1') && res.allHtml.includes('S-BB-1') && res.allHtml.includes('data-sheet="WH_BJ"'), 'Riwayat harus menampilkan sesi dari semua gudang dengan data-sheet');
    assert.strictEqual(res.okFilter, true);
    assert.ok(res.bjOnlyHtml.includes('S-BJ-1') && !res.bjOnlyHtml.includes('data-sid="S-BB-1"'), 'Tab filter harus menyaring riwayat hanya gudang terpilih');
    assert.strictEqual(res.partialHidden, false, 'Peringatan gagal parsial harus tampil');
    assert.ok(res.partialWarn.includes('Gudang Kemasan'), 'Peringatan harus menyebut gudang yang gagal dimuat');
    assert.strictEqual(res.partialCount, 3, 'Sesi dari gudang yang berhasil tetap harus ditampilkan');
    assert.strictEqual(res.noCurCount, 3, 'Tetap memuat riwayat semua gudang walau belum ada gudang aktif dipilih');
  });

  await test('Reg-51 (Hirarki Kartu Riwayat STO & Tim Banyak): judul gudang, bar progres, metrik 3 kolom, lipat +N lainnya & pencarian peserta', () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('history-list', 'div');
    ensureEl('history-search', 'input');
    ensureEl('history-wh-tabs', 'div');

    const res = vm.runInContext(`
      (() => {
        appState.auth = { token: 'adm', username: 'admin', role: 'admin' };
        appState.accounts = [{ id: 's10', name: 'Sheet10', sheetName: 'Sheet10' }];
        appState.currentAccount = appState.accounts[0];
        historySessions = [{
          sessionId: 'SH-11OPS',
          sheetName: 'Sheet10',
          warehouseName: 'Sheet10',
          status: 'shared',
          operator: 'Satria',
          participants: ['Satria', 'sto', 'Bubun', 'Kendro', 'admin', 'yuli', 'rida', 'nadila', 'titi', 'Wahyu Susanto', 'Dewa', '<img src=x>'],
          updatedAt: '2026-12-20T08:14:00Z',
          stats: { match: 120, over: 400, short: 240, total: 6447, counted: 760, ira: 15.8, needRecount: 640 }
        }];
        document.getElementById('history-search').value = '';
        resetHistoryRenderLimit();
        renderHistoryList();
        const collapsedHtml = document.getElementById('history-list').innerHTML;

        // Expand team names via delegated toggle
        const okExpand = handleDelegatedAction({ dataset: { act: 'history-toggle-ops', sid: 'SH-11OPS' } });
        const expandedHtml = document.getElementById('history-list').innerHTML;

        // Collapse back and search for a participant hidden inside "+9 lainnya"
        handleDelegatedAction({ dataset: { act: 'history-toggle-ops', sid: 'SH-11OPS' } });
        document.getElementById('history-search').value = 'kendro';
        renderHistoryList();
        const searchHitHtml = document.getElementById('history-list').innerHTML;

        return { collapsedHtml, okExpand, expandedHtml, searchHitHtml };
      })()
    `, ctx);

    assert.ok(res.collapsedHtml.includes('hist-group-cards') && res.collapsedHtml.includes('hist-data-table'), 'Sesi pada tanggal sama harus terpisah sebagai kartu mandiri & tabel bergaris tegas');
    assert.ok(res.collapsedHtml.includes('hist-card') && res.collapsedHtml.includes('hist-card-metrics'), 'Kartu mobile harus memakai struktur 4-zona hist-card');
    assert.ok(res.collapsedHtml.includes('hist-card-prog') && res.collapsedHtml.includes('width:12%'), 'Bar progres harus menampilkan 760/6447 = 12%');
    assert.ok(res.collapsedHtml.includes('760') && res.collapsedHtml.includes('6.447') && res.collapsedHtml.includes('15.8%') && res.collapsedHtml.includes('640'), 'Metrik 3 kolom harus memakai pemisah ribuan yang rapi');
    assert.ok(res.collapsedHtml.includes('Hitung Bersama') && res.collapsedHtml.includes('Sedang Berjalan'), 'Mode dan status sesi harus jelas');
    assert.ok(res.collapsedHtml.includes('Tim (12):') && res.collapsedHtml.includes('+9 lainnya'), 'Daftar 12 peserta harus diringkas menjadi 3 nama + tombol +9 lainnya');
    assert.ok(res.collapsedHtml.includes('hist-card-acts-main is-dual') && res.collapsedHtml.includes('hist-card-acts-util'), 'Tombol utama dan utilitas PDF/Excel harus dipisah rapi');
    assert.ok(res.collapsedHtml.includes('data-act="home-join-shared"') && res.collapsedHtml.includes('data-act="open-session-detail"'));

    assert.strictEqual(res.okExpand, true);
    assert.ok(res.expandedHtml.includes('Wahyu Susanto') && res.expandedHtml.includes('Dewa') && res.expandedHtml.includes('Ringkas'), 'Setelah klik +9 lainnya seluruh nama harus tampil dengan tombol Ringkas');
    assert.ok(!res.expandedHtml.includes('<img src=x'), 'Nama peserta berbahaya harus di-escape');
    assert.ok(res.expandedHtml.includes('&lt;img src=x'), 'Nama peserta berbahaya tampil aman sebagai teks');

    assert.ok(res.searchHitHtml.includes('SH-11OPS'), 'Pencarian nama peserta yang terlipat (kendro) tetap harus menemukan sesi');
  });

  await test('Reg-52 (Riwayat Sesi Terakhir Beranda): kartu mandiri, gudang di atas, bar progres, metrik ribuan, ringkas tim (+N lainnya) & HTML valid tanpa nested button', () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('home-recent-list', 'div');

    const res = vm.runInContext(`
      (() => {
        appState.accounts = [{ id: 's10', name: 'Sheet10', sheetName: 'Sheet10' }];
        appState.currentAccount = appState.accounts[0];
        const sample = [{
          sessionId: 'REC-11',
          sheetName: 'Sheet10',
          warehouseName: 'Sheet10',
          status: 'shared',
          operator: 'Satria',
          participants: ['Satria', 'sto', 'Bubun', 'Kendro', 'admin', 'yuli', 'rida', 'nadila', 'titi', 'Wahyu Susanto', 'Dewa'],
          updatedAt: '2026-12-17T08:14:00Z',
          stats: { match: 120, over: 400, short: 240, total: 6447, counted: 760, ira: 15.8, needRecount: 640 }
        }, {
          sessionId: 'REC-XSS',
          sheetName: 'Sheet10',
          warehouseName: 'Sheet10',
          status: 'final',
          operator: '<img src=x onerror=alert(1)>',
          updatedAt: '2026-12-16T08:00:00Z',
          stats: { match: 10, total: 10, counted: 10, ira: 100, needRecount: 0 }
        }];

        appState.auth = { token: 'adm', username: 'admin', role: 'admin' };
        renderHomeRecentList(sample);
        const adminHtml = document.getElementById('home-recent-list').innerHTML;

        appState.auth = { token: 'op', username: 'Budi', role: 'operator' };
        renderHomeRecentList(sample);
        const opHtml = document.getElementById('home-recent-list').innerHTML;

        return { adminHtml, opHtml };
      })()
    `, ctx);

    const a = res.adminHtml;
    assert.ok(a.includes('home-recent-cards') && a.includes('home-recent-card is-live') && a.includes('home-recent-card is-done'), 'Tiap sesi harus menjadi kartu mandiri dengan pembeda status');
    assert.ok(a.includes('home-recent-wh') && a.includes('Sheet10') && a.includes('Hitung Bersama'), 'Gudang & mode sesi harus memimpin hirarki');
    assert.ok(a.includes('home-recent-prog') && a.includes('width:12%'), 'Bar progres harus mencerminkan 760/6447 = 12%');
    assert.ok(a.includes('760') && a.includes('6.447') && a.includes('15.8%') && a.includes('640'), 'Metrik 3 kolom admin harus memakai pemisah ribuan');
    assert.ok(a.includes('Tim (11):') && a.includes('+8 lainnya'), '11 peserta harus diringkas menjadi 3 nama + +8 lainnya');
    assert.ok(!a.includes('<button type="button" class="hist-ops-toggle"'), 'Tidak boleh ada nested button di dalam button kartu Beranda');
    assert.ok(!a.includes('<img src=x') && a.includes('&lt;img src=x'), 'Nama operator berbahaya harus di-escape');

    assert.ok(!res.opHtml.includes('% Sesuai') && !res.opHtml.includes('Perlu Cek') && res.opHtml.includes('760') && res.opHtml.includes('6.447'), 'Beranda operator tetap ringkas tanpa metrik IRA/Perlu Cek');
  });

  await test('Reg-53 (Dasbor L2/L3 Mobile Polish): tag penuh tidak terpotong + salin, gudang tidak ganda, tanggal pendek, ringkas lokasi baru & sticky bar', () => {
    const { ctx } = createAppSandbox();
    const out = vm.runInContext(`
      (() => {
        appState.accounts = [
          { id: 'w1', name: 'Sheet10', sheetName: 'Sheet10' },
          { id: 'w2', name: 'Gudang Cadangan', sheetName: 'WH2' }
        ];
        _dash.warehouseKey = 'Sheet10';
        const mkLoc = (kode, lokasi, extra) => Object.assign({
          compositeKey: kode + '::' + lokasi,
          lokasi,
          locStatus: 'COUNTED_WITH_QTY',
          displayQty: 500,
          operators: ['nadila'],
          lastCountedAt: '2026-12-17T14:56:00.000Z',
          tags: ['A021', 'A022', 'A023', 'A024', 'A025', 'A026'],
          batches: [{ batch: 'TW-2642', qty: 3600 }],
          rakAdded: true,
          hasBatchlessMaster: false,
          hasUnsynced: false,
          warehouses: ['Sheet10'],
          warehouseLabel: 'Sheet10',
          sheetName: 'Sheet10',
          detailEntries: [],
          countRecords: [{
            tagNo: 'A021, A022, A023, A024, A025, A026',
            batch: 'TW-2642',
            op: 'nadila',
            warehouseName: 'Sheet10',
            ts: '2026-12-17T14:56:00.000Z',
            method: 'Sesi Bersama',
            qty: 3600
          }]
        }, extra || {});

        const itemSingleWh = {
          kode: 'MAT-01', nama: 'UV Filler IKEA', unit: 'kg', displayQty: 4700,
          warehouseLabel: 'Sheet10', sheetName: 'Sheet10',
          locations: [
            mkLoc('MAT-01', 'E6', { tags: ['D80'], displayQty: 500, lastCountedAt: '2026-12-17T10:32:00.000Z', countRecords: [{ tagNo: 'D80', batch: 'TW-2647', op: 'Kendro', warehouseName: 'Sheet10', ts: '2026-12-17T10:32:00.000Z', method: 'Sesi Bersama', qty: 500 }] }),
            mkLoc('MAT-01', 'E10', { displayQty: 3600 }),
            mkLoc('MAT-01', 'E13', { tags: ['D142'], displayQty: 600, countRecords: [{ tagNo: 'D142', batch: 'TW-2647', op: 'Kendro', warehouseName: 'Sheet10', ts: '2026-12-17T14:35:00.000Z', method: 'Sesi Bersama', qty: 600 }] })
          ]
        };
        _dash.expandedLocs.add('MAT-01::E10');
        const singleHtml = renderLevel2Html(itemSingleWh, { warehouseName: 'Sheet10', warehouseKey: 'Sheet10', isBlind: false });

        const multiWhLoc = mkLoc('MAT-02', 'B1', {
          warehouses: ['Sheet10', 'Gudang Cadangan'],
          warehouseLabel: 'Sheet10, Gudang Cadangan',
          countRecords: [
            { tagNo: '<img src=x>', batch: '', op: 'budi', warehouseName: 'Sheet10', ts: '2026-12-17T08:15:00.000Z', qty: 10 },
            { tagNo: 'T1, T2', batch: '', op: 'siti', warehouseName: 'Gudang Cadangan', ts: '2026-12-18T09:20:00.000Z', qty: 20 }
          ]
        });
        const multiHtml = renderLevel3Html(multiWhLoc, { unit: 'pcs', warehouseName: 'Sheet10, Gudang Cadangan', warehouseKey: 'Sheet10' });

        const noBatchMultiTag = mkLoc('MAT-03', 'C2', {
          countRecords: [{
            tagNo: 'A001, A002, A003',
            batch: '',
            op: 'nadila',
            warehouseName: 'Sheet10',
            ts: '2026-12-17T14:56:00.000Z',
            method: 'Sesi Bersama',
            qty: 900
          }]
        });
        const noBatchHtml = renderLevel3Html(noBatchMultiTag, { unit: 'kg', warehouseName: 'Sheet10', warehouseKey: 'Sheet10' });

        return { singleHtml, multiHtml, noBatchHtml };
      })()
    `, ctx);

    const s = out.singleHtml;
    assert.ok(s.includes('dash-lvl3-table') && s.includes('<th class="is-batch">Batch</th>') && s.includes('<th class="is-tag">Tag STO</th>') && s.includes('<th class="is-qty">Qty</th>'), 'Level 3 harus tampil sebagai tabel terstruktur (Batch, Tag STO, Qty)');
    assert.ok(s.includes('dash-lvl3-tags-val') && s.includes('A021, A022, A023, A024, A025, A026'), 'Semua 6 tag harus tampil utuh di kolom Tag STO');
    assert.ok(s.includes('6 tag gabungan') && s.includes('Total gabungan — rincian qty per tag tidak tersimpan'), 'Catatan gabungan lama harus menampilkan keterangan transparan');
    assert.ok(s.includes('data-kind="copyTags"') && s.includes('>Salin<'), 'Catatan multi-tag harus memiliki tombol Salin');
    const l3Start = s.indexOf('class="dash-lvl3-list"');
    const l3Chunk = s.slice(l3Start, s.indexOf('class="dash-lvl2-loc', l3Start));
    const l3HeadEnd = l3Chunk.indexOf('class="dash-lvl3-rec"');
    const l3RecChunk = l3HeadEnd >= 0 ? l3Chunk.slice(l3HeadEnd) : '';
    assert.strictEqual((l3Chunk.match(/class="wh-origin-pfx">Gudang: <\/span><span class="wh-origin-txt">Sheet10<\/span>/g) || []).length, 1, 'Badge visual Gudang: Sheet10 hanya tampil 1x di header Level 3');
    assert.ok(!l3RecChunk.includes('Gudang:'), 'Baris catatan Level 3 gudang tunggal tidak boleh mengulang teks Gudang: Sheet10');
    assert.ok(s.includes('17 Des 14.56') && s.includes('17 Des 10.32'), 'Waktu di Level 2 & 3 harus menyertakan tanggal pendek');
    assert.ok(s.includes('Semua di luar master') && !s.includes('Lokasi baru'), 'Jika semua >=2 lokasi rakAdded, ringkas 1x di header tanpa banjir label Lokasi baru');
    assert.ok(s.includes('dash-lvl2-sticky-bar') && s.includes('MAT-01') && s.includes('4.700'), 'Sticky bar item harus aktif untuk item dengan >=3 rak');

    assert.ok(out.multiHtml.includes('Gudang: Sheet10') && out.multiHtml.includes('Gudang: Gudang Cadangan'), 'Lokasi campuran multi-gudang tetap wajib menampilkan gudang asal tiap catatan');
    assert.ok(!out.multiHtml.includes('<img src=x>') && out.multiHtml.includes('&lt;img src=x&gt;'), 'Tag berbahaya harus di-escape');
    assert.strictEqual((out.noBatchHtml.match(/nadila/g) || []).length, 1, 'Catatan multi-tag tanpa batch tidak boleh mengulang nama operator 2x');

    const cssSrc = fs.readFileSync(path.join(ROOT, 'styles', 'app.css'), 'utf8');
    assert.ok(cssSrc.includes('.dash-lvl1-mcard.is-open{overflow:visible}'), 'Kartu Level 1 terbuka harus overflow:visible agar sticky bar berfungsi');
    assert.ok(cssSrc.includes('.dash-lvl3-tags-val') && cssSrc.includes('white-space:normal;overflow-wrap:anywhere'), 'Sel Tag STO Level 3 harus wrap penuh tanpa ellipsis');
    assert.ok(cssSrc.includes('.dash-lvl1-mcard .dash-lvl2-row-btn .dash-chev') && cssSrc.includes('font-size:16px'), 'Ikon chevron Level 2 mobile harus diperbesar');

    const smpSrc = fs.readFileSync(path.join(ROOT, 'js', 'features', 'sampling.js'), 'utf8');
    assert.ok(smpSrc.includes('Terdeteksi ${parseTagTokens(tagRaw).length} Tag sekaligus') && smpSrc.includes('Tetap Gabung & Simpan'), 'Input multi-tag harus memberi peringatan & konfirmasi sebelum menyimpan');
    assert.ok(smpSrc.includes('const existingNewMine = typeof shMyEntriesAt') && smpSrc.includes("shAddSplitMine({ code, name, spek, unit, supplier: '' }, batch, lokasi, qtyNum, 'Item baru', tagNo)"), 'Item Baru di Sesi Bersama harus dipisah jika sudah ada entri di lokasi yang sama');
  });

  await test('Reg-54 (Urutan Otomatis Lintas Barang per Lokasi): zero-input posisi #X/Y di Dasbor L3, Tag Spotlight & pencarian No Tag aktif', () => {
    const { ctx, ensureEl } = createAppSandbox();
    ensureEl('smp-tag-result', 'div');
    const out = vm.runInContext(`
      (() => {
        appState.auth = { token: 'adm', username: 'admin', role: 'admin' };
        appState.accounts = [{ id: 'a1', name: 'Gudang Utama', sheetName: 'WH1' }];
        _dash.warehouseKey = 'WH1';

        const flatRows = [
          {
            'Material Code': 'SKU-A', 'Material Name': 'Item A', 'Batch': 'B1', 'Lokasi': 'A30', 'Unit': 'kg',
            stokSistem: 100, stokFisik: 100, tagNo: 'T101', countedBy: 'sto', countedAt: '2026-12-22T10:00:00.000Z',
            sheetName: 'WH1', warehouseName: 'Gudang Utama',
            operators: [{ op: 'sto', qty: 100, ts: '2026-12-22T10:00:00.000Z', tagNo: 'T101' }]
          },
          {
            'Material Code': 'SKU-B', 'Material Name': 'Item B', 'Batch': 'B2', 'Lokasi': 'A30', 'Unit': 'kg',
            stokSistem: 200, stokFisik: 200, tagNo: 'T102', countedBy: 'sto', countedAt: '2026-12-22T10:05:00.000Z',
            sheetName: 'WH1', warehouseName: 'Gudang Utama',
            operators: [{ op: 'sto', qty: 200, ts: '2026-12-22T10:05:00.000Z', tagNo: 'T102' }]
          },
          {
            'Material Code': 'SKU-A', 'Material Name': 'Item A', 'Batch': 'B3', 'Lokasi': 'A30', 'Unit': 'kg',
            stokSistem: 50, stokFisik: 50, tagNo: 'T103', countedBy: 'nadila', countedAt: '2026-12-22T10:10:00.000Z',
            sheetName: 'WH1', warehouseName: 'Gudang Utama',
            operators: [{ op: 'nadila', qty: 50, ts: '2026-12-22T10:10:00.000Z', tagNo: 'T103' }]
          },
          {
            'Material Code': 'SKU-C', 'Material Name': 'Item C', 'Batch': 'B4', 'Lokasi': 'E6', 'Unit': 'pcs',
            stokSistem: 10, stokFisik: 10, tagNo: 'T201', countedBy: 'sto', countedAt: '2026-12-22T10:15:00.000Z',
            sheetName: 'WH1', warehouseName: 'Gudang Utama',
            operators: [{ op: 'sto', qty: 10, ts: '2026-12-22T10:15:00.000Z', tagNo: 'T201' }]
          }
        ];

        const modelRows = flatRows.map(r => ({
          _rawRow: r,
          kode: r['Material Code'],
          nama: r['Material Name'],
          unit: r['Unit'],
          batch: r['Batch'],
          lokasi: r['Lokasi'],
          sheetName: 'WH1',
          warehouseName: 'Gudang Utama',
          sessionStatus: 'final',
          sessionId: 'S-R54',
          hasValue: true,
          fisik: r.stokFisik,
          sistem: r.stokSistem
        }));
        const opModel = dashBuildOperationalModel(modelRows, { blindContext: false, warehouseName: 'Gudang Utama', warehouseKey: 'WH1' });
        const itemB = opModel.items.find(x => x.kode === 'SKU-B');
        const itemC = opModel.items.find(x => x.kode === 'SKU-C');
        const dashBHtml = renderLevel3Html(itemB.locations[0], { unit: 'kg', warehouseName: 'Gudang Utama', warehouseKey: 'WH1' });
        const dashCHtml = renderLevel3Html(itemC.locations[0], { unit: 'pcs', warehouseName: 'Gudang Utama', warehouseKey: 'WH1' });

        const spotItems = [
          { kode: 'SKU-A', nama: 'Item A', batch: 'B1', lokasi: 'A30', lokasiKey: 'a30', unit: 'kg', sheetName: 'WH1', warehouseName: 'Gudang Utama', hasValue: true, fisik: 100, sistem: 100, tagNo: 'T101', countedAt: '2026-12-22T10:00:00.000Z', statusLabel: 'Sesuai', statusColor: 'green', opNames: ['sto'] },
          { kode: 'SKU-B', nama: 'Item B', batch: 'B2', lokasi: 'A30', lokasiKey: 'a30', unit: 'kg', sheetName: 'WH1', warehouseName: 'Gudang Utama', hasValue: true, fisik: 200, sistem: 200, tagNo: 'T102', countedAt: '2026-12-22T10:05:00.000Z', statusLabel: 'Sesuai', statusColor: 'green', opNames: ['sto'] },
          { kode: 'SKU-A', nama: 'Item A', batch: 'B3', lokasi: 'A30', lokasiKey: 'a30', unit: 'kg', sheetName: 'WH1', warehouseName: 'Gudang Utama', hasValue: true, fisik: 50, sistem: 50, tagNo: 'T103', countedAt: '2026-12-22T10:10:00.000Z', statusLabel: 'Sesuai', statusColor: 'green', opNames: ['nadila'] },
          { kode: 'SKU-C', nama: 'Item C', batch: 'B4', lokasi: 'E6', lokasiKey: 'e6', unit: 'pcs', sheetName: 'WH1', warehouseName: 'Gudang Utama', hasValue: true, fisik: 10, sistem: 10, tagNo: 'T201', countedAt: '2026-12-22T10:15:00.000Z', statusLabel: 'Sesuai', statusColor: 'green', opNames: ['sto'] }
        ];
        const spotB = buildTagSpotlightHtml(spotItems, 'T102');
        const spotC = buildTagSpotlightHtml(spotItems, 'T201');

        appState.rows = flatRows.slice();
        _tagQuery = 'T102';
        refreshTagLookupUi(appState.rows);
        const smpB = document.getElementById('smp-tag-result').innerHTML;
        _tagQuery = 'T201';
        refreshTagLookupUi(appState.rows);
        const smpC = document.getElementById('smp-tag-result').innerHTML;

        return { dashBHtml, dashCHtml, spotB, spotC, smpB, smpC };
      })()
    `, ctx);

    assert.ok(out.dashBHtml.includes('Urutan #2/3 di A30'), 'Dasbor L3 SKU-B di A30 harus menampilkan urutan lintas barang #2/3');
    assert.ok(!out.dashCHtml.includes('Urutan #'), 'Lokasi tunggal E6 tidak boleh diberi label urutan tambahan');
    assert.ok(out.spotB.includes('Urutan #2 dari 3'), 'Tag Spotlight harus menampilkan Urutan #2 dari 3 untuk T102 di A30');
    assert.ok(!out.spotC.includes('Urutan #'), 'Tag Spotlight lokasi tunggal E6 harus bersih tanpa Urutan #');
    assert.ok(out.smpB.includes('Urutan #2 dari 3'), 'Pencarian No Tag sesi STO aktif harus menampilkan Urutan #2 dari 3 untuk T102');
    assert.ok(out.smpC.includes('Urutan #') === false, 'Pencarian No Tag lokasi tunggal E6 harus bersih tanpa Urutan #');
  });

  await test('Reg-55 (Hierarki Visual Material Code): ukuran, kontras & urutan utama Material Code di seluruh layar', async () => {
    const css = fs.readFileSync(path.join(ROOT, 'styles', 'app.css'), 'utf8');
    const dashJs = fs.readFileSync(path.join(ROOT, 'js', 'features', 'dashboard.js'), 'utf8');
    const rptJs = fs.readFileSync(path.join(ROOT, 'js', 'features', 'reports-upload.js'), 'utf8');
    const smpJs = fs.readFileSync(path.join(ROOT, 'js', 'features', 'sampling.js'), 'utf8');
    const mutJs = fs.readFileSync(path.join(ROOT, 'js', 'features', 'mutations.js'), 'utf8');

    assert.match(css, /\.mcard-code\{[^}]*font-size:15px[^}]*font-weight:800[^}]*color:var\(--tx\)/, 'mcard-code harus 15px bold kontras tinggi');
    assert.match(css, /\.dash-lvl1-mcard \.mcard-code\{[^}]*font-size:15\.5px[^}]*font-weight:800[^}]*color:var\(--tx\)/, 'Material Code kartu mobile Dasbor harus 15.5px bold');
    assert.match(css, /\.dash-code-badge\{[^}]*color:var\(--tx\);font-size:14\.5px;font-weight:800/, 'dash-code-badge desktop Dasbor harus 14.5px bold var(--tx)');
    assert.match(css, /\.sto-rpt-code\{[^}]*font-weight:800;font-size:14\.5px;color:var\(--tx\)/, 'sto-rpt-code harus 14.5px bold');
    assert.match(css, /\.smp-tag-row-code\{[^}]*font-weight:800;font-size:15px;color:var\(--tx\)/, 'smp-tag-row-code harus 15px bold');
    assert.match(css, /\.mut-search-code\{[^}]*font-size:14\.5px;font-weight:800;color:var\(--tx\)/, 'mut-search-code harus 14.5px bold tanpa kotak kecil');
    assert.match(css, /\.data-table td\.code\{[^}]*font-weight:800;font-size:13\.5px;color:var\(--tx\)/, 'td.code pada tabel preview upload harus tegas');
    assert.match(css, /\.dash-lvl2-sticky-code\{[^}]*font-size:13\.5px;font-weight:800;color:var\(--tx\)/, 'Sticky bar Level 2 harus menonjolkan Material Code');

    assert.match(dashJs, /class="dash-lvl2-sticky-code"/, 'Sticky bar Level 2 harus memakai class dash-lvl2-sticky-code');
    assert.match(dashJs, /class="dash-mcard-code-row"[\s\S]{0,120}class="mcard-code"/, 'Kartu mobile Dasbor harus menampilkan Material Code berdiri sendiri di baris utama');
    assert.ok(!dashJs.includes('dash-unit-tag'), 'Satuan tidak boleh diletakkan di samping Material Code');

    const rptIdxCode = rptJs.indexOf('<span class="smp-tag-row-code">${esc(it.kode');
    const rptIdxTag = rptJs.indexOf('<span class="wk-tag-badge">🏷 ${esc(it.tagNo)}');
    assert.ok(rptIdxCode > 0 && rptIdxTag > rptIdxCode, 'Tag Spotlight harus menempatkan Material Code sebelum badge Tag STO');

    const smpIdxCode = smpJs.indexOf("<span class=\"smp-tag-row-code\">${esc(r['Material Code']");
    const smpIdxTag = smpJs.indexOf('${tagsHtml}', smpIdxCode - 120);
    assert.ok(smpIdxCode > 0 && smpIdxTag > smpIdxCode, 'Pencarian No Tag aktif harus menempatkan Material Code sebelum badge Tag STO');

    assert.match(mutJs, /<span class="mcard-code">\$\{esc\(m\.code\)\}<\/span>[\s\S]{0,300}<div class="mut-log-name">/, 'Log mutasi harus memisahkan Material Code di atas nama barang');
    assert.match(mutJs, /<div class="mcard-code" style="font-size:16px">\$\{esc\(code\)\}<\/div>/, 'Header Kartu Stok harus menampilkan Material Code paling atas dan besar');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
