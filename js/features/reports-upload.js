// ====== RIWAYAT STO, AUDIT REPORT, UPLOAD EXCEL & EXPORT PDF/EXCEL ======
let historySessions = [];
let _historyLoadSeq = 0;
let _historyWhFilter = 'ALL';
const _historyExpandedOps = new Set();

function toggleHistoryOps(sessionId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return;
  if (_historyExpandedOps.has(sid)) _historyExpandedOps.delete(sid);
  else _historyExpandedOps.add(sid);
  renderHistoryList();
}

function histFmtNum(v) {
  const n = Number(v);
  if (!isFinite(n)) return '0';
  return typeof fmtNumId === 'function' ? fmtNumId(n) : n.toLocaleString('id-ID');
}

function getHistoryParticipants(s) {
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
  return list;
}

function formatHistoryParticipantsHtml(s, opts) {
  const o = opts || {};
  const list = getHistoryParticipants(s);
  if (!list.length) return `<span class="hist-team-empty">${escapeHtml(o.empty || 'Petugas belum tercatat')}</span>`;
  const maxShown = o.maxShown || 3;
  const sid = String((s && s.sessionId) || '');
  const isExpanded = sid && _historyExpandedOps.has(sid);
  const hasMore = list.length > maxShown;
  const shownList = (!hasMore || isExpanded) ? list : list.slice(0, maxShown);
  const prefix = list.length > 1 ? `<span class="hist-team-lbl">Tim (${list.length}):</span> ` : (o.singlePrefix ? `<span class="hist-team-lbl">${escapeHtml(o.singlePrefix)}:</span> ` : '');
  const namesHtml = `<span class="hist-team-names" title="${escapeHtml(list.join(', '))}">${escapeHtml(shownList.join(', '))}</span>`;
  const toggleHtml = hasMore
    ? ` <button type="button" class="hist-ops-toggle" data-act="history-toggle-ops" data-sid="${escapeHtml(sid)}">${isExpanded ? 'Ringkas' : `+${list.length - maxShown} lainnya`}</button>`
    : '';
  return `${prefix}${namesHtml}${toggleHtml}`;
}

function getHistoryWarehouseTargets() {
  const bySheet = new Map();
  const accs = Array.isArray(appState.accounts) ? appState.accounts : [];
  accs.forEach(a => {
    const sn = String((a && a.sheetName) || '').trim();
    if (!sn) return;
    if (!bySheet.has(sn)) {
      bySheet.set(sn, { name: String((a && a.name) || sn).trim(), sheetName: sn });
    }
  });
  const cur = appState.currentAccount;
  if (cur && cur.sheetName) {
    const sn = String(cur.sheetName).trim();
    if (sn && !bySheet.has(sn)) {
      bySheet.set(sn, { name: String(cur.name || sn).trim(), sheetName: sn });
    }
  }
  return [...bySheet.values()];
}

function setHistoryWhFilter(whKey) {
  _historyWhFilter = String(whKey || 'ALL').trim() || 'ALL';
  resetHistoryRenderLimit();
  renderHistoryList();
}

function enterHistoryPage() {
  const reqSeq = ++_historyLoadSeq;
  const acc = appState.currentAccount;
  const targets = getHistoryWarehouseTargets();
  const syncingWh = typeof isWarehouseBootSyncing === 'function' && isWarehouseBootSyncing();
  const accNameEl = document.getElementById('history-acc-name');
  const noteEl = document.getElementById('history-load-note');
  const tabsEl = document.getElementById('history-wh-tabs');
  if (noteEl) { noteEl.innerHTML = ''; noteEl.hidden = true; }
  if (accNameEl) {
    accNameEl.textContent = targets.length > 1
      ? `Semua Gudang (${targets.length} gudang)`
      : (targets.length === 1
        ? `${targets[0].name} (${targets[0].sheetName})`
        : (syncingWh ? 'Memuat gudang...' : 'Belum ada gudang'));
  }
  const listEl = document.getElementById('history-list');
  if (!targets.length) {
    if (tabsEl) tabsEl.innerHTML = '';
    if (syncingWh) {
      listEl.innerHTML = renderSkeletonCards(3, 'list');
      return;
    }
    listEl.innerHTML = renderEmptyState({
      title: 'Belum ada gudang',
      desc: 'Tambahkan atau sinkronkan gudang terlebih dahulu untuk melihat riwayat sesi STO.',
      btnText: 'Pilih Gudang',
      btnPage: 'page-accounts'
    });
    return;
  }
  if (!appState.config.cloudSyncUrl) {
    if (tabsEl) tabsEl.innerHTML = '';
    listEl.innerHTML = renderEmptyState({
      icon: SVG.cloud,
      title: 'Sinkronisasi Cloud belum diatur',
      desc: 'Atur Google Apps Script URL di Pengaturan untuk melihat seluruh riwayat STO dari spreadsheet.',
      btnText: 'Buka Pengaturan',
      btnPage: 'page-settings'
    });
    return;
  }
  resetHistoryRenderLimit();
  listEl.innerHTML = renderSkeletonCards(3, 'list');
  const tol = appState.config.tolerancePercent;

  return Promise.allSettled(
    targets.map(t =>
      callApi('listGroupSessions', { groupId: t.sheetName, tolerancePercent: tol, summaryOnly: true })
        .then(res => ({ target: t, res }))
    )
  ).then(results => {
    if (reqSeq !== _historyLoadSeq) return;
    let authExpired = false;
    let okCount = 0;
    let firstErr = '';
    const failedNames = [];
    const mergedMap = new Map();

    results.forEach((entry, idx) => {
      const target = targets[idx];
      if (entry.status !== 'fulfilled') {
        failedNames.push(target.name || target.sheetName);
        if (!firstErr) firstErr = 'Periksa koneksi internet Anda lalu coba lagi.';
        return;
      }
      const res = entry.value && entry.value.res ? entry.value.res : {};
      if (res.authExpired) { authExpired = true; return; }
      if (!res.ok) {
        failedNames.push(target.name || target.sheetName);
        if (!firstErr && res.error) firstErr = res.error;
        return;
      }
      okCount++;
      (res.sessions || []).forEach(s => {
        if (!s || !s.sessionId) return;
        const sSheet = String(s.sheetName || target.sheetName || '').trim();
        const normalized = {
          ...s,
          sheetName: sSheet,
          warehouseName: resolveWarehouseLabel(sSheet, s.warehouseName || target.name),
          updatedAt: resolveSessionTs(s)
        };
        const prev = mergedMap.get(s.sessionId);
        if (!prev) {
          mergedMap.set(s.sessionId, normalized);
        } else {
          const prevTs = parseSafeDate(prev.updatedAt)?.getTime() || 0;
          const nextTs = parseSafeDate(normalized.updatedAt)?.getTime() || 0;
          if (nextTs >= prevTs) mergedMap.set(s.sessionId, normalized);
        }
      });
    });

    if (authExpired && okCount === 0) {
      if (tabsEl) tabsEl.innerHTML = '';
      listEl.innerHTML = renderEmptyState({
        icon: SVG.warn,
        title: 'Sesi login berakhir',
        desc: 'Silakan login kembali untuk memuat riwayat STO dari spreadsheet.',
        btnText: 'Muat Ulang',
        btnAct: 'retry-history'
      });
      return;
    }
    if (okCount === 0) {
      if (tabsEl) tabsEl.innerHTML = '';
      listEl.innerHTML = `<div class="error-box"><h4>${SVG.warn} Gagal memuat riwayat</h4>
        <div style="font-size:12.5px;margin-bottom:10px">${escapeHtml(firstErr || 'Periksa koneksi internet Anda lalu coba lagi.')}</div>
        <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="retry-history">Coba Lagi</button></div>`;
      return;
    }
    if (noteEl && failedNames.length) {
      noteEl.hidden = false;
      noteEl.innerHTML = `${SVG.warn}<span>Sebagian gudang gagal dimuat (${escapeHtml(failedNames.join(', '))}).</span><button type="button" class="btn btn-ghost btn-sm" data-act="retry-history">Coba Lagi</button>`;
    } else if (noteEl) {
      noteEl.innerHTML = '';
      noteEl.hidden = true;
    }

    historySessions = [...mergedMap.values()].sort((a, b) => {
      const tb = parseSafeDate(resolveSessionTs(b))?.getTime() || 0;
      const ta = parseSafeDate(resolveSessionTs(a))?.getTime() || 0;
      return tb - ta;
    });
    renderHistoryList();
  });
}

const HIST_PAGE = 40;
let historyRenderLimit = HIST_PAGE;
function resetHistoryRenderLimit() { historyRenderLimit = HIST_PAGE; }
function loadMoreHistory() { historyRenderLimit += HIST_PAGE; renderHistoryList(); }

function renderHistoryList() {
  const listEl = document.getElementById('history-list');
  const tabsEl = document.getElementById('history-wh-tabs');
  const q = (document.getElementById('history-search')?.value || '').trim().toLowerCase();
  const curAcc = appState.currentAccount || null;
  const curSheet = String((curAcc && curAcc.sheetName) || '').trim();

  // Build warehouse filter counts across all loaded sessions
  const whCountMap = new Map();
  historySessions.forEach(s => {
    const sSheet = String(s.sheetName || (curAcc && curAcc.sheetName) || '').trim();
    const whLbl = resolveWarehouseLabel(sSheet, s.warehouseName || (curAcc && curAcc.name));
    const key = sSheet || whLbl || 'Gudang';
    let entry = whCountMap.get(key);
    if (!entry) {
      entry = {
        key,
        sheetName: sSheet,
        label: whLbl || key,
        isCurrent: !!(curSheet && sSheet && sSheet === curSheet),
        count: 0
      };
      whCountMap.set(key, entry);
    }
    entry.count++;
  });
  const whList = [...whCountMap.values()].sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return String(a.label || '').localeCompare(String(b.label || ''), 'id', { sensitivity: 'base' });
  });
  if (whList.length <= 1 || (_historyWhFilter !== 'ALL' && !whCountMap.has(_historyWhFilter))) {
    _historyWhFilter = 'ALL';
  }
  if (tabsEl) {
    if (whList.length > 1) {
      tabsEl.innerHTML = `<div class="home-live-wh-tabs hist-wh-tabs" role="tablist" aria-label="Filter riwayat berdasarkan gudang">
        <button type="button" role="tab" aria-selected="${_historyWhFilter === 'ALL' ? 'true' : 'false'}" class="home-live-wh-tab${_historyWhFilter === 'ALL' ? ' is-active' : ''}" data-act="history-filter-wh" data-wh="ALL">Semua <span class="tnum">(${historySessions.length})</span></button>
        ${whList.map(w => `<button type="button" role="tab" aria-selected="${_historyWhFilter === w.key ? 'true' : 'false'}" class="home-live-wh-tab${_historyWhFilter === w.key ? ' is-active' : ''}" data-act="history-filter-wh" data-wh="${escapeHtml(w.key)}">${escapeHtml(w.label)} <span class="tnum">(${w.count})</span></button>`).join('')}
      </div>`;
    } else {
      tabsEl.innerHTML = '';
    }
  }

  const filtered = historySessions.filter(s => {
    const sSheet = String(s.sheetName || (curAcc && curAcc.sheetName) || '').trim();
    const whLbl = resolveWarehouseLabel(sSheet, s.warehouseName || (curAcc && curAcc.name));
    const whKey = sSheet || whLbl || 'Gudang';
    if (_historyWhFilter !== 'ALL' && whKey !== _historyWhFilter) return false;
    if (!q) return true;
    const ts = resolveSessionTs(s);
    const dk = dashDateKey(ts);
    const opsSearch = getHistoryParticipants(s).join(' ');
    const hay = `${fmtTs(ts)} ${dashDateGroupLabel(dk)} ${dashFmtDateOnly(dk)} ${whLbl} ${sSheet} ${s.operator || ''} ${opsSearch} ${s.status}`.toLowerCase();
    return hay.includes(q);
  });
  if (!filtered.length) {
    listEl.innerHTML = renderEmptyState({
      title: (q || _historyWhFilter !== 'ALL') ? 'Riwayat tidak ditemukan' : 'Belum ada riwayat STO',
      desc: (q || _historyWhFilter !== 'ALL') ? 'Coba ubah filter gudang atau kata kunci pencarian.' : 'Sesi STO yang tersimpan akan muncul di sini.'
    });
    return;
  }
  const hasMoreHist = filtered.length > historyRenderLimit;
  const visibleSessions = hasMoreHist ? filtered.slice(0, historyRenderLimit) : filtered;

  const groupMapHist = new Map();
  visibleSessions.forEach(s => {
    const ts = resolveSessionTs(s);
    const dk = dashDateKey(ts) || 'tanpa-tanggal';
    let grp = groupMapHist.get(dk);
    if (!grp) {
      const lbl = dk === 'tanpa-tanggal' ? 'Tanpa Tanggal' : dashDateGroupLabel(dk);
      const exactLbl = dk === 'tanpa-tanggal' ? '' : dashFmtDateOnly(dk);
      grp = { key: dk, label: lbl, exactLabel: exactLbl, sessions: [], draftCount: 0 };
      groupMapHist.set(dk, grp);
    }
    grp.sessions.push(s);
    if (s.status === 'draft') grp.draftCount++;
  });
  const groups = [...groupMapHist.values()].sort((a, b) => {
    if (a.key === 'tanpa-tanggal') return 1;
    if (b.key === 'tanpa-tanggal') return -1;
    return String(b.key).localeCompare(String(a.key));
  });

  const myUserLow = String(appState.auth.username || appState.config.username || '').toLowerCase();
  const isAdmin = appState.auth.role === 'admin';
  const activeSid = lsGet('sto_session_id', '');

  const mobileHtml = `<div class="mobile-cards-wrap">${groups.map(grp => {
    const metaParts = [];
    if (grp.exactLabel && grp.label !== grp.exactLabel) metaParts.push(grp.exactLabel);
    metaParts.push(`${grp.sessions.length} sesi`);
    if (grp.draftCount) metaParts.push(`${grp.draftCount} draft`);
    const cardsHtml = grp.sessions.map(s => {
      const isShared = s.status === 'shared';
      const isDraft = s.status === 'draft';
      const isLive = isShared || isDraft;
      const isOwnDraft = isDraft && (String(s.operator || '').toLowerCase() === myUserLow || activeSid === s.sessionId);
      const canDelDraft = isDraft && (isAdmin || String(s.operator || '').toLowerCase() === myUserLow);
      const st = s.stats || { match: 0, over: 0, short: 0, total: 0, ira: 0, needRecount: 0 };
      const total = Number(st.total) || 0;
      const done = st.counted !== undefined ? Number(st.counted) : ((Number(st.match) || 0) + (Number(st.over) || 0) + (Number(st.short) || 0));
      const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
      const isBlindMasked = !!st.blindMasked;
      const ts = resolveSessionTs(s);
      const timeTx = fmtShortTime(ts) || fmtTs(ts);
      const modeTx = isShared ? 'Hitung Bersama' : 'Hitung Sendiri';
      const stCls = isLive ? 'is-live' : 'is-done';
      const stLabel = isShared ? 'Sedang Berjalan' : (isDraft ? 'Draft' : 'Selesai');
      const whSheet = s.sheetName || (curAcc && curAcc.sheetName) || '';
      const whLbl = resolveWarehouseLabel(whSheet, s.warehouseName || (curAcc && curAcc.name));
      const showSheetSub = whSheet && whSheet !== '-' && whSheet !== whLbl;
      const whIconSvg = '<svg class="wh-origin-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/></svg>';
      const whTitleHtml = whLbl
        ? `<div class="hist-card-wh">${whOriginBadgeHtml(whLbl, whSheet, { compact: true })}${showSheetSub ? `<span class="hist-wh-sheet">${escapeHtml(whSheet)}</span>` : ''}</div>`
        : `<div class="hist-card-wh"><span class="hist-card-wh-fallback">${whIconSvg}${escapeHtml(modeTx)}</span></div>`;
      const teamHtml = formatHistoryParticipantsHtml(s, { maxShown: 3, singlePrefix: 'Petugas', empty: 'Operator' });
      const hasDualPrimary = isOwnDraft || isShared;
      const hasUtilRow = true;
      const iraTxt = isBlindMasked ? 'Blind' : `${st.ira}%`;
      const recountVal = Number(st.needRecount) || 0;
      const recountTxt = isBlindMasked ? '–' : histFmtNum(recountVal);
      return `
      <div class="mcard-row hist-card ${stCls}">
        <div class="hist-card-head">
          <div class="hist-card-id">
            ${whTitleHtml}
            <div class="hist-card-sub tnum">${escapeHtml(modeTx)} · ${escapeHtml(timeTx)}</div>
          </div>
          <div class="hist-card-st ${stCls}">
            <span class="hist-card-st-ic" aria-hidden="true">${isLive ? SVG.warn : SVG.check}</span>
            <span>${escapeHtml(stLabel)}</span>
          </div>
        </div>
        <div class="hist-card-prog" aria-hidden="true">
          <div class="hist-card-prog-fill ${pct >= 100 && !isLive ? 'is-done' : (isLive ? 'is-live' : 'is-done')}" style="width:${pct}%"></div>
        </div>
        <div class="hist-card-metrics tnum">
          <div class="hist-card-metric">
            <span class="hist-card-metric-lbl">Terisi</span>
            <span class="hist-card-metric-val"><b>${histFmtNum(done)}</b><span class="hist-card-metric-dim">/${histFmtNum(total)}</span></span>
          </div>
          <div class="hist-card-metric">
            <span class="hist-card-metric-lbl">Akurasi IRA</span>
            <span class="hist-card-metric-val${!isBlindMasked && Number(st.ira) < 90 && done > 0 ? ' is-warn' : ''}">${escapeHtml(iraTxt)}</span>
          </div>
          <div class="hist-card-metric">
            <span class="hist-card-metric-lbl">Perlu Ulang</span>
            <span class="hist-card-metric-val${!isBlindMasked && recountVal > 0 ? ' is-warn' : ''}">${escapeHtml(recountTxt)}</span>
          </div>
        </div>
        <div class="hist-card-team">${teamHtml}</div>
        <div class="hist-card-acts">
          <div class="hist-card-acts-main${hasDualPrimary ? ' is-dual' : ''}">
            ${isOwnDraft ? `<button type="button" class="btn btn-primary btn-sm" data-act="continue-history" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Lanjutkan</button>` : ''}
            ${isShared ? `<button type="button" class="btn btn-primary btn-sm" data-act="home-join-shared" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Gabung</button>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" data-act="open-session-detail" data-sid="${escapeHtml(s.sessionId)}" data-live="${isLive ? '1' : '0'}" data-sheet="${escapeHtml(s.sheetName || '')}">${isLive ? 'Pantau Live' : 'Lihat Detail'}</button>
          </div>
          ${hasUtilRow ? `<div class="hist-card-acts-util">
            <button type="button" class="btn btn-secondary btn-sm hist-util-btn" data-act="export-history-pdf" data-sid="${escapeHtml(s.sessionId)}">PDF</button>
            <button type="button" class="btn btn-secondary btn-sm hist-util-btn" data-act="export-history-excel" data-sid="${escapeHtml(s.sessionId)}">Excel</button>
            ${canDelDraft ? `<button type="button" class="btn btn-ghost btn-sm hist-del-btn" data-act="delete-draft-session" data-sid="${escapeHtml(s.sessionId)}">Batalkan Draft</button>` : ''}
          </div>` : ''}
        </div>
      </div>`;
    }).join('');
    return `
      <div class="hist-date-group-hdr">
        <span class="hist-date-group-title">${escapeHtml(grp.label)}</span>
        <span class="hist-date-group-meta">${escapeHtml(metaParts.join(' · '))}</span>
      </div>
      <div class="hist-group-cards">${cardsHtml}</div>`;
  }).join('')}</div>`;

  const tableRows = groups.map(grp => {
    const metaParts = [];
    if (grp.exactLabel && grp.label !== grp.exactLabel) metaParts.push(grp.exactLabel);
    metaParts.push(`${grp.sessions.length} sesi`);
    if (grp.draftCount) metaParts.push(`${grp.draftCount} draft`);
    const hdrRow = `<tr class="hist-group-row"><td colspan="8"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span>${escapeHtml(grp.label)}</span><span class="hist-group-meta-right">${escapeHtml(metaParts.join(' · '))}</span></div></td></tr>`;
    const bodyRows = grp.sessions.map(s => {
      const isShared = s.status === 'shared';
      const isDraft = s.status === 'draft';
      const isLive = isShared || isDraft;
      const isOwnDraft = isDraft && (String(s.operator || '').toLowerCase() === myUserLow || activeSid === s.sessionId);
      const canDelDraft = isDraft && (isAdmin || String(s.operator || '').toLowerCase() === myUserLow);
      const st = s.stats || { match: 0, over: 0, short: 0, total: 0, ira: 0, needRecount: 0 };
      const done = st.counted !== undefined ? Number(st.counted) : ((Number(st.match) || 0) + (Number(st.over) || 0) + (Number(st.short) || 0));
      const total = Number(st.total) || 0;
      const isBlindMasked = !!st.blindMasked;
      const ts = resolveSessionTs(s);
      const modeTx = isShared ? 'Hitung Bersama' : 'Hitung Sendiri';
      const statusTx = isShared ? 'Sedang Berjalan' : (isDraft ? 'Belum Selesai' : 'Selesai');
      const teamCellHtml = formatHistoryParticipantsHtml(s, { maxShown: 2, empty: '-' });
      const whSheet = s.sheetName || (curAcc && curAcc.sheetName) || '';
      const whLbl = resolveWarehouseLabel(whSheet, s.warehouseName || (curAcc && curAcc.name));
      const whCellHtml = whLbl
        ? `<div class="hist-wh-cell">${whOriginBadgeHtml(whLbl, whSheet, { compact: true })}${(whSheet && whSheet !== '-' && whSheet !== whLbl) ? `<span class="hist-wh-sheet">${escapeHtml(whSheet)}</span>` : ''}</div>`
        : '<span style="color:var(--tx3)">–</span>';
      return `<tr>
        <td class="tnum" style="font-weight:700">${fmtTs(ts)}</td>
        <td>${whCellHtml}</td>
        <td>
          <span class="status-pill" style="background:${isLive ? 'var(--warn-lt)' : 'var(--green-lt)'};color:${isLive ? 'var(--warn)' : 'var(--green)'}">${escapeHtml(statusTx)}</span>
          <div class="hist-tbl-mode">${escapeHtml(modeTx)}</div>
        </td>
        <td class="hist-tbl-team">${teamCellHtml}</td>
        <td class="num">${histFmtNum(done)}/${histFmtNum(total)}</td>
        <td class="num">${isBlindMasked ? 'Blind' : `${st.ira}%`}</td>
        <td class="num">${isBlindMasked ? '–' : histFmtNum(st.needRecount)}</td>
        <td>
          <div class="table-actions">
            ${isOwnDraft ? `<button type="button" class="btn btn-primary btn-sm" data-act="continue-history" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Lanjutkan</button>` : ''}
            ${isShared ? `<button type="button" class="btn btn-primary btn-sm" data-act="home-join-shared" data-sid="${escapeHtml(s.sessionId)}" data-sheet="${escapeHtml(s.sheetName || '')}">Gabung</button>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" data-act="open-session-detail" data-sid="${escapeHtml(s.sessionId)}" data-live="${isLive ? '1' : '0'}" data-sheet="${escapeHtml(s.sheetName || '')}">${isLive ? 'Pantau Live' : 'Lihat'}</button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="export-history-pdf" data-sid="${escapeHtml(s.sessionId)}">PDF</button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="export-history-excel" data-sid="${escapeHtml(s.sessionId)}">Excel</button>
            ${canDelDraft ? `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--err)" data-act="delete-draft-session" data-sid="${escapeHtml(s.sessionId)}">Batalkan</button>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
    return hdrRow + bodyRows;
  }).join('');

  const desktopHtml = `<div class="desktop-table-wrap"><div class="data-table-scroll"><table class="data-table hist-data-table">
    <thead><tr><th>Tanggal &amp; Waktu</th><th>Gudang</th><th>Status</th><th>Operator</th><th class="num">Terisi</th><th class="num">IRA</th><th class="num">Perlu Ulang</th><th style="text-align:right">Aksi</th></tr></thead>
    <tbody>${tableRows}</tbody>
  </table></div></div>`;

  const histMoreHtml = hasMoreHist
    ? `<div style="padding:10px 0 14px;text-align:center"><button type="button" class="btn btn-secondary" style="width:100%;max-width:360px" data-act="load-more-history">Muat ${Math.min(HIST_PAGE, filtered.length - visibleSessions.length)} lagi (${visibleSessions.length} dari ${filtered.length} sesi)</button></div>`
    : '';
  listEl.innerHTML = mobileHtml + desktopHtml + histMoreHtml;
}

async function deleteDraftSession(sessionId) {
  const s = historySessions.find(x => x.sessionId === sessionId);
  const ok = await confirmDialog({
    title: 'Batalkan sesi draft?',
    html: `Sesi draft${s && s.operator ? ' milik <b>' + escapeHtml(s.operator) + '</b>' : ''} akan dihapus dari server dan HP ini.`,
    okText: 'Batalkan Draft', cancelText: 'Kembali'
  });
  if (ok !== 'ok') return;
  const res = await callApi('deleteDraft', { sessionId });
  if (res.authExpired) return;
  const notOnServer = res && (res.code === 'NOT_FOUND' || /tidak ditemukan/i.test(String(res.error || '')));
  if (!res.ok && !notOnServer) {
    showToast(res.error || 'Gagal membatalkan draft', 'error');
    return;
  }
  try { await StoLocalDB.remove(sessionId); } catch (e) { reportLocalError('idb_del_draft', e); }
  if (lsGet('sto_session_id', '') === sessionId) {
    lsRemove('sto_session_id');
    if (appState.sessionId === sessionId) resetSamplingState();
  }
  historySessions = historySessions.filter(x => x.sessionId !== sessionId);
  renderHistoryList();
  if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
  homeLoadLiveSessions(true);
  renderHomeResumeSlot();
  showToast('Sesi draft dibatalkan', 'success');
}

function continueHistorySession(sessionId, sheetName) {
  if (sheetName && typeof homeSwitchAccountBySheet === 'function') {
    homeSwitchAccountBySheet(sheetName);
  }
  showPage('page-sampling');
  resumeSampling(sessionId);
}

async function exportHistorySession(sessionId, kind) {
  showToast(kind === 'pdf' ? 'Menyiapkan PDF...' : 'Menyiapkan Excel...', 'success');
  const meta = historySessions.find(x => x.sessionId === sessionId) || {};
  const res = await callApi('loadSession', { sessionId: sessionId }, { timeout: 45000 });
  if (!res.ok) { if (!res.authExpired) showToast(res.error || 'Gagal memuat sesi', 'error'); return; }
  const docCfg = (res.docConfig && typeof res.docConfig === 'object') ? res.docConfig : {};
  const metaSheet = res.sheetName || meta.sheetName || (appState.currentAccount && appState.currentAccount.sheetName) || '';
  const metaAcc = (metaSheet && typeof dashAccountByKey === 'function' ? dashAccountByKey(metaSheet) : null) || appState.currentAccount;
  const resolvedDate = resolveSessionTs({ updatedAt: res.updatedAt, docConfig: docCfg, rows: res.rows }) || resolveSessionTs(meta);
  const resolvedStatus = res.status || meta.status || 'final';
  const blindMask = typeof isBlindLiveSession === 'function' && isBlindLiveSession(resolvedStatus, docCfg);
  const exportMeta = {
    warehouseName: (metaAcc && metaAcc.name) || metaSheet || '-',
    sheetName: metaSheet || (metaAcc && metaAcc.sheetName) || '-',
    company: docCfg.company || '',
    operator: res.operator || meta.operator || docCfg.operator || '',
    status: resolvedStatus,
    blindMask,
    date: resolvedDate,
    cutOffAt: docCfg.cutOffAt || '',
    periodId: docCfg.periodId || '',
    samplingType: docCfg.samplingType || '',
    zoneFilter: docCfg.zoneFilter || '',
    includeZeroStock: docCfg.includeZeroStock,
    samplingPercent: docCfg.samplingPercent,
    totalMasterCount: docCfg.totalMasterCount,
    tolerancePercent: getTol(docCfg.tolerancePercent, appState.config.tolerancePercent)
  };
  if (kind === 'pdf') exportPdf(res.rows || [], exportMeta);
  else if (kind === 'reconcile') exportErpReconciliationExcel(res.rows || [], exportMeta);
  else exportExcel(res.rows || [], exportMeta);
}

let _detailRows = [];
let _detailMeta = null;
let _detailPollTimer = null;
let _detailReqSeq = 0;

function stopDetailLivePoll() {
  if (_detailPollTimer) { clearTimeout(_detailPollTimer); _detailPollTimer = null; }
}

function closeSessionDetail() {
  stopDetailLivePoll();
  document.getElementById('modal-session-detail')?.classList.remove('open');
  restoreModalFocus('modal-session-detail');
}

async function openSessionDetail(sessionId, opts) {
  const o = opts || {};
  const isSilent = !!o.silentReload;
  const reqSeq = ++_detailReqSeq;
  stopDetailLivePoll();

  const meta = _homeLiveCache.items.find(x => x.sessionId === sessionId)
    || historySessions.find(x => x.sessionId === sessionId)
    || _dash.sessions.find(x => x.sessionId === sessionId)
    || _homeRecentCache.sessions.find(x => x.sessionId === sessionId)
    || {};
  const sheetHint = o.sheetName
    || meta.sheetName
    || (_dash.warehouseKey && _dash.sessions.some(x => x.sessionId === sessionId) ? _dash.warehouseKey : '')
    || (appState.currentAccount ? appState.currentAccount.sheetName : '');
  const acc = (sheetHint && dashAccountByKey(sheetHint))
    || appState.currentAccount
    || (sheetHint ? { name: homeWarehouseDisplayName(sheetHint, meta.warehouseName), sheetName: sheetHint } : null);
  const cached = _dash.cache.get(sessionId);
  const body = document.getElementById('sd-body');
  const modal = document.getElementById('modal-session-detail');
  const titleEl = document.getElementById('sd-title');
  const whTitle = acc ? (acc.name || acc.sheetName) : (meta.warehouseName || '');

  if (!isSilent) {
    if (titleEl) titleEl.textContent = `${o.live ? 'Pemantauan STO Live' : 'Rincian Sesi'}${whTitle ? ' — ' + whTitle : ''}`;
    body.innerHTML = renderSkeletonCards(3);
    modal?.classList.add('open');
    resetModalScroll('modal-session-detail');
    focusModalOnOpen('modal-session-detail', '.modal-close');
  }

  let localUnsynced = null;
  try {
    if (typeof StoLocalDB !== 'undefined' && StoLocalDB && typeof StoLocalDB.get === 'function') {
      const rec = await StoLocalDB.get(sessionId);
      const myLow = String(appState.auth.username || appState.config.username || '').toLowerCase();
      const recUser = rec ? String(rec.user || (rec.payload && rec.payload.operator) || '').toLowerCase() : '';
      if (rec && !rec.isSharedSnapshot && !rec.synced && rec.payload && rec.payload.dataJson && (!myLow || !recUser || recUser === myLow)) {
        const parsed = unpackSessionRowsClient(rec.payload.dataJson);
        if (Array.isArray(parsed)) {
          localUnsynced = {
            ok: true,
            rows: parsed,
            updatedAt: new Date(rec.updatedAt || Date.now()).toISOString(),
            status: rec.payload.status || meta.status || 'draft',
            operator: rec.payload.operator || appState.auth.username || '',
            docConfig: rec.payload.docConfig || {}
          };
        }
      }
    }
  } catch (e) { reportLocalError('detail_idb_read', e); }
  if (reqSeq !== _detailReqSeq || !modal?.classList.contains('open')) return;

  let res = null;
  if (localUnsynced && (navigator.onLine === false || meta.status !== 'shared')) {
    res = localUnsynced;
  } else if (cached && cached.fromLocal && navigator.onLine === false) {
    res = { ok: true, rows: cached.rows, updatedAt: cached.updatedAt, status: cached.status, docConfig: cached.docConfig || {} };
  } else if (navigator.onLine === false && cached) {
    res = { ok: true, rows: cached.rows, updatedAt: cached.updatedAt, status: cached.status, docConfig: cached.docConfig || {} };
  } else {
    res = await callApi('loadSession', { sessionId: sessionId }, { timeout: 45000 });
    if ((!res || !res.ok) && localUnsynced) res = localUnsynced;
    else if ((!res || !res.ok) && cached) res = { ok: true, rows: cached.rows, updatedAt: cached.updatedAt, status: cached.status, docConfig: cached.docConfig || {} };
  }
  if (reqSeq !== _detailReqSeq || !modal?.classList.contains('open')) return;

  if (!res || !res.ok) {
    if (res && res.authExpired) { closeSessionDetail(); return; }
    if (!isSilent) {
      body.innerHTML = `<div class="error-box"><h4>${SVG.warn} Gagal memuat sesi</h4><div style="font-size:12.5px">${escapeHtml((res && res.error) || '')}</div></div>`;
    }
    return;
  }

  _detailRows = res.rows || [];
  const docCfg = (res.docConfig && typeof res.docConfig === 'object') ? res.docConfig : {};
  const resolvedSheet = res.sheetName || sheetHint || '';
  const resolvedAcc = (resolvedSheet && dashAccountByKey(resolvedSheet)) || acc;
  const resolvedWh = resolveWarehouseLabel(resolvedSheet, (resolvedAcc && resolvedAcc.name) || meta.warehouseName || '') || '-';
  const resolvedStatus = res.status || meta.status || 'final';
  const isShared = resolvedStatus === 'shared' || !!meta.isShared || docCfg.samplingType === 'shared';
  const isLive = resolvedStatus === 'draft' || resolvedStatus === 'shared' || (!!o.live && resolvedStatus !== 'final');
  const resolvedUpd = resolveSessionTs({ updatedAt: res.updatedAt, docConfig: docCfg, rows: _detailRows }) || resolveSessionTs(meta);
  const blindMask = typeof isBlindLiveSession === 'function' && isBlindLiveSession(resolvedStatus, docCfg);

  if (titleEl) {
    titleEl.textContent = `${isLive ? 'Pemantauan STO Live' : 'Rincian Sesi'}${resolvedWh && resolvedWh !== '-' ? ' — ' + resolvedWh : ''}`;
  }

  _detailMeta = {
    warehouseName: resolvedWh,
    sheetName: resolvedSheet,
    company: docCfg.company || '',
    operator: res.operator || meta.operator || docCfg.operator || '',
    participants: Array.isArray(res.participants) && res.participants.length ? res.participants : (meta.participants || []),
    isShared,
    blindMask,
    date: resolvedUpd,
    updatedAt: resolvedUpd,
    cutOffAt: docCfg.cutOffAt || '',
    periodId: docCfg.periodId || '',
    status: resolvedStatus,
    samplingType: docCfg.samplingType || '',
    zoneFilter: docCfg.zoneFilter || '',
    includeZeroStock: docCfg.includeZeroStock,
    requireTag: !!docCfg.requireTag,
    samplingPercent: docCfg.samplingPercent,
    totalMasterCount: docCfg.totalMasterCount,
    tolerancePercent: getTol(docCfg.tolerancePercent, appState.config.tolerancePercent)
  };

  const modalBodyEl = modal ? modal.querySelector('.modal-body') : null;
  const prevModalScroll = (isSilent && modalBodyEl) ? modalBodyEl.scrollTop : 0;

  renderStoAuditReport('sd-body', _detailRows, _detailMeta, {
    mode: isLive ? 'live' : 'history',
    preserveState: isSilent,
    onRefresh: isLive ? () => openSessionDetail(sessionId, { ...o, live: true, sheetName: resolvedSheet, silentReload: true }) : null,
    onExportPdf: () => exportPdf(_detailRows, _detailMeta),
    onExportExcel: () => exportExcel(_detailRows, _detailMeta),
    onExportReconcile: () => exportErpReconciliationExcel(_detailRows, _detailMeta)
  });

  if (isSilent && modalBodyEl) modalBodyEl.scrollTop = prevModalScroll;

  if (isLive && modal?.classList.contains('open')) {
    _detailPollTimer = setTimeout(() => {
      if (modal.classList.contains('open') && !document.hidden) {
        openSessionDetail(sessionId, { ...o, live: true, sheetName: resolvedSheet, silentReload: true });
      }
    }, 12000);
  }
}

function exportHistorySessionPdf(sessionId) { return exportHistorySession(sessionId, 'pdf'); }
function exportHistorySessionExcel(sessionId) { return exportHistorySession(sessionId, 'excel'); }

// ====== DESKTOP AUDIT REPORT (DIPAKAI BERSAMA: HASIL STO SELESAI & RINCIAN RIWAYAT) ======
const _stoReportRegistry = new Map();

function parseSharedOpsFromNote(calcNote) {
  const raw = String(calcNote || '').trim();
  if (!raw.startsWith('Sesi bersama:')) return { ops: [], cleanNote: raw };
  let body = raw.slice('Sesi bersama:'.length).trim();
  let extraNote = '';
  const parenIdx = body.lastIndexOf('(');
  if (parenIdx > 0 && body.endsWith(')')) {
    extraNote = body.slice(parenIdx + 1, -1).trim();
    body = body.slice(0, parenIdx).trim();
  }
  const ops = [];
  body.split('+').forEach(part => {
    const p = part.trim();
    if (!p) return;
    const m = p.match(/^(.+?)\s+(-?\d+(?:\.\d+)?)$/);
    if (m) ops.push({ op: m[1].trim(), qty: Number(m[2]), ts: '' });
    else ops.push({ op: p, qty: null, ts: '' });
  });
  return { ops, cleanNote: extraNote };
}

function buildStoAuditData(rows, meta) {
  rows = Array.isArray(rows) ? rows : [];
  meta = meta || {};
  const tol = getTol(meta.tolerancePercent, appState.config.tolerancePercent);
  const blindMask = !!meta.blindMask;
  const { gm, batchlessCodes } = ensureGroupCaches(rows);
  const sm = sessionSummary(rows, tol);
  const fallbackOp = String(meta.operator || appState.auth.username || appState.config.username || '').trim();
  const fallbackTs = resolveSessionTs(meta) || meta.updatedAt || meta.date || '';
  const refAgeDate = fallbackTs || meta.cutOffAt || new Date().toISOString();
  const metaSheet = String(meta.sheetName || (appState.currentAccount ? appState.currentAccount.sheetName : '') || '').trim();
  const metaWhLabel = resolveWarehouseLabel(metaSheet, meta.warehouseName || (appState.currentAccount ? appState.currentAccount.name : ''));

  let totalSistem = 0;
  let totalFisik = 0;
  let accurateUnits = 0;
  const units = evalUnits(rows, tol);
  if (!blindMask) {
    units.forEach(u => {
      if (u.counted && (u.c.status === 'match' || u.c.status === 'minor')) accurateUnits++;
    });
  }

  const locMap = new Map();
  const opMap = new Map();
  const sessionTsList = [];

  const items = rows.map((r, idx) => {
    const rawSistem = Number(r.stokSistem) || 0;
    const sistem = blindMask ? null : rawSistem;
    const g = gm.get(gkey(r, batchlessCodes));
    const wg = !!(g && (g.walk || g.batchless));
    const isBatchlessMasterCovered = isBatchlessMasterPlaceholder(r, g);
    const own = hasStokValue(r.stokFisik);
    const isWalkOrBatchCovered = !!(g && (g.walk || isBatchlessMasterCovered));
    const hasValue = own || (isWalkOrBatchCovered && g.counted);
    const fis = own ? Number(r.stokFisik) : (isWalkOrBatchCovered && g.counted ? 0 : null);
    const notFoundAtLoc = !own && !!(g && g.walk) && g.counted && !isBatchlessMasterCovered;

    if (!blindMask) totalSistem += rawSistem;
    if (hasValue && fis !== null) totalFisik += fis;

    let c = null;
    let selisih = null;
    let variancePercent = null;
    let statusKey = blindMask ? (hasValue ? 'blind' : 'pending') : 'pending';
    let needRecount = false;
    if (hasValue && !blindMask) {
      c = wg ? classifyVariance(g.fisik, g.sistem, tol) : classifyVariance(fis, rawSistem, tol);
      selisih = wg ? (fis - rawSistem) : c.selisih;
      variancePercent = c.variancePercent;
      statusKey = c.status;
      needRecount = !!c.needRecount;
    }

    const lkKey = rakKey(r);
    const lkLabel = rakLabel(lkKey);

    let ops = [];
    let records = [];
    let cleanNote = String(r.calcNote || '').trim();
    if (Array.isArray(r.operators) && r.operators.length) {
      const activeOps = r.operators.filter(x => x && !x.del && x.op);
      ops = activeOps.map(x => ({ op: x.op || '', qty: Number(x.qty) || 0, ts: x.ts || '', tagNo: String(x.tagNo || '').trim(), note: String(x.note || '').trim() }));
      records = ops.map(x => ({ ...x, method: 'Sesi Bersama' }));
      const parsed = parseSharedOpsFromNote(cleanNote);
      if (cleanNote.startsWith('Sesi bersama:')) cleanNote = parsed.cleanNote;
    } else if (cleanNote.startsWith('Sesi bersama:')) {
      const parsed = parseSharedOpsFromNote(cleanNote);
      ops = parsed.ops;
      cleanNote = parsed.cleanNote;
      if (ops.length > 1) records = ops.map(x => ({ op: x.op || '', qty: Number(x.qty) || 0, ts: x.ts || '', tagNo: '', note: '', method: 'Sesi Bersama' }));
    } else if (r.countedBy) {
      ops = [{ op: String(r.countedBy).trim(), qty: own ? fis : null, ts: r.countedAt || '' }];
    } else if (own && fallbackOp) {
      ops = [{ op: fallbackOp, qty: fis, ts: r.countedAt || fallbackTs }];
    }
    if (!records.length && own && Array.isArray(r.countRecords) && r.countRecords.length) {
      const validCr = r.countRecords.filter(cr => cr && cr.qty !== undefined && cr.qty !== null && !isNaN(Number(cr.qty)));
      const crSum = validCr.reduce((s, cr) => s + (Number(cr.qty) || 0), 0);
      if (validCr.length && Math.abs(crSum - (fis || 0)) <= 1e-6) {
        records = validCr.map(cr => ({
          op: String(cr.op || r.countedBy || fallbackOp || '').trim(),
          qty: Number(cr.qty) || 0,
          ts: cr.ts || r.countedAt || fallbackTs || '',
          tagNo: String(cr.tagNo || '').trim(),
          note: String(cr.note || '').trim(),
          method: cr.method || 'Mode Jalan'
        }));
        if (!ops.length || (ops.length === 1 && records.length > 1)) {
          ops = records.map(x => ({ op: x.op || fallbackOp || '-', qty: x.qty, ts: x.ts }));
        }
      }
    }

    const explicitTsList = [];
    if (own) {
      if (r.countedAt) explicitTsList.push(r.countedAt);
      if (Array.isArray(r.operators)) r.operators.forEach(x => { if (x && !x.del && x.ts) explicitTsList.push(x.ts); });
      if (Array.isArray(r.countRecords)) r.countRecords.forEach(cr => { if (cr && cr.ts) explicitTsList.push(cr.ts); });
    }
    const countedAt = r.countedAt || (ops.map(x => x.ts).filter(Boolean).sort().pop()) || (own ? fallbackTs : '');
    const opNames = [...new Set(ops.map(x => x.op).filter(Boolean))];
    const isDiff = !blindMask && hasValue && statusKey !== 'match';
    const metaSt = blindMask
      ? (hasValue ? { label: 'Sudah Dihitung (Blind)', color: 'var(--blue)' } : { label: 'Belum dihitung', color: 'var(--tx3)' })
      : (c ? (VARIANCE_META[statusKey] || { label: statusKey, color: 'var(--tx2)' }) : { label: 'Belum dihitung', color: 'var(--tx3)' });

    let locRec = locMap.get(lkKey);
    if (!locRec) {
      locRec = { key: lkKey, label: lkLabel, rowCount: 0, countedCount: 0, diffCount: 0, recountCount: 0, totalSistem: 0, totalFisik: 0, netSelisih: 0, operators: new Set(), tsList: [], lastAt: '' };
      locMap.set(lkKey, locRec);
    }
    locRec.rowCount++;
    if (!blindMask) locRec.totalSistem += rawSistem;
    if (hasValue) {
      locRec.countedCount++;
      locRec.totalFisik += (fis || 0);
      if (!blindMask) locRec.netSelisih += (selisih || 0);
      if (!isBatchlessMasterCovered) {
        if (isDiff) locRec.diffCount++;
        if (needRecount) locRec.recountCount++;
      }
      explicitTsList.forEach(ts => {
        sessionTsList.push(ts);
        locRec.tsList.push(ts);
        if (!locRec.lastAt || String(ts) > String(locRec.lastAt)) locRec.lastAt = ts;
      });
    }
    opNames.forEach(n => locRec.operators.add(n));

    if (own && ops.length) {
      ops.forEach(o => {
        const oname = o.op || fallbackOp || 'Operator';
        let opRec = opMap.get(oname.toLowerCase());
        if (!opRec) {
          opRec = { name: oname, itemCount: 0, totalQty: 0, diffCount: 0, locations: new Set(), tsList: [], lastAt: '' };
          opMap.set(oname.toLowerCase(), opRec);
        }
        opRec.itemCount++;
        opRec.totalQty += (o.qty !== null && o.qty !== undefined && !isNaN(Number(o.qty))) ? Number(o.qty) : (own ? (fis || 0) : 0);
        if (isDiff) opRec.diffCount++;
        opRec.locations.add(lkLabel);
        const explicitOpTs = o.ts || r.countedAt || '';
        if (explicitOpTs) opRec.tsList.push(explicitOpTs);
        const candTs = o.ts || countedAt;
        if (candTs && (!opRec.lastAt || String(candTs) > String(opRec.lastAt))) opRec.lastAt = candTs;
      });
    }

    const multiLocCount = g ? g.rows.length : 1;
    const multiLocSummary = (!blindMask && wg && (multiLocCount > 1 || (g && g.batchless)))
      ? ((g && g.batchless)
        ? `Master tanpa batch · ${g.countedBatchCount ? `${g.countedBatchCount} batch` : `${multiLocCount} baris`} (Total barang: Fisik ${fmtNumId(g.fisik)} / Sistem ${fmtNumId(g.sistem)})`
        : `Tersebar di ${multiLocCount} lokasi (Total kode+batch: Fisik ${fmtNumId(g.fisik)} / Sistem ${fmtNumId(g.sistem)})`)
      : '';

    const rowSheet = String(r.sheetName || metaSheet || '').trim();
    const rowWhLabel = resolveWarehouseLabel(rowSheet, r.warehouseName || metaWhLabel);

    const hay = [
      r['Material Code'], r['Material Name'], r['Spesifikasi'], r['Kategori'], r['Batch'], r.tagNo,
      lkLabel, r.lokasiAsal, r.batchAsal, r.reasonCode, opNames.join(' '), cleanNote, metaSt.label,
      rowWhLabel, rowSheet
    ].filter(Boolean).join(' ').toLowerCase();

    const tglDatangRaw = r['Tanggal Kedatangan'] || '';
    const tglDatang = formatDateOnly(tglDatangRaw);
    const ageDays = calcStockAgeDays(tglDatangRaw, refAgeDate);
    const isAged180 = ageDays !== null && ageDays >= 180;
    const isBigQty = hasValue && fis !== null && fis >= 1000000;
    const hasLedgerRow = (r.stokMaster !== undefined && r.stokMaster !== null) || (Number(r.mutCount || 0) > 0);
    const stokMaster = blindMask ? null : (hasLedgerRow ? (Number(r.stokMaster !== undefined ? r.stokMaster : r['Stok Inventory']) || 0) : rawSistem);
    const mutNet = Number(r.mutNet || 0);
    const postCutOffCount = Number(r.postCutOffCount || 0);

    return {
      no: idx + 1,
      skuKey: gkey(r, batchlessCodes),
      warehouseName: rowWhLabel,
      warehouseLabel: rowWhLabel,
      sheetName: rowSheet,
      kode: String(r['Material Code'] ?? ''),
      nama: String(r['Material Name'] ?? ''),
      spesifikasi: String(r['Spesifikasi'] ?? ''),
      kategori: String(r['Kategori'] ?? ''),
      batch: String(r['Batch'] ?? ''),
      tagNo: String(r.tagNo ?? '').trim(),
      unit: String(r['Unit'] ?? ''),
      supplier: String(r['Supplier'] ?? ''),
      tglDatang,
      ageDays,
      isAged180,
      isBigQty,
      lokasi: String(lkLabel ?? ''),
      lokasiKey: String(lkKey ?? ''),
      lokasiAsal: String(r.lokasiAsal ?? ''),
      batchAsal: String(r.batchAsal ?? ''),
      rakAdded: !!r.rakAdded,
      isNewItem: !!r.isNewItem,
      batchless: !!(g && g.batchless),
      isBatchlessMasterCovered,
      notFoundAtLoc,
      multiLocCount,
      multiLocSummary,
      blindMasked: blindMask,
      sistem,
      stokMaster,
      mutNet,
      mutSummary: String(r.mutSummary || ''),
      postCutOffCount,
      hasLedgerRow,
      hasValue,
      fisik: hasValue ? fis : null,
      selisih,
      variancePercent,
      statusKey,
      statusLabel: metaSt.label,
      statusColor: metaSt.color,
      statusBg: blindMask ? (hasValue ? 'var(--blue-lt)' : 'var(--surface2)') : (c ? (STATUS_BG[statusKey] || 'var(--surface2)') : 'var(--surface2)'),
      isDiff,
      needRecount,
      recounted: !!r.recounted,
      recountedAt: String(r.recountedAt ?? ''),
      recountedBy: String(r.recountedBy ?? ''),
      reasonCode: String(r.reasonCode ?? ''),
      ops,
      records,
      opNames,
      countedAt,
      calcNote: cleanNote,
      hay
    };
  });

  const itemSummaries = units.map((u, uIdx) => {
    const uRows = (u.g && Array.isArray(u.g.rows)) ? u.g.rows : (u.r0 ? [u.r0] : [u.r]);
    const isBatchless = !!(u.g && u.g.batchless);
    const activeRows = uRows.filter(x => hasStokValue(x.stokFisik));
    const refRows = activeRows.length ? activeRows : uRows;
    const batches = [...new Set(refRows.map(x => String(x['Batch'] || '').trim()).filter(Boolean))];
    const locs = [...new Set(refRows.map(x => rakLabel(rakKey(x))).filter(Boolean))];
    const lokasiKeys = [...new Set(uRows.map(x => rakKey(x)).filter(Boolean))];
    const opNames = [...new Set(refRows.flatMap(x => {
      const list = [];
      if (Array.isArray(x.operators)) x.operators.forEach(o => { if (o && o.op) list.push(String(o.op).trim()); });
      if (x.countedBy) String(x.countedBy).split(',').forEach(p => { if (p.trim()) list.push(p.trim()); });
      return list;
    }))];
    if (!opNames.length && u.counted && fallbackOp) opNames.push(fallbackOp);
    const tags = [...new Set(uRows.flatMap(x => parseTagTokens(x.tagNo || '')))];
    const uSis = blindMask ? null : Number(u.r.stokSistem || 0);
    const uFis = u.counted ? Number(u.r.stokFisik || 0) : null;
    const stKey = blindMask ? (u.counted ? 'blind' : 'pending') : (u.counted && u.c ? u.c.status : 'pending');
    const stMeta = blindMask
      ? (u.counted ? { label: 'Sudah Dihitung (Blind)', color: 'var(--blue)' } : { label: 'Belum dihitung', color: 'var(--tx3)' })
      : (u.counted && u.c ? (VARIANCE_META[stKey] || { label: stKey, color: 'var(--tx2)' }) : { label: 'Belum dihitung', color: 'var(--tx3)' });
    const batchLabel = batches.length ? batches.join(', ') : (isBatchless ? 'Tanpa Batch' : '-');
    const locLabel = locs.length ? locs.join(', ') : '-';
    const selVal = (!blindMask && u.counted && u.c) ? u.c.selisih : null;
    const varPct = (!blindMask && u.counted && u.c) ? u.c.variancePercent : null;
    const isUnitDiff = !blindMask && u.counted && stKey !== 'match';
    const unitNeedRecount = !blindMask && u.counted && !!(u.c && u.c.needRecount);
    const batchBreakdown = activeRows
      .filter(x => String(x['Batch'] || '').trim() !== '' || activeRows.length > 1)
      .map(x => `${String(x['Batch'] || 'Tanpa Batch').trim()}${x['Lokasi'] ? ' @' + String(x['Lokasi']).trim() : ''}: ${fmtNumId(Number(x.stokFisik) || 0)}`);
    const sumWhSet = [...new Set(uRows.map(x => resolveWarehouseLabel(x.sheetName || metaSheet, x.warehouseName || metaWhLabel)).filter(Boolean))];
    const sumSheet = uRows.find(x => x && x.sheetName)?.sheetName || metaSheet;
    const sumWhLabel = sumWhSet.join(', ') || metaWhLabel;
    return {
      no: uIdx + 1,
      key: u.g ? u.g.key : gkey(u.r, batchlessCodes),
      warehouseName: sumWhLabel,
      warehouseLabel: sumWhLabel,
      sheetName: sumSheet,
      kode: String(u.r['Material Code'] || ''),
      nama: String(u.r['Material Name'] || ''),
      spesifikasi: String(u.r['Spesifikasi'] || ''),
      kategori: String(u.r['Kategori'] || ''),
      unit: String(u.r['Unit'] || ''),
      batchless: isBatchless,
      walkGroup: !!(u.g && (u.g.walk || u.g.batchless)),
      batches,
      batchCount: batches.length,
      batchLabel,
      batchBreakdown,
      locs,
      lokasiKeys,
      locLabel,
      rowCount: uRows.length,
      countedRowCount: activeRows.length,
      opNames,
      tags,
      blindMasked: blindMask,
      sistem: uSis,
      fisik: uFis,
      hasValue: !!u.counted,
      selisih: selVal,
      variancePercent: varPct,
      statusKey: stKey,
      statusLabel: stMeta.label,
      statusColor: stMeta.color,
      isDiff: isUnitDiff,
      needRecount: unitNeedRecount,
      recounted: !!u.r.recounted,
      reasonCode: String(u.r.reasonCode || ''),
      hay: [
        u.r['Material Code'], u.r['Material Name'], u.r['Spesifikasi'], u.r['Kategori'],
        batchLabel, locLabel, tags.join(' '), opNames.join(' '), stMeta.label, sumWhLabel, sumSheet
      ].filter(Boolean).join(' ').toLowerCase()
    };
  });

  const hasLedgerProjection = !blindMask && items.some(it => it.hasLedgerRow && (it.mutNet !== 0 || it.stokMaster !== it.sistem || it.postCutOffCount > 0));
  let accurateVsMaster = 0;
  let countedMasterUnits = 0;
  if (hasLedgerProjection) {
    const tolVal = getTol(meta.tolerancePercent, appState.config.tolerancePercent);
    evalUnits(rows, tolVal).forEach(u => {
      if (!u.counted) return;
      countedMasterUnits++;
      const unitRows = (u.g && Array.isArray(u.g.rows)) ? u.g.rows : (u.r ? [u.r] : []);
      const mSis = unitRows.reduce((s, r) => s + (Number(r.stokMaster !== undefined ? r.stokMaster : r.stokSistem) || 0), 0);
      const uFis = u.g ? Number(u.g.fisik || 0) : (Number(u.r && u.r.stokFisik) || 0);
      const cm = classifyVariance(uFis, mSis, tolVal);
      if (cm.status === 'match' || cm.status === 'minor') accurateVsMaster++;
    });
  }
  const iraMaster = (!blindMask && countedMasterUnits > 0) ? Math.round((accurateVsMaster / countedMasterUnits) * 1000) / 10 : null;

  const locationSummary = computeRakList(rows).map(k => locMap.get(k)).filter(Boolean).map(locRec => {
    const dur = calcActiveDurationMs(locRec.tsList);
    const avgMsPerItem = (dur.activeMs > 0 && locRec.countedCount > 0) ? Math.round(dur.activeMs / locRec.countedCount) : null;
    return {
      ...locRec,
      activeMs: dur.activeMs,
      durationLabel: formatPaceDurationId(dur.activeMs),
      avgMsPerItem,
      avgPerItemLabel: avgMsPerItem !== null ? formatPaceDurationId(avgMsPerItem) : '–'
    };
  });
  const operatorSummary = [...opMap.values()].map(opRec => {
    const dur = calcActiveDurationMs(opRec.tsList);
    const avgMsPerItem = (dur.activeMs > 0 && opRec.itemCount > 0) ? Math.round(dur.activeMs / opRec.itemCount) : null;
    return {
      ...opRec,
      activeMs: dur.activeMs,
      durationLabel: formatPaceDurationId(dur.activeMs),
      avgMsPerItem,
      avgPerItemLabel: avgMsPerItem !== null ? formatPaceDurationId(avgMsPerItem) : '–'
    };
  }).sort((a, b) => b.itemCount - a.itemCount || String(a.name ?? '').localeCompare(String(b.name ?? '')));

  const counts = {
    all: items.length,
    counted: items.filter(x => x.hasValue).length,
    diff: items.filter(x => x.isDiff).length,
    recount: items.filter(x => x.needRecount).length,
    recountVerified: items.filter(x => x.needRecount && x.recounted).length,
    recountUnverified: items.filter(x => x.needRecount && !x.recounted).length,
    match: items.filter(x => x.hasValue && x.statusKey === 'match').length,
    pending: items.filter(x => !x.hasValue).length,
    tagged: items.filter(x => !!x.tagNo).length,
    aged180: items.filter(x => x.isAged180).length,
    bigQtyCount: items.filter(x => x.isBigQty).length
  };
  const countedLocCount = locationSummary.filter(l => l.countedCount > 0).length;
  const pace = calcCountingPaceMetrics([{
    tsList: sessionTsList,
    itemCount: counts.counted,
    locCount: countedLocCount,
    cutOffAt: meta.cutOffAt || '',
    fallbackEndAt: fallbackTs || ''
  }]);
  const scopeLabel = formatSamplingScope(meta);
  const durationLabel = formatDurationId(meta.cutOffAt, fallbackTs);
  const outSummary = blindMask ? { ...sm, ira: null, needRecount: 0, diffs: [] } : sm;

  return {
    items,
    itemSummaries,
    summary: outSummary,
    accurateUnits,
    hasLedgerProjection,
    iraMaster,
    totalSistem: blindMask ? null : totalSistem,
    totalFisik,
    netSelisih: blindMask ? null : (totalFisik - totalSistem),
    blindMask,
    locationSummary,
    operatorSummary,
    counts,
    pace,
    meta: {
      warehouseName: metaWhLabel || meta.warehouseName || (appState.currentAccount ? appState.currentAccount.name : '-'),
      warehouseLabel: metaWhLabel || '',
      sheetName: metaSheet || (appState.currentAccount ? appState.currentAccount.sheetName : '-'),
      operator: fallbackOp || '-',
      participants: Array.isArray(meta.participants) && meta.participants.length ? meta.participants : operatorSummary.map(o => o.name),
      isShared: !!meta.isShared || operatorSummary.length > 1 || items.some(x => x.ops.length > 1),
      status: meta.status || 'final',
      blindMask,
      updatedAt: fallbackTs,
      cutOffAt: meta.cutOffAt || '',
      periodId: meta.periodId || '',
      samplingType: meta.samplingType || '',
      zoneFilter: meta.zoneFilter || '',
      includeZeroStock: meta.includeZeroStock,
      requireTag: !!meta.requireTag,
      samplingPercent: meta.samplingPercent,
      totalMasterCount: meta.totalMasterCount,
      scopeLabel,
      durationLabel,
      tolerancePercent: tol
    }
  };
}

const _stoSearchTimers = new Map();
function renderStoAuditReport(containerId, rows, meta, callbacks) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const audit = buildStoAuditData(rows, meta);
  const prev = (callbacks && callbacks.preserveState) ? _stoReportRegistry.get(containerId) : null;
  const prevExpanded = (prev && prev.state && prev.state.expandedSkus instanceof Set)
    ? new Set(prev.state.expandedSkus)
    : new Set();
  const state = (prev && prev.state) ? { ...prev.state, expandedSkus: prevExpanded } : {
    tab: 'all',
    lokasi: '',
    operator: '',
    query: '',
    sortBy: 'default',
    sortDir: 'asc',
    limit: 100,
    expandedSkus: new Set()
  };
  if (callbacks && callbacks.preserveState) {
    const liveSearchEl = container.querySelector('[data-sto-search]');
    if (liveSearchEl && document.activeElement === liveSearchEl && state.query !== liveSearchEl.value) {
      state.query = liveSearchEl.value;
    }
  }
  const reg = { audit, state, callbacks: callbacks || {} };
  _stoReportRegistry.set(containerId, reg);
  paintStoAuditReport(containerId);
}

function toggleStoReportSku(containerId, skuKey) {
  const reg = _stoReportRegistry.get(containerId);
  if (!reg || !skuKey) return;
  if (!(reg.state.expandedSkus instanceof Set)) reg.state.expandedSkus = new Set();
  const wasOpen = reg.state.expandedSkus.has(skuKey);
  reg.state.expandedSkus.clear();
  if (!wasOpen) reg.state.expandedSkus.add(skuKey);
  paintStoAuditReport(containerId);
}

function onStoSearchInput(containerId, val) {
  if (!containerId) return;
  const reg = _stoReportRegistry.get(containerId);
  if (!reg) return;
  reg.state.query = val;
  reg.state.limit = 100;
  if (_stoSearchTimers.has(containerId)) clearTimeout(_stoSearchTimers.get(containerId));
  _stoSearchTimers.set(containerId, setTimeout(() => {
    _stoSearchTimers.delete(containerId);
    paintStoAuditReport(containerId);
  }, 160));
}

function updateStoReportState(containerId, patch) {
  const reg = _stoReportRegistry.get(containerId);
  if (!reg) return;
  if (patch && patch.query !== undefined && _stoSearchTimers.has(containerId)) {
    clearTimeout(_stoSearchTimers.get(containerId));
    _stoSearchTimers.delete(containerId);
  }
  Object.assign(reg.state, patch);
  if (patch.tab !== undefined || patch.lokasi !== undefined || patch.operator !== undefined || patch.query !== undefined) {
    reg.state.limit = 100;
  }
  paintStoAuditReport(containerId);
}

function toggleStoReportSort(containerId, col) {
  const reg = _stoReportRegistry.get(containerId);
  if (!reg) return;
  if (reg.state.sortBy === col) {
    reg.state.sortDir = reg.state.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    reg.state.sortBy = col;
    reg.state.sortDir = (col === 'selisih' || col === 'fisik' || col === 'sistem') ? 'desc' : 'asc';
  }
  paintStoAuditReport(containerId);
}

function triggerStoReportAction(containerId, actionKey) {
  const reg = _stoReportRegistry.get(containerId);
  const fn = reg && reg.callbacks ? reg.callbacks[actionKey] : null;
  if (typeof fn === 'function') fn();
}

function handleStoReportClick(el, patchKind) {
  if (!el) return;
  const cid = el.dataset.cid;
  if (!cid) return;
  if (patchKind === 'filter') {
    const field = el.dataset.field;
    const val = el.dataset.val !== undefined ? el.dataset.val : '';
    updateStoReportState(cid, { [field]: val });
  } else if (patchKind === 'reset') {
    updateStoReportState(cid, { lokasi: '', operator: '', query: '' });
  } else if (patchKind === 'limit') {
    updateStoReportState(cid, { limit: Number(el.dataset.val) || 100 });
  } else if (patchKind === 'sort') {
    toggleStoReportSort(cid, el.dataset.sort || 'default');
  } else if (patchKind === 'action') {
    triggerStoReportAction(cid, el.dataset.action || '');
  }
}

function buildTagSpotlightHtml(items, rawQuery, opts) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || !Array.isArray(items) || !items.length) return '';
  const qToks = q.split(/[\s,;]+/).filter(Boolean);
  if (!qToks.length) return '';

  // Hitung jumlah item dengan Kode + Batch + Lokasi sama untuk memberi label urutan (#1/2)
  const binCounts = new Map();
  const binSeen = new Map();
  // Hitung urutan kronologis lintas semua barang di lokasi yang sama (tanpa input tambahan operator)
  const locTimelineMap = new Map();
  items.forEach((it, itemIdx) => {
    if (!it) return;
    const bk = `${String(it.kode || '').trim().toLowerCase()}\u0001${String(it.batch || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || it.lokasi || '').trim().toLowerCase()}`;
    binCounts.set(bk, (binCounts.get(bk) || 0) + 1);
    if (!it.hasValue && !(Array.isArray(it.records) && it.records.length)) return;
    const lk = `${String(it.sheetName || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || it.lokasi || '').trim().toLowerCase()}`;
    if (!lk.endsWith('\u0001')) {
      let arr = locTimelineMap.get(lk);
      if (!arr) { arr = []; locTimelineMap.set(lk, arr); }
      const recsAll = Array.isArray(it.records) ? it.records.filter(Boolean) : [];
      if (recsAll.length > 1) {
        recsAll.forEach((rec, ri) => {
          arr.push({ key: `${itemIdx}::${ri}`, ts: String(rec.ts || it.countedAt || it.sessionUpdatedAt || ''), tag: String(rec.tagNo || ''), kode: String(it.kode || '') });
        });
      } else {
        arr.push({ key: `${itemIdx}::0`, ts: String(it.countedAt || (recsAll[0] && recsAll[0].ts) || it.sessionUpdatedAt || ''), tag: String(it.tagNo || ''), kode: String(it.kode || '') });
      }
    }
  });
  const locOrderLookup = new Map();
  locTimelineMap.forEach(arr => {
    if (arr.length <= 1) return;
    arr.sort((a, b) => {
      if (a.ts && b.ts && a.ts !== b.ts) return a.ts.localeCompare(b.ts);
      if (a.ts && !b.ts) return -1;
      if (!a.ts && b.ts) return 1;
      const tg = a.tag.localeCompare(b.tag, undefined, { numeric: true });
      if (tg !== 0) return tg;
      return a.kode.localeCompare(b.kode, undefined, { numeric: true });
    });
    arr.forEach((entry, i) => {
      locOrderLookup.set(entry.key, { pos: i + 1, total: arr.length });
    });
  });

  // Pecah sub-entri per-tag bila 1 baris gabungan (mis. Sesi Bersama) memiliki >1 tag berbeda
  const expanded = [];
  items.forEach((it, itemIdx) => {
    if (!it) return;
    const bk = `${String(it.kode || '').trim().toLowerCase()}\u0001${String(it.batch || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || it.lokasi || '').trim().toLowerCase()}`;
    const binTotal = binCounts.get(bk) || 1;
    const binPos = (binSeen.get(bk) || 0) + 1;
    binSeen.set(bk, binPos);

    const recs = Array.isArray(it.records) ? it.records.filter(rec => rec && rec.tagNo) : [];
    const allRecs = Array.isArray(it.records) ? it.records.filter(Boolean) : [];
    const matchedRecs = recs.length > 1
      ? recs.filter(rec => {
        const rt = String(rec.tagNo || '').toLowerCase();
        return qToks.every(t => rt.includes(t));
      })
      : [];
    if (matchedRecs.length) {
      matchedRecs.forEach((rec) => {
        const recIdx = recs.indexOf(rec) + 1;
        const origIdx = Math.max(0, allRecs.indexOf(rec));
        const ord = locOrderLookup.get(`${itemIdx}::${origIdx}`) || null;
        expanded.push({
          ...it,
          tagNo: rec.tagNo,
          fisik: Number(rec.qty) || 0,
          hasValue: true,
          opNames: rec.op ? [rec.op] : it.opNames,
          subItemLabel: `Item #${recIdx}/${recs.length}`,
          locPos: ord ? ord.pos : 0,
          locTotal: ord ? ord.total : 1
        });
      });
      return;
    }

    if (!it.tagNo) return;
    const tLow = String(it.tagNo).toLowerCase();
    if (qToks.every(t => tLow.includes(t))) {
      const ord = locOrderLookup.get(`${itemIdx}::0`) || null;
      expanded.push({
        ...it,
        subItemLabel: binTotal > 1 ? `Item #${binPos}/${binTotal}` : '',
        locPos: ord ? ord.pos : 0,
        locTotal: ord ? ord.total : 1
      });
    }
  });

  if (!expanded.length) return '';
  const esc = escapeHtml;
  const showSessionBtn = !!(opts && opts.showSessionBtn);
  const shown = expanded.slice(0, 20);
  const rowsHtml = shown.map(it => {
    const unitTx = it.unit ? ' ' + esc(it.unit) : '';
    const fisTx = it.hasValue ? `${fmtNumId(it.fisik)}${unitTx}` : 'Belum diisi';
    const sisTx = it.blindMasked ? 'Tertutup (Blind)' : `${fmtNumId(it.sistem)}${unitTx}`;
    const opTx = it.opNames && it.opNames.length ? it.opNames.join(', ') : (it.sessionOperator || '');
    const whBadge = (it.warehouseName || it.warehouseLabel || it.sheetName)
      ? whOriginBadgeHtml(it.warehouseLabel || it.warehouseName, it.sheetName, { compact: true })
      : '';
    const metaParts = [
      whBadge,
      `<span class="smp-tag-loc-pill">${esc(it.lokasi || '(Tanpa Lokasi)')}</span>`,
      it.locTotal > 1 && it.locPos > 0 ? `<span class="sto-loc-order-note tnum">Urutan #${it.locPos} dari ${it.locTotal}</span>` : '',
      it.lokasiAsal && it.lokasiAsal !== it.lokasi ? `<span>(asal ${esc(it.lokasiAsal)})</span>` : '',
      it.batch ? `<span>Batch: <b>${esc(it.batch)}</b></span>` : '',
      `<span>Sistem: <b>${sisTx}</b></span>`,
      it.sessionDateLabel ? `<span>Tgl STO: <b>${esc(it.sessionDateLabel)}</b></span>` : '',
      opTx ? `<span>Oleh: ${esc(opTx)}</span>` : ''
    ].filter(Boolean).join('');
    return `<div class="smp-tag-row">
      <div class="smp-tag-row-main">
        <div class="smp-tag-row-top">
          <span class="smp-tag-row-code">${esc(it.kode || '-')}</span>
          <span class="wk-tag-badge">🏷 ${esc(it.tagNo)}</span>
          ${it.subItemLabel ? `<span class="sto-child-part-badge">${esc(it.subItemLabel)}</span>` : ''}
        </div>
        <div class="smp-tag-row-name">${esc(it.nama || '-')}</div>
        ${it.spesifikasi ? `<div class="smp-tag-spek">${esc(it.spesifikasi)}</div>` : ''}
        <div class="smp-tag-row-meta">${metaParts}</div>
      </div>
      <div class="smp-tag-row-side">
        <div class="smp-tag-qty">${fisTx}</div>
        <div class="smp-tag-status" style="color:${it.statusColor}">${esc(it.statusLabel)}</div>
        ${showSessionBtn && it.sessionId ? `<button type="button" class="dash-row-btn" data-act="dash-click" data-kind="openSession" data-val="${esc(it.sessionId)}">Lihat Sesi</button>` : ''}
      </div>
    </div>`;
  }).join('');
  return `<div class="sto-tag-spotlight" role="region" aria-label="Ringkasan kecocokan No Tag STO">
    <div class="sto-tag-spotlight-head">
      <span>🏷 Detail No Tag STO cocok dengan "${esc(String(rawQuery).trim().toUpperCase())}" (${expanded.length})</span>
      ${expanded.length > shown.length ? `<span class="sto-tag-more">Menampilkan ${shown.length} dari ${expanded.length}</span>` : ''}
    </div>
    <div>${rowsHtml}</div>
  </div>`;
}

function paintStoAuditReport(containerId) {
  const container = document.getElementById(containerId);
  const reg = _stoReportRegistry.get(containerId);
  if (!container || !reg) return;
  const { audit, state, callbacks } = reg;
  const { summary: sm, counts, locationSummary, operatorSummary, meta } = audit;
  const blindMask = !!audit.blindMask;

  const activeEl = document.activeElement;
  const preserveSearch = !!(activeEl && activeEl.dataset && activeEl.dataset.stoSearch === containerId);
  const searchSelStart = preserveSearch && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
  const searchSelEnd = preserveSearch && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

  const q = (state.query || '').trim().toLowerCase();
  const filtered = audit.items.filter(it => {
    if (state.tab === 'counted' && !it.hasValue) return false;
    if (state.tab === 'diff' && !it.isDiff) return false;
    if (state.tab === 'recount' && !it.needRecount) return false;
    if (state.tab === 'match' && !(it.hasValue && it.statusKey === 'match')) return false;
    if (state.tab === 'pending' && it.hasValue) return false;
    if (state.tab === 'tagged' && !it.tagNo) return false;
    if (state.lokasi && it.lokasiKey !== state.lokasi) return false;
    if (state.operator && !it.opNames.some(n => n.toLowerCase() === state.operator.toLowerCase())) return false;
    if (q && !it.hay.includes(q)) return false;
    return true;
  });

  const itemsBySku = new Map();
  audit.items.forEach(it => {
    const k = it.skuKey || `${it.kode}|${it.unit}`;
    let arr = itemsBySku.get(k);
    if (!arr) { arr = []; itemsBySku.set(k, arr); }
    arr.push(it);
  });

  const childHitMap = new Map();
  const sumFiltered = (audit.itemSummaries || []).filter(s => {
    if (state.tab === 'counted' && !s.hasValue) return false;
    if (state.tab === 'diff' && !s.isDiff) return false;
    if (state.tab === 'recount' && !s.needRecount) return false;
    if (state.tab === 'match' && !(s.hasValue && s.statusKey === 'match')) return false;
    if (state.tab === 'pending' && s.hasValue) return false;
    if (state.tab === 'tagged' && !s.tags.length) return false;
    if (state.lokasi && !s.lokasiKeys.includes(state.lokasi)) return false;
    if (state.operator && !s.opNames.some(n => n.toLowerCase() === state.operator.toLowerCase())) return false;
    if (q) {
      const kids = itemsBySku.get(s.key) || [];
      const childHit = kids.some(it => it.hay.includes(q));
      const summaryHit = s.hay.includes(q);
      if (!summaryHit && !childHit) return false;
      if (childHit) childHitMap.set(s.key, true);
    }
    return true;
  });

  const sumSorted = sumFiltered.slice();
  if (state.sortBy === 'default') {
    const rank = s => s.needRecount ? 0 : (s.isDiff ? 1 : (s.hasValue ? 2 : 3));
    sumSorted.sort((a, b) => rank(a) - rank(b) || Math.abs(b.selisih || 0) - Math.abs(a.selisih || 0) || a.no - b.no);
  } else {
    const dir = state.sortDir === 'asc' ? 1 : -1;
    sumSorted.sort((a, b) => {
      if (state.sortBy === 'material') return dir * (`${a.kode ?? ''} ${a.nama ?? ''}`).localeCompare(`${b.kode ?? ''} ${b.nama ?? ''}`);
      if (state.sortBy === 'lokasi') return dir * String(a.locLabel ?? '').localeCompare(String(b.locLabel ?? ''), undefined, { numeric: true });
      if (state.sortBy === 'sistem') return dir * ((a.sistem ?? -1) - (b.sistem ?? -1));
      if (state.sortBy === 'fisik') return dir * ((a.fisik ?? -1) - (b.fisik ?? -1));
      if (state.sortBy === 'selisih') return dir * (Math.abs(a.selisih || 0) - Math.abs(b.selisih || 0));
      return a.no - b.no;
    });
  }

  const sumShown = sumSorted.slice(0, state.limit);
  const iraCls = blindMask ? 'ira-blind' : (sm.ira >= 98 ? 'ira-good' : (sm.ira >= 90 ? 'ira-warn' : 'ira-bad'));
  const isLive = meta.status === 'draft' || meta.status === 'shared' || callbacks.mode === 'live';
  const netPlain = (audit.netSelisih !== null && !blindMask)
    ? formatVariancePlain(audit.netSelisih, '', audit.netSelisih === 0 ? 'match' : 'diff')
    : '';
  const whoSummary = meta.participants.length ? meta.participants.join(', ') : meta.operator;
  const whenStr = meta.updatedAt ? fmtTs(meta.updatedAt) : new Date().toLocaleString('id-ID');

  const sortArrow = (col) => state.sortBy === col ? (state.sortDir === 'asc' ? ' ↑' : ' ↓') : '';
  const esc = escapeHtml;
  const eid = esc(containerId);

  const locRowsHtml = locationSummary.length ? locationSummary.map(loc => {
    const isAct = state.lokasi === loc.key;
    const diffTx = blindMask ? `${loc.countedCount}/${loc.rowCount} dihitung` : (loc.diffCount ? `${loc.diffCount} selisih` : 'Sesuai semua');
    const opsTx = loc.operators.size ? [...loc.operators].join(', ') : 'Belum ada hitungan';
    const netPlainLoc = formatVariancePlain(loc.netSelisih, '', loc.netSelisih === 0 ? 'match' : 'diff');
    const locPaceTx = loc.activeMs > 0
      ? ` · Durasi ${esc(loc.durationLabel)} (~${esc(loc.avgPerItemLabel)}/item)`
      : (loc.lastAt ? ` · ${esc(fmtShortTime(loc.lastAt))}` : '');
    return `
      <button type="button" class="sto-rpt-panel-row ${isAct ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="lokasi" data-val="${esc(isAct ? '' : loc.key)}">
        <div class="sto-rpt-panel-main">
          <div class="sto-rpt-panel-name">${esc(loc.label)}</div>
          <div class="sto-rpt-panel-detail">${blindMask ? esc(diffTx) : `${loc.countedCount}/${loc.rowCount} item · ${esc(diffTx)}`} · Oleh: ${esc(opsTx)}${locPaceTx}</div>
        </div>
        <div class="sto-rpt-panel-num">
          <b>${blindMask ? `${fmtNumId(loc.totalFisik)} / Tertutup` : `${fmtNumId(loc.totalFisik)} / ${fmtNumId(loc.totalSistem)}`}</b>
          <span style="color:${blindMask || loc.netSelisih === 0 ? 'var(--tx3)' : (loc.netSelisih > 0 ? 'var(--blue)' : 'var(--warn)')}">${blindMask ? 'Sistem tertutup' : esc(netPlainLoc)}</span>
        </div>
      </button>`;
  }).join('') : `<div style="padding:16px;font-size:12.5px;color:var(--tx3)">Tidak ada data lokasi.</div>`;

  const opRowsHtml = operatorSummary.length ? operatorSummary.map(op => {
    const isAct = state.operator.toLowerCase() === op.name.toLowerCase();
    const locsArr = [...op.locations];
    const locPreview = locsArr.length > 3 ? `${locsArr.slice(0, 3).join(', ')} (+${locsArr.length - 3} rak)` : locsArr.join(', ');
    const lastTx = fmtShortTime(op.lastAt);
    const opPaceTx = op.activeMs > 0 ? ` · ~${esc(op.avgPerItemLabel)}/item` : '';
    return `
      <button type="button" class="sto-rpt-panel-row ${isAct ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="operator" data-val="${esc(isAct ? '' : op.name)}">
        <div class="sto-rpt-panel-main">
          <div class="sto-rpt-panel-name">${esc(op.name)}</div>
          <div class="sto-rpt-panel-detail">${locsArr.length} lokasi (${esc(locPreview || '-')})${opPaceTx}${lastTx ? ' · Terakhir ' + esc(lastTx) : ''}</div>
        </div>
        <div class="sto-rpt-panel-num">
          <b>${op.itemCount} item</b>
          <span>Total fisik ${fmtNumId(op.totalQty)}${op.diffCount ? ' · ' + op.diffCount + ' selisih' : ''}</span>
        </div>
      </button>`;
  }).join('') : `<div style="padding:16px;font-size:12.5px;color:var(--tx3)">Belum ada item yang dihitung oleh operator.</div>`;

  const locOptionsHtml = `<option value="">Semua Lokasi (${locationSummary.length})</option>` +
    locationSummary.map(l => `<option value="${esc(l.key)}" ${state.lokasi === l.key ? 'selected' : ''}>${esc(l.label)} (${l.rowCount})</option>`).join('');

  const activeFilterChips = [];
  if (state.lokasi) activeFilterChips.push(`Lokasi: <b>${esc(rakLabel(state.lokasi))}</b>`);
  if (state.operator) activeFilterChips.push(`Operator: <b>${esc(state.operator)}</b>`);
  if (q) activeFilterChips.push(`Cari: <b>"${esc(state.query)}"</b>`);
  const activeFilterBar = activeFilterChips.length ? `
    <div class="sto-rpt-active-bar">
      <span>Filter aktif: ${activeFilterChips.join(' · ')} (${sumSorted.length} barang ditemukan)</span>
      <button type="button" class="btn btn-secondary btn-sm" data-act="sto-rpt-click" data-patch="reset" data-cid="${eid}">Reset Filter</button>
    </div>` : '';

  const renderOpCell = (it) => {
    if (!it.hasValue) return `<span style="color:var(--tx3)">Belum dihitung</span>`;
    const timeTx = it.countedAt ? (fmtShortTime(it.countedAt) || fmtTs(it.countedAt)) : '';
    let whoHtml = '';
    if (it.ops.length > 1) {
      whoHtml = `<div><strong>${esc(it.ops.map(o => `${o.op}${o.qty !== null ? ' ' + fmtNumId(o.qty) : ''}`).join(' + '))}</strong></div>`;
    } else if (it.ops.length === 1) {
      whoHtml = `<div><strong>${esc(it.ops[0].op)}</strong></div>`;
    } else {
      whoHtml = `<div><strong>${esc(meta.operator)}</strong></div>`;
    }
    const whenSub = timeTx ? `<div class="sto-rpt-sub tnum">${esc(timeTx)}</div>` : '';
    return whoHtml + whenSub;
  };

  const renderLocCell = (it) => {
    const tags = [];
    if (it.lokasiAsal && it.lokasiAsal !== it.lokasi) tags.push(`Pindah dari ${esc(it.lokasiAsal)}`);
    if (it.rakAdded) tags.push(it.batchless ? 'Rincian batch fisik' : 'Temuan lokasi baru');
    if (it.isNewItem) tags.push('Item baru');
    if (it.isBatchlessMasterCovered) tags.push('Master tanpa batch (digabung ke rincian batch)');
    else if (it.notFoundAtLoc) tags.push('Tidak ditemukan di rak ini');
    if (it.multiLocSummary) tags.push(esc(it.multiLocSummary));
    const whBadge = (it.warehouseLabel || it.sheetName)
      ? `<div style="margin-top:3px">${whOriginBadgeHtml(it.warehouseLabel || meta.warehouseLabel, it.sheetName || meta.sheetName, { compact: true })}</div>`
      : '';
    return `<div style="font-weight:700">${esc(it.lokasi)}</div>${whBadge}${tags.length ? `<div class="sto-rpt-sub">${tags.join(' · ')}</div>` : ''}`;
  };

  const getChildRowsForSku = (skuKey) => {
    const kids = itemsBySku.get(skuKey) || [];
    return kids.filter(it => {
      if (state.lokasi && it.lokasiKey !== state.lokasi) return false;
      if (state.operator && !it.opNames.some(n => n.toLowerCase() === state.operator.toLowerCase())) return false;
      return true;
    });
  };

  const renderChildTableHtml = (s, kids) => {
    const binTotals = new Map();
    const binSeen = new Map();
    kids.forEach(it => {
      const bk = `${String(it.batch || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || '').trim().toLowerCase()}`;
      binTotals.set(bk, (binTotals.get(bk) || 0) + 1);
    });
    let totalDetailLines = 0;
    const childRows = kids.map(it => {
      const bk = `${String(it.batch || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || '').trim().toLowerCase()}`;
      const binTot = binTotals.get(bk) || 1;
      const binPos = (binSeen.get(bk) || 0) + 1;
      binSeen.set(bk, binPos);
      const unitTx = it.unit ? ' ' + esc(it.unit) : '';
      const selTx = (blindMask || !it.hasValue || it.selisih === null)
        ? (blindMask && it.hasValue ? 'Tertutup' : '–')
        : formatVariancePlain(it.selisih, it.unit, it.statusKey);
      const pctTx = (blindMask || !it.hasValue || it.variancePercent === null || it.statusKey === 'match') ? '' : `${it.variancePercent.toFixed(1)}%`;
      const noteParts = [];
      if (it.recounted) noteParts.push(`✓ Hitung ulang${it.recountedBy ? ' (' + esc(it.recountedBy) + ')' : ''}`);
      if (it.reasonCode) noteParts.push(`Alasan: ${esc(it.reasonCode)}`);
      if (it.calcNote) noteParts.push(esc(it.calcNote));
      const rowHit = q && it.hay.includes(q);
      const recs = (Array.isArray(it.records) && it.records.length > 1) ? it.records : null;

      const fmtStackCell = (parts) => parts.map((p, idx) => idx === 0 ? `<div>${p}</div>` : `<div class="sto-rpt-sub">${p}</div>`).join('');

      if (recs) {
        totalDetailLines += recs.length;
        const rSpan = recs.length;
        return recs.map((rec, rIdx) => {
          const recBatchParts = [];
          if (binTot > 1) recBatchParts.push(`<span class="sto-child-part-badge">Baris #${binPos}/${binTot} · Item #${rIdx + 1}</span>`);
          else recBatchParts.push(`<span class="sto-child-part-badge">Item #${rIdx + 1}/${rSpan}</span>`);
          recBatchParts.push(it.batch ? `<b>${esc(it.batch)}</b>` : '<span style="color:var(--tx3)">Tanpa Batch</span>');
          if (rec.tagNo) recBatchParts.push(`<span class="wk-tag-badge">🏷 ${esc(rec.tagNo)}</span>`);
          else if (rIdx === 0 && it.tagNo) recBatchParts.push(`<span class="wk-tag-badge">🏷 ${esc(it.tagNo)}</span>`);
          if (rIdx === 0 && it.batchAsal && it.batchAsal !== it.batch) recBatchParts.push(`Asal: ${esc(it.batchAsal)}`);
          if (rIdx === 0 && it.ageDays !== null) recBatchParts.push(`<span style="${it.isAged180 ? 'color:var(--warn);font-weight:700' : ''}">Umur ${it.ageDays}h${it.isAged180 ? ' (Stok Lama)' : ''}</span>`);
          const recOpTime = rec.ts ? fmtShortTime(rec.ts) : '';
          const recMethodTx = rec.method ? esc(rec.method) : '';
          const recNoteTx = rec.note ? `<div class="sto-rpt-sub">${esc(rec.note)}</div>` : '';
          const trCls = [rIdx > 0 ? 'sto-child-split-sub' : ''].filter(Boolean).join(' ');
          return `<tr${trCls ? ` class="${trCls}"` : ''}${rowHit ? ' style="background:var(--warn-lt)"' : ''}>
            <td>${fmtStackCell(recBatchParts)}</td>
            ${rIdx === 0 ? `<td rowspan="${rSpan}">${renderLocCell(it)}</td>` : ''}
            <td>
              <div style="font-weight:700;color:var(--tx)">${esc(rec.op || '-')}</div>
              ${(recOpTime || recMethodTx) ? `<div class="sto-rpt-sub">${[recOpTime, recMethodTx].filter(Boolean).join(' · ')}</div>` : ''}
            </td>
            ${rIdx === 0 ? `<td class="num" rowspan="${rSpan}">${blindMask ? '<span style="color:var(--tx3)">Tertutup</span>' : `${fmtNumId(it.sistem)}${unitTx}`}</td>` : ''}
            <td class="num" style="font-weight:800">
              <div>${fmtNumId(rec.qty)}${unitTx}</div>
              ${rIdx === 0 ? `<div class="sto-rpt-sub">Total: ${fmtNumId(it.fisik)}${unitTx}</div>` : ''}
            </td>
            ${rIdx === 0 ? `<td class="num" rowspan="${rSpan}" style="font-weight:800;color:${it.statusColor}"><div>${esc(selTx)}</div>${pctTx ? `<div class="sto-rpt-sub">${esc(pctTx)}</div>` : ''}</td>` : ''}
            <td>
              ${rIdx === 0 ? `<div class="sto-rpt-status-tx" style="color:${it.statusColor}">${esc(it.statusLabel)}</div>${noteParts.length ? `<div class="sto-rpt-sub">${noteParts.join(' · ')}</div>` : ''}` : ''}
              ${recNoteTx}
            </td>
          </tr>`;
        }).join('');
      }

      totalDetailLines += 1;
      const bParts = [];
      if (binTot > 1) bParts.push(`<span class="sto-child-part-badge">Item #${binPos}/${binTot}</span>`);
      bParts.push(it.batch ? `<b>${esc(it.batch)}</b>` : '<span style="color:var(--tx3)">Tanpa Batch</span>');
      if (it.tagNo) bParts.push(`<span class="wk-tag-badge">🏷 ${esc(it.tagNo)}</span>`);
      if (it.batchAsal && it.batchAsal !== it.batch) bParts.push(`Asal: ${esc(it.batchAsal)}`);
      if (it.ageDays !== null) bParts.push(`<span style="${it.isAged180 ? 'color:var(--warn);font-weight:700' : ''}">Umur ${it.ageDays}h${it.isAged180 ? ' (Stok Lama)' : ''}</span>`);
      return `<tr${rowHit ? ' style="background:var(--warn-lt)"' : ''}>
        <td>${fmtStackCell(bParts)}</td>
        <td>${renderLocCell(it)}</td>
        <td>${renderOpCell(it)}</td>
        <td class="num">${blindMask ? '<span style="color:var(--tx3)">Tertutup</span>' : `${fmtNumId(it.sistem)}${unitTx}`}</td>
        <td class="num" style="font-weight:800">${it.hasValue ? `${fmtNumId(it.fisik)}${unitTx}` : '–'}</td>
        <td class="num" style="font-weight:800;color:${it.statusColor}">
          <div>${esc(selTx)}</div>
          ${pctTx ? `<div class="sto-rpt-sub">${esc(pctTx)}</div>` : ''}
        </td>
        <td>
          <div class="sto-rpt-status-tx" style="color:${it.statusColor}">${esc(it.statusLabel)}</div>
          ${noteParts.length ? `<div class="sto-rpt-sub">${noteParts.join(' · ')}</div>` : ''}
        </td>
      </tr>`;
    }).join('');
    const countLabel = totalDetailLines > kids.length
      ? `${kids.length} baris · ${totalDetailLines} rincian item`
      : `${kids.length} baris`;
    const drawerWhBadge = (s.warehouseLabel || meta.warehouseLabel || meta.sheetName)
      ? whOriginBadgeHtml(s.warehouseLabel || meta.warehouseLabel, s.sheetName || meta.sheetName, { compact: true, prefix: 'Gudang: ' })
      : '';
    return `<div class="sto-sku-drawer">
      <div class="sto-sku-drawer-head">
        <span>Rincian Batch &amp; Lokasi untuk <b>${esc(s.kode || s.nama)}</b> (${countLabel})</span>
        ${drawerWhBadge}
      </div>
      <table class="sto-sku-child-table">
        <thead>
          <tr>
            <th>Batch &amp; Tag</th>
            <th>Lokasi</th>
            <th>Petugas &amp; Waktu</th>
            <th class="num">Sistem</th>
            <th class="num">Fisik</th>
            <th class="num">Selisih</th>
            <th>Status &amp; Catatan</th>
          </tr>
        </thead>
        <tbody>${childRows}</tbody>
      </table>
    </div>`;
  };

  const renderChildMobCardsHtml = (kids) => {
    const binTotals = new Map();
    const binSeen = new Map();
    kids.forEach(it => {
      const bk = `${String(it.batch || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || '').trim().toLowerCase()}`;
      binTotals.set(bk, (binTotals.get(bk) || 0) + 1);
    });
    return kids.map(it => {
      const bk = `${String(it.batch || '').trim().toLowerCase()}\u0001${String(it.lokasiKey || '').trim().toLowerCase()}`;
      const binTot = binTotals.get(bk) || 1;
      const binPos = (binSeen.get(bk) || 0) + 1;
      binSeen.set(bk, binPos);
      const unitTx = it.unit ? ' ' + esc(it.unit) : '';
      const selTx = (blindMask || !it.hasValue || it.selisih === null)
        ? (blindMask && it.hasValue ? 'Tertutup' : '–')
        : formatVariancePlain(it.selisih, it.unit, it.statusKey);
      const opsTx = it.ops.length > 1
        ? it.ops.map(o => `${o.op}${o.qty !== null ? ' ' + fmtNumId(o.qty) : ''}`).join(' + ')
        : (it.opNames.join(', ') || (it.hasValue ? meta.operator : 'Belum dihitung'));
      const timeTx = it.countedAt ? fmtShortTime(it.countedAt) : '';
      const flags = [];
      if (it.lokasiAsal && it.lokasiAsal !== it.lokasi) flags.push(`Pindah dari ${it.lokasiAsal}`);
      if (it.rakAdded) flags.push(it.batchless ? 'Rincian batch fisik' : 'Temuan lokasi baru');
      if (it.isNewItem) flags.push('Item baru');
      if (it.isBatchlessMasterCovered) flags.push('Master tanpa batch (digabung ke rincian batch)');
      const extraTx = [it.recounted ? '✓ Hitung ulang' : '', it.reasonCode ? 'Alasan: ' + it.reasonCode : '', it.calcNote || ''].filter(Boolean).join(' · ');
      const recs = (Array.isArray(it.records) && it.records.length > 1) ? it.records : null;
      const recsMobHtml = recs ? `<div class="sto-sum-mchild-recs">${recs.map((rec, rIdx) => {
        const lbl = [
          `#${rIdx + 1}`,
          rec.tagNo ? `Tag ${rec.tagNo}` : '',
          rec.op || '-',
          rec.ts ? fmtShortTime(rec.ts) : ''
        ].filter(Boolean).join(' · ');
        return `<div class="sto-sum-mchild-rec"><span>${esc(lbl)}</span><strong>${fmtNumId(rec.qty)}${unitTx}</strong></div>`;
      }).join('')}</div>` : '';
      const ordBadge = binTot > 1 ? `<span class="sto-child-part-badge">Item #${binPos}/${binTot}</span>` : '';
      const childWhBadge = (it.warehouseLabel || meta.warehouseLabel || meta.sheetName)
        ? whOriginBadgeHtml(it.warehouseLabel || meta.warehouseLabel, it.sheetName || meta.sheetName, { compact: true })
        : '';
      return `<div class="sto-sum-mchild">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
          <div style="min-width:0;flex:1">
            <div style="font-weight:700;color:var(--tx)">${ordBadge}${esc(it.lokasi)}${it.batch ? ' · Batch ' + esc(it.batch) : ' · Tanpa Batch'}</div>
            ${(childWhBadge || it.tagNo) ? `<div class="mcard-wh-row">${childWhBadge}${it.tagNo ? `<span class="wk-tag-badge">🏷 ${esc(it.tagNo)}</span>` : ''}</div>` : ''}
            ${flags.length ? `<div class="sto-rpt-sub">${esc(flags.join(' · '))}</div>` : ''}
            <div class="sto-rpt-sub">${esc(opsTx)}${timeTx ? ' · ' + esc(timeTx) : ''} · ${blindMask ? 'Sistem <strong>Tertutup</strong>' : `Sistem <strong>${fmtNumId(it.sistem)}</strong>`} → ${recs ? 'Total Fisik' : 'Fisik'} <strong>${it.hasValue ? fmtNumId(it.fisik) : '–'}</strong></div>
            ${recsMobHtml}
            ${extraTx ? `<div class="sto-rpt-sub">${esc(extraTx)}</div>` : ''}
          </div>
          <div style="text-align:right;flex-shrink:0">
            <div style="font-weight:800;color:${it.statusColor}">${esc(selTx)}</div>
            <div class="sto-rpt-status-tx" style="color:${it.statusColor}">${esc(it.statusLabel)}</div>
          </div>
        </div>
      </div>`;
    }).join('');
  };

  const rptTagSpotlightHtml = buildTagSpotlightHtml(filtered, state.query, { showSessionBtn: false });

  const sumDeskRows = sumShown.length ? sumShown.map((s, idx) => {
    const unitTx = s.unit ? ' ' + esc(s.unit) : '';
    const selTx = (blindMask || !s.hasValue || s.selisih === null)
      ? (blindMask && s.hasValue ? 'Tertutup' : '–')
      : formatVariancePlain(s.selisih, s.unit, s.statusKey);
    const pctTx = (!blindMask && s.hasValue && s.variancePercent !== null && s.statusKey !== 'match') ? `${s.variancePercent.toFixed(1)}%` : '';
    const isHit = !!(q && childHitMap.get(s.key));
    const isExpanded = !!(state.expandedSkus && state.expandedSkus.has(s.key)) || isHit;
    const kids = isExpanded ? getChildRowsForSku(s.key) : [];
    const rowCls = ['sto-sum-row', isExpanded ? 'is-open' : '', isHit ? 'is-search-hit' : ''].filter(Boolean).join(' ');
    const batchSummary = s.batchCount > 1
      ? `${s.batchCount} batch · ${s.locLabel}`
      : `${s.batchLabel} · ${s.locLabel}`;
    return `<tr class="${rowCls}" data-sku-key="${esc(s.key)}">
      <td class="num" style="color:var(--tx3)">${idx + 1}</td>
      <td>
        <button type="button" class="sto-sku-btn" data-act="sto-rpt-toggle-sku" data-cid="${eid}" data-key="${esc(s.key)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
          <span class="sto-sku-chev" aria-hidden="true">▸</span>
          <span style="min-width:0;flex:1">
            <div class="sto-rpt-code">${esc(s.kode || '-')}</div>
            <div class="sto-rpt-name">${esc(s.nama || '-')}</div>
            ${s.spesifikasi ? `<div class="sto-rpt-sub">${esc(s.spesifikasi)}</div>` : ''}
          </span>
        </button>
      </td>
      <td>
        <div style="font-weight:700">${esc(batchSummary)}</div>
        ${(s.warehouseLabel || meta.warehouseLabel || meta.sheetName) ? `<div class="mcard-wh-row">${whOriginBadgeHtml(s.warehouseLabel || meta.warehouseLabel, s.sheetName || meta.sheetName, { compact: true })}</div>` : ''}
        <div class="sto-rpt-sub">${s.rowCount} rincian lokasi/batch · Ketuk untuk ${isExpanded ? 'tutup' : 'buka'}</div>
      </td>
      <td class="num">${blindMask ? '<span style="color:var(--tx3)">Tertutup</span>' : `${fmtNumId(s.sistem)}${unitTx}`}</td>
      <td class="num" style="font-weight:800">${s.hasValue ? `${fmtNumId(s.fisik)}${unitTx}` : '–'}</td>
      <td class="num" style="font-weight:800;color:${s.statusColor}">
        <div>${esc(selTx)}</div>
        ${pctTx ? `<div class="sto-rpt-sub">${esc(pctTx)}</div>` : ''}
      </td>
      <td><div class="sto-rpt-status-tx" style="color:${s.statusColor}">${esc(s.statusLabel)}</div></td>
    </tr>${isExpanded ? `<tr class="sto-sku-detail-row"><td colspan="7">${renderChildTableHtml(s, kids)}</td></tr>` : ''}`;
  }).join('') : `<tr><td colspan="7" style="text-align:center;padding:24px 16px;color:var(--tx3)">Tidak ada barang yang cocok dengan filter saat ini.</td></tr>`;

  const sumMobCards = sumShown.length ? sumShown.map(s => {
    const unitTx = s.unit ? ' ' + esc(s.unit) : '';
    const selTx = (blindMask || !s.hasValue || s.selisih === null)
      ? (blindMask && s.hasValue ? 'Blind' : '–')
      : formatVariancePlain(s.selisih, s.unit, s.statusKey);
    const isHit = !!(q && childHitMap.get(s.key));
    const isExpanded = !!(state.expandedSkus && state.expandedSkus.has(s.key)) || isHit;
    const kids = isExpanded ? getChildRowsForSku(s.key) : [];
    const cardCls = ['sto-sum-mcard', isExpanded ? 'is-open' : '', isHit ? 'is-search-hit' : ''].filter(Boolean).join(' ');
    return `<div class="${cardCls}" data-sku-key="${esc(s.key)}">
      <button type="button" class="sto-sum-mbtn" data-act="sto-rpt-toggle-sku" data-cid="${eid}" data-key="${esc(s.key)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
        <div class="sto-sum-mmain">
          <span class="sto-sku-chev" aria-hidden="true">▸</span>
          <div style="min-width:0;flex:1">
            <div class="sto-rpt-code">${esc(s.kode || '-')}</div>
            <div class="sto-rpt-name">${esc(s.nama || '-')}</div>
            ${(s.warehouseLabel || meta.warehouseLabel || meta.sheetName) ? `<div class="mcard-wh-row">${whOriginBadgeHtml(s.warehouseLabel || meta.warehouseLabel, s.sheetName || meta.sheetName, { compact: true })}</div>` : ''}
            <div class="sto-rpt-sub">${esc(s.batchLabel)} · ${esc(s.locLabel)} (${s.rowCount} baris)</div>
            <div class="sto-rpt-sub">${blindMask ? 'Sistem <strong>Tertutup</strong>' : `Sistem <strong>${fmtNumId(s.sistem)}${unitTx}</strong>`} → Fisik <strong>${s.hasValue ? `${fmtNumId(s.fisik)}${unitTx}` : '–'}</strong></div>
          </div>
        </div>
        <div class="sto-sum-mright">
          <div style="font-weight:800;color:${s.statusColor}">${esc(selTx)}</div>
          <div class="sto-rpt-status-tx" style="color:${s.statusColor}">${esc(s.statusLabel)}</div>
        </div>
      </button>
      ${isExpanded ? `<div class="sto-sum-mdrawer">${renderChildMobCardsHtml(kids)}</div>` : ''}
    </div>`;
  }).join('') : `<div style="padding:20px 14px;text-align:center;color:var(--tx3)">Tidak ada barang yang cocok dengan filter saat ini.</div>`;

  const hasMore = sumSorted.length > sumShown.length;
  const nextLimit = Math.min(sumSorted.length, sumShown.length + 100);
  const footHtml = `
    <div class="sto-sum-foot">
      <span>Menampilkan <b class="tnum">${sumShown.length}</b> dari <b class="tnum">${sumSorted.length}</b> barang (SKU)${sumSorted.length !== (audit.itemSummaries || []).length ? ` · disaring dari ${(audit.itemSummaries || []).length} total` : ''}</span>
      ${hasMore ? `<button type="button" class="btn btn-secondary btn-sm" style="width:auto;margin-top:0" data-act="sto-rpt-click" data-patch="limit" data-cid="${eid}" data-val="${nextLimit}">Muat ${Math.min(100, sumSorted.length - sumShown.length)} lagi (${sumSorted.length - sumShown.length} tersisa)</button>` : ''}
    </div>`;

  const skuSummarySectionHtml = `
    <div class="sto-sum-card">
      <div class="sto-sum-head">
        <div class="sto-sum-title">
          <span>Ringkasan Evaluasi per Barang (SKU)</span>
          <span class="sto-sum-sub">${sumSorted.length} barang · Klik barang untuk melihat rincian batch &amp; rak</span>
        </div>
      </div>
      <div class="mobile-cards-wrap">${sumMobCards}</div>
      <div class="desktop-table-wrap">
        <div class="data-table-scroll" style="border:none;border-radius:0;box-shadow:none">
          <table class="sto-sum-table">
            <thead>
              <tr>
                <th class="num" style="width:42px">No</th>
                <th class="sortable" aria-sort="${state.sortBy === 'material' ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="sto-rpt-click" data-patch="sort" data-cid="${eid}" data-sort="material">Barang (SKU)${sortArrow('material')}</button></th>
                <th class="sortable" aria-sort="${state.sortBy === 'lokasi' ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="sto-rpt-click" data-patch="sort" data-cid="${eid}" data-sort="lokasi">Batch Tercatat &amp; Lokasi${sortArrow('lokasi')}</button></th>
                <th class="num sortable" aria-sort="${state.sortBy === 'sistem' ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="sto-rpt-click" data-patch="sort" data-cid="${eid}" data-sort="sistem">Total Sistem${sortArrow('sistem')}</button></th>
                <th class="num sortable" aria-sort="${state.sortBy === 'fisik' ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="sto-rpt-click" data-patch="sort" data-cid="${eid}" data-sort="fisik">Total Fisik${sortArrow('fisik')}</button></th>
                <th class="num sortable" aria-sort="${state.sortBy === 'selisih' ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort-btn" data-act="sto-rpt-click" data-patch="sort" data-cid="${eid}" data-sort="selisih">Selisih${sortArrow('selisih')}</button></th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>${sumDeskRows}</tbody>
          </table>
        </div>
      </div>
      ${footHtml}
    </div>`;

  const actionBtns = [
    callbacks.onRefresh ? `<button type="button" class="btn btn-secondary btn-sm" data-act="sto-rpt-click" data-patch="action" data-cid="${eid}" data-action="onRefresh">Segarkan Data</button>` : '',
    callbacks.onExportPdf ? `<button type="button" class="btn btn-primary btn-sm" data-act="sto-rpt-click" data-patch="action" data-cid="${eid}" data-action="onExportPdf">Export PDF</button>` : '',
    callbacks.onExportExcel ? `<button type="button" class="btn btn-secondary btn-sm" data-act="sto-rpt-click" data-patch="action" data-cid="${eid}" data-action="onExportExcel">Export Excel</button>` : '',
    callbacks.onExportReconcile ? `<button type="button" class="btn btn-secondary btn-sm" data-act="sto-rpt-click" data-patch="action" data-cid="${eid}" data-action="onExportReconcile">Rekonsiliasi ERP</button>` : '',
    callbacks.onNewSession ? `<button type="button" class="btn btn-secondary btn-sm" data-act="sto-rpt-click" data-patch="action" data-cid="${eid}" data-action="onNewSession">Mulai Sesi Baru</button>` : '',
    callbacks.onHome ? `<button type="button" class="btn btn-ghost btn-sm" data-act="sto-rpt-click" data-patch="action" data-cid="${eid}" data-action="onHome">Ke Beranda</button>` : ''
  ].filter(Boolean).join('');

  const heroInnerHtml = `
    <div class="sto-rpt-hero">
      <div class="sto-rpt-head-top">
        <div style="min-width:0;flex:1">
          <div class="sto-rpt-kicker ${isLive ? 'warn' : ''}">
            ${isLive ? SVG.warn : SVG.check} ${isLive ? 'STO Sedang Berjalan (Live)' : 'Laporan Hasil STO · Selesai'}${meta.isShared ? ' · Hitung Bersama' : (isLive ? ' · Draft' : '')}
          </div>
          <div class="sto-rpt-title">${esc(meta.warehouseName)}${meta.sheetName && meta.sheetName !== meta.warehouseName ? ` (${esc(meta.sheetName)})` : ''}</div>
          <div class="sto-rpt-meta">
            <span><b>Gudang:</b> ${esc(meta.warehouseLabel || meta.warehouseName || '-')}${(meta.sheetName && meta.sheetName !== '-' && meta.sheetName !== (meta.warehouseLabel || meta.warehouseName)) ? ` (${esc(meta.sheetName)})` : ''}</span>
            <span class="sto-rpt-meta-sep" aria-hidden="true">·</span>
            <span><b>Dimana:</b> ${locationSummary.length} lokasi rak</span>
            <span class="sto-rpt-meta-sep" aria-hidden="true">·</span>
            <span><b>Siapa:</b> ${esc(whoSummary)}</span>
            <span class="sto-rpt-meta-sep" aria-hidden="true">·</span>
            <span class="tnum"><b>Kapan:</b> ${esc(whenStr)}</span>
            <span class="sto-rpt-meta-sep" aria-hidden="true">·</span>
            <span class="tnum"><b>Batas Selisih:</b> ${esc(meta.tolerancePercent)}%</span>
            ${meta.scopeLabel ? `<span class="sto-rpt-meta-sep" aria-hidden="true">·</span><span><b>Cakupan:</b> ${esc(meta.scopeLabel)}${meta.totalMasterCount ? ` (${sm.total}/${meta.totalMasterCount})` : ''}</span>` : ''}
            ${meta.cutOffAt ? `<span class="sto-rpt-meta-sep" aria-hidden="true">·</span><span class="tnum"><b>Cut-off:</b> ${esc(fmtTs(meta.cutOffAt))}${meta.durationLabel ? ` (${esc(meta.durationLabel)})` : ''}</span>` : ''}
            ${meta.periodId ? `<span class="sto-rpt-meta-sep" aria-hidden="true">·</span><span class="tnum"><b>Periode:</b> ${esc(meta.periodId)}</span>` : ''}
          </div>
        </div>
        <div class="sto-rpt-actions">${actionBtns}</div>
      </div>

      <div class="sto-rpt-hero-kpis">
        <div class="sto-rpt-kpi">
          <div class="sto-rpt-kpi-lbl">Item Dihitung</div>
          <div class="sto-rpt-kpi-val">${sm.counted} / ${sm.total}</div>
          <div class="sto-rpt-kpi-sub">${sm.pending} belum dihitung${counts.aged180 ? ` · ${counts.aged180} stok ≥180h` : ''}</div>
        </div>
        <div class="sto-rpt-kpi ${iraCls}">
          <div class="sto-rpt-kpi-lbl">${audit.hasLedgerProjection ? 'Akurasi (IRA) vs Proyeksi' : 'Akurasi Stok (IRA)'}</div>
          <div class="sto-rpt-kpi-val">${blindMask ? 'Tertutup (Blind)' : iraLabel(sm.ira, sm.counted)}</div>
          <div class="sto-rpt-kpi-sub">${blindMask ? 'Angka sistem dibuka setelah sesi Final' : `${audit.hasLedgerProjection && audit.iraMaster !== null ? `vs Master ERP: ${audit.iraMaster}% · ` : ''}${audit.accurateUnits} item akurat`}</div>
        </div>
        <div class="sto-rpt-kpi">
          <div class="sto-rpt-kpi-lbl">Selisih &amp; Cek Ulang</div>
          <div class="sto-rpt-kpi-val">${blindMask ? 'Tertutup (Blind)' : `${sm.needRecount} perlu ulang`}</div>
          <div class="sto-rpt-kpi-sub">${blindMask ? 'Terbuka otomatis setelah sesi Final' : `${counts.diff} berselisih${counts.recount > 0 ? ` · ${counts.recountVerified}/${counts.recount} terverifikasi` : ''}`}</div>
        </div>
        <div class="sto-rpt-kpi">
          <div class="sto-rpt-kpi-lbl">${audit.hasLedgerProjection ? 'Total Fisik / Proyeksi' : 'Total Qty Fisik / Sistem'}</div>
          <div class="sto-rpt-kpi-val">${blindMask ? `${fmtNumId(audit.totalFisik)} / Tertutup` : `${fmtNumId(audit.totalFisik)} / ${fmtNumId(audit.totalSistem)}`}</div>
          <div class="sto-rpt-kpi-sub">${blindMask ? 'Qty sistem disembunyikan (Blind)' : `Selisih bersih: ${esc(netPlain)}`}</div>
        </div>
      </div>
      ${audit.pace && audit.pace.hasMeasure ? `
        <div class="sto-rpt-pace-bar" aria-label="Kecepatan hitung STO">
          <span class="sto-rpt-pace-item">Rata-rata / Item: <b>${esc(audit.pace.avgPerItemLabel)}</b></span>
          <span class="sto-rpt-pace-item">Rata-rata / Lokasi: <b>${esc(audit.pace.avgPerLocLabel)}</b></span>
          <span class="sto-rpt-pace-item">Durasi Hitung: <b>${esc(audit.pace.activeLabel)}</b> <span class="sto-rpt-pace-hint">(${audit.pace.measuredItems} item · ${audit.pace.measuredLocs} lokasi)</span></span>
        </div>` : (sm.counted > 0 ? `
        <div class="sto-rpt-pace-bar" aria-label="Kecepatan hitung STO">
          <span class="sto-rpt-pace-hint">Rata-rata waktu / item &amp; / lokasi tampil otomatis setelah ada ≥2 cap waktu hitungan atau waktu Cut-off sesi.</span>
        </div>` : '')}
    </div>`;

  const panelsInnerHtml = `
    <div class="sto-rpt-panels">
      <div class="sto-rpt-panel">
        <div class="sto-rpt-panel-head">
          <h3>Sebaran per Lokasi (Dimana Saja)</h3>
          <span class="sto-rpt-panel-sub">${locationSummary.length} rak · ketuk untuk filter</span>
        </div>
        <div class="sto-rpt-panel-list">${locRowsHtml}</div>
      </div>
      <div class="sto-rpt-panel">
        <div class="sto-rpt-panel-head">
          <h3>Rincian per Petugas (Siapa)</h3>
          <span class="sto-rpt-panel-sub">${operatorSummary.length} petugas · ketuk untuk filter</span>
        </div>
        <div class="sto-rpt-panel-list">${opRowsHtml}</div>
      </div>
    </div>`;

  const tabsInnerHtml = `
    <button type="button" class="sto-rpt-tab ${state.tab === 'all' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="all">Semua (${counts.all})</button>
    <button type="button" class="sto-rpt-tab ${state.tab === 'counted' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="counted">Sudah (${counts.counted})</button>
    <button type="button" class="sto-rpt-tab ${state.tab === 'diff' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="diff">Selisih (${counts.diff})</button>
    <button type="button" class="sto-rpt-tab ${state.tab === 'recount' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="recount">Perlu Ulang (${counts.recount})</button>
    <button type="button" class="sto-rpt-tab ${state.tab === 'match' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="match">Sesuai (${counts.match})</button>
    <button type="button" class="sto-rpt-tab ${state.tab === 'pending' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="pending">Belum (${counts.pending})</button>
    <button type="button" class="sto-rpt-tab ${state.tab === 'tagged' ? 'active' : ''}" data-act="sto-rpt-click" data-patch="filter" data-cid="${eid}" data-field="tab" data-val="tagged">Bertag (${counts.tagged || 0})</button>`;

  const resultsInnerHtml = `
    ${activeFilterBar}
    ${rptTagSpotlightHtml}
    ${skuSummarySectionHtml}`;

  const locOptsSig = locationSummary.map(l => `${l.key}:${l.rowCount}`).join('|');
  const heroZone = container.querySelector('[data-sto-zone="hero"]');
  const panelsZone = container.querySelector('[data-sto-zone="panels"]');
  const tabsZone = container.querySelector('[data-sto-zone="tabs"]');
  const resultsZone = container.querySelector('[data-sto-zone="results"]');
  const locSelect = container.querySelector('[data-sto-loc]');
  const shellSearch = container.querySelector('[data-sto-search]');
  if (heroZone && panelsZone && tabsZone && resultsZone && locSelect && shellSearch) {
    heroZone.innerHTML = heroInnerHtml;
    panelsZone.innerHTML = panelsInnerHtml;
    tabsZone.innerHTML = tabsInnerHtml;
    if (locSelect.dataset.optsSig !== locOptsSig && document.activeElement !== locSelect) {
      locSelect.innerHTML = locOptionsHtml;
      locSelect.dataset.optsSig = locOptsSig;
    }
    locSelect.value = state.lokasi || '';
    if (document.activeElement !== shellSearch && shellSearch.value !== (state.query || '')) {
      shellSearch.value = state.query || '';
    }
    resultsZone.innerHTML = resultsInnerHtml;
    return;
  }

  container.innerHTML = `
    <div data-sto-zone="hero">${heroInnerHtml}</div>
    <div data-sto-zone="panels">${panelsInnerHtml}</div>
    <div class="sto-rpt-toolbar">
      <div class="sto-rpt-tabs" role="tablist" aria-label="Filter status hasil STO" data-sto-zone="tabs">${tabsInnerHtml}</div>
      <div class="sto-rpt-filters">
        <select class="field-input" aria-label="Filter lokasi" data-sto-loc="${eid}" data-change="sto-rpt-lokasi" data-cid="${eid}" data-opts-sig="${esc(locOptsSig)}">
          ${locOptionsHtml}
        </select>
        <input type="text" class="field-input" aria-label="Cari No Tag STO, kode, nama, batch, atau operator" placeholder="Cari No Tag STO, kode, nama, batch, operator..." value="${esc(state.query)}"
          autocomplete="off" autocorrect="off" spellcheck="false" data-input="sto-rpt-search" data-sto-search="${eid}">
      </div>
    </div>
    <div data-sto-zone="results">${resultsInnerHtml}</div>`;

  if (preserveSearch) {
    const newInput = container.querySelector('[data-sto-search]');
    if (newInput) {
      newInput.focus({ preventScroll: true });
      if (searchSelStart !== null && typeof newInput.setSelectionRange === 'function') {
        try { newInput.setSelectionRange(searchSelStart, searchSelEnd ?? searchSelStart); } catch (e) { reportLocalError('sto_rpt_focus', e); }
      }
    }
  }
}

function renderSamplingResult(ts) {
  const acc = appState.currentAccount;
  const baseMeta = appState.lastResultMeta || {};
  const resTol = getTol(baseMeta.tolerancePercent, appState.config.tolerancePercent);
  const meta = {
    warehouseName: baseMeta.warehouseName || (acc ? acc.name : ''),
    sheetName: baseMeta.sheetName || (acc ? acc.sheetName : ''),
    company: baseMeta.company || appState.config.company || '',
    operator: baseMeta.operator || appState.auth.username || appState.config.username || '',
    participants: baseMeta.participants || [],
    isShared: !!baseMeta.isShared,
    status: 'final',
    blindMask: false,
    cutOffAt: baseMeta.cutOffAt || '',
    periodId: baseMeta.periodId || '',
    samplingType: baseMeta.samplingType || '',
    zoneFilter: baseMeta.zoneFilter || '',
    includeZeroStock: baseMeta.includeZeroStock,
    samplingPercent: baseMeta.samplingPercent,
    totalMasterCount: baseMeta.totalMasterCount,
    updatedAt: ts || baseMeta.updatedAt || new Date().toISOString(),
    tolerancePercent: resTol
  };
  document.getElementById('sampling-active-wrap').style.display = 'none';
  document.getElementById('sampling-result-wrap').style.display = 'block';
  syncDesktopReportWidth();
  renderStoAuditReport('sampling-result-wrap', appState.rows, meta, {
    mode: 'result',
    onExportPdf: () => exportPdf(undefined, meta),
    onExportExcel: () => exportExcel(undefined, meta),
    onExportReconcile: () => exportErpReconciliationExcel(undefined, meta),
    onNewSession: () => { resetSamplingState(); enterSamplingPage(); },
    onHome: () => showPage('page-home')
  });
  window.scrollTo(0, 0);
}

// ====== EXCEL UPLOAD, SMART MAPPER & VALIDASI ======
let _smartImport = null;
let _stdUploadState = null;

async function downloadTemplate() {
  if (!(await ensureXlsxReady())) {
    showToast('Library Excel gagal dimuat. Coba reload halaman atau periksa koneksi.', 'error');
    return;
  }
  const XLSX = window.XLSX;
  try {
    const wb = XLSX.utils.book_new();
    const headers = ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'];
    const ws = XLSX.utils.aoa_to_sheet([
      headers,
      ['MAT-001', 'Kayu Jati Grade A', '100x200x4 cm', 'Bahan Baku', '2026-01-15', 'BTH-2026-01', 'Gudang A - Rak 1', 50, 'LBR', 'PT Kayu Nusantara'],
      ['MAT-002', 'MDF Board', '120x240x1.8 cm', 'Bahan Baku', '2026-02-03', 'BTH-2026-02', 'Gudang A - Rak 3', 120, 'LBR', 'CV Papan Jaya'],
    ]);
    ws['!cols'] = [{wch:16}, {wch:28}, {wch:22}, {wch:16}, {wch:16}, {wch:18}, {wch:20}, {wch:14}, {wch:8}, {wch:22}];
    XLSX.utils.book_append_sheet(wb, ws, 'Master Data');
    XLSX.writeFile(wb, 'Template_STO_v3.xlsx');
    showToast('Template berhasil diunduh', 'success');
  } catch (err) {
    showToast('Gagal mengunduh template: ' + err.message, 'error');
  }
}

const UPLOAD_REQUIRED_COLS = ['Material Code', 'Material Name', 'Stok Inventory', 'Unit'];
let _uploadInFlight = false;
let _uploadProgTimer = null;

function getSelectedUploadModeLabel() {
  const checked = document.querySelector('input[name="upload-mode"]:checked');
  return (checked && checked.value === 'replace') ? 'Ganti Semua Data Barang' : 'Tambah / Perbarui Data';
}

function syncUploadModeSummary() {
  const el = document.getElementById('upload-ready-mode-txt');
  if (!el) return;
  const accName = (appState.currentAccount && appState.currentAccount.name)
    ? appState.currentAccount.name
    : 'Belum dipilih (pilih saat lanjut)';
  el.textContent = `Gudang: ${accName} · Cara simpan: ${getSelectedUploadModeLabel()}`;
}

function scrollToUploadOptions() {
  const mw = document.getElementById('upload-mode-wrap');
  if (mw && typeof mw.scrollIntoView === 'function') {
    mw.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function renderUploadProgMarkup(opts) {
  const state = (opts && opts.state) || 'active'; // 'active' | 'done' | 'error'
  const pct = Math.max(0, Math.min(100, Math.round(Number(opts && opts.pct) || 0)));
  const label = String((opts && opts.label) || '');
  const subLabel = String((opts && opts.subLabel) || '');
  const indeterminate = !!(opts && opts.indeterminate);
  const ic = state === 'done' ? SVG.check : (state === 'error' ? SVG.warn : SVG.loader);
  const wrapCls = state === 'done' ? 'is-done' : (state === 'error' ? 'is-error' : 'is-active');
  const fillCls = state === 'done' ? 'done' : (state === 'error' ? 'is-error' : 'is-active');
  const trackCls = indeterminate && state === 'active' ? 'upload-prog-track is-indeterminate' : 'upload-prog-track';
  const pctText = indeterminate && state === 'active' ? 'Memproses' : `${pct}%`;
  const fillWidth = indeterminate && state === 'active' ? 42 : pct;
  return `<div class="upload-prog-wrap ${wrapCls}" role="status" aria-live="polite">
    <div class="upload-prog-head">
      <span class="upload-prog-head-left">${ic}<span class="upload-prog-lbl">${escapeHtml(label)}</span></span>
      <span class="upload-prog-pct tnum">${escapeHtml(pctText)}</span>
    </div>
    <div class="${trackCls}"><div class="upload-prog-fill ${fillCls}" style="width:${fillWidth}%"></div></div>
    ${subLabel ? `<div class="upload-prog-sub">${escapeHtml(subLabel)}</div>` : ''}
  </div>`;
}

function updateUploadProgBoxes(boxes, opts) {
  const list = (Array.isArray(boxes) ? boxes : [boxes]).filter(Boolean);
  const state = (opts && opts.state) || 'active';
  const pct = Math.max(0, Math.min(100, Math.round(Number(opts && opts.pct) || 0)));
  const label = String((opts && opts.label) || '');
  const subLabel = String((opts && opts.subLabel) || '');
  const indeterminate = !!(opts && opts.indeterminate);

  list.forEach((box) => {
    box.style.display = 'block';
    const wrapEl = box.querySelector ? box.querySelector('.upload-prog-wrap') : null;
    const trackEl = box.querySelector ? box.querySelector('.upload-prog-track') : null;
    const fillEl = box.querySelector ? box.querySelector('.upload-prog-fill') : null;
    const lblEl = box.querySelector ? box.querySelector('.upload-prog-lbl') : null;
    const pctEl = box.querySelector ? box.querySelector('.upload-prog-pct') : null;
    const subEl = box.querySelector ? box.querySelector('.upload-prog-sub') : null;
    if (state === 'active' && wrapEl && wrapEl.classList.contains('is-active') && !indeterminate && trackEl && !trackEl.classList.contains('is-indeterminate') && fillEl && lblEl && pctEl) {
      lblEl.textContent = label;
      pctEl.textContent = `${pct}%`;
      fillEl.style.width = `${pct}%`;
      if (subEl && subLabel) subEl.textContent = subLabel;
      return;
    }
    box.innerHTML = renderUploadProgMarkup(opts);
  });
}

function resetUploadState() {
  if (_uploadProgTimer) { clearInterval(_uploadProgTimer); _uploadProgTimer = null; }
  _uploadInFlight = false;
  appState.excelData = null;
  _smartImport = null;
  _stdUploadState = null;
  const vv = document.getElementById('upload-validation');
  if (vv) vv.innerHTML = '';
  const mw = document.getElementById('upload-mode-wrap'); if (mw) mw.style.display = 'none';
  const defMode = document.querySelector('input[name="upload-mode"][value="upsert"]'); if (defMode) defMode.checked = true;
  const b = document.getElementById('upload-btn');
  if (b) { b.style.display = 'none'; b.disabled = false; }
  const pb = document.getElementById('upload-prog-box'); if (pb) { pb.style.display = 'none'; pb.innerHTML = ''; }
}

const _uploadGapStore = new Map();
let _uploadGapSeq = 0;

function formatUploadGapItem(kind, it) {
  if (kind === 'invalidDate') {
    return `Baris ${it.n} · <b>${escapeHtml(it.code)}</b> (${escapeHtml(it.name)}) — isi asli: “${escapeHtml(it.raw)}”`;
  }
  if (kind === 'ambigUnit') {
    return `Baris ${it.n} · <b>${escapeHtml(it.code)}</b> (${escapeHtml(it.name)}) — Unit: “${escapeHtml(it.raw)}”`;
  }
  if (kind === 'dup') {
    return `Baris ${it.dup} sama dengan Baris ${it.first} · <b>${escapeHtml(it.label)}</b>`;
  }
  return `Baris ${it.n} · <b>${escapeHtml(it.code)}</b> (${escapeHtml(it.name)}) · Rak ${escapeHtml(it.lok)}`;
}

function loadMoreUploadGap(gapId, pageSize = 50) {
  const entry = _uploadGapStore.get(gapId);
  if (!entry) return;
  const ul = document.getElementById(`upload-gap-ul-${gapId}`);
  const btn = document.getElementById(`upload-gap-btn-${gapId}`);
  if (!ul) return;
  const end = Math.min(entry.items.length, entry.shown + pageSize);
  const frag = entry.items.slice(entry.shown, end).map(it => `<li>${formatUploadGapItem(entry.kind, it)}</li>`).join('');
  ul.insertAdjacentHTML('beforeend', frag);
  entry.shown = end;
  if (btn) {
    const rem = entry.items.length - entry.shown;
    if (rem <= 0) btn.remove();
    else btn.textContent = `Tampilkan ${Math.min(pageSize, rem)} baris lagi (${rem} tersisa)`;
  }
}

function parseExcelSyncFallback(arrayBuffer) {
  const XLSX = window.XLSX;
  if (!XLSX || !XLSX.utils) throw new Error('Library Excel belum siap. Muat ulang halaman.');
  const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: true, raw: true });
  const names = Array.isArray(workbook && workbook.SheetNames) ? workbook.SheetNames : [];
  let aoa = [];
  let hIdx = 0;
  for (let si = 0; si < names.length; si++) {
    const sh = workbook.Sheets[names[si]];
    if (!sh) continue;
    const candAoa = XLSX.utils.sheet_to_json(sh, { header: 1, defval: '' });
    const candIdx = typeof detectHeaderRowIndex === 'function' ? detectHeaderRowIndex(candAoa) : 0;
    const hasRows = candAoa.slice(candIdx + 1).some(r => Array.isArray(r) && r.some(c => c !== undefined && c !== null && String(c).trim() !== ''));
    if (si === 0) { aoa = candAoa; hIdx = candIdx; }
    if (hasRows) { aoa = candAoa; hIdx = candIdx; break; }
  }
  const rawHdr = Array.isArray(aoa[hIdx]) ? aoa[hIdx] : [];
  const seenHdr = new Map();
  const header = rawHdr.map((h, ci) => {
    let base = String(h === undefined || h === null ? '' : h).replace(/[\uFEFF\u00A0\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!base) base = 'Kolom_' + (ci + 1);
    const cnt = seenHdr.get(base) || 0;
    seenHdr.set(base, cnt + 1);
    return cnt > 0 ? `${base}_${cnt + 1}` : base;
  });

  const trimFields = new Set(['Material Code', 'Batch', 'Lokasi', 'Unit', 'Kategori']);
  const data = [];
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const arr = aoa[r];
    if (!Array.isArray(arr)) continue;
    let hasAny = false;
    const obj = {};
    for (let c = 0; c < header.length; c++) {
      const k = header[c];
      let val = arr[c];
      if (val !== undefined && val !== null && String(val).trim() !== '') hasAny = true;
      if (trimFields.has(k) && typeof val === 'string') val = val.trim();
      obj[k] = (val === undefined || val === null) ? '' : val;
    }
    if (hasAny) data.push(obj);
  }

  const missing = UPLOAD_REQUIRED_COLS.filter(col => !header.includes(col));
  if (missing.length > 0) {
    return { mode: 'raw', headerRowIndex: hIdx, header, data, missing, empty: !data.length, summary: null };
  }
  if (!data.length) return { mode: 'standard', headerRowIndex: hIdx, header, data, missing: [], empty: true, summary: null };

  return {
    mode: 'standard',
    headerRowIndex: hIdx,
    header,
    data,
    missing: [],
    empty: false,
    summary: buildMasterValidationSummary(data, header)
  };
}

function buildMasterValidationSummary(data, header) {
  const hdrSet = new Set(Array.isArray(header) ? header : []);
  const hasTglCol = hdrSet.has('Tanggal Kedatangan');
  const hasSupCol = hdrSet.has('Supplier');
  const hasBatchCol = hdrSet.has('Batch');
  const hasLokCol = hdrSet.has('Lokasi');
  const hasSpekCol = hdrSet.has('Spesifikasi');
  const missingDateRows = [], invalidDateRows = [], missingSupRows = [], missingBatchRows = [], missingLokRows = [], missingSpekRows = [];
  const problems = [], zeroRows = [], dupRows = [], ambiguousUnitRows = [];
  const seenComposite = new Map();
  const skuSet = new Set(), locSet = new Set();
  let totalStok = 0;

  data.forEach((row, i) => {
    const n = i + 2;
    const codeStr = String(row['Material Code'] ?? '').trim() || '-';
    const nameStr = String(row['Material Name'] ?? '').trim() || '-';
    const lokStr = String(row['Lokasi'] ?? '').trim() || '-';
    const rawTgl = row['Tanggal Kedatangan'];
    const rawTglStr = (rawTgl === undefined || rawTgl === null) ? '' : String(rawTgl).trim();
    if (!rawTglStr) {
      row['Tanggal Kedatangan'] = '';
      missingDateRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    } else {
      const d = parseSafeDate(rawTgl);
      if (!d) {
        row['Tanggal Kedatangan'] = '';
        invalidDateRows.push({ n, code: codeStr, name: nameStr, lok: lokStr, raw: rawTglStr });
      } else {
        const pad = v => String(v).padStart(2, '0');
        row['Tanggal Kedatangan'] = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      }
    }
    const supStr = String(row['Supplier'] ?? '').trim();
    if (!supStr) { row['Supplier'] = ''; missingSupRows.push({ n, code: codeStr, name: nameStr, lok: lokStr }); }
    const batchStr = String(row['Batch'] ?? '').trim();
    if (!batchStr) { row['Batch'] = ''; missingBatchRows.push({ n, code: codeStr, name: nameStr, lok: lokStr }); }
    const lokCellStr = String(row['Lokasi'] ?? '').trim();
    if (!lokCellStr) { row['Lokasi'] = ''; missingLokRows.push({ n, code: codeStr, name: nameStr, lok: '-' }); }
    const spekStr = String(row['Spesifikasi'] ?? '').trim();
    if (!spekStr) { row['Spesifikasi'] = ''; missingSpekRows.push({ n, code: codeStr, name: nameStr, lok: lokStr }); }
    const why = [];
    ['Material Code', 'Material Name', 'Unit'].forEach(c => {
      if (String(row[c] === undefined || row[c] === null ? '' : row[c]).trim() === '') why.push(`${c} kosong`);
    });
    const rawUnitStr = String(row['Unit'] ?? '').trim();
    if (rawUnitStr && (typeof isAmbiguousUnit === 'function' ? isAmbiguousUnit(rawUnitStr) : (/^\d/.test(rawUnitStr) || (rawUnitStr.length > 8 && /\d/.test(rawUnitStr))))) {
      ambiguousUnitRows.push({ n, code: codeStr, name: nameStr, lok: lokStr, raw: rawUnitStr });
    }
    const stok = row['Stok Inventory'];
    const stokStr = (stok === undefined || stok === null) ? '' : String(stok).trim();
    let sn = stokStr === '' ? NaN : Number(stokStr);
    if (isNaN(sn) && stokStr !== '' && typeof parseLocaleNumberString === 'function') {
      const parsedNum = parseLocaleNumberString(stokStr);
      if (isFinite(parsedNum)) sn = parsedNum;
    }
    if (stokStr === '' || isNaN(sn)) why.push('Stok Inventory bukan angka');
    else if (sn < 0) why.push('Stok Inventory negatif');
    else {
      row['Stok Inventory'] = sn;
      totalStok += sn;
      if (sn === 0) zeroRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }
    const codeLow = String(row['Material Code'] ?? '').trim().toLowerCase();
    const batchLow = String(row['Batch'] ?? '').trim().toLowerCase();
    const lokLow = String(row['Lokasi'] ?? '').trim().toLowerCase();
    if (codeLow) skuSet.add(codeLow);
    if (lokLow) locSet.add(lokLow);
    if (codeLow) {
      const ck = codeLow + '\u0001' + batchLow + '\u0001' + lokLow;
      if (seenComposite.has(ck)) dupRows.push({ first: seenComposite.get(ck), dup: n, label: `${row['Material Code']} · ${row['Lokasi'] || '(Tanpa Lokasi)'}${row['Batch'] ? ' · ' + row['Batch'] : ''}` });
      seenComposite.set(ck, n);
    }
    if (why.length) problems.push({ n, why: why.join(', ') });
  });

  return {
    hasTglCol, hasSupCol, hasBatchCol, hasLokCol, hasSpekCol,
    missingDateRows, invalidDateRows, missingSupRows, missingBatchRows, missingLokRows, missingSpekRows,
    problems, zeroRows, dupRows, ambiguousUnitRows,
    skuCount: skuSet.size, locCount: locSet.size, totalStok
  };
}

function parseExcelInWorker(arrayBuffer) {
  const runSyncFallback = (resolve, reject) => {
    ensureXlsxReady().then((ok) => {
      if (!ok) return reject(new Error('Library Excel gagal dimuat'));
      try { resolve(parseExcelSyncFallback(arrayBuffer)); } catch (err) { reject(err); }
    });
  };
  return new Promise((resolve, reject) => {
    if (typeof Worker !== 'function') {
      runSyncFallback(resolve, reject);
      return;
    }
    let worker = null;
    try {
      worker = new Worker('xlsx-worker.js');
    } catch (e) {
      reportLocalError('xlsx_worker_init', e);
      runSyncFallback(resolve, reject);
      return;
    }
    const reqId = ++_uploadGapSeq;
    let settled = false;
    let watchdog = null;
    const cleanup = () => {
      if (watchdog) { clearTimeout(watchdog); watchdog = null; }
      try { worker.terminate(); } catch (e) { reportLocalError('xlsx_worker_term', e); }
    };
    watchdog = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      runSyncFallback(resolve, reject);
    }, 15000);
    worker.onmessage = (ev) => {
      const msg = ev.data || {};
      if (msg.id !== reqId || settled) return;
      settled = true;
      cleanup();
      if (msg.ok) resolve(msg.result);
      else reject(new Error(msg.error || 'Gagal memproses file Excel'));
    };
    worker.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      runSyncFallback(resolve, reject);
    };
    worker.postMessage({ id: reqId, type: 'parseExcel', buffer: arrayBuffer });
  });
}

function renderUploadPreviewAndGaps(fileName, data, summary, extraPrefixHtml = '') {
  const validDiv = document.getElementById('upload-validation');
  if (!validDiv) return;
  const {
    hasTglCol, hasSupCol, hasBatchCol, hasLokCol, hasSpekCol,
    missingDateRows, invalidDateRows, missingSupRows, missingBatchRows, missingLokRows = [], missingSpekRows,
    problems, zeroRows, dupRows, ambiguousUnitRows = [], skuCount, locCount, totalStok
  } = summary;

  const prevCell = (v) => {
    const s = String(v ?? '').trim();
    return s ? escapeHtml(s) : `<span style="color:var(--warn);font-weight:700">Kosong</span>`;
  };
  const prevUnitCell = (v) => {
    const s = String(v ?? '').trim();
    if (!s) return `<span style="color:var(--warn);font-weight:700">Kosong</span>`;
    const isAmb = typeof isAmbiguousUnit === 'function' ? isAmbiguousUnit(s) : (/^\d/.test(s) || (s.length > 8 && /\d/.test(s)));
    return isAmb
      ? `<span style="color:var(--warn);font-weight:700" title="Nilai satuan tampak seperti angka/dimensi — akan dipisah dari angka stok di tampilan">${escapeHtml(s)}</span>`
      : escapeHtml(s);
  };
  const prev = data.slice(0, 5).map(r => `<tr>
    <td class="code">${escapeHtml(r['Material Code'])}</td><td>${escapeHtml(r['Material Name'])}</td>
    <td>${escapeHtml(r['Kategori'] || '-')}</td>
    <td>${prevCell(r['Lokasi'])}</td><td>${prevCell(r['Batch'])}</td>
    <td>${prevCell(r['Tanggal Kedatangan'])}</td><td>${prevCell(r['Supplier'])}</td>
    <td class="num">${escapeHtml(r['Stok Inventory'])}</td><td>${prevUnitCell(r['Unit'])}</td></tr>`).join('');
  const table = `<div class="data-table-scroll" style="margin:12px 0"><table class="data-table">
    <thead><tr><th>Kode</th><th>Nama Material</th><th>Kategori</th><th>Lokasi</th><th>Batch</th><th>Tgl Datang</th><th>Supplier</th><th class="num">Stok</th><th>Unit</th></tr></thead>
    <tbody>${prev}</tbody></table></div>`;

  let html = `${extraPrefixHtml}<div class="list-card"><div style="padding:14px 16px">
    <div style="font-weight:700;color:var(--tx)">${escapeHtml(fileName)}</div>
    <div style="font-size:12px;color:var(--tx3)" class="tnum">${data.length} baris siap · ${skuCount} SKU unik · ${locCount} lokasi · Total Stok ${fmtNumId(totalStok)} · pratinjau ${Math.min(5, data.length)} baris pertama</div>${table}`;

  let gapItemCount = 0;
  if (problems.length) {
    html += `<div class="error-box" style="margin-bottom:0"><h4>${SVG.warn} ${problems.length} baris bermasalah — perbaiki pemetaan atau file</h4><ul class="error-list">
      ${problems.slice(0, 10).map(x => `<li>${SVG.error}<span>Baris ${x.n}: ${escapeHtml(x.why)}</span></li>`).join('')}
      ${problems.length > 10 ? `<li><span>dan ${problems.length - 10} baris lain</span></li>` : ''}</ul>
      <div style="font-size:12px;color:var(--tx3);margin-top:6px">Sesuaikan pemetaan kolom atau nilai default di atas, atau perbaiki file sumber.</div></div>`;
  } else {
    const PAGE_GAP = 50;
    const renderRowBullets = (items, kind) => {
      if (!items.length) return '';
      const headRows = items.slice(0, 5).map(it => `<li>${formatUploadGapItem(kind, it)}</li>`).join('');
      if (items.length <= 5) return `<ul class="upload-gap-list">${headRows}</ul>`;
      const gapId = ++_uploadGapSeq;
      const initMore = Math.min(items.length, PAGE_GAP);
      _uploadGapStore.set(gapId, { items, kind, shown: initMore });
      const restInitHtml = items.slice(0, initMore).map(it => `<li>${formatUploadGapItem(kind, it)}</li>`).join('');
      const rem = items.length - initMore;
      return `<ul class="upload-gap-list">${headRows}</ul>` +
        `<details class="upload-gap-more"><summary>Lihat rincian (${items.length} baris) ▾</summary>` +
        `<ul class="upload-gap-list upload-gap-scroll" id="upload-gap-ul-${gapId}">${restInitHtml}</ul>` +
        (rem > 0 ? `<button type="button" id="upload-gap-btn-${gapId}" class="btn btn-secondary btn-sm" style="margin-top:6px;width:100%" data-act="load-more-upload-gap" data-gap-id="${gapId}">Tampilkan ${Math.min(50, rem)} baris lagi (${rem} tersisa)</button>` : '') +
        `</details>`;
    };
    const gapCards = [];
    const addColOrRowGap = (title, colExists, rowsList, missingColDesc, emptyDesc, kind) => {
      if (!colExists) {
        gapCards.push(`<div class="upload-gap-item">
          <div class="upload-gap-item-head"><span>${escapeHtml(title)}</span><span class="upload-gap-count">Semua (${data.length} baris)</span></div>
          <div class="upload-gap-desc">${escapeHtml(missingColDesc)}</div>
        </div>`);
        return;
      }
      if (rowsList.length) {
        gapCards.push(`<div class="upload-gap-item">
          <div class="upload-gap-item-head"><span>${escapeHtml(title)}</span><span class="upload-gap-count">${rowsList.length} / ${data.length} baris</span></div>
          <div class="upload-gap-desc">${escapeHtml(emptyDesc)}</div>
          ${renderRowBullets(rowsList, kind)}
        </div>`);
      }
    };

    if (invalidDateRows.length) {
      gapCards.push(`<div class="upload-gap-item">
        <div class="upload-gap-item-head"><span>Format Tanggal Kedatangan tidak terbaca</span><span class="upload-gap-count">${invalidDateRows.length} baris</span></div>
        <div class="upload-gap-desc">Nilai tanggal pada baris berikut tidak valid sehingga dianggap kosong saat upload:</div>
        ${renderRowBullets(invalidDateRows, 'invalidDate')}
      </div>`);
    }
    addColOrRowGap('Tanggal Kedatangan belum terisi', hasTglCol, missingDateRows,
      'Kolom "Tanggal Kedatangan" tidak dipetakan. Umur stok barang akan tampil kosong sampai dilengkapi.',
      'Baris berikut belum memiliki Tanggal Kedatangan:', 'std');
    addColOrRowGap('Lokasi / Rak belum terisi', hasLokCol, missingLokRows,
      'Kolom "Lokasi" tidak dipetakan. Barang akan dicatat tanpa lokasi dan dapat dilengkapi saat hitung STO.',
      'Baris berikut belum memiliki Lokasi (tetap bisa diupload — bisa diisi saat hitung di lapangan):', 'std');
    addColOrRowGap('Supplier belum terisi', hasSupCol, missingSupRows,
      'Kolom "Supplier" tidak dipetakan.', 'Baris berikut belum memiliki nama Supplier:', 'std');
    addColOrRowGap('Batch belum terisi', hasBatchCol, missingBatchRows,
      'Kolom "Batch" tidak dipetakan. Barang akan dicatat tanpa identitas batch.', 'Baris berikut belum memiliki nomor Batch:', 'std');
    addColOrRowGap('Spesifikasi belum terisi', hasSpekCol, missingSpekRows,
      'Kolom "Spesifikasi" tidak dipetakan.', 'Baris berikut belum memiliki Spesifikasi:', 'std');
    if (dupRows.length) {
      gapCards.push(`<div class="upload-gap-item">
        <div class="upload-gap-item-head"><span>Kode + Batch + Lokasi muncul lebih dari 1 baris</span><span class="upload-gap-count">${dupRows.length} baris</span></div>
        <div class="upload-gap-desc">Seluruh baris tetap disimpan terpisah saat upload agar detail QTY tiap item/palet tetap terlihat:</div>
        ${renderRowBullets(dupRows, 'dup')}
      </div>`);
    }
    if (zeroRows.length) {
      gapCards.push(`<div class="upload-gap-item">
        <div class="upload-gap-item-head"><span>Stok Inventory bernilai 0</span><span class="upload-gap-count">${zeroRows.length} baris</span></div>
        <div class="upload-gap-desc">Stok 0 tetap valid dan ikut tersimpan:</div>
        ${renderRowBullets(zeroRows, 'std')}
      </div>`);
    }
    if (ambiguousUnitRows.length) {
      gapCards.push(`<div class="upload-gap-item">
        <div class="upload-gap-item-head"><span>Nilai Unit tampak seperti angka atau dimensi</span><span class="upload-gap-count">${ambiguousUnitRows.length} baris</span></div>
        <div class="upload-gap-desc">Tetap bisa diupload, namun disarankan diperiksa (contoh: gunakan Pcs/Kg/m/Roll agar tidak membingungkan). Di aplikasi, nilai ini otomatis dipisah dengan label “Satuan:”.</div>
        ${renderRowBullets(ambiguousUnitRows, 'ambigUnit')}
      </div>`);
    }

    gapItemCount = gapCards.length;
    const isAdmin = appState.auth && appState.auth.role === 'admin';
    const readyBtnLabel = gapItemCount ? `Lanjutkan Upload (${data.length} Baris)` : `Simpan Data Barang (${data.length} Baris)`;
    const accLabel = (appState.currentAccount && appState.currentAccount.name)
      ? appState.currentAccount.name
      : 'Belum dipilih (pilih saat lanjut)';
    const readyTitle = gapItemCount
      ? `${data.length} baris siap diupload (${gapItemCount} catatan pengecekan — tetap bisa diupload)`
      : `${data.length} baris lengkap & valid, siap diupload`;

    html += `<div class="upload-ready-bar" id="upload-ready-bar">
      <div class="upload-ready-top">
        <div class="upload-ready-main">
          <span class="upload-ready-ic" aria-hidden="true">${SVG.check}</span>
          <div>
            <div class="upload-ready-title">${escapeHtml(readyTitle)}</div>
            <div class="upload-ready-meta" id="upload-ready-mode-txt">${escapeHtml(`Gudang: ${accLabel} · Cara simpan: ${getSelectedUploadModeLabel()}`)}</div>
          </div>
        </div>
        ${isAdmin ? `<div class="upload-ready-acts">
          <button type="button" id="upload-inline-btn" class="btn btn-primary btn-sm upload-inline-cta" data-act="confirm-upload-excel" data-default-label="${escapeHtml(readyBtnLabel)}">${SVG.cloud}<span>${escapeHtml(readyBtnLabel)}</span></button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="scroll-upload-options">Pilih Cara Simpan</button>
        </div>` : ''}
      </div>
      <div id="upload-inline-prog" style="display:none;width:100%"></div>
    </div>`;

    if (gapItemCount) {
      html += `<div class="upload-gap-card">
        <div class="upload-gap-head">
          <span class="upload-gap-title">${SVG.warn} Keterangan Kelengkapan Data</span>
          <span class="upload-gap-sub">Opsional — Tetap bisa diupload</span>
        </div>
        <div style="font-size:12px;color:var(--tx2);line-height:1.4">Kolom seperti <b>Batch</b>, <b>Tanggal Kedatangan</b>, dan <b>Lokasi</b> boleh kosong dan tetap bisa diupload lalu dilengkapi saat hitung STO:</div>
        ${gapCards.join('')}
      </div>`;
    }
  }
  html += `</div></div>`;
  validDiv.innerHTML = html;
  const mw = document.getElementById('upload-mode-wrap');
  const upBtn = document.getElementById('upload-btn');
  if (!problems.length && data.length) {
    appState.excelData = data;
    if (mw) mw.style.display = appState.auth.role === 'admin' ? 'block' : 'none';
    const btnLabel = gapItemCount ? `Lanjutkan Upload (${data.length} Baris)` : `Simpan Data Barang (${data.length} Baris)`;
    upBtn.innerHTML = `${SVG.cloud}<span>${btnLabel}</span>`;
    upBtn.dataset.defaultLabel = btnLabel;
    upBtn.style.display = 'flex';
    upBtn.disabled = appState.auth.role !== 'admin';
  } else {
    appState.excelData = null;
    if (mw) mw.style.display = 'none';
    if (upBtn) upBtn.style.display = 'none';
  }
}

function refreshSmartImportView() {
  if (!_smartImport) return;
  const st = _smartImport;
  const { rows: rawNorm, stats } = buildNormalizedMasterRows(st.rawRows, st.mapping, st.options);
  const useSum = !!st.options.sumByCode && typeof aggregateMasterRowsByCode === 'function';
  const agg = useSum ? aggregateMasterRowsByCode(rawNorm) : null;
  const normalized = agg ? agg.rows : rawNorm;
  const mappedCols = Object.keys(st.mapping).filter(k => k !== '__level' && k !== '__status' && st.mapping[k] && !(useSum && k === 'Batch'));
  if (st.options.defaultLokasi) mappedCols.push('Lokasi');
  mappedCols.push('Stok Inventory');
  const summary = buildMasterValidationSummary(normalized, mappedCols);

  const missingStock = !st.mapping['Stok Inventory'];
  const missingLokasi = !st.mapping['Lokasi'];
  const hasMissingReq = ['Material Code', 'Material Name', 'Unit'].some(col => !st.mapping[col]);
  const esc = escapeHtml;

  const presetOpts = `<option value="">-- Pilih Preset Tersimpan (${st.presets.length}) --</option>` +
    st.presets.map(p => `<option value="${esc(p.presetId)}" ${st.activePresetId === p.presetId ? 'selected' : ''}>${esc(p.name)}</option>`).join('');

  const fieldTargets = MASTER_TARGET_FIELDS.concat([{ key: '__level', label: 'Kolom Level / Hierarki (opsional filter)', required: false }]);
  const mapRowsHtml = fieldTargets.map(f => {
    const curVal = st.mapping[f.key] || '';
    const opts = `<option value="">${f.dualDefault !== undefined ? '(Tidak ada — pakai default)' : '(Tidak dipetakan)'}</option>` +
      st.rawHeaders.map(h => `<option value="${esc(h)}" ${curVal === h ? 'selected' : ''}>${esc(h)}</option>`).join('');
    return `<div class="smap-field">
      <label class="smap-lbl">${esc(f.label)}${f.required ? ' <span style="color:var(--err)">*</span>' : ''}</label>
      <select class="field-input smap-sel" data-change="smart-map-col" data-target="${esc(f.key)}">${opts}</select>
    </div>`;
  }).join('');

  const dupWarnHtml = (stats.duplicateDescGroups && stats.duplicateDescGroups.length) ? `
    <details class="smap-hygiene-box" style="margin-top:8px">
      <summary>${SVG.warn} ${stats.duplicateDescGroups.length} nama barang sama punya lebih dari 1 kode SKU berbeda (info kebersihan data)</summary>
      <ul class="upload-gap-list" style="margin-top:8px">
        ${stats.duplicateDescGroups.slice(0, 15).map(g => `<li><b>${esc(g.name)}</b>${g.spek ? ' · ' + esc(g.spek) : ''} → Kode: <b>${esc(g.codes.join(', '))}</b></li>`).join('')}
        ${stats.duplicateDescGroups.length > 15 ? `<li>dan ${stats.duplicateDescGroups.length - 15} kelompok lainnya...</li>` : ''}
      </ul>
    </details>` : '';

  const mapperHtml = `
    <div class="list-card smap-card" style="margin-bottom:14px">
      <div style="padding:14px 16px">
        <div class="smap-head" style="margin-bottom:10px">
          <div>
            <div style="font-weight:800;font-size:15px;color:var(--tx)">Pemetaan Kolom Cerdas (Smart Importer)</div>
            <div style="font-size:12px;color:var(--tx3)">3 langkah cepat menyiapkan data master gudang</div>
          </div>
        </div>

        <div class="smap-steps">
          <div class="smap-step">
            <div class="smap-step-head">
              <div class="smap-step-title"><span class="smap-step-num">1</span>File Dibaca</div>
              <span style="font-size:12px;font-weight:700;color:var(--green)">${esc(st.fileName)}</span>
            </div>
            <div style="font-size:12.5px;color:var(--tx2)" class="tnum">Header terdeteksi di baris #${st.headerRowIndex + 1} · ${st.rawRows.length} baris sumber → <b>${stats.keptCount}</b> baris item dipakai</div>
            ${dupWarnHtml}
          </div>

          <div class="smap-step">
            <div class="smap-step-head">
              <div class="smap-step-title"><span class="smap-step-num">2</span>Penggabungan Batch &amp; Validasi</div>
            </div>
            <label class="smap-sum-hero">
              <input type="checkbox" ${st.options.sumByCode ? 'checked' : ''} data-change="smart-opt" data-opt="sumByCode">
              <span>Gabungkan (Sum) setiap batch per item — upload total tanpa Batch (operator isi batch saat hitung)</span>
            </label>
            ${agg ? `<div class="settings-status success" style="margin-top:8px">${SVG.check}<span>Sum per item aktif: <b>${agg.stats.sourceRows}</b> baris digabung menjadi <b>${agg.stats.groupedItems}</b> item unik tanpa Batch (Total Stok <b>${fmtNumId(agg.stats.totalStok)}</b>).</span></div>` : ''}
          </div>

          <details class="smap-adv"${hasMissingReq ? ' open' : ''}>
            <summary>
              <span class="smap-step-title"><span class="smap-step-num">3</span>Pengaturan Kolom &amp; Opsi Lanjutan</span>
              <span style="font-size:12px;font-weight:700;color:${hasMissingReq ? 'var(--warn)' : 'var(--green)'}">${hasMissingReq ? 'Perlu pilih kolom wajib' : 'Kolom wajib lengkap · Opsional'}</span>
            </summary>
            <div class="smap-adv-body">
              <div class="smap-preset-bar" style="margin-bottom:12px">
                <select class="field-input" style="min-width:170px" aria-label="Pilih preset mapping" data-change="smart-preset-select">${presetOpts}</select>
                <input id="smap-preset-name" type="text" class="field-input smap-preset-input" aria-label="Nama preset mapping baru" placeholder="Nama preset (mis. Format SAP)..." value="${esc(st.pendingPresetName || st.fileName.replace(/\.[^.]+$/, '').slice(0, 32) || 'Format ERP')}" data-input="smart-preset-name">
                <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="smart-save-preset">Simpan Preset</button>
              </div>
              <div class="smap-grid">${mapRowsHtml}</div>
              <div class="smap-opts">
                ${st.mapping.__level ? `<label class="smap-chk"><input type="checkbox" ${st.options.leafOnly ? 'checked' : ''} data-change="smart-opt" data-opt="leafOnly"><span>Hanya ambil item detail (Level 4 / Lv - 4) — saring ${stats.excludedLevel} baris header/grup</span></label>` : ''}
                ${(st.diagnostics && st.diagnostics.hasServCodes) ? `<label class="smap-chk"><input type="checkbox" ${st.options.excludeServ ? 'checked' : ''} data-change="smart-opt" data-opt="excludeServ"><span>Kecualikan kode jasa (SERV* / JASA-*) — saring ${stats.excludedServ} baris</span></label>` : ''}
                <label class="smap-chk"><input type="checkbox" ${st.options.cleanMultiline ? 'checked' : ''} data-change="smart-opt" data-opt="cleanMultiline"><span>Rapikan teks baris baru (multiline)${stats.cleanedMultiline ? ` (${stats.cleanedMultiline} sel dirapikan)` : ''}</span></label>
                <label class="smap-chk"><input type="checkbox" ${st.options.normalizeUnits ? 'checked' : ''} data-change="smart-opt" data-opt="normalizeUnits"><span>Seragamkan satuan (Pc/PZ → Pcs, SETS → Set)${stats.normalizedUnits ? ` (${stats.normalizedUnits} satuan)` : ''}</span></label>
              </div>
              ${(missingStock || missingLokasi) ? `
                <div class="smap-dual-box">
                  <div class="smap-dual-title">${SVG.info} Mode Ganda: File sumber belum punya kolom ${[missingStock ? 'Stok Inventory' : '', missingLokasi ? 'Lokasi' : ''].filter(Boolean).join(' & ')}</div>
                  <div class="smap-dual-desc">Anda bisa <b>langsung upload</b> memakai nilai default di bawah (cocok untuk mulai catat Mutasi Harian atau Full Count), atau <b>Export Template Siap Isi (.xlsx)</b> untuk diisi admin terlebih dahulu.</div>
                  <div class="smap-dual-inputs">
                    ${missingLokasi ? `<div><label class="settings-label" for="smap-def-lok">Lokasi Default</label><input id="smap-def-lok" type="text" class="field-input" value="${esc(st.options.defaultLokasi)}" data-input="smart-def-lok"></div>` : ''}
                    ${missingStock ? `<div><label class="settings-label" for="smap-def-qty">Stok Awal Default</label><input id="smap-def-qty" type="number" class="field-input tnum" min="0" value="${esc(st.options.defaultQty)}" data-input="smart-def-qty"></div>` : ''}
                    <div style="display:flex;align-items:flex-end">
                      <button type="button" class="btn btn-secondary btn-sm" data-act="export-smart-template">Export Template Siap Isi (.xlsx)</button>
                    </div>
                  </div>
                </div>` : ''}
            </div>
          </details>
        </div>
      </div>
    </div>`;

  renderUploadPreviewAndGaps(st.fileName, normalized, summary, mapperHtml);
}

function onSmartMapColChange(targetField, colName) {
  if (!_smartImport || !targetField) return;
  _smartImport.mapping[targetField] = colName || '';
  if (targetField === '__level' && colName && !_smartImport.options._userToggledLeaf) {
    const inf = inferSmartColumnMapping(_smartImport.rawHeaders, _smartImport.rawRows);
    _smartImport.options.leafOnly = !!inf.hasHierarchyLevels;
  }
  refreshSmartImportView();
}

function onSmartOptionChange(optKey, checked) {
  if (!_smartImport || !optKey) return;
  if (optKey === 'leafOnly') _smartImport.options._userToggledLeaf = true;
  _smartImport.options[optKey] = !!checked;
  refreshSmartImportView();
}

function onSmartDefaultChange(field, val) {
  if (!_smartImport) return;
  if (field === 'defaultLokasi') _smartImport.options.defaultLokasi = String(val ?? '').trim();
  else if (field === 'defaultQty') _smartImport.options.defaultQty = (val === '' || isNaN(Number(val))) ? 0 : Math.max(0, Number(val));
  const activeEl = document.activeElement;
  const activeId = activeEl && activeEl.id;
  const selStart = (activeEl && typeof activeEl.selectionStart === 'number') ? activeEl.selectionStart : null;
  const selEnd = (activeEl && typeof activeEl.selectionEnd === 'number') ? activeEl.selectionEnd : null;
  refreshSmartImportView();
  if (activeId) {
    const nextEl = document.getElementById(activeId);
    if (nextEl) {
      nextEl.focus({ preventScroll: true });
      if (selStart !== null && typeof nextEl.setSelectionRange === 'function') {
        try { nextEl.setSelectionRange(selStart, selEnd ?? selStart); } catch (e) { reportLocalError('smart_def_focus', e); }
      }
    }
  }
}

async function loadSmartMappingPreset(presetId) {
  if (!_smartImport) return;
  _smartImport.activePresetId = presetId || '';
  if (!presetId) return;
  const hit = _smartImport.presets.find(p => p.presetId === presetId);
  if (!hit) return;
  const rawSet = new Set(_smartImport.rawHeaders);
  Object.keys(hit.mapping || {}).forEach(tk => {
    const col = hit.mapping[tk];
    if (!col || rawSet.has(col)) _smartImport.mapping[tk] = col || '';
  });
  Object.assign(_smartImport.options, hit.options || {});
  showToast(`Preset "${hit.name}" diterapkan`, 'success');
  refreshSmartImportView();
}

function onSmartPresetNameInput(val) {
  if (!_smartImport) return;
  _smartImport.pendingPresetName = String(val || '');
}

async function saveSmartMappingPreset() {
  if (!_smartImport || typeof StoLedgerDB === 'undefined') return;
  const inp = document.getElementById('smap-preset-name');
  const defName = _smartImport.fileName.replace(/\.[^.]+$/, '').slice(0, 32) || 'Format ERP';
  const name = String((inp && inp.value) || _smartImport.pendingPresetName || defName).trim();
  if (!name) {
    showToast('Isi nama preset terlebih dahulu', 'error');
    if (inp) inp.focus();
    return;
  }
  const ok = await StoLedgerDB.savePreset({
    name,
    mapping: _smartImport.mapping,
    options: _smartImport.options
  });
  if (ok) {
    _smartImport.presets = await StoLedgerDB.listPresets();
    _smartImport.pendingPresetName = name;
    showToast(`Preset "${name}" disimpan`, 'success');
    refreshSmartImportView();
  }
}

async function exportSmartCleanedTemplate() {
  if (!_smartImport || !appState.excelData || !appState.excelData.length) {
    showToast('Belum ada baris data bersih untuk diexport', 'error');
    return;
  }
  if (!(await ensureXlsxReady())) {
    showToast('Library Excel gagal dimuat.', 'error');
    return;
  }
  const XLSX = window.XLSX;
  const headers = ['Material Code', 'Material Name', 'Spesifikasi', 'Kategori', 'Tanggal Kedatangan', 'Batch', 'Lokasi', 'Stok Inventory', 'Unit', 'Supplier'];
  const rawAoa = [headers];
  appState.excelData.forEach(r => {
    rawAoa.push(headers.map(h => r[h] !== undefined ? r[h] : ''));
  });
  const san = typeof sanitizeExcelCell === 'function' ? sanitizeExcelCell : (v => v);
  const aoa = rawAoa.map(row => row.map(san));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{wch:16}, {wch:30}, {wch:26}, {wch:16}, {wch:16}, {wch:16}, {wch:18}, {wch:14}, {wch:9}, {wch:22}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Master Siap Isi');
  const base = _smartImport.fileName.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
  XLSX.writeFile(wb, `${base}_ReadyForSTO.xlsx`);
  showToast('Template bersih siap isi berhasil diunduh', 'success');
}

function handleExcelUpload(event) {
  if (appState.auth.role !== 'admin') {
    showToast('Upload data barang hanya tersedia untuk akun Admin', 'error');
    if (event && event.target) event.target.value = '';
    return;
  }
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  resetUploadState();
  _uploadGapStore.clear();
  const validDiv = document.getElementById('upload-validation');
  const progBox = document.getElementById('upload-prog-box');
  if (validDiv) {
    validDiv.innerHTML = `<div class="settings-status" style="background:var(--blue-lt);color:var(--blue)">${SVG.loader}<span>Membaca &amp; menganalisa struktur ${escapeHtml(file.name)}...</span></div>`;
  }
  if (progBox) {
    updateUploadProgBoxes([progBox], {
      state: 'active',
      pct: 42,
      indeterminate: true,
      label: `Membaca file ${file.name}...`,
      subLabel: 'Menganalisa sheet, header kolom, dan baris data...'
    });
  }

  const clearParseProg = () => {
    if (progBox) { progBox.style.display = 'none'; progBox.innerHTML = ''; }
  };

  const reader = new FileReader();
  reader.onload = async (e) => {
    input.value = '';
    try {
      const parsed = await parseExcelInWorker(e.target.result);
      const { mode, data, empty, summary, header, headerRowIndex } = parsed;
      clearParseProg();

      if (empty || !data || !data.length) {
        validDiv.innerHTML = `<div class="settings-status error">${SVG.error}<span>File tidak punya baris data</span></div>`;
        return;
      }

      if (mode === 'raw' || !summary) {
        const inferred = inferSmartColumnMapping(header, data);
        const presets = (typeof StoLedgerDB !== 'undefined') ? await StoLedgerDB.listPresets() : [];
        _smartImport = {
          fileName: file.name,
          headerRowIndex: headerRowIndex || 0,
          rawHeaders: inferred.headers,
          rawRows: data,
          mapping: inferred.mapping,
          diagnostics: inferred,
          presets,
          activePresetId: '',
          options: {
            leafOnly: !!inferred.hasHierarchyLevels,
            excludeServ: !!inferred.hasServCodes,
            cleanMultiline: true,
            normalizeUnits: true,
            defaultLokasi: 'GUDANG-UTAMA',
            defaultQty: 0,
            fillEmptyQtyZero: false,
            sumByCode: false
          }
        };
        refreshSmartImportView();
        const readyEl = document.getElementById('upload-ready-bar') || validDiv;
        if (readyEl && typeof readyEl.scrollIntoView === 'function') {
          readyEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        return;
      }

      _stdUploadState = {
        fileName: file.name,
        rawData: data,
        header: Array.isArray(header) ? header : [],
        sumByCode: false
      };
      refreshStdUploadView();
      const readyEl = document.getElementById('upload-ready-bar') || validDiv;
      if (readyEl && typeof readyEl.scrollIntoView === 'function') {
        readyEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (err) {
      clearParseProg();
      validDiv.innerHTML = `<div class="settings-status error">${SVG.error}<span>Error membaca file: ${escapeHtml(err.message)}</span></div>`;
    }
  };
  reader.onerror = () => {
    input.value = '';
    clearParseProg();
    validDiv.innerHTML = `<div class="settings-status error">${SVG.error}<span>File tidak bisa dibaca</span></div>`;
  };
  reader.onabort = () => {
    input.value = '';
    clearParseProg();
  };
  reader.readAsArrayBuffer(file);
}

function refreshStdUploadView() {
  if (!_stdUploadState) return;
  const st = _stdUploadState;
  const raw = Array.isArray(st.rawData) ? st.rawData : [];
  const rawCodes = new Set(raw.map(r => String((r && r['Material Code']) || '').trim().toLowerCase()).filter(Boolean));
  const hasMultiPerItem = raw.length > rawCodes.size;
  const hasBatchValues = raw.some(r => String((r && r['Batch']) || '').trim() !== '');

  const useSum = !!st.sumByCode && typeof aggregateMasterRowsByCode === 'function';
  const agg = useSum ? aggregateMasterRowsByCode(raw) : null;
  const effectiveData = agg ? agg.rows : raw;
  const effHeader = useSum ? st.header.filter(h => h !== 'Batch') : st.header;
  const summary = buildMasterValidationSummary(effectiveData, effHeader);

  let prefixHtml = '';
  if (hasMultiPerItem || hasBatchValues || useSum) {
    prefixHtml = `<div class="list-card smap-card" style="margin-bottom:12px"><div style="padding:12px 16px">
      <label class="smap-chk" style="margin:0"><input type="checkbox" ${useSum ? 'checked' : ''} data-change="std-upload-sum-toggle"><span><b>Gabungkan (Sum) setiap batch per item</b> — upload 1 total stok tanpa Batch per Kode Barang</span></label>
      <div style="font-size:12px;color:var(--tx2);margin-top:6px;line-height:1.45">${agg
        ? `Aktif: <b>${agg.stats.sourceRows}</b> baris digabung menjadi <b>${agg.stats.groupedItems}</b> item unik (kolom Batch dikosongkan, Total Stok <b>${fmtNumId(agg.stats.totalStok)}</b>). Operator akan menambahkan Batch saat hitung STO.`
        : 'Centang opsi ini jika file Excel masih berisi baris per batch dan Anda ingin menjumlahkan stoknya per Kode Barang tanpa Batch (operator akan mengisi Batch saat hitung di lapangan).'
      }</div>
    </div></div>`;
  }
  renderUploadPreviewAndGaps(st.fileName, effectiveData, summary, prefixHtml);
}

function onStdUploadSumToggle(checked) {
  if (!_stdUploadState) return;
  _stdUploadState.sumByCode = !!checked;
  refreshStdUploadView();
}

async function confirmAndUploadExcel() {
  if (appState.auth.role !== 'admin') {
    showToast('Unggah master data ke cloud hanya tersedia untuk akun Admin', 'error');
    return;
  }
  if (!appState.excelData || !appState.excelData.length) {
    showToast('Tidak ada data untuk diupload', 'error');
    return;
  }
  if (!appState.currentAccount) {
    showToast('Pilih gudang terlebih dahulu', 'error');
    showPage('page-accounts');
    return;
  }
  if (!appState.config.cloudSyncUrl) {
    showToast('Atur Cloud Sync URL di Pengaturan', 'error');
    showPage('page-settings');
    return;
  }

  const btn = document.getElementById('upload-btn');
  const inlineBtn = document.getElementById('upload-inline-btn');
  if ((btn && btn.disabled) || (inlineBtn && inlineBtn.disabled) || _uploadInFlight) return;

  const mode = document.querySelector('input[name="upload-mode"]:checked')?.value === 'replace' ? 'replace' : 'upsert';
  const rowsAll = appState.excelData;
  const n = rowsAll.length;
  if (mode === 'replace') {
    const ok = await confirmDialog({
      title: 'Ganti Total Snapshot Gudang?',
      html: `Seluruh baris master lama di gudang <b>${escapeHtml(appState.currentAccount.name)}</b> akan diganti dengan <b>${n}</b> baris dari file baru ini.<br><br>Riwayat sesi STO sebelumnya tetap aman dan tidak dihapus.`,
      okText: 'Ya, Ganti Total',
      cancelText: 'Batal'
    });
    if (ok !== 'ok') return;
  }

  _uploadInFlight = true;
  const setActionBtns = (disabled, innerHtml) => {
    [btn, inlineBtn].forEach((b) => {
      if (!b) return;
      b.disabled = disabled;
      if (innerHtml) {
        b.innerHTML = innerHtml;
      } else {
        const defLbl = (b.dataset && b.dataset.defaultLabel) || (btn && btn.dataset && btn.dataset.defaultLabel) || 'Lanjutkan Upload';
        b.innerHTML = `${SVG.cloud}<span>${escapeHtml(defLbl)}</span>`;
      }
    });
  };
  setActionBtns(true);

  const vd = document.getElementById('upload-validation');
  const mw = document.getElementById('upload-mode-wrap');
  const progBox = document.getElementById('upload-prog-box');
  const inlineProgBox = document.getElementById('upload-inline-prog');
  const progTargets = [progBox, inlineProgBox].filter(Boolean);
  const CHUNK_SIZE = 350;
  const totalChunks = Math.max(1, Math.ceil(n / CHUNK_SIZE));
  let sentRows = 0;
  let committedChunks = 0;
  let totalUpdated = 0;
  let totalInserted = 0;
  let totalRemoved = 0;
  let failedMsg = '';
  let abortedAuth = false;
  let visualPct = 12;
  let activeLabel = `Menyiapkan ${n} baris...`;
  let activeSubLabel = `Menghubungkan ke server (${appState.currentAccount.name})...`;

  const stopProgTimer = () => {
    if (_uploadProgTimer) { clearInterval(_uploadProgTimer); _uploadProgTimer = null; }
  };

  try {
    const prevErr = document.getElementById('upload-err');
    if (prevErr) prevErr.remove();

    let rotatedPeriod = null;
    const uploadId = (mode === 'replace' && totalChunks > 1)
      ? ('upl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8))
      : '';

    for (let ci = 0; ci < totalChunks; ci++) {
      const slice = rowsAll.slice(ci * CHUNK_SIZE, (ci + 1) * CHUNK_SIZE);
      const chunkMode = ci === 0 ? mode : 'upsert';
      const basePct = Math.round((ci / totalChunks) * 100);
      const floorPct = Math.max(basePct + 6, ci === 0 ? 12 : basePct + 4);
      const ceilPct = Math.min(92, Math.max(floorPct + 8, Math.round(((ci + 0.85) / totalChunks) * 100)));
      visualPct = Math.max(visualPct, floorPct);
      activeLabel = totalChunks > 1
        ? `Mengirim bagian ${ci + 1}/${totalChunks} (${sentRows}/${n} baris)...`
        : `Mengirim ${n} baris ke gudang ${appState.currentAccount.name}...`;
      activeSubLabel = totalChunks > 1
        ? `Batch ${ci + 1} berisi ${slice.length} baris — sedang diproses server`
        : `Mengunggah ${slice.length} baris ke server...`;

      setActionBtns(true, `${SVG.loader}<span>${escapeHtml(activeLabel)}</span>`);
      updateUploadProgBoxes(progTargets, { state: 'active', pct: visualPct, label: activeLabel, subLabel: activeSubLabel });

      if (ci === 0) {
        const scrollTarget = (inlineProgBox && inlineProgBox.style.display !== 'none') ? inlineProgBox : progBox;
        if (scrollTarget && typeof scrollTarget.scrollIntoView === 'function') {
          scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }

      stopProgTimer();
      _uploadProgTimer = setInterval(() => {
        if (visualPct < ceilPct) {
          visualPct = Math.min(ceilPct, visualPct + Math.max(1, Math.ceil((ceilPct - visualPct) * 0.2)));
          updateUploadProgBoxes(progTargets, { state: 'active', pct: visualPct, label: activeLabel, subLabel: activeSubLabel });
        }
      }, 420);

      const payloadParams = {
        sheetName: appState.currentAccount.sheetName,
        rows: slice,
        mode: chunkMode
      };
      if (uploadId) {
        payloadParams.uploadId = uploadId;
        payloadParams.chunkIndex = ci;
        payloadParams.totalChunks = totalChunks;
        payloadParams.finalizeReplace = (mode === 'replace' && ci === totalChunks - 1);
      }

      let data = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) {
          activeSubLabel = `Server sibuk atau koneksi lambat — mencoba ulang (${attempt + 1}/3)...`;
          setActionBtns(true, `${SVG.loader}<span>Mencoba ulang bagian ${ci + 1}/${totalChunks} (${attempt + 1}/3)...</span>`);
          updateUploadProgBoxes(progTargets, { state: 'active', pct: visualPct, label: activeLabel, subLabel: activeSubLabel });
        }
        data = await callApi('upsertMaster', payloadParams, { timeout: 60000 });
        if ((data && data.ok) || (data && data.authExpired)) break;
        if (!(data && (data.busy || data.offline)) || attempt === 2) break;
        await new Promise(r => setTimeout(r, 900 * (attempt + 1)));
      }

      stopProgTimer();

      if (!data || !data.ok) {
        if (data && data.authExpired) {
          abortedAuth = true;
          break;
        }
        const errMsg = (data && data.offline)
          ? `${data.error || 'Koneksi terputus'}.`
          : ((data && data.error) || 'Upload gagal');
        const stagedNote = uploadId
          ? 'Master lama di server masih utuh.'
          : `${sentRows} baris pertama sudah tersimpan.`;
        failedMsg = committedChunks > 0
          ? `Gagal di bagian ${ci + 1}/${totalChunks} (${stagedNote}): ${errMsg}`
          : `${errMsg}${data && data.offline ? ' Data belum terkirim, file masih siap — coba lagi.' : ''}`;
        break;
      }

      committedChunks++;
      sentRows += slice.length;
      totalUpdated += Number(data.updated || 0);
      totalInserted += Number(data.inserted !== undefined ? data.inserted : slice.length);
      totalRemoved += Number(data.removed || 0);
      if (data.periodRotated) rotatedPeriod = data.periodRotated;
      visualPct = Math.max(visualPct, Math.min(96, Math.round((committedChunks / totalChunks) * 100)));
    }

    if (committedChunks > 0 && typeof StoMasterCache !== 'undefined') {
      await StoMasterCache.remove(appState.currentAccount.sheetName);
    }
    if (rotatedPeriod && typeof StoLedgerDB !== 'undefined') {
      await StoLedgerDB.putCache(appState.currentAccount.sheetName, {
        periodId: (rotatedPeriod.newPeriod && rotatedPeriod.newPeriod.periodId) || '',
        mutVer: String(Date.now()),
        mutations: []
      });
      if (rotatedPeriod.newPeriod) {
        await StoLedgerDB.putPeriods(appState.currentAccount.sheetName, {
          activePeriod: rotatedPeriod.newPeriod,
          periods: [rotatedPeriod.newPeriod]
        });
      }
    }

    if (!failedMsg && !abortedAuth) {
      const perTxt = (rotatedPeriod && rotatedPeriod.newPeriod) ? ` · Periode baru ${rotatedPeriod.newPeriod.periodId} dimulai` : '';
      const detailTxt = mode === 'replace'
        ? `Snapshot diganti total: ${totalInserted} baris baru (${totalRemoved} baris lama diganti)${perTxt}`
        : `${sentRows} baris diproses (${totalUpdated} diperbarui, ${totalInserted} baru)`;
      updateUploadProgBoxes(progTargets, { state: 'done', pct: 100, label: `Selesai mengirim ${n} baris`, subLabel: detailTxt });
      appState.excelData = null;
      _smartImport = null;
      _stdUploadState = null;
      if (btn) btn.style.display = 'none';
      if (mw) mw.style.display = 'none';
      if (typeof playTxSound === 'function') playTxSound('done', 'upload-master');
      showToast(detailTxt, 'success');
      if (vd) {
        vd.innerHTML = `<div class="list-card" style="border-color:var(--green)"><div style="padding:14px 16px">
          <div class="settings-status success" style="margin-bottom:10px">${SVG.check}<span>${escapeHtml(detailTxt)} · ${new Date().toLocaleString('id-ID')}</span></div>
          <button type="button" class="btn btn-primary" style="margin-bottom:8px" data-page="page-mutasi">Buka Buku Mutasi Harian</button>
          <button type="button" class="btn btn-secondary" style="margin-bottom:8px" data-page="page-sampling">Lanjut ke STO</button>
          <button type="button" class="btn btn-ghost" data-act="reset-upload">Upload File Lain</button></div></div>`;
      }
    } else if (!abortedAuth && failedMsg) {
      updateUploadProgBoxes(progTargets, {
        state: 'error',
        pct: Math.max(8, visualPct),
        label: 'Upload terhenti',
        subLabel: failedMsg
      });
      showToast(failedMsg, 'error');
      if (vd) {
        vd.insertAdjacentHTML('afterbegin', `<div class="error-box" id="upload-err"><h4>${SVG.warn} Upload gagal</h4><div style="font-size:12px;color:var(--tx2)">${escapeHtml(failedMsg)}</div></div>`);
      }
    } else if (abortedAuth) {
      updateUploadProgBoxes(progTargets, {
        state: 'error',
        pct: Math.max(8, visualPct),
        label: 'Sesi login berakhir',
        subLabel: 'Silakan login ulang lalu tekan Lanjutkan Upload.'
      });
    }
  } finally {
    stopProgTimer();
    _uploadInFlight = false;
    setActionBtns(false);
  }
}

// ====== EXPORT PDF (SAMPLING STO) — Laporan STO standar manufaktur ======
function buildStoExportRows(rows, exportMeta) {
  const tol = getTol(exportMeta && exportMeta.tolerancePercent, appState.config.tolerancePercent);
  const blindMask = !!(exportMeta && exportMeta.blindMask);
  const { gm, batchlessCodes } = ensureGroupCaches(rows);
  const seen = new Set();
  return rows.map((r, i) => {
    const rawSistem = Number(r.stokSistem) || 0;
    const g = gm.get(gkey(r, batchlessCodes));
    const wg = !!(g && (g.walk || g.batchless));
    const isBatchlessMasterCovered = isBatchlessMasterPlaceholder(r, g);
    const own = r.stokFisik !== '' && r.stokFisik !== undefined && r.stokFisik !== null;
    const isWalkOrBatchCovered = !!(g && (g.walk || isBatchlessMasterCovered));
    const hasValue = own || (isWalkOrBatchCovered && g.counted);
    let selisih = '-', variancePercent = null, status = blindMask ? (hasValue ? 'blind' : 'pending') : 'pending', needRecount = false;
    const fis = own ? Number(r.stokFisik) : 0;
    if (hasValue && !blindMask) {
      const c = wg ? classifyVariance(g.fisik, g.sistem, tol) : classifyVariance(fis, rawSistem, tol);
      selisih = wg ? fis - rawSistem : c.selisih;
      variancePercent = c.variancePercent;
      status = c.status;
      needRecount = c.needRecount;
    } else if (blindMask && hasValue) {
      selisih = 'Tertutup';
    }
    let unitFirst = true;
    if (wg) { unitFirst = !seen.has(g.key); seen.add(g.key); }
    let cara = r.calcNote || (isBatchlessMasterCovered ? 'Master tanpa batch (digabung ke rincian batch)' : (hasValue && !own ? 'Tidak ditemukan di lokasi ini' : '-'));
    const expOps = (Array.isArray(r.operators) && r.operators.filter(o => o && !o.del).length > 1)
      ? r.operators.filter(o => o && !o.del).map((o, oIdx) => `#${oIdx + 1} ${o.op || '-'}: ${o.qty}${o.tagNo ? ' [' + o.tagNo + ']' : ''}`)
      : ((own && Array.isArray(r.countRecords) && r.countRecords.length > 1 && Math.abs(r.countRecords.reduce((s, x) => s + (Number(x.qty) || 0), 0) - fis) <= 1e-6)
        ? r.countRecords.map((cr, cIdx) => `#${cIdx + 1} ${cr.op || '-'}: ${cr.qty}${cr.tagNo ? ' [' + cr.tagNo + ']' : ''}`)
        : []);
    if (expOps.length) {
      const splitNote = 'Rincian per item: ' + expOps.join(' + ');
      cara = cara === '-' ? splitNote : (cara + ' | ' + splitNote);
    }
    if (!blindMask && wg && g.counted && unitFirst) {
      cara += (cara === '-' ? '' : ' | ') + (g.batchless ? `Total barang: fisik ${g.fisik} / sistem ${g.sistem}` : `Total kode+batch: fisik ${g.fisik} / sistem ${g.sistem}`);
    }
    const refAgeDate = (exportMeta && (exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt)) || new Date().toISOString();
    const ageDays = calcStockAgeDays(r['Tanggal Kedatangan'], refAgeDate);
    return {
      no: i + 1,
      kode: r['Material Code'] || '',
      nama: r['Material Name'] || '',
      spesifikasi: r['Spesifikasi'] || '-',
      kategori: r['Kategori'] || '-',
      tglDatang: formatDateOnly(r['Tanggal Kedatangan']),
      ageDays,
      lokasi: r['Lokasi'] || '',
      lokasiAsal: String(r.lokasiAsal || ''),
      batch: r['Batch'] || '',
      tagNo: String(r.tagNo || '').trim(),
      batchAsal: String(r.batchAsal || ''),
      supplier: r['Supplier'] || '-',
      unit: r['Unit'] || '',
      stokMaster: blindMask ? 'Tertutup' : ((r.stokMaster !== undefined && r.stokMaster !== null) ? Number(r.stokMaster) : rawSistem),
      mutNet: blindMask ? 'Tertutup' : Number(r.mutNet || 0),
      mutIn: blindMask ? 'Tertutup' : Number(r.mutIn || 0),
      mutOut: blindMask ? 'Tertutup' : Number(r.mutOut || 0),
      mutReject: blindMask ? 'Tertutup' : Number(r.mutReject || 0),
      sistem: blindMask ? 'Tertutup' : rawSistem,
      fisik: hasValue ? fis : '-',
      hasValue,
      fisikNum: hasValue ? fis : null,
      caraHitung: cara,
      reasonCode: String(r.reasonCode || ''),
      recounted: !!r.recounted,
      blindMasked: blindMask,
      batchless: !!(g && g.batchless),
      isBatchlessMasterCovered,
      selisih, variancePercent, status, needRecount, unitFirst
    };
  });
}

async function exportPdf(rowsArg, exportMeta) {
  const hasExplicitRows = Array.isArray(rowsArg);
  const metaSheet = (exportMeta && exportMeta.sheetName) || (appState.currentAccount && appState.currentAccount.sheetName) || '';
  const metaWhName = (exportMeta && exportMeta.warehouseName) || (appState.currentAccount && appState.currentAccount.name) || metaSheet || '';
  if (!hasExplicitRows && !appState.currentAccount) {
    showToast('Pilih gudang terlebih dahulu', 'error');
    showPage('page-accounts');
    return;
  }

  const rows = hasExplicitRows ? rowsArg : (appState.rows || []);
  if (!rows.length) {
    showToast('Belum ada data sampling untuk diexport', 'error');
    return;
  }

  if (!(await ensureJspdfReady())) {
    showToast('Library PDF gagal dimuat. Periksa koneksi lalu coba lagi.', 'error');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 10;
  const usableW = pageW - marginX * 2;

  const whLabelName = metaWhName || '-';
  const whLabelSheet = metaSheet || '-';
  const exportTol = getTol(exportMeta && exportMeta.tolerancePercent, appState.config.tolerancePercent);
  const metaOps = (exportMeta && Array.isArray(exportMeta.participants) && exportMeta.participants.length)
    ? exportMeta.participants.join(', ')
    : ((exportMeta && exportMeta.operator) ? exportMeta.operator : (appState.auth.username || appState.config.username || '-'));
  const metaDateObj = (exportMeta && (exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt))
    ? (parseSafeDate(exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt) || new Date())
    : new Date();
  const metaDateStr = metaDateObj.toLocaleString('id-ID');
  const scopeStr = formatSamplingScope(exportMeta) || 'Standard';
  const cutOffStr = (exportMeta && exportMeta.cutOffAt) ? fmtTs(exportMeta.cutOffAt) : '-';
  const periodStr = (exportMeta && exportMeta.periodId) || '-';
  const maskBlind = !!((exportMeta && exportMeta.blindMask)
    || (exportMeta && exportMeta.status && exportMeta.status !== 'final' && exportMeta.blindCount)
    || (!hasExplicitRows && typeof isSessionBlind === 'function' && isSessionBlind() && typeof isFinalSid === 'function' && !isFinalSid(appState.sessionId)));
  const effectiveMeta = exportMeta ? { ...exportMeta, blindMask: maskBlind } : { blindMask: maskBlind };

  const statusLabel = {
    match: 'Sesuai',
    minor: 'Toleransi',
    major: 'ULANG!',
    unrecorded: 'Tak Tercatat',
    criticalShort: 'HILANG!',
    blind: 'Blind',
    pending: 'Belum'
  };

  const enriched = buildStoExportRows(rows, effectiveMeta);
  const U = enriched.filter(r => r.unitFirst);
  const total = U.length;
  const filled = U.filter(r => r.status !== 'pending').length;
  const matchCount = maskBlind ? 0 : U.filter(r => r.status === 'match').length;
  const minorCount = maskBlind ? 0 : U.filter(r => r.status === 'minor').length;
  const majorCount = maskBlind ? 0 : U.filter(r => r.needRecount).length;
  const verifiedRecountCount = maskBlind ? 0 : U.filter(r => r.needRecount && r.recounted).length;
  const ira = (!maskBlind && filled > 0) ? Math.round(((matchCount + minorCount) / filled) * 1000) / 10 : null;
  const companyLabel = (exportMeta && exportMeta.company) || appState.config.company || APP_NAME;

  const pdfClean = (typeof sanitizePdfText === 'function') ? sanitizePdfText : (s => String(s === undefined || s === null ? '' : s));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 30, 51);
  doc.text(pdfClean(`${companyLabel} - Laporan Stock Take Opname (STO)`), marginX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(pdfClean(`Gudang: ${whLabelName} (${whLabelSheet})  ·  Operator: ${metaOps}  ·  Tanggal: ${metaDateStr}`), marginX, 19);
  doc.text(pdfClean(`Cakupan: ${scopeStr}  ·  Toleransi: ${exportTol}%  ·  Periode: ${periodStr}  ·  Cut-off: ${cutOffStr}`), marginX, 23.8);

  const pdfAudit = buildStoAuditData(rows, effectiveMeta);
  const paceSummaryPart = (pdfAudit && pdfAudit.pace && pdfAudit.pace.hasMeasure)
    ? `  ·  Rata-rata: ${pdfAudit.pace.avgPerItemLabel}/item, ${pdfAudit.pace.avgPerLocLabel}/lokasi`
    : '';
  const summaryLine = maskBlind
    ? `Total Item: ${total}  ·  Terisi: ${filled}  ·  Mode Blind Count aktif (angka sistem & selisih disembunyikan)${paceSummaryPart}`
    : `Total Item: ${total}  ·  Terisi: ${filled}  ·  Sesuai: ${matchCount}  ·  Toleransi: ${minorCount}  ·  Perlu Ulang: ${majorCount}${majorCount ? ` (Verif: ${verifiedRecountCount})` : ''}  ·  IRA: ${ira === null ? '-' : ira + '%'}${paceSummaryPart}`;
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(marginX, 26.5, usableW, 7, 1.2, 1.2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 30, 51);
  doc.text(pdfClean(summaryLine), marginX + 2.5, 31.1);

  const cols = [
    { label: 'No', w: 9, align: 'right' },
    { label: 'Kode Material', w: 28, align: 'left' },
    { label: 'Nama Material', w: 48, align: 'left' },
    { label: 'Batch', w: 20, align: 'left' },
    { label: 'Lokasi', w: 24, align: 'left' },
    { label: 'Tag STO', w: 20, align: 'left' },
    { label: 'Unit', w: 12, align: 'left' },
    { label: 'Sistem', w: 16, align: 'right' },
    { label: 'Fisik', w: 16, align: 'right' },
    { label: 'Selisih', w: 16, align: 'right' },
    { label: 'Status', w: 26, align: 'left' },
    { label: 'Catatan / Alasan', w: 42, align: 'left' }
  ];

  const sumCols = [
    { label: 'No', w: 9, align: 'right' },
    { label: 'Kode Material', w: 30, align: 'left' },
    { label: 'Nama Material', w: 54, align: 'left' },
    { label: 'Batch Tercatat', w: 46, align: 'left' },
    { label: 'Lokasi', w: 34, align: 'left' },
    { label: 'Unit', w: 12, align: 'left' },
    { label: 'Total Sistem', w: 20, align: 'right' },
    { label: 'Total Fisik', w: 20, align: 'right' },
    { label: 'Selisih', w: 20, align: 'right' },
    { label: 'Status', w: 32, align: 'left' }
  ];

  const fit = (txt, maxW) => {
    let s = pdfClean(txt).replace(/[\r\n]+/g, ' ');
    if (doc.getTextWidth(s) <= maxW) return s;
    while (s.length > 1 && doc.getTextWidth(s + '..') > maxW) s = s.slice(0, -1);
    return s + '..';
  };

  const drawColsHead = (yy, colDef) => {
    doc.setFillColor(10, 93, 176);
    doc.rect(marginX, yy, usableW, 7.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    let cx = marginX;
    colDef.forEach(c => {
      const tx = c.align === 'right' ? cx + c.w - 1.8 : cx + 1.8;
      doc.text(c.label, tx, yy + 5, { align: c.align });
      cx += c.w;
    });
    return yy + 7.5;
  };
  const drawHead = (yy) => drawColsHead(yy, cols);

  let y = 36;
  const pdfSumList = (pdfAudit && Array.isArray(pdfAudit.itemSummaries)) ? pdfAudit.itemSummaries : [];
  if (pdfSumList.length) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 30, 51);
    doc.text(pdfClean('1. Ringkasan Evaluasi per Barang (SKU)'), marginX, y + 3.5);
    y += 5.5;
    y = drawColsHead(y, sumCols);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    pdfSumList.forEach((s, idx) => {
      if (y > pageH - 14) {
        doc.addPage();
        y = drawColsHead(12, sumCols);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.3);
      }
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, usableW, 6.6, 'F');
      }
      doc.setDrawColor(230, 235, 242);
      doc.line(marginX, y + 6.6, marginX + usableW, y + 6.6);
      doc.setTextColor(15, 30, 51);
      const selTx = maskBlind ? (s.hasValue ? 'Blind' : '-') : (!s.hasValue || s.selisih === null ? '-' : ((Number(s.selisih) > 0 ? '+' : '') + fmtNumId(s.selisih)));
      const stTx = maskBlind ? (s.hasValue ? 'Terisi' : 'Belum') : ((statusLabel[s.statusKey] || s.statusLabel || s.statusKey) + (s.recounted ? ' (Verif)' : ''));
      const vals = [
        String(idx + 1),
        s.kode || '-',
        s.nama || '-',
        s.batchLabel || '-',
        s.locLabel || '-',
        s.unit || '-',
        maskBlind ? '-' : fmtNumId(s.sistem),
        s.hasValue ? fmtNumId(s.fisik) : '-',
        selTx,
        stTx
      ];
      let cx = marginX;
      sumCols.forEach((c, ci) => {
        const tx = c.align === 'right' ? cx + c.w - 1.8 : cx + 1.8;
        doc.text(fit(vals[ci], c.w - 3.2), tx, y + 4.5, { align: c.align });
        cx += c.w;
      });
      y += 6.6;
    });
    y += 5;
  }

  if (y > pageH - 22) {
    doc.addPage();
    y = 12;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 30, 51);
  doc.text(pdfClean('2. Rincian per Batch & Lokasi'), marginX, y + 3.5);
  y = drawHead(y + 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);

  enriched.forEach((r, idx) => {
    if (y > pageH - 14) {
      doc.addPage();
      y = drawHead(12);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.3);
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, usableW, 6.6, 'F');
    }
    doc.setDrawColor(230, 235, 242);
    doc.line(marginX, y + 6.6, marginX + usableW, y + 6.6);
    doc.setTextColor(15, 30, 51);

    const selTx = maskBlind ? (r.hasValue ? 'Blind' : '-') : (r.selisih === '-' ? '-' : ((Number(r.selisih) > 0 ? '+' : '') + fmtNumId(r.selisih)));
    const stTx = maskBlind ? (r.hasValue ? 'Terisi' : 'Belum') : ((statusLabel[r.status] || r.status) + (r.recounted ? ' (Verif)' : ''));
    const noteParts = [r.reasonCode || '', r.caraHitung && r.caraHitung !== '-' ? r.caraHitung : ''].filter(Boolean).join(' · ');
    const vals = [
      String(r.no),
      r.kode || '-',
      r.nama || '-',
      r.batch || '-',
      r.lokasi || '-',
      r.tagNo || '-',
      r.unit || '-',
      maskBlind ? '-' : fmtNumId(r.sistem),
      r.hasValue ? fmtNumId(r.fisikNum) : '-',
      selTx,
      stTx,
      noteParts || '-'
    ];
    let cx = marginX;
    cols.forEach((c, ci) => {
      const tx = c.align === 'right' ? cx + c.w - 1.8 : cx + 1.8;
      doc.text(fit(vals[ci], c.w - 3.2), tx, y + 4.5, { align: c.align });
      cx += c.w;
    });
    y += 6.6;
  });

  const totalPages = typeof doc.getNumberOfPages === 'function' ? doc.getNumberOfPages() : 1;
  for (let p = 1; p <= totalPages; p++) {
    if (typeof doc.setPage === 'function') doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(pdfClean(`${companyLabel} · STO ${whLabelSheet} · Dicetak ${new Date().toLocaleString('id-ID')}`), marginX, pageH - 5.5);
    doc.text(`Halaman ${p} / ${totalPages}`, pageW - marginX, pageH - 5.5, { align: 'right' });
  }

  const pdfSafeSheet = String(whLabelSheet || 'STO').replace(/[^\w.-]+/g, '_');
  doc.save(`STO_${pdfSafeSheet}_${new Date().toISOString().slice(0, 10)}.pdf`);
  if (typeof playTxSound === 'function') playTxSound('info', 'export-pdf');
  showToast('PDF berhasil diexport', 'success');
}

async function exportErpReconciliationExcel(rowsArg, exportMeta) {
  const hasExplicitRows = Array.isArray(rowsArg);
  const metaSheet = (exportMeta && exportMeta.sheetName) || (appState.currentAccount && appState.currentAccount.sheetName) || '';
  const metaWhName = (exportMeta && exportMeta.warehouseName) || (appState.currentAccount && appState.currentAccount.name) || metaSheet || '';
  const rows = hasExplicitRows ? rowsArg : (appState.rows || []);
  if (!rows.length) { showToast('Belum ada data STO untuk direkonsiliasi', 'error'); return; }
  const isAdminUser = !!(typeof appState !== 'undefined' && appState.auth && appState.auth.role === 'admin');
  const blindMask = !!(
    (exportMeta && exportMeta.blindMask) ||
    (!isAdminUser && exportMeta && exportMeta.status && exportMeta.status !== 'final' && exportMeta.blindCount) ||
    (!hasExplicitRows && typeof isBlindLiveSession === 'function' && isBlindLiveSession((appState.sessionDocConfig && appState.sessionDocConfig.status) || 'draft', appState.sessionDocConfig))
  );
  if (blindMask) {
    showToast('Rekonsiliasi ERP tidak tersedia saat Mode Blind Count aktif', 'error');
    return;
  }
  if (!(await ensureXlsxReady())) { showToast('Library Excel gagal dimuat.', 'error'); return; }

  const XLSX = window.XLSX;
  const enriched = buildStoExportRows(rows, exportMeta);
  const tol = getTol(exportMeta && exportMeta.tolerancePercent, appState.config.tolerancePercent);
  const metaDateObj = (exportMeta && (exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt))
    ? (parseSafeDate(exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt) || new Date())
    : new Date();

  const rawSummaryAoa = [
    [(exportMeta && exportMeta.company) || appState.config.company || APP_NAME],
    ['Ringkasan Rekonsiliasi ERP & Ledger Mutasi'],
    ['Gudang', `${metaWhName} (${metaSheet})`],
    ['Periode Ledger', (exportMeta && exportMeta.periodId) || '-'],
    ['Cut-off', (exportMeta && exportMeta.cutOffAt) ? fmtTs(exportMeta.cutOffAt) : metaDateObj.toLocaleString('id-ID')],
    ['Toleransi (%)', tol],
    [],
    ['Material Code', 'Material Name', 'Kategori', 'Batch', 'Lokasi', 'Unit', 'Master ERP', 'Masuk (IN)', 'Keluar (OUT)', 'Rusak (REJECT)', 'Net Mutasi', 'Stok Proyeksi', 'Fisik STO', 'Selisih vs Proyeksi', 'Usulan Adj vs Master ERP', 'Alasan / Catatan']
  ];

  const rawAdjAoa = [
    ['Usulan Adjustment Master ERP (Hanya Item yang Dihitung & Perlu Penyesuaian Master)'],
    ['Gudang', `${metaWhName} (${metaSheet})`, 'Periode', (exportMeta && exportMeta.periodId) || '-'],
    [],
    ['Material Code', 'Material Name', 'Batch', 'Lokasi', 'Unit', 'Qty Master ERP', 'Qty Fisik STO', 'Selisih Adj ERP (Fisik - Master)', 'Sumber Penyesuaian']
  ];

  const batchlessAdjMap = new Map();
  enriched.forEach(r => {
    const fisNum = r.hasValue ? r.fisikNum : '';
    const adjMaster = blindMask ? (r.hasValue ? 'Tertutup (Blind)' : '') : (r.hasValue ? (r.fisikNum - r.stokMaster) : '');
    rawSummaryAoa.push([
      r.kode, r.nama, r.kategori, r.batch, r.lokasi, r.unit,
      r.stokMaster, r.mutIn, r.mutOut, r.mutReject, r.mutNet, r.sistem,
      fisNum, r.hasValue ? r.selisih : '', adjMaster,
      [r.reasonCode, r.caraHitung !== '-' ? r.caraHitung : ''].filter(Boolean).join(' | ')
    ]);
    if (!blindMask && r.hasValue) {
      if (r.batchless) {
        const k = String(r.kode || '').trim().toLowerCase();
        let agg = batchlessAdjMap.get(k);
        if (!agg) {
          agg = {
            kode: r.kode, nama: r.nama, unit: r.unit,
            batches: new Set(), locs: new Set(),
            stokMaster: 0, mutNet: 0, sistem: 0, fisikNum: 0,
            reasons: new Set()
          };
          batchlessAdjMap.set(k, agg);
        }
        if (r.batch) agg.batches.add(r.batch);
        if (r.lokasi) agg.locs.add(r.lokasi);
        agg.stokMaster += Number(r.stokMaster || 0);
        agg.mutNet += Number(r.mutNet || 0);
        agg.sistem += Number(r.sistem || 0);
        agg.fisikNum += Number(r.fisikNum || 0);
        if (r.reasonCode) agg.reasons.add(r.reasonCode);
      } else if (adjMaster !== 0) {
        const sourceNote = (r.fisikNum === r.sistem && r.mutNet !== 0)
          ? 'Sesuai dengan mutasi harian (belum terposting ke ERP)'
          : (r.reasonCode || 'Selisih fisik hasil STO');
        rawAdjAoa.push([r.kode, r.nama, r.batch, r.lokasi, r.unit, r.stokMaster, r.fisikNum, adjMaster, sourceNote]);
      }
    }
  });
  batchlessAdjMap.forEach(agg => {
    const adjMaster = agg.fisikNum - agg.stokMaster;
    if (adjMaster === 0) return;
    const batchesTx = [...agg.batches].join(', ') || 'Tanpa Batch';
    const locsTx = [...agg.locs].join(', ') || '-';
    const sourceNote = (agg.fisikNum === agg.sistem && agg.mutNet !== 0)
      ? 'Sesuai dengan mutasi harian (belum terposting ke ERP)'
      : ([...agg.reasons].join(' | ') || 'Selisih fisik hasil STO (gabungan master tanpa batch)');
    rawAdjAoa.push([agg.kode, agg.nama, batchesTx, locsTx, agg.unit, agg.stokMaster, agg.fisikNum, adjMaster, sourceNote]);
  });

  const san = typeof sanitizeExcelCell === 'function' ? sanitizeExcelCell : (v => v);
  const summaryAoa = rawSummaryAoa.map(row => row.map(san));
  const adjAoa = rawAdjAoa.map(row => row.map(san));

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(summaryAoa);
  ws1['!cols'] = [{wch:16},{wch:28},{wch:14},{wch:12},{wch:16},{wch:8},{wch:11},{wch:10},{wch:10},{wch:11},{wch:10},{wch:12},{wch:11},{wch:15},{wch:18},{wch:28}];
  const ws2 = XLSX.utils.aoa_to_sheet(adjAoa);
  ws2['!cols'] = [{wch:16},{wch:28},{wch:12},{wch:16},{wch:8},{wch:13},{wch:13},{wch:20},{wch:34}];
  XLSX.utils.book_append_sheet(wb, ws1, 'Rekonsiliasi Lengkap');
  XLSX.utils.book_append_sheet(wb, ws2, 'Usulan Adjustment ERP');
  const safeSheet = String(metaSheet || 'STO').replace(/[^\w.-]+/g, '_');
  XLSX.writeFile(wb, `Rekonsiliasi_ERP_${safeSheet}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  if (typeof playTxSound === 'function') playTxSound('info', 'export-reconcile');
  showToast('Excel Rekonsiliasi ERP berhasil diexport', 'success');
}

async function exportExcel(rowsArg, exportMeta) {
  const hasExplicitRows = Array.isArray(rowsArg);
  const metaSheet = (exportMeta && exportMeta.sheetName) || (appState.currentAccount && appState.currentAccount.sheetName) || '';
  const metaWhName = (exportMeta && exportMeta.warehouseName) || (appState.currentAccount && appState.currentAccount.name) || metaSheet || '';
  if (!hasExplicitRows && !appState.currentAccount) {
    showToast('Pilih gudang terlebih dahulu', 'error');
    showPage('page-accounts');
    return;
  }

  const rows = hasExplicitRows ? rowsArg : (appState.rows || []);
  if (!rows.length) {
    showToast('Belum ada data sampling untuk diexport', 'error');
    return;
  }

  if (!(await ensureXlsxReady())) {
    showToast('Library Excel gagal dimuat. Periksa koneksi lalu coba lagi.', 'error');
    return;
  }

  const XLSX = window.XLSX;
  const whLabelName = metaWhName || '-';
  const whLabelSheet = metaSheet || '-';
  const exportTol = getTol(exportMeta && exportMeta.tolerancePercent, appState.config.tolerancePercent);
  const metaOp = (exportMeta && exportMeta.operator) ? exportMeta.operator : (appState.config.username || '-');
  const metaDateObj = (exportMeta && (exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt))
    ? (parseSafeDate(exportMeta.date || exportMeta.updatedAt || exportMeta.cutOffAt) || new Date())
    : new Date();
  const metaDateStr = metaDateObj.toLocaleDateString('id-ID');
  const blindMask = !!(exportMeta && exportMeta.blindMask);
  const statusLabel = {
    match: 'Sesuai',
    minor: 'Toleransi',
    major: 'ULANG!',
    unrecorded: 'Tak Tercatat',
    criticalShort: 'HILANG!',
    blind: 'Sudah Dihitung (Blind)',
    pending: 'Belum'
  };

  const enriched = buildStoExportRows(rows, exportMeta);
  const U = enriched.filter(r => r.unitFirst);
  const total = U.length;
  const filled = U.filter(r => r.status !== 'pending').length;
  const matchCount = blindMask ? 0 : U.filter(r => r.status === 'match').length;
  const minorCount = blindMask ? 0 : U.filter(r => r.status === 'minor').length;
  const majorCount = blindMask ? 0 : U.filter(r => r.needRecount).length;
  const verifiedRecountCount = blindMask ? 0 : U.filter(r => r.needRecount && r.recounted).length;
  const aged180Count = enriched.filter(r => r.ageDays !== null && r.ageDays >= 180).length;
  const ira = (!blindMask && filled > 0) ? Math.round(((matchCount + minorCount) / filled) * 1000) / 10 : null;
  const scopeStr = formatSamplingScope(exportMeta) || 'Standard';
  const cutOffStr = (exportMeta && exportMeta.cutOffAt) ? fmtTs(exportMeta.cutOffAt) : '-';
  const companyLabel = (exportMeta && exportMeta.company) || appState.config.company || APP_NAME;

  const effectiveMeta = exportMeta ? { ...exportMeta, blindMask } : { blindMask };
  const auditExcel = buildStoAuditData(rows, effectiveMeta);
  const sumExcelRows = (auditExcel && Array.isArray(auditExcel.itemSummaries)) ? auditExcel.itemSummaries : [];

  const sumAoaRaw = [
    [companyLabel],
    ['Ringkasan Evaluasi per Barang (SKU)'],
    [],
    ['Gudang', `${whLabelName} (${whLabelSheet})`, '', 'Tanggal STO', metaDateStr],
    ['Operator', metaOp, '', 'Toleransi Selisih', `${exportTol}%`],
    ['Cakupan', scopeStr, '', 'Cut-off Master', cutOffStr],
    [],
    ['No', 'Kode Material', 'Nama Material', 'Spesifikasi', 'Kategori', 'Batch Tercatat', 'Lokasi', 'Unit', 'Total Sistem', 'Total Fisik', 'Selisih', 'Selisih %', 'Status', 'Alasan / Verifikasi']
  ];
  sumExcelRows.forEach((s, idx) => {
    const sisCell = blindMask ? 'Tertutup (Blind)' : s.sistem;
    const fisCell = s.hasValue ? s.fisik : '-';
    const selCell = blindMask ? (s.hasValue ? 'Tertutup (Blind)' : '-') : (s.hasValue && s.selisih !== null ? s.selisih : '-');
    const pctCell = (!blindMask && s.hasValue && s.variancePercent !== null) ? (Math.round(s.variancePercent * 10) / 10) : '-';
    const verifParts = [s.reasonCode || '', s.recounted ? 'Hitung Ulang Terverifikasi' : (s.needRecount ? 'Perlu Hitung Ulang' : '')].filter(Boolean).join(' | ') || '-';
    sumAoaRaw.push([
      idx + 1, s.kode, s.nama, s.spesifikasi || '-', s.kategori || '-', s.batchLabel, s.locLabel, s.unit || '-',
      sisCell, fisCell, selCell, pctCell, s.statusLabel, verifParts
    ]);
  });
  sumAoaRaw.push([]);
  sumAoaRaw.push(['Ringkasan Sesi']);
  sumAoaRaw.push(['Total Unit Evaluasi', total]);
  sumAoaRaw.push(['Terisi', filled]);
  sumAoaRaw.push(['Sesuai', blindMask ? 'Tertutup (Blind)' : matchCount]);
  sumAoaRaw.push(['Toleransi', blindMask ? 'Tertutup (Blind)' : minorCount]);
  sumAoaRaw.push(['Perlu Ulang', blindMask ? 'Tertutup (Blind)' : majorCount]);
  sumAoaRaw.push(['Ulang Terverifikasi', blindMask ? 'Tertutup (Blind)' : (majorCount > 0 ? `${verifiedRecountCount} / ${majorCount}` : '-')]);
  sumAoaRaw.push(['Stok Lama (>=180 hari)', aged180Count]);
  sumAoaRaw.push(['IRA (%)', blindMask ? 'Blind' : (ira === null ? '-' : ira)]);

  const rawAoa = [
    [companyLabel],
    ['Rincian Stock Take Opname (STO) per Batch & Lokasi'],
    [],
    ['Gudang', `${whLabelName} (${whLabelSheet})`, '', 'Tanggal STO', metaDateStr],
    ['Operator', metaOp, '', 'Toleransi Selisih', `${exportTol}%`],
    ['Cakupan', scopeStr, '', 'Cut-off Master', cutOffStr],
    [],
    ['No', 'Kode Material', 'Nama Material', 'Spesifikasi', 'Kategori', 'Tgl Kedatangan', 'Umur (Hari)', 'Lokasi', 'Batch', 'No Tag STO', 'Lokasi Asal', 'Batch Asal', 'Supplier', 'Unit', 'Master ERP', 'Net Mutasi', 'Stok Sistem/Proyeksi', 'Stok Fisik', 'Selisih', 'Selisih %', 'Cara Hitung', 'Status', 'Alasan Selisih', 'Verifikasi Ulang']
  ];

  enriched.forEach(r => {
    rawAoa.push([
      r.no, r.kode, r.nama, r.spesifikasi, r.kategori, r.tglDatang,
      r.ageDays !== null && r.ageDays !== undefined ? r.ageDays : '-',
      r.lokasi, r.batch, r.tagNo || '-',
      r.lokasiAsal || '-', r.batchAsal || '-',
      r.supplier, r.unit,
      r.stokMaster, r.mutNet, r.sistem, r.fisik, r.selisih, r.variancePercent === null ? '-' : r.variancePercent,
      r.caraHitung, statusLabel[r.status] || r.status,
      r.reasonCode || '-', r.recounted ? 'Sudah' : (r.needRecount ? 'Belum' : '-')
    ]);
  });

  rawAoa.push([]);
  rawAoa.push(['Ringkasan']);
  rawAoa.push(['Total Item', total]);
  rawAoa.push(['Terisi', filled]);
  rawAoa.push(['Sesuai', blindMask ? 'Tertutup (Blind)' : matchCount]);
  rawAoa.push(['Toleransi', blindMask ? 'Tertutup (Blind)' : minorCount]);
  rawAoa.push(['Perlu Ulang', blindMask ? 'Tertutup (Blind)' : majorCount]);
  rawAoa.push(['Ulang Terverifikasi', blindMask ? 'Tertutup (Blind)' : (majorCount > 0 ? `${verifiedRecountCount} / ${majorCount}` : '-')]);
  rawAoa.push(['Stok Lama (>=180 hari)', aged180Count]);
  rawAoa.push(['IRA (%)', blindMask ? 'Blind' : (ira === null ? '-' : ira)]);

  const san = typeof sanitizeExcelCell === 'function' ? sanitizeExcelCell : (v => v);
  const wsSum = XLSX.utils.aoa_to_sheet(sumAoaRaw.map(row => row.map(san)));
  wsSum['!cols'] = [
    { wch: 5 }, { wch: 16 }, { wch: 28 }, { wch: 18 }, { wch: 14 }, { wch: 26 }, { wch: 18 },
    { wch: 8 }, { wch: 13 }, { wch: 13 }, { wch: 11 }, { wch: 10 }, { wch: 18 }, { wch: 26 }
  ];
  const aoa = rawAoa.map(row => row.map(san));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 5 }, { wch: 16 }, { wch: 28 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 11 }, { wch: 12 },
    { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 8 }, { wch: 11 }, { wch: 11 }, { wch: 14 }, { wch: 11 }, { wch: 10 },
    { wch: 10 }, { wch: 20 }, { wch: 20 }, { wch: 24 }, { wch: 14 }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsSum, 'Ringkasan per Barang');
  XLSX.utils.book_append_sheet(wb, ws, 'Rincian Batch & Lokasi');
  const xlsSafeSheet = String(whLabelSheet || 'STO').replace(/[^\w.-]+/g, '_');
  XLSX.writeFile(wb, `STO_${xlsSafeSheet}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  if (typeof playTxSound === 'function') playTxSound('info', 'export-xls');
  showToast('Excel berhasil diexport', 'success');
}
