// ====== CLOUD API GATEWAY, AUTH EXPIRY & MASTER PAGINATION ======
const CLOUD_TIMEOUT_MS = 15000;
let _cloudInFlight = false;
const _cloudPendingMap = new Map(); // sessionId -> { payload, resolvers: [] }

let _cloudState = 'unknown'; // 'unknown' | 'ok' | 'fail'
let _cloudStateAt = 0;
function setCloudState(st) {
  const changed = st !== _cloudState;
  _cloudState = st;
  _cloudStateAt = Date.now();
  if (changed && typeof refreshHomeSummary === 'function') {
    try { refreshHomeSummary({ statusOnly: true }); } catch (e) { reportLocalError('cloud_state_refresh', e); }
  }
}

function fetchJsonTimeout(url, body, ms) {
  if (typeof isValidGasUrl === 'function' && !isValidGasUrl(url)) {
    setCloudState('fail');
    return Promise.reject(new Error('URL cloud tidak diizinkan'));
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms || CLOUD_TIMEOUT_MS);
  return fetch(url, { method: 'POST', body, signal: ctrl.signal })
    .then(async (r) => {
      const ct = (r && r.headers && typeof r.headers.get === 'function') ? String(r.headers.get('content-type') || '') : '';
      if (r && r.ok === false) {
        const err = new Error('HTTP ' + r.status);
        err.isServerError = true;
        err.httpStatus = r.status;
        throw err;
      }
      if (ct && /text\/html/i.test(ct)) {
        const err = new Error('Respons server berupa HTML (periksa deployment Apps Script / izin akses)');
        err.isServerError = true;
        throw err;
      }
      return r.json();
    })
    .then(d => { setCloudState('ok'); return d; }, e => { setCloudState('fail'); throw e; })
    .finally(() => clearTimeout(t));
}

async function callApi(action, params, opts) {
  opts = opts || {};
  const url = appState.config.cloudSyncUrl;
  if (!url || (typeof isValidGasUrl === 'function' && !isValidGasUrl(url))) {
    return { ok: false, error: !url ? 'URL cloud belum diatur' : 'URL cloud tidak valid (wajib HTTPS script.google.com/macros/...)' };
  }
  try {
    const body = JSON.stringify(Object.assign({}, params || {}, { action: action, token: appState.auth.token }));
    const data = await fetchJsonTimeout(url, body, opts.timeout);
    if (isAuthExpired(data)) { handleAuthExpired(); return { ok: false, authExpired: true, error: data.error }; }
    if (data && data.code === 'BUSY') return Object.assign({}, data, { ok: false, busy: true, error: 'Server sedang sibuk, coba lagi sebentar' });
    return data || { ok: false, error: 'Respons server kosong' };
  } catch (e) {
    reportLocalError('api:' + action, e);
    if (e && e.isServerError) {
      return { ok: false, offline: false, serverError: true, httpStatus: e.httpStatus || 0, error: e.message || 'Server mengembalikan respons tidak valid' };
    }
    return { ok: false, offline: true, error: (e && e.name === 'AbortError') ? 'Server tidak merespons (timeout)' : 'Tidak bisa terhubung ke server' };
  }
}

let _authExpired = false;
function isAuthExpired(data) {
  const msg = (data && !data.ok && typeof data.error === 'string') ? data.error.toLowerCase() : '';
  return msg.includes('sesi habis') || msg.includes('belum login');
}

function handleAuthExpired() {
  if (_authExpired) return;
  _authExpired = true;
  lsRemove('sto_auth_token');
  appState.auth.token = '';
  const ov = document.getElementById('login-overlay');
  if (ov) {
    ov.style.display = 'flex';
    ov.classList.add('is-open');
    ov.setAttribute('aria-hidden', 'false');
    if (typeof focusModalOnOpen === 'function') {
      focusModalOnOpen('login-overlay', '#login-username');
    }
  }
  showToast('Sesi login habis. Silakan login ulang — progres Anda aman di HP.', 'error');
}

function sendSessionQueued(payload) {
  const sidKey = String((payload && payload.sessionId) || '__default__');
  return new Promise(resolve => {
    if (_cloudInFlight) {
      const existing = _cloudPendingMap.get(sidKey);
      if (existing && existing.payload.status !== 'draft' && payload.status === 'draft') {
        existing.resolvers.push(resolve);
      } else {
        const prevResolvers = existing ? existing.resolvers : [];
        _cloudPendingMap.set(sidKey, { payload, resolvers: [...prevResolvers, resolve] });
      }
      return;
    }
    _runCloudSend(payload, [resolve]);
  });
}

function _runCloudSend(payload, resolvers) {
  _cloudInFlight = true;
  const url = appState.config.cloudSyncUrl;
  const urlOk = !!url && (typeof isValidGasUrl !== 'function' || isValidGasUrl(url));
  payload.token = appState.auth.token || '';
  const bodyStr = (payload.token && urlOk) ? JSON.stringify(payload) : '';
  const sendTimeoutMs = (payload.status === 'final' || bodyStr.length > 150000) ? 90000 : CLOUD_TIMEOUT_MS;
  const kirim = !urlOk
    ? Promise.resolve({ ok: false, error: 'URL cloud tidak valid (wajib HTTPS script.google.com/macros/...)' })
    : (payload.token
      ? fetchJsonTimeout(url, bodyStr, sendTimeoutMs)
      : Promise.resolve({ ok: false, authExpired: true, error: 'Sesi habis atau belum login' }));
  kirim
    .then(data => {
      const sentRev = typeof _payloadRev !== 'undefined' ? _payloadRev.get(payload) : undefined;
      resolvers.forEach(f => f(data && typeof data === 'object' ? { ...data, sentRev } : data));
    })
    .catch((err) => {
      reportLocalError('cloud_send', err);
      const offlineFlag = !(err && err.isServerError);
      resolvers.forEach(f => f({ ok: false, offline: offlineFlag, error: err && err.message ? err.message : undefined }));
    })
    .finally(() => {
      _cloudInFlight = false;
      const next = _cloudPendingMap.entries().next();
      if (!next.done) {
        const [nextKey, p] = next.value;
        _cloudPendingMap.delete(nextKey);
        _runCloudSend(p.payload, p.resolvers);
      }
    });
}

// Ambil master barang dgn cache signature (IndexedDB StoMasterCache) + paginasi getMaster (limit 800)
async function fetchAllMasterRows(sheetName, opts = {}) {
  if (!sheetName) return { ok: false, error: 'Sheet gudang belum ditentukan' };
  const pageSize = Math.max(100, Math.min(2000, Number(opts.limit) || 800));
  const force = !!opts.force;
  let metaSig = '';
  let metaTotal = null;

  if (!force) {
    const meta = await callApi('getMasterMeta', { sheetName }, { timeout: 20000 });
    if (meta.authExpired) return meta;
    if (meta.ok) {
      metaSig = String(meta.signature || '');
      metaTotal = Number(meta.total);
      if (metaTotal === 0) {
        if (metaSig && typeof StoMasterCache !== 'undefined') await StoMasterCache.put(sheetName, metaSig, []);
        return { ok: true, rows: [], total: 0, signature: metaSig, fromCache: false };
      }
      if (metaSig && typeof StoMasterCache !== 'undefined') {
        const cached = await StoMasterCache.get(sheetName);
        if (cached && cached.signature === metaSig && Array.isArray(cached.rows)) {
          return { ok: true, rows: cached.rows, total: cached.rows.length, signature: metaSig, fromCache: true };
        }
      }
    } else if (/unknown action/i.test(String(meta.error || ''))) {
      const legacy = await callApi('getMaster', { sheetName }, { timeout: 45000 });
      if (!legacy.ok) return legacy;
      const lrows = Array.isArray(legacy.rows) ? legacy.rows : [];
      return { ok: true, rows: lrows, total: lrows.length, signature: '', fromCache: false };
    } else if (meta.offline || meta.busy) {
      return meta;
    }
  }

  const allRows = [];
  let offset = 0;
  let total = metaTotal;
  while (true) {
    const res = await callApi('getMaster', { sheetName, offset, limit: pageSize }, { timeout: 45000 });
    if (!res.ok) return res;
    const chunk = Array.isArray(res.rows) ? res.rows : [];
    if (res.total !== undefined && res.total !== null) total = Number(res.total);
    for (let i = 0; i < chunk.length; i++) allRows.push(chunk[i]);
    if (typeof opts.onProgress === 'function') {
      try { opts.onProgress(allRows.length, total || allRows.length); } catch (e) { reportLocalError('fetch_master_progress', e); }
    }
    if (!res.hasMore || chunk.length === 0) break;
    offset = (res.nextOffset !== undefined && res.nextOffset !== null) ? Number(res.nextOffset) : (offset + chunk.length);
    if (offset > 200000) break;
  }

  if (metaSig && typeof StoMasterCache !== 'undefined') {
    await StoMasterCache.put(sheetName, metaSig, allRows);
  }
  return { ok: true, rows: allRows, total: allRows.length, signature: metaSig, fromCache: false };
}

// ====== LEDGER MUTASI HARIAN & PERIODE API ======
function _mergeLocalMutations(serverList, pendingList) {
  const byId = new Map();
  (Array.isArray(serverList) ? serverList : []).forEach(m => {
    if (m && m.mutId) byId.set(m.mutId, m);
  });
  (Array.isArray(pendingList) ? pendingList : []).forEach(m => {
    if (m && m.mutId && !byId.has(m.mutId)) {
      byId.set(m.mutId, Object.assign({}, m, { _pendingSync: true }));
    }
  });
  const out = [...byId.values()];
  out.sort((a, b) => (Date.parse(b.effectiveAt || b.createdAt) || 0) - (Date.parse(a.effectiveAt || a.createdAt) || 0));
  return out;
}

async function fetchWarehousePeriods(sheetName) {
  if (!sheetName) return { ok: false, error: 'Gudang belum dipilih', periods: [], activePeriod: null };
  const res = await callApi('listPeriods', { sheetName }, { timeout: 15000 });
  if (res.ok && typeof StoLedgerDB !== 'undefined') {
    await StoLedgerDB.putPeriods(sheetName, { activePeriod: res.activePeriod || null, periods: res.periods || [] });
    return res;
  }
  if (typeof StoLedgerDB !== 'undefined') {
    const cached = await StoLedgerDB.getPeriods(sheetName);
    if (cached) {
      return { ok: true, offline: true, activePeriod: cached.activePeriod || null, periods: cached.periods || [] };
    }
  }
  return res;
}

async function flushPendingMutations(sheetName) {
  if (typeof StoLedgerDB === 'undefined') return { ok: true, synced: 0, failed: 0, rejectedCount: 0, pendingLeft: 0 };
  const allPending = await StoLedgerDB.getPendingQueue(sheetName || '');
  if (!allPending.length) return { ok: true, synced: 0, failed: 0, rejectedCount: 0, pendingLeft: 0 };
  if (!appState.config.cloudSyncUrl || !appState.auth.token) {
    return { ok: false, offline: true, synced: 0, failed: 0, rejectedCount: 0, pendingLeft: allPending.length };
  }

  const myLow = String((appState.auth && appState.auth.username) || '').toLowerCase();
  const isAdmin = !!(appState.auth && appState.auth.role === 'admin');
  const pending = allPending.filter(m => {
    if (!m) return false;
    const owner = String(m.createdBy || '').toLowerCase();
    return !myLow || !owner || owner === myLow || isAdmin;
  });
  if (!pending.length) {
    return { ok: true, synced: 0, failed: 0, rejectedCount: 0, pendingLeft: allPending.length };
  }

  const bySheet = new Map();
  pending.forEach(m => {
    const s = String(m.sheetName || '');
    if (!s) return;
    if (!bySheet.has(s)) bySheet.set(s, []);
    bySheet.get(s).push(m);
  });

  let synced = 0;
  let failed = 0;
  let rejectedCount = 0;
  let offline = false;
  let authExpired = false;
  const rejectReasonsOut = {};

  for (const [sName, items] of bySheet.entries()) {
    for (let i = 0; i < items.length; i += 50) {
      const chunk = items.slice(i, i + 50);
      const res = await callApi('pushMutations', { sheetName: sName, entries: chunk }, { timeout: 25000 });
      if (res.authExpired) { authExpired = true; break; }
      if (!res.ok) {
        if (res.offline || res.busy) offline = true;
        else failed += chunk.length;
        continue;
      }
      const acc = new Set(Array.isArray(res.accepted) ? res.accepted : []);
      const rejSet = new Set(Array.isArray(res.rejected) ? res.rejected : []);
      const reasonsMap = (res.rejectReasons && typeof res.rejectReasons === 'object') ? res.rejectReasons : {};
      for (let j = 0; j < chunk.length; j++) {
        const m = chunk[j];
        if (acc.has(m.mutId)) {
          await StoLedgerDB.removeQueuedMutation(m.mutId);
          synced++;
        } else if (rejSet.has(m.mutId)) {
          const rsn = String(reasonsMap[m.mutId] || 'Ditolak oleh server');
          rejectReasonsOut[m.mutId] = rsn;
          await StoLedgerDB.addRejectedMutation(Object.assign({}, m, {
            rejectedReason: rsn,
            rejectedAt: new Date().toISOString()
          }));
          await StoLedgerDB.removeQueuedMutation(m.mutId);
          failed++;
          rejectedCount++;
        }
      }
      if (Array.isArray(res.mutations) && res.mutations.length) {
        const cached = await StoLedgerDB.getCache(sName);
        const prev = (cached && Array.isArray(cached.mutations)) ? cached.mutations : [];
        const merged = _mergeLocalMutations(res.mutations.concat(prev), []);
        await StoLedgerDB.putCache(sName, {
          periodId: res.periodId || (cached && cached.periodId) || '',
          mutVer: res.mutVer || (cached && cached.mutVer) || '0',
          mutations: merged
        });
      }
    }
    if (authExpired) break;
  }

  const leftList = await StoLedgerDB.getPendingQueue(sheetName || '');
  return { ok: !offline && !authExpired, offline, authExpired, synced, failed, rejectedCount, rejectReasons: rejectReasonsOut, pendingLeft: leftList.length };
}

async function fetchWarehouseMutations(sheetName, opts = {}) {
  if (!sheetName) return { ok: false, error: 'Gudang belum dipilih', mutations: [], activePeriod: null, pendingCount: 0 };
  const activeOnly = opts.activeOnly !== false;
  let flushInfo = null;
  if (!opts.skipFlush && navigator.onLine !== false) {
    flushInfo = await flushPendingMutations(sheetName);
  }
  const pending = typeof StoLedgerDB !== 'undefined' ? await StoLedgerDB.getPendingQueue(sheetName) : [];
  const res = await callApi('listMutations', {
    sheetName,
    activeOnly,
    periodId: opts.periodId || '',
    includeArchive: !!opts.includeArchive,
    status: opts.status || 'ALL',
    limit: opts.limit || 2000
  }, { timeout: 25000 });

  if (res.ok && typeof StoLedgerDB !== 'undefined') {
    const serverMuts = Array.isArray(res.mutations) ? res.mutations : [];
    if (!opts.includeArchive && !opts.periodId) {
      await StoLedgerDB.putCache(sheetName, {
        periodId: res.activePeriod ? res.activePeriod.periodId : '',
        mutVer: res.mutVer || '0',
        mutations: serverMuts
      });
      if (res.activePeriod) {
        const perCached = await StoLedgerDB.getPeriods(sheetName);
        await StoLedgerDB.putPeriods(sheetName, {
          activePeriod: res.activePeriod,
          periods: (perCached && perCached.periods) || [res.activePeriod]
        });
      }
    }
    const merged = _mergeLocalMutations(serverMuts, pending);
    return {
      ok: true,
      mutations: merged,
      activePeriod: res.activePeriod || null,
      mutVer: res.mutVer || '0',
      pendingCount: pending.length,
      truncated: !!res.truncated,
      totalAvailable: res.totalAvailable !== undefined ? res.totalAvailable : merged.length,
      flushInfo,
      fromCache: false
    };
  }

  if (typeof StoLedgerDB !== 'undefined') {
    const cached = await StoLedgerDB.getCache(sheetName);
    const perCached = await StoLedgerDB.getPeriods(sheetName);
    const merged = _mergeLocalMutations(cached ? cached.mutations : [], pending);
    return {
      ok: true,
      offline: true,
      mutations: merged,
      activePeriod: (perCached && perCached.activePeriod) || (cached && cached.periodId ? { periodId: cached.periodId, sheetName, status: 'OPEN' } : null),
      mutVer: (cached && cached.mutVer) || '0',
      pendingCount: pending.length,
      fromCache: true
    };
  }
  return res;
}

async function voidWarehouseMutation(mutId, reason, sheetName) {
  if (!mutId) return { ok: false, error: 'ID mutasi wajib diisi' };
  if (typeof StoLedgerDB !== 'undefined') {
    const pending = await StoLedgerDB.getPendingQueue(sheetName || '');
    const hitPending = pending.find(m => m && m.mutId === mutId);
    if (hitPending) {
      const me = String((appState.auth && appState.auth.username) || '').toLowerCase();
      const creator = String(hitPending.createdBy || '').toLowerCase();
      if (appState.auth.role !== 'admin' && creator && me && creator !== me) {
        return { ok: false, error: 'Hanya pembuat mutasi atau Admin yang dapat membatalkan.' };
      }
      await StoLedgerDB.removeQueuedMutation(mutId);
      return { ok: true, localVoided: true, mutId };
    }
  }
  const res = await callApi('voidMutation', { mutId, voidReason: reason || 'Dibatalkan operator' }, { timeout: 20000 });
  if (res.ok && sheetName && typeof StoLedgerDB !== 'undefined') {
    const cached = await StoLedgerDB.getCache(sheetName);
    if (cached && Array.isArray(cached.mutations)) {
      const updated = cached.mutations.map(m => (m && m.mutId === mutId)
        ? Object.assign({}, m, { status: 'VOID', voidedAt: res.voidedAt, voidedBy: res.voidedBy, voidReason: res.voidReason })
        : m);
      await StoLedgerDB.putCache(sheetName, {
        periodId: cached.periodId,
        mutVer: res.mutVer || cached.mutVer,
        mutations: updated
      });
    }
  }
  return res;
}

async function closeWarehousePeriod(sheetName, reason) {
  if (!sheetName) return { ok: false, error: 'Gudang belum dipilih' };
  const flushRes = await flushPendingMutations(sheetName);
  if (flushRes.pendingLeft > 0) {
    return {
      ok: false,
      error: `Masih ada ${flushRes.pendingLeft} mutasi offline yang belum tersinkron. Sinkronkan dulu sebelum tutup periode.`
    };
  }
  const res = await callApi('closePeriod', { sheetName, reason: reason || 'TUTUP_PERIODE' }, { timeout: 30000 });
  if (res.ok && typeof StoLedgerDB !== 'undefined') {
    await StoLedgerDB.putCache(sheetName, {
      periodId: res.newPeriod ? res.newPeriod.periodId : '',
      mutVer: String(Date.now()),
      mutations: []
    });
    const perRes = await callApi('listPeriods', { sheetName }, { timeout: 15000 });
    if (perRes.ok) {
      await StoLedgerDB.putPeriods(sheetName, { activePeriod: perRes.activePeriod, periods: perRes.periods });
    } else if (res.newPeriod) {
      await StoLedgerDB.putPeriods(sheetName, { activePeriod: res.newPeriod, periods: [res.newPeriod] });
    }
  }
  return res;
}
