# STO-WHRDI / RDI-STO — Phase E: Final Validation Report

**Baseline**: `main` · `APP_VERSION` `5.2.0`  
**Modified Runtime Files**: `js/features/dashboard.js`, `styles/app.css`, `index.html`, `server.js`, `sw.js`, `tests/run.js`  
**Untouched Core/Backend Files**: `Code.gs`, `manifest.json`, `package.json`, `js/core/*`, `js/features/sampling.js`, `js/features/mutations.js`, `js/features/reports-upload.js`, `js/features/app.js`, and existing `STO_DASHBOARD_PHASE_1..3_*.md` docs.

---

## 1. Automated Verification Results (Actually Executed)

| Verification Command / Tool | Status | Exact Result |
|---|---|---|
| `npm run lint` (`node --check` across all 14 JS modules) | **PASS** | Exit code `0`; zero syntax errors across `server.js`, `sw.js`, `xlsx-worker.js`, `tests/run.js`, `js/core/*.js`, `js/features/*.js`. |
| `npm test` (`node tests/run.js`) | **PASS** | **36 passed, 0 failed** (including `Test 1`–`Test 22`, `Reg-01`–`Reg-14`). |
| `compile_applet` | **PASS** | Build succeeded — applet compiled cleanly. |
| `lint_applet` | **PASS** | Linting completed with exit code `0`. |

### Regression Coverage Verified (`Reg-10` through `Reg-14`)
1. **3-Level Operational Hierarchy (`Reg-10`)**:
   - Collapsed default (`COMBINED_TOTAL_FIRST`) with interactive Level 1 → Level 2 → Level 3 drill-down.
   - `COUNTED_ZERO` vs `NOT_COUNTED`, live Walk-Mode strictness, mixed-UOM separation (`(normCode, normUnit)`), shared `operators[]` aggregation (excluding `del: true`), and `latest` vs `multi` scope non-doubling.
2. **Same-Location Multi-Batch & `null` Uncounted Totals (`Reg-13`)**:
   - Verified `dashBuildOperationalModel()` classifies both Level 2 (`locStatus`) and Level 1 (`itemStatus`) as `PARTIALLY_COUNTED` when 1 location contains a counted batch and an uncounted batch (`hasPartialLoc || it.countedBins < it.totalBins`).
   - Verified `totalFisik === null` and `displayQty === null` when an item is completely `NOT_COUNTED`.
3. **Export Coverage Fidelity & Blind Count Non-Leakage (`Reg-12` & `Reg-13`)**:
   - `dashExportExcel()` exports `_dash.lastFilteredOpItems` honoring active `f.covTab` (`zero`, `partial`, `not_counted`, `rak_added`).
   - `dashExportPdf()` filters rows by active `f.covTab` items and omits `Sistem` & `Selisih` columns completely when `blindCtx === true`.
   - `Reg-12` continues verifying zero system-stock leakage across `Code.gs`, Dashboard DOM, Stock Card (`blind: true`), `Mutasi & Anomali`, `Rekonsiliasi ERP`, and `buildStoExportRows`.
4. **Scope Fetch Isolation, Inline Single-Session Picker, & Cycle Count Fallback (`Reg-11` & `Reg-13`)**:
   - `dashEnsureMatchingSessionsLoaded()` in `latest` mode loads strictly the authoritative session (`['S-NEW']`) without auto-fetching unrelated historical sessions.
   - Switching to `scopeMode === 'single'` renders `#dash-f-session-inline` directly inside `.dash-scope-bar`, and broken `viewMode` (`Per Baris | Per Item`) toggle is removed from `audit` tab.
   - `dashStartCycleCountForSku()` falls back to `_dash.lastOpModel.items` locations when `_dash.mutMasterRows` is cleared during Blind Count.
5. **PWA, CSP, Asset Completeness & Live Express HTTP Checks (`Test 2`–`Test 4`, `Test 18`, `Test 20`)**:
   - Strict CSP, zero inline event handlers (`on*=`), complete `events.js` action mapping, version sync `5.2.0` across `package.json`, `index.html`, and `sw.js`, and Express static/security header serving all pass.
6. **Dashboard UI Responsiveness & Focus Guard (`Reg-14`)**:
   - `<button>` clicks inside `zTop` (`scopeMode`, `opTab`) update DOM immediately without being blocked by `activeElement` containment, while `<input>` controls keep focus guard.
   - Non-scope filters (`covTab`, `rowTab`, `query`, dropdown item/lokasi/operator/kategori) preserve `_dash.memoVersion` and derived pre-render memo; mobile `Filter` button and Level 1/2/3 accordion toggles (`toggleItem`, `toggleLoc`, `collapseAll`) patch DOM directly; and `opTab === 'audit'` in `latest` mode skips unnecessary historical session fetches.
6. **Dashboard UI Responsiveness & Focus Guard (`Reg-14`)**:
   - `<button>` clicks inside `zTop` (`scopeMode`, `opTab`) update DOM immediately without being blocked by `activeElement` containment, while `<input>` controls keep focus guard.
   - Non-scope filters (`covTab`, `rowTab`, `query`, dropdown item/lokasi/operator/kategori) preserve `_dash.memoVersion` and derived pre-render memo; mobile `Filter` button and Level 1/2/3 accordion toggles (`toggleItem`, `toggleLoc`, `collapseAll`) patch DOM directly; and `opTab === 'audit'` in `latest` mode skips unnecessary historical session fetches.

---

## 2. Responsive Layout & Live Browser Inspection Status

- **Live Headless Browser Verification (`375px`, `414px`, `768px`, `1280px`, `1440px`)**: **NOT RUN** (`which chromium chromium-browser google-chrome firefox playwright` returned `NO_LOCAL_BROWSER` in this container environment). Do **not** treat static CSS review as a live browser visual pass.
- **Static CSS Breakpoint Audit (`styles/app.css`)**:
  - **`<= 767px` (`375px`, `414px` Mobile)**: `.dash-hero-actions` uses `display:flex; flex-wrap:wrap;` with full-width `.dash-head-select` and flexible `.dash-hero-btn` (`min-width:86px; min-height:38px`); `.dash-op-tabs` wraps cleanly with `flex:1 1 calc(33.33% - 6px); min-width:108px`; compact `.dash-hero`, `.dash-kpi-strip`, and `.dash-scope-bar` reduce above-the-fold height; `.dash-scope-select` expands to `100%`; `covTabsStripHtml` renders horizontally scrollable above `.mobile-cards-wrap`.
  - **`>= 768px` (Tablet) & `>= 900px` / `>= 1024px` (Desktop `1280px`, `1440px`)**: `.dash-kpi-strip` expands to 4 columns at `>=900px`; `.desktop-table-wrap` replaces `.mobile-cards-wrap`; `.dash-chev-btn` target increased to `40px × 40px`.

---

## 3. Recommended Manual Visual Smoke Check (Before Merge / Release)

Because no headless browser binary exists in this container, run a quick visual check in Chrome DevTools Device Mode (`375×812`, `414×896`, `768×1024`, `1280×800`, `1440×900`) against the running server on port `3000`:
1. Open **Dashboard Operasional STO** from Home and confirm Level 1 items, coverage tabs (`Semua`, `Ada Fisik`, `Fisik = 0`, `Sebagian`, `Belum Dihitung`), and 3-level expand (`Item` → `Lokasi` → `Rincian Hitung`) wrap cleanly with zero horizontal overflow.
2. Toggle **Pilih Sesi** (`single`) and verify `#dash-f-session-inline` selects sessions smoothly on both mobile and desktop.
3. Verify an operator session with **Blind Count active** confirms `Rekonsiliasi ERP`, `Mutasi & Anomali`, system stock, `IRA`, and PDF `Sistem`/`Selisih` columns remain hidden.
