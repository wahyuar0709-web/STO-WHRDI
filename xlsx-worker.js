/* eslint-disable no-restricted-globals */
// Offline-ready Excel parser & validator worker for StokCek
importScripts('xlsx.min.js');

const UPLOAD_REQUIRED_COLS = ['Material Code', 'Material Name', 'Stok Inventory', 'Unit'];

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
    const normalizedTime = s.replace(/\b(\d{1,2})\.(\d{2})(?:\.(\d{2}))?\b/, function (_, h, mi, se) {
      return h + ':' + mi + (se !== undefined ? ':' + se : '');
    });
    if (normalizedTime !== s) d = new Date(normalizedTime);
  }
  return isNaN(d.getTime()) ? null : d;
}

function detectHeaderRowIndexWorker(aoa) {
  if (!Array.isArray(aoa) || !aoa.length) return 0;
  const maxScan = Math.min(15, aoa.length);
  const syns = new Set([
    'material code', 'item code', 'part no', 'part number', 'sku', 'kode barang', 'kode', 'code',
    'material name', 'item name', 'description', 'nama barang', 'deskripsi', 'item description',
    'spesifikasi', 'specification', 'spec', 'spek', 'unit', 'uom', 'satuan',
    'stok inventory', 'stock', 'qty', 'quantity', 'on hand', 'soh', 'lokasi', 'location', 'bin', 'rak',
    'batch', 'lot', 'supplier', 'vendor', 'kategori', 'category', 'level', 'lvl', 'tanggal kedatangan'
  ]);
  let bestIdx = 0;
  let bestScore = -1;
  for (let r = 0; r < maxScan; r++) {
    const row = Array.isArray(aoa[r]) ? aoa[r] : [];
    const seen = new Set();
    let nonEmpty = 0;
    let hits = 0;
    for (let c = 0; c < row.length; c++) {
      const txt = String(row[c] === undefined || row[c] === null ? '' : row[c])
        .replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().toLowerCase();
      if (!txt) continue;
      nonEmpty++;
      if (!seen.has(txt)) {
        seen.add(txt);
        if (syns.has(txt)) hits += 3;
        else {
          for (const s of syns) {
            if (s.length >= 4 && txt.includes(s)) { hits += 1; break; }
          }
        }
      }
    }
    if (nonEmpty < 2) continue;
    const score = hits * 10 + Math.min(nonEmpty, 15);
    if (score > bestScore) { bestScore = score; bestIdx = r; }
  }
  return bestIdx;
}

function aoaToHeaderAndObjects(aoa) {
  if (!Array.isArray(aoa) || !aoa.length) return { headerRowIndex: 0, header: [], rows: [] };
  const hIdx = detectHeaderRowIndexWorker(aoa);
  const rawHdr = Array.isArray(aoa[hIdx]) ? aoa[hIdx] : [];
  const seen = new Map();
  const colNames = rawHdr.map((h, ci) => {
    let base = String(h === undefined || h === null ? '' : h).replace(/[\uFEFF\u00A0\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!base) base = 'Kolom_' + (ci + 1);
    const cnt = seen.get(base) || 0;
    seen.set(base, cnt + 1);
    return cnt > 0 ? `${base}_${cnt + 1}` : base;
  });
  const rows = [];
  for (let r = hIdx + 1; r < aoa.length; r++) {
    const arr = aoa[r];
    if (!Array.isArray(arr)) continue;
    let hasAny = false;
    const obj = {};
    for (let c = 0; c < colNames.length; c++) {
      const val = arr[c];
      if (val !== undefined && val !== null && String(val).trim() !== '') hasAny = true;
      obj[colNames[c]] = val === undefined || val === null ? '' : val;
    }
    if (hasAny) rows.push(obj);
  }
  return { headerRowIndex: hIdx, header: colNames, rows };
}

function parseLocaleNumberWorker(raw) {
  if (typeof raw === 'number') return raw;
  const s = String(raw === undefined || raw === null ? '' : raw).trim().replace(/\s+/g, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) return Number(s.replace(/\./g, '').replace(',', '.'));
    return Number(s.replace(/,/g, ''));
  }
  if (lastComma !== -1) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(s)) return Number(s.replace(/,/g, ''));
    return Number(s.replace(',', '.'));
  }
  if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) return Number(s.replace(/\./g, ''));
  return Number(s);
}

function pickBestWorkbookAoaWorker(workbook) {
  const names = Array.isArray(workbook && workbook.SheetNames) ? workbook.SheetNames : [];
  if (!names.length) return [];
  let firstAoa = null;
  for (let i = 0; i < names.length; i++) {
    const sh = workbook.Sheets[names[i]];
    if (!sh) continue;
    const aoa = self.XLSX.utils.sheet_to_json(sh, { header: 1, defval: '' });
    if (firstAoa === null) firstAoa = aoa;
    const probe = aoaToHeaderAndObjects(aoa);
    if (probe.rows.length > 0) return aoa;
  }
  return firstAoa || [];
}

function parseAndValidateExcelBuffer(arrayBuffer) {
  const workbook = self.XLSX.read(arrayBuffer, { type: 'array', cellDates: true, raw: true });
  const aoa = pickBestWorkbookAoaWorker(workbook);
  const extracted = aoaToHeaderAndObjects(aoa);
  const header = extracted.header;
  const rawRows = extracted.rows;
  const trimFields = new Set(['Material Code', 'Batch', 'Lokasi', 'Unit', 'Kategori']);
  const data = rawRows.map(rawRow => {
    const clean = {};
    const keys = Object.keys(rawRow || {});
    for (let j = 0; j < keys.length; j++) {
      const k = keys[j];
      const tk = String(k).trim();
      if (!tk) continue;
      const v = rawRow[k];
      clean[tk] = (trimFields.has(tk) && typeof v === 'string') ? v.trim() : v;
    }
    return clean;
  });

  const missing = UPLOAD_REQUIRED_COLS.filter(col => !header.includes(col));
  if (missing.length > 0) {
    return {
      mode: 'raw',
      headerRowIndex: extracted.headerRowIndex,
      header,
      data,
      missing,
      empty: !data.length,
      summary: null
    };
  }
  if (!data.length) {
    return {
      mode: 'standard',
      headerRowIndex: extracted.headerRowIndex,
      header,
      data,
      missing: [],
      empty: true,
      summary: null
    };
  }

  const hasTglCol = header.includes('Tanggal Kedatangan');
  const hasSupCol = header.includes('Supplier');
  const hasBatchCol = header.includes('Batch');
  const hasLokCol = header.includes('Lokasi');
  const hasSpekCol = header.includes('Spesifikasi');
  const missingDateRows = [], invalidDateRows = [], missingSupRows = [], missingBatchRows = [], missingLokRows = [], missingSpekRows = [];
  const problems = [], zeroRows = [], dupRows = [], ambiguousUnitRows = [];
  const seenComposite = new Map();
  const skuSet = new Set(), locSet = new Set();
  let totalStok = 0;

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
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
    if (!supStr) {
      row['Supplier'] = '';
      missingSupRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }
    const batchStr = String(row['Batch'] ?? '').trim();
    if (!batchStr) {
      row['Batch'] = '';
      missingBatchRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }
    const lokCellStr = String(row['Lokasi'] ?? '').trim();
    if (!lokCellStr) {
      row['Lokasi'] = '';
      missingLokRows.push({ n, code: codeStr, name: nameStr, lok: '-' });
    }
    const spekStr = String(row['Spesifikasi'] ?? '').trim();
    if (!spekStr) {
      row['Spesifikasi'] = '';
      missingSpekRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }

    const why = [];
    for (let cIdx = 0; cIdx < 3; cIdx++) {
      const c = ['Material Code', 'Material Name', 'Unit'][cIdx];
      if (String(row[c] === undefined || row[c] === null ? '' : row[c]).trim() === '') why.push(`${c} kosong`);
    }
    const rawUnitStr = String(row['Unit'] ?? '').trim();
    if (rawUnitStr && (/^\d/.test(rawUnitStr) || (rawUnitStr.length > 8 && /\d/.test(rawUnitStr)))) {
      ambiguousUnitRows.push({ n, code: codeStr, name: nameStr, lok: lokStr, raw: rawUnitStr });
    }
    const stok = row['Stok Inventory'];
    const stokStr = (stok === undefined || stok === null) ? '' : String(stok).trim();
    let sn = stokStr === '' ? NaN : Number(stokStr);
    if (isNaN(sn) && stokStr !== '') {
      const parsedLoc = parseLocaleNumberWorker(stokStr);
      if (isFinite(parsedLoc)) sn = parsedLoc;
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
      if (seenComposite.has(ck)) {
        dupRows.push({ first: seenComposite.get(ck), dup: n, label: `${row['Material Code']} · ${row['Lokasi'] || '(Tanpa Lokasi)'}${row['Batch'] ? ' · ' + row['Batch'] : ''}` });
      }
      seenComposite.set(ck, n);
    }
    if (why.length) problems.push({ n, why: why.join(', ') });
  }

  return {
    mode: 'standard',
    headerRowIndex: extracted.headerRowIndex,
    header,
    data,
    missing: [],
    empty: false,
    summary: {
      hasTglCol,
      hasSupCol,
      hasBatchCol,
      hasLokCol,
      hasSpekCol,
      missingDateRows,
      invalidDateRows,
      missingSupRows,
      missingBatchRows,
      missingLokRows,
      missingSpekRows,
      problems,
      zeroRows,
      dupRows,
      ambiguousUnitRows,
      skuCount: skuSet.size,
      locCount: locSet.size,
      totalStok
    }
  };
}

self.onmessage = function (ev) {
  const msg = ev.data || {};
  if (msg.type !== 'parseExcel') return;
  try {
    const res = parseAndValidateExcelBuffer(msg.buffer);
    self.postMessage({ id: msg.id, ok: true, result: res });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: (err && err.message) ? err.message : 'Gagal membaca file Excel' });
  }
};
