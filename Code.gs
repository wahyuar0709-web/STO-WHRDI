/**
 * ============================================================
 *  StokCek — Backend Google Apps Script v5.1 (file utuh: Code.gs)
 *  ============================================================
 *  Riwayat:
 *  v2.1  Klasifikasi selisih standar cycle counting (match/minor/major/unrecorded/criticalShort),
 *        toleransi % dan IRA (Inventory Record Accuracy).
 *  v3.0  Login username/password per-operator. Password di-hash SHA-256 + salt.
 *  v3.1  Hasil audit: sheet sistem _Users/_Tokens disaring dari daftar gudang, upsertMaster tanpa
 *        duplikat dalam 1 batch, admin terakhir tidak bisa menonaktifkan diri, token expire 24 jam,
 *        rate-limit login, safeCompare, error internal tidak bocor, getMaster paginasi opsional,
 *        cleanupExpiredTokens().
 *  v3.2  PAKET 1 "Berhenti kehilangan kerja":
 *        - Kunci (ScriptLock) hanya untuk aksi TULIS; aksi BACA tidak antre. Kunci gagal -> {code:'BUSY'}
 *          dalam 10 dtk (sebelum klien timeout 15 dtk).
 *        - Sesi 'final' tidak bisa turun jadi 'draft' (draft terlambat diabaikan: {ok:true, ignored:true}).
 *        - dataJson > 49.000 karakter ditolak dengan {code:'TOO_LARGE'} (batas sel Sheets 50.000).
 *        - handleSaveSession mencari baris lewat kolom A saja (kunci ditahan lebih singkat).
 *        - verifyToken tidak menghapus baris pada jalur baca tanpa kunci.
 *        - CEK_ukuranDataJson() untuk memeriksa sesi terbesar yang sudah ada.
 *  v3.3  SESI BERSAMA (banyak HP, 1 gudang) — SEKARANG SATU FILE: kode SharedSync.gs digabung di bagian
 *        paling bawah file ini ("SESI BERSAMA"). Aksi sharedStart/sharedList/sharedPull/sharedPush/
 *        sharedFinish diteruskan ke handleSharedAction().
 *        - adminDeleteSession membuang cache meta Sesi Bersama sesi di bawah baris yang dihapus
 *          (nomor baris bergeser), supaya "Selesai" tidak menulis ke baris yang salah.
 *  v3.4  AUDIT GABUNG (Sesi Bersama): sharedFinish menolak {code:'STALE'} bila ada catatan lebih baru dari
 *        seq klien (snapshot atomik); cache seq hanya ditulis push (tidak mundur) dan dihapus bila push gagal;
 *        push membaca eid/sessionId/operator sekali (bukan per catatan).
 *  v3.5  sharedPull dan sharedFinish(already) mengembalikan finishedAt/savedAt dari server.
 *  v3.6  aksi sharedAbort: pembuat/admin menutup sesi bersama yang terlupa.
 *  v3.7  tanggal sesi dinormalisasi (toIsoSafe) supaya tidak "Invalid Date".
 *  v4.0  AUDIT BACKEND & KERAPIAN SPREADSHEET:
 *        - Output tabel STO siap baca di sheet _Ringkasan_STO (rekap per sesi) & _Hasil_STO (detail per item).
 *        - Perbaikan bug crash upsertMaster mode 'replace' saat sheet hanya memiliki 1 baris data.
 *        - Format teks '@' wajib pada kolom kode/batch/lokasi/tanggal master & format angka '#,##0.##'.
 *        - Header overflow _Sessions (dataJson_2..dataJson_5) & pembersihan token kadaluarsa saat login.
 *  v4.1  PENYEMPURNAAN STRUKTUR SPREADSHEET NYATA:
 *        - Konsolidasi unit evaluasi (evalUnits) di _Hasil_STO agar jumlah item & selisih 100% sinkron
 *          dengan _Ringkasan_STO (tidak double-counting pada Mode Jalan/Sesi Bersama) + urutkan selisih di atas.
 *        - Perbaikan pembacaan Tipe STO ('full' -> 'Semua Item (Full)'), PIC peserta dari calcNote lama,
 *          Waktu Cut-Off fallback, serta kosongkan 'Dihitung Oleh' untuk baris 'Belum Dihitung'.
 *        - Urutkan & beri kode warna tab spreadsheet: Laporan (_Ringkasan_STO, _Hasil_STO) paling depan,
 *          Master Gudang di tengah (alfabetis), dan tab teknis sistem (_Sessions, _Counts, dll.) paling kanan.
 *        - sharedAbort langsung menghapus catatan sesi batal di _Counts; ADMIN_rapikanSpreadsheet()
 *          membersihkan sesi aborted/draft yatim, menormalisasi Tanggal Kedatangan Date -> 'yyyy-MM-dd',
 *          mewarnai status di _Hasil_STO, dan membangun ulang tabel laporan dari nol.
 *  v4.2  DUKUNGAN GUDANG BESAR (> 6.500 ITEM):
 *        - Kompresi JSON baris sesi (packSessionRowsV2 dengan pengurutan kolom & pangkas null ekor) di handleSharedStart & handleSharedFinish.
 *        - Kapasitas multi-kolom dataJson naik dari 240.000 menjadi 2.880.000 karakter (hingga 60 kolom overflow
 *          dinamis dataJson_2..dataJson_60 di _Sessions) + pembersihan trailing chunk saat update baris.
 *
 *  SETUP AWAL LOGIN (WAJIB, SEKALI SAJA):
 *  1. Di fungsi ADMIN_createFirstAdmin(), ganti PASSWORD dengan password kuat milik Anda.
 *  2. Pilih fungsi itu di dropdown atas -> Run (sekali saja).
 *  3. Login ke aplikasi pakai "admin" + password itu. Tambah operator lewat menu "Kelola Operator".
 *  4. (Opsional) Jalankan ADMIN_rapikanSpreadsheet() sekali untuk merapikan tab yang sudah ada.
 *
 *  CARA PASANG:
 *  1. Google Sheet = database. Extensions -> Apps Script.
 *  2. Tempel file ini sebagai Code.gs (timpa isi lama). HAPUS file SharedSync.gs dari proyek bila ada:
 *     isinya sudah ada di file ini, dan dua file sekaligus menyebabkan error "deklarasi ganda".
 *  3. Deploy -> Manage deployments -> Edit (pensil) -> Version: New version -> Deploy.
 *     (Pertama kali: New deployment -> Web app, Execute as: Me, Who has access: Anyone.)
 *     Dengan "Edit -> New version" URL /exec TIDAK berubah.
 *  4. Salin URL /exec ke aplikasi (Settings -> Cloud Sync URL).
 *
 *  ACTIONS:
 *    login | logout
 *    adminListUsers | adminAddUser | adminSetActive | adminResetUserPassword | adminDeleteSession | adminGetAuditLog
 *    upsertMaster | getMaster | createAccount | listAccounts
 *    save/saveSession | load/loadSession | deleteDraft | listGroupSessions | listActiveSessions | getTrend
 *    getTemplate | validateStructure | getConfig | adminSaveConfig
 *    sharedStart | sharedList | sharedPull | sharedPush | sharedFinish | sharedAbort
 * ============================================================
 */

// ---- KONFIGURASI ----
const SESSIONS_SHEET = '_Sessions';
const SUMMARY_SHEET = '_Ringkasan_STO';
const RESULTS_SHEET = '_Hasil_STO';
const PERIODS_SHEET = '_Periods';
const MUTATIONS_SHEET = '_Mutasi';
const ARCHIVE_SHEET = '_Mutasi_Arsip';
const CONFIG_SHEET = '_Config';
const USERS_SHEET = '_Users';
const TOKENS_SHEET = '_Tokens';
const AUDIT_SHEET = '_AuditLog';
const MASTER_PREFIX = '';
const LOCK_TIMEOUT_MS = 10000;          // < CLOUD_TIMEOUT_MS klien (15 dtk) supaya BUSY terkirim sebelum klien menyerah
const SHEET_CELL_CHUNK = 48000;         // batas aman 1 sel Google Sheets (< 50.000 karakter)
const DATAJSON_MAX_CHUNKS = 60;         // 1 kolom utama (dataJson) + hingga 59 kolom overflow dinamis = maks 2.880.000 karakter
const DATAJSON_MAX_CHARS = SHEET_CELL_CHUNK * DATAJSON_MAX_CHUNKS; // 2.880.000 karakter
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // token expire 24 jam sejak login
const TOKEN_CACHE_TTL_SEC = 1800;         // cache token 30 menit di CacheService agar tidak scan _Tokens tiap menit saat ramai
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCKOUT_SECONDS = 300;      // 5 menit
const USER_HEADERS = ['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'];
const TOKEN_HEADERS = ['token', 'username', 'role', 'createdAt'];
const CONFIG_HEADERS = ['key', 'value', 'updatedAt', 'updatedBy'];
const AUDIT_HEADERS = ['timestamp', 'actor', 'role', 'action', 'target', 'summary'];
const PERIOD_HEADERS = ['periodId', 'sheetName', 'status', 'openedAt', 'openedBy', 'closedAt', 'closedBy', 'closeReason'];
const MUTATION_HEADERS = [
  'mutId', 'periodId', 'sheetName', 'type', 'code', 'name', 'spek', 'unit', 'kategori',
  'batch', 'fromLokasi', 'toLokasi', 'qty', 'refNo', 'reason', 'note',
  'status', 'createdAt', 'createdBy', 'effectiveAt', 'voidedAt', 'voidedBy', 'voidReason'
];
const MUT_MAX_PUSH = 100;

// Aksi yang HANYA membaca: tidak butuh kunci global (tidak antre di belakang autosave operator lain).
const READ_ACTIONS = [
  'getMaster', 'getMasterMeta', 'load', 'loadSession', 'listGroupSessions', 'listActiveSessions', 'getTrend',
  'getTemplate', 'validateStructure', 'listAccounts', 'adminListUsers',
  'adminGetAuditLog', 'getConfig', 'sharedList', 'sharedPull',
  'listPeriods', 'listMutations', 'getMutationSummary'
];

// Aksi yang wajib role 'admin' selain prefix 'admin*'
const ADMIN_ONLY_ACTIONS = ['upsertMaster', 'createAccount', 'closePeriod', 'sharedFinish', 'pushMutations', 'voidMutation'];

// Template header standar yang WAJIB (Kategori bersifat opsional saat validasi)
const MASTER_HEADERS = [
  'Material Code',
  'Material Name',
  'Spesifikasi',
  'Kategori',
  'Tanggal Kedatangan',
  'Batch',
  'Lokasi',
  'Stok Inventory',
  'Unit',
  'Supplier'
];

// Header ringkasan per sesi STO (_Ringkasan_STO) — siap dibaca & diaudit
const SUMMARY_HEADERS = [
  'Tanggal Selesai',
  'ID Sesi',
  'Gudang',
  'Perusahaan',
  'Tipe STO',
  'PIC / Peserta',
  'Toleransi (%)',
  'Blind Count',
  'Total Item',
  'Sudah Dihitung',
  'Sesuai',
  'Lebih',
  'Kurang',
  'Perlu Hitung Ulang',
  'IRA (%)',
  'Waktu Cut-Off',
  'Status'
];

// Header detail hasil STO per item (_Hasil_STO) — siap dibaca & difilter di Sheets
const RESULTS_HEADERS = [
  'Tanggal Selesai',
  'ID Sesi',
  'Gudang',
  'Tipe STO',
  'PIC Sesi',
  'Material Code',
  'Material Name',
  'Spesifikasi',
  'Supplier',
  'Batch',
  'Lokasi',
  'Unit',
  'Stok Sistem',
  'Stok Fisik',
  'Selisih',
  'Selisih (%)',
  'Status',
  'Perlu Hitung Ulang',
  'Alasan Selisih',
  'No Tag STO',
  'Dihitung Oleh',
  'Waktu Hitung',
  'Catatan'
];

const SAMPLING_HEADERS = RESULTS_HEADERS;

// ---- ENTRY POINT ----
function doPost(e) {
  let lock = null;
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '');
    const needsLock = READ_ACTIONS.indexOf(action) === -1;

    if (needsLock) {
      lock = LockService.getScriptLock();
      try {
        lock.waitLock(LOCK_TIMEOUT_MS);
      } catch (lockErr) {
        lock = null; // kunci tidak didapat: jangan dilepas di finally
        return jsonOut({ ok: false, code: 'BUSY', retry: true, error: 'Server sedang sibuk. Coba lagi sebentar lagi.' });
      }
    }

    // 'login' tidak butuh token (itu tujuannya). Semua action lain WAJIB token valid.
    let auth = null;
    if (action !== 'login') {
      // allowDelete hanya saat memegang kunci (menghapus baris tanpa kunci bisa salah baris).
      auth = verifyToken(body.token, needsLock);
      if (!auth) return jsonOut({ ok: false, code: 'AUTH_EXPIRED', error: 'Sesi habis atau belum login. Silakan login kembali.' });
      if ((action.indexOf('admin') === 0 || ADMIN_ONLY_ACTIONS.indexOf(action) !== -1) && auth.role !== 'admin') {
        return jsonOut({ ok: false, code: 'FORBIDDEN', error: 'Akses ditolak: khusus admin.' });
      }
    }

    let result;
    switch (action) {
      case 'login':
        result = handleLogin(body);
        break;
      case 'adminListUsers':
        result = handleAdminListUsers(body);
        break;
      case 'adminAddUser':
        result = handleAdminAddUser(body, auth);
        break;
      case 'adminSetActive':
        result = handleAdminSetActive(body, auth);
        break;
      case 'adminResetUserPassword':
        result = handleAdminResetUserPassword(body, auth);
        break;
      case 'getConfig':
        result = handleGetConfig();
        break;
      case 'adminSaveConfig':
        result = handleAdminSaveConfig(body, auth);
        break;
      case 'upsertMaster':
        result = handleUpsertMaster(body, auth);
        break;
      case 'getMaster':
        result = handleGetMaster(body, auth);
        break;
      case 'getMasterMeta':
        result = handleGetMasterMeta(body);
        break;
      case 'save':
      case 'saveSession':
        result = handleSaveSession(body, auth);
        break;
      case 'load':
      case 'loadSession':
        result = handleLoadSession(body, auth);
        break;
      case 'listGroupSessions':
        result = handleListGroupSessions(body, auth);
        break;
      case 'listActiveSessions':
        result = handleListActiveSessions(body, auth);
        break;
      case 'getTrend':
        result = handleGetTrend(body, auth);
        break;
      case 'getTemplate':
        result = handleGetTemplate(body);
        break;
      case 'validateStructure':
        result = handleValidateStructure(body);
        break;
      case 'createAccount':
        result = handleCreateAccount(body, auth);
        break;
      case 'listAccounts':
        result = handleListAccounts(body);
        break;
      case 'logout':
        result = handleLogout(body);
        break;
      case 'adminDeleteSession':
        result = handleAdminDeleteSession(body, auth);
        break;
      case 'deleteDraft':
        result = handleDeleteDraft(body, auth);
        break;
      case 'adminGetAuditLog':
        result = handleAdminGetAuditLog(body);
        break;
      case 'listPeriods':
        result = handleListPeriods(body);
        break;
      case 'closePeriod':
        result = handleClosePeriod(body, auth);
        break;
      case 'listMutations':
        result = handleListMutations(body);
        break;
      case 'getMutationSummary':
        result = handleGetMutationSummary(body);
        break;
      case 'pushMutations':
        result = handlePushMutations(body, auth);
        break;
      case 'voidMutation':
        result = handleVoidMutation(body, auth);
        break;
      default:
        // Sesi Bersama (bagian SESI BERSAMA di bawah); null = bukan aksi shared -> Unknown action.
        result = handleSharedAction(action, body, auth) || { ok: false, error: 'Unknown action: ' + action };
    }
    return jsonOut(result);
  } catch (err) {
    // Jangan bocorkan detail internal ke client; detail lengkap tetap dicatat di log.
    Logger.log('doPost error: ' + (err && err.stack || err));
    return jsonOut({ ok: false, error: 'Terjadi kesalahan pada server. Coba lagi atau hubungi admin.' });
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ---- AUTH: hashing, token, login, admin kelola user ----
function genSalt() {
  return Utilities.getUuid().replace(/-/g, '');
}

const PW_HASH_ITER = 1000;
function hashPwLegacy(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(password) + String(salt));
  return bytes.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0')).join('');
}

function hashPw(password, salt) {
  if (typeof Utilities === 'undefined' || typeof Utilities.computeDigest !== 'function') {
    return 'v1$' + String(password) + ':' + String(salt);
  }
  let digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + ':' + String(password));
  for (let i = 1; i < PW_HASH_ITER; i++) {
    digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest.concat(Utilities.newBlob ? [] : []));
  }
  const hex = digest.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0')).join('');
  return 'v2$' + PW_HASH_ITER + '$' + hex;
}

function verifyPwHash(password, salt, storedHash) {
  const s = String(storedHash || '');
  if (s.indexOf('v2$') === 0) {
    return safeCompare(hashPw(password, salt), s);
  }
  return safeCompare(hashPwLegacy(password, salt), s);
}

function genToken() {
  return Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
}

function findUserRow(sh, username) {
  const data = sh.getDataRange().getValues();
  const idx = data[0] || USER_HEADERS;
  for (let r = 1; r < data.length; r++) {
    if (String(data[r][idx.indexOf('username')]).toLowerCase() === String(username).toLowerCase()) {
      return { rowNum: r + 1, headers: idx, row: data[r] };
    }
  }
  return null;
}

function verifyToken(token, allowDelete) {
  if (!token) return null;
  const tokStr = String(token);
  const cache = CacheService.getScriptCache();
  try {
    const hit = cache.get('tok_' + tokStr);
    if (hit) {
      const parsed = JSON.parse(hit);
      if (parsed && parsed.username && parsed.expMs > Date.now()) {
        return { username: parsed.username, role: parsed.role || 'operator' };
      }
      cache.remove('tok_' + tokStr);
    }
  } catch (e) {}

  const sh = getOrCreateSheet(TOKENS_SHEET, TOKEN_HEADERS);
  const data = sh.getDataRange().getValues();
  const idx = data[0] || TOKEN_HEADERS;
  for (let r = 1; r < data.length; r++) {
    if (data[r][idx.indexOf('token')] === tokStr) {
      const createdAt = data[r][idx.indexOf('createdAt')];
      const createdMs = new Date(createdAt).getTime();
      const ageMs = Date.now() - createdMs;
      if (isNaN(createdMs) || ageMs > TOKEN_TTL_MS) {
        // Hapus baris hanya bila sedang memegang kunci. Pada jalur baca (tanpa kunci), biarkan:
        // cleanupExpiredTokens() / panggilan tulis berikutnya yang membersihkan.
        if (allowDelete) safeDeleteRow(sh, r + 1);
        return null;
      }
      const out = { username: data[r][idx.indexOf('username')], role: data[r][idx.indexOf('role')] || 'operator' };
      try {
        const remainingSec = Math.floor((createdMs + TOKEN_TTL_MS - Date.now()) / 1000);
        const cacheTtl = Math.max(1, Math.min(TOKEN_CACHE_TTL_SEC, remainingSec));
        cache.put('tok_' + tokStr, JSON.stringify({ username: out.username, role: out.role, expMs: createdMs + TOKEN_TTL_MS }), cacheTtl);
      } catch (e) {}
      return out;
    }
  }
  return null;
}

// Constant-time-ish comparison untuk menghindari timing attack saat cek hash password.
function safeCompare(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function handleLogin(body) {
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!username || !password) return { ok: false, error: 'Username dan password wajib diisi' };

  const cache = CacheService.getScriptCache();
  const failKey = 'loginfail_' + username.toLowerCase();
  const failCount = Number(cache.get(failKey) || 0);
  if (failCount >= LOGIN_MAX_ATTEMPTS) {
    return { ok: false, error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${Math.ceil(LOGIN_LOCKOUT_SECONDS / 60)} menit.` };
  }
  const registerFail = () => cache.put(failKey, String(failCount + 1), LOGIN_LOCKOUT_SECONDS);

  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  const found = findUserRow(sh, username);
  if (!found) { registerFail(); return { ok: false, error: 'Username atau password salah' }; }

  const idx = found.headers;
  const activeVal = found.row[idx.indexOf('active')];
  if (activeVal === false || activeVal === 'false' || activeVal === 'no') {
    return { ok: false, error: 'Akun dinonaktifkan. Hubungi admin.' };
  }
  const storedHash = found.row[idx.indexOf('passwordHash')];
  const salt = found.row[idx.indexOf('salt')];
  if (!verifyPwHash(password, salt, storedHash)) {
    registerFail();
    return { ok: false, error: 'Username atau password salah' };
  }
  // Auto-upgrade legacy SHA-256 hashes to iterated v2$1000$ on successful login
  if (String(storedHash || '').indexOf('v2$') !== 0) {
    try {
      const newSalt = genSalt();
      sh.getRange(found.rowNum, idx.indexOf('passwordHash') + 1).setValue(hashPw(password, newSalt));
      sh.getRange(found.rowNum, idx.indexOf('salt') + 1).setValue(newSalt);
    } catch (e) {}
  }

  cache.remove(failKey); // login sukses -> reset counter percobaan gagal

  const canonicalUsername = String(found.row[idx.indexOf('username')] || username);
  const role = found.row[idx.indexOf('role')] || 'operator';
  const token = genToken();
  const tokSh = getOrCreateSheet(TOKENS_SHEET, TOKEN_HEADERS);
  // Bersihkan token kadaluarsa seperlunya agar _Tokens tidak membengkak (maks 25 per login)
  try {
    const tokData = tokSh.getDataRange().getValues();
    const tIdx = tokData[0] || TOKEN_HEADERS;
    const tCreatedCol = tIdx.indexOf('createdAt');
    const nowMs = Date.now();
    let pruned = 0;
    if (tCreatedCol >= 0 && tokData.length > 1) {
      for (let r = tokData.length - 1; r >= 1 && pruned < 25; r--) {
        const cAt = tokData[r][tCreatedCol];
        const ageMs = nowMs - new Date(cAt).getTime();
        if (!cAt || isNaN(ageMs) || ageMs > TOKEN_TTL_MS) {
          safeDeleteRow(tokSh, r + 1);
          pruned++;
        }
      }
    }
  } catch (e) {}
  const loginIso = new Date().toISOString();
  tokSh.appendRow([token, canonicalUsername, role, loginIso]);
  try {
    cache.put('tok_' + token, JSON.stringify({ username: canonicalUsername, role: role, expMs: Date.now() + TOKEN_TTL_MS }), TOKEN_CACHE_TTL_SEC);
  } catch (e) {}
  return { ok: true, token, username: canonicalUsername, role, config: getServerConfig() };
}

function appendAuditLog(auth, action, target, summary) {
  try {
    const sh = getOrCreateSheet(AUDIT_SHEET, AUDIT_HEADERS);
    sh.appendRow([
      new Date(),
      (auth && auth.username) || '',
      (auth && auth.role) || '',
      String(action || ''),
      sanitizeCell(String(target || '').slice(0, 120)),
      sanitizeCell(String(summary || '').slice(0, 500))
    ]);
    const last = sh.getLastRow();
    if (last >= 2) sh.getRange(last, 1).setNumberFormat('yyyy-MM-dd HH:mm:ss');
  } catch (e) {}
}

function getServerConfig() {
  const cache = CacheService.getScriptCache();
  try {
    const cached = cache.get('server_cfg_v2');
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  const cfg = {
    tolerancePercent: DEFAULT_TOLERANCE_PERCENT,
    blindCount: false,
    enforceRequireTag: false,
    company: 'PT RAYARD DELI INDONESIA',
    compactSession: true,
    updatedAt: '',
    updatedBy: ''
  };
  try {
    const sh = getSS().getSheetByName(CONFIG_SHEET);
    if (sh && sh.getLastRow() > 1) {
      const data = sh.getDataRange().getValues();
      const map = {};
      for (let i = 1; i < data.length; i++) {
        const k = String(data[i][0] || '').trim();
        if (k) map[k] = { val: data[i][1], updatedAt: toIsoSafe(data[i][2]), updatedBy: String(data[i][3] || '') };
      }
      if (map.tolerancePercent !== undefined) {
        const raw = map.tolerancePercent.val;
        const n = Number(raw);
        if (raw !== '' && raw !== null && isFinite(n) && n >= 0 && n <= 100) cfg.tolerancePercent = n;
        if (map.tolerancePercent.updatedAt) cfg.updatedAt = map.tolerancePercent.updatedAt;
        if (map.tolerancePercent.updatedBy) cfg.updatedBy = map.tolerancePercent.updatedBy;
      }
      if (map.blindCount !== undefined) {
        const b = map.blindCount.val;
        cfg.blindCount = (b === true || b === 1 || String(b) === '1' || String(b).toLowerCase() === 'true');
        if (!cfg.updatedAt && map.blindCount.updatedAt) cfg.updatedAt = map.blindCount.updatedAt;
      }
      if (map.enforceRequireTag !== undefined) {
        const et = map.enforceRequireTag.val;
        cfg.enforceRequireTag = (et === true || et === 1 || String(et) === '1' || String(et).toLowerCase() === 'true');
      }
      if (map.company !== undefined && String(map.company.val || '').trim() !== '') {
        cfg.company = String(map.company.val || '').trim();
      }
    }
  } catch (e) {}
  try { cache.put('server_cfg_v2', JSON.stringify(cfg), 300); } catch (e) {}
  return cfg;
}

function handleGetConfig() {
  return { ok: true, config: getServerConfig() };
}

function handleAdminSaveConfig(body, auth) {
  const rawTol = body.tolerancePercent;
  const tolStr = (rawTol === undefined || rawTol === null) ? '' : String(rawTol).trim();
  const tol = Number(tolStr);
  if (tolStr === '' || !isFinite(tol) || tol < 0 || tol > 100) {
    return { ok: false, error: 'Toleransi harus angka antara 0 dan 100.' };
  }
  const blindCount = !!body.blindCount;
  const enforceRequireTag = !!body.enforceRequireTag;
  const company = String(body.company || '').trim().slice(0, 120);
  const now = new Date().toISOString();
  const by = (auth && auth.username) || '';

  const sh = getOrCreateSheet(CONFIG_SHEET, CONFIG_HEADERS);
  const rows = [
    ['tolerancePercent', tol, now, by],
    ['blindCount', blindCount ? '1' : '0', now, by],
    ['enforceRequireTag', enforceRequireTag ? '1' : '0', now, by],
    ['company', sanitizeCell(company), now, by]
  ];
  const existing = sh.getDataRange().getValues();
  const rowByKey = {};
  for (let i = 1; i < existing.length; i++) {
    const k = String(existing[i][0] || '').trim();
    if (k) rowByKey[k] = i + 1;
  }
  const appends = [];
  rows.forEach(r => {
    if (rowByKey[r[0]]) sh.getRange(rowByKey[r[0]], 1, 1, 4).setValues([r]);
    else appends.push(r);
  });
  if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, 4).setValues(appends);

  const cfg = { tolerancePercent: tol, blindCount: blindCount, enforceRequireTag: enforceRequireTag, company: company, compactSession: true, updatedAt: now, updatedBy: by };
  try { CacheService.getScriptCache().put('server_cfg_v2', JSON.stringify(cfg), 300); } catch (e) {}
  appendAuditLog(auth, 'adminSaveConfig', '_Config', 'tol=' + tol + '%; blind=' + (blindCount ? '1' : '0') + '; reqTag=' + (enforceRequireTag ? '1' : '0'));
  return { ok: true, config: cfg };
}

function handleAdminListUsers(body) {
  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  const data = sh.getDataRange().getValues();
  const idx = data[0] || USER_HEADERS;
  const users = [];
  for (let r = 1; r < data.length; r++) {
    users.push({
      username: data[r][idx.indexOf('username')],
      role: data[r][idx.indexOf('role')],
      active: data[r][idx.indexOf('active')] !== false && data[r][idx.indexOf('active')] !== 'false',
      createdAt: data[r][idx.indexOf('createdAt')]
    });
  }
  return { ok: true, users };
}

function handleAdminAddUser(body, auth) {
  const username = String(body.newUsername || '').trim();
  const password = String(body.newPassword || '');
  const role = (body.newRole === 'admin') ? 'admin' : 'operator';
  if (!username || !password) return { ok: false, error: 'Username dan password wajib diisi' };
  if (!/^[a-zA-Z0-9_.]{3,30}$/.test(username)) {
    return { ok: false, error: 'Username hanya boleh huruf, angka, titik, underscore (3-30 karakter)' };
  }
  if (password.length < 8) return { ok: false, error: 'Password minimal 8 karakter' };

  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  if (findUserRow(sh, username)) return { ok: false, error: 'Username sudah dipakai' };

  const salt = genSalt();
  const hash = hashPw(password, salt);
  sh.appendRow([username, hash, salt, role, true, new Date().toISOString()]);
  appendAuditLog(auth, 'adminAddUser', username, 'role=' + role);
  return { ok: true };
}

function handleAdminSetActive(body, auth) {
  const username = String(body.targetUsername || '').trim();
  const active = !!body.active;
  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  const found = findUserRow(sh, username);
  if (!found) return { ok: false, error: 'User tidak ditemukan' };

  const idx = found.headers;
  if (!active && found.row[idx.indexOf('role')] === 'admin') {
    // Cegah admin aktif terakhir menonaktifkan dirinya sendiri (atau admin lain)
    // sampai terkunci total dari menu Kelola Operator.
    const data = sh.getDataRange().getValues();
    let activeAdminCount = 0;
    for (let r = 1; r < data.length; r++) {
      const roleVal = data[r][idx.indexOf('role')];
      const activeVal = data[r][idx.indexOf('active')];
      const isActive = activeVal !== false && activeVal !== 'false' && activeVal !== 'no';
      if (roleVal === 'admin' && isActive) activeAdminCount++;
    }
    if (activeAdminCount <= 1) {
      return { ok: false, error: 'Tidak bisa menonaktifkan admin aktif terakhir.' };
    }
  }

  const col = idx.indexOf('active') + 1;
  sh.getRange(found.rowNum, col).setValue(active);

  // Cabut semua token aktif milik akun yang dinonaktifkan agar langsung tidak bisa mengakses server.
  if (!active) {
    revokeUserTokens(username);
  }
  appendAuditLog(auth, 'adminSetActive', username, 'active=' + active);
  return { ok: true };
}

function revokeUserTokens(username) {
  const targetLower = String(username || '').trim().toLowerCase();
  if (!targetLower) return 0;
  const tokSh = getOrCreateSheet(TOKENS_SHEET, TOKEN_HEADERS);
  const tokData = tokSh.getDataRange().getValues();
  const tokIdx = tokData[0] || TOKEN_HEADERS;
  const uCol = tokIdx.indexOf('username');
  const tCol = tokIdx.indexOf('token');
  const revokedKeys = [];
  let removed = 0;
  for (let r = tokData.length - 1; r >= 1; r--) {
    if (String(tokData[r][uCol] || '').toLowerCase() === targetLower) {
      const tk = tokData[r][tCol];
      if (tk) revokedKeys.push('tok_' + String(tk));
      safeDeleteRow(tokSh, r + 1);
      removed++;
    }
  }
  if (revokedKeys.length) {
    try {
      const cache = CacheService.getScriptCache();
      for (let k = 0; k < revokedKeys.length; k += 100) cache.removeAll(revokedKeys.slice(k, k + 100));
    } catch (e) {}
  }
  return removed;
}

function handleAdminResetUserPassword(body, auth) {
  const username = String(body.targetUsername || '').trim();
  const newPassword = String(body.newPassword || '');
  if (!username) return { ok: false, error: 'Username target wajib diisi' };
  if (newPassword.length < 8) return { ok: false, error: 'Password baru minimal 8 karakter' };

  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  const found = findUserRow(sh, username);
  if (!found) return { ok: false, error: 'User tidak ditemukan' };

  const idx = found.headers;
  const canonicalUser = String(found.row[idx.indexOf('username')] || username);
  const salt = genSalt();
  sh.getRange(found.rowNum, idx.indexOf('passwordHash') + 1).setValue(hashPw(newPassword, salt));
  sh.getRange(found.rowNum, idx.indexOf('salt') + 1).setValue(salt);
  try {
    CacheService.getScriptCache().remove('loginfail_' + canonicalUser.toLowerCase());
  } catch (e) {}

  const revokedCount = revokeUserTokens(canonicalUser);
  appendAuditLog(auth, 'adminResetPassword', canonicalUser, 'tokenRevoked=' + revokedCount);
  return { ok: true, username: canonicalUser, revokedTokens: revokedCount };
}

// Jalankan SEKALI SAJA manual dari editor Apps Script (pilih fungsi ini di dropdown > Run)
// untuk membuat admin pertama. GANTI PASSWORD di bawah dulu; fungsi menolak jalan bila belum diganti.
function ADMIN_createFirstAdmin() {
  const username = 'admin';
  const password = 'GANTI_PASSWORD_INI';
  if (password === 'GANTI_PASSWORD_INI' || password.length < 8) {
    Logger.log('DIBATALKAN: ganti nilai "password" di fungsi ini (minimal 8 karakter) lalu Run lagi.');
    return;
  }
  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  if (findUserRow(sh, username)) {
    Logger.log('User "' + username + '" sudah ada, tidak dibuat ulang.');
    return;
  }
  const salt = genSalt();
  sh.appendRow([username, hashPw(password, salt), salt, 'admin', true, new Date().toISOString()]);
  Logger.log('Admin pertama dibuat: ' + username + '. Segera login dan hapus password dari kode ini.');
}

// Reset password admin (jalankan manual dari editor). Ganti newPassword dulu; menolak jalan bila belum diganti.
function ADMIN_resetPassword() {
  const username = 'admin';
  const newPassword = 'GANTI_PASSWORD_INI';
  if (newPassword === 'GANTI_PASSWORD_INI' || newPassword.length < 8) {
    Logger.log('DIBATALKAN: ganti nilai "newPassword" di fungsi ini (minimal 8 karakter) lalu Run lagi.');
    return;
  }
  const sh = getOrCreateSheet(USERS_SHEET, USER_HEADERS);
  const found = findUserRow(sh, username);
  if (!found) { Logger.log('User tidak ditemukan'); return; }
  const idx = found.headers;
  const salt = genSalt();
  sh.getRange(found.rowNum, idx.indexOf('passwordHash') + 1).setValue(hashPw(newPassword, salt));
  sh.getRange(found.rowNum, idx.indexOf('salt') + 1).setValue(salt);
  sh.getRange(found.rowNum, idx.indexOf('active') + 1).setValue(true);
  CacheService.getScriptCache().remove('loginfail_' + username.toLowerCase());
  Logger.log('Password "' + username + '" direset.');
}

// Bersihkan token kadaluarsa (TTL) dan token yatim dari sheet _Tokens supaya sheet
// tidak tumbuh tanpa batas. Pasang sebagai time-driven trigger harian.
function cleanupExpiredTokens() {
  const sh = getOrCreateSheet(TOKENS_SHEET, TOKEN_HEADERS);
  const data = sh.getDataRange().getValues();
  const idx = data[0] || TOKEN_HEADERS;
  const now = Date.now();
  let removed = 0;
  for (let r = data.length - 1; r >= 1; r--) {
    const createdAt = data[r][idx.indexOf('createdAt')];
    const ageMs = now - new Date(createdAt).getTime();
    if (!createdAt || isNaN(ageMs) || ageMs > TOKEN_TTL_MS) {
      safeDeleteRow(sh, r + 1);
      removed++;
    }
  }
  Logger.log('cleanupExpiredTokens: ' + removed + ' token dihapus.');
  return removed;
}

function doGet(e) {
  return jsonOut({
    ok: true,
    message: 'StokCek v' + BACKEND_VERSION + ' backend aktif',
    version: BACKEND_VERSION
  });
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---- HELPERS ----
function getSS() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSpreadsheetTz() {
  try { return getSS().getSpreadsheetTimeZone() || 'Asia/Jakarta'; } catch (e) { return 'Asia/Jakarta'; }
}

function formatTsLocal(val) {
  const iso = toIsoSafe(val);
  if (!iso) return '';
  try {
    return Utilities.formatDate(new Date(iso), getSpreadsheetTz(), 'yyyy-MM-dd HH:mm:ss');
  } catch (e) {
    return iso;
  }
}

function safeDeleteRow(sh, rowNum) {
  if (!sh || rowNum < 2) return;
  if (sh.getMaxRows() <= 2) {
    sh.getRange(rowNum, 1, 1, Math.max(1, sh.getLastColumn())).clearContent();
  } else {
    sh.deleteRow(rowNum);
  }
}

function deleteMatchingRowsSafe(sh, colIndex1Based, targetValue) {
  if (!sh || sh.getLastRow() < 2) return 0;
  const lastRow = sh.getLastRow();
  const vals = sh.getRange(2, colIndex1Based, lastRow - 1, 1).getValues();
  let removed = 0;
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0] || '') === String(targetValue || '')) {
      safeDeleteRow(sh, i + 2);
      removed++;
    }
  }
  return removed;
}

function styleHeaderRow(sh, headerRow) {
  if (!sh || !headerRow || !headerRow.length) return;
  try {
    const hdrRange = sh.getRange(1, 1, 1, headerRow.length);
    hdrRange.setValues([headerRow]);
    hdrRange
      .setBackground('#1E293B')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setVerticalAlignment('middle')
      .setWrap(true);
    sh.setRowHeight(1, 28);
    sh.setFrozenRows(1);
  } catch (e) {}
}

function formatMasterSheetColumns(sh, headers, dataRowsCount) {
  if (!sh || !Array.isArray(headers) || !headers.length) return;
  const rowsCount = Math.max(1, Number(dataRowsCount) || 1);
  const textCols = {
    'Material Code': true,
    'Material Name': true,
    'Spesifikasi': true,
    'Kategori': true,
    'Tanggal Kedatangan': true,
    'Batch': true,
    'Lokasi': true,
    'Unit': true,
    'Supplier': true
  };
  try {
    headers.forEach((h, idx) => {
      const col = idx + 1;
      if (textCols[h]) {
        sh.getRange(2, col, rowsCount, 1).setNumberFormat('@');
      } else if (h === 'Stok Inventory') {
        sh.getRange(2, col, rowsCount, 1).setNumberFormat('#,##0.##');
      }
    });
  } catch (e) {}
}

function safeSheetName(name) {
  const n = String(name || 'default').trim();
  return n.length ? n.replace(/[\[\]\*\/\\\?:]/g, '_').slice(0, 100) : 'default';
}

function getOrCreateSheet(name, headerRow) {
  const ss = getSS();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headerRow && headerRow.length) {
      styleHeaderRow(sh, headerRow);
    }
  }
  return sh;
}

function sheetToObjects(sh) {
  const data = sh.getDataRange().getValues();
  if (data.length < 2) return [];
  const headers = data[0];
  const tz = getSpreadsheetTz();
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (row.every(c => c === '' || c === null)) continue;
    const obj = {};
    headers.forEach((h, idx) => {
      let val = row[idx];
      if (val instanceof Date && !isNaN(val.getTime())) {
        try {
          val = Utilities.formatDate(val, tz, 'yyyy-MM-dd');
        } catch (e) {}
      }
      obj[h] = val;
    });
    rows.push(obj);
  }
  return rows;
}

// ---- VERSION ----
const BACKEND_VERSION = '5.1';

// ---- TEMPLATE & VALIDATION ----
function handleGetTemplate(body) {
  return {
    ok: true,
    version: BACKEND_VERSION,
    headers: MASTER_HEADERS,
    samplingHeaders: SAMPLING_HEADERS,
    example: {
      'Material Code': 'MAT-001',
      'Material Name': 'Kayu Jati Grade A',
      'Spesifikasi': '100x200x4 cm',
      'Kategori': 'Bahan Baku',
      'Tanggal Kedatangan': '2026-01-15',
      'Batch': 'BTH-2026-01',
      'Lokasi': 'Gudang A - Rak 1',
      'Stok Inventory': 50,
      'Unit': 'LBR',
      'Supplier': 'PT Kayu Nusantara'
    }
  };
}

function handleValidateStructure(body) {
  const rows = body.rows || [];
  const sheetName = body.sheetName || 'Unknown';

  if (!rows.length) {
    return { ok: false, error: 'Data kosong', valid: false };
  }

  const errors = [];
  const warnings = [];
  const reqTextCols = ['Material Code', 'Material Name', 'Unit'];

  // Cek setiap kolom wajib (nilai 0 valid utk Stok Inventory; Lokasi, Batch, & Tanggal Kedatangan boleh kosong)
  rows.forEach((row, idx) => {
    reqTextCols.forEach(col => {
      const val = row[col];
      if (val === undefined || val === null || String(val).trim() === '') {
        errors.push(`Baris ${idx + 1}: ${col} kosong`);
      }
    });

    const stokRaw = row['Stok Inventory'];
    const stokStr = (stokRaw === undefined || stokRaw === null) ? '' : String(stokRaw).trim();
    if (stokStr === '' || isNaN(Number(stokStr))) {
      errors.push(`Baris ${idx + 1}: Stok Inventory harus angka`);
    } else if (Number(stokStr) < 0) {
      errors.push(`Baris ${idx + 1}: Stok Inventory tidak boleh negatif`);
    } else if (Number(stokStr) === 0) {
      warnings.push(`Baris ${idx + 1}: Stok Inventory bernilai 0`);
    }
  });

  const totalErrors = errors.length;
  if (totalErrors > 5) {
    errors.splice(5);
    errors.push('... dan ' + (totalErrors - 5) + ' error lainnya');
  }

  return {
    ok: totalErrors === 0,
    valid: totalErrors === 0,
    totalRows: rows.length,
    errors: errors,
    warnings: warnings.slice(0, 20),
    sheetName: sheetName
  };
}

// ---- KELOLA GUDANG (ACCOUNTS) ----
const RESERVED_SHEETS = [
  SESSIONS_SHEET, SUMMARY_SHEET, RESULTS_SHEET,
  CONFIG_SHEET, USERS_SHEET, TOKENS_SHEET, AUDIT_SHEET, '_Counts',
  PERIODS_SHEET, MUTATIONS_SHEET, ARCHIVE_SHEET
];
const RESERVED_SHEET_ERROR = 'Nama sheet sistem tidak boleh diakses atau dimodifikasi langsung.';

function isReservedSheetName(name) {
  const s = String(name || '').trim();
  if (!s) return false;
  if (s.charAt(0) === '_') return true;
  const low = s.toLowerCase();
  return RESERVED_SHEETS.some(function (r) {
    return String(r || '').trim().toLowerCase() === low;
  });
}

function handleCreateAccount(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const ss = getSS();
  const already = !!ss.getSheetByName(sheetName);

  // getOrCreateSheet otomatis menulis header MASTER_HEADERS jika sheet baru dibuat
  const sh = getOrCreateSheet(sheetName, MASTER_HEADERS);
  if (!already) {
    formatMasterSheetColumns(sh, MASTER_HEADERS, 1);
    appendAuditLog(auth, 'createAccount', sheetName, 'Sheet gudang baru dibuat');
  }

  return {
    ok: true,
    sheetName: sheetName,
    created: !already,
    alreadyExisted: already
  };
}

function handleListAccounts(body) {
  const ss = getSS();
  const sheets = ss.getSheets();
  const accounts = sheets
    .map(sh => sh.getName())
    .filter(name => !isReservedSheetName(name))
    .map(name => {
      const sh = ss.getSheetByName(name);
      return {
        sheetName: name,
        rowCount: Math.max(0, sh.getLastRow() - 1)
      };
    });
  return { ok: true, accounts: accounts };
}

// Cegah Google Sheets mengeksekusi string sebagai formula (formula-injection)
// jika data dari Excel/import diawali =, +, -, atau @.
function sanitizeCell(val) {
  if (typeof val !== 'string') return val;
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(val)) {
    return "'" + val; // prefix apostrof -> dipaksa jadi teks di Sheets
  }
  return val;
}

function normKeyText(v) {
  let s = String(v === undefined || v === null ? '' : v).trim();
  if (/^'(?:\s*[=+\-@]|[\t\r\n])/.test(s)) s = s.slice(1).trim();
  return s.toLowerCase();
}

function masterCompositeKey(code, batch, lokasi) {
  const c = normKeyText(code);
  if (!c) return '';
  return c + '\u0001' + normKeyText(batch) + '\u0001' + normKeyText(lokasi);
}

// ---- MASTER DATA ----
function handleUpsertMaster(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const rows = body.rows || [];

  if (!rows.length && !body.finalizeReplace) return { ok: true, upserted: 0, updated: 0, inserted: 0 };

  // Validasi struktur selalu wajib (tanpa celah bypass)
  if (rows.length) {
    const validation = handleValidateStructure(body);
    if (!validation.ok) {
      return {
        ok: false,
        error: 'Data tidak valid. Perbaiki error berikut: ' + validation.errors.join('; '),
        validation: validation
      };
    }
  }

  const ss = getSS();
  const sh = getOrCreateSheet(sheetName, MASTER_HEADERS);
  let existing = sh.getDataRange().getValues();
  const hasAnyHeader = existing.length && existing[0].some(c => String(c === undefined || c === null ? '' : c).trim() !== '');
  let headers = hasAnyHeader ? existing[0].map(c => String(c === undefined || c === null ? '' : c).trim()) : MASTER_HEADERS.slice();
  if (!hasAnyHeader) {
    styleHeaderRow(sh, headers);
    existing = [headers.slice()];
  }
  const hasKategoriInUpload = rows.some(r => r && r['Kategori'] !== undefined && String(r['Kategori']).trim() !== '');
  if (hasKategoriInUpload && headers.indexOf('Kategori') === -1) {
    headers.push('Kategori');
    styleHeaderRow(sh, headers);
    existing = sh.getDataRange().getValues();
  }
  const codeIdx = headers.indexOf('Material Code');
  const batchIdx = headers.indexOf('Batch');
  const lokIdx = headers.indexOf('Lokasi');
  if (codeIdx === -1) {
    return { ok: false, error: 'Header kolom "Material Code" tidak ditemukan di sheet ' + sheetName };
  }

  const mode = (body.mode === 'replace') ? 'replace' : 'upsert';
  const trimCols = { 'Material Code': true, 'Batch': true, 'Lokasi': true, 'Unit': true, 'Kategori': true };
  const mapRow = (r) => headers.map(h => {
    const raw = (h && r[h] !== undefined) ? r[h] : '';
    const cleaned = (trimCols[h] && typeof raw === 'string') ? raw.trim() : raw;
    return sanitizeCell(cleaned);
  });

  const now = new Date().toISOString();
  const uploadId = body.uploadId ? String(body.uploadId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : '';
  const totalChunks = Math.max(1, Number(body.totalChunks) || 1);
  const chunkIndex = Math.max(0, Number(body.chunkIndex) || 0);
  const finalizeReplace = !!body.finalizeReplace;

  // Staging atomik untuk Replace Master multi-chunk agar sheet live + periode tidak rusak bila gagal di tengah upload
  if (uploadId && totalChunks > 1) {
    const stageName = '_Stage_' + uploadId;
    let stageSh = ss.getSheetByName(stageName);
    if (chunkIndex === 0 || !stageSh) {
      stageSh = getOrCreateSheet(stageName, headers);
      if (stageSh.getLastRow() > 1) {
        stageSh.getRange(2, 1, stageSh.getLastRow() - 1, Math.max(headers.length, stageSh.getLastColumn())).clearContent();
      }
      styleHeaderRow(stageSh, headers);
    }
    if (!finalizeReplace) {
      if (rows.length) {
        const mappedStage = rows.map(mapRow);
        stageSh.getRange(stageSh.getLastRow() + 1, 1, mappedStage.length, headers.length).setValues(mappedStage);
      }
      return {
        ok: true,
        mode: mode,
        staged: true,
        upserted: rows.length,
        updated: 0,
        inserted: rows.length,
        removed: 0,
        chunkIndex: chunkIndex,
        sheetName: sheetName,
        timestamp: now
      };
    }

    // Final chunk: gabungkan baris dari _Stage_<uploadId> + batch terakhir lalu tukar atomik ke sheet live
    const stagedData = stageSh.getDataRange().getValues();
    const stagedRowsObj = [];
    const sHeaders = stagedData.length ? stagedData[0] : headers;
    for (let si = 1; si < stagedData.length; si++) {
      const sr = stagedData[si];
      if (!sr || sr.every(c => c === '' || c === null)) continue;
      const obj = {};
      sHeaders.forEach((h, hIdx) => { obj[h] = sr[hIdx]; });
      stagedRowsObj.push(obj);
    }
    const allObjects = stagedRowsObj.concat(rows);
    const removedCount = Math.max(0, existing.length - 1);
    const deduped = allObjects.map(r => headers.map(h => {
      const raw = r[h] !== undefined ? r[h] : '';
      const cleaned = (trimCols[h] && typeof raw === 'string') ? raw.trim() : raw;
      return sanitizeCell(cleaned);
    }));
    styleHeaderRow(sh, headers);
    const maxDataSpan = Math.max(removedCount, deduped.length, 1);
    if (removedCount > 0) {
      sh.getRange(2, 1, removedCount, Math.max(headers.length, sh.getLastColumn())).clearContent();
    }
    formatMasterSheetColumns(sh, headers, maxDataSpan);
    if (deduped.length) {
      sh.getRange(2, 1, deduped.length, headers.length).setValues(deduped);
    }
    if (removedCount > deduped.length) {
      const excess = removedCount - deduped.length;
      const startDelete = Math.max(2, deduped.length + 2);
      const canDelete = Math.max(0, Math.min(excess, sh.getMaxRows() - startDelete + 1));
      if (canDelete > 0 && sh.getMaxRows() - canDelete >= 2 && typeof sh.deleteRows === 'function') {
        sh.deleteRows(startDelete, canDelete);
      }
    }
    try {
      if (typeof ss.deleteSheet === 'function') ss.deleteSheet(stageSh);
      else stageSh.getDataRange().clearContent();
    } catch (e) {}
    bumpMasterMetaSig(sheetName);
    let periodRotated = null;
    if (!body.skipPeriodRotate) {
      periodRotated = rotateWarehousePeriodBackend(sheetName, auth, 'MASTER_REPLACE');
    }
    appendAuditLog(auth, 'upsertMaster:replace', sheetName, 'removed=' + removedCount + ', inserted=' + deduped.length + ', staged=' + uploadId + (periodRotated && periodRotated.newPeriod ? ', period=' + periodRotated.newPeriod.periodId : ''));
    return {
      ok: true,
      mode: 'replace',
      upserted: deduped.length,
      updated: 0,
      inserted: deduped.length,
      removed: removedCount,
      sheetName: sheetName,
      periodRotated: periodRotated,
      timestamp: now
    };
  }

  if (mode === 'replace') {
    const removedCount = Math.max(0, existing.length - 1);
    const deduped = rows.map(r => mapRow(r));
    // Aman untuk semua ukuran sheet (termasuk bila sebelumnya hanya 1 baris data — tidak pernah crash deleteRows)
    styleHeaderRow(sh, headers);
    const maxDataSpan = Math.max(removedCount, deduped.length, 1);
    if (removedCount > 0) {
      sh.getRange(2, 1, removedCount, Math.max(headers.length, sh.getLastColumn())).clearContent();
    }
    formatMasterSheetColumns(sh, headers, maxDataSpan);
    if (deduped.length) {
      sh.getRange(2, 1, deduped.length, headers.length).setValues(deduped);
    }
    if (removedCount > deduped.length) {
      const excess = removedCount - deduped.length;
      const startDelete = Math.max(2, deduped.length + 2);
      const canDelete = Math.max(0, Math.min(excess, sh.getMaxRows() - startDelete + 1));
      if (canDelete > 0 && sh.getMaxRows() - canDelete >= 2 && typeof sh.deleteRows === 'function') {
        sh.deleteRows(startDelete, canDelete);
      }
    }
    bumpMasterMetaSig(sheetName);
    let periodRotated = null;
    if (!body.skipPeriodRotate) {
      periodRotated = rotateWarehousePeriodBackend(sheetName, auth, 'MASTER_REPLACE');
    }
    appendAuditLog(auth, 'upsertMaster:replace', sheetName, 'removed=' + removedCount + ', inserted=' + deduped.length + (periodRotated && periodRotated.newPeriod ? ', period=' + periodRotated.newPeriod.periodId : ''));
    return {
      ok: true,
      mode: 'replace',
      upserted: deduped.length,
      updated: 0,
      inserted: deduped.length,
      removed: removedCount,
      sheetName: sheetName,
      periodRotated: periodRotated,
      timestamp: now
    };
  }

  // Kunci komposit: Material Code + Batch + Lokasi (mendukung multi-batch & multi-rak, update seluruh baris duplikat bila ada)
  const indicesByKey = {}; // key -> [rowIndex...]
  for (let i = 1; i < existing.length; i++) {
    const k = masterCompositeKey(
      existing[i][codeIdx],
      batchIdx >= 0 ? existing[i][batchIdx] : '',
      lokIdx >= 0 ? existing[i][lokIdx] : ''
    );
    if (k) {
      if (!indicesByKey.hasOwnProperty(k)) indicesByKey[k] = [];
      indicesByKey[k].push(i);
    }
  }

  const toAppend = [];
  let updatedCount = 0;
  let dirtyExisting = false;

  rows.forEach(r => {
    const rowArr = mapRow(r);
    const k = masterCompositeKey(r['Material Code'], r['Batch'], r['Lokasi']);
    if (k && indicesByKey.hasOwnProperty(k) && indicesByKey[k].length) {
      const idx = indicesByKey[k].shift();
      existing[idx] = rowArr;
      dirtyExisting = true;
      updatedCount++;
    } else {
      toAppend.push(rowArr);
    }
  });

  const totalAfter = Math.max(1, (existing.length > 1 ? existing.length - 1 : 0) + toAppend.length);
  formatMasterSheetColumns(sh, headers, totalAfter);
  if (dirtyExisting && existing.length > 1) {
    sh.getRange(2, 1, existing.length - 1, headers.length).setValues(existing.slice(1));
  }
  if (toAppend.length) {
    sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, headers.length).setValues(toAppend);
  }

  bumpMasterMetaSig(sheetName);
  appendAuditLog(auth, 'upsertMaster', sheetName, 'rows=' + rows.length + ', updated=' + updatedCount + ', inserted=' + toAppend.length);

  return {
    ok: true,
    mode: 'upsert',
    upserted: rows.length,
    updated: updatedCount,
    inserted: toAppend.length,
    removed: 0,
    sheetName: sheetName,
    timestamp: now
  };
}

function bumpMasterMetaSig(sheetName) {
  try {
    PropertiesService.getScriptProperties().setProperty('mver_' + sheetName, String(Date.now()));
  } catch (e) {}
}

function handleGetMasterMeta(body) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const sh = getSS().getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) {
    return { ok: true, sheetName: sheetName, total: 0, signature: 'empty' };
  }
  const lastRow = sh.getLastRow();
  const lastCol = Math.max(1, sh.getLastColumn());
  const total = lastRow - 1;
  let ver = '0';
  try {
    ver = PropertiesService.getScriptProperties().getProperty('mver_' + sheetName) || '0';
  } catch (e) {}
  let sample = '';
  try {
    const sampleRows = [2];
    if (total > 2) sampleRows.push(2 + Math.floor(total / 2));
    if (total > 1) sampleRows.push(lastRow);
    const cols = Math.min(lastCol, 9);
    sample = sampleRows.map(function (r) {
      return sh.getRange(r, 1, 1, cols).getValues()[0].join('|');
    }).join(';');
  } catch (e) {}
  const sig = ver + ':' + total + ':' + lastCol + ':' + sample.length;
  return { ok: true, sheetName: sheetName, total: total, signature: sig };
}

function isWarehouseBlindBackend(sheetName, auth) {
  if (auth && auth.role === 'admin') return false;
  const cfg = getServerConfig();
  if (cfg && cfg.blindCount) return true;
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return false;
  const fullCols = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, fullCols).getValues()[0];
  const idxSheet = findHeaderCol(headers, 'sheetName', 1);
  const idxStatus = findHeaderCol(headers, 'status', 2);
  const idxDocCfg = findHeaderCol(headers, 'docConfig', 3);
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(idxSheet, idxStatus, idxDocCfg) + 1).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][idxSheet] || '') !== sheetName) continue;
    const st = String(rows[i][idxStatus] || '').toLowerCase();
    if (st !== 'draft' && st !== 'shared') continue;
    let dc = {};
    try { dc = JSON.parse(rows[i][idxDocCfg] || '{}'); } catch (e) {}
    if (isSessionBlindBackend(dc, cfg)) return true;
  }
  return false;
}

function redactBlindMasterRow(row) {
  const out = {};
  Object.keys(row || {}).forEach(k => {
    if (k === 'Stok Inventory' || k === 'stokSistem' || k === 'stokMaster' || k === 'stokProyeksi') return;
    out[k] = row[k];
  });
  const rawStock = Number(row && (row['Stok Inventory'] !== undefined ? row['Stok Inventory'] : row.stokSistem)) || 0;
  out['Stok Inventory'] = '';
  out.hasPositiveStock = rawStock !== 0;
  return out;
}

function handleGetMaster(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const sh = getSS().getSheetByName(sheetName);
  if (!sh) return { ok: true, rows: [], total: 0, hasMore: false, nextOffset: 0 };
  const rawRows = sheetToObjects(sh);
  const blindMasked = isWarehouseBlindBackend(sheetName, auth);
  const allRows = blindMasked ? rawRows.map(redactBlindMasterRow) : rawRows;

  // Pagination opsional: kalau body.limit tidak dikirim, perilaku lama tetap
  // (kembalikan semua baris) supaya frontend yang belum update tidak berubah.
  if (body.limit) {
    const offset = Math.max(0, Number(body.offset) || 0);
    const limit = Math.max(1, Number(body.limit));
    const slice = allRows.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    return {
      ok: true,
      rows: slice,
      total: allRows.length,
      offset: offset,
      limit: limit,
      hasMore: nextOffset < allRows.length,
      nextOffset: nextOffset,
      blindMasked: blindMasked
    };
  }
  return { ok: true, rows: allRows, total: allRows.length, hasMore: false, nextOffset: allRows.length, blindMasked: blindMasked };
}

// ---- LOGOUT (cabut token di server) ----
function handleLogout(body) {
  const token = body.token;
  if (!token) return { ok: true }; // tidak ada token, anggap sudah logout
  try { CacheService.getScriptCache().remove('tok_' + String(token)); } catch (e) {}

  const sh = getOrCreateSheet(TOKENS_SHEET, TOKEN_HEADERS);
  const data = sh.getDataRange().getValues();
  for (let r = 1; r < data.length; r++) {
    if (data[r][0] === token) {
      safeDeleteRow(sh, r + 1);
      break;
    }
  }
  return { ok: true };
}

// ---- ADMIN: hapus sesi STO siapapun (termasuk bersihkan ringkasan, hasil detail, dan counts) ----
function handleAdminDeleteSession(body, auth) {
  const sessionId = body.sessionId;
  if (!sessionId) return { ok: false, error: 'sessionId wajib diisi' };

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: false, error: 'Belum ada sesi tersimpan' };

  const sessHeaders = sh.getRange(1, 1, 1, Math.max(SESSION_HEADERS.length, sh.getLastColumn())).getValues()[0];
  const sidCol = findHeaderCol(sessHeaders, 'sessionId', 0);
  const shCol = findHeaderCol(sessHeaders, 'sheetName', 1);
  const opCol = findHeaderCol(sessHeaders, 'operator', 5);

  const lastRow = sh.getLastRow();
  const ids = sh.getRange(2, sidCol + 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === sessionId) {
      const sheetName = sh.getRange(i + 2, shCol + 1).getValue();
      const owner = sh.getRange(i + 2, opCol + 1).getValue();
      safeDeleteRow(sh, i + 2);
      // Hapus juga baris terkait di tabel laporan rapi (_Ringkasan_STO, _Hasil_STO) dan _Counts agar tidak ada yatim.
      try {
        const sumSh = getSS().getSheetByName(SUMMARY_SHEET);
        if (sumSh && sumSh.getLastRow() >= 2) {
          const sHdr = sumSh.getRange(1, 1, 1, Math.max(1, sumSh.getLastColumn())).getValues()[0];
          deleteMatchingRowsSafe(sumSh, findHeaderCol(sHdr, 'ID Sesi', 1) + 1, sessionId);
        }
        const resSh = getSS().getSheetByName(RESULTS_SHEET);
        if (resSh && resSh.getLastRow() >= 2) {
          const rHdr = resSh.getRange(1, 1, 1, Math.max(1, resSh.getLastColumn())).getValues()[0];
          deleteMatchingRowsSafe(resSh, findHeaderCol(rHdr, 'ID Sesi', 1) + 1, sessionId);
        }
        const cntSh = getSS().getSheetByName(COUNTS_SHEET);
        if (cntSh && cntSh.getLastRow() >= 2) deleteMatchingRowsSafe(cntSh, 2, sessionId);
      } catch (e) {}
      // Sesi di bawah baris ini bergeser naik 1 baris. Cache meta Sesi Bersama (shMeta) menyimpan
      // NOMOR BARIS, jadi buang cache sesi yang terdampak supaya "Selesai" tidak menulis ke baris yang salah.
      const keys = ['shmeta_' + sessionId];
      for (let j = i + 1; j < ids.length; j++) keys.push('shmeta_' + ids[j][0]);
      const cache = CacheService.getScriptCache();
      for (let k = 0; k < keys.length; k += 100) cache.removeAll(keys.slice(k, k + 100));
      appendAuditLog(auth, 'adminDeleteSession', String(sheetName || sessionId), 'sessionId=' + sessionId + ', owner=' + owner);
      return { ok: true, deleted: sessionId };
    }
  }
  return { ok: false, error: 'Sesi tidak ditemukan' };
}

// ---- OPERATOR/ADMIN: batalkan/hapus sesi DRAFT milik sendiri (sesi final & shared dilindungi) ----
function handleDeleteDraft(body, auth) {
  const sessionId = String(body.sessionId || '');
  if (!sessionId) return { ok: false, error: 'sessionId wajib diisi' };

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: false, code: 'NOT_FOUND', error: 'Sesi tidak ditemukan' };

  const sessHeaders = sh.getRange(1, 1, 1, Math.max(SESSION_HEADERS.length, sh.getLastColumn())).getValues()[0];
  const sidCol = findHeaderCol(sessHeaders, 'sessionId', 0);
  const shCol = findHeaderCol(sessHeaders, 'sheetName', 1);
  const stCol = findHeaderCol(sessHeaders, 'status', 2);
  const opCol = findHeaderCol(sessHeaders, 'operator', 5);

  const lastRow = sh.getLastRow();
  const ids = sh.getRange(2, sidCol + 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === sessionId) {
      const row = i + 2;
      const sheetName = sh.getRange(row, shCol + 1).getValue();
      const st = sh.getRange(row, stCol + 1).getValue();
      const owner = String(sh.getRange(row, opCol + 1).getValue() || '').trim();
      if (st !== 'draft') {
        return { ok: false, code: 'BAD_STATE', error: 'Hanya sesi draft yang dapat dibatalkan.' };
      }
      if (owner && auth && owner.toLowerCase() !== String(auth.username || '').toLowerCase() && auth.role !== 'admin') {
        return { ok: false, code: 'FORBIDDEN', error: 'Akses ditolak: hanya pemilik draft atau admin yang boleh membatalkan.' };
      }
      safeDeleteRow(sh, row);
      const keys = ['shmeta_' + sessionId];
      for (let j = i + 1; j < ids.length; j++) keys.push('shmeta_' + ids[j][0]);
      const cache = CacheService.getScriptCache();
      for (let k = 0; k < keys.length; k += 100) cache.removeAll(keys.slice(k, k + 100));
      appendAuditLog(auth, 'deleteDraft', String(sheetName || sessionId), 'sessionId=' + sessionId + ', owner=' + owner);
      return { ok: true, deleted: sessionId };
    }
  }
  return { ok: false, code: 'NOT_FOUND', error: 'Sesi tidak ditemukan' };
}

// ---- ADMIN: baca jejak audit aktivitas (_AuditLog) ----
function handleAdminGetAuditLog(body) {
  const limit = Math.min(200, Math.max(10, Number(body.limit) || 80));
  const sh = getSS().getSheetByName(AUDIT_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, logs: [] };
  const lastRow = sh.getLastRow();
  const total = lastRow - 1;
  const startRow = Math.max(2, lastRow - limit + 1);
  const count = lastRow - startRow + 1;
  const vals = sh.getRange(startRow, 1, count, AUDIT_HEADERS.length).getValues();
  const logs = [];
  for (let i = vals.length - 1; i >= 0; i--) {
    const r = vals[i];
    logs.push({
      timestamp: toIsoSafe(r[0]),
      actor: String(r[1] || ''),
      role: String(r[2] || ''),
      action: String(r[3] || ''),
      target: String(r[4] || ''),
      summary: String(r[5] || '')
    });
  }
  return { ok: true, logs: logs, total: total };
}

// ---- SESSION (progres STO, auto-save & lanjutkan) ----
const SESSION_BASE_COLS = 11;
const SESSION_HEADERS = [
  'sessionId',
  'sheetName',
  'status',
  'docConfig',
  'dataJson',
  'operator',
  'groupId',
  'area',
  'samplingType',
  'cloudSynced',
  'updatedAt',
  'dataJson_2',
  'dataJson_3',
  'dataJson_4',
  'dataJson_5'
];

function ensureSessionHeaders(sh) {
  if (!sh) return SESSION_HEADERS;
  const cols = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
  const cur = sh.getRange(1, 1, 1, cols).getValues()[0];
  let dirty = false;
  for (let i = 0; i < SESSION_HEADERS.length; i++) {
    if (String(cur[i] || '').trim() !== SESSION_HEADERS[i]) {
      cur[i] = SESSION_HEADERS[i];
      dirty = true;
    }
  }
  if (dirty) {
    styleHeaderRow(sh, cur.slice(0, SESSION_HEADERS.length));
    try {
      [4, 5, 12, 13, 14, 15].forEach(c => {
        if (c <= sh.getMaxColumns()) sh.setColumnWidth(c, 135);
      });
    } catch (e) {}
  }
  return cur;
}

function ensureSessionOverflowCols(sh, totalChunksNeeded) {
  const cur = ensureSessionHeaders(sh);
  const clampedChunks = Math.max(5, Math.min(DATAJSON_MAX_CHUNKS, Number(totalChunksNeeded) || 5));
  const targetLen = SESSION_BASE_COLS + clampedChunks - 1;
  if (!sh) return cur;
  const out = cur.slice();
  let dirty = false;
  for (let k = 2; k <= clampedChunks; k++) {
    const colIdx = SESSION_BASE_COLS + (k - 2);
    const hdrName = 'dataJson_' + k;
    if (String(out[colIdx] || '').trim() !== hdrName) {
      out[colIdx] = hdrName;
      dirty = true;
    }
  }
  if (dirty || sh.getLastColumn() < targetLen) {
    const hdrSlice = out.slice(0, Math.max(SESSION_HEADERS.length, targetLen));
    styleHeaderRow(sh, hdrSlice);
    try {
      const maxR = Math.max(2, sh.getLastRow());
      for (let c = SESSION_HEADERS.length + 1; c <= hdrSlice.length; c++) {
        sh.setColumnWidth(c, 135);
        sh.getRange(2, c, maxR - 1, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
      }
    } catch (e) {}
  }
  return out;
}

function splitDataJson(str) {
  const s = String(str || '');
  const needed = Math.max(5, Math.min(DATAJSON_MAX_CHUNKS, Math.ceil(s.length / SHEET_CELL_CHUNK)));
  const chunks = [];
  for (let i = 0; i < needed; i++) {
    const start = i * SHEET_CELL_CHUNK;
    chunks.push(start < s.length ? s.slice(start, start + SHEET_CELL_CHUNK) : '');
  }
  return chunks;
}

function compactRowBackend(row) {
  const out = {};
  const keys = Object.keys(row || {});
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === 'Stok Inventory' && row.stokSistem !== undefined) continue;
    const v = row[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'needRecount' && v === false) continue;
    if (k === 'status' && v === 'pending' && !hasStokValBackend(row.stokFisik)) continue;
    out[k] = v;
  }
  if (out.stokSistem === undefined) {
    out.stokSistem = Number(row && (row.stokSistem !== undefined ? row.stokSistem : row['Stok Inventory'])) || 0;
  }
  return out;
}

function packSessionRowsV2(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const cleanRows = list.map(compactRowBackend);
  if (cleanRows.length > 350) {
    const colFreq = {};
    for (let i = 0; i < cleanRows.length; i++) {
      const keys = Object.keys(cleanRows[i]);
      for (let j = 0; j < keys.length; j++) {
        colFreq[keys[j]] = (colFreq[keys[j]] || 0) + 1;
      }
    }
    const cols = Object.keys(colFreq).sort((a, b) => (colFreq[b] - colFreq[a]) || (a < b ? -1 : (a > b ? 1 : 0)));
    const tuples = new Array(cleanRows.length);
    for (let i = 0; i < cleanRows.length; i++) {
      const r = cleanRows[i];
      const t = new Array(cols.length);
      let lastNonNull = -1;
      for (let j = 0; j < cols.length; j++) {
        const v = r[cols[j]];
        const norm = (v === undefined) ? null : v;
        t[j] = norm;
        if (norm !== null) lastNonNull = j;
      }
      t.length = lastNonNull + 1;
      tuples[i] = t;
    }
    return JSON.stringify({ __v: 2, cols: cols, rows: tuples });
  }
  return JSON.stringify(cleanRows);
}

function buildSessionRowArray(fullHeaders, fieldMap, chunks) {
  const len = Math.max(SESSION_HEADERS.length, fullHeaders.length);
  const out = new Array(len);
  for (let i = 0; i < len; i++) {
    const h = String(fullHeaders[i] || SESSION_HEADERS[i] || '').trim();
    if (h === 'dataJson') {
      out[i] = chunks[0] || '';
    } else if (/^dataJson_(\d+)$/.test(h)) {
      const k = Number(h.match(/^dataJson_(\d+)$/)[1]);
      out[i] = (k >= 2 && k <= chunks.length) ? (chunks[k - 1] || '') : '';
    } else if (Object.prototype.hasOwnProperty.call(fieldMap, h)) {
      out[i] = fieldMap[h];
    } else {
      out[i] = '';
    }
  }
  return out;
}

function readDataJson(row, idxCol, headers) {
  let out = String(row[idxCol] || '');
  for (let k = 2; k <= DATAJSON_MAX_CHUNKS; k++) {
    const namedCol = Array.isArray(headers) ? findHeaderCol(headers, 'dataJson_' + k, -1) : -1;
    const c = namedCol >= 0 ? namedCol : (SESSION_BASE_COLS + (k - 2));
    if (c >= 0 && c < row.length && row[c]) out += String(row[c]);
  }
  return out;
}

function unpackSessionRows(rawJson) {
  if (!rawJson) return [];
  let parsed = null;
  try {
    parsed = (typeof rawJson === 'string') ? JSON.parse(rawJson) : rawJson;
  } catch (e) {
    return [];
  }
  if (Array.isArray(parsed)) return parsed;
  if (parsed && parsed.__v === 2 && Array.isArray(parsed.cols) && Array.isArray(parsed.rows)) {
    const cols = parsed.cols;
    const rawRows = parsed.rows;
    const out = new Array(rawRows.length);
    for (let i = 0; i < rawRows.length; i++) {
      const tuple = rawRows[i];
      const obj = {};
      if (Array.isArray(tuple)) {
        for (let j = 0; j < cols.length; j++) {
          const val = tuple[j];
          if (val !== null && val !== undefined) obj[cols[j]] = val;
        }
      }
      out[i] = obj;
    }
    return out;
  }
  return [];
}

function handleSaveSession(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const sh = getOrCreateSheet(SESSIONS_SHEET, SESSION_HEADERS);
  const sessHeaders = ensureSessionHeaders(sh);
  const sessionId = body.sessionId || Utilities.getUuid();
  const status = (body.status === 'final') ? 'final' : 'draft';
  const cfg = getServerConfig();
  const rawDocCfg = (body.docConfig && typeof body.docConfig === 'object') ? body.docConfig : {};
  let dataJson = (typeof body.dataJson === 'string') ? body.dataJson : JSON.stringify(body.dataJson || []);
  const operator = (auth && auth.username) || body.operator || '';
  const groupId = body.groupId || '';
  const area = body.area || '';
  const samplingType = body.samplingType || rawDocCfg.samplingType || 'manual';
  const cloudSynced = body.cloudSynced ? 'yes' : 'no';
  const now = new Date().toISOString();

  // Batas multi-kolom Google Sheets (hingga 25 x 48.000 = 1.200.000 + 25 overflow -> 2.880.000 karakter). Tolak bila terlampaui.
  if (dataJson.length > DATAJSON_MAX_CHARS) {
    return {
      ok: false,
      code: 'TOO_LARGE',
      error: 'Data sesi terlalu besar (' + dataJson.length + ' karakter, batas ' + DATAJSON_MAX_CHARS +
             '). Pecah sesi (mode sampel / per gudang) atau hubungi admin.'
    };
  }

  const idxSid = findHeaderCol(sessHeaders, 'sessionId', 0);
  const idxStatus = findHeaderCol(sessHeaders, 'status', 2);
  const idxDocConfig = findHeaderCol(sessHeaders, 'docConfig', 3);
  const idxDataJson = findHeaderCol(sessHeaders, 'dataJson', 4);
  const idxOperator = findHeaderCol(sessHeaders, 'operator', 5);
  const idxUpdatedAt = findHeaderCol(sessHeaders, 'updatedAt', 10);

  // Cari baris sesi lewat kolom sessionId saja (tidak memuat dataJson semua sesi).
  const lastRow = sh.getLastRow();
  let rowIdx = -1;
  if (lastRow > 1) {
    const ids = sh.getRange(2, idxSid + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (ids[i][0] === sessionId) { rowIdx = i + 2; break; }
    }
  }

  let cutOffAt = rawDocCfg.cutOffAt || now;
  let sessionTol = resolveTolerance(rawDocCfg.tolerancePercent, cfg.tolerancePercent);
  let sessionBlind = (rawDocCfg.blindCount !== undefined) ? !!rawDocCfg.blindCount : !!cfg.blindCount;
  let sessionRequireTag = rawDocCfg.requireTag !== undefined ? !!rawDocCfg.requireTag : false;
  let existingBaseRows = null;

  if (rowIdx > 0) {
    const rowWidth = Math.max(SESSION_HEADERS.length, sessHeaders.length);
    const existingRow = sh.getRange(rowIdx, 1, 1, rowWidth).getValues()[0];
    const existingStatus = existingRow[idxStatus];
    const existingDocRaw = existingRow[idxDocConfig];
    const existingOperator = String(existingRow[idxOperator] || '').trim();
    let oldDocObj = {};
    try {
      const parsedDoc = JSON.parse(existingDocRaw || '{}');
      if (parsedDoc && typeof parsedDoc === 'object') oldDocObj = parsedDoc;
    } catch (e) {}
    const existingUpdatedAt = toIsoSafe(existingRow[idxUpdatedAt]) || toIsoSafe(oldDocObj.finishedAt) || toIsoSafe(oldDocObj.cutOffAt);
    if (existingOperator && auth && existingOperator.toLowerCase() !== String(auth.username || '').toLowerCase() && auth.role !== 'admin') {
      return { ok: false, code: 'FORBIDDEN', error: 'Akses ditolak: sesi ini milik operator lain (' + existingOperator + ').' };
    }
    if (oldDocObj.cutOffAt) cutOffAt = oldDocObj.cutOffAt;
    if (oldDocObj.tolerancePercent !== undefined && oldDocObj.tolerancePercent !== null && oldDocObj.tolerancePercent !== '') {
      sessionTol = resolveTolerance(oldDocObj.tolerancePercent, cfg.tolerancePercent);
    }
    if (oldDocObj.blindCount !== undefined) sessionBlind = !!oldDocObj.blindCount;
    if (rawDocCfg.requireTag === undefined && oldDocObj.requireTag !== undefined) {
      sessionRequireTag = !!oldDocObj.requireTag;
    }

    // Sesi final TERKUNCI PERMANEN (tidak bisa diturunkan jadi draft maupun ditimpa ulang).
    if (existingStatus === 'final') {
      return {
        ok: true,
        already: true,
        ignored: true,
        status: 'final',
        sessionId: sessionId,
        savedAt: existingUpdatedAt || now
      };
    }

    if (sessionBlind && (!auth || auth.role !== 'admin')) {
      try {
        existingBaseRows = unpackSessionRows(readDataJson(existingRow, idxDataJson, sessHeaders) || '[]');
      } catch (e) { existingBaseRows = null; }
    }
  }

  if (cfg.enforceRequireTag) sessionRequireTag = true;

  const isAdmin = !!(auth && auth.role === 'admin');
  let unpackedRows = null;
  if (sessionBlind && !isAdmin) {
    unpackedRows = unpackSessionRows(dataJson);
    const sysMap = {};
    if (Array.isArray(existingBaseRows) && existingBaseRows.length) {
      existingBaseRows.forEach(er => {
        const k = masterCompositeKey(er['Material Code'], er['Batch'], er['Lokasi']);
        if (k && !sysMap.hasOwnProperty(k)) sysMap[k] = er;
      });
    } else {
      const mSh = getSS().getSheetByName(sheetName);
      if (mSh) {
        const projMaster = applyPeriodMutationsToMasterBackend(sheetName, sheetToObjects(mSh), rawDocCfg.periodId || '', cutOffAt);
        projMaster.forEach(mr => {
          const k = masterCompositeKey(mr['Material Code'], mr['Batch'], mr['Lokasi']);
          if (k && !sysMap.hasOwnProperty(k)) sysMap[k] = mr;
        });
      }
    }
    unpackedRows = unpackedRows.map(r => {
      const k = masterCompositeKey(r['Material Code'], r['Batch'], r['Lokasi']);
      const base = k && sysMap[k] ? sysMap[k] : null;
      const copy = {};
      Object.keys(r || {}).forEach(key => { copy[key] = r[key]; });
      if (base) {
        if (base.stokSistem !== undefined) copy.stokSistem = Number(base.stokSistem) || 0;
        if (base['Stok Inventory'] !== undefined) copy['Stok Inventory'] = Number(base['Stok Inventory']) || 0;
        if (base.stokMaster !== undefined) copy.stokMaster = Number(base.stokMaster) || 0;
        if (base.stokProyeksi !== undefined) copy.stokProyeksi = Number(base.stokProyeksi) || 0;
        if (base.mutNet !== undefined) copy.mutNet = Number(base.mutNet) || 0;
        if (base.mutSummary) copy.mutSummary = base.mutSummary;
      } else if (copy.stokSistem === undefined) {
        copy.stokSistem = 0;
      }
      return copy;
    });
    const repacked = packSessionRowsV2(unpackedRows);
    if (repacked.length > DATAJSON_MAX_CHARS) {
      return { ok: false, code: 'TOO_LARGE', error: 'Data sesi terlalu besar (' + repacked.length + ' karakter, batas ' + DATAJSON_MAX_CHARS + ').' };
    }
    dataJson = repacked;
  }

  const docConfigObj = {
    company: rawDocCfg.company || cfg.company || '',
    operator: operator,
    samplingType: samplingType,
    tolerancePercent: sessionTol,
    blindCount: sessionBlind,
    requireTag: sessionRequireTag,
    cutOffAt: cutOffAt
  };
  if (rawDocCfg.periodId) docConfigObj.periodId = String(rawDocCfg.periodId).slice(0, 60);
  if (rawDocCfg.samplingPercent !== undefined) docConfigObj.samplingPercent = Number(rawDocCfg.samplingPercent) || 0;
  if (rawDocCfg.totalMasterCount !== undefined) docConfigObj.totalMasterCount = Number(rawDocCfg.totalMasterCount) || 0;
  if (status === 'final') docConfigObj.finishedAt = now;
  let unpackedFinalRows = null;
  if (status === 'final') {
    unpackedFinalRows = unpackedRows || unpackSessionRows(dataJson);
    if (sessionRequireTag) {
      const seenTags = {};
      for (let ri = 0; ri < unpackedFinalRows.length; ri++) {
        const rr = unpackedFinalRows[ri];
        if (!rr) continue;
        const fis = hasStokValBackend(rr.stokFisik) ? Number(rr.stokFisik) : 0;
        const toks = parseTagTokensBackend(rr.tagNo);
        if (fis > 0 && !toks.length) {
          return { ok: false, code: 'TAG_REQUIRED', error: 'No Tag STO wajib diisi untuk ' + String(rr['Material Code'] || 'item') };
        }
        for (let ti = 0; ti < toks.length; ti++) {
          const low = normalizeTagKeyBackend(toks[ti]);
          if (seenTags[low]) {
            const prevTag = seenTags[low];
            const dupHint = prevTag && prevTag !== toks[ti] ? ' (sama dengan ' + prevTag + ')' : '';
            return { ok: false, code: 'TAG_DUPLICATE', error: 'No Tag ' + toks[ti] + dupHint + ' duplikat dalam sesi ini.' };
          }
          seenTags[low] = toks[ti];
        }
      }
    }
    docConfigObj.cachedStats = computeSessionStats(unpackedFinalRows, sessionTol);
    docConfigObj.cachedParticipants = extractSessionParticipants(unpackedFinalRows, operator).participants;
  }
  const docConfig = JSON.stringify(docConfigObj);

  const chunks = splitDataJson(dataJson);
  const fullHeaders = ensureSessionOverflowCols(sh, chunks.length);
  const rowValues = buildSessionRowArray(fullHeaders, {
    sessionId: sessionId,
    sheetName: sheetName,
    status: status,
    docConfig: docConfig,
    operator: operator,
    groupId: groupId,
    area: area,
    samplingType: samplingType,
    cloudSynced: cloudSynced,
    updatedAt: now
  }, chunks);

  if (rowIdx > 0) {
    sh.getRange(rowIdx, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    sh.appendRow(rowValues);
  }

  let readableSynced = true;
  if (status === 'final') {
    readableSynced = syncReadableSessionOutputs(sessionId, sheetName, 'final', docConfigObj, unpackedFinalRows, now, {
      samplingType: samplingType,
      operator: operator
    });
    appendAuditLog(auth, 'saveSession:final', sheetName, 'sessionId=' + sessionId + ', tol=' + sessionTol + '%');
  }

  return {
    ok: true,
    sessionId: sessionId,
    cloudSynced: cloudSynced === 'yes',
    savedAt: now,
    readableSynced: readableSynced,
    docConfig: docConfigObj
  };
}

function extractSessionParticipants(rows, fallbackOp) {
  const seen = {};
  const names = [];
  let maxRowTs = '';
  let minRowTs = '';
  const addName = (raw) => {
    const nm = String(raw || '').trim();
    if (!nm) return;
    const low = nm.toLowerCase();
    if (!seen[low]) { seen[low] = true; names.push(nm); }
  };
  const trackTs = (rawTs) => {
    const iso = toIsoSafe(rawTs);
    if (!iso) return;
    if (!maxRowTs || iso > maxRowTs) maxRowTs = iso;
    if (!minRowTs || iso < minRowTs) minRowTs = iso;
  };
  (Array.isArray(rows) ? rows : []).forEach(r => {
    if (!r) return;
    if (r.countedAt) trackTs(r.countedAt);
    if (Array.isArray(r.operators)) {
      r.operators.forEach(o => {
        if (o && o.op) addName(o.op);
        if (o && o.ts) trackTs(o.ts);
      });
    }
    if (r.countedBy) {
      String(r.countedBy).split(',').forEach(part => addName(part));
    }
    // Fallback untuk sesi lama v3.3 sebelum field countedBy/operators disimpan: ekstrak dari calcNote 'Sesi bersama: satria' / 'satria 10 + admin 20'
    if (r.calcNote && (!r.operators || !r.operators.length) && !r.countedBy) {
      const m = String(r.calcNote).match(/Sesi bersama:\s*([^(\n]+)/i);
      if (m && m[1]) {
        m[1].split('+').forEach(seg => {
          const tok = seg.trim().replace(/\s+\d+(?:\.\d+)?$/, '').trim();
          if (tok && tok.length <= 40) addName(tok);
        });
      }
    }
  });
  if (!names.length && fallbackOp) addName(fallbackOp);
  return { participants: names, lastCountAt: maxRowTs, firstCountAt: minRowTs };
}

function isSessionBlindBackend(docCfg, serverConfig) {
  const dc = (docCfg && typeof docCfg === 'object') ? docCfg : null;
  if (dc && dc.blindCount !== undefined && dc.blindCount !== null) return !!dc.blindCount;
  const cfg = serverConfig || getServerConfig();
  return !!(cfg && cfg.blindCount);
}

function maskBlindStats(stats) {
  const s = stats || {};
  const total = Number(s.total) || 0;
  const counted = s.counted !== undefined ? (Number(s.counted) || 0) : ((Number(s.match) || 0) + (Number(s.over) || 0) + (Number(s.short) || 0));
  const pending = s.pending !== undefined ? (Number(s.pending) || 0) : Math.max(0, total - counted);
  return {
    total: total,
    counted: counted,
    pending: pending,
    match: 0,
    over: 0,
    short: 0,
    minor: 0,
    major: 0,
    needRecount: 0,
    ira: null,
    blindMasked: true
  };
}

function stripBlindRowFields(row) {
  const out = {};
  const blocked = {
    stokSistem: true, 'Stok Inventory': true, stokMaster: true, stokProyeksi: true, stokAwal: true,
    selisih: true, selisihPersen: true, variancePercent: true, status: true, needRecount: true,
    mutNet: true, mutIn: true, mutOut: true, mutReject: true, mutMoveIn: true, mutMoveOut: true, mutSummary: true
  };
  Object.keys(row || {}).forEach(k => {
    if (!blocked[k]) out[k] = row[k];
  });
  return out;
}

function handleLoadSession(body, auth) {
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: false, error: 'Belum ada sesi tersimpan' };

  const sessionId = body.sessionId;
  const fullColCount = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, fullColCount).getValues()[0];
  const idxSessionId = findHeaderCol(headers, 'sessionId', 0);
  const idxSheetName = findHeaderCol(headers, 'sheetName', 1);
  const idxStatus = findHeaderCol(headers, 'status', 2);
  const idxDocConfig = findHeaderCol(headers, 'docConfig', 3);
  const idxDataJson = findHeaderCol(headers, 'dataJson', 4);
  const idxOperator = findHeaderCol(headers, 'operator', 5);
  const idxUpdatedAt = findHeaderCol(headers, 'updatedAt', 10);
  const idxCloudSynced = findHeaderCol(headers, 'cloudSynced', 9);
  const serverCfg = getServerConfig();
  const serverTol = serverCfg.tolerancePercent;
  const isAdmin = !!(auth && auth.role === 'admin');
  const myLow = String((auth && auth.username) || '').toLowerCase();

  const lastRow = sh.getLastRow();
  const ids = sh.getRange(2, idxSessionId + 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === sessionId) {
      const row = sh.getRange(i + 2, 1, 1, fullColCount).getValues()[0];
      const sheetName = String(row[idxSheetName] || '');
      const st = String(row[idxStatus] || 'final');
      const op = String(row[idxOperator] || '');
      if (st === 'draft' && !isAdmin && myLow && op && op.toLowerCase() !== myLow) {
        return { ok: false, code: 'FORBIDDEN', error: 'Draft milik operator lain hanya dapat dibuka oleh admin.' };
      }
      let docConfig = {};
      let rows = [];
      try { docConfig = JSON.parse(row[idxDocConfig] || '{}'); } catch (e) {}
      const sessionTol = resolveTolerance(docConfig.tolerancePercent, serverTol);
      if (st === 'shared') {
        try {
          let baseRows = null;
          if (docConfig && docConfig.hasBaseline) {
            const parsedBase = unpackSessionRows(readDataJson(row, idxDataJson, headers) || '[]');
            if (Array.isArray(parsedBase) && parsedBase.length) baseRows = parsedBase;
          }
          rows = shBuildAuthoritativeRows(sheetName, sessionId, sessionTol, baseRows, docConfig);
        } catch (e) { rows = []; }
      } else {
        rows = unpackSessionRows(readDataJson(row, idxDataJson, headers) || '[]');
      }
      const partInfo = extractSessionParticipants(rows, op);
      const presNames = st === 'shared'
        ? shPresence(sessionId, null).map(p => p.u).filter(Boolean)
        : [];
      const mergedParticipants = partInfo.participants.slice();
      const partLow = {};
      mergedParticipants.forEach(n => { partLow[n.toLowerCase()] = true; });
      presNames.forEach(n => {
        if (!partLow[String(n).toLowerCase()]) { partLow[String(n).toLowerCase()] = true; mergedParticipants.push(n); }
      });
      const resolvedUpdatedAt = partInfo.lastCountAt || toIsoSafe(row[idxUpdatedAt]) || toIsoSafe(docConfig.finishedAt) || toIsoSafe(docConfig.cutOffAt) || '';
      const rawStats = computeSessionStats(rows, sessionTol);
      const maskBlind = !isAdmin && (st === 'draft' || st === 'shared') && isSessionBlindBackend(docConfig, serverCfg);
      return {
        ok: true,
        sessionId: sessionId,
        sheetName: sheetName,
        status: st,
        operator: op,
        participants: mergedParticipants,
        docConfig: docConfig,
        rows: maskBlind ? rows.map(stripBlindRowFields) : rows,
        stats: maskBlind ? maskBlindStats(rawStats) : rawStats,
        cloudSynced: row[idxCloudSynced] === 'yes',
        updatedAt: resolvedUpdatedAt
      };
    }
  }
  return { ok: false, error: 'Sesi tidak ditemukan' };
}

// ---- DASHBOARD & TREND ----
// Toleransi standar cycle counting manufaktur. Bisa dioverride dari _Config atau docConfig sesi.
const DEFAULT_TOLERANCE_PERCENT = 2;

function resolveTolerance(val, fallback) {
  const fb = (fallback !== undefined && fallback !== null && fallback !== '' && isFinite(Number(fallback)) && Number(fallback) >= 0)
    ? Number(fallback)
    : DEFAULT_TOLERANCE_PERCENT;
  if (val === undefined || val === null || val === '') return fb;
  const n = Number(val);
  return (isFinite(n) && n >= 0 && n <= 100) ? n : fb;
}

// Klasifikasi 1 item sesuai standar STO/cycle count profesional manufaktur:
//  - Match          : fisik = sistem, tidak ada selisih
//  - Minor          : selisih% <= toleransi -> wajar, tidak wajib hitung ulang
//  - Major          : selisih% > toleransi -> WAJIB hitung ulang sebelum sesi ditutup
//  - Unrecorded     : sistem = 0 tapi fisik > 0 -> stok tidak tercatat, perlu investigasi
//  - CriticalShort  : sistem > 0 tapi fisik = 0 -> kehilangan stok total, prioritas tertinggi
function classifyVariance(fisik, sistem, tolerancePercent) {
  const tol = resolveTolerance(tolerancePercent, DEFAULT_TOLERANCE_PERCENT);
  const selisih = fisik - sistem;
  if (sistem === 0 && fisik > 0) {
    return { selisih: selisih, variancePercent: null, status: 'unrecorded', needRecount: true };
  }
  if (sistem > 0 && fisik === 0) {
    return { selisih: selisih, variancePercent: -100, status: 'criticalShort', needRecount: true };
  }
  if (selisih === 0) {
    return { selisih: 0, variancePercent: 0, status: 'match', needRecount: false };
  }
  const variancePercent = sistem !== 0 ? (Math.abs(selisih) / Math.abs(sistem)) * 100 : 0;
  const needRecount = variancePercent > tol;
  const status = needRecount ? 'major' : 'minor';
  return { selisih: selisih, variancePercent: variancePercent, status: status, needRecount: needRecount };
}

function masterRowBatchStrBackend(r) {
  if (!r || typeof r !== 'object') return '';
  const raw = r.batchAsal !== undefined ? r.batchAsal : (r['Batch'] !== undefined ? r['Batch'] : r.batch);
  return String(raw === undefined || raw === null ? '' : raw).trim();
}

function buildBatchlessCodeSetBackend(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const hasBaseline = {};
  const hasMasterBatch = {};
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || r.rakAdded || r.isNewItem) continue;
    const c = normKeyText(r['Material Code'] !== undefined ? r['Material Code'] : r.kode);
    if (!c) continue;
    hasBaseline[c] = true;
    if (masterRowBatchStrBackend(r) !== '') hasMasterBatch[c] = true;
  }
  const out = {};
  Object.keys(hasBaseline).forEach(c => {
    if (!hasMasterBatch[c]) out[c] = true;
  });
  return out;
}

function rowGroupKeyBackend(r, batchlessSet) {
  const c = normKeyText(r && (r['Material Code'] !== undefined ? r['Material Code'] : r.kode));
  if (c && batchlessSet && batchlessSet[c]) return c + '\u0001';
  const b = normKeyText(r && (r['Batch'] !== undefined ? r['Batch'] : r.batch));
  return c + '\u0001' + b;
}

function hasStokValBackend(v) {
  return v !== null && v !== undefined && v !== '';
}

// Diselaraskan dengan evalUnits() di frontend: grup yang disentuh Mode Jalan/Sesi Bersama (walk=true)
// atau SKU master tanpa batch (batchless=true) dinilai sebagai SATU unit; baris lain dinilai per baris.
function computeSessionStats(rows, tolerancePercent) {
  rows = Array.isArray(rows) ? rows : [];
  const tol = resolveTolerance(tolerancePercent, DEFAULT_TOLERANCE_PERCENT);
  const batchlessSet = buildBatchlessCodeSetBackend(rows);
  const gm = {};
  rows.forEach(r => {
    const c = normKeyText(r && (r['Material Code'] !== undefined ? r['Material Code'] : r.kode));
    const k = rowGroupKeyBackend(r, batchlessSet);
    if (!gm[k]) gm[k] = { key: k, rows: [], sistem: 0, fisik: 0, counted: false, walk: false, batchless: !!(c && batchlessSet[c]) };
    const g = gm[k];
    g.rows.push(r);
    g.sistem += Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
    if (hasStokValBackend(r.stokFisik)) {
      g.fisik += Number(r.stokFisik) || 0;
      g.counted = true;
    }
    if (r.walk) g.walk = true;
  });

  const units = [];
  const seen = {};
  rows.forEach(r => {
    const k = rowGroupKeyBackend(r, batchlessSet);
    const g = gm[k];
    if (g && (g.walk || g.batchless)) {
      if (seen[k]) return;
      seen[k] = true;
      units.push({ counted: g.counted, fisik: g.fisik, sistem: g.sistem });
    } else {
      const has = hasStokValBackend(r.stokFisik);
      units.push({
        counted: has,
        fisik: has ? (Number(r.stokFisik) || 0) : 0,
        sistem: Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0
      });
    }
  });

  const stats = {
    total: units.length, counted: 0, pending: 0, match: 0, over: 0, short: 0,
    minor: 0, major: 0, needRecount: 0,
    // IRA = Inventory Record Accuracy. IRA% = (item sesuai + item dalam toleransi) / item dihitung x 100
    ira: 100
  };
  let counted = 0;
  let accurate = 0;
  units.forEach(u => {
    if (!u.counted) {
      stats.pending++;
      return;
    }
    counted++;
    const c = classifyVariance(u.fisik, u.sistem, tol);
    if (u.fisik === u.sistem) stats.match++;
    else if (u.fisik > u.sistem) stats.over++;
    else stats.short++;

    if (c.status === 'match' || c.status === 'minor') accurate++;
    if (c.status === 'minor') stats.minor++;
    if (c.status === 'major' || c.status === 'criticalShort' || c.status === 'unrecorded') stats.major++;
    if (c.needRecount) stats.needRecount++;
  });
  stats.counted = counted;
  stats.ira = counted > 0 ? Math.round((accurate / counted) * 1000) / 10 : 100;
  return stats;
}

function findHeaderCol(headers, name, fallbackIdx) {
  const target = String(name || '').trim().toLowerCase();
  if (Array.isArray(headers)) {
    for (let i = 0; i < headers.length; i++) {
      if (String(headers[i] || '').trim().toLowerCase() === target) return i;
    }
  }
  return fallbackIdx !== undefined ? fallbackIdx : -1;
}

// v3.8: normalisasi tanggal dari sheet (Date / teks / ID locale / epoch / serial Sheets) ke ISO.
function toIsoSafe(v) {
  try {
    if (v === '' || v === null || v === undefined) return '';
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString();
    if (typeof v === 'number') {
      if (!isFinite(v)) return '';
      if (v > 20000 && v < 80000) {
        const dSerial = new Date(Math.round((v - 25569) * 86400000));
        return isNaN(dSerial.getTime()) ? '' : dSerial.toISOString();
      }
      if (v > 1e9 && v < 1e10) {
        const dSec = new Date(v * 1000);
        return isNaN(dSec.getTime()) ? '' : dSec.toISOString();
      }
      const dNum = new Date(v);
      return isNaN(dNum.getTime()) ? '' : dNum.toISOString();
    }
    const s = String(v).trim();
    if (!s || s === '-' || s === 'Tanggal tidak tersedia' || s === 'Invalid Date') return '';
    if (/^\d+(\.\d+)?$/.test(s)) return toIsoSafe(Number(s));

    // Format YYYY-MM-DD[ T]HH[:.]mm[:.]ss
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?)?$/);
    if (m) {
      const dIsoPart = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
      return isNaN(dIsoPart.getTime()) ? '' : dIsoPart.toISOString();
    }

    // Format DD/MM/YYYY atau DD-MM-YYYY (+ opsional jam HH.mm.ss / HH:mm:ss)
    m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[,\sT]+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?(?:\s*(AM|PM))?)?$/i);
    if (m) {
      let a = Number(m[1]), b = Number(m[2]);
      const y = Number(m[3]);
      let day = a, mon = b;
      if (b > 12 && a <= 12) { mon = a; day = b; }
      let hh = Number(m[4] || 0), mm = Number(m[5] || 0), ss = Number(m[6] || 0);
      const ampm = (m[7] || '').toUpperCase();
      if (ampm === 'PM' && hh < 12) hh += 12;
      if (ampm === 'AM' && hh === 12) hh = 0;
      const dId = new Date(y, mon - 1, day, hh, mm, ss);
      return isNaN(dId.getTime()) ? '' : dId.toISOString();
    }

    let d = new Date(s);
    if (isNaN(d.getTime())) {
      const normalizedTime = s.replace(/\b(\d{1,2})\.(\d{2})(?:\.(\d{2}))?\b/, function (_, h, mi, se) {
        return h + ':' + mi + (se !== undefined ? ':' + se : '');
      });
      if (normalizedTime !== s) d = new Date(normalizedTime);
    }
    return isNaN(d.getTime()) ? '' : d.toISOString();
  } catch (e) { return ''; }
}
function formatPaceDurationIdBackend(ms) {
  if (ms === null || ms === undefined || !isFinite(ms) || ms <= 0) return '–';
  const sec = Math.round(ms / 1000);
  if (sec < 1) return '<1 dtk';
  if (sec < 60) return sec + ' dtk';
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s > 0 ? (m + ' mnt ' + s + ' dtk') : (m + ' mnt');
  }
  const h = Math.floor(sec / 3600);
  const rm = Math.round((sec % 3600) / 60);
  return rm > 0 ? (h + ' jam ' + rm + ' mnt') : (h + ' jam');
}

function calcActiveDurationMsBackend(tsList, opts) {
  const o = opts || {};
  const maxGapMs = Number(o.maxGapMs) > 0 ? Number(o.maxGapMs) : (4 * 3600 * 1000);
  const nums = [];
  (Array.isArray(tsList) ? tsList : []).forEach(function (v) {
    const iso = toIsoSafe(v);
    if (!iso) return;
    const ms = Date.parse(iso);
    if (isFinite(ms) && ms > 0) nums.push(ms);
  });
  nums.sort(function (a, b) { return a - b; });

  const cutIso = o.cutOffAt ? toIsoSafe(o.cutOffAt) : '';
  const cutOffMs = cutIso ? Date.parse(cutIso) : NaN;
  const endIso = o.fallbackEndAt ? toIsoSafe(o.fallbackEndAt) : '';
  const fallbackEndMs = endIso ? Date.parse(endIso) : NaN;

  if (nums.length >= 1) {
    let activeMs = 0;
    let firstMs = nums[0];
    if (isFinite(cutOffMs) && cutOffMs < nums[0] && (nums[0] - cutOffMs) <= maxGapMs) {
      activeMs += (nums[0] - cutOffMs);
      firstMs = cutOffMs;
    }
    for (let i = 1; i < nums.length; i++) {
      const dt = nums[i] - nums[i - 1];
      if (dt > 0 && dt <= maxGapMs) activeMs += dt;
    }
    return { activeMs: activeMs, firstMs: firstMs, lastMs: nums[nums.length - 1], sampleCount: nums.length };
  }

  if (isFinite(cutOffMs) && isFinite(fallbackEndMs) && fallbackEndMs > cutOffMs && (fallbackEndMs - cutOffMs) <= 12 * 3600 * 1000) {
    return { activeMs: fallbackEndMs - cutOffMs, firstMs: cutOffMs, lastMs: fallbackEndMs, sampleCount: 0 };
  }
  return { activeMs: 0, firstMs: null, lastMs: null, sampleCount: 0 };
}

function extractSessionLiveBreakdown(rows, fallbackOp, cutOffAt, fallbackEndAt) {
  const partInfo = extractSessionParticipants(rows, fallbackOp);
  const opMap = {};
  const opOrder = [];
  const sessionRakMap = {};
  const sessionTsList = [];
  let countedRowsCount = 0;
  let totalTx = 0;

  const ensureOp = function (rawName) {
    const nm = String(rawName || fallbackOp || 'Petugas').trim() || 'Petugas';
    const low = nm.toLowerCase();
    if (!opMap[low]) {
      opMap[low] = {
        name: nm,
        rakMap: {},
        rowMap: {},
        txCount: 0,
        tsList: [],
        lastAt: ''
      };
      opOrder.push(low);
    }
    return opMap[low];
  };

  (Array.isArray(rows) ? rows : []).forEach(function (r, rIdx) {
    if (!r || !hasStokValBackend(r.stokFisik)) return;
    countedRowsCount++;
    const rawLok = String(r['Lokasi'] || '').trim();
    const rakNorm = normKeyText(rawLok);
    if (rakNorm) sessionRakMap[rakNorm] = true;

    const rowTs = toIsoSafe(r.countedAt);
    let entries = [];
    const activeOps = Array.isArray(r.operators)
      ? r.operators.filter(function (o) {
          return o && !o.del && (o.op || (o.qty !== null && o.qty !== undefined && !isNaN(Number(o.qty))));
        })
      : [];
    const validCr = (!activeOps.length && Array.isArray(r.countRecords))
      ? r.countRecords.filter(function (cr) {
          return cr && cr.qty !== undefined && cr.qty !== null && !isNaN(Number(cr.qty));
        })
      : [];

    if (activeOps.length) {
      entries = activeOps.map(function (o) {
        return { op: String(o.op || r.countedBy || fallbackOp || 'Petugas').trim(), ts: o.ts || rowTs || '' };
      });
    } else if (validCr.length) {
      entries = validCr.map(function (cr) {
        return { op: String(cr.op || r.countedBy || fallbackOp || 'Petugas').trim(), ts: cr.ts || rowTs || '', lok: cr.lokasi || '' };
      });
    } else if (r.countedBy) {
      String(r.countedBy).split(',').forEach(function (part) {
        const nm = String(part || '').trim();
        if (nm) entries.push({ op: nm, ts: rowTs || '' });
      });
    } else if (r.calcNote && /Sesi bersama:\s*([^(\n]+)/i.test(String(r.calcNote))) {
      const m = String(r.calcNote).match(/Sesi bersama:\s*([^(\n]+)/i);
      if (m && m[1]) {
        m[1].split('+').forEach(function (seg) {
          const tok = seg.trim().replace(/\s+\d+(?:\.\d+)?$/, '').trim();
          if (tok && tok.length <= 40) entries.push({ op: tok, ts: rowTs || '' });
        });
      }
    }
    if (!entries.length) {
      entries.push({ op: fallbackOp || 'Petugas', ts: rowTs || '' });
    }

    entries.forEach(function (ent) {
      const bucket = ensureOp(ent.op);
      bucket.txCount++;
      totalTx++;
      bucket.rowMap[rIdx] = true;
      const entRakNorm = ent.lok ? normKeyText(ent.lok) : rakNorm;
      if (entRakNorm) {
        bucket.rakMap[entRakNorm] = true;
        sessionRakMap[entRakNorm] = true;
      }
      const iso = toIsoSafe(ent.ts || rowTs);
      if (iso) {
        bucket.tsList.push(iso);
        sessionTsList.push(iso);
        if (!bucket.lastAt || iso > bucket.lastAt) bucket.lastAt = iso;
      }
    });
  });

  const isSingleOp = opOrder.length <= 1;
  const operatorStats = opOrder.map(function (low) {
    const b = opMap[low];
    const itemCount = Object.keys(b.rowMap).length;
    const rakCount = Object.keys(b.rakMap).length;
    const dur = calcActiveDurationMsBackend(
      b.tsList,
      isSingleOp ? { cutOffAt: cutOffAt || '', fallbackEndAt: fallbackEndAt || '' } : {}
    );
    const avgMsPerItem = (dur.activeMs > 0 && itemCount > 0) ? Math.round(dur.activeMs / itemCount) : null;
    return {
      name: b.name,
      rakCount: rakCount,
      txCount: b.txCount,
      itemCount: itemCount,
      activeMs: dur.activeMs,
      avgMsPerItem: avgMsPerItem,
      avgPerItemLabel: avgMsPerItem !== null ? formatPaceDurationIdBackend(avgMsPerItem) : '–',
      lastAt: b.lastAt || '',
      activeNow: false
    };
  });

  operatorStats.sort(function (a, b) {
    if (b.txCount !== a.txCount) return b.txCount - a.txCount;
    if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
    if (b.rakCount !== a.rakCount) return b.rakCount - a.rakCount;
    return String(a.name).localeCompare(String(b.name));
  });

  const totalRaks = Object.keys(sessionRakMap).length;
  const sDur = calcActiveDurationMsBackend(sessionTsList, {
    cutOffAt: cutOffAt || '',
    fallbackEndAt: fallbackEndAt || ''
  });
  const sessionAvgMs = (sDur.activeMs > 0 && countedRowsCount > 0) ? Math.round(sDur.activeMs / countedRowsCount) : null;
  const sessionAvgLocMs = (sDur.activeMs > 0 && totalRaks > 0) ? Math.round(sDur.activeMs / totalRaks) : null;
  const pace = {
    activeMs: sDur.activeMs,
    activeLabel: formatPaceDurationIdBackend(sDur.activeMs),
    avgMsPerItem: sessionAvgMs,
    avgPerItemLabel: sessionAvgMs !== null ? formatPaceDurationIdBackend(sessionAvgMs) : '–',
    avgMsPerLoc: sessionAvgLocMs,
    avgPerLocLabel: sessionAvgLocMs !== null ? formatPaceDurationIdBackend(sessionAvgLocMs) : '–',
    totalRaks: totalRaks,
    totalTx: totalTx,
    countedItems: countedRowsCount,
    hasMeasure: sDur.activeMs > 0
  };

  return {
    participants: partInfo.participants,
    lastCountAt: partInfo.lastCountAt,
    firstCountAt: partInfo.firstCountAt,
    operatorStats: operatorStats,
    pace: pace
  };
}

function getSharedSummaryCache(sessionId) {
  try {
    const raw = CacheService.getScriptCache().get('shsum_' + sessionId);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return null;
}
function setSharedSummaryCache(sessionId, statsObj, participants, lastCountAt, operatorStats, pace) {
  try {
    CacheService.getScriptCache().put('shsum_' + sessionId, JSON.stringify({
      stats: statsObj,
      participants: participants,
      lastCountAt: lastCountAt || '',
      operatorStats: Array.isArray(operatorStats) ? operatorStats : [],
      pace: pace || null
    }), 300);
  } catch (e) {}
}

function handleListGroupSessions(body, auth) {
  const groupId = body.groupId;
  if (!groupId) return { ok: false, error: 'groupId wajib diisi' };
  const safeGroupId = safeSheetName(groupId);
  if (isReservedSheetName(groupId) || isReservedSheetName(safeGroupId)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, sessions: [] };

  const fullColCount = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, fullColCount).getValues()[0];
  const gCol = findHeaderCol(headers, 'groupId', 6);
  const stCol = findHeaderCol(headers, 'status', 2);
  const dcCol = findHeaderCol(headers, 'docConfig', 3);
  const djCol = findHeaderCol(headers, 'dataJson', 4);
  const shCol = findHeaderCol(headers, 'sheetName', 1);
  const sidCol = findHeaderCol(headers, 'sessionId', 0);
  const opCol = findHeaderCol(headers, 'operator', 5);
  const arCol = findHeaderCol(headers, 'area', 7);
  const csCol = findHeaderCol(headers, 'cloudSynced', 9);
  const uCol = findHeaderCol(headers, 'updatedAt', SESSION_HEADERS.indexOf('updatedAt'));

  const baseCols = Math.min(SESSION_BASE_COLS, fullColCount);
  const baseRows = sh.getRange(2, 1, sh.getLastRow() - 1, baseCols).getValues();

  const serverCfg = getServerConfig();
  const serverTol = serverCfg.tolerancePercent;
  const isAdmin = !!(auth && auth.role === 'admin');
  const myLow = String((auth && auth.username) || '').toLowerCase();
  const activeOnly = !!body.activeOnly;
  const summaryOnly = !!body.summaryOnly;
  const sessions = [];
  for (let i = 0; i < baseRows.length; i++) {
    const row = baseRows[i];
    const rowGroup = String(row[gCol] || '');
    if (rowGroup !== groupId && safeSheetName(rowGroup) !== safeGroupId) continue;
    const st = String(row[stCol] || '');
    if (activeOnly && st !== 'draft' && st !== 'shared') continue;
    if (st === 'aborted') continue;
    const op = String(row[opCol] || '');
    if (!isAdmin && st === 'draft' && myLow && op && op.toLowerCase() !== myLow) continue;
    let docCfg = {};
    try { docCfg = JSON.parse(row[dcCol] || '{}'); } catch (e) {}
    const sessionTol = resolveTolerance(docCfg.tolerancePercent, serverTol);
    const sid = row[sidCol];
    let statsObj = null;
    let partInfo = null;
    if (summaryOnly && st === 'final' && docCfg && docCfg.cachedStats && Array.isArray(docCfg.cachedParticipants)) {
      statsObj = docCfg.cachedStats;
      partInfo = { participants: docCfg.cachedParticipants, lastCountAt: '', operatorStats: [], pace: null };
    } else if (st === 'shared') {
      const shSum = getSharedSummaryCache(sid);
      if (shSum && shSum.stats && Array.isArray(shSum.participants) && Array.isArray(shSum.operatorStats)) {
        statsObj = shSum.stats;
        partInfo = {
          participants: shSum.participants,
          lastCountAt: shSum.lastCountAt || '',
          operatorStats: shSum.operatorStats,
          pace: shSum.pace || null
        };
      }
    }
    if (!statsObj) {
      const fullRow = sh.getRange(i + 2, 1, 1, fullColCount).getValues()[0];
      let rows = [];
      if (st === 'shared') {
        try {
          let baseMasterRows = null;
          if (docCfg && docCfg.hasBaseline) {
            const parsedBase = unpackSessionRows(readDataJson(fullRow, djCol, headers) || '[]');
            if (Array.isArray(parsedBase) && parsedBase.length) baseMasterRows = parsedBase;
          }
          rows = shBuildAuthoritativeRows(row[shCol], sid, sessionTol, baseMasterRows, docCfg);
        } catch (e) { rows = []; }
      } else {
        rows = unpackSessionRows(readDataJson(fullRow, djCol, headers) || '[]');
      }
      if (st === 'draft' || st === 'shared') {
        partInfo = extractSessionLiveBreakdown(rows, op, docCfg.cutOffAt || '', docCfg.finishedAt || toIsoSafe(row[uCol]) || '');
      } else {
        partInfo = extractSessionParticipants(rows, op);
      }
      statsObj = computeSessionStats(rows, sessionTol);
      if (st === 'shared') setSharedSummaryCache(sid, statsObj, partInfo.participants, partInfo.lastCountAt, partInfo.operatorStats, partInfo.pace);
    }
    const resolvedUpdatedAt = (st === 'shared' ? partInfo.lastCountAt : '') || toIsoSafe(row[uCol]) || toIsoSafe(docCfg.finishedAt) || toIsoSafe(docCfg.cutOffAt) || '';
    const maskBlind = !isAdmin && (st === 'draft' || st === 'shared') && isSessionBlindBackend(docCfg, serverCfg);
    const outSess = {
      sessionId: sid,
      sheetName: row[shCol],
      status: st,
      operator: op,
      participants: partInfo.participants,
      area: row[arCol],
      updatedAt: resolvedUpdatedAt,
      cloudSynced: row[csCol] === 'yes',
      docConfig: docCfg,
      stats: maskBlind ? maskBlindStats(statsObj) : statsObj
    };
    if (st === 'draft' || st === 'shared') {
      if (st === 'shared') {
        const presG = shPresence(sid, null);
        const presInfoG = overlayLivePresenceToOpStats(partInfo.operatorStats, partInfo.participants, presG);
        outSess.participants = presInfoG.participants;
        outSess.activeNow = presInfoG.activeCount;
        outSess.operatorStats = presInfoG.operatorStats;
      } else {
        outSess.operatorStats = Array.isArray(partInfo.operatorStats) ? partInfo.operatorStats : [];
      }
      if (partInfo.pace) outSess.pace = partInfo.pace;
    }
    sessions.push(outSess);
  }

  sessions.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { ok: true, sessions: sessions };
}

function overlayLivePresenceToOpStats(baseOpStats, baseParticipants, presList) {
  const pres = Array.isArray(presList) ? presList : [];
  const activeOps = pres.filter(function (p) { return p && p.ago < 90 && p.u; }).map(function (p) { return p.u; });
  const activeSet = {};
  activeOps.forEach(function (u) {
    const low = String(u || '').trim().toLowerCase();
    if (low) activeSet[low] = true;
  });

  const allParticipants = Array.isArray(baseParticipants) ? baseParticipants.slice() : [];
  const seenLow = {};
  allParticipants.forEach(function (n) { seenLow[String(n).toLowerCase()] = true; });
  pres.forEach(function (p) {
    if (p && p.u && !seenLow[String(p.u).toLowerCase()]) {
      seenLow[String(p.u).toLowerCase()] = true;
      allParticipants.push(p.u);
    }
  });

  const opStatsOut = (Array.isArray(baseOpStats) ? baseOpStats : []).map(function (item) {
    const copy = {};
    Object.keys(item).forEach(function (k) { copy[k] = item[k]; });
    copy.activeNow = !!activeSet[String(item.name || '').trim().toLowerCase()];
    return copy;
  });
  const opStatSeen = {};
  opStatsOut.forEach(function (item) {
    opStatSeen[String(item.name || '').trim().toLowerCase()] = true;
  });
  activeOps.forEach(function (u) {
    const nm = String(u || '').trim();
    const low = nm.toLowerCase();
    if (nm && !opStatSeen[low]) {
      opStatSeen[low] = true;
      opStatsOut.push({
        name: nm,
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

  return {
    activeCount: activeOps.length,
    participants: allParticipants,
    operatorStats: opStatsOut
  };
}

function handleListActiveSessions(body, auth) {
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, sessions: [] };

  const fullColCount = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, fullColCount).getValues()[0];
  const sidCol = findHeaderCol(headers, 'sessionId', 0);
  const shCol = findHeaderCol(headers, 'sheetName', 1);
  const stCol = findHeaderCol(headers, 'status', 2);
  const dcCol = findHeaderCol(headers, 'docConfig', 3);
  const djCol = findHeaderCol(headers, 'dataJson', 4);
  const opCol = findHeaderCol(headers, 'operator', 5);
  const arCol = findHeaderCol(headers, 'area', 7);
  const csCol = findHeaderCol(headers, 'cloudSynced', 9);
  const uCol = findHeaderCol(headers, 'updatedAt', SESSION_HEADERS.indexOf('updatedAt'));

  const baseCols = Math.min(SESSION_BASE_COLS, fullColCount);
  const baseRows = sh.getRange(2, 1, sh.getLastRow() - 1, baseCols).getValues();

  const filterSheet = body.sheetName ? safeSheetName(body.sheetName) : '';
  const isAdmin = !!(auth && auth.role === 'admin');
  const myLow = String((auth && auth.username) || '').toLowerCase();
  const serverCfg = getServerConfig();
  const serverTol = serverCfg.tolerancePercent;
  const sessions = [];

  for (let i = 0; i < baseRows.length; i++) {
    const row = baseRows[i];
    const st = String(row[stCol] || '');
    if (st !== 'draft' && st !== 'shared') continue;
    const sheetName = String(row[shCol] || '');
    if (filterSheet && safeSheetName(sheetName) !== filterSheet) continue;
    const op = String(row[opCol] || '');
    if (!isAdmin && st === 'draft' && myLow && op.toLowerCase() !== myLow) continue;

    let docCfg = {};
    try { docCfg = JSON.parse(row[dcCol] || '{}'); } catch (e) {}
    const sessionTol = resolveTolerance(docCfg.tolerancePercent, serverTol);
    const sid = row[sidCol];
    let partInfo = null;
    let rawStats = null;
    if (st === 'shared') {
      const shSum = getSharedSummaryCache(sid);
      if (shSum && shSum.stats && Array.isArray(shSum.participants) && Array.isArray(shSum.operatorStats)) {
        rawStats = shSum.stats;
        partInfo = {
          participants: shSum.participants,
          lastCountAt: shSum.lastCountAt || '',
          operatorStats: shSum.operatorStats,
          pace: shSum.pace || null
        };
      }
    }
    if (!rawStats) {
      const fullRow = sh.getRange(i + 2, 1, 1, fullColCount).getValues()[0];
      let rows = [];
      if (st === 'shared') {
        try {
          let baseMasterRows = null;
          if (docCfg && docCfg.hasBaseline) {
            const parsedBase = unpackSessionRows(readDataJson(fullRow, djCol, headers) || '[]');
            if (Array.isArray(parsedBase) && parsedBase.length) baseMasterRows = parsedBase;
          }
          rows = shBuildAuthoritativeRows(sheetName, sid, sessionTol, baseMasterRows, docCfg);
        } catch (e) { rows = []; }
      } else {
        rows = unpackSessionRows(readDataJson(fullRow, djCol, headers) || '[]');
      }
      partInfo = extractSessionLiveBreakdown(rows, op, docCfg.cutOffAt || '', toIsoSafe(row[uCol]) || '');
      rawStats = computeSessionStats(rows, sessionTol);
      if (st === 'shared') setSharedSummaryCache(sid, rawStats, partInfo.participants, partInfo.lastCountAt, partInfo.operatorStats, partInfo.pace);
    }
    const pres = st === 'shared' ? shPresence(sid, null) : [];
    const presInfo = overlayLivePresenceToOpStats(partInfo.operatorStats, partInfo.participants, pres);
    const resolvedUpdatedAt = partInfo.lastCountAt || toIsoSafe(row[uCol]) || toIsoSafe(docCfg.cutOffAt) || '';
    const maskBlind = !isAdmin && (st === 'draft' || st === 'shared') && isSessionBlindBackend(docCfg, serverCfg);

    sessions.push({
      sessionId: sid,
      sheetName: sheetName,
      status: st,
      operator: op,
      participants: presInfo.participants,
      activeNow: presInfo.activeCount,
      operatorStats: presInfo.operatorStats,
      pace: partInfo.pace || null,
      area: row[arCol],
      updatedAt: resolvedUpdatedAt,
      cloudSynced: row[csCol] === 'yes',
      docConfig: docCfg,
      stats: maskBlind ? maskBlindStats(rawStats) : rawStats
    });
  }

  sessions.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { ok: true, sessions: sessions };
}

function handleGetTrend(body, auth) {
  const groupId = body.groupId;
  if (!groupId) return { ok: false, error: 'groupId wajib diisi' };
  const safeGroupId = safeSheetName(groupId);
  if (isReservedSheetName(groupId) || isReservedSheetName(safeGroupId)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, trend: [] };

  const fullColCount = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, fullColCount).getValues()[0];
  const sidCol = findHeaderCol(headers, 'sessionId', 0);
  const shCol = findHeaderCol(headers, 'sheetName', 1);
  const gCol = findHeaderCol(headers, 'groupId', 6);
  const stCol = findHeaderCol(headers, 'status', 2);
  const dcCol = findHeaderCol(headers, 'docConfig', 3);
  const djCol = findHeaderCol(headers, 'dataJson', 4);
  const opCol = findHeaderCol(headers, 'operator', 5);
  const uCol = findHeaderCol(headers, 'updatedAt', SESSION_HEADERS.indexOf('updatedAt'));
  const baseCols = Math.min(SESSION_BASE_COLS, fullColCount);
  const baseRows = sh.getRange(2, 1, sh.getLastRow() - 1, baseCols).getValues();
  const serverCfg = getServerConfig();
  const serverTol = serverCfg.tolerancePercent;
  const isAdmin = !!(auth && auth.role === 'admin');
  const myLow = String((auth && auth.username) || '').toLowerCase();

  const byDate = {};
  for (let i = 0; i < baseRows.length; i++) {
    const row = baseRows[i];
    const rowGroup = String(row[gCol] || '');
    if (rowGroup !== groupId && safeSheetName(rowGroup) !== safeGroupId) continue;
    const st = String(row[stCol] || '');
    if (st === 'aborted') continue;
    const op = String(row[opCol] || '');
    if (!isAdmin && st === 'draft' && myLow && op && op.toLowerCase() !== myLow) continue;
    let docCfg = {};
    try { docCfg = JSON.parse(row[dcCol] || '{}'); } catch (e) {}
    if (!isAdmin && (st === 'draft' || st === 'shared') && isSessionBlindBackend(docCfg, serverCfg)) continue;
    const sessionTol = resolveTolerance(docCfg.tolerancePercent, serverTol);
    let stats = (st === 'final' && docCfg && docCfg.cachedStats) ? docCfg.cachedStats : null;
    if (!stats && st === 'shared') {
      const shSum = getSharedSummaryCache(row[sidCol]);
      if (shSum && shSum.stats) stats = shSum.stats;
    }
    if (!stats) {
      const fullRow = sh.getRange(i + 2, 1, 1, fullColCount).getValues()[0];
      let rows = [];
      if (st === 'shared') {
        try {
          let baseMasterRows = null;
          if (docCfg && docCfg.hasBaseline) {
            const parsedBase = unpackSessionRows(readDataJson(fullRow, djCol, headers) || '[]');
            if (Array.isArray(parsedBase) && parsedBase.length) baseMasterRows = parsedBase;
          }
          rows = shBuildAuthoritativeRows(row[shCol], row[sidCol], sessionTol, baseMasterRows, docCfg);
        } catch (e) { rows = []; }
      } else {
        rows = unpackSessionRows(readDataJson(fullRow, djCol, headers) || '[]');
      }
      stats = computeSessionStats(rows, sessionTol);
    }
    const resolvedIso = toIsoSafe(row[uCol]) || toIsoSafe(docCfg.finishedAt) || toIsoSafe(docCfg.cutOffAt);
    const date = resolvedIso ? resolvedIso.slice(0, 10) : 'tanpa-tanggal';
    if (!byDate[date]) byDate[date] = { date: date, match: 0, over: 0, short: 0 };
    byDate[date].match += stats.match;
    byDate[date].over += stats.over;
    byDate[date].short += stats.short;
  }

  const trend = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  return { ok: true, trend: trend };
}

// ---- TABEL HASIL STO SIAP BACA (_Ringkasan_STO & _Hasil_STO) & PENATAAN TAB ----
function mapStatusLabelId(status) {
  switch (status) {
    case 'match': return 'Sesuai';
    case 'minor': return 'Selisih Minor';
    case 'major': return 'Selisih Mayor (Hitung Ulang)';
    case 'unrecorded': return 'Tidak Tercatat';
    case 'criticalShort': return 'Stok Hilang (Kritis)';
    default: return 'Belum Dihitung';
  }
}

function statusSortRank(label) {
  switch (label) {
    case 'Stok Hilang (Kritis)': return 1;
    case 'Selisih Mayor (Hitung Ulang)': return 2;
    case 'Tidak Tercatat': return 3;
    case 'Selisih Minor': return 4;
    case 'Sesuai': return 5;
    default: return 6;
  }
}

function applyStatusColors(sh, statusCol1Based, startRow, labels) {
  if (!sh || !labels || !labels.length) return;
  try {
    const bgs = [];
    const fgs = [];
    const weights = [];
    for (let i = 0; i < labels.length; i++) {
      const lb = labels[i];
      if (lb === 'Sesuai') {
        bgs.push(['#DCFCE7']); fgs.push(['#166534']); weights.push(['bold']);
      } else if (lb === 'Selisih Minor') {
        bgs.push(['#DBEAFE']); fgs.push(['#1E40AF']); weights.push(['bold']);
      } else if (lb === 'Tidak Tercatat') {
        bgs.push(['#FEF3C7']); fgs.push(['#92400E']); weights.push(['bold']);
      } else if (lb === 'Selisih Mayor (Hitung Ulang)' || lb === 'Stok Hilang (Kritis)') {
        bgs.push(['#FEE2E2']); fgs.push(['#991B1B']); weights.push(['bold']);
      } else {
        bgs.push(['#F1F5F9']); fgs.push(['#64748B']); weights.push(['normal']);
      }
    }
    const rng = sh.getRange(startRow, statusCol1Based, labels.length, 1);
    rng.setBackgrounds(bgs).setFontColors(fgs).setFontWeights(weights);
  } catch (e) {}
}

function ensureSheetFilter(sh) {
  if (!sh || sh.getLastRow() < 1 || sh.getLastColumn() < 1) return;
  try {
    const f = sh.getFilter();
    if (f) f.remove();
    sh.getRange(1, 1, Math.max(1, sh.getLastRow()), sh.getLastColumn()).createFilter();
  } catch (e) {}
}

function organizeSpreadsheetLayout(ss) {
  ss = ss || getSS();
  try {
    const reportOrder = [SUMMARY_SHEET, RESULTS_SHEET, MUTATIONS_SHEET];
    const sysOrder = [SESSIONS_SHEET, COUNTS_SHEET, PERIODS_SHEET, ARCHIVE_SHEET, CONFIG_SHEET, USERS_SHEET, AUDIT_SHEET, TOKENS_SHEET];
    const all = ss.getSheets();
    const masters = all
      .map(s => s.getName())
      .filter(n => !isReservedSheetName(n))
      .sort((a, b) => a.localeCompare(b));

    let pos = 1;
    reportOrder.forEach(n => {
      const s = ss.getSheetByName(n);
      if (!s) return;
      s.setTabColor(n === SUMMARY_SHEET ? '#059669' : '#10B981');
      ss.setActiveSheet(s);
      ss.moveActiveSheet(pos++);
    });
    masters.forEach(n => {
      const s = ss.getSheetByName(n);
      if (!s) return;
      s.setTabColor(/^Sheet\d+$/i.test(n) ? '#D97706' : '#2563EB');
      ss.setActiveSheet(s);
      ss.moveActiveSheet(pos++);
    });
    sysOrder.forEach(n => {
      const s = ss.getSheetByName(n);
      if (!s) return;
      s.setTabColor('#64748B');
      ss.setActiveSheet(s);
      ss.moveActiveSheet(pos++);
    });
  } catch (e) {}
}

function mapSamplingTypeId(type) {
  switch (String(type || '').trim().toLowerCase()) {
    case 'shared': return 'Sesi Bersama';
    case 'walk': return 'Mode Jalan';
    case 'full':
    case 'all': return 'Semua Item (Full)';
    case 'random': return 'Sampling Acak';
    case 'lokasi': return 'Per Lokasi';
    case 'kategori': return 'Per Kategori';
    case 'manual': return 'Manual';
    default: return type ? String(type) : 'Manual';
  }
}

function syncReadableSessionOutputs(sessionId, sheetName, status, docConfigObj, rows, savedAtIso, sessionMeta) {
  if (status !== 'final') return;
  try {
    const docCfg = (docConfigObj && typeof docConfigObj === 'object') ? docConfigObj : {};
    const sMeta = (sessionMeta && typeof sessionMeta === 'object') ? sessionMeta : {};
    const list = Array.isArray(rows) ? rows : [];
    const srvCfg = getServerConfig();
    const tol = resolveTolerance(docCfg.tolerancePercent, srvCfg.tolerancePercent);
    const stats = computeSessionStats(list, tol);
    const partInfo = extractSessionParticipants(list, docCfg.operator || sMeta.operator || '');
    const finishedDisplay = formatTsLocal(docCfg.finishedAt || savedAtIso || new Date().toISOString());
    const cutOffDisplay = formatTsLocal(docCfg.cutOffAt || partInfo.firstCountAt || savedAtIso || '');
    const rawSamplingType = docCfg.samplingType || sMeta.samplingType || 'manual';
    const tipeLabel = mapSamplingTypeId(rawSamplingType);
    const picText = partInfo.participants.join(', ') || String(docCfg.operator || sMeta.operator || '');

    // 1) Upsert 1 baris ringkasan di _Ringkasan_STO
    const sumSh = getOrCreateSheet(SUMMARY_SHEET, SUMMARY_HEADERS);
    if (sumSh.getLastRow() < 1 || String(sumSh.getRange(1, 1).getValue() || '') !== SUMMARY_HEADERS[0]) {
      styleHeaderRow(sumSh, SUMMARY_HEADERS);
    }
    const sumRow = [
      finishedDisplay,
      String(sessionId || ''),
      sanitizeCell(String(sheetName || '')),
      sanitizeCell(String(docCfg.company || srvCfg.company || '')),
      tipeLabel,
      sanitizeCell(picText),
      tol,
      docCfg.blindCount ? 'Ya' : 'Tidak',
      stats.total,
      Math.max(0, stats.total - stats.pending),
      stats.match,
      stats.over,
      stats.short,
      stats.needRecount,
      stats.ira,
      cutOffDisplay,
      'Selesai (Final)'
    ];
    let sumRowNum = -1;
    const sumLast = sumSh.getLastRow();
    if (sumLast > 1) {
      const sumHeaders = sumSh.getRange(1, 1, 1, Math.max(SUMMARY_HEADERS.length, sumSh.getLastColumn())).getValues()[0];
      const sumSidCol = findHeaderCol(sumHeaders, 'ID Sesi', 1) + 1;
      const sumIds = sumSh.getRange(2, sumSidCol, sumLast - 1, 1).getValues();
      for (let i = 0; i < sumIds.length; i++) {
        if (String(sumIds[i][0] || '') === String(sessionId || '')) {
          sumRowNum = i + 2;
          break;
        }
      }
    }
    if (sumRowNum < 2) sumRowNum = Math.max(2, sumLast + 1);
    sumSh.getRange(sumRowNum, 1).setNumberFormat('@');
    sumSh.getRange(sumRowNum, 2, 1, 5).setNumberFormat('@');
    sumSh.getRange(sumRowNum, 7).setNumberFormat('0.##');
    sumSh.getRange(sumRowNum, 9, 1, 6).setNumberFormat('#,##0');
    sumSh.getRange(sumRowNum, 15).setNumberFormat('0.0');
    sumSh.getRange(sumRowNum, 16, 1, 2).setNumberFormat('@');
    sumSh.getRange(sumRowNum, 1, 1, SUMMARY_HEADERS.length).setValues([sumRow]);
    sumSh.getRange(sumRowNum, 17).setBackground('#DCFCE7').setFontColor('#166534').setFontWeight('bold');

    // 2) Tulis detail item di _Hasil_STO (idempotent: konsolidasi 1 baris per unit penilaian agar 100% sinkron dengan _Ringkasan_STO)
    const resSh = getOrCreateSheet(RESULTS_SHEET, RESULTS_HEADERS);
    if (resSh.getLastRow() < 1 || String(resSh.getRange(1, 1).getValue() || '') !== RESULTS_HEADERS[0]) {
      styleHeaderRow(resSh, RESULTS_HEADERS);
    }
    const resHeaders = resSh.getRange(1, 1, 1, Math.max(RESULTS_HEADERS.length, resSh.getLastColumn())).getValues()[0];
    const resSidCol = findHeaderCol(resHeaders, 'ID Sesi', 1) + 1;
    deleteMatchingRowsSafe(resSh, resSidCol, sessionId);

    if (list.length) {
      // Kumpulkan grup walk / batchless selaras dengan evalUnits() frontend & computeSessionStats() backend
      const batchlessSet = buildBatchlessCodeSetBackend(list);
      const gm = {};
      list.forEach(r => {
        const c = normKeyText(r && (r['Material Code'] !== undefined ? r['Material Code'] : r.kode));
        const gk = rowGroupKeyBackend(r, batchlessSet);
        if (!gm[gk]) gm[gk] = { rows: [], sistem: 0, fisik: 0, counted: false, walk: false, batchless: !!(c && batchlessSet[c]) };
        const g = gm[gk];
        g.rows.push(r);
        g.sistem += Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
        if (hasStokValBackend(r.stokFisik)) {
          g.fisik += Number(r.stokFisik) || 0;
          g.counted = true;
        }
        if (r.walk) g.walk = true;
      });

      const detailItems = [];
      const seenWalk = {};
      const pushUniqueStr = (arr, seenObj, raw) => {
        const s = String(raw || '').trim();
        if (!s) return;
        const low = s.toLowerCase();
        if (!seenObj[low]) { seenObj[low] = true; arr.push(s); }
      };

      list.forEach(r => {
        const gk = rowGroupKeyBackend(r, batchlessSet);
        const g = gm[gk];
        if (g && (g.walk || g.batchless)) {
          if (seenWalk[gk]) return;
          seenWalk[gk] = true;

          const masterOrPrimary = g.rows.find(x => !x.rakAdded && !x.isNewItem) || g.rows[0];
          const countedRows = g.rows.filter(x => hasStokValBackend(x.stokFisik));
          const locs = [], seenLoc = {};
          const batches = [], seenBatch = {};
          const locDetails = [];
          countedRows.forEach(x => {
            const lk = String(x['Lokasi'] || x.lokasi || '').trim() || '-';
            const bt = String(x['Batch'] || x.batch || '').trim();
            pushUniqueStr(locs, seenLoc, lk);
            if (bt) pushUniqueStr(batches, seenBatch, bt);
            locDetails.push((bt ? `${lk} [${bt}]` : lk) + ': ' + (Number(x.stokFisik) || 0));
          });
          if (!locs.length) {
            g.rows.forEach(x => pushUniqueStr(locs, seenLoc, x['Lokasi'] || x.lokasi));
          }
          if (!batches.length) {
            g.rows.forEach(x => pushUniqueStr(batches, seenBatch, x['Batch'] || x.batch));
          }

          const ops = [], seenOp = {};
          const tags = [], seenTag = {};
          const reasons = [], seenRsn = {};
          const notes = [], seenNote = {};
          let maxCountedAt = '';
          let recountedFlag = false;
          let recountedByName = '';

          g.rows.forEach(x => {
            if (hasStokValBackend(x.stokFisik)) {
              if (x.countedBy) String(x.countedBy).split(',').forEach(p => pushUniqueStr(ops, seenOp, p));
              if (Array.isArray(x.operators)) x.operators.forEach(o => {
                if (o && o.op) pushUniqueStr(ops, seenOp, o.op);
                if (o && o.ts) { const i = toIsoSafe(o.ts); if (i && (!maxCountedAt || i > maxCountedAt)) maxCountedAt = i; }
              });
              if (x.countedAt) { const i = toIsoSafe(x.countedAt); if (i && (!maxCountedAt || i > maxCountedAt)) maxCountedAt = i; }
              if (!ops.length && x.calcNote) {
                const mm = String(x.calcNote).match(/Sesi bersama:\s*([^(\n]+)/i);
                if (mm && mm[1]) mm[1].split('+').forEach(seg => pushUniqueStr(ops, seenOp, seg.trim().replace(/\s+\d+(?:\.\d+)?$/, '')));
              }
            }
            if (x.tagNo) parseTagTokensBackend(x.tagNo).forEach(t => {
              const low = normalizeTagKeyBackend(t);
              if (low && !seenTag[low]) { seenTag[low] = true; tags.push(t); }
            });
            if (x.reasonCode) pushUniqueStr(reasons, seenRsn, x.reasonCode);
            if (x.recounted) { recountedFlag = true; if (x.recountedBy) recountedByName = String(x.recountedBy).trim(); }
            if (x.calcNote && hasStokValBackend(x.stokFisik)) pushUniqueStr(notes, seenNote, x.calcNote);
          });
          if (recountedFlag) pushUniqueStr(reasons, seenRsn, recountedByName ? ('Hitung ulang oleh ' + recountedByName) : 'Sudah hitung ulang');
          if (locDetails.length > 1 || g.batchless) {
            if (locDetails.length) notes.unshift((g.batchless ? 'Rincian batch & lokasi: ' : 'Rincian lokasi: ') + locDetails.join(' | '));
          }

          let selisihVal = '', varPctVal = '', st = 'pending', needRecount = false;
          if (g.counted) {
            const c = classifyVariance(g.fisik, g.sistem, tol);
            selisihVal = c.selisih;
            varPctVal = (c.variancePercent !== null && c.variancePercent !== undefined && isFinite(Number(c.variancePercent)))
              ? (Math.round(Number(c.variancePercent) * 10) / 10) : '';
            st = c.status;
            needRecount = !!c.needRecount;
          }
          const stLabel = mapStatusLabelId(st);
          const batchCell = g.batchless
            ? (batches.length ? batches.join(', ') : '')
            : String(masterOrPrimary['Batch'] || masterOrPrimary.batch || '').trim();
          detailItems.push({
            rank: statusSortRank(stLabel),
            codeKey: String(masterOrPrimary['Material Code'] || masterOrPrimary.kode || ''),
            statusLabel: stLabel,
            row: [
              finishedDisplay,
              String(sessionId || ''),
              sanitizeCell(String(sheetName || '')),
              tipeLabel,
              sanitizeCell(picText),
              sanitizeCell(String(masterOrPrimary['Material Code'] || masterOrPrimary.kode || '').trim()),
              sanitizeCell(String(masterOrPrimary['Material Name'] || masterOrPrimary.nama || '')),
              sanitizeCell(String(masterOrPrimary['Spesifikasi'] || masterOrPrimary.spesifikasi || '')),
              sanitizeCell(String(masterOrPrimary['Supplier'] || masterOrPrimary.supplier || '')),
              sanitizeCell(batchCell),
              sanitizeCell(locs.join(', ')),
              sanitizeCell(String(masterOrPrimary['Unit'] || masterOrPrimary.unit || '').trim()),
              g.sistem,
              g.counted ? g.fisik : '',
              selisihVal,
              varPctVal,
              stLabel,
              needRecount ? 'Ya' : 'Tidak',
              sanitizeCell(reasons.join(' | ')),
              sanitizeCell(tags.join(', ')),
              g.counted ? sanitizeCell(ops.join(', ') || String(docCfg.operator || sMeta.operator || '').trim()) : '',
              g.counted ? formatTsLocal(maxCountedAt || '') : '',
              sanitizeCell(notes.join(' ; '))
            ]
          });
        } else {
          const sistem = Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
          const hasVal = hasStokValBackend(r.stokFisik);
          const fis = hasVal ? (Number(r.stokFisik) || 0) : 0;
          let selisihVal = '', varPctVal = '', st = 'pending', needRecount = false;
          if (hasVal) {
            const c = classifyVariance(fis, sistem, tol);
            selisihVal = c.selisih;
            varPctVal = (c.variancePercent !== null && c.variancePercent !== undefined && isFinite(Number(c.variancePercent)))
              ? (Math.round(Number(c.variancePercent) * 10) / 10) : '';
            st = c.status;
            needRecount = !!c.needRecount;
          }
          const reasonParts = [];
          if (r.reasonCode) reasonParts.push(String(r.reasonCode).trim());
          if (r.recounted) reasonParts.push(r.recountedBy ? ('Hitung ulang oleh ' + String(r.recountedBy).trim()) : 'Sudah hitung ulang');
          const stLabel = mapStatusLabelId(st);
          detailItems.push({
            rank: statusSortRank(stLabel),
            codeKey: String(r['Material Code'] || r.kode || ''),
            statusLabel: stLabel,
            row: [
              finishedDisplay,
              String(sessionId || ''),
              sanitizeCell(String(sheetName || '')),
              tipeLabel,
              sanitizeCell(picText),
              sanitizeCell(String(r['Material Code'] || r.kode || '').trim()),
              sanitizeCell(String(r['Material Name'] || r.nama || '')),
              sanitizeCell(String(r['Spesifikasi'] || r.spesifikasi || '')),
              sanitizeCell(String(r['Supplier'] || r.supplier || '')),
              sanitizeCell(String(r['Batch'] || r.batch || '').trim()),
              sanitizeCell(String(r['Lokasi'] || r.lokasi || '').trim()),
              sanitizeCell(String(r['Unit'] || r.unit || '').trim()),
              sistem,
              hasVal ? fis : '',
              selisihVal,
              varPctVal,
              stLabel,
              needRecount ? 'Ya' : 'Tidak',
              sanitizeCell(reasonParts.join(' | ')),
              sanitizeCell(String(r.tagNo || '').trim()),
              hasVal ? sanitizeCell(String(r.countedBy || docCfg.operator || sMeta.operator || '').trim()) : '',
              hasVal ? formatTsLocal(r.countedAt || '') : '',
              sanitizeCell(String(r.calcNote || '').trim())
            ]
          });
        }
      });

      // Urutkan agar selisih kritis & mayor langsung muncul paling atas di setiap sesi
      detailItems.sort((a, b) => (a.rank - b.rank) || a.codeKey.localeCompare(b.codeKey));
      const detailRows = detailItems.map(x => x.row);
      const statusLabels = detailItems.map(x => x.statusLabel);

      const startRow = Math.max(2, resSh.getLastRow() + 1);
      resSh.getRange(startRow, 1, detailRows.length, 12).setNumberFormat('@');
      resSh.getRange(startRow, 13, detailRows.length, 3).setNumberFormat('#,##0.##');
      resSh.getRange(startRow, 16, detailRows.length, 1).setNumberFormat('0.0');
      resSh.getRange(startRow, 17, detailRows.length, 7).setNumberFormat('@');
      resSh.getRange(startRow, 1, detailRows.length, RESULTS_HEADERS.length).setValues(detailRows);
      applyStatusColors(resSh, 17, startRow, statusLabels);
    }
    return true;
  } catch (e) {
    Logger.log('syncReadableSessionOutputs error: ' + (e && e.stack || e));
    return false;
  }
}

// ---- PERAWATAN MANUAL: bersihkan sampah teknis, rapikan seluruh tab, & bangun ulang laporan STO ----
function ADMIN_rapikanSpreadsheet() {
  const ss = getSS();
  const tz = getSpreadsheetTz();

  // 1) Perbaiki typo nama perusahaan bila tersimpan di _Config
  const cfgSh = ss.getSheetByName(CONFIG_SHEET);
  if (cfgSh && cfgSh.getLastRow() > 1) {
    const cVals = cfgSh.getDataRange().getValues();
    for (let i = 1; i < cVals.length; i++) {
      if (String(cVals[i][0] || '').trim() === 'company' && String(cVals[i][1] || '').trim() === 'PT RAYARD DELI INDOENSIA') {
        cfgSh.getRange(i + 1, 2).setValue('PT RAYARD DELI INDONESIA');
        try { CacheService.getScriptCache().remove('server_cfg_v2'); } catch (e) {}
      }
    }
  }

  // 2) Daftar nama gudang sah saat ini (untuk mendeteksi draft yatim seperti sheetName='Import')
  const existingMasters = {};
  ss.getSheets().forEach(s => {
    const nm = s.getName();
    if (!isReservedSheetName(nm)) existingMasters[nm] = true;
  });

  // 3) Rapikan _Sessions: hapus sesi 'aborted', draft yatim tanpa sheet master, & draft kosong (> 3 hari tanpa 1 pun item terhitung)
  const sessSh = ss.getSheetByName(SESSIONS_SHEET);
  const activeSharedIds = {};
  if (sessSh && sessSh.getLastRow() > 1) {
    const headers = ensureSessionHeaders(sessSh);
    const idxSid = findHeaderCol(headers, 'sessionId', 0);
    const idxSh = findHeaderCol(headers, 'sheetName', 1);
    const idxSt = findHeaderCol(headers, 'status', 2);
    const idxDc = findHeaderCol(headers, 'docConfig', 3);
    const idxDj = findHeaderCol(headers, 'dataJson', 4);
    const idxUpd = findHeaderCol(headers, 'updatedAt', 10);
    const data = sessSh.getDataRange().getValues();
    const staleEmptyCutoff = Date.now() - 3 * 86400000;
    for (let r = data.length - 1; r >= 1; r--) {
      const sid = String(data[r][idxSid] || '');
      const sName = String(data[r][idxSh] || '');
      const st = String(data[r][idxSt] || '');
      const isOrphanDraft = (st === 'draft' && sName && !existingMasters[sName]);
      let isStaleEmptyDraft = false;
      if (st === 'draft' && !isOrphanDraft) {
        const updIso = toIsoSafe(data[r][idxUpd]);
        const updMs = updIso ? Date.parse(updIso) : NaN;
        if (!isNaN(updMs) && updMs < staleEmptyCutoff) {
          const dRows = unpackSessionRows(readDataJson(data[r], idxDj, headers) || '[]');
          const hasAnyCount = Array.isArray(dRows) && dRows.some(x => x && hasStokValBackend(x.stokFisik));
          if (!hasAnyCount) isStaleEmptyDraft = true;
        }
      }
      if (st === 'aborted' || isOrphanDraft || isStaleEmptyDraft) {
        safeDeleteRow(sessSh, r + 1);
        continue;
      }
      if (st === 'shared' && sid) activeSharedIds[sid] = true;
      const dcRaw = String(data[r][idxDc] || '');
      if (dcRaw.indexOf('PT RAYARD DELI INDOENSIA') !== -1) {
        sessSh.getRange(r + 1, idxDc + 1).setValue(dcRaw.replace(/PT RAYARD DELI INDOENSIA/g, 'PT RAYARD DELI INDONESIA'));
      }
    }
  }

  // 4) Rapikan _Counts: sisakan hanya catatan milik sesi shared yang MASIH AKTIF
  const cntSh = ss.getSheetByName(COUNTS_SHEET);
  if (cntSh && cntSh.getLastRow() > 1) {
    const cIds = cntSh.getRange(2, 2, cntSh.getLastRow() - 1, 1).getValues();
    for (let i = cIds.length - 1; i >= 0; i--) {
      const sid = String(cIds[i][0] || '');
      if (!activeSharedIds[sid]) {
        safeDeleteRow(cntSh, i + 2);
      }
    }
  }

  // 5) Rapikan styling header & lebar kolom JSON pada semua sheet sistem
  const sysDefs = [
    { name: USERS_SHEET, headers: USER_HEADERS, compact: [2, 3] },
    { name: TOKENS_SHEET, headers: TOKEN_HEADERS, compact: [1] },
    { name: CONFIG_SHEET, headers: CONFIG_HEADERS, compact: [] },
    { name: AUDIT_SHEET, headers: AUDIT_HEADERS, compact: [] },
    { name: PERIODS_SHEET, headers: PERIOD_HEADERS, compact: [] },
    { name: MUTATIONS_SHEET, headers: MUTATION_HEADERS, compact: [] },
    { name: ARCHIVE_SHEET, headers: MUTATION_HEADERS, compact: [] },
    { name: SESSIONS_SHEET, headers: SESSION_HEADERS, compact: [4, 5, 12, 13, 14, 15] },
    { name: COUNTS_SHEET, headers: COUNT_HEADERS, compact: [] },
    { name: SUMMARY_SHEET, headers: SUMMARY_HEADERS, compact: [] },
    { name: RESULTS_SHEET, headers: RESULTS_HEADERS, compact: [] }
  ];
  sysDefs.forEach(def => {
    const sh = ss.getSheetByName(def.name);
    if (!sh) return;
    if (def.name === SESSIONS_SHEET) {
      const lastC = Math.max(SESSION_HEADERS.length, sh.getLastColumn());
      const extraChunks = Math.max(5, Math.min(DATAJSON_MAX_CHUNKS, lastC - SESSION_BASE_COLS + 1));
      const fullHdr = ensureSessionOverflowCols(sh, extraChunks);
      styleHeaderRow(sh, fullHdr.slice(0, Math.max(SESSION_HEADERS.length, sh.getLastColumn())));
      const maxR = Math.max(2, sh.getLastRow());
      [4, 5].forEach(c => {
        if (c <= sh.getMaxColumns()) {
          sh.setColumnWidth(c, 135);
          sh.getRange(2, c, maxR - 1, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
        }
      });
      for (let c = 12; c <= sh.getLastColumn(); c++) {
        sh.setColumnWidth(c, 135);
        sh.getRange(2, c, maxR - 1, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
      }
      return;
    }
    if (def.name === COUNTS_SHEET) ensureCountTagColumn(sh, true);
    styleHeaderRow(sh, def.headers);
    const maxR = Math.max(2, sh.getLastRow());
    if (def.compact && def.compact.length && maxR >= 2) {
      def.compact.forEach(c => {
        if (c <= sh.getMaxColumns()) {
          sh.setColumnWidth(c, 135);
          sh.getRange(2, c, maxR - 1, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
        }
      });
    }
  });

  // 6) Rapikan semua sheet gudang (master data) & normalisasi kolom Tanggal Kedatangan Date -> teks 'yyyy-MM-dd'
  ss.getSheets().forEach(sh => {
    const name = sh.getName();
    if (isReservedSheetName(name)) return;
    const cols = Math.max(MASTER_HEADERS.length, sh.getLastColumn());
    const curHdr = sh.getRange(1, 1, 1, cols).getValues()[0];
    const hdr = curHdr.some(Boolean) ? curHdr : MASTER_HEADERS;
    styleHeaderRow(sh, hdr);
    const rowCnt = Math.max(0, sh.getLastRow() - 1);
    formatMasterSheetColumns(sh, hdr, Math.max(1, rowCnt));
    if (rowCnt > 0) {
      const tglCol = findHeaderCol(hdr, 'Tanggal Kedatangan', -1);
      if (tglCol >= 0) {
        const rng = sh.getRange(2, tglCol + 1, rowCnt, 1);
        const vals = rng.getValues();
        let changed = false;
        for (let r = 0; r < vals.length; r++) {
          const v = vals[r][0];
          if (v instanceof Date && !isNaN(v.getTime())) {
            vals[r][0] = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
            changed = true;
          }
        }
        if (changed) {
          rng.setNumberFormat('@');
          rng.setValues(vals);
        }
      }
    }
    try {
      for (let c = 1; c <= hdr.length; c++) {
        sh.autoResizeColumn(c);
        const w = sh.getColumnWidth(c);
        if (w < 100) sh.setColumnWidth(c, 100);
        else if (w > 320) sh.setColumnWidth(c, 320);
      }
    } catch (e) {}
  });

  // 7) Bangun ulang _Ringkasan_STO & _Hasil_STO dari nol berdasarkan semua sesi 'final' di _Sessions
  const sumSh = getOrCreateSheet(SUMMARY_SHEET, SUMMARY_HEADERS);
  try { const f1 = sumSh.getFilter(); if (f1) f1.remove(); } catch (e) {}
  styleHeaderRow(sumSh, SUMMARY_HEADERS);
  if (sumSh.getLastRow() > 1) {
    sumSh.getRange(2, 1, sumSh.getLastRow() - 1, Math.max(SUMMARY_HEADERS.length, sumSh.getLastColumn())).clearContent().clearFormat();
  }
  const resSh = getOrCreateSheet(RESULTS_SHEET, RESULTS_HEADERS);
  try { const f2 = resSh.getFilter(); if (f2) f2.remove(); } catch (e) {}
  styleHeaderRow(resSh, RESULTS_HEADERS);
  if (resSh.getLastRow() > 1) {
    resSh.getRange(2, 1, resSh.getLastRow() - 1, Math.max(RESULTS_HEADERS.length, resSh.getLastColumn())).clearContent().clearFormat();
  }

  let syncedCount = 0;
  if (sessSh && sessSh.getLastRow() > 1) {
    const data = sessSh.getDataRange().getValues();
    const headers = data[0] || SESSION_HEADERS;
    const idxSid = findHeaderCol(headers, 'sessionId', 0);
    const idxSh = findHeaderCol(headers, 'sheetName', 1);
    const idxSt = findHeaderCol(headers, 'status', 2);
    const idxDc = findHeaderCol(headers, 'docConfig', 3);
    const idxDj = findHeaderCol(headers, 'dataJson', 4);
    const idxOp = findHeaderCol(headers, 'operator', 5);
    const idxType = findHeaderCol(headers, 'samplingType', 8);
    const idxUpd = findHeaderCol(headers, 'updatedAt', 10);
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (String(r[idxSt] || '') !== 'final') continue;
      const sid = String(r[idxSid] || '');
      const sName = String(r[idxSh] || '');
      if (!sid) continue;
      let docCfg = {};
      try { docCfg = JSON.parse(r[idxDc] || '{}'); } catch (e) {}
      if (!docCfg.operator && r[idxOp]) docCfg.operator = String(r[idxOp]);
      if (!docCfg.samplingType && r[idxType]) docCfg.samplingType = String(r[idxType]);
      const rows = unpackSessionRows(readDataJson(r, idxDj, headers) || '[]');
      const savedIso = toIsoSafe(r[idxUpd]) || toIsoSafe(docCfg.finishedAt) || toIsoSafe(docCfg.cutOffAt);
      syncReadableSessionOutputs(sid, sName, 'final', docCfg, rows, savedIso, {
        samplingType: String(r[idxType] || ''),
        operator: String(r[idxOp] || '')
      });
      syncedCount++;
    }
  }

  // 8) Pasang Auto-Filter, atur lebar kolom nyaman, dan urutkan tab Laporan -> Gudang -> Sistem
  [SUMMARY_SHEET, RESULTS_SHEET].forEach(n => {
    const sh = ss.getSheetByName(n);
    if (!sh) return;
    ensureSheetFilter(sh);
    try {
      const cols = sh.getLastColumn();
      for (let c = 1; c <= cols; c++) {
        sh.autoResizeColumn(c);
        const w = sh.getColumnWidth(c);
        if (w < 95) sh.setColumnWidth(c, 95);
        else if (w > 280) sh.setColumnWidth(c, 280);
      }
    } catch (e) {}
  });
  organizeSpreadsheetLayout(ss);

  Logger.log('ADMIN_rapikanSpreadsheet v4.1 selesai. Sesi final dibangun ulang ke _Ringkasan_STO & _Hasil_STO: ' + syncedCount);
  return syncedCount;
}

// ---- AUDIT READ-ONLY DATA MASTER GUDANG (lihat hasil di View > Execution log) ----
function ADMIN_auditDataMaster() {
  const ss = getSS();
  const report = [];
  ss.getSheets().forEach(sh => {
    const name = sh.getName();
    if (isReservedSheetName(name)) return;
    const data = sh.getDataRange().getValues();
    const nRows = Math.max(0, data.length - 1);
    const hdr = data[0] || [];
    const cCode = findHeaderCol(hdr, 'Material Code', 0);
    const cTgl = findHeaderCol(hdr, 'Tanggal Kedatangan', 3);
    const cBatch = findHeaderCol(hdr, 'Batch', 4);
    const cLok = findHeaderCol(hdr, 'Lokasi', 5);
    const cStok = findHeaderCol(hdr, 'Stok Inventory', 6);
    const cUnit = findHeaderCol(hdr, 'Unit', 7);
    let emptyLok = 0, emptyUnit = 0, emptyBatch = 0, zeroStok = 0, dups = 0, dateType = 0;
    const seen = {};
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!String(r[cLok] || '').trim()) emptyLok++;
      if (!String(r[cUnit] || '').trim()) emptyUnit++;
      if (!String(r[cBatch] || '').trim()) emptyBatch++;
      if (Number(r[cStok]) === 0) zeroStok++;
      if (cTgl >= 0 && r[cTgl] instanceof Date) dateType++;
      const k = masterCompositeKey(r[cCode], cBatch >= 0 ? r[cBatch] : '', cLok >= 0 ? r[cLok] : '');
      if (k && seen[k]) dups++;
      else if (k) seen[k] = true;
    }
    report.push(name + ': ' + nRows + ' baris | duplikat(Code+Batch+Lok)=' + dups +
      ' | stok=0:' + zeroStok + ' | lokasiKosong=' + emptyLok + ' | unitKosong=' + emptyUnit +
      ' | batchKosong=' + emptyBatch + ' | tglFormatDate=' + dateType);
  });
  Logger.log(report.join('\n'));
  return report;
}

// ---- PERAWATAN MANUAL: cek ukuran data sesi yang sudah ada ----
// Jalankan dari editor (pilih fungsi -> Run -> View > Logs). Menjawab: "adakah sesi yang mendekati
// batas penyimpanan multi-kolom?"
function CEK_ukuranDataJson() {
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) { Logger.log('Belum ada sesi tersimpan.'); return; }
  const cols = Math.min(sh.getLastColumn(), SESSION_BASE_COLS + DATAJSON_MAX_CHUNKS - 1);
  const headers = sh.getRange(1, 1, 1, cols).getValues()[0];
  const idxDj = findHeaderCol(headers, 'dataJson', 4);
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, cols).getValues();
  const top = data
    .map(function (r) { return { id: r[0], gudang: r[1], status: r[2], operator: r[5], len: readDataJson(r, idxDj, headers).length }; })
    .sort(function (a, b) { return b.len - a.len; })
    .slice(0, 5);
  Logger.log('Batas per sel Sheets: 50000 kar. Batas multi-kolom aplikasi: ' + DATAJSON_MAX_CHARS + '.\n' +
    'Total sesi: ' + data.length + '. 5 sesi terbesar:\n' +
    top.map(function (t) {
      return '  ' + t.len + ' kar (' + Math.round((t.len / DATAJSON_MAX_CHARS) * 100) + '% dari batas) | ' + t.gudang + ' | ' + t.status + ' | ' + t.operator + ' | ' + t.id;
    }).join('\n'));
}

// ============================================================
//  SESI BERSAMA (dulu SharedSync.gs, digabung ke file ini)
//  Banyak HP menghitung gudang yang sama, hasilnya digabung otomatis.
//  - Tiap hitungan = 1 catatan (eid unik) di sheet _Counts. Tiap HP hanya menambah/mengubah catatannya
//    SENDIRI, jadi dua HP tidak saling menimpa. Hitungan operator berbeda di lokasi sama dijumlahkan di aplikasi.
//  - Penulisan memakai kunci global doPost (aksi tulis antre), aman untuk banyak HP.
//  - Pull ringan: nomor urut (seq) terakhir disimpan di CacheService; bila tidak ada perubahan,
//    server menjawab tanpa membaca sheet.
//  Action: sharedStart, sharedList, sharedPull (baca) | sharedPush, sharedFinish (tulis)
// ============================================================
const COUNTS_SHEET = '_Counts';
const COUNT_HEADERS = ['eid', 'sessionId', 'seq', 'code', 'name', 'spek', 'unit', 'supplier', 'batch', 'lokasi', 'qty', 'note', 'isNew', 'deleted', 'operator', 'updatedAt', 'tagNo'];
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
    case 'sharedReady': return handleSharedReady(body, auth);
    case 'sharedFinish': return handleSharedFinish(body, auth);
    case 'sharedAbort': return handleSharedAbort(body, auth);
  }
  return null;
}

function shNextSeq(n) { // hanya dipanggil saat memegang kunci
  const p = PropertiesService.getScriptProperties();
  const base = Number(p.getProperty(SH_SEQ_PROP) || 0);
  p.setProperty(SH_SEQ_PROP, String(base + n));
  return base;
}

// v3.4: seq tertinggi sesi ini di _Counts (dipakai sharedFinish; dipanggil saat memegang kunci doPost)
function shSessionMaxSeq(sessionId) {
  const sh = getSS().getSheetByName(COUNTS_SHEET);
  if (!sh || sh.getLastRow() < 2) return 0;
  const n = sh.getLastRow() - 1;
  const sid = sh.getRange(2, 2, n, 1).getValues();
  const sq = sh.getRange(2, 3, n, 1).getValues();
  let m = 0;
  for (let i = 0; i < n; i++) if (sid[i][0] === sessionId) { const v = Number(sq[i][0]) || 0; if (v > m) m = v; }
  return m;
}

function shMeta(sessionId) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('shmeta_' + sessionId);
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return null;
  const headers = sh.getRange(1, 1, 1, Math.max(SESSION_BASE_COLS, sh.getLastColumn())).getValues()[0];
  const idxSid = findHeaderCol(headers, 'sessionId', 0);
  const idxSh = findHeaderCol(headers, 'sheetName', 1);
  const idxSt = findHeaderCol(headers, 'status', 2);
  const idxDc = findHeaderCol(headers, 'docConfig', 3);
  const idxOp = findHeaderCol(headers, 'operator', 5);
  const idxUpd = findHeaderCol(headers, 'updatedAt', 10);
  const n = sh.getLastRow() - 1;
  const ids = sh.getRange(2, idxSid + 1, n, 1).getValues();
  for (let i = 0; i < n; i++) {
    if (ids[i][0] === sessionId) {
      const row = i + 2;
      const rowVals = sh.getRange(row, 1, 1, Math.max(SESSION_BASE_COLS, headers.length)).getValues()[0];
      let docConfig = null;
      try { docConfig = JSON.parse(rowVals[idxDc] || 'null'); } catch (e) {}
      const meta = {
        row: row,
        sheetName: rowVals[idxSh],
        status: rowVals[idxSt],
        creator: rowVals[idxOp],
        docConfig: docConfig
      };
      if (meta.status !== 'shared' && meta.status !== 'final') return null; // bukan sesi bersama
      if (meta.status === 'final') {
        const finIso = toIsoSafe(rowVals[idxUpd]) || toIsoSafe(docConfig && docConfig.finishedAt);
        if (finIso) meta.finishedAt = finIso;
      } // v3.5: jam selesai dari server
      cache.put('shmeta_' + sessionId, JSON.stringify(meta), SH_CACHE_TTL);
      return meta;
    }
  }
  return null;
}

function shPresence(sessionId, touchUser) {
  const cache = CacheService.getScriptCache();
  const now = Date.now();
  const rosterKey = 'shparts_' + sessionId;
  let roster = [];
  try { roster = JSON.parse(cache.get(rosterKey) || '[]'); } catch (e) { roster = []; }
  if (!Array.isArray(roster)) roster = [];
  const touchLower = touchUser ? String(touchUser).toLowerCase() : '';
  if (touchUser) {
    const uStr = String(touchUser);
    cache.put('shpu_' + sessionId + '_' + touchLower, String(now), 3600);
    if (!roster.some(function (u) { return String(u).toLowerCase() === touchLower; })) {
      roster.push(uStr);
      cache.put(rosterKey, JSON.stringify(roster), SH_CACHE_TTL);
    }
  }
  if (!roster.length) return [];
  const puKeys = roster.map(function (u) { return 'shpu_' + sessionId + '_' + String(u).toLowerCase(); });
  const doneKeys = roster.map(function (u) { return 'shdone_' + sessionId + '_' + String(u).toLowerCase(); });
  const vals = cache.getAll(puKeys.concat(doneKeys));
  const out = [];
  const alive = [];
  roster.forEach(function (u, i) {
    let ts = Number(vals[puKeys[i]]);
    if (!ts && touchLower && String(u).toLowerCase() === touchLower) ts = now;
    if (ts && (now - ts <= 3600000)) {
      alive.push(u);
      let dObj = null;
      const dRaw = vals[doneKeys[i]];
      if (dRaw) { try { dObj = JSON.parse(dRaw); } catch (e) { dObj = null; } }
      out.push({
        u: u,
        ago: Math.max(0, Math.round((now - ts) / 1000)),
        done: !!(dObj && dObj.done),
        doneAt: (dObj && dObj.doneAt) ? String(dObj.doneAt) : '',
        doneArea: (dObj && dObj.doneArea) ? String(dObj.doneArea) : ''
      });
    }
  });
  if (touchUser && alive.length !== roster.length) {
    cache.put(rosterKey, JSON.stringify(alive), SH_CACHE_TTL);
  }
  return out;
}

function shClearPresenceCache(sessionId) {
  try {
    const cache = CacheService.getScriptCache();
    const rosterKey = 'shparts_' + sessionId;
    let roster = [];
    try { roster = JSON.parse(cache.get(rosterKey) || '[]'); } catch (e) { roster = []; }
    if (Array.isArray(roster)) {
      roster.forEach(function (u) {
        const uLow = String(u || '').toLowerCase();
        if (!uLow) return;
        try { cache.remove('shpu_' + sessionId + '_' + uLow); } catch (e) {}
        try { cache.remove('shdone_' + sessionId + '_' + uLow); } catch (e) {}
      });
    }
    cache.remove(rosterKey);
  } catch (e) {}
}

function handleSharedReady(body, auth) {
  if (!auth || !auth.username) {
    return { ok: false, code: 'AUTH_EXPIRED', error: 'Sesi habis atau belum login.' };
  }
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (meta.status !== 'shared') {
    return { ok: false, code: 'SESSION_CLOSED', error: 'Sesi bersama sudah ditutup atau selesai.' };
  }
  const cache = CacheService.getScriptCache();
  const isDone = !!body.done;
  const doneAt = isDone ? new Date().toISOString() : '';
  const doneArea = sanitizeCell(String(body.area || '').trim().slice(0, 80));
  const doneKey = 'shdone_' + sessionId + '_' + String(auth.username).toLowerCase();
  cache.put(doneKey, JSON.stringify({ done: isDone, doneAt: doneAt, doneArea: doneArea }), SH_CACHE_TTL);
  const participants = shPresence(sessionId, auth.username);
  return { ok: true, done: isDone, doneAt: doneAt, doneArea: doneArea, participants: participants };
}

function normalizeTagKeyBackend(tag) {
  const s = String(tag === undefined || tag === null ? '' : tag).trim().replace(/\s+/g, ' ').toLowerCase();
  if (!s) return '';
  if (/^\d+$/.test(s)) return s.replace(/^0+(?=\d)/, '');
  return s;
}

function parseTagTokensBackend(raw) {
  const parts = String(raw === undefined || raw === null ? '' : raw).split(/[,;\n]+/);
  const seen = {};
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i].trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 40);
    if (!t) continue;
    const low = normalizeTagKeyBackend(t);
    if (!seen[low]) {
      seen[low] = true;
      out.push(t);
    }
  }
  return out;
}

function ensureCountTagColumn(sh, formatAll) {
  if (!sh) return;
  let added = false;
  if (sh.getLastColumn() < COUNT_HEADERS.length) {
    sh.getRange(1, COUNT_HEADERS.length).setValue('tagNo');
    added = true;
  }
  if ((added || formatAll) && typeof sh.getMaxRows === 'function') {
    const maxRows = Math.max(1, sh.getMaxRows() - 1);
    const rng = sh.getRange(2, COUNT_HEADERS.length, maxRows, 1);
    if (rng && typeof rng.setNumberFormat === 'function') rng.setNumberFormat('@');
  }
}

function shRow(eid, sessionId, seq, e, operator, nowIso) {
  const tagStr = parseTagTokensBackend(e.tagNo).join(', ').slice(0, 120);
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
    e.isNew ? 'yes' : '', e.del ? 'yes' : '', operator, nowIso,
    sanitizeCell(tagStr)];
}

function formatMutSummaryBackend(bin) {
  if (!bin) return '';
  const parts = [];
  if (bin.inQty > 0) parts.push('+' + bin.inQty + ' masuk');
  if (bin.outQty > 0) parts.push('-' + bin.outQty + ' keluar');
  if (bin.rejectQty > 0) parts.push('-' + bin.rejectQty + ' rusak');
  if (bin.moveInQty > 0) parts.push('+' + bin.moveInQty + ' pindah masuk');
  if (bin.moveOutQty > 0) parts.push('-' + bin.moveOutQty + ' pindah keluar');
  return parts.join(' · ');
}

function applyPeriodMutationsToMasterBackend(sheetName, rawMaster, periodId, cutOffIso) {
  const sName = safeSheetName(sheetName);
  const master = Array.isArray(rawMaster) ? rawMaster : [];
  const pid = String(periodId || '').trim();
  let cutOffMs = Infinity;
  if (cutOffIso) {
    const iso = toIsoSafe(cutOffIso) || String(cutOffIso);
    const ms = Date.parse(iso);
    if (isFinite(ms)) cutOffMs = ms;
  }

  const binMap = {};
  const binKeys = [];
  const itemMetaByCode = {};
  const masterCodes = {};

  const ensureBin = function (code, batch, lokasi, seed) {
    const k = masterCompositeKey(code, batch, lokasi);
    if (!k) return null;
    if (!Object.prototype.hasOwnProperty.call(binMap, k)) {
      binMap[k] = {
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
        postCutOffCount: 0
      };
      binKeys.push(k);
    }
    return binMap[k];
  };

  master.forEach(function (r) {
    if (!r) return;
    const code = String(r['Material Code'] || '').trim();
    if (!code) return;
    const codeLow = normKeyText(code);
    masterCodes[codeLow] = true;
    const batch = String(r['Batch'] || '').trim();
    const lokasi = String(r['Lokasi'] || '').trim();
    const qty = Number(r.stokMaster !== undefined ? r.stokMaster : r['Stok Inventory']) || 0;
    if (!Object.prototype.hasOwnProperty.call(itemMetaByCode, codeLow)) {
      itemMetaByCode[codeLow] = {
        name: String(r['Material Name'] || '').trim(),
        spek: String(r['Spesifikasi'] || '').trim(),
        kategori: String(r['Kategori'] || '').trim(),
        unit: String(r['Unit'] || '').trim(),
        supplier: String(r['Supplier'] || '').trim()
      };
    }
    const b = ensureBin(code, batch, lokasi, r);
    if (b) b.masterQty += qty;
  });

  const mutSh = getSS().getSheetByName(MUTATIONS_SHEET);
  if (mutSh && mutSh.getLastRow() >= 2) {
    const data = mutSh.getDataRange().getValues();
    const hdr = data[0] || MUTATION_HEADERS;
    const touchBin = function (bin, deltaType, q, isPostCutOff) {
      if (!bin) return;
      if (isPostCutOff) {
        bin.postCutOffCount++;
        return;
      }
      if (deltaType === 'IN') bin.inQty += q;
      else if (deltaType === 'OUT') bin.outQty += q;
      else if (deltaType === 'REJECT') bin.rejectQty += q;
      else if (deltaType === 'MOVE_IN') bin.moveInQty += q;
      else if (deltaType === 'MOVE_OUT') bin.moveOutQty += q;
      bin.mutCount++;
    };

    for (let i = 1; i < data.length; i++) {
      const m = mutationRowToObj(hdr, data[i]);
      if (!m.mutId || m.status !== 'ACTIVE') continue;
      if (sName && m.sheetName && m.sheetName !== sName) continue;
      if (pid && m.periodId && m.periodId !== pid) continue;
      const typ = String(m.type || '').toUpperCase();
      const qty = Number(m.qty) || 0;
      const code = String(m.code || '').trim();
      if (!(qty > 0) || !code) continue;
      const batch = String(m.batch || '').trim();
      const fb = itemMetaByCode[normKeyText(code)] || {};
      const seed = {
        name: m.name || fb.name || '',
        spek: m.spek || fb.spek || '',
        kategori: m.kategori || fb.kategori || '',
        unit: m.unit || fb.unit || '',
        supplier: fb.supplier || ''
      };
      const effIso = m.effectiveAt || m.createdAt || '';
      const effMs = effIso ? Date.parse(effIso) : 0;
      const isPostCutOff = isFinite(cutOffMs) && effMs > 0 && effMs > cutOffMs;

      if (typ === 'IN') {
        touchBin(ensureBin(code, batch, m.toLokasi || m.fromLokasi, seed), 'IN', qty, isPostCutOff);
      } else if (typ === 'OUT' || typ === 'REJECT') {
        touchBin(ensureBin(code, batch, m.fromLokasi || m.toLokasi, seed), typ, qty, isPostCutOff);
      } else if (typ === 'MOVE') {
        touchBin(ensureBin(code, batch, m.fromLokasi, seed), 'MOVE_OUT', qty, isPostCutOff);
        touchBin(ensureBin(code, batch, m.toLokasi, seed), 'MOVE_IN', qty, isPostCutOff);
      }
    }
  }

  binKeys.forEach(function (k) {
    const b = binMap[k];
    b.netDelta = b.inQty + b.moveInQty - b.outQty - b.rejectQty - b.moveOutQty;
    b.projectedQty = b.masterQty + b.netDelta;
  });

  const enriched = [];
  const seenBinKeys = {};
  master.forEach(function (r) {
    if (!r) return;
    const code = String(r['Material Code'] || '').trim();
    const batch = String(r['Batch'] || '').trim();
    const lokasi = String(r['Lokasi'] || '').trim();
    const bk = masterCompositeKey(code, batch, lokasi);
    const bin = bk && Object.prototype.hasOwnProperty.call(binMap, bk) ? binMap[bk] : null;
    const masterQty = Number(r['Stok Inventory']) || 0;
    let mutNet = 0;
    let projectedQty = masterQty;
    if (bin && !Object.prototype.hasOwnProperty.call(seenBinKeys, bk)) {
      seenBinKeys[bk] = true;
      mutNet = bin.netDelta;
      projectedQty = masterQty + mutNet;
    }
    const rowOut = {
      'Material Code': r['Material Code'] !== undefined ? r['Material Code'] : '',
      'Material Name': r['Material Name'] !== undefined ? r['Material Name'] : '',
      'Spesifikasi': r['Spesifikasi'] !== undefined ? r['Spesifikasi'] : '',
      'Kategori': r['Kategori'] !== undefined ? r['Kategori'] : '',
      'Unit': r['Unit'] !== undefined ? r['Unit'] : '',
      'Supplier': r['Supplier'] !== undefined ? r['Supplier'] : '',
      'Batch': r['Batch'] !== undefined ? r['Batch'] : '',
      'Lokasi': r['Lokasi'] !== undefined ? r['Lokasi'] : '',
      'Tanggal Kedatangan': r['Tanggal Kedatangan'] !== undefined ? r['Tanggal Kedatangan'] : '',
      'Stok Inventory': masterQty,
      stokMaster: masterQty,
      stokProyeksi: projectedQty,
      stokSistem: projectedQty,
      mutNet: mutNet
    };
    if (bin) {
      if (bin.inQty) rowOut.mutIn = bin.inQty;
      if (bin.outQty) rowOut.mutOut = bin.outQty;
      if (bin.rejectQty) rowOut.mutReject = bin.rejectQty;
      if (bin.moveInQty) rowOut.mutMoveIn = bin.moveInQty;
      if (bin.moveOutQty) rowOut.mutMoveOut = bin.moveOutQty;
      if (bin.mutCount) rowOut.mutCount = bin.mutCount;
      if (bin.postCutOffCount) rowOut.postCutOffCount = bin.postCutOffCount;
      const sumTx = formatMutSummaryBackend(bin);
      if (sumTx) rowOut.mutSummary = sumTx;
    }
    enriched.push(rowOut);
  });

  binKeys.forEach(function (bk) {
    if (Object.prototype.hasOwnProperty.call(seenBinKeys, bk)) return;
    const b = binMap[bk];
    if (!(b.mutCount > 0 || b.projectedQty > 0)) return;
    seenBinKeys[bk] = true;
    const extraRow = {
      'Material Code': b.code,
      'Material Name': b.name || b.code,
      'Spesifikasi': b.spek || '',
      'Kategori': b.kategori || '',
      'Unit': b.unit || '',
      'Supplier': b.supplier || '',
      'Batch': b.batch || '',
      'Lokasi': b.lokasi || '',
      'Tanggal Kedatangan': '',
      'Stok Inventory': 0,
      stokMaster: 0,
      stokProyeksi: b.projectedQty,
      stokSistem: b.projectedQty,
      mutIn: b.inQty,
      mutOut: b.outQty,
      mutReject: b.rejectQty,
      mutMoveIn: b.moveInQty,
      mutMoveOut: b.moveOutQty,
      mutNet: b.netDelta,
      mutCount: b.mutCount,
      postCutOffCount: b.postCutOffCount,
      mutSummary: formatMutSummaryBackend(b),
      fromLedger: true
    };
    if (!masterCodes[normKeyText(b.code)]) extraRow.isNewItem = true;
    enriched.push(extraRow);
  });

  return enriched;
}

// Satu sesi bersama aktif per gudang; bila sudah ada, operator lain otomatis bergabung ke sesi itu.
function handleSharedStart(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const sh = getOrCreateSheet(SESSIONS_SHEET, SESSION_HEADERS);
  const sessHeaders = ensureSessionHeaders(sh);
  const idxSid = findHeaderCol(sessHeaders, 'sessionId', 0);
  const idxSh = findHeaderCol(sessHeaders, 'sheetName', 1);
  const idxSt = findHeaderCol(sessHeaders, 'status', 2);
  const idxDc = findHeaderCol(sessHeaders, 'docConfig', 3);
  const idxOp = findHeaderCol(sessHeaders, 'operator', 5);
  const last = sh.getLastRow();
  if (last > 1) {
    const rows = sh.getRange(2, 1, last - 1, Math.max(6, idxOp + 1)).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][idxSh] === sheetName && rows[i][idxSt] === 'shared') {
        let existingDocCfg = null;
        try { existingDocCfg = JSON.parse(rows[i][idxDc] || 'null'); } catch (e) {}
        return { ok: true, sessionId: rows[i][idxSid], creator: rows[i][idxOp], existing: true, docConfig: existingDocCfg };
      }
    }
  }
  const sessionId = Utilities.getUuid();
  const now = new Date().toISOString();
  const cfg = getServerConfig();
  const activePer = ensureActivePeriodBackend(sheetName, auth.username);
  const mSh = getSS().getSheetByName(sheetName);
  const rawMaster = mSh ? sheetToObjects(mSh) : [];
  const compactMaster = applyPeriodMutationsToMasterBackend(
    sheetName,
    rawMaster,
    activePer ? activePer.periodId : '',
    now
  );
  let baselineJson = '[]';
  let hasBaseline = false;
  if (compactMaster.length) {
    const candidate = packSessionRowsV2(compactMaster);
    if (candidate.length <= DATAJSON_MAX_CHARS) {
      baselineJson = candidate;
      hasBaseline = true;
    }
  }
  const chunks = splitDataJson(baselineJson);
  const fullHeaders = ensureSessionOverflowCols(sh, chunks.length);
  const docCfg = {
    company: cfg.company || '',
    operator: auth.username,
    samplingType: 'shared',
    tolerancePercent: cfg.tolerancePercent,
    blindCount: cfg.blindCount,
    requireTag: !!(cfg.enforceRequireTag || body.requireTag),
    periodId: activePer ? activePer.periodId : '',
    cutOffAt: now,
    hasBaseline: hasBaseline,
    totalMasterCount: compactMaster.length
  };
  const startRowValues = buildSessionRowArray(fullHeaders, {
    sessionId: sessionId,
    sheetName: sheetName,
    status: 'shared',
    docConfig: JSON.stringify(docCfg),
    operator: auth.username,
    groupId: sheetName,
    area: '',
    samplingType: 'shared',
    cloudSynced: 'yes',
    updatedAt: now
  }, chunks);
  sh.appendRow(startRowValues);
  getOrCreateSheet(COUNTS_SHEET, COUNT_HEADERS);
  CacheService.getScriptCache().put('shmeta_' + sessionId, JSON.stringify({ row: sh.getLastRow(), sheetName: sheetName, status: 'shared', creator: auth.username, docConfig: docCfg }), SH_CACHE_TTL);
  try { CacheService.getScriptCache().remove('shsum_' + sessionId); } catch (e) {}
  shAutoCleanupCounts();
  appendAuditLog(auth, 'sharedStart', sheetName, 'sessionId=' + sessionId + ', tol=' + cfg.tolerancePercent + '%, baseline=' + (hasBaseline ? compactMaster.length : 'live'));
  return { ok: true, sessionId: sessionId, creator: auth.username, existing: false, cutOffAt: now, docConfig: docCfg };
}

// v3.6 (G1): pembuat/admin menutup sesi terlupa tanpa hasil. Status jadi 'aborted' -> tidak lagi tampil di banner,
// Mulai membuat sesi baru, dan HP yang masih bergabung menerima NOT_FOUND lalu keluar.
function handleSharedAbort(body, auth) {
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (String(meta.creator || '').toLowerCase() !== String(auth.username || '').toLowerCase() && auth.role !== 'admin') {
    return { ok: false, code: 'FORBIDDEN', error: 'Hanya pembuat sesi atau admin yang bisa menutup sesi bersama.' };
  }
  if (meta.status !== 'shared') return { ok: false, code: 'BAD_STATE', error: 'Sesi ini sudah diselesaikan.' };
  const sh = getOrCreateSheet(SESSIONS_SHEET, SESSION_HEADERS);
  const sessHeaders = ensureSessionHeaders(sh);
  const idxSt = findHeaderCol(sessHeaders, 'status', 2);
  const idxUpd = findHeaderCol(sessHeaders, 'updatedAt', 10);
  sh.getRange(meta.row, idxSt + 1).setValue('aborted');
  sh.getRange(meta.row, idxUpd + 1).setValue(new Date().toISOString());
  try {
    const cntSh = getSS().getSheetByName(COUNTS_SHEET);
    if (cntSh && cntSh.getLastRow() >= 2) deleteMatchingRowsSafe(cntSh, 2, sessionId);
  } catch (e) {}
  CacheService.getScriptCache().remove('shmeta_' + sessionId);
  try { CacheService.getScriptCache().remove('shsum_' + sessionId); } catch (e) {}
  shClearPresenceCache(sessionId);
  appendAuditLog(auth, 'sharedAbort', String(meta.sheetName || sessionId), 'sessionId=' + sessionId);
  return { ok: true };
}
function handleSharedList(body) {
  const sheetName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sheetName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, sessions: [] };
  const headers = sh.getRange(1, 1, 1, Math.max(SESSION_BASE_COLS, sh.getLastColumn())).getValues()[0];
  const idxSid = findHeaderCol(headers, 'sessionId', 0);
  const idxSh = findHeaderCol(headers, 'sheetName', 1);
  const idxSt = findHeaderCol(headers, 'status', 2);
  const idxDc = findHeaderCol(headers, 'docConfig', 3);
  const idxOp = findHeaderCol(headers, 'operator', 5);
  const idxUpd = findHeaderCol(headers, 'updatedAt', 10);
  const n = sh.getLastRow() - 1;
  const rows = sh.getRange(2, 1, n, headers.length).getValues();
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    if (r[idxSh] === sheetName && r[idxSt] === 'shared') {
      const pres = shPresence(r[idxSid], null).filter(function (p) { return p.ago < 90; });
      let docCfg = {};
      try { docCfg = JSON.parse(r[idxDc] || '{}'); } catch (e) {}
      const startedAt = toIsoSafe(r[idxUpd]) || toIsoSafe(docCfg.cutOffAt) || '';
      out.push({ sessionId: r[idxSid], creator: r[idxOp], startedAt: startedAt, active: pres.length });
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
    return { ok: true, changed: false, seq: since, status: meta.status, creator: meta.creator, participants: participants, finishedAt: meta.finishedAt, docConfig: meta.docConfig || null };
  }
  const entries = [];
  let maxSeq = since;
  const sh = getSS().getSheetByName(COUNTS_SHEET);
  if (sh && sh.getLastRow() > 1) {
    const colCount = Math.min(COUNT_HEADERS.length, Math.max(16, sh.getLastColumn()));
    const vals = sh.getRange(2, 1, sh.getLastRow() - 1, colCount).getValues();
    const from = since - SH_SEQ_OVERLAP;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v[1] !== sessionId) continue;
      const seq = Number(v[2]) || 0;
      if (seq > maxSeq) maxSeq = seq;
      if (seq <= from) continue;
      entries.push({ eid: v[0], seq: seq, code: v[3], name: v[4], spek: v[5], unit: v[6], supplier: v[7], batch: v[8], lokasi: v[9],
        qty: Number(v[10]) || 0, note: v[11], isNew: v[12] === 'yes', del: v[13] === 'yes', op: v[14], ts: v[15],
        tagNo: colCount >= 17 ? String(v[16] || '') : '' });
    }
  }
  // Backfill cache setelah TTL 6 jam habis / error push agar poll berikutnya tidak scan penuh berulang kali.
  // Hanya menulis di bawah tryLock singkat dan hanya bila cache masih kosong (aman terhadap sharedPush bersamaan).
  if (cs === null && sh && sh.getLastRow() > 1) {
    const bLock = LockService.getScriptLock();
    if (bLock.tryLock(300)) {
      try {
        if (cache.get('shseq_' + sessionId) === null) {
          cache.put('shseq_' + sessionId, String(shSessionMaxSeq(sessionId)), SH_CACHE_TTL);
        }
      } finally {
        bLock.releaseLock();
      }
    }
  }
  return { ok: true, changed: entries.length > 0, entries: entries, seq: maxSeq, status: meta.status, creator: meta.creator, participants: participants, finishedAt: meta.finishedAt, docConfig: meta.docConfig || null };
}

// Tambah/ubah catatan MILIK SENDIRI (admin boleh mengubah semua).
function handleSharedPush(body, auth) {
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (meta.status !== 'shared') return { ok: false, code: 'SESSION_CLOSED', error: 'Sesi bersama sudah diselesaikan' };
  const list = (body.entries || []).slice(0, SH_MAX_PUSH);
  const cache = CacheService.getScriptCache();
  const seqKey = 'shseq_' + sessionId;
  if (!list.length) return { ok: true, seq: Number(cache.get(seqKey) || 0), accepted: [], rejected: [] };

  const sh = getOrCreateSheet(COUNTS_SHEET, COUNT_HEADERS);
  ensureCountTagColumn(sh);
  const last = sh.getLastRow();
  const idMap = {};
  const tagOwners = {}; // tagLower -> { eid, code, op }
  const eidTags = {};   // eid -> [tagLower, ...]
  if (last > 1) { // v3.4+: baca kolom utama sekaligus untuk minimalkan round-trip
    const n = last - 1;
    const colCount = Math.min(COUNT_HEADERS.length, Math.max(16, sh.getLastColumn()));
    const vals = sh.getRange(2, 1, n, colCount).getValues();
    for (let i = 0; i < n; i++) {
      const r = vals[i];
      const rEid = String(r[0] || '');
      const rSid = r[1];
      const rOwner = r[14];
      idMap[rEid] = { row: i + 2, sid: rSid, owner: rOwner };
      if (rSid === sessionId && r[13] !== 'yes' && colCount >= 17) {
        const toks = parseTagTokensBackend(r[16]);
        if (toks.length) {
          eidTags[rEid] = toks.map(t => normalizeTagKeyBackend(t));
          toks.forEach(t => {
            tagOwners[normalizeTagKeyBackend(t)] = { eid: rEid, tag: t, code: String(r[3] || ''), op: String(rOwner || '') };
          });
        }
      }
    }
  }
  const reqTag = !!(meta.docConfig && meta.docConfig.requireTag);
  const accepted = [], rejected = [], rejectReasons = {}, appends = [], updates = [], seen = {};
  list.forEach(function (e) {
    const eid = String(e.eid || '');
    const qty = Number(e.qty);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(eid) || !String(e.code || '').trim() || !isFinite(qty) || qty < 0) {
      rejected.push(eid);
      rejectReasons[eid] = 'Data hitungan tidak valid';
      return;
    }
    if (seen[eid]) { accepted.push(eid); return; }
    seen[eid] = true;
    const hit = idMap[eid];
    if (hit) {
      if (hit.sid !== sessionId || (String(hit.owner || '').toLowerCase() !== String(auth.username || '').toLowerCase() && auth.role !== 'admin')) {
        rejected.push(eid);
        rejectReasons[eid] = 'Tidak berhak mengubah catatan operator lain';
        return;
      }
    }
    const toks = parseTagTokensBackend(e.tagNo);
    if (reqTag && !e.del && qty > 0 && !toks.length) {
      rejected.push(eid);
      rejectReasons[eid] = 'No Tag STO wajib diisi untuk ' + String(e.code || '');
      return;
    }
    if (!e.del && toks.length) {
      let conflict = null;
      for (let ti = 0; ti < toks.length; ti++) {
        const low = normalizeTagKeyBackend(toks[ti]);
        const ownerHit = tagOwners[low];
        if (ownerHit && ownerHit.eid !== eid) {
          conflict = { tag: toks[ti], existingTag: ownerHit.tag || toks[ti], code: ownerHit.code, op: ownerHit.op };
          break;
        }
      }
      if (conflict) {
        rejected.push(eid);
        const sameNote = conflict.existingTag && conflict.existingTag !== conflict.tag ? ' (tercatat ' + conflict.existingTag + ')' : '';
        rejectReasons[eid] = 'No Tag ' + conflict.tag + sameNote + ' sudah dipakai untuk ' + (conflict.code || '-') + (conflict.op ? ' oleh ' + conflict.op : '');
        return;
      }
    }
    // Perbarui indeks tag di memori agar entri berikutnya dalam batch yang sama ikut tervalidasi
    if (eidTags[eid]) {
      eidTags[eid].forEach(oldLow => { if (tagOwners[oldLow] && tagOwners[oldLow].eid === eid) delete tagOwners[oldLow]; });
    }
    if (!e.del && toks.length) {
      eidTags[eid] = toks.map(t => normalizeTagKeyBackend(t));
      toks.forEach(t => {
        tagOwners[normalizeTagKeyBackend(t)] = { eid: eid, tag: t, code: String(e.code || ''), op: String((hit && hit.owner) || auth.username || '') };
      });
    } else {
      delete eidTags[eid];
    }
    if (hit) updates.push({ rowNum: hit.row, e: e, eid: eid, owner: hit.owner });
    else appends.push({ e: e, eid: eid });
    accepted.push(eid);
  });
  const total = updates.length + appends.length;
  if (!total) return { ok: true, seq: Number(cache.get(seqKey) || 0), accepted: accepted, rejected: rejected, rejectReasons: rejectReasons };
  let seq;
  try {
    const base = shNextSeq(total);
    const now = new Date().toISOString();
    seq = base;
    updates.forEach(function (u) {
      seq++;
      const uTagRng = sh.getRange(u.rowNum, COUNT_HEADERS.length, 1, 1);
      if (uTagRng && typeof uTagRng.setNumberFormat === 'function') uTagRng.setNumberFormat('@');
      sh.getRange(u.rowNum, 1, 1, COUNT_HEADERS.length).setValues([shRow(u.eid, sessionId, seq, u.e, u.owner, now)]);
    });
    if (appends.length) {
      const rows = appends.map(function (a) { seq++; return shRow(a.eid, sessionId, seq, a.e, auth.username, now); });
      const aTagRng = sh.getRange(last + 1, COUNT_HEADERS.length, rows.length, 1);
      if (aTagRng && typeof aTagRng.setNumberFormat === 'function') aTagRng.setNumberFormat('@');
      sh.getRange(last + 1, 1, rows.length, COUNT_HEADERS.length).setValues(rows);
    }
  } catch (err) {
    cache.remove(seqKey); // v3.4: tulis gagal di tengah -> paksa pull berikutnya membaca sheet, jangan jawab "tidak berubah"
    throw err;
  }
  cache.put(seqKey, String(seq), SH_CACHE_TTL); // terakhir: pembaca baru melihat seq baru setelah baris tertulis
  try { cache.remove('shsum_' + sessionId); } catch (e) {}
  shPresence(sessionId, auth.username);
  return { ok: true, seq: seq, accepted: accepted, rejected: rejected, rejectReasons: rejectReasons };
}

// Rekonstruksi hasil akhir Sesi Bersama secara otoritatif di server dari baseline Master (atau Master live + proyeksi mutasi) + _Counts.
function shBuildAuthoritativeRows(sheetName, sessionId, tolerancePercent, baselineMaster, docConfig) {
  let master = Array.isArray(baselineMaster) && baselineMaster.length ? baselineMaster : null;
  if (!master) {
    const mSh = getSS().getSheetByName(sheetName);
    const rawMaster = mSh ? sheetToObjects(mSh) : [];
    const pid = docConfig && docConfig.periodId ? String(docConfig.periodId) : '';
    const cutOffAt = docConfig && docConfig.cutOffAt ? String(docConfig.cutOffAt) : '';
    master = applyPeriodMutationsToMasterBackend(sheetName, rawMaster, pid, cutOffAt);
  }
  const keyOf = (c, b, l) => normKeyText(c) + '\u0001' + normKeyText(b) + '\u0001' + normKeyText(l);

  const rows = master.map(r => {
    const out = {};
    Object.keys(r).forEach(k => { out[k] = r[k]; });
    out.stokSistem = Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
    out.stokFisik = '';
    out.calcNote = '';
    return out;
  });

  const idx = {};
  const dupSiblings = {};
  const added = {};
  const codes = {};
  const opsByIdx = {};
  const touched = {};

  rows.forEach((r, ri) => {
    const c = normKeyText(r['Material Code']);
    if (c) codes[c] = true;
    const k = keyOf(r['Material Code'], r['Batch'], r['Lokasi']);
    if (!idx.hasOwnProperty(k)) idx[k] = ri;
    else {
      if (!dupSiblings[k]) dupSiblings[k] = [];
      dupSiblings[k].push(ri);
    }
  });

  const cSh = getSS().getSheetByName(COUNTS_SHEET);
  const entries = [];
  if (cSh && cSh.getLastRow() > 1) {
    const colCount = Math.min(COUNT_HEADERS.length, Math.max(16, cSh.getLastColumn()));
    const vals = cSh.getRange(2, 1, cSh.getLastRow() - 1, colCount).getValues();
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v[1] !== sessionId) continue;
      if (v[13] === 'yes') continue; // deleted
      const qty = Number(v[10]);
      if (!isFinite(qty) || qty < 0) continue;
      entries.push({
        eid: String(v[0] || ''),
        seq: Number(v[2]) || 0,
        code: v[3],
        name: v[4],
        spek: v[5],
        unit: v[6],
        supplier: v[7],
        batch: v[8],
        lokasi: v[9],
        qty: qty,
        note: String(v[11] || ''),
        op: String(v[14] || ''),
        ts: String(v[15] || ''),
        tagNo: colCount >= 17 ? String(v[16] || '') : ''
      });
    }
  }
  entries.sort((a, b) => ((a.seq || 1e12) - (b.seq || 1e12)) || (a.eid < b.eid ? -1 : 1));

  const batchlessSet = buildBatchlessCodeSetBackend(rows);

  entries.forEach(e => {
    const k = keyOf(e.code, e.batch, e.lokasi);
    let ri = idx.hasOwnProperty(k) ? idx[k] : (added.hasOwnProperty(k) ? added[k] : -1);
    if (ri === -1) {
      const newRow = {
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
      if (!codes[normKeyText(e.code)]) newRow.isNewItem = true;
      ri = rows.length;
      rows.push(newRow);
      added[k] = ri;
    }
    const r = rows[ri];
    r.stokFisik = (hasStokValBackend(r.stokFisik) ? Number(r.stokFisik) : 0) + e.qty;
    if (!opsByIdx[ri]) opsByIdx[ri] = [];
    opsByIdx[ri].push({ op: e.op, qty: e.qty, ts: e.ts, note: e.note, tagNo: e.tagNo || '' });
    touched[rowGroupKeyBackend(r, batchlessSet)] = true;
    if (dupSiblings[k]) {
      dupSiblings[k].forEach(si => {
        const sr = rows[si];
        if (!hasStokValBackend(sr.stokFisik)) sr.stokFisik = 0;
        if (!sr.calcNote) sr.calcNote = 'Digabung ke baris utama (Code+Batch+Lokasi sama)';
      });
    }
  });

  Object.keys(opsByIdx).forEach(riStr => {
    const ri = Number(riStr);
    const l = opsByIdx[ri];
    const r = rows[ri];
    const base = l.length > 1
      ? 'Sesi bersama: ' + l.map(x => `${x.op} ${x.qty}`).join(' + ')
      : 'Sesi bersama: ' + (l[0].op || '');
    const seenNotes = {};
    const notes = [];
    l.forEach(x => {
      const nt = String(x.note || '').trim();
      if (nt && !seenNotes[nt]) { seenNotes[nt] = true; notes.push(nt); }
    });
    r.calcNote = notes.length ? `${base} (${notes.join(' ; ')})` : base;
    const tagList = [];
    const seenTags = {};
    l.forEach(x => {
      parseTagTokensBackend(x.tagNo).forEach(t => {
        const low = normalizeTagKeyBackend(t);
        if (!seenTags[low]) { seenTags[low] = true; tagList.push(t); }
      });
    });
    if (tagList.length) r.tagNo = tagList.join(', ');
    r.operators = l.map(x => ({ op: x.op || '', qty: x.qty, ts: x.ts || '', note: x.note || '', tagNo: x.tagNo || '' }));
    const seenOps = {};
    const opNames = [];
    let maxTs = '';
    l.forEach(x => {
      if (x.op && !seenOps[x.op]) { seenOps[x.op] = true; opNames.push(x.op); }
      if (x.ts && (!maxTs || x.ts > maxTs)) maxTs = x.ts;
    });
    r.countedBy = opNames.join(', ');
    r.countedAt = maxTs;
    const dk = keyOf(r['Material Code'], r['Batch'], r['Lokasi']);
    if (dupSiblings[dk]) {
      dupSiblings[dk].forEach(si => {
        rows[si].countedBy = r.countedBy;
        rows[si].countedAt = r.countedAt;
      });
    }
  });

  const gm = {};
  rows.forEach(r => {
    const c = normKeyText(r && r['Material Code']);
    const gk = rowGroupKeyBackend(r, batchlessSet);
    if (touched[gk]) r.walk = true;
    if (!gm[gk]) gm[gk] = { sistem: 0, fisik: 0, counted: false, walk: false, batchless: !!(c && batchlessSet[c]) };
    const g = gm[gk];
    g.sistem += Number(r.stokSistem) || 0;
    if (hasStokValBackend(r.stokFisik)) { g.fisik += Number(r.stokFisik) || 0; g.counted = true; }
    if (r.walk) g.walk = true;
  });

  return rows.map(r => {
    const gk = rowGroupKeyBackend(r, batchlessSet);
    const g = gm[gk];
    const wg = !!(g && (g.walk || g.batchless));
    const own = hasStokValBackend(r.stokFisik);
    if (!own && !(wg && g.counted)) {
      r.selisih = '';
      r.variancePercent = '';
      r.status = 'pending';
      r.needRecount = false;
      return r;
    }
    const c = wg ? classifyVariance(g.fisik, g.sistem, tolerancePercent) : classifyVariance(Number(r.stokFisik), Number(r.stokSistem), tolerancePercent);
    r.selisih = wg ? (own ? Number(r.stokFisik) : 0) - (Number(r.stokSistem) || 0) : c.selisih;
    r.variancePercent = c.variancePercent;
    r.status = c.status;
    r.needRecount = c.needRecount;
    return r;
  });
}

// Tutup sesi (khusus Admin). Server merekonstruksi hasil final dari Master + _Counts (atau fallback body.dataJson bila master kosong).
function handleSharedFinish(body, auth) {
  if (!auth || auth.role !== 'admin') {
    return { ok: false, code: 'FORBIDDEN', error: 'Hanya Admin yang dapat menyelesaikan Sesi Bersama.' };
  }
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (meta.status === 'final') return { ok: true, already: true, savedAt: meta.finishedAt };
  // v3.4: snapshot harus mencakup SEMUA catatan yang sudah ada di server. Finish & push sama-sama di bawah kunci doPost,
  // jadi cek ini atomik: bila ada catatan lebih baru dari yang dilihat pembuat, tolak (STALE) -> klien tarik ulang lalu coba lagi.
  if (body.seq !== undefined && body.seq !== null) {
    const maxSeq = shSessionMaxSeq(sessionId);
    if (Number(body.seq) < maxSeq) return { ok: false, code: 'STALE', error: 'Ada hitungan baru masuk. Muat ulang lalu selesaikan lagi.', seq: maxSeq };
  }

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  const sessHeaders = ensureSessionHeaders(sh);
  const idxSt = findHeaderCol(sessHeaders, 'status', 2);
  const idxDc = findHeaderCol(sessHeaders, 'docConfig', 3);
  const idxDj = findHeaderCol(sessHeaders, 'dataJson', 4);
  const idxUpd = findHeaderCol(sessHeaders, 'updatedAt', 10);

  let docCfg = {};
  let baselineRows = null;
  try {
    const sRow = sh.getRange(meta.row, 1, 1, Math.max(SESSION_HEADERS.length, sessHeaders.length)).getValues()[0];
    docCfg = JSON.parse(sRow[idxDc] || '{}');
    if (docCfg && docCfg.hasBaseline) {
      const parsedBase = unpackSessionRows(readDataJson(sRow, idxDj, sessHeaders) || '[]');
      if (Array.isArray(parsedBase) && parsedBase.length) baselineRows = parsedBase;
    }
  } catch (e) {}
  const srvCfg = getServerConfig();
  const tol = resolveTolerance(docCfg.tolerancePercent, srvCfg.tolerancePercent);

  let finalRows = shBuildAuthoritativeRows(meta.sheetName, sessionId, tol, baselineRows, docCfg);
  // Lampirkan anotasi alasan selisih & konfirmasi hitung ulang bila dikirim klien (tidak mengubah angka qty otoritatif).
  if (Array.isArray(finalRows) && body.rowAnnotations && typeof body.rowAnnotations === 'object') {
    const ann = body.rowAnnotations;
    const annBatchlessSet = buildBatchlessCodeSetBackend(finalRows);
    finalRows.forEach(r => {
      const k = normKeyText(r['Material Code']) + '\u0001' + normKeyText(r['Batch']) + '\u0001' + normKeyText(r['Lokasi']);
      const gk = 'grp\u0001' + rowGroupKeyBackend(r, annBatchlessSet);
      const aLoc = ann[k];
      const aGrp = ann[gk];
      const a = (aLoc && typeof aLoc === 'object') ? aLoc : ((aGrp && typeof aGrp === 'object') ? aGrp : null);
      if (!a) return;
      const reason = (aLoc && aLoc.reasonCode) || (aGrp && aGrp.reasonCode) || '';
      const recounted = !!((aLoc && aLoc.recounted) || (aGrp && aGrp.recounted));
      if (reason) r.reasonCode = sanitizeCell(String(reason).trim().slice(0, 80));
      if (recounted) {
        const src = (aLoc && aLoc.recounted) ? aLoc : aGrp;
        r.recounted = true;
        r.recountedAt = String(src.recountedAt || '').slice(0, 40);
        r.recountedBy = sanitizeCell(String(src.recountedBy || auth.username || '').trim().slice(0, 80));
      }
    });
  }
  let dataJson = packSessionRowsV2(finalRows);
  if ((!finalRows || !finalRows.length) && typeof body.dataJson === 'string') {
    dataJson = body.dataJson;
    finalRows = unpackSessionRows(dataJson);
  }
  if (dataJson !== null && dataJson.length > DATAJSON_MAX_CHARS) {
    return { ok: false, code: 'TOO_LARGE', error: 'Hasil sesi terlalu besar (' + dataJson.length + ' karakter, batas ' + DATAJSON_MAX_CHARS + ').' };
  }

  const now = new Date().toISOString();
  docCfg.tolerancePercent = tol;
  docCfg.blindCount = (docCfg.blindCount !== undefined) ? !!docCfg.blindCount : srvCfg.blindCount;
  docCfg.finishedAt = now;
  docCfg.finishedBy = auth.username;
  if (!docCfg.cutOffAt) docCfg.cutOffAt = now;
  docCfg.cachedStats = computeSessionStats(finalRows, tol);
  docCfg.cachedParticipants = extractSessionParticipants(finalRows, meta.creator || auth.username).participants;

  sh.getRange(meta.row, idxSt + 1).setValue('final');
  sh.getRange(meta.row, idxDc + 1).setValue(JSON.stringify(docCfg));
  if (dataJson !== null) {
    const chunks = splitDataJson(dataJson);
    const fullHeaders = ensureSessionOverflowCols(sh, chunks.length);
    sh.getRange(meta.row, idxDj + 1).setValue(chunks[0] || '');
    const maxOvK = Math.max(DATAJSON_MAX_CHUNKS, fullHeaders.length - SESSION_BASE_COLS + 1);
    const ovCols = [];
    for (let ck = 2; ck <= maxOvK; ck++) {
      const ovCol = findHeaderCol(fullHeaders, 'dataJson_' + ck, -1);
      if (ovCol >= 0) ovCols.push({ col0: ovCol, val: chunks[ck - 1] || '' });
    }
    if (ovCols.length) {
      const firstCol = ovCols[0].col0;
      const isContiguous = ovCols.every((x, idx) => x.col0 === firstCol + idx);
      if (isContiguous) {
        sh.getRange(meta.row, firstCol + 1, 1, ovCols.length).setValues([ovCols.map(x => x.val)]);
      } else {
        ovCols.forEach(x => sh.getRange(meta.row, x.col0 + 1).setValue(x.val));
      }
    }
  }
  sh.getRange(meta.row, idxUpd + 1).setValue(now);
  meta.status = 'final';
  meta.finishedAt = now;
  meta.docConfig = docCfg;
  CacheService.getScriptCache().put('shmeta_' + sessionId, JSON.stringify(meta), SH_CACHE_TTL);
  try { CacheService.getScriptCache().remove('shsum_' + sessionId); } catch (e) {}
  shClearPresenceCache(sessionId);

  // Tulis hasil siap baca ke _Ringkasan_STO & _Hasil_STO
  const readableSynced = syncReadableSessionOutputs(sessionId, meta.sheetName, 'final', docCfg, finalRows, now, {
    samplingType: 'shared',
    operator: meta.creator || auth.username
  });

  shAutoCleanupCounts();
  appendAuditLog(auth, 'sharedFinish', String(meta.sheetName || sessionId), 'sessionId=' + sessionId + ', tol=' + tol + '%');
  return { ok: true, savedAt: now, rows: finalRows, docConfig: docCfg, readableSynced: readableSynced, usedLiveMaster: !baselineRows };
}

// Pembersihan otomatis berbatas (maks 1x/24 jam, hanya bila _Counts > 500 baris, hapus maks 150 baris/eksekusi).
// Dipanggil saat memegang kunci doPost (sharedStart / sharedFinish) agar _Counts tidak membengkak selamanya.
function shAutoCleanupCounts() {
  try {
    const props = PropertiesService.getScriptProperties();
    const lastRun = Number(props.getProperty('sh_cleanup_last') || 0);
    if (Date.now() - lastRun < 86400000) return;
    const cs = getSS().getSheetByName(COUNTS_SHEET);
    const ss = getSS().getSheetByName(SESSIONS_SHEET);
    if (!cs || !ss || cs.getLastRow() <= 501 || ss.getLastRow() < 2) {
      props.setProperty('sh_cleanup_last', String(Date.now()));
      return;
    }
    const cutoffCounts = Date.now() - 2 * 86400000;   // hapus _Counts 2 hari setelah final/aborted
    const cutoffAborted = Date.now() - 7 * 86400000;  // hapus baris aborted di _Sessions setelah 7 hari
    const sHeaders = ss.getRange(1, 1, 1, Math.max(SESSION_BASE_COLS, ss.getLastColumn())).getValues()[0];
    const idxSid = findHeaderCol(sHeaders, 'sessionId', 0);
    const idxSt = findHeaderCol(sHeaders, 'status', 2);
    const idxUpd = findHeaderCol(sHeaders, 'updatedAt', 10);
    const sess = ss.getRange(2, 1, ss.getLastRow() - 1, sHeaders.length).getValues();
    const oldCounts = {};
    const abortedRows = [];
    sess.forEach(function (r, idx) {
      if (r[idxSt] === 'final' || r[idxSt] === 'aborted') {
        const ts = Date.parse(toIsoSafe(r[idxUpd]));
        if (!isNaN(ts) && ts < cutoffCounts) oldCounts[r[idxSid]] = true;
        if (r[idxSt] === 'aborted' && !isNaN(ts) && ts < cutoffAborted) abortedRows.push(idx + 2);
      }
    });
    const ids = cs.getRange(2, 2, cs.getLastRow() - 1, 1).getValues();
    let removed = 0;
    for (let i = ids.length - 1; i >= 0 && removed < 150; i--) {
      if (oldCounts[ids[i][0]]) {
        safeDeleteRow(cs, i + 2);
        removed++;
      }
    }
    if (abortedRows.length) {
      const shKeys = [];
      sess.forEach(function (r) { if (r[idxSt] === 'shared' && r[idxSid]) shKeys.push('shmeta_' + r[idxSid]); });
      for (let a = abortedRows.length - 1; a >= 0; a--) {
        safeDeleteRow(ss, abortedRows[a]);
      }
      if (shKeys.length) {
        const cache = CacheService.getScriptCache();
        for (let k = 0; k < shKeys.length; k += 100) cache.removeAll(shKeys.slice(k, k + 100));
      }
    }
    props.setProperty('sh_cleanup_last', String(Date.now()));
  } catch (e) {}
}

// Perawatan manual (jalankan dari editor): hapus catatan sesi bersama yang sudah selesai/ditutup lebih dari 30 hari.
function SHARED_bersihkanCounts() {
  const DAYS = 30;
  const cs = getSS().getSheetByName(COUNTS_SHEET), ss = getSS().getSheetByName(SESSIONS_SHEET);
  if (!cs || !ss || cs.getLastRow() < 2 || ss.getLastRow() < 2) { Logger.log('Tidak ada yang dibersihkan.'); return; }
  const sHeaders = ss.getRange(1, 1, 1, Math.max(SESSION_BASE_COLS, ss.getLastColumn())).getValues()[0];
  const idxSid = findHeaderCol(sHeaders, 'sessionId', 0);
  const idxSt = findHeaderCol(sHeaders, 'status', 2);
  const idxUpd = findHeaderCol(sHeaders, 'updatedAt', 10);
  const sess = ss.getRange(2, 1, ss.getLastRow() - 1, sHeaders.length).getValues();
  const old = {};
  sess.forEach(function (r) {
    const iso = toIsoSafe(r[idxUpd]);
    const ts = iso ? Date.parse(iso) : NaN;
    if ((r[idxSt] === 'final' || r[idxSt] === 'aborted') && !isNaN(ts) && Date.now() - ts > DAYS * 86400000) old[r[idxSid]] = true;
  });
  const ids = cs.getRange(2, 2, cs.getLastRow() - 1, 1).getValues();
  let removed = 0;
  for (let i = ids.length - 1; i >= 0; i--) { if (old[ids[i][0]]) { safeDeleteRow(cs, i + 2); removed++; } }
  Logger.log('SHARED_bersihkanCounts: ' + removed + ' catatan dihapus.');
}

// ============================================================
//  LEDGER MUTASI HARIAN (_Mutasi, _Periods, _Mutasi_Arsip)
// ============================================================
const MUT_CACHE_TTL = 21600;

function bumpMutCacheVer(sheetName) {
  const s = safeSheetName(sheetName);
  const ver = String(Date.now());
  try {
    PropertiesService.getScriptProperties().setProperty('mutver_' + s, ver);
    CacheService.getScriptCache().put('mutver_' + s, ver, MUT_CACHE_TTL);
  } catch (e) {}
  return ver;
}

function getMutCacheVer(sheetName) {
  const s = safeSheetName(sheetName);
  try {
    const c = CacheService.getScriptCache().get('mutver_' + s);
    if (c) return String(c);
    const p = PropertiesService.getScriptProperties().getProperty('mutver_' + s);
    if (p) {
      CacheService.getScriptCache().put('mutver_' + s, p, MUT_CACHE_TTL);
      return String(p);
    }
  } catch (e) {}
  return '0';
}

function formatPeriodSeqId(existingList) {
  const tz = getSpreadsheetTz();
  const ym = Utilities.formatDate(new Date(), tz, 'yyyyMM');
  const prefix = 'PRD-' + ym + '-';
  let maxSeq = 0;
  const used = {};
  (existingList || []).forEach(p => {
    const pid = String(p.periodId || '');
    used[pid] = true;
    if (pid.indexOf(prefix) === 0) {
      const n = Number(pid.slice(prefix.length));
      if (isFinite(n) && n > maxSeq) maxSeq = n;
    }
  });
  let seq = maxSeq + 1;
  let candidate = prefix + String(seq).padStart(2, '0');
  while (used[candidate]) {
    seq++;
    candidate = prefix + String(seq).padStart(2, '0');
  }
  return candidate;
}

function readPeriodsList(sheetNameFilter) {
  const sh = getSS().getSheetByName(PERIODS_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const data = sh.getDataRange().getValues();
  const hdr = data[0] || PERIOD_HEADERS;
  const iPid = findHeaderCol(hdr, 'periodId', 0);
  const iSh = findHeaderCol(hdr, 'sheetName', 1);
  const iSt = findHeaderCol(hdr, 'status', 2);
  const iOa = findHeaderCol(hdr, 'openedAt', 3);
  const iOb = findHeaderCol(hdr, 'openedBy', 4);
  const iCa = findHeaderCol(hdr, 'closedAt', 5);
  const iCb = findHeaderCol(hdr, 'closedBy', 6);
  const iCr = findHeaderCol(hdr, 'closeReason', 7);
  const out = [];
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    const pid = String(row[iPid] || '').trim();
    const sName = String(row[iSh] || '').trim();
    if (!pid) continue;
    if (sheetNameFilter && sName !== sheetNameFilter) continue;
    out.push({
      rowNum: r + 1,
      periodId: pid,
      sheetName: sName,
      status: String(row[iSt] || 'OPEN').toUpperCase(),
      openedAt: toIsoSafe(row[iOa]),
      openedBy: String(row[iOb] || ''),
      closedAt: toIsoSafe(row[iCa]),
      closedBy: String(row[iCb] || ''),
      closeReason: String(row[iCr] || '')
    });
  }
  return out;
}

function ensureActivePeriodBackend(sheetName, actorUsername) {
  const sName = safeSheetName(sheetName);
  const sh = getOrCreateSheet(PERIODS_SHEET, PERIOD_HEADERS);
  const allForSheet = readPeriodsList(sName);
  const active = allForSheet.find(p => p.status === 'OPEN');
  if (active) return active;

  const allPeriods = readPeriodsList('');
  const newPid = formatPeriodSeqId(allPeriods);
  const now = new Date().toISOString();
  const by = String(actorUsername || 'system');
  sh.appendRow([newPid, sName, 'OPEN', now, by, '', '', '']);
  try {
    const lr = sh.getLastRow();
    sh.getRange(lr, 1, 1, PERIOD_HEADERS.length).setNumberFormat('@');
  } catch (e) {}
  return {
    rowNum: sh.getLastRow(),
    periodId: newPid,
    sheetName: sName,
    status: 'OPEN',
    openedAt: now,
    openedBy: by,
    closedAt: '',
    closedBy: '',
    closeReason: ''
  };
}

function archivePeriodMutationsBackend(sheetName, periodId) {
  const sName = safeSheetName(sheetName);
  const mutSh = getSS().getSheetByName(MUTATIONS_SHEET);
  if (!mutSh || mutSh.getLastRow() < 2) return 0;

  const data = mutSh.getDataRange().getValues();
  const hdr = data[0] || MUTATION_HEADERS;
  const iPid = findHeaderCol(hdr, 'periodId', 1);
  const iSh = findHeaderCol(hdr, 'sheetName', 2);
  const toArchive = [];
  const rowNumsDesc = [];

  for (let r = data.length - 1; r >= 1; r--) {
    const row = data[r];
    if (String(row[iSh] || '') !== sName) continue;
    if (periodId && String(row[iPid] || '') !== periodId) continue;
    toArchive.push(row.slice(0, MUTATION_HEADERS.length));
    rowNumsDesc.push(r + 1);
  }
  if (!toArchive.length) return 0;

  toArchive.reverse();
  const archSh = getOrCreateSheet(ARCHIVE_SHEET, MUTATION_HEADERS);
  const startRow = Math.max(2, archSh.getLastRow() + 1);
  archSh.getRange(startRow, 1, toArchive.length, MUTATION_HEADERS.length).setValues(toArchive);
  rowNumsDesc.forEach(rn => safeDeleteRow(mutSh, rn));
  bumpMutCacheVer(sName);
  return toArchive.length;
}

function rotateWarehousePeriodBackend(sheetName, auth, reason) {
  const sName = safeSheetName(sheetName);
  const sh = getOrCreateSheet(PERIODS_SHEET, PERIOD_HEADERS);
  const forSheet = readPeriodsList(sName);
  const openOnes = forSheet.filter(p => p.status === 'OPEN');
  const now = new Date().toISOString();
  const actor = (auth && auth.username) || 'system';
  const closeRsn = sanitizeCell(String(reason || 'TUTUP_PERIODE').trim().slice(0, 120));
  let closedId = '';
  let archivedCount = 0;

  openOnes.forEach(op => {
    closedId = op.periodId;
    sh.getRange(op.rowNum, 3).setValue('CLOSED');
    sh.getRange(op.rowNum, 6).setValue(now);
    sh.getRange(op.rowNum, 7).setValue(actor);
    sh.getRange(op.rowNum, 8).setValue(closeRsn);
    archivedCount += archivePeriodMutationsBackend(sName, op.periodId);
  });

  const allPeriods = readPeriodsList('');
  const newPid = formatPeriodSeqId(allPeriods);
  sh.appendRow([newPid, sName, 'OPEN', now, actor, '', '', '']);
  try {
    sh.getRange(sh.getLastRow(), 1, 1, PERIOD_HEADERS.length).setNumberFormat('@');
  } catch (e) {}
  bumpMutCacheVer(sName);
  return {
    closedPeriodId: closedId,
    archivedCount: archivedCount,
    newPeriod: {
      periodId: newPid,
      sheetName: sName,
      status: 'OPEN',
      openedAt: now,
      openedBy: actor
    }
  };
}

function handleListPeriods(body) {
  const sName = body.sheetName ? safeSheetName(body.sheetName) : '';
  if (sName && isReservedSheetName(sName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const list = readPeriodsList(sName);
  list.sort((a, b) => (Date.parse(b.openedAt) || 0) - (Date.parse(a.openedAt) || 0));
  const active = list.find(p => p.status === 'OPEN') || null;
  return { ok: true, periods: list, activePeriod: active };
}

function handleClosePeriod(body, auth) {
  if (!body.sheetName) return { ok: false, error: 'sheetName wajib diisi' };
  const sName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const reason = String(body.reason || 'TUTUP_PERIODE').trim().slice(0, 120);
  const rot = rotateWarehousePeriodBackend(sName, auth, reason);
  appendAuditLog(auth, 'closePeriod', sName, 'closed=' + (rot.closedPeriodId || '-') + ', archived=' + rot.archivedCount + ', new=' + rot.newPeriod.periodId);
  return {
    ok: true,
    closedPeriodId: rot.closedPeriodId,
    archivedCount: rot.archivedCount,
    newPeriod: rot.newPeriod
  };
}

function clampEffectiveAtBackend(rawIso, nowDate) {
  const nowMs = nowDate.getTime();
  const parsedIso = toIsoSafe(rawIso);
  if (!parsedIso) return nowDate.toISOString();
  const ms = Date.parse(parsedIso);
  if (!isFinite(ms)) return nowDate.toISOString();
  // Cegah clock skew HP > 10 menit ke depan atau backdate > 365 hari
  if (ms > nowMs + 10 * 60000) return nowDate.toISOString();
  if (ms < nowMs - 365 * 86400000) return nowDate.toISOString();
  return new Date(ms).toISOString();
}

function mutationRowToObj(hdr, row) {
  const idx = (name, fb) => findHeaderCol(hdr, name, fb);
  return {
    mutId: String(row[idx('mutId', 0)] || ''),
    periodId: String(row[idx('periodId', 1)] || ''),
    sheetName: String(row[idx('sheetName', 2)] || ''),
    type: String(row[idx('type', 3)] || '').toUpperCase(),
    code: String(row[idx('code', 4)] || ''),
    name: String(row[idx('name', 5)] || ''),
    spek: String(row[idx('spek', 6)] || ''),
    unit: String(row[idx('unit', 7)] || ''),
    kategori: String(row[idx('kategori', 8)] || ''),
    batch: String(row[idx('batch', 9)] || ''),
    fromLokasi: String(row[idx('fromLokasi', 10)] || ''),
    toLokasi: String(row[idx('toLokasi', 11)] || ''),
    qty: Number(row[idx('qty', 12)]) || 0,
    refNo: String(row[idx('refNo', 13)] || ''),
    reason: String(row[idx('reason', 14)] || ''),
    note: String(row[idx('note', 15)] || ''),
    status: String(row[idx('status', 16)] || 'ACTIVE').toUpperCase(),
    createdAt: toIsoSafe(row[idx('createdAt', 17)]),
    createdBy: String(row[idx('createdBy', 18)] || ''),
    effectiveAt: toIsoSafe(row[idx('effectiveAt', 19)]),
    voidedAt: toIsoSafe(row[idx('voidedAt', 20)]),
    voidedBy: String(row[idx('voidedBy', 21)] || ''),
    voidReason: String(row[idx('voidReason', 22)] || '')
  };
}

function handlePushMutations(body, auth) {
  if (!body.sheetName) return { ok: false, error: 'sheetName wajib diisi' };
  const sName = safeSheetName(body.sheetName);
  if (isReservedSheetName(sName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const rawList = Array.isArray(body.entries) ? body.entries.slice(0, MUT_MAX_PUSH) : [];
  const activePer = ensureActivePeriodBackend(sName, auth.username);
  if (!rawList.length) {
    return { ok: true, periodId: activePer.periodId, accepted: [], rejected: [], rejectReasons: {}, mutVer: getMutCacheVer(sName) };
  }

  const mutSh = getOrCreateSheet(MUTATIONS_SHEET, MUTATION_HEADERS);
  const existingIds = {};
  if (mutSh.getLastRow() > 1) {
    const idVals = mutSh.getRange(2, 1, mutSh.getLastRow() - 1, 1).getValues();
    for (let i = 0; i < idVals.length; i++) {
      const id = String(idVals[i][0] || '').trim();
      if (id) existingIds[id] = true;
    }
  }

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const allowedTypes = { IN: true, OUT: true, MOVE: true, REJECT: true };
  const accepted = [];
  const rejected = [];
  const rejectReasons = {};
  const appends = [];
  const createdObjects = [];
  const seenBatch = {};

  // Hitung saldo proyeksi per rak+batch dari Master + _Mutasi aktif agar OUT/REJECT yang membuat saldo minus wajib memilih Alasan
  const binBal = {};
  const mShBal = getSS().getSheetByName(sName);
  const rawMasterBal = mShBal ? sheetToObjects(mShBal) : [];
  const projBalRows = applyPeriodMutationsToMasterBackend(sName, rawMasterBal, activePer.periodId, '');
  projBalRows.forEach(function (r) {
    const k = masterCompositeKey(r['Material Code'], r['Batch'], r['Lokasi']);
    if (k) binBal[k] = Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
  });

  rawList.forEach(function (e) {
    const mutId = String((e && e.mutId) || '').trim();
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(mutId)) {
      rejected.push(mutId || 'invalid');
      rejectReasons[mutId || 'invalid'] = 'ID mutasi tidak valid';
      return;
    }
    if (existingIds[mutId] || seenBatch[mutId]) {
      accepted.push(mutId); // idempotent duplicate
      return;
    }
    seenBatch[mutId] = true;

    const typ = String((e && e.type) || '').trim().toUpperCase();
    const code = String((e && e.code) || '').trim().slice(0, 100);
    const qty = Number(e && e.qty);
    let fromLok = String((e && e.fromLokasi) || '').trim().slice(0, 100);
    let toLok = String((e && e.toLokasi) || '').trim().slice(0, 100);

    if (!allowedTypes[typ]) {
      rejected.push(mutId);
      rejectReasons[mutId] = 'Jenis mutasi harus IN, OUT, MOVE, atau REJECT';
      return;
    }
    if (!code) {
      rejected.push(mutId);
      rejectReasons[mutId] = 'Material Code wajib diisi';
      return;
    }
    if (!isFinite(qty) || qty <= 0) {
      rejected.push(mutId);
      rejectReasons[mutId] = 'Qty mutasi harus lebih besar dari 0';
      return;
    }
    if (typ === 'IN') {
      if (!toLok && fromLok) { toLok = fromLok; fromLok = ''; }
      if (!toLok) { rejected.push(mutId); rejectReasons[mutId] = 'Lokasi tujuan wajib diisi untuk Barang Masuk'; return; }
      fromLok = '';
    } else if (typ === 'OUT' || typ === 'REJECT') {
      if (!fromLok && toLok) { fromLok = toLok; toLok = ''; }
      if (!fromLok) { rejected.push(mutId); rejectReasons[mutId] = 'Lokasi asal wajib diisi'; return; }
      toLok = '';
    } else if (typ === 'MOVE') {
      if (!fromLok || !toLok) { rejected.push(mutId); rejectReasons[mutId] = 'Lokasi asal dan tujuan wajib diisi untuk Pindah Rak'; return; }
      if (normKeyText(fromLok) === normKeyText(toLok)) { rejected.push(mutId); rejectReasons[mutId] = 'Lokasi asal dan tujuan tidak boleh sama'; return; }
    }

    const periodId = String(activePer.periodId);
    const effIso = clampEffectiveAtBackend(e.effectiveAt || e.createdAt, nowDate);
    const name = String(e.name || '').trim().slice(0, 200);
    const spek = String(e.spek || '').trim().slice(0, 200);
    const unit = String(e.unit || '').trim().slice(0, 30);
    const kategori = String(e.kategori || '').trim().slice(0, 80);
    const batch = String(e.batch || '').trim().slice(0, 100);
    const refNo = String(e.refNo || '').trim().slice(0, 80);
    const reason = String(e.reason || '').trim().slice(0, 120);
    const note = String(e.note || '').trim().slice(0, 250);
    const actor = String((auth && auth.username) || e.createdBy || '');

    if (typ === 'OUT' || typ === 'REJECT') {
      const bk = masterCompositeKey(code, batch, fromLok);
      const curQty = (bk && Object.prototype.hasOwnProperty.call(binBal, bk)) ? binBal[bk] : 0;
      const afterQty = curQty - qty;
      if (afterQty < 0 && !reason) {
        rejected.push(mutId);
        rejectReasons[mutId] = 'REASON_REQUIRED: Alasan wajib diisi karena stok rak menjadi minus (' + afterQty + ')';
        return;
      }
      if (bk) binBal[bk] = afterQty;
    } else if (typ === 'IN') {
      const bkTo = masterCompositeKey(code, batch, toLok);
      if (bkTo) binBal[bkTo] = (Object.prototype.hasOwnProperty.call(binBal, bkTo) ? binBal[bkTo] : 0) + qty;
    } else if (typ === 'MOVE') {
      const bkFrom = masterCompositeKey(code, batch, fromLok);
      const bkTo = masterCompositeKey(code, batch, toLok);
      if (bkFrom) binBal[bkFrom] = (Object.prototype.hasOwnProperty.call(binBal, bkFrom) ? binBal[bkFrom] : 0) - qty;
      if (bkTo) binBal[bkTo] = (Object.prototype.hasOwnProperty.call(binBal, bkTo) ? binBal[bkTo] : 0) + qty;
    }

    appends.push([
      mutId,
      periodId,
      sanitizeCell(sName),
      typ,
      sanitizeCell(code),
      sanitizeCell(name),
      sanitizeCell(spek),
      sanitizeCell(unit),
      sanitizeCell(kategori),
      sanitizeCell(batch),
      sanitizeCell(fromLok),
      sanitizeCell(toLok),
      qty,
      sanitizeCell(refNo),
      sanitizeCell(reason),
      sanitizeCell(note),
      'ACTIVE',
      nowIso,
      actor,
      effIso,
      '',
      '',
      ''
    ]);
    createdObjects.push({
      mutId: mutId, periodId: periodId, sheetName: sName, type: typ, code: code,
      name: name, spek: spek, unit: unit, kategori: kategori, batch: batch,
      fromLokasi: fromLok, toLokasi: toLok, qty: qty, refNo: refNo, reason: reason, note: note,
      status: 'ACTIVE', createdAt: nowIso, createdBy: actor, effectiveAt: effIso,
      voidedAt: '', voidedBy: '', voidReason: ''
    });
    accepted.push(mutId);
  });

  if (appends.length) {
    const startRow = Math.max(2, mutSh.getLastRow() + 1);
    mutSh.getRange(startRow, 1, appends.length, 12).setNumberFormat('@');
    mutSh.getRange(startRow, 13, appends.length, 1).setNumberFormat('#,##0.##');
    mutSh.getRange(startRow, 14, appends.length, 10).setNumberFormat('@');
    mutSh.getRange(startRow, 1, appends.length, MUTATION_HEADERS.length).setValues(appends);
    bumpMutCacheVer(sName);
    appendAuditLog(auth, 'pushMutations', sName, 'count=' + appends.length + ', period=' + activePer.periodId);
  }

  return {
    ok: true,
    periodId: activePer.periodId,
    accepted: accepted,
    rejected: rejected,
    rejectReasons: rejectReasons,
    mutations: createdObjects,
    mutVer: getMutCacheVer(sName)
  };
}

function handleVoidMutation(body, auth) {
  const mutId = String(body.mutId || '').trim();
  if (!mutId) return { ok: false, error: 'mutId wajib diisi' };
  const reason = String(body.voidReason || body.reason || 'Dibatalkan operator').trim().slice(0, 160);
  const mutSh = getSS().getSheetByName(MUTATIONS_SHEET);
  if (!mutSh || mutSh.getLastRow() < 2) return { ok: false, code: 'NOT_FOUND', error: 'Mutasi tidak ditemukan' };

  const data = mutSh.getDataRange().getValues();
  const hdr = data[0] || MUTATION_HEADERS;
  const iId = findHeaderCol(hdr, 'mutId', 0);
  const iSh = findHeaderCol(hdr, 'sheetName', 2);
  const iSt = findHeaderCol(hdr, 'status', 16);
  const iCa = findHeaderCol(hdr, 'createdAt', 17);
  const iCb = findHeaderCol(hdr, 'createdBy', 18);
  const iEff = findHeaderCol(hdr, 'effectiveAt', 19);
  const iVa = findHeaderCol(hdr, 'voidedAt', 20);
  const iVb = findHeaderCol(hdr, 'voidedBy', 21);
  const iVr = findHeaderCol(hdr, 'voidReason', 22);

  for (let r = 1; r < data.length; r++) {
    if (String(data[r][iId] || '').trim() === mutId) {
      const curSt = String(data[r][iSt] || 'ACTIVE').toUpperCase();
      const creator = String(data[r][iCb] || '').trim();
      const sName = String(data[r][iSh] || '').trim();
      if (auth.role !== 'admin' && creator.toLowerCase() !== String(auth.username || '').toLowerCase()) {
        return { ok: false, code: 'FORBIDDEN', error: 'Hanya pembuat mutasi atau Admin yang dapat membatalkan.' };
      }
      if (curSt === 'VOID') {
        return { ok: true, already: true, mutId: mutId, voidedAt: toIsoSafe(data[r][iVa]), voidedBy: String(data[r][iVb] || '') };
      }
      // Tolak pembatalan bila masih ada sesi STO aktif (draft/shared) pada gudang tersebut yang cut-off-nya >= waktu mutasi ini
      const sessSh = getSS().getSheetByName(SESSIONS_SHEET);
      if (sessSh && sessSh.getLastRow() > 1) {
        const sHdr = sessSh.getRange(1, 1, 1, Math.min(SESSION_BASE_COLS, sessSh.getLastColumn())).getValues()[0];
        const sIdxSh = findHeaderCol(sHdr, 'sheetName', 1);
        const sIdxSt = findHeaderCol(sHdr, 'status', 2);
        const sIdxDc = findHeaderCol(sHdr, 'docConfig', 3);
        const sBase = sessSh.getRange(2, 1, sessSh.getLastRow() - 1, sHdr.length).getValues();
        const mutEffMs = Date.parse(toIsoSafe(data[r][iEff]) || toIsoSafe(data[r][iCa]) || '') || 0;
        const targetWh = safeSheetName(sName);
        for (let si = 0; si < sBase.length; si++) {
          const srSt = String(sBase[si][sIdxSt] || '');
          if (srSt !== 'draft' && srSt !== 'shared') continue;
          if (safeSheetName(sBase[si][sIdxSh]) !== targetWh) continue;
          let dc = {};
          try { dc = JSON.parse(sBase[si][sIdxDc] || '{}'); } catch (e) {}
          const cutMs = dc.cutOffAt ? Date.parse(toIsoSafe(dc.cutOffAt) || dc.cutOffAt) : Infinity;
          if (!isFinite(cutMs) || cutMs >= mutEffMs) {
            return { ok: false, code: 'ACTIVE_STO_EXISTS', error: 'Tidak dapat membatalkan mutasi karena masih ada sesi STO aktif yang mencakup waktu transaksi ini.' };
          }
        }
      }
      const now = new Date().toISOString();
      const rowNum = r + 1;
      mutSh.getRange(rowNum, iSt + 1).setValue('VOID');
      mutSh.getRange(rowNum, iVa + 1).setValue(now);
      mutSh.getRange(rowNum, iVb + 1).setValue(auth.username);
      mutSh.getRange(rowNum, iVr + 1).setValue(sanitizeCell(reason));
      bumpMutCacheVer(sName);
      appendAuditLog(auth, 'voidMutation', sName || mutId, 'mutId=' + mutId + ', reason=' + reason);
      return { ok: true, mutId: mutId, voidedAt: now, voidedBy: auth.username, voidReason: reason, mutVer: getMutCacheVer(sName) };
    }
  }
  return { ok: false, code: 'NOT_FOUND', error: 'Mutasi tidak ditemukan' };
}

function handleListMutations(body) {
  const sName = body.sheetName ? safeSheetName(body.sheetName) : '';
  if (sName && isReservedSheetName(sName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const periods = sName ? readPeriodsList(sName) : [];
  const activePer = periods.find(p => p.status === 'OPEN') || null;
  let targetPeriodId = body.periodId ? String(body.periodId).trim() : '';
  if (!targetPeriodId && body.activeOnly && activePer) {
    targetPeriodId = activePer.periodId;
  }
  const typeFilter = body.type ? String(body.type).trim().toUpperCase() : '';
  const statusFilter = body.status ? String(body.status).trim().toUpperCase() : 'ALL';
  const includeArchive = !!body.includeArchive;
  const maxLimit = Math.min(5000, Math.max(1, Number(body.limit) || 2000));

  const collectFromSheet = (shObj) => {
    const out = [];
    if (!shObj || shObj.getLastRow() < 2) return out;
    const data = shObj.getDataRange().getValues();
    const hdr = data[0] || MUTATION_HEADERS;
    for (let r = 1; r < data.length; r++) {
      const m = mutationRowToObj(hdr, data[r]);
      if (!m.mutId) continue;
      if (sName && m.sheetName !== sName) continue;
      if (targetPeriodId && m.periodId !== targetPeriodId) continue;
      if (typeFilter && m.type !== typeFilter) continue;
      if (statusFilter !== 'ALL' && m.status !== statusFilter) continue;
      out.push(m);
    }
    return out;
  };

  let items = collectFromSheet(getSS().getSheetByName(MUTATIONS_SHEET));
  if (includeArchive) {
    items = items.concat(collectFromSheet(getSS().getSheetByName(ARCHIVE_SHEET)));
  }
  items.sort((a, b) => (Date.parse(b.effectiveAt || b.createdAt) || 0) - (Date.parse(a.effectiveAt || a.createdAt) || 0));
  const total = items.length;
  const truncated = items.length > maxLimit;
  if (truncated) items = items.slice(0, maxLimit);

  return {
    ok: true,
    mutations: items,
    total: total,
    totalAvailable: total,
    truncated: truncated,
    activePeriod: activePer,
    mutVer: sName ? getMutCacheVer(sName) : '0'
  };
}

function handleGetMutationSummary(body) {
  const sName = body.sheetName ? safeSheetName(body.sheetName) : '';
  if (sName && isReservedSheetName(sName)) {
    return { ok: false, code: 'FORBIDDEN', error: RESERVED_SHEET_ERROR };
  }
  const periods = sName ? readPeriodsList(sName) : [];
  const activePer = periods.find(p => p.status === 'OPEN') || null;
  const tz = getSpreadsheetTz();
  const todayStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const res = handleListMutations({ sheetName: sName, periodId: activePer ? activePer.periodId : '', status: 'ACTIVE', limit: 5000 });
  const list = res.mutations || [];
  let inQty = 0, outQty = 0, moveQty = 0, rejectQty = 0, todayCount = 0;
  list.forEach(m => {
    if (m.type === 'IN') inQty += m.qty;
    else if (m.type === 'OUT') outQty += m.qty;
    else if (m.type === 'MOVE') moveQty += m.qty;
    else if (m.type === 'REJECT') rejectQty += m.qty;
    const iso = m.effectiveAt || m.createdAt;
    if (iso) {
      try {
        if (Utilities.formatDate(new Date(iso), tz, 'yyyy-MM-dd') === todayStr) todayCount++;
      } catch (e) {}
    }
  });
  return {
    ok: true,
    sheetName: sName,
    activePeriod: activePer,
    mutVer: res.mutVer,
    summary: {
      totalActive: list.length,
      todayCount: todayCount,
      inQty: inQty,
      outQty: outQty,
      moveQty: moveQty,
      rejectQty: rejectQty
    }
  };
}
