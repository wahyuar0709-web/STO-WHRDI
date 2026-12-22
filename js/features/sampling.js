// ====== TAG STO HELPERS ======
function normalizeTagKey(tag) {
  const s = String(tag === undefined || tag === null ? '' : tag).trim().replace(/\s+/g, ' ').toLowerCase();
  if (!s) return '';
  if (/^\d+$/.test(s)) return s.replace(/^0+(?=\d)/, '');
  return s;
}
function formatTagConflictLabel(cf) {
  if (!cf) return '';
  const sameNote = cf.existingTag && cf.existingTag !== cf.tag ? ` (tercatat ${cf.existingTag})` : '';
  return `${cf.tag}${sameNote}`;
}
function parseTagTokens(raw) {
  const parts = String(raw === undefined || raw === null ? '' : raw).split(/[,;\n]+/);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i].trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 40);
    if (!t) continue;
    const low = normalizeTagKey(t);
    if (!seen.has(low)) {
      seen.add(low);
      out.push(t);
    }
  }
  return out;
}
function formatTagTokens(raw) {
  return parseTagTokens(raw).join(', ').slice(0, 120);
}
function mergeTagTokens(existingRaw, addedRaw) {
  const all = [...parseTagTokens(existingRaw), ...parseTagTokens(addedRaw)];
  return parseTagTokens(all.join(', ')).join(', ').slice(0, 120);
}

let _tagIndexRev = 0;
let _rowTagIdx = null, _rowTagIdxRef = null, _rowTagIdxLen = -1, _rowTagIdxRev = -1;
let _shTagIdx = null, _shTagIdxRef = null, _shTagIdxSize = -1, _shTagIdxRev = -1;
function invalidateTagIndex() { _tagIndexRev++; _rowTagIdx = null; _shTagIdx = null; }
function getRowTagIndex() {
  const rows = (typeof appState !== 'undefined' && Array.isArray(appState.rows)) ? appState.rows : [];
  if (_rowTagIdx && _rowTagIdxRef === rows && _rowTagIdxLen === rows.length && _rowTagIdxRev === _tagIndexRev) return _rowTagIdx;
  const idx = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.tagNo) continue;
    const rToks = parseTagTokens(r.tagNo);
    for (let j = 0; j < rToks.length; j++) {
      const low = normalizeTagKey(rToks[j]);
      let list = idx.get(low);
      if (!list) { list = []; idx.set(low, list); }
      list.push({ rowIdx: i, tag: rToks[j], code: r['Material Code'] || '', name: r['Material Name'] || '', batch: r['Batch'] || '', lokasi: r['Lokasi'] || '', op: r.countedBy || '' });
    }
  }
  _rowTagIdx = idx; _rowTagIdxRef = rows; _rowTagIdxLen = rows.length; _rowTagIdxRev = _tagIndexRev;
  return idx;
}
function getShTagIndex() {
  const entries = (typeof SH !== 'undefined' && SH && SH.entries) ? SH.entries : null;
  if (!entries) return null;
  if (_shTagIdx && _shTagIdxRef === entries && _shTagIdxSize === entries.size && _shTagIdxRev === _tagIndexRev) return _shTagIdx;
  const idx = new Map();
  for (const e of entries.values()) {
    if (!e || e.del || !e.tagNo) continue;
    const eToks = parseTagTokens(e.tagNo);
    for (let j = 0; j < eToks.length; j++) {
      const low = normalizeTagKey(eToks[j]);
      let list = idx.get(low);
      if (!list) { list = []; idx.set(low, list); }
      list.push({ eid: e.eid, tag: eToks[j], code: e.code || '', name: e.name || '', batch: e.batch || '', lokasi: e.lokasi || '', op: e.op || '' });
    }
  }
  _shTagIdx = idx; _shTagIdxRef = entries; _shTagIdxSize = entries.size; _shTagIdxRev = _tagIndexRev;
  return idx;
}
function findTagConflict(tagRaw, excludeRowIdx, excludeEid) {
  const tokens = parseTagTokens(tagRaw);
  if (!tokens.length) return null;
  if (typeof appState !== 'undefined' && appState.shared && typeof SH !== 'undefined' && SH && SH.entries) {
    const idx = getShTagIndex();
    if (!idx) return null;
    for (let j = 0; j < tokens.length; j++) {
      const list = idx.get(normalizeTagKey(tokens[j]));
      if (!list) continue;
      for (let k = 0; k < list.length; k++) {
        const hit = list[k];
        if (excludeEid && hit.eid === excludeEid) continue;
        return { tag: tokens[j], existingTag: hit.tag || tokens[j], code: hit.code, name: hit.name, batch: hit.batch, lokasi: hit.lokasi, op: hit.op, eid: hit.eid };
      }
    }
    return null;
  }
  const idx = getRowTagIndex();
  for (let j = 0; j < tokens.length; j++) {
    const list = idx.get(normalizeTagKey(tokens[j]));
    if (!list) continue;
    for (let k = 0; k < list.length; k++) {
      const hit = list[k];
      if (excludeRowIdx !== undefined && excludeRowIdx !== null && hit.rowIdx === excludeRowIdx) continue;
      return { tag: tokens[j], existingTag: hit.tag || tokens[j], code: hit.code, name: hit.name, batch: hit.batch, lokasi: hit.lokasi, op: hit.op, rowIdx: hit.rowIdx };
    }
  }
  return null;
}
function validateSessionTagsBeforeFinish() {
  const duplicates = [];
  const missingTagRows = [];
  const reqTag = isSessionRequireTag();
  if (typeof appState !== 'undefined' && appState.shared && typeof SH !== 'undefined' && SH && SH.entries) {
    const tagMap = new Map();
    SH.entries.forEach(e => {
      if (!e || e.del) return;
      const q = Number(e.qty);
      const toks = parseTagTokens(e.tagNo);
      if (reqTag && isFinite(q) && q > 0 && !toks.length) {
        missingTagRows.push({ code: e.code || '-', lokasi: e.lokasi || '-', op: e.op || '' });
      }
      toks.forEach(t => {
        const low = normalizeTagKey(t);
        if (!tagMap.has(low)) tagMap.set(low, []);
        tagMap.get(low).push({ tag: t, code: e.code || '-', lokasi: e.lokasi || '-', op: e.op || '' });
      });
    });
    tagMap.forEach(list => { if (list.length > 1) duplicates.push(list); });
    return { duplicates, missingTagRows, reqTag };
  }
  const rows = (typeof appState !== 'undefined' && Array.isArray(appState.rows)) ? appState.rows : [];
  const tagMap = new Map();
  rows.forEach((r, idx) => {
    if (!r) return;
    const hasQty = typeof hasStokValue === 'function' ? hasStokValue(r.stokFisik) : (r.stokFisik !== '' && r.stokFisik !== undefined && r.stokFisik !== null);
    const toks = parseTagTokens(r.tagNo);
    if (reqTag && hasQty && Number(r.stokFisik) > 0 && !toks.length) {
      missingTagRows.push({ idx, code: r['Material Code'] || '-', lokasi: r['Lokasi'] || '-' });
    }
    toks.forEach(t => {
      const low = normalizeTagKey(t);
      if (!tagMap.has(low)) tagMap.set(low, []);
      tagMap.get(low).push({ tag: t, idx, code: r['Material Code'] || '-', lokasi: r['Lokasi'] || '-' });
    });
  });
  tagMap.forEach(list => { if (list.length > 1) duplicates.push(list); });
  return { duplicates, missingTagRows, reqTag };
}
function shuffleFisherYates(arr) {
  const out = Array.isArray(arr) ? arr.slice() : [];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// ====== SAMPLING STO ======
let samplingSaveTimer = null;
let _savePending = false;
const DATAJSON_MAX_CHARS = 2880000;
const DATAJSON_WARN_CHARS = 2400000;
let _sizeWarnedFor = '';

let _localTimer = null;
function scheduleAutosave(after) {
  _savePending = true;
  clearTimeout(_localTimer);
  _localTimer = setTimeout(() => saveSamplingSession('draft', true, true), 250);
  clearTimeout(samplingSaveTimer);
  samplingSaveTimer = setTimeout(() => {
    clearTimeout(_localTimer);
    _savePending = false;
    saveSamplingSession('draft', false);
    if (after) after();
  }, 1500);
}

function flushAutosaveNow() {
  if (!_savePending) return;
  clearTimeout(_localTimer);
  clearTimeout(samplingSaveTimer);
  _savePending = false;
  saveSamplingSession('draft', true);
}

function uuid() {
  if (typeof window !== 'undefined' && window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'sto-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}

function resetSamplingState() {
  smpStatusFilter = 'all';
  smpRenderLimit = SMP_PAGE;
  invalidateGroups();
  invalidateTagIndex();
  if (typeof expandedGroups !== 'undefined' && expandedGroups) expandedGroups.clear();
  if (typeof _lokasiSig !== 'undefined') _lokasiSig = '';
  if (typeof _kategoriSig !== 'undefined') _kategoriSig = '';
  const searchEl = document.getElementById('smp-search'); if (searchEl) searchEl.value = '';
  const lokEl = document.getElementById('smp-filter-lokasi'); if (lokEl) lokEl.value = '';
  const katEl = document.getElementById('smp-filter-kategori'); if (katEl) { katEl.value = ''; katEl.style.display = 'none'; }
  if (typeof shStop === 'function') shStop();
  walkReset();
  walkGuidedLok = '';
  lsRemove('sto_walk_guided_lok');
  appState.rows = [];
  invalidateGroups();
  initZoneProgressState([]);
  initTagLookupState();
  appState.sessionId = null;
  appState.sessionDocConfig = null;
  lsRemove('sto_session_id');
  document.getElementById('sampling-active-wrap').style.display = 'none';
  document.getElementById('sampling-result-wrap').style.display = 'none';
  document.getElementById('sampling-result-wrap').innerHTML = '';
  document.getElementById('sampling-start-card').style.display = 'block';
  document.getElementById('sampling-resume-banner').innerHTML = '';
  document.getElementById('sampling-local-banner').innerHTML = '';
  const lsb = document.getElementById('sampling-local-shared-banner'); if (lsb) { lsb.innerHTML = ''; delete lsb.dataset.sid; }
  appState.lastResultMeta = null;
  syncDesktopReportWidth();
}

function onSamplingModeChange() {
  const modeEl = document.querySelector('input[name="sampling-mode"]:checked');
  const mode = modeEl ? modeEl.value : 'full';
  const isRandom = mode === 'random';
  const isZone = mode === 'zone';
  document.getElementById('sampling-random-config').style.display = isRandom ? 'block' : 'none';
  const zc = document.getElementById('sampling-zone-config');
  if (zc) zc.style.display = isZone ? 'block' : 'none';
  const noteEl = document.getElementById('sampling-shared-random-note');
  if (noteEl) noteEl.style.display = (isRandom || isZone) ? 'block' : 'none';
  const sharedBtn = document.getElementById('btn-start-shared');
  if (sharedBtn) sharedBtn.disabled = (isRandom || isZone);
}

async function loadZoneSuggestions(btn) {
  if (!appState.currentAccount || !appState.config.cloudSyncUrl) {
    showToast('Pilih gudang dan atur Cloud Sync dulu', 'error');
    return;
  }
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Memuat...'; }
  try {
    const res = await fetchAllMasterRows(appState.currentAccount.sheetName, {
      onProgress: (n, tot) => {
        if (btn && tot) btn.textContent = `Memuat ${n}/${tot}...`;
      }
    });
    if (res && res.ok) {
      const locs = [...new Set((res.rows || []).map(r => String(r['Lokasi'] || '').trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
      const wrap = document.getElementById('sampling-zone-chips');
      if (wrap) {
        wrap.innerHTML = locs.length
          ? locs.slice(0, 40).map(l => `<button type="button" class="dash-row-btn" data-act="toggle-zone-chip" data-loc="${escapeHtml(l)}">${escapeHtml(l)}</button>`).join('')
            + (locs.length > 40 ? `<span style="font-size:12px;color:var(--tx3)">+${locs.length - 40} lokasi lain (ketik langsung di kolom)</span>` : '')
          : `<span style="font-size:12px;color:var(--tx3)">Tidak ada daftar lokasi di master.</span>`;
      }
    } else if (res && !res.authExpired) {
      showToast(res.error || 'Gagal memuat daftar lokasi', 'error');
    }
  } catch (e) {
    reportLocalError('zone_suggestions', e, 'Gagal memuat daftar lokasi');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig || 'Daftar Lokasi'; }
  }
}

function toggleZoneChip(loc) {
  const inp = document.getElementById('sampling-zone-filter');
  if (!inp) return;
  const parts = inp.value.split(',').map(x => x.trim()).filter(Boolean);
  const idx = parts.findIndex(p => p.toLowerCase() === String(loc).toLowerCase());
  if (idx >= 0) parts.splice(idx, 1);
  else parts.push(loc);
  inp.value = parts.join(', ');
}

let samplingVisibilityTimer = null;
function stopSamplingVisibilityRefresh() {
  clearInterval(samplingVisibilityTimer);
  samplingVisibilityTimer = null;
}

function shSamplingSteps(cur) {
  const el = document.getElementById('sampling-steps'); if (!el) return;
  el.classList.toggle('keep', cur === 1); const l1 = document.getElementById('sampling-step1-label'); if (l1) l1.classList.toggle('keep', cur === 1);
  const st = (n, t) => `<div class="smp-step ${n === cur ? 'cur' : (n < cur ? 'done' : '')}">${n < cur ? '✓ ' : n + '. '}${t}</div>`;
  el.innerHTML = st(1, 'Gudang') + st(2, 'Mode') + st(3, 'Mulai / Gabung');
}
function renderSamplingGudangPicker(first) {
  const el = document.getElementById('sampling-gudang-picker'); if (!el) return;
  const list = appState.accounts || [];
  if (!list.length) {
    if (typeof isWarehouseBootSyncing === 'function' && isWarehouseBootSyncing()) {
      el.innerHTML = renderSkeletonCards(3, 'list');
      return;
    }
    el.innerHTML = renderEmptyState({
      icon: SVG.box,
      title: 'Belum ada gudang',
      desc: 'Ambil daftar gudang dari spreadsheet atau tambahkan gudang terlebih dahulu sebelum menghitung stok.',
      btnText: 'Buka Kelola Gudang',
      btnPage: 'page-accounts'
    });
    return;
  }
  const curId = appState.currentAccount && appState.currentAccount.id;
  el.innerHTML = `<div style="font-size:12px;color:var(--tx2);margin:0 2px 8px">${first ? 'Pilih gudang yang akan dihitung:' : 'Ganti gudang:'}</div>` + list.map(a => `
    <div class="list-card" style="margin-bottom:8px;${a.id === curId ? 'border-color:var(--blue)' : ''}">
      <button type="button" class="list-row" data-act="pick-gudang-sto" data-acc-id="${escapeHtml(a.id)}"><div class="list-row-tx"><div style="font-weight:700">${escapeHtml(a.name)}${a.id === curId ? ' ✓' : ''}</div><div style="font-size:12px;color:var(--tx3)">${escapeHtml(a.sheetName)}</div></div></button>
    </div>`).join('');
}
function toggleSamplingGudangPicker() {
  const el = document.getElementById('sampling-gudang-picker'); if (!el) return;
  if (el.innerHTML.trim()) el.innerHTML = ''; else renderSamplingGudangPicker(false);
}
async function pickGudangForSto(id) {
  if (appState.currentAccount && appState.currentAccount.id === id) { document.getElementById('sampling-gudang-picker').innerHTML = ''; return; }
  await selectAccount(id);
  enterSamplingPage();
}
function enterSamplingPage() {
  document.getElementById('sampling-resume-banner').innerHTML = '';
  document.getElementById('sampling-local-banner').innerHTML = '';
  document.getElementById('sampling-others-active').innerHTML = '';
  stopSamplingVisibilityRefresh();
  if (!appState.currentAccount) {
    document.getElementById('sampling-start-card').style.display = 'none';
    document.getElementById('sampling-active-wrap').style.display = 'none';
    document.getElementById('sampling-result-wrap').style.display = 'none';
    syncDesktopReportWidth();
    shSamplingSteps(1);
    const gb = document.getElementById('sampling-ganti-btn'); if (gb) gb.style.display = 'none';
    renderSamplingGudangPicker(true);
    return;
  }
  shSamplingSteps(2);
  { const gb = document.getElementById('sampling-ganti-btn'); if (gb) gb.style.display = ''; }
  { const pk = document.getElementById('sampling-gudang-picker'); if (pk) pk.innerHTML = ''; }
  if (appState.sessionId && isFinalSid(appState.sessionId)) resetSamplingState();

  if (appState.sessionId && (appState.rows || []).length) {
    document.getElementById('sampling-start-card').style.display = 'none';
    document.getElementById('sampling-result-wrap').style.display = 'none';
    document.getElementById('sampling-active-wrap').style.display = 'block';
    syncDesktopReportWidth();
    renderSamplingList();
    return;
  }

  document.getElementById('sampling-start-card').style.display = 'block';
  document.getElementById('sampling-active-wrap').style.display = 'none';
  document.getElementById('sampling-result-wrap').style.display = 'none';
  const tagChkEl = document.getElementById('sampling-require-tag');
  if (tagChkEl) {
    const lockedTag = !!appState.config.enforceRequireTag;
    if (lockedTag) tagChkEl.checked = true;
    tagChkEl.disabled = lockedTag;
  }
  syncDesktopReportWidth();
  onSamplingModeChange();
  showLocalResumeBanner();

  if (!appState.config.cloudSyncUrl) return;
  refreshSamplingVisibility();
  samplingVisibilityTimer = setInterval(refreshSamplingVisibility, 20000);
}

function refreshSamplingVisibility() {
  if (document.hidden) return;
  if (!appState.currentAccount || !appState.config.cloudSyncUrl) return;
  const myUsername = appState.auth.username || appState.config.username || '';
  const isAdmin = appState.auth.role === 'admin';

  Promise.all([
    callApi('sharedList', { sheetName: appState.currentAccount.sheetName }),
    typeof StoSharedDB !== 'undefined' && StoSharedDB.preload ? StoSharedDB.preload() : Promise.resolve(true)
  ]).then(([d]) => {
    const list = (d && d.ok) ? (d.sessions || []) : [];
    shRenderBanner(list);
    const lsb = $id('sampling-local-shared-banner');
    if (lsb && lsb.dataset.sid && list.some(s => s.sessionId === lsb.dataset.sid)) lsb.innerHTML = '';
  }).catch(err => reportLocalError('sampling_shared_list', err));

  callApi('listGroupSessions', { groupId: appState.currentAccount.sheetName, activeOnly: true, summaryOnly: true })
  .then(data => {
    if (!data.ok) return;
    const sessions = data.sessions || [];
    const drafts = sessions.filter(s => s.status === 'draft');
    const myLow = myUsername.toLowerCase();

    const myDraft = drafts.find(s => String(s.operator || '').toLowerCase() === myLow);
    const banner = document.getElementById('sampling-resume-banner');
    const localBn = document.getElementById('sampling-local-banner');
    if (myDraft && localBn && localBn.dataset.sid === myDraft.sessionId) localBn.innerHTML = '';
    if (myDraft) {
      const myDraftTs = resolveSessionTs(myDraft);
      banner.innerHTML = `
        <div class="list-card" style="margin-bottom:16px;border-color:var(--blue)">
          <div style="padding:14px 16px">
            <div style="font-weight:700;color:var(--tx);margin-bottom:4px">Ada sesi STO Anda belum selesai</div>
            <div style="font-size:12px;color:var(--tx3);margin-bottom:10px">
              Progress: ${myDraft.stats.match + myDraft.stats.over + myDraft.stats.short}/${myDraft.stats.total} item · Terakhir: ${fmtTs(myDraftTs)}
            </div>
            <div style="display:flex;gap:8px;align-items:stretch">
              <button type="button" class="btn btn-primary btn-sm" style="flex:1;width:auto" data-act="resume-sampling" data-sid="${escapeHtml(myDraft.sessionId)}">Lanjutkan Sesi Ini</button>
              ${isAdmin ? `<button type="button" class="btn-icon danger" data-act="admin-delete-session" data-sid="${escapeHtml(myDraft.sessionId)}" data-owner="${escapeHtml(myUsername)}" title="Hapus sesi (Admin)" aria-label="Hapus sesi"><svg class="ic" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>` : ''}
            </div>
          </div>
        </div>`;
    } else if (!banner.innerHTML) {
      banner.innerHTML = '';
    }

    const others = drafts.filter(s => String(s.operator || '').toLowerCase() !== myLow);
    const othersEl = document.getElementById('sampling-others-active');
    if (!others.length) { othersEl.innerHTML = ''; return; }

    othersEl.innerHTML = `
      <div class="list-card" style="margin-bottom:16px;border-color:var(--warn)">
        <div style="padding:14px 16px">
          <div style="font-weight:700;color:var(--warn);margin-bottom:8px">${SVG.warn} Sedang dikerjakan operator lain</div>
          ${others.map(s => {
            const done = s.stats.match + s.stats.over + s.stats.short;
            const pct = s.stats.total ? Math.round((done / s.stats.total) * 100) : 0;
            const othDate = parseSafeDate(resolveSessionTs(s));
            const mins = othDate ? Math.max(0, Math.round((Date.now() - othDate.getTime()) / 60000)) : null;
            const agoTx = mins === null ? 'baru-baru ini' : (mins < 1 ? 'baru saja' : (mins < 60 ? `${mins} menit lalu` : `${Math.round(mins / 60)} jam lalu`));
            return `<div style="padding:8px 0;border-top:1px solid var(--divider);display:flex;align-items:center;justify-content:space-between;gap:8px">
              <div style="min-width:0">
                <div style="font-size:13.5px;font-weight:700;color:var(--tx)">${escapeHtml(s.operator || 'Operator')}</div>
                <div style="font-size:12px;color:var(--tx2)">${done}/${s.stats.total} item (${pct}%) · update ${agoTx}</div>
              </div>
              ${isAdmin ? `<button type="button" class="btn-icon danger" data-act="admin-delete-session" data-sid="${escapeHtml(s.sessionId)}" data-owner="${escapeHtml(s.operator || '')}" title="Hapus sesi ini (Admin)" aria-label="Hapus sesi ${escapeHtml(s.operator || '')}">
                <svg class="ic" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>
              </button>` : ''}
            </div>`;
          }).join('')}
        </div>
      </div>`;
  })
  .catch(err => reportLocalError('sampling_list_sessions', err));
}

async function startSampling(triggerBtn) {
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

  const mode = document.querySelector('input[name="sampling-mode"]:checked').value;
  const percent = Math.min(100, Math.max(1, Number(document.getElementById('sampling-random-percent').value) || 20));
  const zoneRaw = (document.getElementById('sampling-zone-filter')?.value || '').trim();
  const zoneTokens = zoneRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const includeZero = document.getElementById('sampling-include-zero')?.checked !== false;
  const requireTag = !!appState.config.enforceRequireTag || !!document.getElementById('sampling-require-tag')?.checked;
  if (mode === 'zone' && !zoneTokens.length) {
    showToast('Isi nama atau awalan Lokasi yang ingin dihitung', 'error');
    document.getElementById('sampling-zone-filter')?.focus();
    return;
  }
  const myUsername = appState.auth.username || appState.config.username || '';

  const btn = triggerBtn || document.getElementById('btn-start-solo');
  const origBtnHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `${SVG.loader}<span>Mengecek sesi aktif...</span>`;
  }

  try {
    const [chk, shChk] = await Promise.all([
      callApi('listGroupSessions', { groupId: appState.currentAccount.sheetName, activeOnly: true, summaryOnly: true }),
      callApi('sharedList', { sheetName: appState.currentAccount.sheetName })
    ]);
    if (chk.authExpired || (shChk && shChk.authExpired)) {
      if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
      return;
    }
    const activeShared = (shChk && shChk.ok && shChk.sessions && shChk.sessions[0]) || (chk.ok ? (chk.sessions || []).find(s => s.status === 'shared') : null);
    if (activeShared) {
      const joinChoice = await confirmDialog({
        title: 'Ada Sesi Bersama aktif',
        html: `<b>${escapeHtml(activeShared.creator || 'Operator lain')}</b> sedang menjalankan Sesi Bersama di gudang ini${activeShared.active ? ` (${activeShared.active} HP aktif)` : ''}.<br><br>Sebaiknya gabung ke Sesi Bersama agar hitungan tim tergabung otomatis dan tidak dobel hitung.`,
        okText: 'Gabung Sesi Bersama',
        extraText: 'Tetap Mulai Sesi Tunggal',
        cancelText: 'Batal'
      });
      if (joinChoice === 'ok') {
        if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
        sharedStartOrJoin(activeShared.sessionId);
        return;
      }
      if (joinChoice !== 'extra') {
        if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
        return;
      }
    }
    const myLow = myUsername.toLowerCase();
    const myDraftSrv = chk.ok ? (chk.sessions || []).find(s => s.status === 'draft' && String(s.operator || '').toLowerCase() === myLow) : null;
    if (myDraftSrv) {
      const d = myDraftSrv.stats.match + myDraftSrv.stats.over + myDraftSrv.stats.short;
      const lanjutLama = await confirmDialog({ title: 'Ada sesi belum selesai', html: `Anda masih punya sesi STO yang belum selesai (${d}/${myDraftSrv.stats.total} item). Lanjutkan sesi itu?`, okText: 'Lanjutkan Sesi Lama', cancelText: 'Pilihan Lain' });
      if (lanjutLama === 'ok') {
        if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
        resumeSampling(myDraftSrv.sessionId);
        return;
      }
      const baru = await confirmDialog({ title: 'Mulai sesi baru?', html: 'Sesi lama tetap tersimpan sebagai draft di server, tetapi tidak ikut dihitung di sesi baru.', okText: 'Mulai Sesi Baru', cancelText: 'Batal' });
      if (baru !== 'ok') {
        if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
        return;
      }
    }
    const otherDraft = chk.ok ? (chk.sessions || []).find(s => s.status === 'draft' && String(s.operator || '').toLowerCase() !== myLow) : null;
    if (otherDraft) {
      const done = otherDraft.stats.match + otherDraft.stats.over + otherDraft.stats.short;
      const pct = otherDraft.stats.total ? Math.round((done / otherDraft.stats.total) * 100) : 0;
      const lanjut = await confirmDialog({
        title: 'Operator lain masih mengerjakan',
        html: `<b>${escapeHtml(otherDraft.operator)}</b> masih mengerjakan STO gudang ini (${pct}% selesai).<br><br>Memulai sesi baru berisiko dobel hitung atau menimpa data mereka.`,
        okText: 'Tetap Mulai Sesi Baru', cancelText: 'Batal'
      });
      if (lanjut !== 'ok') {
        if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
        return;
      }
    }
  } catch (e) {
    reportLocalError('start_sampling_precheck', e);
  }

  if (btn) btn.innerHTML = `${SVG.loader}<span>Memuat data master...</span>`;

  try {
    const data = await fetchAllMasterRows(appState.currentAccount.sheetName, {
      onProgress: (n, tot) => {
        if (btn && tot) btn.innerHTML = `${SVG.loader}<span>Memuat master (${n}/${tot})...</span>`;
      }
    });
    if (data.authExpired) return;
    if (!data.ok) throw new Error(data.error || 'Gagal memuat master data');
    let items = data.rows || [];
    if (!items.length) {
      showToast('Data master gudang ini masih kosong. Upload dulu di menu Upload.', 'error');
      return;
    }
    const cutOffAt = new Date().toISOString();
    let activePeriodId = '';
    if (typeof fetchWarehouseMutations === 'function' && typeof applyLedgerProjectionToStoRows === 'function') {
      if (btn) btn.innerHTML = `${SVG.loader}<span>Menghitung proyeksi mutasi...</span>`;
      try {
        const mutRes = await fetchWarehouseMutations(appState.currentAccount.sheetName, { activeOnly: true });
        if (mutRes && mutRes.ok) {
          activePeriodId = (mutRes.activePeriod && mutRes.activePeriod.periodId) || '';
          const projRes = applyLedgerProjectionToStoRows(items, mutRes.mutations || [], {
            sheetName: appState.currentAccount.sheetName,
            periodId: activePeriodId,
            cutOffAt
          });
          if (projRes && Array.isArray(projRes.rows)) items = projRes.rows;
        }
      } catch (e) {
        reportLocalError('start_sampling_mut', e);
      }
    }
    const totalMasterCount = items.length;
    if (!includeZero) {
      items = items.filter(it => {
        if (it && it.hasPositiveStock !== undefined) return !!it.hasPositiveStock;
        return (Number(it.stokSistem !== undefined ? it.stokSistem : it['Stok Inventory']) || 0) !== 0;
      });
      if (!items.length) {
        showToast('Tidak ada item dengan Qty Sistem/Proyeksi > 0 di gudang ini', 'error');
        return;
      }
    }
    if (mode === 'zone') {
      items = items.filter(it => {
        const lok = String(it['Lokasi'] || '').trim().toLowerCase();
        return zoneTokens.some(tok => lok === tok || lok.startsWith(tok) || lok.includes(tok));
      });
      if (!items.length) {
        showToast(`Tidak ada item di area/lokasi "${zoneRaw}"`, 'error');
        return;
      }
    } else if (mode === 'random') {
      items = shuffleFisherYates(items);
      const n = Math.max(1, Math.round(items.length * percent / 100));
      items = items.slice(0, n);
    }
    appState.rows = items.map(it => ({
      ...it,
      stokSistem: Number(it.stokSistem !== undefined ? it.stokSistem : it['Stok Inventory']) || 0,
      stokFisik: ''
    }));
    const sType = mode === 'random' ? `random_${percent}` : (mode === 'zone' ? `zone:${zoneRaw.slice(0, 60)}` : 'full');
    const covPct = totalMasterCount > 0 ? Math.round((appState.rows.length / totalMasterCount) * 1000) / 10 : 100;
    appState.sessionId = uuid();
    appState.sessionDocConfig = {
      tolerancePercent: getTol(appState.config.tolerancePercent),
      blindCount: !!appState.config.blindCount,
      requireTag: requireTag,
      cutOffAt,
      periodId: activePeriodId,
      samplingType: sType,
      zoneFilter: mode === 'zone' ? zoneRaw : '',
      includeZeroStock: includeZero,
      samplingPercent: mode === 'random' ? percent : covPct,
      totalMasterCount: totalMasterCount
    };
    smpStatusFilter = 'all';
    initZoneProgressState(appState.rows);
    initTagLookupState();
    lsSet('sto_session_id', appState.sessionId);
    document.getElementById('sampling-start-card').style.display = 'none';
    document.getElementById('sampling-active-wrap').style.display = 'block';
    stopSamplingVisibilityRefresh();
    renderSamplingList();
    saveSamplingSession('draft', true);
    const modeLabel = mode === 'random' ? `sample ${percent}%` : (mode === 'zone' ? `area ${zoneRaw}` : 'full count');
    playTxSound('done', 'start-sampling');
    showToast(`STO dimulai: ${appState.rows.length} item (${modeLabel})`, 'success');
  } catch (err) {
    reportLocalError('start_sampling', err);
    showToast((err && err.message) || 'Gagal memuat master data', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origBtnHtml;
    }
  }
}

function showActiveSession(sessionId, rows, docConfig) {
  appState.rows = rows;
  appState.sessionId = sessionId;
  invalidateGroups();
  invalidateTagIndex();
  appState.sessionDocConfig = (docConfig && typeof docConfig === 'object') ? docConfig : (appState.sessionDocConfig || {
    tolerancePercent: getTol(appState.config.tolerancePercent),
    blindCount: !!appState.config.blindCount,
    cutOffAt: new Date().toISOString()
  });
  smpStatusFilter = 'all';
  walkReset();
  initZoneProgressState(rows);
  initTagLookupState();
  lsSet('sto_session_id', sessionId);
  document.getElementById('sampling-start-card').style.display = 'none';
  document.getElementById('sampling-resume-banner').innerHTML = '';
  document.getElementById('sampling-local-banner').innerHTML = '';
  document.getElementById('sampling-result-wrap').style.display = 'none';
  document.getElementById('sampling-active-wrap').style.display = 'block';
  syncDesktopReportWidth();
  stopSamplingVisibilityRefresh();
  renderSamplingList();
}

async function resumeSampling(sessionId) {
  let rec = null;
  try { rec = await StoLocalDB.get(sessionId); } catch (e) { reportLocalError('resume_idb_get', e); }
  const localRows = () => unpackSessionRowsClient(rec && rec.payload && rec.payload.dataJson);
  const hasLocal = !!(rec && rec.payload && rec.payload.dataJson);
  const localDocCfg = (rec && rec.payload && rec.payload.docConfig && typeof rec.payload.docConfig === 'object') ? rec.payload.docConfig : null;
  const parsedLocal = hasLocal ? localRows() : null;
  if (hasLocal && !rec.synced && parsedLocal) {
    showActiveSession(sessionId, parsedLocal, localDocCfg);
    showToast('Sesi dilanjutkan dari backup lokal (ada progres yang belum tersinkron)', 'success');
    flushPendingStoSessions();
    return;
  }
  const data = navigator.onLine === false ? { ok: false, offline: true } : await callApi('loadSession', { sessionId: sessionId }, { timeout: 30000 });
  if (data.ok) { showActiveSession(sessionId, data.rows || [], data.docConfig || localDocCfg); showToast('Sesi dilanjutkan', 'success'); return; }
  if (data.authExpired) return;
  if (hasLocal && parsedLocal) {
    showActiveSession(sessionId, parsedLocal, localDocCfg);
    showToast('Sesi dipulihkan dari backup lokal (offline)', 'success');
    return;
  }
  showToast('Gagal memuat sesi: ' + (data.error || 'tidak diketahui'), 'error');
}

async function showLocalResumeBanner() {
  const el = document.getElementById('sampling-local-banner');
  if (!el) return;
  el.innerHTML = ''; delete el.dataset.sid;
  const lsb = $id('sampling-local-shared-banner');
  if (lsb) { lsb.innerHTML = ''; delete lsb.dataset.sid; }
  const acc = appState.currentAccount;
  if (!acc) return;
  try {
    if (typeof StoSharedDB !== 'undefined' && StoSharedDB.preload) await StoSharedDB.preload();
    const all = await StoLocalDB.getAll();
    const curSid = lsGet('sto_session_id', null);
    const myLow = shMe().toLowerCase();
    const cand = all
      .filter(r => {
        if (!r || r.isSharedSnapshot || !r.payload || r.payload.status === 'final' || isFinalSid(r.sessionId) || !r.payload.dataJson) return false;
        if (r.payload.sheetName !== acc.sheetName) return false;
        const recUser = String(r.user || r.payload.operator || '').toLowerCase();
        if (myLow && recUser && recUser !== myLow) return false;
        return r.sessionId === curSid || !r.synced;
      })
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (appState.sessionId && (appState.rows || []).length) return;
    if (appState.currentAccount !== acc) return;
    if (cand) {
      const rows = unpackSessionRowsClient(cand.payload.dataJson);
      if (rows) {
        const filled = rows.filter(r => r.stokFisik !== '' && r.stokFisik !== undefined && r.stokFisik !== null).length;
        el.dataset.sid = cand.sessionId;
        el.innerHTML = `
          <div class="list-card" style="margin-bottom:16px;border-color:var(--blue)">
            <div style="padding:14px 16px">
              <div style="font-weight:700;color:var(--tx);margin-bottom:4px">Sesi di HP ini belum selesai</div>
              <div style="font-size:12px;color:var(--tx3);margin-bottom:${cand.synced ? '10' : '4'}px">
                Progress: ${filled}/${rows.length} item · Terakhir: ${fmtTs(cand.updatedAt || Date.now())}
              </div>
              ${cand.synced ? '' : `<div style="font-size:12px;font-weight:700;color:var(--warn);margin-bottom:10px">Belum tersinkron ke server</div>`}
              <button type="button" class="btn btn-primary" data-act="resume-sampling" data-sid="${escapeHtml(cand.sessionId)}">Lanjutkan Sesi Ini</button>
            </div>
          </div>`;
      }
    }
    const shCand = all
      .filter(r => r.isSharedSnapshot && r.status === 'shared' && r.sheetName === acc.sheetName && r.sid && !isFinalSid(r.sid) &&
        String(r.user || '').toLowerCase() === myLow && Array.isArray(r.master) && r.master.length)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (shCand && lsb) {
      const qKey = 'sto_shq_' + shCand.sid + '_' + shMe();
      const qArr = typeof StoSharedDB !== 'undefined' ? StoSharedDB.getJson(qKey, []) : lsGetJson(qKey, []);
      const qCount = Array.isArray(qArr) ? qArr.length : 0;
      lsb.dataset.sid = shCand.sid;
      lsb.innerHTML = `
        <div class="list-card" style="margin-bottom:16px;border-color:var(--blue)">
          <div style="padding:14px 16px">
            <div style="font-weight:800;color:var(--tx);margin-bottom:4px">👥 Sesi Bersama tersimpan di HP ini</div>
            <div style="font-size:12px;color:var(--tx3);margin-bottom:${qCount ? '4' : '10'}px">
              Pembuat: ${escapeHtml(shCand.creator || '-')} · ${shCand.master.length} item master · Terakhir: ${fmtTs(shCand.updatedAt || Date.now())}
            </div>
            ${qCount ? `<div style="font-size:12px;font-weight:700;color:var(--warn);margin-bottom:10px">${qCount} hitungan menunggu kirim ke server</div>` : ''}
            <button type="button" class="btn btn-primary" data-act="resume-shared-offline" data-sid="${escapeHtml(shCand.sid)}">Lanjutkan Sesi Bersama</button>
          </div>
        </div>`;
    }
  } catch (e) {
    reportLocalError('local_resume_banner', e);
  }
}

// ====== VARIANCE, GROUPING & FILTERS ======
function classifyVariance(fisik, sistem, tolOverride) {
  if (sistem === undefined || sistem === null || (typeof sistem === 'number' && !isFinite(sistem))) {
    return { selisih: 0, variancePercent: 0, status: 'match', needRecount: false };
  }
  const tol = getSessionTol(tolOverride);
  const selisih = fisik - sistem;
  if (sistem === 0 && fisik > 0) return { selisih, variancePercent: null, status: 'unrecorded', needRecount: true };
  if (sistem > 0 && fisik === 0) return { selisih, variancePercent: -100, status: 'criticalShort', needRecount: true };
  if (selisih === 0) return { selisih: 0, variancePercent: 0, status: 'match', needRecount: false };
  const variancePercent = sistem !== 0 ? (Math.abs(selisih) / Math.abs(sistem)) * 100 : 0;
  const needRecount = variancePercent > tol;
  return { selisih, variancePercent, status: needRecount ? 'major' : 'minor', needRecount };
}

const STATUS_BG = { match: 'var(--green-lt)', minor: 'var(--blue-lt)', major: 'var(--warn-lt)', unrecorded: 'var(--warn-lt)', criticalShort: 'var(--err-lt)' };
const VARIANCE_META = {
  match:         { label: 'Sesuai',                color: 'var(--green)' },
  minor:         { label: 'Dalam Toleransi',        color: 'var(--blue)' },
  major:         { label: 'Perlu Hitung Ulang',      color: 'var(--warn)' },
  unrecorded:    { label: 'Stok Tak Tercatat',       color: 'var(--warn)' },
  criticalShort: { label: 'Stok Hilang Total',       color: 'var(--err)' }
};

function iraLabel(ira, counted) { return counted > 0 ? ira + '%' : '–'; }

function masterRowBatchStr(r) {
  if (!r || typeof r !== 'object') return '';
  const raw = r.batchAsal !== undefined ? r.batchAsal : r['Batch'];
  return String(raw === undefined || raw === null ? '' : raw).trim();
}
function buildBatchlessCodeSet(rows) {
  const list = rows || [];
  const hasBaseline = new Set();
  const hasMasterBatch = new Set();
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || r.rakAdded || r.isNewItem) continue;
    const c = String(r['Material Code'] || '').trim().toLowerCase();
    if (!c) continue;
    hasBaseline.add(c);
    if (masterRowBatchStr(r) !== '') hasMasterBatch.add(c);
  }
  const out = new Set();
  hasBaseline.forEach(c => { if (!hasMasterBatch.has(c)) out.add(c); });
  return out;
}
function isCodeBatchless(code, rows) {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return false;
  if (!rows || rows === appState.rows) {
    return ensureGroupCaches(appState.rows || []).batchlessCodes.has(c);
  }
  return buildBatchlessCodeSet(rows).has(c);
}
function walkGroupKey(code, batch, rows) {
  const c = String(code || '').trim().toLowerCase();
  if (c && isCodeBatchless(c, rows)) return c + '\u0001';
  return c + '\u0001' + String(batch || '').trim().toLowerCase();
}
function isBatchlessMasterPlaceholder(r, g) {
  if (!r || !g || !g.batchless || !g.counted || !g.hasBatchCounted) return false;
  if (r.rakAdded || r.isNewItem) return false;
  if (String(r['Batch'] || '').trim() !== '') return false;
  return !hasStokValue(r.stokFisik);
}
function gkey(r, batchlessSet) {
  const c = String((r && r['Material Code']) || '').trim().toLowerCase();
  if (!c) return '\u0001' + String((r && r['Batch']) || '').trim().toLowerCase();
  const bs = batchlessSet || (appState.rows ? ensureGroupCaches(appState.rows).batchlessCodes : null);
  if (bs && bs.has(c)) return c + '\u0001';
  return c + '\u0001' + String((r && r['Batch']) || '').trim().toLowerCase();
}
let _grp = null, _grpRef = null, _grpLen = -1;
let _matGrpCache = null, _binCountCache = null, _batchlessCache = null;
const _rowHayCache = new WeakMap();
function invalidateRowHay(r) { if (r && typeof r === 'object') _rowHayCache.delete(r); }
function getRowHay(r) {
  if (!r || typeof r !== 'object') return '';
  let h = _rowHayCache.get(r);
  if (h === undefined) {
    h = `${r['Material Code'] || ''} ${r['Material Name'] || ''} ${r['Spesifikasi'] || ''} ${r['Kategori'] || ''} ${r['Batch'] || ''} ${r['Lokasi'] || ''} ${r['Supplier'] || ''} ${r.tagNo || ''}`.toLowerCase();
    _rowHayCache.set(r, h);
  }
  return h;
}
let _walkLokInfoCache = null, _walkLokInfoKey = '';
function invalidateGroups() {
  _grp = null; _matGrpCache = null; _binCountCache = null; _batchlessCache = null;
  _walkLokInfoCache = null; _walkLokInfoKey = '';
}
function ensureGroupCaches(rows) {
  const useCache = !rows || rows === appState.rows;
  rows = rows || appState.rows || [];
  if (useCache && _grp && _matGrpCache && _binCountCache && _batchlessCache && _grpRef === rows && _grpLen === rows.length) {
    return { gm: _grp, matMap: _matGrpCache, binMap: _binCountCache, batchlessCodes: _batchlessCache };
  }
  const batchlessCodes = buildBatchlessCodeSet(rows);
  const m = new Map();
  const matMap = new Map();
  const binMap = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const codeLow = String((r && r['Material Code']) || '').trim().toLowerCase();
    const k = gkey(r, batchlessCodes);
    let g = m.get(k);
    if (!g) {
      g = {
        key: k,
        code: String((r && r['Material Code']) || '').trim(),
        rows: [],
        sistem: 0,
        fisik: 0,
        counted: false,
        walk: false,
        batchless: !!(codeLow && batchlessCodes.has(codeLow)),
        hasBatchCounted: false,
        countedBatches: [],
        _batchSet: new Set()
      };
      m.set(k, g);
    }
    g.rows.push(r);
    g.sistem += Number(r.stokSistem) || 0;
    if (hasStokValue(r.stokFisik)) {
      g.fisik += Number(r.stokFisik) || 0;
      g.counted = true;
      const bStr = String(r['Batch'] || '').trim();
      if (bStr) {
        g.hasBatchCounted = true;
        const bLow = bStr.toLowerCase();
        if (!g._batchSet.has(bLow)) {
          g._batchSet.add(bLow);
          g.countedBatches.push(bStr);
        }
      }
    }
    if (r.walk) g.walk = true;

    const mgk = materialGroupKey(r, i);
    let mgList = matMap.get(mgk);
    if (!mgList) { mgList = []; matMap.set(mgk, mgList); }
    mgList.push({ r, i });

    if (codeLow) {
      const ck = codeLow + '\u0001' + String((r && r['Batch']) || '').trim().toLowerCase() + '\u0001' + String((r && r['Lokasi']) || '').trim().toLowerCase();
      binMap.set(ck, (binMap.get(ck) || 0) + 1);
    }
  }
  m.forEach(g => {
    g.countedBatchCount = g.countedBatches.length;
    delete g._batchSet;
  });
  if (useCache) {
    _grp = m; _matGrpCache = matMap; _binCountCache = binMap; _batchlessCache = batchlessCodes;
    _grpRef = rows; _grpLen = rows.length;
  }
  return { gm: m, matMap, binMap, batchlessCodes };
}
function groupMap(rows) {
  return ensureGroupCaches(rows).gm;
}
function getGroupEntriesFor(rows, mgKey) {
  return ensureGroupCaches(rows).matMap.get(mgKey) || [];
}
function getBinDupCount(rows, code, batch, lokasi) {
  const codeLow = String(code || '').trim().toLowerCase();
  if (!codeLow) return 0;
  const ck = codeLow + '\u0001' + String(batch || '').trim().toLowerCase() + '\u0001' + String(lokasi || '').trim().toLowerCase();
  return ensureGroupCaches(rows).binMap.get(ck) || 0;
}
function classifyRow(r, tolOverride, rows) {
  const src = rows || appState.rows || [];
  const { gm, batchlessCodes } = ensureGroupCaches(src);
  const g = gm.get(gkey(r, batchlessCodes));
  if (g && (g.walk || g.batchless)) return classifyVariance(g.fisik, g.sistem, tolOverride);
  return classifyVariance(+r.stokFisik, +r.stokSistem, tolOverride);
}
function evalUnits(rows, tolOverride) {
  rows = rows || [];
  const { gm, batchlessCodes } = ensureGroupCaches(rows);
  const seen = new Set(), out = [];
  rows.forEach(r => {
    const g = gm.get(gkey(r, batchlessCodes));
    if (g && (g.walk || g.batchless)) {
      if (seen.has(g.key)) return;
      seen.add(g.key);
      const anyRecounted = g.rows.some(x => !!(x && x.recounted));
      const grpReason = ((g.rows.find(x => x && x.reasonCode) || {}).reasonCode) || '';
      const primaryRow = g.rows.find(x => !x.rakAdded && !x.isNewItem) || g.rows[0];
      const uniqLocs = [...new Set(g.rows.map(x => String(x['Lokasi'] || '').trim()).filter(Boolean))];
      const uniqBatches = [...new Set(g.rows.map(x => String(x['Batch'] || '').trim()).filter(Boolean))];
      const batchSummary = g.batchless && uniqBatches.length
        ? (uniqBatches.length <= 3 ? uniqBatches.join(', ') : `${uniqBatches.length} batch (${uniqBatches.slice(0, 2).join(', ')}...)`)
        : (primaryRow['Batch'] || '');
      const view = {
        ...primaryRow,
        'Batch': batchSummary,
        'Lokasi': uniqLocs.length > 1 ? 'Semua lokasi' : (uniqLocs[0] || primaryRow['Lokasi'] || ''),
        stokSistem: g.sistem,
        stokFisik: g.counted ? g.fisik : '',
        recounted: anyRecounted,
        reasonCode: grpReason
      };
      out.push({ r: view, r0: primaryRow, g, counted: g.counted, c: g.counted ? classifyVariance(g.fisik, g.sistem, tolOverride) : null });
    } else {
      const has = hasStokValue(r.stokFisik);
      out.push({ r, r0: r, g: null, counted: has, c: has ? classifyVariance(Number(r.stokFisik), Number(r.stokSistem), tolOverride) : null });
    }
  });
  return out;
}

function computeIRA(rows, tolOverride, prebuiltUnits) {
  let counted = 0, accurate = 0, needRecount = 0;
  const units = prebuiltUnits || evalUnits(rows, tolOverride);
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u.counted) continue;
    counted++;
    if (u.c.status === 'match' || u.c.status === 'minor') accurate++;
    if (u.c.needRecount) needRecount++;
  }
  const ira = counted > 0 ? Math.round((accurate / counted) * 1000) / 10 : 100;
  return { ira, needRecount, counted, total: units.length };
}

let _lokasiSig = '';
const RAK_NONE = '__none__';
function rakKey(r) {
  const l = r ? r['Lokasi'] : '';
  return (l === undefined || l === null || String(l).trim() === '') ? RAK_NONE : String(l);
}
function rakLabel(key) { return key === RAK_NONE ? '(Tanpa Lokasi)' : key; }
function rowInLokasi(r, lok) { return !lok || rakKey(r) === lok; }
function computeRakList(rows) {
  const set = new Set();
  let none = false;
  rows.forEach(r => { const k = rakKey(r); if (k === RAK_NONE) none = true; else set.add(k); });
  const list = [...set].sort((a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' }));
  if (none) list.push(RAK_NONE);
  return list;
}
function populateLokasiFilter(rows) {
  const sel = document.getElementById('smp-filter-lokasi');
  if (!sel) return;
  const cur = sel.value;
  const locs = computeRakList(rows);
  const sig = locs.join('\u0001');
  if (sig === _lokasiSig && sel.options.length === locs.length + 1) return;
  _lokasiSig = sig;
  sel.innerHTML = '<option value="">Semua Lokasi</option>' + locs.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(rakLabel(l))}</option>`).join('');
  if (locs.includes(cur)) sel.value = cur;
}

let _kategoriSig = '';
function populateKategoriFilter(rows) {
  const sel = document.getElementById('smp-filter-kategori');
  if (!sel) return;
  const set = new Set();
  (rows || []).forEach(r => {
    const k = String((r && r['Kategori']) || '').trim();
    if (k) set.add(k);
  });
  const list = [...set].sort((a, b) => a.localeCompare(b));
  sel.style.display = list.length ? '' : 'none';
  if (!list.length) {
    sel.value = '';
    _kategoriSig = '';
    return;
  }
  const cur = sel.value;
  const sig = list.join('\u0001');
  if (sig === _kategoriSig && sel.options.length === list.length + 1) return;
  _kategoriSig = sig;
  sel.innerHTML = '<option value="">Semua Kategori</option>' + list.map(k => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join('');
  if (list.includes(cur)) sel.value = cur;
}

function onKategoriChange() {
  smpRenderLimit = SMP_PAGE;
  renderSamplingList();
}

function debounce(fn, ms) {
  let t = null;
  return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); };
}
const SMP_PAGE = 80;
let smpRenderLimit = SMP_PAGE;
let _smpLastGroups = null;
let _smpShownCount = 0;
let _smpSentinelObserver = null;
let _smpSearchTimer = null;
function onSamplingSearchInput() {
  smpRenderLimit = SMP_PAGE;
  clearTimeout(_smpSearchTimer);
  const val = (document.getElementById('smp-search')?.value || '').trim();
  if (!val) {
    renderSamplingList({ searchOnly: true });
    return;
  }
  _smpSearchTimer = setTimeout(() => {
    _smpSearchTimer = null;
    renderSamplingList({ searchOnly: true });
  }, 160);
}
const debouncedRenderHistory = debounce(() => {
  if (typeof resetHistoryRenderLimit === 'function') resetHistoryRenderLimit();
  renderHistoryList();
}, 180);
function disconnectSamplingSentinel() {
  if (_smpSentinelObserver) {
    try { _smpSentinelObserver.disconnect(); } catch (e) { reportLocalError('smp_sentinel_disconnect', e); }
    _smpSentinelObserver = null;
  }
}
function observeSamplingSentinel() {
  disconnectSamplingSentinel();
  if (typeof IntersectionObserver !== 'function') return;
  const sentinel = document.getElementById('smp-load-more-sentinel');
  if (!sentinel) return;
  _smpSentinelObserver = new IntersectionObserver((entries) => {
    if (entries && entries.some(e => e.isIntersecting)) {
      loadMoreSampling();
    }
  }, { root: null, rootMargin: '280px 0px', threshold: 0 });
  _smpSentinelObserver.observe(sentinel);
}
function loadMoreSampling() {
  const el = document.getElementById('sampling-list');
  if (el && !walkMode && Array.isArray(_smpLastGroups) && _smpShownCount > 0 && _smpShownCount < _smpLastGroups.length) {
    const sentinel = document.getElementById('smp-load-more-sentinel');
    if (sentinel && sentinel.parentElement === el) {
      const nextEnd = Math.min(_smpLastGroups.length, _smpShownCount + SMP_PAGE);
      const chunkHtml = _smpLastGroups.slice(_smpShownCount, nextEnd)
        .map((group, gi) => renderGroupRow(group, _smpShownCount + gi + 1))
        .join('');
      sentinel.insertAdjacentHTML('beforebegin', chunkHtml);
      _smpShownCount = nextEnd;
      smpRenderLimit = Math.max(smpRenderLimit, nextEnd);
      if (_smpShownCount >= _smpLastGroups.length) {
        disconnectSamplingSentinel();
        sentinel.remove();
      } else {
        const btn = sentinel.querySelector('button[data-act="load-more-sampling"]');
        const rem = _smpLastGroups.length - _smpShownCount;
        if (btn) btn.textContent = `Muat ${Math.min(SMP_PAGE, rem)} lagi (${_smpShownCount} dari ${_smpLastGroups.length} item)`;
      }
      return;
    }
  }
  smpRenderLimit += SMP_PAGE;
  renderSamplingList();
}

let expandedGroups = new Set();

function materialGroupKey(r, fallbackIdx) {
  const c = String((r && r['Material Code']) || '').trim().toLowerCase();
  return c || `__nokode_${fallbackIdx}`;
}

function getSamplingFilters() {
  const search = (document.getElementById('smp-search')?.value || '').trim().toLowerCase();
  const lokasi = document.getElementById('smp-filter-lokasi')?.value || '';
  const kategori = document.getElementById('smp-filter-kategori')?.value || '';
  const toks = search ? search.split(/\s+/).filter(Boolean) : [];
  return { search, lokasi, kategori, toks };
}

function rowMatchesSamplingFilter(r, f) {
  if (!rowInLokasi(r, f.lokasi)) return false;
  if (f.kategori && String((r && r['Kategori']) || '').trim() !== f.kategori) return false;
  if (f.toks.length) {
    const hay = getRowHay(r);
    for (let i = 0; i < f.toks.length; i++) {
      if (!hay.includes(f.toks[i])) return false;
    }
  }
  return true;
}

function buildSamplingGroups(rows, f) {
  const indexed = [];
  const groups = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!rowMatchesSamplingFilter(r, f)) continue;
    const entry = { r, i };
    indexed.push(entry);
    const gKey = materialGroupKey(r, i);
    let grp = groups.get(gKey);
    if (!grp) { grp = []; groups.set(gKey, grp); }
    grp.push(entry);
  }
  return { indexed, groups: [...groups.values()] };
}

// ====== MOBILE SAMPLING CHROME ======
let _smpMobileToolsOpen = false;
function isMobileViewport() {
  return typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth < 768;
}
function toggleSmpMobileTools(force) {
  hapticTap(6);
  _smpMobileToolsOpen = (typeof force === 'boolean') ? force : !_smpMobileToolsOpen;
  syncSamplingChrome();
}
function syncSamplingChrome() {
  const samplingPage = document.getElementById('page-sampling');
  const activeWrap = document.getElementById('sampling-active-wrap');
  const isCounting = !!(samplingPage && activeWrap && activeWrap.style.display === 'block');
  if (samplingPage) samplingPage.classList.toggle('is-counting', isCounting);
  const whEl = document.getElementById('smp-active-wh');
  if (whEl) whEl.textContent = (appState.currentAccount && appState.currentAccount.name) ? appState.currentAccount.name : '-';
  const modeEl = document.getElementById('smp-active-mode');
  if (modeEl) modeEl.textContent = appState.shared ? 'Sesi Bersama · Mode Jalan' : (walkMode ? 'Mode Jalan' : 'Mode Daftar');
  const tb = document.getElementById('smp-mobile-toolbar');
  if (tb) tb.classList.toggle('single-col', !!appState.shared);
  const walkBtn = document.getElementById('smp-mb-walk-btn');
  if (walkBtn) {
    walkBtn.style.display = appState.shared ? 'none' : '';
    walkBtn.classList.toggle('on', !!walkMode);
    walkBtn.setAttribute('aria-pressed', walkMode ? 'true' : 'false');
  }
  const walkLbl = document.getElementById('smp-mb-walk-lbl');
  if (walkLbl) walkLbl.textContent = walkMode ? 'Mode Daftar' : 'Mode Jalan';
  const lokVal = walkMode ? walkGuidedLok : (document.getElementById('smp-filter-lokasi')?.value || '');
  const katVal = walkMode ? '' : (document.getElementById('smp-filter-kategori')?.value || '');
  let activeCount = 0;
  if (lokVal) activeCount++;
  if (katVal) activeCount++;
  if (!walkMode && smpStatusFilter !== 'all') activeCount++;
  if ((_tagQuery && _tagQuery.trim()) || _tagBrowseAll) activeCount++;
  const drawer = document.getElementById('smp-tools-drawer');
  if (drawer) drawer.classList.toggle('is-open', !!_smpMobileToolsOpen);
  const toolsBtn = document.getElementById('smp-mb-tools-btn');
  if (toolsBtn) {
    toolsBtn.classList.toggle('on', !!(_smpMobileToolsOpen || activeCount > 0));
    toolsBtn.setAttribute('aria-expanded', _smpMobileToolsOpen ? 'true' : 'false');
  }
  const badge = document.getElementById('smp-mb-tools-badge');
  if (badge) {
    if (activeCount > 0) {
      badge.style.display = 'inline-flex';
      badge.textContent = String(activeCount);
    } else {
      badge.style.display = 'none';
    }
  }
}

// ====== PETA PROGRES RAK / ZONA & MODE JALAN TERPANDU ======
let _zonePrevDone = new Set();
let _zoneDoneBanner = null;
let _lastCountedLok = '';
let _lastZoneScrolledKey = null;

function computeRakProgress(rows) {
  const list = rows || [];
  const { gm, batchlessCodes } = ensureGroupCaches(list);
  const nonPlaceholderByRak = new Map();
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const g = gm.get(gkey(r, batchlessCodes));
    if (isBatchlessMasterPlaceholder(r, g)) continue;
    const rk = rakKey(r);
    const codeLow = String((r && r['Material Code']) || '').trim().toLowerCase();
    if (!codeLow) continue;
    let set = nonPlaceholderByRak.get(rk);
    if (!set) { set = new Set(); nonPlaceholderByRak.set(rk, set); }
    set.add(codeLow);
  }
  const stats = new Map();
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const k = rakKey(r);
    let s = stats.get(k);
    if (!s) {
      s = { key: k, label: rakLabel(k), total: 0, filled: 0 };
      stats.set(k, s);
    }
    const g = gm.get(gkey(r, batchlessCodes));
    if (isBatchlessMasterPlaceholder(r, g)) {
      const codeLow = String((r && r['Material Code']) || '').trim().toLowerCase();
      const rakHasReal = nonPlaceholderByRak.get(k)?.has(codeLow);
      if (rakHasReal) continue;
      s.total++;
      s.filled++;
      continue;
    }
    s.total++;
    if (hasStokValue(r.stokFisik)) s.filled++;
  }
  const orderedKeys = computeRakList(list);
  const racks = [];
  let totalRows = 0, totalFilled = 0, doneRacks = 0;
  for (let i = 0; i < orderedKeys.length; i++) {
    const s = stats.get(orderedKeys[i]);
    if (!s) continue;
    s.pct = s.total > 0 ? Math.min(100, Math.round((s.filled / s.total) * 100)) : 0;
    s.done = s.total > 0 && s.filled >= s.total;
    if (s.done) doneRacks++;
    totalRows += s.total;
    totalFilled += s.filled;
    racks.push(s);
  }
  return { racks, totalRows, totalFilled, doneRacks, totalRacks: racks.length };
}

function initZoneProgressState(rows) {
  _zonePrevDone = new Set();
  _zoneDoneBanner = null;
  _lastCountedLok = '';
  _lastZoneScrolledKey = null;
  const prog = computeRakProgress(rows || []);
  prog.racks.forEach(r => { if (r.done) _zonePrevDone.add(r.key); });
  if (walkGuidedLok && !prog.racks.some(r => r.key === walkGuidedLok)) {
    walkGuidedLok = '';
    lsRemove('sto_walk_guided_lok');
  }
}

function getActiveZoneLok() {
  if (walkMode) return walkGuidedLok || '';
  return document.getElementById('smp-filter-lokasi')?.value || '';
}

function findNextUnfinishedRack(prog, curKey) {
  if (!prog || !prog.racks.length) return null;
  const racks = prog.racks;
  const curIdx = curKey ? racks.findIndex(r => r.key === curKey) : -1;
  for (let off = 1; off <= racks.length; off++) {
    const cand = racks[(curIdx + off) % racks.length];
    if (!cand.done && cand.key !== curKey) return cand;
  }
  return racks.find(r => !r.done) || null;
}

function selectZoneLok(key, opts) {
  const nextKey = String(key || '');
  const activeKey = getActiveZoneLok();
  const resolved = (opts && opts.force) ? nextKey : ((nextKey && nextKey === activeKey) ? '' : nextKey);
  hapticTap(6);
  _zoneDoneBanner = null;
  if (walkMode) {
    walkGuidedLok = resolved;
    lsSet('sto_walk_guided_lok', resolved);
    if (resolved && resolved !== RAK_NONE) {
      walkLok = resolved;
      lsSet('sto_walk_lok', resolved);
      const lokInp = $id('wk-lok');
      if (lokInp) { lokInp.value = resolved; shEntryHint(); walkTagHint(); }
    }
    const qInp = $id('wk-q');
    if (qInp && qInp.value.trim()) walkSearch();
    renderZoneStrip(appState.rows || []);
    renderWalkLog();
    if (isMobileViewport() && !(opts && opts.keepOpen)) _smpMobileToolsOpen = false;
    syncSamplingChrome();
    if (resolved) showToast(`Fokus rak: ${rakLabel(resolved)}`, 'info');
    return;
  }
  const sel = document.getElementById('smp-filter-lokasi');
  if (sel) sel.value = resolved;
  smpRenderLimit = SMP_PAGE;
  if (isMobileViewport() && !(opts && opts.keepOpen)) _smpMobileToolsOpen = false;
  renderSamplingList();
}

function jumpNextUnfinishedRack() {
  const prog = computeRakProgress(appState.rows || []);
  const next = findNextUnfinishedRack(prog, getActiveZoneLok());
  if (!next) {
    _zoneDoneBanner = null;
    renderZoneDoneBanner(prog);
    document.getElementById('smp-finish-btn')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast('Semua rak sudah terhitung 100%', 'success');
    return;
  }
  selectZoneLok(next.key, { force: true });
}

function dismissZoneDoneBanner() {
  _zoneDoneBanner = null;
  const el = document.getElementById('smp-zone-done-banner');
  if (el) el.innerHTML = '';
}

function renderZoneDoneBanner(prog) {
  const el = document.getElementById('smp-zone-done-banner');
  if (!el) return;
  if (!_zoneDoneBanner) { el.innerHTML = ''; return; }
  const b = _zoneDoneBanner;
  const next = findNextUnfinishedRack(prog, b.key);
  const sub = next
    ? `Lanjutkan ke ${next.label} (${next.filled}/${next.total} terisi)`
    : `Semua ${prog.totalRacks} rak telah dihitung 100%.`;
  const ctaHtml = next
    ? `<button type="button" class="btn btn-primary btn-sm" style="width:auto" data-act="select-zone-lok" data-rak="${escapeHtml(next.key)}" data-force="1">Lanjut ke ${escapeHtml(next.label)} →</button>`
    : `<button type="button" class="btn btn-primary btn-sm" style="width:auto" data-act="zone-review-finish">Tinjau &amp; Selesai STO</button>`;
  el.innerHTML = `<div class="smp-zone-done-banner" role="status" aria-live="polite">
    <div class="smp-zone-done-tx">
      <b>${SVG.check} ${b.allDone ? `Semua rak selesai (${prog.doneRacks}/${prog.totalRacks})` : `${escapeHtml(b.label)} tuntas (${b.filled}/${b.total})`}</b>
      <small>${escapeHtml(sub)}</small>
    </div>
    <div class="smp-zone-done-acts">
      ${ctaHtml}
      <button type="button" class="smp-zone-done-close" data-act="dismiss-zone-banner" aria-label="Tutup pemberitahuan rak selesai">
        <svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
  </div>`;
}

function renderZoneStrip(rows) {
  const el = document.getElementById('smp-zone-strip');
  if (!el) return;
  rows = rows || appState.rows || [];
  const prog = computeRakProgress(rows);
  if (!prog.racks.length) {
    el.innerHTML = '';
    _zoneDoneBanner = null;
    renderZoneDoneBanner(prog);
    return;
  }
  let activeKey = getActiveZoneLok();
  if (activeKey && !prog.racks.some(r => r.key === activeKey)) {
    activeKey = '';
    if (walkMode) walkGuidedLok = '';
  }
  const newlyDone = [];
  const nextDoneSet = new Set();
  for (let i = 0; i < prog.racks.length; i++) {
    const r = prog.racks[i];
    if (r.done) {
      nextDoneSet.add(r.key);
      if (!_zonePrevDone.has(r.key)) newlyDone.push(r);
    }
  }
  _zonePrevDone = nextDoneSet;
  if (newlyDone.length) {
    const focusMatch = newlyDone.find(r => r.key === activeKey || r.key === _lastCountedLok) || newlyDone[0];
    const allDone = prog.doneRacks >= prog.totalRacks && prog.totalRacks > 0;
    if (focusMatch && (activeKey || _lastCountedLok || allDone)) {
      _zoneDoneBanner = {
        key: focusMatch.key,
        label: focusMatch.label,
        filled: focusMatch.filled,
        total: focusMatch.total,
        allDone
      };
      hapticTap(12);
    }
  } else if (_zoneDoneBanner) {
    const still = prog.racks.find(r => r.key === _zoneDoneBanner.key);
    if (!still || !still.done) _zoneDoneBanner = null;
  }
  const nextRack = findNextUnfinishedRack(prog, activeKey);
  const nextBtnHtml = nextRack
    ? `<button type="button" class="smp-zone-next" data-act="jump-next-rack" title="Pindah ke rak yang belum selesai">${activeKey ? 'Rak Berikutnya' : 'Fokus Rak'} (${escapeHtml(nextRack.label)}) →</button>`
    : '';
  const allPct = prog.totalRows ? Math.min(100, Math.round((prog.totalFilled / prog.totalRows) * 1000) / 10) : 0;
  const rackSig = (walkMode ? '1' : '0') + '|' + prog.racks.map(r => r.key).join('\n');
  const existingBar = el.querySelector('.smp-zone-bar');
  const existingRail = el.querySelector('#smp-zone-rail');
  const chips = existingRail ? [...existingRail.querySelectorAll('.smp-zone-chip')] : [];
  const canPatch = !!(existingBar && existingRail && existingRail.dataset.rackSig === rackSig && chips.length === prog.racks.length + 1);

  if (canPatch) {
    const metaEl = existingBar.querySelector('.smp-zone-meta');
    if (metaEl) metaEl.textContent = `· ${prog.doneRacks}/${prog.totalRacks} selesai`;
    let nextBtn = existingBar.querySelector('[data-act="jump-next-rack"]');
    const headEl = existingBar.querySelector('.smp-zone-head');
    if (nextRack) {
      const nextLbl = `${activeKey ? 'Rak Berikutnya' : 'Fokus Rak'} (${nextRack.label}) →`;
      if (nextBtn) nextBtn.textContent = nextLbl;
      else if (headEl) headEl.insertAdjacentHTML('beforeend', nextBtnHtml);
    } else if (nextBtn) {
      nextBtn.remove();
    }
    const allChipEl = chips[0];
    if (allChipEl) {
      const allDone = prog.doneRacks === prog.totalRacks;
      allChipEl.classList.toggle('on', !activeKey);
      allChipEl.classList.toggle('is-done', allDone);
      const cntEl = allChipEl.querySelector('.zn-cnt');
      const prevCnt = cntEl ? cntEl.textContent : '';
      const nextCnt = `${prog.totalFilled}/${prog.totalRows}`;
      if (cntEl) cntEl.textContent = nextCnt;
      const chkEl = allChipEl.querySelector('.zn-chk');
      if (chkEl) chkEl.innerHTML = allDone ? SVG.check : '';
      const meterEl = allChipEl.querySelector('.smp-zone-meter > i');
      if (meterEl) meterEl.style.width = `${allPct}%`;
      if (prevCnt && prevCnt !== nextCnt) triggerPop(allChipEl, 'is-just-advanced');
    }
    for (let i = 0; i < prog.racks.length; i++) {
      const r = prog.racks[i];
      const chipEl = chips[i + 1];
      if (!chipEl) continue;
      chipEl.classList.toggle('is-done', !!r.done);
      chipEl.classList.toggle('is-active', !r.done && r.filled > 0);
      chipEl.classList.toggle('on', activeKey === r.key);
      chipEl.setAttribute('aria-pressed', activeKey === r.key ? 'true' : 'false');
      const cntEl = chipEl.querySelector('.zn-cnt');
      const prevFilled = Number(chipEl.dataset.filled || '-1');
      if (cntEl) cntEl.textContent = `${r.filled}/${r.total}`;
      chipEl.dataset.filled = String(r.filled);
      const chkEl = chipEl.querySelector('.zn-chk');
      if (chkEl) chkEl.innerHTML = r.done ? SVG.check : '';
      const meterEl = chipEl.querySelector('.smp-zone-meter > i');
      if (meterEl) meterEl.style.width = `${r.pct}%`;
      if (prevFilled >= 0 && r.filled > prevFilled) triggerPop(chipEl, 'is-just-advanced');
    }
  } else {
    const allChip = `<button type="button" class="smp-zone-chip${!activeKey ? ' on' : ''}${prog.doneRacks === prog.totalRacks ? ' is-done' : ''}" data-act="select-zone-lok" data-rak="" data-force="1">
      <span class="zn-chk">${prog.doneRacks === prog.totalRacks ? SVG.check : ''}</span>
      <span>Semua</span>
      <span class="zn-cnt">${prog.totalFilled}/${prog.totalRows}</span>
      <span class="smp-zone-meter" aria-hidden="true"><i style="width:${allPct}%"></i></span>
    </button>`;
    const rackChips = prog.racks.map(r => {
      const cls = ['smp-zone-chip'];
      if (r.done) cls.push('is-done');
      else if (r.filled > 0) cls.push('is-active');
      if (activeKey === r.key) cls.push('on');
      return `<button type="button" class="${cls.join(' ')}" data-act="select-zone-lok" data-rak="${escapeHtml(r.key)}" data-filled="${r.filled}" aria-pressed="${activeKey === r.key ? 'true' : 'false'}">
        <span class="zn-chk">${r.done ? SVG.check : ''}</span>
        <span>${escapeHtml(r.label)}</span>
        <span class="zn-cnt">${r.filled}/${r.total}</span>
        <span class="smp-zone-meter" aria-hidden="true"><i style="width:${r.pct}%"></i></span>
      </button>`;
    }).join('');
    el.innerHTML = `<div class="smp-zone-bar" aria-label="Progres per lokasi atau rak">
      <div class="smp-zone-head">
        <div class="smp-zone-title">
          <span>${walkMode ? 'Mode Jalan Terpandu · Progres Rak' : 'Progres Area / Rak'}</span>
          <span class="smp-zone-meta">· ${prog.doneRacks}/${prog.totalRacks} selesai</span>
        </div>
        ${nextBtnHtml}
      </div>
      <div class="smp-zone-rail" id="smp-zone-rail" data-rack-sig="${escapeHtml(rackSig)}">${allChip}${rackChips}</div>
    </div>`;
  }
  if (activeKey !== _lastZoneScrolledKey) {
    _lastZoneScrolledKey = activeKey;
    try {
      const activeBtn = el.querySelector('.smp-zone-chip.on');
      if (activeBtn) activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    } catch (e) { reportLocalError('zone_scroll', e); }
  }
  renderZoneDoneBanner(prog);
}

// ====== CARI & FILTER NO TAG STO ======
let _tagQuery = '';
let _tagBrowseAll = false;

function initTagLookupState() {
  _tagQuery = '';
  _tagBrowseAll = false;
  _smpMobileToolsOpen = false;
  const inp = document.getElementById('smp-tag-search');
  if (inp) inp.value = '';
  const clr = document.getElementById('smp-tag-clear');
  if (clr) clr.style.display = 'none';
  const res = document.getElementById('smp-tag-result');
  if (res) res.innerHTML = '';
}

function findRowsByTagQuery(rows, query, includeAllTagged) {
  rows = rows || [];
  const rawQ = String(query || '').trim().toUpperCase();
  const qToks = rawQ ? rawQ.split(/\s+/).filter(Boolean) : [];
  if (!qToks.length && !includeAllTagged) return [];

  const scoreTags = (tags) => {
    if (!qToks.length) return 0;
    let totalScore = 0;
    for (let qi = 0; qi < qToks.length; qi++) {
      const qt = qToks[qi];
      let bestTok = 0;
      for (let ti = 0; ti < tags.length; ti++) {
        const tg = tags[ti];
        const tgNorm = normalizeTagKey(tg);
        const qtNorm = normalizeTagKey(qt);
        if (tg === qt || (tgNorm && qtNorm && tgNorm === qtNorm)) bestTok = Math.max(bestTok, 3);
        else if (tg.startsWith(qt)) bestTok = Math.max(bestTok, 2);
        else if (tg.includes(qt)) bestTok = Math.max(bestTok, 1);
      }
      if (!bestTok) return -1;
      totalScore += bestTok;
    }
    const rawQNorm = normalizeTagKey(rawQ);
    if (tags.some(tg => tg === rawQ || (rawQNorm && normalizeTagKey(tg) === rawQNorm))) totalScore += 10;
    return totalScore;
  };

  const out = [];
  const needBinMeta = new Set();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const hasOpSubs = Array.isArray(r.operators) && r.operators.length > 1;
    const hasRecSubs = Array.isArray(r.countRecords) && r.countRecords.length > 1;
    if (!r.tagNo && !hasOpSubs && !hasRecSubs) continue;

    const activeOps = hasOpSubs ? r.operators.filter(o => o && !o.del) : [];
    const subSource = activeOps.length > 1
      ? activeOps
      : (hasRecSubs ? r.countRecords : []);
    const taggedSubs = subSource.length > 1 ? subSource.filter(sub => sub && parseTagTokens(sub.tagNo).length > 0) : [];

    if (taggedSubs.length > 0 && subSource.length > 1) {
      subSource.forEach((sub, subIdx) => {
        if (!sub) return;
        const subTags = parseTagTokens(sub.tagNo);
        if (!subTags.length) return;
        const sc = scoreTags(subTags);
        if (sc < 0) return;
        out.push({
          r,
          idx: i,
          tags: subTags,
          score: sc,
          subQty: Number(sub.qty) || 0,
          subOp: sub.op || r.countedBy || '',
          subTs: sub.ts || r.countedAt || '',
          itemLabel: `Item #${subIdx + 1}/${subSource.length}`
        });
      });
      continue;
    }

    if (!r.tagNo) continue;
    const tags = parseTagTokens(r.tagNo);
    if (!tags.length) continue;
    const sc = scoreTags(tags);
    if (sc < 0) continue;
    const bk = shKeyOf(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
    needBinMeta.add(bk);
    out.push({
      r,
      idx: i,
      tags,
      score: sc,
      _bk: bk,
      itemLabel: ''
    });
  }
  if (needBinMeta.size) {
    const binTotals = new Map();
    const binPosByIdx = new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r) continue;
      const bk = shKeyOf(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
      if (!needBinMeta.has(bk)) continue;
      const pos = (binTotals.get(bk) || 0) + 1;
      binTotals.set(bk, pos);
      binPosByIdx.set(i, pos);
    }
    for (let k = 0; k < out.length; k++) {
      const it = out[k];
      if (!it._bk) continue;
      const tot = binTotals.get(it._bk) || 1;
      if (tot > 1) it.itemLabel = `Item #${binPosByIdx.get(it.idx) || 1}/${tot}`;
      delete it._bk;
    }
  }
  out.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ta = a.tags[0] || '', tb = b.tags[0] || '';
    const tc = ta.localeCompare(tb, undefined, { numeric: true, sensitivity: 'base' });
    if (tc) return tc;
    const la = rakLabel(rakKey(a.r)), lb = rakLabel(rakKey(b.r));
    const lc = la.localeCompare(lb, undefined, { numeric: true, sensitivity: 'base' });
    if (lc) return lc;
    return String(a.r['Material Code'] || '').localeCompare(String(b.r['Material Code'] || ''), undefined, { numeric: true, sensitivity: 'base' });
  });
  return out;
}

function onTagLookupInput(val) {
  _tagQuery = String(val || '');
  if (_tagQuery.trim()) _tagBrowseAll = false;
  if (isMobileViewport() && !_smpMobileToolsOpen && _tagQuery.trim()) _smpMobileToolsOpen = true;
  refreshTagLookupUi(appState.rows || []);
  syncSamplingChrome();
}

function clearTagLookup() {
  _tagQuery = '';
  _tagBrowseAll = false;
  const inp = document.getElementById('smp-tag-search');
  if (inp) { inp.value = ''; inp.focus(); }
  refreshTagLookupUi(appState.rows || []);
  syncSamplingChrome();
}

function toggleTagBrowseMode() {
  hapticTap(6);
  if (_tagQuery.trim()) {
    _tagQuery = '';
    const inp = document.getElementById('smp-tag-search');
    if (inp) inp.value = '';
    _tagBrowseAll = true;
  } else {
    _tagBrowseAll = !_tagBrowseAll;
  }
  if (isMobileViewport() && _tagBrowseAll) _smpMobileToolsOpen = true;
  refreshTagLookupUi(appState.rows || []);
  syncSamplingChrome();
}

function jumpToTagRow(idx) {
  const rows = appState.rows || [];
  const r = rows[idx];
  if (!r) return;
  hapticTap(8);
  if (walkMode) {
    walkSel = {
      code: r['Material Code'] || '',
      name: r['Material Name'] || '',
      spek: r['Spesifikasi'] || '',
      unit: r['Unit'] || '',
      supplier: r['Supplier'] || ''
    };
    walkCalcNoteDraft = '';
    renderWalkEntry();
    const bEl = $id('wk-batch');
    if (bEl) { bEl.value = String(r['Batch'] || '').trim(); walkBatchHint(); }
    const lEl = $id('wk-lok');
    if (lEl && r['Lokasi']) { lEl.value = String(r['Lokasi'] || '').trim(); shEntryHint(); }
    const tEl = $id('wk-tag');
    if (tEl && !appState.shared && r.tagNo) tEl.value = formatTagTokens(r.tagNo);
    walkTagHint();
    if (isMobileViewport()) { _smpMobileToolsOpen = false; syncSamplingChrome(); }
    setTimeout(() => {
      try {
        $id('wk-entry')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        $id('wk-qty')?.focus();
      } catch (e) { reportLocalError('jump_tag_walk_focus', e); }
    }, 50);
    return;
  }
  const f = getSamplingFilters();
  let needRender = false;
  if (!rowMatchesSamplingFilter(r, f)) {
    const sEl = document.getElementById('smp-search');
    const lEl = document.getElementById('smp-filter-lokasi');
    const kEl = document.getElementById('smp-filter-kategori');
    if (sEl && sEl.value) { sEl.value = ''; needRender = true; }
    if (lEl && lEl.value) { lEl.value = ''; needRender = true; }
    if (kEl && kEl.value) { kEl.value = ''; needRender = true; }
  }
  if (smpStatusFilter !== 'all' && smpStatusFilter !== 'tagged') {
    smpStatusFilter = 'all';
    needRender = true;
  }
  const gKey = materialGroupKey(r, idx);
  expandedGroups.add(gKey);
  const nextGroups = buildSamplingGroups(rows, getSamplingFilters()).groups;
  let filteredGroups = nextGroups;
  if (smpStatusFilter === 'tagged') {
    filteredGroups = filteredGroups.filter(g => g.some(({ r: gr }) => parseTagTokens(gr.tagNo).length > 0));
  }
  const grpPos = filteredGroups.findIndex(g => materialGroupKey(g[0].r, g[0].i) === gKey);
  if (grpPos >= 0 && grpPos >= smpRenderLimit) {
    smpRenderLimit = grpPos + 20;
  }
  if (isMobileViewport()) _smpMobileToolsOpen = false;
  renderSamplingList();
  const domId = groupDomId(gKey);
  setTimeout(() => {
    const rowCard = document.getElementById(`smp-card-${idx}`) || document.getElementById(`smp-groupcard-${domId}`);
    if (rowCard) {
      try { rowCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { reportLocalError('jump_tag_scroll', e); }
      flashCardEl(document.getElementById(`smp-groupcard-${domId}`) || rowCard);
    }
    const focusEl = document.getElementById(`smp-input-${idx}`) || document.getElementById(`smp-qin-${idx}`) || document.getElementById(`smp-tag-${idx}`);
    if (focusEl) { try { focusEl.focus({ preventScroll: true }); } catch (e) { reportLocalError('jump_tag_focus', e); } }
  }, needRender ? 40 : 20);
}

function refreshTagLookupUi(rows) {
  rows = rows || appState.rows || [];
  const tagSet = new Set();
  let taggedRows = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.tagNo) continue;
    const toks = parseTagTokens(r.tagNo);
    if (!toks.length) continue;
    taggedRows++;
    for (let j = 0; j < toks.length; j++) tagSet.add(toks[j]);
  }
  const btn = document.getElementById('smp-tag-count-btn');
  if (btn) {
    btn.innerHTML = `<span>🏷 ${tagSet.size} Tag</span>`;
    btn.title = taggedRows ? `${taggedRows} baris (${tagSet.size} No Tag STO) — ketuk untuk lihat semua` : 'Belum ada barang dengan No Tag STO';
    btn.classList.toggle('on', _tagBrowseAll || smpStatusFilter === 'tagged');
  }
  const clr = document.getElementById('smp-tag-clear');
  if (clr) clr.style.display = _tagQuery.trim() ? 'inline-flex' : 'none';
  const resEl = document.getElementById('smp-tag-result');
  if (!resEl) return;
  const trimmedQ = _tagQuery.trim();
  if (!trimmedQ && !_tagBrowseAll) {
    resEl.innerHTML = '';
    return;
  }
  const matches = findRowsByTagQuery(rows, trimmedQ, _tagBrowseAll);
  const esc = escapeHtml;
  const blind = isSessionBlind();
  const titleText = trimmedQ
    ? `Ditemukan ${matches.length} barang untuk Tag "${esc(trimmedQ.toUpperCase())}"`
    : `Semua barang bertag STO (${matches.length})`;
  let bodyHtml = '';
  if (!matches.length) {
    bodyHtml = `<div style="padding:18px 14px;text-align:center;font-size:13px;color:var(--tx3)">
      ${trimmedQ ? `Tidak ada barang dengan No Tag STO <b>${esc(trimmedQ.toUpperCase())}</b> di sesi ini.` : 'Belum ada barang yang ditempeli No Tag STO di sesi ini.'}
    </div>`;
  } else {
    // Hitung urutan kronologis lintas barang di setiap lokasi aktif (0 input tambahan)
    const locTimeline = new Map();
    for (let i = 0; i < rows.length; i++) {
      const rr = rows[i];
      if (!rr) continue;
      const lk = rakKey(rr);
      if (!lk || lk === '__tanpa_lokasi__') continue;
      const opsArr = Array.isArray(rr.operators) ? rr.operators.filter(o => o && !o.del && o.op) : [];
      if (opsArr.length > 1) {
        let arr = locTimeline.get(lk);
        if (!arr) { arr = []; locTimeline.set(lk, arr); }
        opsArr.forEach(o => {
          arr.push({
            key: `${i}|${String(o.tagNo || '').trim()}|${String(o.ts || '')}`,
            rowKey: `${i}|0`,
            ts: String(o.ts || rr.countedAt || ''),
            tag: String(o.tagNo || ''),
            code: String(rr['Material Code'] || '')
          });
        });
      } else if (hasStokValue(rr.stokFisik)) {
        let arr = locTimeline.get(lk);
        if (!arr) { arr = []; locTimeline.set(lk, arr); }
        arr.push({
          key: `${i}|${String(rr.tagNo || '').trim()}|${String(rr.countedAt || '')}`,
          rowKey: `${i}|0`,
          ts: String(rr.countedAt || (opsArr[0] && opsArr[0].ts) || ''),
          tag: String(rr.tagNo || ''),
          code: String(rr['Material Code'] || '')
        });
      }
    }
    const locOrderMap = new Map();
    locTimeline.forEach(arr => {
      if (arr.length <= 1) return;
      arr.sort((a, b) => {
        if (a.ts && b.ts && a.ts !== b.ts) return a.ts.localeCompare(b.ts);
        if (a.ts && !b.ts) return -1;
        if (!a.ts && b.ts) return 1;
        const tg = a.tag.localeCompare(b.tag, undefined, { numeric: true });
        if (tg !== 0) return tg;
        return a.code.localeCompare(b.code, undefined, { numeric: true });
      });
      arr.forEach((entry, p) => {
        const info = { pos: p + 1, total: arr.length };
        locOrderMap.set(entry.key, info);
        if (!locOrderMap.has(entry.rowKey)) locOrderMap.set(entry.rowKey, info);
      });
    });

    const shown = matches.slice(0, 40);
    bodyHtml = shown.map(m => {
      const r = m.r;
      const hasSubQty = m.subQty !== undefined && m.subQty !== null;
      const hasVal = hasSubQty || hasStokValue(r.stokFisik);
      const effQty = hasSubQty ? m.subQty : r.stokFisik;
      const unit = r['Unit'] ? ' ' + esc(r['Unit']) : '';
      const qtyTxt = hasVal ? `${fmtNumId(effQty)}${unit}` : 'Belum diisi';
      const stHtml = hasVal ? statusPillHtml(classifyRow(r)) : `<span class="status-pill" style="color:var(--tx3)">Belum diisi</span>`;
      const tagsHtml = m.tags.map(t => `<span class="wk-tag-badge">🏷 ${esc(t)}</span>`).join(' ');
      const opWho = m.subOp || r.countedBy || '';
      const tsWhen = m.subTs || r.countedAt || '';
      const matchTagKey = m.tags.length === 1 ? m.tags[0] : String(r.tagNo || '').trim();
      const locOrd = hasVal
        ? (locOrderMap.get(`${m.idx}|${matchTagKey}|${String(tsWhen || '')}`) || locOrderMap.get(`${m.idx}|0`) || null)
        : null;
      const metaParts = [
        `<span class="smp-tag-loc-pill">📍 ${esc(rakLabel(rakKey(r)))}</span>`,
        locOrd && locOrd.total > 1 ? `<span class="sto-loc-order-note tnum">Urutan #${locOrd.pos} dari ${locOrd.total}</span>` : '',
        r.lokasiAsal && r.lokasiAsal !== r['Lokasi'] ? `<span>(asal ${esc(r.lokasiAsal)})</span>` : '',
        r['Batch'] ? `<span>Batch: <b>${esc(r['Batch'])}</b></span>` : '',
        !blind ? `<span>Sistem: <b>${fmtNumId(Number(r.stokSistem) || 0)}</b></span>` : '',
        opWho ? `<span>Oleh: ${esc(opWho)}</span>` : '',
        tsWhen ? `<span>${esc(fmtShortTime(tsWhen) || fmtTs(tsWhen))}</span>` : ''
      ].filter(Boolean).join('');
      return `<div class="smp-tag-row">
        <div class="smp-tag-row-main">
          <div class="smp-tag-row-top">
            <span class="smp-tag-row-code">${esc(r['Material Code'] || '-')}</span>
            ${tagsHtml}
            ${m.itemLabel ? `<span class="sto-child-part-badge">${esc(m.itemLabel)}</span>` : ''}
          </div>
          <div class="smp-tag-row-name">${esc(r['Material Name'] || '-')}</div>
          ${r['Spesifikasi'] ? `<div style="font-size:12px;color:var(--tx2);margin-top:2px;overflow-wrap:anywhere">${esc(r['Spesifikasi'])}</div>` : ''}
          <div class="smp-tag-row-meta">${metaParts}</div>
        </div>
        <div class="smp-tag-row-side">
          <div class="smp-tag-qty">${qtyTxt}</div>
          <div>${stHtml}</div>
          <button type="button" class="btn btn-secondary btn-sm" style="width:auto;min-height:36px" data-act="jump-tag-row" data-idx="${m.idx}">Buka Item →</button>
        </div>
      </div>`;
    }).join('');
    if (matches.length > shown.length) {
      bodyHtml += `<div style="padding:10px 14px;border-top:1px solid var(--divider);font-size:12px;color:var(--tx3);text-align:center">Menampilkan ${shown.length} dari ${matches.length} hasil — ketik No Tag lebih spesifik.</div>`;
    }
  }
  resEl.innerHTML = `<div class="smp-tag-panel" role="region" aria-label="Detail pencarian No Tag STO">
    <div class="smp-tag-panel-head">
      <span>${titleText}</span>
      <button type="button" class="smp-zone-done-close" data-act="clear-tag-lookup" aria-label="Tutup panel No Tag">
        <svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
    <div>${bodyHtml}</div>
  </div>`;
}

let _progAdvanceTimer = null;

function updateSamplingStatsUi(rows) {
  rows = rows || appState.rows || [];
  const { ira, needRecount, counted, total } = computeIRA(rows);
  const blind = isSessionBlind();
  const te = document.getElementById('smp-total'); if (te) te.textContent = total;
  const fe = document.getElementById('smp-filled');
  const prevFilled = fe ? fe.textContent : '';
  const nextFilled = String(counted);
  if (fe) {
    fe.textContent = nextFilled;
    if (prevFilled && prevFilled !== nextFilled) triggerPop(fe);
  }
  const iraEl = document.getElementById('smp-ira');
  const prevIra = iraEl ? iraEl.textContent : '';
  const nextIra = blind ? `Tertutup (Blind) / ${needRecount}` : `${iraLabel(ira, counted)} / ${needRecount}`;
  const iraCard = document.getElementById('smp-ira-card');
  if (iraEl) {
    iraEl.textContent = nextIra;
    if (prevIra && prevIra !== nextIra) triggerPop(iraEl);
  }
  if (iraCard) {
    iraCard.classList.remove('ira-good', 'ira-warn', 'ira-bad');
    if (!blind) iraCard.classList.add(ira >= 98 ? 'ira-good' : (ira >= 90 ? 'ira-warn' : 'ira-bad'));
    else iraCard.classList.add(needRecount > 0 ? 'ira-warn' : 'ira-good');
  }
  const pct = total > 0 ? Math.min(100, Math.round((counted / total) * 100)) : 0;
  const exactPct = total > 0 ? Math.min(100, Math.round((counted / total) * 1000) / 10) : 0;
  const isDone = total > 0 && counted >= total;
  const fillEl = document.getElementById('smp-prog-fill');
  const lblEl = document.getElementById('smp-prog-label');
  if (fillEl) {
    const trackEl = fillEl.parentElement;
    const curSid = String(appState.sessionId || '');
    const sameSid = fillEl.dataset.progSid === curSid;
    const prevCounted = (sameSid && fillEl.dataset.lastCounted !== undefined && fillEl.dataset.lastCounted !== '')
      ? Number(fillEl.dataset.lastCounted)
      : null;
    fillEl.dataset.progSid = curSid;
    fillEl.dataset.lastCounted = String(counted);
    fillEl.style.width = `${exactPct}%`;
    fillEl.classList.toggle('done', isDone);
    if (trackEl && trackEl.classList) trackEl.classList.toggle('is-done', isDone);
    if (prevCounted !== null && counted > prevCounted) {
      triggerPop(fillEl, 'is-advancing');
      if (trackEl && trackEl.classList) triggerPop(trackEl, 'is-advancing');
      clearTimeout(_progAdvanceTimer);
      _progAdvanceTimer = setTimeout(() => {
        fillEl.classList.remove('is-advancing');
        if (trackEl && trackEl.classList) trackEl.classList.remove('is-advancing');
      }, 650);
    }
  }
  if (lblEl) {
    const nextLbl = total > 0 ? `${pct}% selesai (${counted}/${total})` : '0% selesai';
    const prevLbl = lblEl.textContent;
    lblEl.textContent = nextLbl;
    lblEl.classList.toggle('is-done', isDone);
    if (prevLbl && prevLbl !== nextLbl) triggerPop(lblEl);
  }
}

function renderSamplingList(opts) {
  const searchOnly = !!(opts && opts.searchOnly);
  const el = document.getElementById('sampling-list');
  const rows = appState.rows || [];
  if (!searchOnly) {
    updateSamplingStatsUi(rows);
    populateLokasiFilter(rows);
    populateKategoriFilter(rows);
    renderZoneStrip(rows);
    refreshTagLookupUi(rows);
  }
  const f = getSamplingFilters();
  const { indexed, groups: baseGroups } = buildSamplingGroups(rows, f);
  const infoEl = document.getElementById('smp-filter-info');
  if (infoEl) infoEl.dataset.shown = f.search ? `${baseGroups.length} item (${indexed.length} baris) cocok` : '';
  if (!searchOnly) {
    updateWalkToggleUi();
    refreshScopedUi(rows, f, { indexed, baseGroups });
  }

  if (walkMode) {
    disconnectSamplingSentinel();
    _smpLastGroups = null;
    _smpShownCount = 0;
    renderWalkView(el);
    return;
  }
  el.dataset.walk = '';

  const { gm, batchlessCodes } = ensureGroupCaches(rows);
  const isRowPending = (r) => !hasStokValue(r.stokFisik) && !isBatchlessMasterPlaceholder(r, gm.get(gkey(r, batchlessCodes)));
  let allGroups = baseGroups;
  if (smpStatusFilter === 'pending') {
    allGroups = allGroups.filter(g => g.some(({ r }) => isRowPending(r)));
  } else if (smpStatusFilter === 'recount') {
    allGroups = allGroups.filter(g => g.some(({ r }) => hasStokValue(r.stokFisik) && classifyRow(r).needRecount));
  } else if (smpStatusFilter === 'tagged') {
    allGroups = allGroups.filter(g => g.some(({ r }) => parseTagTokens(r.tagNo).length > 0));
  }
  _smpLastGroups = allGroups;
  const shown = allGroups.slice(0, smpRenderLimit);
  _smpShownCount = shown.length;
  let html = shown.map((group, gi) => renderGroupRow(group, gi + 1)).join('');
  if (!allGroups.length && rows.length) {
    const msg = smpStatusFilter === 'pending' ? 'Semua item sudah dihitung'
      : smpStatusFilter === 'recount' ? 'Tidak ada item yang perlu dihitung ulang'
      : smpStatusFilter === 'tagged' ? 'Belum ada item dengan No Tag STO'
      : 'Tidak ada item yang cocok dengan pencarian atau filter lokasi';
    html = renderEmptyState({
      icon: (smpStatusFilter === 'all' || smpStatusFilter === 'tagged') ? SVG.info : SVG.check,
      title: msg,
      desc: smpStatusFilter === 'all' ? 'Ubah kata kunci pencarian atau pilih "Semua Lokasi".'
        : (smpStatusFilter === 'tagged' ? 'Isi kolom No Tag STO pada item untuk menandai stiker fisik.' : '')
    });
  }
  if (allGroups.length > shown.length) {
    html += `<div id="smp-load-more-sentinel" style="padding:10px 0 16px"><button type="button" class="btn btn-secondary" style="width:100%" data-act="load-more-sampling">Muat ${Math.min(SMP_PAGE, allGroups.length - shown.length)} lagi (${shown.length} dari ${allGroups.length} item)</button></div>`;
  }
  el.innerHTML = html;
  if (allGroups.length > shown.length) observeSamplingSentinel();
  else disconnectSamplingSentinel();
}

// ====== INPUT CEPAT DI BARIS ======
let smpStatusFilter = 'all';
const _recountAlerted = new WeakSet();
const SVG_CALC = '<svg class="ic" style="width:22px;height:22px" viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3"/></svg>';

function describeVariance(c, tolOverride) {
  if (c.status === 'criticalShort') return 'stok fisik 0, sistem mencatat ada stok';
  if (c.status === 'unrecorded') return 'ada stok fisik tapi tidak tercatat di sistem';
  return `selisih ${c.variancePercent.toFixed(1)}% (toleransi ${getSessionTol(tolOverride)}%)`;
}

const DISCRETE_UNITS = new Set(['PCS','PC','PAK','PACK','ROLL','BOX','SET','LBR','BTL','UNIT','BH','BUAH','DUS','KARUNG','SAK','PAIL','DRUM','CAN','TUBE','PASANG','PSG','LEMBAR','BOTOL','BATANG','BTG']);
function isDiscreteUnit(u) { return DISCRETE_UNITS.has(String(u || '').trim().toUpperCase()); }
function decimalHint(r) {
  if (!r || !hasStokValue(r.stokFisik)) return '';
  const v = Number(r.stokFisik);
  if (!isFinite(v) || Number.isInteger(v) || !isDiscreteUnit(r['Unit'])) return '';
  return `${SVG.warn} Satuan ${escapeHtml(String(r['Unit']).toUpperCase())} biasanya bilangan bulat — cek lagi angkanya`;
}
function statusPillHtml(c) {
  if (isSessionBlind()) {
    return c.needRecount
      ? `<span class="status-pill" style="color:var(--warn)">${SVG.warn} Perlu Hitung Ulang</span>`
      : `<span class="status-pill" style="color:var(--blue)">Tercatat</span>`;
  }
  const meta = VARIANCE_META[c.status];
  const plainDiff = c.variancePercent === null ? '' : (c.selisih === 0 ? '' : (c.selisih > 0 ? 'Lebih ' : 'Kurang ') + fmtNumId(Math.abs(c.selisih)));
  const pctTx = c.variancePercent === null ? '' : (plainDiff ? ` (${plainDiff}${c.variancePercent !== -100 ? ', ' + c.variancePercent.toFixed(1) + '%' : ''})` : '');
  return `<span class="status-pill" style="color:${meta.color}">${meta.label}${pctTx}</span>`;
}
function statusColor(c) { return isSessionBlind() ? (c.needRecount ? 'var(--warn)' : 'var(--blue)') : VARIANCE_META[c.status].color; }

function quickHintHtml(i) {
  const r = appState.rows[i];
  if (!r) return '';
  const hasVal = hasStokValue(r.stokFisik);
  const tagCf = r.tagNo ? findTagConflict(r.tagNo, i) : null;
  const tagErr = tagCf
    ? `<span style="color:var(--err);font-weight:800">${SVG.error} No Tag ${escapeHtml(formatTagConflictLabel(tagCf))} sudah dipakai di ${escapeHtml(tagCf.code)}${tagCf.lokasi ? ' (' + escapeHtml(tagCf.lokasi) + ')' : ''}! Cek potensi hitung dobel</span>`
    : '';
  if (!hasVal) return tagErr;
  const c = classifyRow(r);
  const dh = decimalHint(r);
  const blind = isSessionBlind();
  const reqTagWarn = (isSessionRequireTag() && Number(r.stokFisik) > 0 && !parseTagTokens(r.tagNo).length)
    ? `<span style="color:var(--err);font-weight:700">${SVG.warn} No Tag STO wajib diisi sebelum Selesai STO</span>`
    : '';
  const bigQty = Number(r.stokFisik) >= 1000000
    ? `<span style="color:var(--err);font-weight:700">${SVG.warn} Qty ${fmtNumId(r.stokFisik)} sangat besar — pastikan bukan kesalahan scan barcode</span>`
    : '';
  const rc = c.needRecount ? (blind ? `${SVG.warn} Hitung ulang` : `${SVG.warn} Hitung ulang — ${describeVariance(c)}`) : '';
  const vrf = (c.needRecount && r.recounted) ? `<span style="color:var(--green);font-weight:700">✓ Sudah dikonfirmasi hitung ulang</span>` : '';
  const rsn = r.reasonCode ? `<span style="color:var(--tx2)">Alasan: <b>${escapeHtml(r.reasonCode)}</b></span>` : '';
  return [tagErr, reqTagWarn, bigQty, rc, vrf, rsn, dh].filter(Boolean).join('<br>');
}

function renderQuickRow(i) {
  const r = appState.rows[i];
  const unit = r['Unit'] ? escapeHtml(r['Unit']) : '';
  const itemLabel = escapeHtml((r['Material Code'] || r['Material Name'] || 'item'));
  const reqTag = isSessionRequireTag();
  const isBatchless = isCodeBatchless(r['Material Code']);
  const batchQuickHtml = isBatchless ? `
      <div class="smp-qtagrow">
        <input type="text" id="smp-qbatch-${i}" aria-label="Batch fisik untuk ${itemLabel}" placeholder="Isi Batch fisik (mis. B-01)..." value="${escapeHtml(r['Batch'] || '')}"
          autocapitalize="characters" autocomplete="off" data-input="item-field" data-change="item-field-commit" data-idx="${i}" data-field="Batch" data-enter-focus="${reqTag ? `smp-qtag-${i}` : `smp-qin-${i}`}">
        <button type="button" class="btn btn-secondary btn-sm" style="width:auto;min-height:44px;flex-shrink:0;white-space:nowrap" data-act="add-new-batch" data-idx="${i}" title="Tambah batch fisik lain untuk barang ini">+ Batch Lain</button>
      </div>` : '';
  return `
      ${batchQuickHtml}
      <div class="smp-qtagrow">
        <input type="text" id="smp-qtag-${i}" aria-label="No Tag STO untuk ${itemLabel}" placeholder="No Tag STO${reqTag ? ' *' : ''} (mis. TAG-001)" value="${escapeHtml(r.tagNo || '')}"
          autocapitalize="characters" autocomplete="off" data-input="tag-no" data-change="tag-no" data-idx="${i}" data-enter-focus="smp-qin-${i}">
      </div>
      <div class="smp-qrow">
        <input type="number" inputmode="decimal" enterkeyhint="next" step="any" min="0" id="smp-qin-${i}" data-qin="1"
          aria-label="Stok fisik ${itemLabel}${unit ? ' (' + unit + ')' : ''}"
          placeholder="${unit ? 'Stok fisik (' + unit + ')' : 'Stok fisik'}" value="${hasStokValue(r.stokFisik) ? r.stokFisik : ''}"
          data-input="stok-fisik" data-idx="${i}" data-enter-act="next-quick-input">
        <button type="button" class="calc-btn" data-act="open-calc" data-idx="${i}" title="Kalkulator (hitung per kemasan)" aria-label="Buka kalkulator ${itemLabel}">${SVG_CALC}</button>
      </div>
      <div class="smp-qhint" id="smp-qhint-${i}">${quickHintHtml(i)}</div>`;
}

function setStokInputs(idx, val) {
  ['smp-input-', 'smp-qin-'].forEach(prefix => {
    const el = document.getElementById(prefix + idx);
    if (el) el.value = val;
  });
}

function focusNextQuickInput(fromIdx) {
  const inputs = [...document.querySelectorAll('#sampling-list input[data-qin]')];
  const cur = document.getElementById(`smp-qin-${fromIdx}`);
  const pos = inputs.indexOf(cur);
  const go = (el) => { el.focus(); try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { reportLocalError('scroll_quick_input', e); } };
  for (let k = pos + 1; k < inputs.length; k++) if (inputs[k].value === '') { go(inputs[k]); return; }
  const rows = appState.rows || [];
  const f = getSamplingFilters();
  const { gm, batchlessCodes } = ensureGroupCaches(rows);
  const isRowPending = (r) => !hasStokValue(r.stokFisik) && !isBatchlessMasterPlaceholder(r, gm.get(gkey(r, batchlessCodes)));
  let allGroups = buildSamplingGroups(rows, f).groups;
  if (smpStatusFilter === 'pending') allGroups = allGroups.filter(g => g.some(({ r }) => isRowPending(r)));
  else if (smpStatusFilter === 'recount') allGroups = allGroups.filter(g => g.some(({ r }) => hasStokValue(r.stokFisik) && classifyRow(r).needRecount));
  else if (smpStatusFilter === 'tagged') allGroups = allGroups.filter(g => g.some(({ r }) => parseTagTokens(r.tagNo).length > 0));
  if (allGroups.length > smpRenderLimit) {
    let targetIdx = -1, targetGroupPos = -1;
    for (let gi = smpRenderLimit; gi < allGroups.length; gi++) {
      const grp = allGroups[gi];
      const emptyEntry = grp.find(({ r }) => isRowPending(r));
      if (emptyEntry && grp.length === 1 && !expandedGroups.has(materialGroupKey(grp[0].r, grp[0].i))) {
        targetIdx = emptyEntry.i;
        targetGroupPos = gi;
        break;
      }
    }
    if (targetIdx >= 0) {
      smpRenderLimit = Math.max(smpRenderLimit, targetGroupPos + 20);
      renderSamplingList();
      const nextEl = document.getElementById(`smp-qin-${targetIdx}`);
      if (nextEl) { go(nextEl); return; }
    }
  }
  for (let k = 0; k < pos; k++) if (inputs[k].value === '') {
    go(inputs[k]); showToast('Lanjut ke item yang belum terisi di atas', 'info'); return;
  }
  if (cur) cur.blur();
  showToast('Semua item di daftar ini sudah terisi', 'success');
}

function scopedCounts(rows, f, prebuilt) {
  f = f || getSamplingFilters();
  const data = prebuilt || buildSamplingGroups(rows, f);
  const { gm, batchlessCodes } = ensureGroupCaches(rows || appState.rows || []);
  const isRowPending = (r) => !hasStokValue(r.stokFisik) && !isBatchlessMasterPlaceholder(r, gm.get(gkey(r, batchlessCodes)));
  const grpList = data.baseGroups || data.groups || [];
  const idxList = data.indexed || [];
  let total = grpList.length, pending = 0, recount = 0, tagged = 0, rowTotal = 0, rowFilled = 0;
  idxList.forEach(({ r }) => {
    const g = gm.get(gkey(r, batchlessCodes));
    if (isBatchlessMasterPlaceholder(r, g)) return;
    rowTotal++;
    if (hasStokValue(r.stokFisik)) rowFilled++;
  });
  grpList.forEach(g => {
    if (g.some(({ r }) => isRowPending(r))) pending++;
    if (g.some(({ r }) => hasStokValue(r.stokFisik) && classifyRow(r).needRecount)) recount++;
    if (g.some(({ r }) => parseTagTokens(r.tagNo).length > 0)) tagged++;
  });
  return { lok: f.lokasi, search: f.search, total, pending, recount, tagged, rowTotal, rowFilled };
}
function refreshScopedUi(rows, f, prebuilt) {
  const sc = scopedCounts(rows, f, prebuilt);
  const chipsEl = document.getElementById('smp-status-chips');
  if (chipsEl) chipsEl.style.display = walkMode ? 'none' : '';
  if (!walkMode) renderStatusChips(sc.total, sc.pending, sc.recount, sc.tagged);
  const infoEl = document.getElementById('smp-filter-info');
  if (infoEl) {
    const shown = sc.search ? `${sc.total} item (${sc.rowTotal} baris) cocok` : '';
    infoEl.dataset.shown = shown;
    infoEl.style.display = walkMode ? 'none' : '';
    infoEl.textContent = sc.lok ? `📍 ${rakLabel(sc.lok)}: ${sc.rowFilled}/${sc.rowTotal} baris terisi${sc.recount ? ' · ' + sc.recount + ' grup perlu hitung ulang' : ''}${shown ? ' · ' + shown : ''}` : shown;
  }
}
function renderStatusChips(total, pending, recount, tagged) {
  const el = document.getElementById('smp-status-chips');
  if (!el) return;
  const chip = (key, label, n, warn) =>
    `<button type="button" class="smp-chip${smpStatusFilter === key ? ' on' : ''}${warn && n > 0 ? ' warn' : ''}" data-act="set-status-filter" data-key="${key}">${label} <b>${n}</b></button>`;
  el.innerHTML = chip('all', 'Semua', total) + chip('pending', 'Belum dihitung', pending) + chip('recount', 'Perlu hitung ulang', recount, true) + chip('tagged', 'Bertag', tagged || 0);
}

function setStatusFilter(key) {
  hapticTap(6);
  smpStatusFilter = (smpStatusFilter === key && key !== 'all') ? 'all' : key;
  smpRenderLimit = SMP_PAGE;
  renderSamplingList();
}

// ====== MODE JALAN ======
function $id(id) { return document.getElementById(id); }

let walkMode = lsGet('sto_walk_mode', '0') === '1';
let walkLok = lsGet('sto_walk_lok', '') || '';
let walkGuidedLok = lsGet('sto_walk_guided_lok', '') || '';
let walkSel = null;
let walkShowPending = false;
let walkRecent = [];
let _walkSug = [];
let _walkBatches = [];
let _walkPend = [];
let _walkAuditExpanded = new Set();
let _walkIdxCache = null, _walkIdxRef = null, _walkIdxLen = -1;

function walkReset() { walkSel = null; walkShowPending = false; walkRecent = []; _walkSug = []; _walkAuditExpanded.clear(); walkCalcNoteDraft = ''; }

function updateWalkToggleUi() {
  const b = $id('smp-walk-toggle');
  if (!b) return;
  b.classList.toggle('on', walkMode);
  b.setAttribute('aria-pressed', walkMode ? 'true' : 'false');
  b.style.display = appState.shared ? 'none' : '';
  const fr = $id('smp-filter-row');
  if (fr) fr.style.display = walkMode ? 'none' : 'flex';
  syncSamplingChrome();
}

function toggleWalkMode() {
  hapticTap(8);
  const wasWalk = walkMode;
  walkMode = !walkMode;
  lsSet('sto_walk_mode', walkMode ? '1' : '0');
  const sel = document.getElementById('smp-filter-lokasi');
  if (!wasWalk && walkMode) {
    if (sel && sel.value) {
      walkGuidedLok = sel.value;
      lsSet('sto_walk_guided_lok', walkGuidedLok);
      if (walkGuidedLok !== RAK_NONE) {
        walkLok = walkGuidedLok;
        lsSet('sto_walk_lok', walkLok);
      }
    }
  } else if (wasWalk && !walkMode && sel && walkGuidedLok) {
    const locs = computeRakList(appState.rows || []);
    if (locs.includes(walkGuidedLok)) sel.value = walkGuidedLok;
  }
  smpRenderLimit = SMP_PAGE;
  smpStatusFilter = 'all';
  walkSel = null;
  walkCalcNoteDraft = '';
  renderSamplingList();
  showToast(walkMode ? 'Mode Jalan aktif — pilih rak di atas untuk panduan keliling, lalu catat temuan' : 'Mode Jalan dimatikan', 'info');
}

function onLokasiChange() {
  smpRenderLimit = SMP_PAGE;
  _zoneDoneBanner = null;
  renderSamplingList();
}

function wkId(key) {
  const s = String(key || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'g_' + (s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28) || 'item') + '_' + (h >>> 0).toString(36);
}
function wkNorm(v) { return String(v === undefined || v === null ? '' : v).trim().toLowerCase(); }

function walkCodeIndex() {
  const rows = appState.rows || [];
  if (_walkIdxCache && _walkIdxRef === rows && _walkIdxLen === rows.length) return _walkIdxCache;
  const m = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const c = String((r && r['Material Code']) || '').trim();
    if (!c) continue;
    const k = c.toLowerCase();
    if (!m.has(k)) {
      m.set(k, {
        code: c,
        codeLow: k,
        name: r['Material Name'] || '',
        spek: r['Spesifikasi'] || '',
        unit: r['Unit'] || '',
        supplier: r['Supplier'] || '',
        hay: `${c} ${r['Material Name'] || ''} ${r['Spesifikasi'] || ''}`.toLowerCase()
      });
    }
  }
  _walkIdxCache = [...m.values()]; _walkIdxRef = rows; _walkIdxLen = rows.length;
  return _walkIdxCache;
}
function getWalkLokInfo(focusLok) {
  if (!focusLok) return new Map();
  const rows = appState.rows || [];
  const key = `${rows.length}\u0001${focusLok}`;
  if (_walkLokInfoCache && _walkLokInfoKey === key) return _walkLokInfoCache;
  const lokInfo = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || rakKey(r) !== focusLok) continue;
    const ck = wkNorm(r['Material Code']);
    if (!ck) continue;
    let cur = lokInfo.get(ck);
    if (!cur) { cur = { pending: false, counted: false }; lokInfo.set(ck, cur); }
    if (hasStokValue(r.stokFisik)) cur.counted = true;
    else cur.pending = true;
  }
  _walkLokInfoCache = lokInfo;
  _walkLokInfoKey = key;
  return lokInfo;
}

function renderWalkView(el) {
  if (el.dataset.walk !== '1') {
    el.dataset.walk = '1';
    el.innerHTML = '<div id="wk-entry"></div><div id="wk-log"></div>';
    renderWalkEntry();
  }
  renderWalkLog();
}

function renderWalkEntry() {
  const box = $id('wk-entry');
  if (!box) return;
  if (!walkSel) {
    box.innerHTML = `<div class="wk-card wk-search-card">
      <div class="wk-h">Cari Item yang Ditemukan</div>
      <div class="wk-search-wrap">
        <span class="wk-search-ic" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.8-4.8"/></svg></span>
        <input type="text" id="wk-q" aria-label="Cari item yang ditemukan" class="wk-in wk-search-in" placeholder="Ketik kode / nama / spesifikasi / No Tag..." autocomplete="off" data-input="walk-search">
        <button type="button" class="btn-scan wk-scan-btn" id="wk-scan-btn" data-act="scan-open" data-target="walk" aria-label="Scan barcode atau QR">
          <svg class="ic" viewBox="0 0 24 24"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M7 12h10"/></svg><span>Scan</span>
        </button>
      </div>
      <div id="wk-sug"></div>
    </div>`;
    return;
  }
  const rows = appState.rows || [];
  const bm = new Map();
  rows.forEach(r => {
    if (wkNorm(r['Material Code']) !== wkNorm(walkSel.code)) return;
    const k = wkNorm(r['Batch']);
    let b = bm.get(k);
    if (!b) { b = { label: String(r['Batch'] || '').trim(), sistem: 0 }; bm.set(k, b); }
    b.sistem += Number(r.stokSistem) || 0;
  });
  _walkBatches = [...bm.values()].sort((a, b) => String(a.label ?? '').localeCompare(String(b.label ?? ''), undefined, { numeric: true, sensitivity: 'base' }));
  const blind = isSessionBlind();
  const batchlessItem = isCodeBatchless(walkSel.code);
  const chips = _walkBatches.map((b, n) =>
    `<button type="button" class="wk-chip" data-act="walk-set-batch" data-idx="${n}">${b.label ? escapeHtml(b.label) : (batchlessItem ? 'Master tanpa batch' : 'Tanpa batch')}${blind ? '' : ' · ' + fmtNumId(b.sistem)}</button>`).join('');
  const locs = computeRakList(rows).filter(l => l !== RAK_NONE);
  const unitTxt = walkSel.unit ? escapeHtml(walkSel.unit) : '';
  const reqTag = isSessionRequireTag();
  box.innerHTML = `<div class="wk-card wk-entry-card">
    <div class="wk-sel">
      <div class="wk-sel-main">
        <div class="wk-sel-code-row">
          <span class="wk-sel-code">${escapeHtml(walkSel.code)}</span>
          ${batchlessItem ? '<span class="wk-batch-pill">Tanpa batch master</span>' : ''}
        </div>
        <div class="wk-sel-name">${escapeHtml(walkSel.name || '-')}</div>
        ${walkSel.spek ? `<div class="wk-sel-spek">${escapeHtml(walkSel.spek)}</div>` : ''}
      </div>
      <button type="button" class="wk-ch" data-act="walk-clear">Ganti</button>
    </div>

    <div class="wk-form">
      <div class="wk-field">
        <div class="wk-lbl-row">
          <label class="wk-lbl" for="wk-batch">${batchlessItem ? 'Batch Fisik' : 'Batch'}</label>
          <span class="wk-lbl-sub">${batchlessItem ? 'Opsional · digabung ke total barang' : 'Opsional'}</span>
        </div>
        ${chips ? `<div class="wk-chips">${chips}</div>` : ''}
        <input type="text" id="wk-batch" class="wk-in" placeholder="${batchlessItem ? 'Ketik Batch fisik (mis. 2604)...' : 'Pilih di atas atau ketik batch...'}" autocomplete="off" autocapitalize="characters" data-input="walk-batch-hint" data-enter-focus="wk-lok">
        <div class="wk-hint" id="wk-bhint"></div>
      </div>

      <div class="wk-grid-2">
        <div class="wk-field">
          <label class="wk-lbl" for="wk-lok">Lokasi / Rak <span class="wk-req">*</span></label>
          <input type="text" id="wk-lok" class="wk-in" list="wk-lok-list" value="${escapeHtml(walkLok)}" placeholder="Mis. C8" autocomplete="off" autocapitalize="characters" data-input="walk-lok-tag-hint" data-enter-focus="wk-tag">
          <datalist id="wk-lok-list">${locs.map(l => `<option value="${escapeHtml(l)}"></option>`).join('')}</datalist>
        </div>
        <div class="wk-field">
          <label class="wk-lbl" for="wk-tag">No Tag STO${reqTag ? ' <span class="wk-req">*</span>' : ''}</label>
          <input type="text" id="wk-tag" class="wk-in wk-in-mono" placeholder="${reqTag ? 'Wajib (TAG-1)' : 'TAG-1'}" autocomplete="off" autocapitalize="characters" data-input="walk-tag-hint" data-enter-focus="wk-qty">
        </div>
      </div>
      <div id="wk-shhint"></div>
      <div class="wk-hint" id="wk-taghint"></div>

      <div class="wk-field">
        <div class="wk-lbl-row">
          <label class="wk-lbl" for="wk-qty">Qty Fisik <span class="wk-req">*</span></label>
          ${unitTxt ? `<span class="wk-unit-pill">${unitTxt}</span>` : ''}
        </div>
        <div class="wk-qrow">
          <input type="number" id="wk-qty" class="wk-in wk-in-qty" inputmode="decimal" step="any" min="0" placeholder="${unitTxt ? 'Jumlah (' + unitTxt + ')' : '0'}" data-input="walk-qty" data-enter-act="walk-save">
          <button type="button" class="calc-btn" data-act="open-walk-entry-calc" title="Kalkulator (hitung per kemasan)" aria-label="Buka kalkulator">${SVG_CALC}</button>
        </div>
        <div class="wk-hint" id="wk-qhint" style="color:var(--warn)"></div>
      </div>

      <div id="wk-status" class="wk-status-slot"></div>
      <button type="button" class="btn btn-primary wk-save-btn" data-act="walk-save">
        <svg class="ic" viewBox="0 0 24 24"><path d="M8 12.5l2.7 2.7L16.5 9"/></svg>Simpan &amp; Lanjut Item Berikutnya
      </button>
    </div>
  </div>`;
  if (_walkBatches.length === 1) walkSetBatch(0, true);
  walkBatchHint();
  walkTagHint();
}

function walkTagHint() {
  const h = $id('wk-taghint');
  if (!h || !walkSel) return;
  const tagRaw = ($id('wk-tag')?.value || '').trim();
  const batch = ($id('wk-batch')?.value || '').trim();
  const lok = ($id('wk-lok')?.value || '').trim();
  const msgs = [];
  if (tagRaw) {
    const cf = findTagConflict(tagRaw);
    if (cf) {
      msgs.push(`<span style="color:var(--err);font-weight:800">${SVG.error} No Tag ${escapeHtml(formatTagConflictLabel(cf))} sudah dipakai untuk ${escapeHtml(cf.code || '-')}${cf.lokasi ? ' (' + escapeHtml(cf.lokasi) + ')' : ''}${cf.op ? ' oleh ' + escapeHtml(cf.op) : ''} — berisiko hitung dobel!</span>`);
    } else if (parseTagTokens(tagRaw).length > 1) {
      msgs.push(`<span style="color:var(--warn);font-weight:700">⚠ Terdeteksi ${parseTagTokens(tagRaw).length} Tag sekaligus — disarankan simpan 1 Tag per input agar jumlah tiap Tag tercatat terpisah.</span>`);
    } else {
      msgs.push(`<span style="color:var(--green)">✓ No Tag unik, siap dicatat</span>`);
    }
  }
  if (lok) {
    if (appState.shared && SH) {
      const kLoc = shKeyOf(walkSel.code, batch, lok);
      let sumHere = 0;
      const tagsHere = [];
      SH.entries.forEach(e => {
        if (!e.del && shKeyOf(e.code, e.batch, e.lokasi) === kLoc) {
          sumHere += Number(e.qty) || 0;
          parseTagTokens(e.tagNo).forEach(t => { if (!tagsHere.includes(t)) tagsHere.push(t); });
        }
      });
      if (sumHere > 0 || tagsHere.length) {
        msgs.push(`<span style="color:var(--warn);font-weight:700">⚠ Lokasi ini sudah terhitung (${sumHere}${tagsHere.length ? ' · Tag: ' + escapeHtml(tagsHere.join(', ')) : ''}). Gunakan No Tag baru hanya jika tumpukan/palet berbeda.</span>`);
      }
    } else {
      const tgt = (appState.rows || []).find(r => shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']) === shKeyOf(walkSel.code, batch, lok));
      if (tgt && hasStokValue(tgt.stokFisik)) {
        msgs.push(`<span style="color:var(--warn);font-weight:700">⚠ Lokasi ini sudah terhitung (${tgt.stokFisik}${tgt.tagNo ? ' · Tag: ' + escapeHtml(tgt.tagNo) : ''}). Gunakan No Tag baru hanya jika tumpukan/palet berbeda.</span>`);
      }
    }
  }
  h.innerHTML = msgs.join('<br>');
}

function onWalkQtyInput() {
  walkCalcNoteDraft = '';
  walkQtyHint();
}

function walkQtyHint() {
  const h = $id('wk-qhint'), inp = $id('wk-qty');
  if (!h || !inp || !walkSel) return;
  const raw = String(inp.value ?? '').trim();
  if (!raw) { h.innerHTML = ''; return; }
  const v = Number(raw);
  const msgs = [];
  if (isFinite(v) && v >= 1000000) {
    msgs.push(`${SVG.warn} Qty ${fmtNumId(v)} sangat besar — pastikan bukan hasil scan barcode ke kolom Qty`);
  }
  if (isFinite(v) && v >= 0 && !Number.isInteger(v) && isDiscreteUnit(walkSel.unit)) {
    msgs.push(`${SVG.warn} Satuan ${escapeHtml(String(walkSel.unit).toUpperCase())} biasanya bilangan bulat — cek lagi angkanya`);
  }
  h.innerHTML = msgs.join('<br>');
}

function walkPickTagMatch(rowIdx) {
  jumpToTagRow(rowIdx);
}

let _walkSearchTimer = null;
function onWalkSearchInput() {
  clearTimeout(_walkSearchTimer);
  const q = ($id('wk-q')?.value || '').trim();
  if (!q) { walkSearch(); return; }
  _walkSearchTimer = setTimeout(() => { _walkSearchTimer = null; walkSearch(); }, 140);
}

function walkSearch() {
  const q = ($id('wk-q')?.value || '').trim().toLowerCase();
  const sug = $id('wk-sug');
  if (!sug) return;
  if (!q) { _walkSug = []; sug.innerHTML = ''; return; }
  const tagMatches = findRowsByTagQuery(appState.rows || [], q, false).slice(0, 6);
  const toks = q.split(/\s+/);
  const idxList = walkCodeIndex();
  const all = [];
  for (let i = 0; i < idxList.length; i++) {
    const it = idxList[i];
    let ok = true;
    for (let t = 0; t < toks.length; t++) {
      if (!it.hay.includes(toks[t])) { ok = false; break; }
    }
    if (ok) all.push(it);
  }
  const focusLok = walkGuidedLok || (walkLok ? rakKey({ Lokasi: walkLok }) : '');
  const lokInfo = getWalkLokInfo(focusLok);
  all.sort((a, b) => {
    const aLow = a.codeLow || a.code.toLowerCase();
    const bLow = b.codeLow || b.code.toLowerCase();
    const exactDiff = Number(bLow === q) - Number(aLow === q);
    if (exactDiff) return exactDiff;
    if (focusLok) {
      const ia = lokInfo.get(aLow);
      const ib = lokInfo.get(bLow);
      const ra = ia ? (ia.pending ? 2 : 1) : 0;
      const rb = ib ? (ib.pending ? 2 : 1) : 0;
      if (ra !== rb) return rb - ra;
    }
    return (aLow.startsWith(q) ? -1 : 0) - (bLow.startsWith(q) ? -1 : 0);
  });
  _walkSug = all.slice(0, 8);
  const tagSugHtml = tagMatches.map(m => {
    const r = m.r;
    const effQty = (m.subQty !== undefined && m.subQty !== null) ? m.subQty : r.stokFisik;
    const hasQty = (m.subQty !== undefined && m.subQty !== null) || hasStokValue(r.stokFisik);
    const qtyInfo = hasQty ? ` · Fisik ${fmtNumId(effQty)}${r['Unit'] ? ' ' + escapeHtml(r['Unit']) : ''}` : '';
    return `<button type="button" class="wk-sug" data-act="walk-pick-tag" data-idx="${m.idx}">
      <div class="wk-sug-top">
        <span class="wk-tag-badge">${escapeHtml(m.tags.join(', '))}</span>
        ${m.itemLabel ? `<span class="sto-child-part-badge">${escapeHtml(m.itemLabel)}</span>` : ''}
        <b class="wk-sug-code">${escapeHtml(r['Material Code'] || '-')}</b>
        <span class="wk-sug-tag">${escapeHtml(rakLabel(rakKey(r)))}</span>
      </div>
      <div class="wk-sug-name">${escapeHtml(r['Material Name'] || '')}${r['Batch'] ? ' · Batch ' + escapeHtml(r['Batch']) : ''}${qtyInfo}</div>
    </button>`;
  }).join('');
  if (!tagMatches.length && !_walkSug.length) {
    sug.innerHTML = `<div class="wk-hint" style="color:var(--warn)">Tidak ada di master atau No Tag STO. Kalau barangnya memang baru, pakai “Tambah Item Baru” di bawah.</div>`;
    return;
  }
  const focusLabel = focusLok ? rakLabel(focusLok) : '';
  const masterSugHtml = _walkSug.map((it, n) => {
    const li = focusLok ? lokInfo.get(it.codeLow || it.code.toLowerCase()) : null;
    const tagHtml = li ? `<span class="wk-sug-tag${!li.pending ? ' done' : ''}">di ${escapeHtml(focusLabel)}${li.pending ? ' (belum)' : ' ✓'}</span>` : '';
    return `<button type="button" class="wk-sug" data-act="walk-pick" data-idx="${n}">
      <div class="wk-sug-top"><b class="wk-sug-code">${escapeHtml(it.code)}</b>${tagHtml}</div>
      <div class="wk-sug-name">${escapeHtml(it.name)}</div>
      ${it.spek ? `<div class="wk-sug-spek">${escapeHtml(it.spek)}</div>` : ''}
    </button>`;
  }).join('');
  sug.innerHTML = tagSugHtml + masterSugHtml
    + (all.length > _walkSug.length ? `<div class="wk-hint" style="color:var(--tx3)">+${all.length - _walkSug.length} lagi — persempit pencarian</div>` : '');
  if (!tagMatches.length && _walkSug.length === 1 && _walkSug[0].code.toLowerCase() === q) walkPick(0);
}

function walkPick(n) {
  const it = _walkSug[n];
  if (!it) return;
  walkSel = it;
  walkCalcNoteDraft = '';
  renderWalkEntry();
  focusWalkNext();
}

function walkPickGroup(n) {
  const item = _walkPend[n];
  if (!item) return;
  const key = typeof item === 'string' ? item : item.key;
  const targetLok = typeof item === 'object' ? (item.lok || '') : '';
  const g = groupMap().get(key);
  if (!g) return;
  const r = (targetLok ? g.rows.find(x => rakKey(x) === targetLok && !hasStokValue(x.stokFisik)) : null) || g.rows[0];
  walkSel = { code: r['Material Code'], name: r['Material Name'] || '', spek: r['Spesifikasi'] || '', unit: r['Unit'] || '', supplier: r['Supplier'] || '' };
  walkCalcNoteDraft = '';
  if (targetLok && targetLok !== RAK_NONE) {
    walkLok = targetLok;
    lsSet('sto_walk_lok', targetLok);
  }
  renderWalkEntry();
  const b = $id('wk-batch');
  if (b) { b.value = String(r['Batch'] || '').trim(); walkBatchHint(); }
  const lEl = $id('wk-lok');
  if (lEl && targetLok && targetLok !== RAK_NONE) { lEl.value = targetLok; shEntryHint(); walkTagHint(); }
  focusWalkNext();
  try { $id('wk-entry')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { reportLocalError('walk_pick_scroll', e); }
}

function focusWalkNext() {
  const batch = $id('wk-batch'), lok = $id('wk-lok'), tag = $id('wk-tag'), qty = $id('wk-qty');
  const needBatchFocus = !!(walkSel && isCodeBatchless(walkSel.code) && batch && !batch.value.trim());
  setTimeout(() => {
    try {
      (needBatchFocus ? batch : ((lok && !lok.value.trim()) ? lok : (isSessionRequireTag() && tag ? tag : qty)))?.focus();
    } catch (e) { reportLocalError('walk_focus', e); }
  }, 50);
}

function walkClear() {
  walkSel = null;
  walkCalcNoteDraft = '';
  renderWalkEntry();
  setTimeout(() => { try { $id('wk-q')?.focus(); } catch (e) { reportLocalError('walk_clear_focus', e); } }, 50);
}

function walkSetBatch(n, _silent) {
  const b = _walkBatches[n];
  const inp = $id('wk-batch');
  if (!b || !inp) return;
  inp.value = b.label;
  walkBatchHint();
}

function walkBatchHint() {
  const inp = $id('wk-batch'), h = $id('wk-bhint');
  if (!inp || !h) return;
  const v = wkNorm(inp.value);
  const isBatchless = !!(walkSel && isCodeBatchless(walkSel.code));
  document.querySelectorAll('#wk-entry .wk-chip').forEach((c, n) => c.classList.toggle('on', _walkBatches[n] && wkNorm(_walkBatches[n].label) === v));
  if (!v) {
    h.innerHTML = isBatchless
      ? `<span style="color:var(--tx3)">Tanpa batch (master tidak memakai batch — isi batch fisik bila ada)</span>`
      : `<span style="color:var(--tx3)">Tanpa batch</span>`;
    shEntryHint(); walkTagHint(); return;
  }
  const known = _walkBatches.some(b => wkNorm(b.label) === v);
  h.innerHTML = known ? `<span style="color:var(--green)">✓ Batch ada di master</span>`
    : (isBatchless
      ? `<span style="color:var(--blue)">✓ Batch baru dicatat — digabung ke total kode barang ini</span>`
      : `<span style="color:var(--warn)">Batch belum ada di master — dicatat sebagai temuan baru</span>`);
  shEntryHint();
  walkTagHint();
}

function walkTouch(code, batch) {
  const k = walkGroupKey(code, batch);
  (appState.rows || []).forEach(r => { if (gkey(r) === k) r.walk = true; });
  walkRecent = [k, ...walkRecent.filter(x => x !== k)];
  return k;
}

async function walkSave() {
  if (!walkSel) { showError('wk-status', 'Pilih item dulu'); return; }
  const batch = ($id('wk-batch')?.value || '').trim();
  const lok = ($id('wk-lok')?.value || '').trim();
  const tagNo = formatTagTokens($id('wk-tag')?.value || '');
  const qtyRaw = $id('wk-qty')?.value;
  if (!lok) { showError('wk-status', 'Lokasi wajib diisi'); $id('wk-lok')?.focus(); return; }
  if (qtyRaw === '' || qtyRaw === undefined || isNaN(Number(qtyRaw)) || Number(qtyRaw) < 0) { showError('wk-status', 'Qty fisik wajib angka (boleh 0)'); $id('wk-qty')?.focus(); return; }
  const qty = Number(qtyRaw);
  if (isSessionRequireTag() && qty > 0 && !tagNo) {
    showError('wk-status', 'No Tag STO wajib diisi (mode Wajib Tag aktif)');
    $id('wk-tag')?.focus();
    return;
  }
  if (tagNo) {
    const tagCf = findTagConflict(tagNo);
    if (tagCf) {
      const errMsg = `No Tag ${formatTagConflictLabel(tagCf)} sudah dipakai di ${tagCf.code || '-'}${tagCf.lokasi ? ' (' + tagCf.lokasi + ')' : ''}${tagCf.op ? ' oleh ' + tagCf.op : ''}. Gunakan No Tag baru agar tidak dobel hitung.`;
      showError('wk-status', errMsg);
      showToast(errMsg, 'error');
      $id('wk-tag')?.focus();
      return;
    }
  }
  if (qty >= 1000000) {
    const okBig = await confirmDialog({
      title: 'Konfirmasi Qty Sangat Besar',
      html: `Anda menginput qty <b>${fmtNumId(qty)}</b> untuk <b>${escapeHtml(walkSel.code)}</b>.<br><br>Pastikan angka ini benar-benar jumlah fisik (bukan kode barcode yang masuk ke kolom Qty).`,
      okText: 'Ya, Angka Benar',
      cancelText: 'Periksa Lagi'
    });
    if (okBig !== 'ok') { $id('wk-qty')?.focus(); return; }
  }
  if (tagNo && parseTagTokens(tagNo).length > 1) {
    const tagList = parseTagTokens(tagNo);
    const okMulti = await confirmDialog({
      title: `${tagList.length} Nomor Tag sekaligus`,
      html: `Anda memasukkan <b>${tagList.length} Tag</b> dalam 1 kali simpan (<b>${escapeHtml(tagList.join(', '))}</b>) dengan total <b>${fmtNumId(qty)}</b>.<br><br>Jika disimpan bersamaan, aplikasi <b>tidak dapat memisahkan jumlah per Tag</b> di laporan nanti. Disarankan simpan <b>1 Tag = 1 kali input</b>.`,
      okText: 'Tetap Gabung & Simpan',
      cancelText: 'Ubah Jadi 1 Tag'
    });
    if (okMulti !== 'ok') { $id('wk-tag')?.focus(); return; }
  }
  if (appState.shared) { await shWalkSaveGuarded(batch, lok, qty, tagNo); return; }
  const rows = appState.rows;
  const kLoc = shKeyOf(walkSel.code, batch, lok);
  const matchingRows = rows.filter(r => shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']) === kLoc);
  const emptyTgt = matchingRows.find(r => !hasStokValue(r.stokFisik));
  const tgt = emptyTgt || matchingRows[0] || null;
  let msg, createdRow = null, touchedRow = null;
  if (emptyTgt) {
    emptyTgt.stokFisik = qty;
    if (tagNo) emptyTgt.tagNo = mergeTagTokens(emptyTgt.tagNo, tagNo);
    emptyTgt.calcNote = walkCalcNoteDraft || emptyTgt.calcNote || 'Mode Jalan';
    stampRowAudit(emptyTgt);
    touchedRow = emptyTgt;
    msg = matchingRows.length > 1 ? `Tersimpan di baris #${matchingRows.indexOf(emptyTgt) + 1}` : 'Tersimpan';
  } else if (tgt && hasStokValue(tgt.stokFisik)) {
    const existingQtySum = matchingRows.reduce((s, r) => s + (hasStokValue(r.stokFisik) ? (Number(r.stokFisik) || 0) : 0), 0);
    const existingTags = mergeTagTokens('', matchingRows.map(r => r.tagNo).filter(Boolean).join(', '));
    const existingTagTxt = existingTags ? `<br>Tag sebelumnya: <b>${escapeHtml(existingTags)}</b>` : '';
    const okAdd = await confirmDialog({
      title: 'Item & lokasi ini sudah dihitung',
      html: `<b>${escapeHtml(walkSel.code)}</b> di lokasi <b>${escapeHtml(lok)}</b> sudah memiliki <b>${matchingRows.length} baris</b> (total <b>${fmtNumId(existingQtySum)}</b>).${existingTagTxt}<br><br>${tagNo ? `Anda menempel tag baru <b>${escapeHtml(tagNo)}</b>.` : 'Anda belum mengisi No Tag baru — pastikan bukan hitung dobel!'} Catat <b>${fmtNumId(qty)}</b> sebagai baris item terpisah agar rincian QTY per item tetap terlihat?`,
      okText: 'Ya, Catat Baris Terpisah',
      cancelText: 'Periksa Lagi'
    });
    if (okAdd !== 'ok') return;
    const anyRow = rows.find(r => wkNorm(r['Material Code']) === wkNorm(walkSel.code)) || tgt;
    createdRow = {
      'Material Code': anyRow ? (anyRow['Material Code'] || walkSel.code) : walkSel.code,
      'Material Name': walkSel.name,
      'Spesifikasi': walkSel.spek,
      'Unit': walkSel.unit,
      'Supplier': walkSel.supplier || '',
      'Batch': batch,
      'Lokasi': lok,
      'Tanggal Kedatangan': '',
      stokSistem: 0,
      stokFisik: qty,
      tagNo: tagNo,
      calcNote: walkCalcNoteDraft || `Mode Jalan: item terpisah #${matchingRows.length + 1} di lokasi ini`,
      rakAdded: true
    };
    stampRowAudit(createdRow);
    rows.push(createdRow);
    touchedRow = createdRow;
    msg = `Dicatat terpisah (baris #${matchingRows.length + 1}: ${fmtNumId(qty)})`;
  } else {
    const anyRow = rows.find(r => wkNorm(r['Material Code']) === wkNorm(walkSel.code));
    const skuBatchless = isCodeBatchless(walkSel.code, rows);
    createdRow = {
      'Material Code': anyRow ? (anyRow['Material Code'] || walkSel.code) : walkSel.code,
      'Material Name': walkSel.name,
      'Spesifikasi': walkSel.spek,
      'Unit': walkSel.unit,
      'Supplier': walkSel.supplier || '',
      'Batch': batch,
      'Lokasi': lok,
      'Tanggal Kedatangan': '',
      stokSistem: 0,
      stokFisik: qty,
      tagNo: tagNo,
      calcNote: walkCalcNoteDraft || (skuBatchless && batch ? 'Mode Jalan: rincian batch dicatat ke total barang' : 'Mode Jalan: ditemukan di lokasi/batch yang belum tercatat di master'),
      rakAdded: true
    };
    stampRowAudit(createdRow);
    rows.push(createdRow);
    touchedRow = createdRow;
    msg = (skuBatchless && batch) ? `Tersimpan (Batch ${batch})` : 'Tersimpan (lokasi/batch baru)';
  }
  const key = walkTouch(walkSel.code, batch);
  invalidateGroups();
  invalidateTagIndex();
  invalidateRowHay(touchedRow);
  _lastCountedLok = rakKey(touchedRow);
  walkLok = lok;
  lsSet('sto_walk_lok', lok);
  const g = groupMap().get(key);
  const code = walkSel.code;
  walkSel = null;
  walkCalcNoteDraft = '';
  renderZoneStrip(appState.rows || []);
  updateSamplingStatsUi(appState.rows || []);
  refreshTagLookupUi(appState.rows || []);
  renderWalkEntry();
  renderWalkLog();
  scheduleAutosave();
  scheduleIraRefresh();
  hapticTap(10);
  const walkVar = g ? classifyVariance(g.fisik, g.sistem) : null;
  const walkNeedWarn = !isSessionBlind() && walkVar && walkVar.needRecount && walkVar.selisih > 0;
  playTxSound(walkNeedWarn ? 'warn' : 'count', 'walk-add');
  if (typeof dismissToastByKey === 'function') dismissToastByKey('scan');
  showToast(`${code}${batch ? ' · ' + batch : ''}${tagNo ? ' · Tag ' + tagNo : ''}: ${msg} · Total ${fmtNumId(g ? g.fisik : qty)}`, 'success', { key: 'tx', duration: 2000 });
  setTimeout(() => { try { $id('wk-q')?.focus(); } catch (e) { reportLocalError('walk_save_focus', e); } }, 50);
}

function countPendingWalkGroups() {
  const gm = groupMap();
  let n = 0;
  gm.forEach(gr => { if (!gr.counted) n++; });
  return n;
}

function isWalkGroupCountingInProgress(g, c, opts) {
  if (!g || !c) return false;
  if (!c.needRecount || c.selisih >= 0) return false;
  if (g.rows.some(r => !!(r && r.recounted))) return false;
  const hasUncountedMasterLoc = g.rows.some(r =>
    !hasStokValue(r.stokFisik) && !isBatchlessMasterPlaceholder(r, g) && (Number(r.stokSistem) || 0) > 0
  );
  if (hasUncountedMasterLoc) return true;
  const sharedStillActive = !!(appState.shared && typeof SH !== 'undefined' && SH && SH.status === 'shared'
    && (!Array.isArray(SH.parts) || !SH.parts.length || SH.parts.some(p => p && !p.done)));
  if (sharedStillActive) return true;
  const pendingCount = (opts && typeof opts.pendingGroupsCount === 'number')
    ? opts.pendingGroupsCount
    : countPendingWalkGroups();
  return pendingCount > 0;
}

function walkGroupSumHtml(g, opts) {
  if (!g || (!g.walk && !g.batchless)) return '';
  const unitRaw = String((g.rows[0] && g.rows[0]['Unit']) || '').trim();
  const unit = unitRaw ? ' ' + escapeHtml(unitRaw) : '';
  const blind = isSessionBlind();
  const c = classifyVariance(g.fisik, g.sistem);
  const anyRecounted = g.rows.some(r => !!(r && r.recounted));
  const inProgressShort = isWalkGroupCountingInProgress(g, c, opts);
  const batchTxt = g.batchless && g.countedBatchCount > 0 ? ` · ${g.countedBatchCount} batch` : '';
  const rows = appState.rows || [];
  const r0 = g.rows.find(x => !x.rakAdded && !x.isNewItem) || g.rows[0];
  const primaryRow = g.rows.find(r => hasStokValue(r.stokFisik)) || r0;
  const primaryIdx = (opts && opts.idxOf) ? opts.idxOf.get(primaryRow) : rows.indexOf(primaryRow);
  const hasPrimaryIdx = primaryIdx !== undefined && primaryIdx >= 0;

  let badgeHtml = '';
  let progHtml = '';
  let noteHtml = '';

  if (blind) {
    if (anyRecounted) {
      badgeHtml = `<span class="wk-status-badge is-ok">${SVG.check} Terverifikasi Hitung Ulang</span>`;
    } else if (inProgressShort || !c.needRecount) {
      badgeHtml = `<span class="wk-status-badge is-prog">Tercatat</span>`;
    } else {
      badgeHtml = `<span class="wk-status-badge is-warn">${SVG.warn} Perlu Cek Ulang</span>`;
    }
  } else if (anyRecounted) {
    badgeHtml = `<span class="wk-status-badge is-ok">${SVG.check} Terverifikasi Hitung Ulang</span>`;
    noteHtml = `<div class="wk-info-note is-ok">${SVG.check}<span>Sudah dikonfirmasi hitung ulang${c.selisih !== 0 ? ` (${c.selisih > 0 ? 'Lebih ' : 'Kurang '}${fmtNumId(Math.abs(c.selisih))}${unit})` : ''}.</span></div>`;
  } else if (c.status === 'match') {
    badgeHtml = `<span class="wk-status-badge is-ok">${SVG.check} Sesuai</span>`;
  } else if (c.status === 'minor') {
    const diffTx = `${c.selisih > 0 ? '+' : '-'}${fmtNumId(Math.abs(c.selisih))}${unit}`;
    badgeHtml = `<span class="wk-status-badge is-prog">Dalam Toleransi (${diffTx})</span>`;
  } else if (inProgressShort) {
    const sisa = Math.max(0, (Number(g.sistem) || 0) - (Number(g.fisik) || 0));
    const pctNum = (Number(g.sistem) || 0) > 0 ? Math.min(100, Math.max(0, (g.fisik / g.sistem) * 100)) : 0;
    const pctLabel = pctNum > 0 && pctNum < 1 ? pctNum.toFixed(1) : String(Math.round(pctNum));
    badgeHtml = `<span class="wk-status-badge is-prog">Hitung Berjalan · Sisa ${fmtNumId(sisa)}${unit}</span>`;
    progHtml = `<div class="wk-gsum-prog">
      <div class="wk-gsum-track" aria-hidden="true"><div class="wk-gsum-fill" style="width:${Math.max(pctNum > 0 ? 2 : 0, Math.min(100, pctNum)).toFixed(1)}%"></div></div>
      <span class="wk-gsum-pct tnum">${pctLabel}% dari sistem</span>
    </div>`;
    noteHtml = `<div class="wk-info-note">${SVG.info}<span>Masih dalam proses hitung — sisa <b>${fmtNumId(sisa)}${unit}</b> mungkin berada di rak/batch lain. Pengecekan hitung ulang dilakukan setelah semua rak selesai.</span></div>`;
  } else if (c.status === 'unrecorded') {
    badgeHtml = `<span class="wk-status-badge is-warn">${SVG.warn} Stok Tak Tercatat (+${fmtNumId(Math.abs(c.selisih))}${unit})</span>`;
    noteHtml = `<div class="wk-info-note is-warn">${SVG.warn}<span>Barang ditemukan fisik tetapi stok sistem 0 — pastikan kode/batch sudah benar.</span></div>`;
  } else if (c.selisih > 0) {
    badgeHtml = `<span class="wk-status-badge is-warn">${SVG.warn} Melebihi Sistem (+${fmtNumId(Math.abs(c.selisih))}${unit})</span>`;
    noteHtml = `<div class="wk-info-note is-warn">${SVG.warn}<span>Total fisik sudah melebihi stok sistem (+${fmtNumId(Math.abs(c.selisih))}${unit}) — cek kemungkinan salah input atau hitung dobel.</span></div>`;
  } else {
    const diffTx = `Kurang ${fmtNumId(Math.abs(c.selisih))}${unit}`;
    badgeHtml = `<span class="wk-status-badge is-err">${SVG.warn} Perlu Hitung Ulang (${diffTx})</span>`;
    noteHtml = `<div class="wk-info-note is-err">${SVG.warn}<span>Semua rak sudah dicatat — cek ulang ${g.batchless ? 'semua batch &amp; lokasi barang ini' : 'semua lokasi kode+batch ini'} sebelum Selesai STO.</span></div>`;
  }

  const canAudit = hasPrimaryIdx && (
    blind
      ? ((!inProgressShort && c.needRecount) || !!primaryRow.recounted || !!primaryRow.reasonCode)
      : (c.needRecount || c.status !== 'match' || !!primaryRow.recounted || !!primaryRow.reasonCode)
  );
  const auditAutoOpen = !inProgressShort || !!primaryRow.recounted || !!primaryRow.reasonCode;
  const auditIsOpen = auditAutoOpen || _walkAuditExpanded.has(g.key);
  let auditHtml = '';
  if (canAudit) {
    const reasonOptions = [''].concat(VARIANCE_REASONS).map(opt =>
      `<option value="${escapeHtml(opt)}" ${primaryRow.reasonCode === opt ? 'selected' : ''}>${opt ? escapeHtml(opt) : 'Pilih alasan selisih (opsional)...'}</option>`).join('');
    if (inProgressShort && !auditAutoOpen) {
      auditHtml = `<button type="button" class="wk-audit-toggle${auditIsOpen ? ' is-open' : ''}" data-act="walk-toggle-audit" data-gkey="${escapeHtml(g.key)}" aria-expanded="${auditIsOpen ? 'true' : 'false'}">
        <span>${auditIsOpen ? 'Sembunyikan verifikasi &amp; alasan' : 'Sudah cek semua rak? Catat alasan / verifikasi'}</span>
        <svg class="ic" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>
      </button>`;
    }
    if (auditIsOpen) {
      auditHtml += `<div class="wk-audit-bar">
        ${c.needRecount ? `<button type="button" class="btn btn-sm ${primaryRow.recounted ? 'btn-secondary' : 'btn-primary'} wk-recount-btn" data-act="toggle-row-recounted" data-idx="${primaryIdx}">${primaryRow.recounted ? '✓ Terverifikasi Hitung Ulang' : 'Konfirmasi Hitung Ulang'}</button>` : ''}
        <select class="field-input smp-reason-select wk-reason-select" aria-label="Alasan selisih" data-change="set-row-reason" data-idx="${primaryIdx}">${reasonOptions}</select>
      </div>`;
    }
  }

  const sisMeta = blind ? '' : `<span class="wk-gsum-sys tnum">Sistem ${fmtNumId(g.sistem)}${unit}</span>`;
  return `<div class="wk-gsum">
    <div class="wk-gsum-top">
      <div class="wk-gsum-nums">
        <div class="wk-gsum-fisik tnum">Total fisik <b>${fmtNumId(g.fisik)}${unit}</b>${batchTxt ? `<span class="wk-gsum-sub">${batchTxt}</span>` : ''}</div>
        ${sisMeta}
      </div>
      <div class="wk-gsum-badge-wrap">${badgeHtml}</div>
    </div>
    ${progHtml}
    ${noteHtml}
    ${auditHtml}
  </div>`;
}

function refreshWalkGroupFor(r) {
  const g = groupMap().get(gkey(r));
  if (!g) return;
  const el = $id('wk-gsum-' + wkId(g.key));
  if (el) el.innerHTML = walkGroupSumHtml(g);
}

function shRowIdxFromEl(el) {
  if (!el || !el.dataset || el.dataset.cd === undefined) return -1;
  const k = shKeyOf(el.dataset.cd, el.dataset.bt, el.dataset.lk);
  return (appState.rows || []).findIndex(r => shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']) === k);
}
function walkEditQty(i, v, el) {
  if (appState.shared) {
    if (el) { clearTimeout(el._wt); el._wt = setTimeout(() => walkEditQtyFire(el, false), 800); return; }
    if (i >= 0) shEditQty(i, v, null);
    return;
  }
  updateStokFisik(i, v);
}
function walkEditQtyFire(el, fromCommit) {
  if (!el) return;
  if (!appState.shared) {
    const j = Number(el.dataset && el.dataset.idx);
    const r = (!isNaN(j) && appState.rows) ? appState.rows[j] : null;
    if (fromCommit && String(el.value || '').trim() === '' && r && r.rakAdded) {
      walkClearRow(j);
    }
    return;
  }
  if (!SH) return;
  clearTimeout(el._wt);
  const v = el.value;
  if ((el._last === undefined ? el.defaultValue : el._last) === v) return;
  if (v === '' && !fromCommit && document.activeElement === el) return;
  el._last = v;
  const j = shRowIdxFromEl(el);
  if (j >= 0) shEditQty(j, v, el);
}

function walkEditTag(i, rawVal, el) {
  if (appState.shared && SH) {
    const j = (el && el.dataset && el.dataset.cd !== undefined) ? shRowIdxFromEl(el) : i;
    const r = appState.rows[j];
    if (!r) return;
    const myEntries = shMyEntriesAt(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
    const cur = myEntries[0] || null;
    if (!cur) {
      if (el) el.value = '';
      showToast('Anda belum mencatat hitungan di lokasi ini', 'info');
      return;
    }
    const formatted = formatTagTokens(rawVal);
    const totalMyQty = myEntries.reduce((s, e) => s + (Number(e.qty) || 0), 0);
    if (isSessionRequireTag() && totalMyQty > 0 && !formatted) {
      if (el) el.value = mergeTagTokens('', myEntries.map(e => e.tagNo).filter(Boolean).join(', '));
      showToast('No Tag STO wajib diisi saat mode Wajib Tag aktif', 'error');
      return;
    }
    if (formatted) {
      const cf = findTagConflict(formatted, j);
      if (cf && !myEntries.some(e => parseTagTokens(e.tagNo).some(t => normalizeTagKey(t) === normalizeTagKey(cf.tag)))) {
        if (el) el.value = mergeTagTokens('', myEntries.map(e => e.tagNo).filter(Boolean).join(', '));
        showToast(`No Tag ${formatTagConflictLabel(cf)} sudah dipakai untuk ${cf.code || '-'}${cf.lokasi ? ' (' + cf.lokasi + ')' : ''}${cf.op ? ' oleh ' + cf.op : ''}`, 'error');
        return;
      }
    }
    if (el) el.value = formatted;
    myEntries.forEach((entry, idxEntry) => {
      const updated = { ...entry, tagNo: idxEntry === 0 ? formatted : '', ts: new Date().toISOString() };
      SH.entries.set(updated.eid, updated);
      SH.queue.set(updated.eid, updated);
    });
    invalidateTagIndex();
    shPersistQueue(); shScheduleSnapSave(); shSchedulePush(); shRebuild(); shRenderBar();
    renderWalkLog();
    showToast(formatted ? `No Tag disimpan: ${formatted}` : 'No Tag dikosongkan', 'success', { key: 'tx', duration: 1800 });
    return;
  }
  const j = (el && el.dataset && el.dataset.idx !== undefined) ? Number(el.dataset.idx) : i;
  const r = appState.rows[j];
  if (!r) return;
  const formatted = formatTagTokens(rawVal);
  if (formatted) {
    const cf = findTagConflict(formatted, j);
    if (cf) {
      if (el) el.value = r.tagNo || '';
      showToast(`No Tag ${formatTagConflictLabel(cf)} sudah dipakai di ${cf.code || '-'}${cf.lokasi ? ' (' + cf.lokasi + ')' : ''}`, 'error', { key: 'tx-err' });
      return;
    }
    r.tagNo = formatted;
  } else {
    delete r.tagNo;
  }
  invalidateTagIndex();
  invalidateRowHay(r);
  if (el) el.value = r.tagNo || '';
  scheduleAutosave();
  showToast(r.tagNo ? `No Tag disimpan: ${r.tagNo}` : 'No Tag dikosongkan', 'success', { key: 'tx', duration: 1800 });
}

function walkClearRow(i, el) {
  if (appState.shared) { const j = el ? shRowIdxFromEl(el) : i; if (j >= 0) shClearRow(j); return; }
  const r = appState.rows[i];
  if (!r) return;
  const k = gkey(r);
  if (r.rakAdded) {
    appState.rows.splice(i, 1);
  } else {
    r.stokFisik = '';
    delete r.tagNo;
    delete r.countedBy;
    delete r.countedAt;
    delete r.recounted;
    delete r.recountedAt;
    delete r.recountedBy;
    delete r.reasonCode;
  }
  invalidateTagIndex();
  invalidateRowHay(r);
  const groupRows = (appState.rows || []).filter(x => gkey(x) === k);
  if (!groupRows.some(x => hasStokValue(x.stokFisik) || x.rakAdded)) {
    groupRows.forEach(x => { x.walk = false; });
    walkRecent = walkRecent.filter(x => x !== k);
  }
  _rowSoundAt.delete(r);
  invalidateGroups();
  scheduleAutosave();
  scheduleIraRefresh();
  renderZoneStrip(appState.rows || []);
  refreshTagLookupUi(appState.rows || []);
  renderWalkLog();
  playTxSound('info', 'clear-' + i);
}

function walkTogglePending() { walkShowPending = !walkShowPending; renderWalkLog(); }
function walkSetPendingTab(showPending) {
  const next = !!showPending;
  if (walkShowPending === next) return;
  walkShowPending = next;
  renderWalkLog();
}
function walkToggleAudit(gk) {
  if (!gk) return;
  if (_walkAuditExpanded.has(gk)) _walkAuditExpanded.delete(gk);
  else _walkAuditExpanded.add(gk);
  const g = groupMap().get(gk);
  const el = g ? $id('wk-gsum-' + wkId(g.key)) : null;
  if (g && el) el.innerHTML = walkGroupSumHtml(g);
  else renderWalkLog();
}

const _wkLogLastHtml = typeof WeakMap === 'function' ? new WeakMap() : { get: () => undefined, set: () => {} };
const _shBarLastHtml = typeof WeakMap === 'function' ? new WeakMap() : { get: () => undefined, set: () => {} };

function renderWalkLog() {
  const box = $id('wk-log');
  if (!box) return;
  const rows = appState.rows || [];
  const gm = groupMap();
  const groups = [...gm.values()];
  const activeLok = walkGuidedLok || '';
  const hasLok = (g, lok) => g.rows.some(r => rakKey(r) === lok && !isBatchlessMasterPlaceholder(r, g));
  const hasPendingInLok = (g, lok) => g.rows.some(r => rakKey(r) === lok && !hasStokValue(r.stokFisik) && !isBatchlessMasterPlaceholder(r, g));
  const counted = activeLok ? groups.filter(g => g.counted && (hasLok(g, activeLok) || (g.batchless && g.rows.some(r => rakKey(r) === activeLok)))) : groups.filter(g => g.counted);
  const pending = activeLok ? groups.filter(g => hasPendingInLok(g, activeLok)) : groups.filter(g => !g.counted);
  const totalPendingGroups = groups.reduce((acc, gr) => acc + (gr.counted ? 0 : 1), 0);
  const rec = new Map(walkRecent.map((k, n) => [k, n]));
  counted.sort((a, b) => (rec.has(a.key) ? rec.get(a.key) : 1e9) - (rec.has(b.key) ? rec.get(b.key) : 1e9));
  const idxOf = new Map(); rows.forEach((r, i) => idxOf.set(r, i));
  const blind = isSessionBlind();
  const pendLabel = activeLok ? `Belum di ${escapeHtml(rakLabel(activeLok))}` : 'Belum ditemukan';
  const doneLabel = activeLok ? `Dicatat di ${escapeHtml(rakLabel(activeLok))}` : 'Sudah dicatat';

  const curAcc = (typeof appState !== 'undefined' && appState && appState.currentAccount) ? appState.currentAccount : null;
  const wkWhBadge = (curAcc && typeof whOriginBadgeHtml === 'function')
    ? whOriginBadgeHtml(curAcc.name || curAcc.sheetName, curAcc.sheetName, { compact: true, prefix: 'Gudang: ' })
    : '';
  let html = `${wkWhBadge ? `<div class="wk-log-origin">${wkWhBadge}</div>` : ''}<div class="wk-stats" role="tablist" aria-label="Filter log hitung">
    <button type="button" class="${!walkShowPending ? 'on' : ''}" data-act="walk-set-pending" data-show="0" role="tab" aria-selected="${!walkShowPending ? 'true' : 'false'}">${doneLabel} <b id="wk-cnt-done">${counted.length}</b></button>
    <button type="button" class="${walkShowPending ? 'on' : ''}" data-act="walk-toggle-pending" role="tab" aria-selected="${walkShowPending ? 'true' : 'false'}">${pendLabel} <b id="wk-cnt-pend">${pending.length}</b></button>
  </div>`;

  if (walkShowPending) {
    _walkPend = pending.slice(0, 100).map(g => ({ key: g.key, lok: activeLok }));
    html += pending.length ? `<div class="wk-card"><div class="wk-h">${activeLok ? `Belum ditemukan di ${escapeHtml(rakLabel(activeLok))} (ketuk untuk mencatat)` : 'Belum ditemukan (ketuk untuk mencatat)'}</div>` +
      pending.slice(0, 100).map((g, n) => {
        const r = (activeLok ? g.rows.find(x => rakKey(x) === activeLok && !hasStokValue(x.stokFisik)) : null) || g.rows[0];
        const relevantRows = activeLok ? g.rows.filter(x => rakKey(x) === activeLok && !hasStokValue(x.stokFisik)) : g.rows;
        const locs = relevantRows.map(x => (x['Lokasi'] || '-') + (blind ? '' : ' (' + fmtNumId(Number(x.stokSistem) || 0) + ')')).join(', ');
        return `<button type="button" class="wk-sug" data-act="walk-pick-group" data-idx="${n}">
          <div class="wk-sug-top"><b class="wk-sug-code">${escapeHtml(r['Material Code'] || '-')}</b>${r['Batch'] ? `<span class="wk-batch-pill">${escapeHtml(r['Batch'])}</span>` : ''}</div>
          <div class="wk-sug-name">${escapeHtml(r['Material Name'] || '')}</div>
          <div class="wk-sug-spek">Lokasi: ${escapeHtml(locs)}</div>
        </button>`;
      }).join('') + (pending.length > 100 ? `<div class="wk-hint" style="color:var(--tx3)">+${pending.length - 100} lagi</div>` : '') + `</div>`
      : `<div class="wk-card" style="text-align:center;padding:16px">
          <div style="color:var(--green);font-weight:800;margin-bottom:8px">${SVG.check} ${activeLok ? `Semua item di ${escapeHtml(rakLabel(activeLok))} sudah dicatat` : 'Semua item sudah dicatat'}</div>
          ${activeLok ? `<button type="button" class="btn btn-primary btn-sm" style="width:auto" data-act="jump-next-rack">Lanjut ke Rak Berikutnya →</button>` : ''}
        </div>`;
  }

  if (!counted.length) {
    html += `<div class="wk-empty-log">${activeLok ? `Belum ada temuan di ${escapeHtml(rakLabel(activeLok))}. Ketuk “${pendLabel}” di atas atau cari item untuk mulai.` : 'Belum ada temuan. Mulai dari rak pertama.'}</div>`;
  } else {
    const pinSvg = '<svg class="ic wk-pin-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.7-6-10.5a6 6 0 1 1 12 0C18 15.3 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.2"/></svg>';
    html += counted.slice(0, 80).map(g => {
      const r0 = g.rows.find(x => !x.rakAdded && !x.isNewItem) || g.rows[0];
      const unitTxt = r0 && r0['Unit'] ? escapeHtml(r0['Unit']) : '';
      const cLoks = new Set(g.rows.filter(r => hasStokValue(r.stokFisik)).map(r => wkNorm(r['Lokasi'])));
      const binOrderMap = new Map();
      const binSeenMap = new Map();
      g.rows.forEach(x => {
        const bk = shKeyOf(x['Material Code'], x['Batch'] || '', x['Lokasi'] || '');
        binOrderMap.set(bk, (binOrderMap.get(bk) || 0) + 1);
      });
      const lines = g.rows.filter(r => {
        if (hasStokValue(r.stokFisik)) return true;
        if (isBatchlessMasterPlaceholder(r, g)) return false;
        return !blind && g.walk && (Number(r.stokSistem) || 0) !== 0 && !cLoks.has(wkNorm(r['Lokasi']));
      }).map(r => {
        const i = idxOf.get(r);
        const own = hasStokValue(r.stokFisik);
        const lk = escapeHtml(r['Lokasi'] || '(tanpa lokasi)');
        const bk = shKeyOf(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
        const binTot = binOrderMap.get(bk) || 1;
        const binPos = (binSeenMap.get(bk) || 0) + 1;
        binSeenMap.set(bk, binPos);
        const itemOrdBadge = binTot > 1 ? `<span class="sto-child-part-badge">Item #${binPos}/${binTot}</span>` : '';
        const batchBadge = (g.batchless && r['Batch']) ? `<span class="wk-line-batch">Batch ${escapeHtml(r['Batch'])}</span>` : '';
        const tag = (r.rakAdded && !(g.batchless && r['Batch']) && binTot === 1) ? '<span class="wk-line-new">Temuan baru</span>' : '';
        const meLow = String(shMe() || '').toLowerCase();
        const myShEntries = (appState.shared && SH) ? shMyEntriesAt(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '') : [];
        let shOthersSum = 0;
        const shOthersTags = [];
        if (appState.shared && SH) {
          const kLoc = shKeyOf(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
          SH.entries.forEach(e => {
            if (!e.del && String(e.op || '').toLowerCase() !== meLow && shKeyOf(e.code, e.batch, e.lokasi) === kLoc) {
              shOthersSum += Number(e.qty) || 0;
              parseTagTokens(e.tagNo).forEach(t => { if (!shOthersTags.includes(t)) shOthersTags.push(t); });
            }
          });
        }
        const shNoteRaw = (appState.shared && SH && r.calcNote) ? String(r.calcNote).replace(/^Sesi bersama:\s*/i, '').trim() : '';
        const shOpBadge = shNoteRaw ? `<span class="wk-line-op" title="Sesi bersama: ${escapeHtml(shNoteRaw)}">Tim: ${escapeHtml(shNoteRaw)}</span>` : '';
        const shRoleHint = (appState.shared && SH && r.calcNote && r.calcNote.includes('+')) ? `<div class="wk-line-note is-blue">Total gabungan tim di lokasi ini</div>` : '';
        const xBtn = (appState.shared && SH && !myShEntries.length) ? '' : null;
        if (!own) {
          return `<div class="wk-line is-uncounted">
            <div class="wk-line-meta">
              <div class="wk-line-loc">${pinSvg}<span class="wk-loc-chip">${lk}</span>${itemOrdBadge}${blind ? '' : `<span class="wk-line-sys">Sistem ${fmtNumId(Number(r.stokSistem) || 0)}</span>`}</div>
              <span class="wk-line-pending">Belum dihitung di rak ini</span>
            </div>
          </div>`;
        }
        const dh = decimalHint(r);
        const canEditMyTag = !appState.shared || myShEntries.length > 0;
        const myTagVal = appState.shared ? mergeTagTokens('', myShEntries.map(e => e.tagNo).filter(Boolean).join(', ')) : (r.tagNo || '');
        const tagCtrlHtml = canEditMyTag
          ? `<input type="text" class="wk-line-tag-in" value="${escapeHtml(myTagVal)}" placeholder="No Tag STO" autocapitalize="characters" data-change="walk-edit-tag" data-wk-tag="1" data-idx="${i}" data-cd="${escapeHtml(r['Material Code'] || '')}" data-bt="${escapeHtml(r['Batch'] || '')}" data-lk="${escapeHtml(r['Lokasi'] || '')}" aria-label="No Tag ${lk}" title="Ubah No Tag STO">`
          : `<div class="wk-line-tag-ro">${r.tagNo ? `<span class="wk-tag-badge">${escapeHtml(r.tagNo)}</span>` : '<span class="wk-line-notag">Tanpa tag</span>'}</div>`;
        const sisLineTxt = (blind || g.batchless) ? '' : `<span class="wk-line-sys">Sistem ${fmtNumId(Number(r.stokSistem) || 0)}</span>`;
        const rawRecs = (Array.isArray(r.operators) && r.operators.filter(o => o && !o.del).length > 1)
          ? r.operators.filter(o => o && !o.del).map((o, idxR) => ({ label: `#${idxR + 1} · ${o.op || '-'}${o.tagNo ? ' · Tag ' + o.tagNo : ''}`, qty: Number(o.qty) || 0 }))
          : ((Array.isArray(r.countRecords) && r.countRecords.length > 1)
            ? r.countRecords.map((cr, idxR) => ({ label: `#${idxR + 1}${cr.op ? ' · ' + cr.op : ''}${cr.tagNo ? ' · Tag ' + cr.tagNo : ''}`, qty: Number(cr.qty) || 0 }))
            : []);
        const subRecsHtml = rawRecs.length ? `<div class="wk-sub-recs">${rawRecs.map(sr => `<div class="wk-sub-rec"><span>${escapeHtml(sr.label)}</span><strong>${fmtNumId(sr.qty)}</strong></div>`).join('')}</div>` : '';
        const teamTagsHtml = shOthersTags.length ? `<div class="wk-line-team-tags"><span class="wk-tag-badge">Tim: ${escapeHtml(shOthersTags.join(', '))}</span></div>` : '';
        const extraHtml = [
          teamTagsHtml,
          subRecsHtml,
          shRoleHint,
          dh ? `<div class="wk-line-note is-warn">${dh}</div>` : ''
        ].filter(Boolean).join('');

        return `<div class="wk-line">
          <div class="wk-line-meta">
            <div class="wk-line-loc">${pinSvg}<span class="wk-loc-chip">${lk}</span>${batchBadge}${itemOrdBadge}${sisLineTxt}${tag}</div>
            ${shOpBadge}
          </div>
          <div class="wk-line-ctrls">
            <div class="wk-line-tag">${tagCtrlHtml}</div>
            <div class="wk-line-qty-wrap">
              <input type="number" class="wk-line-qty" inputmode="decimal" step="any" min="0" value="${r.stokFisik}" data-input="walk-edit-qty" data-change="walk-edit-qty-fire" data-wk-qty="1" data-idx="${i}" data-cd="${escapeHtml(r['Material Code'] || '')}" data-bt="${escapeHtml(r['Batch'] || '')}" data-lk="${escapeHtml(r['Lokasi'] || '')}" data-others="${appState.shared ? shOthersSum : ''}" aria-label="Qty ${lk}" title="${appState.shared ? 'Total gabungan di lokasi ini' : 'Qty fisik'}">
              ${unitTxt ? `<span class="wk-line-unit" aria-hidden="true">${unitTxt}</span>` : ''}
            </div>
            <button type="button" class="wk-calc" data-act="open-walk-log-calc" data-idx="${i}" title="Kalkulator (hitung per kemasan)" aria-label="Kalkulator ${lk}">${SVG_CALC}</button>
            ${xBtn === '' ? '' : `<button type="button" class="wk-x" data-act="walk-clear-row" data-idx="${i}" data-cd="${escapeHtml(r['Material Code'] || '')}" data-bt="${escapeHtml(r['Batch'] || '')}" data-lk="${escapeHtml(r['Lokasi'] || '')}" aria-label="${appState.shared ? 'Hapus hitungan saya' : (r.rakAdded ? 'Hapus' : 'Kosongkan')}" title="${appState.shared ? 'Hapus hitungan saya' : ''}">${SVG.close}</button>`}
          </div>
          ${extraHtml}
        </div>`;
      }).join('');
      const perRow = (!g.walk && !g.batchless) ? g.rows.filter(r => hasStokValue(r.stokFisik)).map(r => `<div style="margin-top:6px">${statusPillHtml(classifyVariance(Number(r.stokFisik), Number(r.stokSistem)))}</div>`).join('') : '';
      const headerBatchHtml = g.batchless
        ? (g.countedBatchCount > 0 ? `<span class="wk-batch-pill is-blue">${g.countedBatchCount} batch · gabung</span>` : '<span class="wk-batch-pill">Tanpa batch master</span>')
        : (r0['Batch'] ? `<span class="wk-batch-pill is-blue">Batch ${escapeHtml(r0['Batch'])}</span>` : '<span class="wk-batch-pill">Tanpa batch</span>');
      return `<div class="smp-group-card wk-log-card">
        <div class="wk-log-head">
          <div class="wk-log-code-row">
            <span class="wk-log-code">${escapeHtml(r0['Material Code'] || '-')}</span>
            ${headerBatchHtml}
          </div>
          <div class="wk-log-name">${escapeHtml(r0['Material Name'] || '')}</div>
          ${r0['Spesifikasi'] ? `<div class="wk-log-spek">${escapeHtml(r0['Spesifikasi'])}</div>` : ''}
        </div>
        <div class="wk-log-lines">${lines}</div>${perRow}
        <div id="wk-gsum-${wkId(g.key)}">${walkGroupSumHtml(g, { pendingGroupsCount: totalPendingGroups, idxOf })}</div>
      </div>`;
    }).join('');
    if (counted.length > 80) html += `<div class="wk-hint" style="text-align:center;color:var(--tx3)">Menampilkan 80 terbaru dari ${counted.length}</div>`;
  }
  if (_wkLogLastHtml.get(box) === html) return;
  _wkLogLastHtml.set(box, html);
  const canAnchor = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof window.scrollTo === 'function';
  const getScrollY = () => canAnchor ? (window.scrollY !== undefined ? window.scrollY : ((document.documentElement && document.documentElement.scrollTop) || 0)) : 0;
  const winY = getScrollY();
  let anchorId = '';
  let anchorTop = 0;
  if (canAnchor && winY > 0 && typeof box.querySelectorAll === 'function') {
    const sums = box.querySelectorAll('[id^="wk-gsum-"]');
    const vh = window.innerHeight || 900;
    for (let i = 0; i < sums.length; i++) {
      const card = sums[i].closest ? (sums[i].closest('.wk-log-card') || sums[i]) : sums[i];
      if (!card || typeof card.getBoundingClientRect !== 'function') continue;
      const r = card.getBoundingClientRect();
      if (r.height > 0 && r.bottom > 0 && r.top < vh) {
        anchorId = sums[i].id || '';
        anchorTop = r.top;
        break;
      }
    }
  }
  box.innerHTML = html;
  if (canAnchor && winY > 0) {
    if (anchorId) {
      const nextSum = document.getElementById(anchorId);
      const nextCard = nextSum && nextSum.closest ? (nextSum.closest('.wk-log-card') || nextSum) : nextSum;
      if (nextCard && typeof nextCard.getBoundingClientRect === 'function') {
        const r = nextCard.getBoundingClientRect();
        if (r.height > 0) {
          const delta = Math.round(r.top - anchorTop);
          if (delta !== 0) window.scrollTo(0, Math.max(0, winY + delta));
          else if (Math.abs(getScrollY() - winY) > 2) window.scrollTo(0, winY);
          return;
        }
      }
    }
    if (Math.abs(getScrollY() - winY) > 2) window.scrollTo(0, winY);
  }
}

function groupDomId(key) {
  const s = String(key || '').trim().toLowerCase();
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const safe = s.replace(/[^a-z0-9_-]/g, '_').slice(0, 32) || 'item';
  return `${safe}_${(h >>> 0).toString(36)}`;
}

function getEvalGroupForRows(rowsList) {
  if (!rowsList || !rowsList.length) return null;
  return groupMap().get(gkey(rowsList[0])) || null;
}

function groupLocBadgeHtml(rowsList, evalGroup) {
  const g = evalGroup || getEvalGroupForRows(rowsList);
  const anyEdited = rowsList.some(r => editedNoteHtml(r));
  if (anyEdited) return `<span class="smp-loc-meta edited">· Lokasi/Batch diubah</span>`;
  if (g && g.batchless && g.countedBatchCount > 0) {
    const activeRows = rowsList.filter(r => !isBatchlessMasterPlaceholder(r, g));
    const uniqLocs = [...new Set((activeRows.length ? activeRows : rowsList).map(r => String(r['Lokasi'] || '').trim()).filter(Boolean))];
    const locTx = uniqLocs.length > 1 ? ` · ${uniqLocs.length} lokasi` : (uniqLocs[0] ? ` · ${escapeHtml(uniqLocs[0])}` : '');
    return `<span class="smp-loc-meta">· ${g.countedBatchCount} batch${locTx}</span>`;
  }
  if (rowsList.length > 1) {
    const multiLoc = new Set(rowsList.map(r => r['Lokasi'])).size > 1;
    return `<span class="smp-loc-meta">· ${rowsList.length} ${multiLoc ? 'lokasi/batch' : 'batch'}</span>`;
  }
  return `<span class="smp-loc-meta">· ${escapeHtml(rowsList[0]['Lokasi'] || '-')}</span>`;
}

function computeGroupHeaderState(rowsList, isMulti, evalGroup) {
  const g = evalGroup || getEvalGroupForRows(rowsList);
  const activeRows = (g && g.batchless) ? rowsList.filter(r => !isBatchlessMasterPlaceholder(r, g)) : rowsList;
  const targetRows = activeRows.length ? activeRows : rowsList;
  let filled = 0;
  let anyRecount = false;
  let allRecountVerified = true;
  for (let i = 0; i < targetRows.length; i++) {
    const r = targetRows[i];
    if (hasStokValue(r.stokFisik)) {
      filled++;
      if (classifyRow(r).needRecount) {
        anyRecount = true;
        if (!r.recounted) allRecountVerified = false;
      }
    }
  }
  const isPartialGroupShort = !!(filled > 0 && filled < targetRows.length && g && (g.walk || g.batchless) && g.fisik < g.sistem);
  let statusClass = '', headBadge;
  if (isPartialGroupShort) {
    statusClass = 'st-part';
    headBadge = `<span class="smp-status-tx" style="color:var(--blue)">${filled}/${targetRows.length} terisi</span>`;
  } else if (anyRecount && !allRecountVerified) {
    statusClass = 'st-warn';
    headBadge = `<span class="smp-status-tx" style="color:var(--warn)">${SVG.warn} Cek Ulang</span>`;
  } else if (anyRecount && allRecountVerified) {
    statusClass = 'st-ok';
    headBadge = `<span class="smp-status-tx" style="color:var(--green)">${SVG.check} Cek Ulang OK</span>`;
  } else if (filled === 0) {
    statusClass = '';
    headBadge = `<span class="smp-status-tx" style="color:var(--tx3)">Belum Diisi</span>`;
  } else if (filled === targetRows.length) {
    statusClass = 'st-ok';
    if (g && g.batchless && g.hasBatchCounted) {
      const c = classifyVariance(g.fisik, g.sistem);
      if (!isSessionBlind() && c.status === 'minor') {
        headBadge = `<span class="smp-status-tx" style="color:var(--blue)">${SVG.check} Toleransi (${g.countedBatchCount} batch)</span>`;
      } else {
        headBadge = `<span class="smp-status-tx" style="color:var(--green)">${SVG.check} ${isSessionBlind() ? 'Tercatat' : 'Sesuai'} (${g.countedBatchCount} batch)</span>`;
      }
    } else {
      headBadge = isMulti
        ? `<span class="smp-status-tx" style="color:var(--green)">${SVG.check} ${filled}/${targetRows.length} Lengkap</span>`
        : `<span class="smp-status-tx" style="color:var(--green)">${SVG.check} Terisi</span>`;
    }
  } else {
    statusClass = 'st-part';
    headBadge = `<span class="smp-status-tx" style="color:var(--blue)">${filled}/${targetRows.length} terisi</span>`;
  }
  return { statusClass, headBadge };
}

function groupSubSummaryHtml(g, unitRaw) {
  if (!g || (!g.batchless && !g.walk) || g.rows.length <= 1) return '';
  const unit = unitRaw ? ' ' + escapeHtml(unitRaw) : '';
  const blind = isSessionBlind();
  const c = g.counted ? classifyVariance(g.fisik, g.sistem) : null;
  const fisTx = g.counted ? `${fmtNumId(g.fisik)}${unit}` : 'Belum dihitung';
  const sisTx = blind ? 'Tertutup' : `${fmtNumId(g.sistem)}${unit}`;
  const stHtml = g.counted ? statusPillHtml(c) : `<span class="status-pill" style="color:var(--tx3)">Belum Diisi</span>`;
  return `<div class="smp-group-sumbar">
    <div class="tnum"><b>Gabungan Barang:</b> Fisik <b>${fisTx}</b>${blind ? '' : ` · Sistem <b>${sisTx}</b>`}</div>
    <div>${stHtml}</div>
  </div>`;
}

function renderCollapsedGroupSummary(rowsList, g) {
  const blind = isSessionBlind();
  const unit = rowsList[0]['Unit'] ? ' ' + escapeHtml(rowsList[0]['Unit']) : '';
  const counted = g ? g.counted : rowsList.some(r => hasStokValue(r.stokFisik));
  const totalFisik = g ? g.fisik : rowsList.reduce((s, r) => s + (hasStokValue(r.stokFisik) ? (Number(r.stokFisik) || 0) : 0), 0);
  const totalSistem = g ? g.sistem : rowsList.reduce((s, r) => s + (Number(r.stokSistem) || 0), 0);
  const c = counted ? classifyVariance(totalFisik, totalSistem) : null;
  const activeCount = (g && g.batchless) ? rowsList.filter(r => !isBatchlessMasterPlaceholder(r, g)).length : rowsList.length;
  const leftTx = counted
    ? `Total Fisik <b>${fmtNumId(totalFisik)}${unit}</b>${blind ? '' : ` / Sistem ${fmtNumId(totalSistem)}${unit}`}${g && g.countedBatchCount ? ` · ${g.countedBatchCount} batch` : ` · ${activeCount} rincian`}`
    : `${blind ? '' : `Sistem ${fmtNumId(totalSistem)}${unit} · `}${activeCount} rincian · Ketuk untuk isi &amp; rincian batch`;
  const rightTx = c ? statusPillHtml(c) : `<span style="color:var(--blue);font-weight:700;font-size:12px">Buka rincian ›</span>`;
  return `<div class="smp-group-collapsed-bar" data-act="toggle-item-group" data-idx="${rowsList[0]._firstIdx}">
    <div class="tnum">${leftTx}</div>
    <div>${rightTx}</div>
  </div>`;
}

function renderGroupRow(group, num) {
  const code = group[0].r['Material Code'];
  const gKey = materialGroupKey(group[0].r, group[0].i);
  const domId = groupDomId(gKey);
  const isMulti = group.length > 1;
  const isOpen = expandedGroups.has(gKey);
  const rowsList = group.map(({ r }) => r);
  rowsList[0]._firstIdx = group[0].i;
  const evalGroup = getEvalGroupForRows(rowsList);
  const { statusClass, headBadge } = computeGroupHeaderState(rowsList, isMulti, evalGroup);
  const locBadge = groupLocBadgeHtml(rowsList, evalGroup);

  return `
    <div class="smp-group-card ${statusClass}" id="smp-groupcard-${domId}" data-num="${num}">
      <div class="smp-group-head" role="button" tabindex="0" aria-expanded="${isOpen ? 'true' : 'false'}" data-act="toggle-item-group" data-idx="${group[0].i}">
        <div class="smp-idx-badge">${num}</div>
        <div style="min-width:0;flex:1">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-weight:800;font-size:15px;color:var(--tx);font-family:var(--fm)">${escapeHtml(code || '-')}</span>
            <span id="smp-locbadge-${domId}">${locBadge}</span>
          </div>
          <div style="font-size:13.5px;font-weight:700;color:var(--tx);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(group[0].r['Material Name'] || '-')}</div>
          <div class="smp-meta-line">${escapeHtml(group[0].r['Spesifikasi'] || '-')}${!isMulti && group[0].r['Batch'] ? ' · Batch ' + escapeHtml(group[0].r['Batch']) : (evalGroup && evalGroup.batchless && !evalGroup.countedBatchCount ? ' · Master tanpa batch' : '')}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
          <span id="smp-ghead-${domId}">${headBadge}</span>
          <svg class="ic" style="width:18px;height:18px;transform:rotate(${isOpen ? '180' : '0'}deg);transition:transform .15s;flex-shrink:0;color:var(--tx3)" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>
        </div>
      </div>
      ${(!isMulti && !isOpen) ? renderQuickRow(group[0].i) : ''}
      ${(isMulti && !isOpen) ? `<div id="smp-gcollapse-${domId}">${renderCollapsedGroupSummary(rowsList, evalGroup)}</div>` : ''}
      ${isOpen ? `
      <div class="smp-group-sub">
        <div id="smp-gsubsum-${domId}">${groupSubSummaryHtml(evalGroup, group[0].r['Unit'])}</div>
        ${group.map(({ i }) => renderItemDetailPanel(i)).join('')}
        <div class="action-row" style="margin-top:10px">
          <button type="button" class="btn btn-secondary btn-sm" data-act="add-new-batch" data-idx="${group[0].i}" title="Untuk stok yg ditemukan tapi batch-nya belum ada di data upload">
            + Tambah Batch Baru
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-act="save-item-now" data-idx="${group[0].i}">
            <svg class="ic" viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>
            <span id="smp-savebtn-${group[0].i}">Simpan</span>
          </button>
        </div>
      </div>` : ''}
    </div>`;
}

function addNewBatchForGroup(anchorIdx) {
  const src = appState.rows[anchorIdx];
  if (!src) return;
  const gk = materialGroupKey(src, anchorIdx);
  const existingBlank = appState.rows.findIndex((r, idx) =>
    materialGroupKey(r, idx) === gk &&
    !!r.rakAdded &&
    String(r['Batch'] || '').trim() === '' &&
    !hasStokValue(r.stokFisik)
  );
  if (existingBlank >= 0) {
    expandedGroups.add(gk);
    renderSamplingList();
    showToast('Sudah ada baris batch baru yang belum diisi di grup ini', 'info');
    setTimeout(() => { (document.getElementById(`smp-batch-${existingBlank}`) || document.getElementById(`smp-input-${existingBlank}`))?.focus(); }, 60);
    return;
  }
  const prefillLok = String(src['Lokasi'] || '').trim();
  const newIdx = appState.rows.length;
  appState.rows.push({
    'Material Code': src['Material Code'],
    'Material Name': src['Material Name'],
    'Spesifikasi': src['Spesifikasi'],
    'Unit': src['Unit'],
    'Supplier': src['Supplier'] || '',
    'Batch': '',
    'Lokasi': prefillLok,
    'Tanggal Kedatangan': '',
    stokSistem: 0,
    stokFisik: '',
    rakAdded: true,
    calcNote: isCodeBatchless(src['Material Code'])
      ? 'Rincian batch fisik (digabung ke total stok master barang)'
      : 'Batch baru ditemukan saat STO (belum ada di data master)'
  });
  expandedGroups.add(gk);
  const filterEl = document.getElementById('smp-filter-lokasi');
  let filterReset = false;
  if (filterEl && filterEl.value && (!prefillLok || filterEl.value !== prefillLok)) {
    filterEl.value = '';
    filterReset = true;
  }
  invalidateGroups();
  invalidateTagIndex();
  renderSamplingList();
  scheduleAutosave();
  setTimeout(() => { (document.getElementById(`smp-batch-${newIdx}`) || document.getElementById(`smp-input-${newIdx}`))?.focus(); }, 60);
  showToast(filterReset ? 'Batch baru ditambahkan · Filter lokasi dibuka' : 'Batch baru ditambahkan — isi Batch, Lokasi & Qty', 'success', { key: 'tx', duration: 2200 });
}

function splitItemTagRow(anchorIdx) {
  const src = appState.rows && appState.rows[anchorIdx];
  if (!src) return;
  if (appState.shared && SH) {
    // Di sesi bersama, buka Mode Jalan dengan item, batch & lokasi terisi agar tag/palet baru tercatat sebagai shEidSplit terpisah
    if (!walkMode) toggleWalkMode();
    walkSel = {
      code: src['Material Code'] || '',
      name: src['Material Name'] || '',
      spek: src['Spesifikasi'] || '',
      unit: src['Unit'] || '',
      supplier: src['Supplier'] || ''
    };
    walkCalcNoteDraft = '';
    renderWalkEntry();
    const bEl = $id('wk-batch'); if (bEl) { bEl.value = String(src['Batch'] || '').trim(); walkBatchHint(); }
    const lEl = $id('wk-lok'); if (lEl) { lEl.value = String(src['Lokasi'] || '').trim(); shEntryHint(); }
    const tEl = $id('wk-tag'); if (tEl) { tEl.value = ''; walkTagHint(); }
    setTimeout(() => { try { ($id('wk-tag') || $id('wk-qty'))?.focus(); } catch (e) { reportLocalError('split_tag_focus', e); } }, 60);
    showToast('Isi No Tag STO baru & Qty untuk palet/item terpisah ini', 'info');
    return;
  }
  const gk = materialGroupKey(src, anchorIdx);
  const newIdx = appState.rows.length;
  appState.rows.push({
    'Material Code': src['Material Code'],
    'Material Name': src['Material Name'],
    'Spesifikasi': src['Spesifikasi'] || '',
    'Unit': src['Unit'] || '',
    'Supplier': src['Supplier'] || '',
    'Batch': src['Batch'] || '',
    'Lokasi': src['Lokasi'] || '',
    'Tanggal Kedatangan': src['Tanggal Kedatangan'] || '',
    stokSistem: 0,
    stokFisik: '',
    rakAdded: true,
    calcNote: 'Item/palet terpisah (dibedakan No Tag STO)'
  });
  expandedGroups.add(gk);
  invalidateGroups();
  invalidateTagIndex();
  renderSamplingList();
  scheduleAutosave();
  setTimeout(() => { (document.getElementById(`smp-tag-${newIdx}`) || document.getElementById(`smp-input-${newIdx}`))?.focus(); }, 60);
  showToast('Baris item/palet terpisah ditambahkan — isi No Tag STO dan Qty-nya', 'success');
}

function openNewItemModal() {
  ['code', 'name', 'spek', 'unit', 'lokasi', 'batch', 'tag', 'fisik'].forEach(f => {
    const el = document.getElementById('newitem-' + f);
    if (el) el.value = '';
  });
  document.getElementById('newitem-status').innerHTML = '';
  document.getElementById('modal-new-item').classList.add('open');
  resetModalScroll('modal-new-item');
  focusModalOnOpen('modal-new-item', '#newitem-code');
}

function closeNewItemModal() {
  document.getElementById('modal-new-item').classList.remove('open');
  restoreModalFocus('modal-new-item');
}

function saveNewItem() {
  const code = document.getElementById('newitem-code').value.trim();
  const name = document.getElementById('newitem-name').value.trim();
  const spek = document.getElementById('newitem-spek').value.trim();
  const unit = document.getElementById('newitem-unit').value.trim();
  const lokasi = document.getElementById('newitem-lokasi').value.trim();
  const batch = document.getElementById('newitem-batch').value.trim();
  const tagNo = formatTagTokens(document.getElementById('newitem-tag')?.value || '');
  const fisikRaw = document.getElementById('newitem-fisik').value;

  if (!code) { showError('newitem-status', 'Material Code wajib diisi'); return; }
  if (!name) { showError('newitem-status', 'Nama Material wajib diisi'); return; }
  if (fisikRaw === '' || isNaN(Number(fisikRaw)) || Number(fisikRaw) < 0) {
    showError('newitem-status', 'Stok fisik wajib diisi angka (boleh 0)');
    return;
  }
  const qtyNum = Number(fisikRaw);
  if (isSessionRequireTag() && qtyNum > 0 && !tagNo) {
    showError('newitem-status', 'No Tag STO wajib diisi (mode Wajib Tag aktif)');
    document.getElementById('newitem-tag')?.focus();
    return;
  }
  if (tagNo) {
    const tagCf = findTagConflict(tagNo);
    if (tagCf) {
      showError('newitem-status', `No Tag ${formatTagConflictLabel(tagCf)} sudah dipakai untuk ${tagCf.code || '-'}${tagCf.lokasi ? ' (' + tagCf.lokasi + ')' : ''}. Gunakan No Tag berbeda agar tidak dobel hitung.`);
      document.getElementById('newitem-tag')?.focus();
      return;
    }
  }

  const dup = appState.rows.some(r => String(r['Material Code'] || '').trim().toLowerCase() === code.toLowerCase());
  if (dup) {
    showError('newitem-status', 'Kode ini sudah ada di data. Batalkan, lalu buka grupnya dan pakai "+ Tambah Batch Baru".');
    return;
  }

  if (appState.shared && SH) {
    if (!lokasi) { showError('newitem-status', 'Lokasi wajib diisi di sesi bersama'); return; }
    const existingNewMine = typeof shMyEntriesAt === 'function' ? shMyEntriesAt(code, batch, lokasi) : [];
    if (existingNewMine.length) {
      shAddSplitMine({ code, name, spek, unit, supplier: '' }, batch, lokasi, qtyNum, 'Item baru', tagNo);
    } else {
      shSetMine({ code, name, spek, unit, supplier: '' }, batch, lokasi, qtyNum, 'add', 'Item baru', tagNo);
    }
    try { walkTouch(code, batch); } catch (e) { reportLocalError('new_item_walk_touch', e); }
    expandedGroups.add(code.toLowerCase());
    closeNewItemModal();
    renderZoneStrip(appState.rows || []);
    refreshTagLookupUi(appState.rows || []);
    renderWalkLog(); shUpdateStats(); scheduleIraRefresh();
    playTxSound('count', 'new-item');
    showToast('Item baru tercatat di sesi bersama', 'success', { key: 'tx', duration: 2200 });
    return;
  }
  const newItemRow = {
    'Material Code': code,
    'Material Name': name,
    'Spesifikasi': spek,
    'Unit': unit,
    'Supplier': '',
    'Batch': batch,
    'Lokasi': lokasi,
    'Tanggal Kedatangan': '',
    stokSistem: 0,
    stokFisik: qtyNum,
    tagNo: tagNo,
    calcNote: 'Item baru ditemukan saat STO (belum ada di data master sama sekali)',
    isNewItem: true
  };
  stampRowAudit(newItemRow);
  _lastCountedLok = rakKey(newItemRow);
  appState.rows.push(newItemRow);
  invalidateGroups();
  invalidateTagIndex();

  expandedGroups.add(code.toLowerCase());
  const filterEl = document.getElementById('smp-filter-lokasi');
  if (filterEl && filterEl.value) filterEl.value = '';
  closeNewItemModal();
  renderSamplingList();
  scheduleAutosave();
  playTxSound('count', 'new-item');
  showToast('Item baru ditambahkan ke sesi (otomatis tersimpan)', 'success', { key: 'tx', duration: 2200 });
}

function toggleItemGroup(anchorIdx) {
  const r = appState.rows[anchorIdx];
  if (!r) return;
  hapticTap(6);
  const gKey = materialGroupKey(r, anchorIdx);
  if (expandedGroups.has(gKey)) expandedGroups.delete(gKey); else expandedGroups.add(gKey);
  const domId = groupDomId(gKey);
  const cardEl = document.getElementById(`smp-groupcard-${domId}`);
  if (cardEl) {
    const f = getSamplingFilters();
    const entries = getGroupEntriesFor(appState.rows, gKey).filter(entry => rowMatchesSamplingFilter(entry.r, f));
    if (entries.length) {
      const wasFocused = !!(document.activeElement && cardEl.contains(document.activeElement));
      const num = Number(cardEl.dataset.num) || 1;
      cardEl.outerHTML = renderGroupRow(entries, num);
      if (wasFocused) document.getElementById(`smp-groupcard-${domId}`)?.querySelector('.smp-group-head')?.focus();
      return;
    }
  }
  renderSamplingList();
}

function renderItemDetailPanel(i) {
  const r = appState.rows[i];
  const g = groupMap().get(gkey(r));
  const isCoveredPlaceholder = isBatchlessMasterPlaceholder(r, g);
  const hasValue = r.stokFisik !== '' && r.stokFisik !== undefined && r.stokFisik !== null;
  let statusPill = '', recountBadge = '';
  let showAuditBox = false, needRec = false;
  if (hasValue) {
    const c = classifyRow(r);
    needRec = !!c.needRecount;
    showAuditBox = !!(c.needRecount || c.status !== 'match' || r.recounted || r.reasonCode);
    statusPill = statusPillHtml(c);
    if (c.needRecount) {
      recountBadge = r.recounted
        ? `<div class="recount-badge" style="background:var(--green-lt);color:var(--green)">${SVG.check} Sudah Hitung Ulang</div>`
        : `<div class="recount-badge">${SVG.warn} Wajib Hitung Ulang</div>`;
    }
  } else if (isCoveredPlaceholder) {
    statusPill = `<span class="status-pill" style="color:var(--blue)">Master Tanpa Batch · Digabung</span>`;
  } else {
    statusPill = `<span class="status-pill" style="color:var(--tx3)">Belum Diisi</span>`;
  }
  const reasonOpts = [''].concat(VARIANCE_REASONS).map(opt =>
    `<option value="${escapeHtml(opt)}" ${r.reasonCode === opt ? 'selected' : ''}>${opt ? escapeHtml(opt) : 'Pilih alasan selisih (opsional)...'}</option>`).join('');
  return `
    <div class="smp-detail-row" id="smp-card-${i}">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap">
        <span class="smp-loc-meta" id="smp-locpill-${i}" style="font-weight:800;color:var(--tx2)">Rak: ${escapeHtml(r['Lokasi'] || '-')}</span>
        <span id="smp-delta-${i}">${statusPill}</span>
      </div>

      <div class="smp-detail-grid">
        <div class="smp-info-chip editable">
          <div class="lbl">Lokasi</div>
          <input type="text" id="smp-lok-${i}" aria-label="Lokasi barang" value="${escapeHtml(r['Lokasi'] || '')}" placeholder="-" data-input="item-field" data-change="item-field-commit" data-idx="${i}" data-field="Lokasi">
        </div>
        <div class="smp-info-chip editable">
          <div class="lbl">Batch</div>
          <input type="text" id="smp-batch-${i}" aria-label="Batch barang" value="${escapeHtml(r['Batch'] || '')}" placeholder="-" data-input="item-field" data-change="item-field-commit" data-idx="${i}" data-field="Batch">
        </div>
        <div class="smp-info-chip"><div class="lbl">${(!isSessionBlind() && r.stokMaster !== undefined && Number(r.mutCount || 0) > 0) ? 'Proyeksi Sistem' : 'Qty Sistem'}</div><div class="val">${isSessionBlind() ? '••• (Hitung Tertutup / Blind Count)' : r.stokSistem + ' ' + escapeHtml(r['Unit'] || '')}</div></div>
      </div>

      ${(() => {
        if (!appState.auth || appState.auth.role !== 'admin') return '';
        const blind = isSessionBlind();
        const hasMut = Number(r.mutCount || 0) > 0 || Number(r.postCutOffCount || 0) > 0 || (r.stokMaster !== undefined && Number(r.stokMaster) !== Number(r.stokSistem));
        const scBtn = `<button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="open-stock-card" data-code="${escapeHtml(r['Material Code'] || '')}" data-batch="${escapeHtml(r['Batch'] || '')}" data-lokasi="${escapeHtml(r['Lokasi'] || '')}">Kartu Stok</button>`;
        if (blind) {
          return hasMut ? `<div class="smp-ledger-box"><span>${SVG.info} Ada mutasi aktif di periode ini</span>${scBtn}</div>` : '';
        }
        if (!hasMut) return '';
        const mutBadge = r.mutSummary ? escapeHtml(r.mutSummary) : '0';
        const postWarn = Number(r.postCutOffCount || 0) > 0 ? `<div class="smp-ledger-warn">${r.postCutOffCount} mutasi terjadi pasca cut-off STO</div>` : '';
        const matchMasterButMut = hasValue && r.stokMaster !== undefined && Number(r.stokFisik) === Number(r.stokMaster) && Number(r.mutNet || 0) !== 0;
        const quickReasonBtn = matchMasterButMut
          ? `<button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="apply-mutasi-reason" data-idx="${i}">Tandai: Belum Input Mutasi</button>`
          : '';
        return `<div class="smp-ledger-box">
          <div style="min-width:0;flex:1">
            <div class="tnum">Master ERP: <b>${fmtNumId(r.stokMaster !== undefined ? r.stokMaster : r.stokSistem)}</b> · Mutasi: <b>${mutBadge}</b> · Proyeksi: <b>${fmtNumId(r.stokSistem)}</b></div>
            ${postWarn}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">${quickReasonBtn}${scBtn}</div>
        </div>`;
      })()}

      <div id="smp-edited-${i}">${editedNoteHtml(r)}</div>
      ${(() => {
        const recs = (Array.isArray(r.operators) && r.operators.filter(o => o && !o.del).length > 1)
          ? r.operators.filter(o => o && !o.del).map((o, idxR) => ({ label: `#${idxR + 1} · ${o.op || '-'}${o.tagNo ? ' · Tag ' + o.tagNo : ''}`, qty: Number(o.qty) || 0 }))
          : ((Array.isArray(r.countRecords) && r.countRecords.length > 1)
            ? r.countRecords.map((cr, idxR) => ({ label: `#${idxR + 1}${cr.op ? ' · ' + cr.op : ''}${cr.tagNo ? ' · Tag ' + cr.tagNo : ''}`, qty: Number(cr.qty) || 0 }))
            : []);
        return recs.length
          ? `<div class="wk-sub-recs" style="margin-bottom:8px">${recs.map(sr => `<div class="wk-sub-rec"><span>${escapeHtml(sr.label)}</span><strong>${fmtNumId(sr.qty)} ${escapeHtml(r['Unit'] || '')}</strong></div>`).join('')}</div>`
          : '';
      })()}

      <label class="smp-fisik-label" for="smp-tag-${i}">No Tag STO ${isSessionRequireTag() ? '<span style="color:var(--err)">*</span>' : '<span style="color:var(--tx3);font-weight:500">(stiker tempel — cegah hitung dobel)</span>'}</label>
      <input type="text" id="smp-tag-${i}" class="field-input" value="${escapeHtml(r.tagNo || '')}" placeholder="Tempel stiker lalu ketik No Tag..." autocapitalize="characters" autocomplete="off"
        data-input="tag-no" data-change="tag-no" data-idx="${i}"
        style="margin-bottom:8px;background:var(--card);font-family:var(--fm);font-weight:700;text-transform:uppercase">

      <label class="smp-fisik-label" for="smp-input-${i}">Stok Fisik Aktual ${r['Unit'] ? `<span style="color:var(--blue);font-weight:800">(${escapeHtml(r['Unit'])})</span>` : ''}</label>
      <div style="display:flex;align-items:center;gap:8px">
        <input type="number" id="smp-input-${i}" class="field-input tnum" min="0" step="any" inputmode="decimal" placeholder="${r['Unit'] ? 'Jumlah ' + escapeHtml(r['Unit']) + '...' : 'Input hasil hitung...'}" value="${hasValue ? r.stokFisik : ''}"
          data-input="stok-fisik" data-idx="${i}"
          style="flex:1;min-width:0;font-weight:800;background:var(--card)">
        <button type="button" class="calc-btn" data-act="open-calc" data-idx="${i}" title="Buka kalkulator (termasuk hitung per kemasan)" aria-label="Buka kalkulator">${SVG_CALC}</button>
      </div>

      <div class="smp-qhint" id="smp-qhint-${i}" style="padding:6px 0 0;margin:0">${quickHintHtml(i)}</div>
      <div id="smp-audit-box-${i}" style="display:${showAuditBox ? 'flex' : 'none'};gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
        <button type="button" id="smp-recount-btn-${i}" class="btn btn-sm ${r.recounted ? 'btn-secondary' : 'btn-primary'}" style="width:auto;display:${needRec ? 'inline-flex' : 'none'}" data-act="toggle-row-recounted" data-idx="${i}">${r.recounted ? '✓ Terverifikasi Hitung Ulang' : 'Konfirmasi Hitung Ulang'}</button>
        <select id="smp-reason-${i}" class="field-input smp-reason-select" style="min-width:170px;background:var(--card)" aria-label="Alasan selisih" data-change="set-row-reason" data-idx="${i}">${reasonOpts}</select>
      </div>
      <div class="smp-quick-row">
        <button type="button" class="smp-quick-btn" data-act="split-item-row" data-idx="${i}" title="Tambah baris terpisah di lokasi & batch ini dengan No Tag STO baru">
          <svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>+ Tambah Tag / Palet Lain
        </button>
        <button type="button" class="smp-quick-btn" data-act="open-calc" data-idx="${i}" data-section="multiloc">
          <svg class="ic" viewBox="0 0 24 24"><path d="M12 21s-6-5.7-6-10.5a6 6 0 1 1 12 0C18 15.3 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.2"/></svg>Item ini ada di lokasi lain?
        </button>
      </div>

      <button type="button" data-act="toggle-detail" data-idx="${i}" style="background:none;border:none;color:var(--blue);font-size:12.5px;font-weight:700;padding:10px 0 2px;min-height:44px;display:inline-flex;align-items:center;gap:6px">
        Detail Lainnya (Tgl Datang / Supplier / Cara Hitung) ▾
      </button>
      <div id="smp-detail-${i}" style="display:none;margin-top:6px">
        ${(() => {
          const ageD = calcStockAgeDays(r['Tanggal Kedatangan']);
          const ageBadge = ageD !== null
            ? ` <span style="font-weight:700;color:${ageD >= 180 ? 'var(--warn)' : 'var(--tx3)'}">(${ageD} hari${ageD >= 180 ? ' · Stok Lama' : ''})</span>`
            : '';
          return `<div style="display:flex;gap:10px;font-size:12px;color:var(--tx3);flex-wrap:wrap">
            <div style="flex:1;min-width:130px">Tgl Datang: <b style="color:var(--tx2)">${formatDateOnly(r['Tanggal Kedatangan'])}</b>${ageBadge}</div>
            <div style="flex:1;min-width:130px">Supplier: <b style="color:var(--tx2)">${escapeHtml(r['Supplier'] || '-')}</b></div>
          </div>`;
        })()}
        <input type="text" id="smp-calcnote-${i}" aria-label="Catatan cara hitung" class="field-input" value="${escapeHtml(r.calcNote || '')}" placeholder="Cara hitung, mis: 2 kemasan x 250"
          data-input="item-field" data-idx="${i}" data-field="calcNote"
          style="margin-top:8px;background:var(--card)">
      </div>

      <span id="smp-recount-${i}" style="display:block;margin-top:6px">${recountBadge}</span>
    </div>`;
}

function refreshItemBadge(idx) {
  const r = appState.rows[idx];
  if (!r) return;
  const g = groupMap().get(gkey(r));
  if (walkMode) refreshWalkGroupFor(r);
  const gKey = materialGroupKey(r, idx);
  const groupEntries = getGroupEntriesFor(appState.rows, gKey);
  const refreshSingleRow = (rowIdx, rowObj) => {
    if (!rowObj) return;
    const hasValue = hasStokValue(rowObj.stokFisik);
    const isCoveredPlaceholder = isBatchlessMasterPlaceholder(rowObj, g);
    const deltaEl = document.getElementById(`smp-delta-${rowIdx}`);
    const recountEl = document.getElementById(`smp-recount-${rowIdx}`);
    const auditBoxEl = document.getElementById(`smp-audit-box-${rowIdx}`);
    const recBtnEl = document.getElementById(`smp-recount-btn-${rowIdx}`);
    if (!hasValue) {
      if (deltaEl) deltaEl.innerHTML = isCoveredPlaceholder
        ? `<span class="status-pill" style="color:var(--blue)">Master Tanpa Batch · Digabung</span>`
        : `<span class="status-pill" style="color:var(--tx3)">Belum Diisi</span>`;
      if (recountEl) recountEl.innerHTML = '';
      if (auditBoxEl) auditBoxEl.style.display = rowObj.reasonCode ? 'flex' : 'none';
      if (recBtnEl) recBtnEl.style.display = 'none';
    } else {
      const c = classifyRow(rowObj);
      if (deltaEl) deltaEl.innerHTML = statusPillHtml(c);
      if (recountEl) {
        recountEl.innerHTML = c.needRecount
          ? (rowObj.recounted ? `<div class="recount-badge" style="background:var(--green-lt);color:var(--green)">${SVG.check} Sudah Hitung Ulang</div>` : `<div class="recount-badge">${SVG.warn} Wajib Hitung Ulang</div>`)
          : '';
      }
      if (auditBoxEl) auditBoxEl.style.display = (c.needRecount || c.status !== 'match' || rowObj.recounted || rowObj.reasonCode) ? 'flex' : 'none';
      if (recBtnEl) {
        recBtnEl.style.display = c.needRecount ? 'inline-flex' : 'none';
        recBtnEl.className = `btn btn-sm ${rowObj.recounted ? 'btn-secondary' : 'btn-primary'}`;
        recBtnEl.textContent = rowObj.recounted ? '✓ Terverifikasi Hitung Ulang' : 'Konfirmasi Hitung Ulang';
      }
    }
    const hintEl = document.getElementById(`smp-qhint-${rowIdx}`);
    if (hintEl) hintEl.innerHTML = quickHintHtml(rowIdx);
  };
  if (g && (g.batchless || g.walk) && groupEntries.length > 1) {
    groupEntries.forEach(ent => refreshSingleRow(ent.i, ent.r));
  } else {
    refreshSingleRow(idx, r);
  }

  const f = getSamplingFilters();
  const siblings = [];
  for (let i = 0; i < groupEntries.length; i++) {
    if (rowMatchesSamplingFilter(groupEntries[i].r, f)) siblings.push(groupEntries[i].r);
  }
  if (siblings.length) {
    siblings[0]._firstIdx = groupEntries[0].i;
    const { statusClass, headBadge } = computeGroupHeaderState(siblings, siblings.length > 1, g);
    const domId = groupDomId(gKey);
    const gheadEl = document.getElementById(`smp-ghead-${domId}`);
    const gcardEl = document.getElementById(`smp-groupcard-${domId}`);
    const locBadgeEl = document.getElementById(`smp-locbadge-${domId}`);
    const subSumEl = document.getElementById(`smp-gsubsum-${domId}`);
    const collapseEl = document.getElementById(`smp-gcollapse-${domId}`);
    if (gheadEl) gheadEl.innerHTML = headBadge;
    if (gcardEl) {
      gcardEl.classList.remove('st-ok', 'st-warn', 'st-part');
      if (statusClass) gcardEl.classList.add(statusClass);
    }
    if (locBadgeEl) locBadgeEl.innerHTML = groupLocBadgeHtml(siblings, g);
    if (subSumEl) subSumEl.innerHTML = groupSubSummaryHtml(g, siblings[0]['Unit']);
    if (collapseEl) collapseEl.innerHTML = renderCollapsedGroupSummary(siblings, g);
  }

  updateSamplingStatsUi(appState.rows || []);
  scheduleIraRefresh();
}

const scheduleIraRefresh = debounce(() => {
  const rows = appState.rows || [];
  populateLokasiFilter(rows);
  populateKategoriFilter(rows);
  renderZoneStrip(rows);
  refreshTagLookupUi(rows);
  refreshScopedUi(rows);
  updateSamplingStatsUi(rows);
  syncSamplingChrome();
}, 250);

function toggleDetail(idx) {
  const el = document.getElementById(`smp-detail-${idx}`);
  if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

function syncTagInputs(idx, val) {
  ['smp-tag-', 'smp-qtag-'].forEach(prefix => {
    const el = document.getElementById(prefix + idx);
    if (el && document.activeElement !== el) el.value = val;
  });
}

function updateTagNo(idx, rawVal) {
  const r = appState.rows[idx];
  if (!r) return;
  const upper = String(rawVal || '').toUpperCase();
  if (upper.trim()) r.tagNo = upper;
  else delete r.tagNo;
  invalidateTagIndex();
  invalidateRowHay(r);
  syncTagInputs(idx, upper);
  const hintEl = document.getElementById(`smp-qhint-${idx}`);
  if (hintEl) hintEl.innerHTML = quickHintHtml(idx);
  scheduleAutosave();
}

function commitTagNo(idx, rawVal, el) {
  const r = appState.rows[idx];
  if (!r) return;
  const prevTag = r.tagNo || '';
  const formatted = formatTagTokens(rawVal);
  let hasConflict = false;
  if (formatted) {
    const cf = findTagConflict(formatted, idx);
    if (cf) {
      hasConflict = true;
      showToast(`No Tag ${formatTagConflictLabel(cf)} sudah dipakai di ${cf.code || '-'}${cf.lokasi ? ' (' + cf.lokasi + ')' : ''}! Gunakan No Tag unik agar tidak dobel hitung.`, 'error');
    }
    r.tagNo = formatted;
  } else {
    delete r.tagNo;
  }
  invalidateTagIndex();
  invalidateRowHay(r);
  if (el) el.value = r.tagNo || '';
  syncTagInputs(idx, r.tagNo || '');
  const hintEl = document.getElementById(`smp-qhint-${idx}`);
  if (hintEl) hintEl.innerHTML = quickHintHtml(idx);
  refreshTagLookupUi(appState.rows || []);
  refreshScopedUi(appState.rows || []);
  scheduleAutosave();
  if (!hasConflict && (r.tagNo || '') !== prevTag && r.tagNo) playTxSound('info', 'tag-' + idx);
}

function updateItemField(idx, field, value) {
  const r = appState.rows[idx];
  if (!r) return;
  invalidateGroups();
  invalidateRowHay(r);
  if (field === 'Lokasi' || field === 'Batch') {
    if (appState.shared && SH && r._shPrevKey === undefined) {
      r._shPrevKey = {
        batch: String(r['Batch'] || '').trim(),
        lokasi: String(r['Lokasi'] || '').trim()
      };
    }
    const k = field === 'Lokasi' ? 'lokasiAsal' : 'batchAsal';
    if (r[k] === undefined) r[k] = r[field] === undefined || r[field] === null ? '' : String(r[field]);
    r[field] = value;
    const el = document.getElementById('smp-edited-' + idx);
    if (el) el.innerHTML = editedNoteHtml(r);
    if (field === 'Lokasi') {
      const lp = document.getElementById('smp-locpill-' + idx);
      if (lp) lp.textContent = `📍 ${String(value || '').trim() || '-'}`;
    }
    refreshItemBadge(idx);
  } else {
    r[field] = value;
  }
  scheduleAutosave();
}
function commitItemField(idx, field, value) {
  const r = appState.rows[idx];
  if (!r) return;
  if (field !== 'Lokasi' && field !== 'Batch') return;
  const trimmed = String(value === undefined || value === null ? '' : value).trim();
  if (r[field] !== trimmed) updateItemField(idx, field, trimmed);
  if (appState.shared && SH && r._shPrevKey) {
    const prev = r._shPrevKey;
    delete r._shPrevKey;
    const nextBatch = String(r['Batch'] || '').trim();
    const nextLok = String(r['Lokasi'] || '').trim();
    if (prev.batch !== nextBatch || prev.lokasi !== nextLok) {
      const me = shMe();
      const oldEid = shEid(me, r['Material Code'], prev.batch, prev.lokasi);
      const oldEntry = SH.entries.get(oldEid);
      if (oldEntry && !oldEntry.del) {
        const sel = { code: r['Material Code'], name: r['Material Name'], spek: r['Spesifikasi'], unit: r['Unit'], supplier: r['Supplier'] };
        shSetMine(sel, prev.batch, prev.lokasi, 0, 'del');
        shSetMine(sel, nextBatch, nextLok, Number(oldEntry.qty) || 0, 'set', oldEntry.note || '', oldEntry.tagNo || '', true);
      }
    }
  }
}
function editedNoteHtml(r) {
  const parts = [];
  if (r.lokasiAsal && r.lokasiAsal !== (r['Lokasi'] || '')) parts.push(`Lokasi diubah dari “${escapeHtml(r.lokasiAsal)}”`);
  if (r.batchAsal && r.batchAsal !== (r['Batch'] || '')) parts.push(`Batch diubah dari “${escapeHtml(r.batchAsal)}”`);
  const dupCount = getBinDupCount(appState.rows, r['Material Code'], r['Batch'], r['Lokasi']);
  let out = parts.length ? `<div class="recount-badge" style="background:var(--blue-lt);color:var(--blue);margin-top:6px">✎ ${parts.join(' · ')}</div>` : '';
  if (r.batchAsal === '' && r['Batch'] && isCodeBatchless(r['Material Code'])) {
    out += `<div class="recount-badge" style="background:var(--blue-lt);color:var(--blue);margin-top:6px">🏷 Batch fisik dicatat (digabung ke total master barang)</div>`;
  }
  if (dupCount > 1) {
    const kLoc = shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']);
    const siblings = (appState.rows || []).filter(x => shKeyOf(x['Material Code'], x['Batch'], x['Lokasi']) === kLoc);
    const pos = Math.max(1, siblings.indexOf(r) + 1);
    out += `<div class="recount-badge" style="background:var(--blue-lt);color:var(--blue);margin-top:6px">Item #${pos} dari ${dupCount} di Kode + Batch + Lokasi sama (disimpan terpisah)</div>`;
  }
  return out;
}

function saveItemNow(idx) {
  clearTimeout(_localTimer);
  clearTimeout(samplingSaveTimer);
  _savePending = false;
  if (typeof unlockTxAudio === 'function' && isSoundEnabled()) unlockTxAudio();
  hapticTap(8);
  const setLbl = (tx) => { const el = document.getElementById(`smp-savebtn-${idx}`); if (el) el.textContent = tx; };
  setLbl('Menyimpan...');
  saveSamplingSession('draft', false).then(data => {
    if (data && data.ok) {
      setLbl('Tersimpan ✓');
      const r = appState.rows && appState.rows[idx];
      if (r) {
        const gcard = document.getElementById(`smp-groupcard-${groupDomId(materialGroupKey(r, idx))}`);
        flashCardEl(gcard);
        const needWarn = !isSessionBlind() && hasStokValue(r.stokFisik) && classifyRow(r).needRecount;
        if (playTxSound(needWarn ? 'warn' : 'count', 'save-item-' + idx)) _rowSoundAt.set(r, Date.now());
      } else {
        playTxSound('count', 'save-item-' + idx);
      }
    }
    else if (data && data.tooLarge) { setLbl('Terlalu besar ⚠'); playTxSound('error', 'save-err'); }
    else if (data && data.authExpired) { setLbl('Login ulang ⚠'); playTxSound('error', 'save-auth'); }
    else { setLbl('Di HP, belum sinkron'); playTxSound('info', 'save-local-' + idx); }
    setTimeout(() => setLbl('Simpan'), 2500);
  });
}

function hasStokValue(v) { return v !== '' && v !== undefined && v !== null; }

function stampRowAudit(r) {
  if (!r) return;
  const op = appState.auth.username || appState.config.username || '';
  if (op) r.countedBy = op;
  r.countedAt = new Date().toISOString();
}

const _rowSoundAt = new WeakMap();

function updateStokFisik(idx, value) {
  const r = appState.rows[idx];
  if (!r) return;
  const wasEmpty = !hasStokValue(r.stokFisik);
  const trimmed = String(value ?? '').trim();
  if (trimmed === '') {
    r.stokFisik = '';
    delete r.countedBy;
    delete r.countedAt;
    delete r.recounted;
    delete r.recountedAt;
    delete r.recountedBy;
    delete r.countRecords;
    _rowSoundAt.delete(r);
  } else {
    const num = Number(trimmed);
    if (!isFinite(num)) {
      const prev = hasStokValue(r.stokFisik) ? String(r.stokFisik) : '';
      setStokInputs(idx, prev);
      return;
    }
    if (num < 0) {
      const prev = hasStokValue(r.stokFisik) ? String(r.stokFisik) : '';
      setStokInputs(idx, prev);
      showToast('Stok fisik tidak boleh negatif', 'error');
      return;
    }
    if (r.stokFisik !== num) {
      delete r.recounted;
      delete r.recountedAt;
      delete r.recountedBy;
      delete r.countRecords;
    }
    r.stokFisik = num;
    stampRowAudit(r);
    _lastCountedLok = rakKey(r);
  }
  invalidateGroups();
  refreshItemBadge(idx);
  if (wasEmpty && trimmed !== '') {
    hapticTap(8);
    const gcard = document.getElementById(`smp-groupcard-${groupDomId(materialGroupKey(r, idx))}`);
    flashCardEl(gcard);
  }

  scheduleAutosave(() => notifyIfBadVariance(idx));
}

function toggleRowRecounted(idx) {
  const r = appState.rows[idx];
  if (!r) return;
  hapticTap(8);
  const next = !r.recounted;
  const op = appState.auth.username || appState.config.username || '';
  const ts = next ? new Date().toISOString() : '';
  const gk = gkey(r);
  const targets = (r.walk || isCodeBatchless(r['Material Code'])) ? (appState.rows || []).filter(x => gkey(x) === gk) : [r];
  targets.forEach(row => {
    if (next) {
      row.recounted = true;
      row.recountedAt = ts;
      if (op) row.recountedBy = op;
    } else {
      delete row.recounted;
      delete row.recountedAt;
      delete row.recountedBy;
    }
    if (appState.shared && SH) {
      SH.annotations = SH.annotations || new Map();
      const keys = [shKeyOf(row['Material Code'], row['Batch'], row['Lokasi'])];
      if (row.walk || r.walk || isCodeBatchless(row['Material Code'])) keys.push('grp\u0001' + gk);
      keys.forEach(k => {
        const cur = SH.annotations.get(k) || {};
        if (next) { cur.recounted = true; cur.recountedAt = ts; cur.recountedBy = op; }
        else { delete cur.recounted; delete cur.recountedAt; delete cur.recountedBy; }
        if (cur.recounted || cur.reasonCode) SH.annotations.set(k, cur); else SH.annotations.delete(k);
      });
    }
  });
  if (appState.shared && SH) { shSaveAnn(); renderWalkLog(); }
  else {
    refreshItemBadge(idx);
    if (walkMode) renderWalkLog();
    scheduleAutosave();
  }
  if (next) {
    const gcard = document.getElementById(`smp-groupcard-${groupDomId(materialGroupKey(r, idx))}`);
    flashCardEl(gcard);
  }
  playTxSound(next ? 'count' : 'info', 'recount-' + idx);
  showToast(next ? 'Ditandai sudah hitung ulang' : 'Tanda hitung ulang dibatalkan', next ? 'success' : 'info');
}

function setRowReasonCode(idx, val) {
  const r = appState.rows[idx];
  if (!r) return;
  const clean = String(val || '').trim();
  const gk = gkey(r);
  const targets = (r.walk || isCodeBatchless(r['Material Code'])) ? (appState.rows || []).filter(x => gkey(x) === gk) : [r];
  targets.forEach(row => {
    if (clean) row.reasonCode = clean; else delete row.reasonCode;
    if (appState.shared && SH) {
      SH.annotations = SH.annotations || new Map();
      const keys = [shKeyOf(row['Material Code'], row['Batch'], row['Lokasi'])];
      if (row.walk || r.walk || isCodeBatchless(row['Material Code'])) keys.push('grp\u0001' + gk);
      keys.forEach(k => {
        const cur = SH.annotations.get(k) || {};
        if (clean) cur.reasonCode = clean; else delete cur.reasonCode;
        if (cur.recounted || cur.reasonCode) SH.annotations.set(k, cur); else SH.annotations.delete(k);
      });
    }
  });
  if (appState.shared && SH) {
    shSaveAnn();
    refreshWalkGroupFor(r);
  } else {
    refreshItemBadge(idx);
    scheduleAutosave();
  }
  if (clean) playTxSound('info', 'reason-' + idx);
}

function applyMutasiReasonToRow(idx) {
  setRowReasonCode(idx, 'Belum Input Penerimaan / Pengeluaran');
  const sel = document.getElementById(`smp-reason-${idx}`);
  if (sel) sel.value = 'Belum Input Penerimaan / Pengeluaran';
  showToast('Alasan "Belum Input Penerimaan / Pengeluaran" diterapkan', 'success');
}

function notifyIfBadVariance(idx) {
  const r = appState.rows[idx];
  if (!r || !hasStokValue(r.stokFisik)) return;
  const c = classifyRow(r);
  const blind = isSessionBlind();
  const lastExplicit = _rowSoundAt.get(r) || 0;
  const recentlyChimed = (Date.now() - lastExplicit) < 1600;
  const g = (r.walk || isCodeBatchless(r['Material Code'])) ? groupMap().get(gkey(r)) : null;
  const inProgressShort = !!(g && isWalkGroupCountingInProgress(g, c));
  if (!c.needRecount || inProgressShort) {
    _recountAlerted.delete(r);
    if (!recentlyChimed && playTxSound('count', 'var-ok-' + idx)) _rowSoundAt.set(r, Date.now());
    return;
  }
  if (!recentlyChimed && playTxSound(blind ? 'count' : 'warn', 'var-warn-' + idx)) _rowSoundAt.set(r, Date.now());
  if (blind || _recountAlerted.has(r)) return;
  _recountAlerted.add(r);
  hapticTap([90, 50, 90]);
}

// ====== REVISIONS & AUTOSAVE QUEUE ======
const _classMemo = new WeakMap();
let _localRev = 0;
const _payloadRev = new WeakMap();

function saveSamplingSession(status, silent, localOnly) {
  if (appState.shared) return Promise.resolve({ ok: true, shared: true });
  if (!appState.sessionId || !appState.currentAccount || !appState.config.cloudSyncUrl) return Promise.resolve({ ok: false });
  if (status === 'draft' && isFinalSid(appState.sessionId)) status = 'final';
  const statusEl = document.getElementById('sampling-save-status');
  if (!silent && statusEl) statusEl.innerHTML = `<div class="settings-status" style="background:var(--blue-lt);color:var(--blue)">${SVG.loader}<span>Menyimpan progres...</span></div>`;

  const sessTol = getSessionTol();
  const sessBlind = isSessionBlind();
  const _gm = groupMap(appState.rows);
  const enrichedRows = (appState.rows || []).map(r => {
    const g = _gm.get(gkey(r));
    const wg = !!(g && (g.walk || g.batchless));
    const own = hasStokValue(r.stokFisik);
    if (!own && !(wg && g.counted)) return r;
    const c = wg ? classifyVariance(g.fisik, g.sistem, sessTol) : classifyVariance(Number(r.stokFisik), Number(r.stokSistem), sessTol);
    const selisih = wg ? (own ? Number(r.stokFisik) : 0) - (Number(r.stokSistem) || 0) : c.selisih;
    return { ...r, selisih, variancePercent: c.variancePercent, status: c.status, needRecount: c.needRecount };
  });

  const samplingModeVal = (appState.sessionDocConfig && appState.sessionDocConfig.samplingType) || document.querySelector('input[name="sampling-mode"]:checked')?.value || 'full';
  const docConfig = Object.assign({}, appState.sessionDocConfig || {}, {
    tolerancePercent: sessTol,
    blindCount: sessBlind,
    requireTag: isSessionRequireTag(),
    cutOffAt: (appState.sessionDocConfig && appState.sessionDocConfig.cutOffAt) || new Date().toISOString(),
    samplingType: samplingModeVal
  });
  if (status === 'final' && !docConfig.finishedAt) docConfig.finishedAt = new Date().toISOString();
  appState.sessionDocConfig = docConfig;

  const canCompactV2 = !!(appState.serverCaps && appState.serverCaps.compactSession);
  const encodedDataJson = encodeSessionDataJson(enrichedRows, canCompactV2);

  const payload = {
    action: 'saveSession',
    token: appState.auth.token,
    sessionId: appState.sessionId,
    sheetName: appState.currentAccount.sheetName,
    groupId: appState.currentAccount.sheetName,
    status: status,
    dataJson: encodedDataJson,
    docConfig: docConfig,
    operator: lsGet('sto_username', '') || appState.config.username || appState.auth.username || '',
    samplingType: samplingModeVal
  };

  const rev = Date.now().toString(36) + '.' + (++_localRev);
  _payloadRev.set(payload, rev);
  StoLocalDB.put({
    sessionId: appState.sessionId,
    user: (appState.auth.username || appState.config.username || '').toLowerCase(),
    payload: payload,
    updatedAt: Date.now(),
    rev: rev,
    synced: false
  }).catch(e => reportLocalError('save_idb_put', e));
  if (localOnly) return Promise.resolve({ ok: false, localOnly: true });

  const _len = payload.dataJson.length;
  if (_len > DATAJSON_MAX_CHARS) {
    if (statusEl) statusEl.innerHTML = `<div class="settings-status error">${SVG.error}<span>Tersimpan di HP, TAPI terlalu besar untuk server (${_len.toLocaleString('id-ID')} karakter)</span></div>`;
    if (_sizeWarnedFor !== appState.sessionId + ':max') {
      _sizeWarnedFor = appState.sessionId + ':max';
      showToast('⚠️ Data sesi terlalu besar untuk disimpan ke server. Progres aman di HP. Pecah sesi (mode sampel atau per gudang) dan hubungi admin.', 'error');
    }
    return Promise.resolve({ ok: false, tooLarge: true, code: 'TOO_LARGE' });
  }
  if (_len > DATAJSON_WARN_CHARS && _sizeWarnedFor !== appState.sessionId + ':warn' && _sizeWarnedFor !== appState.sessionId + ':max') {
    _sizeWarnedFor = appState.sessionId + ':warn';
    showToast('Sesi mendekati batas ukuran simpan ke server. Pertimbangkan memecah sesi.', 'info');
  }

  return sendSessionQueued(payload)
  .then(data => {
    if (data && (data.authExpired || isAuthExpired(data))) {
      handleAuthExpired();
      if (statusEl) statusEl.innerHTML = `<div class="settings-status error">${SVG.error}<span>Tersimpan lokal — login ulang untuk sinkron</span></div>`;
      return { ...data, authExpired: true };
    }
    if (data && data.ok) {
      StoLocalDB.markSynced(payload.sessionId, data.sentRev).catch(e => reportLocalError('save_mark_synced', e));
      if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
    }
    if (data && data.code === 'BUSY') {
      if (statusEl) statusEl.innerHTML = `<div class="settings-status error">${SVG.error}<span>Server sedang sibuk, akan dicoba ulang otomatis</span></div>`;
      return { ...data, ok: false, busy: true };
    }
    if (data && data.offline) {
      if (statusEl) statusEl.innerHTML = `<div class="settings-status error">${SVG.error}<span>Tersimpan lokal, akan disinkron ulang saat online</span></div>`;
      return data;
    }
    if (statusEl) {
      if (data.ok) statusEl.innerHTML = `<div class="settings-status success" style="font-size:12px">${SVG.check}<span>Tersimpan ${new Date().toLocaleTimeString('id-ID')}</span></div>`;
      else statusEl.innerHTML = `<div class="settings-status error">${SVG.error}<span>Gagal simpan: ${escapeHtml(data.error)}</span></div>`;
    }
    return data;
  })
  .catch(err => {
    reportLocalError('save_session_net', err);
    if (statusEl) statusEl.innerHTML = `<div class="settings-status error">${SVG.error}<span>Tersimpan lokal, akan disinkron ulang saat online</span></div>`;
    return { ok: false, offline: true };
  });
}

let stoFlushInFlight = false;
async function flushPendingStoSessions() {
  if (stoFlushInFlight || !appState.config.cloudSyncUrl) return;
  if (document.hidden || !navigator.onLine) return;
  if (!appState.auth.token) return;
  stoFlushInFlight = true;
  let flushedCount = 0;
  try {
    const pending = await StoLocalDB.getAllPending();
    const myLow = (appState.auth.username || appState.config.username || '').toLowerCase();
    const validSheets = new Set((appState.accounts || []).map(a => a && a.sheetName).filter(Boolean));
    for (const rec of pending) {
      try {
        const recUser = String(rec.user || (rec.payload && rec.payload.operator) || '').toLowerCase();
        if (myLow && recUser && recUser !== myLow && appState.auth.role !== 'admin') continue;
        if (rec.payload && rec.payload.status === 'draft' && rec.sessionId !== appState.sessionId) {
          let countedCount = 0;
          try {
            const pRows = unpackSessionRowsClient(rec.payload.dataJson);
            if (Array.isArray(pRows)) countedCount = pRows.filter(r => hasStokValue(r.stokFisik)).length;
          } catch (e) { reportLocalError('flush_unpack_draft', e); }
          const ageMs = Date.now() - (Number(rec.updatedAt) || 0);
          const shName = rec.payload.sheetName || '';
          const isOrphanEmpty = validSheets.size > 0 && shName && !validSheets.has(shName) && countedCount === 0;
          const isStaleEmpty = countedCount === 0 && ageMs > 12 * 3600 * 1000;
          if (isOrphanEmpty || isStaleEmpty) {
            try { await StoLocalDB.remove(rec.sessionId); } catch (e) { reportLocalError('flush_remove_stale', e); }
            if (lsGet('sto_session_id', null) === rec.sessionId) lsRemove('sto_session_id');
            continue;
          }
        }
        if (rec.payload && rec.payload.dataJson && typeof rec.payload.dataJson === 'string' &&
            rec.payload.dataJson.indexOf('"__v":2') !== -1 && !(appState.serverCaps && appState.serverCaps.compactSession)) {
          const unpacked = unpackSessionRowsClient(rec.payload.dataJson);
          if (unpacked) rec.payload.dataJson = JSON.stringify(unpacked);
        }
        if (rec.payload && rec.payload.dataJson && rec.payload.dataJson.length > DATAJSON_MAX_CHARS) continue;
        if (rec.sessionId === appState.sessionId && appState.rows.length &&
            rec.payload.sheetName === (appState.currentAccount && appState.currentAccount.sheetName)) {
          const sr = await saveSamplingSession(rec.payload.status || 'draft', true);
          if (sr && sr.ok) flushedCount++;
          continue;
        }
        rec.payload.token = appState.auth.token;
        const recStr = JSON.stringify(rec.payload);
        const flushTimeoutMs = (rec.payload.status === 'final' || recStr.length > 150000) ? 90000 : CLOUD_TIMEOUT_MS;
        const data = await fetchJsonTimeout(appState.config.cloudSyncUrl, recStr, flushTimeoutMs);
        if (isAuthExpired(data)) { handleAuthExpired(); break; }
        if (data.ok) {
          flushedCount++;
          await StoLocalDB.markSynced(rec.sessionId, rec.rev);
          if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
        }
      } catch (e) {
        reportLocalError('flush_pending_item', e);
      }
    }
    if (flushedCount > 0) playTxSound('done', 'flush-sync');
  } catch (e) {
    reportLocalError('flush_pending', e);
  } finally {
    stoFlushInFlight = false;
  }
}

// ====== SESI BERSAMA ======
let SH = null;

function shMe() { return appState.auth.username || appState.config.username || ''; }
function shHash(s, seed) { let h = seed >>> 0; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h.toString(36); }
function shDev() {
  let d = lsGet('sto_dev', '');
  if (!d) {
    d = Math.random().toString(36).slice(2, 8);
    lsSet('sto_dev', d);
  }
  return d || 'x';
}
function shEid(user, code, batch, lok) {
  const s = [SH.sid, user, shDev(), code, batch, lok].map(wkNorm).join('|');
  return 'e' + shHash(s, 2166136261) + shHash(s, 5381) + shHash(s + '#', 33);
}
function shEidSplit(user, code, batch, lok) {
  const base = shEid(user, code, batch, lok);
  let n = 2;
  while (SH && SH.entries && SH.entries.has(base + '_' + n)) n++;
  return (base + '_' + n).slice(0, 64);
}
function shMyEntriesAt(code, batch, lok) {
  if (!SH || !SH.entries) return [];
  const meLow = String(shMe() || '').toLowerCase();
  const k = shKeyOf(code, batch, lok);
  const out = [];
  SH.entries.forEach(e => {
    if (!e || e.del) return;
    if (String(e.op || '').toLowerCase() !== meLow) return;
    if (shKeyOf(e.code, e.batch, e.lokasi) === k) out.push(e);
  });
  return out.sort((a, b) => ((a.seq || 1e12) - (b.seq || 1e12)) || String(a.ts || '').localeCompare(String(b.ts || '')));
}
function shKeyOf(code, batch, lok) { return wkNorm(code) + '\u0001' + wkNorm(batch) + '\u0001' + wkNorm(lok); }

function shCleanBaselineRow(it) {
  const clean = { ...it };
  clean.stokSistem = Number(it.stokSistem !== undefined ? it.stokSistem : it['Stok Inventory']) || 0;
  clean.stokFisik = '';
  clean.calcNote = '';
  delete clean.tagNo;
  delete clean.operators;
  delete clean.countedBy;
  delete clean.countedAt;
  delete clean.selisih;
  delete clean.variancePercent;
  delete clean.status;
  delete clean.needRecount;
  delete clean.walk;
  delete clean.reasonCode;
  delete clean.recounted;
  delete clean.recountedAt;
  delete clean.recountedBy;
  return clean;
}

function shRebuild() {
  if (!SH) return;
  invalidateTagIndex();
  const rows = SH.master.map(shCleanBaselineRow);
  const batchlessCodes = buildBatchlessCodeSet(rows);
  const idx = new Map(), dupSiblings = new Map(), added = new Map(), ops = new Map(), touched = new Set();
  const codes = new Set(rows.map(r => wkNorm(r['Material Code'])));
  rows.forEach(r => {
    const k = shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']);
    if (!idx.has(k)) idx.set(k, r);
    else {
      if (!dupSiblings.has(k)) dupSiblings.set(k, []);
      dupSiblings.get(k).push(r);
    }
  });
  const list = [...SH.entries.values()].filter(e => !e.del && Number(e.qty) >= 0)
    .sort((a, b) => ((a.seq || 1e12) - (b.seq || 1e12)) || (a.eid < b.eid ? -1 : 1));
  list.forEach(e => {
    const k = shKeyOf(e.code, e.batch, e.lokasi);
    let r = idx.get(k) || added.get(k);
    if (!r) {
      r = { 'Material Code': e.code, 'Material Name': e.name || '', 'Spesifikasi': e.spek || '', 'Unit': e.unit || '', 'Supplier': e.supplier || '',
        'Batch': e.batch || '', 'Lokasi': e.lokasi || '', 'Tanggal Kedatangan': '', stokSistem: 0, stokFisik: '', calcNote: '', rakAdded: true };
      if (!codes.has(wkNorm(e.code))) r.isNewItem = true;
      rows.push(r); added.set(k, r);
    }
    r.stokFisik = (hasStokValue(r.stokFisik) ? Number(r.stokFisik) : 0) + (Number(e.qty) || 0);
    if (!ops.has(r)) ops.set(r, []);
    ops.get(r).push({ op: e.op, qty: Number(e.qty) || 0, ts: e.ts || '', note: e.note || '', tagNo: e.tagNo || '' });
    touched.add(gkey({ 'Material Code': e.code, 'Batch': e.batch }, batchlessCodes));
    const sibs = dupSiblings.get(k);
    if (sibs) sibs.forEach(sr => { if (!hasStokValue(sr.stokFisik)) sr.stokFisik = 0; if (!sr.calcNote) sr.calcNote = 'Digabung ke baris utama (Code+Batch+Lokasi sama)'; });
  });
  ops.forEach((l, r) => {
    const base = l.length > 1 ? 'Sesi bersama: ' + l.map(x => `${x.op} ${x.qty}`).join(' + ') : 'Sesi bersama: ' + (l[0].op || '');
    const notes = [...new Set(l.map(x => String(x.note || '').trim()).filter(Boolean))];
    r.calcNote = notes.length ? `${base} (${notes.join(' ; ')})` : base;
    const mergedTags = mergeTagTokens('', l.map(x => x.tagNo).filter(Boolean).join(', '));
    if (mergedTags) r.tagNo = mergedTags; else delete r.tagNo;
    r.operators = l.map(x => ({ op: x.op || '', qty: x.qty, ts: x.ts || '', note: x.note || '', tagNo: x.tagNo || '' }));
    r.countedBy = [...new Set(l.map(x => x.op).filter(Boolean))].join(', ');
    r.countedAt = l.map(x => x.ts).filter(Boolean).sort().pop() || '';
    const sibs = dupSiblings.get(shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']));
    if (sibs) sibs.forEach(sr => { sr.countedBy = r.countedBy; sr.countedAt = r.countedAt; });
  });
  rows.forEach(r => {
    const gk = gkey(r, batchlessCodes);
    if (touched.has(gk)) r.walk = true;
    const annLoc = SH.annotations && SH.annotations.get(shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']));
    const annGrp = SH.annotations && SH.annotations.get('grp\u0001' + gk);
    const reason = (annLoc && annLoc.reasonCode) || (annGrp && annGrp.reasonCode) || '';
    const rec = (annLoc && annLoc.recounted) ? annLoc : ((annGrp && annGrp.recounted) ? annGrp : null);
    if (reason) r.reasonCode = reason;
    if (rec) { r.recounted = true; r.recountedAt = rec.recountedAt || ''; r.recountedBy = rec.recountedBy || ''; }
  });
  appState.rows = rows;
  invalidateGroups();
  const rec = [...SH.entries.values()].filter(e => !e.del).sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
  walkRecent = [];
  rec.forEach(e => { const k = gkey({ 'Material Code': e.code, 'Batch': e.batch }, batchlessCodes); if (!walkRecent.includes(k)) walkRecent.push(k); });
}

function shUpdateStats() {
  updateSamplingStatsUi(appState.rows || []);
}

function shQKey() { return 'sto_shq_' + SH.sid + '_' + shMe(); }
function shAnnKey() { return 'sto_shann_' + SH.sid + '_' + shMe(); }
function shGetStoreJson(key, fallback) {
  return typeof StoSharedDB !== 'undefined' ? StoSharedDB.getJson(key, fallback) : lsGetJson(key, fallback);
}
function shSetStoreJson(key, val) {
  if (typeof StoSharedDB !== 'undefined') StoSharedDB.setJson(key, val);
  else lsSet(key, JSON.stringify(val));
}
function shRemoveStoreKey(key) {
  if (typeof StoSharedDB !== 'undefined') StoSharedDB.remove(key);
  else lsRemove(key);
}
function shSaveAnn() {
  if (!SH || !SH.annotations || !SH.annotations.size) { if (SH) shRemoveStoreKey(shAnnKey()); return; }
  shSetStoreJson(shAnnKey(), [...SH.annotations.entries()]);
}
function shLoadAnn() {
  if (!SH) return;
  SH.annotations = new Map();
  const arr = shGetStoreJson(shAnnKey(), []);
  if (Array.isArray(arr)) arr.forEach(([k, v]) => { if (k && v) SH.annotations.set(k, v); });
}
function shPersistQueue() {
  const a = [...SH.queue.values()];
  if (a.length) shSetStoreJson(shQKey(), a);
  else shRemoveStoreKey(shQKey());
}
function shLoadQueue() {
  shLoadAnn();
  const curQ = shGetStoreJson(shQKey(), []);
  if (Array.isArray(curQ)) curQ.forEach(e => { if (e && e.eid) { SH.queue.set(e.eid, e); SH.entries.set(e.eid, e); } });
  const old = 'sto_shq_' + SH.sid;
  const oldArr = shGetStoreJson(old, []);
  if (Array.isArray(oldArr) && oldArr.length) {
    oldArr.forEach(e => { if (e && e.op === shMe() && !SH.queue.has(e.eid)) { SH.queue.set(e.eid, e); SH.entries.set(e.eid, e); } });
    shRemoveStoreKey(old);
  }
}
function shSchedulePush(ms) {
  if (!SH) return;
  clearTimeout(SH.pushT);
  SH.pushT = setTimeout(shFlush, ms === undefined ? 600 : ms);
}

async function shFlush() {
  if (!SH || SH.pushing || !SH.queue.size || SH.status !== 'shared') return;
  if (navigator.onLine === false || !appState.auth.token) { shRenderBar(); return; }
  SH.pushing = true;
  const sid = SH.sid;
  const qKeySnapshot = shQKey();
  const batch = [...SH.queue.values()].slice(0, 100);
  const payload = batch.map(e => ({ eid: e.eid, code: e.code, name: e.name, spek: e.spek, unit: e.unit, supplier: e.supplier,
    batch: e.batch, lokasi: e.lokasi, qty: e.qty, note: e.note || '', tagNo: formatTagTokens(e.tagNo || ''), isNew: !!e.isNew, del: !!e.del }));
  let d;
  try {
    d = await callApi('sharedPush', { sessionId: sid, entries: payload }, { timeout: 20000 });
  } catch (e) {
    reportLocalError('sh_flush', e);
    d = { ok: false, offline: true };
  }
  if (!SH || SH.sid !== sid) {
    if (d && d.ok) {
      const doneSet = new Set([...(d.accepted || []), ...(d.rejected || [])]);
      if (doneSet.size) {
        const curArr = shGetStoreJson(qKeySnapshot, []);
        if (Array.isArray(curArr) && curArr.length) {
          const left = curArr.filter(item => item && item.eid && !doneSet.has(item.eid));
          if (left.length) shSetStoreJson(qKeySnapshot, left);
          else shRemoveStoreKey(qKeySnapshot);
        }
      }
    }
    return;
  }
  SH.pushing = false;
  if (d && d.ok) {
    const acc = new Set(d.accepted || []), rej = new Set(d.rejected || []);
    let firstReason = '';
    batch.forEach(e => {
      if ((acc.has(e.eid) || rej.has(e.eid)) && SH.queue.get(e.eid) === e) {
        SH.queue.delete(e.eid);
        if (rej.has(e.eid)) {
          if (!firstReason && d.rejectReasons && d.rejectReasons[e.eid]) firstReason = d.rejectReasons[e.eid];
          SH.entries.delete(e.eid);
        }
      }
    });
    if (rej.size) { SH.since = 0; shRebuild(); shApplyChange(); shSchedulePoll(100); showToast(firstReason ? `${rej.size} ditolak server: ${firstReason}` : `${rej.size} hitungan ditolak server dan dibatalkan`, 'error'); }
    SH.lastOk = Date.now(); SH.fail = 0;
    shPersistQueue();
    if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
    if (SH.queue.size) shSchedulePush(100);
  } else if (d && (d.code === 'SESSION_CLOSED' || d.code === 'NOT_FOUND')) {
    SH.status = 'final';
    showToast(d.code === 'NOT_FOUND' ? 'Sesi bersama tidak ditemukan di server' : `Sesi bersama sudah diselesaikan — ${SH.queue.size} hitungan Anda tidak terkirim`, 'error');
  } else if (!(d && d.authExpired)) {
    SH.fail = (SH.fail || 0) + 1;
    shSchedulePush(Math.min(15000, 2000 * SH.fail));
  }
  shRenderBar();
}

function shPollDelay() {
  const n = (SH.parts || []).filter(p => p.ago < 120).length;
  const base = n <= 3 ? 5000 : (n <= 5 ? 8000 : 10000);
  const fail = SH.pollFail || 0;
  return fail > 0 ? Math.min(30000, base * Math.pow(2, Math.min(3, fail - 1))) : base;
}
function shStopPoll() {
  if (typeof SH !== 'undefined' && SH && SH.pollT) {
    clearTimeout(SH.pollT);
    SH.pollT = null;
  }
}
function shSchedulePoll(ms) {
  if (!SH) return;
  if (document.hidden || navigator.onLine === false || !appState.auth.token || SH.status !== 'shared') {
    shStopPoll();
    return;
  }
  clearTimeout(SH.pollT);
  SH.pollT = setTimeout(shPoll, ms === undefined ? shPollDelay() : ms);
}
function shMerge(list) {
  let ch = false;
  list.forEach(e => {
    if (SH.queue.has(e.eid)) return;
    const cur = SH.entries.get(e.eid);
    if (cur && Number(cur.qty) === Number(e.qty) && !!cur.del === !!e.del && String(cur.note || '') === String(e.note || '') && String(cur.tagNo || '') === String(e.tagNo || '')) { cur.seq = e.seq; cur.op = e.op; return; }
    SH.entries.set(e.eid, { ...e, tagNo: String(e.tagNo || ''), del: !!e.del }); ch = true;
  });
  return ch;
}
async function shPoll() {
  if (!SH) return;
  if (SH.polling) return;
  if (document.hidden || navigator.onLine === false || !appState.auth.token || SH.status !== 'shared') { shStopPoll(); return; }
  const sid = SH.sid;
  SH.polling = true;
  let d;
  try {
    d = await callApi('sharedPull', { sessionId: sid, since: SH.since }, { timeout: 20000 });
  } catch (e) {
    reportLocalError('sh_poll', e);
    d = { ok: false };
  }
  if (!SH || SH.sid !== sid) return;
  SH.polling = false;
  if (d && d.ok) {
    SH.pollFail = 0;
    SH.lastSync = Date.now();
    if (d.participants) { SH.parts = d.participants; shSyncMyDoneFromParts(SH.parts); }
    if (d.creator) SH.creator = d.creator;
    if (d.finishedAt) SH.finTs = d.finishedAt;
    const changed = (d.entries && d.entries.length) ? shMerge(d.entries) : false;
    if (typeof d.seq === 'number' && d.seq > SH.since) SH.since = d.seq;
    if (changed) { shApplyChange(); shScheduleSnapSave(); }
    if (d.status === 'final' && SH.status === 'shared') { shOnClosedByOther(); return; }
  } else if (d && d.code === 'NOT_FOUND') { shOnAborted(); return; }
  else if (!(d && d.authExpired)) {
    SH.pollFail = (SH.pollFail || 0) + 1;
  }
  shRenderBar();
  shSchedulePoll();
}
function shApplyChange() {
  shRebuild();
  shUpdateStats();
  renderZoneStrip(appState.rows || []);
  refreshTagLookupUi(appState.rows || []);
  shEntryHint();
  const a = document.activeElement;
  if (a && a.closest && a.closest('#wk-log')) { SH.dirty = true; shRenderBar(); scheduleIraRefresh(); return; }
  SH.dirty = false;
  renderWalkLog();
  scheduleIraRefresh();
}

function shSetMine(sel, batch, lok, qty, mode, note, tagRaw, tagReplace) {
  const me = shMe(), eid = shEid(me, sel.code, batch, lok), cur = SH.entries.get(eid);
  const live = cur && !cur.del;
  const e = live ? { ...cur } : { eid, code: sel.code, name: sel.name || '', spek: sel.spek || '', unit: sel.unit || '', supplier: sel.supplier || '', batch: batch, lokasi: lok, note: '', tagNo: '', op: me };
  e.qty = mode === 'add' ? (live ? Number(cur.qty) || 0 : 0) + qty : qty;
  e.del = mode === 'del';
  if (e.del) {
    e.note = '';
    e.tagNo = '';
  } else {
    if (typeof note === 'string') {
      const cleanNote = note.trim();
      if (cleanNote) {
        e.note = (mode === 'add' && live && cur.note && cur.note !== cleanNote) ? (cur.note + ' ; ' + cleanNote).slice(0, 200) : cleanNote.slice(0, 200);
      }
    }
    if (mode === 'add') {
      e.tagNo = live ? mergeTagTokens(cur.tagNo, tagRaw) : formatTagTokens(tagRaw);
    } else if (tagReplace) {
      e.tagNo = formatTagTokens(tagRaw);
    } else {
      e.tagNo = formatTagTokens(live ? (cur.tagNo || tagRaw || '') : (tagRaw || ''));
    }
  }
  e.isNew = !SH.master.some(r => wkNorm(r['Material Code']) === wkNorm(sel.code));
  e.ts = new Date().toISOString();
  e.seq = cur ? cur.seq : 0;
  SH.entries.set(eid, e);
  SH.queue.set(eid, e);
  invalidateTagIndex();
  shPersistQueue(); shScheduleSnapSave(); shSchedulePush(); shRebuild(); shRenderBar();
}
function shAddSplitMine(sel, batch, lok, qty, note, tagRaw) {
  const me = shMe(), eid = shEidSplit(me, sel.code, batch, lok);
  const e = {
    eid,
    code: sel.code,
    name: sel.name || '',
    spek: sel.spek || '',
    unit: sel.unit || '',
    supplier: sel.supplier || '',
    batch: batch,
    lokasi: lok,
    qty: qty,
    note: (typeof note === 'string' ? note.trim().slice(0, 200) : ''),
    tagNo: formatTagTokens(tagRaw || ''),
    op: me,
    del: false,
    isNew: !SH.master.some(r => wkNorm(r['Material Code']) === wkNorm(sel.code)),
    ts: new Date().toISOString(),
    seq: 0
  };
  SH.entries.set(eid, e);
  SH.queue.set(eid, e);
  invalidateTagIndex();
  shPersistQueue(); shScheduleSnapSave(); shSchedulePush(); shRebuild(); shRenderBar();
}

function shOthersFor(code, batch, lok, myEid) {
  const kb = wkNorm(code) + '\u0001' + wkNorm(batch), kl = wkNorm(lok);
  const meLow = String(shMe() || '').toLowerCase();
  const here = [], all = [], hereTags = [];
  let sumHere = 0, sumAll = 0;
  SH.entries.forEach(e => {
    if (e.del || (wkNorm(e.code) + '\u0001' + wkNorm(e.batch)) !== kb) return;
    if ((myEid && e.eid === myEid) || (!myEid && String(e.op || '').toLowerCase() === meLow)) return;
    const q = Number(e.qty) || 0;
    all.push({ op: e.op, qty: q, lok: e.lokasi, tagNo: e.tagNo || '' }); sumAll += q;
    if (wkNorm(e.lokasi) === kl) {
      here.push({ op: e.op, qty: q, tagNo: e.tagNo || '' }); sumHere += q;
      parseTagTokens(e.tagNo).forEach(t => { if (!hereTags.includes(t)) hereTags.push(t); });
    }
  });
  return { here, all, sumHere, sumAll, hereTags };
}

function shEntryHint() {
  const h = $id('wk-shhint');
  if (!h) return;
  if (!appState.shared || !SH || !walkSel) { h.innerHTML = ''; return; }
  const batch = ($id('wk-batch')?.value || '').trim(), lok = ($id('wk-lok')?.value || '').trim();
  const o = shOthersFor(walkSel.code, batch, lok, '');
  if (!o.all.length) { h.innerHTML = ''; walkTagHint(); return; }
  const names = [...new Set(o.all.map(x => x.op))].join(', ');
  const hereTxt = o.here.length ? `<b>${escapeHtml(o.here.map(x => x.op + ' ' + x.qty + (x.tagNo ? ' [Tag: ' + x.tagNo + ']' : '')).join(', '))}</b> sudah dihitung di lokasi ini (rincian tiap operator tetap dipisah). ` : '';
  h.innerHTML = `<div class="wk-hint" style="color:var(--warn);font-weight:700">👥 ${hereTxt}Batch ini di semua lokasi oleh ${escapeHtml(names)}: ${o.sumAll}</div>`;
  walkTagHint();
}

async function shWalkSaveGuarded(batch, lok, qty, tagNo) {
  const sel = walkSel;
  if (!sel || !SH) return;
  const o = shOthersFor(sel.code, batch, lok, '');
  const myEntries = shMyEntriesAt(sel.code, batch, lok);
  const hasMine = myEntries.length > 0;
  const k = shKeyOf(sel.code, batch, lok);
  SH.ack = SH.ack || new Set();
  if (o.here.length || hasMine) {
    const existingTagParts = [];
    const myTagTxt = mergeTagTokens('', myEntries.map(e => e.tagNo).filter(Boolean).join(', '));
    if (myTagTxt) existingTagParts.push('Anda: ' + myTagTxt);
    if (o.hereTags && o.hereTags.length) existingTagParts.push('Tim: ' + o.hereTags.join(', '));
    const whoParts = [];
    if (hasMine) whoParts.push(`Anda (${myEntries.map(e => Number(e.qty) || 0).join(' + ')})`);
    o.here.forEach(x => whoParts.push(`${x.op} ${x.qty}`));
    if (!SH.ack.has(k) || !tagNo) {
      const ok = await confirmDialog({
        title: 'Lokasi ini sudah dihitung',
        html: `${escapeHtml(whoParts.join(', '))} sudah menghitung ${escapeHtml(sel.code)} di <b>${escapeHtml(lok)}</b>.${existingTagParts.length ? '<br>No Tag tercatat: <b>' + escapeHtml(existingTagParts.join(' · ')) + '</b>' : ''}<br><br>${tagNo ? `Tag baru Anda: <b>${escapeHtml(tagNo)}</b>. Hitungan Anda (${qty}) akan dicatat terpisah agar detail QTY tiap item terlihat.` : `Hitungan Anda (${qty}) akan dicatat terpisah dan menambah total lokasi. Pastikan bukan hitung dobel!`} Lanjut simpan?`,
        okText: 'Ya, simpan terpisah', cancelText: 'Periksa lagi'
      });
      if (ok !== 'ok') return;
      if (!SH || walkSel !== sel) return;
      SH.ack.add(k);
    }
  }
  shWalkSave(batch, lok, qty, tagNo);
}

function shWalkSave(batch, lok, qty, tagNo) {
  const sel = walkSel, me = shMe();
  const k = shKeyOf(sel.code, batch, lok);
  const meLow = String(me || '').toLowerCase();
  const others = [];
  SH.entries.forEach(e => { if (!e.del && String(e.op || '').toLowerCase() !== meLow && shKeyOf(e.code, e.batch, e.lokasi) === k) others.push(`${e.op} ${e.qty}`); });
  const myEntries = shMyEntriesAt(sel.code, batch, lok);
  const hadSum = myEntries.length ? myEntries.reduce((s, e) => s + (Number(e.qty) || 0), 0) : null;
  if (myEntries.length) {
    shAddSplitMine(sel, batch, lok, qty, walkCalcNoteDraft || undefined, tagNo);
  } else {
    shSetMine(sel, batch, lok, qty, 'add', walkCalcNoteDraft || undefined, tagNo);
  }
  _lastCountedLok = rakKey({ Lokasi: lok });
  walkLok = lok;
  lsSet('sto_walk_lok', lok);
  const g = groupMap().get(walkGroupKey(sel.code, batch));
  const code = sel.code;
  walkSel = null;
  walkCalcNoteDraft = '';
  renderZoneStrip(appState.rows || []);
  refreshTagLookupUi(appState.rows || []);
  renderWalkEntry(); renderWalkLog(); shUpdateStats(); scheduleIraRefresh();
  let msg = hadSum !== null ? `Dicatat terpisah: +${qty} (total Anda: ${hadSum + qty})` : 'Tersimpan';
  if (tagNo) msg += ` · Tag ${tagNo}`;
  if (others.length) msg += ` · juga dihitung oleh ${others.join(', ')}`;
  const shWalkVar = g ? classifyVariance(g.fisik, g.sistem) : null;
  const shWalkNeedWarn = !isSessionBlind() && shWalkVar && shWalkVar.needRecount && shWalkVar.selisih > 0;
  playTxSound(shWalkNeedWarn ? 'warn' : 'count', 'sh-walk-save');
  if (typeof dismissToastByKey === 'function') dismissToastByKey('scan');
  showToast(`${code}${batch ? ' · ' + batch : ''}: ${msg} · Total ${fmtNumId(g ? g.fisik : qty)}`, 'success', { key: 'tx', duration: 2000 });
  setTimeout(() => { try { $id('wk-q')?.focus(); } catch (e) { reportLocalError('sh_walk_focus', e); } }, 50);
}

function shEditQty(i, v, el, note) {
  const r = appState.rows[i];
  if (!r) return;
  const me = shMe(), meLow = String(me || '').toLowerCase(), k = shKeyOf(r['Material Code'], r['Batch'], r['Lokasi']);
  let others = 0; const who = [];
  SH.entries.forEach(e => { if (!e.del && String(e.op || '').toLowerCase() !== meLow && shKeyOf(e.code, e.batch, e.lokasi) === k) { others += Number(e.qty) || 0; who.push(e.op); } });
  const myEntries = shMyEntriesAt(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
  const baseEid = shEid(me, r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
  const clearAllMyEntries = () => {
    myEntries.forEach(entry => {
      const delE = { ...entry, del: true, note: '', tagNo: '', ts: new Date().toISOString() };
      SH.entries.set(delE.eid, delE);
      SH.queue.set(delE.eid, delE);
    });
    invalidateTagIndex();
    shPersistQueue(); shScheduleSnapSave(); shSchedulePush(); shRebuild(); shRenderBar();
  };
  if (v === '') {
    if (!myEntries.length) {
      if (el) { el.value = others || ''; el._last = el.value; }
      return;
    }
    clearAllMyEntries();
    if (el && others > 0) { el.value = others; el._last = String(others); }
    shUpdateStats();
    renderZoneStrip(appState.rows || []);
    refreshTagLookupUi(appState.rows || []);
    renderWalkLog();
    scheduleIraRefresh();
    showToast(others > 0 ? `Hitungan Anda dikosongkan · tersisa ${others} dari ${who.join(', ')}` : 'Hitungan dikosongkan', 'info');
    return;
  }
  if (isNaN(Number(v)) || Number(v) < 0) {
    if (el) { el.value = (el._last !== undefined ? el._last : r.stokFisik) || ''; el._last = el.value; }
    showToast('Qty harus berupa angka >= 0', 'error');
    return;
  }
  if (el && el.dataset && el.dataset.others !== undefined && el.dataset.others !== '') {
    const renderedOthers = Number(el.dataset.others);
    if (!isNaN(renderedOthers) && renderedOthers !== others) {
      showToast(`Hitungan tim di lokasi ini baru berubah (${renderedOthers} → ${others}). Total gabungan disesuaikan.`, 'info');
    }
    el.dataset.others = String(others);
  }
  let mine = Number(v) - others;
  if (mine < 0) {
    mine = 0;
    if (el) { el.value = others; el._last = String(others); }
    showToast(`Sudah ${others} dihitung oleh ${who.join(', ')} di lokasi ini — total tidak bisa di bawah itu`, 'info');
  }
  _lastCountedLok = rakKey(r);
  const mergedMyTags = mergeTagTokens('', myEntries.map(e => e.tagNo).filter(Boolean).join(', '));
  myEntries.forEach(entry => {
    if (entry.eid !== baseEid) {
      const delE = { ...entry, del: true, note: '', tagNo: '', ts: new Date().toISOString() };
      SH.entries.set(delE.eid, delE);
      SH.queue.set(delE.eid, delE);
    }
  });
  shSetMine({ code: r['Material Code'], name: r['Material Name'], spek: r['Spesifikasi'], unit: r['Unit'], supplier: r['Supplier'] }, r['Batch'] || '', r['Lokasi'] || '', mine, 'set', note, mergedMyTags, !!mergedMyTags);
  shUpdateStats();
  const ji = el ? shRowIdxFromEl(el) : -1;
  const nr = appState.rows[ji >= 0 ? ji : i];
  if (nr) refreshWalkGroupFor(nr);
  renderZoneStrip(appState.rows || []);
  refreshTagLookupUi(appState.rows || []);
  scheduleIraRefresh();
  playTxSound('count', 'sh-edit-' + i);
}

async function shClearRow(i) {
  const r = appState.rows[i];
  if (!r) return;
  const myEntries = shMyEntriesAt(r['Material Code'], r['Batch'] || '', r['Lokasi'] || '');
  if (!myEntries.length) { showToast('Hitungan di lokasi ini milik operator lain — hanya dia yang bisa menghapusnya', 'info'); return; }
  const totalMyQty = myEntries.reduce((s, e) => s + (Number(e.qty) || 0), 0);
  if (totalMyQty > 0) {
    const ok = await confirmDialog({ title: 'Hapus hitungan saya?', html: `Hitungan Anda <b>${totalMyQty}</b> untuk ${escapeHtml(r['Material Code'])} di <b>${escapeHtml(r['Lokasi'] || '-')}</b> akan dihapus. Hitungan operator lain tidak ikut terhapus.`, okText: 'Hapus', cancelText: 'Batal' });
    if (ok !== 'ok' || !SH) return;
  }
  myEntries.forEach(entry => {
    const delE = { ...entry, del: true, note: '', tagNo: '', ts: new Date().toISOString() };
    SH.entries.set(delE.eid, delE);
    SH.queue.set(delE.eid, delE);
  });
  invalidateTagIndex();
  shPersistQueue(); shScheduleSnapSave(); shSchedulePush(); shRebuild(); shRenderBar();
  shUpdateStats(); renderZoneStrip(appState.rows || []); refreshTagLookupUi(appState.rows || []); renderWalkLog(); scheduleIraRefresh();
  playTxSound('info', 'sh-clear-' + i);
}

function shUpdateFinishBtn() {
  const b = $id('smp-finish-btn'), h = $id('smp-finish-hint');
  const live = !!(SH && SH.status === 'shared');
  ['smp-export-pdf', 'smp-export-xls'].forEach(id => { const x = $id(id); if (x) x.style.display = live ? 'none' : ''; });
  const eh = $id('smp-export-hint'); if (eh) eh.style.display = live ? 'block' : 'none';
  if (!b) return;
  const can = !SH || appState.auth.role === 'admin';
  b.disabled = !can;
  if (h) {
    if (SH && !can) { h.style.display = 'block'; h.textContent = 'Hanya Admin yang dapat menyelesaikan Sesi Bersama. Layar ini pindah otomatis ke hasil saat sesi ditutup.'; }
    else { h.style.display = 'none'; h.textContent = ''; }
  }
}

function shSyncMyDoneFromParts(parts) {
  if (!SH) return;
  const meLow = String(shMe() || '').toLowerCase();
  if (!meLow || !Array.isArray(parts)) return;
  const mine = parts.find(p => String(p.u || '').toLowerCase() === meLow);
  if (mine) SH.myDone = !!mine.done;
}

async function toggleSharedReady() {
  if (!SH || SH.status !== 'shared' || SH.readyBusy) return;
  const nextDone = !SH.myDone;
  SH.readyBusy = true;
  shRenderBar();
  try {
    const area = ($id('smp-filter-lokasi')?.value || '').trim();
    const d = await callApi('sharedReady', { sessionId: SH.sid, done: nextDone, area }, { timeout: 20000 });
    if (!SH) return;
    if (d && d.authExpired) return;
    if (!d || !d.ok) {
      showToast((d && d.error) || 'Gagal memperbarui status selesai. Cek koneksi internet.', 'error');
      return;
    }
    SH.myDone = !!d.done;
    if (Array.isArray(d.participants)) SH.parts = d.participants;
    playTxSound(SH.myDone ? 'done' : 'info', 'sh-ready');
    showToast(SH.myDone
      ? 'Bagian Anda ditandai selesai — tim & admin dapat melihat status siap Anda.'
      : 'Tanda selesai dibatalkan — lanjutkan menghitung.', SH.myDone ? 'success' : 'info');
  } catch (e) {
    reportLocalError('sh_ready', e);
    showToast('Gagal menghubungi server. Status selesai belum berubah.', 'error');
  } finally {
    if (SH) {
      SH.readyBusy = false;
      shRenderBar();
    }
  }
}

function shRenderBar() {
  const el = $id('sh-bar');
  if (!el) return;
  shUpdateFinishBtn();
  if (!SH) { el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = 'block';
  const parts = Array.isArray(SH.parts) ? SH.parts : [];
  const act = parts.filter(p => p.ago < 120);
  const q = SH.queue.size;
  const dirtyHint = SH.dirty ? ' · pembaruan tim siap (ketuk luar kolom)' : '';
  const st = SH.status === 'final' ? '🔒 Sesi sudah diselesaikan'
    : (navigator.onLine === false ? `⚠ Offline — ${q || 'hitungan'} dikirim saat sinyal kembali`
    : (q ? `⏳ ${q} hitungan menunggu kirim` : (SH.lastSync ? `✓ Tersinkron ${new Date(SH.lastSync).toLocaleTimeString('id-ID')}` : 'Menghubungkan…'))) + dirtyHint;
  const crLow = String(SH.creator || '').toLowerCase();
  const meLow = String(shMe() || '').toLowerCase();
  const hasMe = parts.some(p => String(p.u || '').toLowerCase() === meLow);
  const totalParts = Math.max(1, parts.length + (hasMe || !meLow ? 0 : 1));
  const doneCount = parts.filter(p => p.done).length + (!hasMe && SH.myDone ? 1 : 0);
  const chips = parts.map(p => `<span class="sh-chip${p.ago < 120 ? ' on' : ''}${p.done ? ' is-done' : ''}">${escapeHtml(p.u)}${String(p.u || '').toLowerCase() === crLow ? ' ★' : ''}${p.done ? ' ✓' : ''}</span>`).join('');
  const readyRow = SH.status === 'shared' ? `
    <div class="sh-ready-row">
      <span class="sh-ready-meta">${doneCount} dari ${totalParts} petugas selesai</span>
      <button type="button" class="btn btn-secondary btn-sm sh-ready-btn${SH.myDone ? ' is-done' : ''}" data-act="toggle-shared-ready"${SH.readyBusy ? ' disabled' : ''}>${SH.readyBusy ? 'Menyimpan...' : (SH.myDone ? 'Sudah Selesai ✓ (Batalkan)' : 'Tandai Bagian Saya Selesai')}</button>
    </div>` : '';
  const nextBarHtml = `<div class="sh-top"><b>👥 Sesi Bersama</b><span>${Math.max(1, act.length)} HP aktif</span></div><div class="sh-st">${st}</div>${chips ? `<div class="sh-chips">${chips}</div>` : ''}${readyRow}`;
  if (_shBarLastHtml.get(el) === nextBarHtml) return;
  _shBarLastHtml.set(el, nextBarHtml);
  el.innerHTML = nextBarHtml;
}

function shBannerPendingNote(sid) {
  const arr = shGetStoreJson('sto_shq_' + sid + '_' + shMe(), []);
  const n = Array.isArray(arr) ? arr.length : 0;
  return n ? `<div style="padding:0 16px 12px;font-size:12px;color:var(--warn);font-weight:700">Anda sudah pernah bergabung — ${n} hitungan di HP ini belum terkirim dan akan dikirim setelah Anda Gabung (pastikan ada sinyal).</div>` : '';
}
function shRenderBanner(list) {
  const el = $id('sampling-shared-banner');
  const box = $id('sampling-shared-box');
  const desc = $id('sampling-shared-desc');
  const btn = $id('btn-start-shared');
  const sharedIcon = '<svg class="ic" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M2 19c0-3 3-5 7-5s7 2 7 5"/><path d="M16 4.5c1.5.3 2.5 1.5 2.5 3S17.5 10.2 16 10.5"/><path d="M22 19c0-2.5-1.5-4-3.5-4.7"/></svg>';
  const active = list && list[0];
  if (box && desc && btn) {
    if (active) {
      box.style.borderColor = 'var(--blue)';
      desc.innerHTML = `Sesi bersama oleh <b>${escapeHtml(active.creator || 'rekan Anda')}</b> sedang berjalan (${active.active || 0} HP aktif). Tekan tombol di bawah untuk ikut menghitung.`;
      btn.innerHTML = `${sharedIcon}Gabung Sesi Bersama`;
    } else {
      box.style.borderColor = 'var(--bdr)';
      desc.innerHTML = 'Pilih ini jika <b>2 operator atau lebih</b> menghitung gudang ini bersamaan. Orang pertama membuka sesi, rekan lain menekan <b>Gabung</b> — hitungan digabung otomatis.';
      btn.innerHTML = `${sharedIcon}Mulai Sesi Bersama (Tim)`;
    }
  }
  if (!el) return;
  if (!list || !list.length) { el.innerHTML = ''; return; }
  el.innerHTML = list.map(s => `
    <div class="list-card" style="margin-bottom:16px;border-color:var(--blue)">
      <div style="padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div style="min-width:0">
          <div style="font-weight:800;color:var(--tx)">Sesi bersama sedang berjalan</div>
          <div style="font-size:12px;color:var(--tx2);margin-top:2px">Dibuat oleh ${escapeHtml(s.creator || '-')} · ${s.active || 0} HP aktif · <span style="${shIsStale(s.startedAt) ? 'color:var(--warn);font-weight:700' : ''}">dimulai ${shAgo(s.startedAt)}${shIsStale(s.startedAt) ? ' !' : ''}</span></div>
        </div>
        <button type="button" class="btn btn-primary" style="flex-shrink:0;width:auto;padding:10px 16px" data-act="shared-join" data-sid="${escapeHtml(s.sessionId)}">Gabung</button>
      </div>
      ${shBannerPendingNote(s.sessionId)}
      ${(String(s.creator || '').toLowerCase() === shMe().toLowerCase() || appState.auth.role === 'admin') ? `<div style="padding:0 16px 12px"><button type="button" class="btn" style="width:auto;padding:8px 14px;min-height:44px;font-size:12px" data-act="shared-abort" data-sid="${escapeHtml(s.sessionId)}">Tutup sesi (tanpa hasil)</button></div>` : ''}
    </div>`).join('');
}

let _shSnapTimer = null;
function shSnapKey(sid) { return 'sh_snap_' + sid + '_' + shMe().toLowerCase(); }
function shSaveLocalSnap() {
  if (!SH || !SH.sid || SH.status !== 'shared' || !appState.currentAccount || !shMe() || !Array.isArray(SH.master) || !SH.master.length) return;
  StoLocalDB.put({
    sessionId: shSnapKey(SH.sid),
    isSharedSnapshot: true,
    sid: SH.sid,
    creator: SH.creator || '',
    user: shMe(),
    sheetName: appState.currentAccount.sheetName,
    status: SH.status,
    since: SH.since || 0,
    master: SH.master,
    docConfig: SH.docConfig || null,
    entries: [...SH.entries.entries()],
    updatedAt: Date.now(),
    synced: true
  }).catch(e => reportLocalError('sh_save_snap', e));
}
function shScheduleSnapSave() {
  clearTimeout(_shSnapTimer);
  _shSnapTimer = setTimeout(shSaveLocalSnap, 400);
}
function shMarkLocalSnapStatus(sid, status) {
  if (!sid || !shMe()) return;
  clearTimeout(_shSnapTimer);
  StoLocalDB.get(shSnapKey(sid)).then(rec => {
    if (!rec) return;
    rec.status = status;
    rec.updatedAt = Date.now();
    rec.synced = true;
    return StoLocalDB.put(rec);
  }).catch(e => reportLocalError('sh_mark_snap', e));
}

async function resumeSharedOffline(sid, silent) {
  if (!appState.currentAccount || !shMe()) return false;
  if (typeof StoSharedDB !== 'undefined' && StoSharedDB.preload) await StoSharedDB.preload();
  const rec = await StoLocalDB.get(shSnapKey(sid)).catch(e => { reportLocalError('sh_resume_snap', e); return null; });
  if (!rec || !rec.isSharedSnapshot || rec.status !== 'shared' || rec.sheetName !== appState.currentAccount.sheetName || !Array.isArray(rec.master) || !rec.master.length) {
    if (!silent) showToast('Snapshot sesi bersama tidak ditemukan di HP ini', 'error');
    return false;
  }
  shStop();
  SH = {
    sid: rec.sid,
    creator: rec.creator || '',
    master: rec.master.map(shCleanBaselineRow),
    docConfig: (rec.docConfig && typeof rec.docConfig === 'object') ? rec.docConfig : null,
    entries: new Map(rec.entries || []),
    queue: new Map(),
    since: rec.since || 0,
    status: 'shared',
    parts: [],
    myDone: false,
    readyBusy: false,
    pollT: null,
    pushT: null,
    lastSync: rec.updatedAt || 0,
    lastOk: 0,
    fail: 0
  };
  shLoadQueue();
  appState.shared = true;
  appState.sessionId = sid;
  appState.sessionDocConfig = SH.docConfig;
  walkReset();
  walkMode = true;
  shRebuild();
  initZoneProgressState(appState.rows);
  initTagLookupState();
  $id('sampling-start-card').style.display = 'none';
  ['sampling-resume-banner', 'sampling-local-banner', 'sampling-local-shared-banner', 'sampling-others-active', 'sampling-shared-banner'].forEach(id => { const el = $id(id); if (el) el.innerHTML = ''; });
  $id('sampling-result-wrap').style.display = 'none';
  $id('sampling-active-wrap').style.display = 'block';
  stopSamplingVisibilityRefresh();
  renderSamplingList();
  shRenderBar();
  shSchedulePoll(300);
  shSchedulePush(300);
  showToast(navigator.onLine === false
    ? `Melanjutkan Sesi Bersama (offline): ${appState.rows.length} item`
    : `Melanjutkan Sesi Bersama dari memori HP, menyinkronkan...`, 'info');
  return true;
}

function shStop() {
  clearTimeout(_shSnapTimer);
  if (SH) { clearTimeout(SH.pollT); clearTimeout(SH.pushT); }
  SH = null;
  if (appState.shared) {
    appState.shared = false;
    walkMode = lsGet('sto_walk_mode', '0') === '1';
  }
  const b = $id('sh-bar'); if (b) { b.innerHTML = ''; b.style.display = 'none'; }
  shUpdateFinishBtn();
}

async function shAbortSession(sid) {
  const ok = await confirmDialog({ title: 'Tutup sesi bersama?', html: 'Sesi ditutup <b>tanpa hasil</b>: hitungan semua operator di sesi ini <b>tidak dipakai</b>, dan HP yang masih bergabung akan keluar. Gunakan hanya untuk sesi yang terlupa atau salah.', okText: 'Tutup sesi', cancelText: 'Batal' });
  if (ok !== 'ok') return;
  try {
    const d = await callApi('sharedAbort', { sessionId: sid });
    if (d.authExpired) return;
    if (!d.ok) { showToast(d.error || 'Gagal menutup sesi', 'error'); return; }
    shMarkLocalSnapStatus(sid, 'aborted');
    if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
    showToast('Sesi bersama ditutup', 'success');
  } catch (e) {
    reportLocalError('sh_abort', e);
    showToast('Gagal menutup sesi. Cek sinyal.', 'error');
    return;
  }
  refreshSamplingVisibility();
}
function shOnAborted() {
  const sid = SH && SH.sid;
  shMarkLocalSnapStatus(sid, 'aborted');
  shStop(); resetSamplingState();
  showToast('Sesi bersama ditutup oleh pembuat/admin — hitungan sesi ini tidak dipakai', 'error');
  enterSamplingPage();
}
async function sharedStartOrJoin(knownSid, triggerBtn) {
  const btn = triggerBtn || null;
  if (!appState.currentAccount) { showToast('Pilih gudang terlebih dahulu', 'error'); showPage('page-accounts'); return; }
  if (!appState.config.cloudSyncUrl) { showToast('Atur Cloud Sync URL di Pengaturan', 'error'); showPage('page-settings'); return; }
  const orig = btn ? btn.innerHTML : '';
  const busy = (t) => { if (btn) { btn.disabled = !!t; btn.innerHTML = t ? `${SVG.loader}<span>${t}</span>` : orig; } };
  busy('Menghubungkan...');
  try {
    const sheetName = appState.currentAccount.sheetName;
    let sid = knownSid, creator = '';
    let startedDocCfg = null;
    if (!sid) {
      const l = await callApi('sharedList', { sheetName });
      if (l && l.authExpired) return;
      const ex = (l && l.ok && l.sessions && l.sessions[0]) || null;
      if (ex) {
        busy('');
        const okJ = await confirmDialog({ title: 'Sudah ada sesi bersama', html: `Sesi dibuat oleh <b>${escapeHtml(ex.creator || '-')}</b>, ${ex.active || 0} HP aktif, dimulai <b>${shAgo(ex.startedAt)}</b>.${shIsStale(ex.startedAt) ? '<div style="color:var(--warn);font-weight:700;margin-top:6px">Sesi ini sudah lama berjalan — pastikan memang masih dipakai.</div>' : ''}<div style="margin-top:6px">Hitungan Anda akan digabung ke sesi itu.</div>`, okText: 'Gabung', cancelText: 'Batal' });
        if (okJ !== 'ok') return;
        busy('Menghubungkan...');
        sid = ex.sessionId; creator = ex.creator || '';
      } else {
        const requireTag = !!appState.config.enforceRequireTag || !!document.getElementById('sampling-require-tag')?.checked;
        const d = await callApi('sharedStart', { sheetName, requireTag });
        if (d.authExpired) return;
        if (!d.ok) throw new Error(d.error || 'Gagal memulai sesi bersama');
        sid = d.sessionId; creator = d.creator || '';
        startedDocCfg = (d.docConfig && typeof d.docConfig === 'object') ? d.docConfig : null;
        if (d.existing) showToast('Sudah ada sesi bersama di gudang ini — Anda bergabung', 'info');
      }
    }
    busy('Memuat hitungan tim...');
    const d2 = await callApi('sharedPull', { sessionId: sid, since: 0 }, { timeout: 30000 });
    if (d2.authExpired) return;
    if (!d2.ok) {
      if (d2.code === 'NOT_FOUND') shMarkLocalSnapStatus(sid, 'aborted');
      const err = new Error(d2.error || 'Gagal memuat hitungan sesi');
      if (d2.code === 'NOT_FOUND') err._terminal = true;
      throw err;
    }
    if (d2.status === 'final') {
      shMarkLocalSnapStatus(sid, 'final');
      const err = new Error('Sesi bersama ini sudah diselesaikan');
      err._terminal = true;
      throw err;
    }
    const pulledDocCfg = (d2.docConfig && typeof d2.docConfig === 'object') ? d2.docConfig : startedDocCfg;
    let items = [];
    if (pulledDocCfg && pulledDocCfg.hasBaseline) {
      busy('Memuat baseline master...');
      try {
        const b = await callApi('loadSession', { sessionId: sid }, { timeout: 45000 });
        if (b && b.authExpired) return;
        if (b && b.ok && Array.isArray(b.rows) && b.rows.length) {
          const baseOnly = b.rows.filter(r => r && (!r.rakAdded || r.fromLedger));
          if (baseOnly.length) items = baseOnly;
        }
      } catch (e) {
        reportLocalError('sh_load_baseline', e);
      }
    }
    let sharedPeriodId = (pulledDocCfg && pulledDocCfg.periodId) || '';
    const sharedCutOff = (pulledDocCfg && pulledDocCfg.cutOffAt) || new Date().toISOString();
    if (!items.length) {
      busy('Memuat data master...');
      const m = await fetchAllMasterRows(sheetName, {
        onProgress: (n, tot) => {
          if (tot) busy(`Memuat master (${n}/${tot})...`);
        }
      });
      if (m.authExpired) return;
      if (!m.ok) throw new Error(m.error || 'Gagal memuat master data');
      items = m.rows || [];
      if (items.length && typeof fetchWarehouseMutations === 'function' && typeof applyLedgerProjectionToStoRows === 'function') {
        try {
          const mutRes = await fetchWarehouseMutations(sheetName, { activeOnly: true });
          if (mutRes && mutRes.ok) {
            sharedPeriodId = sharedPeriodId || (mutRes.activePeriod && mutRes.activePeriod.periodId) || '';
            const projRes = applyLedgerProjectionToStoRows(items, mutRes.mutations || [], {
              sheetName,
              periodId: sharedPeriodId,
              cutOffAt: sharedCutOff
            });
            if (projRes && Array.isArray(projRes.rows)) items = projRes.rows;
          }
        } catch (e) {
          reportLocalError('sh_mut_proj', e);
        }
      }
    }
    if (!items.length) { const err = new Error('Data master gudang ini masih kosong. Upload dulu di menu Upload.'); err._terminal = true; throw err; }
    if (typeof StoSharedDB !== 'undefined' && StoSharedDB.preload) await StoSharedDB.preload();
    shStop();
    SH = { sid, creator, master: items.map(shCleanBaselineRow),
      docConfig: pulledDocCfg,
      entries: new Map(), queue: new Map(), since: 0, status: 'shared', parts: [], myDone: false, readyBusy: false, pollT: null, pushT: null, lastSync: 0, lastOk: 0, fail: 0 };
    shLoadQueue();
    appState.shared = true;
    appState.sessionId = sid;
    walkReset();
    walkMode = true;
    SH.parts = d2.participants || [];
    shSyncMyDoneFromParts(SH.parts);
    SH.creator = d2.creator || SH.creator;
    if (!SH.docConfig) SH.docConfig = { tolerancePercent: getTol(appState.config.tolerancePercent), blindCount: !!appState.config.blindCount, cutOffAt: sharedCutOff, periodId: sharedPeriodId, samplingType: 'shared' };
    else if (!SH.docConfig.periodId && sharedPeriodId) SH.docConfig.periodId = sharedPeriodId;
    appState.sessionDocConfig = SH.docConfig;
    if (d2.entries && d2.entries.length) shMerge(d2.entries);
    SH.since = d2.seq || 0;
    SH.lastSync = Date.now();
    shRebuild();
    shSaveLocalSnap();
    initZoneProgressState(appState.rows);
    initTagLookupState();
    $id('sampling-start-card').style.display = 'none';
    ['sampling-resume-banner', 'sampling-local-banner', 'sampling-local-shared-banner', 'sampling-others-active', 'sampling-shared-banner'].forEach(id => { const el = $id(id); if (el) el.innerHTML = ''; });
    $id('sampling-result-wrap').style.display = 'none';
    $id('sampling-active-wrap').style.display = 'block';
    stopSamplingVisibilityRefresh();
    renderSamplingList();
    shRenderBar();
    shSchedulePoll();
    shSchedulePush(300);
    playTxSound('done', 'sh-join');
    showToast(`Sesi bersama: ${appState.rows.length} item · ${Math.max(1, (SH.parts || []).length)} operator`, 'success');
  } catch (e) {
    reportLocalError('sh_start_join', e);
    if (knownSid && !e._terminal) {
      try {
        const resumed = await resumeSharedOffline(knownSid, true);
        if (resumed) return;
      } catch (err) {
        reportLocalError('sh_resume_fallback', err);
      }
    }
    shStop();
    appState.sessionId = null; appState.rows = [];
    showToast(e.message || 'Gagal bergabung', 'error');
  } finally {
    busy('');
  }
}

function shEnrichRows() {
  const gm = groupMap(appState.rows);
  const shTol = getTol(SH && SH.docConfig && SH.docConfig.tolerancePercent, appState.config.tolerancePercent);
  return (appState.rows || []).map(r => {
    const g = gm.get(gkey(r));
    const wg = !!(g && (g.walk || g.batchless));
    const own = hasStokValue(r.stokFisik);
    if (!own && !(wg && g.counted)) return { ...r, selisih: '', variancePercent: '', status: 'pending', needRecount: false };
    const c = wg ? classifyVariance(g.fisik, g.sistem, shTol) : classifyVariance(Number(r.stokFisik), Number(r.stokSistem), shTol);
    const selisih = wg ? (own ? Number(r.stokFisik) : 0) - (Number(r.stokSistem) || 0) : c.selisih;
    return { ...r, selisih, variancePercent: c.variancePercent, status: c.status, needRecount: c.needRecount };
  });
}

async function sharedFinish(btn) {
  if (!SH) return;
  const me = shMe(), isAdmin = appState.auth.role === 'admin';
  if (!isAdmin) {
    showToast('Hanya Admin yang dapat menyelesaikan Sesi Bersama', 'error');
    return;
  }
  if (typeof unlockTxAudio === 'function' && isSoundEnabled()) unlockTxAudio(true);
  const label = btn ? btn.innerHTML : '';
  const setBtn = (t) => { if (btn) { btn.disabled = !!t; btn.innerHTML = t ? `${SVG.loader}<span>${t}</span>` : label; } };
  setBtn('Menyinkronkan...');
  try {
    document.querySelectorAll('#wk-log input[data-wk-tag]').forEach(inp => {
      if (formatTagTokens(inp.value) !== formatTagTokens(inp.defaultValue)) walkEditTag(Number(inp.dataset.idx), inp.value, inp);
    });
    document.querySelectorAll('#wk-log input[data-wk-qty][data-cd]').forEach(inp => walkEditQtyFire(inp, true));
    for (let n = 0; n < 5 && SH.queue.size; n++) { await shFlush(); if (SH.queue.size) await new Promise(r => setTimeout(r, 1500)); }
    if (SH.queue.size) { showToast('Masih ada hitungan Anda yang belum terkirim. Cek sinyal lalu coba lagi.', 'error'); return; }
    SH.polling = false; await shPoll();
    if (!SH) return;
    let masterDrift = false;
    try {
      const mm = await fetchAllMasterRows(appState.currentAccount.sheetName);
      if (mm && mm.ok && (mm.rows || []).length) {
        const masterSig = (arr, getStok) => {
          let h = 2166136261;
          const step = (str) => {
            for (let idx = 0; idx < str.length; idx++) {
              h ^= str.charCodeAt(idx);
              h = Math.imul(h, 16777619) >>> 0;
            }
          };
          step(String(arr.length) + '#');
          for (let idx = 0; idx < arr.length; idx++) {
            const x = arr[idx];
            step([wkNorm(x['Material Code']), wkNorm(x['Material Name']), wkNorm(x['Batch']), wkNorm(x['Lokasi']), Number(getStok(x)) || 0].join('|') + ';');
          }
          return arr.length + ':' + (h >>> 0).toString(36);
        };
        masterDrift = masterSig(mm.rows, x => x['Stok Inventory']) !== masterSig(SH.master, x => x.stokSistem);
      }
    } catch (e) {
      reportLocalError('sh_master_drift', e);
    }
    const shTol = getTol(SH && SH.docConfig && SH.docConfig.tolerancePercent, appState.config.tolerancePercent);
    const tagChk = validateSessionTagsBeforeFinish();
    if (tagChk.duplicates.length) {
      const exList = tagChk.duplicates.slice(0, 4).map(grp => `<b>${escapeHtml(grp[0].tag)}</b> (${grp.map(x => escapeHtml(x.code)).join(', ')})`).join('<br>');
      await confirmDialog({
        title: 'Ada No Tag STO Ganda',
        html: `Ditemukan <b>${tagChk.duplicates.length}</b> No Tag STO yang dipakai lebih dari 1 kali (berisiko dobel hitung):<br><br>${exList}<br><br>Perbaiki No Tag di Log Mode Jalan sebelum menyelesaikan sesi.`,
        okText: 'Tutup & Perbaiki', cancelText: 'Kembali'
      });
      return;
    }
    if (tagChk.reqTag && tagChk.missingTagRows.length) {
      const missList = tagChk.missingTagRows.slice(0, 5).map(x => `${escapeHtml(x.code)} (${escapeHtml(x.lokasi)})`).join(', ');
      await confirmDialog({
        title: 'No Tag STO Belum Lengkap',
        html: `Mode <b>Wajib No Tag STO</b> aktif. Ada <b>${tagChk.missingTagRows.length}</b> hitungan (> 0) tanpa No Tag:<br><br><b>${missList}</b>${tagChk.missingTagRows.length > 5 ? ' ...' : ''}<br><br>Lengkapi No Tag di kolom log sebelum Selesai STO.`,
        okText: 'Kembali Lengkapi', cancelText: 'Tutup'
      });
      return;
    }
    const sm = sessionSummary(appState.rows, shTol);
    const unverifiedRecount = sm.diffs.filter(x => x.c.needRecount && !((x.view && x.view.recounted) || (x.r && x.r.recounted))).length;
    const bigQtyCount = (appState.rows || []).filter(r => hasStokValue(r.stokFisik) && Number(r.stokFisik) >= 1000000).length;
    const parts = Array.isArray(SH.parts) ? SH.parts : [];
    const totalParts = Math.max(1, parts.length);
    const doneParts = parts.filter(p => p.done).length;
    const notDoneOthers = parts.filter(p => String(p.u || '').toLowerCase() !== me.toLowerCase() && !p.done).map(p => p.u);
    const act = parts.filter(p => p.ago < 120 && p.u !== me).map(p => p.u);
    const hasSrvBaseline = !!(SH.docConfig && SH.docConfig.hasBaseline);
    const warnLine = (n, txt) => n > 0 ? `<div style="color:var(--warn);font-weight:700">${n} ${txt}</div>` : '';
    const html = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
        <div class="smp-stat"><div class="smp-stat-label">Total Item</div><div class="smp-stat-value">${sm.total}</div></div>
        <div class="smp-stat"><div class="smp-stat-label">Terisi</div><div class="smp-stat-value">${sm.counted}</div></div>
      </div>
      <div style="margin-bottom:8px;padding:8px 10px;border-radius:var(--r-sm);background:var(--surface2);border:1px solid var(--bdr);font-size:12.5px">
        <b>Kesiapan Tim:</b> ${doneParts} dari ${totalParts} petugas sudah menandai selesai${notDoneOthers.length ? `<div style="color:var(--warn);font-weight:700;margin-top:3px">Belum menandai selesai: ${escapeHtml(notDoneOthers.join(', '))}</div>` : ' · Semua petugas siap'}
      </div>
      ${masterDrift ? `<div style="color:var(--warn);font-weight:700;margin-bottom:6px">${hasSrvBaseline ? 'Catatan cut-off: Master gudang berubah sejak sesi dimulai. Penutupan memakai baseline saat sesi dimulai.' : 'Catatan cut-off: Master gudang berubah sejak sesi dimulai dan ukuran master melebihi batas snapshot; penutupan akan memakai master terbaru di server.'}</div>` : ''}
      ${act.length ? `<div style="color:var(--warn);font-weight:700;margin-bottom:6px">${escapeHtml(act.join(', '))} masih aktif. Hitungan mereka yang belum terkirim tidak ikut.</div>` : ''}
      ${warnLine(sm.pending, 'item belum dihitung (tercatat "belum dihitung" di laporan)')}
      ${warnLine(sm.needRecount, 'item perlu hitung ulang')}
      ${warnLine(unverifiedRecount, 'item wajib hitung ulang belum ditandai "Terverifikasi Hitung Ulang"')}
      ${warnLine(bigQtyCount, 'item berjumlah sangat besar (>= 1.000.000) — pastikan bukan salah scan barcode')}
      <div style="margin-top:6px">Akurasi Stok (IRA) sementara: <b>${iraLabel(sm.ira, sm.counted)}</b></div>
      <div style="margin-top:8px;color:var(--tx3);font-size:12px">Menutup sesi untuk SEMUA HP. Hasil gabungan semua operator masuk satu laporan.</div>`;
    const choice = await confirmDialog({ title: 'Selesaikan STO bersama?', html, okText: 'Ya, Selesai', cancelText: 'Kembali Hitung',
      extraText: sm.pending > 0 ? `Lihat ${sm.pending} yang belum dihitung` : '' });
    if (choice === 'extra') { walkShowPending = true; renderWalkLog(); return; }
    if (choice !== 'ok') return;
    setBtn('Menyimpan...');
    const canCompactV2 = !!(appState.serverCaps && appState.serverCaps.compactSession);
    const dataJson = encodeSessionDataJson(shEnrichRows(), canCompactV2);
    const seqSeen = SH.since;
    const rowAnnotations = {};
    if (SH.annotations && SH.annotations.size) SH.annotations.forEach((v, k) => { rowAnnotations[k] = v; });
    const d = await callApi('sharedFinish', { sessionId: SH.sid, dataJson, seq: seqSeen, rowAnnotations }, { timeout: 90000 });
    if (d && d.ok) {
      markFinalSid(SH.sid);
      shMarkLocalSnapStatus(SH.sid, 'final');
      if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
      if (Array.isArray(d.rows) && d.rows.length) appState.rows = d.rows;
      const finCfg = (d.docConfig && typeof d.docConfig === 'object') ? d.docConfig : (SH.docConfig || {});
      appState.sessionDocConfig = finCfg;
      const finTs = d.savedAt || d.updatedAt || d.finishedAt || null;
      appState.lastResultMeta = {
        warehouseName: appState.currentAccount ? appState.currentAccount.name : '',
        sheetName: appState.currentAccount ? appState.currentAccount.sheetName : '',
        operator: SH.creator || me,
        participants: (SH.parts || []).map(p => p.u).filter(Boolean),
        isShared: true,
        status: 'final',
        cutOffAt: finCfg.cutOffAt || '',
        periodId: finCfg.periodId || '',
        samplingType: finCfg.samplingType || 'shared',
        zoneFilter: finCfg.zoneFilter || '',
        includeZeroStock: finCfg.includeZeroStock,
        requireTag: !!finCfg.requireTag,
        samplingPercent: finCfg.samplingPercent,
        totalMasterCount: finCfg.totalMasterCount,
        tolerancePercent: getTol(finCfg.tolerancePercent, shTol),
        updatedAt: finTs || new Date().toISOString()
      };
      shStop();
      playTxSound('done', 'sh-finish');
      renderSamplingResult(finTs);
    } else if (d && d.code === 'STALE') {
      showToast('Ada hitungan baru dari operator lain. Data dimuat ulang — tekan Selesai STO lagi.', 'info');
      SH.polling = false; await shPoll();
    } else if (d && d.code === 'TOO_LARGE') {
      showToast('⚠️ Hasil terlalu besar untuk disimpan ke server. Hubungi admin.', 'error');
    } else if (d && d.code === 'FORBIDDEN') {
      showToast(d.error, 'error');
    } else if (!(d && d.authExpired)) {
      showToast('Belum tersimpan ke server (offline?). Hitungan aman, coba "Selesai STO" lagi.', 'error');
    }
  } finally {
    setBtn('');
  }
}

function shOnClosedByOther() {
  const pend = SH.queue.size, who = SH.creator || 'pembuat sesi', sid = SH.sid;
  markFinalSid(sid);
  shMarkLocalSnapStatus(sid, 'final');
  if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
  const finTs = SH.finTs || null;
  const finCfg = (SH && SH.docConfig && typeof SH.docConfig === 'object') ? SH.docConfig : {};
  const finTol = getTol(finCfg.tolerancePercent, appState.config.tolerancePercent);
  appState.lastResultMeta = {
    warehouseName: appState.currentAccount ? appState.currentAccount.name : '',
    sheetName: appState.currentAccount ? appState.currentAccount.sheetName : '',
    operator: SH.creator || shMe(),
    participants: (SH.parts || []).map(p => p.u).filter(Boolean),
    isShared: true,
    status: 'final',
    cutOffAt: finCfg.cutOffAt || '',
    periodId: finCfg.periodId || '',
    samplingType: finCfg.samplingType || 'shared',
    zoneFilter: finCfg.zoneFilter || '',
    includeZeroStock: finCfg.includeZeroStock,
    requireTag: !!finCfg.requireTag,
    samplingPercent: finCfg.samplingPercent,
    totalMasterCount: finCfg.totalMasterCount,
    tolerancePercent: finTol,
    updatedAt: finTs || new Date().toISOString()
  };
  shStop();
  playTxSound(pend ? 'error' : 'done', 'sh-closed-other');
  showToast(`Sesi bersama diselesaikan oleh ${who}${pend ? ' — ' + pend + ' hitungan Anda belum terkirim' : ''}`, pend ? 'error' : 'success', pend ? { silentSound: true } : {});
  renderSamplingResult(finTs);
}

// ====== SAFE MATH EVALUATOR ======
function safeEvalMath(sanitized) {
  if (typeof sanitized !== 'string' || !/^[0-9+\-*/.\s]+$/.test(sanitized)) throw new Error('invalid');
  const tokens = sanitized.match(/(\d+\.?\d*)|[+\-*/]/g);
  if (!tokens || !tokens.length) throw new Error('invalid');
  let pos = 0;
  function parseUnary() {
    if (tokens[pos] === '-') { pos++; return -parseUnary(); }
    if (tokens[pos] === '+') { pos++; return parseUnary(); }
    const tok = tokens[pos];
    if (tok === undefined || !/^\d+\.?\d*$/.test(tok)) throw new Error('invalid');
    pos++;
    return parseFloat(tok);
  }
  function parseMulDiv() {
    let value = parseUnary();
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++];
      const rhs = parseUnary();
      if (op === '/' && rhs === 0) throw new Error('invalid');
      value = op === '*' ? value * rhs : value / rhs;
    }
    return value;
  }
  function parseAddSub() {
    let value = parseMulDiv();
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++];
      const rhs = parseMulDiv();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }
  const result = parseAddSub();
  if (pos !== tokens.length) throw new Error('invalid');
  return result;
}

// ====== KALKULATOR STOK PER ITEM ======
let calcExpr = '0';
let calcCurrentIdx = null;
let calcNoteDraft = '';
let calcTarget = 'row';
let calcWalkInputEl = null;
let walkCalcNoteDraft = '';

function _prepCalcModal(titleText, initialExpr, showMultiLoc) {
  document.getElementById('calc-item-name').textContent = titleText || 'Kalkulator Stok';
  document.getElementById('calc-pack-qty').value = '';
  document.getElementById('calc-pack-count').value = '';
  document.getElementById('calc-pack-extra').value = '';
  calcNoteDraft = '';
  multiLocRows = [];
  document.getElementById('calc-multiloc').style.display = 'none';
  document.getElementById('calc-multiloc-rows').innerHTML = '';
  document.getElementById('calc-multiloc-total').textContent = '0';
  const mToggle = document.getElementById('calc-multiloc-toggle');
  if (mToggle) mToggle.style.display = showMultiLoc ? '' : 'none';
  calcExpr = initialExpr;
  document.getElementById('calc-display').textContent = calcExpr;
  document.getElementById('modal-calc').classList.add('open');
  resetModalScroll('modal-calc');
  focusModalOnOpen('modal-calc', '.modal-close');
}

function openCalcModal(idx, focusSection) {
  const r = appState.rows[idx];
  if (!r) return;
  calcTarget = 'row';
  calcWalkInputEl = null;
  calcCurrentIdx = idx;
  const hasValue = r.stokFisik !== '' && r.stokFisik !== undefined && r.stokFisik !== null;
  _prepCalcModal(r['Material Name'] || r['Material Code'] || 'Kalkulator Stok', hasValue ? String(r.stokFisik) : '0', true);

  if (focusSection === 'pack') {
    setTimeout(() => document.getElementById('calc-pack-qty')?.focus(), 150);
  } else if (focusSection === 'multiloc') {
    toggleMultiLoc(true);
    setTimeout(() => document.getElementById('calc-multiloc')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
  }
}

function openWalkEntryCalc() {
  if (!walkSel) return;
  calcTarget = 'walkEntry';
  calcWalkInputEl = null;
  calcCurrentIdx = null;
  const raw = String($id('wk-qty')?.value ?? '').trim();
  const initial = (raw !== '' && !isNaN(Number(raw))) ? raw : '0';
  const title = (walkSel.name || walkSel.code || 'Kalkulator Stok') + (walkSel.unit ? ` (${walkSel.unit})` : '');
  _prepCalcModal(title, initial, false);
}

function openWalkLogCalc(btn) {
  const line = btn && btn.closest ? btn.closest('.wk-line') : null;
  const inp = line ? (line.querySelector('input[data-wk-qty][data-cd]') || line.querySelector('input[type="number"][data-cd]')) : null;
  let idx = appState.shared ? shRowIdxFromEl(inp) : Number(btn?.dataset?.idx);
  if (isNaN(idx) || idx < 0) idx = shRowIdxFromEl(inp);
  const r = appState.rows[idx];
  if (!r) return;
  calcTarget = 'walkLog';
  calcWalkInputEl = inp;
  calcCurrentIdx = idx;
  const raw = inp ? String(inp.value ?? '').trim() : '';
  const initial = (raw !== '' && !isNaN(Number(raw)))
    ? raw
    : (hasStokValue(r.stokFisik) ? String(r.stokFisik) : '0');
  const lokLabel = r['Lokasi'] ? ` · ${r['Lokasi']}` : '';
  _prepCalcModal((r['Material Name'] || r['Material Code'] || 'Kalkulator Stok') + lokLabel, initial, false);
}

function closeCalcModal() {
  document.getElementById('modal-calc').classList.remove('open');
  restoreModalFocus('modal-calc');
}

async function adminDeleteSession(sessionId, ownerName) {
  const okDel = await confirmDialog({ title: 'Hapus sesi STO?', html: `Sesi milik <b>${escapeHtml(ownerName || 'operator ini')}</b> akan dihapus. Semua progres yang belum final hilang permanen.`, okText: 'Hapus Sesi', cancelText: 'Batal' });
  if (okDel !== 'ok') return;
  callApi('adminDeleteSession', { sessionId })
  .then(data => {
    if (data.authExpired) return;
    if (data.ok) {
      if (typeof dashInvalidateMemo === 'function') dashInvalidateMemo();
      showToast('Sesi berhasil dihapus', 'success');
      if (appState.sessionId === sessionId) {
        lsRemove('sto_session_id');
        appState.sessionId = null;
        document.getElementById('sampling-active-wrap').style.display = 'none';
        document.getElementById('sampling-start-card').style.display = 'block';
      }
      refreshSamplingVisibility();
    } else {
      showToast(data.error || 'Gagal hapus sesi', 'error');
    }
  });
}

function calcClear() {
  calcExpr = '0';
  document.getElementById('calc-display').textContent = calcExpr;
}

function calcBackspace() {
  calcExpr = calcExpr.length > 1 ? calcExpr.slice(0, -1) : '0';
  document.getElementById('calc-display').textContent = calcExpr;
}

function calcInput(val) {
  hapticTap(5);
  const operators = ['+', '-', '×', '÷'];
  if (val === '%') {
    const match = calcExpr.match(/(\d+\.?\d*)$/);
    if (match) {
      const num = parseFloat(match[0]) / 100;
      calcExpr = calcExpr.slice(0, match.index) + String(num);
    }
    document.getElementById('calc-display').textContent = calcExpr;
    return;
  }
  if (val === '.') {
    const lastSegment = calcExpr.split(/[+\-×÷]/).pop();
    if (lastSegment.includes('.')) return;
  }
  if (calcExpr === '0' && val !== '.') {
    calcExpr = operators.includes(val) ? '0' + val : val;
  } else if (operators.includes(val) && operators.includes(calcExpr.slice(-1))) {
    calcExpr = calcExpr.slice(0, -1) + val;
  } else {
    calcExpr += val;
  }
  document.getElementById('calc-display').textContent = calcExpr;
}

let calcHadError = false;

function calcEquals() {
  hapticTap(8);
  try {
    let sanitized = calcExpr.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
    sanitized = sanitized.replace(/[+\-*/.]+$/, '');
    if (!/[0-9]/.test(sanitized)) throw new Error('invalid');
    if (!/^-?[0-9+\-*/.() ]+$/.test(sanitized)) throw new Error('invalid');
    const result = safeEvalMath(sanitized);
    if (!isFinite(result)) throw new Error('invalid');
    calcExpr = String(Math.round(result * 1000) / 1000);
    document.getElementById('calc-display').textContent = calcExpr;
    calcHadError = false;
  } catch (e) {
    reportLocalError('calc_eval', e);
    document.getElementById('calc-display').textContent = 'Error';
    calcExpr = '0';
    calcHadError = true;
    setTimeout(() => { const d = document.getElementById('calc-display'); if (d) d.textContent = '0'; }, 800);
  }
}

function updatePackCalc() {
  const qty = Number(document.getElementById('calc-pack-qty').value) || 0;
  const count = Number(document.getElementById('calc-pack-count').value) || 0;
  const extra = Number(document.getElementById('calc-pack-extra').value) || 0;
  const total = qty * count + extra;
  calcExpr = String(total);
  document.getElementById('calc-display').textContent = calcExpr;
  calcNoteDraft = (qty > 0 && count > 0) ? `${count} kemasan x ${qty}${extra ? ' + ' + extra + ' eceran' : ''} = ${total}` : '';
}

let multiLocRows = [];

function toggleMultiLoc(forceOpen) {
  const el = document.getElementById('calc-multiloc');
  const showing = el.style.display !== 'none';
  if (forceOpen && showing) return;
  if ((forceOpen || !showing) && multiLocRows.length === 0) {
    const r = appState.rows[calcCurrentIdx];
    multiLocRows.push({ lokasi: r['Lokasi'] || '', qty: '', calcOpen: false, mcExpr: '0' });
    multiLocRows.push({ lokasi: '', qty: '', calcOpen: false, mcExpr: '0' });
    renderMultiLocRows();
  }
  el.style.display = (forceOpen || !showing) ? 'block' : 'none';
}

function renderMultiLocRows() {
  const el = document.getElementById('calc-multiloc-rows');
  el.innerHTML = multiLocRows.map((row, i) => `
    <div style="margin-bottom:10px">
      <div style="display:flex;gap:8px;align-items:center">
        <input type="text" class="field-input" aria-label="Lokasi baris ${i + 1}" value="${escapeHtml(row.lokasi)}" placeholder="Lokasi" data-input="multiloc-field" data-idx="${i}" data-field="lokasi"
          style="flex:1.4;min-width:0;background:var(--card)">
        <input type="number" class="field-input tnum" aria-label="Qty lokasi baris ${i + 1}" value="${row.qty}" placeholder="Qty" inputmode="decimal" data-input="multiloc-field" data-idx="${i}" data-field="qty"
          style="width:84px;background:var(--card);font-weight:800">
        <button type="button" class="btn-icon" data-act="toggle-multiloc-calc" data-idx="${i}" title="Kalkulator" aria-label="Kalkulator baris ${i + 1}" style="${row.calcOpen ? 'background:var(--blue-lt);border-color:var(--blue);color:var(--blue-dk)' : 'color:var(--blue)'}">
          <svg class="ic" viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3"/></svg>
        </button>
        <button type="button" class="btn-icon danger" data-act="remove-multiloc-row" data-idx="${i}" title="Hapus baris" aria-label="Hapus baris ${i + 1}">
          <svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      ${row.calcOpen ? `
      <div style="margin-top:8px;padding:10px;background:var(--blue-lt);border:1px solid var(--bdr);border-radius:var(--r-md)">
        <div class="tnum" style="background:#0B1220;color:#FFFFFF;border:1px solid var(--bdr);border-radius:var(--r-sm);padding:9px 10px;text-align:right;font-size:18px;font-weight:700;margin-bottom:8px;font-family:var(--fm);overflow-x:auto;white-space:nowrap">${row.mcExpr}</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:8px">
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-clear" data-idx="${i}">C</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-backspace" data-idx="${i}">⌫</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-input" data-idx="${i}" data-val="÷">÷</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-input" data-idx="${i}" data-val="×">×</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="7">7</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="8">8</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="9">9</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-input" data-idx="${i}" data-val="-">−</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="4">4</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="5">5</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="6">6</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-input" data-idx="${i}" data-val="+">+</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="1">1</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="2">2</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="3">3</button>
          <button type="button" class="btn btn-primary btn-sm" data-act="mc-equals" data-idx="${i}" style="grid-row:span 2">=</button>
          <button type="button" class="btn btn-secondary btn-sm tnum" data-act="mc-input" data-idx="${i}" data-val="0" style="grid-column:span 2">0</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="mc-input" data-idx="${i}" data-val=".">.</button>
        </div>
        <button type="button" class="btn btn-primary btn-sm" style="width:100%" data-act="mc-apply" data-idx="${i}">Isi ke Qty Baris Ini</button>
      </div>` : ''}
    </div>`).join('');
  updateMultiLocTotal();
}

function toggleMultiLocCalc(i) {
  multiLocRows.forEach((row, j) => { if (j !== i) row.calcOpen = false; });
  multiLocRows[i].calcOpen = !multiLocRows[i].calcOpen;
  if (!multiLocRows[i].mcExpr) multiLocRows[i].mcExpr = '0';
  renderMultiLocRows();
}

function mcClear(i) {
  multiLocRows[i].mcExpr = '0';
  renderMultiLocRows();
}

function mcBackspace(i) {
  const e = multiLocRows[i].mcExpr;
  multiLocRows[i].mcExpr = e.length > 1 ? e.slice(0, -1) : '0';
  renderMultiLocRows();
}

function mcInput(i, val) {
  const operators = ['+', '-', '×', '÷'];
  let e = multiLocRows[i].mcExpr;
  if (val === '.') {
    const lastSegment = e.split(/[+\-×÷]/).pop();
    if (lastSegment.includes('.')) return;
  }
  if (e === '0' && val !== '.') {
    e = operators.includes(val) ? '0' + val : val;
  } else if (operators.includes(val) && operators.includes(e.slice(-1))) {
    e = e.slice(0, -1) + val;
  } else {
    e += val;
  }
  multiLocRows[i].mcExpr = e;
  renderMultiLocRows();
}

function mcEquals(i) {
  try {
    let sanitized = multiLocRows[i].mcExpr.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
    sanitized = sanitized.replace(/[+\-*/.]+$/, '');
    if (!/[0-9]/.test(sanitized)) throw new Error('invalid');
    if (!/^-?[0-9+\-*/.() ]+$/.test(sanitized)) throw new Error('invalid');
    const result = safeEvalMath(sanitized);
    if (!isFinite(result)) throw new Error('invalid');
    multiLocRows[i].mcExpr = String(Math.round(result * 1000) / 1000);
    multiLocRows[i].mcError = false;
  } catch (e) {
    reportLocalError('mc_eval', e);
    multiLocRows[i].mcExpr = '0';
    multiLocRows[i].mcError = true;
    showToast('Hitungan tidak valid', 'error');
  }
  renderMultiLocRows();
}

function mcApply(i) {
  mcEquals(i);
  if (multiLocRows[i].mcError) return;
  multiLocRows[i].qty = Number(multiLocRows[i].mcExpr) || 0;
  multiLocRows[i].calcOpen = false;
  renderMultiLocRows();
}

function addMultiLocRow() {
  multiLocRows.push({ lokasi: '', qty: '', calcOpen: false, mcExpr: '0' });
  renderMultiLocRows();
}

function removeMultiLocRow(i) {
  multiLocRows.splice(i, 1);
  renderMultiLocRows();
}

function updateMultiLocRow(i, field, value) {
  multiLocRows[i][field] = value;
  updateMultiLocTotal();
}

function updateMultiLocTotal() {
  const total = multiLocRows.reduce((sum, r) => sum + (Number(r.qty) || 0), 0);
  document.getElementById('calc-multiloc-total').textContent = total;
}

function applyMultiLocResult() {
  const validRows = multiLocRows.filter(r => r.qty !== '' && r.qty !== null && r.qty !== undefined && !isNaN(Number(r.qty)));
  if (!validRows.length) { showToast('Isi minimal 1 lokasi dengan qty', 'error'); return; }
  if (validRows.some(r => Number(r.qty) < 0)) { showToast('Qty lokasi tidak boleh negatif', 'error'); return; }
  const total = validRows.reduce((sum, r) => sum + Number(r.qty), 0);
  const idx = calcCurrentIdx;
  const note = validRows.map(r => `${r.lokasi || '?'}: ${r.qty}`).join(' + ') + ` = ${total}`;
  if (appState.rows[idx]) appState.rows[idx].calcNote = note;
  setStokInputs(idx, total);
  updateStokFisik(idx, total);
  const noteEl = document.getElementById(`smp-calcnote-${idx}`);
  if (noteEl) noteEl.value = note;
  closeCalcModal();
  hapticTap(10);
  const gcard = appState.rows[idx] ? document.getElementById(`smp-groupcard-${groupDomId(materialGroupKey(appState.rows[idx], idx))}`) : null;
  flashCardEl(gcard);
  if (appState.rows[idx]) {
    const needWarn = !isSessionBlind() && classifyRow(appState.rows[idx]).needRecount;
    if (playTxSound(needWarn ? 'warn' : 'count', 'calc-multi-' + idx)) _rowSoundAt.set(appState.rows[idx], Date.now());
  }
  showToast(`Stok fisik diisi: ${total} (${validRows.length} lokasi)`, 'success', { key: 'tx', duration: 2000 });
}

function applyCalcResult(target) {
  calcEquals();
  if (calcHadError) { showToast('Hitungan belum lengkap/tidak valid — cek lagi angkanya', 'error', { key: 'tx-err' }); return; }
  const val = Number(calcExpr);
  if (isNaN(val)) { showToast('Hasil kalkulator tidak valid', 'error', { key: 'tx-err' }); return; }
  if (val < 0) { showToast('Hasil negatif tidak bisa jadi stok fisik — cek lagi hitungannya', 'error', { key: 'tx-err' }); return; }

  if (target === 'packCount') {
    document.getElementById('calc-pack-count').value = val;
    updatePackCalc();
    showToast(`Jumlah kemasan diisi: ${val}`, 'success', { key: 'tx', duration: 1800 });
    return;
  }

  if (calcTarget === 'walkEntry') {
    const qEl = $id('wk-qty');
    if (qEl) { qEl.value = val; walkQtyHint(); }
    walkCalcNoteDraft = calcNoteDraft || '';
    closeCalcModal();
    hapticTap(10);
    showToast(`Qty fisik diisi: ${val}`, 'success', { key: 'tx', duration: 1800 });
    setTimeout(() => { try { qEl?.focus(); } catch (e) { reportLocalError('apply_calc_focus', e); } }, 60);
    return;
  }

  if (calcTarget === 'walkLog') {
    const inp = calcWalkInputEl;
    if (appState.shared) {
      const idx = (inp && inp.dataset && shRowIdxFromEl(inp) >= 0) ? shRowIdxFromEl(inp) : calcCurrentIdx;
      if (inp && inp.isConnected) {
        clearTimeout(inp._wt);
        inp.value = val;
        inp._last = String(val);
      }
      if (idx >= 0) {
        shEditQty(idx, val, (inp && inp.isConnected) ? inp : null, calcNoteDraft || undefined);
        if (!inp || !inp.isConnected) renderWalkLog();
      }
    } else {
      const idx = (calcCurrentIdx !== null && calcCurrentIdx >= 0) ? calcCurrentIdx : (inp && inp.dataset ? shRowIdxFromEl(inp) : -1);
      if (idx >= 0 && appState.rows[idx]) {
        if (inp && inp.isConnected) inp.value = val;
        if (calcNoteDraft) appState.rows[idx].calcNote = calcNoteDraft;
        updateStokFisik(idx, val);
        renderWalkLog();
      }
    }
    closeCalcModal();
    hapticTap(10);
    showToast(`Stok fisik diisi: ${val}`, 'success', { key: 'tx', duration: 1800 });
    return;
  }

  const idx = calcCurrentIdx;
  if (calcNoteDraft && appState.rows[idx]) {
    appState.rows[idx].calcNote = calcNoteDraft;
  }
  setStokInputs(idx, val);
  updateStokFisik(idx, val);
  if (calcNoteDraft) {
    const noteEl = document.getElementById(`smp-calcnote-${idx}`);
    if (noteEl) noteEl.value = calcNoteDraft;
  }
  closeCalcModal();
  hapticTap(10);
  const gcard = appState.rows[idx] ? document.getElementById(`smp-groupcard-${groupDomId(materialGroupKey(appState.rows[idx], idx))}`) : null;
  flashCardEl(gcard);
  if (appState.rows[idx]) {
    const needWarn = !isSessionBlind() && classifyRow(appState.rows[idx]).needRecount;
    if (playTxSound(needWarn ? 'warn' : 'count', 'calc-apply-' + idx)) _rowSoundAt.set(appState.rows[idx], Date.now());
  }
  showToast(`Stok fisik diisi: ${val}`, 'success', { key: 'tx', duration: 1800 });
}

// ====== DIALOG KONFIRMASI ======
let _confirmResolve = null;
function _confirmClose(v) {
  const m = document.getElementById('modal-confirm');
  if (m) m.classList.remove('open');
  restoreModalFocus('modal-confirm');
  const r = _confirmResolve; _confirmResolve = null;
  if (r) r(v);
}
function confirmDialog(o) {
  return new Promise(resolve => {
    if (_confirmResolve) _confirmResolve(false);
    _confirmResolve = resolve;
    document.getElementById('confirm-title').textContent = o.title || 'Konfirmasi';
    document.getElementById('confirm-body').innerHTML = o.html || '';
    const ok = document.getElementById('confirm-ok'), ex = document.getElementById('confirm-extra'), ca = document.getElementById('confirm-cancel');
    ok.textContent = o.okText || 'Ya';
    ca.textContent = o.cancelText || 'Batal';
    if (o.extraText) { ex.style.display = 'flex'; ex.textContent = o.extraText; }
    else ex.style.display = 'none';
    document.getElementById('modal-confirm').classList.add('open');
    resetModalScroll('modal-confirm');
    focusModalOnOpen('modal-confirm', '#confirm-cancel');
  });
}

function sessionSummary(rows, tolOverride) {
  rows = rows || [];
  const { ira, needRecount, counted } = computeIRA(rows, tolOverride);
  const units = evalUnits(rows, tolOverride);
  const diffs = [];
  units.forEach(u => { if (u.counted && u.c.status !== 'match') diffs.push({ r: u.r0, view: u.r, c: u.c }); });
  diffs.sort((a, b) => (Number(b.c.needRecount) - Number(a.c.needRecount)) || (Math.abs(b.c.selisih) - Math.abs(a.c.selisih)));
  const gm = groupMap(rows);
  const walkRows = new Set();
  rows.forEach(r => { const g = gm.get(gkey(r)); if (g && (g.walk || g.batchless)) walkRows.add(r); });
  return { total: units.length, counted, pending: units.length - counted, ira, needRecount, diffs, walkRows };
}

async function finishSampling(triggerBtn) {
  hapticTap(8);
  const btn = triggerBtn || document.getElementById('smp-finish-btn');
  if (appState.shared) return sharedFinish(btn);
  if (!appState.sessionId || !(appState.rows || []).length) return;
  document.querySelectorAll('#wk-log input[data-wk-tag]').forEach(inp => {
    if (formatTagTokens(inp.value) !== formatTagTokens(inp.defaultValue)) walkEditTag(Number(inp.dataset.idx), inp.value, inp);
  });
  const actEl = document.activeElement;
  if (actEl && actEl.id && (/^smp-(qtag|tag)-(\d+)$/.test(actEl.id))) {
    const mIdx = Number(actEl.id.match(/^smp-(?:qtag|tag)-(\d+)$/)[1]);
    commitTagNo(mIdx, actEl.value, actEl);
  }
  appState.rows = (appState.rows || []).filter(r => !(r && r.rakAdded && !hasStokValue(r.stokFisik)));
  invalidateGroups();
  const tagChk = validateSessionTagsBeforeFinish();
  if (tagChk.duplicates.length) {
    const exList = tagChk.duplicates.slice(0, 4).map(grp => `<b>${escapeHtml(grp[0].tag)}</b> (${grp.map(x => escapeHtml(x.code)).join(', ')})`).join('<br>');
    await confirmDialog({
      title: 'Ada No Tag STO Ganda',
      html: `Ditemukan <b>${tagChk.duplicates.length}</b> No Tag STO yang dipakai lebih dari 1 item/baris (berisiko hitung dobel):<br><br>${exList}<br><br>Perbaiki No Tag terlebih dahulu sebelum menyelesaikan STO.`,
      okText: 'Kembali Perbaiki', cancelText: 'Tutup'
    });
    return;
  }
  if (tagChk.reqTag && tagChk.missingTagRows.length) {
    const missList = tagChk.missingTagRows.slice(0, 5).map(x => `${escapeHtml(x.code)}${x.lokasi && x.lokasi !== '-' ? ' (' + escapeHtml(x.lokasi) + ')' : ''}`).join(', ');
    const goFirst = await confirmDialog({
      title: 'No Tag STO Belum Lengkap',
      html: `Mode <b>Wajib No Tag STO</b> aktif. Masih ada <b>${tagChk.missingTagRows.length}</b> item terhitung (> 0) tanpa No Tag:<br><br><b>${missList}</b>${tagChk.missingTagRows.length > 5 ? ' ...' : ''}<br><br>Isi No Tag STO pada semua item yang dihitung.`,
      okText: walkMode ? 'Lihat Log Hitungan' : 'Cari Item Pertama', cancelText: 'Kembali Hitung'
    });
    if (goFirst === 'ok') {
      if (walkMode) {
        try { document.getElementById('wk-log')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { reportLocalError('scroll_wk_log', e); }
      } else {
        const sEl = document.getElementById('smp-search');
        if (sEl && tagChk.missingTagRows[0].code !== '-') {
          sEl.value = tagChk.missingTagRows[0].code;
          renderSamplingList();
        }
      }
    }
    return;
  }
  const isAdminRole = !!(appState.auth && appState.auth.role === 'admin');
  const postCutCount = isAdminRole ? (appState.rows || []).reduce((s, r) => s + (Number(r.postCutOffCount || 0) > 0 ? 1 : 0), 0) : 0;
  if (isAdminRole && typeof StoLedgerDB !== 'undefined' && appState.currentAccount && appState.currentAccount.sheetName) {
    try {
      const pendMut = await StoLedgerDB.getPendingQueue(appState.currentAccount.sheetName);
      if (pendMut.length > 0) {
        const pChoice = await confirmDialog({
          title: 'Ada Mutasi Harian Belum Tersinkron',
          html: `Masih ada <b>${pendMut.length}</b> catatan mutasi offline di HP ini. Sinkronkan ke server dulu agar rekap gudang konsisten?`,
          okText: 'Sinkronkan Dulu',
          extraText: 'Lanjutkan Tanpa Sinkron',
          cancelText: 'Batal'
        });
        if (pChoice === false || !pChoice) return;
        if (pChoice === 'ok' && typeof flushPendingMutations === 'function') {
          await flushPendingMutations(appState.currentAccount.sheetName);
        }
      }
    } catch (e) {
      reportLocalError('finish_pend_mut_chk', e);
    }
  }
  const sm = sessionSummary(appState.rows);
  const unverifiedRecount = sm.diffs.filter(x => x.c.needRecount && !((x.view && x.view.recounted) || (x.r && x.r.recounted))).length;
  const bigQtyCount = (appState.rows || []).filter(r => hasStokValue(r.stokFisik) && Number(r.stokFisik) >= 1000000).length;
  const warnLine = (n, txt) => n > 0 ? `<div style="color:var(--warn);font-weight:700">${n} ${txt}</div>` : '';
  const html = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
      <div class="smp-stat"><div class="smp-stat-label">Total Item</div><div class="smp-stat-value">${sm.total}</div></div>
      <div class="smp-stat"><div class="smp-stat-label">Terisi</div><div class="smp-stat-value">${sm.counted}</div></div>
    </div>
    ${warnLine(sm.pending, 'item belum dihitung (akan tercatat "belum dihitung" di laporan)')}
    ${warnLine(sm.needRecount, 'item perlu hitung ulang')}
    ${warnLine(unverifiedRecount, 'item wajib hitung ulang belum ditandai "Terverifikasi Hitung Ulang"')}
    ${warnLine(bigQtyCount, 'item berjumlah sangat besar (>= 1.000.000) — pastikan bukan salah scan barcode')}
    ${warnLine(postCutCount, 'item punya mutasi pasca cut-off STO')}
    <div style="margin-top:6px">IRA sementara: <b>${iraLabel(sm.ira, sm.counted)}</b></div>
    <div style="margin-top:8px;color:var(--tx3);font-size:12px">Setelah selesai, hasil bisa di-export dari layar hasil. Item tidak bisa diedit lagi dari layar ini.</div>`;
  const choice = await confirmDialog({
    title: 'Selesaikan STO?', html,
    okText: 'Ya, Selesai', cancelText: 'Kembali Hitung',
    extraText: sm.pending > 0 ? `Lihat ${sm.pending} yang belum dihitung` : (sm.needRecount > 0 ? `Lihat ${sm.needRecount} perlu hitung ulang` : '')
  });
  if (choice === 'extra') { smpStatusFilter = sm.pending > 0 ? 'pending' : 'recount'; smpRenderLimit = SMP_PAGE; renderSamplingList(); return; }
  if (choice !== 'ok') return;

  if (typeof unlockTxAudio === 'function' && isSoundEnabled()) unlockTxAudio(true);
  if (btn) { btn.disabled = true; btn.innerHTML = `${SVG.loader}<span>Menyimpan...</span>`; }
  markFinalSid(appState.sessionId);
  const data = await saveSamplingSession('final', false);
  if (data && data.ok) {
    lsRemove('sto_session_id');
    const finCfg = (appState.sessionDocConfig && typeof appState.sessionDocConfig === 'object') ? appState.sessionDocConfig : {};
    const finTol = getTol(finCfg.tolerancePercent, appState.config.tolerancePercent);
    appState.lastResultMeta = {
      warehouseName: appState.currentAccount ? appState.currentAccount.name : '',
      sheetName: appState.currentAccount ? appState.currentAccount.sheetName : '',
      operator: lsGet('sto_username', '') || appState.config.username || appState.auth.username || '',
      isShared: false,
      status: 'final',
      cutOffAt: finCfg.cutOffAt || '',
      periodId: finCfg.periodId || '',
      samplingType: finCfg.samplingType || (document.querySelector('input[name="sampling-mode"]:checked')?.value || 'full'),
      zoneFilter: finCfg.zoneFilter || '',
      includeZeroStock: finCfg.includeZeroStock,
      requireTag: !!finCfg.requireTag,
      samplingPercent: finCfg.samplingPercent,
      totalMasterCount: finCfg.totalMasterCount,
      tolerancePercent: finTol,
      updatedAt: data.savedAt || new Date().toISOString()
    };
    playTxSound('done', 'finish-solo');
    renderSamplingResult(data.savedAt || undefined);
  } else if (data && data.tooLarge) {
    showToast('Sesi terlalu besar untuk disimpan ke server. Progres aman di HP. Hubungi admin sebelum menutup aplikasi.', 'error');
  } else if (data && data.busy) {
    showToast('Server sedang sibuk. Status selesai akan dikirim otomatis begitu server siap.', 'info');
  } else if (!(data && data.authExpired)) {
    showToast('Belum tersimpan ke server (offline?). Progres aman di HP, coba "Selesai STO" lagi saat sinyal ada.', 'error');
  }
  if (btn) { btn.disabled = false; btn.innerHTML = `<svg class="ic" viewBox="0 0 24 24"><path d="M8 12.5l2.7 2.7L16.5 9"/></svg>Selesai STO`; }
}

// ====== OFFLINE BARCODE & QR SCANNER (ANDROID CHROME / BARCODEDETECTOR) ======
const SCAN_FORMATS = ['code_128', 'ean_13', 'qr_code'];
const _scanState = {
  open: false,
  seq: 0,
  target: 'list',
  stream: null,
  track: null,
  detector: null,
  timerId: 0,
  detecting: false,
  starting: false,
  torchOn: false,
  torchSupported: false,
  lastRaw: '',
  lastAt: 0
};

function normalizeScannedCode(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function setScanStatus(msg, tone) {
  const el = $id('scan-status');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'scan-status' + (tone ? ' is-' + tone : '');
}

function setScanPlaceholder(show, msg) {
  const ph = $id('scan-placeholder');
  const txt = $id('scan-placeholder-text');
  if (ph) ph.hidden = !show;
  if (txt && msg !== undefined) txt.textContent = msg;
}

function syncScanBeepUi() {
  const on = typeof isSoundEnabled === 'function' ? isSoundEnabled() : true;
  const btn = $id('scan-beep-btn');
  const lbl = $id('scan-beep-label');
  if (btn) {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('is-active', on);
  }
  if (lbl) lbl.textContent = on ? 'Bunyi: Aktif' : 'Bunyi: Senyap';
}

function syncScanTorchUi() {
  const btn = $id('scan-torch-btn');
  const lbl = $id('scan-torch-label');
  if (!btn) return;
  btn.disabled = !_scanState.torchSupported;
  btn.setAttribute('aria-pressed', _scanState.torchOn ? 'true' : 'false');
  btn.classList.toggle('is-active', _scanState.torchOn);
  if (lbl) lbl.textContent = _scanState.torchOn ? 'Lampu: Nyala' : 'Lampu';
}

function toggleScanBeep() {
  if (typeof isSoundEnabled === 'function' && typeof setSoundEnabled === 'function') {
    setSoundEnabled(!isSoundEnabled(), true);
  }
  syncScanBeepUi();
}

async function toggleScanTorch() {
  const track = _scanState.track;
  if (!track || !_scanState.torchSupported || typeof track.applyConstraints !== 'function') return;
  const next = !_scanState.torchOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: next }] });
    _scanState.torchOn = next;
    syncScanTorchUi();
  } catch (e) {
    reportLocalError('scan_torch', e);
    setScanStatus('Lampu kilat tidak dapat diaktifkan pada perangkat ini.', 'warn');
  }
}

function stopScanCamera() {
  if (_scanState.timerId) {
    clearTimeout(_scanState.timerId);
    _scanState.timerId = 0;
  }
  _scanState.detecting = false;
  _scanState.starting = false;
  const track = _scanState.track;
  if (track && _scanState.torchOn && typeof track.applyConstraints === 'function') {
    try { track.applyConstraints({ advanced: [{ torch: false }] }); } catch (e) { reportLocalError('scan_torch_off', e); }
  }
  if (_scanState.stream && typeof _scanState.stream.getTracks === 'function') {
    _scanState.stream.getTracks().forEach(t => {
      try { t.stop(); } catch (e) { reportLocalError('scan_track_stop', e); }
    });
  }
  _scanState.stream = null;
  _scanState.track = null;
  _scanState.torchOn = false;
  _scanState.torchSupported = false;
  const vid = $id('scan-video');
  if (vid) {
    try { vid.pause(); } catch (e) { reportLocalError('scan_video_pause', e); }
    vid.srcObject = null;
  }
  syncScanTorchUi();
}

function findScannedRowMatches(rows, code) {
  const q = normalizeScannedCode(code).toLowerCase();
  if (!q) return { tagMatches: [], exactCodeIndices: [], partialIndices: [] };
  const tagMatches = typeof findRowsByTagQuery === 'function' ? findRowsByTagQuery(rows, q, false) : [];
  const exactCodeIndices = [];
  const partialIndices = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const mc = String(r['Material Code'] || '').trim().toLowerCase();
    const mn = String(r['Material Name'] || '').trim().toLowerCase();
    const lok = String(r['Lokasi'] || '').trim().toLowerCase();
    const tag = String(r.tagNo || '').trim().toLowerCase();
    if (mc && mc === q) {
      exactCodeIndices.push(i);
    } else if ((mc && mc.includes(q)) || (mn && mn.includes(q)) || (lok && lok.includes(q)) || (tag && tag.includes(q))) {
      partialIndices.push(i);
    }
  }
  return { tagMatches, exactCodeIndices, partialIndices };
}

function _scanFeedback(hit) {
  if (hit) {
    hapticTap(16);
    if (typeof playTxSound === 'function') playTxSound('count', 'scan-hit');
  } else {
    hapticTap(30);
    if (typeof playTxSound === 'function') playTxSound('warn', 'scan-miss');
  }
}

function applyScannedCode(rawCode, targetMode) {
  const code = normalizeScannedCode(rawCode);
  if (!code) return { ok: false, reason: 'empty' };
  const mode = targetMode || (walkMode ? 'walk' : 'list');
  const rows = appState.rows || [];
  const q = code.toLowerCase();

  const { tagMatches, exactCodeIndices, partialIndices } = findScannedRowMatches(rows, code);
  const qNorm = normalizeTagKey(code);
  const exactTagMatch = tagMatches.find(m => Array.isArray(m.tags) && m.tags.some(t => String(t || '').trim().toLowerCase() === q || (qNorm && normalizeTagKey(t) === qNorm)))
    || (tagMatches.length === 1 ? tagMatches[0] : null);

  if (mode === 'walk' || walkMode) {
    if (exactTagMatch) {
      _scanFeedback(true);
      jumpToTagRow(exactTagMatch.idx);
      showToast(`Tag ditemukan: ${code}`, 'info', { key: 'scan', duration: 1800 });
      return { ok: true, action: 'open-tag', idx: exactTagMatch.idx, code };
    }
    walkSel = null;
    renderWalkEntry();
    const wkEl = $id('wk-q');
    if (wkEl) wkEl.value = code;
    walkSearch();
    if (walkSel) {
      _scanFeedback(true);
      showToast(`Item dibuka: ${walkSel.code || code}`, 'info', { key: 'scan', duration: 1800 });
      return { ok: true, action: 'open-item', code: walkSel.code || code };
    }
    if (_walkSug && _walkSug.length === 1) {
      walkPick(0);
      _scanFeedback(true);
      showToast(`Item dibuka: ${walkSel ? walkSel.code : code}`, 'info', { key: 'scan', duration: 1800 });
      return { ok: true, action: 'open-item', code: walkSel ? walkSel.code : code };
    }
    if (_walkSug && _walkSug.length > 1) {
      _scanFeedback(true);
      showToast(`Ditemukan ${_walkSug.length} hasil — pilih item di bawah`, 'info', { key: 'scan', duration: 2400 });
      return { ok: true, action: 'search', count: _walkSug.length, code };
    }
    _scanFeedback(false);
    if (wkEl) { try { wkEl.focus(); } catch (e) { reportLocalError('scan_walk_focus', e); } }
    showToast(`Kode "${code}" tidak ditemukan di sesi ini`, 'warn', { key: 'scan', duration: 2800 });
    return { ok: false, reason: 'not-found', code };
  }

  // Mode Daftar
  const sEl = $id('smp-search');
  const lEl = $id('smp-filter-lokasi');
  const kEl = $id('smp-filter-kategori');
  const hasAnyHit = !!(exactTagMatch || exactCodeIndices.length || partialIndices.length);
  let filterCleared = false;
  if (sEl) sEl.value = code;
  if (hasAnyHit) {
    if (lEl && lEl.value) { lEl.value = ''; filterCleared = true; }
    if (kEl && kEl.value) { kEl.value = ''; filterCleared = true; }
    if (smpStatusFilter !== 'all') { smpStatusFilter = 'all'; filterCleared = true; }
  }
  const fNote = filterCleared ? ' (filter aktif dibuka)' : '';
  smpRenderLimit = SMP_PAGE;

  if (exactTagMatch) {
    _scanFeedback(true);
    jumpToTagRow(exactTagMatch.idx);
    showToast(`Tag ditemukan: ${code}${fNote}`, 'info', { key: 'scan', duration: 2000 });
    return { ok: true, action: 'open-tag', idx: exactTagMatch.idx, code, filterCleared };
  }
  if (exactCodeIndices.length > 0) {
    const pickIdx = exactCodeIndices.find(i => !hasStokValue(rows[i].stokFisik)) ?? exactCodeIndices[0];
    _scanFeedback(true);
    jumpToTagRow(pickIdx);
    showToast(`Item dibuka: ${rows[pickIdx]['Material Code'] || code}${fNote}`, 'info', { key: 'scan', duration: 2000 });
    return { ok: true, action: 'open-item', idx: pickIdx, code, filterCleared };
  }
  if (partialIndices.length === 1) {
    _scanFeedback(true);
    jumpToTagRow(partialIndices[0]);
    showToast(`Item dibuka: ${rows[partialIndices[0]]['Material Code'] || code}${fNote}`, 'info', { key: 'scan', duration: 2000 });
    return { ok: true, action: 'open-item', idx: partialIndices[0], code, filterCleared };
  }

  renderSamplingList();
  if (partialIndices.length > 1) {
    _scanFeedback(true);
    showToast(`Ditemukan ${partialIndices.length} baris untuk "${code}"${fNote}`, 'info', { key: 'scan', duration: 2400 });
    return { ok: true, action: 'search', count: partialIndices.length, code, filterCleared };
  }
  _scanFeedback(false);
  showToast(`Kode "${code}" tidak ditemukan di sesi ini`, 'warn', { key: 'scan', duration: 2800 });
  return { ok: false, reason: 'not-found', code, filterCleared: false };
}

function _scheduleScanFrame() {
  if (!_scanState.open || !_scanState.detector || !_scanState.stream) return;
  const seq = _scanState.seq;
  _scanState.timerId = setTimeout(async () => {
    if (!_scanState.open || _scanState.seq !== seq || _scanState.detecting) return;
    const vid = $id('scan-video');
    if (!vid || vid.readyState < 2) {
      _scheduleScanFrame();
      return;
    }
    _scanState.detecting = true;
    try {
      const codes = await _scanState.detector.detect(vid);
      if (!_scanState.open || _scanState.seq !== seq) return;
      if (Array.isArray(codes) && codes.length) {
        const hit = codes.find(c => c && normalizeScannedCode(c.rawValue));
        if (hit) {
          const raw = normalizeScannedCode(hit.rawValue);
          const now = Date.now();
          if (raw && !(raw === _scanState.lastRaw && (now - _scanState.lastAt) < 1200)) {
            _scanState.lastRaw = raw;
            _scanState.lastAt = now;
            const target = _scanState.target;
            closeScanModal();
            applyScannedCode(raw, target);
            return;
          }
        }
      }
    } catch (e) {
      reportLocalError('scan_detect', e);
    } finally {
      _scanState.detecting = false;
    }
    _scheduleScanFrame();
  }, 140);
}

async function _buildBarcodeDetector() {
  if (typeof BarcodeDetector === 'undefined') return null;
  let formats = SCAN_FORMATS.slice();
  if (typeof BarcodeDetector.getSupportedFormats === 'function') {
    try {
      const supported = await BarcodeDetector.getSupportedFormats();
      if (Array.isArray(supported) && supported.length) {
        const filtered = SCAN_FORMATS.filter(f => supported.includes(f));
        if (filtered.length) formats = filtered;
      }
    } catch (e) {
      reportLocalError('scan_formats', e);
    }
  }
  return new BarcodeDetector({ formats });
}

async function startScanCamera() {
  if (!_scanState.open || _scanState.starting) return;
  stopScanCamera();
  const seq = ++_scanState.seq;
  const retryBtn = $id('scan-retry-btn');
  if (retryBtn) retryBtn.hidden = true;

  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    setScanPlaceholder(true, 'Kamera tidak tersedia');
    setScanStatus('Browser tidak mendukung kamera. Gunakan Input Manual atau Scanner Bluetooth di bawah.', 'warn');
    $id('scan-manual-input')?.focus();
    return;
  }

  _scanState.starting = true;
  let detector = null;
  try {
    detector = await _buildBarcodeDetector();
  } catch (e) {
    reportLocalError('scan_detector_init', e);
  }
  if (!_scanState.open || _scanState.seq !== seq) {
    _scanState.starting = false;
    return;
  }
  if (!detector) {
    _scanState.starting = false;
    setScanPlaceholder(true, 'BarcodeDetector tidak tersedia');
    setScanStatus('Pemindai kamera bawaan aktif di Android Chrome. Gunakan Input Manual atau Scanner Bluetooth di bawah.', 'warn');
    $id('scan-manual-input')?.focus();
    return;
  }

  setScanPlaceholder(true, 'Membuka kamera...');
  setScanStatus('Meminta akses kamera belakang...', '');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });
    if (!_scanState.open || _scanState.seq !== seq) {
      if (stream && typeof stream.getTracks === 'function') stream.getTracks().forEach(t => t.stop());
      _scanState.starting = false;
      return;
    }
    const vid = $id('scan-video');
    if (vid) {
      vid.srcObject = stream;
      try { await vid.play(); } catch (e) { reportLocalError('scan_video_play', e); }
    }
    if (!_scanState.open || _scanState.seq !== seq) {
      if (stream && typeof stream.getTracks === 'function') stream.getTracks().forEach(t => t.stop());
      _scanState.starting = false;
      return;
    }
    const track = stream.getVideoTracks()[0] || null;
    let torchSupported = false;
    if (track && typeof track.getCapabilities === 'function') {
      try {
        const caps = track.getCapabilities();
        torchSupported = !!(caps && caps.torch);
      } catch (e) {
        reportLocalError('scan_torch_caps', e);
      }
    }
    _scanState.stream = stream;
    _scanState.track = track;
    _scanState.detector = detector;
    _scanState.torchSupported = torchSupported;
    _scanState.torchOn = false;
    _scanState.starting = false;
    syncScanTorchUi();
    setScanPlaceholder(false);
    setScanStatus('Arahkan kamera ke barcode Code 128, EAN-13, atau QR Code.', 'ok');
    _scheduleScanFrame();
  } catch (e) {
    if (_scanState.seq !== seq) return;
    _scanState.starting = false;
    reportLocalError('scan_camera_start', e);
    const errName = e && e.name ? e.name : '';
    let msg = 'Kamera gagal dibuka. Gunakan Input Manual atau Scanner Bluetooth di bawah.';
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      msg = 'Izin kamera ditolak. Aktifkan izin kamera di browser atau gunakan Input Manual.';
    } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      msg = 'Kamera tidak ditemukan pada perangkat ini. Gunakan Input Manual atau Scanner Bluetooth.';
    } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
      msg = 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu ketuk Coba Lagi.';
    }
    setScanPlaceholder(true, 'Kamera tidak aktif');
    setScanStatus(msg, 'err');
    if (retryBtn) retryBtn.hidden = false;
    $id('scan-manual-input')?.focus();
  }
}

function openScanModal(target) {
  const modal = $id('modal-scanner');
  if (!modal) return;
  if (typeof unlockTxAudio === 'function' && isSoundEnabled()) unlockTxAudio(true);
  _scanState.seq++;
  _scanState.target = target === 'walk' ? 'walk' : (target === 'list' ? 'list' : (walkMode ? 'walk' : 'list'));
  _scanState.open = true;
  _scanState.lastRaw = '';
  _scanState.lastAt = 0;
  const manual = $id('scan-manual-input');
  if (manual) manual.value = '';
  syncScanBeepUi();
  syncScanTorchUi();
  modal.classList.add('open');
  if (typeof resetModalScroll === 'function') resetModalScroll('modal-scanner');
  if (typeof focusModalOnOpen === 'function') focusModalOnOpen('modal-scanner', '.modal-close');
  startScanCamera();
}

function closeScanModal() {
  const modal = $id('modal-scanner');
  const wasOpen = _scanState.open || !!(modal && modal.classList && modal.classList.contains('open'));
  const hadCamera = !!(_scanState.stream || _scanState.timerId || _scanState.starting);
  if (!wasOpen && !hadCamera) return;
  _scanState.seq++;
  _scanState.open = false;
  stopScanCamera();
  if (wasOpen && modal) {
    modal.classList.remove('open');
    if (typeof restoreModalFocus === 'function') restoreModalFocus('modal-scanner');
  }
  if (typeof unlockTxAudio === 'function' && isSoundEnabled()) unlockTxAudio(false);
}

function submitScanManual() {
  const inp = $id('scan-manual-input');
  const code = normalizeScannedCode(inp ? inp.value : '');
  if (!code) {
    setScanStatus('Ketik atau pindai kode terlebih dahulu.', 'warn');
    if (inp) inp.focus();
    return;
  }
  const target = _scanState.target;
  closeScanModal();
  applyScannedCode(code, target);
}


