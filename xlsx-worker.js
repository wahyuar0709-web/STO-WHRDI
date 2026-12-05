/* eslint-disable no-restricted-globals */
// Offline-ready Excel parser & validator worker for RDI-STO
importScripts('xlsx.min.js');

const UPLOAD_REQUIRED_COLS = ['Material Code', 'Material Name', 'Lokasi', 'Stok Inventory', 'Unit'];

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

function parseAndValidateExcelBuffer(arrayBuffer) {
  const workbook = self.XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const header = (self.XLSX.utils.sheet_to_json(firstSheet, { header: 1 })[0] || []).map(h => String(h).trim());
  const rawRows = self.XLSX.utils.sheet_to_json(firstSheet);
  const trimFields = new Set(['Material Code', 'Batch', 'Lokasi', 'Unit']);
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
  if (missing.length > 0 || !data.length) {
    return {
      header,
      data,
      missing,
      empty: !data.length,
      summary: null
    };
  }

  const hasTglCol = header.includes('Tanggal Kedatangan');
  const hasSupCol = header.includes('Supplier');
  const hasBatchCol = header.includes('Batch');
  const hasSpekCol = header.includes('Spesifikasi');
  const missingDateRows = [], invalidDateRows = [], missingSupRows = [], missingBatchRows = [], missingSpekRows = [];
  const problems = [], zeroRows = [], dupRows = [];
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
      if (typeof row['Supplier'] === 'string') row['Supplier'] = '';
      missingSupRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }
    const batchStr = String(row['Batch'] ?? '').trim();
    if (!batchStr) {
      if (typeof row['Batch'] === 'string') row['Batch'] = '';
      missingBatchRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }
    const spekStr = String(row['Spesifikasi'] ?? '').trim();
    if (!spekStr) {
      if (typeof row['Spesifikasi'] === 'string') row['Spesifikasi'] = '';
      missingSpekRows.push({ n, code: codeStr, name: nameStr, lok: lokStr });
    }

    const why = [];
    for (let cIdx = 0; cIdx < 4; cIdx++) {
      const c = ['Material Code', 'Material Name', 'Lokasi', 'Unit'][cIdx];
      if (String(row[c] === undefined || row[c] === null ? '' : row[c]).trim() === '') why.push(`${c} kosong`);
    }
    const stok = row['Stok Inventory'];
    const stokStr = (stok === undefined || stok === null) ? '' : String(stok).trim();
    if (stokStr === '' || isNaN(Number(stokStr))) why.push('Stok Inventory bukan angka');
    else if (Number(stokStr) < 0) why.push('Stok Inventory negatif');
    else {
      const sn = Number(stokStr);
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
        dupRows.push({ first: seenComposite.get(ck), dup: n, label: `${row['Material Code']} · ${row['Lokasi'] || '-'}${row['Batch'] ? ' · ' + row['Batch'] : ''}` });
      }
      seenComposite.set(ck, n);
    }
    if (why.length) problems.push({ n, why: why.join(', ') });
  }

  return {
    header,
    data,
    missing: [],
    empty: false,
    summary: {
      hasTglCol,
      hasSupCol,
      hasBatchCol,
      hasSpekCol,
      missingDateRows,
      invalidDateRows,
      missingSupRows,
      missingBatchRows,
      missingSpekRows,
      problems,
      zeroRows,
      dupRows,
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
