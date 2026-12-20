// ====== APP STATE, NAVIGATION, HOME, GUDANG, SETTINGS, ADMIN & AUTH ======
const _embeddedGasUrl = (typeof CLOUD_URL === 'string') ? CLOUD_URL.trim() : '';
const _hasEmbeddedGasUrl = !!(_embeddedGasUrl && (typeof isValidGasUrl !== 'function' || isValidGasUrl(_embeddedGasUrl)));
const _storedGasUrl = lsGet('sto_cloud_sync_url', '');
if (_storedGasUrl && typeof isValidGasUrl === 'function' && !isValidGasUrl(_storedGasUrl)) {
  lsRemove('sto_cloud_sync_url');
}
const appState = {
  config: {
    cloudSyncUrl: _hasEmbeddedGasUrl
      ? _embeddedGasUrl
      : ((_storedGasUrl && (typeof isValidGasUrl !== 'function' || isValidGasUrl(_storedGasUrl))) ? _storedGasUrl : CLOUD_URL),
    company: (lsGet('sto_company', '') || '').trim() || DEFAULT_COMPANY,
    username: lsGet('sto_username', '') || lsGet('sto_auth_username', '') || '',
    tolerancePercent: getTol(lsGet('sto_tolerance_percent', ''), 2),
    blindCount: lsGet('sto_blind_count', '') === '1',
    enforceRequireTag: lsGet('sto_enforce_require_tag', '') === '1',
  },
  auth: {
    token: lsGet('sto_auth_token', '') || '',
    username: lsGet('sto_auth_username', '') || '',
    role: lsGet('sto_auth_role', '') || '',
  },
  accounts: lsGetJson('sto_accounts', []),
  currentAccount: lsGetJson('sto_current_account', null),
  rows: [],
  sessionId: lsGet('sto_session_id', null) || null,
  sessionDocConfig: null,
  serverCaps: { compactSession: false },
  dashMemoVersion: 0,
};

let _bootSplashDone = false;
function setAppBootStatus(msg) {
  const el = document.getElementById('app-boot-msg');
  if (el && msg) el.textContent = String(msg);
}
function finishAppBootSplash() {
  if (_bootSplashDone) return;
  _bootSplashDone = true;
  const sp = document.getElementById('app-boot-splash');
  if (!sp) return;
  sp.classList.add('is-leaving');
  sp.setAttribute('aria-hidden', 'true');
  setTimeout(() => {
    const cur = document.getElementById('app-boot-splash');
    if (cur && cur.classList.contains('is-leaving')) cur.style.display = 'none';
  }, 320);
}
function isWarehouseBootSyncing() {
  return !!(typeof _pullAccountsInFlight !== 'undefined' && _pullAccountsInFlight);
}

const _modalOpenerMap = new Map();
let _modalOpenSeq = 0;

function getActiveDialogEl() {
  const openModals = [...document.querySelectorAll('.modal-overlay.open')];
  if (openModals.length) {
    openModals.sort((a, b) => (Number(a.dataset.modalSeq || 0) - Number(b.dataset.modalSeq || 0)));
    return openModals[openModals.length - 1];
  }
  const ov = document.getElementById('login-overlay');
  if (ov && ov.style.display && ov.style.display !== 'none') return ov;
  return null;
}

function syncBackgroundInert() {
  const isLocked = !!getActiveDialogEl();
  ['nav.bottom-nav', 'main'].forEach(sel => {
    const el = document.querySelector(sel);
    if (!el) return;
    if (isLocked) {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.removeAttribute('aria-hidden');
    }
  });
}

function focusModalOnOpen(modalId, preferredSelector) {
  const m = document.getElementById(modalId);
  if (!m) return;
  if (!_modalOpenerMap.has(modalId) && document.activeElement instanceof HTMLElement && !m.contains(document.activeElement)) {
    _modalOpenerMap.set(modalId, document.activeElement);
  }
  m.dataset.modalSeq = String(++_modalOpenSeq);
  syncBodyModalLock();
  requestAnimationFrame(() => {
    if (modalId !== 'login-overlay' && !m.classList.contains('open')) return;
    const target = (preferredSelector && m.querySelector(preferredSelector))
      || m.querySelector('input:not([type="hidden"]):not(:disabled), select:not(:disabled), button:not(:disabled), [tabindex="0"]');
    if (target && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (_e) { target.focus(); }
    }
  });
}

function restoreModalFocus(modalId) {
  const m = document.getElementById(modalId);
  if (m) delete m.dataset.modalSeq;
  syncBodyModalLock();
  const opener = _modalOpenerMap.get(modalId);
  _modalOpenerMap.delete(modalId);
  if (opener && opener.isConnected && typeof opener.focus === 'function') {
    const nextDlg = getActiveDialogEl();
    if (!nextDlg || nextDlg.contains(opener)) {
      try { opener.focus({ preventScroll: true }); } catch (_e) { opener.focus(); }
    }
  }
}

function syncBodyModalLock() {
  const hasModal = !!document.querySelector('.modal-overlay.open');
  const ov = document.getElementById('login-overlay');
  const hasLogin = !!(ov && ov.style.display && ov.style.display !== 'none');
  document.body.classList.toggle('modal-open', hasModal || hasLogin);
  syncBackgroundInert();
}

function resetModalScroll(modalId) {
  const m = document.getElementById(modalId);
  const c = m ? m.querySelector('.modal-content') : null;
  if (c) c.scrollTop = 0;
  const b = m ? m.querySelector('.modal-body') : null;
  if (b) b.scrollTop = 0;
}

function syncDesktopReportWidth() {
  const mainEl = document.querySelector('main');
  if (!mainEl) return;
  const samplingPage = document.getElementById('page-sampling');
  const resultWrap = document.getElementById('sampling-result-wrap');
  const dashPage = document.getElementById('page-dashboard');
  const isResultVisible = !!(samplingPage && samplingPage.classList.contains('active') && resultWrap && resultWrap.style.display === 'block');
  const isDashVisible = !!(dashPage && dashPage.classList.contains('active'));
  mainEl.classList.toggle('is-report-wide', isResultVisible || isDashVisible);
  if (typeof syncSamplingChrome === 'function') syncSamplingChrome();
}

// ====== PAGE NAVIGATION ======
function showPage(pageId) {
  if (pageId === 'page-mutasi' && (!appState.auth || appState.auth.role !== 'admin')) {
    if (typeof showToast === 'function') showToast('Fitur Mutasi sementara dinonaktifkan untuk operator', 'info');
    pageId = 'page-home';
  }
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById(pageId)?.classList.add('active');
  const NAV_PARENT = { 'page-admin-users': 'page-settings', 'page-upload': 'page-settings' };
  const navPage = NAV_PARENT[pageId] || pageId;
  document.querySelectorAll('.bnav-item').forEach(b => {
    const active = b.dataset.page === navPage;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const railUserBtn = document.getElementById('rail-user-btn');
  if (railUserBtn) {
    const userActive = navPage === 'page-settings';
    railUserBtn.classList.toggle('active', userActive);
    if (userActive) railUserBtn.setAttribute('aria-current', 'page');
    else railUserBtn.removeAttribute('aria-current');
  }
  if (pageId !== 'page-sampling') stopSamplingVisibilityRefresh();
  if (pageId !== 'page-home') stopHomeLivePoll();
  if (pageId !== 'page-dashboard' && typeof stopDashLivePoll === 'function') stopDashLivePoll();
  if (pageId === 'page-home') { refreshHomeSummary(); startHomeLivePoll(); }
  if (pageId === 'page-mutasi' && typeof enterMutasiPage === 'function') enterMutasiPage();
  if (pageId === 'page-dashboard') enterDashboardPage();
  if (pageId === 'page-accounts') renderAccountsList();
  if (pageId === 'page-upload' || pageId === 'page-sampling') updateAccountBars();
  if (pageId === 'page-sampling') enterSamplingPage();
  if (pageId === 'page-history') enterHistoryPage();
  syncDesktopReportWidth();
  window.scrollTo(0, 0);
}

function toggleSettingsMenu() {
  const m = document.getElementById('modal-settings');
  if (!m) return;
  const opening = !m.classList.contains('open');
  m.classList.toggle('open');
  if (opening) {
    resetModalScroll('modal-settings');
    focusModalOnOpen('modal-settings', '.modal-close');
  } else {
    restoreModalFocus('modal-settings');
  }
}

// ====== HOME SUMMARY CARD, PEMANTAUAN LIVE, & AKTIVITAS TERAKHIR ======
let _homeRecentSeq = 0;
let _homeRecentCache = { sheetName: '', ts: 0, sessions: [] };
let _homeLiveSeq = 0;
let _homeLiveCache = { ts: 0, items: [], lastMerged: [] };
let _homeResumeSessionId = '';
let _homeLivePollTimer = null;
const _homeLiveExpandedOps = new Set();
const _homeLiveAnimatedOps = new Set();
const _homeLivePrevOpCounts = new Map();
let _homeLiveWhFilter = 'ALL';

function toggleHomeLiveOps(sessionId) {
  if (!sessionId) return;
  if (_homeLiveExpandedOps.has(sessionId)) _homeLiveExpandedOps.delete(sessionId);
  else _homeLiveExpandedOps.add(sessionId);
  const items = Array.isArray(_homeLiveCache.lastMerged) ? _homeLiveCache.lastMerged : [];
  if (items.length) renderHomeLiveList(items);
}

function setHomeLiveWhFilter(whKey) {
  _homeLiveWhFilter = String(whKey || 'ALL').trim() || 'ALL';
  const items = Array.isArray(_homeLiveCache.lastMerged) ? _homeLiveCache.lastMerged : [];
  if (items.length) renderHomeLiveList(items);
}

function parseSharedOpsFromCalcNote(note) {
  const ops = [];
  const raw = String(note || '');
  const m = raw.match(/Sesi bersama:\s*([^(\n]+)/i);
  if (m && m[1]) {
    m[1].split('+').forEach(seg => {
      const tok = seg.trim().replace(/\s+\d+(?:\.\d+)?$/, '').trim();
      if (tok && tok.length <= 40) ops.push(tok);
    });
  }
  return ops;
}

function computeHomeSessionActivity(rows, opts) {
  const o = opts || {};
  const fallbackOp = String(o.fallbackOp || 'Petugas').trim() || 'Petugas';
  const cutOffAt = o.cutOffAt || '';
  const fallbackEndAt = o.fallbackEndAt || '';
  const activeNamesSet = new Set(
    (Array.isArray(o.activeUsers) ? o.activeUsers : [])
      .map(u => String(u || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const opMap = new Map();
  const sessionRakSet = new Set();
  const sessionTsList = [];
  let countedRows = 0;
  let totalTx = 0;

  const ensureOp = (rawName) => {
    const nm = String(rawName || fallbackOp).trim() || fallbackOp;
    const low = nm.toLowerCase();
    let rec = opMap.get(low);
    if (!rec) {
      rec = { name: nm, rakSet: new Set(), rowSet: new Set(), txCount: 0, tsList: [], lastAt: '' };
      opMap.set(low, rec);
    }
    return rec;
  };

  const normRak = (v) => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();

  (Array.isArray(rows) ? rows : []).forEach((r, rIdx) => {
    if (!r || !hasStokValue(r.stokFisik)) return;
    countedRows++;
    const rawLok = String(r['Lokasi'] || '').trim();
    const rakNorm = normRak(rawLok);
    if (rakNorm) sessionRakSet.add(rakNorm);

    const rowTs = r.countedAt || '';
    let entries = [];
    const activeOps = Array.isArray(r.operators)
      ? r.operators.filter(x => x && !x.del && (x.op || (x.qty !== null && x.qty !== undefined && !isNaN(Number(x.qty)))))
      : [];
    const validCr = (!activeOps.length && Array.isArray(r.countRecords))
      ? r.countRecords.filter(cr => cr && cr.qty !== undefined && cr.qty !== null && !isNaN(Number(cr.qty)))
      : [];

    if (activeOps.length) {
      entries = activeOps.map(x => ({ op: String(x.op || r.countedBy || fallbackOp).trim(), ts: x.ts || rowTs || '' }));
    } else if (validCr.length) {
      entries = validCr.map(cr => ({ op: String(cr.op || r.countedBy || fallbackOp).trim(), ts: cr.ts || rowTs || '', lok: cr.lokasi || '' }));
    } else if (r.countedBy) {
      String(r.countedBy).split(',').forEach(part => {
        const nm = String(part || '').trim();
        if (nm) entries.push({ op: nm, ts: rowTs || '' });
      });
    } else if (r.calcNote && /Sesi bersama:/i.test(String(r.calcNote))) {
      parseSharedOpsFromCalcNote(r.calcNote).forEach(nm => {
        entries.push({ op: nm, ts: rowTs || '' });
      });
    }
    if (!entries.length) entries.push({ op: fallbackOp, ts: rowTs || '' });

    entries.forEach(ent => {
      const rec = ensureOp(ent.op);
      rec.txCount += 1;
      totalTx += 1;
      rec.rowSet.add(rIdx);
      const entRakNorm = ent.lok ? normRak(ent.lok) : rakNorm;
      if (entRakNorm) {
        rec.rakSet.add(entRakNorm);
        sessionRakSet.add(entRakNorm);
      }
      const rawTs = ent.ts || rowTs;
      const d = rawTs ? parseSafeDate(rawTs) : null;
      if (d) {
        const iso = d.toISOString();
        rec.tsList.push(iso);
        sessionTsList.push(iso);
        if (!rec.lastAt || iso > rec.lastAt) rec.lastAt = iso;
      }
    });
  });

  const isSingleOp = opMap.size <= 1;
  const operatorStats = [];
  opMap.forEach((b, low) => {
    const itemCount = b.rowSet.size;
    const rakCount = b.rakSet.size;
    const dur = (typeof calcActiveDurationMs === 'function')
      ? calcActiveDurationMs(b.tsList, isSingleOp ? { cutOffAt, fallbackEndAt } : {})
      : { activeMs: 0 };
    const avgMsPerItem = (dur.activeMs > 0 && itemCount > 0) ? Math.round(dur.activeMs / itemCount) : null;
    const avgPerItemLabel = (avgMsPerItem !== null && typeof formatPaceDurationId === 'function')
      ? formatPaceDurationId(avgMsPerItem)
      : '–';
    operatorStats.push({
      name: b.name,
      rakCount,
      txCount: b.txCount,
      itemCount,
      activeMs: dur.activeMs || 0,
      avgMsPerItem,
      avgPerItemLabel,
      lastAt: b.lastAt || '',
      activeNow: activeNamesSet.has(low)
    });
  });

  activeNamesSet.forEach(low => {
    if (!opMap.has(low)) {
      const orig = (Array.isArray(o.activeUsers) ? o.activeUsers : []).find(u => String(u || '').trim().toLowerCase() === low) || low;
      operatorStats.push({
        name: String(orig).trim(),
        rakCount: 0,
        txCount: 0,
        itemCount: 0,
        activeMs: 0,
        avgMsPerItem: null,
        avgPerItemLabel: '–',
        lastAt: '',
        activeNow: true
      });
    }
  });

  operatorStats.sort((a, b) => {
    if (b.txCount !== a.txCount) return b.txCount - a.txCount;
    if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
    if (b.rakCount !== a.rakCount) return b.rakCount - a.rakCount;
    return String(a.name).localeCompare(String(b.name));
  });

  const paceBase = (typeof calcCountingPaceMetrics === 'function')
    ? calcCountingPaceMetrics([{
      itemCount: countedRows,
      locCount: sessionRakSet.size,
      tsList: sessionTsList,
      cutOffAt,
      fallbackEndAt
    }])
    : { activeMs: 0, activeLabel: '–', avgMsPerItem: null, avgMsPerLoc: null, avgPerItemLabel: '–', avgPerLocLabel: '–', hasMeasure: false };

  return {
    operatorStats,
    pace: {
      ...paceBase,
      totalRaks: sessionRakSet.size,
      totalTx,
      countedItems: countedRows
    }
  };
}

function homeIsActivePage() {
  return !!document.getElementById('page-home')?.classList.contains('active');
}

function stopHomeLivePoll() {
  if (_homeLivePollTimer) { clearTimeout(_homeLivePollTimer); _homeLivePollTimer = null; }
}

function startHomeLivePoll() {
  stopHomeLivePoll();
  if (!homeIsActivePage() || document.hidden || !appState.auth.token) return;
  _homeLivePollTimer = setTimeout(() => {
    if (!homeIsActivePage() || document.hidden || !appState.auth.token) return;
    homeLoadLiveSessions(true).finally(() => {
      if (homeIsActivePage() && !document.hidden) startHomeLivePoll();
    });
  }, 15000);
}

function homeTimeGreeting() {
  const h = new Date().getHours();
  if (h < 11) return 'Selamat pagi';
  if (h < 15) return 'Selamat siang';
  if (h < 18) return 'Selamat sore';
  return 'Selamat malam';
}

function homeInitials(name) {
  const parts = String(name || 'RD').trim().split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return 'RD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function homeQuickStart(mode) {
  showPage('page-sampling');
  if (mode === 'shared') {
    setTimeout(() => {
      const target = document.getElementById('sampling-others-active') || document.getElementById('sampling-shared-box');
      if (target && target.offsetParent !== null && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const btn = document.getElementById('btn-start-shared');
      if (btn && btn.offsetParent !== null) btn.focus({ preventScroll: true });
    }, 120);
  } else {
    setTimeout(() => {
      const btn = document.getElementById('btn-start-solo');
      if (btn && btn.offsetParent !== null) btn.focus({ preventScroll: true });
    }, 120);
  }
}

function homeSwitchAccountBySheet(sheetName) {
  if (!sheetName) return;
  const hit = (appState.accounts || []).find(a => a && a.sheetName === sheetName);
  if (hit && (!appState.currentAccount || appState.currentAccount.sheetName !== hit.sheetName)) {
    appState.currentAccount = hit;
    persistCurrentAccount();
  }
}

function homeJoinSharedSession(sessionId, sheetName) {
  if (!sessionId) return;
  if (sheetName) homeSwitchAccountBySheet(sheetName);
  showPage('page-sampling');
  setTimeout(() => sharedStartOrJoin(sessionId), 80);
}

function homeContinueOwnDraft(sessionId, sheetName) {
  if (!sessionId) return;
  if (sheetName) homeSwitchAccountBySheet(sheetName);
  continueHistorySession(sessionId);
}

function homeOpenRecentSession(sessionId, status, sheetName) {
  if (!sessionId) return;
  const resolvedSheet = sheetName || (appState.currentAccount && appState.currentAccount.sheetName) || '';
  openSessionDetail(sessionId, { sheetName: resolvedSheet, live: status === 'draft' || status === 'shared' });
}

function homeWarehouseDisplayName(sheetName, fallbackName) {
  if (typeof resolveWarehouseLabel === 'function') {
    const lbl = resolveWarehouseLabel(sheetName, fallbackName);
    if (lbl) return lbl;
  }
  if (fallbackName) return fallbackName;
  const acc = (appState.accounts || []).find(a => a && a.sheetName === sheetName);
  return (acc && (acc.name || acc.sheetName)) || sheetName || 'Gudang';
}

async function renderHomeResumeSlot() {
  const slot = document.getElementById('home-resume-slot');
  if (!slot) return;
  const myUser = String(appState.auth.username || appState.config.username || '').trim();
  let candidate = null;

  if (appState.sessionId && !isFinalSid(appState.sessionId) && Array.isArray(appState.rows) && appState.rows.length) {
    const filled = appState.rows.filter(r => hasStokValue(r.stokFisik)).length;
    candidate = {
      sessionId: appState.sessionId,
      sheetName: appState.currentAccount ? appState.currentAccount.sheetName : '',
      warehouseName: appState.currentAccount ? (appState.currentAccount.name || appState.currentAccount.sheetName) : 'Gudang Aktif',
      filled,
      total: appState.rows.length,
      isShared: !!(typeof SH !== 'undefined' && SH && SH.sid === appState.sessionId),
      isDirectActive: true
    };
  } else if (typeof StoLocalDB !== 'undefined' && StoLocalDB && typeof StoLocalDB.getAll === 'function') {
    try {
      const all = await StoLocalDB.getAll();
      const myLow = myUser.toLowerCase();
      const validWh = new Set((appState.accounts || []).map(a => a && a.sheetName).filter(Boolean));
      const drafts = (all || []).filter(rec => {
        if (!rec || rec.isSharedSnapshot || !rec.payload || !rec.payload.dataJson) return false;
        if (rec.payload.status === 'final' || isFinalSid(rec.sessionId)) return false;
        const recUser = String(rec.user || rec.payload.operator || '').toLowerCase();
        if (myLow && recUser && recUser !== myLow) return false;
        const shName = rec.payload.sheetName || '';
        if (validWh.size && shName && !validWh.has(shName) && rec.synced) return false;
        return true;
      }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      if (drafts.length) {
        const d = drafts[0];
        const rows = unpackSessionRowsClient(d.payload.dataJson);
        if (Array.isArray(rows) && rows.length) {
          const filled = rows.filter(r => hasStokValue(r.stokFisik)).length;
          const shName = d.payload.sheetName || '';
          const isOrphanEmpty = validWh.size && shName && !validWh.has(shName) && filled === 0;
          if (!isOrphanEmpty) {
            candidate = {
              sessionId: d.sessionId,
              sheetName: shName,
              warehouseName: homeWarehouseDisplayName(shName),
              filled,
              total: rows.length,
              isShared: false,
              unsynced: !d.synced,
              isDirectActive: false
            };
          }
        }
      }
    } catch (e) {
      reportLocalError('home_resume_slot', e);
    }
  }

  const syncHeroStartCta = (hasResume) => {
    const pageEl = document.getElementById('page-home');
    if (pageEl && pageEl.classList) pageEl.classList.toggle('is-has-resume', !!hasResume);
    const startBtn = document.getElementById('home-hero-start-btn');
    if (startBtn) {
      startBtn.classList.toggle('is-primary', !hasResume);
      const sp = startBtn.querySelector ? startBtn.querySelector('span') : null;
      if (sp) sp.textContent = hasResume ? 'STO Baru' : 'Mulai STO';
    }
  };
  const prevResumeId = _homeResumeSessionId;
  if (!candidate) {
    _homeResumeSessionId = '';
    slot.innerHTML = '';
    syncHeroStartCta(false);
    if (prevResumeId && appState.auth.role !== 'admin' && _homeLiveCache.lastMerged.length) {
      renderHomeLiveList(_homeLiveCache.lastMerged);
    }
    return;
  }
  _homeResumeSessionId = String(candidate.sessionId || '');
  syncHeroStartCta(true);
  const pct = candidate.total > 0 ? Math.round((candidate.filled / candidate.total) * 100) : 0;
  slot.innerHTML = `
    <div class="home-resume-card">
      <div class="home-resume-tx">
        <div class="home-resume-title">Sesi Hitung Anda Aktif</div>
        <div class="home-resume-sub">${escapeHtml(candidate.warehouseName)} · <b>${candidate.filled}/${candidate.total}</b> barang (${pct}%)${candidate.isShared ? ' · Hitung Bersama' : ''}${candidate.unsynced ? ' · Belum sinkron' : ''}</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm"
        data-act="home-resume-active"
        data-mode="${candidate.isDirectActive ? 'direct' : 'draft'}"
        data-sid="${escapeHtml(candidate.sessionId)}"
        data-sheet="${escapeHtml(candidate.sheetName || '')}">Lanjutkan Hitung</button>
    </div>`;
  if (_homeResumeSessionId !== prevResumeId && appState.auth.role !== 'admin' && _homeLiveCache.lastMerged.length) {
    renderHomeLiveList(_homeLiveCache.lastMerged);
  }
}

async function homeCollectLocalActiveSessions() {
  const out = [];
  const myUser = appState.auth.username || appState.config.username || 'Anda';
  const myLow = String(myUser).toLowerCase();
  const tol = getTol(appState.config.tolerancePercent);

  if (appState.sessionId && !isFinalSid(appState.sessionId) && Array.isArray(appState.rows) && appState.rows.length) {
    const sm = sessionSummary(appState.rows, tol);
    const total = appState.rows.length;
    const counted = sm.counted || 0;
    const accurate = (sm.match || 0) + (sm.minor || 0);
    const ira = counted > 0 ? Math.round((accurate / counted) * 1000) / 10 : 100;
    const sheetName = appState.currentAccount ? appState.currentAccount.sheetName : '';
    const isShared = !!(typeof SH !== 'undefined' && SH && SH.sid === appState.sessionId);
    const activeParts = isShared && SH && Array.isArray(SH.parts)
      ? SH.parts.filter(p => p && (p.ago === undefined || Number(p.ago) < 90)).map(p => p.u || p.user || p).filter(Boolean)
      : [];
    const activity = computeHomeSessionActivity(appState.rows, {
      fallbackOp: myUser,
      cutOffAt: (appState.sessionDocConfig && appState.sessionDocConfig.cutOffAt) || '',
      fallbackEndAt: new Date().toISOString(),
      activeUsers: activeParts
    });
    out.push({
      sessionId: appState.sessionId,
      sheetName,
      warehouseName: homeWarehouseDisplayName(sheetName),
      status: isShared ? 'shared' : 'draft',
      mode: isShared ? 'shared' : 'solo',
      operator: myUser,
      participants: isShared && SH && Array.isArray(SH.parts) && SH.parts.length ? SH.parts.map(p => p.u || p.user || p).filter(Boolean) : [myUser],
      activeNow: activeParts.length,
      operatorStats: activity.operatorStats,
      pace: activity.pace,
      updatedAt: new Date().toISOString(),
      isLocalOnThisDevice: true,
      stats: { match: sm.match || 0, over: sm.over || 0, short: sm.short || 0, total, counted, ira, needRecount: sm.recount || 0 }
    });
  }

  try {
    if (typeof StoLocalDB !== 'undefined' && StoLocalDB && typeof StoLocalDB.getAll === 'function') {
      const all = await StoLocalDB.getAll();
      (all || []).forEach(rec => {
        if (!rec || rec.isSharedSnapshot || !rec.payload || !rec.payload.dataJson) return;
        if (rec.payload.status === 'final' || isFinalSid(rec.sessionId)) return;
        const recUser = String(rec.user || rec.payload.operator || '').trim();
        if (myLow && recUser && recUser.toLowerCase() !== myLow) return;
        if (out.some(x => x.sessionId === rec.sessionId)) return;
        try {
          const rows = unpackSessionRowsClient(rec.payload.dataJson);
          if (!Array.isArray(rows) || !rows.length) return;
          const sm = sessionSummary(rows, tol);
          const total = rows.length;
          const counted = sm.counted || 0;
          const accurate = (sm.match || 0) + (sm.minor || 0);
          const ira = counted > 0 ? Math.round((accurate / counted) * 1000) / 10 : 100;
          const sheetName = rec.payload.sheetName || '';
          const recUpdatedIso = new Date(rec.updatedAt || Date.now()).toISOString();
          let docCfg = {};
          try { docCfg = rec.payload.docConfig ? (typeof rec.payload.docConfig === 'string' ? JSON.parse(rec.payload.docConfig) : rec.payload.docConfig) : {}; } catch (e) { reportLocalError('home_local_doccfg', e); }
          const activity = computeHomeSessionActivity(rows, {
            fallbackOp: recUser || myUser,
            cutOffAt: docCfg.cutOffAt || '',
            fallbackEndAt: recUpdatedIso
          });
          out.push({
            sessionId: rec.sessionId,
            sheetName,
            warehouseName: homeWarehouseDisplayName(sheetName),
            status: 'draft',
            mode: 'solo',
            operator: recUser || myUser,
            participants: [recUser || myUser],
            operatorStats: activity.operatorStats,
            pace: activity.pace,
            updatedAt: recUpdatedIso,
            isLocalOnly: !rec.synced,
            isLocalOnThisDevice: true,
            stats: { match: sm.match || 0, over: sm.over || 0, short: sm.short || 0, total, counted, ira, needRecount: sm.recount || 0 }
          });
        } catch (e) {
          reportLocalError('home_local_unpack', e);
        }
      });
    }
  } catch (e) {
    reportLocalError('home_local_active', e);
  }
  return out;
}

async function homePruneStaleLocalDrafts(cloudList) {
  if (!Array.isArray(cloudList) || navigator.onLine === false || !appState.auth.token) return false;
  if (typeof StoLocalDB === 'undefined' || !StoLocalDB || typeof StoLocalDB.getAll !== 'function') return false;
  try {
    const all = await StoLocalDB.getAll();
    if (!all || !all.length) return false;
    const cloudIds = new Set(cloudList.map(s => s && s.sessionId).filter(Boolean));
    const validSheets = new Set((appState.accounts || []).map(a => a && a.sheetName).filter(Boolean));
    const now = Date.now();
    let pruned = false;
    for (const rec of all) {
      if (!rec || !rec.sessionId || rec.isSharedSnapshot || !rec.payload) continue;
      const sid = rec.sessionId;
      if (sid === appState.sessionId && Array.isArray(appState.rows) && appState.rows.length && !isFinalSid(sid)) continue;
      const ageMs = now - (Number(rec.updatedAt) || 0);
      if (ageMs < 30000) continue;
      if (cloudIds.has(sid)) continue;

      let countedCount = 0;
      try {
        const rows = unpackSessionRowsClient(rec.payload.dataJson);
        if (Array.isArray(rows)) countedCount = rows.filter(r => hasStokValue(r.stokFisik)).length;
      } catch (e) {
        reportLocalError('home_prune_unpack', e);
      }

      const shName = rec.payload.sheetName || '';
      const isOrphanSheet = validSheets.size > 0 && shName && !validSheets.has(shName);
      const isSyncedGoneFromServer = !!rec.synced;
      const isFinalGone = isFinalSid(sid) || rec.payload.status === 'final';
      const isStaleEmptyDraft = countedCount === 0 && ageMs > 12 * 3600 * 1000;

      if (isFinalGone || isSyncedGoneFromServer || (isOrphanSheet && countedCount === 0) || isStaleEmptyDraft) {
        try { await StoLocalDB.remove(sid); pruned = true; } catch (e) { reportLocalError('home_prune_remove', e); }
        if (lsGet('sto_session_id', '') === sid) lsRemove('sto_session_id');
      }
    }
    return pruned;
  } catch (e) {
    reportLocalError('home_prune_all', e);
    return false;
  }
}

async function homeCancelLiveSession(sessionId, mode, sheetName, whLabel) {
  if (!sessionId) return;
  const isShared = mode === 'shared';
  const label = whLabel || sheetName || 'gudang ini';
  const ok = await confirmDialog({
    title: isShared ? 'Tutup sesi bersama?' : 'Batalkan sesi draft?',
    html: isShared
      ? `Sesi bersama untuk <b>${escapeHtml(label)}</b> akan ditutup tanpa hasil dan hilang dari daftar aktif semua HP.`
      : `Sesi draft untuk <b>${escapeHtml(label)}</b> akan dihapus dari daftar aktif dan perangkat ini.`,
    okText: isShared ? 'Tutup Sesi' : 'Batalkan Draft',
    cancelText: 'Kembali'
  });
  if (ok !== 'ok') return;

  if (isShared) {
    const res = await callApi('sharedAbort', { sessionId }, { timeout: 20000 });
    if (res && res.authExpired) return;
    if (!res.ok && res.code !== 'NOT_FOUND' && !/tidak ditemukan/i.test(String(res.error || ''))) {
      showToast(res.error || 'Gagal menutup sesi bersama', 'error');
      return;
    }
    try { shMarkLocalSnapStatus(sessionId, 'aborted'); } catch (e) { reportLocalError('sh_mark_aborted', e); }
    if (typeof SH !== 'undefined' && SH && SH.sid === sessionId) {
      try { shStop(); resetSamplingState(); } catch (e) { reportLocalError('sh_stop_reset', e); }
    }
  } else {
    if (appState.config.cloudSyncUrl && navigator.onLine !== false && appState.auth.token) {
      const res = await callApi('deleteDraft', { sessionId }, { timeout: 20000 });
      if (res && res.authExpired) return;
      const notOnServer = res && (res.code === 'NOT_FOUND' || /tidak ditemukan/i.test(String(res.error || '')));
      if (!res.ok && !notOnServer) {
        showToast(res.error || 'Gagal membatalkan draft', 'error');
        return;
      }
    }
    try { await StoLocalDB.remove(sessionId); } catch (e) { reportLocalError('idb_cancel_draft', e); }
    if (lsGet('sto_session_id', '') === sessionId) {
      lsRemove('sto_session_id');
      if (appState.sessionId === sessionId) {
        try { resetSamplingState(); } catch (e) { reportLocalError('reset_sampling_cancel', e); }
      }
    }
  }
  _homeLiveCache.items = (_homeLiveCache.items || []).filter(s => s && s.sessionId !== sessionId);
  if (typeof historySessions !== 'undefined' && Array.isArray(historySessions)) {
    historySessions = historySessions.filter(x => x && x.sessionId !== sessionId);
  }
  if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
  if (typeof playTxSound === 'function') playTxSound('info', 'cancel-session');
  showToast(isShared ? 'Sesi bersama ditutup' : 'Sesi draft dibatalkan', 'success');
  await homeLoadLiveSessions(true);
  await renderHomeResumeSlot();
}

async function homeFetchActiveSessionsFromCloud() {
  const tol = getTol(appState.config.tolerancePercent);
  const res = await callApi('listActiveSessions', { tolerancePercent: tol }, { timeout: 30000 });
  if (res && res.ok && Array.isArray(res.sessions)) {
    return res.sessions.map(s => ({
      ...s,
      warehouseName: homeWarehouseDisplayName(s.sheetName, s.warehouseName),
      updatedAt: resolveSessionTs(s)
    }));
  }
  if (res && res.error && /unknown action/i.test(String(res.error))) {
    const accountsToCheck = appState.auth.role === 'admin' && Array.isArray(appState.accounts) && appState.accounts.length
      ? appState.accounts.slice(0, 6)
      : (appState.currentAccount ? [appState.currentAccount] : []);
    const collected = [];
    const results = await Promise.all(accountsToCheck.map(acc =>
      callApi('listGroupSessions', { groupId: acc.sheetName, tolerancePercent: tol, activeOnly: true, summaryOnly: true }, { timeout: 12000 })
        .catch(e => { reportLocalError('home_fallback_list', e); return null; })
    ));
    results.forEach((r, idx) => {
      const acc = accountsToCheck[idx];
      if (!r || !r.ok || !Array.isArray(r.sessions)) return;
      r.sessions.forEach(s => {
        if (!s || (s.status !== 'draft' && s.status !== 'shared')) return;
        collected.push({
          ...s,
          sheetName: s.sheetName || acc.sheetName,
          warehouseName: homeWarehouseDisplayName(acc.sheetName, acc.name),
          mode: s.status === 'shared' ? 'shared' : 'solo',
          participants: Array.isArray(s.participants) && s.participants.length ? s.participants : (s.operator ? [s.operator] : []),
          updatedAt: resolveSessionTs(s)
        });
      });
    });
    return collected;
  }
  return null;
}

function homeMergeLiveSessions(localList, cloudList) {
  const map = new Map();
  (cloudList || []).forEach(s => {
    if (!s || !s.sessionId || s.status === 'final' || s.status === 'aborted' || isFinalSid(s.sessionId)) return;
    map.set(s.sessionId, { ...s, updatedAt: resolveSessionTs(s) });
  });
  (localList || []).forEach(loc => {
    if (!loc || !loc.sessionId || isFinalSid(loc.sessionId)) return;
    const prev = map.get(loc.sessionId);
    if (!prev) {
      map.set(loc.sessionId, loc);
    } else if (loc.isLocalOnly || loc.isLocalOnThisDevice) {
      const locDone = loc.stats ? ((loc.stats.match || 0) + (loc.stats.over || 0) + (loc.stats.short || 0)) : 0;
      const prevDone = prev.stats ? ((prev.stats.match || 0) + (prev.stats.over || 0) + (prev.stats.short || 0)) : 0;
      if (loc.mode === 'solo' && (loc.isLocalOnly || locDone >= prevDone)) {
        map.set(loc.sessionId, { ...prev, ...loc, warehouseName: prev.warehouseName || loc.warehouseName });
      } else {
        map.set(loc.sessionId, {
          ...prev,
          isLocalOnThisDevice: true,
          operatorStats: (Array.isArray(prev.operatorStats) && prev.operatorStats.length) ? prev.operatorStats : (loc.operatorStats || []),
          pace: (prev.pace && (prev.pace.hasMeasure || prev.pace.totalTx > 0)) ? prev.pace : (loc.pace || null)
        });
      }
    }
  });
  return [...map.values()].sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
}

const _homeLiveLastHtml = typeof WeakMap === 'function' ? new WeakMap() : { get: () => undefined, set: () => {} };

function renderHomeLiveList(sessions, opts) {
  const box = document.getElementById('home-live-list');
  const titleEl = document.getElementById('home-live-title');
  const secEl = document.getElementById('home-live-section');
  if (!box) return;
  const o = opts || {};
  const isAdmin = appState.auth.role === 'admin';
  const rawSessions = Array.isArray(sessions) ? sessions : [];
  const visibleSessions = (!isAdmin && _homeResumeSessionId)
    ? rawSessions.filter(s => s && String(s.sessionId || '') !== _homeResumeSessionId)
    : rawSessions;

  if (titleEl) {
    titleEl.textContent = (isAdmin && (appState.accounts || []).length > 1)
      ? 'STO Sedang Berjalan (Semua Gudang)'
      : (isAdmin ? 'STO Sedang Berjalan' : 'Sesi Tim Aktif');
  }
  if (o.loading && !visibleSessions.length) {
    if (secEl && secEl.style) secEl.style.display = '';
    box.innerHTML = renderSkeletonCards(isAdmin ? 2 : 1, 'list');
    return;
  }
  if (o.error && !visibleSessions.length) {
    if (secEl && secEl.style) secEl.style.display = '';
    box.innerHTML = `<div class="home-live-empty">
      <div>
        <div style="font-size:13.5px;font-weight:700;color:var(--tx)">Status live belum dapat dimuat</div>
        <div style="font-size:12px;color:var(--tx3);margin-top:4px;line-height:1.45">Koneksi terganggu. Ketuk Perbarui saat sinyal kembali.</div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="home-refresh">Perbarui</button>
    </div>`;
    return;
  }
  if (!visibleSessions.length) {
    _homeLiveCache.lastMerged = rawSessions;
    if (!isAdmin && _homeResumeSessionId) {
      if (secEl && secEl.style) secEl.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    if (secEl && secEl.style) secEl.style.display = '';
    const emptyDesc = isAdmin
      ? 'Saat operator mulai menghitung stok di gudang mana pun, progres barang per item akan muncul otomatis di sini.'
      : 'Belum ada sesi tim lain yang aktif.';
    box.innerHTML = `<div class="home-live-empty">
      <div>
        <div style="font-size:13.5px;font-weight:700;color:var(--tx)">${isAdmin ? 'Belum ada STO yang sedang berjalan' : 'Belum ada sesi tim aktif'}</div>
        <div style="font-size:12px;color:var(--tx3);margin-top:4px;line-height:1.45">${escapeHtml(emptyDesc)}</div>
      </div>
    </div>`;
    return;
  }

  if (secEl && secEl.style) secEl.style.display = '';
  _homeLiveCache.lastMerged = rawSessions;
  const myLow = String(appState.auth.username || appState.config.username || '').toLowerCase();
  const currentSheet = String((appState.currentAccount && appState.currentAccount.sheetName) || '').trim();
  const nextKeys = new Set();

  // Group sessions cleanly by warehouse so multi-warehouse live STO never mixes or jumps between warehouses
  const groupMap = new Map();
  visibleSessions.forEach(s => {
    const whSheet = String(s.sheetName || '').trim();
    const whLabel = homeWarehouseDisplayName(whSheet, s.warehouseName);
    const groupKey = whSheet || whLabel || 'Gudang';
    let grp = groupMap.get(groupKey);
    if (!grp) {
      grp = {
        key: groupKey,
        sheetName: whSheet,
        whLabel,
        isCurrentWh: !!(currentSheet && whSheet && whSheet === currentSheet),
        sessions: []
      };
      groupMap.set(groupKey, grp);
    }
    grp.sessions.push(s);
  });

  const whGroups = [...groupMap.values()].sort((a, b) => {
    if (a.isCurrentWh !== b.isCurrentWh) return a.isCurrentWh ? -1 : 1;
    return String(a.whLabel || '').localeCompare(String(b.whLabel || ''), 'id', { sensitivity: 'base' });
  });
  whGroups.forEach(grp => {
    grp.sessions.sort((a, b) => ((parseSafeDate(resolveSessionTs(b))?.getTime() || 0) - (parseSafeDate(resolveSessionTs(a))?.getTime() || 0)));
  });

  const hasMultiWh = whGroups.length > 1;
  if (!isAdmin || !hasMultiWh || (_homeLiveWhFilter !== 'ALL' && !groupMap.has(_homeLiveWhFilter))) {
    _homeLiveWhFilter = 'ALL';
  }
  const activeWhFilter = isAdmin && hasMultiWh ? _homeLiveWhFilter : 'ALL';
  const displayedGroups = activeWhFilter === 'ALL'
    ? whGroups
    : whGroups.filter(g => g.key === activeWhFilter);

  const renderLiveItemCard = (s, whLabel, showWhTitle) => {
    const st = s.stats || { match: 0, over: 0, short: 0, total: 0, ira: 0, needRecount: 0 };
    const total = st.total || 0;
    const done = st.counted !== undefined ? st.counted : ((st.match || 0) + (st.over || 0) + (st.short || 0));
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    const diff = (st.over || 0) + (st.short || 0);
    const isBlindMasked = !!st.blindMasked;
    const isShared = s.mode === 'shared' || s.status === 'shared';
    const modeTx = isShared ? 'Hitung Bersama' : 'Hitung Sendiri';
    const parts = Array.isArray(s.participants) && s.participants.length
      ? s.participants
      : (s.operator ? [s.operator] : ['Petugas']);
    const opStats = Array.isArray(s.operatorStats) ? s.operatorStats : [];
    const pace = s.pace || null;
    const whoTx = opStats.length > 1
      ? `${opStats.length} petugas`
      : parts.join(', ');
    const ts = resolveSessionTs(s);
    const timeTx = fmtShortTime(ts);
    const agoTx = shAgo(ts);
    const whenTx = agoTx && agoTx !== '-' ? `${agoTx}${timeTx ? ' (' + timeTx + ')' : ''}` : fmtTs(ts);
    const activeDevTx = isShared && s.activeNow ? ` · ${s.activeNow} HP aktif` : '';
    const isOwnDraft = !isShared && (s.isLocalOnThisDevice || (myLow && String(s.operator || '').toLowerCase() === myLow));

    // Calm, uncluttered card for field operators (detailed team telemetry stays in Admin / Detail view)
    if (!isAdmin) {
      const opMetaTx = showWhTitle
        ? (isShared ? `${modeTx} · ${whoTx}` : `${modeTx}${agoTx && agoTx !== '-' ? ' · ' + agoTx : ''}`)
        : `${whoTx}${agoTx && agoTx !== '-' ? ' · ' + agoTx : ''}`;
      const primaryActHtml = isShared
        ? `<button type="button" class="btn btn-primary btn-sm" data-act="home-join-shared" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Gabung Hitung</button>`
        : (isOwnDraft
          ? `<button type="button" class="btn btn-primary btn-sm" data-act="home-continue-draft" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Lanjutkan</button>`
          : '');
      return `<div class="home-live-item-card is-simple">
        <div class="home-live-top">
          <div class="home-live-top-tx">
            <div class="home-live-title">${escapeHtml(showWhTitle ? whLabel : modeTx)}</div>
            <div class="home-live-meta">${escapeHtml(opMetaTx)}</div>
          </div>
          <div class="home-live-pct">
            <b>${pct}%</b>
            <span>${done}/${total}</span>
          </div>
        </div>
        <div class="home-live-track" aria-hidden="true"><div class="home-live-fill${pct >= 100 ? ' done' : ''}" style="width:${pct}%"></div></div>
        <div class="home-live-foot is-simple">
          <div class="home-live-acts is-simple">
            ${primaryActHtml}
            <button type="button" class="btn btn-ghost btn-sm" data-act="open-session-detail" data-live="1" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Detail</button>
          </div>
        </div>
      </div>`;
    }

    const statHtml = isBlindMasked
      ? `Mode Blind aktif · Terhitung <b>${done}</b> dari <b>${total}</b> item`
      : `<b>${st.match || 0}</b> sesuai · <b>${diff}</b> selisih · Akurasi ${iraLabel(st.ira, done)}`;

    const totalRaks = (pace && typeof pace.totalRaks === 'number')
      ? pace.totalRaks
      : opStats.reduce((m, o2) => Math.max(m, Number(o2.rakCount) || 0), 0);
    const totalTx = (pace && typeof pace.totalTx === 'number')
      ? pace.totalTx
      : opStats.reduce((sum, o2) => sum + (Number(o2.txCount) || 0), 0);
    const hasKpiStrip = totalTx > 0 || totalRaks > 0 || (pace && pace.hasMeasure && pace.avgPerItemLabel && pace.avgPerItemLabel !== '–');
    const kpiStripHtml = hasKpiStrip
      ? `<div class="home-live-kpis tnum">
          ${(totalRaks > 0 || totalTx > 0) ? `<span class="home-live-kpi-item"><b>${totalRaks}</b> rak · <b>${totalTx}</b> transaksi</span>` : ''}
          ${(pace && pace.hasMeasure && pace.avgPerItemLabel && pace.avgPerItemLabel !== '–')
            ? `<span class="home-live-kpi-item is-pace">Rata-rata <b>~${escapeHtml(pace.avgPerItemLabel)}</b>/item${pace.activeLabel && pace.activeLabel !== '–' ? ` · Durasi ${escapeHtml(pace.activeLabel)}` : ''}</span>`
            : ''}
        </div>`
      : '';

    let opsHtml = '';
    if (opStats.length) {
      const isExpanded = _homeLiveExpandedOps.has(s.sessionId);
      const limit = 6;
      const visibleOps = (!isExpanded && opStats.length > limit) ? opStats.slice(0, limit) : opStats;
      const maxActivity = Math.max(1, ...opStats.map(op => Number(op.txCount) || Number(op.itemCount) || 0));
      const cardsHtml = visibleOps.map((op, idx) => {
        const opName = String(op.name || 'Petugas');
        const opKey = `${s.sessionId}::${opName.toLowerCase()}`;
        nextKeys.add(opKey);
        const rakCount = Number(op.rakCount) || 0;
        const txCount = Number(op.txCount) || 0;
        const itemCount = Number(op.itemCount) || 0;
        const currSig = `${txCount}:${rakCount}:${itemCount}`;
        const prevSig = _homeLivePrevOpCounts.get(opKey);
        const isEntering = !_homeLiveAnimatedOps.has(opKey);
        const isBumped = !isEntering && prevSig !== undefined && prevSig !== currSig;
        _homeLiveAnimatedOps.add(opKey);
        _homeLivePrevOpCounts.set(opKey, currSig);

        const metricVal = txCount || itemCount || 0;
        const barPct = metricVal > 0 ? Math.max(8, Math.min(100, Math.round((metricVal / maxActivity) * 100))) : 0;
        const isMe = !!(myLow && opName.toLowerCase() === myLow);
        const isLiveOp = !!op.activeNow;
        const hasPace = !!(op.avgPerItemLabel && op.avgPerItemLabel !== '–');
        const opTime = op.lastAt ? fmtShortTime(op.lastAt) : '';
        const paceBadge = hasPace
          ? `~${op.avgPerItemLabel}/item`
          : (txCount >= 1 ? `${itemCount} item` : 'Siap hitung');
        const subLeft = hasPace
          ? `${itemCount} item${opTime ? ' · ' + opTime : ''}`
          : (txCount >= 1 ? (opTime ? `Update ${opTime}` : '1 titik waktu') : (isLiveOp ? 'Online di sesi' : 'Belum hitung'));
        const rowCls = [
          'home-live-op-row',
          isMe ? 'is-me' : '',
          isLiveOp ? 'is-active-now' : '',
          isEntering ? 'is-entering' : '',
          isBumped ? 'is-bumped' : ''
        ].filter(Boolean).join(' ');

        return `<div class="${rowCls}" style="--op-delay:${Math.min(idx, 7) * 55}ms">
          <div class="home-live-op-head">
            <span class="home-live-op-name">
              ${isLiveOp ? '<span class="home-live-op-dot" title="Sedang aktif" aria-hidden="true"></span>' : ''}
              <span class="home-live-op-text">${escapeHtml(opName)}</span>
              ${isMe ? '<span class="home-live-op-me">Anda</span>' : ''}
            </span>
            <span class="home-live-op-nums tnum"><b>${rakCount}</b> rak · <b>${txCount}</b> transaksi</span>
          </div>
          <div class="home-live-op-track" aria-hidden="true">
            <div class="home-live-op-fill${metricVal > 0 ? ' is-live' : ''}${isMe ? ' is-me' : ''}" style="width:${barPct}%"></div>
          </div>
          <div class="home-live-op-sub tnum">
            <span>${escapeHtml(subLeft)}</span>
            <span class="home-live-op-pace${hasPace ? ' has-val' : ''}">${escapeHtml(paceBadge)}</span>
          </div>
        </div>`;
      }).join('');

      const toggleBtnHtml = opStats.length > limit
        ? `<button type="button" class="home-live-ops-toggle" data-act="home-toggle-live-ops" data-sid="${escapeHtml(s.sessionId)}">${
          isExpanded
            ? 'Tampilkan lebih ringkas'
            : `Lihat semua ${opStats.length} petugas (+${opStats.length - limit} lainnya)`
        }</button>`
        : '';

      opsHtml = `<div class="home-live-ops">
        <div class="home-live-ops-head">
          <span class="home-live-ops-title"><span class="live-dot-mini" aria-hidden="true"></span>Aktivitas Per Petugas</span>
          <span class="home-live-ops-legend">Rak · Transaksi · Rata-rata/item</span>
        </div>
        <div class="home-live-ops-grid${visibleOps.length === 1 ? ' is-single' : ''}">${cardsHtml}</div>
        ${toggleBtnHtml}
      </div>`;
    }

    const cardTitle = showWhTitle ? whLabel : `${modeTx}${activeDevTx}`;
    const metaPrimary = showWhTitle
      ? `${modeTx}${activeDevTx} · Oleh: <b>${escapeHtml(whoTx)}</b>`
      : `Oleh: <b>${escapeHtml(whoTx)}</b>`;
    return `<div class="home-live-item-card">
      <div class="home-live-top">
        <div class="home-live-top-tx">
          <div class="home-live-title">${escapeHtml(cardTitle)}</div>
          <div class="home-live-meta">${metaPrimary}</div>
          <div class="home-live-meta">Update: ${escapeHtml(whenTx)}</div>
        </div>
        <div class="home-live-pct">
          <b>${pct}%</b>
          <span>${done}/${total} item</span>
        </div>
      </div>
      <div class="home-live-track" aria-hidden="true"><div class="home-live-fill${pct >= 100 ? ' done' : ''}" style="width:${pct}%"></div></div>
      ${kpiStripHtml}
      ${opsHtml}
      <div class="home-live-foot">
        <div class="home-live-stat">${statHtml}</div>
        <div class="home-live-acts">
          <button type="button" class="btn btn-primary btn-sm" data-act="open-session-detail" data-live="1" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Pantau Live</button>
          ${isShared ? `<button type="button" class="btn btn-secondary btn-sm" data-act="home-join-shared" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Gabung Hitung</button>` : ''}
          ${isOwnDraft ? `<button type="button" class="btn btn-secondary btn-sm" data-act="home-continue-draft" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Lanjutkan</button>` : ''}
          ${(appState.auth.role === 'admin' || isOwnDraft || (isShared && myLow && String(s.operator || '').toLowerCase() === myLow)) ? `<button type="button" class="btn btn-ghost btn-sm home-live-cancel-btn" data-act="home-cancel-live" data-sid="${escapeHtml(s.sessionId)}" data-mode="${isShared ? 'shared' : 'draft'}" data-sheet="${escapeHtml(s.sheetName || '')}" data-name="${escapeHtml(whLabel)}">Batalkan</button>` : ''}
        </div>
      </div>
    </div>`;
  };

  let overviewHtml = '';
  if (isAdmin && (hasMultiWh || visibleSessions.length > 1)) {
    const scopeSummary = hasMultiWh
      ? `${whGroups.length} gudang · ${visibleSessions.length} sesi aktif`
      : `${visibleSessions.length} sesi aktif`;
    const filterTabsHtml = hasMultiWh
      ? `<div class="home-live-wh-tabs" role="tablist" aria-label="Filter gudang STO sedang berjalan">
          <button type="button" role="tab" aria-selected="${activeWhFilter === 'ALL' ? 'true' : 'false'}" class="home-live-wh-tab${activeWhFilter === 'ALL' ? ' is-active' : ''}" data-act="home-filter-live-wh" data-wh="ALL">Semua <span class="tnum">(${visibleSessions.length})</span></button>
          ${whGroups.map(g => `<button type="button" role="tab" aria-selected="${activeWhFilter === g.key ? 'true' : 'false'}" class="home-live-wh-tab${activeWhFilter === g.key ? ' is-active' : ''}" data-act="home-filter-live-wh" data-wh="${escapeHtml(g.key)}">${escapeHtml(g.whLabel)} <span class="tnum">(${g.sessions.length})</span></button>`).join('')}
        </div>`
      : '';
    overviewHtml = `<div class="home-live-overview">
      <div class="home-live-overview-tx tnum">${scopeSummary}</div>
      ${filterTabsHtml}
    </div>`;
  }

  const whIconSvg = '<svg class="home-live-wh-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/></svg>';
  const showGroupHeaders = isAdmin || hasMultiWh;

  const groupsHtml = displayedGroups.map(grp => {
    const cardsHtml = grp.sessions.map(s => renderLiveItemCard(s, grp.whLabel, !showGroupHeaders)).join('');
    if (!showGroupHeaders) {
      return `<div class="home-live-wh-cards">${cardsHtml}</div>`;
    }
    const showSheetCode = grp.sheetName && grp.sheetName !== '-' && grp.sheetName !== grp.whLabel;
    return `<section class="home-live-wh-group${grp.isCurrentWh ? ' is-current' : ''}" aria-label="${escapeHtml(grp.whLabel)}">
      <div class="home-live-wh-head">
        <div class="home-live-wh-id">
          ${whIconSvg}
          <span class="home-live-wh-name">${escapeHtml(grp.whLabel)}</span>
          ${showSheetCode ? `<span class="home-live-wh-code">${escapeHtml(grp.sheetName)}</span>` : ''}
          ${grp.isCurrentWh ? '<span class="home-live-wh-cur">· Gudang dipilih</span>' : ''}
        </div>
        <span class="home-live-wh-count tnum">${grp.sessions.length} sesi</span>
      </div>
      <div class="home-live-wh-cards">${cardsHtml}</div>
    </section>`;
  }).join('');

  [..._homeLiveAnimatedOps].forEach(k => { if (!nextKeys.has(k)) _homeLiveAnimatedOps.delete(k); });
  [..._homeLivePrevOpCounts.keys()].forEach(k => { if (!nextKeys.has(k)) _homeLivePrevOpCounts.delete(k); });
  const nextHtml = `${overviewHtml}<div class="home-live-wh-groups">${groupsHtml}</div>`;
  if (_homeLiveLastHtml.get(box) === nextHtml) return;
  _homeLiveLastHtml.set(box, nextHtml);
  box.innerHTML = nextHtml;
}

async function homeLoadLiveSessions(force) {
  const seq = ++_homeLiveSeq;
  const localActive = await homeCollectLocalActiveSessions();
  if (seq !== _homeLiveSeq) return;

  const hasFreshCache = !force && _homeLiveCache.ts > 0 && (Date.now() - _homeLiveCache.ts < 12000);
  if (hasFreshCache) {
    renderHomeLiveList(homeMergeLiveSessions(localActive, _homeLiveCache.items));
    return;
  }

  if (_homeLiveCache.items.length) {
    renderHomeLiveList(homeMergeLiveSessions(localActive, _homeLiveCache.items));
  } else if (localActive.length) {
    renderHomeLiveList(localActive);
  } else if (appState.config.cloudSyncUrl && navigator.onLine !== false && appState.auth.token) {
    renderHomeLiveList([], { loading: true });
  } else {
    renderHomeLiveList([]);
  }

  if (!appState.config.cloudSyncUrl || navigator.onLine === false || !appState.auth.token) return;
  try {
    const cloud = await homeFetchActiveSessionsFromCloud();
    if (seq !== _homeLiveSeq) return;
    if (cloud !== null) {
      const pruned = await homePruneStaleLocalDrafts(cloud);
      if (seq !== _homeLiveSeq) return;
      const latestLocal = pruned ? await homeCollectLocalActiveSessions() : localActive;
      if (seq !== _homeLiveSeq) return;
      _homeLiveCache = { ts: Date.now(), items: cloud };
      renderHomeLiveList(homeMergeLiveSessions(latestLocal, cloud));
      if (pruned) renderHomeResumeSlot();
    } else if (!localActive.length && !_homeLiveCache.items.length) {
      renderHomeLiveList([], { error: true });
    }
  } catch (e) {
    reportLocalError('home_load_live', e);
    if (seq !== _homeLiveSeq) return;
    if (!localActive.length && !_homeLiveCache.items.length) renderHomeLiveList([], { error: true });
  }
}

async function homeRefreshAll(btn) {
  const icon = btn ? btn.querySelector('svg') : null;
  if (btn) {
    btn.disabled = true;
    hapticTap(8);
  }
  if (icon) icon.style.animation = 'spin 1s linear infinite';
  try {
    await Promise.all([
      homeLoadLiveSessions(true),
      homeLoadRecentActivity(true)
    ]);
    await renderHomeResumeSlot();
    if (btn) showToast('Status live diperbarui', 'info');
  } finally {
    if (icon) icon.style.animation = '';
    if (btn) btn.disabled = false;
  }
}

function homeFmtNum(v) {
  const n = Number(v);
  if (!isFinite(n)) return '0';
  return typeof fmtNumId === 'function' ? fmtNumId(n) : n.toLocaleString('id-ID');
}

function homeFormatRecentTeamHtml(s) {
  const raw = Array.isArray(s && s.participants) && s.participants.length
    ? s.participants
    : ((s && s.operator) ? [s.operator] : []);
  const seen = new Set();
  const list = [];
  raw.forEach(p => {
    const name = String(p || '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(name);
  });
  if (!list.length) return '<span class="home-recent-team-lbl">Petugas:</span> Petugas';
  if (list.length === 1) return `<span class="home-recent-team-lbl">Petugas:</span> ${escapeHtml(list[0])}`;
  const maxShown = 3;
  const shown = list.length > maxShown ? list.slice(0, maxShown) : list;
  const extra = list.length > maxShown ? list.length - maxShown : 0;
  return `<span class="home-recent-team-lbl">Tim (${list.length}):</span> <span title="${escapeHtml(list.join(', '))}">${escapeHtml(shown.join(', '))}</span>${extra ? ` <span class="home-recent-more">+${extra} lainnya</span>` : ''}`;
}

function renderHomeRecentList(sessions, opts) {
  const box = document.getElementById('home-recent-list');
  if (!box) return;
  const o = opts || {};
  const acc = appState.currentAccount;
  if (!acc) {
    if (isWarehouseBootSyncing()) {
      box.innerHTML = renderSkeletonCards(2, 'list');
      return;
    }
    box.innerHTML = `<div class="list-card" style="padding:18px 16px;text-align:center">
      <div style="font-size:13.5px;font-weight:700;color:var(--tx)">Belum ada gudang dipilih</div>
      <div style="font-size:12px;color:var(--tx3);margin-top:4px;margin-bottom:12px">Pilih gudang terlebih dahulu untuk melihat riwayat STO.</div>
      <button type="button" class="btn btn-secondary btn-sm" style="width:auto;margin:0 auto" data-page="page-accounts">Pilih Gudang</button>
    </div>`;
    return;
  }
  if (o.loading && (!sessions || !sessions.length)) {
    box.innerHTML = renderSkeletonCards(2, 'list');
    return;
  }
  if (o.error && (!sessions || !sessions.length)) {
    box.innerHTML = `<div class="list-card" style="padding:18px 16px;text-align:center">
      <div style="font-size:13.5px;font-weight:700;color:var(--tx)">Riwayat belum dapat dimuat</div>
      <div style="font-size:12px;color:var(--tx3);margin-top:4px;margin-bottom:12px">Periksa koneksi lalu muat ulang data terbaru.</div>
      <button type="button" class="btn btn-secondary btn-sm" style="width:auto;margin:0 auto" data-act="home-refresh">Coba Lagi</button>
    </div>`;
    return;
  }
  if (!sessions || !sessions.length) {
    box.innerHTML = `<div class="list-card" style="padding:18px 16px;text-align:center">
      <div style="font-size:13.5px;font-weight:700;color:var(--tx)">Belum ada riwayat STO</div>
      <div style="font-size:12px;color:var(--tx3);margin-top:4px">Riwayat hitungan untuk gudang <b>${escapeHtml(acc.name || acc.sheetName)}</b> akan muncul di sini.</div>
    </div>`;
    return;
  }

  const isAdmin = appState.auth.role === 'admin';
  const top = sessions.slice(0, isAdmin ? 3 : 2);
  const whIconSvg = '<svg class="wh-origin-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/></svg>';
  const rowsHtml = top.map(s => {
    const isShared = s.status === 'shared';
    const isDraft = s.status === 'draft' || isShared;
    const st = s.stats || { match: 0, over: 0, short: 0, total: 0, ira: 0, needRecount: 0 };
    const total = Number(st.total) || 0;
    const done = st.counted !== undefined ? Number(st.counted) : ((Number(st.match) || 0) + (Number(st.over) || 0) + (Number(st.short) || 0));
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    const isBlindMasked = !!st.blindMasked;
    const ts = resolveSessionTs(s);
    const dk = dashDateKey(ts);
    const dateTx = dk ? dashDateGroupLabel(dk) : '';
    const timeTx = fmtShortTime(ts);
    const whenTx = [dateTx, timeTx].filter(Boolean).join(' ') || fmtTs(ts);
    const modeTx = isShared ? 'Hitung Bersama' : 'Hitung Sendiri';
    const stCls = isDraft ? 'is-live' : 'is-done';
    const stLabel = isShared ? 'Berjalan' : (isDraft ? (s.isLocalOnly ? 'Belum Terkirim' : 'Belum Selesai') : 'Selesai');
    const whSheet = s.sheetName || acc.sheetName || '';
    const whLbl = homeWarehouseDisplayName(whSheet, s.warehouseName || acc.name);
    const showSheetSub = whSheet && whSheet !== '-' && whSheet !== whLbl;
    const whBadge = whLbl && typeof whOriginBadgeHtml === 'function' ? whOriginBadgeHtml(whLbl, whSheet, { compact: true }) : '';
    const whTitleHtml = whBadge
      ? `<div class="home-recent-wh">${whBadge}${showSheetSub ? `<span class="hist-wh-sheet">${escapeHtml(whSheet)}</span>` : ''}</div>`
      : `<div class="home-recent-wh"><span class="home-recent-wh-fallback">${whIconSvg}${escapeHtml(whLbl || modeTx)}</span></div>`;
    const teamHtml = homeFormatRecentTeamHtml(s);
    const recountVal = Number(st.needRecount) || 0;
    const metricsHtml = isAdmin
      ? `<div class="home-recent-metrics tnum">
          <div class="home-recent-metric">
            <span class="home-recent-metric-lbl">Terisi</span>
            <span class="home-recent-metric-val"><b>${homeFmtNum(done)}</b><span class="home-recent-metric-dim">/${homeFmtNum(total)}</span></span>
          </div>
          <div class="home-recent-metric">
            <span class="home-recent-metric-lbl">Akurasi</span>
            <span class="home-recent-metric-val${!isBlindMasked && Number(st.ira) < 90 && done > 0 ? ' is-warn' : ''}">${isBlindMasked ? 'Blind' : `${st.ira}%`}</span>
          </div>
          <div class="home-recent-metric">
            <span class="home-recent-metric-lbl">Perlu Cek</span>
            <span class="home-recent-metric-val${!isBlindMasked && recountVal > 0 ? ' is-warn' : ''}">${isBlindMasked ? '–' : homeFmtNum(recountVal)}</span>
          </div>
        </div>`
      : `<div class="home-recent-op-line tnum">Terisi <b>${homeFmtNum(done)}</b> dari <b>${homeFmtNum(total)}</b> barang</div>`;
    return `
      <button type="button" class="home-recent-card ${stCls}" data-act="home-open-recent" data-sid="${escapeHtml(s.sessionId)}" data-st="${escapeHtml(s.status || 'final')}" data-sheet="${escapeHtml(whSheet)}">
        <div class="home-recent-head">
          <div class="home-recent-id">
            ${whTitleHtml}
            <div class="home-recent-sub tnum">${escapeHtml(modeTx)} · ${escapeHtml(whenTx)}</div>
          </div>
          <div class="home-recent-st ${stCls}">
            <span class="home-recent-st-ic" aria-hidden="true">${isDraft ? SVG.warn : SVG.check}</span>
            <span>${escapeHtml(stLabel)}</span>
          </div>
        </div>
        <div class="home-recent-prog" aria-hidden="true">
          <div class="home-recent-prog-fill ${pct >= 100 && !isDraft ? 'is-done' : (isDraft ? 'is-live' : 'is-done')}" style="width:${pct}%"></div>
        </div>
        ${metricsHtml}
        <div class="home-recent-team">${teamHtml}</div>
      </button>`;
  }).join('');
  box.innerHTML = `<div class="home-recent-cards">${rowsHtml}</div>`;
}

let _heroRingAnimSeq = 0;
function updateHomeHeroRing(pct, tone, label) {
  const ringEl = document.getElementById('home-hero-ring');
  const fgEl = document.getElementById('home-hero-ring-fg');
  const valEl = document.getElementById('home-hero-ring-val');
  if (!ringEl || !fgEl || !valEl) return;
  const seq = ++_heroRingAnimSeq;
  if (pct === null || pct === undefined || isNaN(Number(pct))) {
    ringEl.classList.add('is-hidden');
    ringEl.classList.remove('is-revealing');
    return;
  }
  const p = Math.max(0, Math.min(100, Number(pct)));
  const circ = 150.8;
  const targetOffset = (circ * (1 - p / 100)).toFixed(1);
  const wasHidden = ringEl.classList.contains('is-hidden');
  const rounded = Math.round(p * 10) / 10;
  const nextValHtml = `<span>${rounded}%</span><small>${escapeHtml(label || 'IRA')}</small>`;
  const valChanged = valEl.innerHTML !== nextValHtml;

  ringEl.classList.remove('is-hidden');
  fgEl.setAttribute('class', 'home-hero-ring-fg' + (tone ? ' ' + tone : ''));
  valEl.innerHTML = nextValHtml;

  if (wasHidden && !prefersReducedMotion()) {
    ringEl.classList.remove('is-revealing');
    void ringEl.offsetWidth;
    ringEl.classList.add('is-revealing');
    fgEl.style.strokeDashoffset = String(circ);
    requestAnimationFrame(() => {
      if (seq !== _heroRingAnimSeq) return;
      requestAnimationFrame(() => {
        if (seq !== _heroRingAnimSeq || ringEl.classList.contains('is-hidden')) return;
        fgEl.style.strokeDashoffset = targetOffset;
      });
    });
  } else {
    fgEl.style.strokeDashoffset = targetOffset;
  }
  if (valChanged) triggerPop(valEl);
}

function updateHomeHeroMetricFromSessions(sessions) {
  const metricEl = document.getElementById('home-hero-metric');
  const subEl = document.getElementById('home-hero-sub');
  if (!metricEl || !subEl) return;
  const isAdmin = appState.auth.role === 'admin';
  const acc = appState.currentAccount;
  if (!acc) {
    const syncing = isWarehouseBootSyncing();
    metricEl.textContent = syncing ? 'Menyiapkan Gudang...' : 'Belum Pilih Gudang';
    subEl.textContent = syncing
      ? 'Mengambil daftar gudang dari spreadsheet...'
      : 'Pilih gudang dulu untuk mulai menghitung stok';
    updateHomeHeroRing(null);
    return;
  }
  if (appState.sessionId && !isFinalSid(appState.sessionId) && Array.isArray(appState.rows) && appState.rows.length) {
    const filled = appState.rows.filter(r => hasStokValue(r.stokFisik)).length;
    const total = appState.rows.length;
    const p = total > 0 ? Math.round((filled / total) * 100) : 0;
    metricEl.textContent = `${filled} / ${total} Barang`;
    subEl.textContent = isAdmin
      ? 'Hitungan di HP ini sedang berjalan · ketuk Lanjutkan Hitung di bawah'
      : 'Sesi aktif di HP ini · siap dilanjutkan';
    updateHomeHeroRing(p, p >= 100 ? 'ok' : '', 'PROGRES');
    return;
  }
  const latest = (sessions && sessions[0]) || null;
  if (latest && latest.stats) {
    const st = latest.stats;
    const done = st.counted !== undefined ? st.counted : ((st.match || 0) + (st.over || 0) + (st.short || 0));
    const diff = (st.over || 0) + (st.short || 0);
    const ts = resolveSessionTs(latest);
    const dk = dashDateKey(ts);
    const whenTx = dk ? dashDateGroupLabel(dk) : fmtTs(ts);
    if (!isAdmin) {
      const activeTx = (latest.status === 'draft' || latest.status === 'shared') ? ' · Berjalan' : '';
      metricEl.textContent = 'Siap Hitung Stok';
      subEl.textContent = `Terakhir: ${done}/${st.total} barang · ${whenTx}${activeTx}`;
      updateHomeHeroRing(null);
      return;
    }
    if (st.blindMasked) {
      const p = st.total > 0 ? Math.round((done / st.total) * 100) : 0;
      metricEl.textContent = `${done} / ${st.total} Barang`;
      subEl.textContent = `Blind Count aktif · ${whenTx} (Sedang berjalan)`;
      updateHomeHeroRing(p, p >= 100 ? 'ok' : '', 'PROGRES');
      return;
    }
    const ira = Number(st.ira) || 0;
    const tone = ira >= 98 ? 'ok' : (ira >= 90 ? 'warn' : 'bad');
    metricEl.textContent = `${st.ira}% Sesuai`;
    subEl.textContent = `${st.match || 0} sesuai${diff ? ` · ${diff} selisih` : ''} · ${done}/${st.total} barang · ${whenTx}${latest.status === 'draft' || latest.status === 'shared' ? ' (Sedang berjalan)' : ''}`;
    updateHomeHeroRing(ira, tone, 'IRA');
    return;
  }
  metricEl.textContent = 'Siap Hitung Stok';
  subEl.textContent = isAdmin
    ? 'Gunakan menu Hitung di navigasi untuk memulai STO'
    : 'Ketuk Mulai STO di bawah untuk menghitung';
  updateHomeHeroRing(null);
}

async function homeLoadRecentActivity(force) {
  const seq = ++_homeRecentSeq;
  const acc = appState.currentAccount;
  if (!acc) {
    updateHomeHeroMetricFromSessions([]);
    renderHomeRecentList([], isWarehouseBootSyncing() ? { loading: true } : undefined);
    return;
  }
  const sheetName = acc.sheetName;
  const localSessions = [];
  try {
    if (typeof StoLocalDB !== 'undefined' && StoLocalDB && typeof StoLocalDB.getAll === 'function') {
      const all = await StoLocalDB.getAll();
      const myLow = (appState.auth.username || appState.config.username || '').toLowerCase();
      (all || []).forEach(rec => {
        if (!rec || rec.isSharedSnapshot || !rec.payload || rec.payload.sheetName !== sheetName || !rec.payload.dataJson) return;
        const recUser = String(rec.user || rec.payload.operator || '').toLowerCase();
        if (myLow && recUser && recUser !== myLow) return;
        try {
          const rows = unpackSessionRowsClient(rec.payload.dataJson);
          if (!Array.isArray(rows)) return;
          const tol = getTol(appState.config.tolerancePercent);
          const sm = sessionSummary(rows, tol);
          const total = rows.length;
          const counted = sm.counted || 0;
          const accurate = (sm.match || 0) + (sm.minor || 0);
          const ira = counted > 0 ? Math.round((accurate / counted) * 1000) / 10 : 100;
          localSessions.push({
            sessionId: rec.sessionId,
            sheetName,
            status: rec.payload.status || (isFinalSid(rec.sessionId) ? 'final' : 'draft'),
            operator: rec.payload.operator || appState.auth.username || appState.config.username || '-',
            updatedAt: new Date(rec.updatedAt || Date.now()).toISOString(),
            isLocalOnly: !rec.synced,
            stats: { match: sm.match || 0, over: sm.over || 0, short: sm.short || 0, total, ira, needRecount: sm.recount || 0 }
          });
        } catch (e) {
          reportLocalError('home_recent_unpack', e);
        }
      });
    }
  } catch (e) {
    reportLocalError('home_recent_local', e);
  }
  if (seq !== _homeRecentSeq) return;

  const hasFreshCache = !force && _homeRecentCache.sheetName === sheetName && (Date.now() - _homeRecentCache.ts < 20000);
  if (hasFreshCache) {
    const merged = homeMergeRecent(localSessions, _homeRecentCache.sessions);
    updateHomeHeroMetricFromSessions(merged);
    renderHomeRecentList(merged);
    return;
  }

  if (localSessions.length) {
    const localSorted = localSessions.slice().sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
    updateHomeHeroMetricFromSessions(localSorted);
    renderHomeRecentList(localSorted);
  } else if (appState.config.cloudSyncUrl && navigator.onLine !== false && appState.auth.token) {
    renderHomeRecentList([], { loading: true });
  } else {
    updateHomeHeroMetricFromSessions([]);
    renderHomeRecentList([]);
  }

  if (!appState.config.cloudSyncUrl || navigator.onLine === false || !appState.auth.token) return;
  try {
    const res = await callApi('listGroupSessions', { groupId: sheetName, tolerancePercent: appState.config.tolerancePercent, summaryOnly: true }, { timeout: 15000 });
    if (seq !== _homeRecentSeq) return;
    if (res && res.ok) {
      const cloud = (Array.isArray(res.sessions) ? res.sessions : []).map(s => ({
        ...s,
        sheetName: s.sheetName || sheetName,
        updatedAt: resolveSessionTs(s)
      }));
      _homeRecentCache = { sheetName, ts: Date.now(), sessions: cloud };
      const merged = homeMergeRecent(localSessions, cloud);
      updateHomeHeroMetricFromSessions(merged);
      renderHomeRecentList(merged);
    } else if (!localSessions.length) {
      renderHomeRecentList([], { error: true });
    }
  } catch (e) {
    reportLocalError('home_recent_cloud', e);
    if (seq !== _homeRecentSeq) return;
    if (!localSessions.length) renderHomeRecentList([], { error: true });
  }
}

function homeMergeRecent(localList, cloudList) {
  const map = new Map();
  (cloudList || []).forEach(s => {
    if (s && s.sessionId && s.status !== 'aborted') {
      map.set(s.sessionId, { ...s, updatedAt: resolveSessionTs(s) });
    }
  });
  (localList || []).forEach(loc => {
    if (!loc || !loc.sessionId) return;
    const prev = map.get(loc.sessionId);
    if (!prev || loc.isLocalOnly) {
      map.set(loc.sessionId, loc);
    } else if (!prev.updatedAt && loc.updatedAt) {
      map.set(loc.sessionId, { ...prev, updatedAt: loc.updatedAt });
    }
  });
  return [...map.values()].sort((a, b) => ((parseSafeDate(b.updatedAt)?.getTime() || 0) - (parseSafeDate(a.updatedAt)?.getTime() || 0)));
}

function syncRoleBodyClass() {
  const isAdmin = appState.auth.role === 'admin';
  document.body.classList.toggle('is-admin', isAdmin);
  document.body.classList.toggle('is-operator', !isAdmin);
  const rawUser = appState.auth.username || appState.config.username || 'Operator';
  const roleTx = isAdmin ? 'Admin' : 'Operator';
  const railAv = document.getElementById('rail-user-avatar');
  const railNm = document.getElementById('rail-user-name');
  const railRl = document.getElementById('rail-user-role');
  const railBtn = document.getElementById('rail-user-btn');
  if (railAv) railAv.textContent = homeInitials(rawUser);
  if (railNm) railNm.textContent = rawUser;
  if (railRl) railRl.textContent = roleTx;
  if (railBtn) {
    const tip = `${rawUser} (${roleTx}) · Akun & Pengaturan`;
    railBtn.title = tip;
    railBtn.setAttribute('aria-label', tip);
  }
}

function refreshHomeSummary(opts) {
  syncRoleBodyClass();
  const nameEl = document.getElementById('home-acc-name');
  const badgeEl = document.getElementById('home-acc-badge');
  const syncEl = document.getElementById('home-sync-status');
  const metaLeftEl = document.getElementById('home-wh-meta-left');
  const accChipEl = document.getElementById('home-accounts-chip');
  const cloudChipEl = document.getElementById('home-cloud-chip');
  const aboutChip = document.getElementById('about-sync-chip');
  const bannerIc = document.getElementById('home-cloud-banner-ic');
  const avatarEl = document.getElementById('home-avatar');
  const companyEl = document.getElementById('home-company-name');
  const greetTimeEl = document.getElementById('home-greet-time');
  const greetEl = document.getElementById('home-greet');
  const opAccSub = document.getElementById('home-op-account-sub');

  const rawUser = appState.auth.username || appState.config.username || 'Operator';
  const roleTx = appState.auth.role === 'admin' ? 'Admin' : 'Operator';
  const companyTx = String(appState.config.company || '').trim() || DEFAULT_COMPANY;
  if (avatarEl) avatarEl.textContent = homeInitials(rawUser);
  if (companyEl) companyEl.textContent = companyTx;
  if (greetEl) greetEl.textContent = rawUser;
  if (greetTimeEl) greetTimeEl.textContent = `${homeTimeGreeting()} · ${roleTx}`;
  if (opAccSub) opAccSub.textContent = `Masuk sebagai ${rawUser} (${roleTx})`;

  const acc = appState.currentAccount;
  const accCount = (appState.accounts || []).length;

  const syncingWh = isWarehouseBootSyncing();
  if (nameEl) nameEl.textContent = acc ? (acc.name || acc.sheetName || 'Gudang Terpilih') : (syncingWh ? 'Memuat gudang...' : 'Belum dipilih');
  if (badgeEl) {
    const sp = badgeEl.querySelector('span');
    if (sp) sp.textContent = acc ? 'Ganti Gudang' : 'Pilih Gudang';
  }
  if (metaLeftEl) {
    metaLeftEl.innerHTML = accCount
      ? `<strong>${accCount}</strong> gudang tersedia`
      : (syncingWh ? 'Memuat dari spreadsheet...' : 'Belum ada gudang');
  }

  if (bannerIc) {
    bannerIc.classList.toggle('ok', _cloudState === 'ok');
    bannerIc.classList.toggle('warn', _cloudState !== 'ok');
  }
  if (accChipEl) accChipEl.textContent = `${accCount} gudang`;

  if (appState.config.cloudSyncUrl) {
    const ok = _cloudState === 'ok', fail = _cloudState === 'fail';
    const lbl = ok ? 'Sinkron aktif' : (fail ? 'Offline · Simpan di HP' : 'Sinkron siap');
    if (syncEl) syncEl.textContent = lbl;
    const chip = ok ? 'Aktif' : (fail ? 'Offline' : 'Siap');
    const cls = ok ? 'list-row-chip on' : 'list-row-chip off';
    if (aboutChip) { aboutChip.textContent = chip; aboutChip.className = cls; }
    if (cloudChipEl) { cloudChipEl.textContent = chip; cloudChipEl.className = cls; }
  } else {
    if (syncEl) syncEl.textContent = 'Sinkron belum diatur';
    if (aboutChip) { aboutChip.textContent = 'Belum diatur'; aboutChip.className = 'list-row-chip off'; }
    if (cloudChipEl) { cloudChipEl.textContent = 'Belum diatur'; cloudChipEl.className = 'list-row-chip off'; }
  }

  const bannerTitle = document.getElementById('home-cloud-banner-title');
  const bannerSub = document.getElementById('home-cloud-banner-sub');
  if (bannerTitle && bannerSub) {
    if (appState.config.cloudSyncUrl) {
      bannerTitle.textContent = _cloudState === 'ok' ? 'Pengaturan & Sinkronisasi' : (_cloudState === 'fail' ? 'Server Tidak Terjangkau' : 'Pengaturan & Sinkronisasi');
      bannerSub.textContent = _cloudState === 'ok' ? 'Terhubung ke Google Sheets · ketuk untuk atur' : (_cloudState === 'fail' ? 'Data disimpan di HP & dikirim otomatis saat online' : 'Atur batas selisih, akun operator, & koneksi');
    } else {
      bannerTitle.textContent = 'Pengaturan Koneksi';
      bannerSub.textContent = 'Wajib diatur sebelum upload data barang';
    }
  }

  if (!opts || !opts.statusOnly) {
    renderHomeMutasiSlot(false);
    renderHomeResumeSlot();
    homeLoadLiveSessions(false);
    homeLoadRecentActivity(false);
  }
}

let _homeMutSeq = 0;
let _homeMutCache = { sheetName: '', ts: 0, summary: null };

async function renderHomeMutasiSlot(force) {
  const slot = document.getElementById('home-mutasi-slot');
  if (!slot) return;
  if (!appState.auth || appState.auth.role !== 'admin') {
    slot.innerHTML = '';
    return;
  }
  const acc = appState.currentAccount;
  if (!acc || !acc.sheetName) {
    slot.innerHTML = isWarehouseBootSyncing() ? renderSkeletonCards(1, 'compact') : '';
    return;
  }
  const sheetName = acc.sheetName;
  const seq = ++_homeMutSeq;
  let painted = false;

  const paint = (muts, period, pendingCount) => {
    if (seq !== _homeMutSeq) return;
    if (typeof buildProjectedLedgerMap !== 'function') {
      slot.innerHTML = '';
      return;
    }
    painted = true;
    const proj = buildProjectedLedgerMap([], muts || [], {
      sheetName,
      periodId: period && period.periodId ? period.periodId : ''
    });
    const t = proj.dailyTotals;
    const periodTx = period && period.periodId ? period.periodId : 'Periode Aktif';
    const isAdmin = appState.auth && appState.auth.role === 'admin';
    slot.innerHTML = `
      <div class="home-mut-card">
        <div style="min-width:0;flex:1">
          <div style="font-size:12.5px;font-weight:800;color:var(--tx);margin-bottom:4px">
            Buku Mutasi · <span class="tnum" style="color:var(--blue)">${escapeHtml(periodTx)}</span>
            ${pendingCount > 0 ? `<span class="mut-chip-pend" style="margin-left:6px">${pendingCount} belum sinkron</span>` : ''}
          </div>
          <div class="home-mut-meta tnum">
            <span class="is-in">+${fmtNumId(t.inQty)} Masuk</span> · <span class="is-out">-${fmtNumId(t.outQty)} Keluar</span> · <span>${fmtNumId(t.moveQty)} Pindah</span> · <span class="is-adj">-${fmtNumId(t.rejectQty)} Rusak</span>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-page="page-mutasi">Catat</button>
          ${isAdmin ? `<button type="button" class="btn btn-ghost btn-sm" style="width:auto" data-act="mut-close-period">Tutup Periode</button>` : ''}
        </div>
      </div>`;
  };

  if (typeof StoLedgerDB !== 'undefined') {
    try {
      const [cached, pending, perCached] = await Promise.all([
        StoLedgerDB.getCache(sheetName),
        StoLedgerDB.getPendingQueue(sheetName),
        StoLedgerDB.getPeriods(sheetName)
      ]);
      const localMuts = _mergeLocalMutations(cached ? cached.mutations : [], pending);
      const localPer = (perCached && perCached.activePeriod) || (cached && cached.periodId ? { periodId: cached.periodId } : null);
      if (localMuts.length || localPer || pending.length) {
        paint(localMuts, localPer, pending.length);
      }
    } catch (e) {
      reportLocalError('home_mut_cache', e);
    }
  }

  const fresh = !force && _homeMutCache.sheetName === sheetName && (Date.now() - _homeMutCache.ts < 30000);
  if (fresh || !appState.config.cloudSyncUrl || navigator.onLine === false || !appState.auth.token) {
    if (!painted) paint([], null, 0);
    return;
  }
  if (!painted) slot.innerHTML = renderSkeletonCards(1, 'compact');
  try {
    const res = await fetchWarehouseMutations(sheetName, { activeOnly: true, skipFlush: false });
    if (seq !== _homeMutSeq) return;
    if (res && res.ok) {
      _homeMutCache = { sheetName, ts: Date.now(), summary: res };
      paint(res.mutations || [], res.activePeriod || null, res.pendingCount || 0);
    } else if (!painted) {
      paint([], null, 0);
    }
  } catch (e) {
    reportLocalError('home_mut_cloud', e);
    if (!painted) paint([], null, 0);
  }
}

// ====== KELOLA GUDANG (ACCOUNTS) ======
function persistAccounts() {
  lsSet('sto_accounts', JSON.stringify(appState.accounts));
}

function persistCurrentAccount() {
  lsSet('sto_current_account', JSON.stringify(appState.currentAccount));
}

function openNewAccountModal() {
  if (appState.auth.role !== 'admin') {
    showToast('Menambah gudang baru hanya tersedia untuk Admin', 'error');
    return;
  }
  document.getElementById('new-acc-name').value = '';
  document.getElementById('new-acc-sheet').value = '';
  document.getElementById('new-acc-status').innerHTML = '';
  document.getElementById('modal-new-account').classList.add('open');
  resetModalScroll('modal-new-account');
  focusModalOnOpen('modal-new-account', '#new-acc-name');
}

function closeNewAccountModal() {
  document.getElementById('modal-new-account').classList.remove('open');
  restoreModalFocus('modal-new-account');
}

function slugifySheetName(name) {
  return String(name || '').trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function saveNewAccount() {
  const name = document.getElementById('new-acc-name').value.trim();
  let sheetName = document.getElementById('new-acc-sheet').value.trim();

  if (!name) {
    showError('new-acc-status', 'Nama gudang wajib diisi');
    return;
  }
  if (!sheetName) sheetName = slugifySheetName(name);
  sheetName = slugifySheetName(sheetName);
  if (!sheetName) {
    showError('new-acc-status', 'Nama sheet tidak valid');
    return;
  }
  const dup = appState.accounts.some(a => a.sheetName.toLowerCase() === sheetName.toLowerCase());
  if (dup) {
    showError('new-acc-status', 'Nama sheet sudah dipakai gudang lain');
    return;
  }

  const account = {
    id: 'acc_' + Date.now(),
    name: name,
    sheetName: sheetName,
    createdAt: new Date().toISOString(),
    cloudSynced: false
  };

  const finishSaveLocal = () => {
    appState.accounts.push(account);
    persistAccounts();
    if (!appState.currentAccount) {
      appState.currentAccount = account;
      persistCurrentAccount();
    }
    closeNewAccountModal();
    renderAccountsList();
    refreshHomeSummary();
    updateAccountBars();
  };

  if (!appState.config.cloudSyncUrl) {
    finishSaveLocal();
    showToast('Gudang "' + name + '" disimpan lokal (Cloud Sync URL belum diatur)', 'error');
    return;
  }

  const btn = document.querySelector('#modal-new-account .btn-primary');
  if (btn) { btn.disabled = true; btn.innerHTML = `${SVG.loader}<span>Membuat sheet di spreadsheet...</span>`; }

  callApi('createAccount', { sheetName })
    .then(data => {
      if (data.authExpired) {
        finishSaveLocal();
        return;
      }
      if (data.ok) {
        account.cloudSynced = true;
        finishSaveLocal();
        if (typeof playTxSound === 'function') playTxSound('info', 'add-account');
        showToast('Gudang "' + name + '" & sheet berhasil dibuat di spreadsheet', 'success');
      } else {
        finishSaveLocal();
        showToast('Gudang tersimpan lokal, tapi gagal dibuat di spreadsheet: ' + (data.error || 'Error server'), 'error');
      }
    })
    .finally(() => {
      if (btn) { btn.disabled = false; btn.innerHTML = `${SVG.check}<span>Simpan Gudang</span>`; }
    });
}

async function selectAccount(id) {
  const acc = appState.accounts.find(a => a.id === id);
  if (!acc) return;
  if (appState.currentAccount && appState.currentAccount.id === id) { showToast('Gudang ini sudah aktif', 'info'); return; }
  if (appState.sessionId && (appState.rows || []).length && !isFinalSid(appState.sessionId)) {
    if (appState.shared && SH) {
      if (SH.queue.size && navigator.onLine && appState.auth.token) { SH.pushing = false; await shFlush(); }
      const left = SH ? SH.queue.size : 0;
      const okS = await confirmDialog({
        title: 'Pindah gudang?',
        html: left
          ? `<div style="color:var(--warn);font-weight:700;margin-bottom:6px">${left} hitungan belum terkirim (offline/sibuk).</div>Hitungan itu tersimpan di HP ini dan terkirim saat Anda <b>Gabung</b> lagi ke sesi ini dengan sinyal. Tetap pindah?`
          : 'Hitungan Anda sudah tersimpan di server. Sesi bersama tetap berjalan untuk operator lain. Untuk kembali, buka Sampling STO gudang ini lalu tekan <b>Gabung</b>.',
        okText: 'Pindah Gudang',
        cancelText: 'Tetap di Sini'
      });
      if (okS !== 'ok') return;
    } else {
      const ok = await confirmDialog({
        title: 'Pindah gudang?',
        html: 'Sesi STO gudang aktif masih berjalan. Pindah gudang menutup layar sesi itu. Data tetap tersimpan sebagai draft dan bisa dilanjutkan dari banner "Lanjutkan".',
        okText: 'Pindah Gudang',
        cancelText: 'Tetap di Sini'
      });
      if (ok !== 'ok') return;
      flushAutosaveNow();
    }
  }
  appState.currentAccount = acc;
  persistCurrentAccount();
  resetSamplingState();
  renderAccountsList();
  refreshHomeSummary();
  updateAccountBars();
  showToast('Gudang aktif: ' + acc.name, 'success');
}

async function deleteAccount(id, evt) {
  if (evt) evt.stopPropagation();
  const acc = appState.accounts.find(a => a.id === id);
  if (!acc) return;
  const okDel = await confirmDialog({
    title: 'Hapus dari daftar perangkat ini?',
    html: `Gudang "${escapeHtml(acc.name)}" akan dihapus dari daftar di perangkat ini saja. Data master &amp; riwayat di Google Sheets tidak ikut terhapus (bisa diambil ulang kapan saja lewat Ambil Daftar dari Spreadsheet).`,
    okText: 'Hapus dari Daftar',
    cancelText: 'Batal'
  });
  if (okDel !== 'ok') return;

  appState.accounts = appState.accounts.filter(a => a.id !== id);
  persistAccounts();
  if (appState.currentAccount && appState.currentAccount.id === id) {
    appState.currentAccount = null;
    persistCurrentAccount();
    if (appState.sessionId || (appState.rows && appState.rows.length)) resetSamplingState();
  }
  renderAccountsList();
  refreshHomeSummary();
  updateAccountBars();
  if (typeof playTxSound === 'function') playTxSound('info', 'del-account');
  showToast('Gudang dihapus dari daftar perangkat ini', 'success');
}

function renderAccountsList() {
  const el = document.getElementById('accounts-list');
  if (!el) return;
  syncRoleBodyClass();
  const isAdmin = appState.auth.role === 'admin';
  const newAccBtn = document.getElementById('btn-new-account');
  const goUpBtn = document.getElementById('btn-go-upload');
  const admNote = document.getElementById('accounts-admin-note');
  if (newAccBtn) newAccBtn.disabled = !isAdmin;
  if (goUpBtn) goUpBtn.disabled = !isAdmin;
  if (admNote) admNote.innerHTML = '';

  if (!appState.accounts.length) {
    if (isWarehouseBootSyncing()) {
      el.innerHTML = renderSkeletonCards(3, 'list');
      return;
    }
    el.innerHTML = renderEmptyState({
      title: 'Belum ada gudang',
      desc: 'Ambil daftar gudang dari spreadsheet atau tambahkan gudang baru sebelum mulai menghitung stok.',
      btnText: 'Ambil dari Spreadsheet',
      btnAct: 'pull-accounts'
    });
    return;
  }

  el.innerHTML = appState.accounts.map(acc => {
    const isSelected = appState.currentAccount && appState.currentAccount.id === acc.id;
    return `
    <div class="acc-tile ${isSelected ? 'selected' : ''}" role="button" tabindex="0" data-act="select-account" data-acc-id="${escapeHtml(acc.id)}">
      <div class="acc-tile-top">
        <div class="acc-tile-icon"><svg class="ic ic-lg" viewBox="0 0 24 24"><path d="M4 21V9l8-5 8 5v12"/><path d="M4 21h16"/><path d="M9 21v-7h6v7"/></svg></div>
        <div class="acc-tile-info">
          <div class="acc-tile-name">${escapeHtml(acc.name)}</div>
          <div class="acc-tile-sheet">${escapeHtml(acc.sheetName)}</div>
        </div>
        ${isAdmin ? `<button type="button" class="btn-icon danger" data-act="delete-account" data-acc-id="${escapeHtml(acc.id)}" title="Hapus gudang dari daftar perangkat ini" aria-label="Hapus gudang ${escapeHtml(acc.name)} dari daftar perangkat ini">
          <svg class="ic" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>
        </button>` : ''}
      </div>
      <div class="acc-tile-status">
        <span class="acc-tile-state${isSelected ? ' is-active' : ''}">${isSelected ? 'Gudang aktif' : 'Ketuk untuk aktifkan'}</span>
      </div>
    </div>`;
  }).join('');
}

function updateAccountBars() {
  const acc = appState.currentAccount;
  const uploadBar = document.getElementById('upload-account-bar');
  const uploadSheet = document.getElementById('upload-acc-sheet');
  const samplingBar = document.getElementById('sampling-account-bar');
  const samplingSheet = document.getElementById('sampling-acc-sheet');
  const isAdmin = appState.auth.role === 'admin';
  const uploadNote = document.getElementById('upload-admin-note');
  const uploadBtn = document.getElementById('upload-btn');
  const uploadDz = document.getElementById('upload-dropzone');
  if (uploadNote) {
    uploadNote.innerHTML = isAdmin ? '' : `<div class="settings-status" style="background:var(--warn-lt);color:var(--warn)">${SVG.warn}<span>Unggah master data ke spreadsheet hanya tersedia untuk akun Admin.</span></div>`;
  }
  if (uploadBtn && !isAdmin) uploadBtn.disabled = true;
  if (uploadDz) {
    uploadDz.classList.toggle('is-disabled', !isAdmin);
    uploadDz.setAttribute('aria-disabled', isAdmin ? 'false' : 'true');
    uploadDz.setAttribute('tabindex', isAdmin ? '0' : '-1');
  }

  if (uploadBar) uploadBar.querySelector('.acc-bar-name').textContent = acc ? acc.name : 'Pilih Gudang';
  if (uploadSheet) uploadSheet.textContent = acc ? acc.sheetName : '-';
  if (samplingBar) samplingBar.querySelector('.acc-bar-name').textContent = acc ? acc.name : 'Pilih Gudang';
  if (samplingSheet) samplingSheet.textContent = acc ? acc.sheetName : '-';
}

// ====== BACKUP MANUAL: PUSH & PULL GUDANG ======
async function pushAccountsToCloud() {
  if (appState.auth.role !== 'admin') {
    showError('backup-manual-status', 'Push gudang ke spreadsheet hanya tersedia untuk akun Admin');
    showToast('Hanya Admin yang dapat mem-push gudang ke spreadsheet', 'error');
    return;
  }
  if (!appState.config.cloudSyncUrl) {
    showError('backup-manual-status', 'Atur Cloud Sync URL terlebih dahulu');
    return;
  }
  if (!appState.accounts.length) {
    showError('backup-manual-status', 'Belum ada gudang untuk di-push');
    return;
  }

  document.getElementById('backup-manual-status').innerHTML =
    `<div class="settings-status" style="background:var(--blue-lt);color:var(--blue)">${SVG.loader}<span>Push ${appState.accounts.length} gudang ke spreadsheet...</span></div>`;

  let okCount = 0, failCount = 0;
  for (let i = 0; i < appState.accounts.length; i++) {
    const acc = appState.accounts[i];
    const data = await callApi('createAccount', { sheetName: acc.sheetName });
    if (data.authExpired) return;
    if (data.ok) { acc.cloudSynced = true; okCount++; } else { failCount++; }
  }
  persistAccounts();
  renderAccountsList();
  const msg = `Push selesai: ${okCount} berhasil` + (failCount ? `, ${failCount} gagal` : '');
  if (failCount) showError('backup-manual-status', msg);
  else showSuccess('backup-manual-status', msg);
  showToast(msg, failCount ? 'error' : 'success');
}

let _pullAccountsInFlight = null;

async function pullAccountsFromCloud(triggerBtn, opts) {
  const silent = !!(opts && opts.silent);
  const statusEl = document.getElementById('backup-manual-status');
  const accStatusEl = document.getElementById('accounts-pull-status');
  const setStatus = (html) => {
    if (silent) return;
    if (statusEl) statusEl.innerHTML = html;
    if (accStatusEl) accStatusEl.innerHTML = html;
  };
  if (!appState.config.cloudSyncUrl) {
    if (!silent) {
      if (statusEl) showError('backup-manual-status', 'Atur Cloud Sync URL terlebih dahulu');
      if (accStatusEl) showError('accounts-pull-status', 'Atur Cloud Sync URL terlebih dahulu');
      showToast('Atur Cloud Sync URL terlebih dahulu', 'error');
    }
    return { ok: false, skipped: true };
  }
  if (silent && (navigator.onLine === false || !appState.auth.token)) {
    return { ok: false, skipped: true };
  }

  const origHtml = (!silent && triggerBtn) ? triggerBtn.innerHTML : '';
  if (!silent && triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = `${SVG.loader}<span>Menarik data...</span>`;
  }
  setStatus(`<div class="settings-status" style="background:var(--blue-lt);color:var(--blue)">${SVG.loader}<span>Mengambil daftar gudang dari spreadsheet...</span></div>`);

  const hadZero = (appState.accounts || []).length === 0;
  let sharedPromise = _pullAccountsInFlight;
  if (!sharedPromise) {
    sharedPromise = (async () => {
      try {
        const data = await callApi('listAccounts', {}, { timeout: 20000 });
        if (data && data.authExpired) return { ok: false, authExpired: true };
        if (!data || !data.ok) return { ok: false, error: (data && data.error) || 'Terjadi kesalahan' };

        const remoteNames = new Set();
        let added = 0;
        let changed = false;
        (data.accounts || []).forEach(remote => {
          if (!remote || !remote.sheetName) return;
          const low = remote.sheetName.toLowerCase();
          remoteNames.add(low);
          const existing = appState.accounts.find(a => a.sheetName.toLowerCase() === low);
          if (!existing) {
            appState.accounts.push({
              id: 'acc_' + Date.now() + '_' + added,
              name: remote.sheetName,
              sheetName: remote.sheetName,
              createdAt: new Date().toISOString(),
              cloudSynced: true
            });
            added++;
            changed = true;
          } else if (!existing.cloudSynced) {
            existing.cloudSynced = true;
            changed = true;
          }
        });

        let autoSelected = false;
        if (appState.currentAccount && appState.currentAccount.sheetName) {
          const matched = appState.accounts.find(a => a.sheetName.toLowerCase() === appState.currentAccount.sheetName.toLowerCase());
          if (matched && matched !== appState.currentAccount) {
            appState.currentAccount = matched;
            persistCurrentAccount();
          }
        } else if (!appState.currentAccount && appState.accounts.length === 1) {
          appState.currentAccount = appState.accounts[0];
          persistCurrentAccount();
          autoSelected = true;
        }

        if (changed || added > 0) persistAccounts();
        return { ok: true, added, total: appState.accounts.length, autoSelected, hadZero };
      } catch (err) {
        reportLocalError('pull_accounts', err);
        return { ok: false, error: (err && err.message) || 'Gagal terhubung ke cloud', networkError: true };
      } finally {
        _pullAccountsInFlight = null;
        renderAccountsList();
        refreshHomeSummary();
        updateAccountBars();
        if (document.getElementById('page-sampling')?.classList.contains('active') && !appState.currentAccount) {
          enterSamplingPage();
        }
        if (document.getElementById('page-dashboard')?.classList.contains('active') && !_dash.warehouseKey) {
          enterDashboardPage(false);
        }
        if (document.getElementById('page-history')?.classList.contains('active')) {
          enterHistoryPage();
        }
        if (appState.auth && appState.auth.role === 'admin' && document.getElementById('page-mutasi')?.classList.contains('active') && typeof enterMutasiPage === 'function' && !_mutState.sheetName) {
          enterMutasiPage();
        }
      }
    })();
    _pullAccountsInFlight = sharedPromise;
    refreshHomeSummary();
  }

  const res = await sharedPromise;

  if (!silent && triggerBtn) {
    triggerBtn.disabled = false;
    triggerBtn.innerHTML = origHtml;
  }

  if (res.authExpired) {
    setStatus('');
    return res;
  }
  if (!res.ok) {
    if (!silent) {
      const errMsg = res.networkError ? 'Gagal terhubung ke cloud: ' + res.error : 'Gagal pull: ' + res.error;
      if (statusEl) showError('backup-manual-status', errMsg);
      if (accStatusEl) showError('accounts-pull-status', errMsg);
      showToast(errMsg, 'error');
    }
    return res;
  }

  if (silent) {
    if (res.added > 0) {
      const autoMsg = res.hadZero
        ? `${res.added} gudang dimuat otomatis dari spreadsheet`
        : `${res.added} gudang baru disinkron dari spreadsheet`;
      showToast(autoMsg, 'success');
    }
  } else {
    const msg = res.added ? `${res.added} gudang baru ditemukan & disinkron` : 'Semua gudang sudah sinkron, tidak ada yang baru';
    if (statusEl) showSuccess('backup-manual-status', msg);
    if (accStatusEl) showSuccess('accounts-pull-status', msg);
    showToast(msg, 'success');
  }
  return res;
}

function autoSyncAccountsOnOpen() {
  if (!appState.config.cloudSyncUrl || !appState.auth.token || navigator.onLine === false) {
    return Promise.resolve({ ok: false, skipped: true });
  }
  return pullAccountsFromCloud(null, { silent: true });
}

// ====== CLOUD SYNC URL & GENERAL SETTINGS ======
function saveCloudSyncUrl() {
  const url = document.getElementById('cloud-sync-url').value.trim();
  if (!url) {
    showError('cloud-sync-status', 'URL tidak boleh kosong');
    return;
  }
  if (!isValidGasUrl(url)) {
    showError('cloud-sync-status', 'URL harus HTTPS dari script.google.com/macros/...');
    return;
  }
  lsSet('sto_cloud_sync_url', url);
  appState.config.cloudSyncUrl = url;
  showSuccess('cloud-sync-status', 'Cloud Sync URL berhasil disimpan');
  showToast('Cloud Sync URL berhasil disimpan', 'success');
  refreshHomeSummary();
  if (appState.auth.token) autoSyncAccountsOnOpen();
}

function testCloudConnection() {
  const url = appState.config.cloudSyncUrl;
  if (!url) {
    showError('cloud-test-result', 'Atur Cloud Sync URL terlebih dahulu');
    return;
  }

  const resultDiv = document.getElementById('cloud-test-result');
  resultDiv.innerHTML = `<div class="settings-status" style="background:var(--blue-lt);color:var(--blue)">${SVG.loader} Testing koneksi...</div>`;

  callApi('getTemplate', {}, { timeout: 15000 }).then(data => {
    if (data.ok) showSuccess('cloud-test-result', 'Koneksi cloud berhasil! Backend v' + (data.version || '2.0'));
    else if (data.authExpired) showError('cloud-test-result', 'Sesi login habis, silakan login ulang');
    else showError('cloud-test-result', (data.offline ? 'Gagal terhubung: ' : 'Error: ') + (data.error || ''));
  });
}

async function saveGeneralSettings() {
  const isAdmin = appState.auth.role === 'admin';
  const username = document.getElementById('config-username').value;
  if (!isAdmin) {
    lsSet('sto_username', username);
    appState.config.username = username;
    showToast('Nama pengguna berhasil disimpan', 'success');
    refreshHomeSummary();
    return;
  }
  const company = (document.getElementById('config-company').value || '').trim() || DEFAULT_COMPANY;
  const tolEl = document.getElementById('config-tolerance');
  const errEl = document.getElementById('tolerance-err');
  const rawTol = String(tolEl && tolEl.value !== undefined && tolEl.value !== null ? tolEl.value : '').trim();
  const tolerance = Number(rawTol);
  if (rawTol === '' || !isFinite(tolerance) || tolerance < 0 || tolerance > 100) {
    errEl.innerHTML = `<div class="settings-status error" style="margin-top:6px">${SVG.error}<span>Toleransi harus angka antara 0 dan 100.</span></div>`;
    tolEl.focus();
    return;
  }
  errEl.innerHTML = '';
  const oldTol = appState.config.tolerancePercent;
  let changed = 0;
  if (tolerance !== oldTol && appState.rows && appState.rows.length) {
    appState.rows.forEach(r => {
      if (!hasStokValue(r.stokFisik)) return;
      appState.config.tolerancePercent = oldTol;
      const a = classifyRow(r).needRecount;
      appState.config.tolerancePercent = tolerance;
      const b = classifyRow(r).needRecount;
      if (a !== b) changed++;
    });
  }
  const blind = !!document.getElementById('config-blind').checked;
  const enforceTag = !!document.getElementById('config-enforce-tag')?.checked;
  lsSet('sto_company', company);
  lsSet('sto_username', username);
  lsSet('sto_tolerance_percent', String(tolerance));
  lsSet('sto_blind_count', blind ? '1' : '0');
  lsSet('sto_enforce_require_tag', enforceTag ? '1' : '0');
  appState.config.company = company;
  appState.config.username = username;
  appState.config.tolerancePercent = tolerance;
  appState.config.blindCount = blind;
  appState.config.enforceRequireTag = enforceTag;
  refreshHomeSummary();
  if (appState.rows && appState.rows.length) { renderSamplingList(); if (appState.sessionId) scheduleAutosave(); }

  let syncedServer = false;
  if (appState.config.cloudSyncUrl && navigator.onLine !== false && appState.auth.token) {
    try {
      const res = await callApi('adminSaveConfig', {
        tolerancePercent: tolerance,
        blindCount: blind,
        enforceRequireTag: enforceTag,
        company: company
      }, { timeout: 15000 });
      if (res && res.ok) syncedServer = true;
    } catch (e) {
      reportLocalError('admin_save_config', e);
    }
  }

  if (changed > 0) {
    showToast(`Toleransi diubah ke ${tolerance}%${syncedServer ? ' (sinkron server)' : ''}: ${changed} item berubah status "perlu hitung ulang"`, 'info');
  } else if (syncedServer) {
    showToast('Pengaturan disimpan & disinkronkan ke server', 'success');
  } else {
    showToast('Pengaturan tersimpan di HP ini', 'success');
  }
  if (typeof playTxSound === 'function') playTxSound('info', 'save-settings');
}

// ====== ADMIN: KELOLA OPERATOR & AUDIT LOG ======
function loadAdminUsers() {
  const listEl = document.getElementById('admin-users-list');
  listEl.innerHTML = renderSkeletonCards(3, 'list');
  const pUsers = callApi('adminListUsers', {}, { timeout: 20000 }).then(res => {
    if (res.authExpired) return;
    if (!res.ok) {
      listEl.innerHTML = `<div class="error-box"><h4>${SVG.warn} Gagal memuat daftar operator</h4>
        <div style="font-size:12.5px;margin-bottom:10px">${escapeHtml(res.error || 'Terjadi kesalahan.')}</div>
        <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="reload-admin-users">Coba Lagi</button></div>`;
      showToast(res.error || 'Gagal memuat', 'error');
      return;
    }
    renderAdminUsers(res.users || []);
  });
  const pAudit = loadAdminAuditLog();
  return Promise.all([pUsers, pAudit]);
}

async function loadAdminAuditLog() {
  const el = document.getElementById('admin-audit-list');
  if (!el) return;
  el.innerHTML = renderSkeletonCards(2, 'list');
  const res = await callApi('adminGetAuditLog', { limit: 60 }, { timeout: 20000 });
  if (res.authExpired) return;
  if (!res.ok) {
    el.innerHTML = `<div class="error-box"><h4>${SVG.warn} Gagal memuat audit log</h4>
      <div style="font-size:12.5px;margin-bottom:8px">${escapeHtml(res.error || 'Terjadi kesalahan.')}</div></div>`;
    return;
  }
  const logs = res.logs || [];
  if (!logs.length) {
    el.innerHTML = renderEmptyState({ title: 'Belum ada aktivitas tercatat', desc: 'Aksi upload master, ubah pengaturan, kelola user, dan selesai STO tercatat otomatis di sini.' });
    return;
  }
  el.innerHTML = `<div class="list-card admin-audit-card">` + logs.map(lg => `
    <div class="list-row admin-audit-row">
      <div class="list-row-ic">${SVG.info}</div>
      <div class="list-row-tx">
        <div class="t">${escapeHtml(lg.action)} · <span class="admin-audit-target">${escapeHtml(lg.target || '-')}</span></div>
        <div class="s tnum">${escapeHtml(fmtTs(lg.timestamp))} · Oleh <b>${escapeHtml(lg.actor || '-')}</b> (${escapeHtml(lg.role || '-')})${lg.summary ? ' · ' + escapeHtml(lg.summary) : ''}</div>
      </div>
    </div>`).join('') + `</div>`;
}

function adminUserInitials(username) {
  const parts = String(username || '').trim().split(/[._\-\s]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

function renderAdminUsers(users) {
  const listEl = document.getElementById('admin-users-list');
  if (!listEl) return;
  const rows = Array.isArray(users) ? users.slice() : [];
  if (!rows.length) {
    listEl.innerHTML = renderEmptyState({
      title: 'Belum ada operator',
      desc: 'Buat akun operator baru di formulir di atas.'
    });
    return;
  }

  const currentUser = String((typeof appState !== 'undefined' && appState.auth && appState.auth.username) || '').trim().toLowerCase();
  rows.sort((a, b) => {
    const actDiff = (a.active ? 0 : 1) - (b.active ? 0 : 1);
    if (actDiff !== 0) return actDiff;
    const roleDiff = (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1);
    if (roleDiff !== 0) return roleDiff;
    return String(a.username || '').localeCompare(String(b.username || ''), 'id', { sensitivity: 'base' });
  });

  const activeRows = rows.filter(u => u.active);
  const inactiveRows = rows.filter(u => !u.active);
  const adminCount = rows.filter(u => u.role === 'admin').length;

  const summaryParts = [`${rows.length} akun`, `${activeRows.length} aktif`];
  if (inactiveRows.length > 0) summaryParts.push(`${inactiveRows.length} nonaktif`);
  if (adminCount > 0) summaryParts.push(`${adminCount} admin`);

  const renderRow = u => {
    const username = String(u.username || '').trim();
    const isAdmin = u.role === 'admin';
    const isInactive = !u.active;
    const isMe = currentUser && username.toLowerCase() === currentUser;
    const escUser = escapeHtml(username);
    const initials = escapeHtml(adminUserInitials(username));
    return `
      <div class="admin-user-row${isAdmin ? ' is-admin' : ''}${isInactive ? ' is-inactive' : ''}${isMe ? ' is-me' : ''}">
        <div class="admin-user-top">
          <div class="admin-user-avatar" aria-hidden="true">${initials}</div>
          <div class="admin-user-info">
            <div class="admin-user-name-line">
              <span class="admin-user-name">${escUser}</span>${isMe ? '<span class="admin-user-self"> · Anda</span>' : ''}
            </div>
            <div class="admin-user-meta">
              <span class="admin-user-role${isAdmin ? ' is-admin' : ''}">${isAdmin ? 'Admin' : 'Operator'}</span>
              <span class="admin-user-sep" aria-hidden="true">·</span>
              <span class="admin-user-status${isInactive ? ' is-inactive' : ' is-active'}">${isInactive ? 'Nonaktif' : 'Aktif'}</span>
            </div>
          </div>
        </div>
        <div class="admin-user-actions">
          <button type="button" class="btn btn-secondary btn-sm admin-user-btn" data-act="open-reset-pw" data-user="${escUser}">Reset PW</button>
          <button type="button" class="btn btn-secondary btn-sm admin-user-btn ${isInactive ? 'is-enable' : 'is-disable'}" data-act="toggle-admin-user" data-user="${escUser}" data-next-active="${isInactive ? '1' : '0'}">${isInactive ? 'Aktifkan' : 'Nonaktifkan'}</button>
        </div>
      </div>`;
  };

  let html = `<div class="admin-users-summary tnum" role="status">${summaryParts.join(' · ')}</div>`;
  if (activeRows.length) {
    html += `<div class="list-card admin-users-card">${activeRows.map(renderRow).join('')}</div>`;
  }
  if (inactiveRows.length) {
    html += `<div class="admin-users-group-label tnum">Akun Nonaktif (${inactiveRows.length})</div>`;
    html += `<div class="list-card admin-users-card is-inactive-group">${inactiveRows.map(renderRow).join('')}</div>`;
  }
  listEl.innerHTML = html;
}

let _adminUserBusy = false;
async function addAdminUser(triggerBtn) {
  if (_adminUserBusy) return;
  if (appState.auth.role !== 'admin') { showToast('Khusus Admin', 'error'); return; }
  const uEl = document.getElementById('admin-new-username');
  const pEl = document.getElementById('admin-new-password');
  const rEl = document.getElementById('admin-new-role');
  const stEl = document.getElementById('admin-add-status');
  const newUsername = uEl ? uEl.value.trim() : '';
  const newPassword = pEl ? pEl.value : '';
  const newRole = rEl ? rEl.value : 'operator';
  if (stEl) stEl.innerHTML = '';
  if (!newUsername || !newPassword) {
    const msg = 'Username & password wajib diisi';
    if (stEl) showError('admin-add-status', msg);
    showToast(msg, 'error');
    (uEl && !newUsername ? uEl : pEl)?.focus();
    return;
  }
  if (!/^[a-zA-Z0-9_.]{3,30}$/.test(newUsername)) {
    const msg = 'Username hanya boleh huruf, angka, titik (.), atau garis bawah (_) (3–30 karakter)';
    if (stEl) showError('admin-add-status', msg);
    showToast(msg, 'error');
    uEl?.focus();
    return;
  }
  if (newPassword.length < 8) {
    const msg = 'Password minimal 8 karakter';
    if (stEl) showError('admin-add-status', msg);
    showToast(msg, 'error');
    pEl?.focus();
    return;
  }
  const btn = triggerBtn || document.getElementById('admin-add-btn');
  const origHtml = btn ? btn.innerHTML : '';
  _adminUserBusy = true;
  if (btn) { btn.disabled = true; btn.innerHTML = `${SVG.loader}<span>Membuat akun...</span>`; }
  try {
    const res = await callApi('adminAddUser', { newUsername, newPassword, newRole });
    if (res.authExpired) return;
    if (!res.ok) {
      const msg = res.error || 'Gagal membuat akun';
      if (stEl) showError('admin-add-status', msg);
      showToast(msg, 'error');
      return;
    }
    showToast(`Akun "${newUsername}" berhasil dibuat`, 'success');
    if (stEl) showSuccess('admin-add-status', `Akun "${newUsername}" berhasil dibuat`);
    if (uEl) uEl.value = '';
    if (pEl) pEl.value = '';
    loadAdminUsers();
  } finally {
    _adminUserBusy = false;
    if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
  }
}

async function toggleAdminUserActive(targetUsername, active, triggerBtn) {
  if (appState.auth.role !== 'admin') { showToast('Khusus Admin', 'error'); return; }
  if (!active) {
    const isSelf = String(targetUsername || '').toLowerCase() === String(appState.auth.username || '').toLowerCase();
    const ok = await confirmDialog({
      title: `Nonaktifkan akun "${targetUsername}"?`,
      html: isSelf
        ? 'Anda akan menonaktifkan akun Anda sendiri. Akses ke aplikasi akan terhenti hingga admin lain mengaktifkannya lagi.'
        : `Operator <b>${escapeHtml(targetUsername)}</b> tidak akan bisa login sampai diaktifkan kembali.`,
      okText: 'Nonaktifkan',
      cancelText: 'Batal'
    });
    if (ok !== 'ok') return;
  }
  const origTxt = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = 'Memproses...'; }
  try {
    const res = await callApi('adminSetActive', { targetUsername, active });
    if (res.authExpired) return;
    if (!res.ok) { showToast(res.error || 'Gagal update', 'error'); return; }
    showToast(`Akun "${targetUsername}" ${active ? 'diaktifkan' : 'dinonaktifkan'}`, 'success');
    loadAdminUsers();
  } finally {
    if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = origTxt; }
  }
}

let _adminResetPwBusy = false;
function openResetPasswordModal(username) {
  if (appState.auth.role !== 'admin') { showToast('Khusus Admin', 'error'); return; }
  const target = String(username || '').trim();
  if (!target) return;
  const m = document.getElementById('modal-reset-pw');
  if (!m) return;
  const userIn = document.getElementById('reset-pw-username');
  const lbl = document.getElementById('reset-pw-user-label');
  const nw = document.getElementById('reset-pw-new');
  const cf = document.getElementById('reset-pw-confirm');
  const st = document.getElementById('reset-pw-status');
  if (userIn) userIn.value = target;
  if (lbl) lbl.textContent = target;
  if (nw) nw.value = '';
  if (cf) cf.value = '';
  if (st) st.innerHTML = '';
  m.classList.add('open');
  resetModalScroll('modal-reset-pw');
  focusModalOnOpen('modal-reset-pw', '#reset-pw-new');
}

function closeResetPasswordModal() {
  document.getElementById('modal-reset-pw')?.classList.remove('open');
  restoreModalFocus('modal-reset-pw');
}

async function submitResetPassword(triggerBtn) {
  if (_adminResetPwBusy) return;
  if (appState.auth.role !== 'admin') { showToast('Khusus Admin', 'error'); return; }
  const targetUsername = (document.getElementById('reset-pw-username')?.value || '').trim();
  const nwEl = document.getElementById('reset-pw-new');
  const cfEl = document.getElementById('reset-pw-confirm');
  const stEl = document.getElementById('reset-pw-status');
  const newPassword = nwEl ? nwEl.value : '';
  const confirmPassword = cfEl ? cfEl.value : '';
  if (stEl) stEl.innerHTML = '';

  if (!targetUsername) {
    showToast('Akun target tidak valid', 'error');
    return;
  }
  if (newPassword.length < 8) {
    const msg = 'Password baru minimal 8 karakter';
    if (stEl) showError('reset-pw-status', msg);
    showToast(msg, 'error');
    nwEl?.focus();
    return;
  }
  if (newPassword !== confirmPassword) {
    const msg = 'Konfirmasi password tidak cocok';
    if (stEl) showError('reset-pw-status', msg);
    showToast(msg, 'error');
    cfEl?.focus();
    return;
  }

  const btn = triggerBtn || document.getElementById('reset-pw-submit-btn');
  const origHtml = btn ? btn.innerHTML : '';
  _adminResetPwBusy = true;
  if (btn) { btn.disabled = true; btn.innerHTML = `${SVG.loader}<span>Menyimpan...</span>`; }
  try {
    const res = await callApi('adminResetUserPassword', { targetUsername, newPassword });
    if (res && res.authExpired) { closeResetPasswordModal(); return; }
    if (!res || !res.ok) {
      const msg = (res && res.error) || 'Gagal mereset password';
      if (stEl) showError('reset-pw-status', msg);
      showToast(msg, 'error');
      return;
    }
    closeResetPasswordModal();
    showToast(`Password untuk "${res.username || targetUsername}" berhasil direset`, 'success');
    if (typeof playTxSound === 'function') playTxSound('done', 'admin-reset-pw');
    loadAdminAuditLog();
  } finally {
    _adminResetPwBusy = false;
    if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
  }
}

// ====== AUTH: LOGIN / LOGOUT ======
function saveLoginCloudUrl() {
  const url = document.getElementById('login-cloud-url').value.trim();
  if (!isValidGasUrl(url)) {
    showToast('URL harus HTTPS dari script.google.com/macros/...', 'error');
    return;
  }
  lsSet('sto_cloud_sync_url', url);
  appState.config.cloudSyncUrl = url;
  document.getElementById('login-cloud-wrap').style.display = 'none';
  showToast('URL tersimpan, silakan login', 'success');
}

let _loginShakeTimer = null;
function triggerLoginShake() {
  const card = document.querySelector('#login-overlay .login-card');
  if (!card) return;
  card.classList.remove('is-shaking');
  void card.offsetWidth;
  card.classList.add('is-shaking');
  clearTimeout(_loginShakeTimer);
  _loginShakeTimer = setTimeout(() => card.classList.remove('is-shaking'), 460);
}

let _loginBusy = false;
async function doLogin() {
  if (_loginBusy) return;
  if (typeof unlockTxAudio === 'function' && typeof isSoundEnabled === 'function' && isSoundEnabled()) unlockTxAudio(true);
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const statusEl = document.getElementById('login-status');
  const showErr = msg => {
    statusEl.innerHTML = `<div class="settings-status error" style="margin-bottom:8px">${SVG.error}<span>${escapeHtml(msg)}</span></div>`;
    triggerLoginShake();
    if (typeof playTxSound === 'function') playTxSound('error', 'login-err');
  };
  statusEl.innerHTML = '';
  if (!appState.config.cloudSyncUrl || !isValidGasUrl(appState.config.cloudSyncUrl)) {
    document.getElementById('login-cloud-wrap').style.display = 'block';
    triggerLoginShake();
    showToast('Atur Google Apps Script URL yang valid dulu', 'error', { key: 'auth' });
    return;
  }
  if (!username || !password) { showErr('Username & password wajib diisi'); return; }

  _loginBusy = true;
  const btn = document.getElementById('login-btn');
  btn.disabled = true;
  btn.classList.add('is-loading');
  document.getElementById('login-btn-label').textContent = 'Memeriksa...';
  try {
    let res;
    try {
      res = await fetchJsonTimeout(appState.config.cloudSyncUrl, JSON.stringify({ action: 'login', username, password }), 20000);
    } catch (e) {
      reportLocalError('login_fetch', e);
      showErr(e && e.name === 'AbortError' ? 'Server tidak merespons. Periksa sinyal Anda lalu coba lagi.' : 'Tidak bisa terhubung ke server. Periksa sinyal Anda lalu coba lagi.');
      return;
    }
    if (!res || !res.ok) { showErr((res && res.error) || 'Login gagal'); return; }
    const lanjutSesi = _authExpired;
    _authExpired = false;
    lsSet('sto_auth_token', res.token);
    lsSet('sto_auth_username', res.username);
    lsSet('sto_auth_role', res.role);
    appState.auth = { token: res.token, username: res.username, role: res.role };
    lsSet('sto_username', res.username);
    appState.config.username = res.username;
    if (res.config && typeof res.config === 'object') applyServerConfig(res.config);
    const pwEl = document.getElementById('login-password');
    if (pwEl) { pwEl.value = ''; pwEl.type = 'password'; }
    const pwBtn = document.getElementById('login-pw-toggle');
    if (pwBtn) { pwBtn.setAttribute('aria-pressed', 'false'); pwBtn.setAttribute('aria-label', 'Tampilkan password'); }
    const pwIc = document.getElementById('login-pw-icon');
    if (pwIc) pwIc.innerHTML = '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
    const ov = document.getElementById('login-overlay');
    if (ov) {
      ov.classList.remove('is-open');
      ov.style.display = 'none';
    }
    restoreModalFocus('login-overlay');
    if (typeof playTxSound === 'function') playTxSound('info', 'login-ok');
    showToast(`Selamat datang, ${res.username}`, 'success');
    if (lanjutSesi) {
      loadConfig();
      refreshHomeSummary();
      autoSyncAccountsOnOpen();
      if (typeof SH !== 'undefined' && SH && SH.status === 'shared') {
        shSchedulePoll(100);
        if (SH.queue && SH.queue.size) { SH.pushing = false; shFlush(); }
        shRenderBar();
      }
    } else initAppAfterLogin();
    flushPendingStoSessions();
  } finally {
    _loginBusy = false;
    btn.disabled = false;
    btn.classList.remove('is-loading');
    document.getElementById('login-btn-label').textContent = 'Masuk';
  }
}

let _loginEyeTimer = null;
function toggleLoginPasswordVisibility() {
  const inp = document.getElementById('login-password');
  const btn = document.getElementById('login-pw-toggle');
  const ic = document.getElementById('login-pw-icon');
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  if (btn) {
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
    btn.classList.remove('is-pulsing');
    void btn.offsetWidth;
    btn.classList.add('is-pulsing');
    clearTimeout(_loginEyeTimer);
    _loginEyeTimer = setTimeout(() => btn.classList.remove('is-pulsing'), 260);
  }
  if (ic) {
    ic.innerHTML = show
      ? '<path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 2.8 2.8"/><path d="M9.5 5.4A10.7 10.7 0 0 1 12 5c6.2 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1"/><path d="M6.6 6.7A17.7 17.7 0 0 0 2 12s3.8 7 10 7c1.6 0 3.1-.4 4.4-1"/>'
      : '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
  }
  inp.focus();
}

function toggleLoginHelp() {
  const note = document.getElementById('login-help-note');
  const btn = document.getElementById('login-help-btn');
  if (!note) return;
  const open = note.hidden;
  note.hidden = !open;
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

async function doLogout() {
  try { flushAutosaveNow(); } catch (e) { reportLocalError('logout_autosave', e); }
  const myLow = (appState.auth.username || appState.config.username || '').toLowerCase();
  let shPend = 0;
  try {
    if (typeof StoSharedDB !== 'undefined' && StoSharedDB.preload) {
      await StoSharedDB.preload();
    }
    if (typeof SH !== 'undefined' && SH && SH.queue && SH.queue.size) {
      if (navigator.onLine && appState.auth.token) { SH.pushing = false; await shFlush(); }
      shPend = SH && SH.queue ? SH.queue.size : 0;
    } else if (typeof StoSharedDB !== 'undefined' && StoSharedDB.getPendingCountForUser) {
      shPend = StoSharedDB.getPendingCountForUser(myLow);
    }
  } catch (e) { reportLocalError('logout_sh_flush', e); }
  let pending = [];
  try {
    pending = (await StoLocalDB.getAllPending()).filter(rec => {
      const recUser = String(rec.user || (rec.payload && rec.payload.operator) || '').toLowerCase();
      return !myLow || !recUser || recUser === myLow;
    });
    if (pending.length && navigator.onLine && appState.auth.token) {
      await flushPendingStoSessions();
      pending = (await StoLocalDB.getAllPending()).filter(rec => {
        const recUser = String(rec.user || (rec.payload && rec.payload.operator) || '').toLowerCase();
        return !myLow || !recUser || recUser === myLow;
      });
    }
  } catch (e) { reportLocalError('logout_pending', e); pending = []; }
  let mutPend = 0;
  try {
    if (typeof StoLedgerDB !== 'undefined' && typeof StoLedgerDB.getPendingQueue === 'function') {
      const mutQueueAll = await StoLedgerDB.getPendingQueue('');
      const myMutPending = mutQueueAll.filter(m => {
        const owner = String((m && m.createdBy) || '').toLowerCase();
        return !myLow || !owner || owner === myLow;
      });
      if (myMutPending.length && navigator.onLine && appState.auth.token && typeof flushPendingMutations === 'function') {
        await flushPendingMutations('');
        const mutAfter = await StoLedgerDB.getPendingQueue('');
        mutPend = mutAfter.filter(m => {
          const owner = String((m && m.createdBy) || '').toLowerCase();
          return !myLow || !owner || owner === myLow;
        }).length;
      } else {
        mutPend = myMutPending.length;
      }
    }
  } catch (e) { reportLocalError('logout_mut_pending', e); mutPend = 0; }
  const shWarn = shPend ? `<div style="color:var(--warn);font-weight:700;margin-bottom:6px">${shPend} hitungan Sesi Bersama belum terkirim ke server.</div>Hitungan itu hanya ada di HP ini. Tetap di sini sampai bar menunjukkan "✓ Tersinkron". Bila keluar lalu login dengan AKUN LAIN di HP ini, hitungan tersebut akan ditolak server.<br><br>` : '';
  const mutWarn = mutPend ? `<div style="color:var(--warn);font-weight:700;margin-bottom:6px">${mutPend} mutasi harian belum tersinkron ke server.</div>Mutasi tetap aman di HP ini dan tidak akan dikirim oleh akun lain.<br><br>` : '';
  const wipeOptHtml = `
    <label for="logout-clear-cache" style="display:flex;align-items:flex-start;gap:10px;margin-top:12px;padding:10px 12px;border:1px solid var(--bdr);border-radius:var(--r-sm);background:var(--surface2);cursor:pointer;font-size:12.5px;color:var(--tx);min-height:44px">
      <input type="checkbox" id="logout-clear-cache" style="width:20px;height:20px;margin-top:2px;flex-shrink:0">
      <span><b>Hapus cache lokal di perangkat ini</b> (daftar gudang &amp; riwayat tersinkron). Data yang belum terkirim tetap dipertahankan.</span>
    </label>`;
  const hasAnyPending = !!(pending.length || shPend || mutPend);
  const html = (hasAnyPending
    ? shWarn + mutWarn + (pending.length ? `<div style="color:var(--warn);font-weight:700;margin-bottom:6px">${pending.length} sesi STO belum tersinkron ke server.</div>Data tetap aman di HP ini dan akan terkirim setelah Anda login lagi dengan koneksi. Jangan hapus data browser sebelum itu.` : '')
    : 'Anda akan keluar dari akun ini. Semua data sudah tersinkron.') + wipeOptHtml;
  const ok = await confirmDialog({
    title: hasAnyPending ? 'Keluar dengan data belum terkirim?' : 'Keluar dari akun?',
    html, okText: hasAnyPending ? 'Tetap Keluar' : 'Keluar', cancelText: 'Batal'
  });
  const wipeLocalCache = !!document.getElementById('logout-clear-cache')?.checked;
  if (ok !== 'ok') return;
  _homeRecentCache = { sheetName: '', ts: 0, sessions: [] };
  _homeLiveCache = { ts: 0, items: [] };
  if (typeof _dash !== 'undefined' && _dash && _dash.cache) _dash.cache.clear();
  if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
  if (typeof StoLedgerDB !== 'undefined' && typeof StoLedgerDB.clearSessionCaches === 'function') {
    await StoLedgerDB.clearSessionCaches().catch(e => reportLocalError('logout_clear_ledger_cache', e));
  }
  if (wipeLocalCache) {
    ['sto_accounts', 'sto_current_account', 'sto_company', 'sto_username'].forEach(k => lsRemove(k));
    if (typeof StoMasterCache !== 'undefined' && StoMasterCache.clearAll) {
      StoMasterCache.clearAll().catch(e => reportLocalError('logout_clear_master_cache', e));
    }
    try {
      const allRecs = await StoLocalDB.getAll();
      for (let i = 0; i < allRecs.length; i++) {
        const rec = allRecs[i];
        if (rec && rec.synced === true && !rec.isSharedSnapshot && rec.sessionId) {
          await StoLocalDB.remove(rec.sessionId);
        }
      }
      const remPending = await StoLocalDB.getAllPending();
      if (!remPending.length && !shPend) lsRemove('sto_final_sids');
    } catch (e) {
      reportLocalError('logout_wipe_idb', e);
    }
  }
  if (appState.config.cloudSyncUrl && isValidGasUrl(appState.config.cloudSyncUrl) && appState.auth.token) {
    fetch(appState.config.cloudSyncUrl, {
      method: 'POST',
      body: JSON.stringify({ action: 'logout', token: appState.auth.token })
    }).catch(e => reportLocalError('logout_revoke', e));
  }
  lsRemove('sto_auth_token');
  lsRemove('sto_auth_username');
  lsRemove('sto_auth_role');
  lsRemove('sto_session_id');
  appState.auth = { token: '', username: '', role: '' };
  location.reload();
}

// ====== INITIALIZATION ======
function applyServerConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return;
  if (cfg.compactSession !== undefined) {
    appState.serverCaps = appState.serverCaps || {};
    appState.serverCaps.compactSession = !!cfg.compactSession;
  }
  if (cfg.tolerancePercent !== undefined && cfg.tolerancePercent !== null && cfg.tolerancePercent !== '') {
    const t = getTol(cfg.tolerancePercent);
    appState.config.tolerancePercent = t;
    lsSet('sto_tolerance_percent', String(t));
  }
  if (cfg.blindCount !== undefined) {
    appState.config.blindCount = !!cfg.blindCount;
    lsSet('sto_blind_count', appState.config.blindCount ? '1' : '0');
  }
  if (cfg.enforceRequireTag !== undefined) {
    appState.config.enforceRequireTag = !!cfg.enforceRequireTag;
    lsSet('sto_enforce_require_tag', appState.config.enforceRequireTag ? '1' : '0');
  }
  if (cfg.company !== undefined && (String(cfg.company).trim() !== '' || appState.auth.role !== 'admin')) {
    const cleanCompany = String(cfg.company || '').trim();
    appState.config.company = cleanCompany || DEFAULT_COMPANY;
    lsSet('sto_company', appState.config.company);
  }
}

async function syncServerConfig() {
  if (!appState.config.cloudSyncUrl || navigator.onLine === false || !appState.auth.token) return;
  try {
    const prevSig = `${appState.config.tolerancePercent}|${appState.config.blindCount ? 1 : 0}|${appState.config.enforceRequireTag ? 1 : 0}|${appState.config.company || ''}`;
    const res = await callApi('getConfig', {}, { timeout: 15000 });
    if (res && res.ok && res.config) {
      applyServerConfig(res.config);
      loadConfig();
      const nextSig = `${appState.config.tolerancePercent}|${appState.config.blindCount ? 1 : 0}|${appState.config.enforceRequireTag ? 1 : 0}|${appState.config.company || ''}`;
      if (nextSig !== prevSig && appState.rows && appState.rows.length) renderSamplingList();
    }
  } catch (e) {
    reportLocalError('sync_server_config', e);
  }
}

function loadConfig() {
  syncRoleBodyClass();
  if (!appState.config.username && appState.auth.username) {
    appState.config.username = appState.auth.username;
    lsSet('sto_username', appState.auth.username);
  }
  if (!String(appState.config.company || '').trim()) {
    appState.config.company = DEFAULT_COMPANY;
  }
  const isAdmin = appState.auth.role === 'admin';
  document.getElementById('cloud-sync-url').value = appState.config.cloudSyncUrl;
  const compEl = document.getElementById('config-company');
  const tolEl = document.getElementById('config-tolerance');
  const blEl = document.getElementById('config-blind');
  const tagEnfEl = document.getElementById('config-enforce-tag');
  const pushBtn = document.getElementById('backup-manual-push-btn');
  const lockNote = document.getElementById('settings-admin-lock-note');
  compEl.value = appState.config.company;
  document.getElementById('config-username').value = appState.config.username;
  tolEl.value = appState.config.tolerancePercent;
  if (blEl) blEl.checked = !!appState.config.blindCount;
  if (tagEnfEl) tagEnfEl.checked = !!appState.config.enforceRequireTag;
  compEl.disabled = !isAdmin;
  tolEl.disabled = !isAdmin;
  if (blEl) blEl.disabled = !isAdmin;
  if (tagEnfEl) tagEnfEl.disabled = !isAdmin;
  if (pushBtn) pushBtn.disabled = !isAdmin;
  if (lockNote) {
    if (isAdmin) {
      lockNote.style.display = 'none';
      lockNote.innerHTML = '';
    } else {
      lockNote.style.display = 'block';
      lockNote.innerHTML = `<div class="settings-status" style="background:var(--blue-lt);color:var(--blue);margin-bottom:0">${SVG.info}<span>Nama perusahaan, batas selisih, mode hitung buta, dan kewajiban Tag STO diatur oleh Admin.</span></div>`;
    }
  }
  document.getElementById('account-username').textContent = appState.auth.username || '-';
  document.getElementById('account-role').textContent = isAdmin ? 'Admin' : 'Operator';
  document.getElementById('account-admin-row').style.display = isAdmin ? 'flex' : 'none';
}

function initAppAfterLogin() {
  loadConfig();
  const syncProm = autoSyncAccountsOnOpen();
  const h = (typeof location !== 'undefined' ? location.hash : '') || '';
  const initialPage = h === '#hitung' ? 'page-sampling' : (h === '#dasbor' ? 'page-dashboard' : 'page-home');
  showPage(initialPage);
  syncServerConfig();
  return syncProm;
}

let _wasOfflineBanner = false;
let _onlineBannerTimer = null;
function updateConnectionBanner() {
  const el = document.getElementById('offline-banner');
  if (!el) return;
  const txtEl = document.getElementById('offline-banner-text');
  const icEl = document.getElementById('offline-banner-ic');
  const offline = !navigator.onLine;
  if (_onlineBannerTimer) { clearTimeout(_onlineBannerTimer); _onlineBannerTimer = null; }

  const setBodyOffset = (px) => {
    if (document.body.style && typeof document.body.style.setProperty === 'function') {
      document.body.style.setProperty('--offline-offset', px);
    }
  };

  if (offline) {
    _wasOfflineBanner = true;
    el.classList.remove('is-online');
    el.classList.add('is-visible');
    el.style.display = 'flex';
    if (icEl) icEl.innerHTML = SVG.warn;
    if (txtEl) txtEl.textContent = 'Offline — perubahan disimpan lokal, akan disinkron otomatis saat sinyal kembali';
    document.body.classList.add('is-offline');
    setBodyOffset(`${el.offsetHeight || 36}px`);
    return;
  }

  document.body.classList.remove('is-offline');
  if (_wasOfflineBanner) {
    _wasOfflineBanner = false;
    el.classList.add('is-online', 'is-visible');
    el.style.display = 'flex';
    if (icEl) icEl.innerHTML = SVG.cloud;
    if (txtEl) txtEl.textContent = 'Kembali online — menyinkronkan data...';
    setBodyOffset(`${el.offsetHeight || 36}px`);
    _onlineBannerTimer = setTimeout(() => {
      el.classList.remove('is-visible', 'is-online');
      setBodyOffset('0px');
      setTimeout(() => {
        if (!el.classList.contains('is-visible')) el.style.display = 'none';
      }, 240);
    }, 2600);
  } else {
    el.classList.remove('is-visible', 'is-online');
    el.style.display = 'none';
    setBodyOffset('0px');
  }
}

// ====== PWA INSTALL PROMPT & SERVICE WORKER ======
let _pwaDeferredPrompt = null;
const _pwaIsStandalone = () =>
  (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
  window.navigator.standalone === true;
const _pwaIsIOS = () => /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');

function updatePwaInstallUi() {
  const installed = _pwaIsStandalone();
  const canPrompt = !!_pwaDeferredPrompt;
  const ios = _pwaIsIOS();
  const menuRow = document.getElementById('menu-pwa-install-row');
  const setRow = document.getElementById('settings-pwa-install-row');
  const setDesc = document.getElementById('settings-pwa-install-desc');
  const setChip = document.getElementById('settings-pwa-install-chip');

  const showInstall = !installed && (canPrompt || ios);
  if (menuRow) menuRow.style.display = showInstall ? 'flex' : 'none';
  if (setRow) {
    if (showInstall) {
      setRow.style.display = 'flex';
      setRow.style.cursor = 'pointer';
      if (setDesc) setDesc.textContent = ios ? 'Panduan pasang ke Layar Utama Safari' : 'Pasang ke layar utama untuk akses cepat & offline';
      if (setChip) { setChip.textContent = 'Pasang'; setChip.className = 'list-row-chip on'; }
    } else {
      setRow.style.display = 'none';
    }
  }
}

function closeIosInstallModal() {
  document.getElementById('modal-ios-install')?.classList.remove('open');
  restoreModalFocus('modal-ios-install');
}

async function triggerPwaInstall() {
  if (_pwaIsStandalone()) return;
  if (_pwaDeferredPrompt) {
    const promptEv = _pwaDeferredPrompt;
    _pwaDeferredPrompt = null;
    try {
      await promptEv.prompt();
      const choice = await promptEv.userChoice;
      if (choice && choice.outcome === 'accepted') {
        showToast('Aplikasi StokCek berhasil dipasang', 'success');
      }
    } catch (e) {
      reportLocalError('pwa_install_prompt', e);
    }
    updatePwaInstallUi();
    return;
  }
  if (_pwaIsIOS()) {
    const m = document.getElementById('modal-ios-install');
    if (m) {
      m.classList.add('open');
      resetModalScroll('modal-ios-install');
      focusModalOnOpen('modal-ios-install', '.modal-close');
    }
  }
}

let _swWaitingWorker = null;
let _swReloadPending = false;
function applySwUpdate() {
  if (_swWaitingWorker) {
    _swReloadPending = true;
    _swWaitingWorker.postMessage({ type: 'SKIP_WAITING' });
  }
}
function dismissSwBanner() {
  const bar = document.getElementById('sw-update-banner');
  if (!bar) return;
  bar.classList.remove('is-visible');
  setTimeout(() => {
    if (!bar.classList.contains('is-visible')) bar.style.display = 'none';
  }, 220);
}
function showSwUpdatePrompt(worker) {
  if (!worker) return;
  _swWaitingWorker = worker;
  let bar = document.getElementById('sw-update-banner');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'sw-update-banner';
    bar.className = 'sw-update-banner';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    bar.innerHTML = `
      <span class="sw-update-msg">${SVG.cloud}<span>Versi baru aplikasi tersedia.</span></span>
      <div class="sw-update-acts">
        <button type="button" class="btn btn-primary btn-sm" id="sw-update-apply-btn" data-act="apply-sw-update">Muat Ulang</button>
        <button type="button" class="btn-icon" data-act="dismiss-sw-banner" aria-label="Tutup pemberitahuan pembaruan">${SVG.close}</button>
      </div>`;
    document.body.appendChild(bar);
  }
  bar.style.display = 'flex';
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => bar.classList.add('is-visible'));
  } else {
    bar.classList.add('is-visible');
  }
}

async function loadRuntimeCloudConfig() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch('/app-config.json', { cache: 'no-store', signal: ctrl.signal }).finally(() => clearTimeout(t));
    if (!res || !res.ok) return;
    const cfg = await res.json();
    const url = String((cfg && cfg.cloudSyncUrl) || '').trim();
    if (url && isValidGasUrl(url)) {
      appState.config.cloudSyncUrl = url;
      const loginUrlEl = document.getElementById('login-cloud-url');
      if (loginUrlEl) loginUrlEl.value = url;
      const setUrlEl = document.getElementById('cloud-sync-url');
      if (setUrlEl) setUrlEl.value = url;
      const wrapEl = document.getElementById('login-cloud-wrap');
      if (wrapEl) wrapEl.style.display = 'none';
      const userEl = document.getElementById('login-username');
      if (userEl && document.getElementById('login-overlay')?.style.display === 'flex') userEl.focus();
    }
  } catch (e) {
    reportLocalError('runtime_cloud_config', e);
  }
}

let _appLifecycleInited = false;
function initApp() {
  if (_appLifecycleInited) return;
  _appLifecycleInited = true;

  if (typeof StoSharedDB !== 'undefined' && StoSharedDB.preload) {
    StoSharedDB.preload().catch(err => reportLocalError('init_shared_preload', err));
  }
  if (typeof syncSoundToggleUi === 'function' && typeof isSoundEnabled === 'function') {
    syncSoundToggleUi(isSoundEnabled());
  }
  updateConnectionBanner();
  window.addEventListener('online', () => {
    updateConnectionBanner();
    flushPendingStoSessions();
    if (typeof flushPendingMutations === 'function' && appState.auth && appState.auth.token) {
      flushPendingMutations().catch(err => reportLocalError('online_mut_flush', err));
    }
    if (appState.shared && typeof SH !== 'undefined' && SH && SH.status === 'shared' && appState.auth.token) {
      shFlush();
      shSchedulePoll(200);
    }
  });
  window.addEventListener('offline', () => {
    updateConnectionBanner();
    if (typeof shStopPoll === 'function') shStopPoll();
  });
  window.addEventListener('resize', () => { if (!navigator.onLine) updateConnectionBanner(); });

  window.addEventListener('pagehide', () => {
    try { flushAutosaveNow(); } catch (e) { reportLocalError('pagehide_autosave', e); }
    try {
      if (typeof SH !== 'undefined' && SH && SH.dirty) shSaveLocalSnap();
    } catch (e) { reportLocalError('pagehide_sh_snap', e); }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopHomeLivePoll();
      if (typeof stopDashLivePoll === 'function') stopDashLivePoll();
      if (typeof shStopPoll === 'function') shStopPoll();
      if (typeof closeScanModal === 'function') closeScanModal();
      try { flushAutosaveNow(); } catch (e) { reportLocalError('vis_hide_autosave', e); }
      try {
        if (typeof SH !== 'undefined' && SH && SH.dirty) shSaveLocalSnap();
      } catch (e) { reportLocalError('vis_hide_sh_snap', e); }
    } else {
      if (homeIsActivePage() && appState.auth.token) {
        homeLoadLiveSessions(true);
        startHomeLivePoll();
      }
      if (typeof dashIsActivePage === 'function' && dashIsActivePage() && appState.auth.token) {
        if (typeof dashPollLiveUpdate === 'function') dashPollLiveUpdate();
        if (typeof startDashLivePoll === 'function') startDashLivePoll();
      }
      if (appState.shared && typeof SH !== 'undefined' && SH && SH.status === 'shared' && appState.auth.token) {
        shSchedulePoll(150);
      }
    }
  });

  setInterval(() => {
    if (document.hidden || navigator.onLine === false) return;
    flushPendingStoSessions();
    if (typeof flushPendingMutations === 'function' && appState.auth && appState.auth.token) {
      flushPendingMutations().catch(err => reportLocalError('interval_mut_flush', err));
    }
  }, 30000);

  syncRoleBodyClass();
  setTimeout(finishAppBootSplash, 4200);
  if (!appState.auth.token) {
    setAppBootStatus('Memeriksa konfigurasi server...');
    const showLoginNow = () => {
      const ov = document.getElementById('login-overlay');
      const hasCloudUrl = !!(appState.config.cloudSyncUrl && isValidGasUrl(appState.config.cloudSyncUrl));
      const cw = document.getElementById('login-cloud-wrap');
      if (cw) cw.style.display = hasCloudUrl ? 'none' : 'block';
      const cuEl = document.getElementById('login-cloud-url');
      if (cuEl) cuEl.value = appState.config.cloudSyncUrl;
      if (ov) {
        ov.style.display = 'flex';
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => ov.classList.add('is-open'));
        else ov.classList.add('is-open');
      }
      focusModalOnOpen('login-overlay', hasCloudUrl ? '#login-username' : '#login-cloud-url');
      finishAppBootSplash();
    };
    const cfgProm = loadRuntimeCloudConfig();
    Promise.race([cfgProm, new Promise(r => setTimeout(r, 700))]).finally(showLoginNow);
  } else {
    syncBodyModalLock();
    setAppBootStatus('Memuat konfigurasi & daftar gudang...');
    loadRuntimeCloudConfig().finally(async () => {
      const syncProm = initAppAfterLogin();
      if (!appState.accounts.length && appState.config.cloudSyncUrl && navigator.onLine !== false) {
        await Promise.race([syncProm, new Promise(r => setTimeout(r, 1400))]);
      }
      finishAppBootSplash();
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _pwaDeferredPrompt = e;
    updatePwaInstallUi();
  });
  window.addEventListener('appinstalled', () => {
    _pwaDeferredPrompt = null;
    updatePwaInstallUi();
  });
  updatePwaInstallUi();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (_swReloadPending) {
        _swReloadPending = false;
        window.location.reload();
      }
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          showSwUpdatePrompt(reg.waiting);
        }
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              showSwUpdatePrompt(nw);
            }
          });
        });
      }).catch((err) => {
        reportLocalError('sw_register', err);
      });
    });
  }

  initUploadDropzone();
}
