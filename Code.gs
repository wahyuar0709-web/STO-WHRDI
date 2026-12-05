/**
 * ============================================================
 *  RDI-STO — Backend Google Apps Script v4.0 (file utuh: Code.gs)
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
 *        - Output tabel STO siap baca di sheet _Ringkasan_STO (rekap per sesi) & _Hasil_STO (detail per item)
 *          otomatis dibuat/diperbarui saat sesi final (mandiri maupun Sesi Bersama).
 *        - Perbaikan bug crash upsertMaster mode 'replace' saat sheet hanya memiliki 1 baris data.
 *        - Format teks '@' wajib pada kolom kode/batch/lokasi/tanggal master agar nol depan tidak hilang,
 *          serta format angka '#,##0.##' pada kolom stok/selisih.
 *        - Header overflow _Sessions (dataJson_2..dataJson_5) diberi nama resmi & dibaca dinamis.
 *        - Hapus sesi (adminDeleteSession) membersihkan juga baris terkait di _Ringkasan_STO, _Hasil_STO, _Counts.
 *        - Pembersihan token kadaluarsa otomatis saat login & penataan visual header + freeze baris 1.
 *        - Utilitas ADMIN_rapikanSpreadsheet() untuk merapikan sheet lama & mengisi _Ringkasan_STO/_Hasil_STO historis.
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
 *    adminListUsers | adminAddUser | adminSetActive | adminDeleteSession | adminGetAuditLog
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
const CONFIG_SHEET = '_Config';
const USERS_SHEET = '_Users';
const TOKENS_SHEET = '_Tokens';
const AUDIT_SHEET = '_AuditLog';
const MASTER_PREFIX = '';
const LOCK_TIMEOUT_MS = 10000;          // < CLOUD_TIMEOUT_MS klien (15 dtk) supaya BUSY terkirim sebelum klien menyerah
const SHEET_CELL_CHUNK = 48000;         // batas aman 1 sel Google Sheets (< 50.000 karakter)
const DATAJSON_MAX_CHUNKS = 5;          // 1 kolom utama (dataJson) + 4 kolom overflow = maks 240.000 karakter
const DATAJSON_MAX_CHARS = SHEET_CELL_CHUNK * DATAJSON_MAX_CHUNKS; // 240.000 karakter
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // token expire 24 jam sejak login
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCKOUT_SECONDS = 300;      // 5 menit
const USER_HEADERS = ['username', 'passwordHash', 'salt', 'role', 'active', 'createdAt'];
const TOKEN_HEADERS = ['token', 'username', 'role', 'createdAt'];
const CONFIG_HEADERS = ['key', 'value', 'updatedAt', 'updatedBy'];
const AUDIT_HEADERS = ['timestamp', 'actor', 'role', 'action', 'target', 'summary'];

// Aksi yang HANYA membaca: tidak butuh kunci global (tidak antre di belakang autosave operator lain).
const READ_ACTIONS = [
  'getMaster', 'load', 'loadSession', 'listGroupSessions', 'listActiveSessions', 'getTrend',
  'getTemplate', 'validateStructure', 'listAccounts', 'adminListUsers',
  'adminGetAuditLog', 'getConfig', 'sharedList', 'sharedPull'
];

// Aksi yang wajib role 'admin' selain prefix 'admin*'
const ADMIN_ONLY_ACTIONS = ['upsertMaster', 'createAccount'];

// Template header standar yang WAJIB
const MASTER_HEADERS = [
  'Material Code',
  'Material Name',
  'Spesifikasi',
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
        result = handleGetMaster(body);
        break;
      case 'save':
      case 'saveSession':
        result = handleSaveSession(body, auth);
        break;
      case 'load':
      case 'loadSession':
        result = handleLoadSession(body);
        break;
      case 'listGroupSessions':
        result = handleListGroupSessions(body);
        break;
      case 'listActiveSessions':
        result = handleListActiveSessions(body, auth);
        break;
      case 'getTrend':
        result = handleGetTrend(body);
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

function hashPw(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(password) + String(salt));
  return bytes.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0')).join('');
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
        cache.put('tok_' + tokStr, JSON.stringify({ username: out.username, role: out.role, expMs: createdMs + TOKEN_TTL_MS }), 60);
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
  if (!safeCompare(hashPw(password, salt), storedHash)) {
    registerFail();
    return { ok: false, error: 'Username atau password salah' };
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
  tokSh.appendRow([token, canonicalUsername, role, new Date().toISOString()]);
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
  const company = String(body.company || '').trim().slice(0, 120);
  const now = new Date().toISOString();
  const by = (auth && auth.username) || '';

  const sh = getOrCreateSheet(CONFIG_SHEET, CONFIG_HEADERS);
  const rows = [
    ['tolerancePercent', tol, now, by],
    ['blindCount', blindCount ? '1' : '0', now, by],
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

  const cfg = { tolerancePercent: tol, blindCount: blindCount, company: company, compactSession: true, updatedAt: now, updatedBy: by };
  try { CacheService.getScriptCache().put('server_cfg_v2', JSON.stringify(cfg), 300); } catch (e) {}
  appendAuditLog(auth, 'adminSaveConfig', '_Config', 'tol=' + tol + '%; blind=' + (blindCount ? '1' : '0'));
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
  if (password.length < 4) return { ok: false, error: 'Password minimal 4 karakter' };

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
    const tokSh = getOrCreateSheet(TOKENS_SHEET, TOKEN_HEADERS);
    const tokData = tokSh.getDataRange().getValues();
    const tokIdx = tokData[0] || TOKEN_HEADERS;
    const uCol = tokIdx.indexOf('username');
    const tCol = tokIdx.indexOf('token');
    const targetLower = username.toLowerCase();
    const revokedKeys = [];
    for (let r = tokData.length - 1; r >= 1; r--) {
      if (String(tokData[r][uCol]).toLowerCase() === targetLower) {
        const tk = tokData[r][tCol];
        if (tk) revokedKeys.push('tok_' + String(tk));
        safeDeleteRow(tokSh, r + 1);
      }
    }
    if (revokedKeys.length) {
      try {
        const cache = CacheService.getScriptCache();
        for (let k = 0; k < revokedKeys.length; k += 100) cache.removeAll(revokedKeys.slice(k, k + 100));
      } catch (e) {}
    }
  }
  appendAuditLog(auth, 'adminSetActive', username, 'active=' + active);
  return { ok: true };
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
    message: 'RDI-STO v' + BACKEND_VERSION + ' backend aktif',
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
const BACKEND_VERSION = '4.0';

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
  const reqTextCols = ['Material Code', 'Material Name', 'Lokasi', 'Unit'];

  // Cek setiap kolom wajib (nilai 0 valid utk Stok Inventory & kode/lokasi numerik)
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
  CONFIG_SHEET, USERS_SHEET, TOKENS_SHEET, AUDIT_SHEET, '_Counts'
];

function handleCreateAccount(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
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
    .filter(name => RESERVED_SHEETS.indexOf(name) === -1)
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
  if (/^[=+\-@]/.test(val)) {
    return "'" + val; // prefix apostrof -> dipaksa jadi teks di Sheets
  }
  return val;
}

function normKeyText(v) {
  let s = String(v === undefined || v === null ? '' : v).trim();
  if (/^'[=+\-@]/.test(s)) s = s.slice(1);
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
  const rows = body.rows || [];

  if (!rows.length) return { ok: true, upserted: 0, updated: 0, inserted: 0 };

  // Validasi struktur selalu wajib (tanpa celah bypass)
  const validation = handleValidateStructure(body);
  if (!validation.ok) {
    return {
      ok: false,
      error: 'Data tidak valid. Perbaiki error berikut: ' + validation.errors.join('; '),
      validation: validation
    };
  }

  const sh = getOrCreateSheet(sheetName, MASTER_HEADERS);
  const existing = sh.getDataRange().getValues();
  const headers = existing.length ? existing[0] : MASTER_HEADERS;
  const codeIdx = headers.indexOf('Material Code');
  const batchIdx = headers.indexOf('Batch');
  const lokIdx = headers.indexOf('Lokasi');
  if (codeIdx === -1) {
    return { ok: false, error: 'Header kolom "Material Code" tidak ditemukan di sheet ' + sheetName };
  }

  const mode = (body.mode === 'replace') ? 'replace' : 'upsert';
  const trimCols = { 'Material Code': true, 'Batch': true, 'Lokasi': true, 'Unit': true };
  const mapRow = (r) => headers.map(h => {
    const raw = r[h] !== undefined ? r[h] : '';
    const cleaned = (trimCols[h] && typeof raw === 'string') ? raw.trim() : raw;
    return sanitizeCell(cleaned);
  });

  const now = new Date().toISOString();

  if (mode === 'replace') {
    const removedCount = Math.max(0, existing.length - 1);
    const deduped = [];
    const seenReplace = {};
    rows.forEach(r => {
      const rowArr = mapRow(r);
      const k = masterCompositeKey(r['Material Code'], r['Batch'], r['Lokasi']);
      if (k && seenReplace.hasOwnProperty(k)) {
        deduped[seenReplace[k]] = rowArr;
      } else {
        if (k) seenReplace[k] = deduped.length;
        deduped.push(rowArr);
      }
    });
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
    appendAuditLog(auth, 'upsertMaster:replace', sheetName, 'removed=' + removedCount + ', inserted=' + deduped.length);
    return {
      ok: true,
      mode: 'replace',
      upserted: deduped.length,
      updated: 0,
      inserted: deduped.length,
      removed: removedCount,
      sheetName: sheetName,
      timestamp: now
    };
  }

  // Kunci komposit: Material Code + Batch + Lokasi (mendukung multi-batch & multi-rak)
  const indexByKey = {}; // key -> index di array existing (1-based)
  for (let i = 1; i < existing.length; i++) {
    const k = masterCompositeKey(
      existing[i][codeIdx],
      batchIdx >= 0 ? existing[i][batchIdx] : '',
      lokIdx >= 0 ? existing[i][lokIdx] : ''
    );
    if (k && !indexByKey.hasOwnProperty(k)) indexByKey[k] = i;
  }

  const toAppend = [];
  const pendingIndexByKey = {};
  let updatedCount = 0;
  let dirtyExisting = false;

  rows.forEach(r => {
    const rowArr = mapRow(r);
    const k = masterCompositeKey(r['Material Code'], r['Batch'], r['Lokasi']);
    if (k && indexByKey.hasOwnProperty(k)) {
      const idx = indexByKey[k];
      existing[idx] = rowArr;
      dirtyExisting = true;
      updatedCount++;
    } else if (k && pendingIndexByKey.hasOwnProperty(k)) {
      toAppend[pendingIndexByKey[k]] = rowArr;
    } else {
      if (k) pendingIndexByKey[k] = toAppend.length;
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

function handleGetMaster(body) {
  const sheetName = safeSheetName(body.sheetName);
  const sh = getSS().getSheetByName(sheetName);
  if (!sh) return { ok: true, rows: [] };
  const allRows = sheetToObjects(sh);

  // Pagination opsional: kalau body.limit tidak dikirim, perilaku lama tetap
  // (kembalikan semua baris) supaya frontend yang belum update tidak berubah.
  if (body.limit) {
    const offset = Math.max(0, Number(body.offset) || 0);
    const limit = Math.max(1, Number(body.limit));
    return { ok: true, rows: allRows.slice(offset, offset + limit), total: allRows.length, offset, limit };
  }
  return { ok: true, rows: allRows, total: allRows.length };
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
  if (!sh || sh.getLastRow() < 2) return { ok: false, error: 'Sesi tidak ditemukan' };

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
  return { ok: false, error: 'Sesi tidak ditemukan' };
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

function splitDataJson(str) {
  const s = String(str || '');
  const chunks = [];
  for (let i = 0; i < DATAJSON_MAX_CHUNKS; i++) {
    const start = i * SHEET_CELL_CHUNK;
    chunks.push(start < s.length ? s.slice(start, start + SHEET_CELL_CHUNK) : '');
  }
  return chunks;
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
  const sh = getOrCreateSheet(SESSIONS_SHEET, SESSION_HEADERS);
  const sessHeaders = ensureSessionHeaders(sh);
  const sessionId = body.sessionId || Utilities.getUuid();
  const sheetName = safeSheetName(body.sheetName);
  const status = (body.status === 'final') ? 'final' : 'draft';
  const cfg = getServerConfig();
  const rawDocCfg = (body.docConfig && typeof body.docConfig === 'object') ? body.docConfig : {};
  const dataJson = (typeof body.dataJson === 'string') ? body.dataJson : JSON.stringify(body.dataJson || []);
  const operator = (auth && auth.username) || body.operator || '';
  const groupId = body.groupId || '';
  const area = body.area || '';
  const samplingType = body.samplingType || rawDocCfg.samplingType || 'manual';
  const cloudSynced = body.cloudSynced ? 'yes' : 'no';
  const now = new Date().toISOString();

  // Batas 5 kolom Google Sheets (5 x 48.000 = 240.000 karakter). Tolak dengan pesan jelas bila terlampaui.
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
  if (rawDocCfg.samplingPercent !== undefined) docConfigObj.samplingPercent = Number(rawDocCfg.samplingPercent) || 0;
  if (rawDocCfg.totalMasterCount !== undefined) docConfigObj.totalMasterCount = Number(rawDocCfg.totalMasterCount) || 0;
  if (status === 'final') docConfigObj.finishedAt = now;
  const docConfig = JSON.stringify(docConfigObj);

  const chunks = splitDataJson(dataJson);
  const rowValues = [
    sessionId, sheetName, status, docConfig, chunks[0], operator,
    groupId, area, samplingType, cloudSynced, now,
    chunks[1], chunks[2], chunks[3], chunks[4]
  ];

  if (rowIdx > 0) {
    sh.getRange(rowIdx, 1, 1, rowValues.length).setValues([rowValues]);
    if (idxUpdatedAt >= 0 && idxUpdatedAt !== 10) sh.getRange(rowIdx, idxUpdatedAt + 1).setValue(now);
  } else {
    sh.appendRow(rowValues);
    if (idxUpdatedAt >= 0 && idxUpdatedAt !== 10) sh.getRange(sh.getLastRow(), idxUpdatedAt + 1).setValue(now);
  }

  if (status === 'final') {
    const unpackedRows = unpackSessionRows(dataJson);
    syncReadableSessionOutputs(sessionId, sheetName, 'final', docConfigObj, unpackedRows, now);
    appendAuditLog(auth, 'saveSession:final', sheetName, 'sessionId=' + sessionId + ', tol=' + sessionTol + '%');
  }

  return {
    ok: true,
    sessionId: sessionId,
    cloudSynced: cloudSynced === 'yes',
    savedAt: now,
    docConfig: docConfigObj
  };
}

function extractSessionParticipants(rows, fallbackOp) {
  const seen = {};
  const names = [];
  let maxRowTs = '';
  (Array.isArray(rows) ? rows : []).forEach(r => {
    if (!r) return;
    if (r.countedAt) {
      const iso = toIsoSafe(r.countedAt);
      if (iso && (!maxRowTs || iso > maxRowTs)) maxRowTs = iso;
    }
    if (Array.isArray(r.operators)) {
      r.operators.forEach(o => {
        const nm = String((o && o.op) || '').trim();
        if (nm && !seen[nm.toLowerCase()]) { seen[nm.toLowerCase()] = true; names.push(nm); }
        if (o && o.ts) {
          const oIso = toIsoSafe(o.ts);
          if (oIso && (!maxRowTs || oIso > maxRowTs)) maxRowTs = oIso;
        }
      });
    }
    if (r.countedBy) {
      String(r.countedBy).split(',').forEach(part => {
        const nm = part.trim();
        if (nm && !seen[nm.toLowerCase()]) { seen[nm.toLowerCase()] = true; names.push(nm); }
      });
    }
  });
  if (!names.length && fallbackOp) names.push(String(fallbackOp).trim());
  return { participants: names, lastCountAt: maxRowTs };
}

function handleLoadSession(body) {
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh) return { ok: false, error: 'Belum ada sesi tersimpan' };

  const sessionId = body.sessionId;
  const data = sh.getDataRange().getValues();
  const headers = data[0] || SESSION_HEADERS;
  const idxSessionId = findHeaderCol(headers, 'sessionId', 0);
  const idxSheetName = findHeaderCol(headers, 'sheetName', 1);
  const idxStatus = findHeaderCol(headers, 'status', 2);
  const idxDocConfig = findHeaderCol(headers, 'docConfig', 3);
  const idxDataJson = findHeaderCol(headers, 'dataJson', 4);
  const idxOperator = findHeaderCol(headers, 'operator', 5);
  const idxUpdatedAt = findHeaderCol(headers, 'updatedAt', 10);
  const idxCloudSynced = findHeaderCol(headers, 'cloudSynced', 9);
  const serverTol = getServerConfig().tolerancePercent;

  for (let i = 1; i < data.length; i++) {
    if (data[i][idxSessionId] === sessionId) {
      const sheetName = String(data[i][idxSheetName] || '');
      const st = String(data[i][idxStatus] || 'final');
      const op = String(data[i][idxOperator] || '');
      let docConfig = {};
      let rows = [];
      try { docConfig = JSON.parse(data[i][idxDocConfig] || '{}'); } catch (e) {}
      const sessionTol = resolveTolerance(docConfig.tolerancePercent, serverTol);
      if (st === 'shared') {
        try {
          let baseRows = null;
          if (docConfig && docConfig.hasBaseline) {
            const parsedBase = unpackSessionRows(readDataJson(data[i], idxDataJson, headers) || '[]');
            if (Array.isArray(parsedBase) && parsedBase.length) baseRows = parsedBase;
          }
          rows = shBuildAuthoritativeRows(sheetName, sessionId, sessionTol, baseRows);
        } catch (e) { rows = []; }
      } else {
        rows = unpackSessionRows(readDataJson(data[i], idxDataJson, headers) || '[]');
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
      const resolvedUpdatedAt = partInfo.lastCountAt || toIsoSafe(data[i][idxUpdatedAt]) || toIsoSafe(docConfig.finishedAt) || toIsoSafe(docConfig.cutOffAt) || '';
      return {
        ok: true,
        sessionId: sessionId,
        sheetName: sheetName,
        status: st,
        operator: op,
        participants: mergedParticipants,
        docConfig: docConfig,
        rows: rows,
        stats: computeSessionStats(rows, sessionTol),
        cloudSynced: data[i][idxCloudSynced] === 'yes',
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

function rowGroupKeyBackend(r) {
  const c = normKeyText(r && (r['Material Code'] !== undefined ? r['Material Code'] : r.kode));
  const b = normKeyText(r && (r['Batch'] !== undefined ? r['Batch'] : r.batch));
  return c + '\u0001' + b;
}

function hasStokValBackend(v) {
  return v !== null && v !== undefined && v !== '';
}

// Diselaraskan dengan evalUnits() di frontend: grup yang disentuh Mode Jalan/Sesi Bersama (walk=true)
// dinilai sebagai SATU unit per kode+batch (total semua lokasi); baris lain dinilai per baris.
function computeSessionStats(rows, tolerancePercent) {
  rows = Array.isArray(rows) ? rows : [];
  const tol = resolveTolerance(tolerancePercent, DEFAULT_TOLERANCE_PERCENT);
  const gm = {};
  rows.forEach(r => {
    const k = rowGroupKeyBackend(r);
    if (!gm[k]) gm[k] = { key: k, rows: [], sistem: 0, fisik: 0, counted: false, walk: false };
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
    const k = rowGroupKeyBackend(r);
    const g = gm[k];
    if (g && g.walk) {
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
    total: units.length, pending: 0, match: 0, over: 0, short: 0,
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
function handleListGroupSessions(body) {
  const groupId = body.groupId;
  if (!groupId) return { ok: false, error: 'groupId wajib diisi' };

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh) return { ok: true, sessions: [] };

  const data = sh.getDataRange().getValues();
  const headers = data[0] || SESSION_HEADERS;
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

  const serverTol = getServerConfig().tolerancePercent;
  const activeOnly = !!body.activeOnly;
  const sessions = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (row[gCol] !== groupId) continue;
    const st = row[stCol];
    if (activeOnly && st !== 'draft' && st !== 'shared') continue;
    if (st === 'aborted') continue;
    let docCfg = {};
    try { docCfg = JSON.parse(row[dcCol] || '{}'); } catch (e) {}
    const sessionTol = resolveTolerance(docCfg.tolerancePercent, serverTol);
    let rows = [];
    if (st === 'shared') {
      try {
        let baseRows = null;
        if (docCfg && docCfg.hasBaseline) {
          const parsedBase = unpackSessionRows(readDataJson(row, djCol, headers) || '[]');
          if (Array.isArray(parsedBase) && parsedBase.length) baseRows = parsedBase;
        }
        rows = shBuildAuthoritativeRows(row[shCol], row[sidCol], sessionTol, baseRows);
      } catch (e) { rows = []; }
    } else {
      rows = unpackSessionRows(readDataJson(row, djCol, headers) || '[]');
    }
    const partInfo = extractSessionParticipants(rows, row[opCol]);
    const resolvedUpdatedAt = (st === 'shared' ? partInfo.lastCountAt : '') || toIsoSafe(row[uCol]) || toIsoSafe(docCfg.finishedAt) || toIsoSafe(docCfg.cutOffAt) || '';
    sessions.push({
      sessionId: row[sidCol],
      sheetName: row[shCol],
      status: st,
      operator: row[opCol],
      participants: partInfo.participants,
      area: row[arCol],
      updatedAt: resolvedUpdatedAt,
      cloudSynced: row[csCol] === 'yes',
      docConfig: docCfg,
      stats: computeSessionStats(rows, sessionTol)
    });
  }

  sessions.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { ok: true, sessions: sessions };
}

function handleListActiveSessions(body, auth) {
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return { ok: true, sessions: [] };

  const data = sh.getDataRange().getValues();
  const headers = data[0] || SESSION_HEADERS;
  const sidCol = findHeaderCol(headers, 'sessionId', 0);
  const shCol = findHeaderCol(headers, 'sheetName', 1);
  const stCol = findHeaderCol(headers, 'status', 2);
  const dcCol = findHeaderCol(headers, 'docConfig', 3);
  const djCol = findHeaderCol(headers, 'dataJson', 4);
  const opCol = findHeaderCol(headers, 'operator', 5);
  const arCol = findHeaderCol(headers, 'area', 7);
  const csCol = findHeaderCol(headers, 'cloudSynced', 9);
  const uCol = findHeaderCol(headers, 'updatedAt', SESSION_HEADERS.indexOf('updatedAt'));

  const filterSheet = body.sheetName ? String(body.sheetName) : '';
  const isAdmin = !!(auth && auth.role === 'admin');
  const myLow = String((auth && auth.username) || '').toLowerCase();
  const serverTol = getServerConfig().tolerancePercent;
  const sessions = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const st = String(row[stCol] || '');
    if (st !== 'draft' && st !== 'shared') continue;
    const sheetName = String(row[shCol] || '');
    if (filterSheet && sheetName !== filterSheet) continue;
    const op = String(row[opCol] || '');
    if (!isAdmin && st === 'draft' && myLow && op.toLowerCase() !== myLow) continue;

    let docCfg = {};
    try { docCfg = JSON.parse(row[dcCol] || '{}'); } catch (e) {}
    const sessionTol = resolveTolerance(docCfg.tolerancePercent, serverTol);
    let rows = [];
    if (st === 'shared') {
      try {
        let baseRows = null;
        if (docCfg && docCfg.hasBaseline) {
          const parsedBase = unpackSessionRows(readDataJson(row, djCol, headers) || '[]');
          if (Array.isArray(parsedBase) && parsedBase.length) baseRows = parsedBase;
        }
        rows = shBuildAuthoritativeRows(sheetName, row[sidCol], sessionTol, baseRows);
      } catch (e) { rows = []; }
    } else {
      rows = unpackSessionRows(readDataJson(row, djCol, headers) || '[]');
    }

    const partInfo = extractSessionParticipants(rows, op);
    const pres = st === 'shared' ? shPresence(row[sidCol], null) : [];
    const activeOps = pres.filter(p => p.ago < 90).map(p => p.u);
    const allParticipants = partInfo.participants.slice();
    const seenLow = {};
    allParticipants.forEach(n => { seenLow[String(n).toLowerCase()] = true; });
    pres.forEach(p => {
      if (p && p.u && !seenLow[String(p.u).toLowerCase()]) {
        seenLow[String(p.u).toLowerCase()] = true;
        allParticipants.push(p.u);
      }
    });
    const resolvedUpdatedAt = partInfo.lastCountAt || toIsoSafe(row[uCol]) || toIsoSafe(docCfg.cutOffAt) || '';

    sessions.push({
      sessionId: row[sidCol],
      sheetName: sheetName,
      status: st,
      operator: op,
      participants: allParticipants,
      activeNow: activeOps.length,
      area: row[arCol],
      updatedAt: resolvedUpdatedAt,
      cloudSynced: row[csCol] === 'yes',
      docConfig: docCfg,
      stats: computeSessionStats(rows, sessionTol)
    });
  }

  sessions.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return { ok: true, sessions: sessions };
}

function handleGetTrend(body) {
  const groupId = body.groupId;
  if (!groupId) return { ok: false, error: 'groupId wajib diisi' };

  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh) return { ok: true, trend: [] };

  const data = sh.getDataRange().getValues();
  const headers = data[0] || SESSION_HEADERS;
  const gCol = findHeaderCol(headers, 'groupId', 6);
  const stCol = findHeaderCol(headers, 'status', 2);
  const dcCol = findHeaderCol(headers, 'docConfig', 3);
  const djCol = findHeaderCol(headers, 'dataJson', 4);
  const uCol = findHeaderCol(headers, 'updatedAt', SESSION_HEADERS.indexOf('updatedAt'));
  const serverTol = getServerConfig().tolerancePercent;

  const byDate = {};
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (row[gCol] !== groupId) continue;
    if (row[stCol] === 'aborted') continue;
    let docCfg = {};
    try { docCfg = JSON.parse(row[dcCol] || '{}'); } catch (e) {}
    const sessionTol = resolveTolerance(docCfg.tolerancePercent, serverTol);
    const rows = unpackSessionRows(readDataJson(row, djCol, headers) || '[]');
    const stats = computeSessionStats(rows, sessionTol);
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

// ---- TABEL HASIL STO SIAP BACA (_Ringkasan_STO & _Hasil_STO) ----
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

function mapSamplingTypeId(type) {
  switch (String(type || '').toLowerCase()) {
    case 'shared': return 'Sesi Bersama';
    case 'walk': return 'Mode Jalan';
    case 'all': return 'Semua Item';
    case 'random': return 'Sampling Acak';
    case 'lokasi': return 'Per Lokasi';
    case 'kategori': return 'Per Kategori';
    case 'manual': return 'Manual';
    default: return type ? String(type) : 'Manual';
  }
}

function syncReadableSessionOutputs(sessionId, sheetName, status, docConfigObj, rows, savedAtIso) {
  if (status !== 'final') return;
  try {
    const docCfg = (docConfigObj && typeof docConfigObj === 'object') ? docConfigObj : {};
    const list = Array.isArray(rows) ? rows : [];
    const srvCfg = getServerConfig();
    const tol = resolveTolerance(docCfg.tolerancePercent, srvCfg.tolerancePercent);
    const stats = computeSessionStats(list, tol);
    const partInfo = extractSessionParticipants(list, docCfg.operator || '');
    const finishedDisplay = formatTsLocal(docCfg.finishedAt || savedAtIso || new Date().toISOString());
    const cutOffDisplay = formatTsLocal(docCfg.cutOffAt || '');
    const tipeLabel = mapSamplingTypeId(docCfg.samplingType || 'manual');
    const picText = partInfo.participants.join(', ') || String(docCfg.operator || '');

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
    sumSh.getRange(sumRowNum, 1, 1, SUMMARY_HEADERS.length).setValues([sumRow]);
    sumSh.getRange(sumRowNum, 1).setNumberFormat('@');
    sumSh.getRange(sumRowNum, 2, 1, 5).setNumberFormat('@');
    sumSh.getRange(sumRowNum, 7).setNumberFormat('0.##');
    sumSh.getRange(sumRowNum, 9, 1, 6).setNumberFormat('#,##0');
    sumSh.getRange(sumRowNum, 15).setNumberFormat('0.0');
    sumSh.getRange(sumRowNum, 16).setNumberFormat('@');

    // 2) Tulis detail item di _Hasil_STO (idempotent: hapus baris ID Sesi lama dulu, lalu tulis ulang)
    const resSh = getOrCreateSheet(RESULTS_SHEET, RESULTS_HEADERS);
    if (resSh.getLastRow() < 1 || String(resSh.getRange(1, 1).getValue() || '') !== RESULTS_HEADERS[0]) {
      styleHeaderRow(resSh, RESULTS_HEADERS);
    }
    const resHeaders = resSh.getRange(1, 1, 1, Math.max(RESULTS_HEADERS.length, resSh.getLastColumn())).getValues()[0];
    const resSidCol = findHeaderCol(resHeaders, 'ID Sesi', 1) + 1;
    deleteMatchingRowsSafe(resSh, resSidCol, sessionId);

    if (list.length) {
      // Pre-compute group walk totals selaras dengan buildStoExportRows di frontend
      const gm = {};
      list.forEach(r => {
        const gk = rowGroupKeyBackend(r);
        if (!gm[gk]) gm[gk] = { sistem: 0, fisik: 0, counted: false, walk: false };
        const g = gm[gk];
        g.sistem += Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
        if (hasStokValBackend(r.stokFisik)) {
          g.fisik += Number(r.stokFisik) || 0;
          g.counted = true;
        }
        if (r.walk) g.walk = true;
      });

      const detailRows = list.map(r => {
        const sistem = Number(r.stokSistem !== undefined ? r.stokSistem : r['Stok Inventory']) || 0;
        const gk = rowGroupKeyBackend(r);
        const g = gm[gk];
        const wg = !!(g && g.walk);
        const own = hasStokValBackend(r.stokFisik);
        const hasVal = own || (wg && g.counted);
        const fis = own ? (Number(r.stokFisik) || 0) : 0;
        let selisihVal = '';
        let varPctVal = '';
        let st = 'pending';
        let needRecount = false;
        if (hasVal) {
          const c = wg ? classifyVariance(g.fisik, g.sistem, tol) : classifyVariance(fis, sistem, tol);
          selisihVal = wg ? (fis - sistem) : c.selisih;
          varPctVal = (c.variancePercent !== null && c.variancePercent !== undefined && isFinite(Number(c.variancePercent)))
            ? (Math.round(Number(c.variancePercent) * 10) / 10)
            : '';
          st = c.status;
          needRecount = !!c.needRecount;
        }
        const reasonParts = [];
        if (r.reasonCode) reasonParts.push(String(r.reasonCode).trim());
        if (r.recounted) reasonParts.push(r.recountedBy ? ('Hitung ulang oleh ' + String(r.recountedBy).trim()) : 'Sudah hitung ulang');
        const noteText = r.calcNote ? String(r.calcNote).trim() : (hasVal && !own ? 'Tidak ditemukan di lokasi ini' : '');
        return [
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
          mapStatusLabelId(st),
          needRecount ? 'Ya' : 'Tidak',
          sanitizeCell(reasonParts.join(' | ')),
          sanitizeCell(String(r.tagNo || '').trim()),
          sanitizeCell(String(r.countedBy || docCfg.operator || '').trim()),
          formatTsLocal(r.countedAt || ''),
          sanitizeCell(noteText)
        ];
      });

      const startRow = Math.max(2, resSh.getLastRow() + 1);
      resSh.getRange(startRow, 1, detailRows.length, 12).setNumberFormat('@');
      resSh.getRange(startRow, 13, detailRows.length, 3).setNumberFormat('#,##0.##');
      resSh.getRange(startRow, 16, detailRows.length, 1).setNumberFormat('0.0');
      resSh.getRange(startRow, 17, detailRows.length, 7).setNumberFormat('@');
      resSh.getRange(startRow, 1, detailRows.length, RESULTS_HEADERS.length).setValues(detailRows);
    }
  } catch (e) {
    Logger.log('syncReadableSessionOutputs error: ' + (e && e.stack || e));
  }
}

// ---- PERAWATAN MANUAL: rapikan semua sheet & isi ulang _Ringkasan_STO/_Hasil_STO dari sesi final lama ----
function ADMIN_rapikanSpreadsheet() {
  const ss = getSS();
  const sysDefs = [
    { name: USERS_SHEET, headers: USER_HEADERS, compact: [2, 3] },
    { name: TOKENS_SHEET, headers: TOKEN_HEADERS, compact: [1] },
    { name: CONFIG_SHEET, headers: CONFIG_HEADERS, compact: [] },
    { name: AUDIT_SHEET, headers: AUDIT_HEADERS, compact: [] },
    { name: SESSIONS_SHEET, headers: SESSION_HEADERS, compact: [4, 5, 12, 13, 14, 15] },
    { name: COUNTS_SHEET, headers: COUNT_HEADERS, compact: [] },
    { name: SUMMARY_SHEET, headers: SUMMARY_HEADERS, compact: [] },
    { name: RESULTS_SHEET, headers: RESULTS_HEADERS, compact: [] }
  ];

  sysDefs.forEach(def => {
    const sh = ss.getSheetByName(def.name);
    if (!sh) return;
    if (def.name === SESSIONS_SHEET) ensureSessionHeaders(sh);
    if (def.name === COUNTS_SHEET) ensureCountTagColumn(sh);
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

  // Rapikan semua sheet gudang (master data)
  ss.getSheets().forEach(sh => {
    const name = sh.getName();
    if (RESERVED_SHEETS.indexOf(name) !== -1) return;
    const cols = Math.max(MASTER_HEADERS.length, sh.getLastColumn());
    const curHdr = sh.getRange(1, 1, 1, cols).getValues()[0];
    const hdr = curHdr.some(Boolean) ? curHdr : MASTER_HEADERS;
    styleHeaderRow(sh, hdr);
    formatMasterSheetColumns(sh, hdr, Math.max(1, sh.getLastRow() - 1));
    try {
      for (let c = 1; c <= hdr.length; c++) {
        sh.autoResizeColumn(c);
        const w = sh.getColumnWidth(c);
        if (w < 100) sh.setColumnWidth(c, 100);
        else if (w > 320) sh.setColumnWidth(c, 320);
      }
    } catch (e) {}
  });

  // Backfill _Ringkasan_STO dan _Hasil_STO untuk sesi final yang sudah ada di _Sessions
  const sessSh = ss.getSheetByName(SESSIONS_SHEET);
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
      const rows = unpackSessionRows(readDataJson(r, idxDj, headers) || '[]');
      const savedIso = toIsoSafe(r[idxUpd]) || toIsoSafe(docCfg.finishedAt) || toIsoSafe(docCfg.cutOffAt);
      syncReadableSessionOutputs(sid, sName, 'final', docCfg, rows, savedIso);
      syncedCount++;
    }
  }

  // Lebar kolom nyaman untuk _Ringkasan_STO dan _Hasil_STO
  [SUMMARY_SHEET, RESULTS_SHEET].forEach(n => {
    const sh = ss.getSheetByName(n);
    if (!sh) return;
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

  Logger.log('ADMIN_rapikanSpreadsheet selesai. Sesi final disinkronkan ke _Ringkasan_STO & _Hasil_STO: ' + syncedCount);
  return syncedCount;
}

// ---- PERAWATAN MANUAL: cek ukuran data sesi yang sudah ada ----
// Jalankan dari editor (pilih fungsi -> Run -> View > Logs). Menjawab: "adakah sesi yang mendekati
// batas penyimpanan multi-kolom?"
function CEK_ukuranDataJson() {
  const sh = getSS().getSheetByName(SESSIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) { Logger.log('Belum ada sesi tersimpan.'); return; }
  const cols = Math.min(sh.getLastColumn(), SESSION_HEADERS.length);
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
  const keys = roster.map(function (u) { return 'shpu_' + sessionId + '_' + String(u).toLowerCase(); });
  const vals = cache.getAll(keys);
  const out = [];
  const alive = [];
  roster.forEach(function (u, i) {
    let ts = Number(vals[keys[i]]);
    if (!ts && touchLower && String(u).toLowerCase() === touchLower) ts = now;
    if (ts && (now - ts <= 3600000)) {
      alive.push(u);
      out.push({ u: u, ago: Math.max(0, Math.round((now - ts) / 1000)) });
    }
  });
  if (touchUser && alive.length !== roster.length) {
    cache.put(rosterKey, JSON.stringify(alive), SH_CACHE_TTL);
  }
  return out;
}

function parseTagTokensBackend(raw) {
  const parts = String(raw === undefined || raw === null ? '' : raw).split(/[,;\n]+/);
  const seen = {};
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i].trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 40);
    if (!t) continue;
    const low = t.toLowerCase();
    if (!seen[low]) {
      seen[low] = true;
      out.push(t);
    }
  }
  return out;
}

function ensureCountTagColumn(sh) {
  if (!sh) return;
  if (sh.getLastColumn() < COUNT_HEADERS.length) {
    sh.getRange(1, COUNT_HEADERS.length).setValue('tagNo');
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

// Satu sesi bersama aktif per gudang; bila sudah ada, operator lain otomatis bergabung ke sesi itu.
function handleSharedStart(body, auth) {
  const sheetName = safeSheetName(body.sheetName);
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
  const mSh = getSS().getSheetByName(sheetName);
  const rawMaster = mSh ? sheetToObjects(mSh) : [];
  const compactMaster = rawMaster.map(r => ({
    'Material Code': r['Material Code'] !== undefined ? r['Material Code'] : '',
    'Material Name': r['Material Name'] !== undefined ? r['Material Name'] : '',
    'Spesifikasi': r['Spesifikasi'] !== undefined ? r['Spesifikasi'] : '',
    'Unit': r['Unit'] !== undefined ? r['Unit'] : '',
    'Supplier': r['Supplier'] !== undefined ? r['Supplier'] : '',
    'Batch': r['Batch'] !== undefined ? r['Batch'] : '',
    'Lokasi': r['Lokasi'] !== undefined ? r['Lokasi'] : '',
    'Tanggal Kedatangan': r['Tanggal Kedatangan'] !== undefined ? r['Tanggal Kedatangan'] : '',
    'Stok Inventory': Number(r['Stok Inventory']) || 0
  }));
  let baselineJson = '[]';
  let hasBaseline = false;
  if (compactMaster.length) {
    const candidate = JSON.stringify(compactMaster);
    if (candidate.length <= DATAJSON_MAX_CHARS) {
      baselineJson = candidate;
      hasBaseline = true;
    }
  }
  const chunks = splitDataJson(baselineJson);
  const docCfg = {
    company: cfg.company || '',
    operator: auth.username,
    samplingType: 'shared',
    tolerancePercent: cfg.tolerancePercent,
    blindCount: cfg.blindCount,
    requireTag: !!body.requireTag,
    cutOffAt: now,
    hasBaseline: hasBaseline,
    totalMasterCount: compactMaster.length
  };
  sh.appendRow([
    sessionId, sheetName, 'shared', JSON.stringify(docCfg), chunks[0], auth.username,
    sheetName, '', 'shared', 'yes', now,
    chunks[1], chunks[2], chunks[3], chunks[4]
  ]);
  getOrCreateSheet(COUNTS_SHEET, COUNT_HEADERS);
  CacheService.getScriptCache().put('shmeta_' + sessionId, JSON.stringify({ row: sh.getLastRow(), sheetName: sheetName, status: 'shared', creator: auth.username, docConfig: docCfg }), SH_CACHE_TTL);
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
  CacheService.getScriptCache().remove('shmeta_' + sessionId);
  appendAuditLog(auth, 'sharedAbort', String(meta.sheetName || sessionId), 'sessionId=' + sessionId);
  return { ok: true };
}
function handleSharedList(body) {
  const sheetName = safeSheetName(body.sheetName);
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
          eidTags[rEid] = toks.map(t => t.toLowerCase());
          toks.forEach(t => {
            tagOwners[t.toLowerCase()] = { eid: rEid, code: String(r[3] || ''), op: String(rOwner || '') };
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
        const low = toks[ti].toLowerCase();
        const ownerHit = tagOwners[low];
        if (ownerHit && ownerHit.eid !== eid) {
          conflict = { tag: toks[ti], code: ownerHit.code, op: ownerHit.op };
          break;
        }
      }
      if (conflict) {
        rejected.push(eid);
        rejectReasons[eid] = 'No Tag ' + conflict.tag + ' sudah dipakai untuk ' + (conflict.code || '-') + (conflict.op ? ' oleh ' + conflict.op : '');
        return;
      }
    }
    // Perbarui indeks tag di memori agar entri berikutnya dalam batch yang sama ikut tervalidasi
    if (eidTags[eid]) {
      eidTags[eid].forEach(oldLow => { if (tagOwners[oldLow] && tagOwners[oldLow].eid === eid) delete tagOwners[oldLow]; });
    }
    if (!e.del && toks.length) {
      eidTags[eid] = toks.map(t => t.toLowerCase());
      toks.forEach(t => {
        tagOwners[t.toLowerCase()] = { eid: eid, code: String(e.code || ''), op: String((hit && hit.owner) || auth.username || '') };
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
      sh.getRange(u.rowNum, 1, 1, COUNT_HEADERS.length).setValues([shRow(u.eid, sessionId, seq, u.e, u.owner, now)]);
    });
    if (appends.length) {
      const rows = appends.map(function (a) { seq++; return shRow(a.eid, sessionId, seq, a.e, auth.username, now); });
      sh.getRange(last + 1, 1, rows.length, COUNT_HEADERS.length).setValues(rows);
    }
  } catch (err) {
    cache.remove(seqKey); // v3.4: tulis gagal di tengah -> paksa pull berikutnya membaca sheet, jangan jawab "tidak berubah"
    throw err;
  }
  cache.put(seqKey, String(seq), SH_CACHE_TTL); // terakhir: pembaca baru melihat seq baru setelah baris tertulis
  shPresence(sessionId, auth.username);
  return { ok: true, seq: seq, accepted: accepted, rejected: rejected, rejectReasons: rejectReasons };
}

// Rekonstruksi hasil akhir Sesi Bersama secara otoritatif di server dari baseline Master (atau Master live) + _Counts.
function shBuildAuthoritativeRows(sheetName, sessionId, tolerancePercent, baselineMaster) {
  let master = Array.isArray(baselineMaster) && baselineMaster.length ? baselineMaster : null;
  if (!master) {
    const mSh = getSS().getSheetByName(sheetName);
    master = mSh ? sheetToObjects(mSh) : [];
  }
  const keyOf = (c, b, l) => normKeyText(c) + '\u0001' + normKeyText(b) + '\u0001' + normKeyText(l);

  const rows = master.map(r => {
    const out = {};
    Object.keys(r).forEach(k => { out[k] = r[k]; });
    out.stokSistem = Number(r['Stok Inventory'] !== undefined ? r['Stok Inventory'] : r.stokSistem) || 0;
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
    touched[rowGroupKeyBackend(r)] = true;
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
        const low = t.toLowerCase();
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
    const gk = rowGroupKeyBackend(r);
    if (touched[gk]) r.walk = true;
    if (!gm[gk]) gm[gk] = { sistem: 0, fisik: 0, counted: false, walk: false };
    const g = gm[gk];
    g.sistem += Number(r.stokSistem) || 0;
    if (hasStokValBackend(r.stokFisik)) { g.fisik += Number(r.stokFisik) || 0; g.counted = true; }
    if (r.walk) g.walk = true;
  });

  return rows.map(r => {
    const gk = rowGroupKeyBackend(r);
    const g = gm[gk];
    const wg = !!(g && g.walk);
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

// Tutup sesi (pembuat atau admin). Server merekonstruksi hasil final dari Master + _Counts (atau fallback body.dataJson bila master kosong).
function handleSharedFinish(body, auth) {
  const sessionId = String(body.sessionId || '');
  const meta = shMeta(sessionId);
  if (!meta) return { ok: false, code: 'NOT_FOUND', error: 'Sesi bersama tidak ditemukan' };
  if (String(meta.creator || '').toLowerCase() !== String(auth.username || '').toLowerCase() && auth.role !== 'admin') {
    return { ok: false, code: 'FORBIDDEN', error: 'Hanya pembuat sesi atau admin yang bisa menyelesaikan sesi bersama.' };
  }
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

  let finalRows = shBuildAuthoritativeRows(meta.sheetName, sessionId, tol, baselineRows);
  // Lampirkan anotasi alasan selisih & konfirmasi hitung ulang bila dikirim klien (tidak mengubah angka qty otoritatif).
  if (Array.isArray(finalRows) && body.rowAnnotations && typeof body.rowAnnotations === 'object') {
    const ann = body.rowAnnotations;
    finalRows.forEach(r => {
      const k = normKeyText(r['Material Code']) + '\u0001' + normKeyText(r['Batch']) + '\u0001' + normKeyText(r['Lokasi']);
      const gk = 'grp\u0001' + rowGroupKeyBackend(r);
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
  let dataJson = JSON.stringify(finalRows);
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

  sh.getRange(meta.row, idxSt + 1).setValue('final');
  sh.getRange(meta.row, idxDc + 1).setValue(JSON.stringify(docCfg));
  if (dataJson !== null) {
    const chunks = splitDataJson(dataJson);
    sh.getRange(meta.row, idxDj + 1).setValue(chunks[0]);
    for (let ck = 2; ck <= DATAJSON_MAX_CHUNKS; ck++) {
      const ovCol = findHeaderCol(sessHeaders, 'dataJson_' + ck, SESSION_BASE_COLS + (ck - 2));
      sh.getRange(meta.row, ovCol + 1).setValue(chunks[ck - 1]);
    }
  }
  sh.getRange(meta.row, idxUpd + 1).setValue(now);
  meta.status = 'final';
  meta.finishedAt = now;
  meta.docConfig = docCfg;
  CacheService.getScriptCache().put('shmeta_' + sessionId, JSON.stringify(meta), SH_CACHE_TTL);

  // Tulis hasil siap baca ke _Ringkasan_STO & _Hasil_STO
  syncReadableSessionOutputs(sessionId, meta.sheetName, 'final', docCfg, finalRows, now);

  shAutoCleanupCounts();
  appendAuditLog(auth, 'sharedFinish', String(meta.sheetName || sessionId), 'sessionId=' + sessionId + ', tol=' + tol + '%');
  return { ok: true, savedAt: now, rows: finalRows, docConfig: docCfg, usedLiveMaster: !baselineRows };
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
    const cutoff = Date.now() - 30 * 86400000;
    const sHeaders = ss.getRange(1, 1, 1, Math.max(SESSION_BASE_COLS, ss.getLastColumn())).getValues()[0];
    const idxSid = findHeaderCol(sHeaders, 'sessionId', 0);
    const idxSt = findHeaderCol(sHeaders, 'status', 2);
    const idxUpd = findHeaderCol(sHeaders, 'updatedAt', 10);
    const sess = ss.getRange(2, 1, ss.getLastRow() - 1, sHeaders.length).getValues();
    const old = {};
    sess.forEach(function (r) {
      if (r[idxSt] === 'final' || r[idxSt] === 'aborted') {
        const ts = Date.parse(toIsoSafe(r[idxUpd]));
        if (!isNaN(ts) && ts < cutoff) old[r[idxSid]] = true;
      }
    });
    const ids = cs.getRange(2, 2, cs.getLastRow() - 1, 1).getValues();
    let removed = 0;
    for (let i = ids.length - 1; i >= 0 && removed < 150; i--) {
      if (old[ids[i][0]]) {
        safeDeleteRow(cs, i + 2);
        removed++;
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
