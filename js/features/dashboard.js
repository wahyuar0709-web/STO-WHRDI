// ====== DASHBOARD ANALITIK STO (FILTER PER BARIS, PER ITEM, PER TANGGAL STO) ======
const _dash = {
  warehouseKey: '',
  sessions: [],
  cache: new Map(),
  loadingList: false,
  loadingRows: false,
  loadDone: 0,
  loadTotal: 0,
  error: '',
  lastFilteredItems: [],
  f: {
    datePreset: 'all',
    dateExact: '',
    dateFrom: '',
    dateTo: '',
    sessionStatus: 'all',
    sessionId: '',
    itemCode: '',
    kategori: '',
    query: '',
    rowTab: 'all',
    lokasi: '',
    operator: '',
    rowCondition: ''
  },
  viewMode: 'rows',
  chartMode: 'ira',
  lastSummaryText: '',
  chartDefaultCallout: '',
  trendMap: new Map(),
  sortBy: 'date',
  sortDir: 'desc',
  limit: 100,
  memoVersion: 0,
  mutMasterRows: [],
  mutations: [],
  activePeriod: null,
  periods: [],
  mutProjection: null,
  mutLoadedSheet: '',
  mutLoading: false,
  mobileFilterOpen: false
};
let _dashReqSeq = 0;
let _dashCollectMemo = null;
let _dashSearchTimer = null;

function dashInvalidateMemo() {
  _dash.memoVersion = (_dash.memoVersion || 0) + 1;
  _dashCollectMemo = null;
  if (typeof appState !== 'undefined' && appState) {
    appState.dashMemoVersion = (appState.dashMemoVersion || 0) + 1;
  }
}

function dashDateKey(ts) {
  if (!ts) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(ts))) return String(ts);
  const d = parseSafeDate(ts);
  if (!d) return '';
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function dashFmtDateOnly(dateKey) {
  if (!dateKey) return '-';
  const parts = String(dateKey).split('-');
  if (parts.length !== 3) return dateKey;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function dashDateGroupLabel(dateKey) {
  if (!dateKey) return 'Tanpa Tanggal';
  const now = new Date();
  const todayKey = dashDateKey(now.toISOString());
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = dashDateKey(yest.toISOString());
  if (dateKey === todayKey) return 'Hari Ini';
  if (dateKey === yesterdayKey) return 'Kemarin';
  return dashFmtDateOnly(dateKey);
}

function dashAccountByKey(key) {
  return (appState.accounts || []).find(a => a.sheetName === key) || null;
}

async function enterDashboardPage(forceReload) {
  const accounts = appState.accounts || [];
  if (!accounts.length) {
    _dash.warehouseKey = '';
    _dash.sessions = [];
    dashInvalidateMemo();
    renderDashboard();
    return;
  }
  const preferred = (_dash.warehouseKey && dashAccountByKey(_dash.warehouseKey))
    ? _dash.warehouseKey
    : ((appState.currentAccount && appState.currentAccount.sheetName) || accounts[0].sheetName);
  const changed = preferred !== _dash.warehouseKey;
  _dash.warehouseKey = preferred;
  if (changed) {
    _dash.sessions = [];
    _dash.error = '';
    _dash.f.sessionId = '';
    _dash.f.dateExact = '';
    _dash.f.lokasi = '';
    _dash.f.operator = '';
    _dash.f.itemCode = '';
    _dash.f.kategori = '';
    _dash.limit = 100;
    _dash.mutProjection = null;
    _dash.mutations = [];
    _dash.activePeriod = null;
    _dash.mutLoadedSheet = '';
    dashInvalidateMemo();
  }
  if (forceReload || changed || !_dash.sessions.length) {
    await dashLoadWarehouseSessions(!!forceReload);
  } else {
    renderDashboard();
  }
}

async function dashSelectWarehouse(sheetName) {
  if (!sheetName || sheetName === _dash.warehouseKey) return;
  _dash.warehouseKey = sheetName;
  _dash.sessions = [];
  _dash.error = '';
  _dash.f.sessionId = '';
  _dash.f.dateExact = '';
  _dash.f.lokasi = '';
  _dash.f.operator = '';
  _dash.f.itemCode = '';
  _dash.f.kategori = '';
  _dash.limit = 100;
  _dash.mutProjection = null;
  _dash.mutations = [];
  _dash.activePeriod = null;
  _dash.mutLoadedSheet = '';
  dashInvalidateMemo();
  await dashLoadWarehouseSessions(false);
}

async function dashReadLocalSessionsForWarehouse(sheetName) {
  const localMap = new Map();
  try {
    const all = await StoLocalDB.getAll();
    const myLow = (appState.auth.username || appState.config.username || '').toLowerCase();
    (all || []).forEach(rec => {
      if (!rec) return;
      if (rec.isSharedSnapshot && rec.sheetName === sheetName && Array.isArray(rec.master)) {
        return;
      }
      const p = rec.payload;
      if (p && p.sheetName === sheetName && p.dataJson) {
        const recUser = String(rec.user || p.operator || '').toLowerCase();
        if (myLow && recUser && recUser !== myLow && appState.auth.role !== 'admin') return;
        try {
          const rows = unpackSessionRowsClient(p.dataJson);
          if (Array.isArray(rows)) {
            const iso = new Date(rec.updatedAt || Date.now()).toISOString();
            localMap.set(rec.sessionId, {
              sessionId: rec.sessionId,
              sheetName,
              status: p.status || 'draft',
              operator: p.operator || appState.auth.username || appState.config.username || '',
              updatedAt: iso,
              dateKey: dashDateKey(iso),
              synced: !!rec.synced,
              rows
            });
          }
        } catch (e) {
          reportLocalError('dash_unpack_local_sess', e);
        }
      }
    });
  } catch (e) {
    reportLocalError('dash_read_local_sess', e);
  }
  if (appState.currentAccount && appState.currentAccount.sheetName === sheetName && appState.sessionId && Array.isArray(appState.rows) && appState.rows.length) {
    const iso = new Date().toISOString();
    localMap.set(appState.sessionId, {
      sessionId: appState.sessionId,
      sheetName,
      status: isFinalSid(appState.sessionId) ? 'final' : 'draft',
      operator: appState.auth.username || appState.config.username || '',
      updatedAt: iso,
      dateKey: dashDateKey(iso),
      synced: false,
      rows: appState.rows
    });
  }
  return localMap;
}

async function dashLoadWarehouseLedger(sheetName, reqId) {
  if (!sheetName) return;
  _dash.mutLoading = true;
  try {
    let masterRows = [];
    if (typeof fetchAllMasterRows === 'function') {
      const mRes = await fetchAllMasterRows(sheetName).catch(err => { reportLocalError('dash_ledger_master', err); return null; });
      if (mRes && mRes.ok && Array.isArray(mRes.rows)) masterRows = mRes.rows;
    } else if (typeof StoMasterCache !== 'undefined') {
      const cached = await StoMasterCache.get(sheetName).catch(err => { reportLocalError('dash_ledger_cache', err); return null; });
      if (cached && Array.isArray(cached.rows)) masterRows = cached.rows;
    }
    const [mutRes, perRes] = await Promise.all([
      typeof fetchWarehouseMutations === 'function'
        ? fetchWarehouseMutations(sheetName, { activeOnly: false, status: 'ALL', skipFlush: true })
        : Promise.resolve({ ok: false, mutations: [] }),
      typeof fetchWarehousePeriods === 'function'
        ? fetchWarehousePeriods(sheetName)
        : Promise.resolve({ ok: false, periods: [] })
    ]);
    if (reqId !== _dashReqSeq || _dash.warehouseKey !== sheetName) return;
    _dash.mutMasterRows = masterRows;
    _dash.mutations = (mutRes && Array.isArray(mutRes.mutations)) ? mutRes.mutations : [];
    _dash.activePeriod = (mutRes && mutRes.activePeriod) || (perRes && perRes.activePeriod) || null;
    _dash.periods = (perRes && Array.isArray(perRes.periods)) ? perRes.periods : [];
    _dash.mutLoadedSheet = sheetName;
    if (typeof buildProjectedLedgerMap === 'function') {
      _dash.mutProjection = buildProjectedLedgerMap(masterRows, _dash.mutations, {
        sheetName,
        periodId: _dash.activePeriod ? _dash.activePeriod.periodId : ''
      });
    } else {
      _dash.mutProjection = null;
    }
  } catch (err) {
    reportLocalError('dash_load_ledger', err);
  } finally {
    if (reqId === _dashReqSeq && _dash.warehouseKey === sheetName) {
      _dash.mutLoading = false;
      dashInvalidateMemo();
      renderDashboard();
    }
  }
}

async function dashLoadWarehouseSessions(forceRefresh) {
  const sheetName = _dash.warehouseKey;
  if (!sheetName) { renderDashboard(); return; }
  const reqId = ++_dashReqSeq;
  _dash.loadingList = true;
  _dash.error = '';
  renderDashboard();

  const ledgerPromise = dashLoadWarehouseLedger(sheetName, reqId);
  const localMap = await dashReadLocalSessionsForWarehouse(sheetName);
  if (reqId !== _dashReqSeq) return;

  let cloudSessions = [];
  if (appState.config.cloudSyncUrl && navigator.onLine !== false) {
    try {
      const res = await callApi('listGroupSessions', {
        groupId: sheetName,
        tolerancePercent: appState.config.tolerancePercent,
        summaryOnly: true
      }, { timeout: 30000 });
      if (reqId !== _dashReqSeq) return;
      if (!res.ok) {
        if (res.authExpired) { _dash.loadingList = false; return; }
        _dash.error = res.error || 'Gagal memuat daftar sesi STO dari spreadsheet.';
      } else {
        cloudSessions = res.sessions || [];
      }
    } catch (err) {
      reportLocalError('dash_list_sessions', err);
      if (reqId !== _dashReqSeq) return;
      _dash.error = 'Koneksi bermasalah — menampilkan data lokal yang tersedia.';
    }
  }

  const merged = [];
  const seen = new Set();
  cloudSessions.forEach(s => {
    seen.add(s.sessionId);
    const loc = localMap.get(s.sessionId);
    const upd = (loc && !loc.synced) ? loc.updatedAt : (resolveSessionTs(s) || (loc && loc.updatedAt) || '');
    merged.push({
      sessionId: s.sessionId,
      sheetName: s.sheetName || sheetName,
      status: (loc && !loc.synced) ? loc.status : (s.status || 'final'),
      operator: (loc && !loc.synced && loc.operator) ? loc.operator : (s.operator || ''),
      area: s.area || '',
      updatedAt: upd,
      dateKey: dashDateKey(upd),
      docConfig: s.docConfig || null,
      stats: s.stats || null,
      hasLocalUnsynced: !!(loc && !loc.synced)
    });
    if (loc && !loc.synced) {
      _dash.cache.set(s.sessionId, {
        sessionId: s.sessionId,
        sheetName,
        updatedAt: loc.updatedAt,
        dateKey: dashDateKey(loc.updatedAt),
        status: loc.status,
        operator: loc.operator,
        rows: loc.rows,
        docConfig: {},
        fromLocal: true
      });
    } else if (forceRefresh) {
      _dash.cache.delete(s.sessionId);
    }
  });

  localMap.forEach((loc, sid) => {
    if (seen.has(sid)) return;
    merged.push({
      sessionId: sid,
      sheetName,
      status: loc.status,
      operator: loc.operator,
      area: '',
      updatedAt: loc.updatedAt,
      dateKey: loc.dateKey,
      stats: null,
      hasLocalUnsynced: true
    });
    _dash.cache.set(sid, {
      sessionId: sid,
      sheetName,
      updatedAt: loc.updatedAt,
      dateKey: loc.dateKey,
      status: loc.status,
      operator: loc.operator,
      rows: loc.rows,
      docConfig: {},
      fromLocal: true
    });
  });

  merged.sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
  _dash.sessions = merged;
  _dash.loadingList = false;
  dashInvalidateMemo();
  renderDashboard();

  await Promise.all([dashEnsureMatchingSessionsLoaded(12, reqId), ledgerPromise]);
}

function dashSessionMatchesDate(sess) {
  const f = _dash.f;
  if (sess.status === 'aborted') return false;
  if (f.sessionStatus && f.sessionStatus !== 'all' && sess.status !== f.sessionStatus) return false;
  const dk = sess.dateKey || '';
  if (f.sessionId && sess.sessionId !== f.sessionId) return false;
  if (f.dateExact) return dk === f.dateExact;
  if (f.dateFrom && (!dk || dk < f.dateFrom)) return false;
  if (f.dateTo && (!dk || dk > f.dateTo)) return false;
  if (f.datePreset && f.datePreset !== 'all') {
    if (!dk) return false;
    const now = new Date();
    const todayKey = dashDateKey(now.toISOString());
    if (f.datePreset === 'today') return dk === todayKey;
    const days = f.datePreset === '7d' ? 6 : 29;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const startKey = dashDateKey(start.toISOString());
    if (dk < startKey) return false;
  }
  return true;
}

async function dashEnsureMatchingSessionsLoaded(maxToFetch, reqIdOverride) {
  if (!appState.config.cloudSyncUrl || navigator.onLine === false) return;
  const reqId = reqIdOverride !== undefined ? reqIdOverride : _dashReqSeq;
  const matching = _dash.sessions.filter(s => dashSessionMatchesDate(s) && s.status !== 'shared');
  const toLoad = matching.filter(s => {
    const cached = _dash.cache.get(s.sessionId);
    if (!cached) return true;
    if (!cached.fromLocal && s.updatedAt && cached.updatedAt !== s.updatedAt) return true;
    return false;
  });
  if (!toLoad.length) { renderDashboard(); return; }

  const batch = (maxToFetch && maxToFetch > 0) ? toLoad.slice(0, maxToFetch) : toLoad;
  _dash.loadingRows = true;
  _dash.loadDone = 0;
  _dash.loadTotal = batch.length;
  renderDashboard();

  let cursor = 0;
  const worker = async () => {
    while (cursor < batch.length) {
      if (reqId !== _dashReqSeq) return;
      const idx = cursor++;
      const s = batch[idx];
      try {
        const res = await callApi('loadSession', { sessionId: s.sessionId }, { timeout: 45000 });
        if (reqId !== _dashReqSeq) return;
        if (res && res.ok) {
          const docCfg = (res.docConfig && typeof res.docConfig === 'object') ? res.docConfig : {};
          const rowsArr = Array.isArray(res.rows) ? res.rows : [];
          const upd = resolveSessionTs({ updatedAt: res.updatedAt, docConfig: docCfg, rows: rowsArr }) || s.updatedAt || '';
          _dash.cache.set(s.sessionId, {
            sessionId: s.sessionId,
            sheetName: s.sheetName,
            updatedAt: upd,
            dateKey: dashDateKey(upd) || s.dateKey,
            status: res.status || s.status,
            operator: s.operator || docCfg.operator || '',
            rows: rowsArr,
            docConfig: docCfg,
            fromLocal: false
          });
          dashInvalidateMemo();
        }
      } catch (e) {
        reportLocalError('dash_load_session', e);
      }
      _dash.loadDone++;
      if (reqId === _dashReqSeq) renderDashboard();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (reqId === _dashReqSeq) {
    _dash.loadingRows = false;
    dashInvalidateMemo();
    renderDashboard();
  }
}

function dashResetFilters() {
  _dash.f = {
    datePreset: 'all',
    dateExact: '',
    dateFrom: '',
    dateTo: '',
    sessionStatus: 'all',
    sessionId: '',
    itemCode: '',
    kategori: '',
    query: '',
    rowTab: 'all',
    lokasi: '',
    operator: '',
    rowCondition: ''
  };
  _dash.limit = 100;
  renderDashboard();
  dashEnsureMatchingSessionsLoaded(12);
}

function dashUpdateFilter(patch, skipAutoLoad) {
  Object.assign(_dash.f, patch || {});
  if (patch && patch.datePreset !== undefined && patch.datePreset !== 'all') {
    _dash.f.dateExact = '';
    _dash.f.dateFrom = '';
    _dash.f.dateTo = '';
  }
  if (patch && (patch.dateExact !== undefined && patch.dateExact)) {
    _dash.f.datePreset = 'all';
    _dash.f.dateFrom = '';
    _dash.f.dateTo = '';
  }
  if (patch && ((patch.dateFrom !== undefined && patch.dateFrom) || (patch.dateTo !== undefined && patch.dateTo))) {
    _dash.f.datePreset = 'all';
    _dash.f.dateExact = '';
  }
  _dash.limit = 100;
  renderDashboard();
  if (!skipAutoLoad && patch && (patch.datePreset !== undefined || patch.dateExact !== undefined || patch.dateFrom !== undefined || patch.dateTo !== undefined || patch.sessionId !== undefined || patch.sessionStatus !== undefined)) {
    dashEnsureMatchingSessionsLoaded(20);
  }
}

function dashOnSearchInput(val) {
  if (_dashSearchTimer) clearTimeout(_dashSearchTimer);
  _dashSearchTimer = setTimeout(() => {
    _dashSearchTimer = null;
    dashUpdateFilter({ query: val }, true);
  }, 140);
}

function dashToggleMobileFilter() {
  hapticTap(6);
  _dash.mobileFilterOpen = !_dash.mobileFilterOpen;
  renderDashboard();
}

function dashSetViewMode(mode) {
  _dash.viewMode = mode === 'items' ? 'items' : 'rows';
  _dash.limit = 100;
  renderDashboard();
}

function dashToggleSort(col) {
  if (_dash.sortBy === col) {
    _dash.sortDir = _dash.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    _dash.sortBy = col;
    _dash.sortDir = (col === 'date' || col === 'selisih' || col === 'fisik' || col === 'sistem') ? 'desc' : 'asc';
  }
  renderDashboard();
}

function dashDrillItem(code) {
  _dash.f.itemCode = String(code || '');
  _dash.viewMode = 'rows';
  _dash.limit = 100;
  renderDashboard();
}

function dashHandleClick(el, kind) {
  if (!el) return;
  if (kind === 'preset') dashUpdateFilter({ datePreset: el.dataset.val || 'all' });
  else if (kind === 'dateExact') {
    const v = el.dataset.val || '';
    dashUpdateFilter({ dateExact: _dash.f.dateExact === v ? '' : v });
  } else if (kind === 'clearDates') {
    dashUpdateFilter({ dateFrom: '', dateTo: '' });
  } else if (kind === 'itemToggle') {
    const v = el.dataset.val || '';
    dashUpdateFilter({ itemCode: _dash.f.itemCode.toLowerCase() === v.toLowerCase() ? '' : v });
  } else if (kind === 'itemDrill') {
    dashDrillItem(el.dataset.val || '');
  } else if (kind === 'rowTab') {
    dashUpdateFilter({ rowTab: el.dataset.val || 'all' }, true);
  } else if (kind === 'viewMode') {
    dashSetViewMode(el.dataset.val || 'rows');
  } else if (kind === 'chartMode') {
    _dash.chartMode = el.dataset.val === 'diff' ? 'diff' : 'ira';
    renderDashboard();
  } else if (kind === 'sort') {
    dashToggleSort(el.dataset.sort || 'date');
  } else if (kind === 'limit') {
    _dash.limit = Number(el.dataset.val) || 100;
    renderDashboard();
  } else if (kind === 'openSession') {
    if (el.dataset.val) {
      const sObj = _dash.sessions.find(x => x.sessionId === el.dataset.val) || _dash.cache.get(el.dataset.val) || {};
      const st = String(sObj.status || '').toLowerCase();
      openSessionDetail(el.dataset.val, {
        sheetName: _dash.warehouseKey || sObj.sheetName || '',
        live: st === 'draft' || st === 'shared'
      });
    }
  }
}

function dashCopySummary() {
  const txt = _dash.lastSummaryText || '';
  if (!txt) {
    showToast('Belum ada ringkasan data untuk disalin', 'error');
    return;
  }
  const done = () => showToast('Ringkasan STO disalin ke clipboard', 'success');
  const fail = () => showToast('Gagal menyalin ringkasan', 'error');
  const fallbackCopy = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) done(); else fail();
    } catch (e) {
      reportLocalError('dash_copy_fallback', e);
      fail();
    }
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(txt).then(done).catch(err => {
      reportLocalError('dash_clipboard', err);
      fallbackCopy();
    });
  } else {
    fallbackCopy();
  }
}

function dashPreviewTrendDate(dateKey) {
  const calloutEl = document.getElementById('dash-chart-callout');
  if (calloutEl) {
    const info = dateKey ? _dash.trendMap.get(dateKey) : null;
    calloutEl.textContent = info ? info.callout : (_dash.chartDefaultCallout || '');
  }
  const band = document.getElementById('dash-chart-hover-band');
  if (band) {
    const info = dateKey ? _dash.trendMap.get(dateKey) : null;
    if (info && typeof info.x === 'number') {
      band.setAttribute('x', (info.x - 18).toFixed(1));
      band.setAttribute('opacity', '1');
    } else {
      band.setAttribute('opacity', '0');
    }
  }
}

function dashSmoothSvgPath(pts) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function buildDashTrendSvg(trendDates, chartMode, activeDateKey) {
  _dash.trendMap = new Map();
  if (!trendDates || !trendDates.length) {
    _dash.chartDefaultCallout = 'Belum ada data tanggal STO pada filter ini';
    return `<div class="dash-chart-empty">Belum ada data tanggal STO yang cocok dengan filter saat ini.</div>`;
  }

  const esc = escapeHtml;
  const W = 720, H = 196;
  const pad = { top: 18, right: 26, bottom: 32, left: 42 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const n = trendDates.length;

  const isIra = chartMode !== 'diff';
  const enriched = trendDates.map(d => {
    const unmaskedCounted = d.unmaskedCounted !== undefined ? d.unmaskedCounted : d.counted;
    const ira = unmaskedCounted > 0 ? Math.round(((d.match + d.minor) / unmaskedCounted) * 1000) / 10 : null;
    const diffTotal = d.minor + d.recount;
    const aged = d.aged180 || 0;
    const net = d.hasUnmasked === false ? null : ((d.unmaskedFisik !== undefined ? d.unmaskedFisik : d.totalFisik) - d.totalSistem);
    const labelShort = d.label && d.label.length >= 6 ? d.label.slice(0, 6) : d.label;
    return { ...d, unmaskedCounted, ira, diffTotal, aged, net, labelShort };
  });

  const iraDefined = enriched.filter(x => x.ira !== null);
  let yMin = 0, yMax = 100;
  if (isIra) {
    const minVal = iraDefined.length ? Math.min(...iraDefined.map(x => x.ira), 98) : 90;
    yMin = Math.max(0, Math.floor((minVal - 4) / 5) * 5);
    if (100 - yMin < 10) yMin = 90;
    yMax = 100;
  } else {
    const maxRaw = Math.max(...enriched.map(x => Math.max(x.diffTotal, x.aged)), 1);
    yMin = 0;
    yMax = Math.ceil(maxRaw * 1.2);
    if (yMax < 4) yMax = 4;
  }
  const ySpan = Math.max(1, yMax - yMin);
  const xAt = (i) => n === 1 ? (pad.left + plotW / 2) : (pad.left + (i / (n - 1)) * plotW);
  const yAt = (v) => pad.top + plotH - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / ySpan) * plotH;

  const pts = enriched.map((d, i) => ({
    ...d,
    x: xAt(i),
    y: isIra ? (d.ira !== null ? yAt(d.ira) : null) : yAt(d.diffTotal),
    y2: yAt(d.aged)
  }));

  const selectedPt = (activeDateKey && pts.find(p => p.key === activeDateKey)) || pts[pts.length - 1];
  const makeCallout = (p) => {
    if (isIra) {
      const iraStr = p.ira !== null ? `${p.ira}% IRA` : (p.blindMaskedRows ? 'Blind Count' : 'Belum dihitung');
      const netStr = p.net === null ? 'Tertutup' : `${p.net > 0 ? '+' : ''}${fmtNumId(p.net)}`;
      return `${p.label} · ${iraStr} · ${p.sessions.size} sesi · ${p.rowCount} baris (Selisih ${netStr})`;
    }
    return `${p.label} · ${p.diffTotal} baris selisih (${p.recount} perlu ulang) · ${p.aged} stok ≥180h`;
  };
  _dash.chartDefaultCallout = activeDateKey
    ? makeCallout(selectedPt) + ' (Filter tanggal aktif — klik titik untuk batal)'
    : `Terbaru ${makeCallout(selectedPt)} · Klik titik tanggal untuk filter`;

  pts.forEach(p => {
    _dash.trendMap.set(p.key, { x: p.x, callout: makeCallout(p) });
  });

  const ticks = [yMin, yMin + ySpan / 2, yMax];
  const gridHtml = ticks.map(tv => {
    const yy = yAt(tv).toFixed(1);
    const lbl = isIra ? `${Math.round(tv)}%` : `${Math.round(tv)}`;
    return `
      <line x1="${pad.left}" y1="${yy}" x2="${W - pad.right}" y2="${yy}" stroke="var(--divider)" stroke-width="1"/>
      <text x="${pad.left - 8}" y="${(Number(yy) + 4).toFixed(1)}" text-anchor="end" font-size="11.5" font-weight="600" fill="var(--tx3)" style="font-variant-numeric:tabular-nums">${lbl}</text>`;
  }).join('');

  const targetLineHtml = (isIra && 98 >= yMin && 98 <= yMax) ? (() => {
    const ty = yAt(98).toFixed(1);
    return `
      <line x1="${pad.left}" y1="${ty}" x2="${W - pad.right}" y2="${ty}" stroke="var(--green)" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.8"/>
      <text x="${W - pad.right + 4}" y="${(Number(ty) + 3.5).toFixed(1)}" font-size="11" font-weight="700" fill="var(--green)">98%</text>`;
  })() : '';

  const activeColHtml = selectedPt ? `
    <rect x="${(selectedPt.x - 18).toFixed(1)}" y="${pad.top - 4}" width="36" height="${plotH + 8}" rx="8" fill="var(--blue-lt)" opacity="${activeDateKey ? '0.95' : '0.45'}"/>` : '';

  const hoverBandHtml = `<rect id="dash-chart-hover-band" x="0" y="${pad.top - 4}" width="36" height="${plotH + 8}" rx="8" fill="var(--blue-lt)" opacity="0" style="pointer-events:none;transition:x .1s ease,opacity .1s ease"/>`;

  let lineAreaHtml = '';
  const strokeMain = isIra ? 'var(--blue)' : 'var(--warn)';
  if (!isIra && pts.length === 1) {
    const gx = pts[0].x.toFixed(1);
    lineAreaHtml += `<line x1="${gx}" y1="${pad.top}" x2="${gx}" y2="${(pad.top + plotH).toFixed(1)}" stroke="var(--divider)" stroke-width="1.5" stroke-dasharray="3 3"/>`;
  }
  if (isIra) {
    const validPts = pts.filter(p => p.y !== null);
    if (validPts.length > 1) {
      const lineD = dashSmoothSvgPath(validPts);
      const baseBottom = (pad.top + plotH).toFixed(1);
      const areaD = `${lineD} L ${validPts[validPts.length - 1].x.toFixed(1)} ${baseBottom} L ${validPts[0].x.toFixed(1)} ${baseBottom} Z`;
      lineAreaHtml += `<path d="${areaD}" fill="url(#dashGradIra)"/>`;
      lineAreaHtml += `<path d="${lineD}" fill="none" stroke="${strokeMain}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  } else if (pts.length > 1) {
    const lineD = dashSmoothSvgPath(pts);
    const baseBottom = (pad.top + plotH).toFixed(1);
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baseBottom} L ${pts[0].x.toFixed(1)} ${baseBottom} Z`;
    const agedD = dashSmoothSvgPath(pts.map(p => ({ x: p.x, y: p.y2 })));
    lineAreaHtml += `<path d="${areaD}" fill="url(#dashGradDiff)"/>`;
    lineAreaHtml += `<path d="${agedD}" fill="none" stroke="var(--violet)" stroke-width="2" stroke-dasharray="4 3" opacity="0.85"/>`;
    lineAreaHtml += `<path d="${lineD}" fill="none" stroke="${strokeMain}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  const labelStep = Math.max(1, Math.ceil(n / 7));
  const xLabelsHtml = pts.map((p, i) => {
    const isSel = selectedPt && p.key === selectedPt.key;
    if (n > 7 && i !== 0 && i !== n - 1 && (i % labelStep !== 0) && !isSel) return '';
    return `<text x="${p.x.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="11.5" font-weight="${isSel ? '800' : '600'}" fill="${isSel ? 'var(--blue-dk)' : 'var(--tx3)'}" style="font-variant-numeric:tabular-nums">${esc(p.labelShort)}</text>`;
  }).join('');

  const ptsHtml = pts.map(p => {
    const isSel = selectedPt && p.key === selectedPt.key;
    const isExact = activeDateKey && p.key === activeDateKey;
    const mainY = p.y !== null ? p.y : yAt(yMin);
    const ptColor = isIra
      ? (p.ira === null ? 'var(--tx3)' : (p.ira >= 98 ? 'var(--green)' : (p.ira >= 90 ? 'var(--blue)' : 'var(--err)')))
      : (p.recount > 0 ? 'var(--warn)' : 'var(--blue)');
    const badgeTx = isIra ? (p.ira !== null ? `${p.ira}%` : 'Blind') : `${p.diffTotal}`;
    const agedOffset = (!isIra && Math.abs((p.y2 || 0) - mainY) < 6) ? 6 : 0;
    return `
      <g class="dash-chart-pt" role="button" tabindex="0"
        aria-label="${esc(makeCallout(p))}"
        data-val="${esc(p.key)}"
        data-dash-hover="trend"
        data-act="dash-click"
        data-kind="dateExact">
        <circle cx="${p.x.toFixed(1)}" cy="${mainY.toFixed(1)}" r="${isExact ? '6.5' : (isSel ? '5.5' : '4')}" fill="${ptColor}" stroke="var(--card)" stroke-width="2"/>
        ${!isIra ? `<circle cx="${(p.x + agedOffset).toFixed(1)}" cy="${p.y2.toFixed(1)}" r="${pts.length === 1 ? '4.5' : '3.5'}" fill="var(--violet)" stroke="var(--card)" stroke-width="1.5"/>` : ''}
        ${isSel ? `<text x="${p.x.toFixed(1)}" y="${Math.max(12, mainY - 10).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="800" fill="${ptColor}" style="font-variant-numeric:tabular-nums">${esc(badgeTx)}</text>` : ''}
        <circle class="hit" cx="${p.x.toFixed(1)}" cy="${mainY.toFixed(1)}" r="16"/>
      </g>`;
  }).join('');

  return `
    <svg class="dash-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${isIra ? 'Grafik tren akurasi STO per tanggal' : 'Grafik beban selisih dan stok berumur 180 hari per tanggal'}">
      <defs>
        <linearGradient id="dashGradIra" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--blue)" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="var(--blue)" stop-opacity="0.01"/>
        </linearGradient>
        <linearGradient id="dashGradDiff" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--warn)" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="var(--warn)" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      ${gridHtml}
      ${activeColHtml}
      ${hoverBandHtml}
      ${targetLineHtml}
      ${lineAreaHtml}
      ${xLabelsHtml}
      ${ptsHtml}
    </svg>`;
}

function dashCollectLoadedRows() {
  const acc = dashAccountByKey(_dash.warehouseKey);
  const accName = acc ? acc.name : _dash.warehouseKey;
  const f = _dash.f;
  const tol = getTol(typeof appState !== 'undefined' && appState.config ? appState.config.tolerancePercent : undefined);
  const appMemoVer = (typeof appState !== 'undefined' && appState) ? (appState.dashMemoVersion || 0) : 0;

  const matchingSessions = _dash.sessions.filter(dashSessionMatchesDate);
  const loadedSessions = [];
  const sigParts = [
    _dash.warehouseKey,
    _dash.memoVersion || 0,
    appMemoVer,
    tol,
    typeof isBlindLiveSession === 'function' ? (appState.config.blindCount ? 'B1' : 'B0') + ':' + (appState.auth.role || '') : '',
    f.datePreset,
    f.dateExact,
    f.dateFrom,
    f.dateTo,
    f.sessionStatus,
    f.sessionId
  ];
  let unloadedCount = 0;
  for (let i = 0; i < matchingSessions.length; i++) {
    const s = matchingSessions[i];
    const entry = _dash.cache.get(s.sessionId);
    if (entry) {
      loadedSessions.push(s);
      sigParts.push(`${s.sessionId}@${entry.updatedAt || s.updatedAt || ''}:${Array.isArray(entry.rows) ? entry.rows.length : 0}:${entry.fromLocal ? 'L' : 'C'}`);
    } else if (s.status !== 'shared') {
      unloadedCount++;
    }
  }
  const memoKey = sigParts.join('|');
  if (_dashCollectMemo && _dashCollectMemo.key === memoKey) {
    return _dashCollectMemo.val;
  }

  const flatRows = [];
  let unmaskedUnitCounted = 0;
  let unmaskedUnitAccurate = 0;
  let hasBlindMaskedSession = false;

  loadedSessions.forEach(s => {
    const entry = _dash.cache.get(s.sessionId);
    if (!entry || !Array.isArray(entry.rows)) return;
    const docCfg = (entry.docConfig && Object.keys(entry.docConfig).length)
      ? entry.docConfig
      : ((s.docConfig && typeof s.docConfig === 'object') ? s.docConfig : {});
    const sTol = getTol(docCfg.tolerancePercent, tol);
    const sStatus = entry.status || s.status || 'final';
    const blindMask = typeof isBlindLiveSession === 'function' ? isBlindLiveSession(sStatus, docCfg) : false;
    if (blindMask) hasBlindMaskedSession = true;
    const meta = {
      warehouseName: accName,
      sheetName: _dash.warehouseKey,
      operator: entry.operator || s.operator || '',
      participants: Array.isArray(entry.participants) && entry.participants.length ? entry.participants : (Array.isArray(s.participants) ? s.participants : []),
      isShared: sStatus === 'shared' || !!s.isShared || docCfg.samplingType === 'shared',
      updatedAt: entry.updatedAt || s.updatedAt || '',
      cutOffAt: docCfg.cutOffAt || '',
      samplingType: docCfg.samplingType || '',
      zoneFilter: docCfg.zoneFilter || '',
      includeZeroStock: docCfg.includeZeroStock,
      samplingPercent: docCfg.samplingPercent,
      totalMasterCount: docCfg.totalMasterCount,
      status: sStatus,
      blindMask,
      tolerancePercent: sTol,
      periodId: docCfg.periodId || ''
    };
    const audit = buildStoAuditData(entry.rows, meta);
    if (!blindMask && audit.summary) {
      unmaskedUnitCounted += (audit.summary.counted || 0);
      unmaskedUnitAccurate += (audit.accurateUnits || 0);
    }
    const dk = entry.dateKey || s.dateKey || dashDateKey(meta.updatedAt);
    audit.items.forEach(it => {
      flatRows.push({
        ...it,
        _rawRow: entry.rows[it.no - 1] || null,
        sessionId: s.sessionId,
        sessionDateKey: dk,
        sessionDateLabel: dashFmtDateOnly(dk),
        sessionUpdatedAt: meta.updatedAt,
        sessionStatus: meta.status,
        sessionOperator: meta.operator || it.opNames[0] || '-',
        warehouseName: accName,
        sheetName: _dash.warehouseKey,
        tolerancePercent: sTol
      });
    });
  });

  const res = { accName, matchingSessions, loadedSessions, unloadedCount, flatRows, unmaskedUnitCounted, unmaskedUnitAccurate, hasBlindMaskedSession };
  _dashCollectMemo = { key: memoKey, val: res };
  return res;
}

function dashMatchesCondition(it, cond) {
  if (!cond) return true;
  if (cond === 'selisih') return it.isDiff;
  if (cond === 'rakAdded') return !!it.rakAdded;
  if (cond === 'newItem') return !!it.isNewItem;
  if (cond === 'moved') return !!(it.lokasiAsal && it.lokasiAsal !== it.lokasi);
  if (cond === 'zeroFisik') return it.hasValue && Number(it.fisik) === 0;
  if (cond === 'zeroSistem') return Number(it.sistem) === 0;
  if (cond === 'aged180') return !!it.isAged180;
  if (cond === 'unverifiedRecount') return !!(it.needRecount && !it.recounted);
  if (cond === 'tagged') return !!it.tagNo;
  return true;
}

function renderDashboard() {
  const root = document.getElementById('dashboard-root');
  if (!root) return;
  const esc = escapeHtml;

  const activeEl = document.activeElement;
  const preserveSearch = !!(activeEl && activeEl.dataset && activeEl.dataset.dashSearch === '1');
  const selStart = preserveSearch && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
  const selEnd = preserveSearch && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

  const accounts = appState.accounts || [];
  if (!accounts.length) {
    root.innerHTML = renderEmptyState({
      title: 'Belum ada gudang terdaftar',
      desc: 'Tarik daftar gudang dari spreadsheet atau tambahkan gudang terlebih dahulu untuk membuka Dashboard STO.',
      btnText: 'Buka Kelola Gudang',
      btnPage: 'page-accounts'
    });
    return;
  }

  const accOptionsHtml = accounts.map(a =>
    `<option value="${esc(a.sheetName)}" ${a.sheetName === _dash.warehouseKey ? 'selected' : ''}>${esc(a.name)}${a.sheetName !== a.name ? ` (${esc(a.sheetName)})` : ''}</option>`
  ).join('');

  if (_dash.loadingList && !_dash.sessions.length) {
    root.innerHTML = `
      <div class="dash-hero">
        <div class="dash-hero-top">
          <div style="min-width:0;flex:1">
            <div class="dash-hero-kicker">Dashboard Analitik Gudang</div>
            <div class="dash-hero-title">Memuat Data Gudang...</div>
          </div>
          <div class="dash-hero-actions">
            <select class="field-input dash-head-select" style="width:auto;min-width:210px" aria-label="Pilih gudang" data-change="dash-warehouse">${accOptionsHtml}</select>
          </div>
        </div>
      </div>
      ${renderSkeletonCards(4)}`;
    return;
  }

  const f = _dash.f;
  const invalidDateRange = !!(f.dateFrom && f.dateTo && f.dateFrom > f.dateTo);
  const { accName, matchingSessions, loadedSessions, unloadedCount, flatRows, unmaskedUnitCounted, unmaskedUnitAccurate, hasBlindMaskedSession } = dashCollectLoadedRows();

  const statusFilteredSessions = _dash.sessions.filter(s => {
    if (s.status === 'aborted') return false;
    if (f.sessionStatus && f.sessionStatus !== 'all') return s.status === f.sessionStatus;
    return true;
  });
  const sessionDropdownList = statusFilteredSessions.slice();
  if (f.sessionId && !sessionDropdownList.some(s => s.sessionId === f.sessionId)) {
    const sel = _dash.sessions.find(s => s.sessionId === f.sessionId);
    if (sel) sessionDropdownList.unshift(sel);
  }

  const dateMap = new Map();
  sessionDropdownList.forEach(s => {
    const dk = s.dateKey || '';
    if (!dk) return;
    if (!dateMap.has(dk)) dateMap.set(dk, { key: dk, label: dashFmtDateOnly(dk), sessionCount: 0 });
    dateMap.get(dk).sessionCount++;
  });
  if (f.dateExact && !dateMap.has(f.dateExact)) {
    dateMap.set(f.dateExact, { key: f.dateExact, label: dashFmtDateOnly(f.dateExact), sessionCount: 0 });
  }
  const allDateList = [...dateMap.values()].sort((a, b) => String(b.key ?? '').localeCompare(String(a.key ?? '')));

  const itemOptionMap = new Map();
  const locOptionMap = new Map();
  const opOptionSet = new Set();
  const catOptionSet = new Set();
  flatRows.forEach(it => {
    const codeStr = String(it.kode ?? '').trim();
    const ck = codeStr.toLowerCase();
    if (ck) {
      if (!itemOptionMap.has(ck)) itemOptionMap.set(ck, { code: codeStr, name: String(it.nama ?? ''), count: 0 });
      itemOptionMap.get(ck).count++;
    }
    if (!locOptionMap.has(it.lokasiKey)) locOptionMap.set(it.lokasiKey, { key: it.lokasiKey, label: String(it.lokasi ?? ''), count: 0 });
    locOptionMap.get(it.lokasiKey).count++;
    it.opNames.forEach(n => { if (n) opOptionSet.add(String(n)); });
    if (!it.opNames.length && it.sessionOperator) opOptionSet.add(String(it.sessionOperator));
    if (it.kategori) catOptionSet.add(String(it.kategori).trim());
  });
  (_dash.mutMasterRows || []).forEach(r => {
    if (r && r['Kategori']) catOptionSet.add(String(r['Kategori']).trim());
  });
  const allItemsOpt = [...itemOptionMap.values()].sort((a, b) => String(a.code ?? '').localeCompare(String(b.code ?? ''), undefined, { numeric: true, sensitivity: 'base' }));
  const allLocsOpt = [...locOptionMap.values()].sort((a, b) => String(a.label ?? '').localeCompare(String(b.label ?? ''), undefined, { numeric: true, sensitivity: 'base' }));
  const allOpsOpt = [...opOptionSet].sort((a, b) => String(a ?? '').localeCompare(String(b ?? '')));
  const allCatsOpt = [...catOptionSet].filter(Boolean).sort((a, b) => a.localeCompare(b));

  const q = (f.query || '').trim().toLowerCase();
  const hasRowLevelFilter = !!(f.itemCode || f.kategori || f.lokasi || f.operator || f.rowCondition || f.rowTab !== 'all' || q);

  const baseRowFiltered = invalidDateRange ? [] : flatRows.filter(it => {
    if (f.itemCode && String(it.kode || '').trim().toLowerCase() !== f.itemCode.trim().toLowerCase()) return false;
    if (f.kategori && String(it.kategori || '').trim().toLowerCase() !== f.kategori.trim().toLowerCase()) return false;
    if (f.lokasi && it.lokasiKey !== f.lokasi) return false;
    if (f.operator) {
      const targetOp = f.operator.toLowerCase();
      const matchOp = it.opNames.length
        ? it.opNames.some(n => n.toLowerCase() === targetOp)
        : (String(it.sessionOperator || '').toLowerCase() === targetOp);
      if (!matchOp) return false;
    }
    if (!dashMatchesCondition(it, f.rowCondition)) return false;
    if (q) {
      const extraHay = `${it.hay} ${it.kategori || ''} ${it.sessionDateLabel} ${it.sessionDateKey} ${it.sessionOperator}`.toLowerCase();
      if (!extraHay.includes(q)) return false;
    }
    return true;
  });

  const tabCounts = {
    all: baseRowFiltered.length,
    diff: baseRowFiltered.filter(x => x.isDiff).length,
    recount: baseRowFiltered.filter(x => x.needRecount).length,
    match: baseRowFiltered.filter(x => x.hasValue && x.statusKey === 'match').length,
    pending: baseRowFiltered.filter(x => !x.hasValue).length
  };

  const filtered = baseRowFiltered.filter(it => {
    if (f.rowTab === 'diff' && !it.isDiff) return false;
    if (f.rowTab === 'recount' && !it.needRecount) return false;
    if (f.rowTab === 'match' && !(it.hasValue && it.statusKey === 'match')) return false;
    if (f.rowTab === 'pending' && it.hasValue) return false;
    return true;
  });
  _dash.lastFilteredItems = filtered;

  const sortedRows = filtered.slice();
  const dir = _dash.sortDir === 'asc' ? 1 : -1;
  sortedRows.sort((a, b) => {
    if (_dash.sortBy === 'date') return dir * String(a.sessionUpdatedAt || a.sessionDateKey || '').localeCompare(String(b.sessionUpdatedAt || b.sessionDateKey || '')) || (a.no - b.no);
    if (_dash.sortBy === 'material') return dir * (`${a.kode ?? ''} ${a.nama ?? ''}`).localeCompare(`${b.kode ?? ''} ${b.nama ?? ''}`);
    if (_dash.sortBy === 'lokasi') return dir * String(a.lokasi ?? '').localeCompare(String(b.lokasi ?? ''), undefined, { numeric: true });
    if (_dash.sortBy === 'sistem') return dir * ((a.sistem ?? -1) - (b.sistem ?? -1));
    if (_dash.sortBy === 'fisik') return dir * ((a.fisik ?? -1) - (b.fisik ?? -1));
    if (_dash.sortBy === 'selisih') return dir * (Math.abs(a.selisih || 0) - Math.abs(b.selisih || 0));
    return a.no - b.no;
  });

  let totalSistem = 0, totalMaster = 0, totalFisik = 0, unmaskedTotalFisik = 0, hasUnmaskedSistem = false, hasBlindMaskedRows = false;
  let countedRows = 0, unmaskedCountedRows = 0, accurateRows = 0, accurateVsMasterRows = 0, ledgerRowCount = 0, pendingRows = 0, recountRows = 0, aged180Rows = 0, unverifiedRecountRows = 0;
  const uniqueItemsSet = new Set();
  const uniqueLocsSet = new Set();
  const uniqueDatesSet = new Set();
  const dateAgg = new Map();
  const itemAgg = new Map();

  filtered.forEach(it => {
    const isBlind = !!it.blindMasked;
    if (isBlind) hasBlindMaskedRows = true;
    else {
      hasUnmaskedSistem = true;
      totalSistem += (Number(it.sistem) || 0);
      totalMaster += (it.stokMaster !== undefined ? (Number(it.stokMaster) || 0) : (Number(it.sistem) || 0));
    }
    if (it.hasLedgerRow) ledgerRowCount++;
    if (it.isAged180) aged180Rows++;
    if (it.hasValue && it.fisik !== null) {
      totalFisik += it.fisik;
      if (!isBlind) unmaskedTotalFisik += it.fisik;
      countedRows++;
      if (!isBlind) {
        unmaskedCountedRows++;
        if (it.statusKey === 'match' || it.statusKey === 'minor') accurateRows++;
        const cm = classifyVariance(it.fisik, (it.stokMaster !== undefined ? it.stokMaster : it.sistem), getTol(it.tolerancePercent, appState.config.tolerancePercent));
        if (cm.status === 'match' || cm.status === 'minor') accurateVsMasterRows++;
        if (it.needRecount) {
          recountRows++;
          if (!it.recounted) unverifiedRecountRows++;
        }
      }
    } else {
      pendingRows++;
    }
    if (it.kode) uniqueItemsSet.add(String(it.kode).toLowerCase());
    uniqueLocsSet.add(it.lokasiKey);
    if (it.sessionDateKey) uniqueDatesSet.add(it.sessionDateKey);

    const dk = it.sessionDateKey || 'tanpa-tanggal';
    let da = dateAgg.get(dk);
    if (!da) {
      da = { key: dk, label: it.sessionDateLabel || '-', rowCount: 0, counted: 0, unmaskedCounted: 0, blindMaskedRows: 0, hasUnmasked: false, match: 0, minor: 0, recount: 0, pending: 0, aged180: 0, totalSistem: 0, totalFisik: 0, unmaskedFisik: 0, sessions: new Set() };
      dateAgg.set(dk, da);
    }
    da.rowCount++;
    da.sessions.add(it.sessionId);
    if (isBlind) da.blindMaskedRows++;
    else {
      da.hasUnmasked = true;
      da.totalSistem += (Number(it.sistem) || 0);
    }
    if (it.isAged180) da.aged180++;
    if (it.hasValue) {
      da.counted++;
      da.totalFisik += (it.fisik || 0);
      if (!isBlind) {
        da.unmaskedCounted++;
        da.unmaskedFisik += (it.fisik || 0);
        if (it.statusKey === 'match') da.match++;
        else if (it.statusKey === 'minor') da.minor++;
        else da.recount++;
      }
    } else da.pending++;

    const ik = String(it.kode || '-').trim().toLowerCase();
    let ia = itemAgg.get(ik);
    if (!ia) {
      ia = {
        kode: it.kode || '-',
        nama: it.nama || '-',
        spesifikasi: it.spesifikasi || '',
        unit: it.unit || '',
        rowCount: 0,
        countedCount: 0,
        blindCount: 0,
        hasUnmasked: false,
        diffCount: 0,
        recountCount: 0,
        totalSistem: 0,
        totalFisik: 0,
        unmaskedFisik: 0,
        locations: new Set(),
        dates: new Set(),
        operators: new Set(),
        lastAt: '',
        lastDateLabel: ''
      };
      itemAgg.set(ik, ia);
    }
    ia.rowCount++;
    if (isBlind) ia.blindCount++;
    else {
      ia.hasUnmasked = true;
      ia.totalSistem += (Number(it.sistem) || 0);
    }
    if (it.hasValue) {
      ia.countedCount++;
      ia.totalFisik += (it.fisik || 0);
      if (!isBlind) {
        ia.unmaskedFisik += (it.fisik || 0);
        if (it.isDiff) ia.diffCount++;
        if (it.needRecount) ia.recountCount++;
      }
    }
    ia.locations.add(it.lokasi);
    if (it.sessionDateKey) ia.dates.add(it.sessionDateKey);
    it.opNames.forEach(n => ia.operators.add(n));
    const tsRef = it.sessionUpdatedAt || it.sessionDateKey || '';
    if (tsRef && (!ia.lastAt || String(tsRef) > String(ia.lastAt))) {
      ia.lastAt = tsRef;
      ia.lastDateLabel = it.sessionDateLabel || '-';
    }
  });

  const useUnitIra = !hasRowLevelFilter && !invalidDateRange && unmaskedUnitCounted > 0 && ledgerRowCount === 0;
  const iraVal = useUnitIra
    ? Math.round((unmaskedUnitAccurate / unmaskedUnitCounted) * 1000) / 10
    : (unmaskedCountedRows > 0 ? Math.round((accurateRows / unmaskedCountedRows) * 1000) / 10 : null);
  const iraMasterVal = unmaskedCountedRows > 0 ? Math.round((accurateVsMasterRows / unmaskedCountedRows) * 1000) / 10 : null;
  const netSelisih = hasUnmaskedSistem ? (unmaskedTotalFisik - totalSistem) : null;
  const netSign = (netSelisih !== null && netSelisih > 0) ? '+' : '';

  const dateSummaryList = [...dateAgg.values()].sort((a, b) => String(b.key ?? '').localeCompare(String(a.key ?? '')));
  const trendDates = dateSummaryList.filter(d => d.key && d.key !== 'tanpa-tanggal').slice().sort((a, b) => String(a.key ?? '').localeCompare(String(b.key ?? '')));
  const trendSvgHtml = buildDashTrendSvg(trendDates, _dash.chartMode, f.dateExact);
  const itemSummaryList = [...itemAgg.values()].sort((a, b) => b.diffCount - a.diffCount || b.rowCount - a.rowCount || String(a.kode ?? '').localeCompare(String(b.kode ?? ''), undefined, { numeric: true, sensitivity: 'base' }));

  const periodSummaryLabel = f.dateExact
    ? dashFmtDateOnly(f.dateExact)
    : ((f.dateFrom || f.dateTo)
      ? `${f.dateFrom || '...'} s/d ${f.dateTo || '...'}`
      : (f.datePreset === 'today' ? 'Hari Ini' : (f.datePreset === '7d' ? '7 Hari Terakhir' : (f.datePreset === '30d' ? '30 Hari Terakhir' : 'Semua Tanggal'))));

  const topDiffRows = filtered.filter(x => x.isDiff && !x.blindMasked).slice().sort((a, b) => Math.abs(b.selisih || 0) - Math.abs(a.selisih || 0)).slice(0, 5);
  const summaryLines = [
    `*RINGKASAN STO — ${accName}*`,
    `Periode: ${periodSummaryLabel} | Sesi: ${loadedSessions.length}/${matchingSessions.length} termuat${_dash.activePeriod ? ` | Ledger: ${_dash.activePeriod.periodId}` : ''}`,
    `${ledgerRowCount > 0 ? 'IRA vs Proyeksi Mutasi' : `Akurasi (${useUnitIra ? 'IRA Unit' : 'IRA Baris'})`}: ${iraVal !== null ? iraVal + '%' : (hasBlindMaskedRows ? 'Blind' : '–')}${ledgerRowCount > 0 && iraMasterVal !== null ? ` (vs Master ERP: ${iraMasterVal}%)` : ''} | Baris: ${countedRows}/${filtered.length} terhitung (${pendingRows} belum)`,
    `Perlu Ulang: ${recountRows}${unverifiedRecountRows ? ` (${unverifiedRecountRows} belum verif)` : ''} | Stok >=180h: ${aged180Rows}`,
    netSelisih !== null
      ? `Qty Fisik/Sistem: ${fmtNumId(totalFisik)} / ${fmtNumId(totalSistem)} (Selisih bersih: ${netSign}${fmtNumId(netSelisih)})`
      : `Qty Fisik: ${fmtNumId(totalFisik)} | Sistem: Tertutup (Blind Count)`
  ];
  if (topDiffRows.length) {
    summaryLines.push('Top Selisih:');
    topDiffRows.forEach((r, idx) => {
      const sSign = (r.selisih || 0) > 0 ? '+' : '';
      summaryLines.push(`${idx + 1}. ${r.kode} ${r.nama} @ ${r.lokasi}: Sis ${fmtNumId(r.sistem)} / Fis ${fmtNumId(r.fisik)} (${sSign}${fmtNumId(r.selisih)})`);
    });
  }
  _dash.lastSummaryText = summaryLines.join('\n');

  const datePanelHtml = dateSummaryList.length ? dateSummaryList.map(d => {
    const isAct = f.dateExact === d.key;
    const tot = Math.max(1, d.rowCount);
    const wMatch = (d.match / tot * 100).toFixed(1);
    const wMinor = (d.minor / tot * 100).toFixed(1);
    const wRecount = (d.recount / tot * 100).toFixed(1);
    const dIra = d.unmaskedCounted > 0 ? Math.round(((d.match + d.minor) / d.unmaskedCounted) * 1000) / 10 : null;
    const dNet = d.hasUnmasked ? (d.unmaskedFisik - d.totalSistem) : null;
    return `
      <button type="button" class="sto-rpt-panel-row ${isAct ? 'active' : ''}" data-act="dash-click" data-kind="dateExact" data-val="${esc(d.key)}">
        <div class="sto-rpt-panel-main">
          <div class="sto-rpt-panel-name tnum">${esc(d.label)} <span style="font-weight:500;color:var(--tx3)">· ${d.sessions.size} sesi · ${d.rowCount} baris</span></div>
          <div class="dash-date-bar" aria-hidden="true">
            <span style="width:${wMatch}%;background:var(--green)"></span>
            <span style="width:${wMinor}%;background:var(--blue)"></span>
            <span style="width:${wRecount}%;background:var(--warn)"></span>
          </div>
        </div>
        <div class="sto-rpt-panel-num">
          <b style="color:${dIra === null ? 'var(--tx3)' : (dIra >= 98 ? 'var(--green)' : (dIra >= 90 ? 'var(--warn)' : 'var(--err)'))}">${dIra !== null ? dIra + '% IRA' : (d.blindMaskedRows ? 'Blind' : '–')}</b>
          <span>${dNet === null ? 'Sistem tertutup' : `Selisih ${dNet > 0 ? '+' : ''}${fmtNumId(dNet)}`}</span>
        </div>
      </button>`;
  }).join('') : `<div style="padding:16px;font-size:12.5px;color:var(--tx3)">Tidak ada data tanggal STO untuk filter ini.</div>`;

  const topItemPanelHtml = itemSummaryList.length ? itemSummaryList.slice(0, 40).map(it => {
    const isAct = f.itemCode.toLowerCase() === it.kode.toLowerCase();
    const net = it.hasUnmasked ? (it.unmaskedFisik - it.totalSistem) : null;
    const sisDisp = it.hasUnmasked ? fmtNumId(it.totalSistem) : 'Tertutup';
    return `
      <button type="button" class="sto-rpt-panel-row ${isAct ? 'active' : ''}" data-act="dash-click" data-kind="itemToggle" data-val="${esc(it.kode)}">
        <div class="sto-rpt-panel-main">
          <div class="sto-rpt-panel-name"><span style="font-family:var(--fm)">${esc(it.kode)}</span> · ${esc(it.nama)}</div>
          <div class="sto-rpt-panel-detail">${it.rowCount} baris · ${it.dates.size} tgl STO · ${it.locations.size} lokasi</div>
        </div>
        <div class="sto-rpt-panel-num">
          <b>${fmtNumId(it.totalFisik)} / ${sisDisp}</b>
          <span style="color:${net === null || net === 0 ? 'var(--tx3)' : (net > 0 ? 'var(--blue)' : 'var(--warn)')}">${net === null ? 'Mode Blind' : `${it.diffCount ? it.diffCount + ' selisih · ' : ''}${net > 0 ? '+' : ''}${fmtNumId(net)}`}</span>
        </div>
      </button>`;
  }).join('') : `<div style="padding:16px;font-size:12.5px;color:var(--tx3)">Tidak ada item untuk filter ini.</div>`;

  const sortArrow = (col) => _dash.sortBy === col ? (_dash.sortDir === 'asc' ? ' ↑' : ' ↓') : '';
  const hasAnyFilter = !!(f.datePreset !== 'all' || f.dateExact || f.dateFrom || f.dateTo || (f.sessionStatus && f.sessionStatus !== 'all') || f.sessionId || f.itemCode || f.kategori || f.query || f.rowTab !== 'all' || f.lokasi || f.operator || f.rowCondition);

  const activeChips = [];
  if (f.dateExact) activeChips.push(`Tanggal: <b>${esc(dashFmtDateOnly(f.dateExact))}</b>`);
  else if (f.dateFrom || f.dateTo) activeChips.push(`Rentang: <b>${esc(f.dateFrom || '...')} – ${esc(f.dateTo || '...')}</b>`);
  else if (f.datePreset !== 'all') activeChips.push(`Periode: <b>${f.datePreset === 'today' ? 'Hari Ini' : (f.datePreset === '7d' ? '7 Hari' : '30 Hari')}</b>`);
  if (f.sessionStatus && f.sessionStatus !== 'all') {
    const stName = f.sessionStatus === 'final' ? 'Final (Selesai)' : (f.sessionStatus === 'shared' ? 'Sesi Bersama (Live)' : 'Draft');
    activeChips.push(`Status Sesi: <b>${stName}</b>`);
  }
  if (f.sessionId) activeChips.push(`Sesi tertentu`);
  if (f.itemCode) activeChips.push(`Item: <b>${esc(f.itemCode)}</b>`);
  if (f.kategori) activeChips.push(`Kategori: <b>${esc(f.kategori)}</b>`);
  if (f.lokasi) activeChips.push(`Lokasi: <b>${esc(rakLabel(f.lokasi))}</b>`);
  if (f.operator) activeChips.push(`Operator: <b>${esc(f.operator)}</b>`);
  const condNames = { selisih: 'Baris Berselisih', tagged: 'Memiliki No Tag STO', rakAdded: 'Temuan Lokasi Baru', newItem: 'Item Baru', moved: 'Pindah Lokasi', zeroFisik: 'Qty Fisik = 0', zeroSistem: 'Qty Sistem = 0', aged180: 'Stok Lama (≥180h)', unverifiedRecount: 'Ulang Belum Verifikasi' };
  if (f.rowCondition) activeChips.push(`Kondisi: <b>${esc(condNames[f.rowCondition] || f.rowCondition)}</b>`);
  if (q) activeChips.push(`Cari: <b>"${esc(f.query)}"</b>`);

  const dashTagSpotlightHtml = buildTagSpotlightHtml(filtered, f.query, { showSessionBtn: true });

  let bodyTableHtml = '';
  let mobileListHtml = '';
  let shownCount = 0;
  let totalModeCount = 0;

  if (_dash.viewMode === 'items') {
    totalModeCount = itemSummaryList.length;
    const shownItems = itemSummaryList.slice(0, _dash.limit);
    shownCount = shownItems.length;
    bodyTableHtml = shownItems.length ? `
      <table class="sto-rpt-table">
        <thead>
          <tr>
            <th class="num" style="width:44px">No</th>
            <th>Kode &amp; Nama Material</th>
            <th class="num">Baris / Tgl</th>
            <th>Lokasi (Dimana)</th>
            <th class="num">Total Sistem</th>
            <th class="num">Total Fisik</th>
            <th class="num">Selisih Bersih</th>
            <th>Status &amp; Terakhir STO</th>
            <th style="text-align:right">Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${shownItems.map((it, i) => {
            const net = it.hasUnmasked ? (it.unmaskedFisik - it.totalSistem) : null;
            const locArr = [...it.locations];
            const locTx = locArr.length > 3 ? `${locArr.slice(0, 3).join(', ')} (+${locArr.length - 3})` : (locArr.join(', ') || '-');
            const stColor = net === null ? 'var(--blue)' : (it.recountCount > 0 ? 'var(--warn)' : (it.diffCount > 0 ? 'var(--blue)' : 'var(--green)'));
            const stLabel = net === null ? 'Mode Blind (Live)' : (it.recountCount > 0 ? `${it.recountCount} perlu ulang` : (it.diffCount > 0 ? `${it.diffCount} selisih toleransi` : 'Sesuai semua'));
            return `<tr class="dash-table-clickrow" role="button" tabindex="0" aria-label="Lihat baris ${esc(it.kode)}" data-act="dash-click" data-kind="itemDrill" data-val="${esc(it.kode)}">
              <td class="num" style="color:var(--tx3)">${i + 1}</td>
              <td>
                <div class="sto-rpt-code">${esc(it.kode)}</div>
                <div class="sto-rpt-name">${esc(it.nama)}</div>
                ${it.spesifikasi || it.unit ? `<div class="sto-rpt-sub">${[esc(it.spesifikasi), esc(it.unit)].filter(Boolean).join(' · ')}</div>` : ''}
              </td>
              <td class="num"><b>${it.rowCount} baris</b><div class="sto-rpt-sub">${it.dates.size} tanggal</div></td>
              <td>${esc(locTx)}</td>
              <td class="num">${it.hasUnmasked ? fmtNumId(it.totalSistem) : '<span style="color:var(--tx3)">Tertutup</span>'}</td>
              <td class="num" style="font-weight:800">${fmtNumId(it.totalFisik)}</td>
              <td class="num" style="font-weight:800;color:${net === null ? 'var(--tx3)' : (net === 0 ? 'var(--green)' : (it.recountCount > 0 ? 'var(--warn)' : 'var(--blue)'))}">${net === null ? 'Tertutup' : `${net > 0 ? '+' : ''}${fmtNumId(net)}`}</td>
              <td>
                <div class="sto-rpt-status-tx" style="color:${stColor}">${esc(stLabel)}</div>
                <div class="sto-rpt-sub tnum">Terakhir: ${esc(it.lastDateLabel || '-')}</div>
              </td>
              <td style="text-align:right"><button type="button" class="dash-row-btn" data-act="dash-click" data-kind="itemDrill" data-val="${esc(it.kode)}" data-stop-prop="1">Lihat Baris</button></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>` : `<div style="padding:28px 16px;text-align:center;color:var(--tx3)">${invalidDateRange ? 'Rentang tanggal tidak valid ("Dari Tanggal" lebih besar dari "Sampai Tanggal").' : 'Tidak ada item yang cocok dengan filter saat ini.'}</div>`;

    mobileListHtml = shownItems.length ? shownItems.map(it => {
      const net = it.hasUnmasked ? (it.unmaskedFisik - it.totalSistem) : null;
      const icCls = net === null ? 'info' : (it.recountCount > 0 ? 'warn' : (it.diffCount > 0 ? 'info' : 'ok'));
      const icSvg = net === null ? SVG.info : (it.recountCount > 0 ? SVG.warn : (it.diffCount > 0 ? SVG.info : SVG.check));
      const stColor = net === null ? 'var(--blue)' : (it.recountCount > 0 ? 'var(--warn)' : (it.diffCount > 0 ? 'var(--blue)' : 'var(--green)'));
      const stLabel = net === null ? 'Mode Blind' : (it.recountCount > 0 ? `${it.recountCount} perlu ulang` : (it.diffCount > 0 ? `${it.diffCount} toleransi` : 'Sesuai semua'));
      const netTx = net === null ? 'Blind' : `${net > 0 ? '+' : ''}${fmtNumId(net)}`;
      return `<div class="mcard-row">
        <div class="mcard-3col">
          <div class="mcard-ic ${icCls}" aria-hidden="true">${icSvg}</div>
          <div class="mcard-main">
            <div class="mcard-code">${esc(it.kode)}</div>
            <div class="mcard-title">${esc(it.nama)}</div>
            <div class="mcard-sub">${it.rowCount} baris · ${it.dates.size} tgl · ${it.locations.size} lokasi · Terakhir ${esc(it.lastDateLabel || '-')}</div>
            <div class="mcard-sub">${it.hasUnmasked ? `Sis <strong>${fmtNumId(it.totalSistem)}</strong>` : 'Sis <strong>Tertutup</strong>'} · Fis <strong>${fmtNumId(it.totalFisik)}</strong>${it.unit ? ' ' + esc(it.unit) : ''}</div>
          </div>
          <div class="mcard-right">
            <div class="mcard-val" style="color:${stColor}">${esc(netTx)}</div>
            <div class="mcard-st" style="color:${stColor}">${esc(stLabel)}</div>
          </div>
        </div>
        <div class="mcard-acts">
          <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="itemDrill" data-val="${esc(it.kode)}">Lihat Baris</button>
        </div>
      </div>`;
    }).join('') : `<div style="padding:24px 16px;text-align:center;color:var(--tx3)">${invalidDateRange ? 'Rentang tanggal tidak valid ("Dari Tanggal" > "Sampai Tanggal").' : 'Tidak ada item yang cocok.'}</div>`;
  } else {
    totalModeCount = sortedRows.length;
    const shownRows = sortedRows.slice(0, _dash.limit);
    shownCount = shownRows.length;
    bodyTableHtml = `
      <table class="sto-rpt-table">
        <thead>
          <tr>
            <th class="num" style="width:44px">No</th>
            <th class="sortable" aria-sort="${_dash.sortBy === 'date' ? (_dash.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="dash-click" data-kind="sort" data-sort="date">Tanggal STO${sortArrow('date')}</button></th>
            <th class="sortable" aria-sort="${_dash.sortBy === 'material' ? (_dash.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="dash-click" data-kind="sort" data-sort="material">Material &amp; Batch${sortArrow('material')}</button></th>
            <th class="sortable" aria-sort="${_dash.sortBy === 'lokasi' ? (_dash.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="dash-click" data-kind="sort" data-sort="lokasi">Lokasi (Dimana)${sortArrow('lokasi')}</button></th>
            <th>Siapa &amp; Kapan</th>
            <th class="num sortable" aria-sort="${_dash.sortBy === 'sistem' ? (_dash.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="dash-click" data-kind="sort" data-sort="sistem">Sistem${sortArrow('sistem')}</button></th>
            <th class="num sortable" aria-sort="${_dash.sortBy === 'fisik' ? (_dash.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="dash-click" data-kind="sort" data-sort="fisik">Fisik${sortArrow('fisik')}</button></th>
            <th class="num sortable" aria-sort="${_dash.sortBy === 'selisih' ? (_dash.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="dash-click" data-kind="sort" data-sort="selisih">Selisih${sortArrow('selisih')}</button></th>
            <th>Status &amp; Baris</th>
          </tr>
        </thead>
        <tbody>
          ${shownRows.length ? shownRows.map((it, idx) => {
            const blind = !!it.blindMasked;
            const selTx = blind ? (it.hasValue ? 'Blind' : '–') : (!it.hasValue ? '–' : ((it.selisih > 0 ? '+' : '') + fmtNumId(it.selisih)));
            const pctTx = (blind || !it.hasValue || it.variancePercent === null) ? '' : `${it.variancePercent.toFixed(1)}%`;
            const whoTx = it.ops.length > 1
              ? it.ops.map(o => `${o.op}${o.qty !== null ? ' ' + fmtNumId(o.qty) : ''}`).join(' + ')
              : (it.opNames.join(', ') || (it.hasValue ? it.sessionOperator : 'Belum dihitung'));
            const timeTx = fmtShortTime(it.countedAt || it.sessionUpdatedAt);
            const locTags = [];
            if (it.lokasiAsal && it.lokasiAsal !== it.lokasi) locTags.push(`Pindah dari ${esc(it.lokasiAsal)}`);
            if (it.rakAdded) locTags.push('Temuan lokasi baru');
            if (it.isNewItem) locTags.push('Item baru');
            if (it.notFoundAtLoc) locTags.push('Tidak ditemukan di rak');
            const stSessionLbl = it.sessionStatus === 'draft' ? 'Draft · ' : (it.sessionStatus === 'shared' ? 'Bersama · ' : '');
            const subParts = [it.spesifikasi ? esc(it.spesifikasi) : '', it.batch ? `Batch: ${esc(it.batch)}` : '', it.tagNo ? `<span class="wk-tag-badge">🏷 ${esc(it.tagNo)}</span>` : '', it.unit ? esc(it.unit) : '', it.ageDays !== null ? `<span style="${it.isAged180 ? 'color:var(--warn);font-weight:700' : ''}">Umur ${it.ageDays}h</span>` : ''].filter(Boolean);
            return `<tr>
              <td class="num" style="color:var(--tx3)">${idx + 1}</td>
              <td>
                <div class="tnum" style="font-weight:700">${esc(it.sessionDateLabel)}</div>
                <div class="sto-rpt-sub">${stSessionLbl}${esc(it.sessionOperator || '-')}</div>
              </td>
              <td>
                <div class="sto-rpt-code">${esc(it.kode)}</div>
                <div class="sto-rpt-name">${esc(it.nama)}</div>
                ${subParts.length ? `<div class="sto-rpt-sub">${subParts.join(' · ')}</div>` : ''}
              </td>
              <td>
                <div style="font-weight:700">${esc(it.lokasi)}</div>
                ${locTags.length ? `<div class="sto-rpt-sub">${locTags.join(' · ')}</div>` : ''}
              </td>
              <td>
                <div><strong>${esc(whoTx)}</strong></div>
                ${timeTx ? `<div class="sto-rpt-sub tnum">${esc(timeTx)}</div>` : ''}
              </td>
              <td class="num">${blind ? '<span style="color:var(--tx3)">Tertutup</span>' : fmtNumId(it.sistem)}</td>
              <td class="num" style="font-weight:800">${it.hasValue ? fmtNumId(it.fisik) : '–'}</td>
              <td class="num" style="font-weight:800;color:${it.statusColor}">
                <div>${esc(selTx)}</div>
                ${pctTx ? `<div class="sto-rpt-sub">${esc(pctTx)}</div>` : ''}
              </td>
              <td>
                <div class="sto-rpt-status-tx" style="color:${it.statusColor}">${esc(it.statusLabel)}</div>
                ${it.recounted ? `<div class="sto-rpt-sub" style="color:var(--green);font-weight:700">✓ Hitung ulang${it.recountedBy ? ' (' + esc(it.recountedBy) + ')' : ''}</div>` : ''}
                ${it.reasonCode ? `<div class="sto-rpt-sub">Alasan: <b>${esc(it.reasonCode)}</b></div>` : ''}
                ${it.calcNote ? `<div class="sto-rpt-sub">${esc(it.calcNote)}</div>` : ''}
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
                  <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="itemDrill" data-val="${esc(it.kode)}">Filter Item</button>
                  <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="openSession" data-val="${esc(it.sessionId)}">Lihat Sesi</button>
                </div>
              </td>
            </tr>`;
          }).join('') : `<tr><td colspan="9" style="text-align:center;padding:28px 16px;color:var(--tx3)">${invalidDateRange ? 'Rentang tanggal tidak valid ("Dari Tanggal" lebih besar dari "Sampai Tanggal").' : (_dash.sessions.length ? 'Tidak ada baris STO yang cocok dengan filter saat ini.' : 'Belum ada sesi STO tersimpan untuk gudang ini.')}</td></tr>`}
        </tbody>
      </table>`;

    mobileListHtml = shownRows.length ? shownRows.map(it => {
      const blind = !!it.blindMasked;
      const selTx = blind ? (it.hasValue ? 'Blind' : '–') : (!it.hasValue ? '–' : ((it.selisih > 0 ? '+' : '') + fmtNumId(it.selisih)));
      const whoTx = it.ops.length > 1
        ? it.ops.map(o => `${o.op}${o.qty !== null ? ' ' + fmtNumId(o.qty) : ''}`).join(' + ')
        : (it.opNames.join(', ') || (it.hasValue ? it.sessionOperator : 'Belum dihitung'));
      const timeTx = fmtShortTime(it.countedAt || it.sessionUpdatedAt);
      const icCls = !it.hasValue ? 'idle' : (blind || it.statusKey === 'minor' ? 'info' : (it.statusKey === 'match' ? 'ok' : 'warn'));
      const icSvg = !it.hasValue
        ? '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/></svg>'
        : (blind || it.statusKey === 'minor' ? SVG.info : (it.statusKey === 'match' ? SVG.check : SVG.warn));
      const locFlags = [];
      if (it.lokasiAsal && it.lokasiAsal !== it.lokasi) locFlags.push(`asal ${esc(it.lokasiAsal)}`);
      if (it.rakAdded) locFlags.push('Temuan baru');
      if (it.isNewItem) locFlags.push('Item baru');
      if (it.notFoundAtLoc) locFlags.push('Tidak ditemukan di rak');
      const metaLine = [
        esc(it.lokasi) + (locFlags.length ? ` (${locFlags.join(', ')})` : ''),
        it.batch ? `Batch ${esc(it.batch)}` : '',
        esc(whoTx),
        timeTx ? esc(timeTx) : '',
        it.ageDays !== null ? `<span style="${it.isAged180 ? 'color:var(--warn);font-weight:700' : ''}">Umur ${it.ageDays}h</span>` : ''
      ].filter(Boolean).join(' · ');
      const extraNoteParts = [
        it.recounted ? '<span style="color:var(--green);font-weight:700">✓ Hitung ulang</span>' : '',
        it.reasonCode ? `Alasan: <b>${esc(it.reasonCode)}</b>` : '',
        it.calcNote ? esc(it.calcNote) : ''
      ].filter(Boolean);
      return `<div class="mcard-row">
        <div class="mcard-3col">
          <div class="mcard-ic ${icCls}" aria-hidden="true">${icSvg}</div>
          <div class="mcard-main">
            <div class="mcard-code">${esc(it.kode)} · <span style="font-family:var(--f);color:var(--tx3);font-weight:600">${esc(it.sessionDateLabel)}${it.sessionStatus === 'shared' ? ' · Bersama' : (it.sessionStatus === 'draft' ? ' · Draft' : '')}</span></div>
            <div class="mcard-title">${esc(it.nama)}</div>
            <div class="mcard-sub">${metaLine}</div>
            ${it.tagNo ? `<div class="mcard-sub" style="margin-top:3px"><span class="wk-tag-badge">🏷 ${esc(it.tagNo)}</span></div>` : ''}
            <div class="mcard-sub">${blind ? 'Sis <strong>Tertutup</strong>' : `Sis <strong>${fmtNumId(it.sistem)}</strong>`} → Fis <strong>${it.hasValue ? fmtNumId(it.fisik) : '–'}</strong>${it.unit ? ' ' + esc(it.unit) : ''}</div>
            ${extraNoteParts.length ? `<div class="mcard-sub">${extraNoteParts.join(' · ')}</div>` : ''}
          </div>
          <div class="mcard-right">
            <div class="mcard-val" style="color:${it.statusColor}">${esc(selTx)}</div>
            <div class="mcard-st" style="color:${it.statusColor}">${esc(it.statusLabel)}</div>
          </div>
        </div>
        <div class="mcard-acts">
          <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="itemDrill" data-val="${esc(it.kode)}">Filter Item</button>
          <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="openSession" data-val="${esc(it.sessionId)}">Lihat Sesi</button>
        </div>
      </div>`;
    }).join('') : `<div style="padding:24px 16px;text-align:center;color:var(--tx3)">${invalidDateRange ? 'Rentang tanggal tidak valid ("Dari Tanggal" > "Sampai Tanggal").' : 'Tidak ada baris STO yang cocok.'}</div>`;
  }

  const hasMore = totalModeCount > shownCount;
  const footHtml = `
    <div class="sto-rpt-foot">
      <span>Menampilkan <b class="tnum">${shownCount}</b> dari <b class="tnum">${totalModeCount}</b> ${_dash.viewMode === 'items' ? 'item unik' : 'baris STO'}</span>
      ${hasMore ? `<button type="button" class="btn btn-secondary btn-sm" data-act="dash-click" data-kind="limit" data-val="${totalModeCount}">Tampilkan Semua (${totalModeCount})</button>` : ''}
    </div>`;

  const loadNoticeHtml = _dash.loadingRows ? `
    <div class="dash-load-notice">
      <span>${SVG.loader} Memuat rincian baris sesi STO... (${_dash.loadDone}/${_dash.loadTotal} sesi)</span>
    </div>` : (unloadedCount > 0 ? `
    <div class="dash-load-notice">
      <span>Baru dimuat <b>${loadedSessions.length}</b> dari <b>${matchingSessions.length}</b> sesi pada periode ini (${unloadedCount} sesi lebih lama belum dimuat).</span>
      <button type="button" class="btn btn-secondary btn-sm" data-act="dash-load-all">Muat Semua Sesi (${unloadedCount})</button>
    </div>` : '');

  const iraVerdict = iraVal === null
    ? (hasBlindMaskedRows ? 'Mode Blind aktif saat sesi berjalan' : 'Belum ada baris dihitung pada filter ini')
    : (iraVal >= 98 ? 'Target akurasi ≥98% tercapai' : (iraVal >= 90 ? 'Mendekati target 98% — periksa selisih' : 'Di bawah target 98% — wajib hitung ulang'));

  const isPresetAll = f.datePreset === 'all' && !f.dateExact && !f.dateFrom && !f.dateTo;
  const periodTabsHtml = `
    <div class="sto-rpt-tabs" role="tablist" aria-label="Periode cepat tanggal STO">
      <button type="button" role="tab" aria-selected="${isPresetAll}" class="sto-rpt-tab ${isPresetAll ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="all">Semua Tanggal</button>
      <button type="button" role="tab" aria-selected="${f.datePreset === 'today'}" class="sto-rpt-tab ${f.datePreset === 'today' ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="today">Hari Ini</button>
      <button type="button" role="tab" aria-selected="${f.datePreset === '7d'}" class="sto-rpt-tab ${f.datePreset === '7d' ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="7d">7 Hari</button>
      <button type="button" role="tab" aria-selected="${f.datePreset === '30d'}" class="sto-rpt-tab ${f.datePreset === '30d' ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="30d">30 Hari</button>
    </div>`;

  const invalidDateNotice = invalidDateRange ? `
    <div class="error-box">
      <h4>${SVG.warn} Rentang tanggal tidak valid</h4>
      <div style="font-size:12.5px">Tanggal "Dari Tanggal" (${esc(dashFmtDateOnly(f.dateFrom))}) lebih besar dari "Sampai Tanggal" (${esc(dashFmtDateOnly(f.dateTo))}). Ubah tanggal atau <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="clearDates">Reset Rentang</button>.</div>
    </div>` : '';

  const blindNoticeHtml = (hasBlindMaskedSession || hasBlindMaskedRows) ? `
    <div class="dash-load-notice">
      <span>${SVG.info} Sesi live berstatus <b>Blind Count</b> menyembunyikan Qty Sistem, Selisih, dan IRA hingga sesi diselesaikan (Final).</span>
    </div>` : '';

  const proj = _dash.mutProjection;
  const mutTotals = proj ? proj.dailyTotals : { activeCount: 0, todayCount: 0, pendingCount: 0, inQty: 0, outQty: 0, moveQty: 0, rejectQty: 0 };
  const topMovers = proj ? (proj.topMovers || []) : [];
  const negativeBins = proj ? (proj.negativeBins || []) : [];
  const catSummary = proj ? (proj.byCategory || []) : [];
  const isAdmin = appState.auth && appState.auth.role === 'admin';
  const periodCode = (_dash.activePeriod && _dash.activePeriod.periodId) || '';

  const opsCardHtml = `
    <div class="dash-ops-card">
      <div class="dash-ops-head">
        <div>
          <div class="dash-chart-title">Arus Mutasi Harian &amp; Anomali Stok${periodCode ? ` · <span class="tnum">${esc(periodCode)}</span>` : ''}</div>
          <div class="dash-chart-readout">Hari ini <b>${mutTotals.todayCount}</b> catatan · Periode aktif <b>${mutTotals.activeCount}</b> transaksi${mutTotals.pendingCount ? ` · <span style="color:var(--warn)">${mutTotals.pendingCount} menunggu sinyal</span>` : ''}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary btn-sm" style="width:auto" data-page="page-mutasi">Buka Buku Mutasi</button>
          ${isAdmin && _dash.warehouseKey ? `<button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-close-period" data-sheet="${esc(_dash.warehouseKey)}">Tutup Periode</button>` : ''}
        </div>
      </div>

      <div class="mut-kpi-strip" style="margin-bottom:12px">
        <div class="mut-kpi ok"><span>Masuk (IN)</span><b class="tnum">+${fmtNumId(mutTotals.inQty)}</b></div>
        <div class="mut-kpi info"><span>Keluar (OUT)</span><b class="tnum">-${fmtNumId(mutTotals.outQty)}</b></div>
        <div class="mut-kpi warn"><span>Pindah Rak</span><b class="tnum">${fmtNumId(mutTotals.moveQty)}</b></div>
        <div class="mut-kpi bad"><span>Rusak / Retur</span><b class="tnum">-${fmtNumId(mutTotals.rejectQty)}</b></div>
      </div>

      <div class="sto-rpt-panels" style="margin-bottom:0">
        <div class="sto-rpt-panel">
          <div class="sto-rpt-panel-head">
            <h3>Top Movers (Prioritas Cycle Count)</h3>
            <span class="sto-rpt-panel-sub">${topMovers.length} SKU paling aktif bergerak</span>
          </div>
          <div class="sto-rpt-panel-list">
            ${topMovers.length ? topMovers.map(tm => `
              <div class="sto-rpt-panel-row dash-ops-row">
                <div class="sto-rpt-panel-main">
                  <div class="sto-rpt-panel-name"><span style="font-family:var(--fm)">${esc(tm.code)}</span> · ${esc(tm.name || '-')}</div>
                  <div class="sto-rpt-panel-detail tnum">${tm.mutCount} transaksi · +${fmtNumId(tm.inQty)} IN / -${fmtNumId(tm.outQty)} OUT${tm.moveQty ? ` / ${fmtNumId(tm.moveQty)} MOVE` : ''}${tm.rejectQty ? ` / -${fmtNumId(tm.rejectQty)} RUSAK` : ''}</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap">
                  <button type="button" class="dash-row-btn" data-act="open-stock-card" data-code="${esc(tm.code)}" data-sheet="${esc(_dash.warehouseKey)}">Kartu Stok</button>
                  <button type="button" class="dash-row-btn" data-act="dash-cycle-sku" data-code="${esc(tm.code)}" data-sheet="${esc(_dash.warehouseKey)}">Cycle Count</button>
                </div>
              </div>
            `).join('') : `<div style="padding:14px 16px;font-size:12.5px;color:var(--tx3)">Belum ada aktivitas mutasi harian pada periode ini.</div>`}
          </div>
        </div>

        <div class="sto-rpt-panel">
          <div class="sto-rpt-panel-head">
            <h3>Anomali &amp; Arus per Kategori</h3>
            <span class="sto-rpt-panel-sub">${negativeBins.length} proyeksi negatif · ${catSummary.length} kategori</span>
          </div>
          <div class="sto-rpt-panel-list">
            ${negativeBins.length ? negativeBins.slice(0, 6).map(nb => `
              <div class="sto-rpt-panel-row dash-anom-neg">
                <div class="sto-rpt-panel-main">
                  <div class="sto-rpt-panel-name" style="color:var(--err)"><span style="font-family:var(--fm)">${esc(nb.code)}</span> @ ${esc(nb.lokasi || '-')}</div>
                  <div class="sto-rpt-panel-detail tnum">Master ${fmtNumId(nb.masterQty)} · Delta ${nb.netDelta > 0 ? '+' : ''}${fmtNumId(nb.netDelta)} → Proyeksi <b>${fmtNumId(nb.projectedQty)}</b></div>
                </div>
                <button type="button" class="dash-row-btn" data-act="open-stock-card" data-code="${esc(nb.code)}" data-batch="${esc(nb.batch || '')}" data-lokasi="${esc(nb.lokasi || '')}" data-sheet="${esc(_dash.warehouseKey)}">Cek Kartu</button>
              </div>
            `).join('') : ''}
            ${catSummary.length ? catSummary.slice(0, 6).map(cs => `
              <button type="button" class="sto-rpt-panel-row ${f.kategori === cs.kategori ? 'active' : ''}" data-act="dash-filter-cat" data-cat="${esc(cs.kategori === 'Tanpa Kategori' ? '' : cs.kategori)}">
                <div class="sto-rpt-panel-main">
                  <div class="sto-rpt-panel-name">${esc(cs.kategori)}</div>
                  <div class="sto-rpt-panel-detail tnum">${cs.count} mutasi</div>
                </div>
                <div class="sto-rpt-panel-num tnum">
                  <b>+${fmtNumId(cs.inQty)} / -${fmtNumId(cs.outQty)}</b>
                  <span>${cs.moveQty ? fmtNumId(cs.moveQty) + ' pindah' : 'Aktif'}</span>
                </div>
              </button>
            `).join('') : (!negativeBins.length ? `<div style="padding:14px 16px;font-size:12.5px;color:var(--tx3)">Tidak ada anomali stok proyeksi negatif saat ini.</div>` : '')}
          </div>
        </div>
      </div>
    </div>`;

  const dashAdvFilterCount =
    (((f.datePreset && f.datePreset !== 'all') || f.dateExact || f.dateFrom || f.dateTo) ? 1 : 0) +
    ((f.sessionStatus && f.sessionStatus !== 'all') ? 1 : 0) +
    (f.sessionId ? 1 : 0) +
    (f.itemCode ? 1 : 0) +
    (f.kategori ? 1 : 0) +
    (f.lokasi ? 1 : 0) +
    (f.operator ? 1 : 0) +
    (f.rowCondition ? 1 : 0) +
    ((f.rowTab && f.rowTab !== 'all' && f.rowTab !== 'diff') ? 1 : 0);

  const dashTopHtml = `
    <div class="dash-hero">
      <div class="dash-hero-top">
        <div style="min-width:0;flex:1">
          <div class="dash-hero-kicker">Dashboard Operasional &amp; Analitik Gudang</div>
          <div class="dash-hero-title">${esc(accName)}</div>
          <div class="dash-hero-meta">
            <span><b class="tnum">${_dash.sessions.length}</b> sesi tersimpan</span>
            <span aria-hidden="true">·</span>
            <span><b class="tnum">${loadedSessions.length}</b> termuat (<b class="tnum">${flatRows.length}</b> baris)</span>
            <span aria-hidden="true">·</span>
            <span class="tnum"><b>Toleransi:</b> ${esc(getTol(appState.config.tolerancePercent))}%</span>
            ${periodCode ? `<span aria-hidden="true">·</span><span class="tnum"><b>Periode:</b> ${esc(periodCode)}</span>` : ''}
          </div>
        </div>
        <div class="dash-hero-actions">
          <select class="field-input dash-head-select" aria-label="Pilih gudang" data-change="dash-warehouse">${accOptionsHtml}</select>
          <button type="button" class="dash-hero-btn" data-act="dash-refresh">Refresh</button>
          <button type="button" class="dash-hero-btn primary" data-act="dash-copy" aria-label="Salin ringkasan STO" title="Salin ringkasan STO">Salin</button>
          <button type="button" class="dash-hero-btn" data-act="dash-export-reconcile">Rekonsiliasi ERP</button>
          <button type="button" class="dash-hero-btn" data-act="dash-export-excel">Excel</button>
          <button type="button" class="dash-hero-btn" data-act="dash-export-pdf">PDF</button>
        </div>
      </div>

      <div class="dash-hero-main">
        <div>
          <div class="dash-hero-focal-lbl">${ledgerRowCount > 0 ? 'IRA vs Proyeksi Mutasi' : (useUnitIra ? 'Akurasi Unit (IRA)' : 'Akurasi Baris (IRA)')} · ${esc(periodSummaryLabel)}</div>
          <div class="dash-hero-ira">${iraVal !== null ? iraVal + '%' : (hasBlindMaskedRows ? 'Blind' : '–')}</div>
          <div class="dash-hero-ira-tag">${esc(iraVerdict)}${ledgerRowCount > 0 && iraMasterVal !== null ? ` · vs Master ERP: ${iraMasterVal}%` : ''}</div>
        </div>
        <div class="dash-hero-metrics">
          <div>
            <div class="dash-hero-m-lbl">Baris Terhitung</div>
            <div class="dash-hero-m-val">${countedRows} / ${filtered.length}</div>
            <div class="dash-hero-m-sub">${pendingRows} belum · ${uniqueDatesSet.size} tgl</div>
          </div>
          <div>
            <div class="dash-hero-m-lbl">Perlu Hitung Ulang</div>
            <div class="dash-hero-m-val">${netSelisih === null && hasBlindMaskedRows ? 'Tertutup' : `${recountRows} baris`}</div>
            <div class="dash-hero-m-sub">${netSelisih === null && hasBlindMaskedRows ? 'Mode Blind aktif' : (unverifiedRecountRows ? `${unverifiedRecountRows} belum verif` : 'Terpantau')}</div>
          </div>
          <div>
            <div class="dash-hero-m-lbl">${ledgerRowCount > 0 ? 'Selisih vs Proyeksi' : 'Selisih Bersih'}</div>
            <div class="dash-hero-m-val">${netSelisih === null ? 'Tertutup' : `${esc(netSign)}${fmtNumId(netSelisih)}`}</div>
            <div class="dash-hero-m-sub">${hasUnmaskedSistem ? `Fis ${fmtNumId(totalFisik)} / ${ledgerRowCount > 0 ? 'Proj' : 'Sis'} ${fmtNumId(totalSistem)}` : `Fis ${fmtNumId(totalFisik)} / Sis Tertutup`}</div>
          </div>
          <div>
            <div class="dash-hero-m-lbl">Mutasi &amp; Stok Lama</div>
            <div class="dash-hero-m-val">${mutTotals.activeCount} mutasi</div>
            <div class="dash-hero-m-sub">${aged180Rows} stok ≥180h · ${negativeBins.length} anomali</div>
          </div>
        </div>
      </div>
    </div>

    ${_dash.error ? `<div class="error-box"><h4>${SVG.warn} Catatan</h4><div style="font-size:12.5px">${esc(_dash.error)}</div></div>` : ''}
    ${invalidDateNotice}
    ${blindNoticeHtml}
    ${loadNoticeHtml}
    <div data-dash-zone="ops-card">${opsCardHtml}</div>

    <div class="dash-chart-card">
      <div class="dash-chart-head">
        <div style="min-width:0;flex:1">
          <div class="dash-chart-title">${_dash.chartMode === 'diff' ? 'Beban Selisih &amp; Umur Stok ≥180 Hari per Tanggal STO' : 'Tren Akurasi Baris (IRA %) per Tanggal STO'}</div>
          <div class="dash-chart-readout" id="dash-chart-callout">${esc(_dash.chartDefaultCallout)}</div>
        </div>
        <div class="sto-rpt-tabs" role="tablist" aria-label="Mode grafik tren STO">
          <button type="button" role="tab" aria-selected="${_dash.chartMode !== 'diff'}" class="sto-rpt-tab ${_dash.chartMode !== 'diff' ? 'active' : ''}" data-act="dash-click" data-kind="chartMode" data-val="ira">Tren Akurasi (IRA %)</button>
          <button type="button" role="tab" aria-selected="${_dash.chartMode === 'diff'}" class="sto-rpt-tab ${_dash.chartMode === 'diff' ? 'active' : ''}" data-act="dash-click" data-kind="chartMode" data-val="diff">Beban Selisih &amp; Umur</button>
        </div>
      </div>
      <div class="dash-chart-svg-wrap">${trendSvgHtml}</div>
      <div class="dash-chart-foot">
        <div class="dash-chart-legend">
          ${_dash.chartMode !== 'diff'
            ? `<span><i class="dash-chart-dot" style="background:var(--blue)"></i>IRA Aktual</span><span><i class="dash-chart-dash"></i>Target ≥98%</span>`
            : `<span><i class="dash-chart-dot" style="background:var(--warn)"></i>Baris Selisih &amp; Ulang</span><span><i class="dash-chart-dash" style="border-top-color:var(--violet)"></i>Stok ≥180 Hari</span>`}
        </div>
        ${periodTabsHtml}
      </div>
    </div>`;

  const dashMobActionsHtml = `
    <button type="button" class="dash-mobile-filter-btn ${f.rowTab === 'diff' ? 'on' : ''}" data-act="dash-click" data-kind="rowTab" data-val="${f.rowTab === 'diff' ? 'all' : 'diff'}" aria-pressed="${f.rowTab === 'diff' ? 'true' : 'false'}">Selisih (${tabCounts.diff})</button>
    <button type="button" id="dash-mobile-filter-btn" class="dash-mobile-filter-btn ${(_dash.mobileFilterOpen || dashAdvFilterCount > 0) ? 'on' : ''}" data-act="dash-toggle-mobile-filter" aria-expanded="${_dash.mobileFilterOpen ? 'true' : 'false'}">Filter${dashAdvFilterCount > 0 ? ` (${dashAdvFilterCount})` : ''}</button>`;

  const dashAdvSec1Html = `
    <div class="dash-filter-lbl">
      <span>1. Filter per Tanggal &amp; Sesi STO</span>
      <span style="font-size:12px;font-weight:600;color:var(--tx3)">Periode aktif: <b style="color:var(--tx)">${esc(periodSummaryLabel)}</b></span>
    </div>
    <div class="dash-filter-grid">
      <div>
        <label class="dash-field-lbl" for="dash-f-dateexact">Pilih Tanggal STO</label>
        <select id="dash-f-dateexact" class="field-input" data-change="dash-filter" data-filter-key="dateExact">
          <option value="">Semua Tanggal (${allDateList.length})</option>
          ${allDateList.map(d => `<option value="${esc(d.key)}" ${f.dateExact === d.key ? 'selected' : ''}>${esc(d.label)} (${d.sessionCount} sesi)</option>`).join('')}
        </select>
      </div>
      <div>
        <label class="dash-field-lbl" for="dash-f-from">Dari Tanggal</label>
        <input type="date" id="dash-f-from" class="field-input" value="${esc(f.dateFrom)}" data-change="dash-filter" data-filter-key="dateFrom">
      </div>
      <div>
        <label class="dash-field-lbl" for="dash-f-to">Sampai Tanggal</label>
        <input type="date" id="dash-f-to" class="field-input" value="${esc(f.dateTo)}" data-change="dash-filter" data-filter-key="dateTo">
      </div>
      <div>
        <label class="dash-field-lbl" for="dash-f-status">Status Sesi</label>
        <select id="dash-f-status" class="field-input" data-change="dash-filter" data-filter-key="sessionStatus">
          <option value="all" ${!f.sessionStatus || f.sessionStatus === 'all' ? 'selected' : ''}>Semua Status (Final + Live)</option>
          <option value="final" ${f.sessionStatus === 'final' ? 'selected' : ''}>Hanya Final (Selesai)</option>
          <option value="draft" ${f.sessionStatus === 'draft' ? 'selected' : ''}>Hanya Draft</option>
          <option value="shared" ${f.sessionStatus === 'shared' ? 'selected' : ''}>Hanya Sesi Bersama (Live)</option>
        </select>
      </div>
      <div>
        <label class="dash-field-lbl" for="dash-f-session">Pilih Sesi STO</label>
        <select id="dash-f-session" class="field-input" data-change="dash-filter" data-filter-key="sessionId">
          <option value="">Semua Sesi (${sessionDropdownList.length})</option>
          ${sessionDropdownList.map(s => `<option value="${esc(s.sessionId)}" ${f.sessionId === s.sessionId ? 'selected' : ''}>${esc(fmtTs(s.updatedAt))} · ${esc(s.operator || '-')}${s.status === 'shared' ? ' (Bersama Live)' : (s.status === 'draft' ? ' (Draft)' : '')}</option>`).join('')}
        </select>
      </div>
    </div>`;

  const dashAdvItemHtml = `
    <label class="dash-field-lbl" for="dash-f-item">Pilih Item (Material)</label>
    <select id="dash-f-item" class="field-input" data-change="dash-filter" data-filter-key="itemCode" data-skip-autoload="1">
      <option value="">Semua Item (${allItemsOpt.length})</option>
      ${allItemsOpt.map(it => `<option value="${esc(it.code)}" ${f.itemCode.toLowerCase() === it.code.toLowerCase() ? 'selected' : ''}>${esc(it.code)} — ${esc(it.name)} (${it.count})</option>`).join('')}
    </select>`;

  const dashAdvLokasiHtml = `
    <label class="dash-field-lbl" for="dash-f-lokasi">Lokasi / Rak (per Baris)</label>
    <select id="dash-f-lokasi" class="field-input" data-change="dash-filter" data-filter-key="lokasi" data-skip-autoload="1">
      <option value="">Semua Lokasi (${allLocsOpt.length})</option>
      ${allLocsOpt.map(l => `<option value="${esc(l.key)}" ${f.lokasi === l.key ? 'selected' : ''}>${esc(l.label)} (${l.count})</option>`).join('')}
    </select>`;

  const dashAdvOperatorHtml = `
    <label class="dash-field-lbl" for="dash-f-operator">Operator (per Baris)</label>
    <select id="dash-f-operator" class="field-input" data-change="dash-filter" data-filter-key="operator" data-skip-autoload="1">
      <option value="">Semua Operator (${allOpsOpt.length})</option>
      ${allOpsOpt.map(op => `<option value="${esc(op)}" ${f.operator.toLowerCase() === op.toLowerCase() ? 'selected' : ''}>${esc(op)}</option>`).join('')}
    </select>`;

  const dashAdvKategoriHtml = `
    <label class="dash-field-lbl" for="dash-f-kategori">Kategori</label>
    <select id="dash-f-kategori" class="field-input" data-change="dash-filter" data-filter-key="kategori" data-skip-autoload="1">
      <option value="">Semua Kategori (${allCatsOpt.length})</option>
      ${allCatsOpt.map(c => `<option value="${esc(c)}" ${f.kategori.toLowerCase() === c.toLowerCase() ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select>`;

  const dashAdvCondHtml = `
    <label class="dash-field-lbl" for="dash-f-cond">Kondisi Baris</label>
    <select id="dash-f-cond" class="field-input" data-change="dash-filter" data-filter-key="rowCondition" data-skip-autoload="1">
      <option value="">Semua Kondisi Baris</option>
      <option value="selisih" ${f.rowCondition === 'selisih' ? 'selected' : ''}>Hanya Baris Berselisih</option>
      <option value="tagged" ${f.rowCondition === 'tagged' ? 'selected' : ''}>Memiliki No Tag STO</option>
      <option value="rakAdded" ${f.rowCondition === 'rakAdded' ? 'selected' : ''}>Temuan Lokasi Baru</option>
      <option value="newItem" ${f.rowCondition === 'newItem' ? 'selected' : ''}>Item Baru (Luar Master)</option>
      <option value="moved" ${f.rowCondition === 'moved' ? 'selected' : ''}>Pindah Lokasi</option>
      <option value="zeroFisik" ${f.rowCondition === 'zeroFisik' ? 'selected' : ''}>Qty Fisik = 0</option>
      <option value="zeroSistem" ${f.rowCondition === 'zeroSistem' ? 'selected' : ''}>Qty Sistem = 0</option>
      <option value="aged180" ${f.rowCondition === 'aged180' ? 'selected' : ''}>Stok Lama (≥180 hari)</option>
      <option value="unverifiedRecount" ${f.rowCondition === 'unverifiedRecount' ? 'selected' : ''}>Wajib Ulang Belum Verifikasi</option>
    </select>`;

  const dashAdvSec3Html = `
    <div class="sto-rpt-tabs" role="tablist" aria-label="Status per baris STO">
      <button type="button" role="tab" aria-selected="${f.rowTab === 'all'}" class="sto-rpt-tab ${f.rowTab === 'all' ? 'active' : ''}" data-act="dash-click" data-kind="rowTab" data-val="all">Semua Baris (${tabCounts.all})</button>
      <button type="button" role="tab" aria-selected="${f.rowTab === 'diff'}" class="sto-rpt-tab ${f.rowTab === 'diff' ? 'active' : ''}" data-act="dash-click" data-kind="rowTab" data-val="diff">Selisih (${tabCounts.diff})</button>
      <button type="button" role="tab" aria-selected="${f.rowTab === 'recount'}" class="sto-rpt-tab ${f.rowTab === 'recount' ? 'active' : ''}" data-act="dash-click" data-kind="rowTab" data-val="recount">Perlu Ulang (${tabCounts.recount})</button>
      <button type="button" role="tab" aria-selected="${f.rowTab === 'match'}" class="sto-rpt-tab ${f.rowTab === 'match' ? 'active' : ''}" data-act="dash-click" data-kind="rowTab" data-val="match">Sesuai (${tabCounts.match})</button>
      <button type="button" role="tab" aria-selected="${f.rowTab === 'pending'}" class="sto-rpt-tab ${f.rowTab === 'pending' ? 'active' : ''}" data-act="dash-click" data-kind="rowTab" data-val="pending">Belum (${tabCounts.pending})</button>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
      <div class="sto-rpt-tabs" role="tablist" aria-label="Mode tampilan dashboard">
        <button type="button" role="tab" aria-selected="${_dash.viewMode === 'rows'}" class="sto-rpt-tab ${_dash.viewMode === 'rows' ? 'active' : ''}" data-act="dash-click" data-kind="viewMode" data-val="rows">Tampilan Per Baris</button>
        <button type="button" role="tab" aria-selected="${_dash.viewMode === 'items'}" class="sto-rpt-tab ${_dash.viewMode === 'items' ? 'active' : ''}" data-act="dash-click" data-kind="viewMode" data-val="items">Rekap Per Item</button>
      </div>
      ${hasAnyFilter ? `<button type="button" class="btn btn-secondary btn-sm" style="width:auto;margin-top:0" data-act="dash-reset">Reset Semua Filter</button>` : ''}
    </div>`;

  const dashResultsHtml = `
    ${activeChips.length ? `
      <div class="sto-rpt-active-bar">
        <span>Filter aktif: ${activeChips.join(' · ')} (${filtered.length} baris ditemukan)</span>
        <button type="button" class="btn btn-secondary btn-sm" data-act="dash-reset">Reset Filter</button>
      </div>` : ''}
    ${dashTagSpotlightHtml}
    <div class="sto-rpt-panels">
      <div class="sto-rpt-panel">
        <div class="sto-rpt-panel-head">
          <h3>Ringkasan per Tanggal STO</h3>
          <span class="sto-rpt-panel-sub">${dateSummaryList.length} tanggal · ketuk untuk filter</span>
        </div>
        <div class="sto-rpt-panel-list">${datePanelHtml}</div>
      </div>
      <div class="sto-rpt-panel">
        <div class="sto-rpt-panel-head">
          <h3>Ringkasan per Item (Prioritas Selisih)</h3>
          <span class="sto-rpt-panel-sub">${itemSummaryList.length} item · ketuk untuk filter</span>
        </div>
        <div class="sto-rpt-panel-list">${topItemPanelHtml}</div>
      </div>
    </div>
    <div class="mobile-cards-wrap">
      <div class="list-card">${mobileListHtml}${footHtml}</div>
    </div>
    <div class="desktop-table-wrap">
      <div class="data-table-scroll">
        ${bodyTableHtml}
        ${footHtml}
      </div>
    </div>`;

  const zTop = root.querySelector('[data-dash-zone="top"]');
  const zMob = root.querySelector('[data-dash-zone="mob-actions"]');
  const zAdv = document.getElementById('dash-filter-advanced');
  const zSec1 = root.querySelector('[data-dash-zone="adv-sec1"]');
  const zItem = root.querySelector('[data-dash-zone="adv-item"]');
  const zLok = root.querySelector('[data-dash-zone="adv-lokasi"]');
  const zOp = root.querySelector('[data-dash-zone="adv-operator"]');
  const zKat = root.querySelector('[data-dash-zone="adv-kategori"]');
  const zCond = root.querySelector('[data-dash-zone="adv-cond"]');
  const zSec3 = root.querySelector('[data-dash-zone="adv-sec3"]');
  const zRes = root.querySelector('[data-dash-zone="results"]');
  const mobInp = document.getElementById('dash-f-search-mob');
  const deskInp = document.getElementById('dash-f-search');

  if (zTop && zMob && zAdv && zSec1 && zItem && zLok && zOp && zKat && zCond && zSec3 && zRes && mobInp && deskInp) {
    if (!zTop.contains(document.activeElement)) zTop.innerHTML = dashTopHtml;
    zMob.innerHTML = dashMobActionsHtml;
    zAdv.classList.toggle('is-open', !!_dash.mobileFilterOpen);
    if (!zSec1.contains(document.activeElement)) zSec1.innerHTML = dashAdvSec1Html;
    if (!zItem.contains(document.activeElement)) zItem.innerHTML = dashAdvItemHtml;
    if (!zLok.contains(document.activeElement)) zLok.innerHTML = dashAdvLokasiHtml;
    if (!zOp.contains(document.activeElement)) zOp.innerHTML = dashAdvOperatorHtml;
    if (!zKat.contains(document.activeElement)) zKat.innerHTML = dashAdvKategoriHtml;
    if (!zCond.contains(document.activeElement)) zCond.innerHTML = dashAdvCondHtml;
    zSec3.innerHTML = dashAdvSec3Html;
    if (document.activeElement !== mobInp && mobInp.value !== (f.query || '')) mobInp.value = f.query || '';
    if (document.activeElement !== deskInp && deskInp.value !== (f.query || '')) deskInp.value = f.query || '';
    zRes.innerHTML = dashResultsHtml;
    return;
  }

  root.innerHTML = `
    <div data-dash-zone="top">${dashTopHtml}</div>
    <div class="dash-filter-card">
      <div class="dash-mobile-bar">
        <div class="dash-search-wrap">
          <input type="text" id="dash-f-search-mob" class="field-input" aria-label="Cari No Tag STO, kode, nama, atau batch" placeholder="Cari No Tag STO, kode, batch..." value="${esc(f.query)}"
            autocomplete="off" autocorrect="off" spellcheck="false" data-dash-search="1" data-input="dash-search">
        </div>
        <span data-dash-zone="mob-actions" style="display:contents">${dashMobActionsHtml}</span>
      </div>
      <div id="dash-filter-advanced" class="dash-filter-advanced ${_dash.mobileFilterOpen ? 'is-open' : ''}">
        <div class="dash-filter-section" data-dash-zone="adv-sec1">${dashAdvSec1Html}</div>
        <div class="dash-filter-section">
          <div class="dash-filter-lbl"><span>2. Filter per Item &amp; 3. Filter per Baris</span></div>
          <div class="dash-filter-grid">
            <div data-dash-zone="adv-item">${dashAdvItemHtml}</div>
            <div class="dash-mobile-search-desktop-only">
              <label class="dash-field-lbl" for="dash-f-search">Cari No Tag / Item / Batch</label>
              <input type="text" id="dash-f-search" class="field-input" placeholder="Cari No Tag STO, kode, nama, batch..." value="${esc(f.query)}"
                autocomplete="off" autocorrect="off" spellcheck="false" data-dash-search="1" data-input="dash-search">
            </div>
            <div data-dash-zone="adv-lokasi">${dashAdvLokasiHtml}</div>
            <div data-dash-zone="adv-operator">${dashAdvOperatorHtml}</div>
            <div data-dash-zone="adv-kategori">${dashAdvKategoriHtml}</div>
            <div data-dash-zone="adv-cond">${dashAdvCondHtml}</div>
          </div>
        </div>
        <div class="dash-filter-section" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between" data-dash-zone="adv-sec3">${dashAdvSec3Html}</div>
      </div>
    </div>
    <div data-dash-zone="results">${dashResultsHtml}</div>`;
}

async function dashExportExcel() {
  const rows = _dash.lastFilteredItems || [];
  if (!rows.length) {
    showToast('Tidak ada baris data terfilter untuk diexport', 'error');
    return;
  }
  if (!(await ensureXlsxReady())) {
    showToast('Library Excel gagal dimuat. Periksa koneksi lalu coba lagi.', 'error');
    return;
  }
  const acc = dashAccountByKey(_dash.warehouseKey);
  const accName = acc ? acc.name : _dash.warehouseKey;
  const rawAoa = [
    [appState.config.company || APP_NAME],
    ['Dashboard Analitik STO — Export Data Terfilter'],
    ['Gudang', `${accName} (${_dash.warehouseKey})`, '', 'Tanggal Export', new Date().toLocaleString('id-ID')],
    [],
    ['No', 'Tanggal STO', 'Status Sesi', 'Kode Material', 'Nama Material', 'Spesifikasi', 'Unit', 'Batch', 'No Tag STO', 'Tgl Kedatangan', 'Umur (Hari)', 'Lokasi', 'Lokasi Asal', 'Operator', 'Waktu Hitung', 'Qty Sistem', 'Qty Fisik', 'Selisih', 'Selisih %', 'Status Baris', 'Alasan Selisih', 'Hitung Ulang', 'Catatan']
  ];
  rows.forEach((it, idx) => {
    const blind = !!it.blindMasked;
    const stLbl = it.sessionStatus === 'shared' ? 'Bersama (Live)' : (it.sessionStatus === 'draft' ? 'Draft' : 'Final');
    rawAoa.push([
      idx + 1,
      it.sessionDateLabel || '-',
      stLbl,
      it.kode,
      it.nama,
      it.spesifikasi || '-',
      it.unit || '-',
      it.batch || '-',
      it.tagNo || '-',
      it.tglDatang || '-',
      it.ageDays !== null && it.ageDays !== undefined ? it.ageDays : '-',
      it.lokasi || '-',
      it.lokasiAsal || '-',
      it.opNames.join(', ') || it.sessionOperator || '-',
      it.countedAt ? fmtTs(it.countedAt) : '-',
      blind ? 'Tertutup (Blind)' : it.sistem,
      it.hasValue ? it.fisik : '-',
      (blind || !it.hasValue || it.selisih === null) ? (blind && it.hasValue ? 'Tertutup (Blind)' : '-') : it.selisih,
      (blind || !it.hasValue || it.variancePercent === null) ? '-' : Number(it.variancePercent.toFixed(1)),
      it.statusLabel,
      it.reasonCode || '-',
      it.recounted ? 'Sudah' : (it.needRecount ? 'Belum' : '-'),
      it.calcNote || '-'
    ]);
  });
  const aoa = rawAoa.map(row => row.map(sanitizeExcelCell));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 5 }, { wch: 13 }, { wch: 15 }, { wch: 18 }, { wch: 28 }, { wch: 20 }, { wch: 8 }, { wch: 14 }, { wch: 16 }, { wch: 13 }, { wch: 11 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 15 }, { wch: 11 }, { wch: 15 }, { wch: 10 }, { wch: 18 }, { wch: 24 }, { wch: 13 }, { wch: 26 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Dashboard STO');
  const safeWh = String(_dash.warehouseKey || 'export').replace(/[^\w.-]+/g, '_');
  XLSX.writeFile(wb, `Dashboard_STO_${safeWh}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  playTxSound('info', 'export-dash-xls');
  showToast('Excel Dashboard berhasil diexport', 'success');
}

async function dashExportPdf() {
  const rows = _dash.lastFilteredItems || [];
  if (!rows.length) {
    showToast('Tidak ada baris data terfilter untuk diexport', 'error');
    return;
  }
  if (!(await ensureJspdfReady())) {
    showToast('Library PDF gagal dimuat. Periksa koneksi lalu coba lagi.', 'error');
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const acc = dashAccountByKey(_dash.warehouseKey);
  const accName = acc ? acc.name : _dash.warehouseKey;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const usableW = pageW - marginX * 2;

  const pdfClean = (typeof sanitizePdfText === 'function') ? sanitizePdfText : (s => String(s === undefined || s === null ? '' : s));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 30, 51);
  doc.text(pdfClean(`${appState.config.company || APP_NAME} - Dashboard Analitik STO`), marginX, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(80, 95, 115);
  doc.text(pdfClean(`Gudang: ${accName} (${_dash.warehouseKey})  ·  Total Baris: ${rows.length}  ·  Dicetak: ${new Date().toLocaleString('id-ID')}`), marginX, 20);

  const cols = [
    { label: 'No', w: 9, align: 'right' },
    { label: 'Tgl STO', w: 21, align: 'left' },
    { label: 'Kode', w: 30, align: 'left' },
    { label: 'Nama Material', w: 50, align: 'left' },
    { label: 'Lokasi', w: 25, align: 'left' },
    { label: 'Operator', w: 25, align: 'left' },
    { label: 'Sistem', w: 19, align: 'right' },
    { label: 'Fisik', w: 18, align: 'right' },
    { label: 'Selisih', w: 19, align: 'right' },
    { label: 'Status / Tag / Batch', w: 57, align: 'left' }
  ];
  const fit = (txt, maxW) => {
    let s = pdfClean(txt).replace(/[\r\n]+/g, ' ');
    if (doc.getTextWidth(s) <= maxW) return s;
    while (s.length > 1 && doc.getTextWidth(s + '..') > maxW) s = s.slice(0, -1);
    return s + '..';
  };
  const drawHead = (yy) => {
    doc.setFillColor(10, 93, 176);
    doc.rect(marginX, yy, usableW, 7.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    let cx = marginX;
    cols.forEach(c => {
      const tx = c.align === 'right' ? cx + c.w - 2 : cx + 2;
      doc.text(c.label, tx, yy + 5, { align: c.align });
      cx += c.w;
    });
    return yy + 7.5;
  };

  let y = drawHead(24);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  rows.forEach((it, idx) => {
    if (y > pageH - 14) {
      doc.addPage();
      y = drawHead(14);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, usableW, 6.8, 'F');
    }
    doc.setDrawColor(230, 235, 242);
    doc.line(marginX, y + 6.8, marginX + usableW, y + 6.8);
    doc.setTextColor(15, 30, 51);

    const blind = !!it.blindMasked;
    const statusTail = [it.statusLabel, it.tagNo ? `Tag ${it.tagNo}` : '', it.batch ? `Batch ${it.batch}` : ''].filter(Boolean).join(' · ');
    const vals = [
      String(idx + 1),
      it.sessionDateLabel || '-',
      it.kode || '-',
      it.nama || '-',
      it.lokasi || '-',
      it.opNames.join(', ') || it.sessionOperator || '-',
      blind ? 'Blind' : fmtNumId(it.sistem),
      it.hasValue ? fmtNumId(it.fisik) : '-',
      blind ? (it.hasValue ? 'Blind' : '-') : (!it.hasValue ? '-' : ((it.selisih > 0 ? '+' : '') + fmtNumId(it.selisih))),
      statusTail
    ];
    let cx = marginX;
    cols.forEach((c, ci) => {
      const tx = c.align === 'right' ? cx + c.w - 2 : cx + 2;
      doc.text(fit(vals[ci], c.w - 3.5), tx, y + 4.6, { align: c.align });
      cx += c.w;
    });
    y += 6.8;
  });

  const safeWh = String(_dash.warehouseKey || 'export').replace(/[^\w.-]+/g, '_');
  doc.save(`Dashboard_STO_${safeWh}_${new Date().toISOString().slice(0, 10)}.pdf`);
  playTxSound('info', 'export-dash-pdf');
  showToast('PDF Dashboard berhasil diexport', 'success');
}

async function dashExportReconcile() {
  const items = _dash.lastFilteredItems || [];
  if (!items.length) {
    showToast('Belum ada baris STO terfilter untuk direkonsiliasi', 'error');
    return;
  }
  if (typeof exportErpReconciliationExcel !== 'function') {
    showToast('Modul rekonsiliasi belum siap', 'error');
    return;
  }
  const acc = dashAccountByKey(_dash.warehouseKey);
  const rawRows = items.map(it => {
    if (it._rawRow) return it._rawRow;
    return {
      'Material Code': it.kode,
      'Material Name': it.nama,
      'Spesifikasi': it.spesifikasi || '',
      'Kategori': it.kategori || '',
      'Batch': it.batch || '',
      'Lokasi': it.lokasi || '',
      'Unit': it.unit || '',
      stokMaster: it.stokMaster !== undefined ? it.stokMaster : it.sistem,
      mutNet: it.mutNet || 0,
      stokSistem: it.sistem,
      stokFisik: it.hasValue ? it.fisik : '',
      reasonCode: it.reasonCode || '',
      calcNote: it.calcNote || ''
    };
  });
  await exportErpReconciliationExcel(rawRows, {
    warehouseName: acc ? acc.name : _dash.warehouseKey,
    sheetName: _dash.warehouseKey,
    periodId: (_dash.activePeriod && _dash.activePeriod.periodId) || '',
    tolerancePercent: appState.config.tolerancePercent
  });
}

async function dashStartCycleCountForSku(code, sheetName) {
  const sName = sheetName || _dash.warehouseKey;
  const acc = dashAccountByKey(sName);
  if (acc && (!appState.currentAccount || appState.currentAccount.sheetName !== acc.sheetName)) {
    if (typeof selectAccount === 'function') await selectAccount(acc.id);
    else appState.currentAccount = acc;
  }
  const codeTrim = String(code || '').trim();
  const codeLow = codeTrim.toLowerCase();

  if (Array.isArray(appState.rows) && appState.rows.length && appState.currentAccount && appState.currentAccount.sheetName === sName) {
    showPage('page-sampling');
    if (typeof smpStatusFilter !== 'undefined') smpStatusFilter = 'all';
    if (typeof smpRenderLimit !== 'undefined' && typeof SMP_PAGE !== 'undefined') smpRenderLimit = SMP_PAGE;
    const lokFilter = document.getElementById('smp-filter-lokasi');
    if (lokFilter) lokFilter.value = '';
    const katFilter = document.getElementById('smp-filter-kategori');
    if (katFilter) katFilter.value = '';

    if (typeof walkMode !== 'undefined' && walkMode) {
      if (typeof walkClear === 'function') walkClear();
      else {
        walkSel = null;
        if (typeof renderSamplingList === 'function') renderSamplingList();
      }
      const wkSearch = document.getElementById('wk-q');
      if (wkSearch) {
        wkSearch.value = codeTrim;
        if (typeof walkSearch === 'function') walkSearch();
      }
    } else {
      const searchEl = document.getElementById('smp-search');
      if (searchEl) searchEl.value = codeTrim;
      if (typeof renderSamplingList === 'function') renderSamplingList();
      else if (typeof onSamplingSearchInput === 'function') onSamplingSearchInput();
    }
    showToast(`Menampilkan ${codeTrim || 'item'} pada sesi STO aktif`, 'success');
    return;
  }

  // Find primary locations from master, ledger projection, and recent mutations for convenient Zone cycle count prefill
  const locSet = new Set();
  (_dash.mutMasterRows || []).forEach(r => {
    if (r && String(r['Material Code'] || '').trim().toLowerCase() === codeLow) {
      const lok = String(r['Lokasi'] || '').trim();
      if (lok) locSet.add(lok);
    }
  });
  (_dash.mutations || []).forEach(m => {
    if (!m || String(m.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') return;
    if (String(m.code || '').trim().toLowerCase() !== codeLow) return;
    if (m.toLokasi) locSet.add(String(m.toLokasi).trim());
    if (m.fromLokasi) locSet.add(String(m.fromLokasi).trim());
  });
  if (_dash.mutProjection && _dash.mutProjection.binMap && typeof _dash.mutProjection.binMap.forEach === 'function') {
    _dash.mutProjection.binMap.forEach(b => {
      if (b && String(b.code || '').trim().toLowerCase() === codeLow && b.lokasi) {
        locSet.add(String(b.lokasi).trim());
      }
    });
  }

  showPage('page-sampling');
  const firstLocs = [...locSet].filter(Boolean).slice(0, 3);
  const zoneRadio = document.querySelector('input[name="sampling-mode"][value="zone"]');
  const zoneInp = document.getElementById('sampling-zone-filter');
  if (firstLocs.length && zoneRadio && zoneInp) {
    zoneRadio.checked = true;
    if (typeof onSamplingModeChange === 'function') onSamplingModeChange();
    zoneInp.value = firstLocs.join(', ');
    showToast(`Area rak (${firstLocs.join(', ')}) disiapkan untuk Cycle Count ${codeTrim}`, 'info');
  } else {
    showToast(`Siap memulai STO untuk ${codeTrim || 'gudang aktif'}`, 'info');
  }
}
