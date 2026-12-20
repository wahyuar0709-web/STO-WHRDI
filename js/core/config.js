// ====== APP INFO & OBSERVABILITY ======
const APP_NAME = 'StokCek';
const APP_VERSION = '5.3.0';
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
      console.warn('[StokCek:' + key + ']', err);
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
const TX_SOUND_KEY_COOLDOWN_MS = 260;
const TX_SOUND_RESUME_MAX_DELAY_MS = 750;
let _txAudioCtx = null;
let _txAudioPrimed = false;
let _txAudioResumePromise = null;
let _txAudioStateBound = null;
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
function _isTxAudioBlocked(ctx) {
  return !!(ctx && (ctx.state === 'suspended' || ctx.state === 'interrupted'));
}
function _resetTxAudioCtx() {
  _txAudioCtx = null;
  _txAudioPrimed = false;
  _txAudioResumePromise = null;
  _txAudioStateBound = null;
}
function _bindTxAudioState(ctx) {
  if (!ctx || _txAudioStateBound === ctx || typeof ctx.addEventListener !== 'function') return;
  _txAudioStateBound = ctx;
  try {
    ctx.addEventListener('statechange', () => {
      if (_txAudioCtx !== ctx) return;
      if (ctx.state === 'closed') {
        _resetTxAudioCtx();
      } else if (_isTxAudioBlocked(ctx)) {
        _txAudioPrimed = false;
      }
    });
  } catch (e) {
    reportLocalError('tx_audio_statechange', e);
  }
}
function _getTxAudioCtx() {
  if (_txAudioCtx && _txAudioCtx.state === 'closed') _resetTxAudioCtx();
  if (_txAudioCtx) return _txAudioCtx;
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    _txAudioCtx = new Ctx();
    _txAudioPrimed = false;
    _txAudioResumePromise = null;
    _bindTxAudioState(_txAudioCtx);
  } catch (e) {
    reportLocalError('tx_audio_ctx', e);
    return null;
  }
  return _txAudioCtx;
}
function _resumeTxAudio(ctx) {
  if (!ctx || typeof ctx.resume !== 'function') return null;
  if (_txAudioResumePromise) return _txAudioResumePromise;
  try {
    const p = ctx.resume();
    if (p && typeof p.then === 'function') {
      const wrapped = p.then(() => {
        if (_txAudioResumePromise === wrapped) _txAudioResumePromise = null;
      }, (e) => {
        if (_txAudioResumePromise === wrapped) _txAudioResumePromise = null;
        reportLocalError('tx_audio_resume', e);
      });
      _txAudioResumePromise = wrapped;
      return wrapped;
    }
  } catch (e) {
    _txAudioResumePromise = null;
    reportLocalError('tx_audio_resume', e);
  }
  return null;
}
function _primeTxAudioCtx(ctx, markOnlyIfRunning = false) {
  if (!ctx || typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') return;
  try {
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      try { if (typeof src.disconnect === 'function') src.disconnect(); } catch (e) { reportLocalError('tx_audio_prime_disc', e); }
    };
    if (typeof src.start === 'function') src.start(0);
    if (!markOnlyIfRunning || ctx.state === 'running') _txAudioPrimed = true;
  } catch (e) {
    reportLocalError('tx_audio_prime', e);
  }
}
function unlockTxAudio(fromUserGesture = true) {
  const ctx = _getTxAudioCtx();
  if (!ctx) return;
  const blocked = _isTxAudioBlocked(ctx);
  if (!blocked && _txAudioPrimed) return;
  if (blocked) {
    const rp = _resumeTxAudio(ctx);
    if (fromUserGesture) {
      _primeTxAudioCtx(ctx, true);
      if (rp && typeof rp.then === 'function') {
        rp.then(() => {
          if (_txAudioCtx === ctx && ctx.state === 'running' && !_txAudioPrimed) {
            _primeTxAudioCtx(ctx, true);
          }
        });
      }
    }
    return;
  }
  if (fromUserGesture && !_txAudioPrimed) _primeTxAudioCtx(ctx, false);
}
if (typeof document !== 'undefined') {
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => {
    document.addEventListener(ev, () => {
      if (isSoundEnabled()) unlockTxAudio(true);
    }, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && isSoundEnabled()) unlockTxAudio(false);
  });
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pageshow', () => {
    if (isSoundEnabled()) unlockTxAudio(false);
  });
}
function _scheduleTone(ctx, freq, startOffset, duration, type = 'sine', peakGain = 0.14) {
  const baseTime = Math.max(Number(ctx.currentTime) || 0, 0) + 0.005;
  const t0 = baseTime + Math.max(0, Number(startOffset) || 0);
  const safeDur = Math.max(0.02, Number(duration) || 0.07);
  const attackDur = Math.min(0.012, Math.max(0.002, safeDur * 0.35));
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peakGain, t0 + attackDur);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + safeDur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.onended = () => {
    try {
      if (typeof osc.disconnect === 'function') osc.disconnect();
      if (typeof gain.disconnect === 'function') gain.disconnect();
    } catch (e) {
      reportLocalError('tx_audio_disconnect', e);
    }
  };
  osc.start(t0);
  osc.stop(t0 + safeDur + 0.025);
}
function playTxSound(kind = 'count', cooldownKey = '') {
  if (!isSoundEnabled()) return false;
  try {
    const now = Date.now();
    if (cooldownKey && _txSoundKey === cooldownKey && (now - _txSoundKeyAt) < TX_SOUND_KEY_COOLDOWN_MS) return false;
    if ((now - _txSoundAt) < 90 && _txSoundKind === kind) return false;
    const ctx = _getTxAudioCtx();
    if (!ctx) return false;
    const patterns = {
      count: [{ f: 880, off: 0, dur: 0.07, type: 'sine', g: 0.13 }],
      warn: [
        { f: 659.25, off: 0, dur: 0.085, type: 'triangle', g: 0.15 },
        { f: 493.88, off: 0.095, dur: 0.12, type: 'triangle', g: 0.15 }
      ],
      done: [
        { f: 523.25, off: 0, dur: 0.075, type: 'sine', g: 0.13 },
        { f: 659.25, off: 0.07, dur: 0.085, type: 'sine', g: 0.145 },
        { f: 783.99, off: 0.145, dur: 0.15, type: 'sine', g: 0.155 }
      ],
      info: [
        { f: 587.33, off: 0, dur: 0.065, type: 'sine', g: 0.11 },
        { f: 783.99, off: 0.06, dur: 0.085, type: 'sine', g: 0.12 }
      ],
      error: [
        { f: 329.63, off: 0, dur: 0.09, type: 'triangle', g: 0.15 },
        { f: 246.94, off: 0.095, dur: 0.135, type: 'triangle', g: 0.155 }
      ]
    };
    const notes = patterns[kind] || patterns.count;
    const commitPlay = () => {
      const ts = Date.now();
      notes.forEach(n => _scheduleTone(ctx, n.f, n.off, n.dur, n.type, n.g));
      _txSoundAt = ts;
      _txSoundKind = kind;
      if (cooldownKey) { _txSoundKey = cooldownKey; _txSoundKeyAt = ts; }
    };
    if (_isTxAudioBlocked(ctx) && typeof ctx.resume === 'function') {
      const requestedAt = now;
      const res = _resumeTxAudio(ctx);
      if (res && typeof res.then === 'function') {
        res.then(() => {
          if (!isSoundEnabled()) return;
          const wakeTs = Date.now();
          if ((wakeTs - requestedAt) > TX_SOUND_RESUME_MAX_DELAY_MS) return;
          if (_isTxAudioBlocked(ctx) || ctx.state === 'closed') return;
          if (cooldownKey && _txSoundKey === cooldownKey && (wakeTs - _txSoundKeyAt) < TX_SOUND_KEY_COOLDOWN_MS) return;
          if ((wakeTs - _txSoundAt) < 90 && _txSoundKind === kind) return;
          commitPlay();
        });
      }
      return true;
    }
    commitPlay();
    return true;
  } catch (e) {
    reportLocalError('tx_sound', e);
    return false;
  }
}
function testTxSound() {
  if (!isSoundEnabled()) setSoundEnabled(true, true);
  else {
    unlockTxAudio();
    playTxSound('done', 'test-sound');
  }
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
  if (themeColor) themeColor.content = on ? '#0B111B' : '#1D6CE0';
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
    const label = on ? 'Mode Terang' : 'Mode Malam';
    const tip = on ? 'Pindah ke Mode Terang' : 'Pindah ke Mode Malam';
    railBtn.innerHTML = `${on ? sunSvg : moonSvg}<span class="rail-theme-label">${label}</span>`;
    railBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    railBtn.setAttribute('aria-label', tip);
    railBtn.title = tip;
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
  close: '<svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

function renderSkeletonCards(count = 3, variant = 'cards') {
  const n = Math.max(1, Number(count) || 3);
  if (variant === 'compact') {
    return `<div class="skeleton-stack" aria-busy="true" aria-label="Memuat ringkasan">
      <div class="skeleton-card is-compact">
        <div class="skeleton-row">
          <div class="skeleton-main"><div class="skeleton-line w-60"></div><div class="skeleton-line w-80"></div></div>
          <div class="skeleton-pill"></div>
        </div>
      </div>
    </div>`;
  }
  if (variant === 'list') {
    return `<div class="skeleton-stack" aria-busy="true" aria-label="Memuat daftar data">${Array.from({ length: n }, () => `
      <div class="skeleton-card is-list">
        <div class="skeleton-row">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-main">
            <div class="skeleton-line w-60"></div>
            <div class="skeleton-line w-80"></div>
          </div>
          <div class="skeleton-pill"></div>
        </div>
      </div>`).join('')}</div>`;
  }
  if (variant === 'dashboard') {
    return `<div class="skeleton-stack" aria-busy="true" aria-label="Memuat dasbor">
      <div class="skeleton-kpi-grid">${Array.from({ length: 3 }, () => `
        <div class="skeleton-card">
          <div class="skeleton-line w-40"></div>
          <div class="skeleton-line w-60 is-tall"></div>
          <div class="skeleton-line w-80"></div>
        </div>`).join('')}</div>
      ${Array.from({ length: n }, () => `
        <div class="skeleton-card is-list">
          <div class="skeleton-row">
            <div class="skeleton-avatar"></div>
            <div class="skeleton-main">
              <div class="skeleton-line w-60"></div>
              <div class="skeleton-line w-80"></div>
            </div>
            <div class="skeleton-pill"></div>
          </div>
        </div>`).join('')}
    </div>`;
  }
  return `<div class="skeleton-stack" aria-busy="true" aria-label="Memuat data">${Array.from({ length: n }, () => `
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

// URL Google Apps Script tertanam permanen (override opsional lewat env STO_CLOUD_URL di /app-config.json)
const CLOUD_URL = 'https://script.google.com/macros/s/AKfycbxPuFBhzUa_JZFK5yYNPwC2tgHCczYC_nd0oJA0VfUzGMRQUJNCXTQMwUUTwK12Urt-/exec';

// ====== TOAST STACK & INLINE STATUS ======
let _toastSeq = 0;
const _toastRecords = new Map();

function _removeToastRecord(rec) {
  if (!rec) return;
  if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
  if (rec.exitTimer) { clearTimeout(rec.exitTimer); rec.exitTimer = null; }
  _toastRecords.delete(rec.id);
  const stack = document.getElementById('toast');
  if (stack && Array.isArray(stack.children)) {
    const idx = stack.children.indexOf(rec.el);
    if (idx >= 0) stack.children.splice(idx, 1);
  }
  if (rec.el && typeof rec.el.remove === 'function') rec.el.remove();
}

function dismissToast(toastId) {
  const rec = _toastRecords.get(String(toastId || ''));
  if (!rec || rec.closing) return;
  rec.closing = true;
  if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
  if (rec.el && rec.el.classList) {
    rec.el.classList.remove('show');
    rec.el.classList.add('is-leaving');
  }
  rec.exitTimer = setTimeout(() => _removeToastRecord(rec), 200);
}

function _scheduleToastAutoClose(rec, ms) {
  if (!rec || rec.closing) return;
  if (rec.timer) clearTimeout(rec.timer);
  rec.remainingMs = ms;
  rec.startedAt = Date.now();
  rec.timer = setTimeout(() => dismissToast(rec.id), ms);
}

function dismissToastByKey(key) {
  if (!key) return;
  for (const rec of _toastRecords.values()) {
    if (!rec.closing && rec.key === key) dismissToast(rec.id);
  }
}

function showToast(msg, type = 'info', opts = {}) {
  const stack = document.getElementById('toast');
  if (!stack) return '';
  const cleanMsg = String(msg === undefined || msg === null ? '' : msg);
  const safeType = (type === 'success' || type === 'error' || type === 'warn') ? type : 'info';
  const slotKey = (opts && typeof opts.key === 'string' && opts.key.trim()) ? opts.key.trim() : '';
  const duration = Number(opts && opts.duration) > 0
    ? Number(opts.duration)
    : (safeType === 'error' ? 4200 : (safeType === 'warn' ? 3600 : (safeType === 'success' ? 2400 : 2400)));
  const durClass = duration >= 4000 ? 'toast-dur-long' : (duration >= 3200 ? 'toast-dur-med' : (duration >= 2500 ? 'toast-dur-short' : 'toast-dur-xs'));
  const icon = safeType === 'success' ? SVG.check : (safeType === 'error' ? SVG.error : (safeType === 'warn' ? SVG.warn : SVG.info));

  const silentSound = !!(opts && opts.silentSound);
  if (safeType === 'error' && !silentSound && typeof playTxSound === 'function') playTxSound('error', 'toast-err');

  // Replace existing active toast in the same slot key OR identical active message to prevent stacking
  for (const existing of _toastRecords.values()) {
    const sameExact = !existing.closing && existing.type === safeType && existing.msg === cleanMsg;
    const sameKey = !existing.closing && slotKey && existing.key === slotKey;
    if (sameExact || sameKey) {
      existing.type = safeType;
      existing.msg = cleanMsg;
      if (existing.el) {
        if (sameKey) {
          existing.el.className = `toast-item toast-${safeType} ${durClass} show`;
          existing.el.setAttribute('role', safeType === 'error' ? 'alert' : 'status');
          const icEl = existing.el.querySelector ? existing.el.querySelector('.toast-ic') : null;
          const msgEl = existing.el.querySelector ? existing.el.querySelector('.toast-msg') : null;
          const progEl = existing.el.querySelector ? existing.el.querySelector('.toast-prog') : null;
          if (icEl) icEl.innerHTML = icon;
          if (msgEl) msgEl.textContent = cleanMsg;
          if (progEl && progEl.style) {
            progEl.style.animation = 'none';
            void progEl.offsetWidth;
            progEl.style.animation = '';
          }
        }
        if (existing.el.classList) {
          existing.el.classList.remove('is-pulsing');
          void existing.el.offsetWidth;
          existing.el.classList.add('is-pulsing');
        }
      }
      _scheduleToastAutoClose(existing, duration);
      return existing.id;
    }
  }

  // Cap visible toast stack at 3 items
  const active = [..._toastRecords.values()].filter(r => !r.closing);
  if (active.length >= 3) {
    _removeToastRecord(active[0]);
  }

  const id = 't_' + (++_toastSeq);
  const item = document.createElement('div');
  item.className = `toast-item toast-${safeType} ${durClass}`;
  item.dataset.toastId = id;
  if (slotKey) item.dataset.toastKey = slotKey;
  item.setAttribute('role', safeType === 'error' ? 'alert' : 'status');
  item.setAttribute('aria-atomic', 'true');
  item.innerHTML = `
    <span class="toast-ic" aria-hidden="true">${icon}</span>
    <span class="toast-msg">${escapeHtml(cleanMsg)}</span>
    <button type="button" class="toast-close" data-act="dismiss-toast" data-toast-id="${id}" aria-label="Tutup notifikasi">${SVG.close}</button>
    <span class="toast-prog" aria-hidden="true"></span>`;

  const rec = {
    id,
    key: slotKey,
    type: safeType,
    msg: cleanMsg,
    el: item,
    timer: null,
    exitTimer: null,
    closing: false,
    paused: false,
    remainingMs: duration,
    startedAt: Date.now()
  };
  _toastRecords.set(id, rec);

  const pause = () => {
    if (rec.closing || rec.paused) return;
    rec.paused = true;
    const elapsed = Date.now() - rec.startedAt;
    rec.remainingMs = Math.max(800, rec.remainingMs - elapsed);
    if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
    if (item.classList) item.classList.add('is-paused');
  };
  const resume = () => {
    if (rec.closing || !rec.paused) return;
    rec.paused = false;
    if (item.classList) item.classList.remove('is-paused');
    _scheduleToastAutoClose(rec, rec.remainingMs);
  };
  item.addEventListener('mouseenter', pause);
  item.addEventListener('mouseleave', resume);
  item.addEventListener('focusin', pause);
  item.addEventListener('focusout', resume);

  stack.appendChild(item);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (!rec.closing && item.classList) item.classList.add('show');
    });
  } else if (item.classList) {
    item.classList.add('show');
  }
  _scheduleToastAutoClose(rec, duration);
  return id;
}

const statusTimers = {};
function scheduleStatusClear(elementId, ms) {
  if (statusTimers[elementId]) clearTimeout(statusTimers[elementId]);
  const wait = Math.max(300, Number(ms) || 4000);
  statusTimers[elementId] = setTimeout(() => {
    const el = document.getElementById(elementId);
    if (!el) return;
    const box = el.querySelector ? el.querySelector('.settings-status') : null;
    if (box && box.classList) {
      box.classList.add('is-hiding');
      statusTimers[elementId] = setTimeout(() => {
        const cur = document.getElementById(elementId);
        if (cur) cur.innerHTML = '';
      }, 200);
    } else {
      el.innerHTML = '';
    }
  }, wait);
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
function isAmbiguousUnit(unit) {
  const u = String(unit === undefined || unit === null ? '' : unit).trim();
  if (!u) return false;
  return /^\d/.test(u) || (u.length > 8 && /\d/.test(u));
}
function resolveWarehouseLabel(sheetName, fallbackName) {
  const sn = String(sheetName || '').trim();
  const fb = String(fallbackName || '').trim();
  const accs = (typeof appState !== 'undefined' && appState && Array.isArray(appState.accounts)) ? appState.accounts : [];
  if (sn && sn !== '-') {
    const hit = accs.find(a => a && String(a.sheetName || '').trim() === sn);
    if (hit && hit.name) return String(hit.name).trim();
  }
  if (fb && fb !== '-') return fb;
  if (sn && sn !== '-') return sn;
  const cur = (typeof appState !== 'undefined' && appState && appState.currentAccount) ? appState.currentAccount : null;
  if (cur && (cur.name || cur.sheetName)) return String(cur.name || cur.sheetName).trim();
  return '';
}
function whOriginBadgeHtml(label, sheetName, opts) {
  const o = opts || {};
  const sn = String(sheetName || '').trim();
  const lbl = resolveWarehouseLabel(sn, label);
  if (!lbl) return '';
  const cls = ['wh-origin-badge', o.compact ? 'is-compact' : '', o.hero ? 'is-hero' : '', o.inline ? 'is-inline' : ''].filter(Boolean).join(' ');
  const titleTxt = (sn && sn !== '-' && sn !== lbl) ? `Gudang asal: ${lbl} (Sheet: ${sn})` : `Gudang asal: ${lbl}`;
  const ic = '<svg class="wh-origin-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/></svg>';
  const prefix = o.prefix ? `<span class="wh-origin-pfx">${escapeHtml(o.prefix)}</span>` : '';
  return `<span class="${cls}" title="${escapeHtml(titleTxt)}">${ic}${prefix}<span class="wh-origin-txt">${escapeHtml(lbl)}</span></span>`;
}
function formatVariancePlain(selisih, unit, statusKey) {
  if (selisih === null || selisih === undefined || selisih === '' || !isFinite(Number(selisih))) return '–';
  const n = Number(selisih);
  const rawU = unit ? String(unit).trim() : '';
  const u = (rawU && !isAmbiguousUnit(rawU)) ? ' ' + rawU : '';
  if (Math.abs(n) < 1e-9 || statusKey === 'match') return 'Sesuai';
  const fmt = typeof fmtNumId === 'function' ? fmtNumId(Math.abs(n)) : Number(Math.abs(n)).toLocaleString('id-ID');
  return (n > 0 ? 'Lebih ' : 'Kurang ') + fmt + u;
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
