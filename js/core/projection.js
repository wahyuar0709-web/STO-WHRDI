// ====== ENGINE PROYEKSI STOK LEDGER & SMART EXCEL MAPPER ======
const MASTER_TARGET_FIELDS = [
  { key: 'Material Code', label: 'Material Code', required: true },
  { key: 'Material Name', label: 'Material Name', required: true },
  { key: 'Lokasi', label: 'Lokasi', required: false, dualDefault: 'GUDANG-UTAMA' },
  { key: 'Stok Inventory', label: 'Stok Inventory', required: false, dualDefault: 0 },
  { key: 'Unit', label: 'Unit / Satuan', required: true },
  { key: 'Spesifikasi', label: 'Spesifikasi', required: false },
  { key: 'Kategori', label: 'Kategori', required: false },
  { key: 'Tanggal Kedatangan', label: 'Tanggal Kedatangan', required: false },
  { key: 'Batch', label: 'Batch', required: false },
  { key: 'Supplier', label: 'Supplier', required: false }
];

const SMART_HEADER_SYNONYMS = {
  'Material Code': ['material code', 'item code', 'part no', 'part number', 'sku', 'kode barang', 'kode material', 'kode', 'item id', 'code', 'no item', 'material no', 'part_no', 'kd_barang'],
  'Material Name': ['material name', 'item name', 'description', 'nama barang', 'deskripsi', 'part name', 'nama item', 'item description', 'uraian', 'product name', 'nama', 'desc', 'material_name'],
  'Spesifikasi': ['spesifikasi', 'specification', 'spec', 'spek', 'part spec', 'detail', 'ukuran', 'size', 'model', 'type', 'tipe', 'remark', 'remarks', 'keterangan', 'spesifications'],
  'Kategori': ['kategori', 'category', 'group', 'grup', 'klasifikasi', 'class', 'jenis', 'material group', 'item group', 'sub category', 'kelompok'],
  'Tanggal Kedatangan': ['tanggal kedatangan', 'arrival date', 'tgl datang', 'tanggal masuk', 'tgl masuk', 'received date', 'gr date', 'created date', 'last update', 'update date', 'date', 'tanggal', 'tgl'],
  'Batch': ['batch', 'lot', 'lot no', 'batch no', 'serial', 'serial no', 'no batch', 'kode batch', 'heat no', 'po no'],
  'Lokasi': ['lokasi', 'location', 'bin', 'rak', 'rack', 'shelf', 'warehouse loc', 'storage bin', 'area', 'zone', 'slot', 'posisi', 'gudang', 'bin location', 'bin loc'],
  'Stok Inventory': ['stok inventory', 'stock inventory', 'stok sistem', 'stock', 'qty', 'quantity', 'on hand', 'stock on hand', 'soh', 'balance', 'jumlah', 'saldo', 'stok', 'qty on hand', 'ending stock', 'available qty', 'qty stok'],
  'Unit': ['unit', 'uom', 'satuan', 'unit of measure', 'pkg', 'kemasan'],
  'Supplier': ['supplier', 'vendor', 'pemasok', 'distributor', 'merk', 'brand', 'maker', 'manufacturer', 'principle', 'produsen', 'manufacture'],
  '__level': ['level', 'lvl', 'lv', 'hierarchy', 'tree level', 'tingkat'],
  '__status': ['status', 'item status', 'row status', 'active', 'flag']
};

const UNIT_NORMALIZATION_MAP = {
  pc: 'Pcs',
  pcs: 'Pcs',
  pz: 'Pcs',
  pce: 'Pcs',
  piece: 'Pcs',
  pieces: 'Pcs',
  buah: 'Pcs',
  bh: 'Pcs',
  set: 'Set',
  sets: 'Set',
  mtr: 'Meter',
  meter: 'Meter',
  meters: 'Meter',
  m: 'Meter',
  roll: 'Roll',
  rolls: 'Roll',
  rol: 'Roll',
  box: 'Box',
  boxes: 'Box',
  bx: 'Box',
  dus: 'Dus',
  kg: 'Kg',
  kgs: 'Kg',
  kilogram: 'Kg',
  gr: 'Gram',
  gram: 'Gram',
  ltr: 'Liter',
  liter: 'Liter',
  liters: 'Liter',
  l: 'Liter',
  unit: 'Unit',
  units: 'Unit',
  btl: 'Botol',
  botol: 'Botol',
  bottle: 'Botol',
  pack: 'Pack',
  pck: 'Pack',
  pak: 'Pack',
  pair: 'Pair',
  pairs: 'Pair',
  psg: 'Pair',
  pasang: 'Pair',
  lbr: 'Lbr',
  lembar: 'Lbr',
  sht: 'Lbr',
  sheet: 'Lbr',
  btg: 'Btg',
  batang: 'Btg'
};

function normProjKey(v) {
  let s = String(v === undefined || v === null ? '' : v).trim();
  if (/^'[=+\-@]/.test(s)) s = s.slice(1);
  return s.replace(/\s+/g, ' ').toLowerCase();
}

function binCompositeKey(code, batch, lokasi) {
  const c = normProjKey(code);
  if (!c) return '';
  return c + '\u0001' + normProjKey(batch) + '\u0001' + normProjKey(lokasi);
}

function skuBatchKey(code, batch) {
  const c = normProjKey(code);
  if (!c) return '';
  return c + '\u0001' + normProjKey(batch);
}

function isMutationActive(m) {
  return !!(m && String(m.status || 'ACTIVE').toUpperCase() === 'ACTIVE');
}

function cleanMultilineText(val) {
  if (val === undefined || val === null) return '';
  return String(val).replace(/[\uFEFF\u00A0\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function normalizeUnitLabel(rawUnit) {
  const cleaned = cleanMultilineText(rawUnit);
  if (!cleaned) return '';
  const low = cleaned.toLowerCase();
  return UNIT_NORMALIZATION_MAP[low] || cleaned;
}

function _isLeafLevelValue(raw) {
  const s = normProjKey(raw);
  if (!s) return false;
  if (/^(lv|lvl|level)?\s*[-:]?\s*4\b/.test(s)) return true;
  if (s === '4' || s === 'leaf' || s === 'item') return true;
  return false;
}

function _isServiceCode(rawCode) {
  const c = normProjKey(rawCode);
  return c.startsWith('serv') || c.startsWith('jasa-') || c.startsWith('svc-');
}

function detectHeaderRowIndex(aoaRows) {
  if (!Array.isArray(aoaRows) || !aoaRows.length) return 0;
  const maxScan = Math.min(15, aoaRows.length);
  const allSyn = new Set();
  Object.values(SMART_HEADER_SYNONYMS).forEach(arr => arr.forEach(s => allSyn.add(s)));

  let bestIdx = 0;
  let bestScore = -1;
  for (let r = 0; r < maxScan; r++) {
    const row = Array.isArray(aoaRows[r]) ? aoaRows[r] : [];
    const seen = new Set();
    let nonEmpty = 0;
    let synHits = 0;
    for (let c = 0; c < row.length; c++) {
      const txt = cleanMultilineText(row[c]).toLowerCase();
      if (!txt) continue;
      nonEmpty++;
      if (!seen.has(txt)) {
        seen.add(txt);
        if (allSyn.has(txt)) synHits += 3;
        else {
          for (const syn of allSyn) {
            if (syn.length >= 4 && (txt === syn || txt.includes(syn))) {
              synHits += 1;
              break;
            }
          }
        }
      }
    }
    if (nonEmpty < 2) continue;
    const score = synHits * 10 + Math.min(nonEmpty, 15);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
}

function inferSmartColumnMapping(rawHeaders, sampleRows) {
  const headers = (Array.isArray(rawHeaders) ? rawHeaders : []).map(h => String(h || '').trim()).filter(Boolean);
  const samples = Array.isArray(sampleRows) ? sampleRows.slice(0, 80) : [];
  const mapping = {};
  const confidence = {};
  const usedHeaders = new Set();

  const scoreMatch = (targetKey, hdr) => {
    const low = cleanMultilineText(hdr).toLowerCase();
    if (!low) return 0;
    const targetLow = targetKey.toLowerCase();
    if (low === targetLow) return 100;
    const syns = SMART_HEADER_SYNONYMS[targetKey] || [];
    for (let i = 0; i < syns.length; i++) {
      if (low === syns[i]) return 95 - i;
    }
    for (let i = 0; i < syns.length; i++) {
      if (syns[i].length >= 4 && low.includes(syns[i])) return 70 - Math.min(20, i);
    }
    if (targetKey === 'Material Code' && low.includes('code') && !low.includes('parent') && !low.includes('qr')) return 62;
    if (targetKey === 'Material Name' && (low.includes('name') || low.includes('desc')) && !low.includes('parent')) return 60;
    return 0;
  };

  // Pass 1: score all candidate pairs
  const targetKeys = MASTER_TARGET_FIELDS.map(f => f.key).concat(['__level', '__status']);
  const candidates = [];
  targetKeys.forEach(tk => {
    headers.forEach(h => {
      const sc = scoreMatch(tk, h);
      if (sc > 0) candidates.push({ tk, h, sc });
    });
  });
  candidates.sort((a, b) => b.sc - a.sc);
  candidates.forEach(c => {
    if (mapping[c.tk] || usedHeaders.has(c.h)) return;
    mapping[c.tk] = c.h;
    confidence[c.tk] = c.sc;
    usedHeaders.add(c.h);
  });

  // Analyze sample diagnostics
  const levelCol = mapping.__level || '';
  const levelCounts = {};
  let hasLeafLevel = false;
  let hasNonLeafLevel = false;
  let servCodeCount = 0;
  let multilineCount = 0;
  const unitRawSet = new Set();

  const codeCol = mapping['Material Code'] || '';
  const unitCol = mapping['Unit'] || '';
  samples.forEach(r => {
    if (!r || typeof r !== 'object') return;
    if (levelCol) {
      const lv = cleanMultilineText(r[levelCol]);
      if (lv) {
        levelCounts[lv] = (levelCounts[lv] || 0) + 1;
        if (_isLeafLevelValue(lv)) hasLeafLevel = true;
        else hasNonLeafLevel = true;
      }
    }
    if (codeCol && _isServiceCode(r[codeCol])) servCodeCount++;
    if (unitCol && r[unitCol]) unitRawSet.add(cleanMultilineText(r[unitCol]));
    Object.values(r).forEach(v => {
      if (typeof v === 'string' && /[\r\n]/.test(v)) multilineCount++;
    });
  });

  const missingCore = ['Material Code', 'Material Name', 'Unit'].filter(k => !mapping[k]);
  const missingStock = !mapping['Stok Inventory'];
  const missingLokasi = !mapping['Lokasi'];

  return {
    headers,
    mapping,
    confidence,
    levelCol,
    levelCounts,
    hasHierarchyLevels: !!(levelCol && hasLeafLevel && hasNonLeafLevel),
    hasServCodes: servCodeCount > 0,
    servCodeSampleCount: servCodeCount,
    multilineSampleCount: multilineCount,
    sampleUnits: [...unitRawSet].slice(0, 20),
    missingCore,
    missingStock,
    missingLokasi,
    isExactStandard: MASTER_TARGET_FIELDS
      .filter(f => f.key !== 'Kategori')
      .every(f => mapping[f.key] === f.key)
  };
}

function analyzeImportRows(rawObjects, mapping) {
  const list = Array.isArray(rawObjects) ? rawObjects : [];
  const codeCol = mapping['Material Code'] || 'Material Code';
  const nameCol = mapping['Material Name'] || 'Material Name';
  const spekCol = mapping['Spesifikasi'] || 'Spesifikasi';
  const unitCol = mapping['Unit'] || 'Unit';
  const levelCol = mapping.__level || '';

  let leafCount = 0;
  let nonLeafCount = 0;
  let servCount = 0;
  let multilineCells = 0;
  const unitVariants = {};
  const descGroups = new Map();

  list.forEach(r => {
    if (!r || typeof r !== 'object') return;
    const code = cleanMultilineText(r[codeCol]);
    const name = cleanMultilineText(r[nameCol]);
    const spek = cleanMultilineText(r[spekCol]);
    const unit = cleanMultilineText(r[unitCol]);
    if (levelCol) {
      const lv = cleanMultilineText(r[levelCol]);
      if (_isLeafLevelValue(lv)) leafCount++;
      else if (lv) nonLeafCount++;
    }
    if (_isServiceCode(code)) servCount++;
    if (unit) {
      const normU = normalizeUnitLabel(unit);
      if (normU !== unit) unitVariants[unit] = normU;
    }
    const vals = Object.values(r);
    for (let i = 0; i < vals.length; i++) {
      if (typeof vals[i] === 'string' && /[\r\n]/.test(vals[i])) multilineCells++;
    }
    if (code && name && !_isServiceCode(code) && (!levelCol || _isLeafLevelValue(r[levelCol]) || nonLeafCount === 0)) {
      const descKey = normProjKey(name) + '\u0001' + normProjKey(spek);
      if (!descGroups.has(descKey)) descGroups.set(descKey, new Set());
      descGroups.get(descKey).add(code);
    }
  });

  const duplicateDescGroups = [];
  descGroups.forEach((codesSet, key) => {
    if (codesSet.size > 1) {
      const parts = key.split('\u0001');
      duplicateDescGroups.push({
        name: parts[0],
        spek: parts[1] || '',
        codes: [...codesSet]
      });
    }
  });

  return {
    totalRaw: list.length,
    leafCount,
    nonLeafCount,
    servCount,
    multilineCells,
    unitVariants,
    duplicateDescGroups
  };
}

function parseLocaleNumberString(raw) {
  if (typeof raw === 'number') return raw;
  const s = String(raw === undefined || raw === null ? '' : raw).trim().replace(/\s+/g, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      return Number(s.replace(/\./g, '').replace(',', '.'));
    }
    return Number(s.replace(/,/g, ''));
  }
  if (lastComma !== -1) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(s)) {
      return Number(s.replace(/,/g, ''));
    }
    return Number(s.replace(',', '.'));
  }
  if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) {
    return Number(s.replace(/\./g, ''));
  }
  return Number(s);
}

function buildNormalizedMasterRows(rawObjects, mapping, options = {}) {
  const list = Array.isArray(rawObjects) ? rawObjects : [];
  const opts = options || {};
  const map = mapping || {};
  const leafOnly = !!opts.leafOnly && !!map.__level;
  const excludeServ = !!opts.excludeServ;
  const cleanMultiline = opts.cleanMultiline !== false;
  const normalizeUnits = opts.normalizeUnits !== false;
  const hasQtyCol = !!map['Stok Inventory'];
  const hasLokCol = !!map['Lokasi'];
  const defaultQty = (opts.defaultQty !== undefined && opts.defaultQty !== '') ? Number(opts.defaultQty) : 0;
  const defaultLokasi = (opts.defaultLokasi !== undefined && opts.defaultLokasi !== null) ? String(opts.defaultLokasi).trim() : 'GUDANG-UTAMA';

  const stats = {
    rawCount: list.length,
    keptCount: 0,
    excludedLevel: 0,
    excludedServ: 0,
    excludedEmptyCode: 0,
    cleanedMultiline: 0,
    normalizedUnits: 0
  };

  const normText = (val) => {
    if (val === undefined || val === null) return '';
    const s = String(val);
    if (cleanMultiline && /[\r\n\t]/.test(s)) stats.cleanedMultiline++;
    return cleanMultiline ? cleanMultilineText(s) : s.trim();
  };

  const out = [];
  const descGroups = new Map();

  for (let i = 0; i < list.length; i++) {
    const src = list[i];
    if (!src || typeof src !== 'object') continue;

    if (leafOnly) {
      const lv = cleanMultilineText(src[map.__level]);
      if (!_isLeafLevelValue(lv)) {
        stats.excludedLevel++;
        continue;
      }
    }

    const code = normText(map['Material Code'] ? src[map['Material Code']] : src['Material Code']);
    if (!code) {
      stats.excludedEmptyCode++;
      continue;
    }
    if (excludeServ && _isServiceCode(code)) {
      stats.excludedServ++;
      continue;
    }

    const name = normText(map['Material Name'] ? src[map['Material Name']] : src['Material Name']);
    const spek = normText(map['Spesifikasi'] ? src[map['Spesifikasi']] : src['Spesifikasi']);
    const kat = normText(map['Kategori'] ? src[map['Kategori']] : src['Kategori']);
    const tglRaw = map['Tanggal Kedatangan'] ? src[map['Tanggal Kedatangan']] : src['Tanggal Kedatangan'];
    const batch = normText(map['Batch'] ? src[map['Batch']] : src['Batch']);
    const supplier = normText(map['Supplier'] ? src[map['Supplier']] : src['Supplier']);

    let lokasi = normText(hasLokCol ? src[map['Lokasi']] : '');
    if (!lokasi) lokasi = hasLokCol ? '' : defaultLokasi;

    const rawUnit = normText(map['Unit'] ? src[map['Unit']] : src['Unit']);
    const unit = normalizeUnits ? normalizeUnitLabel(rawUnit) : rawUnit;
    if (normalizeUnits && unit !== rawUnit) stats.normalizedUnits++;

    let qtyVal = hasQtyCol ? src[map['Stok Inventory']] : defaultQty;
    if (hasQtyCol) {
      if (qtyVal === '' || qtyVal === null || qtyVal === undefined) {
        qtyVal = (opts.fillEmptyQtyZero ? 0 : '');
      } else {
        const cleanedNum = typeof qtyVal === 'number' ? qtyVal : parseLocaleNumberString(qtyVal);
        qtyVal = isFinite(cleanedNum) ? cleanedNum : '';
      }
    }

    let tglClean = '';
    if (tglRaw !== undefined && tglRaw !== null && String(tglRaw).trim() !== '') {
      if (typeof parseSafeDate === 'function') {
        const pd = parseSafeDate(tglRaw);
        tglClean = pd
          ? `${pd.getFullYear()}-${String(pd.getMonth() + 1).padStart(2, '0')}-${String(pd.getDate()).padStart(2, '0')}`
          : normText(tglRaw);
      } else {
        tglClean = normText(tglRaw);
      }
    }

    const rowObj = {
      'Material Code': code,
      'Material Name': name,
      'Spesifikasi': spek,
      'Kategori': kat,
      'Tanggal Kedatangan': tglClean,
      'Batch': batch,
      'Lokasi': lokasi,
      'Stok Inventory': qtyVal,
      'Unit': unit,
      'Supplier': supplier
    };
    out.push(rowObj);
    stats.keptCount++;

    if (name) {
      const dk = normProjKey(name) + '\u0001' + normProjKey(spek);
      if (!descGroups.has(dk)) descGroups.set(dk, new Set());
      descGroups.get(dk).add(code);
    }
  }

  const duplicateDescGroups = [];
  descGroups.forEach((codes, dk) => {
    if (codes.size > 1) {
      const p = dk.split('\u0001');
      duplicateDescGroups.push({ name: p[0], spek: p[1] || '', codes: [...codes] });
    }
  });
  stats.duplicateDescGroups = duplicateDescGroups;

  return { rows: out, stats };
}

function aggregateMasterRowsByCode(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const groups = new Map();
  let sourceWithBatch = 0;

  for (let i = 0; i < list.length; i++) {
    const src = list[i];
    if (!src || typeof src !== 'object') continue;
    const rawCode = String(src['Material Code'] === undefined || src['Material Code'] === null ? '' : src['Material Code']).trim();
    const key = normProjKey(rawCode) || ('__row_' + i);
    const batchStr = String(src['Batch'] === undefined || src['Batch'] === null ? '' : src['Batch']).trim();
    if (batchStr) sourceWithBatch++;

    const rawQty = src['Stok Inventory'];
    const numQty = (rawQty === '' || rawQty === null || rawQty === undefined)
      ? NaN
      : (typeof rawQty === 'number' ? rawQty : parseLocaleNumberString(rawQty));
    const hasNum = isFinite(numQty);
    const lok = String(src['Lokasi'] === undefined || src['Lokasi'] === null ? '' : src['Lokasi']).trim();
    const tgl = String(src['Tanggal Kedatangan'] === undefined || src['Tanggal Kedatangan'] === null ? '' : src['Tanggal Kedatangan']).trim();

    let g = groups.get(key);
    if (!g) {
      g = {
        row: {
          'Material Code': rawCode,
          'Material Name': String(src['Material Name'] ?? '').trim(),
          'Spesifikasi': String(src['Spesifikasi'] ?? '').trim(),
          'Kategori': String(src['Kategori'] ?? '').trim(),
          'Tanggal Kedatangan': tgl,
          'Batch': '',
          'Lokasi': lok,
          'Stok Inventory': hasNum ? numQty : '',
          'Unit': String(src['Unit'] ?? '').trim(),
          'Supplier': String(src['Supplier'] ?? '').trim()
        },
        hasNumeric: hasNum,
        sumQty: hasNum ? numQty : 0,
        rowCount: 1,
        lokStock: new Map(),
        dates: new Set()
      };
      if (lok) g.lokStock.set(lok, hasNum ? numQty : 0);
      if (tgl) g.dates.add(tgl);
      groups.set(key, g);
    } else {
      g.rowCount++;
      if (hasNum) {
        g.hasNumeric = true;
        g.sumQty += numQty;
      }
      if (!g.row['Material Name'] && src['Material Name']) g.row['Material Name'] = String(src['Material Name']).trim();
      if (!g.row['Spesifikasi'] && src['Spesifikasi']) g.row['Spesifikasi'] = String(src['Spesifikasi']).trim();
      if (!g.row['Kategori'] && src['Kategori']) g.row['Kategori'] = String(src['Kategori']).trim();
      if (!g.row['Unit'] && src['Unit']) g.row['Unit'] = String(src['Unit']).trim();
      if (!g.row['Supplier'] && src['Supplier']) g.row['Supplier'] = String(src['Supplier']).trim();
      if (lok) g.lokStock.set(lok, (g.lokStock.get(lok) || 0) + (hasNum ? numQty : 0));
      if (tgl) g.dates.add(tgl);
    }
  }

  const out = [];
  let totalStok = 0;
  let mergedRowCount = 0;
  groups.forEach((g) => {
    if (g.hasNumeric) {
      const cleanSum = Math.round(g.sumQty * 1000000) / 1000000;
      g.row['Stok Inventory'] = cleanSum;
      totalStok += cleanSum;
    }
    if (g.lokStock.size > 0) {
      let bestLok = '';
      let bestQty = -Infinity;
      g.lokStock.forEach((q, lk) => {
        if (q > bestQty) { bestQty = q; bestLok = lk; }
      });
      if (bestLok) g.row['Lokasi'] = bestLok;
    }
    g.row['Tanggal Kedatangan'] = g.dates.size === 1 ? [...g.dates][0] : '';
    g.row['Batch'] = '';
    if (g.rowCount > 1) mergedRowCount += (g.rowCount - 1);
    out.push(g.row);
  });

  return {
    rows: out,
    stats: {
      sourceRows: list.length,
      groupedItems: out.length,
      collapsedCount: mergedRowCount,
      sourceWithBatch,
      totalStok: Math.round(totalStok * 1000000) / 1000000
    }
  };
}

// ====== LEDGER STOCK PROJECTION ======
function _resolveMutTimeMs(m) {
  const raw = m && (m.effectiveAt || m.createdAt);
  if (!raw) return 0;
  if (typeof parseSafeDate === 'function') {
    const d = parseSafeDate(raw);
    return d ? d.getTime() : 0;
  }
  const t = Date.parse(raw);
  return isNaN(t) ? 0 : t;
}

function buildProjectedLedgerMap(masterRows, mutations, opts = {}) {
  const master = Array.isArray(masterRows) ? masterRows : [];
  const muts = Array.isArray(mutations) ? mutations : [];
  const periodId = String(opts.periodId || '').trim();
  const sheetName = String(opts.sheetName || '').trim();
  let cutOffMs = Infinity;
  if (opts.cutOffAt) {
    const pd = typeof parseSafeDate === 'function' ? parseSafeDate(opts.cutOffAt) : new Date(opts.cutOffAt);
    if (pd && !isNaN(pd.getTime())) cutOffMs = pd.getTime();
  }

  const binMap = new Map();
  const grpMap = new Map();
  const itemMetaByCode = new Map();
  const masterCodes = new Set();

  const ensureBin = (code, batch, lokasi, seed) => {
    const k = binCompositeKey(code, batch, lokasi);
    if (!k) return null;
    if (!binMap.has(k)) {
      binMap.set(k, {
        key: k,
        code: String(code || '').trim(),
        batch: String(batch || '').trim(),
        lokasi: String(lokasi || '').trim(),
        name: String((seed && (seed['Material Name'] || seed.name)) || '').trim(),
        spek: String((seed && (seed['Spesifikasi'] || seed.spek)) || '').trim(),
        kategori: String((seed && (seed['Kategori'] || seed.kategori)) || '').trim(),
        unit: String((seed && (seed['Unit'] || seed.unit)) || '').trim(),
        supplier: String((seed && (seed['Supplier'] || seed.supplier)) || '').trim(),
        masterQty: 0,
        inQty: 0,
        outQty: 0,
        rejectQty: 0,
        moveInQty: 0,
        moveOutQty: 0,
        netDelta: 0,
        projectedQty: 0,
        mutCount: 0,
        postCutOffCount: 0,
        lastMutAt: '',
        recentMut: [],
        postCutOffMutations: [],
        inMaster: !!(seed && seed._inMaster)
      });
    }
    return binMap.get(k);
  };

  const ensureGrp = (code, batch, seed) => {
    const gk = skuBatchKey(code, batch);
    if (!gk) return null;
    if (!grpMap.has(gk)) {
      grpMap.set(gk, {
        key: gk,
        code: String(code || '').trim(),
        batch: String(batch || '').trim(),
        name: String((seed && (seed['Material Name'] || seed.name)) || '').trim(),
        spek: String((seed && (seed['Spesifikasi'] || seed.spek)) || '').trim(),
        kategori: String((seed && (seed['Kategori'] || seed.kategori)) || '').trim(),
        unit: String((seed && (seed['Unit'] || seed.unit)) || '').trim(),
        masterQty: 0,
        inQty: 0,
        outQty: 0,
        rejectQty: 0,
        moveQty: 0,
        netDelta: 0,
        projectedQty: 0,
        mutCount: 0,
        postCutOffCount: 0
      });
    }
    return grpMap.get(gk);
  };

  master.forEach(r => {
    if (!r) return;
    const code = String(r['Material Code'] || '').trim();
    if (!code) return;
    masterCodes.add(normProjKey(code));
    const batch = String(r['Batch'] || '').trim();
    const lokasi = String(r['Lokasi'] || '').trim();
    const qty = Number(r.stokMaster !== undefined ? r.stokMaster : r['Stok Inventory']) || 0;
    const meta = {
      code,
      name: String(r['Material Name'] || '').trim(),
      spek: String(r['Spesifikasi'] || '').trim(),
      kategori: String(r['Kategori'] || '').trim(),
      unit: String(r['Unit'] || '').trim(),
      supplier: String(r['Supplier'] || '').trim()
    };
    if (!itemMetaByCode.has(normProjKey(code))) itemMetaByCode.set(normProjKey(code), meta);

    const b = ensureBin(code, batch, lokasi, Object.assign({ _inMaster: true }, r));
    if (b) {
      b.inMaster = true;
      b.masterQty += qty;
    }
    const g = ensureGrp(code, batch, r);
    if (g) g.masterQty += qty;
  });

  const nowDate = new Date();
  const todayYmd = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  const dailyTotals = { activeCount: 0, todayCount: 0, pendingCount: 0, inQty: 0, outQty: 0, moveQty: 0, rejectQty: 0 };
  const skuAgg = new Map();
  const catAgg = new Map();

  const touchBinMut = (bin, deltaType, m, isPostCutOff) => {
    if (!bin) return;
    if (isPostCutOff) {
      bin.postCutOffCount++;
      if (bin.postCutOffMutations.length < 5) bin.postCutOffMutations.push(m);
      return;
    }
    const q = Number(m.qty) || 0;
    if (deltaType === 'IN') bin.inQty += q;
    else if (deltaType === 'OUT') bin.outQty += q;
    else if (deltaType === 'REJECT') bin.rejectQty += q;
    else if (deltaType === 'MOVE_IN') bin.moveInQty += q;
    else if (deltaType === 'MOVE_OUT') bin.moveOutQty += q;
    bin.mutCount++;
    const iso = String(m.effectiveAt || m.createdAt || '');
    if (iso && (!bin.lastMutAt || iso > bin.lastMutAt)) bin.lastMutAt = iso;
    if (bin.recentMut.length < 6) bin.recentMut.push(m);
  };

  muts.forEach(m => {
    if (!isMutationActive(m)) return;
    if (sheetName && m.sheetName && m.sheetName !== sheetName) return;
    if (periodId && m.periodId && m.periodId !== periodId) return;

    const typ = String(m.type || '').toUpperCase();
    const qty = Number(m.qty) || 0;
    if (!(qty > 0)) return;
    const code = String(m.code || '').trim();
    if (!code) return;
    const batch = String(m.batch || '').trim();
    const fallbackMeta = itemMetaByCode.get(normProjKey(code)) || {};
    const seed = {
      name: m.name || fallbackMeta.name || '',
      spek: m.spek || fallbackMeta.spek || '',
      kategori: m.kategori || fallbackMeta.kategori || '',
      unit: m.unit || fallbackMeta.unit || '',
      supplier: fallbackMeta.supplier || ''
    };

    const effMs = _resolveMutTimeMs(m);
    const isPostCutOff = isFinite(cutOffMs) && effMs > 0 && effMs > cutOffMs;

    if (!isPostCutOff) {
      dailyTotals.activeCount++;
      if (m._pendingSync) dailyTotals.pendingCount++;
      const effIso = String(m.effectiveAt || m.createdAt || '');
      if (effIso && effIso.slice(0, 10) === todayYmd) dailyTotals.todayCount++;
      else if (effMs) {
        const md = new Date(effMs);
        const ymd = `${md.getFullYear()}-${String(md.getMonth() + 1).padStart(2, '0')}-${String(md.getDate()).padStart(2, '0')}`;
        if (ymd === todayYmd) dailyTotals.todayCount++;
      }
      if (typ === 'IN') dailyTotals.inQty += qty;
      else if (typ === 'OUT') dailyTotals.outQty += qty;
      else if (typ === 'MOVE') dailyTotals.moveQty += qty;
      else if (typ === 'REJECT') dailyTotals.rejectQty += qty;

      const sk = normProjKey(code);
      if (!skuAgg.has(sk)) {
        skuAgg.set(sk, {
          code,
          name: seed.name,
          unit: seed.unit,
          kategori: seed.kategori,
          inQty: 0,
          outQty: 0,
          moveQty: 0,
          rejectQty: 0,
          mutCount: 0
        });
      }
      const sa = skuAgg.get(sk);
      sa.mutCount++;
      if (typ === 'IN') sa.inQty += qty;
      else if (typ === 'OUT') sa.outQty += qty;
      else if (typ === 'MOVE') sa.moveQty += qty;
      else if (typ === 'REJECT') sa.rejectQty += qty;

      const catKey = seed.kategori || 'Tanpa Kategori';
      if (!catAgg.has(catKey)) catAgg.set(catKey, { kategori: catKey, inQty: 0, outQty: 0, moveQty: 0, rejectQty: 0, count: 0 });
      const ca = catAgg.get(catKey);
      ca.count++;
      if (typ === 'IN') ca.inQty += qty;
      else if (typ === 'OUT') ca.outQty += qty;
      else if (typ === 'MOVE') ca.moveQty += qty;
      else if (typ === 'REJECT') ca.rejectQty += qty;
    }

    const g = ensureGrp(code, batch, seed);
    if (g) {
      if (isPostCutOff) {
        g.postCutOffCount++;
      } else {
        g.mutCount++;
        if (typ === 'IN') g.inQty += qty;
        else if (typ === 'OUT') g.outQty += qty;
        else if (typ === 'REJECT') g.rejectQty += qty;
        else if (typ === 'MOVE') g.moveQty += qty;
      }
    }

    if (typ === 'IN') {
      const toBin = ensureBin(code, batch, m.toLokasi || m.fromLokasi, seed);
      touchBinMut(toBin, 'IN', m, isPostCutOff);
    } else if (typ === 'OUT' || typ === 'REJECT') {
      const fromBin = ensureBin(code, batch, m.fromLokasi || m.toLokasi, seed);
      touchBinMut(fromBin, typ, m, isPostCutOff);
    } else if (typ === 'MOVE') {
      const fromBin = ensureBin(code, batch, m.fromLokasi, seed);
      const toBin = ensureBin(code, batch, m.toLokasi, seed);
      touchBinMut(fromBin, 'MOVE_OUT', m, isPostCutOff);
      touchBinMut(toBin, 'MOVE_IN', m, isPostCutOff);
    }
  });

  const negativeBins = [];
  binMap.forEach(b => {
    b.netDelta = b.inQty + b.moveInQty - b.outQty - b.rejectQty - b.moveOutQty;
    b.projectedQty = b.masterQty + b.netDelta;
    if (b.projectedQty < 0) negativeBins.push(b);
  });

  grpMap.forEach(g => {
    g.netDelta = g.inQty - g.outQty - g.rejectQty;
    g.projectedQty = g.masterQty + g.netDelta;
  });

  const topMovers = [...skuAgg.values()]
    .map(s => Object.assign({}, s, { totalVolume: s.inQty + s.outQty + s.moveQty + s.rejectQty }))
    .sort((a, b) => (b.mutCount - a.mutCount) || (b.totalVolume - a.totalVolume))
    .slice(0, 10);

  return {
    binMap,
    grpMap,
    masterCodes,
    dailyTotals,
    negativeBins,
    topMovers,
    byCategory: [...catAgg.values()].sort((a, b) => b.count - a.count)
  };
}

function formatMutDeltaSummary(b) {
  if (!b) return '';
  const parts = [];
  if (b.inQty > 0) parts.push(`+${b.inQty} masuk`);
  if (b.outQty > 0) parts.push(`-${b.outQty} keluar`);
  if (b.rejectQty > 0) parts.push(`-${b.rejectQty} rusak`);
  if (b.moveInQty > 0) parts.push(`+${b.moveInQty} pindah masuk`);
  if (b.moveOutQty > 0) parts.push(`-${b.moveOutQty} pindah keluar`);
  return parts.join(' · ');
}

function applyLedgerProjectionToStoRows(masterRows, mutations, opts = {}) {
  const proj = buildProjectedLedgerMap(masterRows, mutations, opts);
  const master = Array.isArray(masterRows) ? masterRows : [];
  const enriched = [];
  const seenBinKeys = new Set();

  master.forEach(r => {
    if (!r) return;
    const code = String(r['Material Code'] || '').trim();
    const batch = String(r['Batch'] || '').trim();
    const lokasi = String(r['Lokasi'] || '').trim();
    const bk = binCompositeKey(code, batch, lokasi);
    const bin = bk ? proj.binMap.get(bk) : null;
    const masterQty = Number(r['Stok Inventory']) || 0;

    let projectedQty = masterQty;
    let mutNet = 0;
    if (bin && !seenBinKeys.has(bk)) {
      seenBinKeys.add(bk);
      mutNet = bin.netDelta;
      projectedQty = masterQty + mutNet;
    } else if (bin && seenBinKeys.has(bk)) {
      // Duplicate row in master with identical code+batch+lokasi: do not double-apply bin delta
      projectedQty = masterQty;
      mutNet = 0;
    }

    const row = Object.assign({}, r, {
      stokMaster: masterQty,
      stokProyeksi: projectedQty,
      stokSistem: projectedQty,
      mutIn: bin ? bin.inQty : 0,
      mutOut: bin ? bin.outQty : 0,
      mutReject: bin ? bin.rejectQty : 0,
      mutMoveIn: bin ? bin.moveInQty : 0,
      mutMoveOut: bin ? bin.moveOutQty : 0,
      mutNet,
      mutCount: bin ? bin.mutCount : 0,
      postCutOffCount: bin ? bin.postCutOffCount : 0,
      mutSummary: formatMutDeltaSummary(bin)
    });
    enriched.push(row);
  });

  // Inject bins introduced solely by ledger (e.g. Barang Masuk item baru / Pindah Rak ke rak baru)
  proj.binMap.forEach((bin, bk) => {
    if (seenBinKeys.has(bk)) return;
    if (!(bin.mutCount > 0 || bin.projectedQty > 0)) return;
    seenBinKeys.add(bk);
    enriched.push({
      'Material Code': bin.code,
      'Material Name': bin.name || bin.code,
      'Spesifikasi': bin.spek || '',
      'Kategori': bin.kategori || '',
      'Tanggal Kedatangan': '',
      'Batch': bin.batch || '',
      'Lokasi': bin.lokasi || '',
      'Stok Inventory': 0,
      'Unit': bin.unit || '',
      'Supplier': bin.supplier || '',
      stokMaster: 0,
      stokProyeksi: bin.projectedQty,
      stokSistem: bin.projectedQty,
      mutIn: bin.inQty,
      mutOut: bin.outQty,
      mutReject: bin.rejectQty,
      mutMoveIn: bin.moveInQty,
      mutMoveOut: bin.moveOutQty,
      mutNet: bin.netDelta,
      mutCount: bin.mutCount,
      postCutOffCount: bin.postCutOffCount,
      mutSummary: formatMutDeltaSummary(bin),
      fromLedger: true,
      rakAdded: true,
      isNewItem: !proj.masterCodes.has(normProjKey(bin.code))
    });
  });

  return { rows: enriched, projection: proj };
}
