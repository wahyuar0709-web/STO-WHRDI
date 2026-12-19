# STO-WHRDI / RDI-STO — Phase B: Feature Rationalization Matrix

**Objective**: Classify every existing dashboard UI feature, KPI, tab, filter, panel, export, and internal workflow based on warehouse operational value (*What item was found, how much physically, and where*), while validating every cross-module and automated-test dependency before recommending any simplification or removal.

---

## 1. Workflow Dependency Map (Verified Cross-Module Consumers)

Before classifying any dashboard element, dependencies outside `js/features/dashboard.js` were verified across `index.html`, `js/features/*.js`, `js/core/events.js`, and `tests/run.js`:

| Dashboard Symbol / Element | External Dependents | Preservation Requirement |
|---|---|---|
| `_dash.warehouseKey`, `_dash.sessions`, `_dash.cache`, `dashInvalidateMemo`, `dashAccountByKey`, `dashDateKey`, `dashDateGroupLabel`, `dashFmtDateOnly` | `app.js`, `reports-upload.js`, `tests/run.js` (`Test 10`, `Test 18`, `Reg-10`..`12`) | **MUST KEEP** exact signatures and state fields. |
| `enterDashboardPage`, `dashSelectWarehouse`, `dashCollectLoadedRows`, `dashNormalizeRowCoverage`, `dashBuildOperationalModel`, `dashEnsureMatchingSessionsLoaded`, `dashReadLocalSessionsForWarehouse`, `dashIsBlindContext` | `events.js`, `mutations.js:933`, `app.js:132`, `tests/run.js` (`Test 10`, `Reg-10`..`12`) | **MUST KEEP** pure exports & global API. |
| `dashStartCycleCountForSku` | `events.js:122`, Level 2 & Ledger action buttons, `tests/run.js` (`Test 15`) | **MUST KEEP** DOM drive (`#smp-search`, `radio[name=sampling-mode]`, `#sampling-zone-filter`). |
| `dashExportExcel`, `dashExportPdf`, `dashExportReconcile`, `dashCopySummary` | `events.js:118-121`, `tests/run.js` (`Test 18`, `Reg-12`) | **MUST KEEP** entry points & Blind Count guards. |
| `dashHandleClick`, `dashUpdateFilter`, `dashResetFilters`, `dashOnSearchInput`, `dashToggleMobileFilter`, `dashPreviewTrendDate` | `events.js:112-128, 299, 350-356, 390-406`, `Reg-10` | **MUST KEEP** event hooks cleanly mapped to `events.js`. |

---

## 2. Feature Classification Matrix

### A. Navigation, Header & Session Scope

| # | Current Feature / Element | Source Location | Classification | Rationale & Warehouse Operational Impact |
|---|---|---|---|---|
| **A1** | **Home Mobile Entry Card (`Dasbor Analitik Stok`)** | `index.html:212-219` | **SIMPLIFY** | Title/subtitle currently says *"Dasbor Analitik Stok — Tren akurasi IRA, umur stok, & ringkasan selisih"*. Update copy to operational focus (*"Dasbor Stok Fisik (STO) — Item aktual, distribusi lokasi, & riwayat hitung"*), removing analytics/IRA framing. |
| **A2** | **Warehouse Selector (`#dash-warehouse`) & Refresh** | `dashboard.js:2049-2050` | **KEEP** | Essential multi-warehouse context switcher and manual sync trigger. |
| **A3** | **Top Export/Summary Actions (`Salin`, `Excel`, `PDF`, `Rekonsiliasi ERP`)** | `dashboard.js:2051-2054`, `styles/app.css:1772` | **SIMPLIFY** | Keep all 4 actions with strict Blind Count gating (`Rekonsiliasi ERP` omitted when blinded). On mobile (`<=767px`), adjust `.dash-hero-actions` wrap/grid so 5 buttons never squeeze into 4 narrow columns (`"Rekonsiliasi ERP"` wraps cleanly on `375px`). Fix `dashExportExcel` / `dashExportPdf` to honor `f.covTab` and omit blind columns in PDF. |
| **A4** | **Hero Meta Strip (`N sesi tersimpan · N termuat · Toleransi X% · IRA Y%`)** | `dashboard.js:2115-2122` | **SIMPLIFY** | `IRA Y%` and `Toleransi %` compete with physical-actual focus in the Operational Hero; move `IRA %` inside the secondary `audit` tab and keep only concise warehouse/session status metadata in the hero. |
| **A5** | **Session Scope Tabs (`Sesi Aktif / Terbaru` · `Pilih Sesi` · `Gabungan Multi-Sesi`)** | `dashboard.js:2089-2100` | **SIMPLIFY** | Essential safeguard preventing double-counting across sessions. **Improvement**: When `scopeMode === 'single'`, render an inline Session dropdown right inside `.dash-scope-bar` so users don't have to hunt inside the collapsed mobile Filter drawer (`#dash-filter-advanced`). |
| **A6** | **Unloaded-Session Banner (`Baru dimuat X dari Y sesi`) & Background Fetch of 12 Sessions** | `dashboard.js:584, 613-628, 1578, 2133` | **SIMPLIFY** | In `latest` and `single` scope modes (which display strictly 1 session), stop auto-fetching 11 extra historical sessions and only display the `"Muat Semua Sesi"` banner when in `multi` scope or `audit` tab. Cuts redundant network requests and removes noisy warnings above Level 1. |

---

### B. Primary Above-the-Fold KPI Strip & Mode Switcher

| # | Current Feature / Element | Source Location | Classification | Rationale & Warehouse Operational Impact |
|---|---|---|---|---|
| **B1** | **4-Card Operational KPI Strip (`Item Terhitung`, `Total Qty Fisik`, `Cakupan Lokasi`, `Status Sesi`)** | `dashboard.js:2065-2087`, `styles/app.css:2065-2095` | **SIMPLIFY** | Metrics themselves are valuable operational anchors (`Total Qty Fisik`, `Item Terhitung`, `Cakupan Lokasi`, `Status Sesi`), **but** on `375px` mobile the 2x2 padded card grid + hero + scope tabs + op tabs pushes Level 1 items below the initial viewport. Compact mobile padding/typography (2-line compact summary cells) keeps all 4 operational signals visible without burying Level 1. |
| **B2** | **Top Mode Switcher (`Item Aktual & Lokasi` · `Baris & Selisih/Tren` · `Mutasi & Anomali`)** | `dashboard.js:2102-2107` | **KEEP (Fix Mobile Grid)** | Preserves `actual` as the unmistakable primary operational view while isolating flat-row audit (`audit`) and daily ledger projections (`ledger`, strictly hidden during Blind Count). On mobile `<=767px`, use clean horizontal flex-wrap or 3-col fit when 3 tabs exist (`!isBlind`) rather than leaving tab #3 stranded in a 2-col grid. |

---

### C. Primary View (`opTab === 'actual'`): 3-Level Operational Hierarchy

| # | Current Feature / Element | Source Location | Classification | Rationale & Warehouse Operational Impact |
|---|---|---|---|---|
| **C1** | **Level 1 — Item Summary (Desktop Table & Mobile Cards, Collapsed Default)** | `dashboard.js:2370-2471` | **KEEP & FIX** | Core requirement (`COMBINED_TOTAL_FIRST`): code, name, spec/batch metadata, combined physical qty (`totalFisik` / `–`), unit, location coverage (`C/N rak terhitung`), status (`COUNTED_WITH_QTY`, `COUNTED_ZERO`, `PARTIALLY_COUNTED`, `NOT_COUNTED`), `UNSYNCED`. Fix same-location partial multi-batch classification bug (`:1431-1485`) and increase desktop `.dash-chev-btn` tap size (`>=40-44px`). |
| **C2** | **Level 2 — Location Distribution Panel (`renderLevel2Html`)** | `dashboard.js:2305-2360` | **KEEP** | Core requirement (`ALL_ZERO` + `BOTH`): expands in-context per item, lists every scoped location (positive, counted `0`, uncounted `–`, `rakAdded`), preserves `batches[]`, operators, tags, timestamps, and quick actions (`Kartu Stok` with `data-blind` + `Hitung / Cycle Count`). Fix `dashStartCycleCountForSku` fallback to read `_dash.lastOpModel` locations when blind. |
| **C3** | **Level 3 — Physical Count Details (`renderLevel3Html`)** | `dashboard.js:2268-2302` | **KEEP** | Core requirement (`BOTH` + traceability): displays authentic individual count records (`operators[]`, `countRecords[]`, scalar row, or finalized walk-missing explanation) reconciling 1:1 with location total. |
| **C4** | **Coverage Filter Chips (`Semua`, `Ada Fisik`, `Fisik = 0`, `Sebagian`, `Belum Dihitung`, `Temuan Rak`, unblinded `Perlu Ulang`)** | `dashboard.js:2234-2248` | **KEEP & SURFACE** | Directly supports operational gap verification (`COUNTED_ZERO` vs `PARTIALLY_COUNTED` vs `NOT_COUNTED`). Note: On mobile, all coverage chips currently sit *inside* `#dash-filter-advanced` (only a `Belum (N)` shortcut sits in `.dash-mobile-bar`), so keeping quick horizontal scroll chips or clear indicator improves floor usability. |

---

### D. Search, Advanced Filters & Tag Spotlight

| # | Current Feature / Element | Source Location | Classification | Rationale & Warehouse Operational Impact |
|---|---|---|---|---|
| **D1** | **Search Bar (`dash-f-search-mob`, `dash-f-search`)** | `dashboard.js:2730, 2742` | **KEEP** | Primary warehouse floor lookup by Material Code, Name, Batch, Lokasi, Tag STO, or Operator (blind-safe). |
| **D2** | **Tag Spotlight (`buildTagSpotlightHtml`)** | `dashboard.js:2265` | **KEEP (Fix Input)** | Useful when searching by No Tag STO; fix line `2265` in `'actual'` mode to pass `baseRowFiltered` instead of `filtered` (so `audit`-tab `rowTab` state never corrupts Tag Spotlight in `actual` view). |
| **D3** | **Filter Drawer Section 2 (`Material`, `Lokasi`, `Operator`, `Kategori`, `Kondisi Operasional`)** | `dashboard.js:2190-2232` | **KEEP & CLARIFY** | Keep collapsed in mobile drawer (`#dash-filter-advanced`). When `lokasi`, `operator`, or `rowCondition` narrows rows inside `baseRowFiltered` before `dashBuildOperationalModel`, show a crisp single-line active-filter bar (*"Menampilkan cakupan terfilter — Reset Filter"*) so users know Level 1 sums reflect the active filter. |
| **D4** | **Filter Drawer Section 1 Date Presets/Range (`dash-f-dateexact`, `dash-f-from`, `dash-f-to`, `dash-f-status`)** | `dashboard.js:2151-2188` | **SIMPLIFY** | Keep available inside Advanced Filters (`dash-filter-advanced`) for historical audit/multi-session work, while keeping `dash-f-session` directly accessible when `"Pilih Sesi"` is active. |

---

### E. Secondary Tabs (`audit` & `ledger`) & Legacy/Unused Code

| # | Current Feature / Element | Source Location | Classification | Rationale & Warehouse Operational Impact |
|---|---|---|---|---|
| **E1** | **Secondary Tab: `Baris & Selisih` / `Baris & Tren` (`audit`) — Flat Audit Table + SVG Trend Chart** | `dashboard.js:2565-2692` | **KEEP (Moved / Secondary)** | Properly moved behind the `audit` tab so it never distracts from physical stock counts on load, while preserving historical IRA trend inspection and flat row-by-row session drill (`Lihat Sesi`) for unblinded audits. |
| **E2** | **Broken `Per Baris` vs `Per Item` Toggle inside `audit` Tab (`_dash.viewMode`)** | `dashboard.js:31, 748-752, 2258-2261` | **REMOVE CANDIDATE** | Clicking `Per Item` sets `_dash.viewMode = 'items'`, **but `renderDashboard()` has zero rendering logic for `'items'` (`:2603-2692` renders flat rows unconditionally)**. Moreover, Item-level aggregation now lives properly in the primary 3-level `actual` tab! *(Requires explicit approval in Phase C/D to remove dead toggle button; preserve `dashSetViewMode` no-op or clean fallback if any external caller touches it.)* |
| **E3** | **Unused Dead Calculations & Legacy Handlers (`itemAgg`, `itemSummaryList`, `dateSummaryList`, `totalMaster`, `accurateVsMaster`, `iraMasterVal`, `dashDrillItem`, `itemToggle`)** | `dashboard.js:764-785, 1882-2001` | **REMOVE CANDIDATE** | `itemAgg` (`:1939`, still keyed by `kode` without `unit`) and `itemSummaryList`/`dateSummaryList` (`:1998, 2001`) and `iraMasterVal`/`totalMaster` are computed on every `renderDashboard()` call and **never read or rendered anywhere**. `itemToggle` and `dashDrillItem` have no UI triggers. Removing dead computations simplifies maintenance and eliminates wasted CPU work on large inventories. |
| **E4** | **Secondary Tab: `Mutasi & Anomali` (`ledger`) — Daily Movement KPI, Top Movers, Negative Projections, Category Flow** | `dashboard.js:2488-2563` | **KEEP (Strictly Unblinded Secondary)** | Useful workflow bridge to `page-mutasi`, Stock Card (`open-stock-card`), and Cycle Count (`dash-cycle-sku`) for admins/unblinded supervisors. Already strictly omitted from DOM and skipped at fetch (`dashLoadWarehouseLedger`) during Blind Count (`Reg-12`). |

---

## 3. Summary of Proposed Simplifications (Preview for Phase C)

- **KEEP**: Core 3-Level Operational Hierarchy (`Item Actual -> Location Distribution -> Count Details`), `latest` default scope, search & Tag Spotlight, coverage status tabs, Blind Count enforcement, `dashStartCycleCountForSku`, and secondary `audit`/`ledger` tabs.
- **SIMPLIFY**: Compact mobile hero/KPI density above the fold; inline session picker when `Pilih Sesi` is active; skip fetching 11 extra sessions in `latest`/`single` modes; responsive mobile `.dash-hero-actions` & `.dash-op-tabs` layout; clearer active-filter scope notice; updated Home link copy (`index.html:215-216`).
- **REMOVE CANDIDATE (Zero Workflow Impact — Pending Approval)**: Broken no-op `Per Baris | Per Item` toggle (`dashboard.js:2258-2261`) inside `audit` tab and unused dead computations (`itemAgg`, `itemSummaryList`, `dateSummaryList`, `totalMaster`, `iraMasterVal`, unused `itemToggle`/`dashDrillItem`).
