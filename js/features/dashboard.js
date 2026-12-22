// ====== DASHBOARD OPERASIONAL STO — ITEM AKTUAL, DISTRIBUSI LOKASI & TRACEABILITY ======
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
  lastFilteredOpItems: [],
  lastOpModel: null,
  f: {
    datePreset: 'all',
    dateExact: '',
    dateFrom: '',
    dateTo: '',
    sessionStatus: 'all',
    sessionId: '',
    scopeMode: 'latest',
    itemCode: '',
    kategori: '',
    query: '',
    rowTab: 'all',
    covTab: 'all',
    lokasi: '',
    operator: '',
    rowCondition: '',
    sortBy: 'default'
  },
  opTab: 'actual',
  showTrend: false,
  chartMode: 'ira',
  expandedItems: new Set(),
  expandedLocs: new Set(),
  lastSummaryText: '',
  chartDefaultCallout: '',
  trendMap: new Map(),
  limit: 100,
  memoVersion: 0,
  mutMasterRows: [],
  mutations: [],
  activePeriod: null,
  periods: [],
  mutProjection: null,
  mutLoadedSheet: '',
  mutLoading: false,
  mobileFilterOpen: false,
  opsExpanded: false,
  opsDetailOpen: false,
  lastLiveSyncAt: ''
};
let _dashReqSeq = 0;
let _dashCollectMemo = null;
let _dashSessionOpMemo = null;
let _dashDerivedMemo = null;
let _dashAuditViewMemo = null;
let _dashSearchTimer = null;
let _dashLastKpiAnimKey = '';
let _dashLivePollTimer = null;
const _dashOpSeenKeys = new Set();
const _dashOpPrevVals = new Map();
const _dashZoneHtml = typeof WeakMap === 'function' ? new WeakMap() : { get: () => undefined, set: () => {}, delete: () => {} };
let _dashLastSummarySig = '';

function dashHashStr(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function dashSessionsSummarySig(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list.map(s => {
    const st = s.stats || {};
    const ops = Array.isArray(s.operatorStats)
      ? s.operatorStats.map(o => `${o.name}:${o.txCount || 0}:${o.rakCount || 0}:${o.itemCount || 0}:${o.activeNow ? 1 : 0}:${o.avgPerItemLabel || ''}`).join(',')
      : '';
    return `${s.sessionId}|${s.status}|${s.updatedAt}|${s.activeNow || 0}|${st.total || 0}:${st.counted || 0}:${st.match || 0}:${st.over || 0}:${st.short || 0}|${ops}`;
  }).join('||');
}

function dashSessionRowsSig(status, docCfg, updatedAt, rows) {
  const arr = Array.isArray(rows) ? rows : [];
  let parts = `${status || ''}|${updatedAt || ''}|${docCfg && docCfg.blindCount ? 1 : 0}|${arr.length}`;
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i] || {};
    const ops = Array.isArray(r.operators) ? r.operators : null;
    const lastOp = ops && ops.length ? ops[ops.length - 1] : null;
    parts += `|${r.stokFisik === undefined || r.stokFisik === null ? '' : r.stokFisik},${r.stokSistem === undefined || r.stokSistem === null ? '' : r.stokSistem},${r.countedAt || ''},${r.countedBy || ''},${r.tagNo || ''},${r.needRecount ? 1 : 0},${ops ? ops.length : 0},${lastOp ? (lastOp.qty + ':' + (lastOp.ts || '')) : ''}`;
  }
  return dashHashStr(parts);
}

function dashIsActivePage() {
  return !!(typeof document !== 'undefined' && document.getElementById('page-dashboard')?.classList.contains('active'));
}

function stopDashLivePoll() {
  if (_dashLivePollTimer) {
    clearTimeout(_dashLivePollTimer);
    _dashLivePollTimer = null;
  }
}

function startDashLivePoll() {
  stopDashLivePoll();
  if (!dashIsActivePage()) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  if (typeof appState === 'undefined' || !appState.auth || !appState.auth.token) return;
  if (!appState.config || !appState.config.cloudSyncUrl || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  _dashLivePollTimer = setTimeout(() => {
    if (!dashIsActivePage() || (typeof document !== 'undefined' && document.hidden)) return;
    dashPollLiveUpdate().finally(() => {
      if (dashIsActivePage() && !(typeof document !== 'undefined' && document.hidden)) startDashLivePoll();
    });
  }, 15000);
}

async function dashPollLiveUpdate() {
  const sheetName = _dash.warehouseKey;
  if (!sheetName || _dash.loadingList || _dash.loadingRows) return;
  if (typeof appState === 'undefined' || !appState.config || !appState.config.cloudSyncUrl || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  const startSeq = _dashReqSeq;
  try {
    const [localMap, res] = await Promise.all([
      dashReadLocalSessionsForWarehouse(sheetName),
      callApi('listGroupSessions', {
        groupId: sheetName,
        tolerancePercent: appState.config.tolerancePercent,
        summaryOnly: true
      }, { timeout: 25000 })
    ]);
    if (startSeq !== _dashReqSeq || _dash.warehouseKey !== sheetName) return;
    if (!res || !res.ok || !Array.isArray(res.sessions)) return;

    const merged = [];
    const seen = new Set();
    res.sessions.forEach(s => {
      seen.add(s.sessionId);
      const loc = localMap.get(s.sessionId);
      const isLocShared = !!(loc && loc.status === 'shared');
      const upd = (loc && !loc.synced && !isLocShared) ? loc.updatedAt : (resolveSessionTs(s) || (loc && loc.updatedAt) || '');
      const effStatus = (loc && !loc.synced && !isLocShared) ? loc.status : (s.status || 'final');
      const effDocCfg = s.docConfig || (loc && loc.docConfig) || null;
      merged.push({
        sessionId: s.sessionId,
        sheetName: s.sheetName || sheetName,
        status: effStatus,
        operator: (loc && !loc.synced && loc.operator) ? loc.operator : (s.operator || ''),
        area: s.area || '',
        updatedAt: upd,
        dateKey: dashDateKey(upd),
        docConfig: effDocCfg,
        stats: s.stats || null,
        activeNow: Number(s.activeNow) || 0,
        operatorStats: Array.isArray(s.operatorStats) ? s.operatorStats : [],
        pace: s.pace || null,
        hasLocalUnsynced: !!(loc && !loc.synced)
      });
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
        docConfig: loc.docConfig || null,
        stats: null,
        activeNow: 0,
        operatorStats: [],
        pace: null,
        hasLocalUnsynced: true
      });
    });
    merged.sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
    const nextSummarySig = dashSessionsSummarySig(merged);
    const summaryChanged = nextSummarySig !== _dashLastSummarySig;
    _dashLastSummarySig = nextSummarySig;
    _dash.sessions = merged;

    const scopeMode = (_dash.f && _dash.f.scopeMode) || 'latest';
    const matching = merged.filter(s => dashSessionMatchesDate(s));
    const activeScoped = scopeMode === 'multi'
      ? matching.filter(s => s.status === 'shared' || s.status === 'draft')
      : dashSelectAuthoritativeSessions(matching, { scopeMode, sessionId: _dash.f && _dash.f.sessionId });

    const toFetch = activeScoped.filter(s => {
      if (!s || !s.sessionId || s.status === 'aborted') return false;
      const c = _dash.cache.get(s.sessionId);
      if (!c) return true;
      if (c.fromLocal && (s.hasLocalUnsynced || s.status !== 'shared')) return false;
      if (s.status === 'shared') return true;
      return !!(s.updatedAt && c.updatedAt !== s.updatedAt);
    }).slice(0, 2);

    let cacheChanged = false;
    for (let i = 0; i < toFetch.length; i++) {
      const s = toFetch[i];
      const lRes = await callApi('loadSession', { sessionId: s.sessionId }, { timeout: 30000 });
      if (startSeq !== _dashReqSeq || _dash.warehouseKey !== sheetName) return;
      if (lRes && lRes.ok) {
        const docCfg = (lRes.docConfig && typeof lRes.docConfig === 'object') ? lRes.docConfig : (s.docConfig || {});
        const rowsArr = Array.isArray(lRes.rows) ? lRes.rows : [];
        const upd = resolveSessionTs({ updatedAt: lRes.updatedAt, docConfig: docCfg, rows: rowsArr }) || s.updatedAt || '';
        const blindM = typeof isBlindLiveSession === 'function' ? isBlindLiveSession(lRes.status || s.status, docCfg) : false;
        const nextSig = dashSessionRowsSig(lRes.status || s.status, docCfg, upd, rowsArr);
        const prevEntry = _dash.cache.get(s.sessionId);
        const prevSig = prevEntry
          ? (prevEntry._sig || dashSessionRowsSig(prevEntry.status, prevEntry.docConfig, prevEntry.updatedAt, prevEntry.rows))
          : '';
        if (!prevEntry || prevSig !== nextSig || prevEntry.blindMask !== blindM) cacheChanged = true;
        _dash.cache.set(s.sessionId, {
          sessionId: s.sessionId,
          sheetName: s.sheetName || sheetName,
          updatedAt: upd,
          dateKey: dashDateKey(upd) || s.dateKey,
          status: lRes.status || s.status,
          operator: s.operator || docCfg.operator || '',
          rows: rowsArr,
          docConfig: docCfg,
          blindMask: blindM,
          fromLocal: false,
          _sig: nextSig
        });
      }
    }
    if (!summaryChanged && !cacheChanged) return;
    _dash.lastLiveSyncAt = new Date().toISOString();
    dashInvalidateMemo();
    if (dashIsActivePage()) renderDashboard({ fromAsync: true });
  } catch (e) {
    reportLocalError('dash_live_poll', e);
  }
}

function dashAnimateKpiNumbers(root, animKey) {
  if (!root || !animKey || animKey === _dashLastKpiAnimKey) return;
  _dashLastKpiAnimKey = animKey;
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const nums = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('.dash-kpi-pct-num[data-target]') : [];
  const targets = [];
  for (let i = 0; i < nums.length; i++) {
    const el = nums[i];
    const target = Number(el.dataset.target);
    if (!isNaN(target)) {
      const hasDecimal = String(el.dataset.target || '').includes('.');
      targets.push({ el, target, hasDecimal });
      el.textContent = hasDecimal ? '0.0' : '0';
    }
  }
  const ringEl = typeof root.querySelector === 'function' ? root.querySelector('.dash-kpi-ring-fg[data-target-offset]') : null;
  if (ringEl) {
    const targetOffset = ringEl.dataset.targetOffset;
    ringEl.setAttribute('stroke-dashoffset', '131.95');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ringEl.setAttribute('stroke-dashoffset', targetOffset);
      });
    });
  }
  if (!targets.length) return;
  const dur = 620;
  const start = performance && typeof performance.now === 'function' ? performance.now() : Date.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / dur));
    const eased = 1 - Math.pow(1 - t, 3);
    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      const cur = item.target * eased;
      item.el.textContent = item.hasDecimal ? cur.toFixed(1) : String(Math.round(cur));
    }
    if (t < 1) requestAnimationFrame(step);
    else {
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        item.el.textContent = item.hasDecimal ? item.target.toFixed(1) : String(item.target);
      }
    }
  };
  requestAnimationFrame(step);
}

function dashAnimateOpCards(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const nums = root.querySelectorAll('.dash-op-num-val[data-from][data-to]');
  if (!nums.length) return;
  const targets = [];
  for (let i = 0; i < nums.length; i++) {
    const el = nums[i];
    const fromVal = Number(el.dataset.from);
    const toVal = Number(el.dataset.to);
    if (isFinite(fromVal) && isFinite(toVal) && fromVal !== toVal) {
      targets.push({ el, fromVal, toVal });
      el.textContent = fmtNumId(fromVal);
    }
  }
  if (!targets.length) return;
  const dur = 520;
  const start = performance && typeof performance.now === 'function' ? performance.now() : Date.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / dur));
    const eased = 1 - Math.pow(1 - t, 3);
    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      const cur = Math.round(item.fromVal + (item.toVal - item.fromVal) * eased);
      item.el.textContent = fmtNumId(cur);
    }
    if (t < 1) requestAnimationFrame(step);
    else {
      for (let i = 0; i < targets.length; i++) {
        targets[i].el.textContent = fmtNumId(targets[i].toVal);
      }
    }
  };
  requestAnimationFrame(step);
}

function dashNorm(v) {
  return String(v === undefined || v === null ? '' : v).trim().toLowerCase();
}

function dashShouldHoldZone(el, isAsync) {
  const ae = typeof document !== 'undefined' ? document.activeElement : null;
  if (!ae || !el || typeof el.contains !== 'function' || !el.contains(ae)) return false;
  const tag = String(ae.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if (isAsync && tag === 'SELECT') return true;
  return false;
}

function dashPreserveScrollOnAsyncUpdate(el, mutateFn) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !el) {
    mutateFn();
    return;
  }
  const getScrollY = () => (window.scrollY !== undefined ? window.scrollY : ((document.documentElement && document.documentElement.scrollTop) || 0));
  const winY = getScrollY();
  if (winY <= 0) {
    mutateFn();
    return;
  }
  const zoneName = el.dataset && el.dataset.dashZone ? el.dataset.dashZone : '';
  const elRect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
  const isAboveViewport = !!(elRect && elRect.top < 0 && elRect.bottom <= 40);
  const prevHeight = isAboveViewport ? (el.offsetHeight || 0) : 0;

  let anchorKey = '';
  let anchorTop = 0;
  if (zoneName === 'results' && typeof el.querySelectorAll === 'function') {
    const items = el.querySelectorAll('[data-dash-item]');
    const vh = window.innerHeight || 900;
    for (let i = 0; i < items.length; i++) {
      const node = items[i];
      if (!node || typeof node.getBoundingClientRect !== 'function') continue;
      const r = node.getBoundingClientRect();
      if (r.height > 0 && r.bottom > 0 && r.top < vh) {
        anchorKey = (node.dataset && node.dataset.dashItem) || '';
        anchorTop = r.top;
        break;
      }
    }
  }

  mutateFn();

  if (typeof window.scrollTo !== 'function') return;
  if (anchorKey && typeof el.querySelectorAll === 'function') {
    const items = el.querySelectorAll('[data-dash-item]');
    for (let i = 0; i < items.length; i++) {
      const node = items[i];
      if (node && node.dataset && node.dataset.dashItem === anchorKey && typeof node.getBoundingClientRect === 'function') {
        const r = node.getBoundingClientRect();
        if (r.height > 0) {
          const delta = Math.round(r.top - anchorTop);
          if (delta !== 0) window.scrollTo(0, Math.max(0, winY + delta));
          else if (Math.abs(getScrollY() - winY) > 2) window.scrollTo(0, winY);
          return;
        }
      }
    }
  }
  if (isAboveViewport) {
    const heightDelta = (el.offsetHeight || 0) - prevHeight;
    if (heightDelta !== 0) {
      window.scrollTo(0, Math.max(0, winY + heightDelta));
      return;
    }
  }
  if (Math.abs(getScrollY() - winY) > 2) {
    window.scrollTo(0, winY);
  }
}

function dashSetZoneHtml(el, html, isAsync, checkHold) {
  if (!el) return;
  if (checkHold && dashShouldHoldZone(el, isAsync)) return;
  if (_dashZoneHtml.get(el) === html) return;
  _dashZoneHtml.set(el, html);
  if (isAsync) {
    dashPreserveScrollOnAsyncUpdate(el, () => { el.innerHTML = html; });
  } else {
    el.innerHTML = html;
  }
}

function dashInvalidateMemo() {
  _dash.memoVersion = (_dash.memoVersion || 0) + 1;
  _dashCollectMemo = null;
  _dashSessionOpMemo = null;
  _dashDerivedMemo = null;
  _dashAuditViewMemo = null;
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

function dashResolveBlindContext(auth, config, sessions, cacheMap, sheetNameOverride) {
  const role = (auth && auth.role) ? String(auth.role).toLowerCase() : '';
  if (role === 'admin') {
    return { isBlindContext: false, reason: 'admin' };
  }
  if (config && config.blindCount) {
    return { isBlindContext: true, reason: 'config_blind_count' };
  }
  const targetSheet = sheetNameOverride || _dash.warehouseKey || '';
  if (typeof appState !== 'undefined' && appState && appState.currentAccount && (!targetSheet || appState.currentAccount.sheetName === targetSheet)) {
    if (appState.shared && typeof SH !== 'undefined' && SH && SH.status === 'shared' && SH.docConfig && SH.docConfig.blindCount) {
      return { isBlindContext: true, reason: 'active_shared_blind' };
    }
    if (appState.sessionDocConfig && appState.sessionDocConfig.blindCount && typeof isFinalSid === 'function' && appState.sessionId && !isFinalSid(appState.sessionId)) {
      return { isBlindContext: true, reason: 'active_draft_blind' };
    }
  }
  const sessArr = Array.isArray(sessions) ? sessions : [];
  for (let i = 0; i < sessArr.length; i++) {
    const s = sessArr[i];
    if (!s || (targetSheet && s.sheetName && s.sheetName !== targetSheet)) continue;
    const st = String(s.status || '').toLowerCase();
    if (st === 'aborted' || st === 'final') continue;
    const c = cacheMap && typeof cacheMap.get === 'function' ? cacheMap.get(s.sessionId) : null;
    const dc = (c && c.docConfig) || s.docConfig || {};
    if (dc.blindCount || (c && c.blindMask)) {
      return { isBlindContext: true, reason: 'live_session_blind' };
    }
  }
  if (cacheMap && typeof cacheMap.forEach === 'function') {
    let foundBlind = false;
    cacheMap.forEach(c => {
      if (foundBlind || !c) return;
      if (targetSheet && c.sheetName && c.sheetName !== targetSheet) return;
      const st = String(c.status || '').toLowerCase();
      if (st !== 'final' && st !== 'aborted' && ((c.docConfig && c.docConfig.blindCount) || c.blindMask)) {
        foundBlind = true;
      }
    });
    if (foundBlind) return { isBlindContext: true, reason: 'cached_live_blind' };
  }
  return { isBlindContext: false, reason: '' };
}

function dashIsBlindContext(sheetNameOverride) {
  const auth = typeof appState !== 'undefined' && appState ? appState.auth : null;
  const config = typeof appState !== 'undefined' && appState ? appState.config : null;
  return dashResolveBlindContext(auth, config, _dash.sessions, _dash.cache, sheetNameOverride || _dash.warehouseKey).isBlindContext;
}

function dashSelectAuthoritativeSessions(sessions, opts) {
  const o = opts || {};
  const list = (Array.isArray(sessions) ? sessions : []).filter(s => s && String(s.status || '').toLowerCase() !== 'aborted');
  const sorted = list.slice().sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
  if (!sorted.length) return [];

  const mode = o.scopeMode || 'latest';
  if (mode === 'multi') return sorted;

  if (o.sessionId) {
    const picked = sorted.find(s => s.sessionId === o.sessionId);
    if (picked) return [picked];
  }
  if (mode === 'single') return [sorted[0]];

  // Default ('latest'): prioritize live shared session -> own draft -> any draft -> latest final -> newest session
  const myLow = dashNorm(o.username || (typeof appState !== 'undefined' && appState && ((appState.auth && appState.auth.username) || (appState.config && appState.config.username))));
  const shared = sorted.find(s => String(s.status || '').toLowerCase() === 'shared');
  if (shared) return [shared];
  if (myLow) {
    const ownDraft = sorted.find(s => String(s.status || '').toLowerCase() === 'draft' && dashNorm(s.operator) === myLow);
    if (ownDraft) return [ownDraft];
  }
  const anyDraft = sorted.find(s => String(s.status || '').toLowerCase() === 'draft');
  if (anyDraft) return [anyDraft];
  const latestFinal = sorted.find(s => String(s.status || '').toLowerCase() === 'final');
  return [latestFinal || sorted[0]];
}

function dashRebuildOfflineSharedSnapshot(rec, sheetName) {
  if (!rec || !rec.isSharedSnapshot || rec.sheetName !== sheetName || !Array.isArray(rec.master)) return null;
  const sid = rec.sid || '';
  if (!sid || String(rec.status || '').toLowerCase() === 'aborted') return null;

  const myUser = rec.user || (typeof appState !== 'undefined' && appState && ((appState.auth && appState.auth.username) || (appState.config && appState.config.username))) || '';
  const qKey = 'sto_shq_' + sid + '_' + myUser;
  const pendingArr = (typeof StoSharedDB !== 'undefined')
    ? StoSharedDB.getJson(qKey, [])
    : ((typeof lsGetJson === 'function') ? lsGetJson(qKey, []) : []);
  const entriesMap = new Map(Array.isArray(rec.entries) ? rec.entries : []);
  let hasUnsyncedQueue = false;
  if (Array.isArray(pendingArr)) {
    pendingArr.forEach(item => {
      if (item && item.eid) {
        entriesMap.set(item.eid, item);
        hasUnsyncedQueue = true;
      }
    });
  }

  const keyFn = (c, b, l) => dashNorm(c) + '\u0001' + dashNorm(b) + '\u0001' + dashNorm(l);
  const cleanBase = (it) => {
    const c = { ...(it || {}) };
    c.stokSistem = Number(it && (it.stokSistem !== undefined ? it.stokSistem : it['Stok Inventory'])) || 0;
    c.stokFisik = '';
    c.calcNote = '';
    delete c.tagNo;
    delete c.operators;
    delete c.countedBy;
    delete c.countedAt;
    delete c.selisih;
    delete c.variancePercent;
    delete c.status;
    delete c.needRecount;
    delete c.walk;
    delete c.reasonCode;
    delete c.recounted;
    delete c.recountedAt;
    delete c.recountedBy;
    return c;
  };
  const rows = rec.master.map(cleanBase);
  const idxMap = new Map();
  const addedMap = new Map();
  const opsMap = new Map();
  const codes = new Set(rows.map(r => dashNorm(r['Material Code'])));
  rows.forEach(r => {
    const k = keyFn(r['Material Code'], r['Batch'], r['Lokasi']);
    if (!idxMap.has(k)) idxMap.set(k, r);
  });

  const list = [...entriesMap.values()]
    .filter(e => e && !e.del && Number(e.qty) >= 0)
    .sort((a, b) => ((a.seq || 1e12) - (b.seq || 1e12)) || (String(a.eid || '') < String(b.eid || '') ? -1 : 1));
  list.forEach(e => {
    const k = keyFn(e.code, e.batch, e.lokasi);
    let r = idxMap.get(k) || addedMap.get(k);
    if (!r) {
      r = {
        'Material Code': e.code,
        'Material Name': e.name || '',
        'Spesifikasi': e.spek || '',
        'Unit': e.unit || '',
        'Supplier': e.supplier || '',
        'Batch': e.batch || '',
        'Lokasi': e.lokasi || '',
        'Tanggal Kedatangan': '',
        stokSistem: 0,
        stokFisik: '',
        calcNote: '',
        rakAdded: true
      };
      if (!codes.has(dashNorm(e.code))) r.isNewItem = true;
      rows.push(r);
      addedMap.set(k, r);
    }
    const prevFis = (typeof hasStokValue === 'function' ? hasStokValue(r.stokFisik) : (r.stokFisik !== '' && r.stokFisik !== null && r.stokFisik !== undefined));
    r.stokFisik = (prevFis ? Number(r.stokFisik) : 0) + (Number(e.qty) || 0);
    if (!opsMap.has(r)) opsMap.set(r, []);
    opsMap.get(r).push({ op: e.op || myUser, qty: Number(e.qty) || 0, ts: e.ts || '', note: e.note || '', tagNo: e.tagNo || '' });
  });
  opsMap.forEach((l, r) => {
    const base = l.length > 1 ? 'Sesi bersama: ' + l.map(x => `${x.op} ${x.qty}`).join(' + ') : 'Sesi bersama: ' + (l[0].op || '');
    const notes = [...new Set(l.map(x => String(x.note || '').trim()).filter(Boolean))];
    r.calcNote = notes.length ? `${base} (${notes.join(' ; ')})` : base;
    const tagStr = (typeof mergeTagTokens === 'function')
      ? mergeTagTokens('', l.map(x => x.tagNo).filter(Boolean).join(', '))
      : [...new Set(l.map(x => x.tagNo).filter(Boolean))].join(', ');
    if (tagStr) r.tagNo = tagStr;
    r.operators = l.map(x => ({ op: x.op || '', qty: x.qty, ts: x.ts || '', note: x.note || '', tagNo: x.tagNo || '' }));
    r.countedBy = [...new Set(l.map(x => x.op).filter(Boolean))].join(', ');
    r.countedAt = l.map(x => x.ts).filter(Boolean).sort().pop() || '';
  });

  const iso = new Date(rec.updatedAt || Date.now()).toISOString();
  return {
    sessionId: sid,
    sheetName,
    status: rec.status || 'shared',
    operator: rec.creator || myUser || '',
    docConfig: rec.docConfig || null,
    updatedAt: iso,
    dateKey: dashDateKey(iso),
    synced: !hasUnsyncedQueue,
    rows
  };
}

async function enterDashboardPage(forceReload) {
  const accounts = appState.accounts || [];
  if (!accounts.length) {
    _dash.warehouseKey = '';
    _dash.sessions = [];
    _dash.expandedItems = new Set();
    _dash.expandedLocs = new Set();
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
    _dash.f.covTab = 'all';
    _dash.expandedItems = new Set();
    _dash.expandedLocs = new Set();
    _dash.limit = 100;
    _dash.mutProjection = null;
    _dash.mutations = [];
    _dash.mutMasterRows = [];
    _dash.activePeriod = null;
    _dash.mutLoadedSheet = '';
    dashInvalidateMemo();
  }
  if (forceReload || changed || !_dash.sessions.length) {
    await dashLoadWarehouseSessions(!!forceReload);
  } else {
    renderDashboard();
  }
  startDashLivePoll();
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
  _dash.f.covTab = 'all';
  _dash.expandedItems = new Set();
  _dash.expandedLocs = new Set();
  _dash.opsExpanded = false;
  _dash.opsDetailOpen = false;
  _dashLastSummarySig = '';
  _dash.limit = 100;
  _dash.mutProjection = null;
  _dash.mutations = [];
  _dash.mutMasterRows = [];
  _dash.activePeriod = null;
  _dash.mutLoadedSheet = '';
  dashInvalidateMemo();
  await dashLoadWarehouseSessions(false);
  startDashLivePoll();
}

async function dashReadLocalSessionsForWarehouse(sheetName) {
  const localMap = new Map();
  try {
    if (typeof StoSharedDB !== 'undefined' && StoSharedDB.preload) await StoSharedDB.preload();
    const all = await StoLocalDB.getAll();
    const myLow = (appState.auth.username || appState.config.username || '').toLowerCase();
    (all || []).forEach(rec => {
      if (!rec) return;
      if (rec.isSharedSnapshot && rec.sheetName === sheetName && Array.isArray(rec.master)) {
        try {
          const rebuilt = dashRebuildOfflineSharedSnapshot(rec, sheetName);
          if (rebuilt && rebuilt.sessionId) {
            const existing = localMap.get(rebuilt.sessionId);
            if (!existing || !rebuilt.synced) {
              localMap.set(rebuilt.sessionId, rebuilt);
            }
          }
        } catch (e) {
          reportLocalError('dash_rebuild_shared_snap', e);
        }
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
              docConfig: p.docConfig || null,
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
    const activeSt = (appState.shared && typeof SH !== 'undefined' && SH && SH.status === 'shared')
      ? 'shared'
      : (isFinalSid(appState.sessionId) ? 'final' : 'draft');
    localMap.set(appState.sessionId, {
      sessionId: appState.sessionId,
      sheetName,
      status: activeSt,
      operator: (typeof SH !== 'undefined' && SH && SH.creator) ? SH.creator : (appState.auth.username || appState.config.username || ''),
      docConfig: appState.sessionDocConfig || null,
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
  if (dashIsBlindContext(sheetName)) {
    _dash.mutMasterRows = [];
    _dash.mutations = [];
    _dash.activePeriod = null;
    _dash.periods = [];
    _dash.mutProjection = null;
    _dash.mutLoading = false;
    return;
  }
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
    if (reqId !== _dashReqSeq || _dash.warehouseKey !== sheetName || dashIsBlindContext(sheetName)) {
      _dash.mutMasterRows = [];
      _dash.mutProjection = null;
      return;
    }
    const [mutRes, perRes] = await Promise.all([
      typeof fetchWarehouseMutations === 'function'
        ? fetchWarehouseMutations(sheetName, { activeOnly: false, status: 'ALL', skipFlush: true })
        : Promise.resolve({ ok: false, mutations: [] }),
      typeof fetchWarehousePeriods === 'function'
        ? fetchWarehousePeriods(sheetName)
        : Promise.resolve({ ok: false, periods: [] })
    ]);
    if (reqId !== _dashReqSeq || _dash.warehouseKey !== sheetName || dashIsBlindContext(sheetName)) return;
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
      renderDashboard({ fromAsync: true });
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
    const effStatus = (loc && !loc.synced) ? loc.status : (s.status || 'final');
    const effDocCfg = s.docConfig || (loc && loc.docConfig) || null;
    merged.push({
      sessionId: s.sessionId,
      sheetName: s.sheetName || sheetName,
      status: effStatus,
      operator: (loc && !loc.synced && loc.operator) ? loc.operator : (s.operator || ''),
      area: s.area || '',
      updatedAt: upd,
      dateKey: dashDateKey(upd),
      docConfig: effDocCfg,
      stats: s.stats || null,
      activeNow: Number(s.activeNow) || 0,
      operatorStats: Array.isArray(s.operatorStats) ? s.operatorStats : [],
      pace: s.pace || null,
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
        docConfig: effDocCfg || {},
        fromLocal: true
      });
    } else if (forceRefresh || effStatus === 'shared') {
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
      docConfig: loc.docConfig || null,
      stats: null,
      activeNow: 0,
      operatorStats: [],
      pace: null,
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
      docConfig: loc.docConfig || {},
      fromLocal: true
    });
  });

  merged.sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
  _dash.sessions = merged;
  _dash.loadingList = false;
  _dash.lastLiveSyncAt = new Date().toISOString();
  dashInvalidateMemo();
  renderDashboard();

  const cacheMasterPromise = (!dashIsBlindContext(sheetName) && typeof StoMasterCache !== 'undefined')
    ? StoMasterCache.get(sheetName).then(cached => {
        if (reqId === _dashReqSeq && _dash.warehouseKey === sheetName && !dashIsBlindContext(sheetName) && cached && Array.isArray(cached.rows)) {
          _dash.mutMasterRows = cached.rows;
          _dash.mutLoadedSheet = sheetName;
          dashInvalidateMemo();
        }
      }).catch(err => { reportLocalError('dash_master_cache', err); })
    : Promise.resolve();
  await Promise.all([dashEnsureMatchingSessionsLoaded(12, reqId), cacheMasterPromise]);
}

function dashSessionMatchesDate(sess) {
  const f = _dash.f;
  if (!sess || sess.status === 'aborted') return false;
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
  const matching = _dash.sessions.filter(s => dashSessionMatchesDate(s));
  const scopeMode = (_dash.f && _dash.f.scopeMode) || 'latest';
  const loadFullHistory = scopeMode === 'multi';
  const ordered = loadFullHistory
    ? matching
    : dashSelectAuthoritativeSessions(matching, { scopeMode, sessionId: _dash.f.sessionId });
  const prioritized = loadFullHistory
    ? ordered.concat(matching.filter(m => !ordered.includes(m)))
    : ordered;

  const toLoad = prioritized.filter(s => {
    const cached = _dash.cache.get(s.sessionId);
    if (!cached) return true;
    if (!cached.fromLocal && s.status === 'shared') return true;
    if (!cached.fromLocal && s.updatedAt && cached.updatedAt !== s.updatedAt) return true;
    return false;
  });
  if (!toLoad.length) {
    if (_dash.loadingRows) {
      _dash.loadingRows = false;
      renderDashboard({ fromAsync: true });
    }
    return;
  }

  const batch = (maxToFetch && maxToFetch > 0) ? toLoad.slice(0, maxToFetch) : toLoad;
  _dash.loadingRows = true;
  _dash.loadDone = 0;
  _dash.loadTotal = batch.length;
  renderDashboard({ fromAsync: true });

  let cursor = 0;
  let loadedAny = false;
  const worker = async () => {
    while (cursor < batch.length) {
      if (reqId !== _dashReqSeq) return;
      const idx = cursor++;
      const s = batch[idx];
      let gotRows = false;
      try {
        const res = await callApi('loadSession', { sessionId: s.sessionId }, { timeout: 45000 });
        if (reqId !== _dashReqSeq) return;
        if (res && res.ok) {
          const docCfg = (res.docConfig && typeof res.docConfig === 'object') ? res.docConfig : (s.docConfig || {});
          const rowsArr = Array.isArray(res.rows) ? res.rows : [];
          const upd = resolveSessionTs({ updatedAt: res.updatedAt, docConfig: docCfg, rows: rowsArr }) || s.updatedAt || '';
          const blindM = typeof isBlindLiveSession === 'function' ? isBlindLiveSession(res.status || s.status, docCfg) : false;
          _dash.cache.set(s.sessionId, {
            sessionId: s.sessionId,
            sheetName: s.sheetName || _dash.warehouseKey,
            updatedAt: upd,
            dateKey: dashDateKey(upd) || s.dateKey,
            status: res.status || s.status,
            operator: s.operator || docCfg.operator || '',
            rows: rowsArr,
            docConfig: docCfg,
            blindMask: blindM,
            fromLocal: false
          });
          if (blindM && dashIsBlindContext(_dash.warehouseKey)) {
            _dash.mutMasterRows = [];
            _dash.mutProjection = null;
          }
          gotRows = true;
          loadedAny = true;
          dashInvalidateMemo();
        }
      } catch (e) {
        reportLocalError('dash_load_session', e);
      }
      _dash.loadDone++;
      if (reqId === _dashReqSeq) {
        if (idx === 0 && gotRows) {
          renderDashboard({ fromAsync: true });
        } else {
          const progEl = typeof document !== 'undefined' ? document.getElementById('dash-load-prog') : null;
          if (progEl) progEl.textContent = `${_dash.loadDone}/${_dash.loadTotal}`;
        }
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (reqId === _dashReqSeq) {
    _dash.loadingRows = false;
    if (loadedAny) dashInvalidateMemo();
    renderDashboard({ fromAsync: true });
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
    scopeMode: 'latest',
    itemCode: '',
    kategori: '',
    query: '',
    covTab: 'all',
    lokasi: '',
    operator: '',
    rowCondition: '',
    sortBy: 'default'
  };
  _dash.limit = 100;
  dashInvalidateMemo();
  renderDashboard();
  dashEnsureMatchingSessionsLoaded(12);
}

function dashSyncSearchClearBtn(val) {
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('dash-search-clear');
  if (btn) btn.style.display = String(val || '').trim() ? '' : 'none';
}

function dashUpdateFilter(patch, skipAutoLoad) {
  Object.assign(_dash.f, patch || {});
  if (patch && patch.query !== undefined) {
    dashSyncSearchClearBtn(patch.query);
  }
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
  if (patch && patch.sessionId !== undefined && patch.sessionId) {
    _dash.f.scopeMode = 'single';
  } else if (patch && patch.scopeMode === 'latest' && !patch.sessionId) {
    _dash.f.sessionId = '';
  }
  _dash.limit = 100;
  const scopeChanged = !!(patch && (
    patch.datePreset !== undefined ||
    patch.dateExact !== undefined ||
    patch.dateFrom !== undefined ||
    patch.dateTo !== undefined ||
    patch.sessionId !== undefined ||
    patch.sessionStatus !== undefined ||
    patch.scopeMode !== undefined
  ));
  if (scopeChanged) dashInvalidateMemo();
  renderDashboard();
  if (!skipAutoLoad && scopeChanged) {
    dashEnsureMatchingSessionsLoaded(20);
  }
}

function dashOnSearchInput(val) {
  dashSyncSearchClearBtn(val);
  if (_dashSearchTimer) clearTimeout(_dashSearchTimer);
  _dashSearchTimer = setTimeout(() => {
    _dashSearchTimer = null;
    dashUpdateFilter({ query: val }, true);
  }, 140);
}

function dashToggleMobileFilter() {
  hapticTap(6);
  _dash.mobileFilterOpen = !_dash.mobileFilterOpen;
  const adv = typeof document !== 'undefined' ? document.getElementById('dash-filter-advanced') : null;
  const btn = typeof document !== 'undefined' ? document.getElementById('dash-mobile-filter-btn') : null;
  if (adv && btn && typeof adv.classList === 'object' && typeof btn.classList === 'object') {
    adv.classList.toggle('is-open', !!_dash.mobileFilterOpen);
    const hasFilterCount = Number((btn.dataset && btn.dataset.filterCount) || 0) > 0;
    btn.classList.toggle('on', !!(_dash.mobileFilterOpen || hasFilterCount));
    btn.setAttribute('aria-expanded', _dash.mobileFilterOpen ? 'true' : 'false');
    return;
  }
  renderDashboard();
}

function dashSyncCollapseButtons(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const show = _dash.expandedItems.size > 0;
  const btns = root.querySelectorAll('[data-dash-collapse]');
  for (let i = 0; i < btns.length; i++) {
    btns[i].style.display = show ? '' : 'none';
  }
}

function dashFastToggleItem(itemKey) {
  if (typeof document === 'undefined' || !itemKey) return false;
  const root = document.getElementById('dashboard-root');
  if (!root || typeof root.querySelector !== 'function') return false;
  const zRes = root.querySelector('[data-dash-zone="results"]');
  if (!zRes || typeof zRes.querySelectorAll !== 'function') return false;
  const candidates = zRes.querySelectorAll('[data-dash-item]');
  let deskRow = null;
  let mobCard = null;
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (el && el.dataset && el.dataset.dashItem === itemKey) {
      if (String(el.tagName || '').toUpperCase() === 'TR') deskRow = el;
      else mobCard = el;
    }
  }
  if (!deskRow && !mobCard) return false;
  const items = Array.isArray(_dash.lastFilteredOpItems) ? _dash.lastFilteredOpItems : [];
  const it = items.find(x => x.itemKey === itemKey);
  if (!it) return false;

  const isOpen = _dash.expandedItems.has(itemKey);
  const dashAccNow = dashAccountByKey(_dash.warehouseKey);
  const opts = {
    activeScopeMode: (_dash.f && _dash.f.scopeMode) || 'latest',
    isBlind: dashIsBlindContext(_dash.warehouseKey),
    warehouseKey: _dash.warehouseKey,
    warehouseName: (dashAccNow && dashAccNow.name) || _dash.warehouseKey || ''
  };
  const lvl2Html = isOpen ? renderLevel2Html(it, opts) : '';

  const allLvl2Trs = zRes.querySelectorAll('.dash-lvl2-tr');
  for (let i = 0; i < allLvl2Trs.length; i++) allLvl2Trs[i].remove();
  const allLvl2Panels = zRes.querySelectorAll('.dash-lvl2-panel');
  for (let i = 0; i < allLvl2Panels.length; i++) allLvl2Panels[i].remove();
  const prevOpenItems = zRes.querySelectorAll('[data-dash-item].is-open');
  for (let i = 0; i < prevOpenItems.length; i++) {
    const prevEl = prevOpenItems[i];
    if (!prevEl || (prevEl.dataset && prevEl.dataset.dashItem === itemKey)) continue;
    prevEl.classList.remove('is-open');
    const pChev = prevEl.querySelector('.dash-chev');
    if (pChev) pChev.classList.remove('is-open');
    const pBtns = prevEl.querySelectorAll('[aria-expanded]');
    for (let b = 0; b < pBtns.length; b++) pBtns[b].setAttribute('aria-expanded', 'false');
  }

  if (deskRow) {
    deskRow.classList.toggle('is-open', isOpen);
    const chev = deskRow.querySelector('.dash-chev');
    if (chev) chev.classList.toggle('is-open', isOpen);
    const expBtns = deskRow.querySelectorAll('[aria-expanded]');
    for (let i = 0; i < expBtns.length; i++) expBtns[i].setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    const nextTr = deskRow.nextElementSibling;
    if (nextTr && nextTr.classList && nextTr.classList.contains('dash-lvl2-tr')) nextTr.remove();
    const lvl2Colspan = opts.isBlind ? 5 : 7;
    if (isOpen) {
      deskRow.insertAdjacentHTML('afterend', `<tr class="dash-lvl2-tr"><td colspan="${lvl2Colspan}">${lvl2Html}</td></tr>`);
    }
  }

  if (mobCard) {
    mobCard.classList.toggle('is-open', isOpen);
    const chev = mobCard.querySelector('.dash-chev');
    if (chev) chev.classList.toggle('is-open', isOpen);
    const mBtn = mobCard.querySelector('.dash-lvl1-mbtn');
    if (mBtn) mBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    const children = mobCard.children || [];
    for (let i = children.length - 1; i >= 0; i--) {
      if (children[i] && children[i].classList && children[i].classList.contains('dash-lvl2-panel')) {
        children[i].remove();
      }
    }
    if (isOpen) {
      mobCard.insertAdjacentHTML('beforeend', lvl2Html);
    }
  }

  dashSyncCollapseButtons(root);
  _dashZoneHtml.delete(zRes);
  return true;
}

function dashFastToggleLoc(compositeKey) {
  if (typeof document === 'undefined' || !compositeKey) return false;
  const root = document.getElementById('dashboard-root');
  if (!root || typeof root.querySelector !== 'function') return false;
  const zRes = root.querySelector('[data-dash-zone="results"]');
  if (!zRes || typeof zRes.querySelectorAll !== 'function') return false;
  const locNodes = [];
  const allLocEls = zRes.querySelectorAll('[data-dash-loc]');
  for (let i = 0; i < allLocEls.length; i++) {
    const el = allLocEls[i];
    if (el && el.dataset && el.dataset.dashLoc === compositeKey) locNodes.push(el);
  }
  if (!locNodes.length) return false;

  const items = Array.isArray(_dash.lastFilteredOpItems) ? _dash.lastFilteredOpItems : [];
  let foundLoc = null;
  for (let i = 0; i < items.length && !foundLoc; i++) {
    const locs = items[i].locations || [];
    for (let j = 0; j < locs.length; j++) {
      if (locs[j].compositeKey === compositeKey) {
        foundLoc = locs[j];
        break;
      }
    }
  }
  if (!foundLoc) return false;

  const locOpen = _dash.expandedLocs.has(compositeKey);
  const lvl3Html = locOpen ? renderLevel3Html(foundLoc, {
    activeScopeMode: (_dash.f && _dash.f.scopeMode) || 'latest',
    isBlind: dashIsBlindContext(_dash.warehouseKey)
  }) : '';

  const prevOpenLocs = zRes.querySelectorAll('[data-dash-loc].is-open');
  for (let i = 0; i < prevOpenLocs.length; i++) {
    const prevLoc = prevOpenLocs[i];
    if (!prevLoc || (prevLoc.dataset && prevLoc.dataset.dashLoc === compositeKey)) continue;
    prevLoc.classList.remove('is-open');
    const pChev = prevLoc.querySelector('.dash-chev');
    if (pChev) pChev.classList.remove('is-open');
    const pBtn = prevLoc.querySelector('.dash-lvl2-row-btn');
    if (pBtn) pBtn.setAttribute('aria-expanded', 'false');
    const pCh = prevLoc.children || [];
    for (let c = pCh.length - 1; c >= 0; c--) {
      const ch = pCh[c];
      if (ch && ch.classList && (ch.classList.contains('dash-lvl3-list') || ch.classList.contains('dash-lvl3-empty'))) {
        ch.remove();
      }
    }
  }

  for (let i = 0; i < locNodes.length; i++) {
    const el = locNodes[i];
    el.classList.toggle('is-open', locOpen);
    const chev = el.querySelector('.dash-chev');
    if (chev) chev.classList.toggle('is-open', locOpen);
    const rowBtn = el.querySelector('.dash-lvl2-row-btn');
    if (rowBtn) rowBtn.setAttribute('aria-expanded', locOpen ? 'true' : 'false');
    const children = el.children || [];
    for (let c = children.length - 1; c >= 0; c--) {
      const ch = children[c];
      if (ch && ch.classList && (ch.classList.contains('dash-lvl3-list') || ch.classList.contains('dash-lvl3-empty'))) {
        ch.remove();
      }
    }
    if (locOpen) {
      el.insertAdjacentHTML('beforeend', lvl3Html);
    }
  }
  _dashZoneHtml.delete(zRes);
  return true;
}

function dashFastCollapseAll() {
  if (typeof document === 'undefined') return false;
  const root = document.getElementById('dashboard-root');
  if (!root || typeof root.querySelector !== 'function') return false;
  const zRes = root.querySelector('[data-dash-zone="results"]');
  if (!zRes || typeof zRes.querySelectorAll !== 'function') return false;
  const lvl2Trs = zRes.querySelectorAll('.dash-lvl2-tr');
  if (!lvl2Trs.length && !zRes.querySelectorAll('.dash-lvl2-panel').length) return false;
  for (let i = 0; i < lvl2Trs.length; i++) lvl2Trs[i].remove();
  const lvl2Panels = zRes.querySelectorAll('.dash-lvl2-panel');
  for (let i = 0; i < lvl2Panels.length; i++) lvl2Panels[i].remove();
  const openRows = zRes.querySelectorAll('[data-dash-item].is-open');
  for (let i = 0; i < openRows.length; i++) {
    const row = openRows[i];
    row.classList.remove('is-open');
    const chev = row.querySelector('.dash-chev');
    if (chev) chev.classList.remove('is-open');
    const expBtns = row.querySelectorAll('[aria-expanded]');
    for (let b = 0; b < expBtns.length; b++) expBtns[b].setAttribute('aria-expanded', 'false');
  }
  _dashZoneHtml.delete(zRes);
  dashSyncCollapseButtons(root);
  return true;
}

function dashHandleClick(el, kind) {
  if (!el) return;
  if (kind === 'preset') dashUpdateFilter({ datePreset: el.dataset.val || 'all' });
  else if (kind === 'dateExact') {
    if (_dash.trendMap.size <= 1 && !_dash.f.dateExact) return;
    const v = el.dataset.val || '';
    dashUpdateFilter({ dateExact: _dash.f.dateExact === v ? '' : v });
  } else if (kind === 'clearDates') {
    dashUpdateFilter({ dateFrom: '', dateTo: '' });
  } else if (kind === 'covTab') {
    dashUpdateFilter({ covTab: el.dataset.val || 'all' }, true);
  } else if (kind === 'opTab') {
    const nextTab = el.dataset.val || 'actual';
    _dash.opTab = 'actual';
    if (nextTab === 'audit') {
      _dash.showTrend = true;
      if (_dash.f && _dash.f.scopeMode === 'multi') dashEnsureMatchingSessionsLoaded(12);
    }
    _dash.limit = 100;
    renderDashboard();
  } else if (kind === 'toggleTrend') {
    _dash.showTrend = !_dash.showTrend;
    _dash.limit = 100;
    renderDashboard();
    if (_dash.showTrend && _dash.f && _dash.f.scopeMode === 'multi') dashEnsureMatchingSessionsLoaded(12);
  } else if (kind === 'clearFilterKey') {
    const k = el.dataset.val || '';
    if (!k) return;
    if (k === 'dates') {
      dashUpdateFilter({ datePreset: 'all', dateExact: '', dateFrom: '', dateTo: '' });
    } else if (k === 'covTab') {
      dashUpdateFilter({ covTab: 'all' }, true);
    } else if (k === 'sessionStatus') {
      dashUpdateFilter({ sessionStatus: 'all' });
    } else if (k === 'query') {
      if (_dashSearchTimer) { clearTimeout(_dashSearchTimer); _dashSearchTimer = null; }
      const sEl = typeof document !== 'undefined' ? document.getElementById('dash-f-search') : null;
      if (sEl) sEl.value = '';
      dashSyncSearchClearBtn('');
      dashUpdateFilter({ query: '' }, true);
      if (sEl && typeof sEl.focus === 'function') sEl.focus();
    } else if (Object.prototype.hasOwnProperty.call(_dash.f, k)) {
      dashUpdateFilter({ [k]: '' }, k !== 'sessionId');
    }
  } else if (kind === 'scopeMode') {
    const mode = el.dataset.val || 'latest';
    dashUpdateFilter({ scopeMode: mode, sessionId: mode === 'latest' || mode === 'multi' ? '' : _dash.f.sessionId });
  } else if (kind === 'toggleItem') {
    const key = el.dataset.val || '';
    if (!key) return;
    const wasOpen = _dash.expandedItems.has(key);
    _dash.expandedItems.clear();
    _dash.expandedLocs.clear();
    if (!wasOpen) _dash.expandedItems.add(key);
    if (!dashFastToggleItem(key)) renderDashboard();
  } else if (kind === 'toggleLoc') {
    const key = el.dataset.val || '';
    if (!key) return;
    const wasOpen = _dash.expandedLocs.has(key);
    _dash.expandedLocs.clear();
    if (!wasOpen) _dash.expandedLocs.add(key);
    if (!dashFastToggleLoc(key)) renderDashboard();
  } else if (kind === 'collapseAll') {
    _dash.expandedItems.clear();
    _dash.expandedLocs.clear();
    if (!dashFastCollapseAll()) renderDashboard();
  } else if (kind === 'chartMode') {
    _dash.chartMode = el.dataset.val === 'diff' ? 'diff' : 'ira';
    renderDashboard();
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
  } else if (kind === 'copyTags') {
    const rawTags = String(el.dataset.val || '').trim();
    if (!rawTags) return;
    const onDone = () => { if (typeof showToast === 'function') showToast('Daftar tag disalin', 'ok'); };
    const onFail = () => { if (typeof showToast === 'function') showToast('Gagal menyalin tag', 'warn'); };
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(rawTags).then(onDone).catch(onFail);
    } else if (typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = rawTags;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        onDone();
      } catch (e) {
        onFail();
      }
    }
  } else if (kind === 'toggleOperatorCard') {
    const opName = String(el.dataset.val || '').trim();
    if (!opName) return;
    const curLow = String((_dash.f && _dash.f.operator) || '').trim().toLowerCase();
    dashUpdateFilter({ operator: curLow === opName.toLowerCase() ? '' : opName }, true);
  } else if (kind === 'toggleOpsExpand') {
    _dash.opsExpanded = !_dash.opsExpanded;
    renderDashboard();
  } else if (kind === 'toggleOpsDetail') {
    _dash.opsDetailOpen = !_dash.opsDetailOpen;
    renderDashboard();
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

function buildDashTrendSvg(trendDates, chartMode, activeDateKey, blindCtx) {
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

  const isBlindAll = !!blindCtx || trendDates.every(d => d.hasUnmasked === false);
  const isIra = chartMode !== 'diff' && !isBlindAll;
  const enriched = trendDates.map(d => {
    const unmaskedCounted = d.unmaskedCounted !== undefined ? d.unmaskedCounted : d.counted;
    const ira = (!isBlindAll && unmaskedCounted > 0) ? Math.round(((d.match + d.minor) / unmaskedCounted) * 1000) / 10 : null;
    const diffTotal = isBlindAll ? 0 : (d.minor + d.recount);
    const aged = d.aged180 || 0;
    const net = (isBlindAll || d.hasUnmasked === false) ? null : ((d.unmaskedFisik !== undefined ? d.unmaskedFisik : d.totalFisik) - d.totalSistem);
    const labelShort = d.label && d.label.length >= 6 ? d.label.slice(0, 6) : d.label;
    return { ...d, unmaskedCounted, ira, diffTotal, aged, net, labelShort };
  });

  const iraDefined = enriched.filter(x => x.ira !== null);
  let yMin = 0, yMax = 100;
  if (isBlindAll) {
    const maxRaw = Math.max(...enriched.map(x => x.counted || 0), 1);
    yMin = 0;
    yMax = Math.ceil(maxRaw * 1.2);
    if (yMax < 4) yMax = 4;
  } else if (isIra) {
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
    y: isBlindAll ? yAt(d.counted || 0) : (isIra ? (d.ira !== null ? yAt(d.ira) : null) : yAt(d.diffTotal)),
    y2: yAt(d.aged)
  }));

  const selectedPt = (activeDateKey && pts.find(p => p.key === activeDateKey)) || pts[pts.length - 1];
  const makeCallout = (p) => {
    if (isBlindAll || p.hasUnmasked === false) {
      return `${p.label} · ${p.counted}/${p.rowCount} baris terhitung · Fisik ${fmtNumId(p.totalFisik)} · ${p.sessions.size} sesi (Blind)`;
    }
    if (isIra) {
      const iraStr = p.ira !== null ? `${p.ira}% IRA` : 'Belum dihitung';
      const netStr = p.net === null ? 'Tertutup' : `${p.net > 0 ? '+' : ''}${fmtNumId(p.net)}`;
      return `${p.label} · ${iraStr} · ${p.sessions.size} sesi · ${p.rowCount} baris (Selisih ${netStr})`;
    }
    return `${p.label} · ${p.diffTotal} baris selisih (${p.recount} perlu ulang) · ${p.aged} stok ≥180h`;
  };
  const canFilterDate = pts.length > 1 || !!activeDateKey;
  _dash.chartDefaultCallout = activeDateKey
    ? makeCallout(selectedPt) + ' (Filter tanggal aktif — klik titik untuk batal)'
    : (pts.length > 1
      ? `Terbaru ${makeCallout(selectedPt)} · Klik titik tanggal untuk filter`
      : `${makeCallout(selectedPt)} · 1 tanggal pada cakupan saat ini`);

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

  const targetLineHtml = (isIra && !isBlindAll && 98 >= yMin && 98 <= yMax) ? (() => {
    const ty = yAt(98).toFixed(1);
    return `
      <line x1="${pad.left}" y1="${ty}" x2="${W - pad.right}" y2="${ty}" stroke="var(--green)" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.8"/>
      <text x="${W - pad.right + 4}" y="${(Number(ty) + 3.5).toFixed(1)}" font-size="11" font-weight="700" fill="var(--green)">98%</text>`;
  })() : '';

  const activeColHtml = selectedPt ? `
    <rect x="${(selectedPt.x - 18).toFixed(1)}" y="${pad.top - 4}" width="36" height="${plotH + 8}" rx="8" fill="var(--blue-lt)" opacity="${activeDateKey ? '0.95' : '0.45'}"/>` : '';

  const hoverBandHtml = `<rect id="dash-chart-hover-band" x="0" y="${pad.top - 4}" width="36" height="${plotH + 8}" rx="8" fill="var(--blue-lt)" opacity="0" style="pointer-events:none;transition:x .1s ease,opacity .1s ease"/>`;

  let lineAreaHtml = '';
  const strokeMain = isBlindAll ? 'var(--blue)' : (isIra ? 'var(--blue)' : 'var(--warn)');
  if (isBlindAll && pts.length > 1) {
    const lineD = dashSmoothSvgPath(pts);
    const baseBottom = (pad.top + plotH).toFixed(1);
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baseBottom} L ${pts[0].x.toFixed(1)} ${baseBottom} Z`;
    lineAreaHtml += `<path d="${areaD}" fill="url(#dashGradIra)"/>`;
    lineAreaHtml += `<path d="${lineD}" fill="none" stroke="${strokeMain}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else if (isIra) {
    const validPts = pts.filter(p => p.y !== null);
    if (validPts.length > 1) {
      const lineD = dashSmoothSvgPath(validPts);
      const baseBottom = (pad.top + plotH).toFixed(1);
      const areaD = `${lineD} L ${validPts[validPts.length - 1].x.toFixed(1)} ${baseBottom} L ${validPts[0].x.toFixed(1)} ${baseBottom} Z`;
      lineAreaHtml += `<path d="${areaD}" fill="url(#dashGradIra)"/>`;
      lineAreaHtml += `<path d="${lineD}" fill="none" stroke="${strokeMain}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  } else if (!isBlindAll && pts.length > 1) {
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
    const ptColor = isBlindAll
      ? 'var(--blue)'
      : (isIra
        ? (p.ira === null ? 'var(--tx3)' : (p.ira >= 98 ? 'var(--green)' : (p.ira >= 90 ? 'var(--blue)' : 'var(--err)')))
        : (p.recount > 0 ? 'var(--warn)' : 'var(--blue)'));
    const badgeTx = isBlindAll ? `${p.counted}` : (isIra ? (p.ira !== null ? `${p.ira}%` : 'Blind') : `${p.diffTotal}`);
    const agedOffset = (!isIra && !isBlindAll && Math.abs((p.y2 || 0) - mainY) < 6) ? 6 : 0;
    return `
      <g class="dash-chart-pt ${canFilterDate ? '' : 'is-static'}" ${canFilterDate ? 'role="button" tabindex="0"' : ''}
        aria-label="${esc(makeCallout(p))}"
        data-val="${esc(p.key)}"
        data-dash-hover="trend"
        ${canFilterDate ? 'data-act="dash-click" data-kind="dateExact"' : ''}>
        <circle cx="${p.x.toFixed(1)}" cy="${mainY.toFixed(1)}" r="${isExact ? '6.5' : (isSel ? '5.5' : '4')}" fill="${ptColor}" stroke="var(--card)" stroke-width="2"/>
        ${!isIra && !isBlindAll ? `<circle cx="${(p.x + agedOffset).toFixed(1)}" cy="${p.y2.toFixed(1)}" r="${pts.length === 1 ? '4.5' : '3.5'}" fill="var(--violet)" stroke="var(--card)" stroke-width="1.5"/>` : ''}
        ${isSel ? `<text x="${p.x.toFixed(1)}" y="${Math.max(12, mainY - 10).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="800" fill="${ptColor}" style="font-variant-numeric:tabular-nums">${esc(badgeTx)}</text>` : ''}
        <circle class="hit" cx="${p.x.toFixed(1)}" cy="${mainY.toFixed(1)}" r="16"/>
      </g>`;
  }).join('');

  return `
    <svg class="dash-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${isBlindAll ? 'Grafik cakupan hitungan per tanggal STO' : (isIra ? 'Grafik tren akurasi STO per tanggal' : 'Grafik beban selisih dan stok berumur 180 hari per tanggal')}">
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

function dashNormalizeRowCoverage(rawRow, auditItem, ctx) {
  const r = rawRow || {};
  const it = auditItem || {};
  const c = ctx || {};
  const sessStatus = String(c.sessionStatus || it.sessionStatus || 'final').toLowerCase();
  const isFinal = sessStatus === 'final';
  const blind = !!(c.blindContext || it.blindMasked);
  const sessOp = String(c.sessionOperator || it.sessionOperator || '-');
  const sessUpd = c.sessionUpdatedAt || it.sessionUpdatedAt || '';
  const sessId = c.sessionId || it.sessionId || '';
  const isUnsynced = !!(c.hasLocalUnsynced || it.hasLocalUnsynced);
  const rowSheet = String(c.sheetName || it.sheetName || r.sheetName || '').trim();
  const rowWhName = typeof resolveWarehouseLabel === 'function'
    ? resolveWarehouseLabel(rowSheet, c.warehouseName || it.warehouseLabel || it.warehouseName || r.warehouseName || '')
    : String(c.warehouseName || it.warehouseLabel || it.warehouseName || r.warehouseName || rowSheet || '').trim();

  const isBatchlessMasterCovered = !!(it.isBatchlessMasterCovered);
  const hasOwnCount = rawRow
    ? (typeof hasStokValue === 'function' ? hasStokValue(r.stokFisik) : (r.stokFisik !== '' && r.stokFisik !== null && r.stokFisik !== undefined && !isNaN(Number(r.stokFisik))))
    : (!!it.hasValue && !it.notFoundAtLoc && !isBatchlessMasterCovered);

  // Strict live-session safety: untouched sibling bins during live draft/shared Walk Mode stay NOT_COUNTED
  const walkInferred = !hasOwnCount && !isBatchlessMasterCovered && isFinal && (!!it.notFoundAtLoc || !!c.groupCounted);
  const hasCount = hasOwnCount || walkInferred;
  const qty = hasOwnCount
    ? Number(rawRow ? r.stokFisik : it.fisik)
    : (walkInferred ? 0 : null);

  let rowStatus = 'NOT_COUNTED';
  if (hasCount) rowStatus = Number(qty) > 0 ? 'COUNTED_WITH_QTY' : 'COUNTED_ZERO';

  const batch = String((rawRow ? r['Batch'] : it.batch) || '').trim();
  const lokasi = String(it.lokasi || (rawRow && r['Lokasi']) || '').trim() || '-';
  const lokasiKey = String(it.lokasiKey || (typeof rakKey === 'function' ? rakKey({ Lokasi: lokasi }) : dashNorm(lokasi)));
  const tagStr = String((rawRow ? r.tagNo : it.tagNo) || '').trim();
  const rowRecounted = !blind && !!(rawRow ? r.recounted : it.recounted);
  const rowRecountedBy = !blind ? String((rawRow ? r.recountedBy : it.recountedBy) || '') : '';
  const rowRecountedAt = !blind ? String((rawRow ? r.recountedAt : it.recountedAt) || '') : '';
  const rowNeedRecount = !blind && hasCount && !!(it.needRecount);

  // Build authentic Level 3 countRecords without ever inventing records
  let countRecords = [];
  if (hasOwnCount) {
    const rawOps = rawRow && Array.isArray(r.operators) ? r.operators.filter(o => o && !o.del && o.op) : null;
    const rawWalkRecs = rawRow && Array.isArray(r.countRecords) ? r.countRecords.filter(cr => cr && cr.qty !== undefined && cr.qty !== null && !isNaN(Number(cr.qty))) : null;

    if (rawOps && rawOps.length) {
      const opsSum = rawOps.reduce((s, o) => s + (Number(o.qty) || 0), 0);
      if (Math.abs(opsSum - qty) <= 1e-6) {
        countRecords = rawOps.map(o => ({
          op: String(o.op || '').trim() || sessOp,
          qty: Number(o.qty) || 0,
          ts: o.ts || r.countedAt || sessUpd || '',
          tagNo: String(o.tagNo || '').trim(),
          note: String(o.note || '').trim(),
          batch,
          lokasi,
          method: 'Sesi Bersama',
          sessionId: sessId,
          sessionStatus: sessStatus,
          warehouseName: rowWhName,
          sheetName: rowSheet,
          isUnsynced
        }));
      }
    } else if (rawWalkRecs && rawWalkRecs.length) {
      const recSum = rawWalkRecs.reduce((s, cr) => s + (Number(cr.qty) || 0), 0);
      if (Math.abs(recSum - qty) <= 1e-6) {
        countRecords = rawWalkRecs.map(cr => ({
          op: String(cr.op || r.countedBy || sessOp).trim() || '-',
          qty: Number(cr.qty) || 0,
          ts: cr.ts || r.countedAt || sessUpd || '',
          tagNo: String(cr.tagNo || '').trim(),
          note: String(cr.note || '').trim(),
          batch,
          lokasi,
          method: cr.method || 'Walk Mode',
          sessionId: sessId,
          sessionStatus: sessStatus,
          warehouseName: rowWhName,
          sheetName: rowSheet,
          isUnsynced
        }));
      }
    }

    if (!countRecords.length) {
      const cleanNote = String((it.calcNote !== undefined ? it.calcNote : r.calcNote) || '').trim();
      const scalarOp = String((rawRow ? r.countedBy : '') || (it.opNames && it.opNames.join(', ')) || sessOp || '-').trim();
      countRecords = [{
        op: scalarOp,
        qty,
        ts: (rawRow ? r.countedAt : it.countedAt) || sessUpd || '',
        tagNo: tagStr,
        note: cleanNote,
        batch,
        lokasi,
        method: (rawRow && r.walk) ? 'Walk Mode' : 'Input Baris',
        recounted: rowRecounted,
        recountedBy: rowRecountedBy,
        recountedAt: rowRecountedAt,
        sessionId: sessId,
        sessionStatus: sessStatus,
        warehouseName: rowWhName,
        sheetName: rowSheet,
        isUnsynced
      }];
    }
  } else if (walkInferred) {
    countRecords = [{
      op: String((it.opNames && it.opNames[0]) || sessOp || '-').trim(),
      qty: 0,
      ts: (rawRow ? r.countedAt : it.countedAt) || sessUpd || '',
      tagNo: '',
      note: 'Walk Mode selesai: tidak ditemukan di rak ini',
      batch,
      lokasi,
      method: 'Walk Mode (Final)',
      isWalkInferred: true,
      sessionId: sessId,
      sessionStatus: sessStatus,
      warehouseName: rowWhName,
      sheetName: rowSheet,
      isUnsynced
    }];
  }

  return {
    rowStatus,
    hasCount,
    hasOwnCount,
    walkInferred,
    qty,
    batch,
    lokasi,
    lokasiKey,
    warehouseName: rowWhName,
    sheetName: rowSheet,
    tagNo: tagStr,
    operators: [...new Set(countRecords.map(x => x.op).filter(Boolean))],
    countedAt: (rawRow ? r.countedAt : it.countedAt) || (countRecords.map(x => x.ts).filter(Boolean).sort().pop()) || '',
    rakAdded: !!(rawRow ? r.rakAdded : it.rakAdded),
    isNewItem: !!(rawRow ? r.isNewItem : it.isNewItem),
    batchless: !!(it.batchless),
    isBatchlessMasterCovered,
    movedFrom: (rawRow ? (r.lokasiAsal || '') : (it.lokasiAsal || '')),
    needRecount: rowNeedRecount,
    recounted: rowRecounted,
    isUnsynced,
    blindMasked: blind,
    sistem: blind ? null : (hasCount || rawRow ? (Number(rawRow ? r.stokSistem : it.sistem) || 0) : null),
    countRecords
  };
}

function dashBuildOperationalModel(flatRows, opts) {
  const o = opts || {};
  const blindContext = !!o.blindContext;
  const rows = Array.isArray(flatRows) ? flatRows : [];

  const itemMap = new Map();
  const unitTotalMap = new Map();

  rows.forEach(row => {
    if (!row) return;
    const rawRow = row._rawRow || null;
    const rowBlind = blindContext || !!row.blindMasked;
    const cov = dashNormalizeRowCoverage(rawRow, row, {
      sessionStatus: row.sessionStatus,
      sessionOperator: row.sessionOperator,
      sessionUpdatedAt: row.sessionUpdatedAt,
      sessionId: row.sessionId,
      hasLocalUnsynced: row.hasLocalUnsynced,
      blindContext: rowBlind
    });

    const kode = String(row.kode || (rawRow && rawRow['Material Code']) || '-').trim() || '-';
    const nama = String(row.nama || (rawRow && rawRow['Material Name']) || '-').trim() || '-';
    const spesifikasi = String(
      row.spesifikasi
      || row['Spesifikasi']
      || row.spek
      || (rawRow && (rawRow['Spesifikasi'] || rawRow.spek || rawRow['Specification']))
      || ''
    ).trim();
    const kategori = String(row.kategori || (rawRow && rawRow['Kategori']) || '').trim();
    const unit = String(row.unit || (rawRow && rawRow['Unit']) || '').trim();
    const itemKey = dashNorm(kode) + '\u0001' + dashNorm(unit);

    let itemNode = itemMap.get(itemKey);
    if (!itemNode) {
      itemNode = {
        itemKey,
        kode,
        nama,
        spesifikasi,
        kategori,
        unit,
        totalFisik: null,
        hasCountedBin: false,
        hasPositiveQty: false,
        totalSistem: rowBlind ? null : 0,
        hasUnmasked: !rowBlind,
        blindMasked: rowBlind,
        totalBins: 0,
        countedBins: 0,
        uncountedBins: 0,
        zeroBins: 0,
        rakAddedCount: 0,
        isNewItem: !!cov.isNewItem,
        needRecountCount: 0,
        unverifiedRecountCount: 0,
        hasUnsynced: false,
        itemStatus: 'NOT_COUNTED',
        batchesSet: new Set(),
        operatorsSet: new Set(),
        tagsSet: new Set(),
        warehousesSet: new Set(),
        sheetName: cov.sheetName || row.sheetName || '',
        lastCountedAt: '',
        lastSessionId: row.sessionId || '',
        lastSessionStatus: row.sessionStatus || 'final',
        locMap: new Map(),
        locations: [],
        hayParts: new Set([kode, nama, spesifikasi, kategori, unit])
      };
      itemMap.set(itemKey, itemNode);
    } else {
      if (!itemNode.spesifikasi && spesifikasi) {
        itemNode.spesifikasi = spesifikasi;
        itemNode.hayParts.add(spesifikasi);
      }
      if (!itemNode.kategori && kategori) {
        itemNode.kategori = kategori;
        itemNode.hayParts.add(kategori);
      }
    }
    if (cov.isNewItem) itemNode.isNewItem = true;
    if (cov.isUnsynced) itemNode.hasUnsynced = true;
    if (rowBlind) itemNode.blindMasked = true;
    else {
      itemNode.hasUnmasked = true;
      if (itemNode.totalSistem === null) itemNode.totalSistem = 0;
      itemNode.totalSistem += (Number(row.sistem) || 0);
    }
    if (cov.warehouseName) {
      itemNode.warehousesSet.add(cov.warehouseName);
      itemNode.hayParts.add(cov.warehouseName);
    }
    if (cov.sheetName && !itemNode.sheetName) itemNode.sheetName = cov.sheetName;
    if (cov.batch) {
      itemNode.batchesSet.add(cov.batch);
      itemNode.hayParts.add(cov.batch);
    }
    itemNode.hayParts.add(cov.lokasi);
    if (cov.tagNo) itemNode.hayParts.add(cov.tagNo);
    cov.operators.forEach(op => {
      itemNode.operatorsSet.add(op);
      itemNode.hayParts.add(op);
    });
    if (cov.tagNo) {
      String(cov.tagNo).split(/[,\s]+/).filter(Boolean).forEach(t => itemNode.tagsSet.add(t));
    }
    if (cov.countedAt && (!itemNode.lastCountedAt || String(cov.countedAt) > String(itemNode.lastCountedAt))) {
      itemNode.lastCountedAt = cov.countedAt;
    }

    const locKey = cov.lokasiKey || dashNorm(cov.lokasi);
    let locNode = itemNode.locMap.get(locKey);
    if (!locNode) {
      locNode = {
        locKey,
        lokasi: cov.lokasi,
        compositeKey: itemKey + '\u0001' + locKey,
        locTotalFisik: 0,
        locTotalSistem: rowBlind ? null : 0,
        hasUnmasked: !rowBlind,
        blindMasked: rowBlind,
        locTotalRows: 0,
        locCountedRows: 0,
        locUncountedRows: 0,
        locZeroRows: 0,
        locBatchlessCoveredRows: 0,
        hasBatchlessMaster: false,
        batchlessCovered: false,
        locStatus: 'NOT_COUNTED',
        rakAdded: false,
        isNewItem: false,
        movedFrom: '',
        needRecount: false,
        recounted: false,
        hasUnsynced: false,
        operatorsSet: new Set(),
        tagsSet: new Set(),
        lastCountedAt: '',
        batchMap: new Map(),
        batches: [],
        detailEntries: [],
        countRecords: [],
        warehousesSet: new Set(),
        sheetName: cov.sheetName || row.sheetName || '',
        primarySessionId: row.sessionId || ''
      };
      itemNode.locMap.set(locKey, locNode);
    }
    if (cov.warehouseName) locNode.warehousesSet.add(cov.warehouseName);
    if (cov.sheetName && !locNode.sheetName) locNode.sheetName = cov.sheetName;

    if (cov.isBatchlessMasterCovered) {
      locNode.locBatchlessCoveredRows++;
      locNode.hasBatchlessMaster = true;
    } else {
      locNode.locTotalRows++;
    }
    if (!cov.rakAdded && cov.batchless) locNode.hasBatchlessMaster = true;
    if (cov.rakAdded) locNode.rakAdded = true;
    if (cov.isNewItem) locNode.isNewItem = true;
    if (cov.movedFrom && cov.movedFrom !== cov.lokasi && !locNode.movedFrom) locNode.movedFrom = cov.movedFrom;
    if (cov.isUnsynced) locNode.hasUnsynced = true;
    if (cov.needRecount) locNode.needRecount = true;
    if (cov.recounted) locNode.recounted = true;
    if (rowBlind) locNode.blindMasked = true;
    else {
      locNode.hasUnmasked = true;
      if (locNode.locTotalSistem === null) locNode.locTotalSistem = 0;
      locNode.locTotalSistem += (Number(row.sistem) || 0);
    }

    if (cov.hasCount && cov.qty !== null) {
      locNode.locCountedRows++;
      locNode.locTotalFisik += Number(cov.qty);
      if (Number(cov.qty) === 0) locNode.locZeroRows++;
      itemNode.hasCountedBin = true;
      if (itemNode.totalFisik === null) itemNode.totalFisik = 0;
      itemNode.totalFisik += Number(cov.qty);
      if (Number(cov.qty) > 0) itemNode.hasPositiveQty = true;
      const uKey = unit || '-';
      unitTotalMap.set(uKey, (unitTotalMap.get(uKey) || 0) + Number(cov.qty));
    } else if (!cov.isBatchlessMasterCovered) {
      locNode.locUncountedRows++;
    }

    cov.operators.forEach(op => locNode.operatorsSet.add(op));
    if (cov.tagNo) {
      String(cov.tagNo).split(/[,\s]+/).filter(Boolean).forEach(t => locNode.tagsSet.add(t));
    }
    if (cov.countedAt && (!locNode.lastCountedAt || String(cov.countedAt) > String(locNode.lastCountedAt))) {
      locNode.lastCountedAt = cov.countedAt;
    }
    if (cov.countRecords.length) {
      cov.countRecords.forEach(rec => locNode.countRecords.push(rec));
    }

    // Batch breakdown within Location (Scenario I) — skip blank master placeholders covered by counted batches
    if (!cov.isBatchlessMasterCovered) {
      if (cov.countRecords.length) {
        cov.countRecords.forEach((rec, recIdx) => {
          locNode.detailEntries.push({
            batch: rec.batch || cov.batch || '',
            op: rec.op || '',
            qty: Number(rec.qty) || 0,
            hasCount: true,
            tagNo: rec.tagNo || '',
            note: rec.note || '',
            method: rec.method || '',
            ts: rec.ts || '',
            sistem: recIdx === 0 ? cov.sistem : null,
            isUnsynced: !!rec.isUnsynced
          });
        });
      } else {
        locNode.detailEntries.push({
          batch: cov.batch || '',
          op: '',
          qty: null,
          hasCount: false,
          tagNo: cov.tagNo || '',
          note: '',
          method: '',
          ts: '',
          sistem: cov.sistem,
          isUnsynced: !!cov.isUnsynced
        });
      }
      const bKey = dashNorm(cov.batch) || '__nobatch__';
      let bNode = locNode.batchMap.get(bKey);
      if (!bNode) {
        bNode = {
          batch: cov.batch,
          rowCount: 0,
          countedCount: 0,
          qty: 0,
          hasCount: false,
          status: 'NOT_COUNTED'
        };
        locNode.batchMap.set(bKey, bNode);
      }
      bNode.rowCount++;
      if (cov.hasCount && cov.qty !== null) {
        bNode.countedCount++;
        bNode.qty += Number(cov.qty);
        bNode.hasCount = true;
      }
    }
  });

  const items = [];
  let countedWithQtyItems = 0;
  let countedZeroItems = 0;
  let partialItems = 0;
  let notCountedItems = 0;
  let totalBins = 0;
  let countedBins = 0;
  let rakAddedBins = 0;
  let needRecountItems = 0;
  let unsyncedItems = 0;

  itemMap.forEach(it => {
    const locs = [...it.locMap.values()].sort((a, b) =>
      String(a.lokasi || '').localeCompare(String(b.lokasi || ''), undefined, { numeric: true, sensitivity: 'base' })
    );
    it.locations = locs;
    it.totalBins = locs.length;
    it.countedBins = 0;
    it.uncountedBins = 0;
    it.zeroBins = 0;
    it.rakAddedCount = 0;
    let hasPartialLoc = false;

    locs.forEach(l => {
      totalBins++;
      if (l.rakAdded && !l.hasBatchlessMaster) {
        it.rakAddedCount++;
        rakAddedBins++;
      }
      if (l.locTotalRows === 0 && l.locBatchlessCoveredRows > 0) {
        l.locStatus = 'COUNTED_ZERO';
        l.displayQty = 0;
        l.batchlessCovered = true;
        it.countedBins++;
        it.zeroBins++;
        countedBins++;
      } else if (l.locCountedRows === 0) {
        l.locStatus = 'NOT_COUNTED';
        l.displayQty = null;
        it.uncountedBins++;
      } else if (l.locCountedRows < l.locTotalRows) {
        l.locStatus = 'PARTIALLY_COUNTED';
        l.displayQty = l.locTotalFisik;
        hasPartialLoc = true;
        it.countedBins++;
        countedBins++;
      } else if (l.locTotalFisik === 0) {
        l.locStatus = 'COUNTED_ZERO';
        l.displayQty = 0;
        it.countedBins++;
        it.zeroBins++;
        countedBins++;
      } else {
        l.locStatus = 'COUNTED_WITH_QTY';
        l.displayQty = l.locTotalFisik;
        it.countedBins++;
        countedBins++;
      }

      if (l.needRecount && !blindContext) {
        it.needRecountCount++;
        if (!l.recounted) it.unverifiedRecountCount++;
      }
      l.operators = [...l.operatorsSet];
      l.tags = [...l.tagsSet];
      l.batches = [...l.batchMap.values()].map(b => {
        if (b.countedCount === 0) b.status = 'NOT_COUNTED';
        else if (b.countedCount < b.rowCount) b.status = 'PARTIALLY_COUNTED';
        else if (b.qty === 0) b.status = 'COUNTED_ZERO';
        else b.status = 'COUNTED_WITH_QTY';
        return b;
      });
      l.countRecords.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
      if (blindContext || l.blindMasked) {
        l.locTotalSistem = null;
        l.needRecount = false;
      }
    });

    if (it.countedBins === 0) {
      it.itemStatus = 'NOT_COUNTED';
      it.displayQty = null;
      notCountedItems++;
    } else if (hasPartialLoc || it.countedBins < it.totalBins) {
      it.itemStatus = 'PARTIALLY_COUNTED';
      it.displayQty = it.totalFisik;
      partialItems++;
    } else if (it.totalFisik === 0) {
      it.itemStatus = 'COUNTED_ZERO';
      it.displayQty = 0;
      countedZeroItems++;
    } else {
      it.itemStatus = 'COUNTED_WITH_QTY';
      it.displayQty = it.totalFisik;
      countedWithQtyItems++;
    }

    if (it.needRecountCount > 0 && !blindContext) needRecountItems++;
    if (it.hasUnsynced) unsyncedItems++;

    it.operators = [...it.operatorsSet];
    it.tags = [...it.tagsSet];
    it.batches = [...it.batchesSet];
    it.warehouses = it.warehousesSet ? [...it.warehousesSet] : [];
    it.warehouseLabel = it.warehouses.join(', ');
    it.batchCount = it.batches.length;
    it.hay = [...it.hayParts].filter(Boolean).join(' ').toLowerCase();
    locs.forEach(l => {
      l.warehouses = l.warehousesSet ? [...l.warehousesSet] : [];
      l.warehouseLabel = l.warehouses.join(', ');
    });

    if (blindContext || it.blindMasked) {
      it.totalSistem = null;
      it.netSelisih = null;
      it.needRecountCount = 0;
      it.unverifiedRecountCount = 0;
    } else {
      it.netSelisih = (it.hasCountedBin && it.totalSistem !== null) ? (it.totalFisik - it.totalSistem) : null;
    }
    items.push(it);
  });

  // Cross-item chronological position per physical location (zero extra input from operator)
  const locSeqMap = new Map();
  items.forEach(it => {
    (it.locations || []).forEach(l => {
      if (!l || !Array.isArray(l.countRecords) || !l.countRecords.length) return;
      const whKey = String(l.sheetName || it.sheetName || '').trim().toLowerCase();
      const locKey = `${whKey}\u0001${String(l.lokasiKey || dashNorm(l.lokasi) || '').trim()}`;
      let arr = locSeqMap.get(locKey);
      if (!arr) { arr = []; locSeqMap.set(locKey, arr); }
      l.countRecords.forEach(rec => {
        arr.push({ rec, kode: String(it.kode || ''), batch: String(rec.batch || '') });
      });
    });
  });
  locSeqMap.forEach(arr => {
    const total = arr.length;
    if (total <= 1) {
      arr.forEach(entry => { entry.rec.locPos = 0; entry.rec.locTotal = 1; });
      return;
    }
    arr.sort((a, b) => {
      const ta = a.rec && a.rec.ts ? String(a.rec.ts) : '';
      const tb = b.rec && b.rec.ts ? String(b.rec.ts) : '';
      if (ta && tb && ta !== tb) return ta.localeCompare(tb);
      if (ta && !tb) return -1;
      if (!ta && tb) return 1;
      const tg = String((a.rec && a.rec.tagNo) || '').localeCompare(String((b.rec && b.rec.tagNo) || ''), undefined, { numeric: true });
      if (tg !== 0) return tg;
      const kd = a.kode.localeCompare(b.kode, undefined, { numeric: true });
      if (kd !== 0) return kd;
      return a.batch.localeCompare(b.batch, undefined, { numeric: true });
    });
    arr.forEach((entry, i) => {
      entry.rec.locPos = i + 1;
      entry.rec.locTotal = total;
    });
  });

  // Operational sort: counted items first (with qty desc, then zero/partial), or alphabetical/code fallback
  const statusRank = { COUNTED_WITH_QTY: 0, PARTIALLY_COUNTED: 1, COUNTED_ZERO: 2, NOT_COUNTED: 3 };
  items.sort((a, b) => {
    const rDiff = (statusRank[a.itemStatus] ?? 9) - (statusRank[b.itemStatus] ?? 9);
    if (rDiff !== 0) return rDiff;
    const aQty = a.totalFisik === null ? -1 : a.totalFisik;
    const bQty = b.totalFisik === null ? -1 : b.totalFisik;
    if (aQty !== bQty) return bQty - aQty;
    return String(a.kode || '').localeCompare(String(b.kode || ''), undefined, { numeric: true, sensitivity: 'base' });
  });

  const unitTotals = [...unitTotalMap.entries()]
    .map(([unit, qty]) => ({ unit, qty }))
    .sort((a, b) => b.qty - a.qty || a.unit.localeCompare(b.unit));
  const grandTotalQty = unitTotals.reduce((s, u) => s + u.qty, 0);

  const countedItemsTotal = countedWithQtyItems + countedZeroItems;
  const progressPct = items.length ? Math.round((countedItemsTotal / items.length) * 1000) / 10 : 0;
  const binProgressPct = totalBins ? Math.round((countedBins / totalBins) * 1000) / 10 : 0;

  return {
    items,
    blindContext,
    unitTotals,
    hasMixedUnits: unitTotals.length > 1,
    kpis: {
      totalItems: items.length,
      countedItems: countedItemsTotal,
      countedWithQtyItems,
      countedZeroItems,
      partialItems,
      notCountedItems,
      totalBins,
      countedBins,
      uncountedBins: Math.max(0, totalBins - countedBins),
      rakAddedBins,
      needRecountItems: blindContext ? 0 : needRecountItems,
      unsyncedItems,
      grandTotalQty,
      progressPct,
      binProgressPct
    }
  };
}

function dashCollectLoadedRows() {
  const acc = dashAccountByKey(_dash.warehouseKey);
  const accName = acc ? acc.name : _dash.warehouseKey;
  const f = _dash.f;
  const tol = getTol(typeof appState !== 'undefined' && appState.config ? appState.config.tolerancePercent : undefined);
  const appMemoVer = (typeof appState !== 'undefined' && appState) ? (appState.dashMemoVersion || 0) : 0;
  const roleStr = (typeof appState !== 'undefined' && appState && appState.auth) ? (appState.auth.role || '') : '';
  const userStr = (typeof appState !== 'undefined' && appState) ? ((appState.auth && appState.auth.username) || (appState.config && appState.config.username) || '') : '';
  const scopeMode = f.scopeMode || 'latest';

  const matchingSessions = _dash.sessions.filter(dashSessionMatchesDate);
  const loadedSessions = [];
  const sigParts = [
    _dash.warehouseKey,
    _dash.memoVersion || 0,
    appMemoVer,
    tol,
    typeof isBlindLiveSession === 'function' ? ((appState.config && appState.config.blindCount ? 'B1' : 'B0') + ':' + roleStr) : roleStr,
    f.datePreset,
    f.dateExact,
    f.dateFrom,
    f.dateTo,
    f.sessionStatus,
    f.sessionId,
    scopeMode
  ];
  let unloadedCount = 0;
  for (let i = 0; i < matchingSessions.length; i++) {
    const s = matchingSessions[i];
    const entry = _dash.cache.get(s.sessionId);
    if (entry) {
      loadedSessions.push(s);
      sigParts.push(`${s.sessionId}@${entry.updatedAt || s.updatedAt || ''}:${Array.isArray(entry.rows) ? entry.rows.length : 0}:${entry.fromLocal ? 'L' : 'C'}:${s.status || ''}`);
    } else {
      unloadedCount++;
    }
  }
  const memoKey = sigParts.join('|');
  if (_dashCollectMemo && _dashCollectMemo.key === memoKey) {
    return _dashCollectMemo.val;
  }

  const blindCtx = dashResolveBlindContext(
    typeof appState !== 'undefined' && appState ? appState.auth : null,
    typeof appState !== 'undefined' && appState ? appState.config : null,
    matchingSessions,
    _dash.cache,
    _dash.warehouseKey
  ).isBlindContext;

  const flatRows = [];
  const activeScopeSessions = dashSelectAuthoritativeSessions(loadedSessions, {
    scopeMode,
    sessionId: f.sessionId,
    username: userStr
  });
  const activeScopeIds = new Set(activeScopeSessions.map(s => s.sessionId));
  const activeFlatRows = [];

  let unmaskedUnitCounted = 0;
  let unmaskedUnitAccurate = 0;
  let hasBlindMaskedSession = blindCtx;

  loadedSessions.forEach(s => {
    const entry = _dash.cache.get(s.sessionId);
    if (!entry || !Array.isArray(entry.rows)) return;
    const docCfg = (entry.docConfig && Object.keys(entry.docConfig).length)
      ? entry.docConfig
      : ((s.docConfig && typeof s.docConfig === 'object') ? s.docConfig : {});
    const sTol = getTol(docCfg.tolerancePercent, tol);
    const sStatus = entry.status || s.status || 'final';
    const blindMask = blindCtx || (typeof isBlindLiveSession === 'function' ? isBlindLiveSession(sStatus, docCfg) : false);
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
    const inActiveScope = activeScopeIds.has(s.sessionId);
    if (!blindMask && audit.summary && inActiveScope) {
      unmaskedUnitCounted += (audit.summary.counted || 0);
      unmaskedUnitAccurate += (audit.accurateUnits || 0);
    }
    const dk = entry.dateKey || s.dateKey || dashDateKey(meta.updatedAt);
    audit.items.forEach(it => {
      const enrichedRow = {
        ...it,
        _rawRow: entry.rows[it.no - 1] || null,
        sessionId: s.sessionId,
        sessionDateKey: dk,
        sessionDateLabel: dashFmtDateOnly(dk),
        sessionUpdatedAt: meta.updatedAt,
        sessionCutOffAt: meta.cutOffAt || '',
        sessionStatus: meta.status,
        sessionOperator: meta.operator || it.opNames[0] || '-',
        hasLocalUnsynced: !!(s.hasLocalUnsynced || entry.fromLocal),
        warehouseName: accName,
        sheetName: _dash.warehouseKey,
        tolerancePercent: sTol
      };
      flatRows.push(enrichedRow);
      if (inActiveScope) activeFlatRows.push(enrichedRow);
    });
  });

  const res = {
    memoKey,
    accName,
    matchingSessions,
    loadedSessions,
    activeScopeSessions,
    activeScopeMode: scopeMode,
    unloadedCount,
    flatRows,
    activeFlatRows,
    unmaskedUnitCounted,
    unmaskedUnitAccurate,
    hasBlindMaskedSession,
    blindContext: blindCtx || hasBlindMaskedSession
  };
  _dashCollectMemo = { key: memoKey, val: res };
  return res;
}

function dashMatchesCondition(it, cond) {
  if (!cond) return true;
  if (cond === 'selisih') return !it.blindMasked && !!it.isDiff;
  if (cond === 'rakAdded') return !!it.rakAdded;
  if (cond === 'newItem') return !!it.isNewItem;
  if (cond === 'moved') return !!(it.lokasiAsal && it.lokasiAsal !== it.lokasi);
  if (cond === 'zeroFisik') return it.hasValue && Number(it.fisik) === 0;
  if (cond === 'zeroSistem') return it.sistem !== null && it.sistem !== undefined && !it.blindMasked && Number(it.sistem) === 0;
  if (cond === 'aged180') return !!it.isAged180;
  if (cond === 'unverifiedRecount') return !it.blindMasked && !!(it.needRecount && !it.recounted);
  if (cond === 'tagged') return !!it.tagNo;
  return true;
}

function dashCovStatusMeta(statusKey) {
  switch (statusKey) {
    case 'COUNTED_WITH_QTY': return { label: 'Ada Fisik', short: 'Ada Fisik', cls: 'ok' };
    case 'COUNTED_ZERO': return { label: 'Terhitung 0', short: 'Fisik 0', cls: 'zero' };
    case 'PARTIALLY_COUNTED': return { label: 'Sebagian Lokasi', short: 'Sebagian', cls: 'warn' };
    case 'NOT_COUNTED': return { label: 'Belum Dihitung', short: 'Belum', cls: 'idle' };
    default: return { label: statusKey || '-', short: statusKey || '-', cls: 'idle' };
  }
}

function dashFormatQtyHtml(val, unit, escFn) {
  if (val === null || val === undefined || val === '') return '–';
  const esc = escFn || escapeHtml;
  const numTx = fmtNumId(val);
  const rawU = unit ? String(unit).trim() : '';
  const showInlineUnit = !!(rawU && !(typeof isAmbiguousUnit === 'function' ? isAmbiguousUnit(rawU) : /^\d/.test(rawU)));
  return showInlineUnit ? `${numTx} <span class="dash-qty-unit">${esc(rawU)}</span>` : numTx;
}

function dashFormatShortDateTime(ts) {
  if (!ts) return '';
  const d = typeof parseSafeDate === 'function' ? parseSafeDate(ts) : new Date(ts);
  if (!d || isNaN(d.getTime())) return (typeof fmtShortTime === 'function' ? fmtShortTime(ts) : '') || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const day = d.getDate();
  const mon = months[d.getMonth()] || '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${mon} ${hh}.${mm}`;
}

function dashMetaSpansHtml(parts) {
  return parts.filter(Boolean).map(p => `<span class="dash-meta-tok">${p}</span>`).join('');
}

function renderLevel3Html(loc, opts) {
  const esc = escapeHtml;
  const activeScopeMode = (opts && opts.activeScopeMode) || 'latest';
  const isBlind = !!(opts && opts.isBlind);
  const unit = (opts && opts.unit) || '';
  const rawRecs = Array.isArray(loc.countRecords) ? loc.countRecords : [];
  const detList = Array.isArray(loc.detailEntries) ? loc.detailEntries : [];
  const uncountedDets = detList.filter(d => d && !d.hasCount);

  if (!rawRecs.length && !uncountedDets.length) {
    return `<div class="dash-lvl3-empty">Belum ada catatan hitungan fisik untuk lokasi ini.</div>`;
  }

  // Chronological order (#1 = first counted) so tag order matches field counting sequence
  const recs = rawRecs.slice().sort((a, b) => {
    const ta = a && a.ts ? String(a.ts) : '';
    const tb = b && b.ts ? String(b.ts) : '';
    if (ta && tb && ta !== tb) return ta.localeCompare(tb);
    return String((a && a.tagNo) || '').localeCompare(String((b && b.tagNo) || ''), undefined, { numeric: true });
  });
  const totalLines = recs.length + uncountedDets.length;
  const showIdx = totalLines > 1;
  const colSpan = showIdx ? 4 : 3;
  const headLabel = recs.length > 0
    ? `Rincian ${esc(loc.lokasi)} (${recs.length} hitungan${uncountedDets.length ? `, ${uncountedDets.length} belum` : ''})`
    : `Rincian ${esc(loc.lokasi)} (${uncountedDets.length} belum dihitung)`;

  const locWhLabel = loc.warehouseLabel || (opts && opts.warehouseName) || '';
  const locWhSheet = loc.sheetName || (opts && opts.warehouseKey) || '';
  const locWhList = Array.isArray(loc.warehouses) ? loc.warehouses : [];
  const hasMultiWh = locWhList.length > 1;
  const locWhBadge = (locWhLabel && typeof whOriginBadgeHtml === 'function')
    ? whOriginBadgeHtml(locWhLabel, locWhSheet, { compact: true, prefix: 'Gudang: ' })
    : '';

  const recRowsHtml = recs.map((rec, idx) => {
    const timeStr = rec.ts ? (dashFormatShortDateTime(rec.ts) || fmtShortTime(rec.ts) || fmtTs(rec.ts)) : '';
    const rawTag = rec.tagNo ? String(rec.tagNo).trim() : '';
    const tagTokens = rawTag ? rawTag.split(',').map(s => s.trim()).filter(Boolean) : [];
    const isMultiTag = tagTokens.length > 1;
    const recWh = rec.warehouseName || locWhLabel;
    // Only repeat warehouse on individual rows when header has no badge or the rack mixes warehouses
    const showRecWh = !!(recWh && (!locWhBadge || hasMultiWh || recWh !== locWhLabel));
    const metaParts = [
      rec.op ? esc(rec.op) : '-',
      showRecWh ? `Gudang: ${esc(recWh)}` : '',
      timeStr ? esc(timeStr) : '',
      rec.method ? esc(rec.method) : '',
      activeScopeMode === 'multi' && rec.sessionId ? `Sesi ${esc(rec.sessionId.slice(-6))}` : ''
    ].filter(Boolean);
    const crossPosHtml = (rec.locTotal > 1 && rec.locTotal > recs.length && rec.locPos > 0)
      ? `<span class="dash-loc-pos-note tnum">Urutan #${rec.locPos}/${rec.locTotal} di ${esc(loc.lokasi)}</span>`
      : '';
    const flagsHtml = [
      crossPosHtml,
      rec.isUnsynced ? `<span class="dash-rec-flag is-warn">Belum sinkron</span>` : '',
      (!isBlind && rec.recounted) ? `<span class="dash-rec-flag is-ok">Terverif${rec.recountedBy ? ' · ' + esc(rec.recountedBy) : ''}</span>` : ''
    ].filter(Boolean).join('');
    const tagCellHtml = rawTag
      ? `<span class="dash-lvl3-tags-val tnum">${esc(rawTag)}</span>${isMultiTag ? `<span class="dash-lvl3-tag-cnt">(${tagTokens.length} tag gabungan)</span>` : ''}`
      : `<span class="dash-lvl3-dash">–</span>`;
    const copyBtnHtml = isMultiTag
      ? `<button type="button" class="dash-tag-copy-btn" data-act="dash-click" data-kind="copyTags" data-val="${esc(rawTag)}" title="Salin semua tag" aria-label="Salin ${tagTokens.length} tag">Salin</button>`
      : '';
    return `<tbody class="dash-lvl3-rec">
      <tr class="dash-lvl3-tr-main">
        ${showIdx ? `<td class="is-idx tnum"><span class="dash-lvl3-num">#${idx + 1}</span></td>` : ''}
        <td class="is-batch tnum">${rec.batch ? esc(rec.batch) : `<span class="dash-lvl3-dash">–</span>`}</td>
        <td class="is-tag">${tagCellHtml}</td>
        <td class="is-qty tnum">${dashFormatQtyHtml(rec.qty, unit, esc)}</td>
      </tr>
      <tr class="dash-lvl3-tr-meta">
        <td colspan="${colSpan}">
          <div class="dash-lvl3-meta-bar">
            <div class="dash-lvl3-meta tnum">${dashMetaSpansHtml(metaParts)}${flagsHtml}</div>
            ${copyBtnHtml}
          </div>
          ${isMultiTag ? `<div class="dash-lvl3-merged-note">Total gabungan — rincian qty per tag tidak tersimpan</div>` : ''}
          ${rec.note ? `<div class="dash-lvl3-note">${esc(rec.note)}</div>` : ''}
        </td>
      </tr>
    </tbody>`;
  }).join('');

  const uncountedRowsHtml = uncountedDets.map((det, idx) => {
    const rawDetTag = det.tagNo ? String(det.tagNo).trim() : '';
    const sysPart = (!isBlind && det.sistem !== null && det.sistem !== undefined) ? `Sistem ${fmtNumId(det.sistem)}` : '';
    return `<tbody class="dash-lvl3-rec is-pending">
      <tr class="dash-lvl3-tr-main">
        ${showIdx ? `<td class="is-idx tnum"><span class="dash-lvl3-num">#${recs.length + idx + 1}</span></td>` : ''}
        <td class="is-batch tnum">${det.batch ? esc(det.batch) : `<span class="dash-lvl3-dash">Tanpa Batch</span>`}</td>
        <td class="is-tag">${rawDetTag ? `<span class="dash-lvl3-tags-val tnum">${esc(rawDetTag)}</span>` : `<span class="dash-lvl3-dash">–</span>`}</td>
        <td class="is-qty is-idle tnum">–</td>
      </tr>
      <tr class="dash-lvl3-tr-meta">
        <td colspan="${colSpan}">
          <div class="dash-lvl3-meta-bar">
            <div class="dash-lvl3-meta tnum"><span class="dash-rec-flag">Belum dihitung</span>${sysPart ? dashMetaSpansHtml([sysPart]) : ''}</div>
          </div>
        </td>
      </tr>
    </tbody>`;
  }).join('');

  return `
    <div class="dash-lvl3-list" role="region" aria-label="Rincian hitungan di ${esc(loc.lokasi)}">
      <div class="dash-lvl3-head">
        <span class="dash-lvl3-head-title"${locWhBadge ? ` title="Gudang: ${esc(locWhLabel)}"` : ''}>${headLabel}${locWhBadge ? ` ${locWhBadge}` : ''}</span>
        ${totalLines > 1 ? `<span class="tnum">Total: <b>${dashFormatQtyHtml(loc.displayQty, unit, esc)}</b></span>` : ''}
      </div>
      <table class="dash-lvl3-table${showIdx ? ' has-idx' : ''}">
        <thead>
          <tr>
            ${showIdx ? '<th class="is-idx">#</th>' : ''}
            <th class="is-batch">Batch</th>
            <th class="is-tag">Tag STO</th>
            <th class="is-qty">Qty</th>
          </tr>
        </thead>
        ${recRowsHtml}
        ${uncountedRowsHtml}
      </table>
    </div>`;
}

function renderLevel2Html(it, opts) {
  const esc = escapeHtml;
  const isBlind = !!(opts && opts.isBlind);
  const warehouseKey = (opts && opts.warehouseKey) || _dash.warehouseKey;
  const itemWhLabel = it.warehouseLabel || (opts && opts.warehouseName) || '';
  const itemWhBadge = (itemWhLabel && typeof whOriginBadgeHtml === 'function')
    ? whOriginBadgeHtml(itemWhLabel, it.sheetName || warehouseKey, { compact: true, prefix: 'Gudang: ' })
    : '';
  const locs = it.locations || [];
  const allLocsAdded = locs.length > 1 && locs.every(l => l.rakAdded && !l.hasBatchlessMaster);
  const hasStickyCtx = locs.length >= 3;
  const locOpts = { ...opts, warehouseName: itemWhLabel, warehouseKey: it.sheetName || warehouseKey, unit: it.unit || '' };
  const totalActualHtml = it.displayQty === null ? 'Belum dihitung' : dashFormatQtyHtml(it.displayQty, it.unit, esc);
  return `
    <div class="dash-lvl2-panel" role="region" aria-label="Distribusi lokasi ${esc(it.kode)}">
      <div class="dash-lvl2-head">
        <div class="dash-lvl2-head-info">
          <b>Distribusi Lokasi (${locs.length} rak)</b>
          ${itemWhBadge ? ` ${itemWhBadge}` : ''}
          ${allLocsAdded ? ` <span class="dash-lvl2-note-muted">· Semua di luar master</span>` : ''}
          <span class="dash-lvl2-sub tnum">· Total aktual: <b>${totalActualHtml}</b></span>
          ${it.spesifikasi ? `<div class="dash-lvl2-spek">${esc(it.kode)} · ${esc(it.nama)} — <b>${esc(it.spesifikasi)}</b></div>` : ''}
        </div>
        <div class="dash-lvl2-acts">
          <button type="button" class="dash-row-btn" data-act="open-stock-card" data-code="${esc(it.kode)}" data-sheet="${esc(warehouseKey)}" data-blind="${isBlind ? '1' : '0'}">Kartu Stok</button>
          <button type="button" class="dash-row-btn" data-act="dash-cycle-sku" data-code="${esc(it.kode)}" data-sheet="${esc(warehouseKey)}" title="Hitung / Cycle Count" aria-label="Hitung / Cycle Count ${esc(it.kode)}">Cycle Count</button>
        </div>
      </div>
      ${hasStickyCtx ? `<div class="dash-lvl2-sticky-bar" aria-label="Ringkasan item aktif">
        <span class="dash-lvl2-sticky-sku"><b class="dash-lvl2-sticky-code">${esc(it.kode)}</b>${it.nama ? ` · ${esc(it.nama)}` : ''}</span>
        <span class="dash-lvl2-sticky-qty tnum">${totalActualHtml}</span>
      </div>` : ''}
      <div class="dash-lvl2-list">
        ${locs.map(loc => {
          const locOpen = _dash.expandedLocs.has(loc.compositeKey);
          const stMeta = dashCovStatusMeta(loc.locStatus);
          const recCount = loc.countRecords ? loc.countRecords.length : 0;
          const detList = Array.isArray(loc.detailEntries) ? loc.detailEntries : [];
          const pendingDetCount = detList.filter(d => d && !d.hasCount).length;
          const qtyTx = dashFormatQtyHtml(loc.displayQty, it.unit, esc);
          const flags = [];
          if (loc.batchlessCovered) flags.push('Tanpa batch master');
          if (loc.rakAdded && !loc.hasBatchlessMaster && !allLocsAdded) flags.push('Lokasi baru');
          if (loc.movedFrom && loc.movedFrom !== loc.lokasi) flags.push(`Asal ${esc(loc.movedFrom)}`);
          if (loc.hasUnsynced) flags.push('Belum sinkron');
          const opTx = loc.operators.length ? loc.operators.join(', ') : (loc.batchlessCovered ? 'Dihitung di rak lain' : (loc.locCountedRows > 0 ? '-' : 'Belum dihitung'));
          const timeTx = loc.lastCountedAt ? (dashFormatShortDateTime(loc.lastCountedAt) || fmtShortTime(loc.lastCountedAt) || fmtTs(loc.lastCountedAt)) : '';
          const tagSummary = loc.tags.length === 1
            ? `Tag ${esc(loc.tags[0])}`
            : (loc.tags.length > 1 ? `${loc.tags.length} tag` : '');
          const batchSummary = loc.batches.length === 1 && loc.batches[0].batch
            ? `Batch ${esc(loc.batches[0].batch)}`
            : (loc.batches.length > 1 ? `${loc.batches.length} batch` : '');
          const countSummary = recCount > 1
            ? `${recCount} hitungan`
            : (pendingDetCount > 0 && recCount > 0 ? `${recCount} selesai · ${pendingDetCount} belum` : '');
          const metaParts = [
            esc(opTx),
            timeTx ? esc(timeTx) : '',
            countSummary,
            tagSummary,
            batchSummary,
            ...flags.map(x => `<span class="dash-flag-inline">${x}</span>`)
          ].filter(Boolean);

          return `<div class="dash-lvl2-loc ${locOpen ? 'is-open' : ''}" data-dash-loc="${esc(loc.compositeKey)}">
            <button type="button" class="dash-lvl2-row-btn" data-act="dash-click" data-kind="toggleLoc" data-val="${esc(loc.compositeKey)}" aria-expanded="${locOpen ? 'true' : 'false'}">
              <span class="dash-chev ${locOpen ? 'is-open' : ''}" aria-hidden="true">▸</span>
              <div class="dash-lvl2-loc-main">
                <div class="dash-lvl2-loc-top">
                  <span class="dash-lvl2-loc-name">${esc(loc.lokasi)}</span>
                  <span class="dash-loc-st is-${stMeta.cls}">${esc(stMeta.short)}</span>
                </div>
                <div class="dash-lvl2-meta tnum">${dashMetaSpansHtml(metaParts)}</div>
              </div>
              <div class="dash-lvl2-loc-qty tnum ${loc.locStatus === 'NOT_COUNTED' ? 'is-idle' : (loc.locStatus === 'COUNTED_ZERO' ? 'is-zero' : '')}">${qtyTx}</div>
            </button>
            ${locOpen ? renderLevel3Html(loc, locOpts) : ''}
          </div>`;
        }).join('')}
      </div>
    </div>`;
}

function dashSortOpItems(items, sortBy, isBlind) {
  if (!Array.isArray(items) || items.length < 2) return items || [];
  const mode = (isBlind && sortBy === 'selisih_desc') ? 'default' : (sortBy || 'default');
  if (mode === 'default') return items;
  const cmpCode = (a, b) =>
    String(a.kode || '').localeCompare(String(b.kode || ''), undefined, { numeric: true, sensitivity: 'base' }) ||
    String(a.nama || '').localeCompare(String(b.nama || ''), undefined, { sensitivity: 'base' }) ||
    String(a.unit || '').localeCompare(String(b.unit || ''), undefined, { sensitivity: 'base' });
  const copy = items.slice();
  copy.sort((a, b) => {
    if (mode === 'code_asc') return cmpCode(a, b);
    if (mode === 'qty_desc' || mode === 'qty_asc') {
      const aHas = a.displayQty !== null && a.displayQty !== undefined;
      const bHas = b.displayQty !== null && b.displayQty !== undefined;
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas && a.displayQty !== b.displayQty) {
        return mode === 'qty_desc' ? (b.displayQty - a.displayQty) : (a.displayQty - b.displayQty);
      }
      return cmpCode(a, b);
    }
    if (mode === 'bins_desc') {
      return (b.totalBins - a.totalBins) || (b.countedBins - a.countedBins) || cmpCode(a, b);
    }
    if (mode === 'uncounted_desc') {
      return (b.uncountedBins - a.uncountedBins) || (b.totalBins - a.totalBins) || cmpCode(a, b);
    }
    if (mode === 'selisih_desc') {
      const aHas = a.netSelisih !== null && a.netSelisih !== undefined;
      const bHas = b.netSelisih !== null && b.netSelisih !== undefined;
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas) {
        const diff = Math.abs(b.netSelisih) - Math.abs(a.netSelisih);
        if (diff !== 0) return diff;
      }
      return cmpCode(a, b);
    }
    return cmpCode(a, b);
  });
  return copy;
}

function dashComputeCountingPace(flatRows) {
  const rows = Array.isArray(flatRows) ? flatRows : [];
  const bySess = new Map();
  rows.forEach(it => {
    if (!it) return;
    const rawRow = it._rawRow || null;
    const own = rawRow
      ? (typeof hasStokValue === 'function' ? hasStokValue(rawRow.stokFisik) : (rawRow.stokFisik !== '' && rawRow.stokFisik !== null && rawRow.stokFisik !== undefined && !isNaN(Number(rawRow.stokFisik))))
      : !!it.hasValue;
    if (!own && !it.hasValue) return;
    const sid = it.sessionId || '__single__';
    let b = bySess.get(sid);
    if (!b) {
      b = {
        tsList: [],
        itemKeys: new Set(),
        locKeys: new Set(),
        cutOffAt: it.sessionCutOffAt || '',
        fallbackEndAt: it.sessionUpdatedAt || ''
      };
      bySess.set(sid, b);
    }
    if (!b.cutOffAt && it.sessionCutOffAt) b.cutOffAt = it.sessionCutOffAt;
    if (it.sessionUpdatedAt && (!b.fallbackEndAt || String(it.sessionUpdatedAt) > String(b.fallbackEndAt))) b.fallbackEndAt = it.sessionUpdatedAt;
    b.itemKeys.add(dashNorm(it.kode) + '\u0001' + dashNorm(it.unit));
    b.locKeys.add(it.lokasiKey || dashNorm(it.lokasi));
    if (own) {
      if (rawRow) {
        if (rawRow.countedAt) b.tsList.push(rawRow.countedAt);
        if (Array.isArray(rawRow.operators)) rawRow.operators.forEach(o => { if (o && !o.del && o.ts) b.tsList.push(o.ts); });
        if (Array.isArray(rawRow.countRecords)) rawRow.countRecords.forEach(cr => { if (cr && cr.ts) b.tsList.push(cr.ts); });
      } else if (Array.isArray(it.ops) && it.ops.length) {
        it.ops.forEach(o => { if (o && o.ts) b.tsList.push(o.ts); });
      }
    }
  });
  const buckets = [...bySess.values()].map(b => ({
    tsList: b.tsList,
    itemCount: b.itemKeys.size,
    locCount: b.locKeys.size,
    cutOffAt: b.cutOffAt,
    fallbackEndAt: b.fallbackEndAt
  }));
  return calcCountingPaceMetrics(buckets);
}

function dashInitials(name) {
  const parts = String(name || 'OP').trim().split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return 'OP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function dashComputeOperatorStats(flatRows, activeScopeSessions, opts) {
  const o = opts || {};
  const rows = Array.isArray(flatRows) ? flatRows : [];
  const sessions = Array.isArray(activeScopeSessions) ? activeScopeSessions : [];

  const activeSet = new Set();
  const liveSessionSids = new Set();
  sessions.forEach(s => {
    if (!s) return;
    const st = String(s.status || '').toLowerCase();
    if (st === 'shared' || st === 'draft') liveSessionSids.add(s.sessionId);
    if (Array.isArray(s.operatorStats)) {
      s.operatorStats.forEach(os => {
        if (os && os.activeNow && os.name) activeSet.add(dashNorm(os.name));
      });
    }
  });
  if (typeof SH !== 'undefined' && SH && SH.sid && liveSessionSids.has(SH.sid) && Array.isArray(SH.parts)) {
    SH.parts.forEach(p => {
      const nm = p && (p.u || p.user || (typeof p === 'string' ? p : ''));
      if (nm && (p.ago === undefined || Number(p.ago) < 90)) activeSet.add(dashNorm(nm));
    });
  }

  const sessionOpsMap = new Map();
  const opMap = new Map();
  const teamRakSet = new Set();
  let totalTx = 0;

  const ensureOp = (rawName) => {
    const nm = String(rawName || 'Petugas').trim() || 'Petugas';
    const low = nm.toLowerCase();
    let rec = opMap.get(low);
    if (!rec) {
      rec = {
        name: nm,
        txCount: 0,
        rakMap: new Map(),
        rowSet: new Set(),
        bySess: new Map(),
        lastAt: ''
      };
      opMap.set(low, rec);
    }
    return rec;
  };

  rows.forEach((it, rowIdx) => {
    if (!it || it.isBatchlessMasterCovered) return;
    const rawRow = it._rawRow || null;
    const own = rawRow
      ? (typeof hasStokValue === 'function' ? hasStokValue(rawRow.stokFisik) : (rawRow.stokFisik !== '' && rawRow.stokFisik !== null && rawRow.stokFisik !== undefined && !isNaN(Number(rawRow.stokFisik))))
      : (!!it.hasValue && !it.notFoundAtLoc);
    if (!own) return;

    const sid = it.sessionId || '__single__';
    let sOps = sessionOpsMap.get(sid);
    if (!sOps) {
      sOps = new Set();
      sessionOpsMap.set(sid, sOps);
    }

    const rowLok = String(it.lokasi || (rawRow && rawRow['Lokasi']) || '').trim();
    const rowTs = (rawRow ? rawRow.countedAt : it.countedAt) || it.sessionUpdatedAt || '';

    let entries = [];
    const activeRawOps = (rawRow && Array.isArray(rawRow.operators))
      ? rawRow.operators.filter(x => x && !x.del && (x.op || (x.qty !== null && x.qty !== undefined && !isNaN(Number(x.qty)))))
      : [];
    const activeRawWalk = (!activeRawOps.length && rawRow && Array.isArray(rawRow.countRecords))
      ? rawRow.countRecords.filter(cr => cr && cr.qty !== undefined && cr.qty !== null && !isNaN(Number(cr.qty)))
      : [];

    if (activeRawOps.length) {
      entries = activeRawOps.map(x => ({ op: String(x.op || rawRow.countedBy || it.sessionOperator || 'Petugas').trim(), ts: x.ts || rowTs, lok: rowLok }));
    } else if (activeRawWalk.length) {
      entries = activeRawWalk.map(cr => ({ op: String(cr.op || rawRow.countedBy || it.sessionOperator || 'Petugas').trim(), ts: cr.ts || rowTs, lok: cr.lokasi || rowLok }));
    } else if (Array.isArray(it.countRecords) && it.countRecords.length) {
      it.countRecords.filter(cr => cr && !cr.isWalkInferred).forEach(cr => {
        const rawOpStr = String(cr.op || it.sessionOperator || 'Petugas').trim();
        if (rawOpStr.includes(',')) {
          rawOpStr.split(',').forEach(p => {
            const nm = p.trim();
            if (nm && nm !== '-') entries.push({ op: nm, ts: cr.ts || rowTs, lok: cr.lokasi || rowLok });
          });
        } else if (rawOpStr && rawOpStr !== '-') {
          entries.push({ op: rawOpStr, ts: cr.ts || rowTs, lok: cr.lokasi || rowLok });
        }
      });
    }
    if (!entries.length) {
      const fb = String((rawRow && rawRow.countedBy) || it.sessionOperator || 'Petugas').trim();
      fb.split(',').forEach(p => {
        const nm = p.trim();
        if (nm && nm !== '-') entries.push({ op: nm, ts: rowTs, lok: rowLok });
      });
    }
    if (!entries.length) entries.push({ op: 'Petugas', ts: rowTs, lok: rowLok });

    entries.forEach(ent => {
      const rec = ensureOp(ent.op);
      const low = rec.name.toLowerCase();
      sOps.add(low);
      rec.txCount += 1;
      totalTx += 1;
      rec.rowSet.add(sid + '\u0001' + rowIdx);

      const lokText = String(ent.lok || rowLok || '').trim();
      const lokNorm = (lokText && lokText !== '-') ? dashNorm(lokText) : '';
      if (lokNorm) {
        if (!rec.rakMap.has(lokNorm)) rec.rakMap.set(lokNorm, lokText);
        teamRakSet.add(lokNorm);
      }

      let sb = rec.bySess.get(sid);
      if (!sb) {
        sb = {
          tsList: [],
          itemKeys: new Set(),
          locKeys: new Set(),
          cutOffAt: it.sessionCutOffAt || '',
          fallbackEndAt: it.sessionUpdatedAt || ''
        };
        rec.bySess.set(sid, sb);
      }
      sb.itemKeys.add(sid + '\u0001' + rowIdx);
      if (lokNorm) sb.locKeys.add(lokNorm);
      if (!sb.cutOffAt && it.sessionCutOffAt) sb.cutOffAt = it.sessionCutOffAt;
      if (it.sessionUpdatedAt && (!sb.fallbackEndAt || String(it.sessionUpdatedAt) > String(sb.fallbackEndAt))) sb.fallbackEndAt = it.sessionUpdatedAt;

      const d = ent.ts ? parseSafeDate(ent.ts) : null;
      if (d) {
        const iso = d.toISOString();
        sb.tsList.push(iso);
        if (!rec.lastAt || iso > rec.lastAt) rec.lastAt = iso;
      }
    });
  });

  if (!opMap.size && !o.hasNonOpFilter && sessions.length) {
    const previewMap = new Map();
    sessions.forEach(s => {
      if (!s || !Array.isArray(s.operatorStats)) return;
      s.operatorStats.forEach(os => {
        if (!os || !os.name) return;
        const low = dashNorm(os.name);
        let p = previewMap.get(low);
        if (!p) {
          p = {
            name: os.name,
            initials: dashInitials(os.name),
            txCount: 0,
            rakCount: 0,
            itemCount: 0,
            activeMs: 0,
            avgMsPerItem: null,
            avgPerItemLabel: '–',
            activeLabel: '–',
            rakPreview: '',
            lastAt: os.lastAt || '',
            activeNow: false
          };
          previewMap.set(low, p);
        }
        p.txCount += Number(os.txCount) || 0;
        p.rakCount += Number(os.rakCount) || 0;
        p.itemCount += Number(os.itemCount) || 0;
        p.activeMs += Number(os.activeMs) || 0;
        if (os.activeNow || activeSet.has(low)) p.activeNow = true;
        if (os.lastAt && (!p.lastAt || String(os.lastAt) > String(p.lastAt))) p.lastAt = os.lastAt;
      });
    });
    const list = [...previewMap.values()].map(p => {
      const avgMs = (p.activeMs > 0 && p.itemCount > 0) ? Math.round(p.activeMs / p.itemCount) : null;
      return {
        ...p,
        avgMsPerItem: avgMs,
        avgPerItemLabel: avgMs !== null ? formatPaceDurationId(avgMs) : '–',
        activeLabel: p.activeMs > 0 ? formatPaceDurationId(p.activeMs) : '–'
      };
    }).sort((a, b) => (b.txCount - a.txCount) || (b.rakCount - a.rakCount) || (b.activeNow ? 1 : 0) - (a.activeNow ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
    const sumTx = list.reduce((s, x) => s + x.txCount, 0);
    const maxRaks = sessions.reduce((s, x) => s + ((x && x.pace && Number(x.pace.totalRaks)) || 0), 0);
    return { list, totalTx: sumTx, totalRaks: maxRaks, hasLiveSession: liveSessionSids.size > 0, isPreview: true };
  }

  if (!o.hasNonOpFilter) {
    activeSet.forEach(low => {
      if (!opMap.has(low)) {
        let disp = low;
        sessions.forEach(s => {
          const hit = Array.isArray(s && s.operatorStats) ? s.operatorStats.find(x => x && dashNorm(x.name) === low) : null;
          if (hit && hit.name) disp = hit.name;
        });
        if (typeof SH !== 'undefined' && SH && Array.isArray(SH.parts)) {
          const hp = SH.parts.find(x => x && dashNorm(x.u || x.user || x) === low);
          if (hp && (hp.u || hp.user)) disp = hp.u || hp.user;
        }
        ensureOp(disp);
      }
    });
  }

  const list = [];
  opMap.forEach((b, low) => {
    const itemCount = b.rowSet.size;
    const rakNames = [...b.rakMap.values()].sort((a, c) => String(a).localeCompare(String(c), undefined, { numeric: true, sensitivity: 'base' }));
    const rakCount = rakNames.length;
    const rakPreview = rakNames.length > 2
      ? `${rakNames[0]}, ${rakNames[1]} (+${rakNames.length - 2})`
      : rakNames.join(', ');

    const buckets = [];
    b.bySess.forEach((sb, sid) => {
      const sOpsCount = sessionOpsMap.get(sid) ? sessionOpsMap.get(sid).size : 1;
      buckets.push({
        tsList: sb.tsList,
        itemCount: sb.itemKeys.size,
        locCount: sb.locKeys.size,
        cutOffAt: sOpsCount <= 1 ? sb.cutOffAt : '',
        fallbackEndAt: sOpsCount <= 1 ? sb.fallbackEndAt : ''
      });
    });
    const pace = (typeof calcCountingPaceMetrics === 'function')
      ? calcCountingPaceMetrics(buckets)
      : { activeMs: 0, activeLabel: '–', avgMsPerItem: null, avgPerItemLabel: '–' };

    list.push({
      name: b.name,
      initials: dashInitials(b.name),
      txCount: b.txCount,
      rakCount,
      itemCount,
      rakPreview,
      activeMs: pace.activeMs || 0,
      activeLabel: pace.activeLabel || '–',
      avgMsPerItem: pace.avgMsPerItem !== undefined ? pace.avgMsPerItem : null,
      avgPerItemLabel: pace.avgPerItemLabel || '–',
      lastAt: b.lastAt || '',
      activeNow: activeSet.has(low)
    });
  });

  list.sort((a, b) => {
    if (b.txCount !== a.txCount) return b.txCount - a.txCount;
    if (b.rakCount !== a.rakCount) return b.rakCount - a.rakCount;
    if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
    if (b.activeNow !== a.activeNow) return b.activeNow ? 1 : -1;
    return String(a.name).localeCompare(String(b.name));
  });

  return {
    list,
    totalTx,
    totalRaks: teamRakSet.size,
    hasLiveSession: liveSessionSids.size > 0,
    isPreview: false
  };
}

function dashBuildOperatorCardsHtml(opStatModel, opts) {
  const m = opStatModel || { list: [], totalTx: 0, totalRaks: 0, hasLiveSession: false };
  const list = Array.isArray(m.list) ? m.list : [];
  if (!list.length) return '';

  const o = opts || {};
  const esc = escapeHtml;
  const selectedOpLow = dashNorm(o.selectedOperator || '');
  const myLow = dashNorm((typeof appState !== 'undefined' && appState && appState.auth && appState.auth.username) || '');
  const scopePrefix = String(o.warehouseKey || '') + '|' + String(o.scopeKey || '');
  const isLive = !!m.hasLiveSession;
  const maxTx = Math.max(1, ...list.map(x => Number(x.txCount) || Number(x.itemCount) || 0));
  const limit = 6;
  const isExpanded = !!_dash.opsExpanded;
  const isAllDetailOpen = !!_dash.opsDetailOpen;
  const visible = (!isExpanded && list.length > limit) ? list.slice(0, limit) : list;
  const syncTime = _dash.lastLiveSyncAt ? fmtShortTime(_dash.lastLiveSyncAt) : '';
  const opRenderSig = scopePrefix + '|' + selectedOpLow + '|' + (isExpanded ? '1' : '0') + '|' + (isAllDetailOpen ? '1' : '0') + '|' + (isLive ? '1' : '0') + '|' + syncTime;

  const nextSeen = new Set();
  const cardsHtml = visible.map((op, idx) => {
    const opKey = scopePrefix + '::' + dashNorm(op.name);
    nextSeen.add(opKey);
    const txVal = Number(op.txCount) || 0;
    const rakVal = Number(op.rakCount) || 0;
    const itemVal = Number(op.itemCount) || 0;
    const prevObj = _dashOpPrevVals.get(opKey);
    const isSameStatic = !!(prevObj && prevObj.tx === txVal && prevObj.rak === rakVal && prevObj.sig === opRenderSig);
    const isEntering = isSameStatic ? (prevObj.anim === 'enter') : !_dashOpSeenKeys.has(opKey);
    const isBumped = isSameStatic ? (prevObj.anim === 'bump') : (!isEntering && !!prevObj && (prevObj.tx !== txVal || prevObj.rak !== rakVal));
    const txFrom = isEntering ? 0 : (prevObj ? prevObj.tx : txVal);
    const rakFrom = isEntering ? 0 : (prevObj ? prevObj.rak : rakVal);
    const animMode = isEntering ? 'enter' : (isBumped ? 'bump' : '');
    _dashOpSeenKeys.add(opKey);
    _dashOpPrevVals.set(opKey, { tx: txVal, rak: rakVal, anim: animMode, sig: opRenderSig });

    const isMe = !!(myLow && dashNorm(op.name) === myLow);
    const isSelected = !!(selectedOpLow && dashNorm(op.name) === selectedOpLow);
    const isDetailOpen = isAllDetailOpen || isSelected;
    const sharePct = m.totalTx > 0 ? Math.round((txVal / m.totalTx) * 100) : 0;
    const barPct = txVal > 0 ? Math.max(8, Math.min(100, Math.round((txVal / maxTx) * 100))) : 0;
    const hasPace = !!(op.avgPerItemLabel && op.avgPerItemLabel !== '–');
    const paceDisp = hasPace ? `~${op.avgPerItemLabel}` : '–';
    const roleLabel = op.activeNow ? 'Online aktif' : (isLive ? 'Tercatat di sesi' : 'Petugas STO');
    const footLeft = op.rakPreview ? `${itemVal} item · ${op.rakPreview}` : `${itemVal} item unik`;
    const footRight = op.activeMs > 0
      ? `Durasi ${op.activeLabel}`
      : (op.lastAt ? `Update ${fmtShortTime(op.lastAt)}` : (op.activeNow ? 'Sedang online' : 'Menunggu hitungan'));

    const cardCls = [
      'dash-op-card',
      isDetailOpen ? 'is-detail-open' : 'is-compact',
      isSelected ? 'is-selected' : '',
      isMe ? 'is-me' : '',
      op.activeNow ? 'is-active-now' : '',
      isEntering ? 'is-entering' : '',
      isBumped ? 'is-bumped' : ''
    ].filter(Boolean).join(' ');

    const detailHtml = isDetailOpen ? `
        <div class="dash-op-detail">
          <div class="dash-op-detail-meta tnum">
            <span>${esc(roleLabel)}</span>
            <span aria-hidden="true">·</span>
            <span>Porsi <b>${sharePct}%</b></span>
            ${isSelected ? '<span aria-hidden="true">·</span><span class="dash-op-filter-note">Filter aktif</span>' : ''}
          </div>
          <div class="dash-op-metrics tnum">
            <div class="dash-op-metric">
              <b>${fmtNumId(txVal)}</b>
              <span>Transaksi</span>
            </div>
            <div class="dash-op-metric">
              <b>${fmtNumId(rakVal)}</b>
              <span>Rak Dihitung</span>
            </div>
            <div class="dash-op-metric is-pace${hasPace ? ' has-val' : ''}">
              <b>${esc(paceDisp)}</b>
              <span>Rata² / Item</span>
            </div>
          </div>
          <div class="dash-op-foot tnum">
            <span class="dash-op-foot-l">${esc(footLeft)}</span>
            <span class="dash-op-foot-r">${esc(footRight)}</span>
          </div>
        </div>` : '';

    return `
      <button type="button" class="${cardCls}" style="--op-delay:${Math.min(idx, 7) * 55}ms"
        data-act="dash-click" data-kind="toggleOperatorCard" data-val="${esc(op.name)}"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        aria-expanded="${isDetailOpen ? 'true' : 'false'}"
        title="${isDetailOpen ? 'Tutup detail dan reset filter' : 'Ketuk kartu untuk filter &amp; detail petugas'} ${esc(op.name)}">
        <div class="dash-op-summary">
          <div class="dash-op-name-row">
            ${op.activeNow ? '<span class="dash-op-live-dot" title="Sedang aktif" aria-hidden="true"></span>' : ''}
            <span class="dash-op-name">${esc(op.name)}</span>
            ${isMe ? '<span class="dash-op-tag-text">Anda</span>' : ''}
          </div>
          <div class="dash-op-inline-stats tnum">
            <span><b class="dash-op-num-val" data-from="${txFrom}" data-to="${txVal}">${fmtNumId(txVal)}</b> tx</span>
            <span class="dash-op-sep" aria-hidden="true">·</span>
            <span><b class="dash-op-num-val" data-from="${rakFrom}" data-to="${rakVal}">${fmtNumId(rakVal)}</b> rak</span>
            ${hasPace ? `<span class="dash-op-sep" aria-hidden="true">·</span><span class="dash-op-pace-inline">${esc(paceDisp)}</span>` : ''}
            <span class="dash-op-chev" aria-hidden="true">▾</span>
          </div>
        </div>
        <div class="dash-op-bar" aria-hidden="true">
          <div class="dash-op-bar-fill${(isLive && txVal > 0) ? ' is-live' : ''}${isMe ? ' is-me' : ''}" style="width:${barPct}%"></div>
        </div>
        ${detailHtml}
      </button>`;
  }).join('');

  [..._dashOpSeenKeys].forEach(k => { if (!k.startsWith(scopePrefix + '::') || !nextSeen.has(k)) _dashOpSeenKeys.delete(k); });
  [..._dashOpPrevVals.keys()].forEach(k => { if (!k.startsWith(scopePrefix + '::') || !nextSeen.has(k)) _dashOpPrevVals.delete(k); });

  const toggleBtnHtml = list.length > limit
    ? `<button type="button" class="dash-ops-toggle" data-act="dash-click" data-kind="toggleOpsExpand">${
        isExpanded ? 'Tampilkan lebih ringkas' : `Lihat semua ${list.length} petugas (+${list.length - limit} lainnya)`
      }</button>`
    : '';

  return `
    <section class="dash-ops-panel${isAllDetailOpen ? ' is-all-detail' : ''}" role="region" aria-label="Aktivitas petugas real-time">
      <div class="dash-ops-panel-head">
        <div class="dash-ops-panel-title-wrap">
          <div class="dash-ops-panel-title">
            ${isLive ? '<span class="dash-op-live-dot" aria-hidden="true"></span>' : ''}
            <span>${isLive ? 'Aktivitas Petugas Real-Time' : 'Ringkasan Aktivitas Petugas'}</span>
          </div>
          <div class="dash-ops-panel-sub tnum"><b>${list.length}</b> petugas · <b>${fmtNumId(m.totalTx)}</b> tx · <b>${fmtNumId(m.totalRaks)}</b> rak${syncTime ? ` · ${esc(syncTime)}` : ''}</div>
        </div>
        <div class="dash-ops-panel-acts">
          ${isLive ? '<span class="dash-ops-live-label">Live · 15 dtk</span>' : ''}
          <button type="button" class="dash-row-btn dash-ops-detail-btn${isAllDetailOpen ? ' is-open' : ''}" data-act="dash-click" data-kind="toggleOpsDetail" aria-expanded="${isAllDetailOpen ? 'true' : 'false'}">${isAllDetailOpen ? 'Ringkas' : 'Detail'}</button>
          ${selectedOpLow ? `<button type="button" class="dash-row-btn" data-act="dash-click" data-kind="clearFilterKey" data-val="operator">Semua Petugas</button>` : ''}
        </div>
      </div>
      <div class="dash-ops-grid${visible.length === 1 ? ' is-single' : ''}">${cardsHtml}</div>
      ${toggleBtnHtml}
    </section>`;
}

function renderDashboard(renderOpts) {
  const isAsyncRender = !!(renderOpts && renderOpts.fromAsync);
  const root = document.getElementById('dashboard-root');
  if (!root) return;
  const esc = escapeHtml;

  const accounts = appState.accounts || [];
  if (!accounts.length) {
    if (typeof isWarehouseBootSyncing === 'function' && isWarehouseBootSyncing()) {
      root.innerHTML = `
        <div class="dash-hero">
          <div class="dash-hero-top">
            <div style="min-width:0;flex:1">
              <div class="dash-hero-kicker">Dasbor Stok Gudang</div>
              <div class="dash-hero-title">Menyiapkan Daftar Gudang...</div>
            </div>
          </div>
        </div>
        ${renderSkeletonCards(3, 'dashboard')}`;
      return;
    }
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
            <div class="dash-hero-kicker">Dasbor Stok Gudang</div>
            <div class="dash-hero-title">Memuat Data Gudang...</div>
          </div>
          <div class="dash-hero-actions">
            <select class="field-input dash-head-select" style="width:auto;min-width:210px" aria-label="Pilih gudang" data-change="dash-warehouse">${accOptionsHtml}</select>
          </div>
        </div>
      </div>
      ${renderSkeletonCards(3, 'dashboard')}`;
    return;
  }

  const f = _dash.f;
  const invalidDateRange = !!(f.dateFrom && f.dateTo && f.dateFrom > f.dateTo);
  const collected = dashCollectLoadedRows();
  const {
    memoKey: collectKey,
    accName, matchingSessions, loadedSessions, activeScopeSessions, activeScopeMode,
    unloadedCount, activeFlatRows, unmaskedUnitCounted, unmaskedUnitAccurate,
    hasBlindMaskedSession, blindContext
  } = collected;

  const isBlind = !!blindContext;
  _dash.opTab = 'actual';
  if (isBlind && (f.rowCondition === 'selisih' || f.rowCondition === 'zeroSistem' || f.rowCondition === 'unverifiedRecount')) f.rowCondition = '';
  if (isBlind && f.covTab === 'recount') f.covTab = 'all';
  if (isBlind && f.sortBy === 'selisih_desc') f.sortBy = 'default';

  const scopedRows = activeFlatRows;
  const sessionMemoKey = [collectKey, isBlind ? '1' : '0', invalidDateRange ? '1' : '0'].join('|');
  let sessionMeta = (_dashSessionOpMemo && _dashSessionOpMemo.key === sessionMemoKey) ? _dashSessionOpMemo.val : null;
  if (!sessionMeta) {
    const validScopedRows = invalidDateRange ? [] : scopedRows;
    const sessionOpModel = dashBuildOperationalModel(validScopedRows, { blindContext: isBlind });
    const sessionPace = dashComputeCountingPace(validScopedRows);
    const opStatModel = dashComputeOperatorStats(validScopedRows, activeScopeSessions, { hasNonOpFilter: false });
    let sUnmaskedSistem = 0, sUnmaskedFisik = 0, sHasUnmaskedSistem = false;
    let sCountedRows = 0, sAccurateRows = 0, sLedgerRowCount = 0;
    validScopedRows.forEach(it => {
      const rowBlind = isBlind || !!it.blindMasked;
      if (!rowBlind) {
        sHasUnmaskedSistem = true;
        sUnmaskedSistem += (Number(it.sistem) || 0);
      }
      if (!rowBlind && it.hasLedgerRow) sLedgerRowCount++;
      if (it.hasValue && it.fisik !== null && !rowBlind) {
        sUnmaskedFisik += it.fisik;
        sCountedRows++;
        if (it.statusKey === 'match' || it.statusKey === 'minor') sAccurateRows++;
      }
    });
    const useUnitIra = !isBlind && !invalidDateRange && unmaskedUnitCounted > 0 && sLedgerRowCount === 0;
    const sessionIraVal = isBlind ? null : (useUnitIra
      ? Math.round((unmaskedUnitAccurate / unmaskedUnitCounted) * 1000) / 10
      : (sCountedRows > 0 ? Math.round((sAccurateRows / sCountedRows) * 1000) / 10 : null));
    const sessionNetSelisih = (!isBlind && sHasUnmaskedSistem) ? (sUnmaskedFisik - sUnmaskedSistem) : null;
    sessionMeta = {
      sessionOpModel,
      sessionPace,
      opStatModel,
      sessionIraVal,
      sessionTotalSistem: sUnmaskedSistem,
      sessionNetSelisih
    };
    _dashSessionOpMemo = { key: sessionMemoKey, val: sessionMeta };
  }
  const { sessionOpModel, sessionPace, opStatModel, sessionIraVal, sessionTotalSistem, sessionNetSelisih } = sessionMeta;

  const q = (f.query || '').trim().toLowerCase();
  const mutMasterLen = _dash.mutMasterRows ? _dash.mutMasterRows.length : 0;
  const derivedKey = [
    collectKey,
    isBlind ? '1' : '0',
    invalidDateRange ? '1' : '0',
    f.sessionStatus || 'all',
    f.sessionId || '',
    f.dateExact || '',
    f.dateFrom || '',
    f.dateTo || '',
    f.datePreset || 'all',
    f.itemCode || '',
    f.kategori || '',
    f.lokasi || '',
    f.operator || '',
    f.rowCondition || '',
    q,
    mutMasterLen,
    _dash.warehouseKey || ''
  ].join('|');

  let derived = (_dashDerivedMemo && _dashDerivedMemo.key === derivedKey) ? _dashDerivedMemo.val : null;
  if (!derived) {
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

    const locOptionMap = new Map();
    const opOptionSet = new Set();
    const catOptionSet = new Set();
    scopedRows.forEach(it => {
      if (!locOptionMap.has(it.lokasiKey)) locOptionMap.set(it.lokasiKey, { key: it.lokasiKey, label: String(it.lokasi ?? ''), count: 0 });
      locOptionMap.get(it.lokasiKey).count++;
      it.opNames.forEach(n => { if (n) opOptionSet.add(String(n)); });
      if (!it.opNames.length && it.sessionOperator) opOptionSet.add(String(it.sessionOperator));
      if (it.kategori) catOptionSet.add(String(it.kategori).trim());
    });
    if (!isBlind) {
      (_dash.mutMasterRows || []).forEach(r => {
        if (r && r['Kategori']) catOptionSet.add(String(r['Kategori']).trim());
      });
    }
    const allLocsOpt = [...locOptionMap.values()].sort((a, b) => String(a.label ?? '').localeCompare(String(b.label ?? ''), undefined, { numeric: true, sensitivity: 'base' }));
    const locLabelMap = new Map();
    allLocsOpt.forEach(l => locLabelMap.set(l.key, l.label));
    const allOpsOpt = [...opOptionSet].sort((a, b) => String(a ?? '').localeCompare(String(b ?? '')));
    const allCatsOpt = [...catOptionSet].filter(Boolean).sort((a, b) => a.localeCompare(b));

    const itemCodeLow = f.itemCode ? f.itemCode.trim().toLowerCase() : '';
    const katLow = f.kategori ? f.kategori.trim().toLowerCase() : '';
    const opLow = f.operator ? f.operator.toLowerCase() : '';
    const hasNonOpFilter = !!(itemCodeLow || katLow || f.lokasi || f.rowCondition || q);
    const hasRowFilter = !!(hasNonOpFilter || opLow);
    const nonOpRowFiltered = invalidDateRange ? [] : (hasNonOpFilter ? scopedRows.filter(it => {
      if (itemCodeLow && String(it.kode || '').trim().toLowerCase() !== itemCodeLow) return false;
      if (katLow && String(it.kategori || '').trim().toLowerCase() !== katLow) return false;
      if (f.lokasi && it.lokasiKey !== f.lokasi) return false;
      if (!dashMatchesCondition(it, f.rowCondition)) return false;
      if (q) {
        const extraHay = `${it.hay} ${it.kategori || ''} ${it.sessionDateLabel} ${it.sessionDateKey} ${it.sessionOperator}`.toLowerCase();
        if (!extraHay.includes(q)) return false;
      }
      return true;
    }) : scopedRows);
    const baseRowFiltered = opLow ? nonOpRowFiltered.filter(it => {
      return it.opNames.length
        ? it.opNames.some(n => n.toLowerCase() === opLow)
        : (String(it.sessionOperator || '').toLowerCase() === opLow);
    }) : nonOpRowFiltered;

    const opModel = hasRowFilter
      ? dashBuildOperationalModel(baseRowFiltered, { blindContext: isBlind })
      : sessionOpModel;
    const activePace = hasRowFilter
      ? dashComputeCountingPace(baseRowFiltered)
      : sessionPace;
    const covCounts = {
      all: opModel.items.length,
      counted: opModel.items.filter(x => x.itemStatus === 'COUNTED_WITH_QTY' || x.itemStatus === 'COUNTED_ZERO').length,
      with_qty: opModel.items.filter(x => x.itemStatus === 'COUNTED_WITH_QTY').length,
      zero: opModel.items.filter(x => x.itemStatus === 'COUNTED_ZERO').length,
      partial: opModel.items.filter(x => x.itemStatus === 'PARTIALLY_COUNTED').length,
      not_counted: opModel.items.filter(x => x.itemStatus === 'NOT_COUNTED').length,
      rak_added: opModel.items.filter(x => x.rakAddedCount > 0).length,
      recount: isBlind ? 0 : opModel.items.filter(x => x.needRecountCount > 0).length
    };

    const periodSummaryLabel = f.dateExact
      ? dashFmtDateOnly(f.dateExact)
      : ((f.dateFrom || f.dateTo)
        ? `${f.dateFrom || '...'} s/d ${f.dateTo || '...'}`
        : (f.datePreset === 'today' ? 'Hari Ini' : (f.datePreset === '7d' ? '7 Hari Terakhir' : (f.datePreset === '30d' ? '30 Hari Terakhir' : 'Semua Tanggal'))));

    const sKpi = sessionOpModel.kpis;
    const sNetSign = (sessionNetSelisih !== null && sessionNetSelisih > 0) ? '+' : '';
    const unitBreakTx = sessionOpModel.unitTotals.length
      ? sessionOpModel.unitTotals.slice(0, 5).map(u => `${fmtNumId(u.qty)}${u.unit && u.unit !== '-' ? ' ' + u.unit : ''}`).join(' · ')
      : '0';
    const activeSesText = activeScopeMode === 'multi'
      ? `Gabungan Multi-Sesi (${activeScopeSessions.length} sesi)`
      : (activeScopeSessions[0] ? `${activeScopeSessions[0].status === 'shared' ? 'Sesi Bersama Live' : (activeScopeSessions[0].status === 'draft' ? 'Draft' : 'Final')} · ${dashFmtDateOnly(activeScopeSessions[0].dateKey)} · ${activeScopeSessions[0].operator || '-'}` : 'Belum ada sesi');
    const summaryLines = [
      `*RINGKASAN STO OPERASIONAL — ${accName}*`,
      `Cakupan Sesi: ${activeSesText}`,
      `Item Terhitung: ${sKpi.countedItems}/${sKpi.totalItems} (Ada Fisik: ${sKpi.countedWithQtyItems}, Fisik 0: ${sKpi.countedZeroItems}, Sebagian: ${sKpi.partialItems}, Belum: ${sKpi.notCountedItems})`,
      `Total Qty Fisik: ${unitBreakTx}`,
      `Cakupan Lokasi: ${sKpi.countedBins}/${sKpi.totalBins} rak${sKpi.rakAddedBins ? ` (${sKpi.rakAddedBins} temuan rak baru)` : ''}${sKpi.unsyncedItems ? ` · ${sKpi.unsyncedItems} item belum sinkron` : ''}`
    ];
    if (sessionPace && sessionPace.hasMeasure) {
      summaryLines.push(`Rata-rata Hitung: ${sessionPace.avgPerItemLabel}/item · ${sessionPace.avgPerLocLabel}/lokasi (Durasi: ${sessionPace.activeLabel})`);
    }
    if (!isBlind && sessionNetSelisih !== null) {
      summaryLines.push(`IRA: ${sessionIraVal !== null ? sessionIraVal + '%' : '–'} | Sistem: ${fmtNumId(sessionTotalSistem)} | Selisih bersih: ${sNetSign}${fmtNumId(sessionNetSelisih)} | Perlu Ulang: ${sKpi.needRecountItems} item`);
    } else if (isBlind) {
      summaryLines.push('Mode Blind Count aktif: Qty Sistem & Selisih disembunyikan');
    }
    const topActualItems = opModel.items.filter(x => x.hasCountedBin).slice(0, 8);
    if (topActualItems.length) {
      summaryLines.push('Ringkasan Item Aktual & Lokasi:');
      topActualItems.forEach((it, idx) => {
        const locs = it.locations.filter(l => l.locStatus !== 'NOT_COUNTED').map(l => `${l.lokasi}: ${fmtNumId(l.displayQty)}`).join(', ');
        summaryLines.push(`${idx + 1}. ${it.kode} (${it.nama}): ${fmtNumId(it.displayQty)}${it.unit ? ' ' + it.unit : ''} [${locs || 'Belum dihitung'}]`);
      });
    }

    const dashAdvSec1Html = `
      <div class="dash-filter-lbl">
        <span>Status Sesi &amp; Rentang Tanggal</span>
        <span class="dash-period-lbl">Periode: <b>${esc(periodSummaryLabel)}</b></span>
      </div>
      <div class="dash-filter-grid dash-filter-grid-3">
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
          <label class="dash-field-lbl" for="dash-f-from">Dari Tanggal</label>
          <input type="date" id="dash-f-from" class="field-input" value="${esc(f.dateFrom)}" data-change="dash-filter" data-filter-key="dateFrom">
        </div>
        <div>
          <label class="dash-field-lbl" for="dash-f-to">Sampai Tanggal</label>
          <input type="date" id="dash-f-to" class="field-input" value="${esc(f.dateTo)}" data-change="dash-filter" data-filter-key="dateTo">
        </div>
      </div>`;

    const dashAdvLokasiHtml = `
      <label class="dash-field-lbl" for="dash-f-lokasi">Lokasi / Rak</label>
      <select id="dash-f-lokasi" class="field-input" data-change="dash-filter" data-filter-key="lokasi" data-skip-autoload="1">
        <option value="">Semua Lokasi (${allLocsOpt.length})</option>
        ${allLocsOpt.map(l => `<option value="${esc(l.key)}" ${f.lokasi === l.key ? 'selected' : ''}>${esc(l.label)} (${l.count})</option>`).join('')}
      </select>`;

    const dashAdvOperatorHtml = `
      <label class="dash-field-lbl" for="dash-f-operator">Operator</label>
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
      <label class="dash-field-lbl" for="dash-f-cond">Kondisi Operasional</label>
      <select id="dash-f-cond" class="field-input" data-change="dash-filter" data-filter-key="rowCondition" data-skip-autoload="1">
        <option value="">Semua Kondisi</option>
        <option value="tagged" ${f.rowCondition === 'tagged' ? 'selected' : ''}>Memiliki No Tag STO</option>
        <option value="rakAdded" ${f.rowCondition === 'rakAdded' ? 'selected' : ''}>Temuan Lokasi Baru</option>
        <option value="newItem" ${f.rowCondition === 'newItem' ? 'selected' : ''}>Item Baru (Luar Master)</option>
        <option value="moved" ${f.rowCondition === 'moved' ? 'selected' : ''}>Pindah Lokasi</option>
        <option value="zeroFisik" ${f.rowCondition === 'zeroFisik' ? 'selected' : ''}>Qty Fisik = 0</option>
        <option value="aged180" ${f.rowCondition === 'aged180' ? 'selected' : ''}>Stok Lama (≥180 hari)</option>
        ${!isBlind ? `
          <option value="selisih" ${f.rowCondition === 'selisih' ? 'selected' : ''}>Hanya Baris Berselisih</option>
          <option value="zeroSistem" ${f.rowCondition === 'zeroSistem' ? 'selected' : ''}>Qty Sistem = 0</option>
          <option value="unverifiedRecount" ${f.rowCondition === 'unverifiedRecount' ? 'selected' : ''}>Wajib Ulang Belum Verifikasi</option>` : ''}
      </select>`;

    derived = {
      sessionDropdownList,
      locLabelMap,
      periodSummaryLabel,
      baseRowFiltered,
      hasRowFilter,
      opModel,
      activePace,
      covCounts,
      summaryText: summaryLines.join('\n'),
      dashAdvSec1Html,
      dashAdvLokasiHtml,
      dashAdvOperatorHtml,
      dashAdvKategoriHtml,
      dashAdvCondHtml
    };
    _dashDerivedMemo = { key: derivedKey, val: derived };
  }

  const {
    sessionDropdownList,
    locLabelMap,
    periodSummaryLabel,
    baseRowFiltered,
    hasRowFilter,
    opModel,
    activePace,
    covCounts,
    summaryText,
    dashAdvSec1Html,
    dashAdvLokasiHtml,
    dashAdvOperatorHtml,
    dashAdvKategoriHtml,
    dashAdvCondHtml
  } = derived;
  _dash.lastOpModel = opModel;
  _dash.lastFilteredItems = baseRowFiltered;
  _dash.lastSummaryText = summaryText;

  const covFilteredItems = f.covTab === 'all' ? opModel.items : opModel.items.filter(it => {
    if (f.covTab === 'counted') return it.itemStatus === 'COUNTED_WITH_QTY' || it.itemStatus === 'COUNTED_ZERO';
    if (f.covTab === 'with_qty') return it.itemStatus === 'COUNTED_WITH_QTY';
    if (f.covTab === 'zero') return it.itemStatus === 'COUNTED_ZERO';
    if (f.covTab === 'partial') return it.itemStatus === 'PARTIALLY_COUNTED';
    if (f.covTab === 'not_counted') return it.itemStatus === 'NOT_COUNTED';
    if (f.covTab === 'rak_added') return it.rakAddedCount > 0;
    if (f.covTab === 'recount') return !isBlind && it.needRecountCount > 0;
    return true;
  });
  const opFilteredItems = dashSortOpItems(covFilteredItems, f.sortBy, isBlind);
  _dash.lastFilteredOpItems = opFilteredItems;

  const isAdminUser = !!(appState && appState.auth && appState.auth.role === 'admin');
  const kpi = sessionOpModel.kpis;
  const activeHeadSess = activeScopeSessions[0] || null;
  const hasAnyUnsynced = activeScopeSessions.some(s => s.hasLocalUnsynced) || kpi.unsyncedItems > 0;
  const scopeDesc = activeScopeMode === 'multi'
    ? `Gabungan ${activeScopeSessions.length} sesi`
    : (activeHeadSess
      ? `${dashFmtDateOnly(activeHeadSess.dateKey)}${activeHeadSess.operator ? ' · ' + activeHeadSess.operator : ''}`
      : 'Belum ada sesi aktif');

  const topActionsHtml = `
    <select class="field-input dash-head-select" aria-label="Pilih gudang" data-change="dash-warehouse">${accOptionsHtml}</select>
    <button type="button" class="dash-hero-btn" data-act="dash-refresh">Perbarui</button>
    ${isAdminUser ? `<button type="button" class="dash-hero-btn primary" data-act="dash-copy" aria-label="Salin ringkasan STO" title="Salin ringkasan STO">Salin Ringkasan</button>` : ''}`;

  const sessStateChip = activeScopeMode === 'multi'
    ? 'Multi-Sesi'
    : (activeHeadSess
      ? (activeHeadSess.status === 'shared' ? 'Live Bersama' : (activeHeadSess.status === 'draft' ? 'Draft' : 'Final'))
      : 'Kosong');
  const sessStateCls = activeScopeMode === 'multi'
    ? 'info'
    : (activeHeadSess && activeHeadSess.status === 'shared' ? 'ok' : (activeHeadSess && activeHeadSess.status === 'draft' ? 'warn' : 'info'));

  const stoPct = Number(kpi.progressPct || 0);
  const binPct = Number(kpi.binProgressPct || 0);
  const ringCirc = 131.95;
  const ringOffset = Math.max(0, ringCirc * (1 - Math.min(100, Math.max(0, stoPct)) / 100)).toFixed(2);
  const ringDone = stoPct >= 100 && kpi.totalItems > 0;
  const stoBarCls = ringDone ? 'ok' : (stoPct >= 50 ? '' : 'warn');
  const totalQtyLabel = sessionOpModel.hasMixedUnits
    ? esc(sessionOpModel.unitTotals.slice(0, 2).map(u => `${fmtNumId(u.qty)} ${u.unit && u.unit !== '-' ? u.unit : ''}`.trim()).join(' · '))
    : `${fmtNumId(kpi.grandTotalQty)}${sessionOpModel.unitTotals[0] && sessionOpModel.unitTotals[0].unit && sessionOpModel.unitTotals[0].unit !== '-' ? ' ' + esc(sessionOpModel.unitTotals[0].unit) : ''}`;
  const iraBarCls = sessionIraVal === null ? 'info' : (sessionIraVal >= 98 ? 'ok' : 'warn');
  const kpiAnimKey = `${_dash.warehouseKey}|${activeScopeMode}|${activeScopeSessions.map(s => s.sessionId).join(',')}|${stoPct}|${binPct}|${sessionIraVal === null ? 'n' : sessionIraVal}`;

  const thirdKpiCardHtml = !isAdminUser ? '' : (!isBlind ? `
        <div class="dash-kpi-card">
          <div>
            <div class="dash-kpi-lbl">Akurasi Stok (IRA)</div>
            <div class="dash-kpi-val tnum">${sessionIraVal !== null ? `<span class="dash-kpi-pct-num" data-target="${sessionIraVal}">${sessionIraVal}</span>%` : '–'}</div>
          </div>
          <div class="dash-kpi-bar" aria-hidden="true"><div class="dash-kpi-bar-fill ${iraBarCls}" style="width:${sessionIraVal === null ? 0 : Math.min(100, sessionIraVal)}%"></div></div>
          <div class="dash-kpi-sub">${kpi.needRecountItems ? `${kpi.needRecountItems} item perlu cek ulang` : (sessionIraVal !== null ? 'Sesuai batas toleransi' : 'Belum ada hitungan')}${hasAnyUnsynced ? ' · <span class="dash-kpi-unsynced">Belum sinkron</span>' : ''}</div>
        </div>` : `
        <div class="dash-kpi-card">
          <div>
            <div class="dash-kpi-lbl">Status Sesi</div>
            <div class="dash-kpi-val dash-kpi-status ${sessStateCls}">${esc(sessStateChip)}</div>
          </div>
          <div class="dash-kpi-bar" aria-hidden="true"><div class="dash-kpi-bar-fill info" style="width:${Math.min(100, stoPct)}%"></div></div>
          <div class="dash-kpi-sub">${hasAnyUnsynced ? '<span class="dash-kpi-unsynced">Belum sinkron</span>' : 'Mode Blind Count · Data tersinkron'}</div>
        </div>`);

  const kpiStripHtml = `
    <div class="dash-kpi-strip${!isAdminUser ? ' is-two-col' : ''}" role="region" aria-label="Ringkasan progres STO">
      <div class="dash-kpi-card is-focal">
        <div class="dash-kpi-top">
          <div style="min-width:0">
            <div class="dash-kpi-lbl">Progres Hitung STO</div>
            <div class="dash-kpi-val tnum"><span class="dash-kpi-pct-num" data-target="${stoPct}">${stoPct}</span>%</div>
          </div>
          <div class="dash-kpi-ring" aria-hidden="true">
            <svg viewBox="0 0 54 54">
              <circle class="dash-kpi-ring-bg" cx="27" cy="27" r="21" />
              <circle class="dash-kpi-ring-fg ${ringDone ? 'is-done' : ''}" cx="27" cy="27" r="21" stroke-dasharray="131.95" stroke-dashoffset="${ringOffset}" data-target-offset="${ringOffset}" />
            </svg>
          </div>
        </div>
        <div class="dash-kpi-bar" aria-hidden="true"><div class="dash-kpi-bar-fill ${stoBarCls}" style="width:${Math.min(100, stoPct)}%"></div></div>
        <div class="dash-kpi-sub tnum">${kpi.countedItems} / ${kpi.totalItems} item selesai${kpi.notCountedItems > 0 ? ` · ${kpi.notCountedItems} belum` : (kpi.totalItems > 0 ? ' · Semua selesai' : '')}${kpi.partialItems > 0 ? ` · ${kpi.partialItems} sebagian` : ''}</div>
      </div>
      <div class="dash-kpi-card">
        <div>
          <div class="dash-kpi-lbl">Cakupan Rak &amp; Fisik</div>
          <div class="dash-kpi-val tnum"><span class="dash-kpi-pct-num" data-target="${binPct}">${binPct}</span>% <span class="dash-kpi-den">(${kpi.countedBins}/${kpi.totalBins} rak)</span></div>
        </div>
        <div class="dash-kpi-bar" aria-hidden="true"><div class="dash-kpi-bar-fill info" style="width:${Math.min(100, binPct)}%"></div></div>
        <div class="dash-kpi-sub tnum">Total Fisik: ${totalQtyLabel}${kpi.rakAddedBins ? ` · ${kpi.rakAddedBins} temuan rak` : ''}${(!isAdminUser && hasAnyUnsynced) ? ' · <span class="dash-kpi-unsynced">Belum sinkron</span>' : ''}</div>
      </div>
      ${thirdKpiCardHtml}
    </div>`;

  const scopeInlineSessionHtml = activeScopeMode === 'single' ? `
    <select id="dash-f-session-inline" class="field-input dash-scope-select" aria-label="Pilih sesi STO" data-change="dash-filter" data-filter-key="sessionId">
      <option value="">Otomatis (Sesi Terbaru)</option>
      ${sessionDropdownList.map(s => `<option value="${esc(s.sessionId)}" ${f.sessionId === s.sessionId ? 'selected' : ''}>${esc(fmtTs(s.updatedAt))} · ${esc(s.operator || '-')}${s.status === 'shared' ? ' (Bersama Live)' : (s.status === 'draft' ? ' (Draft)' : '')}</option>`).join('')}
    </select>` : '';

  const scopeBarHtml = !isAdminUser ? '' : `
    <div class="dash-scope-bar">
      <div class="dash-scope-tabs" role="tablist" aria-label="Cakupan sesi STO">
        <button type="button" role="tab" aria-selected="${activeScopeMode === 'latest'}" class="dash-scope-tab ${activeScopeMode === 'latest' ? 'active' : ''}" data-act="dash-click" data-kind="scopeMode" data-val="latest">Sesi Aktif / Terbaru</button>
        <button type="button" role="tab" aria-selected="${activeScopeMode === 'single'}" class="dash-scope-tab ${activeScopeMode === 'single' ? 'active' : ''}" data-act="dash-click" data-kind="scopeMode" data-val="single">Pilih Sesi</button>
        <button type="button" role="tab" aria-selected="${activeScopeMode === 'multi'}" class="dash-scope-tab ${activeScopeMode === 'multi' ? 'active' : ''}" data-act="dash-click" data-kind="scopeMode" data-val="multi">Gabungan Multi-Sesi</button>
      </div>
      ${(activeScopeMode === 'single' || activeScopeMode === 'multi') ? `
        <div class="dash-scope-info">
          ${scopeInlineSessionHtml}
          <span class="dash-scope-name">${esc(scopeDesc)}</span>
          ${activeScopeMode === 'multi' ? `<span class="dash-scope-warn">${unloadedCount > 0 ? `Menjumlahkan ${activeScopeSessions.length} dari ${matchingSessions.length} sesi` : `Gabungan ${activeScopeSessions.length} sesi`}</span>` : ''}
        </div>` : ''}
    </div>`;

  const paceStripHtml = (isAdminUser && activePace && activePace.hasMeasure) ? `
    <div class="sto-rpt-pace-bar" aria-label="Rata-rata waktu hitung stok">
      <span class="sto-rpt-pace-item">${hasRowFilter ? 'Filter Aktif · ' : ''}Rata-rata / Item: <b>${esc(activePace.avgPerItemLabel)}</b></span>
      <span class="sto-rpt-pace-item">Rata-rata / Lokasi: <b>${esc(activePace.avgPerLocLabel)}</b></span>
      <span class="sto-rpt-pace-item">Durasi: <b>${esc(activePace.activeLabel)}</b> <span class="sto-rpt-pace-hint">(${activePace.measuredItems} item · ${activePace.measuredLocs} lokasi)</span></span>
    </div>` : '';

  const dashOpsHtml = isAdminUser ? dashBuildOperatorCardsHtml(opStatModel, {
    selectedOperator: f.operator,
    warehouseKey: _dash.warehouseKey,
    scopeKey: activeScopeMode + ':' + activeScopeSessions.map(s => s.sessionId).join(',')
  }) : '';

  const needPartialBanner = isAdminUser && unloadedCount > 0 && (activeScopeMode === 'multi' || (!activeScopeSessions.length && matchingSessions.length > 0));
  const dashTopHtml = `
    <div class="dash-hero dash-op-hero${!isAdminUser ? ' is-compact' : ''}">
      <div class="dash-hero-top">
        <div class="dash-hero-title-wrap">
          <div class="dash-hero-kicker">Dasbor Stok Gudang</div>
          <div class="dash-hero-title">${esc(accName)}</div>
          <div class="dash-hero-meta">
            <span class="dash-hero-state is-${sessStateCls}">${esc(sessStateChip)}</span>
            ${activeHeadSess ? `<span aria-hidden="true">·</span><span>${esc(scopeDesc)}</span>` : ''}
            ${isAdminUser ? `<span aria-hidden="true">·</span><span><b class="tnum">${_dash.sessions.length}</b> sesi tersimpan</span>` : ''}
          </div>
        </div>
        <div class="dash-hero-actions">${topActionsHtml}</div>
      </div>
      ${scopeBarHtml}
      ${kpiStripHtml}
      ${paceStripHtml}
    </div>
    ${_dash.error ? `<div class="error-box"><h4>${SVG.warn} Catatan</h4><div style="font-size:12.5px">${esc(_dash.error)}</div></div>` : ''}
    ${invalidDateRange ? `<div class="error-box"><h4>${SVG.warn} Rentang tanggal tidak valid</h4><div style="font-size:12.5px">Tanggal "Dari Tanggal" lebih besar dari "Sampai Tanggal". <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="clearDates">Reset Rentang</button></div></div>` : ''}
    ${(isBlind || hasBlindMaskedSession) ? `<div class="dash-load-notice"><span>${SVG.info} <b>Mode Blind Count aktif</b> — Qty Sistem, Proyeksi, Selisih, dan IRA disembunyikan dari operator hingga sesi selesai/diverifikasi.</span></div>` : ''}
    ${_dash.loadingRows ? `<div class="dash-load-notice"><span>${SVG.loader} Memuat rincian sesi STO... (<span id="dash-load-prog">${_dash.loadDone}/${_dash.loadTotal}</span> sesi)</span></div>` : (needPartialBanner ? `<div class="dash-load-notice"><span>Baru dimuat <b>${loadedSessions.length}</b> dari <b>${matchingSessions.length}</b> sesi (${unloadedCount} sesi lainnya belum dimuat).</span><button type="button" class="btn btn-secondary btn-sm" data-act="dash-load-all">Muat Semua Sesi (${unloadedCount})</button></div>` : '')}
    ${dashOpsHtml}`;

  const hasAnyFilter = !!(f.datePreset !== 'all' || f.dateExact || f.dateFrom || f.dateTo || (f.sessionStatus && f.sessionStatus !== 'all') || f.sessionId || f.scopeMode !== 'latest' || f.itemCode || f.kategori || f.query || f.covTab !== 'all' || f.lokasi || f.operator || f.rowCondition);
  const dashAdvFilterCount =
    (((f.datePreset && f.datePreset !== 'all') || f.dateExact || f.dateFrom || f.dateTo) ? 1 : 0) +
    ((f.sessionStatus && f.sessionStatus !== 'all') ? 1 : 0) +
    (f.sessionId ? 1 : 0) +
    (f.itemCode ? 1 : 0) +
    (f.kategori ? 1 : 0) +
    (f.lokasi ? 1 : 0) +
    (f.operator ? 1 : 0) +
    (f.rowCondition ? 1 : 0);

  const sortVal = f.sortBy || 'default';
  const dashMobActionsHtml = `
    <select id="dash-f-sort" class="dash-sort-select" aria-label="Urutkan daftar barang" data-change="dash-filter" data-filter-key="sortBy" data-skip-autoload="1">
      <option value="default" ${sortVal === 'default' ? 'selected' : ''}>Urut: Status &amp; Qty</option>
      <option value="code_asc" ${sortVal === 'code_asc' ? 'selected' : ''}>Urut: Kode A–Z</option>
      <option value="qty_desc" ${sortVal === 'qty_desc' ? 'selected' : ''}>Urut: Qty Terbanyak</option>
      <option value="qty_asc" ${sortVal === 'qty_asc' ? 'selected' : ''}>Urut: Qty Tersedikit</option>
      <option value="bins_desc" ${sortVal === 'bins_desc' ? 'selected' : ''}>Urut: Rak Terbanyak</option>
      <option value="uncounted_desc" ${sortVal === 'uncounted_desc' ? 'selected' : ''}>Urut: Belum Hitung Terbanyak</option>
      ${(!isBlind && isAdminUser) ? `<option value="selisih_desc" ${sortVal === 'selisih_desc' ? 'selected' : ''}>Urut: Selisih Terbesar</option>` : ''}
    </select>
    ${isAdminUser ? `<button type="button" class="dash-tool-btn ${_dash.showTrend ? 'on' : ''}" data-act="dash-click" data-kind="toggleTrend" aria-pressed="${_dash.showTrend ? 'true' : 'false'}">Grafik Tren</button>` : ''}
    <button type="button" id="dash-mobile-filter-btn" data-filter-count="${dashAdvFilterCount}" class="dash-tool-btn ${(_dash.mobileFilterOpen || dashAdvFilterCount > 0) ? 'on' : ''}" data-act="dash-toggle-mobile-filter" aria-expanded="${_dash.mobileFilterOpen ? 'true' : 'false'}">
      Filter${dashAdvFilterCount > 0 ? ` <span class="dash-tool-badge">${dashAdvFilterCount}</span>` : ''}
    </button>`;

  const covTabsStripHtml = `
    <div class="sto-rpt-tabs dash-cov-strip" role="tablist" aria-label="Filter status hitung item">
      <button type="button" role="tab" aria-selected="${f.covTab === 'all'}" class="sto-rpt-tab ${f.covTab === 'all' ? 'active' : ''}" data-act="dash-click" data-kind="covTab" data-val="all">Semua (${covCounts.all})</button>
      <button type="button" role="tab" aria-selected="${f.covTab === 'counted'}" class="sto-rpt-tab ${f.covTab === 'counted' ? 'active' : ''}" data-act="dash-click" data-kind="covTab" data-val="counted">Sudah Dihitung (${covCounts.counted})</button>
      ${(covCounts.partial > 0 || f.covTab === 'partial') ? `<button type="button" role="tab" aria-selected="${f.covTab === 'partial'}" class="sto-rpt-tab ${f.covTab === 'partial' ? 'active' : ''}" data-act="dash-click" data-kind="covTab" data-val="partial">Sebagian (${covCounts.partial})</button>` : ''}
      <button type="button" role="tab" aria-selected="${f.covTab === 'not_counted'}" class="sto-rpt-tab ${f.covTab === 'not_counted' ? 'active' : ''}" data-act="dash-click" data-kind="covTab" data-val="not_counted">Belum (${covCounts.not_counted})</button>
      ${(!isBlind && (covCounts.recount > 0 || f.covTab === 'recount')) ? `<button type="button" role="tab" aria-selected="${f.covTab === 'recount'}" class="sto-rpt-tab ${f.covTab === 'recount' ? 'active' : ''}" data-act="dash-click" data-kind="covTab" data-val="recount">Perlu Ulang (${covCounts.recount})</button>` : ''}
      ${(covCounts.rak_added > 0 || f.covTab === 'rak_added') ? `<button type="button" role="tab" aria-selected="${f.covTab === 'rak_added'}" class="sto-rpt-tab ${f.covTab === 'rak_added' ? 'active' : ''}" data-act="dash-click" data-kind="covTab" data-val="rak_added">Temuan Rak (${covCounts.rak_added})</button>` : ''}
    </div>`;

  const dashCovBarHtml = `
    ${covTabsStripHtml}
    <button type="button" class="dash-row-btn" data-dash-collapse="cov" style="${_dash.expandedItems.size ? '' : 'display:none'}" data-act="dash-click" data-kind="collapseAll">Tutup Semua</button>`;

  const condLabelMap = {
    tagged: 'Ada No Tag',
    rakAdded: 'Temuan Lokasi Baru',
    newItem: 'Item Baru',
    moved: 'Pindah Lokasi',
    zeroFisik: 'Qty Fisik = 0',
    aged180: 'Stok ≥180 Hari',
    selisih: 'Berselisih',
    zeroSistem: 'Qty Sistem = 0',
    unverifiedRecount: 'Wajib Ulang'
  };
  const covLabelMap = {
    counted: 'Sudah Dihitung',
    with_qty: 'Ada Fisik',
    zero: 'Fisik = 0',
    partial: 'Sebagian Lokasi',
    not_counted: 'Belum Dihitung',
    rak_added: 'Temuan Rak',
    recount: 'Perlu Ulang'
  };
  const sessStatusLabelMap = { final: 'Final', draft: 'Draft', shared: 'Live Bersama' };
  const activeFilterChips = [];
  if (q) activeFilterChips.push({ key: 'query', label: `Cari: "${f.query.trim()}"` });
  if (f.covTab && f.covTab !== 'all') activeFilterChips.push({ key: 'covTab', label: `Status: ${covLabelMap[f.covTab] || f.covTab}` });
  if (f.lokasi) activeFilterChips.push({ key: 'lokasi', label: `Lokasi: ${locLabelMap.get(f.lokasi) || f.lokasi}` });
  if (f.kategori) activeFilterChips.push({ key: 'kategori', label: `Kategori: ${f.kategori}` });
  if (f.operator) activeFilterChips.push({ key: 'operator', label: `Operator: ${f.operator}` });
  if (f.rowCondition) activeFilterChips.push({ key: 'rowCondition', label: `Kondisi: ${condLabelMap[f.rowCondition] || f.rowCondition}` });
  if (f.sessionStatus && f.sessionStatus !== 'all') activeFilterChips.push({ key: 'sessionStatus', label: `Sesi: ${sessStatusLabelMap[f.sessionStatus] || f.sessionStatus}` });
  if (f.dateExact || f.dateFrom || f.dateTo || (f.datePreset && f.datePreset !== 'all')) {
    activeFilterChips.push({ key: 'dates', label: `Tanggal: ${periodSummaryLabel}` });
  }

  const dashAdvSec3Html = `
    <div class="dash-adv-summary">
      <span class="dash-adv-summary-txt">${activeFilterChips.length ? `<b>${activeFilterChips.length}</b> filter aktif · <b class="tnum">${opFilteredItems.length}</b> item cocok` : `Menampilkan <b class="tnum">${opFilteredItems.length}</b> item unik`}</span>
      <div class="dash-adv-summary-acts">
        <button type="button" class="btn btn-secondary btn-sm" style="${_dash.expandedItems.size ? '' : 'display:none'}" data-dash-collapse="sec3" data-act="dash-click" data-kind="collapseAll">Tutup Semua Detail</button>
        ${hasAnyFilter ? `<button type="button" class="btn btn-secondary btn-sm" data-act="dash-reset">Reset Filter</button>` : ''}
      </div>
    </div>`;

  let trendCardHtml = '';
  if (isAdminUser && _dash.showTrend) {
    const auditKey = `${derivedKey}|${_dash.chartMode}`;
    let auditView = (_dashAuditViewMemo && _dashAuditViewMemo.key === auditKey) ? _dashAuditViewMemo.val : null;
    if (!auditView) {
      const dateAgg = new Map();
      baseRowFiltered.forEach(it => {
        const rowBlind = isBlind || !!it.blindMasked;
        const dk = it.sessionDateKey || 'tanpa-tanggal';
        let da = dateAgg.get(dk);
        if (!da) {
          da = { key: dk, label: it.sessionDateLabel || '-', rowCount: 0, counted: 0, unmaskedCounted: 0, blindMaskedRows: 0, hasUnmasked: false, match: 0, minor: 0, recount: 0, pending: 0, aged180: 0, totalSistem: 0, totalFisik: 0, unmaskedFisik: 0, sessions: new Set() };
          dateAgg.set(dk, da);
        }
        da.rowCount++;
        da.sessions.add(it.sessionId);
        if (rowBlind) da.blindMaskedRows++;
        else {
          da.hasUnmasked = true;
          da.totalSistem += (Number(it.sistem) || 0);
        }
        if (it.isAged180) da.aged180++;
        if (it.hasValue) {
          da.counted++;
          da.totalFisik += (it.fisik || 0);
          if (!rowBlind) {
            da.unmaskedCounted++;
            da.unmaskedFisik += (it.fisik || 0);
            if (it.statusKey === 'match') da.match++;
            else if (it.statusKey === 'minor') da.minor++;
            else da.recount++;
          }
        } else da.pending++;
      });
      const dateSummaryList = [...dateAgg.values()].sort((a, b) => String(b.key ?? '').localeCompare(String(a.key ?? '')));
      const trendDates = dateSummaryList.filter(d => d.key && d.key !== 'tanpa-tanggal').slice().sort((a, b) => String(a.key ?? '').localeCompare(String(b.key ?? '')));
      const trendSvgHtml = buildDashTrendSvg(trendDates, _dash.chartMode, f.dateExact, isBlind);
      auditView = { trendSvgHtml, trendCount: trendDates.length, defaultCallout: _dash.chartDefaultCallout, trendMap: _dash.trendMap };
      _dashAuditViewMemo = { key: auditKey, val: auditView };
    }
    _dash.chartDefaultCallout = auditView.defaultCallout;
    _dash.trendMap = auditView.trendMap;
    const isPresetAll = f.datePreset === 'all' && !f.dateExact && !f.dateFrom && !f.dateTo;
    const periodTabsHtml = `
      <div class="sto-rpt-tabs" role="tablist" aria-label="Periode cepat tanggal STO">
        <button type="button" role="tab" aria-selected="${isPresetAll}" class="sto-rpt-tab ${isPresetAll ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="all">Semua</button>
        <button type="button" role="tab" aria-selected="${f.datePreset === 'today'}" class="sto-rpt-tab ${f.datePreset === 'today' ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="today">Hari Ini</button>
        <button type="button" role="tab" aria-selected="${f.datePreset === '7d'}" class="sto-rpt-tab ${f.datePreset === '7d' ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="7d">7 Hari</button>
        <button type="button" role="tab" aria-selected="${f.datePreset === '30d'}" class="sto-rpt-tab ${f.datePreset === '30d' ? 'active' : ''}" data-act="dash-click" data-kind="preset" data-val="30d">30 Hari</button>
      </div>`;
    const auditMetaSub = !isBlind
      ? ` · Toleransi ${esc(getTol(appState.config.tolerancePercent))}%${sessionIraVal !== null ? ` · IRA ${sessionIraVal}%` : ''}`
      : '';
    const multiHintHtml = (auditView.trendCount <= 1 && activeScopeMode !== 'multi')
      ? `<div class="dash-trend-hint">
          <span>Menampilkan 1 tanggal dari cakupan sesi aktif. Untuk membandingkan tren antar tanggal:</span>
          <button type="button" class="dash-row-btn" data-act="dash-click" data-kind="scopeMode" data-val="multi">Gabungan Multi-Sesi</button>
        </div>`
      : '';
    trendCardHtml = `
      <div class="dash-chart-card">
        <div class="dash-chart-head">
          <div style="min-width:0;flex:1">
            <div class="dash-chart-title">${isBlind ? 'Cakupan Hitungan per Tanggal STO' : (_dash.chartMode === 'diff' ? 'Selisih &amp; Stok ≥180 Hari per Tanggal' : 'Tren Akurasi STO (IRA %) per Tanggal')}${auditMetaSub}</div>
            <div class="dash-chart-readout" id="dash-chart-callout">${esc(_dash.chartDefaultCallout)}</div>
          </div>
          ${!isBlind ? `
            <div class="sto-rpt-tabs" role="tablist" aria-label="Mode grafik tren STO">
              <button type="button" role="tab" aria-selected="${_dash.chartMode !== 'diff'}" class="sto-rpt-tab ${_dash.chartMode !== 'diff' ? 'active' : ''}" data-act="dash-click" data-kind="chartMode" data-val="ira">Akurasi (IRA %)</button>
              <button type="button" role="tab" aria-selected="${_dash.chartMode === 'diff'}" class="sto-rpt-tab ${_dash.chartMode === 'diff' ? 'active' : ''}" data-act="dash-click" data-kind="chartMode" data-val="diff">Selisih &amp; Umur</button>
            </div>` : ''}
        </div>
        ${multiHintHtml}
        <div class="dash-chart-svg-wrap">${auditView.trendSvgHtml}</div>
        <div class="dash-chart-foot">
          <div class="dash-chart-legend">
            ${isBlind
              ? `<span><i class="dash-chart-dot" style="background:var(--blue)"></i>Baris Terhitung</span>`
              : (_dash.chartMode !== 'diff'
                ? `<span><i class="dash-chart-dot" style="background:var(--blue)"></i>IRA Aktual</span><span><i class="dash-chart-dash"></i>Target ≥98%</span>`
                : `<span><i class="dash-chart-dot" style="background:var(--warn)"></i>Selisih &amp; Ulang</span><span><i class="dash-chart-dash" style="border-top-color:var(--violet)"></i>Stok ≥180 Hari</span>`)}
          </div>
          ${periodTabsHtml}
        </div>
      </div>`;
  }

  const dashTagSpotlightHtml = buildTagSpotlightHtml(baseRowFiltered, f.query, { showSessionBtn: true });
  const lvlOpts = { activeScopeMode, isBlind, warehouseKey: _dash.warehouseKey, warehouseName: accName };

  const totalCount = opFilteredItems.length;
  const shownItems = opFilteredItems.slice(0, _dash.limit);
  const emptyTitle = invalidDateRange
    ? 'Rentang tanggal tidak valid'
    : (_dash.sessions.length ? 'Tidak ada item yang cocok' : 'Belum ada sesi STO');
  const emptyMsg = invalidDateRange
    ? 'Tanggal "Dari Tanggal" lebih besar dari "Sampai Tanggal".'
    : (_dash.sessions.length ? 'Ubah atau hapus filter aktif untuk melihat kembali daftar barang gudang ini.' : 'Belum ada sesi STO tersimpan untuk gudang ini.');
  const emptyActionHtml = invalidDateRange
    ? `<button type="button" class="btn btn-secondary btn-sm" data-act="dash-click" data-kind="clearDates">Reset Tanggal</button>`
    : (hasAnyFilter
      ? `<button type="button" class="btn btn-secondary btn-sm" data-act="dash-reset">Reset Filter</button>`
      : `<button type="button" class="btn btn-primary btn-sm" data-page="page-sampling">Mulai Hitung Stok</button>`);
  const emptyBoxHtml = `
    <div class="dash-empty-box">
      <div class="dash-empty-title">${emptyTitle}</div>
      <div class="dash-empty-desc">${emptyMsg}</div>
      <div class="dash-empty-act">${emptyActionHtml}</div>
    </div>`;

  const codeUnitsMap = new Map();
  shownItems.forEach(x => {
    const k = String(x.kode || '').trim().toLowerCase();
    const u = String(x.unit || '').trim().toLowerCase();
    if (!k || !u) return;
    let s = codeUnitsMap.get(k);
    if (!s) { s = new Set(); codeUnitsMap.set(k, s); }
    s.add(u);
  });
  const buildItemMetaPills = (it) => {
    const parts = [];
    if (it.kategori) parts.push(`<span>${esc(it.kategori)}</span>`);
    if (it.batchCount > 1) parts.push(`<span class="tnum">${it.batchCount} batch</span>`);
    else if (it.batches[0]) parts.push(`<span>Batch ${esc(it.batches[0])}</span>`);
    if (it.tags && it.tags.length) parts.push(`<span class="tnum">${it.tags.length} tag</span>`);
    if (it.isNewItem) parts.push(`<span class="is-info">Item baru</span>`);
    else if (it.rakAddedCount) parts.push(`<span class="is-warn tnum">${it.rakAddedCount} lokasi baru</span>`);
    const uSet = codeUnitsMap.get(String(it.kode || '').trim().toLowerCase());
    if (it.unit && typeof isAmbiguousUnit === 'function' && isAmbiguousUnit(it.unit)) {
      parts.push(`<span class="is-warn">Satuan: ${esc(it.unit)}</span>`);
    } else if (it.unit && (it.displayQty === null || (uSet && uSet.size > 1))) {
      parts.push(`<span>Satuan: ${esc(it.unit)}</span>`);
    }
    return parts.length ? `<div class="dash-meta-inline">${dashMetaSpansHtml(parts)}</div>` : '';
  };

  const showSysCols = !isBlind;
  const lvl2Colspan = showSysCols ? 7 : 5;
  const desktopOpHtml = shownItems.length ? `
    <table class="sto-rpt-table dash-lvl1-table">
      <thead>
        <tr>
          <th class="dash-col-toggle" aria-label="Detail lokasi"></th>
          <th class="dash-col-item">Barang &amp; Spesifikasi</th>
          <th class="dash-col-loc">Lokasi &amp; Rak</th>
          ${showSysCols ? `
            <th class="num dash-col-num">Sistem</th>
            <th class="num dash-col-num">Fisik</th>
            <th class="num dash-col-num">Selisih</th>
          ` : `<th class="num dash-col-num">Qty Fisik</th>`}
          <th class="dash-col-status">Status &amp; Operator</th>
        </tr>
      </thead>
      <tbody>
        ${shownItems.map((it, idx) => {
          const isOpen = _dash.expandedItems.has(it.itemKey);
          const stMeta = dashCovStatusMeta(it.itemStatus);
          const qtyDisp = dashFormatQtyHtml(it.displayQty, it.unit, esc);
          const qtyNumDisp = it.displayQty === null ? '–' : fmtNumId(it.displayQty);
          const locPreview = it.locations.slice(0, 3).map(l => esc(l.lokasi)).join(', ') + (it.locations.length > 3 ? ` (+${it.locations.length - 3})` : '');
          const metaPillsHtml = buildItemMetaPills(it);
          const opDisp = it.operators.length ? it.operators.slice(0, 2).join(', ') + (it.operators.length > 2 ? ` +${it.operators.length - 2}` : '') : (it.countedBins > 0 ? '-' : 'Belum dihitung');
          const timeDisp = it.lastCountedAt ? (fmtShortTime(it.lastCountedAt) || fmtTs(it.lastCountedAt)) : '';
          const binCls = (it.totalBins > 0 && it.countedBins === it.totalBins) ? 'is-full' : (it.countedBins > 0 ? 'is-part' : 'is-none');

          let qtyCellsHtml = '';
          if (showSysCols) {
            const hasSys = !!(it.hasUnmasked && it.totalSistem !== null);
            const sysCellHtml = hasSys
              ? `<div class="dash-num-sys tnum">${fmtNumId(it.totalSistem)}</div>`
              : `<span class="dash-num-empty">–</span>`;
            const fisikCellHtml = `<div class="dash-lvl1-qty tnum ${it.itemStatus === 'NOT_COUNTED' ? 'is-idle' : (it.itemStatus === 'COUNTED_ZERO' ? 'is-zero' : '')}">${qtyNumDisp}</div>`;
            let diffCellHtml = `<span class="dash-num-empty">–</span>`;
            if (hasSys && it.netSelisih !== null) {
              const dVal = it.netSelisih;
              const dCls = dVal === 0 ? 'is-zero-diff' : (dVal < 0 ? 'is-short' : 'is-over');
              const dText = dVal === 0 ? 'Sesuai' : (dVal > 0 ? '+' : '−') + fmtNumId(Math.abs(dVal));
              diffCellHtml = `<span class="dash-diff-badge tnum ${dCls}">${dText}</span>`;
            }
            qtyCellsHtml = `
              <td class="num dash-col-num">${sysCellHtml}</td>
              <td class="num dash-col-num">${fisikCellHtml}</td>
              <td class="num dash-col-num">${diffCellHtml}</td>`;
          } else {
            qtyCellsHtml = `
              <td class="num dash-col-num">
                <div class="dash-lvl1-qty tnum ${it.itemStatus === 'NOT_COUNTED' ? 'is-idle' : (it.itemStatus === 'COUNTED_ZERO' ? 'is-zero' : '')}">${qtyDisp}</div>
              </td>`;
          }

          return `
            <tr class="dash-lvl1-row dash-table-clickrow is-st-${stMeta.cls} ${idx % 2 === 1 ? 'is-alt' : ''} ${isOpen ? 'is-open' : ''}" data-dash-item="${esc(it.itemKey)}" data-act="dash-click" data-kind="toggleItem" data-val="${esc(it.itemKey)}">
              <td class="dash-col-toggle">
                <button type="button" class="dash-chev-btn" data-act="dash-click" data-kind="toggleItem" data-val="${esc(it.itemKey)}" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="Buka distribusi lokasi ${esc(it.kode)}">
                  <span class="dash-chev ${isOpen ? 'is-open' : ''}" aria-hidden="true">▸</span>
                </button>
              </td>
              <td class="dash-col-item">
                <button type="button" class="dash-lvl1-link" data-act="dash-click" data-kind="toggleItem" data-val="${esc(it.itemKey)}" aria-expanded="${isOpen ? 'true' : 'false'}">
                  <div class="dash-item-code-row">
                    <span class="sto-rpt-code dash-code-badge">${esc(it.kode)}</span>
                  </div>
                  <div class="sto-rpt-name">${esc(it.nama)}</div>
                  ${it.spesifikasi ? `<div class="dash-item-spek">${esc(it.spesifikasi)}</div>` : ''}
                </button>
                ${metaPillsHtml}
              </td>
              <td class="dash-col-loc">
                <div class="tnum dash-lvl1-bins ${binCls}">${it.countedBins} / ${it.totalBins} rak</div>
                <div class="sto-rpt-sub dash-loc-preview">${locPreview || '-'}</div>
                ${(it.warehouseLabel || accName) && typeof whOriginBadgeHtml === 'function' ? `<div class="mcard-wh-row">${whOriginBadgeHtml(it.warehouseLabel || accName, it.sheetName || _dash.warehouseKey, { compact: true })}</div>` : ''}
              </td>
              ${qtyCellsHtml}
              <td class="dash-col-status">
                <div class="dash-st-row">
                  <span class="dash-st-chip ${stMeta.cls}">${esc(stMeta.label)}</span>
                  ${it.hasUnsynced ? `<span class="dash-st-chip warn">Belum Sinkron</span>` : ''}
                </div>
                <div class="sto-rpt-sub">${esc(opDisp)}${timeDisp ? ` · <span class="tnum">${esc(timeDisp)}</span>` : ''}</div>
                ${!isBlind && it.needRecountCount > 0 ? `<div class="sto-rpt-sub dash-warn-txt">${it.needRecountCount} lokasi perlu ulang</div>` : ''}
              </td>
            </tr>
            ${isOpen ? `<tr class="dash-lvl2-tr"><td colspan="${lvl2Colspan}">${renderLevel2Html(it, lvlOpts)}</td></tr>` : ''}`;
        }).join('')}
      </tbody>
    </table>` : emptyBoxHtml;

  const mobileOpHtml = shownItems.length ? shownItems.map(it => {
    const isOpen = _dash.expandedItems.has(it.itemKey);
    const stMeta = dashCovStatusMeta(it.itemStatus);
    const qtyDisp = dashFormatQtyHtml(it.displayQty, it.unit, esc);
    const locPreview = it.locations.slice(0, 3).map(l => esc(l.lokasi)).join(', ') + (it.locations.length > 3 ? ` (+${it.locations.length - 3})` : '');
    const opSub = it.operators.length ? it.operators.slice(0, 2).join(', ') + (it.operators.length > 2 ? ` +${it.operators.length - 2}` : '') : (it.countedBins > 0 ? '-' : 'Belum dihitung');
    const timeDisp = it.lastCountedAt ? (fmtShortTime(it.lastCountedAt) || fmtTs(it.lastCountedAt)) : '';
    const metaPillsHtml = buildItemMetaPills(it);
    const sysGridHtml = (!isBlind && it.hasUnmasked && it.totalSistem !== null)
      ? `<div class="dash-mcard-cell is-wide tnum">
          <span class="dash-mcard-clbl">Sistem &amp; Selisih</span>
          <span class="dash-sys-pair">
            <span class="dash-mcard-cval">Sistem ${fmtNumId(it.totalSistem)}</span>
            ${it.netSelisih !== null ? `<span class="dash-mcard-sep" aria-hidden="true">·</span><span class="dash-sel-val ${it.netSelisih !== 0 ? (it.netSelisih < 0 ? 'is-short' : 'is-diff') : 'is-match'}">${esc(formatVariancePlain(it.netSelisih, it.unit, it.netSelisih === 0 ? 'match' : 'diff'))}</span>` : ''}
          </span>
        </div>`
      : '';

    const statusParts = [
      `<span class="dash-mcard-st is-${stMeta.cls}">${esc(stMeta.label)}</span>`
    ];
    if (!isBlind && it.needRecountCount > 0) statusParts.push(`<span class="dash-mcard-st is-warn tnum">${it.needRecountCount} Ulang</span>`);
    if (it.hasUnsynced) statusParts.push(`<span class="dash-mcard-st is-warn">Belum Sinkron</span>`);

    return `<div class="dash-lvl1-mcard is-st-${stMeta.cls} ${isOpen ? 'is-open' : ''}" data-dash-item="${esc(it.itemKey)}">
      <button type="button" class="dash-lvl1-mbtn" data-act="dash-click" data-kind="toggleItem" data-val="${esc(it.itemKey)}" aria-expanded="${isOpen ? 'true' : 'false'}">
        <div class="dash-mcard-head">
          <div class="dash-mcard-head-left">
            <span class="dash-chev ${isOpen ? 'is-open' : ''}" aria-hidden="true">▸</span>
            <div class="dash-mcard-id">
              <div class="dash-mcard-code-row">
                <span class="mcard-code">${esc(it.kode)}</span>
              </div>
              <div class="dash-mcard-st-row">${statusParts.join('<span class="dash-mcard-sep" aria-hidden="true">·</span>')}</div>
            </div>
          </div>
          <div class="dash-lvl1-mright">
            <div class="dash-lvl1-mqty tnum ${it.itemStatus === 'NOT_COUNTED' ? 'is-idle' : (it.itemStatus === 'COUNTED_ZERO' ? 'is-zero' : '')}">${qtyDisp}</div>
            ${it.displayQty !== null ? `<div class="dash-lvl1-mqty-lbl">Fisik</div>` : ''}
          </div>
        </div>
        <div class="dash-mcard-body">
          <div class="mcard-title">${esc(it.nama)}</div>
          ${it.spesifikasi ? `<div class="mcard-spek">${esc(it.spesifikasi)}</div>` : ''}
          ${metaPillsHtml}
        </div>
        <div class="dash-mcard-grid">
          <div class="dash-mcard-cell">
            <div class="dash-mcard-clbl">Lokasi / Rak</div>
            <div class="dash-mcard-cval tnum">${it.countedBins} / ${it.totalBins} rak</div>
            <div class="dash-mcard-csub">${locPreview || '-'}</div>
            ${(it.warehouseLabel || accName) && typeof whOriginBadgeHtml === 'function' ? `<div class="mcard-wh-row">${whOriginBadgeHtml(it.warehouseLabel || accName, it.sheetName || _dash.warehouseKey, { compact: true })}</div>` : ''}
          </div>
          <div class="dash-mcard-cell">
            <div class="dash-mcard-clbl">Operator</div>
            <div class="dash-mcard-cval">${esc(opSub)}</div>
            ${timeDisp ? `<div class="dash-mcard-csub tnum">${esc(timeDisp)}</div>` : ''}
          </div>
          ${sysGridHtml}
        </div>
      </button>
      ${isOpen ? renderLevel2Html(it, lvlOpts) : ''}
    </div>`;
  }).join('') : emptyBoxHtml;

  const remainingCount = Math.max(0, totalCount - shownItems.length);
  const nextStepCount = Math.min(100, remainingCount);
  const nextLimitVal = shownItems.length + nextStepCount;
  const footActionsHtml = remainingCount > 0
    ? `<div class="dash-foot-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-act="dash-click" data-kind="limit" data-val="${nextLimitVal}">${remainingCount <= 100 ? `Tampilkan ${remainingCount} Sisa` : `Muat +${nextStepCount} Lagi (${remainingCount} sisa)`}</button>
      </div>`
    : '';
  const footHtml = `
    <div class="sto-rpt-foot">
      <span>Menampilkan <b class="tnum">${shownItems.length}</b> dari <b class="tnum">${totalCount}</b> item unik${isAdminUser ? ` (${activeScopeMode === 'multi' ? 'gabungan multi-sesi' : 'sesi aktif/terpilih'})` : ''}</span>
      ${footActionsHtml}
    </div>`;

  const activeChipsHtml = activeFilterChips.length ? `
    <div class="dash-filter-chips" role="region" aria-label="Filter aktif">
      <span class="dash-chips-lbl">Filter aktif:</span>
      ${activeFilterChips.map(ch => `
        <button type="button" class="dash-filter-chip" data-act="dash-click" data-kind="clearFilterKey" data-val="${esc(ch.key)}" title="Hapus filter ${esc(ch.label)}">
          <span>${esc(ch.label)}</span>
          <span class="dash-chip-x" aria-hidden="true">×</span>
        </button>`).join('')}
      ${activeFilterChips.length > 1 ? `<button type="button" class="dash-row-btn" data-act="dash-reset">Reset Semua</button>` : ''}
    </div>` : '';

  const bodyResultsHtml = `
    ${activeChipsHtml}
    ${trendCardHtml}
    ${dashTagSpotlightHtml}
    <div class="mobile-cards-wrap">
      ${shownItems.length
        ? `<div class="dash-mcards-list">${mobileOpHtml}</div><div class="dash-mfoot-card">${footHtml}</div>`
        : `<div class="list-card">${mobileOpHtml}</div>`}
    </div>
    <div class="desktop-table-wrap">
      <div class="data-table-scroll">${desktopOpHtml}${shownItems.length ? footHtml : ''}</div>
    </div>`;

  const zTop = root.querySelector('[data-dash-zone="top"]');
  const zMob = root.querySelector('[data-dash-zone="mob-actions"]');
  const zCov = root.querySelector('[data-dash-zone="cov-bar"]');
  const zAdv = document.getElementById('dash-filter-advanced');
  const zSec1 = root.querySelector('[data-dash-zone="adv-sec1"]');
  const zLok = root.querySelector('[data-dash-zone="adv-lokasi"]');
  const zOp = root.querySelector('[data-dash-zone="adv-operator"]');
  const zKat = root.querySelector('[data-dash-zone="adv-kategori"]');
  const zCond = root.querySelector('[data-dash-zone="adv-cond"]');
  const zSec3 = root.querySelector('[data-dash-zone="adv-sec3"]');
  const zRes = root.querySelector('[data-dash-zone="results"]');
  const deskInp = document.getElementById('dash-f-search');

  if (zTop && zMob && zCov && zAdv && zSec1 && zLok && zOp && zKat && zCond && zSec3 && zRes && deskInp) {
    dashSetZoneHtml(zTop, dashTopHtml, isAsyncRender, true);
    dashSetZoneHtml(zMob, dashMobActionsHtml, isAsyncRender, false);
    dashSetZoneHtml(zCov, dashCovBarHtml, isAsyncRender, false);
    zAdv.classList.toggle('is-open', !!_dash.mobileFilterOpen);
    dashSetZoneHtml(zSec1, dashAdvSec1Html, isAsyncRender, true);
    dashSetZoneHtml(zLok, dashAdvLokasiHtml, isAsyncRender, true);
    dashSetZoneHtml(zOp, dashAdvOperatorHtml, isAsyncRender, true);
    dashSetZoneHtml(zKat, dashAdvKategoriHtml, isAsyncRender, true);
    dashSetZoneHtml(zCond, dashAdvCondHtml, isAsyncRender, true);
    dashSetZoneHtml(zSec3, dashAdvSec3Html, isAsyncRender, false);
    if (document.activeElement !== deskInp && deskInp.value !== (f.query || '')) deskInp.value = f.query || '';
    dashSyncSearchClearBtn(deskInp.value);
    dashSetZoneHtml(zRes, bodyResultsHtml, isAsyncRender, false);
    dashAnimateKpiNumbers(root, kpiAnimKey);
    dashAnimateOpCards(zTop);
    return;
  }

  root.innerHTML = `
    <div data-dash-zone="top">${dashTopHtml}</div>
    <div class="dash-filter-card">
      <div class="dash-filter-toolbar">
        <div class="dash-search-wrap">
          <input type="text" id="dash-f-search" class="field-input" aria-label="Cari kode, nama, spesifikasi, lokasi, atau operator" placeholder="Cari kode, nama, spesifikasi, lokasi, atau operator..." value="${esc(f.query)}"
            autocomplete="off" autocorrect="off" spellcheck="false" data-dash-search="1" data-input="dash-search">
          <button type="button" id="dash-search-clear" class="dash-search-clear" data-act="dash-click" data-kind="clearFilterKey" data-val="query" aria-label="Hapus pencarian" title="Hapus pencarian" style="${(f.query || '').trim() ? '' : 'display:none'}">×</button>
        </div>
        <div class="dash-toolbar-actions" data-dash-zone="mob-actions">${dashMobActionsHtml}</div>
      </div>
      <div class="dash-cov-toolbar" data-dash-zone="cov-bar">${dashCovBarHtml}</div>
      <div id="dash-filter-advanced" class="dash-filter-advanced ${_dash.mobileFilterOpen ? 'is-open' : ''}">
        <div class="dash-filter-section">
          <div class="dash-filter-lbl"><span>Lokasi, Kategori &amp; Kondisi</span></div>
          <div class="dash-filter-grid dash-filter-grid-4">
            <div data-dash-zone="adv-lokasi">${dashAdvLokasiHtml}</div>
            <div data-dash-zone="adv-kategori">${dashAdvKategoriHtml}</div>
            <div data-dash-zone="adv-operator">${dashAdvOperatorHtml}</div>
            <div data-dash-zone="adv-cond">${dashAdvCondHtml}</div>
          </div>
        </div>
        <div class="dash-filter-section" data-dash-zone="adv-sec1">${dashAdvSec1Html}</div>
        <div class="dash-filter-section dash-filter-sec-foot" data-dash-zone="adv-sec3">${dashAdvSec3Html}</div>
      </div>
    </div>
    <div data-dash-zone="results">${bodyResultsHtml}</div>`;

  const nTop = root.querySelector('[data-dash-zone="top"]');
  const nMob = root.querySelector('[data-dash-zone="mob-actions"]');
  const nCov = root.querySelector('[data-dash-zone="cov-bar"]');
  const nSec1 = root.querySelector('[data-dash-zone="adv-sec1"]');
  const nLok = root.querySelector('[data-dash-zone="adv-lokasi"]');
  const nOp = root.querySelector('[data-dash-zone="adv-operator"]');
  const nKat = root.querySelector('[data-dash-zone="adv-kategori"]');
  const nCond = root.querySelector('[data-dash-zone="adv-cond"]');
  const nSec3 = root.querySelector('[data-dash-zone="adv-sec3"]');
  const nRes = root.querySelector('[data-dash-zone="results"]');
  if (nTop) _dashZoneHtml.set(nTop, dashTopHtml);
  if (nMob) _dashZoneHtml.set(nMob, dashMobActionsHtml);
  if (nCov) _dashZoneHtml.set(nCov, dashCovBarHtml);
  if (nSec1) _dashZoneHtml.set(nSec1, dashAdvSec1Html);
  if (nLok) _dashZoneHtml.set(nLok, dashAdvLokasiHtml);
  if (nOp) _dashZoneHtml.set(nOp, dashAdvOperatorHtml);
  if (nKat) _dashZoneHtml.set(nKat, dashAdvKategoriHtml);
  if (nCond) _dashZoneHtml.set(nCond, dashAdvCondHtml);
  if (nSec3) _dashZoneHtml.set(nSec3, dashAdvSec3Html);
  if (nRes) _dashZoneHtml.set(nRes, bodyResultsHtml);
  dashAnimateKpiNumbers(root, kpiAnimKey);
  dashAnimateOpCards(nTop || root);
}

async function dashExportExcel() {
  const rows = _dash.lastFilteredItems || [];
  const baseModel = _dash.lastOpModel || dashBuildOperationalModel(rows, { blindContext: dashIsBlindContext(_dash.warehouseKey) });
  const exportItems = Array.isArray(_dash.lastFilteredOpItems)
    ? _dash.lastFilteredOpItems
    : (baseModel.items || []);
  if (!rows.length && !exportItems.length) {
    showToast('Tidak ada item terfilter untuk diexport', 'error');
    return;
  }
  if (!exportItems.length) {
    showToast('Tidak ada item pada filter cakupan saat ini untuk diexport', 'error');
    return;
  }
  if (!(await ensureXlsxReady())) {
    showToast('Library Excel gagal dimuat. Periksa koneksi lalu coba lagi.', 'error');
    return;
  }
  const blindCtx = dashIsBlindContext(_dash.warehouseKey) || !!baseModel.blindContext;
  const acc = dashAccountByKey(_dash.warehouseKey);
  const accName = acc ? acc.name : _dash.warehouseKey;
  const san = typeof sanitizeExcelCell === 'function' ? sanitizeExcelCell : (v => v);

  // Sheet 1: Item Aktual (Level 1)
  const itemHeader = blindCtx
    ? ['No', 'Kode Material', 'Nama Material', 'Spesifikasi', 'Unit', 'Total Qty Fisik', 'Rak Terhitung', 'Total Rak', 'Status Cakupan', 'Daftar Lokasi']
    : ['No', 'Kode Material', 'Nama Material', 'Spesifikasi', 'Unit', 'Total Sistem', 'Total Qty Fisik', 'Selisih Bersih', 'Rak Terhitung', 'Total Rak', 'Status Cakupan', 'Daftar Lokasi'];
  const itemAoaRaw = [
    [appState.config.company || APP_NAME],
    ['Dashboard Operasional STO — Item Aktual & Lokasi'],
    ['Gudang', `${accName} (${_dash.warehouseKey})`, '', 'Tanggal Export', new Date().toLocaleString('id-ID')],
    [],
    itemHeader
  ];
  exportItems.forEach((it, idx) => {
    const stLbl = dashCovStatusMeta(it.itemStatus).label;
    const locList = it.locations.map(l => `${l.lokasi} (${l.displayQty === null ? 'Belum' : l.displayQty})`).join('; ');
    const baseRow = [
      idx + 1,
      it.kode,
      it.nama,
      it.spesifikasi || '-',
      it.unit || '-',
      ...(blindCtx ? [] : [it.totalSistem === null ? 'Tertutup (Blind)' : it.totalSistem]),
      it.displayQty === null ? 'Belum dihitung' : it.displayQty,
      ...(blindCtx ? [] : [it.netSelisih === null ? '-' : it.netSelisih]),
      it.countedBins,
      it.totalBins,
      stLbl,
      locList
    ];
    itemAoaRaw.push(baseRow);
  });

  // Sheet 2: Distribusi Lokasi & Catatan Hitung (Level 2 & 3)
  const locHeader = blindCtx
    ? ['No', 'Kode Material', 'Nama Material', 'Unit', 'Lokasi', 'Status Lokasi', 'Qty Fisik Lokasi', 'Rincian Batch', 'Operator & Rincian Catatan', 'No Tag STO']
    : ['No', 'Kode Material', 'Nama Material', 'Unit', 'Lokasi', 'Status Lokasi', 'Qty Sistem', 'Qty Fisik Lokasi', 'Selisih', 'Rincian Batch', 'Operator & Rincian Catatan', 'No Tag STO'];
  const locAoaRaw = [
    ['Distribusi Lokasi & Traceability Hitungan Fisik'],
    ['Gudang', `${accName} (${_dash.warehouseKey})`],
    [],
    locHeader
  ];
  let lNo = 0;
  exportItems.forEach(it => {
    it.locations.forEach(loc => {
      lNo++;
      const recsTxt = (loc.countRecords || []).map((r, rIdx) => `#${rIdx + 1} ${r.op}: ${r.qty}${r.tagNo ? ' [Tag ' + r.tagNo + ']' : ''}${r.ts ? ' @ ' + fmtShortTime(r.ts) : ''}${r.note ? ' (' + r.note + ')' : ''}`).join(' | ') || 'Belum dihitung';
      const detEntries = Array.isArray(loc.detailEntries) ? loc.detailEntries : [];
      const batchTxt = detEntries.length > 1
        ? detEntries.map((d, dIdx) => `#${dIdx + 1} ${d.batch || 'Tanpa Batch'}: ${d.hasCount ? d.qty : 'Belum'}`).join('; ')
        : ((loc.batches || []).filter(b => b.batch).map(b => `${b.batch}: ${b.hasCount ? b.qty : 'Belum'}`).join('; ') || '-');
      const locSel = (!blindCtx && loc.locTotalSistem !== null && loc.displayQty !== null) ? (loc.displayQty - loc.locTotalSistem) : '-';
      locAoaRaw.push([
        lNo,
        it.kode,
        it.nama,
        it.unit || '-',
        loc.lokasi,
        dashCovStatusMeta(loc.locStatus).label,
        ...(blindCtx ? [] : [loc.locTotalSistem === null ? 'Tertutup (Blind)' : loc.locTotalSistem]),
        loc.displayQty === null ? 'Belum dihitung' : loc.displayQty,
        ...(blindCtx ? [] : [locSel]),
        batchTxt,
        recsTxt,
        loc.tags.join(', ') || '-'
      ]);
    });
  });

  const wb = XLSX.utils.book_new();
  const wsItems = XLSX.utils.aoa_to_sheet(itemAoaRaw.map(r => r.map(san)));
  const wsLocs = XLSX.utils.aoa_to_sheet(locAoaRaw.map(r => r.map(san)));
  XLSX.utils.book_append_sheet(wb, wsItems, 'Item Aktual');
  XLSX.utils.book_append_sheet(wb, wsLocs, 'Distribusi Lokasi');
  const safeWh = String(_dash.warehouseKey || 'export').replace(/[^\w.-]+/g, '_');
  XLSX.writeFile(wb, `Dashboard_STO_${safeWh}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  playTxSound('info', 'export-dash-xls');
  showToast('Excel Dashboard berhasil diexport', 'success');
}

async function dashExportPdf() {
  const allRows = _dash.lastFilteredItems || [];
  let rows = allRows;
  if (_dash.f && _dash.f.covTab && _dash.f.covTab !== 'all' && Array.isArray(_dash.lastFilteredOpItems)) {
    const allowedItemKeys = new Set(_dash.lastFilteredOpItems.map(it => it.itemKey));
    rows = allRows.filter(r => allowedItemKeys.has(dashNorm(r.kode || '-') + '\u0001' + dashNorm(r.unit || '')));
  }
  if (!rows.length) {
    showToast('Tidak ada baris data terfilter untuk diexport', 'error');
    return;
  }
  if (!(await ensureJspdfReady())) {
    showToast('Library PDF gagal dimuat. Periksa koneksi lalu coba lagi.', 'error');
    return;
  }
  const blindCtx = dashIsBlindContext(_dash.warehouseKey);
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
  doc.text(pdfClean(`${appState.config.company || APP_NAME} - Laporan Item Aktual & Lokasi STO`), marginX, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(80, 95, 115);
  doc.text(pdfClean(`Gudang: ${accName} (${_dash.warehouseKey})  ·  Total Baris: ${rows.length}  ·  ${blindCtx ? 'Mode Blind Count Aktif  ·  ' : ''}Dicetak: ${new Date().toLocaleString('id-ID')}`), marginX, 20);

  const cols = blindCtx
    ? [
        { label: 'No', w: 9, align: 'right' },
        { label: 'Tgl STO', w: 22, align: 'left' },
        { label: 'Kode', w: 32, align: 'left' },
        { label: 'Nama Material', w: 64, align: 'left' },
        { label: 'Lokasi', w: 27, align: 'left' },
        { label: 'Operator', w: 28, align: 'left' },
        { label: 'Fisik', w: 20, align: 'right' },
        { label: 'Status / Tag / Batch', w: 71, align: 'left' }
      ]
    : [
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

    const rowBlind = blindCtx || !!it.blindMasked;
    const splitTail = (Array.isArray(it.records) && it.records.length > 1)
      ? 'Rincian: ' + it.records.map((rec, rIdx) => `#${rIdx + 1} ${rec.op || '-'}=${rec.qty}${rec.tagNo ? '[' + rec.tagNo + ']' : ''}`).join(' + ')
      : '';
    const statusTail = [it.statusLabel, it.tagNo ? `Tag ${it.tagNo}` : '', it.batch ? `Batch ${it.batch}` : '', splitTail].filter(Boolean).join(' · ');
    const vals = blindCtx
      ? [
          String(idx + 1),
          it.sessionDateLabel || '-',
          it.kode || '-',
          it.nama || '-',
          it.lokasi || '-',
          it.opNames.join(', ') || it.sessionOperator || '-',
          it.hasValue ? fmtNumId(it.fisik) : '-',
          statusTail
        ]
      : [
          String(idx + 1),
          it.sessionDateLabel || '-',
          it.kode || '-',
          it.nama || '-',
          it.lokasi || '-',
          it.opNames.join(', ') || it.sessionOperator || '-',
          rowBlind ? 'Blind' : fmtNumId(it.sistem),
          it.hasValue ? fmtNumId(it.fisik) : '-',
          rowBlind ? (it.hasValue ? 'Blind' : '-') : (!it.hasValue ? '-' : ((it.selisih > 0 ? '+' : '') + fmtNumId(it.selisih))),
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
  if (dashIsBlindContext(_dash.warehouseKey) || items.some(it => it && it.blindMasked)) {
    showToast('Rekonsiliasi ERP tidak tersedia saat Mode Blind Count aktif', 'error');
    return;
  }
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
    tolerancePercent: appState.config.tolerancePercent,
    blindMask: false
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
  if (_dash.lastOpModel && Array.isArray(_dash.lastOpModel.items)) {
    _dash.lastOpModel.items.forEach(it => {
      if (it && String(it.kode || '').trim().toLowerCase() === codeLow && Array.isArray(it.locations)) {
        it.locations.forEach(l => {
          if (l && l.lokasi && l.lokasi !== '-') locSet.add(String(l.lokasi).trim());
        });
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
