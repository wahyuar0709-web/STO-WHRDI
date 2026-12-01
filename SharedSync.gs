/**
 * ============================================================
 *  RDI-STO — SharedSync.gs (v3.3, file BARU, tempel di proyek Apps Script yang sama dengan Code.gs)
 *  Sesi Bersama: banyak HP menghitung gudang yang sama, hasilnya digabung otomatis.
 *
 *  - Tiap hitungan = 1 catatan (eid unik) di sheet _Counts. Tiap HP hanya menambah/mengubah catatannya
 *    SENDIRI, jadi dua HP tidak saling menimpa. Hitungan operator berbeda di lokasi sama dijumlahkan di aplikasi.
 *  - Penulisan memakai kunci global doPost (aksi tulis antre), aman untuk banyak HP.
 *  - Pull ringan: nomor urut (seq) terakhir disimpan di CacheService; bila tidak ada perubahan,
 *    server menjawab tanpa membaca sheet.
 *  Action: sharedStart, sharedList, sharedPull (baca) | sharedPush, sharedFinish (tulis)
 * ============================================================
 */
const COUNTS_SHEET = '_Counts';
const COUNT_HEADERS = ['eid', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'isNew', 'deleted', 'operator', 'updatedAt'];
const SH_MAX_PUSH = 100;
const SH_CACHE_TTL = 21600;      // 6 jam
const SH_SEQ_OVERLAP = 40;       // baca ulang 40 seq terakhir: kebal terhadap baca di tengah penulisan
const SH_SEQ_PROP = 'sharedSeq';

function handleSharedAction(action, body, auth) {
  switch (action) {
    case 'sharedStart': return handleSharedStart(body, auth);
    case 'sharedList': return handleSharedList(body);
    case 'sharedPull': return handleSharedPull(body, auth);
    case 'sharedPush': return handleSharedPush(body, auth);
    case 'sharedFinish': return handleSharedFinish(body, auth);
  }
  return null;
}

function shNextSeq(n) { // hanya dipanggil saat memegang kunci
  const p = PropertiesService.getScriptProperties();
  const base = Number(p.getProperty(SH_SEQ_PROP) || 0);
  p.setProperty(SH_SEQ_PROP, String(base + n));
  return base;
}

function shMeta(sessionId) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('shmeta_' + sessionId);
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return null;
  const n = sh.getLastRow() - 1;
  const ids = sh.getRange(2, 1, n, 1).getValues();
  for (let i = 0; i < n; i++) {
    if (ids[i][0] === sessionId) {
      const row = i + 2;
      const meta = { row: row, sheetName: sh.getRange(row, 2).getValue(), status: sh.getRange(row, 3).getValue(), creator: sh.getRange(row, 6).getValue() };
      if (meta.status !== 'shared' && meta.status !== 'final') return null; // bukan sesi bersama
      cache.put('shmeta_' + sessionId, JSON.stringify(meta), SH_CACHE_TTL);
      return meta;
    }
  }
  return null;
}

function shPresence(sessionId, touchUser) {
  const cache = CacheService.getScriptCache();
  const key = 'shpres_' + sessionId;
  let m = {};
  try { m = JSON.parse(cache.get(key) || '{}'); } catch (e) { m = {}; }
  const now = Date.now();
  if (touchUser) m[touchUser] = now;
  Object.keys(m).forEach(function (u) { if (now - m[u] > 3600000) delete m[u]; });
  if (touchUser) cache.put(key, JSON.stringify(m), SH_CACHE_TTL);
  return Object.keys(m).map(function (u) { return { u: u, ago: Math.round((now - m[u]) / 1000) }; });
}

function shRow(eid, sessionId, seq, e, operator, nowIso) {
  return [eid, sessionId, seq,
    sanitizeCell(String(e.code || '').trim().slice(0, 100)),
    sanitizeCell(String(e.name || '').slice(0, 200)),
    sanitizeCell(String(e.spek || '').slice(0, 200)),
    sanitizeCell(String(e.unit || '').slice(0, 20)),
    sanitizeCell(String(e.supplier || '').slice(0, 100)),
    sanitizeCell(String(e.batch || '').trim().slice(0, 100)),
    sanitizeCell(String(e.lokasi || '').trim().slice(0, 100)),
    Number(e.qty) || 0,
    sanitizeCell(String(e.note || '').slice(0, 200)),
    e.isNew ? 'yes' : '', e.del ? 'yes' : '', operator, nowIso];
}

// Satu sesi bersama aktif per gudang; bila sudah ada, operator lain otomatis bergabung ke sesi itu.
function handleSharedStart(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
  const sh = getOrCreateSheet(SESSIONS_SHEET, SESSION_HEADERS);
  const last = sh.getLastRow();
  if (last > 1) {
    const a = sh.getRange(2, 1, last - 1, 3).getValues();
    const op = sh.getRange(2, 6, last - 1, 1).getValues();
    for (let i = 0; i < a.length; i++) {
      if (a[i][1] === sheetName && a[i][2] === 'shared') return { ok: true, sessionId: a[i][0], creator: op[i][0], existing: true };
    }
  }
  const sessionId = Utilities.getUuid();
  const now = new Date().toISOString();
  sh.appendRow([sessionId, sheetName, 'shared', '{}', '[]', auth.username, sheetName, '', 'shared', 'yes', now]);
  getOrCreateSheet(COUNTS_SHEET, COUNT_HEADERS);
  CacheService.getScriptCache().put('shmeta_' + sessionId, JSON.stringify({ row: sh.getLastRow(), sheetName: sheetName, status: 'shared', creator: auth.username }), SH_CACHE_TTL);
  return { ok: true, sessionId: sessionId, creator: auth.username, existing: false };
}

function handleSharedList(body) {
  const sheetName = safeSheetName(body.sheetName);
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, sessions: [] };
  const n = sh.getLastRow() - 1;
  const a = sh.getRange(2, 1, n, 3).getValues();
  const op = sh.getRange(2, 6, n, 1).getValues();
  const up = sh.getRange(2, 11, n, 1).getValues();
  const out = [];
  for (let i = 0; i < n; i++) {
    if (a[i][1] === sheetName && a[i][2] === 'shared') {
      const pres = shPresence(a[i][0], null).filter(function (p) { return p.ago < 90; });
      out.push({ sessionId: a[i][0], creator: op[i][0], startedAt: up[i][0], active: pres.length });
    }
  }
  return { ok: true, sessions: out };
}

// Ambil catatan baru sejak seq tertentu.
function handleSharedPull(body, auth) {
  const sessionId = String(body.sessionId || '');
  const since = Math.max(0, Number(body.since) || 0);
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  const participants = shPresence(sessionId, auth.username);
  const cache = CacheService.getScriptCache();
  const cs = cache.get('shseq_' + sessionId);
  if (cs !== null && Number(cs) <= since) {
    return { ok: true, changed: false, seq: since, status: meta.status, creator: meta.creator, participants: participants };
  }
  const entries = [];
  let maxSeq = since;
  const sh = getSS().getSheetByName(COUNTS_SHEET);
  if (sh && sh.getLastRow() > 1) {
    const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 16).getValues();
    const from = since - SH_SEQ_OVERLAP;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v[1] !== sessionId) continue;
      const seq = Number(v[2]) || 0;
      if (seq > maxSeq) maxSeq = seq;
      if (seq <= from) continue;
      entries.push({ eid: v[0], seq: seq, code: v[3], name: v[4], spek: v[5], unit: v[6], supplier: v[7], batch: v[8], lokasi: v[9],
        qty: Number(v[10]) || 0, note: v[11], isNew: v[12] === 'yes', del: v[13] === 'yes', op: v[14], ts: v[15] });
    }
  }
  if (cs === null) cache.put('shseq_' + sessionId, String(maxSeq), SH_CACHE_TTL);
  return { ok: true, changed: entries.length > 0, entries: entries, seq: maxSeq, status: meta.status, creator: meta.creator, participants: participants };
}

// Tambah/ubah catatan MILIK SENDIRI (admin boleh mengubah semua).
function handleSharedPush(body, auth) {
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (meta.status !== 'shared') return { ok: false, code: 'SESSION_CLOSED', error: 'Sesi bersama sudah diselesaikan' };
  const list = (body.entries || []).slice(0, SH_MAX_PUSH);
  const cache = CacheService.getScriptCache();
  if (!list.length) return { ok: true, seq: Number(cache.get('shseq_' + sessionId) || 0), accepted: [], rejected: [] };

  const sh = getOrCreateSheet(COUNTS_SHEET, COUNT_HEADERS);
  const last = sh.getLastRow();
  const idMap = {};
  if (last > 1) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) idMap[ids[i][0]] = i + 2;
  }
  const accepted = [], rejected = [], appends = [], updates = [];
  list.forEach(function (e) {
    const eid = String(e.eid || '');
    const qty = Number(e.qty);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(eid) || !String(e.code || '').trim() || !isFinite(qty) || qty < 0) { rejected.push(eid); return; }
    const rowNum = idMap[eid];
    if (rowNum) {
      const cur = sh.getRange(rowNum, 1, 1, 16).getValues()[0];
      if (cur[1] !== sessionId || (cur[14] !== auth.username && auth.role !== 'admin')) { rejected.push(eid); return; }
      updates.push({ rowNum: rowNum, e: e, eid: eid, owner: cur[14] });
    } else {
      appends.push({ e: e, eid: eid });
    }
    accepted.push(eid);
  });
  const total = updates.length + appends.length;
  if (!total) return { ok: true, seq: Number(cache.get('shseq_' + sessionId) || 0), accepted: accepted, rejected: rejected };
  const base = shNextSeq(total);
  const now = new Date().toISOString();
  let seq = base;
  updates.forEach(function (u) {
    seq++;
    sh.getRange(u.rowNum, 1, 1, 16).setValues([shRow(u.eid, sessionId, seq, u.e, u.owner, now)]);
  });
  if (appends.length) {
    const rows = appends.map(function (a) { seq++; return shRow(a.eid, sessionId, seq, a.e, auth.username, now); });
    sh.getRange(last + 1, 1, rows.length, 16).setValues(rows);
  }
  cache.put('shseq_' + sessionId, String(seq), SH_CACHE_TTL); // terakhir: pembaca baru melihat seq baru setelah baris tertulis
  shPresence(sessionId, auth.username);
  return { ok: true, seq: seq, accepted: accepted, rejected: rejected };
}

// Tutup sesi (pembuat atau admin). dataJson = hasil gabungan untuk riwayat, laporan, PDF, Excel.
function handleSharedFinish(body, auth) {
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (meta.creator !== auth.username && auth.role !== 'admin') {
    return { ok: false, code: 'FORBIDDEN', error: 'Hanya pembuat sesi atau admin yang bisa menyelesaikan sesi bersama.' };
  }
  if (meta.status === 'final') return { ok: true, already: true };
  const dataJson = (typeof body.dataJson === 'string') ? body.dataJson : null;
  if (dataJson !== null && dataJson.length > DATAJSON_MAX_CHARS) {
    return { ok: false, code: 'TOO_LARGE', error: 'Hasil sesi terlalu besar (' + dataJson.length + ' karakter, batas ' + DATAJSON_MAX_CHARS + ').' };
  }
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  const now = new Date().toISOString();
  sh.getRange(meta.row, 3).setValue('final');
  if (dataJson !== null) sh.getRange(meta.row, 5).setValue(dataJson);
  sh.getRange(meta.row, 11).setValue(now);
  meta.status = 'final';
  CacheService.getScriptCache().put('shmeta_' + sessionId, JSON.stringify(meta), SH_CACHE_TTL);
  return { ok: true, savedAt: now };
}

// Perawatan manual (jalankan dari editor): hapus catatan sesi bersama yang sudah selesai lebih dari 30 hari.
function SHARED_bersihkanCounts() {
  const DAYS = 30;
  const cs = getSS().getSheetByName(COUNTS_SHEET), ss = getSS().getSheetByName(SESSIONS_SHEET);
  if (!cs || !ss || cs.getLastRow() < 2 || ss.getLastRow() < 2) { Logger.log('Tidak ada yang dibersihkan.'); return; }
  const sess = ss.getRange(2, 1, ss.getLastRow() - 1, 11).getValues();
  const old = {};
  sess.forEach(function (r) { if (r[2] === 'final' && Date.now() - new Date(r[10]).getTime() > DAYS * 86400000) old[r[0]] = true; });
  const ids = cs.getRange(2, 2, cs.getLastRow() - 1, 1).getValues();
  let removed = 0;
  for (let i = ids.length - 1; i >= 0; i--) { if (old[ids[i][0]]) { cs.deleteRow(i + 2); removed++; } }
  Logger.log('SHARED_bersihkanCounts: ' + removed + ' catatan dihapus.');
}
