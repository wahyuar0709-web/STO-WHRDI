// ====== CENTRALIZED CSP-SAFE EVENT DELEGATION ======
let _eventsInited = false;

function handleDelegatedAction(actEl, evt) {
  if (!actEl) return false;
  const act = actEl.dataset.act || '';
  if (!act) return false;

  switch (act) {
    // Modal & Confirm dialog
    case 'confirm-choice': {
      const ch = actEl.dataset.choice;
      _confirmClose(ch === 'ok' ? 'ok' : (ch === 'extra' ? 'extra' : false));
      return true;
    }
    case 'toggle-settings-menu': toggleSettingsMenu(); return true;
    case 'close-ios-install': closeIosInstallModal(); return true;
    case 'close-new-account': closeNewAccountModal(); return true;
    case 'close-new-item': closeNewItemModal(); return true;
    case 'close-session-detail': closeSessionDetail(); return true;
    case 'close-stock-card': closeStockCardModal(); return true;
    case 'close-calc': closeCalcModal(); return true;
    case 'dismiss-toast':
      if (typeof dismissToast === 'function') dismissToast(actEl.dataset.toastId);
      return true;
    case 'apply-sw-update':
      if (typeof applySwUpdate === 'function') applySwUpdate();
      return true;
    case 'dismiss-sw-banner':
      if (typeof dismissSwBanner === 'function') dismissSwBanner();
      return true;

    // Auth & Theme
    case 'login': doLogin(); return true;
    case 'save-login-url': saveLoginCloudUrl(); return true;
    case 'toggle-login-pw': toggleLoginPasswordVisibility(); return true;
    case 'toggle-login-help': toggleLoginHelp(); return true;
    case 'logout': doLogout(); return true;
    case 'toggle-dark-mode': setDarkMode(!document.body.classList.contains('dark')); return true;

    // Navigation shortcut inside menu or page
    case 'download-template':
      downloadTemplate();
      if (actEl.dataset.closeMenu === '1') toggleSettingsMenu();
      return true;
    case 'pwa-install':
      triggerPwaInstall();
      if (actEl.dataset.closeMenu === '1') toggleSettingsMenu();
      return true;
    case 'open-admin-users':
      showPage('page-admin-users');
      loadAdminUsers();
      return true;

    // Home
    case 'home-refresh': homeRefreshAll(actEl); return true;
    case 'home-toggle-live-ops': toggleHomeLiveOps(actEl.dataset.sid || ''); return true;
    case 'home-filter-live-wh': setHomeLiveWhFilter(actEl.dataset.wh || 'ALL'); return true;
    case 'home-resume-active':
      if (actEl.dataset.mode === 'direct') showPage('page-sampling');
      else homeContinueOwnDraft(actEl.dataset.sid, actEl.dataset.sheet);
      return true;
    case 'home-join-shared':
      homeJoinSharedSession(actEl.dataset.sid, actEl.dataset.sheet);
      return true;
    case 'home-continue-draft':
      homeContinueOwnDraft(actEl.dataset.sid, actEl.dataset.sheet);
      return true;
    case 'home-open-recent':
      homeOpenRecentSession(actEl.dataset.sid, actEl.dataset.st, actEl.dataset.sheet);
      return true;
    case 'home-cancel-live':
      homeCancelLiveSession(actEl.dataset.sid, actEl.dataset.mode, actEl.dataset.sheet, actEl.dataset.name);
      return true;

    // Settings & Admin
    case 'test-cloud-conn': testCloudConnection(); return true;
    case 'test-tx-sound': testTxSound(); return true;
    case 'push-accounts': pushAccountsToCloud(); return true;
    case 'pull-accounts': pullAccountsFromCloud(actEl); return true;
    case 'save-general-settings': saveGeneralSettings(); return true;
    case 'reload-admin-users': loadAdminUsers(); return true;
    case 'add-admin-user': addAdminUser(actEl && actEl.id ? actEl : document.getElementById('admin-add-btn')); return true;
    case 'load-admin-audit': loadAdminAuditLog(); return true;
    case 'toggle-admin-user':
      toggleAdminUserActive(actEl.dataset.user, actEl.dataset.nextActive === '1', actEl);
      return true;
    case 'open-reset-pw':
      openResetPasswordModal(actEl.dataset.user);
      return true;
    case 'close-reset-pw':
      closeResetPasswordModal();
      return true;
    case 'submit-reset-pw':
      submitResetPassword(actEl && actEl.id ? actEl : document.getElementById('reset-pw-submit-btn'));
      return true;

    // Warehouse Accounts
    case 'open-new-account': openNewAccountModal(); return true;
    case 'save-new-account': saveNewAccount(); return true;
    case 'select-account': selectAccount(actEl.dataset.accId); return true;
    case 'delete-account':
      if (evt) evt.stopPropagation();
      deleteAccount(actEl.dataset.accId, evt);
      return true;

    // Upload Excel
    case 'trigger-excel-picker': triggerExcelPicker(); return true;
    case 'confirm-upload-excel': confirmAndUploadExcel(); return true;
    case 'scroll-upload-options':
      if (typeof scrollToUploadOptions === 'function') scrollToUploadOptions();
      return true;
    case 'reset-upload': resetUploadState(); return true;
    case 'load-more-upload-gap':
      loadMoreUploadGap(Number(actEl.dataset.gapId), Number(actEl.dataset.pageSize || 50));
      return true;
    case 'smart-save-preset': saveSmartMappingPreset(); return true;
    case 'export-smart-template': exportSmartCleanedTemplate(); return true;

    // History & Audit Report
    case 'retry-history': enterHistoryPage(); return true;
    case 'history-filter-wh': setHistoryWhFilter(actEl.dataset.wh || 'ALL'); return true;
    case 'history-toggle-ops': toggleHistoryOps(actEl.dataset.sid || ''); return true;
    case 'continue-history': continueHistorySession(actEl.dataset.sid, actEl.dataset.sheet); return true;
    case 'export-history-pdf': exportHistorySession(actEl.dataset.sid, 'pdf'); return true;
    case 'export-history-excel': exportHistorySession(actEl.dataset.sid, 'excel'); return true;
    case 'delete-draft-session': deleteDraftSession(actEl.dataset.sid); return true;
    case 'open-session-detail':
      openSessionDetail(actEl.dataset.sid, {
        sheetName: actEl.dataset.sheet || '',
        live: actEl.dataset.live === '1'
      });
      return true;
    case 'sto-rpt-click':
      handleStoReportClick(actEl, actEl.dataset.patch || '');
      return true;
    case 'sto-rpt-toggle-sku':
      toggleStoReportSku(actEl.dataset.cid || '', actEl.dataset.key || '');
      return true;

    // Dashboard
    case 'dash-click':
      dashHandleClick(actEl, actEl.dataset.kind || '');
      return true;
    case 'dash-toggle-mobile-filter': dashToggleMobileFilter(); return true;
    case 'dash-load-all': dashEnsureMatchingSessionsLoaded(999); return true;
    case 'dash-refresh': enterDashboardPage(true); return true;
    case 'dash-copy': dashCopySummary(); return true;
    case 'dash-export-excel': dashExportExcel(); return true;
    case 'dash-export-pdf': dashExportPdf(); return true;
    case 'dash-export-reconcile': dashExportReconcile(); return true;
    case 'dash-cycle-sku':
      dashStartCycleCountForSku(actEl.dataset.code || '', actEl.dataset.sheet || '');
      return true;
    case 'dash-filter-cat':
      dashUpdateFilter({ kategori: actEl.dataset.cat || '' }, true);
      return true;
    case 'dash-reset': dashResetFilters(); return true;

    // Daily Mutations & Stock Card
    case 'mut-set-type': setMutFormType(actEl.dataset.type || 'IN'); return true;
    case 'mut-pick-sku': selectMutItem(actEl.dataset.code || ''); return true;
    case 'mut-toggle-manual': toggleMutManualMode(); return true;
    case 'mut-clear-sku': clearMutSelection(); return true;
    case 'mut-toggle-extra':
      _mutState.showExtra = !_mutState.showExtra;
      renderMutasiPage();
      return true;
    case 'mut-submit': submitMutasiForm(); return true;
    case 'mut-sync-now': syncMutasiQueueNow(); return true;
    case 'mut-refresh': loadMutasiData({ force: true, silent: false }); return true;
    case 'mut-close-period': confirmCloseWarehousePeriod(actEl.dataset.sheet || ''); return true;
    case 'mut-void': confirmVoidMutation(actEl.dataset.mutId || ''); return true;
    case 'mut-dismiss-rejected': dismissMutRejected(actEl.dataset.mutId || ''); return true;
    case 'mut-show-all':
      _mutState.showAllLogs = true;
      renderMutasiActivitySection();
      return true;
    case 'mut-toggle-summary':
      _mutState.showSummary = !_mutState.showSummary;
      renderMutasiActivitySection();
      return true;
    case 'mut-export-xlsx': exportMutasiExcel(); return true;
    case 'mut-export-pdf': exportMutasiPdf(); return true;
    case 'open-stock-card': {
      const onSmp = !!document.getElementById('page-sampling')?.classList.contains('active');
      const onDash = !!document.getElementById('page-dashboard')?.classList.contains('active');
      const reqSheet = actEl.dataset.sheet || '';
      const isBlind = actEl.dataset.blind === '1'
        || (onSmp && typeof isSessionBlind === 'function' && isSessionBlind())
        || (onDash && typeof dashIsBlindContext === 'function' && dashIsBlindContext(reqSheet));
      const cutOffAt = (onSmp && appState.sessionDocConfig && appState.sessionDocConfig.cutOffAt) || '';
      openStockCardModal(actEl.dataset.code || '', actEl.dataset.batch || '', actEl.dataset.lokasi || '', {
        sheetName: reqSheet,
        blind: isBlind,
        cutOffAt
      });
      return true;
    }

    // Sampling Start & Sessions
    case 'toggle-sampling-gudang': toggleSamplingGudangPicker(); return true;
    case 'pick-gudang-sto': pickGudangForSto(actEl.dataset.accId); return true;
    case 'resume-sampling': resumeSampling(actEl.dataset.sid); return true;
    case 'resume-shared-offline': resumeSharedOffline(actEl.dataset.sid); return true;
    case 'admin-delete-session': adminDeleteSession(actEl.dataset.sid, actEl.dataset.owner); return true;
    case 'load-zone-suggestions': loadZoneSuggestions(actEl); return true;
    case 'toggle-zone-chip': toggleZoneChip(actEl.dataset.loc); return true;
    case 'start-sampling': startSampling(actEl); return true;
    case 'shared-start-join':
      sharedStartOrJoin(actEl.dataset.sid || undefined, actEl);
      return true;
    case 'shared-join':
      sharedStartOrJoin(actEl.dataset.sid, actEl);
      return true;
    case 'shared-abort':
      shAbortSession(actEl.dataset.sid);
      return true;
    case 'toggle-shared-ready':
      toggleSharedReady();
      return true;
    case 'toggle-walk-mode': toggleWalkMode(); return true;
    case 'toggle-smp-tools': toggleSmpMobileTools(); return true;
    case 'clear-tag-lookup': clearTagLookup(); return true;
    case 'toggle-tag-browse': toggleTagBrowseMode(); return true;
    case 'jump-tag-row': jumpToTagRow(Number(actEl.dataset.idx)); return true;
    case 'select-zone-lok':
      selectZoneLok(actEl.dataset.rak || '', actEl.dataset.force === '1' ? { force: true } : undefined);
      return true;
    case 'jump-next-rack': jumpNextUnfinishedRack(); return true;
    case 'dismiss-zone-banner': dismissZoneDoneBanner(); return true;
    case 'zone-review-finish':
      dismissZoneDoneBanner();
      document.getElementById('smp-finish-btn')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return true;
    case 'open-new-item': openNewItemModal(); return true;
    case 'save-new-item': saveNewItem(); return true;
    case 'finish-sampling': finishSampling(actEl); return true;
    case 'export-pdf': exportPdf(); return true;
    case 'export-excel': exportExcel(); return true;
    case 'set-status-filter': setStatusFilter(actEl.dataset.key); return true;
    case 'load-more-sampling': loadMoreSampling(); return true;
    case 'load-more-history': loadMoreHistory(); return true;
    case 'apply-mutasi-reason': applyMutasiReasonToRow(Number(actEl.dataset.idx)); return true;

    // Sampling Walk Mode
    case 'walk-pick': walkPick(Number(actEl.dataset.idx)); return true;
    case 'walk-pick-tag': walkPickTagMatch(Number(actEl.dataset.idx)); return true;
    case 'walk-clear': walkClear(); return true;
    case 'walk-set-batch': walkSetBatch(Number(actEl.dataset.idx)); return true;
    case 'walk-save': walkSave(); return true;
    case 'open-walk-entry-calc': openWalkEntryCalc(); return true;
    case 'walk-toggle-pending': walkTogglePending(); return true;
    case 'walk-set-pending': walkSetPendingTab(actEl.dataset.show === '1'); return true;
    case 'walk-toggle-audit': walkToggleAudit(actEl.dataset.gkey || ''); return true;
    case 'walk-pick-group': walkPickGroup(Number(actEl.dataset.idx)); return true;
    case 'open-walk-log-calc': openWalkLogCalc(actEl); return true;
    case 'walk-clear-row': walkClearRow(Number(actEl.dataset.idx), actEl); return true;

    // Barcode & QR Scanner
    case 'scan-open': openScanModal(actEl.dataset.target || ''); return true;
    case 'scan-close': closeScanModal(); return true;
    case 'scan-torch': toggleScanTorch(); return true;
    case 'scan-toggle-beep': toggleScanBeep(); return true;
    case 'scan-retry': startScanCamera(); return true;
    case 'scan-manual-submit': submitScanManual(); return true;

    // Sampling Rows & Groups
    case 'toggle-row-recounted': toggleRowRecounted(Number(actEl.dataset.idx)); return true;
    case 'toggle-item-group': toggleItemGroup(Number(actEl.dataset.idx)); return true;
    case 'add-new-batch': addNewBatchForGroup(Number(actEl.dataset.idx)); return true;
    case 'split-item-row': splitItemTagRow(Number(actEl.dataset.idx)); return true;
    case 'save-item-now': saveItemNow(Number(actEl.dataset.idx)); return true;
    case 'toggle-detail': toggleDetail(Number(actEl.dataset.idx)); return true;

    // Calculator & Multi-loc Modals
    case 'open-calc':
      openCalcModal(Number(actEl.dataset.idx), actEl.dataset.section || undefined);
      return true;
    case 'calc-clear': calcClear(); return true;
    case 'calc-backspace': calcBackspace(); return true;
    case 'calc-input': calcInput(actEl.dataset.val); return true;
    case 'calc-equals': calcEquals(); return true;
    case 'apply-calc': applyCalcResult(actEl.dataset.target); return true;
    case 'toggle-multiloc': toggleMultiLoc(); return true;
    case 'add-multiloc-row': addMultiLocRow(); return true;
    case 'apply-multiloc': applyMultiLocResult(); return true;
    case 'toggle-multiloc-calc': toggleMultiLocCalc(Number(actEl.dataset.idx)); return true;
    case 'remove-multiloc-row': removeMultiLocRow(Number(actEl.dataset.idx)); return true;
    case 'mc-clear': mcClear(Number(actEl.dataset.idx)); return true;
    case 'mc-backspace': mcBackspace(Number(actEl.dataset.idx)); return true;
    case 'mc-input': mcInput(Number(actEl.dataset.idx), actEl.dataset.val); return true;
    case 'mc-equals': mcEquals(Number(actEl.dataset.idx)); return true;
    case 'mc-apply': mcApply(Number(actEl.dataset.idx)); return true;

    default:
      return false;
  }
}

function initEventDelegation() {
  if (_eventsInited || typeof document === 'undefined') return;
  _eventsInited = true;

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    // Modal backdrop click
    if (target.classList && target.classList.contains('modal-overlay') && target.dataset.backdropAct) {
      handleDelegatedAction({ dataset: { act: target.dataset.backdropAct } }, e);
      return;
    }

    const actEl = target.closest('[data-act]');
    if (actEl && handleDelegatedAction(actEl, e)) {
      if (actEl.dataset.closeMenu === '1' && actEl.dataset.act !== 'download-template' && actEl.dataset.act !== 'pwa-install') {
        toggleSettingsMenu();
      }
      return;
    }

    const pageEl = target.closest('[data-page]');
    if (pageEl && pageEl.dataset.page) {
      showPage(pageEl.dataset.page);
      if (pageEl.dataset.closeMenu === '1') toggleSettingsMenu();
      return;
    }

    if (target.closest('[data-stop-prop="1"]')) {
      e.stopPropagation();
    }

    const mutDrop = document.getElementById('mut-sku-results');
    if (mutDrop && mutDrop.style.display === 'block' && !target.closest('#mut-sku-results') && target.id !== 'mut-sku-search') {
      if (typeof closeMutSkuDropdown === 'function') closeMutSkuDropdown();
    }
  });

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || !el.dataset) return;
    const kind = el.dataset.input;
    if (!kind) return;

    switch (kind) {
      case 'history-search': debouncedRenderHistory(); break;
      case 'sampling-search': onSamplingSearchInput(); break;
      case 'pack-calc': updatePackCalc(); break;
      case 'dash-search': dashOnSearchInput(el.value || ''); break;
      case 'sto-rpt-search': {
        const cid = el.dataset.stoSearch;
        if (cid) onStoSearchInput(cid, el.value);
        break;
      }
      case 'tag-lookup': onTagLookupInput(el.value); break;
      case 'tag-no': updateTagNo(Number(el.dataset.idx), el.value); break;
      case 'stok-fisik': updateStokFisik(Number(el.dataset.idx), el.value); break;
      case 'item-field': updateItemField(Number(el.dataset.idx), el.dataset.field, el.value); break;
      case 'multiloc-field': updateMultiLocRow(Number(el.dataset.idx), el.dataset.field, el.value); break;
      case 'walk-search': onWalkSearchInput(); break;
      case 'walk-batch-hint': walkBatchHint(); break;
      case 'walk-lok-tag-hint':
        if (typeof shEntryHint === 'function') shEntryHint();
        walkTagHint();
        break;
      case 'walk-tag-hint': walkTagHint(); break;
      case 'walk-qty': onWalkQtyInput(); break;
      case 'walk-edit-qty': walkEditQty(Number(el.dataset.idx), el.value, el); break;
      case 'smart-preset-name': onSmartPresetNameInput(el.value); break;
      case 'smart-def-lok': onSmartDefaultChange('defaultLokasi', el.value); break;
      case 'smart-def-qty': onSmartDefaultChange('defaultQty', el.value); break;
      case 'mut-sku-search': onMutInputChange('skuQuery', el.value); break;
      case 'mut-qty': onMutInputChange('qty', el.value); break;
      case 'mut-from-lok': onMutInputChange('fromLokasi', el.value); break;
      case 'mut-to-lok': onMutInputChange('toLokasi', el.value); break;
      case 'mut-code': onMutInputChange('code', el.value); break;
      case 'mut-name': onMutInputChange('name', el.value); break;
      case 'mut-unit': onMutInputChange('unit', el.value); break;
      case 'mut-kategori': onMutInputChange('kategori', el.value); break;
      case 'mut-batch': onMutInputChange('batch', el.value); break;
      case 'mut-ref': onMutInputChange('refNo', el.value); break;
      case 'mut-note': onMutInputChange('note', el.value); break;
      case 'mut-filter-query': onMutInputChange('filterQuery', el.value); break;
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || !el.dataset) return;
    const kind = el.dataset.change;
    if (!kind) return;

    switch (kind) {
      case 'dark-mode': setDarkMode(el.checked); break;
      case 'sound-mode': setSoundEnabled(el.checked, true); break;
      case 'excel-upload': handleExcelUpload(e); break;
      case 'sampling-mode': onSamplingModeChange(); break;
      case 'sampling-lokasi': onLokasiChange(); break;
      case 'sampling-kategori': onKategoriChange(); break;
      case 'dash-warehouse': dashSelectWarehouse(el.value); break;
      case 'dash-filter': {
        const key = el.dataset.filterKey;
        if (key) {
          const patch = {};
          patch[key] = el.value;
          dashUpdateFilter(patch, el.dataset.skipAutoload === '1');
        }
        break;
      }
      case 'sto-rpt-lokasi':
        if (el.dataset.cid) updateStoReportState(el.dataset.cid, { lokasi: el.value });
        break;
      case 'tag-no': commitTagNo(Number(el.dataset.idx), el.value, el); break;
      case 'set-row-reason': setRowReasonCode(Number(el.dataset.idx), el.value); break;
      case 'walk-edit-qty-fire': walkEditQtyFire(el, true); break;
      case 'walk-edit-tag': walkEditTag(Number(el.dataset.idx), el.value, el); break;
      case 'smart-map-col': onSmartMapColChange(el.dataset.target, el.value); break;
      case 'smart-preset-select': loadSmartMappingPreset(el.value); break;
      case 'smart-opt': onSmartOptionChange(el.dataset.opt, el.checked); break;
      case 'std-upload-sum-toggle': onStdUploadSumToggle(el.checked); break;
      case 'upload-mode-change':
        if (typeof syncUploadModeSummary === 'function') syncUploadModeSummary();
        break;
      case 'item-field-commit': commitItemField(Number(el.dataset.idx), el.dataset.field, el.value); break;
      case 'mut-reason': onMutInputChange('reason', el.value); break;
      case 'mut-filter-type':
        _mutState.filterType = el.value || 'ALL';
        renderMutasiActivitySection();
        break;
      case 'mut-filter-status':
        _mutState.filterStatus = el.value || 'ACTIVE';
        renderMutasiActivitySection();
        break;
      case 'mut-filter-from':
        _mutState.filterFromDate = el.value || '';
        renderMutasiActivitySection();
        break;
      case 'mut-filter-to':
        _mutState.filterToDate = el.value || '';
        renderMutasiActivitySection();
        break;
    }
  });

  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el && el.dataset && el.dataset.change === 'walk-edit-qty-fire') {
      walkEditQtyFire(el, false);
    }
  });

  document.addEventListener('pointerover', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-dash-hover="trend"]') : null;
    if (el && el.dataset.val) dashPreviewTrendDate(el.dataset.val);
  });
  document.addEventListener('pointerout', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-dash-hover="trend"]') : null;
    if (!el) return;
    const rel = e.relatedTarget;
    if (rel && el.contains(rel)) return;
    dashPreviewTrendDate('');
  });
  document.addEventListener('focusin', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-dash-hover="trend"]') : null;
    if (el && el.dataset.val) dashPreviewTrendDate(el.dataset.val);
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-dash-hover="trend"]') : null;
    if (el) dashPreviewTrendDate('');
  });

  document.addEventListener('keydown', (e) => {
    // Tab focus trap inside active modal/login dialog
    if (e.key === 'Tab') {
      const dlg = getActiveDialogEl();
      if (!dlg) return;
      const focusables = [...dlg.querySelectorAll('a[href],button:not(:disabled),input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null || el.getClientRects().length > 0);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !dlg.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !dlg.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
      return;
    }

    if (e.key === 'Enter') {
      const t = e.target;
      if (t && t.dataset) {
        if (t.dataset.enterFocus) {
          e.preventDefault();
          const next = document.getElementById(t.dataset.enterFocus);
          if (next) next.focus();
          return;
        }
        if (t.dataset.enterAct) {
          e.preventDefault();
          if (t.dataset.enterAct === 'next-quick-input') {
            focusNextQuickInput(Number(t.dataset.idx));
          } else {
            handleDelegatedAction({ dataset: { act: t.dataset.enterAct } }, e);
          }
          return;
        }
      }
    }

    if (e.key === 'Enter' || e.key === ' ') {
      const roleBtn = e.target && e.target.closest ? e.target.closest('[role="button"][tabindex="0"]') : null;
      if (!roleBtn) return;
      if (e.target !== roleBtn && e.target.closest('button,input,select,a,textarea')) return;
      if (roleBtn.getAttribute('aria-disabled') === 'true') return;
      e.preventDefault();
      roleBtn.click();
      return;
    }

    if (e.key !== 'Escape') return;
    if (document.getElementById('modal-scanner')?.classList.contains('open')) { closeScanModal(); return; }
    if (document.getElementById('modal-confirm')?.classList.contains('open')) { _confirmClose(false); return; }
    if (document.getElementById('modal-calc')?.classList.contains('open')) { closeCalcModal(); return; }
    if (document.getElementById('modal-stock-card')?.classList.contains('open')) { closeStockCardModal(); return; }
    if (document.getElementById('modal-session-detail')?.classList.contains('open')) { closeSessionDetail(); return; }
    if (document.getElementById('modal-ios-install')?.classList.contains('open')) { closeIosInstallModal(); return; }
    if (document.getElementById('modal-new-item')?.classList.contains('open')) { closeNewItemModal(); return; }
    if (document.getElementById('modal-reset-pw')?.classList.contains('open')) { closeResetPasswordModal(); return; }
    if (document.getElementById('modal-new-account')?.classList.contains('open')) { closeNewAccountModal(); return; }
    if (document.getElementById('modal-settings')?.classList.contains('open')) { toggleSettingsMenu(); return; }
    if (document.getElementById('mut-sku-results')?.style.display === 'block') {
      if (typeof closeMutSkuDropdown === 'function') closeMutSkuDropdown();
    }
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__RDI_TEST_NO_AUTO_INIT__) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initEventDelegation();
      initApp();
    });
  } else {
    initEventDelegation();
    initApp();
  }
}
