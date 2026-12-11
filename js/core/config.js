// ====== APP INFO & OBSERVABILITY ======
const APP_NAME = 'RDI-STO';
const APP_VERSION = '5.2.0';
const DEFAULT_COMPANY = 'PT RAYARD DELI INDONESIA';

function generateMutationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'mut_' + crypto.randomUUID().replace(/-/g, '').slice(0, 24);
  }
  return 'mut_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
}

const _localErrThrottle = new Map();
function reportLocalError(ctx, err, toastMsg) {
  const key = String(ctx || 'unknown');
  const now = Date.now();
  const prev = _localErrThrottle.get(key) || 0;
  if (now - prev > 5000) {
    _localErrThrottle.set(key, now);
    try {
      console.warn('[RDI-STO:' + key + ']', err);
    } catch (_e) { void _e; }
  }
  const msg = toastMsg || (err && err.name === 'QuotaExceededError'
    ? 'Penyimpanan browser penuh — beberapa data lokal tidak tersimpan'
    : '');
  if (msg && typeof showToast === 'function') {
    showToast(msg, 'error');
  }
}

function lsGet(k, defVal = null) {
  try {
    const v = localStorage.getItem(k);
    return v === null ? defVal : v;
  } catch (e) {
    reportLocalError('ls_get:' + k, e);
    return defVal;
  }
}

function lsSet(k, v) {
  try {
    localStorage.setItem(k, String(v));
    return true;
  } catch (e) {
    reportLocalError('ls_set:' + k, e);
    return false;
  }
}

function lsRemove(k) {
  try {
    localStorage.removeItem(k);
    return true;
  } catch (e) {
    reportLocalError('ls_rem:' + k, e);
    return false;
  }
}

function lsGetJson(k, fallback) {
  const raw = lsGet(k, null);
  if (raw === null || raw === '') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed === null && fallback !== null ? fallback : parsed;
  } catch (e) {
    reportLocalError('ls_json:' + k, e);
    return fallback;
  }
}

function _loadScriptOnce(src, checkFn) {
  if (checkFn()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const deadline = Date.now() + 8000;
    const existing = Array.from(document.querySelectorAll('script')).find(s => (s.getAttribute('src') || '').includes(src));
    const poll = () => {
      if (checkFn()) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 40);
    };
    if (existing) {
      existing.addEventListener('load', () => resolve(!!checkFn()), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      poll();
      return;
    }
    const sc = document.createElement('script');
    sc.src = src;
    sc.onload = () => resolve(!!checkFn());
    sc.onerror = () => resolve(false);
    document.head.appendChild(sc);
  });
}

function ensureXlsxReady() {
  return _loadScriptOnce('xlsx.min.js', () => !!(window.XLSX && window.XLSX.utils));
}

function ensureJspdfReady() {
  return _loadScriptOnce('jspdf.min.js', () => !!(window.jspdf && window.jspdf.jsPDF));
}

function isValidGasUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'https:' &&
      (u.hostname === 'script.google.com' || u.hostname === 'script.googleusercontent.com') &&
      u.pathname.startsWith('/macros/');
  } catch (e) {
    return false;
  }
}

const _reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
function prefersReducedMotion() {
  return !!(_reducedMotionQuery && _reducedMotionQuery.matches);
}
function hapticTap(ms = 8) {
  if (prefersReducedMotion()) return;
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch (e) {
    reportLocalError('vibrate', e);
  }
}
function triggerPop(el, cls = 'is-popped') {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
function flashCardEl(el) {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove('just-counted');
  void el.offsetWidth;
  el.classList.add('just-counted');
}

// ====== BUNYI NOTIFIKASI TRANSAKSI (WEB AUDIO SYNTH, TANPA ASET EKSTERNAL) ======
const SOUND_PREF_KEY = 'sto_sound_enabled';
let _txAudioCtx = null;
let _txSoundAt = 0;
let _txSoundKind = '';
let _txSoundKey = '';
let _txSoundKeyAt = 0;

function isSoundEnabled() {
  return lsGet(SOUND_PREF_KEY, '1') !== '0';
}
function syncSoundToggleUi(on) {
  ['sound-mode-toggle', 'settings-sound-toggle'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.checked = !!on;
  });
  const desc = document.getElementById('sound-mode-desc');
  if (desc) desc.textContent = on ? 'Aktif — nada konfirmasi di setiap transaksi' : 'Nonaktif — mode senyap tanpa bunyi';
  const sDesc = document.getElementById('settings-sound-desc');
  if (sDesc) sDesc.textContent = on ? 'Aktif — putar nada singkat saat simpan, hitung, atau ada peringatan' : 'Senyap — tidak memutar nada transaksi';
}
function setSoundEnabled(on, persist = true) {
  const enabled = !!on;
  syncSoundToggleUi(enabled);
  if (persist) lsSet(SOUND_PREF_KEY, enabled ? '1' : '0');
  if (enabled && persist) playTxSound('info', 'sound-on');
}
function _getTxAudioCtx() {
  if (_txAudioCtx && _txAudioCtx.state === 'closed') _txAudioCtx = null;
  if (_txAudioCtx) return _txAudioCtx;
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    _txAudioCtx = new Ctx();
  } catch (e) {
    reportLocalError('tx_audio_ctx', e);
    return null;
  }
  return _txAudioCtx;
}
function unlockTxAudio() {
  const ctx = _getTxAudioCtx();
  if (!ctx || ctx.state !== 'suspended' || typeof ctx.resume !== 'function') return;
  ctx.resume().catch(e => reportLocalError('tx_audio_resume', e));
}
if (typeof document !== 'undefined') {
  ['pointerdown', 'keydown'].forEach(ev => {
    document.addEventListener(ev, () => {
      if (isSoundEnabled()) unlockTxAudio();
    }, { capture: true, passive: true });
  });
}
function _scheduleTone(ctx, freq, startOffset, duration, type = 'sine', peakGain = 0.08) {
  const t0 = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}
function playTxSound(kind = 'count', cooldownKey = '') {
  if (!isSoundEnabled()) return false;
  try {
    const now = Date.now();
    if (cooldownKey && _txSoundKey === cooldownKey && (now - _txSoundKeyAt) < 1200) return false;
    if ((now - _txSoundAt) < 90 && _txSoundKind === kind) return false;
    const ctx = _getTxAudioCtx();
    if (!ctx) return false;
    const patterns = {
      count: [{ f: 880, off: 0, dur: 0.065, type: 'sine', g: 0.065 }],
      warn: [
        { f: 659.25, off: 0, dur: 0.08, type: 'triangle', g: 0.08 },
        { f: 493.88, off: 0.09, dur: 0.11, type: 'triangle', g: 0.08 }
      ],
      done: [
        { f: 523.25, off: 0, dur: 0.075, type: 'sine', g: 0.07 },
        { f: 659.25, off: 0.07, dur: 0.08, type: 'sine', g: 0.075 },
        { f: 783.99, off: 0.145, dur: 0.14, type: 'sine', g: 0.08 }
      ],
      info: [
        { f: 587.33, off: 0, dur: 0.06, type: 'sine', g: 0.05 },
        { f: 783.99, off: 0.055, dur: 0.08, type: 'sine', g: 0.055 }
      ],
      error: [
        { f: 329.63, off: 0, dur: 0.085, type: 'triangle', g: 0.07 },
        { f: 246.94, off: 0.09, dur: 0.125, type: 'triangle', g: 0.07 }
      ]
    };
    const notes = patterns[kind] || patterns.count;
    const play = () => notes.forEach(n => _scheduleTone(ctx, n.f, n.off, n.dur, n.type, n.g));
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      ctx.resume().then(play).catch(e => reportLocalError('tx_sound_resume', e));
    } else {
      play();
    }
    _txSoundAt = now;
    _txSoundKind = kind;
    if (cooldownKey) { _txSoundKey = cooldownKey; _txSoundKeyAt = now; }
    return true;
  } catch (e) {
    reportLocalError('tx_sound', e);
    return false;
  }
}
function testTxSound() {
  if (!isSoundEnabled()) setSoundEnabled(true, true);
  else playTxSound('done', 'test-sound');
  if (typeof showToast === 'function') showToast('Notifikasi bunyi aktif', 'info');
}
syncSoundToggleUi(isSoundEnabled());

// ====== MODE MALAM ======
function setDarkMode(on, persist = true) {
  document.body.classList.toggle('dark', on);
  const toggle = document.getElementById('dark-mode-toggle');
  if (toggle) toggle.checked = on;
  const desc = document.getElementById('dark-mode-desc');
  if (desc) desc.textContent = on ? 'Aktif — tampilan gelap sedang dipakai' : 'Tampilan gelap untuk mata lebih nyaman';
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = on ? '#0E131D' : '#0A5DB0';
  const sunSvg = '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const moonSvg = '<svg class="ic" viewBox="0 0 24 24"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/></svg>';
  const hdrBtn = document.getElementById('hdr-theme-btn');
  if (hdrBtn) {
    hdrBtn.innerHTML = on ? sunSvg : moonSvg;
    hdrBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    hdrBtn.title = on ? 'Pindah ke Mode Terang' : 'Pindah ke Mode Malam';
  }
  const railBtn = document.getElementById('rail-theme-btn');
  if (railBtn) {
    railBtn.innerHTML = `${on ? sunSvg : moonSvg}<span class="rail-theme-label">${on ? 'Mode Terang' : 'Mode Malam'}</span>`;
    railBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (persist) lsSet('sto_dark_mode', on ? '1' : '0');
}

(function initDarkMode() {
  const saved = lsGet('sto_dark_mode', null);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  setDarkMode(saved !== null ? saved === '1' : prefersDark, false);
})();

// Escape data sebelum disisipkan ke innerHTML — mencegah XSS
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

(function applyAppInfo() {
  document.title = `${APP_NAME} v${APP_VERSION} — Warehouse Stock Taking`;
  const metaTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (metaTitle) metaTitle.content = APP_NAME;

  const aboutVersion = document.getElementById('about-app-version');
  if (aboutVersion) aboutVersion.textContent = APP_VERSION;
})();

// ====== ICONS ======
const SVG = {
  check: '<svg class="ic" viewBox="0 0 24 24"><path d="M8 12.5l2.7 2.7L16.5 9"/></svg>',
  error: '<svg class="ic" viewBox="0 0 24 24"><path d="M9 9l6 6M15 9l-6 6"/><circle cx="12" cy="12" r="9"/></svg>',
  warn: '<svg class="ic" viewBox="0 0 24 24"><path d="M12 3.5 21.5 20h-19L12 3.5Z"/><path d="M12 10v4"/><circle cx="12" cy="16.7" r="0.6" fill="currentColor" stroke="none"/></svg>',
  cloud: '<svg class="ic" viewBox="0 0 24 24"><path d="M7 18a4.2 4.2 0 0 1-.6-8.35A5.5 5.5 0 0 1 17 8.7 4 4 0 0 1 16.2 18H7Z"/></svg>',
  loader: '<svg class="ic spin" viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9"/></svg>',
  info: '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 10.5v6"/><circle cx="12" cy="7.4" r="0.6" fill="currentColor" stroke="none"/></svg>',
  box: '<svg class="ic" viewBox="0 0 24 24"><path d="M4 7l8-4 8 4-8 4-8-4Z"/><path d="M4 7v10l8 4 8-4V7"/><path d="M12 11v10"/></svg>',
};

function renderSkeletonCards(count = 3) {
  return `<div class="skeleton-stack" aria-busy="true" aria-label="Memuat data">${Array.from({ length: count }, () => `
    <div class="skeleton-card">
      <div class="skeleton-line w-60"></div>
      <div class="skeleton-line w-40"></div>
      <div class="skeleton-line w-80"></div>
    </div>`).join('')}</div>`;
}

function renderEmptyState({ icon = SVG.info, title, desc = '', btnText = '', btnAct = '', btnPage = '' }) {
  const actAttr = btnAct ? ` data-act="${escapeHtml(btnAct)}"` : '';
  const pageAttr = btnPage ? ` data-page="${escapeHtml(btnPage)}"` : '';
  return `<div class="empty-state">
    <div class="empty-state-ic">${icon}</div>
    <h4>${escapeHtml(title)}</h4>
    ${desc ? `<p>${escapeHtml(desc)}</p>` : ''}
    ${btnText ? `<button type="button" class="btn btn-primary btn-sm"${actAttr}${pageAttr}>${escapeHtml(btnText)}</button>` : ''}
  </div>`;
}

function triggerExcelPicker() {
  if (appState.auth.role !== 'admin') {
    showToast('Upload data barang hanya tersedia untuk akun Admin', 'error');
    return;
  }
  document.getElementById('excel-input')?.click();
}

function initUploadDropzone() {
  const dz = document.getElementById('upload-dropzone');
  const inp = document.getElementById('excel-input');
  if (!dz || !inp || dz.dataset.bound === '1') return;
  dz.dataset.bound = '1';
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => {
    stop(e);
    if (appState.auth.role !== 'admin') return;
    dz.classList.add('is-dragover');
  }));
  ['dragleave', 'dragend'].forEach(ev => dz.addEventListener(ev, (e) => {
    stop(e);
    dz.classList.remove('is-dragover');
  }));
  dz.addEventListener('drop', (e) => {
    stop(e);
    dz.classList.remove('is-dragover');
    if (appState.auth.role !== 'admin') {
      showToast('Upload data barang hanya tersedia untuk akun Admin', 'error');
      return;
    }
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    const f = files[0];
    if (!/\.(xlsx|xls|csv)$/i.test(f.name || '')) {
      showToast('Format harus .xlsx, .xls, atau .csv', 'error');
      return;
    }
    handleExcelUpload({ target: { files: [f], value: '' } });
  });
}

// URL Google Apps Script default (diisi melalui /app-config.json STO_CLOUD_URL atau Pengaturan Cloud)
const CLOUD_URL = '';

// ====== TOAST & INLINE STATUS ======
let toastTimer = null;
function showToast(msg, type = 'info') {
  const t = document.getElementById('toast');
  if (!t) return;
  const icon = type === 'success' ? SVG.check : type === 'error' ? SVG.error : SVG.info;
  t.innerHTML = `${icon}<span>${escapeHtml(msg)}</span>`;
  t.className = `toast toast-${type} show`;
  if (type === 'error' && typeof playTxSound === 'function') playTxSound('error', 'toast-err');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

const statusTimers = {};
function scheduleStatusClear(elementId, ms) {
  if (statusTimers[elementId]) clearTimeout(statusTimers[elementId]);
  statusTimers[elementId] = setTimeout(() => {
    const el = document.getElementById(elementId);
    if (el) el.innerHTML = '';
  }, ms);
}
function showSuccess(elementId, msg, autoHideMs = 4000) {
  const el = document.getElementById(elementId);
  if (el) el.innerHTML = `<div class="settings-status success">${SVG.check}<span>${escapeHtml(msg)}</span></div>`;
  scheduleStatusClear(elementId, autoHideMs);
}
function showError(elementId, msg, autoHideMs = 5000) {
  const el = document.getElementById(elementId);
  if (el) el.innerHTML = `<div class="settings-status error">${SVG.error}<span>${escapeHtml(msg)}</span></div>`;
  scheduleStatusClear(elementId, autoHideMs);
}

// ====== RULES, TOLERANCE & VARIANCE ======
function getTol(val, fallback) {
  const pick = (v) => {
    if (v === '' || v === null || v === undefined) return NaN;
    const n = Number(v);
    return (isFinite(n) && n >= 0 && n <= 100) ? n : NaN;
  };
  const p = pick(val);
  if (!isNaN(p)) return p;
  const f = pick(fallback);
  if (!isNaN(f)) return f;
  const c = pick(typeof appState !== 'undefined' && appState.config ? appState.config.tolerancePercent : undefined);
  return !isNaN(c) ? c : 2;
}
function getSessionTol(tolOverride) {
  if (tolOverride !== undefined && tolOverride !== null && tolOverride !== '') return getTol(tolOverride);
  const dc = (typeof appState !== 'undefined' && appState.sessionId && appState.sessionDocConfig) ? appState.sessionDocConfig : null;
  if (dc && dc.tolerancePercent !== undefined && dc.tolerancePercent !== null && dc.tolerancePercent !== '') {
    return getTol(dc.tolerancePercent, appState.config.tolerancePercent);
  }
  return getTol(appState.config.tolerancePercent);
}
function isSessionBlind() {
  const dc = (typeof appState !== 'undefined' && appState.sessionId && appState.sessionDocConfig) ? appState.sessionDocConfig : null;
  if (dc && dc.blindCount !== undefined && dc.blindCount !== null) return !!dc.blindCount;
  return !!(typeof appState !== 'undefined' && appState.config && appState.config.blindCount);
}
function isBlindLiveSession(status, docConfig) {
  if (typeof appState !== 'undefined' && appState.auth && appState.auth.role === 'admin') return false;
  const st = String(status || '').toLowerCase();
  if (st !== 'draft' && st !== 'shared') return false;
  const dc = (docConfig && typeof docConfig === 'object') ? docConfig : null;
  if (dc && dc.blindCount !== undefined && dc.blindCount !== null) return !!dc.blindCount;
  return !!(typeof appState !== 'undefined' && appState.config && appState.config.blindCount);
}
function sanitizeExcelCell(val) {
  if (typeof val !== 'string') return val;
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(val)) return "'" + val;
  return val;
}
function sanitizePdfText(val) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2194/g, '<->')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u2713|\u2714/g, 'OK')
    .replace(/\u2715|\u2716|\u2717/g, 'X')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');
}
function isSessionRequireTag() {
  const dc = (typeof appState !== 'undefined' && appState.sessionId && appState.sessionDocConfig) ? appState.sessionDocConfig : null;
  if (dc && dc.requireTag !== undefined && dc.requireTag !== null) return !!dc.requireTag;
  const shDc = (typeof SH !== 'undefined' && SH && SH.docConfig) ? SH.docConfig : null;
  if (shDc && shDc.requireTag !== undefined && shDc.requireTag !== null) return !!shDc.requireTag;
  if (typeof appState !== 'undefined' && appState.config && appState.config.enforceRequireTag) return true;
  return !!document.getElementById('sampling-require-tag')?.checked;
}

const VARIANCE_REASONS = [
  'Salah Rak / Pindah Lokasi',
  'Belum Input Penerimaan / Pengeluaran',
  'Barang Rusak / Reject',
  'Salah Satuan / Konversi',
  'Kesalahan Hitung Sebelumnya',
  'Hilang / Susut',
  'Lainnya'
];
function getFinalSidSet() {
  const out = new Set();
  const legacy = lsGet('sto_final_sid', '');
  if (legacy) out.add(String(legacy));
  const arr = lsGetJson('sto_final_sids', []);
  if (Array.isArray(arr)) arr.forEach(s => { if (s) out.add(String(s)); });
  return out;
}
function isFinalSid(sid) {
  return !!(sid && getFinalSidSet().has(String(sid)));
}
function markFinalSid(sid) {
  if (!sid) return;
  lsSet('sto_final_sid', String(sid));
  const s = getFinalSidSet();
  s.add(String(sid));
  lsSet('sto_final_sids', JSON.stringify([...s].slice(-100)));
}
