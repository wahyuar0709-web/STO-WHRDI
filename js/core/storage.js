// ====== BACKUP LOKAL (IndexedDB) UNTUK SESI SAMPLING STO ======
const StoLocalDB = (function () {
  const DB_NAME = 'rdi_sto_local';
  const STORE = 'sessions';
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, { keyPath: 'sessionId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reportLocalError('idb_local_open', req.error);
          reject(req.error);
        };
      } catch (e) {
        dbPromise = null;
        reportLocalError('idb_local_open', e);
        reject(e);
      }
    });
    return dbPromise;
  }

  async function put(record) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => { reportLocalError('idb_local_put', tx.error); reject(tx.error); };
    });
  }

  async function get(sessionId) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(sessionId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => { reportLocalError('idb_local_get', req.error); reject(req.error); };
    });
  }

  async function getAll() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => { reportLocalError('idb_local_getall', req.error); reject(req.error); };
    });
  }

  async function getAllPending() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result || []).filter(r => !r.synced));
      req.onerror = () => { reportLocalError('idb_local_pending', req.error); reject(req.error); };
    });
  }

  async function markSynced(sessionId, rev) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.get(sessionId);
      req.onsuccess = () => {
        const rec = req.result;
        if (rec && rec.rev === rev) { rec.synced = true; store.put(rec); }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => { reportLocalError('idb_local_marksynced', tx.error); reject(tx.error); };
      tx.onabort = () => { reportLocalError('idb_local_marksynced', tx.error); reject(tx.error); };
    });
  }

  async function remove(sessionId) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(sessionId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => { reportLocalError('idb_local_remove', tx.error); reject(tx.error); };
    });
  }

  return { put, get, getAll, getAllPending, markSynced, remove };
})();

// ====== CACHE MASTER BARANG PER GUDANG (IndexedDB terpisah v1) ======
const StoMasterCache = (function () {
  const DB_NAME = 'rdi_sto_master';
  const STORE = 'masters';
  let dbPromise = null;

  function open() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, { keyPath: 'sheetName' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reportLocalError('idb_master_open', req.error);
          resolve(null);
        };
      } catch (e) {
        dbPromise = null;
        reportLocalError('idb_master_open', e);
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function get(sheetName) {
    if (!sheetName) return null;
    try {
      const db = await open();
      if (!db) return null;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(String(sheetName));
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => { reportLocalError('idb_master_get', req.error); resolve(null); };
      });
    } catch (e) {
      reportLocalError('idb_master_get', e);
      return null;
    }
  }

  async function put(sheetName, signature, rows) {
    if (!sheetName || !Array.isArray(rows)) return false;
    try {
      const db = await open();
      if (!db) return false;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put({
          sheetName: String(sheetName),
          signature: String(signature || ''),
          rows,
          cachedAt: new Date().toISOString()
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_master_put', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_master_put', e);
      return false;
    }
  }

  async function remove(sheetName) {
    if (!sheetName) return false;
    try {
      const db = await open();
      if (!db) return false;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(String(sheetName));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_master_remove', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_master_remove', e);
      return false;
    }
  }

  async function clearAll() {
    try {
      const db = await open();
      if (!db) return false;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_master_clear', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_master_clear', e);
      return false;
    }
  }

  return { get, put, remove, clearAll };
})();

// ====== LEDGER MUTASI HARIAN & PRESET MAPPING (IndexedDB rdi_sto_ledger v2) ======
const StoLedgerDB = (function () {
  const DB_NAME = 'rdi_sto_ledger';
  const STORE_QUEUE = 'mutasiQueue';
  const STORE_CACHE = 'mutasiCache';
  const STORE_PERIODS = 'periods';
  const STORE_PRESETS = 'mappingPresets';
  const STORE_REJECTED = 'mutasiRejected';
  let dbPromise = null;

  // Memory fallback jika IndexedDB tidak tersedia (misal lingkungan tes Node sandbox)
  const memQueue = new Map();
  const memCache = new Map();
  const memPeriods = new Map();
  const memPresets = new Map();
  const memRejected = new Map();

  function open() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_QUEUE)) {
            db.createObjectStore(STORE_QUEUE, { keyPath: 'mutId' });
          }
          if (!db.objectStoreNames.contains(STORE_CACHE)) {
            db.createObjectStore(STORE_CACHE, { keyPath: 'sheetName' });
          }
          if (!db.objectStoreNames.contains(STORE_PERIODS)) {
            db.createObjectStore(STORE_PERIODS, { keyPath: 'sheetName' });
          }
          if (!db.objectStoreNames.contains(STORE_PRESETS)) {
            db.createObjectStore(STORE_PRESETS, { keyPath: 'presetId' });
          }
          if (!db.objectStoreNames.contains(STORE_REJECTED)) {
            db.createObjectStore(STORE_REJECTED, { keyPath: 'mutId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reportLocalError('idb_ledger_open', req.error);
          resolve(null);
        };
      } catch (e) {
        dbPromise = null;
        reportLocalError('idb_ledger_open', e);
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function enqueueMutation(rec) {
    if (!rec || !rec.mutId) return false;
    memQueue.set(rec.mutId, rec);
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        tx.objectStore(STORE_QUEUE).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_enq', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_enq', e);
      return false;
    }
  }

  async function removeQueuedMutation(mutId) {
    if (!mutId) return false;
    memQueue.delete(mutId);
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        tx.objectStore(STORE_QUEUE).delete(String(mutId));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_rmq', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_rmq', e);
      return false;
    }
  }

  async function getPendingQueue(sheetName) {
    const s = sheetName ? String(sheetName) : '';
    try {
      const db = await open();
      let list;
      if (!db) {
        list = [...memQueue.values()];
      } else {
        list = await new Promise((resolve) => {
          const tx = db.transaction(STORE_QUEUE, 'readonly');
          const req = tx.objectStore(STORE_QUEUE).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => { reportLocalError('idb_ledger_getq', req.error); resolve([]); };
        });
      }
      const filtered = s ? list.filter(x => x && x.sheetName === s) : list;
      filtered.sort((a, b) => (Date.parse(b.effectiveAt || b.createdAt) || 0) - (Date.parse(a.effectiveAt || a.createdAt) || 0));
      return filtered;
    } catch (e) {
      reportLocalError('idb_ledger_getq', e);
      return [];
    }
  }

  async function getCache(sheetName) {
    if (!sheetName) return null;
    const key = String(sheetName);
    try {
      const db = await open();
      if (!db) return memCache.get(key) || null;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_CACHE, 'readonly');
        const req = tx.objectStore(STORE_CACHE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => { reportLocalError('idb_ledger_getcache', req.error); resolve(null); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_getcache', e);
      return null;
    }
  }

  async function putCache(sheetName, data) {
    if (!sheetName) return false;
    const rec = {
      sheetName: String(sheetName),
      periodId: String((data && data.periodId) || ''),
      mutVer: String((data && data.mutVer) || '0'),
      mutations: Array.isArray(data && data.mutations) ? data.mutations : [],
      cachedAt: new Date().toISOString()
    };
    memCache.set(rec.sheetName, rec);
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_CACHE, 'readwrite');
        tx.objectStore(STORE_CACHE).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_putcache', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_putcache', e);
      return false;
    }
  }

  async function getPeriods(sheetName) {
    if (!sheetName) return null;
    const key = String(sheetName);
    try {
      const db = await open();
      if (!db) return memPeriods.get(key) || null;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_PERIODS, 'readonly');
        const req = tx.objectStore(STORE_PERIODS).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => { reportLocalError('idb_ledger_getper', req.error); resolve(null); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_getper', e);
      return null;
    }
  }

  async function putPeriods(sheetName, data) {
    if (!sheetName) return false;
    const rec = {
      sheetName: String(sheetName),
      activePeriod: (data && data.activePeriod) || null,
      periods: Array.isArray(data && data.periods) ? data.periods : [],
      cachedAt: new Date().toISOString()
    };
    memPeriods.set(rec.sheetName, rec);
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_PERIODS, 'readwrite');
        tx.objectStore(STORE_PERIODS).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_putper', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_putper', e);
      return false;
    }
  }

  async function listPresets() {
    try {
      const db = await open();
      let list;
      if (!db) {
        list = [...memPresets.values()];
      } else {
        list = await new Promise((resolve) => {
          const tx = db.transaction(STORE_PRESETS, 'readonly');
          const req = tx.objectStore(STORE_PRESETS).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => { reportLocalError('idb_ledger_listpre', req.error); resolve([]); };
        });
      }
      list.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
      return list;
    } catch (e) {
      reportLocalError('idb_ledger_listpre', e);
      return [];
    }
  }

  async function savePreset(preset) {
    if (!preset || !preset.name) return false;
    const rec = {
      presetId: String(preset.presetId || ('pre_' + preset.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40))),
      name: String(preset.name).trim(),
      mapping: Object.assign({}, preset.mapping || {}),
      options: Object.assign({}, preset.options || {}),
      updatedAt: new Date().toISOString()
    };
    memPresets.set(rec.presetId, rec);
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_PRESETS, 'readwrite');
        tx.objectStore(STORE_PRESETS).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_savepre', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_savepre', e);
      return false;
    }
  }

  async function deletePreset(presetId) {
    if (!presetId) return false;
    memPresets.delete(String(presetId));
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_PRESETS, 'readwrite');
        tx.objectStore(STORE_PRESETS).delete(String(presetId));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_delpre', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_delpre', e);
      return false;
    }
  }

  async function addRejectedMutation(rec) {
    if (!rec || !rec.mutId) return false;
    memRejected.set(rec.mutId, rec);
    try {
      const db = await open();
      if (!db || !db.objectStoreNames.contains(STORE_REJECTED)) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_REJECTED, 'readwrite');
        tx.objectStore(STORE_REJECTED).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_addrej', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_addrej', e);
      return false;
    }
  }

  async function getRejectedMutations(sheetName) {
    const s = sheetName ? String(sheetName) : '';
    try {
      const db = await open();
      let list;
      if (!db || !db.objectStoreNames.contains(STORE_REJECTED)) {
        list = [...memRejected.values()];
      } else {
        list = await new Promise((resolve) => {
          const tx = db.transaction(STORE_REJECTED, 'readonly');
          const req = tx.objectStore(STORE_REJECTED).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => { reportLocalError('idb_ledger_getrej', req.error); resolve([]); };
        });
      }
      const filtered = s ? list.filter(x => x && x.sheetName === s) : list;
      filtered.sort((a, b) => (Date.parse(b.rejectedAt || b.createdAt) || 0) - (Date.parse(a.rejectedAt || a.createdAt) || 0));
      return filtered;
    } catch (e) {
      reportLocalError('idb_ledger_getrej', e);
      return [];
    }
  }

  async function dismissRejectedMutation(mutId) {
    if (!mutId) return false;
    memRejected.delete(String(mutId));
    try {
      const db = await open();
      if (!db || !db.objectStoreNames.contains(STORE_REJECTED)) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_REJECTED, 'readwrite');
        tx.objectStore(STORE_REJECTED).delete(String(mutId));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_delrej', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_ledger_delrej', e);
      return false;
    }
  }

  async function clearSessionCaches() {
    memCache.clear();
    memPeriods.clear();
    try {
      const db = await open();
      if (!db) return true;
      await Promise.all([STORE_CACHE, STORE_PERIODS].map(storeName => new Promise((resolve) => {
        if (!db.objectStoreNames.contains(storeName)) { resolve(true); return; }
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_ledger_clear:' + storeName, tx.error); resolve(false); };
      })));
      return true;
    } catch (e) {
      reportLocalError('idb_ledger_clearcaches', e);
      return false;
    }
  }

  return {
    enqueueMutation,
    removeQueuedMutation,
    getPendingQueue,
    addRejectedMutation,
    getRejectedMutations,
    dismissRejectedMutation,
    clearSessionCaches,
    getCache,
    putCache,
    getPeriods,
    putPeriods,
    listPresets,
    savePreset,
    deletePreset
  };
})();

// ====== ANTREAN & ANOTASI SESI BERSAMA (IndexedDB rdi_sto_shared v1 + migrasi localStorage) ======
const StoSharedDB = (function () {
  const DB_NAME = 'rdi_sto_shared';
  const STORE = 'sharedKv';
  let dbPromise = null;
  let preloadPromise = null;
  const memMap = new Map();
  const dirtyKeys = new Set();

  function open() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reportLocalError('idb_shared_open', req.error);
          resolve(null);
        };
      } catch (e) {
        dbPromise = null;
        reportLocalError('idb_shared_open', e);
        resolve(null);
      }
    });
    return dbPromise;
  }

  function _readLegacyLs(key) {
    if (typeof lsGet !== 'function') return null;
    const raw = lsGet(key, null);
    if (raw === null || raw === '') return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      reportLocalError('idb_shared_legacy_parse:' + key, e);
      return null;
    }
  }

  function _clearLegacyLs(key) {
    try {
      if (typeof lsGet === 'function' && lsGet(key, null) !== null && typeof lsRemove === 'function') {
        lsRemove(key);
      }
    } catch (e) {
      reportLocalError('idb_shared_clear_ls:' + key, e);
    }
  }

  async function _writeIdb(rec) {
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_shared_put', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_shared_put', e);
      return false;
    }
  }

  async function _deleteIdb(key) {
    try {
      const db = await open();
      if (!db) return true;
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(String(key));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => { reportLocalError('idb_shared_del', tx.error); resolve(false); };
      });
    } catch (e) {
      reportLocalError('idb_shared_del', e);
      return false;
    }
  }

  function setJson(key, val) {
    if (!key) return Promise.resolve(false);
    const k = String(key);
    dirtyKeys.add(k);
    const rec = { key: k, val, updatedAt: Date.now() };
    memMap.set(k, rec);
    _clearLegacyLs(k);
    return _writeIdb(rec);
  }

  function remove(key) {
    if (!key) return Promise.resolve(false);
    const k = String(key);
    dirtyKeys.add(k);
    memMap.delete(k);
    _clearLegacyLs(k);
    return _deleteIdb(k);
  }

  function getJson(key, fallback) {
    if (!key) return fallback;
    const k = String(key);
    if (memMap.has(k)) {
      const rec = memMap.get(k);
      return (rec && rec.val !== undefined) ? rec.val : fallback;
    }
    if (!dirtyKeys.has(k)) {
      const legacy = _readLegacyLs(k);
      if (legacy !== null) {
        setJson(k, legacy);
        return legacy;
      }
    }
    return fallback;
  }

  async function preload() {
    if (preloadPromise) return preloadPromise;
    preloadPromise = (async () => {
      try {
        const db = await open();
        if (db) {
          const all = await new Promise((resolve) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => { reportLocalError('idb_shared_preload', req.error); resolve([]); };
          });
          (all || []).forEach(rec => {
            if (rec && rec.key && !dirtyKeys.has(rec.key) && !memMap.has(rec.key)) {
              memMap.set(rec.key, rec);
            }
          });
        }
        // Migrasi otomatis antrean/anotasi legacy dari localStorage agar bebas batas kuota 5 MB
        if (typeof localStorage !== 'undefined' && typeof localStorage.length === 'number') {
          const lsKeys = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && (k.indexOf('sto_shq_') === 0 || k.indexOf('sto_shann_') === 0)) lsKeys.push(k);
          }
          for (let i = 0; i < lsKeys.length; i++) {
            const k = lsKeys[i];
            if (!dirtyKeys.has(k) && !memMap.has(k)) {
              const legacy = _readLegacyLs(k);
              if (legacy !== null) await setJson(k, legacy);
              else _clearLegacyLs(k);
            }
          }
        }
        return true;
      } catch (e) {
        reportLocalError('idb_shared_preload', e);
        return false;
      } finally {
        preloadPromise = null;
      }
    })();
    return preloadPromise;
  }

  function getPendingCountForUser(username) {
    const suffix = '_' + String(username || '').trim().toLowerCase();
    let total = 0;
    memMap.forEach((rec, k) => {
      if (k.indexOf('sto_shq_') === 0 && (!username || k.toLowerCase().endsWith(suffix))) {
        if (rec && Array.isArray(rec.val)) total += rec.val.length;
      }
    });
    return total;
  }

  return { preload, getJson, setJson, remove, getPendingCountForUser };
})();

// ====== SERIALISASI BARIS SESI (__v:2 COMPACT PROTOCOL) ======
function unpackSessionRowsClient(raw) {
  if (!raw) return null;
  try {
    const parsed = (typeof raw === 'string') ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) return parsed;
    if (parsed && parsed.__v === 2 && Array.isArray(parsed.cols) && Array.isArray(parsed.rows)) {
      const cols = parsed.cols, rawRows = parsed.rows;
      const out = new Array(rawRows.length);
      for (let i = 0; i < rawRows.length; i++) {
        const tuple = rawRows[i], obj = {};
        if (Array.isArray(tuple)) {
          for (let j = 0; j < cols.length; j++) {
            const val = tuple[j];
            if (val !== null && val !== undefined) obj[cols[j]] = val;
          }
        }
        out[i] = obj;
      }
      return out;
    }
  } catch (e) {
    reportLocalError('unpack_session_rows', e);
  }
  return null;
}

function compactRowObject(row) {
  const out = {};
  const keys = Object.keys(row || {});
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === 'Stok Inventory' && row.stokSistem !== undefined) continue;
    const v = row[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'needRecount' && v === false) continue;
    if (k === 'status' && v === 'pending' && !(typeof hasStokValue === 'function' ? hasStokValue(row.stokFisik) : (row.stokFisik !== '' && row.stokFisik !== undefined && row.stokFisik !== null))) continue;
    out[k] = v;
  }
  if (out.stokSistem === undefined) {
    out.stokSistem = Number(row && (row.stokSistem !== undefined ? row.stokSistem : row['Stok Inventory'])) || 0;
  }
  return out;
}

function encodeSessionDataJson(enrichedRows, allowV2) {
  const cleanRows = enrichedRows.map(compactRowObject);
  if (allowV2 && cleanRows.length > 350) {
    const colFreq = new Map();
    for (let i = 0; i < cleanRows.length; i++) {
      const keys = Object.keys(cleanRows[i]);
      for (let j = 0; j < keys.length; j++) colFreq.set(keys[j], (colFreq.get(keys[j]) || 0) + 1);
    }
    const cols = [...colFreq.keys()].sort((a, b) => (colFreq.get(b) - colFreq.get(a)) || (a < b ? -1 : (a > b ? 1 : 0)));
    const tuples = new Array(cleanRows.length);
    for (let i = 0; i < cleanRows.length; i++) {
      const r = cleanRows[i];
      const t = new Array(cols.length);
      let lastNonNull = -1;
      for (let j = 0; j < cols.length; j++) {
        const v = r[cols[j]];
        const norm = (v === undefined) ? null : v;
        t[j] = norm;
        if (norm !== null) lastNonNull = j;
      }
      t.length = lastNonNull + 1;
      tuples[i] = t;
    }
    return JSON.stringify({ __v: 2, cols, rows: tuples });
  }
  return JSON.stringify(cleanRows);
}

// ====== DATE & NUMBER FORMATTERS ======
function parseSafeDate(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number') {
    if (!isFinite(v)) return null;
    if (v > 20000 && v < 80000) {
      const dSer = new Date(Math.round((v - 25569) * 86400000));
      return isNaN(dSer.getTime()) ? null : dSer;
    }
    if (v > 1e9 && v < 1e10) {
      const dSec = new Date(v * 1000);
      return isNaN(dSec.getTime()) ? null : dSec;
    }
    const dNum = new Date(v);
    return isNaN(dNum.getTime()) ? null : dNum;
  }
  const s = String(v).trim();
  if (!s || s === '-' || s === 'Tanggal tidak tersedia' || s === 'Waktu belum tercatat' || s === 'Invalid Date') return null;
  if (/^\d+(\.\d+)?$/.test(s)) return parseSafeDate(Number(s));

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const dOnly = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(dOnly.getTime()) ? null : dOnly;
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?$/);
  if (m) {
    const dLocal = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
    return isNaN(dLocal.getTime()) ? null : dLocal;
  }
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[,\sT]+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?(?:\s*(AM|PM))?)?$/i);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
    let day = a, mon = b;
    if (b > 12 && a <= 12) { mon = a; day = b; }
    let hh = Number(m[4] || 0), mm = Number(m[5] || 0), ss = Number(m[6] || 0);
    const ampm = (m[7] || '').toUpperCase();
    if (ampm === 'PM' && hh < 12) hh += 12;
    if (ampm === 'AM' && hh === 12) hh = 0;
    const dId = new Date(y, mon - 1, day, hh, mm, ss);
    return isNaN(dId.getTime()) ? null : dId;
  }

  let d = new Date(s);
  if (isNaN(d.getTime())) {
    const normalizedTime = s.replace(/\b(\d{1,2})\.(\d{2})(?:\.(\d{2}))?\b/, (_, h, mi, se) => h + ':' + mi + (se !== undefined ? ':' + se : ''));
    if (normalizedTime !== s) d = new Date(normalizedTime);
  }
  return isNaN(d.getTime()) ? null : d;
}

function resolveSessionTs(s) {
  if (!s || typeof s !== 'object') return '';
  const dc = (s.docConfig && typeof s.docConfig === 'object') ? s.docConfig : {};
  const cands = [s.updatedAt, s.finishedAt, dc.finishedAt, dc.cutOffAt, s.startedAt, s.date, s.savedAt];
  for (let i = 0; i < cands.length; i++) {
    const d = parseSafeDate(cands[i]);
    if (d) return d.toISOString();
  }
  if (Array.isArray(s.rows)) {
    for (let i = 0; i < s.rows.length; i++) {
      const r = s.rows[i];
      const d = parseSafeDate(r && (r.countedAt || r.recountedAt));
      if (d) return d.toISOString();
    }
  }
  return '';
}

function fmtTs(v) { const d = parseSafeDate(v); return d ? d.toLocaleString('id-ID') : 'Waktu belum tercatat'; }
function shAgo(ts) {
  const d = parseSafeDate(ts);
  if (!d) return '-';
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  if (isNaN(m)) return '-';
  if (m < 1) return 'baru saja';
  if (m < 60) return m + ' menit lalu';
  if (m < 1440) return Math.round(m / 60) + ' jam lalu';
  return Math.round(m / 1440) + ' hari lalu';
}
function shIsStale(ts) { const d = parseSafeDate(ts); return !!d && (Date.now() - d.getTime()) > 12 * 3600 * 1000; }

function formatDateOnly(val) {
  if (val === null || val === undefined || val === '' || val === '-') return '-';
  const s = typeof val === 'string' ? val.trim() : '';
  if (s && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, dd] = s.slice(0, 10).split('-');
    return `${dd}/${m}/${y}`;
  }
  const d = parseSafeDate(val);
  if (!d) return '-';
  return d.toLocaleDateString('id-ID');
}

function calcStockAgeDays(dateVal, refIso) {
  if (dateVal === null || dateVal === undefined || dateVal === '' || dateVal === '-') return null;
  const d = parseSafeDate(dateVal);
  if (!d) return null;
  const arrUtc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const refParsed = refIso ? parseSafeDate(refIso) : null;
  const refValid = refParsed || new Date();
  const refUtc = Date.UTC(refValid.getFullYear(), refValid.getMonth(), refValid.getDate());
  const days = Math.floor((refUtc - arrUtc) / 86400000);
  return days >= 0 ? days : null;
}

function formatSamplingScope(cfg) {
  if (!cfg || typeof cfg !== 'object') return '';
  const st = String(cfg.samplingType || '').trim();
  const zf = String(cfg.zoneFilter || '').trim();
  let label = '';
  if (zf || st.startsWith('zone:')) label = 'Area: ' + (zf || st.slice(5));
  else if (st.startsWith('random_')) label = 'Sample ' + (cfg.samplingPercent || st.slice(7)) + '%';
  else if (st === 'shared') label = 'Sesi Bersama';
  else if (st === 'full') label = 'Full Count';
  if (label && cfg.includeZeroStock === false) label += ' · Tanpa stok 0';
  if (label && cfg.requireTag) label += ' · Wajib Tag STO';
  return label;
}

function formatDurationId(startIso, endIso) {
  if (!startIso || !endIso) return '';
  const sd = parseSafeDate(startIso);
  const ed = parseSafeDate(endIso);
  if (!sd || !ed) return '';
  const s = sd.getTime(), e = ed.getTime();
  if (!isFinite(s) || !isFinite(e) || e < s) return '';
  const mins = Math.round((e - s) / 60000);
  if (mins < 1) return '<1 mnt';
  if (mins < 60) return `${mins} mnt`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} jam ${m} mnt` : `${h} jam`;
}

function formatPaceDurationId(ms) {
  if (ms === null || ms === undefined || !isFinite(ms) || ms <= 0) return '–';
  const sec = Math.round(ms / 1000);
  if (sec < 1) return '<1 dtk';
  if (sec < 60) return `${sec} dtk`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s > 0 ? `${m} mnt ${s} dtk` : `${m} mnt`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return m > 0 ? `${h} jam ${m} mnt` : `${h} jam`;
}

function calcActiveDurationMs(tsList, opts) {
  const o = opts || {};
  const maxGapMs = Number(o.maxGapMs) > 0 ? Number(o.maxGapMs) : (4 * 3600 * 1000);
  const nums = [];
  (Array.isArray(tsList) ? tsList : []).forEach(v => {
    if (v === null || v === undefined || v === '') return;
    let ms = NaN;
    if (typeof v === 'number') ms = v;
    else {
      const d = parseSafeDate(v);
      if (d) ms = d.getTime();
    }
    if (isFinite(ms) && ms > 0) nums.push(ms);
  });
  nums.sort((a, b) => a - b);

  const cutOffD = o.cutOffAt ? parseSafeDate(o.cutOffAt) : null;
  const cutOffMs = (cutOffD && isFinite(cutOffD.getTime())) ? cutOffD.getTime() : null;
  const fallbackD = o.fallbackEndAt ? parseSafeDate(o.fallbackEndAt) : null;
  const fallbackEndMs = (fallbackD && isFinite(fallbackD.getTime())) ? fallbackD.getTime() : null;

  if (nums.length >= 1) {
    let activeMs = 0;
    let firstMs = nums[0];
    if (cutOffMs !== null && cutOffMs < nums[0] && (nums[0] - cutOffMs) <= maxGapMs) {
      activeMs += (nums[0] - cutOffMs);
      firstMs = cutOffMs;
    }
    for (let i = 1; i < nums.length; i++) {
      const dt = nums[i] - nums[i - 1];
      if (dt > 0 && dt <= maxGapMs) activeMs += dt;
    }
    return { activeMs, firstMs, lastMs: nums[nums.length - 1], sampleCount: nums.length };
  }

  if (cutOffMs !== null && fallbackEndMs !== null && fallbackEndMs > cutOffMs && (fallbackEndMs - cutOffMs) <= 12 * 3600 * 1000) {
    return { activeMs: fallbackEndMs - cutOffMs, firstMs: cutOffMs, lastMs: fallbackEndMs, sampleCount: 0 };
  }
  return { activeMs: 0, firstMs: null, lastMs: null, sampleCount: 0 };
}

function calcCountingPaceMetrics(sessionBuckets) {
  const buckets = Array.isArray(sessionBuckets) ? sessionBuckets : [];
  let totalActiveMs = 0;
  let measuredItems = 0;
  let measuredLocs = 0;
  let totalItems = 0;
  let totalLocs = 0;
  let firstMs = null;
  let lastMs = null;

  buckets.forEach(b => {
    if (!b) return;
    const itemCount = Math.max(0, Number(b.itemCount) || 0);
    const locCount = Math.max(0, Number(b.locCount) || 0);
    totalItems += itemCount;
    totalLocs += locCount;
    const dur = calcActiveDurationMs(b.tsList, {
      cutOffAt: b.cutOffAt || '',
      fallbackEndAt: b.fallbackEndAt || ''
    });
    if (dur.activeMs > 0) {
      totalActiveMs += dur.activeMs;
      measuredItems += itemCount;
      measuredLocs += locCount;
      if (dur.firstMs !== null && (firstMs === null || dur.firstMs < firstMs)) firstMs = dur.firstMs;
      if (dur.lastMs !== null && (lastMs === null || dur.lastMs > lastMs)) lastMs = dur.lastMs;
    }
  });

  const avgMsPerItem = (totalActiveMs > 0 && measuredItems > 0) ? Math.round(totalActiveMs / measuredItems) : null;
  const avgMsPerLoc = (totalActiveMs > 0 && measuredLocs > 0) ? Math.round(totalActiveMs / measuredLocs) : null;
  return {
    activeMs: totalActiveMs,
    activeLabel: formatPaceDurationId(totalActiveMs),
    avgMsPerItem,
    avgMsPerLoc,
    avgPerItemLabel: avgMsPerItem !== null ? formatPaceDurationId(avgMsPerItem) : '–',
    avgPerLocLabel: avgMsPerLoc !== null ? formatPaceDurationId(avgMsPerLoc) : '–',
    measuredItems,
    measuredLocs,
    totalItems,
    totalLocs,
    firstAt: firstMs !== null ? new Date(firstMs).toISOString() : '',
    lastAt: lastMs !== null ? new Date(lastMs).toISOString() : '',
    hasMeasure: totalActiveMs > 0
  };
}

function fmtShortTime(ts) {
  if (!ts) return '';
  const d = parseSafeDate(ts);
  if (!d) return '';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function fmtNumId(v) {
  if (v === '' || v === null || v === undefined || isNaN(Number(v))) return '–';
  const n = Number(v);
  return Number.isInteger(n) ? n.toLocaleString('id-ID') : n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}
