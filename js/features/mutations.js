// ====== BUKU MUTASI HARIAN (IN / OUT / MOVE / REJECT) & KARTU STOK ======
const MUT_TYPES = {
  IN: { label: 'Masuk', badge: 'Masuk (+)', cls: 'ok', sign: '+' },
  OUT: { label: 'Keluar', badge: 'Keluar (-)', cls: 'info', sign: '-' },
  MOVE: { label: 'Pindah Rak', badge: 'Pindah Rak', cls: 'warn', sign: '↔' },
  REJECT: { label: 'Rusak / Retur', badge: 'Rusak / Retur', cls: 'bad', sign: '-' }
};

const MUT_REASONS = {
  IN: ['Penerimaan PO / Supplier', 'Retur Pelanggan Baik', 'Temuan Lebih / Penyesuaian', 'Lainnya'],
  OUT: ['Pemakaian Produksi / Teknisi', 'Pengiriman / Penjualan', 'Pemakaian Internal', 'Lainnya'],
  MOVE: ['Penataan Rak', 'Konsolidasi Batch', 'Pindah ke Area Siap Pakai', 'Lainnya'],
  REJECT: ['Rusak / Cacat Fisik', 'Kedaluwarsa / Karantina', 'Retur ke Supplier', 'Lainnya']
};

const _mutState = {
  sheetName: '',
  warehouseName: '',
  loading: false,
  saving: false,
  syncing: false,
  offline: false,
  masterRows: [],
  mutations: [],
  activePeriod: null,
  periods: [],
  projection: null,
  formType: 'IN',
  skuQuery: '',
  manualMode: false,
  code: '',
  name: '',
  spek: '',
  kategori: '',
  unit: 'Pcs',
  batch: '',
  fromLokasi: '',
  toLokasi: '',
  qty: '',
  refNo: '',
  reason: '',
  note: '',
  showExtra: false,
  filterType: 'ALL',
  filterStatus: 'ACTIVE',
  filterQuery: '',
  filterFromDate: '',
  filterToDate: '',
  showSummary: false,
  showAllLogs: false,
  lastLoadedAt: 0,
  rejectedList: [],
  truncated: false,
  totalAvailable: 0
};

let _stockCardCtx = null;

function mutLastLocKey(sheetName) {
  return `sto_mut_last_loc_${String(sheetName || '').trim()}`;
}

function getMutLastLoc(sheetName) {
  if (!sheetName) return '';
  return lsGet(mutLastLocKey(sheetName), '');
}

function setMutLastLoc(sheetName, loc) {
  if (!sheetName || !loc) return;
  lsSet(mutLastLocKey(sheetName), String(loc).trim());
}

function canVoidMutationRecord(m) {
  if (!m || String(m.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') return false;
  if (appState.auth && appState.auth.role === 'admin') return true;
  const me = String((appState.auth && appState.auth.username) || appState.config.username || '').trim().toLowerCase();
  const creator = String(m.createdBy || '').trim().toLowerCase();
  return !!(me && creator && me === creator);
}

function rebuildMutProjection() {
  _mutState.projection = typeof buildProjectedLedgerMap === 'function'
    ? buildProjectedLedgerMap(_mutState.masterRows, _mutState.mutations, {
        sheetName: _mutState.sheetName,
        periodId: _mutState.activePeriod ? _mutState.activePeriod.periodId : ''
      })
    : null;
}

async function loadMutasiMasterFallback(sheetName) {
  if (typeof fetchAllMasterRows === 'function') {
    const res = await fetchAllMasterRows(sheetName);
    if (res && res.ok && Array.isArray(res.rows)) return res.rows;
  }
  if (typeof StoMasterCache !== 'undefined') {
    const cached = await StoMasterCache.get(sheetName);
    if (cached && Array.isArray(cached.rows)) return cached.rows;
  }
  return [];
}

async function enterMutasiPage(opts) {
  if (!appState.auth || appState.auth.role !== 'admin') {
    if (typeof showPage === 'function') showPage('page-home');
    return;
  }
  const o = opts || {};
  const acc = appState.currentAccount;
  const root = document.getElementById('mut-root');
  if (!root) return;

  if (!acc || !acc.sheetName) {
    _mutState.sheetName = '';
    _mutState.warehouseName = '';
    if (typeof isWarehouseBootSyncing === 'function' && isWarehouseBootSyncing()) {
      root.innerHTML = renderSkeletonCards(3, 'list');
      return;
    }
    root.innerHTML = renderEmptyState({
      icon: SVG.box,
      title: 'Pilih Gudang Terlebih Dahulu',
      desc: 'Buku mutasi harian terikat ke gudang aktif agar stok masuk, keluar, dan pindah rak langsung terhitung di STO.',
      btnText: 'Pilih Gudang',
      btnPage: 'page-accounts'
    });
    return;
  }

  const changedWh = _mutState.sheetName !== acc.sheetName;
  _mutState.sheetName = acc.sheetName;
  _mutState.warehouseName = acc.name || acc.sheetName;
  if (changedWh) {
    const lastLoc = getMutLastLoc(acc.sheetName);
    _mutState.fromLokasi = lastLoc || '';
    _mutState.toLokasi = lastLoc || '';
    _mutState.code = '';
    _mutState.name = '';
    _mutState.skuQuery = '';
    _mutState.qty = '';
    _mutState.showAllLogs = false;
  }

  await loadMutasiData({ force: !!o.force, silent: false });
}

async function loadMutasiData(opts) {
  const o = opts || {};
  const acc = appState.currentAccount;
  if (!acc || !acc.sheetName) return;
  const sheetName = acc.sheetName;

  if (!o.silent) {
    _mutState.loading = true;
    renderMutasiPage();
  }

  try {
    const [masterRows, mutRes, perRes] = await Promise.all([
      loadMutasiMasterFallback(sheetName),
      fetchWarehouseMutations(sheetName, { activeOnly: false, status: 'ALL', skipFlush: !!o.skipFlush }),
      typeof fetchWarehousePeriods === 'function' ? fetchWarehousePeriods(sheetName) : Promise.resolve({ ok: false, periods: [] })
    ]);
    _mutState.masterRows = masterRows;
    _mutState.mutations = (mutRes && Array.isArray(mutRes.mutations)) ? mutRes.mutations : [];
    _mutState.activePeriod = (mutRes && mutRes.activePeriod) || (perRes && perRes.activePeriod) || null;
    _mutState.periods = (perRes && Array.isArray(perRes.periods)) ? perRes.periods : [];
    _mutState.offline = !!(mutRes && mutRes.offline);
    _mutState.truncated = !!(mutRes && mutRes.truncated);
    _mutState.totalAvailable = Number((mutRes && mutRes.totalAvailable !== undefined) ? mutRes.totalAvailable : _mutState.mutations.length);
    _mutState.rejectedList = (typeof StoLedgerDB !== 'undefined' && typeof StoLedgerDB.getRejectedMutations === 'function')
      ? await StoLedgerDB.getRejectedMutations(sheetName)
      : [];
    _mutState.lastLoadedAt = Date.now();
    if (!_mutState.fromLokasi && masterRows.length) {
      const defLoc = getMutLastLoc(sheetName) || String(masterRows[0]['Lokasi'] || '').trim();
      if (_mutState.formType === 'IN') _mutState.toLokasi = defLoc;
      else _mutState.fromLokasi = defLoc;
    }
    rebuildMutProjection();
  } catch (e) {
    reportLocalError('mutasi_load', e);
  } finally {
    _mutState.loading = false;
    renderMutasiPage();
  }
}

function getMutCatalogItems() {
  const map = new Map();
  const addEntry = (code, name, spek, kategori, unit, batch, lokasi) => {
    const c = String(code || '').trim();
    if (!c) return;
    const k = normProjKey(c);
    if (!map.has(k)) {
      map.set(k, {
        code: c,
        name: String(name || '').trim(),
        spek: String(spek || '').trim(),
        kategori: String(kategori || '').trim(),
        unit: String(unit || '').trim() || 'Pcs',
        batches: new Set(),
        locations: new Set()
      });
    }
    const rec = map.get(k);
    if (!rec.name && name) rec.name = String(name).trim();
    if (!rec.spek && spek) rec.spek = String(spek).trim();
    if (!rec.kategori && kategori) rec.kategori = String(kategori).trim();
    if (batch) rec.batches.add(String(batch).trim());
    if (lokasi) rec.locations.add(String(lokasi).trim());
  };

  (_mutState.masterRows || []).forEach(r => {
    addEntry(r['Material Code'], r['Material Name'], r['Spesifikasi'], r['Kategori'], r['Unit'], r['Batch'], r['Lokasi']);
  });
  (_mutState.mutations || []).forEach(m => {
    if (!isMutationActive(m)) return;
    addEntry(m.code, m.name, m.spek, m.kategori, m.unit, m.batch, m.toLokasi || m.fromLokasi);
  });

  return [...map.values()].map(x => ({
    code: x.code,
    name: x.name,
    spek: x.spek,
    kategori: x.kategori,
    unit: x.unit,
    batches: [...x.batches],
    locations: [...x.locations]
  }));
}

function getAllKnownLocations() {
  const set = new Set();
  (_mutState.masterRows || []).forEach(r => {
    const l = String(r['Lokasi'] || '').trim();
    if (l) set.add(l);
  });
  (_mutState.mutations || []).forEach(m => {
    if (m.fromLokasi) set.add(String(m.fromLokasi).trim());
    if (m.toLokasi) set.add(String(m.toLokasi).trim());
  });
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function getBinBalancePreview(code, batch, lokasi) {
  if (!code || !lokasi || !_mutState.projection) return null;
  const exactKey = binCompositeKey(code, batch || '', lokasi);
  if (exactKey && _mutState.projection.binMap.has(exactKey)) {
    return _mutState.projection.binMap.get(exactKey);
  }
  const codeLow = normProjKey(code);
  const locLow = normProjKey(lokasi);
  let matched = null;
  _mutState.projection.binMap.forEach(b => {
    if (normProjKey(b.code) === codeLow && normProjKey(b.lokasi) === locLow && !batch) {
      if (!matched) matched = b;
    }
  });
  return matched;
}

function selectMutItem(code) {
  const catalog = getMutCatalogItems();
  const hit = catalog.find(x => normProjKey(x.code) === normProjKey(code));
  if (!hit) return;
  _mutState.manualMode = false;
  _mutState.code = hit.code;
  _mutState.name = hit.name;
  _mutState.spek = hit.spek;
  _mutState.kategori = hit.kategori;
  _mutState.unit = hit.unit || 'Pcs';
  _mutState.skuQuery = `${hit.code} — ${hit.name}`;
  if (hit.batches.length === 1) _mutState.batch = hit.batches[0];
  else _mutState.batch = '';

  const fallbackLoc = getMutLastLoc(_mutState.sheetName) || hit.locations[0] || '';
  if (_mutState.formType === 'IN') {
    _mutState.toLokasi = hit.locations[0] || fallbackLoc;
  } else if (_mutState.formType === 'MOVE') {
    _mutState.fromLokasi = hit.locations[0] || fallbackLoc;
    if (_mutState.toLokasi === _mutState.fromLokasi) _mutState.toLokasi = '';
  } else {
    _mutState.fromLokasi = hit.locations[0] || fallbackLoc;
  }
  renderMutasiPage();
  const qtyEl = document.getElementById('mut-qty');
  if (qtyEl) qtyEl.focus();
}

function clearMutSelection() {
  _mutState.code = '';
  _mutState.name = '';
  _mutState.spek = '';
  _mutState.kategori = '';
  _mutState.unit = 'Pcs';
  _mutState.batch = '';
  _mutState.skuQuery = '';
  _mutState.manualMode = false;
  renderMutasiPage();
  const inp = document.getElementById('mut-sku-search');
  if (inp) inp.focus();
}

function toggleMutManualMode(on) {
  _mutState.manualMode = (on !== undefined) ? !!on : !_mutState.manualMode;
  if (_mutState.manualMode) {
    _mutState.formType = 'IN';
    if (_mutState.skuQuery && !_mutState.code) _mutState.code = _mutState.skuQuery.trim().toUpperCase();
  }
  renderMutasiPage();
}

function setMutFormType(typ) {
  if (!MUT_TYPES[typ]) return;
  const prevType = _mutState.formType;
  _mutState.formType = typ;
  if (typ !== 'IN' && _mutState.manualMode) _mutState.manualMode = false;
  if (typ === 'IN' && !_mutState.toLokasi && _mutState.fromLokasi) {
    _mutState.toLokasi = _mutState.fromLokasi;
  } else if ((typ === 'OUT' || typ === 'REJECT') && !_mutState.fromLokasi && _mutState.toLokasi) {
    _mutState.fromLokasi = _mutState.toLokasi;
  } else if (typ === 'MOVE' && prevType === 'IN' && !_mutState.fromLokasi && _mutState.toLokasi) {
    _mutState.fromLokasi = _mutState.toLokasi;
    _mutState.toLokasi = '';
  }
  _mutState.reason = '';
  renderMutasiPage();
}

function onMutInputChange(field, val) {
  if (field === 'skuQuery') {
    _mutState.skuQuery = val;
    updateMutSearchDropdown();
    return;
  }
  if (field === 'filterQuery') {
    _mutState.filterQuery = val;
    renderMutasiActivitySection();
    return;
  }
  if (field in _mutState) {
    _mutState[field] = val;
  }
  if (field === 'qty' || field === 'fromLokasi' || field === 'toLokasi' || field === 'batch') {
    updateMutBalancePreviewBox();
  }
}

function closeMutSkuDropdown() {
  const box = document.getElementById('mut-sku-results');
  if (!box) return;
  box.innerHTML = '';
  box.style.display = 'none';
}

function updateMutSearchDropdown() {
  const box = document.getElementById('mut-sku-results');
  if (!box) return;
  const q = String(_mutState.skuQuery || '').trim().toLowerCase();
  if (!q || (_mutState.code && q === `${_mutState.code} — ${_mutState.name}`.toLowerCase())) {
    box.innerHTML = '';
    box.style.display = 'none';
    return;
  }
  const catalog = getMutCatalogItems();
  const hits = catalog.filter(it =>
    it.code.toLowerCase().includes(q) ||
    it.name.toLowerCase().includes(q) ||
    it.spek.toLowerCase().includes(q) ||
    it.kategori.toLowerCase().includes(q)
  ).slice(0, 8);

  const esc = escapeHtml;
  const rowsHtml = hits.map(it => {
    const locsTx = it.locations.slice(0, 2).join(', ') + (it.locations.length > 2 ? ` +${it.locations.length - 2}` : '');
    return `<button type="button" class="mut-search-item" data-act="mut-pick-sku" data-code="${esc(it.code)}">
      <div class="mut-search-main">
        <span class="mut-search-code">${esc(it.code)}</span>
        <span class="mut-search-name">${esc(it.name || '-')}</span>
      </div>
      <div class="mut-search-sub">${it.spek ? esc(it.spek) + ' · ' : ''}${locsTx ? 'Rak: ' + esc(locsTx) : 'Belum ada rak'} · ${esc(it.unit)}</div>
    </button>`;
  }).join('');

  box.innerHTML = rowsHtml + `
    <button type="button" class="mut-search-item is-new" data-act="mut-toggle-manual">
      <div class="mut-search-main"><span>+ Catat sebagai barang baru (belum ada di master)</span></div>
      <div class="mut-search-sub">Pakai Kode/Nama: "${esc(_mutState.skuQuery.trim())}"</div>
    </button>`;
  box.style.display = 'block';
}

function buildBalancePreviewHtml() {
  const typ = _mutState.formType;
  const qty = Number(_mutState.qty) || 0;
  const code = _mutState.code.trim();
  if (!code) return '';

  const esc = escapeHtml;
  const checkBin = (typ === 'IN') ? _mutState.toLokasi.trim() : _mutState.fromLokasi.trim();
  if (!checkBin) return '';

  const bin = getBinBalancePreview(code, _mutState.batch.trim(), checkBin);
  const curProj = bin ? bin.projectedQty : 0;
  const delta = typ === 'IN' ? qty : -qty;
  const afterProj = curProj + delta;
  const warnNeg = (typ !== 'IN' && qty > 0 && afterProj < 0);

  let moveToHtml = '';
  if (typ === 'MOVE' && _mutState.toLokasi.trim()) {
    const destBin = getBinBalancePreview(code, _mutState.batch.trim(), _mutState.toLokasi.trim());
    const destCur = destBin ? destBin.projectedQty : 0;
    moveToHtml = ` · Rak tujuan (${esc(_mutState.toLokasi.trim())}): <b class="tnum">${fmtNumId(destCur)}</b> → <b class="tnum" style="color:var(--green)">${fmtNumId(destCur + qty)}</b>`;
  }

  return `
    <div class="mut-bal-box ${warnNeg ? 'is-warn' : ''}">
      <div class="mut-bal-line">
        <span>Stok proyeksi di <b>${esc(checkBin)}</b>: <b class="tnum">${fmtNumId(curProj)}</b> ${esc(_mutState.unit)}${qty > 0 ? ` → <b class="tnum">${fmtNumId(afterProj)}</b> ${esc(_mutState.unit)}` : ''}${moveToHtml}</span>
      </div>
      ${warnNeg ? `<div class="mut-bal-warn">${SVG.warn} Jumlah melebihi stok proyeksi di rak ini (menjadi <b>${fmtNumId(afterProj)}</b>). Pilih <b>Alasan</b> di detail tambahan sebelum menyimpan.</div>` : ''}
    </div>`;
}

function updateMutBalancePreviewBox() {
  const el = document.getElementById('mut-bal-preview');
  if (el) el.innerHTML = buildBalancePreviewHtml();
}

async function submitMutasiForm() {
  if (_mutState.saving) return;
  const acc = appState.currentAccount;
  if (!acc || !acc.sheetName) {
    showToast('Pilih gudang terlebih dahulu', 'error');
    return;
  }

  const typ = _mutState.formType;
  const code = _mutState.code.trim();
  const name = _mutState.name.trim() || code;
  const qty = Number(_mutState.qty);
  const fromLokasi = _mutState.fromLokasi.trim();
  const toLokasi = _mutState.toLokasi.trim();

  if (!code) {
    showToast('Pilih atau isi Kode Material terlebih dahulu', 'error');
    document.getElementById('mut-sku-search')?.focus();
    return;
  }
  if (!isFinite(qty) || qty <= 0) {
    showToast('Masukkan jumlah (Qty) lebih dari 0', 'error');
    document.getElementById('mut-qty')?.focus();
    return;
  }
  if (typ === 'IN' && !toLokasi) {
    showToast('Isi Lokasi Rak tujuan barang masuk', 'error');
    document.getElementById('mut-to-lok')?.focus();
    return;
  }
  if ((typ === 'OUT' || typ === 'REJECT') && !fromLokasi) {
    showToast('Isi Lokasi Rak asal barang', 'error');
    document.getElementById('mut-from-lok')?.focus();
    return;
  }
  if (typ === 'MOVE') {
    if (!fromLokasi || !toLokasi) {
      showToast('Isi Rak Asal dan Rak Tujuan untuk Pindah Rak', 'error');
      return;
    }
    if (normProjKey(fromLokasi) === normProjKey(toLokasi)) {
      showToast('Rak Asal dan Rak Tujuan tidak boleh sama', 'error');
      return;
    }
  }
  if (typ === 'OUT' || typ === 'REJECT') {
    const bin = getBinBalancePreview(code, _mutState.batch.trim(), fromLokasi);
    const curProj = bin ? bin.projectedQty : 0;
    if ((curProj - qty) < 0 && !_mutState.reason.trim()) {
      _mutState.showExtra = true;
      renderMutasiPage();
      document.getElementById('mut-reason')?.focus();
      showToast('Stok proyeksi di rak menjadi minus — pilih Alasan terlebih dahulu', 'error');
      return;
    }
  }

  const nowIso = new Date().toISOString();
  const creator = (appState.auth && appState.auth.username) || appState.config.username || 'operator';
  const entry = {
    mutId: generateMutationId(),
    periodId: _mutState.activePeriod ? _mutState.activePeriod.periodId : '',
    sheetName: acc.sheetName,
    effectiveAt: nowIso,
    createdAt: nowIso,
    createdBy: creator,
    type: typ,
    code,
    name,
    spek: _mutState.spek.trim(),
    kategori: _mutState.kategori.trim(),
    batch: _mutState.batch.trim(),
    fromLokasi: typ === 'IN' ? '' : fromLokasi,
    toLokasi: (typ === 'OUT' || typ === 'REJECT') ? '' : toLokasi,
    qty,
    unit: _mutState.unit.trim() || 'Pcs',
    refNo: _mutState.refNo.trim(),
    reason: _mutState.reason.trim(),
    note: _mutState.note.trim(),
    status: 'ACTIVE',
    _pendingSync: true
  };

  _mutState.saving = true;
  renderMutasiPage();
  if (typeof unlockTxAudio === 'function' && typeof isSoundEnabled === 'function' && isSoundEnabled()) unlockTxAudio();
  try {
    if (typeof StoLedgerDB !== 'undefined') {
      await StoLedgerDB.enqueueMutation(entry);
    }
    setMutLastLoc(acc.sheetName, toLokasi || fromLokasi);
    _mutState.mutations = _mergeLocalMutations(_mutState.mutations, [entry]);
    rebuildMutProjection();

    _mutState.qty = '';
    _mutState.refNo = '';
    _mutState.note = '';
    _mutState.reason = '';
    showToast(`${MUT_TYPES[typ].label} ${fmtNumId(qty)} ${entry.unit} disimpan`, 'success', { key: 'mut-tx', duration: 2200 });
    if (typeof playTxSound === 'function') playTxSound('done', 'mut-save');
    hapticTap(10);

    if (navigator.onLine !== false && appState.config.cloudSyncUrl && appState.auth.token) {
      flushPendingMutations(acc.sheetName).then(fl => {
        if (fl && fl.synced > 0) {
          fetchWarehouseMutations(acc.sheetName, { activeOnly: false, status: 'ALL', skipFlush: true }).then(r2 => {
            if (r2 && Array.isArray(r2.mutations)) {
              _mutState.mutations = r2.mutations;
              _mutState.activePeriod = r2.activePeriod || _mutState.activePeriod;
              rebuildMutProjection();
              renderMutasiActivitySection();
              renderMutasiHeroBanner();
            }
          }).catch(err => reportLocalError('mut_post_flush_reload', err));
        }
      }).catch(err => reportLocalError('mut_bg_flush', err));
    }
    if (typeof refreshHomeSummary === 'function') {
      try { refreshHomeSummary(); } catch (e) { reportLocalError('mut_home_refresh', e); }
    }
  } catch (e) {
    reportLocalError('mut_save', e, 'Gagal menyimpan mutasi');
  } finally {
    _mutState.saving = false;
    renderMutasiPage();
  }
}

async function dismissMutRejected(mutId) {
  if (!mutId || typeof StoLedgerDB === 'undefined' || typeof StoLedgerDB.dismissRejectedMutation !== 'function') return;
  await StoLedgerDB.dismissRejectedMutation(mutId);
  _mutState.rejectedList = (_mutState.rejectedList || []).filter(m => m && m.mutId !== mutId);
  renderMutasiPage();
}

async function syncMutasiQueueNow() {
  const acc = appState.currentAccount;
  if (!acc || !acc.sheetName || _mutState.syncing) return;
  _mutState.syncing = true;
  renderMutasiHeroBanner();
  if (typeof unlockTxAudio === 'function' && typeof isSoundEnabled === 'function' && isSoundEnabled()) unlockTxAudio();
  try {
    const fl = await flushPendingMutations(acc.sheetName);
    if (fl.offline) {
      showToast('Masih offline — mutasi tetap aman tersimpan di perangkat', 'info', { key: 'mut-tx', duration: 2400 });
    } else if (fl.rejectedCount > 0) {
      showToast(`${fl.rejectedCount} mutasi ditolak server — periksa kotak peringatan di bawah`, 'error', { key: 'mut-tx', duration: 4200 });
    } else if (fl.synced > 0) {
      if (typeof playTxSound === 'function') playTxSound('done', 'mut-sync');
      showToast(`${fl.synced} mutasi tersinkron ke Google Sheets`, 'success', { key: 'mut-tx', duration: 2400 });
    } else {
      showToast('Semua mutasi sudah sinkron', 'success', { key: 'mut-tx', duration: 2000 });
    }
    await loadMutasiData({ silent: true, skipFlush: true });
  } finally {
    _mutState.syncing = false;
    renderMutasiPage();
  }
}

async function confirmVoidMutation(mutId) {
  const rec = _mutState.mutations.find(m => m && m.mutId === mutId);
  if (!rec) return;
  if (!canVoidMutationRecord(rec)) {
    showToast('Hanya pembuat catatan atau Admin yang dapat membatalkan mutasi ini', 'error');
    return;
  }
  const tMeta = MUT_TYPES[rec.type] || { label: rec.type };
  const ok = await confirmDialog({
    title: 'Batalkan Catatan Mutasi?',
    html: `Catatan <b>${escapeHtml(tMeta.label)}</b> untuk <b>${escapeHtml(rec.code)}</b> (${fmtNumId(rec.qty)} ${escapeHtml(rec.unit || '')}) akan ditandai <b>VOID</b> dan tidak lagi memengaruhi proyeksi stok STO.<div style="margin-top:8px;font-size:12px;color:var(--tx3)">Jejak transaksi tetap tersimpan di buku mutasi &amp; audit log.</div>`,
    okText: 'Ya, Batalkan (VOID)',
    cancelText: 'Kembali'
  });
  if (ok !== 'ok') return;

  const res = await voidWarehouseMutation(mutId, 'Dibatalkan oleh pengguna', _mutState.sheetName);
  if (!res || !res.ok) {
    showToast((res && res.error) || 'Gagal membatalkan mutasi', 'error');
    return;
  }
  if (res.localVoided) {
    _mutState.mutations = _mutState.mutations.filter(m => m.mutId !== mutId);
  } else {
    _mutState.mutations = _mutState.mutations.map(m => m.mutId === mutId
      ? Object.assign({}, m, { status: 'VOID', voidedAt: res.voidedAt || new Date().toISOString(), voidedBy: res.voidedBy || (appState.auth && appState.auth.username) || '' })
      : m);
  }
  rebuildMutProjection();
  if (typeof playTxSound === 'function') playTxSound('info', 'mut-void');
  showToast('Mutasi dibatalkan (VOID)', 'success', { key: 'mut-tx', duration: 2200 });
  renderMutasiPage();
  if (typeof refreshHomeSummary === 'function') {
    try { refreshHomeSummary(); } catch (e) { reportLocalError('mut_void_home', e); }
  }
}

async function confirmCloseWarehousePeriod(sheetNameArg) {
  if (!appState.auth || appState.auth.role !== 'admin') {
    showToast('Tutup periode hanya tersedia untuk Admin', 'error');
    return;
  }
  const sName = sheetNameArg || (appState.currentAccount && appState.currentAccount.sheetName) || _mutState.sheetName;
  if (!sName) {
    showToast('Pilih gudang terlebih dahulu', 'error');
    return;
  }
  const ok = await confirmDialog({
    title: 'Tutup Periode Buku Mutasi?',
    html: `Semua mutasi aktif periode saat ini untuk gudang <b>${escapeHtml(sName)}</b> akan dipindahkan ke arsip dingin (<code>_Mutasi_Arsip</code>) dan sistem akan membuka periode baru dengan delta <b>0</b>.<div style="margin-top:8px;color:var(--warn);font-weight:700">Lakukan hanya setelah master stok ERP selesai diperbarui / selesai STO akhir bulan.</div>`,
    okText: 'Tutup Periode & Arsipkan',
    cancelText: 'Batal'
  });
  if (ok !== 'ok') return;

  showToast('Menutup & mengarsipkan periode...', 'info');
  const res = await closeWarehousePeriod(sName, 'TUTUP_PERIODE_MANUAL');
  if (!res || !res.ok) {
    showToast((res && res.error) || 'Gagal menutup periode', 'error');
    return;
  }
  showToast(`Periode ditutup (${res.archivedCount || 0} mutasi diarsipkan). Periode baru aktif!`, 'success');
  if (_mutState.sheetName === sName) {
    await loadMutasiData({ silent: true, skipFlush: true });
  }
  if (typeof refreshHomeSummary === 'function') refreshHomeSummary();
}

function renderMutasiHeroBanner() {
  const el = document.getElementById('mut-hero-banner');
  if (!el) return;
  const esc = escapeHtml;
  const proj = _mutState.projection;
  const totals = proj ? proj.dailyTotals : { activeCount: 0, todayCount: 0, pendingCount: 0, inQty: 0, outQty: 0, moveQty: 0, rejectQty: 0 };
  const pendingCount = _mutState.mutations.filter(m => m._pendingSync).length;
  const pLabel = _mutState.activePeriod ? _mutState.activePeriod.periodId : 'Periode Aktif';
  const isAdmin = appState.auth && appState.auth.role === 'admin';

  el.innerHTML = `
    <div class="mut-hero">
      <div class="mut-hero-top">
        <div style="min-width:0;flex:1">
          <div class="mut-hero-kicker">${esc(_mutState.warehouseName)} · <span class="tnum">${esc(pLabel)}</span></div>
          <div class="mut-hero-sub">Hari ini <b>${totals.todayCount}</b> catatan · Periode ini <b>${totals.activeCount}</b> aktif${_mutState.offline ? ' · <span style="color:var(--warn)">Mode Offline</span>' : ''}</div>
        </div>
        <div class="mut-hero-actions">
          ${pendingCount > 0 ? `<button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-sync-now">${_mutState.syncing ? SVG.loader : SVG.cloud} Sinkron (${pendingCount})</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-refresh">Segarkan</button>
          ${isAdmin ? `<button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-close-period">Tutup Periode</button>` : ''}
        </div>
      </div>
      <div class="mut-kpi-strip">
        <div class="mut-kpi ok"><span>Masuk</span><b class="tnum">+${fmtNumId(totals.inQty)}</b></div>
        <div class="mut-kpi info"><span>Keluar</span><b class="tnum">-${fmtNumId(totals.outQty)}</b></div>
        <div class="mut-kpi warn"><span>Pindah Rak</span><b class="tnum">${fmtNumId(totals.moveQty)}</b></div>
        <div class="mut-kpi bad"><span>Rusak/Retur</span><b class="tnum">-${fmtNumId(totals.rejectQty)}</b></div>
      </div>
    </div>`;
}

function getMutIsoDate(m) {
  const raw = m && (m.effectiveAt || m.createdAt);
  if (!raw) return '';
  const d = typeof parseSafeDate === 'function' ? parseSafeDate(raw) : new Date(raw);
  if (!d || isNaN(d.getTime())) return String(raw).slice(0, 10);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

function isMutDateRangeReversed() {
  const fromDate = String(_mutState.filterFromDate || '').trim();
  const toDate = String(_mutState.filterToDate || '').trim();
  return !!(fromDate && toDate && fromDate > toDate);
}

function getFilteredMutations() {
  if (isMutDateRangeReversed()) return [];
  const q = String(_mutState.filterQuery || '').trim().toLowerCase();
  const fromDate = String(_mutState.filterFromDate || '').trim();
  const toDate = String(_mutState.filterToDate || '').trim();
  return (_mutState.mutations || []).filter(m => {
    if (!m) return false;
    const st = String(m.status || 'ACTIVE').toUpperCase();
    if (_mutState.filterStatus !== 'ALL' && st !== _mutState.filterStatus) return false;
    if (_mutState.filterType !== 'ALL' && String(m.type || '').toUpperCase() !== _mutState.filterType) return false;
    if (fromDate || toDate) {
      const ds = getMutIsoDate(m);
      if (!ds) return false;
      if (fromDate && ds < fromDate) return false;
      if (toDate && ds > toDate) return false;
    }
    if (q) {
      const hay = [m.code, m.name, m.batch, m.fromLokasi, m.toLokasi, m.createdBy, m.refNo, m.reason, m.note].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function buildMutasiReconciliationSummary(list) {
  const totals = {
    total: 0, active: 0, voidCount: 0, pendingCount: 0,
    inQty: 0, outQty: 0, moveQty: 0, rejectQty: 0
  };
  const byDate = new Map();
  const byLoc = new Map();

  const ensureDate = (ds) => {
    if (!byDate.has(ds)) byDate.set(ds, { date: ds, txCount: 0, voidCount: 0, inQty: 0, outQty: 0, moveQty: 0, rejectQty: 0 });
    return byDate.get(ds);
  };
  const ensureLoc = (lok) => {
    const key = String(lok || '').trim() || '(Tanpa Lokasi)';
    if (!byLoc.has(key)) byLoc.set(key, { lokasi: key, txCount: 0, voidCount: 0, inQty: 0, outQty: 0, moveInQty: 0, moveOutQty: 0, rejectQty: 0 });
    return byLoc.get(key);
  };

  (list || []).forEach(m => {
    if (!m) return;
    totals.total++;
    if (m._pendingSync) totals.pendingCount++;
    const isVoid = String(m.status || 'ACTIVE').toUpperCase() === 'VOID';
    const typ = String(m.type || 'IN').toUpperCase();
    const qty = Number(m.qty) || 0;
    const ds = getMutIsoDate(m) || 'Tanpa Tanggal';
    const dRec = ensureDate(ds);

    if (isVoid) {
      totals.voidCount++;
      dRec.voidCount++;
      if (typ === 'MOVE') {
        const lf = ensureLoc(m.fromLokasi);
        lf.voidCount++;
        const toKey = String(m.toLokasi || '').trim() || '(Tanpa Lokasi)';
        if (toKey !== lf.lokasi) {
          const lt = ensureLoc(m.toLokasi);
          lt.voidCount++;
        }
      } else {
        const vl = ensureLoc(typ === 'IN' ? (m.toLokasi || m.fromLokasi) : (m.fromLokasi || m.toLokasi));
        vl.voidCount++;
      }
      return;
    }

    totals.active++;
    dRec.txCount++;
    if (typ === 'IN') {
      totals.inQty += qty;
      dRec.inQty += qty;
      const lr = ensureLoc(m.toLokasi || m.fromLokasi);
      lr.txCount++; lr.inQty += qty;
    } else if (typ === 'OUT') {
      totals.outQty += qty;
      dRec.outQty += qty;
      const lr = ensureLoc(m.fromLokasi || m.toLokasi);
      lr.txCount++; lr.outQty += qty;
    } else if (typ === 'MOVE') {
      totals.moveQty += qty;
      dRec.moveQty += qty;
      const lf = ensureLoc(m.fromLokasi);
      lf.txCount++; lf.moveOutQty += qty;
      const lt = ensureLoc(m.toLokasi);
      lt.txCount++; lt.moveInQty += qty;
    } else if (typ === 'REJECT') {
      totals.rejectQty += qty;
      dRec.rejectQty += qty;
      const lr = ensureLoc(m.fromLokasi || m.toLokasi);
      lr.txCount++; lr.rejectQty += qty;
    }
  });

  const dateRows = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  const locRows = [...byLoc.values()].sort((a, b) => (b.txCount + b.voidCount) - (a.txCount + a.voidCount) || a.lokasi.localeCompare(b.lokasi));
  return { totals, dateRows, locRows };
}

function exportMutasiExcel() {
  if (typeof XLSX === 'undefined') {
    showToast('Library Excel belum siap. Coba muat ulang halaman.', 'error');
    return;
  }
  if (isMutDateRangeReversed()) {
    showToast('Rentang tanggal tidak valid: tanggal "Dari" lebih besar dari "Sampai".', 'warn');
    return;
  }
  const list = getFilteredMutations();
  if (!list.length) {
    showToast('Tidak ada data mutasi untuk diekspor sesuai filter saat ini.', 'info');
    return;
  }
  const { totals, dateRows, locRows } = buildMutasiReconciliationSummary(list);
  const safe = (v) => (typeof sanitizeExcelCell === 'function' ? sanitizeExcelCell(v) : v);

  const txData = list.map((m, i) => {
    const typ = String(m.type || 'IN').toUpperCase();
    return {
      No: i + 1,
      Tanggal: safe(getMutIsoDate(m)),
      Waktu: safe(fmtShortTime(m.effectiveAt || m.createdAt) || fmtTs(m.effectiveAt || m.createdAt)),
      Tipe: safe((MUT_TYPES[typ] && MUT_TYPES[typ].label) || typ),
      Status: safe(String(m.status || 'ACTIVE').toUpperCase()),
      Kode: safe(m.code || ''),
      Nama: safe(m.name || ''),
      Batch: safe(m.batch || ''),
      'Dari Lokasi': safe(m.fromLokasi || ''),
      'Ke Lokasi': safe(m.toLokasi || ''),
      Qty: Number(m.qty) || 0,
      Satuan: safe(m.unit || ''),
      Referensi: safe(m.refNo || ''),
      Alasan: safe(m.reason || ''),
      Catatan: safe(m.note || ''),
      PIC: safe(m.createdBy || ''),
      'Dibatalkan Oleh': safe(m.voidedBy || ''),
      'Alasan Void': safe(m.voidReason || ''),
      Sinkron: m._pendingSync ? 'Menunggu' : 'Tersinkron'
    };
  });

  const dateData = dateRows.map(r => ({
    Tanggal: safe(r.date),
    'Tx Aktif': r.txCount,
    'Void': r.voidCount,
    'Masuk (+)': r.inQty,
    'Keluar (-)': r.outQty,
    'Pindah Rak': r.moveQty,
    'Rusak/Retur (-)': r.rejectQty
  }));
  dateData.push({
    Tanggal: 'TOTAL',
    'Tx Aktif': totals.active,
    'Void': totals.voidCount,
    'Masuk (+)': totals.inQty,
    'Keluar (-)': totals.outQty,
    'Pindah Rak': totals.moveQty,
    'Rusak/Retur (-)': totals.rejectQty
  });

  const locData = locRows.map(r => ({
    Lokasi: safe(r.lokasi),
    'Tx Aktif': r.txCount,
    'Void': r.voidCount,
    'Masuk (+)': r.inQty,
    'Keluar (-)': r.outQty,
    'Pindah Masuk': r.moveInQty,
    'Pindah Keluar': r.moveOutQty,
    'Rusak/Retur (-)': r.rejectQty
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txData), 'Riwayat Mutasi');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dateData), 'Rekap Tanggal');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(locData), 'Rekap Lokasi');

  const safeSheet = String(_mutState.sheetName || 'Gudang').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Mutasi_${safeSheet}_${stamp}.xlsx`);
  showToast(`Excel mutasi berhasil diekspor (${list.length} baris)`, 'success');
}

function exportMutasiPdf() {
  const jspdfLib = typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF ? window.jspdf.jsPDF : (typeof jsPDF !== 'undefined' ? jsPDF : null);
  if (!jspdfLib) {
    showToast('Library PDF belum siap. Coba muat ulang halaman.', 'error');
    return;
  }
  if (isMutDateRangeReversed()) {
    showToast('Rentang tanggal tidak valid: tanggal "Dari" lebih besar dari "Sampai".', 'warn');
    return;
  }
  const list = getFilteredMutations();
  if (!list.length) {
    showToast('Tidak ada data mutasi untuk diekspor sesuai filter saat ini.', 'info');
    return;
  }
  const { totals, dateRows, locRows } = buildMutasiReconciliationSummary(list);
  const doc = new jspdfLib({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const pageW = 297, pageH = 210, margin = 12, maxY = 192;
  const pLabel = (_mutState.activePeriod && _mutState.activePeriod.periodId) || 'Periode Aktif';
  const typeLabel = _mutState.filterType === 'ALL'
    ? 'Semua Tipe'
    : ((MUT_TYPES[_mutState.filterType] && MUT_TYPES[_mutState.filterType].label) || _mutState.filterType);
  const rangeLabel = (_mutState.filterFromDate || _mutState.filterToDate)
    ? `${_mutState.filterFromDate || 'Awal'} s/d ${_mutState.filterToDate || 'Sekarang'}`
    : 'Semua Tanggal';

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`LAPORAN BUKU MUTASI HARIAN — ${_mutState.warehouseName || _mutState.sheetName || 'Gudang'}`, margin, 14);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Periode: ${pLabel}  |  Rentang: ${rangeLabel}  |  Tipe: ${typeLabel}  |  Status: ${_mutState.filterStatus}  |  Dicetak: ${new Date().toLocaleString('id-ID')}`, margin, 20);
  doc.setFont('helvetica', 'bold');
  doc.text(`Ringkasan: ${totals.active} aktif, ${totals.voidCount} void  |  Masuk: +${fmtNumId(totals.inQty)}  |  Keluar: -${fmtNumId(totals.outQty)}  |  Pindah: ${fmtNumId(totals.moveQty)}  |  Rusak/Retur: -${fmtNumId(totals.rejectQty)}`, margin, 26);

  const cols = [
    { h: 'No', x: 12, w: 9 },
    { h: 'Tanggal', x: 21, w: 22 },
    { h: 'Tipe', x: 43, w: 20 },
    { h: 'Kode', x: 63, w: 30 },
    { h: 'Nama Material', x: 93, w: 56 },
    { h: 'Lokasi / Rak', x: 149, w: 38 },
    { h: 'Qty', x: 187, w: 22 },
    { h: 'PIC', x: 209, w: 26 },
    { h: 'Ref / Catatan', x: 235, w: 50 }
  ];

  let y = 34;
  const drawHead = () => {
    doc.setFillColor(17, 50, 90);
    doc.rect(margin, y - 4.5, pageW - margin * 2, 6.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    cols.forEach(c => doc.text(c.h, c.x + 1, y));
    doc.setTextColor(20, 24, 31);
    doc.setFont('helvetica', 'normal');
    y += 6.2;
  };
  drawHead();

  list.forEach((m, i) => {
    if (y > maxY) {
      doc.addPage();
      y = 16;
      drawHead();
    }
    const typ = String(m.type || 'IN').toUpperCase();
    const isVoid = String(m.status || 'ACTIVE').toUpperCase() === 'VOID';
    const meta = MUT_TYPES[typ] || { label: typ, sign: '' };
    const locTx = typ === 'MOVE' ? `${m.fromLokasi || '-'} -> ${m.toLokasi || '-'}` : (typ === 'IN' ? (m.toLokasi || m.fromLokasi || '-') : (m.fromLokasi || m.toLokasi || '-'));
    const refTx = [m.refNo, m.reason, isVoid ? `VOID (${m.voidedBy || '-'})` : m.note].filter(Boolean).join(' · ');
    doc.setFontSize(7.8);
    if (i % 2 === 1) {
      doc.setFillColor(244, 246, 250);
      doc.rect(margin, y - 3.8, pageW - margin * 2, 5.2, 'F');
    }
    const vals = [
      String(i + 1),
      getMutIsoDate(m),
      isVoid ? `${meta.label} (VOID)` : meta.label,
      String(m.code || '').slice(0, 18),
      String(m.name || '-').slice(0, 34),
      locTx.slice(0, 24),
      `${meta.sign}${fmtNumId(m.qty)} ${m.unit || ''}`.trim().slice(0, 14),
      String(m.createdBy || '-').slice(0, 16),
      refTx.slice(0, 34)
    ];
    vals.forEach((v, ci) => doc.text(v, cols[ci].x + 1, y));
    y += 5.2;
  });

  // Ringkasan Rekonsiliasi Harian & per Lokasi
  const drawSumSection = (title, sCols, sRows) => {
    if (!sRows.length) return;
    y += 8;
    if (y > maxY - 18) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(17, 50, 90);
    doc.text(title, margin, y);
    y += 5.5;
    const drawSHead = () => {
      doc.setFillColor(226, 232, 240);
      doc.rect(margin, y - 4, pageW - margin * 2, 5.8, 'F');
      doc.setFontSize(8.2);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(20, 24, 31);
      sCols.forEach(c => doc.text(c.h, c.x + 1, y));
      doc.setFont('helvetica', 'normal');
      y += 5.4;
    };
    drawSHead();
    sRows.forEach((rowVals, ri) => {
      if (y > maxY) { doc.addPage(); y = 16; drawSHead(); }
      doc.setFontSize(7.9);
      if (ri % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y - 3.6, pageW - margin * 2, 4.9, 'F');
      }
      rowVals.forEach((v, ci) => doc.text(String(v), sCols[ci].x + 1, y));
      y += 4.9;
    });
  };

  drawSumSection(
    'Rekap Harian',
    [
      { h: 'Tanggal', x: 12 },
      { h: 'Tx Aktif', x: 52 },
      { h: 'Void', x: 78 },
      { h: 'Masuk (+)', x: 102 },
      { h: 'Keluar (-)', x: 142 },
      { h: 'Pindah Rak', x: 182 },
      { h: 'Rusak/Retur (-)', x: 222 }
    ],
    dateRows.slice(0, 31).map(r => [r.date, r.txCount, r.voidCount, `+${fmtNumId(r.inQty)}`, `-${fmtNumId(r.outQty)}`, fmtNumId(r.moveQty), `-${fmtNumId(r.rejectQty)}`])
  );

  drawSumSection(
    'Rekap per Lokasi',
    [
      { h: 'Lokasi / Rak', x: 12 },
      { h: 'Tx Aktif', x: 64 },
      { h: 'Void', x: 88 },
      { h: 'Masuk (+)', x: 112 },
      { h: 'Keluar (-)', x: 148 },
      { h: 'Pindah Masuk / Keluar', x: 184 },
      { h: 'Rusak/Retur (-)', x: 238 }
    ],
    locRows.slice(0, 31).map(r => [r.lokasi.slice(0, 26), r.txCount, r.voidCount, `+${fmtNumId(r.inQty)}`, `-${fmtNumId(r.outQty)}`, `+${fmtNumId(r.moveInQty)} / -${fmtNumId(r.moveOutQty)}`, `-${fmtNumId(r.rejectQty)}`])
  );

  // Nomor halaman pada setiap halaman PDF
  const totalPages = typeof doc.getNumberOfPages === 'function' ? doc.getNumberOfPages() : 1;
  if (typeof doc.setPage === 'function') {
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(`StokCek · Buku Mutasi Harian (${rangeLabel})`, margin, pageH - 6);
      doc.text(`Halaman ${p} / ${totalPages}`, pageW - margin - 26, pageH - 6);
    }
  }

  const safeSheet = String(_mutState.sheetName || 'Gudang').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`Mutasi_${safeSheet}_${stamp}.pdf`);
  showToast(`PDF mutasi berhasil diekspor (${list.length} baris)`, 'success');
}

function renderMutasiActivitySection() {
  const el = document.getElementById('mut-activity-box');
  if (!el) return;
  const esc = escapeHtml;
  const list = getFilteredMutations();

  const limit = _mutState.showAllLogs ? list.length : 40;
  const shown = list.slice(0, limit);

  let summaryBoxHtml = '';
  if (_mutState.showSummary) {
    const { totals, dateRows, locRows } = buildMutasiReconciliationSummary(list);
    const dRowsHtml = dateRows.slice(0, 14).map(r => `
      <tr>
        <td class="tnum">${esc(r.date)}</td>
        <td class="num tnum">${r.txCount}${r.voidCount ? ` <small style="color:var(--err)">(${r.voidCount} void)</small>` : ''}</td>
        <td class="num tnum" style="color:var(--green)">+${fmtNumId(r.inQty)}</td>
        <td class="num tnum" style="color:var(--blue)">-${fmtNumId(r.outQty)}</td>
        <td class="num tnum" style="color:var(--warn)">${fmtNumId(r.moveQty)}</td>
        <td class="num tnum" style="color:var(--err)">-${fmtNumId(r.rejectQty)}</td>
      </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--tx3);padding:12px">Belum ada data</td></tr>`;

    const lRowsHtml = locRows.slice(0, 14).map(r => `
      <tr>
        <td><b>${esc(r.lokasi)}</b></td>
        <td class="num tnum">${r.txCount}${r.voidCount ? ` <small style="color:var(--err)">(${r.voidCount} void)</small>` : ''}</td>
        <td class="num tnum" style="color:var(--green)">+${fmtNumId(r.inQty)}</td>
        <td class="num tnum" style="color:var(--blue)">-${fmtNumId(r.outQty)}</td>
        <td class="num tnum" style="color:var(--warn)">+${fmtNumId(r.moveInQty)} / -${fmtNumId(r.moveOutQty)}</td>
        <td class="num tnum" style="color:var(--err)">-${fmtNumId(r.rejectQty)}</td>
      </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--tx3);padding:12px">Belum ada data</td></tr>`;

    summaryBoxHtml = `
      <div class="mut-summary-panel">
        <div class="mut-summary-kpis">
          <span><b>${totals.active}</b> aktif</span>
          <span><b>${totals.voidCount}</b> void</span>
          <span style="color:var(--green)">Masuk <b>+${fmtNumId(totals.inQty)}</b></span>
          <span style="color:var(--blue)">Keluar <b>-${fmtNumId(totals.outQty)}</b></span>
          <span style="color:var(--warn)">Pindah <b>${fmtNumId(totals.moveQty)}</b></span>
          <span style="color:var(--err)">Rusak/Retur <b>-${fmtNumId(totals.rejectQty)}</b></span>
        </div>
        <div class="mut-summary-grid">
          <div class="mut-summary-table-wrap">
            <div class="mut-summary-title">Rekap Harian (Maks 14 tanggal terbaru)</div>
            <div class="data-table-scroll">
              <table class="data-table mut-sum-table">
                <thead><tr><th>Tanggal</th><th class="num">Tx</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Pindah</th><th class="num">Rusak</th></tr></thead>
                <tbody>${dRowsHtml}</tbody>
              </table>
            </div>
          </div>
          <div class="mut-summary-table-wrap">
            <div class="mut-summary-title">Rekap per Lokasi (Maks 14 rak teraktif)</div>
            <div class="data-table-scroll">
              <table class="data-table mut-sum-table">
                <thead><tr><th>Lokasi</th><th class="num">Tx</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Pindah (M/K)</th><th class="num">Rusak</th></tr></thead>
                <tbody>${lRowsHtml}</tbody>
              </table>
            </div>
          </div>
        </div>
      </div>`;
  }

  const rowsHtml = shown.length ? shown.map(m => {
    const typ = String(m.type || 'IN').toUpperCase();
    const meta = MUT_TYPES[typ] || { label: typ, cls: 'info', sign: '' };
    const isVoid = String(m.status || 'ACTIVE').toUpperCase() === 'VOID';
    const locTx = typ === 'MOVE'
      ? `${esc(m.fromLokasi || '-')} → ${esc(m.toLokasi || '-')}`
      : esc(typ === 'IN' ? (m.toLokasi || m.fromLokasi || '-') : (m.fromLokasi || m.toLokasi || '-'));
    const timeTx = fmtShortTime(m.effectiveAt || m.createdAt) || fmtTs(m.effectiveAt || m.createdAt);
    const canVoid = !isVoid && canVoidMutationRecord(m);

    return `
      <div class="mut-log-row ${isVoid ? 'is-void' : ''}">
        <div class="mut-log-badge ${isVoid ? 'void' : meta.cls}">${esc(meta.label)}</div>
        <div class="mut-log-main">
          <div class="mut-log-title">
            <span class="mcard-code">${esc(m.code)}</span>
            ${m._pendingSync ? '<span class="mut-chip-pend">Menunggu Sinyal</span>' : ''}
            ${isVoid ? '<span class="mut-chip-void">VOID</span>' : ''}
          </div>
          <div class="mut-log-name">${esc(m.name || '-')}</div>
          <div class="mut-log-sub">
            Rak: <b>${locTx}</b>${m.batch ? ` · Batch ${esc(m.batch)}` : ''} · Oleh <b>${esc(m.createdBy || '-')}</b> · ${esc(timeTx)}
          </div>
          ${(m.refNo || m.reason || m.note) ? `<div class="mut-log-sub">${[m.refNo ? 'Ref: ' + esc(m.refNo) : '', esc(m.reason), esc(m.note)].filter(Boolean).join(' · ')}</div>` : ''}
          ${isVoid && m.voidedBy ? `<div class="mut-log-sub" style="color:var(--err)">Dibatalkan oleh ${esc(m.voidedBy)}${m.voidReason ? ': ' + esc(m.voidReason) : ''}</div>` : ''}
        </div>
        <div class="mut-log-right">
          <div class="mut-log-qty ${meta.cls} tnum">${esc(meta.sign)}${fmtNumId(m.qty)} <small>${esc(m.unit || '')}</small></div>
          <div class="mut-log-btns">
            <button type="button" class="btn btn-secondary btn-sm mut-mini-btn" data-act="open-stock-card" data-code="${esc(m.code)}" data-batch="${esc(m.batch || '')}" data-lokasi="${esc(typ === 'IN' ? (m.toLokasi || '') : (m.fromLokasi || ''))}">Kartu</button>
            ${canVoid ? `<button type="button" class="btn btn-ghost btn-sm mut-mini-btn is-danger" data-act="mut-void" data-mut-id="${esc(m.mutId)}">Void</button>` : ''}
          </div>
        </div>
      </div>`;
  }).join('') : `<div class="empty-state" style="padding:24px 16px"><p>Belum ada catatan mutasi yang cocok dengan filter ini.</p></div>`;

  const reversedDateHtml = isMutDateRangeReversed()
    ? `<div class="settings-status" style="margin:0 16px 10px;background:var(--warn-lt);color:var(--warn)">${SVG.warn}<span>Rentang tanggal terbalik: tanggal <b>Dari</b> (${esc(_mutState.filterFromDate)}) lebih besar dari <b>Sampai</b> (${esc(_mutState.filterToDate)}).</span></div>`
    : '';
  const truncHtml = _mutState.truncated
    ? `<div class="settings-status" style="margin:0 16px 10px;background:var(--warn-lt);color:var(--warn)">${SVG.warn}<span>Menampilkan ${_mutState.mutations.length} dari ${_mutState.totalAvailable} mutasi terbaru di periode ini. Pertimbangkan Tutup Periode jika arsip sudah panjang.</span></div>`
    : '';

  el.innerHTML = `
    <div class="list-card">
      <div class="mut-list-head">
        <div>
          <div style="font-weight:800;font-size:15px;color:var(--tx)">Riwayat Buku Mutasi (${list.length})</div>
          <div style="font-size:12px;color:var(--tx3)">Semua transaksi otomatis memproyeksikan stok saat STO dimulai</div>
        </div>
        <div class="mut-list-filters">
          <select class="field-input" aria-label="Filter tipe mutasi" data-change="mut-filter-type" style="width:auto;min-height:38px">
            <option value="ALL" ${_mutState.filterType === 'ALL' ? 'selected' : ''}>Semua Tipe</option>
            <option value="IN" ${_mutState.filterType === 'IN' ? 'selected' : ''}>Masuk</option>
            <option value="OUT" ${_mutState.filterType === 'OUT' ? 'selected' : ''}>Keluar</option>
            <option value="MOVE" ${_mutState.filterType === 'MOVE' ? 'selected' : ''}>Pindah Rak</option>
            <option value="REJECT" ${_mutState.filterType === 'REJECT' ? 'selected' : ''}>Rusak / Retur</option>
          </select>
          <select class="field-input" aria-label="Filter status mutasi" data-change="mut-filter-status" style="width:auto;min-height:38px">
            <option value="ACTIVE" ${_mutState.filterStatus === 'ACTIVE' ? 'selected' : ''}>Aktif Saja</option>
            <option value="ALL" ${_mutState.filterStatus === 'ALL' ? 'selected' : ''}>Semua + Void</option>
            <option value="VOID" ${_mutState.filterStatus === 'VOID' ? 'selected' : ''}>Void Saja</option>
          </select>
          <input type="date" class="field-input" aria-label="Dari tanggal mutasi" value="${esc(_mutState.filterFromDate)}" data-change="mut-filter-from" style="width:auto;min-height:38px">
          <input type="date" class="field-input" aria-label="Sampai tanggal mutasi" value="${esc(_mutState.filterToDate)}" data-change="mut-filter-to" style="width:auto;min-height:38px">
          <input type="text" class="field-input" aria-label="Cari riwayat mutasi" placeholder="Cari kode, nama, rak, ref..." value="${esc(_mutState.filterQuery)}" data-input="mut-filter-query" style="min-width:170px;min-height:38px">
        </div>
      </div>
      <div class="mut-toolbar-bar">
        <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-toggle-summary" aria-pressed="${_mutState.showSummary ? 'true' : 'false'}">${_mutState.showSummary ? 'Tutup Ringkasan' : 'Ringkasan Harian & Lokasi'}</button>
        <div class="mut-export-group">
          <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-export-xlsx">Export Excel</button>
          <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-export-pdf">Export PDF</button>
        </div>
      </div>
      ${summaryBoxHtml}
      ${reversedDateHtml}
      ${truncHtml}
      <div>${rowsHtml}</div>
      ${list.length > shown.length ? `<div style="padding:12px 16px;text-align:center;border-top:1px solid var(--divider)"><button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="mut-show-all">Tampilkan Semua (${list.length})</button></div>` : ''}
    </div>`;
}

function renderMutasiPage() {
  const root = document.getElementById('mut-root');
  if (!root || !_mutState.sheetName) return;
  const esc = escapeHtml;

  if (_mutState.loading && !_mutState.mutations.length && !_mutState.masterRows.length) {
    root.innerHTML = renderSkeletonCards(3, 'list');
    return;
  }

  const typ = _mutState.formType;
  const locs = getAllKnownLocations();
  const datalistOpts = locs.map(l => `<option value="${esc(l)}"></option>`).join('');
  const reasons = MUT_REASONS[typ] || ['Lainnya'];
  const reasonOpts = `<option value="">-- Pilih Alasan (opsional) --</option>` +
    reasons.map(r => `<option value="${esc(r)}" ${_mutState.reason === r ? 'selected' : ''}>${esc(r)}</option>`).join('');

  const typeTabsHtml = ['IN', 'OUT', 'MOVE', 'REJECT'].map(k => {
    const m = MUT_TYPES[k];
    const act = typ === k;
    return `<button type="button" class="mut-seg-btn ${act ? 'active ' + m.cls : ''}" data-act="mut-set-type" data-type="${k}" aria-pressed="${act ? 'true' : 'false'}">${esc(m.badge)}</button>`;
  }).join('');

  const selectedMetaHtml = _mutState.code && !_mutState.manualMode ? `
    <div class="mut-selected-chip">
      <div style="min-width:0;flex:1">
        <div class="mcard-code">${esc(_mutState.code)}</div>
        <div class="mut-log-name">${esc(_mutState.name || '-')}</div>
        <div style="font-size:12px;color:var(--tx3)">${[_mutState.spek, _mutState.kategori, _mutState.unit].filter(Boolean).map(esc).join(' · ')}</div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" style="width:auto" data-act="open-stock-card" data-code="${esc(_mutState.code)}" data-batch="${esc(_mutState.batch || '')}" data-lokasi="${esc(typ === 'IN' ? _mutState.toLokasi : _mutState.fromLokasi)}">Kartu Stok</button>
      <button type="button" class="btn btn-ghost btn-sm" style="width:auto" data-act="mut-clear-sku">Ganti</button>
    </div>` : '';

  const manualFieldsHtml = _mutState.manualMode ? `
    <div class="mut-manual-grid">
      <div>
        <label class="settings-label" for="mut-manual-code">Kode Material *</label>
        <input id="mut-manual-code" type="text" class="field-input" value="${esc(_mutState.code)}" placeholder="Contoh: SP-9001" data-input="mut-code">
      </div>
      <div>
        <label class="settings-label" for="mut-manual-name">Nama Material *</label>
        <input id="mut-manual-name" type="text" class="field-input" value="${esc(_mutState.name)}" placeholder="Nama barang baru" data-input="mut-name">
      </div>
      <div>
        <label class="settings-label" for="mut-manual-unit">Satuan</label>
        <input id="mut-manual-unit" type="text" class="field-input" value="${esc(_mutState.unit)}" placeholder="Pcs / Box / Kg" data-input="mut-unit">
      </div>
      <div>
        <label class="settings-label" for="mut-manual-kat">Kategori</label>
        <input id="mut-manual-kat" type="text" class="field-input" value="${esc(_mutState.kategori)}" placeholder="Opsional" data-input="mut-kategori">
      </div>
    </div>` : '';

  const locFieldsHtml = typ === 'MOVE' ? `
    <div class="mut-form-2col">
      <div>
        <label class="settings-label" for="mut-from-lok">Dari Rak (Asal) *</label>
        <input id="mut-from-lok" type="text" class="field-input" list="mut-loc-list" value="${esc(_mutState.fromLokasi)}" placeholder="Rak asal..." data-input="mut-from-lok">
      </div>
      <div>
        <label class="settings-label" for="mut-to-lok">Ke Rak (Tujuan) *</label>
        <input id="mut-to-lok" type="text" class="field-input" list="mut-loc-list" value="${esc(_mutState.toLokasi)}" placeholder="Rak tujuan..." data-input="mut-to-lok">
      </div>
    </div>` : typ === 'IN' ? `
    <div>
      <label class="settings-label" for="mut-to-lok">Lokasi Rak Tujuan *</label>
      <input id="mut-to-lok" type="text" class="field-input" list="mut-loc-list" value="${esc(_mutState.toLokasi)}" placeholder="Contoh: Rak-A1" data-input="mut-to-lok">
    </div>` : `
    <div>
      <label class="settings-label" for="mut-from-lok">Lokasi Rak Asal *</label>
      <input id="mut-from-lok" type="text" class="field-input" list="mut-loc-list" value="${esc(_mutState.fromLokasi)}" placeholder="Contoh: Rak-A1" data-input="mut-from-lok">
    </div>`;

  const rejectedItems = Array.isArray(_mutState.rejectedList) ? _mutState.rejectedList : [];
  const rejectedHtml = rejectedItems.length ? `
    <div class="error-box" style="margin-bottom:14px">
      <h4>${SVG.warn} ${rejectedItems.length} Mutasi Ditolak Server (Karantina)</h4>
      <div style="font-size:12px;color:var(--tx2);margin-bottom:8px">Mutasi di bawah tidak dapat disinkronkan ke server dan telah dipindahkan dari antrean agar mutasi lain tetap berjalan.</div>
      ${rejectedItems.map(rm => `
        <div style="padding:8px 0;border-top:1px solid var(--divider);display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div style="min-width:0;font-size:12.5px">
            <b>${esc(rm.code)}</b> (${esc(rm.type)} ${fmtNumId(rm.qty)}) · <span style="color:var(--err)">${esc(rm.rejectedReason || 'Ditolak')}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" style="width:auto;flex-shrink:0" data-act="mut-dismiss-rejected" data-mut-id="${esc(rm.mutId)}">Tutup</button>
        </div>`).join('')}
    </div>` : '';

  root.innerHTML = `
    <div id="mut-hero-banner"></div>
    ${rejectedHtml}
    <datalist id="mut-loc-list">${datalistOpts}</datalist>

    <div class="list-card mut-form-card">
      <div style="padding:16px">
        <div class="mut-seg-bar" role="group" aria-label="Jenis mutasi barang">${typeTabsHtml}</div>

        <div class="mut-search-wrap" style="margin-top:12px">
          <label class="settings-label" for="mut-sku-search">Cari Barang (Kode / Nama / Spek)</label>
          <input id="mut-sku-search" type="text" class="field-input" autocomplete="off" placeholder="Ketik minimal 1 huruf atau scan kode..." value="${esc(_mutState.skuQuery)}" data-input="mut-sku-search">
          <div id="mut-sku-results" class="mut-search-dropdown" style="display:none"></div>
        </div>

        ${selectedMetaHtml}
        ${manualFieldsHtml}

        <div class="mut-form-main-grid" style="margin-top:12px">
          <div>
            <label class="settings-label" for="mut-qty">Jumlah (${esc(_mutState.unit || 'Unit')}) *</label>
            <input id="mut-qty" type="number" min="0.01" step="any" inputmode="decimal" class="field-input tnum" value="${esc(_mutState.qty)}" placeholder="0" data-input="mut-qty" data-enter-act="mut-submit">
          </div>
          ${locFieldsHtml}
        </div>

        <div id="mut-bal-preview">${buildBalancePreviewHtml()}</div>

        <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <button type="button" class="btn btn-ghost btn-sm" style="width:auto" data-act="mut-toggle-extra">${_mutState.showExtra ? 'Sembunyikan Detail Tambahan' : '+ Batch / No Ref / Alasan'}</button>
          <button type="button" class="btn btn-primary" style="flex:1;min-width:190px" id="mut-save-btn" data-act="mut-submit" ${_mutState.saving ? 'disabled' : ''}>
            ${_mutState.saving ? SVG.loader : SVG.check}<span>${_mutState.saving ? 'Menyimpan...' : `Catat ${MUT_TYPES[typ].label}`}</span>
          </button>
        </div>

        ${_mutState.showExtra ? `
          <div class="mut-extra-grid">
            <div>
              <label class="settings-label" for="mut-batch">Batch</label>
              <input id="mut-batch" type="text" class="field-input" value="${esc(_mutState.batch)}" placeholder="Opsional" data-input="mut-batch">
            </div>
            <div>
              <label class="settings-label" for="mut-refno">No Referensi (SJ / PO / BTB)</label>
              <input id="mut-refno" type="text" class="field-input" value="${esc(_mutState.refNo)}" placeholder="Mis: PO-2026-081" data-input="mut-ref">
            </div>
            <div>
              <label class="settings-label" for="mut-reason">Alasan</label>
              <select id="mut-reason" class="field-input" data-change="mut-reason">${reasonOpts}</select>
            </div>
            <div>
              <label class="settings-label" for="mut-note">Catatan</label>
              <input id="mut-note" type="text" class="field-input" value="${esc(_mutState.note)}" placeholder="Keterangan singkat..." data-input="mut-note">
            </div>
          </div>` : ''}
      </div>
    </div>

    <div id="mut-activity-box"></div>`;

  renderMutasiHeroBanner();
  renderMutasiActivitySection();
}

async function openStockCardModal(code, batch, lokasi, opts) {
  const o = opts || {};
  const acc = appState.currentAccount;
  const sheetName = o.sheetName || (acc && acc.sheetName) || _mutState.sheetName;
  if (!sheetName || !code) return;

  const modal = document.getElementById('modal-stock-card');
  const titleEl = document.getElementById('stock-card-title');
  const bodyEl = document.getElementById('modal-stock-card-body');
  if (!modal || !bodyEl) return;

  if (titleEl) titleEl.textContent = `Kartu Stok — ${code}`;
  bodyEl.innerHTML = renderSkeletonCards(2);
  modal.classList.add('open');
  resetModalScroll('modal-stock-card');
  focusModalOnOpen('modal-stock-card', '.modal-close');

  const isAdmin = !!(appState.auth && appState.auth.role === 'admin');
  const dashBlind = !isAdmin && typeof dashIsBlindContext === 'function' && dashIsBlindContext(sheetName);
  const isBlind = !!(o.blind) || dashBlind;
  _stockCardCtx = { sheetName, code, batch: batch || '', lokasi: lokasi || '', blind: isBlind, cutOffAt: o.cutOffAt || '' };

  let masterRows = (appState.rows && appState.rows.length && appState.currentAccount && appState.currentAccount.sheetName === sheetName)
    ? appState.rows
    : _mutState.masterRows;
  if (!masterRows || !masterRows.length) masterRows = await loadMutasiMasterFallback(sheetName);

  const mutRes = (_mutState.sheetName === sheetName && _mutState.mutations.length)
    ? { ok: true, mutations: _mutState.mutations, activePeriod: _mutState.activePeriod }
    : await fetchWarehouseMutations(sheetName, { activeOnly: false, status: 'ALL', skipFlush: true });

  const mutations = (mutRes && Array.isArray(mutRes.mutations)) ? mutRes.mutations : [];
  const codeLow = normProjKey(code);
  const batchLow = normProjKey(batch || '');
  const lokLow = normProjKey(lokasi || '');

  const matchingMaster = masterRows.filter(r => {
    if (normProjKey(r['Material Code']) !== codeLow) return false;
    if (batchLow && normProjKey(r['Batch']) !== batchLow) return false;
    if (lokLow && normProjKey(r['Lokasi']) !== lokLow) return false;
    return true;
  });

  const matchingMuts = mutations.filter(m => {
    if (!m || normProjKey(m.code) !== codeLow) return false;
    if (batchLow && m.batch && normProjKey(m.batch) !== batchLow) return false;
    if (lokLow) {
      const fLow = normProjKey(m.fromLokasi);
      const tLow = normProjKey(m.toLokasi);
      if (fLow !== lokLow && tLow !== lokLow) return false;
    }
    return true;
  }).sort((a, b) => (Date.parse(b.effectiveAt || b.createdAt) || 0) - (Date.parse(a.effectiveAt || a.createdAt) || 0));

  const proj = buildProjectedLedgerMap(masterRows, mutations, {
    sheetName,
    periodId: (mutRes && mutRes.activePeriod && mutRes.activePeriod.periodId) || '',
    cutOffAt: o.cutOffAt || ''
  });
  const binKey = lokasi ? binCompositeKey(code, batch || '', lokasi) : '';
  const bin = binKey ? proj.binMap.get(binKey) : null;
  const masterQty = bin ? bin.masterQty : matchingMaster.reduce((s, r) => s + (Number(r.stokMaster !== undefined ? r.stokMaster : r['Stok Inventory']) || 0), 0);
  const sampleInfo = matchingMaster[0] || matchingMuts[0] || {};
  const unit = sampleInfo['Unit'] || sampleInfo.unit || '';
  const name = sampleInfo['Material Name'] || sampleInfo.name || code;
  const esc = escapeHtml;

  const summaryHtml = isBlind ? `
    <div class="mut-sc-blind">
      ${SVG.info} <span>Mode Blind Count aktif: angka Master ERP dan Proyeksi disembunyikan selama sesi berlangsung. Anda tetap dapat melihat jejak aktivitas barang di rak ini.</span>
    </div>` : `
    <div class="mut-sc-kpis">
      <div class="mut-sc-kpi"><span>Master ERP</span><b class="tnum">${fmtNumId(masterQty)} ${esc(unit)}</b></div>
      <div class="mut-sc-kpi"><span>Net Mutasi</span><b class="tnum">${bin ? ((bin.netDelta > 0 ? '+' : '') + fmtNumId(bin.netDelta)) : '0'} ${esc(unit)}</b></div>
      <div class="mut-sc-kpi is-proj"><span>Proyeksi Stok</span><b class="tnum">${bin ? fmtNumId(bin.projectedQty) : fmtNumId(masterQty)} ${esc(unit)}</b></div>
    </div>`;

  const timelineHtml = matchingMuts.length ? matchingMuts.map(m => {
    const t = String(m.type || 'IN').toUpperCase();
    const tm = MUT_TYPES[t] || { label: t, cls: 'info', sign: '' };
    const isVoid = String(m.status || 'ACTIVE').toUpperCase() === 'VOID';
    const qtyCell = isBlind ? (isVoid ? 'VOID' : esc(tm.label)) : `${esc(tm.sign)}${fmtNumId(m.qty)} ${esc(m.unit || unit)}`;
    const locLine = t === 'MOVE'
      ? `${esc(m.fromLokasi || '-')} → ${esc(m.toLokasi || '-')}`
      : esc(t === 'IN' ? (m.toLokasi || '-') : (m.fromLokasi || '-'));
    return `
      <div class="mut-sc-row ${isVoid ? 'is-void' : ''}">
        <div class="mut-log-badge ${isVoid ? 'void' : tm.cls}">${esc(tm.label)}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;color:var(--tx)">${locLine}${m.batch ? ' · Batch ' + esc(m.batch) : ''} ${isVoid ? '<span class="mut-chip-void">VOID</span>' : ''}</div>
          <div style="font-size:12px;color:var(--tx3)">${esc(m.createdBy || '-')} · ${esc(fmtTs(m.effectiveAt || m.createdAt))}${m.refNo ? ' · Ref ' + esc(m.refNo) : ''}${m.reason ? ' · ' + esc(m.reason) : ''}</div>
        </div>
        <div class="tnum" style="font-weight:800;font-size:13.5px;color:var(--tx)">${qtyCell}</div>
      </div>`;
  }).join('') : `<div style="padding:18px;text-align:center;color:var(--tx3);font-size:13px">Belum ada mutasi harian untuk item &amp; rak ini di periode aktif.</div>`;

  bodyEl.innerHTML = `
    <div style="margin-bottom:12px">
      <div class="mcard-code" style="font-size:16px">${esc(code)}</div>
      <div style="font-weight:600;font-size:13.5px;color:var(--tx2);margin-top:2px">${esc(name)}</div>
      <div style="font-size:12px;color:var(--tx3);margin-top:2px">${[lokasi ? 'Rak: <b>' + esc(lokasi) + '</b>' : '', batch ? 'Batch: <b>' + esc(batch) + '</b>' : ''].filter(Boolean).join(' · ')}</div>
    </div>
    ${summaryHtml}
    <div class="section-label" style="margin-top:14px">Riwayat Mutasi (${matchingMuts.length})</div>
    <div class="list-card">${timelineHtml}</div>`;
}

function closeStockCardModal() {
  document.getElementById('modal-stock-card')?.classList.remove('open');
  restoreModalFocus('modal-stock-card');
}
