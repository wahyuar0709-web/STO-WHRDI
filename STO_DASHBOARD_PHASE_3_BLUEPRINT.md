# STO-WHRDI / RDI-STO — Phase 3: 14-Section Implementation & UX Blueprint

---

## 1. Information Architecture & Primary Concept
- **Core Concept**: **ITEM ACTUAL & LOCATION DISTRIBUTION** — answering *What item*, *How many units physically*, and *Where* above the fold.
- **Primary Tab / Mode**: **`actual` (Item Aktual & Lokasi)** — default active operational workspace.
- **Secondary Analytical Tabs** (accessible via top segmented switcher without cluttering operational flow):
  - **`audit` (Baris & Selisih)**: Flat audit rows + IRA/Date/Trend chart (blind-gated).
  - **`ledger` (Mutasi & Anomali)**: Daily ledger movements, Top Movers, Negative Projection Anomalies, and Category Flow — **strictly hidden/blocked during `isWarehouseBlindContext`**.

---

## 2. Three-Level Drill Hierarchy (`COMBINED_TOTAL_FIRST` + `BOTH`)

1. **Level 1 — Item Summary (Default Collapsed)**:
   - Displays one row/card per `(Material Code, Unit)` showing:
     - Identity: `Kode Material` (monospace), `Material Name`, `Spesifikasi` / `Kategori` (`·`-separated unboxed metadata).
     - Combined Physical Total (`tabular-nums`): e.g. **`25 Pcs`**, **`0 Pcs`**, or **`–`** when `NOT_COUNTED`.
     - Coverage Status & Progress: `COUNTED_WITH_QTY` (`Lengkap · 3/3 lokasi`), `COUNTED_ZERO` (`Terhitung 0 · 1/1 lokasi`), `PARTIALLY_COUNTED` (`Sebagian · 1/2 lokasi`), or `NOT_COUNTED` (`Belum dihitung · 0/2 lokasi`).
     - Operational Flags (unboxed inline text, zero-pill bloat): `N lokasi`, `N batch` (if >1), `Temuan baru` (`rakAdded`), `Belum sinkron` (`UNSYNCED`), and (unblinded only) `Perlu Ulang` / `Terverif`.
     - Unblinded optional secondary subtext: `Sistem X · Selisih +/-Y` (completely omitted from DOM when blinded).
   - **Rule**: All Level 1 items start **collapsed**. Clicking any Level 1 item row/chevron toggles `expandedItems` to open Level 2.

2. **Level 2 — Location Distribution (In-Context Expansion)**:
   - Opens directly beneath the selected Level 1 Item (nested sub-panel on desktop; indented inset drawer on mobile).
   - Displays **every scoped location** for `(Material Code, Unit)` (`ALL_ZERO`):
     - Location name (`Lokasi`), optional `lokasiAsal` (`Pindah dari ...`), `rakAdded` (`Temuan lokasi baru`), `notFoundAtLoc` (`Tak ditemukan di rak`).
     - **Aggregated Physical Quantity per Location** (`locTotalFisik` or `–` if `NOT_COUNTED`) + coverage (`COUNTED_WITH_QTY`, `COUNTED_ZERO`, `PARTIALLY_COUNTED`, `NOT_COUNTED`).
     - If multiple batches exist at a location, renders inline Batch sub-chips/lines (`Batch B1: 4 · Batch B2: 6`) cleanly aligned with `tabular-nums`.
     - Summarized count metadata: operator names, last count timestamp, No Tag STO tokens, and quick **"Rincian Hitungan (N)"** button + **"Hitung / Cycle Count"** action (`dash-cycle-sku`).

3. **Level 3 — Count Details (Record Traceability Panel)**:
   - Clicking any Level 2 Location opens the individual physical count record list directly underneath that location:
     - **Shared Session**: Lists every `operators[]` contribution (`operator`, `qty`, `ts`, `tagNo`, `note`, `batch`, `sessionId` if multi-session).
     - **Solo Session**: Lists the exact authoritative row count record (`countedBy`, `qty`, `countedAt`, `tagNo`, `calcNote`, `recounted` verification info when unblinded).
     - **Uncounted Bin**: Explicit `"Belum ada catatan hitungan fisik untuk lokasi ini."`
   - **Invariant**: Sum of Level 3 quantities === Level 2 location quantity; sum of Level 2 location quantities === Level 1 combined physical total (excluding `null` uncounted bins).

---

## 3. Header, Session Scope Switcher & Summary Strip

- **Header Control Strip**:
  - Warehouse Dropdown (`dash-warehouse`), Manual Refresh (`dash-refresh`), Operational Summary Copy (`dash-copy`), Export Menu/Buttons (`Excel`, `PDF`, and `Rekonsiliasi ERP` — `Rekonsiliasi ERP` hidden/blocked during Blind Count).
- **Session Scope Bar (Preventing Silent Double-Counting)**:
  - Selector `dash-scope-mode`:
    - **`Sesi Aktif / Terbaru` (Default)**: Automatically picks the live `shared` session, active `draft`, or most recent `final` session for the selected warehouse, displaying exact active session pill (`LIVE BERSAMA` / `DRAFT` / `FINAL · tanggal · operator`).
    - **`Pilih Sesi Tertentu`**: Lets users switch cleanly to any historical session (`_Sessions` + `_Counts` live).
    - **`Bandingkan Multi-Sesi (Historis)`**: Explicit opt-in multi-session aggregation with clear warning banner `"Mode Gabungan Multi-Sesi aktif"`.
- **Operational Summary Strip (4 Compact KPI Cells, Above the Fold)**:
  1. **Item Terhitung**: `CountedItems / TotalItems` (`WithQty` + `CountedZero` vs `Partial` + `Uncounted`).
  2. **Total Unit Fisik**: Combined physical qty across counted items (or unit summary breakdown `"240 Pcs · 12 Box"` if mixed UOMs exist!).
  3. **Cakupan Lokasi**: `CountedBins / TotalScopedBins` bins (`N lokasi aktif`, `N temuan rak baru`).
  4. **Status Sesi / Sinkronisasi**: Session status (`Final` / `Sesi Bersama Live` / `Draft`) + `UNSYNCED` local pending warning if any; unblinded shows `Perlu Ulang: N` cleanly.

---

## 4. Filter, Search & Tag Spotlight Specification
- **Primary Search (`dash-search` / `dash-f-search-mob`)**: Instant 140ms-debounced search across `Material Code`, `Material Name`, `Spesifikasi`, `Batch`, `Lokasi`, `No Tag STO`, and `Operator`.
- **Coverage Tabs (`dash-coverage-tab`)**:
  - `all` (`Semua`), `with_qty` (`Ada Fisik >0`), `zero` (`Fisik = 0`), `partial` (`Sebagian`), `not_counted` (`Belum Dihitung`), `rak_added` (`Temuan Rak`), plus `recount` (`Perlu Ulang` — **shown ONLY when `!blindContext`**).
- **Filter Drawer (`dash-filter-advanced`)**:
  - `Scope/Status Sesi`, `Pilih Sesi`, `Tanggal`, `Lokasi`, `Operator`, `Kategori`, and `Kondisi` (`selisih`, `zeroSistem`, `unverifiedRecount` **strictly omitted when `blindContext` is true**; `zeroSistem` checks `it.sistem !== null && Number(it.sistem) === 0`).
- **Tag Spotlight (`buildTagSpotlightHtml`)**: Preserved above Level 1 list whenever search query matches `No Tag STO`.

---

## 5. Responsive Layout & Density Rules (`375–430px` Mobile vs `>=1024px` Desktop)

- **Mobile (`< 768px`, tested at `375px` & `414px`)**:
  - Single-column full-width cards using existing `.list-card` & `.mcard-row` patterns.
  - Sticky search bar height capped strictly `<= 64px` (`< 15%` viewport).
  - Minimum `44px × 44px` hitboxes on every Level 1 accordion row, Level 2 location button, filter tab, and action button.
  - Card density capped: Level 1 mobile card shows <= 3 clean lines (Code + Status, Item Name + Spec, `Lokasi coverage · Qty Fisik` on right with `tabular-nums`).
- **Desktop (`>= 1024px`, tested at `1280px` & `1440px`)**:
  - Uses existing `.is-report-wide` container width (`max-width: 1280px`).
  - Level 1 renders as a crisp high-density operational table (`Kode & Material`, `Cakupan Lokasi`, `Total Fisik`, `Status Hitung`, `Terakhir / Operator`, `Aksi`).
  - Expanding a Level 1 row inserts a full-width `.dash-lvl2-row` panel cleanly below it with nested Level 2 Location cards/rows and expandable Level 3 Count Detail timelines.

---

## 6. Visual Design System & Anti-Slop Discipline
- **Color & Surface Tokens**: Strictly reuse existing `--bg`, `--card`, `--surface2`, `--bdr`, `--divider`, `--tx`, `--tx2`, `--tx3`, `--blue`, `--green`, `--warn`, `--err` across light & `.dark` modes.
- **Zero-Pill Discipline**: Do NOT wrap every tag/batch/location in rounded pill badges. Use `·`-separated muted metadata (`12px`, `--tx3`) for static attributes (`Batch B1 · 3 lokasi · Budi`) and reserve subtle semantic status chips strictly for operational status (`COUNTED_ZERO`, `PARTIAL`, `NOT_COUNTED`, `UNSYNCED`, `PENDING_RECOUNT`).
- **Numeric Discipline**: Apply `.tnum` (`font-variant-numeric: tabular-nums`) on all physical quantities, bin counts (`2/3`), timestamps, and totals.
- **Single-Elevation Containment**: No nested shadowed cards inside cards; Level 2 uses subtle `--surface2` background with crisp `1px solid var(--divider)` hairlines; Level 3 uses clean timeline markers.

---

## 7. Secondary Views (`audit` & `ledger`) & Widget Disposition
- **Tab `audit` (Baris & Selisih)**: Houses the legacy flat row inspection table (`_dash.lastFilteredItems`), Date Breakdown panel, and SVG Trend Chart (`buildDashTrendSvg`). When `isWarehouseBlindContext === true`, IRA/Diff mode & variance columns stay redacted (`Blind`).
- **Tab `ledger` (Mutasi & Anomali)**: Houses `opsCardHtml` (Daily IN/OUT/MOVE/REJECT KPI strip, Top Movers, Negative Projection Bins, Category Flow). **Hidden & disabled from tab bar + `dashLoadWarehouseLedger` skips loading master quantities whenever `isWarehouseBlindContext === true`!**

---

## 8. Export & Clipboard Contracts
1. **`dashCopySummary()`**: Generates an operational summary first (Warehouse, Session Scope, Coverage `Counted/Total Items`, `Physical Qty Totals`, Top Locations), appending IRA/Variance lines ONLY when `!isWarehouseBlindContext` and session is unmasked.
2. **`dashExportExcel()`**: Exports **two sheets** when in operational mode:
   - Sheet 1: `Rekap Per Item` (Level 1 Combined Totals + Location Count + Coverage Status).
   - Sheet 2: `Distribusi Lokasi & Detail` (Level 2/3 rows with operator, timestamp, tag, calcNote).
   - Strictly redacts `Qty Sistem`, `Selisih`, `Selisih %` on blind-masked rows and masks `mutNet/In/Out/Reject` in `buildStoExportRows`.
3. **`dashExportPdf()`**: Respects blind masking cleanly (`Sistem` & `Selisih` show `Blind` or `-`, operational summary header shows physical coverage).
4. **`dashExportReconcile()`**: **Strictly blocked** with error toast & hidden/disabled button if `isWarehouseBlindContext === true` or any selected row is `blindMasked`, AND passes explicit `blindMask` into `exportErpReconciliationExcel`.

---

## 9. Pure Aggregation & Security Architecture (`js/features/dashboard.js`)

Expose pure deterministic functions in global scope (accessible to `vm` unit tests in `tests/run.js`):
- `dashResolveBlindContext(auth, config, sessions, loadedCache)`: Returns `{ isBlindContext: boolean, reason: string }`.
- `dashSelectAuthoritativeSessions(sessions, opts)`: Implements `latest` / `single` / `multi` scope resolution, prioritizing active `shared` -> own active `draft` -> latest `final`.
- `dashNormalizeRowCoverage(rawRow, ctx)`: Applies the live-partial vs finalized walk-mode zero rule, maps `COUNTED_WITH_QTY` / `COUNTED_ZERO` / `NOT_COUNTED`, and builds honest `countRecords[]` (`operators[]` for shared, authoritative row record for solo, empty for uncounted).
- `dashBuildOperationalModel(loadedSessions, opts)`: Produces `{ items: ItemNode[], kpis, locationsOpt, operatorsOpt, categoriesOpt, unitsBreakdown, blindContext }`:
  - Keys Level 1 on `(normCode, normUnit)`.
  - Builds Level 2 Location nodes (`batches[]`, `countRecords[]`, `locStatus`, `locTotalFisik`).
  - Computes `PARTIALLY_COUNTED` accurately when `0 < countedBins < totalBins`.
  - Redacts ALL system stock/variance fields (`totalSistem: null`, `netSelisih: null`, `needRecount: false`) on any blinded row/item/node.

---

## 10. Backend & Cross-Module Hardening Plan
1. **`Code.gs` (`handleGetMaster`)**: When `!isAdmin && (cfg.blindCount || warehouseHasActiveBlindSession)`, strip `'Stok Inventory'` and `'Stok Master'` from returned master rows and attach boolean `hasPositiveStock: Number(val) > 0` so solo sampling start (`!includeZero` filter) continues working without ever leaking numeric system quantities over the network! (Plus confirm `handleSaveSession` restores `stokSistem` on save as verified at `Code.gs:1780-1801`).
2. **`js/core/events.js` + `js/features/mutations.js`**:
   - Register `dash-scope`, `dash-tab`, `dash-toggle-item`, `dash-toggle-loc`, `dash-coverage-tab` cleanly in `events.js`.
   - Enforce `isBlind` inside `open-stock-card` (`events.js:149-159`) whenever opened from Dashboard during `isWarehouseBlindContext` (checking `typeof dashIsBlindContext === 'function' && dashIsBlindContext()`), AND double-enforce inside `openStockCardModal` (`mutations.js:932`) if `appState.auth.role !== 'admin'` and warehouse has blind lock/active blind session.
3. **`js/features/reports-upload.js`**:
   - Mask `mutNet`, `mutIn`, `mutOut`, `mutReject` in `buildStoExportRows` (`:2031-2034`) as `'Tertutup'` when `blindMask` is true.
   - Guard `exportErpReconciliationExcel` (`:2245`) so if `blindMask === true`, non-admin cannot export ERP adjustments/projections.

---

## 11. State Management & Performance Strategy
- Expand/collapse state stored in `_dash.expandedItems` (`Set<string>` keyed by `itemKey`) and `_dash.expandedLocs` (`Set<string>` keyed by `itemKey + '\u0001' + locKey`).
- Both Sets default to empty (`COMBINED_TOTAL_FIRST`) and reset cleanly on warehouse change (`dashSelectWarehouse`).
- Pagination (`_dash.limit`, default `100` Level 1 items) keeps initial DOM node count low even on 2,000+ SKU warehouses.
- `_dashCollectMemo` caches both the authoritative flat audit rows AND the 3-level operational model keyed by `(warehouseKey, memoVersion, scopeMode, sessionId, blindContext, filterSignature)`.

---

## 12. Accessibility & CSP Compliance Checklist
- Strict CSP (`index.html:13`): Zero `style="..."` script execution, zero inline `onclick=`/`onchange=`; all interactive elements are `<button type="button">` with `data-act="..."`, `aria-expanded`, `aria-controls`, or `<select>`/`<input>` with `data-change`/`data-input`.
- Keyboard navigation: Enter/Space triggers `dash-toggle-item` and `dash-toggle-loc` buttons natively.
- Contrast: All text uses `--tx`, `--tx2`, `--tx3`, `--blue`, `--green`, `--warn`, `--err` verified in both light and `.dark` themes.
- Touch targets: Mobile Level 1 headers, Level 2 location rows, and tabs enforce `min-height: 44px`.

---

## 13. Verification & Automated Test Plan (`tests/run.js`)
Add deterministic test suites verifying:
1. **Scenarios A–M Unit Suite**: Exact verification of `COUNTED_WITH_QTY`, `COUNTED_ZERO`, `PARTIALLY_COUNTED`, `NOT_COUNTED`, live Walk-Mode strictness (D), `rakAdded` (F), Shared `operators[]` + `del: true` (G), Offline `UNSYNCED` (H), Multi-batch distribution (I), Mixed-UOM partitioning (J), Multi-session `latest` default non-doubling (L).
2. **Live Shared Session Loading**: Confirm `dashEnsureMatchingSessionsLoaded` includes `status === 'shared'` and `dashReadLocalSessionsForWarehouse` merges `sh_snap_*`.
3. **Blind Count End-to-End Leakage Suite (M)**:
   - `Code.gs` `handleGetMaster` omits `'Stok Inventory'` for non-admin during blind lock (`hasPositiveStock` preserved, numeric stock absent).
   - Dashboard model (`dashBuildOperationalModel`) & rendered HTML contain ZERO `stokSistem`, `stokMaster`, `negativeBins`, `IRA`, or `Selisih` substrings when blinded.
   - `dashExportReconcile` blocks when blind; `buildStoExportRows` masks `mutNet/In/Out/Reject`; `open-stock-card` sets `blind = true` from Dashboard during blind context.
4. **Live Port-3000 Browser Verification**: Render seeded dashboard states at `1280px` desktop and `375px` mobile widths, verify 3-level expand/collapse DOM interactions, zero console errors, zero 404/CSP errors, and full `npm run lint` + `npm test` pass.

---

## 14. Rollout & Deployment Notes
- Keep `APP_VERSION` (`5.2.0`) aligned across `package.json`, `js/core/config.js`, `sw.js`, and `tests/run.js` (or document cache bump carefully—existing tests assert `5.2.0` consistency across files, so preserve `5.2.0` cleanly unless bumping all 4 files).
- **Important Maintainer Action**: Because `Code.gs` receives server-side `handleGetMaster` blind-count hardening, the maintainer must publish a new Apps Script deployment version (`Deploy -> Manage deployments -> New version`) for production Google Sheets enforcement, while client-side guards protect all UI/export/storage surfaces immediately.
