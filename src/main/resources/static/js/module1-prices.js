/* UC07 — Quản lý bảng giá (OWNER / ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const PAGE_SIZE = 20;
  const SUB_PAGE_SIZE = 100;
  const MAX_SUB_PAGES = 50;
  const VN_OFFSET_MS = 7 * 3600 * 1000;

  const DAY_TYPE_LABELS = {
    WEEKDAY: 'Ngày thường',
    WEEKEND: 'Cuối tuần',
    SUNDAY: 'Chủ nhật',
    HOLIDAY: 'Ngày lễ'
  };
  const BAND_LABELS = {
    OFFPEAK: 'Giờ thường',
    PEAK: 'Giờ cao điểm'
  };

  const moneyFmt = new Intl.NumberFormat('vi-VN');
  const vnDisplayFmt = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  const iconEl = (name, cls) => {
    const wrap = document.createElement('span');
    wrap.className = 'inline-flex items-center justify-center shrink-0';
    wrap.setAttribute('aria-hidden', 'true');
    const node = document.createElement('i');
    node.setAttribute('data-lucide', name);
    if (cls) node.className = cls;
    wrap.append(node);
    return wrap;
  };

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function isPartialWriteWarning(message) {
    return /chưa xóa được|chưa ghi đủ/i.test(String(message || ''));
  }

  function formatVnTime(isoStr) {
    if (!isoStr) return '—';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return '—';
    return vnDisplayFmt.format(new Date(ms));
  }

  // Convert ISO instant -> "yyyy-MM-ddTHH:mm:ss" in Asia/Ho_Chi_Minh (+07:00) using UTC math only.
  function toVnDatetimeInput(isoStr) {
    if (!isoStr) return '';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return '';
    return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 19);
  }

  // Convert "yyyy-MM-ddTHH:mm[:ss[.SSS]]" (Vietnam wall clock UTC+7) -> ISO UTC string without OS TZ dependence.
  function parseVnInputToIso(raw) {
    const val = String(raw || '').trim();
    if (!val) return null;
    const m = val.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
    if (!m) return undefined;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = Number(m[6] || '0');
    const milli = Number((m[7] || '0').padEnd(3, '0'));
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, milli) - VN_OFFSET_MS;
    const check = new Date(utcMs + VN_OFFSET_MS);
    if (
      check.getUTCFullYear() !== year
      || check.getUTCMonth() !== month - 1
      || check.getUTCDate() !== day
      || check.getUTCHours() !== hour
      || check.getUTCMinutes() !== minute
      || check.getUTCSeconds() !== second
    ) {
      return undefined;
    }
    return new Date(utcMs).toISOString();
  }

  function getTimelineStatus(rule) {
    if (!rule?.validFrom) {
      return { key: 'UNKNOWN', label: 'Chưa rõ hiệu lực', cls: 'bg-slate-100 text-slate-600' };
    }
    const fromMs = Date.parse(rule.validFrom);
    if (!Number.isFinite(fromMs)) {
      return { key: 'UNKNOWN', label: 'Chưa rõ hiệu lực', cls: 'bg-slate-100 text-slate-600' };
    }
    const toMs = rule.validTo ? Date.parse(rule.validTo) : null;
    const now = Date.now();
    if (now < fromMs) return { key: 'UPCOMING', label: 'Sắp có hiệu lực', cls: 'bg-sky-50 text-sky-700 border border-sky-200' };
    if (toMs !== null && Number.isFinite(toMs) && now >= toMs) return { key: 'EXPIRED', label: 'Đã hết hạn', cls: 'bg-slate-100 text-slate-600' };
    return { key: 'CURRENT', label: 'Đang hiệu lực', cls: 'bg-emerald-50 text-emerald-700' };
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const mountSignal = state.controller?.signal;

    let facilities = [];
    let facilitiesError = '';
    let selectedFacilityId = state.facility || '';
    let selectedFacilityDetail = null;

    let facilityCourts = [];
    let courtsFacilityId = '';
    let courtsLoaded = false;
    let courtsError = '';

    let activeSports = [];
    let sportsLoaded = false;
    let sportsError = '';

    let page = 0;
    let totalElements = 0;
    let totalPages = 0;
    let items = [];
    let appliedFilters = { sportCode: '', dayType: '', band: '', scope: 'ALL', courtId: '' };
    let viewStatus = selectedFacilityId ? 'loading' : 'no-facility'; // no-facility | loading | ready | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';

    let facilityRequestNumber = 0;
    let facilityController = null;
    let listRequestNumber = 0;
    let listController = null;
    let detailRequestNumber = 0;
    let detailController = null;

    let editingRule = null;
    let originalModalSnapshot = null;
    let initialValidFromFieldVal = '';
    let initialValidFromIso = null;
    let initialValidToFieldVal = '';
    let initialValidToIso = null;
    let loadingDetail = false;
    let savingForm = false;
    let forceModalReadonly = false;
    let modalReadonlyReason = '';
    let lastFocused = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-4 min-w-0');

    // Header
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const scopeBadge = el('span', '', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    titleTop.append(el('h2', 'Bảng giá', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight'), scopeBadge);
    const descEl = el('p', 'Quản lý đơn giá theo khung 60 phút, loại ngày và thời gian hiệu lực cho từng cơ sở.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-55 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));

    const createBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition cursor-pointer');
    createBtn.type = 'button';
    createBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm mức giá'));
    headerActions.append(reloadBtn, createBtn);
    headerRow.append(titleBox, headerActions);

    // Facility Selector Panel
    const scopePanel = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-3');
    const scopeGrid = el('div', undefined, 'grid grid-cols-1 lg:grid-cols-12 gap-3 items-end');
    const facCol = el('div', undefined, 'lg:col-span-6');
    const facLbl = el('label', 'Cơ sở áp dụng bảng giá', 'block text-xs font-semibold text-slate-700 mb-1.5');
    facLbl.htmlFor = 'uc07-facility-select';
    const facSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    facSelect.id = 'uc07-facility-select';
    facSelect.name = 'facilityId';
    facCol.append(facLbl, facSelect);

    const facMeta = el('div', undefined, 'lg:col-span-6 flex flex-wrap items-center gap-2 text-xs text-slate-600 pb-0.5');
    scopeGrid.append(facCol, facMeta);

    const facErrorBanner = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-2');
    facErrorBanner.setAttribute('role', 'alert');
    const facErrorText = el('span', '');
    const facRetryBtn = el('button', 'Tải lại cơ sở', 'inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    facRetryBtn.type = 'button';
    facErrorBanner.append(facErrorText, facRetryBtn);

    const auxErrorBanner = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2');
    auxErrorBanner.setAttribute('role', 'alert');
    const auxErrorText = el('span', '');
    const auxRetryBtn = el('button', 'Tải lại môn / sân', 'inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer');
    auxRetryBtn.type = 'button';
    auxErrorBanner.append(auxErrorText, auxRetryBtn);

    const inactiveFacBanner = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5');
    inactiveFacBanner.setAttribute('role', 'status');
    const inactiveFacText = el('div', undefined, 'space-y-0.5');
    inactiveFacText.append(
      el('span', 'Cơ sở đang ngừng hoạt động. ', 'font-semibold'),
      el('span', 'Bạn vẫn xem được các mức giá đã cấu hình, nhưng không thể thêm mức giá mới hoặc chỉnh sửa cho đến khi kích hoạt lại cơ sở.')
    );
    inactiveFacBanner.append(iconEl('pause-circle', 'h-4 w-4 text-amber-700 mt-0.5'), inactiveFacText);

    scopePanel.append(scopeGrid, facErrorBanner, auxErrorBanner, inactiveFacBanner);

    // Need-facility guidance panel
    const needFacState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-3');
    const needFacIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center');
    needFacIcon.append(iconEl('tag', 'h-6 w-6'));
    const needFacTitle = el('h3', 'Chọn cơ sở trước khi quản lý bảng giá', 'text-base font-bold text-slate-900');
    const needFacDesc = el('p', 'Mỗi mức giá gắn với giờ hoạt động và các sân của một cơ sở cụ thể. Hãy chọn cơ sở ở khung phía trên để xem hoặc thiết lập bảng giá.', 'text-xs sm:text-sm text-slate-600 max-w-lg mx-auto');
    const quickPickBox = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    needFacState.append(needFacIcon, needFacTitle, needFacDesc, quickPickBox);

    // Filter form (ONLY BE-supported params: sportCode, dayType, band, scope, courtId)
    const filterForm = el('form', undefined, 'space-y-3');
    const filterGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 items-end');

    const makeFilterSelect = (id, name, labelTxt, options, colCls = '') => {
      const col = el('div', undefined, colCls);
      const lbl = el('label', labelTxt, 'block text-xs font-semibold text-slate-700 mb-1.5');
      lbl.htmlFor = id;
      const sel = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
      sel.id = id;
      sel.name = name;
      options.forEach(([val, txt]) => {
        const opt = el('option', txt);
        opt.value = val;
        sel.append(opt);
      });
      col.append(lbl, sel);
      return { col, sel };
    };

    const spFilterObj = makeFilterSelect('uc07-sport-filter', 'sportCode', 'Môn thể thao', [['', 'Tất cả môn']]);
    const dtFilterObj = makeFilterSelect('uc07-daytype-filter', 'dayType', 'Loại ngày', [
      ['', 'Tất cả loại ngày'],
      ['WEEKDAY', 'Ngày thường'],
      ['WEEKEND', 'Cuối tuần'],
      ['SUNDAY', 'Chủ nhật'],
      ['HOLIDAY', 'Ngày lễ']
    ]);
    const bdFilterObj = makeFilterSelect('uc07-band-filter', 'band', 'Khung giá', [
      ['', 'Tất cả khung giá'],
      ['OFFPEAK', 'Giờ thường'],
      ['PEAK', 'Giờ cao điểm']
    ]);
    const scFilterObj = makeFilterSelect('uc07-scope-filter', 'scope', 'Phạm vi', [
      ['ALL', 'Tất cả phạm vi'],
      ['GENERAL', 'Giá chung'],
      ['COURT', 'Giá riêng từng sân']
    ]);
    const ctFilterObj = makeFilterSelect('uc07-court-filter', 'courtId', 'Sân áp dụng', [['', 'Tất cả sân']]);

    const applyCol = el('div');
    const applyBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer whitespace-nowrap');
    applyBtn.type = 'submit';
    applyBtn.append(iconEl('filter', 'h-4 w-4'), el('span', 'Áp dụng lọc'));
    applyCol.append(applyBtn);

    filterGrid.append(spFilterObj.col, dtFilterObj.col, bdFilterObj.col, scFilterObj.col, ctFilterObj.col, applyCol);
    const filterSubRow = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500');
    const courtFilterHint = el('span', '');
    filterSubRow.append(
      el('span', 'Nếu sân có giá riêng còn hiệu lực trong cùng khung giờ, hệ thống luôn ưu tiên áp dụng giá riêng trước giá chung.'),
      courtFilterHint
    );
    filterForm.append(filterGrid, filterSubRow);

    // Summary & operation notice
    const metaBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const summaryEl = el('div', '', 'font-medium');
    const noticeEl = el('div', '', 'hidden rounded-xl px-3.5 py-2 font-medium text-xs');
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');
    metaBar.append(summaryEl, noticeEl);

    // Loading state
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.setAttribute('aria-live', 'polite');
    const loadingHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách bảng giá…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-4 space-y-3 bg-white');
    ['w-full', 'w-11/12', 'w-10/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Forbidden state (403)
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.setAttribute('role', 'alert');
    const forbidIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIconWrap.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền quản lý bảng giá', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    forbiddenState.append(forbidIconWrap, forbidTitle, forbidDesc);

    // Error state
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được bảng giá', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const retryBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 transition cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIconWrap, errTitle, errDesc, retryBtn);

    // Empty state
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    const emptyIconWrap = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIconWrap.append(iconEl('receipt', 'h-6 w-6'));
    const emptyTitle = el('h3', 'Chưa có mức giá phù hợp', 'text-base font-bold text-slate-900');
    const emptyDesc = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyBtns = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    const clearFiltersBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    clearFiltersBtn.type = 'button';
    clearFiltersBtn.append(iconEl('filter-x', 'h-4 w-4'), el('span', 'Đặt lại bộ lọc'));
    const emptyAddBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    emptyAddBtn.type = 'button';
    emptyAddBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm mức giá'));
    emptyBtns.append(clearFiltersBtn, emptyAddBtn);
    emptyState.append(emptyIconWrap, emptyTitle, emptyDesc, emptyBtns);

    // Data Region (Desktop table + Mobile cards + Pager)
    const dataRegion = el('div', undefined, 'hidden space-y-4 min-w-0');
    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[960px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Môn & Phạm vi áp dụng', 'py-3.5 px-4'],
      ['Loại ngày & Khung giá', 'py-3.5 px-4'],
      ['Từ giờ – Đến giờ', 'py-3.5 px-4'],
      ['Giá / 60 phút', 'py-3.5 px-4'],
      ['Hiệu lực (Giờ Việt Nam)', 'py-3.5 px-4'],
      ['Thao tác', 'py-3.5 px-4 text-right']
    ].forEach(([txt, cls]) => headTr.append(el('th', txt, cls)));
    thead.append(headTr);
    const tbody = el('tbody', undefined, 'divide-y divide-slate-100 text-sm');
    tableEl.append(thead, tbody);
    tableWrap.append(tableEl);

    const mobileList = el('div', undefined, 'md:hidden space-y-3');

    const pagerBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100');
    const pageInfoEl = el('div', '', 'text-xs font-medium text-slate-600');
    const pagerBtns = el('div', undefined, 'flex items-center gap-2');
    const prevBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer');
    prevBtn.type = 'button';
    prevBtn.append(iconEl('chevron-left', 'h-4 w-4'), el('span', 'Trang trước'));
    const nextBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer');
    nextBtn.type = 'button';
    nextBtn.append(el('span', 'Trang sau'), iconEl('chevron-right', 'h-4 w-4'));
    pagerBtns.append(prevBtn, nextBtn);
    pagerBar.append(pageInfoEl, pagerBtns);
    dataRegion.append(tableWrap, mobileList, pagerBar);

    // Create / Edit / View Modal
    const modal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'uc07-modal-title');

    const modalCard = el('div', undefined, 'w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl');
    const modalHead = el('div', undefined, 'px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3');
    const modalTitleWrap = el('div');
    const modalTitle = el('h3', 'Thêm mức giá mới', 'text-lg font-bold text-slate-900');
    modalTitle.id = 'uc07-modal-title';
    const modalSubtitle = el('p', '', 'text-xs text-slate-500 mt-0.5');
    modalTitleWrap.append(modalTitle, modalSubtitle);
    const modalCloseBtn = el('button', undefined, 'h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 grid place-items-center cursor-pointer');
    modalCloseBtn.type = 'button';
    modalCloseBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    modalCloseBtn.append(iconEl('x', 'h-4 w-4'));
    modalHead.append(modalTitleWrap, modalCloseBtn);

    const modalLoadingBox = el('div', undefined, 'hidden p-6 space-y-3');
    modalLoadingBox.append(
      el('div', 'Đang tải chi tiết mức giá mới nhất…', 'text-sm font-medium text-slate-600'),
      el('div', undefined, 'h-10 rounded-xl bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-24 rounded-xl bg-slate-100 animate-pulse')
    );

    const form = el('form', undefined, 'p-5 space-y-5 overflow-y-auto');
    form.noValidate = true;

    const readonlyBanner = el('div', undefined, 'hidden rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5');
    readonlyBanner.setAttribute('role', 'alert');
    const readonlyBannerText = el('div', undefined, 'space-y-0.5');
    readonlyBanner.append(iconEl('pause-circle', 'h-4 w-4 text-amber-700 mt-0.5'), readonlyBannerText);

    const modalAuxRetryBox = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2');
    modalAuxRetryBox.setAttribute('role', 'alert');
    const modalAuxRetryText = el('span', '');
    const modalAuxRetryBtn = el('button', 'Tải lại môn / sân', 'inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer');
    modalAuxRetryBtn.type = 'button';
    modalAuxRetryBox.append(modalAuxRetryText, modalAuxRetryBtn);

    // Facility readonly box
    const mFacBox = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5');
    const mFacHead = el('div', undefined, 'flex items-center justify-between gap-2');
    const mFacLbl = el('label', 'Cơ sở đang chọn', 'text-xs font-semibold text-slate-700');
    mFacLbl.htmlFor = 'uc07-f-facility';
    mFacHead.append(mFacLbl, el('span', 'Chỉ đọc', 'text-[11px] font-medium text-slate-500'));
    const fFacilityDisplay = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-slate-100 text-slate-600 py-2.5 px-3 text-sm outline-none cursor-not-allowed');
    fFacilityDisplay.id = 'uc07-f-facility';
    fFacilityDisplay.name = 'facilityDisplay';
    fFacilityDisplay.type = 'text';
    fFacilityDisplay.readOnly = true;
    mFacBox.append(mFacHead, fFacilityDisplay);

    // Sport + Scope
    const spScopeWrap = el('div', undefined, 'space-y-3.5');
    const fSportCol = el('div');
    const fSportLbl = el('label', 'Môn thể thao ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fSportLbl.htmlFor = 'uc07-f-sport';
    fSportLbl.append(el('span', '*', 'text-rose-600'));
    const fSport = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fSport.id = 'uc07-f-sport';
    fSport.name = 'sportCode';
    const fSportHint = el('p', '', 'text-[11px] text-slate-500 mt-1');
    fSportCol.append(fSportLbl, fSport, fSportHint);

    const scopeChoicesWrap = el('div', undefined, 'space-y-2');
    const scopeChoicesHead = el('div', undefined, 'flex items-center justify-between');
    const scopeChoicesLbl = el('span', 'Phạm vi áp dụng ', 'text-xs font-semibold text-slate-700');
    scopeChoicesLbl.append(el('span', '*', 'text-rose-600'));
    const scopeLockHint = el('span', 'Giá riêng ưu tiên trước giá chung', 'text-[11px] text-slate-500');
    scopeChoicesHead.append(scopeChoicesLbl, scopeLockHint);

    const scopeRadioGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-2.5');
    const makeRadioCard = (id, val, titleTxt, subTxt) => {
      const lbl = el('label', undefined, 'flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 cursor-pointer hover:border-emerald-600 transition');
      const r = el('input');
      r.type = 'radio';
      r.id = id;
      r.name = 'scopeMode';
      r.value = val;
      r.className = 'mt-0.5 h-4 w-4 accent-emerald-600 shrink-0 cursor-pointer';
      const txt = el('span', undefined, 'text-xs space-y-0.5');
      txt.append(el('span', titleTxt, 'block font-semibold text-slate-900'), el('span', subTxt, 'block text-slate-500'));
      lbl.append(r, txt);
      return { lbl, r };
    };
    const scopeGeneralObj = makeRadioCard('uc07-f-scope-general', 'GENERAL', 'Giá chung', 'Áp dụng cho mọi sân cùng môn của cơ sở');
    const scopeCourtObj = makeRadioCard('uc07-f-scope-court', 'COURT', 'Giá riêng cho một sân', 'Chỉ áp dụng riêng cho sân được chọn');
    scopeRadioGrid.append(scopeGeneralObj.lbl, scopeCourtObj.lbl);
    scopeChoicesWrap.append(scopeChoicesHead, scopeRadioGrid);

    const courtPickerWrap = el('div', undefined, 'hidden');
    const fCourtLbl = el('label', 'Sân áp dụng giá riêng ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fCourtLbl.htmlFor = 'uc07-f-court';
    fCourtLbl.append(el('span', '*', 'text-rose-600'));
    const fCourt = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fCourt.id = 'uc07-f-court';
    fCourt.name = 'courtId';
    const fCourtHint = el('p', 'Chỉ chọn được sân đang hoạt động, cùng cơ sở và cùng môn thể thao.', 'text-[11px] text-slate-500 mt-1');
    courtPickerWrap.append(fCourtLbl, fCourt, fCourtHint);

    spScopeWrap.append(fSportCol, scopeChoicesWrap, courtPickerWrap);

    // DayType & Band
    const dayBandRow = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');
    const dtCol = el('div');
    const fDayTypeLbl = el('label', 'Loại ngày áp dụng ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fDayTypeLbl.htmlFor = 'uc07-f-daytype';
    fDayTypeLbl.append(el('span', '*', 'text-rose-600'));
    const fDayType = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    fDayType.id = 'uc07-f-daytype';
    fDayType.name = 'dayType';
    [['WEEKDAY', 'Ngày thường (Thứ 2 – Thứ 7)'], ['SUNDAY', 'Chủ nhật'], ['WEEKEND', 'Cuối tuần (Thứ 7 & Chủ nhật)'], ['HOLIDAY', 'Ngày lễ']].forEach(([v, t]) => {
      const o = el('option', t); o.value = v; fDayType.append(o);
    });
    dtCol.append(fDayTypeLbl, fDayType);

    const bdCol = el('div');
    const fBandLbl = el('label', 'Phân loại khung giá ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fBandLbl.htmlFor = 'uc07-f-band';
    fBandLbl.append(el('span', '*', 'text-rose-600'));
    const fBand = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    fBand.id = 'uc07-f-band';
    fBand.name = 'band';
    [['OFFPEAK', 'Giờ thường'], ['PEAK', 'Giờ cao điểm']].forEach(([v, t]) => {
      const o = el('option', t); o.value = v; fBand.append(o);
    });
    bdCol.append(fBandLbl, fBand, el('p', 'Nhãn Giờ cao điểm chỉ để phân loại, không cho phép tạo trùng khoảng giờ cùng phạm vi.', 'text-[11px] text-slate-500 mt-1'));
    dayBandRow.append(dtCol, bdCol);

    // FromTime, ToTime, PriceVnd
    const timeMoneyRow = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-3.5');
    const makeTimeSelect = (id, name, labelTxt) => {
      const col = el('div');
      const lbl = el('label', `${labelTxt} `, 'block text-xs font-semibold text-slate-700 mb-1.5');
      lbl.htmlFor = id;
      lbl.append(el('span', '*', 'text-rose-600'));
      const sel = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
      sel.id = id;
      sel.name = name;
      col.append(lbl, sel);
      return { col, sel };
    };
    const fromObj = makeTimeSelect('uc07-f-from', 'fromTime', 'Từ giờ');
    const toObj = makeTimeSelect('uc07-f-to', 'toTime', 'Đến giờ');

    const priceCol = el('div');
    const fPriceLbl = el('label', 'Đơn giá / 60 phút (VND) ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fPriceLbl.htmlFor = 'uc07-f-price';
    fPriceLbl.append(el('span', '*', 'text-rose-600'));
    const fPrice = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    fPrice.id = 'uc07-f-price';
    fPrice.name = 'priceVnd';
    fPrice.type = 'number';
    fPrice.min = '1';
    fPrice.max = '1000000000';
    fPrice.step = '1';
    fPrice.placeholder = 'VD: 220000';
    fPrice.required = true;
    const pricePreviewEl = el('p', '', 'text-[11px] font-semibold text-emerald-700 mt-1');
    priceCol.append(fPriceLbl, fPrice, pricePreviewEl);

    timeMoneyRow.append(fromObj.col, toObj.col, priceCol);
    const hoursBoundHint = el('p', 'Giờ dạng HH:00, nằm trong giờ hoạt động của cơ sở theo khung 60 phút; chưa hỗ trợ qua đêm hoặc mốc 24:00.', 'text-[11px] text-slate-500 -mt-3');

    // ValidFrom & ValidTo (Vietnam Time)
    const effWrap = el('div', undefined, 'space-y-3');
    const effHead = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2');
    effHead.append(
      el('span', 'Thời gian hiệu lực (Giờ Việt Nam)', 'text-xs font-bold uppercase tracking-wider text-slate-500'),
      el('span', 'Thay đổi bảng giá không ảnh hưởng đơn đã đặt trước đó', 'text-[11px] text-slate-500')
    );
    const effGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');

    const vfCol = el('div');
    const fVfLbl = el('label', 'Bắt đầu hiệu lực ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fVfLbl.htmlFor = 'uc07-f-valid-from';
    fVfLbl.append(el('span', '*', 'text-rose-600'));
    const fValidFrom = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    fValidFrom.id = 'uc07-f-valid-from';
    fValidFrom.name = 'validFrom';
    fValidFrom.type = 'datetime-local';
    fValidFrom.step = '1';
    fValidFrom.required = true;
    vfCol.append(fVfLbl, fValidFrom, el('p', 'Áp dụng từ đúng thời điểm này theo giờ Việt Nam.', 'text-[11px] text-slate-500 mt-1'));

    const vtCol = el('div');
    const vtHead = el('div', undefined, 'flex items-center justify-between mb-1.5');
    const fVtLbl = el('label', 'Kết thúc hiệu lực (tùy chọn)', 'text-xs font-semibold text-slate-700');
    fVtLbl.htmlFor = 'uc07-f-valid-to';
    const clearVtBtn = el('button', 'Không giới hạn', 'text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer');
    clearVtBtn.type = 'button';
    vtHead.append(fVtLbl, clearVtBtn);
    const fValidTo = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    fValidTo.id = 'uc07-f-valid-to';
    fValidTo.name = 'validTo';
    fValidTo.type = 'datetime-local';
    fValidTo.step = '1';
    vtCol.append(vtHead, fValidTo, el('p', 'Để trống nghĩa là áp dụng tới khi được chỉnh lại.', 'text-[11px] text-slate-500 mt-1'));

    effGrid.append(vfCol, vtCol);
    effWrap.append(effHead, effGrid);

    // Form Error + Conflict Reload Button
    const formErrorWrap = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs text-rose-800');
    formErrorWrap.setAttribute('role', 'alert');
    const formErrorTitle = el('div', '', 'font-bold');
    const formErrorDetail = el('div', '', 'leading-relaxed');
    const conflictReloadBtn = el('button', 'Tải lại dữ liệu mới nhất để đối chiếu', 'hidden inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    conflictReloadBtn.type = 'button';
    formErrorWrap.append(formErrorTitle, formErrorDetail, conflictReloadBtn);

    const modalFooter = el('div', undefined, 'pt-3 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2');
    const modalCancelBtn = el('button', 'Đóng', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    modalCancelBtn.type = 'button';
    const modalSaveBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    modalSaveBtn.type = 'submit';
    const modalSaveLabel = el('span', 'Lưu mức giá');
    modalSaveBtn.append(iconEl('check', 'h-4 w-4'), modalSaveLabel);
    modalFooter.append(modalCancelBtn, modalSaveBtn);

    form.append(
      readonlyBanner,
      modalAuxRetryBox,
      mFacBox,
      spScopeWrap,
      dayBandRow,
      timeMoneyRow,
      hoursBoundHint,
      effWrap,
      formErrorWrap,
      modalFooter
    );
    modalCard.append(modalHead, modalLoadingBox, form);
    modal.append(modalCard);

    // Discard Confirmation Modal
    const discardModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    discardModal.setAttribute('role', 'dialog');
    discardModal.setAttribute('aria-modal', 'true');
    discardModal.setAttribute('aria-labelledby', 'uc07-discard-title');
    const discardCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const discardBody = el('div', undefined, 'flex items-start gap-3');
    const discardIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    discardIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const discardText = el('div', undefined, 'space-y-1');
    const discardTitle = el('h4', 'Bỏ thay đổi chưa lưu?', 'text-base font-bold text-slate-900');
    discardTitle.id = 'uc07-discard-title';
    discardText.append(discardTitle, el('p', 'Bạn đang có thông tin chưa lưu trong biểu mẫu bảng giá. Nếu đóng lại, các thay đổi vừa nhập sẽ bị hủy.', 'text-xs sm:text-sm text-slate-600'));
    discardBody.append(discardIconWrap, discardText);
    const discardFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2');
    const discardCancelBtn = el('button', 'Giữ lại sửa tiếp', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    discardCancelBtn.type = 'button';
    const discardConfirmBtn = el('button', 'Bỏ thay đổi', 'inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    discardConfirmBtn.type = 'button';
    discardFooter.append(discardCancelBtn, discardConfirmBtn);
    discardCard.append(discardBody, discardFooter);
    discardModal.append(discardCard);

    wrapper.append(headerRow, scopePanel, needFacState, filterForm, metaBar, loadingState, forbiddenState, errorState, emptyState, dataRegion, modal, discardModal);
    content.append(wrapper);

    function showNotice(text, tone = 'success') {
      if (!text) {
        noticeEl.className = 'hidden rounded-xl px-3.5 py-2 font-medium text-xs';
        noticeEl.textContent = '';
        return;
      }
      const clsMap = {
        success: 'rounded-xl px-3.5 py-2 font-medium text-xs bg-emerald-50 text-emerald-700 border border-emerald-200',
        warning: 'rounded-xl px-3.5 py-2 font-medium text-xs bg-amber-50 text-amber-900 border border-amber-200',
        error: 'rounded-xl px-3.5 py-2 font-medium text-xs bg-rose-50 text-rose-700 border border-rose-200'
      };
      noticeEl.textContent = text;
      noticeEl.className = clsMap[tone] || clsMap.success;
    }

    function sportNameMap() {
      const m = new Map();
      activeSports.forEach(s => { if (s?.code) m.set(s.code, s.name || s.code); });
      return m;
    }

    function courtMap() {
      const m = new Map();
      facilityCourts.forEach(c => { if (c?.id) m.set(c.id, c); });
      return m;
    }

    function currentFacilitySummary() {
      if (selectedFacilityDetail && selectedFacilityDetail.id === selectedFacilityId) return selectedFacilityDetail;
      return facilities.find(f => f.id === selectedFacilityId) || null;
    }

    function combinedSignal(controller) {
      if (!controller) return mountSignal;
      if (mountSignal && typeof AbortSignal.any === 'function') {
        return AbortSignal.any([mountSignal, controller.signal]);
      }
      return controller.signal;
    }

    function syncRoleLabels() {
      const isAdmin = SB.me?.role === 'ADMIN';
      scopeBadge.textContent = isAdmin ? 'Phạm vi: Toàn hệ thống' : 'Phạm vi: Cơ sở của bạn';
      descEl.textContent = isAdmin
        ? 'Chọn cơ sở bất kỳ để xem và cấu hình bảng giá theo khung 60 phút.'
        : 'Chọn cơ sở thuộc quyền sở hữu của bạn để xem và cấu hình bảng giá theo khung 60 phút.';
    }

    function renderFacilityAndFilterControls() {
      facSelect.replaceChildren();
      const optEmpty = el('option', facilities.length ? '-- Chọn cơ sở cần quản lý bảng giá --' : '-- Chưa tải được danh sách cơ sở --');
      optEmpty.value = '';
      facSelect.append(optEmpty);

      facilities.forEach(fac => {
        const st = fac.status === 'ACTIVE' ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ');
        const opt = el('option', `${fac.id} · ${fac.name || fac.id} (${st})`);
        opt.value = fac.id;
        facSelect.append(opt);
      });
      if (selectedFacilityDetail && !facilities.some(f => f.id === selectedFacilityDetail.id)) {
        const fac = selectedFacilityDetail;
        const st = fac.status === 'ACTIVE' ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ');
        const extra = el('option', `${fac.id} · ${fac.name || fac.id} (${st})`);
        extra.value = fac.id;
        facSelect.append(extra);
      }
      facSelect.value = selectedFacilityId || '';

      const fac = currentFacilitySummary();
      facMeta.replaceChildren();
      if (fac) {
        const isActiveFac = fac.status === 'ACTIVE';
        facMeta.append(el('span',
          isActiveFac ? 'Cơ sở đang hoạt động' : (fac.status === 'INACTIVE' ? 'Cơ sở ngừng hoạt động' : 'Chưa rõ trạng thái cơ sở'),
          `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
            isActiveFac ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'
          }`
        ));
        if (fac.hours?.open && fac.hours?.close) {
          facMeta.append(el('span', `Giờ hoạt động: ${fac.hours.open} – ${fac.hours.close}${fac.hours.slotMinutes ? ` · ${fac.hours.slotMinutes} phút/khung` : ''}`,
            'inline-flex items-center rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700'));
        }
      } else {
        facMeta.append(el('span', 'Chưa chọn cơ sở nào.', 'text-xs text-slate-500 italic'));
      }

      if (facilitiesError) {
        facErrorText.textContent = facilitiesError;
        facErrorBanner.classList.remove('hidden');
      } else {
        facErrorBanner.classList.add('hidden');
      }

      const auxProblems = [];
      if (sportsError) auxProblems.push(sportsError);
      if (selectedFacilityId && courtsError && courtsFacilityId === selectedFacilityId) auxProblems.push(courtsError);
      if (auxProblems.length) {
        auxErrorText.textContent = auxProblems.join(' · ');
        auxErrorBanner.classList.remove('hidden');
      } else {
        auxErrorBanner.classList.add('hidden');
      }

      inactiveFacBanner.classList.toggle('hidden', !(fac && fac.status === 'INACTIVE'));

      quickPickBox.replaceChildren();
      facilities.forEach(f => {
        const btn = el('button', `${f.id} · ${f.name || f.id}`, 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
        btn.type = 'button';
        btn.addEventListener('click', () => selectFacility(f.id));
        quickPickBox.append(btn);
      });

      // Sport filter
      const sMap = sportNameMap();
      const prevSp = spFilterObj.sel.value;
      spFilterObj.sel.replaceChildren();
      const allSp = el('option', 'Tất cả môn'); allSp.value = ''; spFilterObj.sel.append(allSp);
      const spCodes = new Set([...(Array.isArray(fac?.sports) ? fac.sports : []), ...activeSports.map(s => s.code)]);
      spCodes.forEach(code => {
        if (!code) return;
        const opt = el('option', sMap.get(code) || code);
        opt.value = code;
        spFilterObj.sel.append(opt);
      });
      spFilterObj.sel.value = [...spFilterObj.sel.options].some(o => o.value === prevSp) ? prevSp : '';

      // Court filter (disabled & cleared when scope is GENERAL)
      const prevCt = ctFilterObj.sel.value;
      const scopeVal = scFilterObj.sel.value;
      const spFilterVal = spFilterObj.sel.value;
      ctFilterObj.sel.replaceChildren();
      const allCt = el('option', 'Tất cả sân'); allCt.value = ''; ctFilterObj.sel.append(allCt);
      if (selectedFacilityId && courtsFacilityId === selectedFacilityId) {
        facilityCourts
          .filter(c => !spFilterVal || c.sportCode === spFilterVal)
          .forEach(c => {
            const stTxt = c.status === 'ACTIVE' ? '' : (c.status === 'MAINTENANCE' ? ' (Đang bảo trì)' : ' (Ngừng áp dụng)');
            const o = el('option', `${c.name || c.id} · ${c.id}${stTxt}`);
            o.value = c.id;
            ctFilterObj.sel.append(o);
          });
      }
      if (scopeVal === 'GENERAL') {
        ctFilterObj.sel.value = '';
        ctFilterObj.sel.disabled = true;
        courtFilterHint.textContent = 'Đang lọc Giá chung nên không kết hợp lọc theo sân riêng.';
      } else {
        ctFilterObj.sel.disabled = false;
        ctFilterObj.sel.value = [...ctFilterObj.sel.options].some(o => o.value === prevCt) ? prevCt : '';
        courtFilterHint.textContent = '';
      }
    }

    function render() {
      syncRoleLabels();
      renderFacilityAndFilterControls();

      needFacState.classList.add('hidden');
      loadingState.classList.add('hidden');
      forbiddenState.classList.add('hidden');
      errorState.classList.add('hidden');
      emptyState.classList.add('hidden');
      dataRegion.classList.add('hidden');

      const blocked = viewStatus === 'forbidden';
      const noFac = viewStatus === 'no-facility';
      const fac = currentFacilitySummary();
      const isInactiveFac = Boolean(fac && fac.status && fac.status !== 'ACTIVE');

      headerActions.classList.toggle('hidden', blocked);
      scopePanel.classList.toggle('hidden', blocked);
      filterForm.classList.toggle('hidden', blocked || noFac);
      metaBar.classList.toggle('hidden', blocked || noFac);

      createBtn.disabled = blocked || noFac || isInactiveFac || viewStatus === 'loading' || viewStatus === 'error';
      createBtn.title = noFac
        ? 'Vui lòng chọn cơ sở trước khi thêm mức giá'
        : isInactiveFac ? 'Cơ sở đang ngừng hoạt động, không thể thêm mức giá mới' : '';

      if (blocked) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không có quyền truy cập';
        forbidDesc.textContent = forbiddenMsg || 'Chức năng Bảng giá chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (noFac) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Chưa chọn cơ sở';
        needFacState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'loading') {
        summaryEl.textContent = 'Đang tải danh sách bảng giá…';
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không thể tải bảng giá';
        errDesc.textContent = loadErrorMsg || 'Máy chủ tạm thời không phản hồi. Vui lòng thử lại.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const hasFilters = Boolean(
        appliedFilters.sportCode || appliedFilters.dayType || appliedFilters.band
        || appliedFilters.scope !== 'ALL' || appliedFilters.courtId
      );
      if (!items.length) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = `0 mức giá tại ${selectedFacilityId}`;
        emptyTitle.textContent = hasFilters ? 'Không có mức giá khớp bộ lọc' : 'Cơ sở chưa có mức giá nào';
        emptyDesc.textContent = hasFilters
          ? 'Không có quy tắc giá nào phù hợp với điều kiện lọc hiện tại.'
          : isInactiveFac
            ? 'Cơ sở đang ngừng hoạt động và chưa có mức giá nào.'
            : 'Cơ sở này chưa cấu hình bảng giá. Bấm “Thêm mức giá” để thiết lập.';
        clearFiltersBtn.classList.toggle('hidden', !hasFilters);
        emptyAddBtn.classList.toggle('hidden', isInactiveFac);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const displayTotalPages = Math.max(1, totalPages);
      summaryEl.textContent = `${selectedFacilityId} · Trang ${page + 1} / ${displayTotalPages} · ${totalElements} mức giá`;
      pageInfoEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · Hiển thị ${items.length} / ${totalElements} mức giá`;
      prevBtn.disabled = page === 0;
      nextBtn.disabled = page + 1 >= displayTotalPages;

      dataRegion.classList.remove('hidden');
      tbody.replaceChildren();
      mobileList.replaceChildren();

      const sMap = sportNameMap();
      const cMap = courtMap();
      const actTxt = isInactiveFac ? 'Xem chi tiết' : 'Xem / Sửa';
      const actIcon = isInactiveFac ? 'eye' : 'pencil';

      items.forEach(r => {
        const tl = getTimelineStatus(r);
        const isCourtScope = Boolean(r.courtId);
        const courtObj = isCourtScope ? cMap.get(r.courtId) : null;
        const scopeLabel = isCourtScope
          ? `Giá riêng: ${courtObj ? `${courtObj.name} (${courtObj.id})` : r.courtId}`
          : 'Giá chung mọi sân cùng môn';
        const priceStr = Number.isFinite(Number(r.priceVnd)) ? `${moneyFmt.format(Number(r.priceVnd))} ₫` : '—';
        const validFromStr = formatVnTime(r.validFrom);
        const validToStr = r.validTo ? formatVnTime(r.validTo) : 'Đến khi chỉnh lại';
        const sportDisplay = sMap.get(r.sportCode) || r.sportCode || '—';
        const dayDisplay = DAY_TYPE_LABELS[r.dayType] || r.dayType || '—';
        const bandDisplay = BAND_LABELS[r.band] || r.band || '—';
        const hoursDisplay = `${r.fromTime || '?'} – ${r.toTime || '?'}`;

        // Desktop Row
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');
        const col1 = el('td', undefined, 'py-3.5 px-4 align-middle space-y-1');
        col1.append(
          el('div', sportDisplay, 'font-semibold text-slate-900'),
          el('span', scopeLabel, `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            isCourtScope ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          }`)
        );

        const col2 = el('td', undefined, 'py-3.5 px-4 align-middle space-y-1 whitespace-nowrap');
        col2.append(
          el('div', dayDisplay, 'text-xs font-semibold text-slate-800'),
          el('span', bandDisplay, `inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
            r.band === 'PEAK' ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-700'
          }`)
        );

        const col3 = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        col3.append(
          el('div', hoursDisplay, 'font-semibold text-slate-900'),
          el('div', 'Khung 60 phút', 'text-[11px] text-slate-500')
        );

        const col4 = el('td', priceStr, 'py-3.5 px-4 align-middle font-bold text-emerald-700 whitespace-nowrap');

        const col5 = el('td', undefined, 'py-3.5 px-4 align-middle space-y-1 text-xs');
        col5.append(
          el('span', tl.label, `inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${tl.cls}`),
          el('div', `Từ: ${validFromStr}`, 'text-slate-700'),
          el('div', `Đến: ${validToStr}`, 'text-slate-500')
        );

        const col6 = el('td', undefined, 'py-3.5 px-4 align-middle text-right whitespace-nowrap');
        const actBtn = el('button', undefined, 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition');
        actBtn.type = 'button';
        actBtn.append(iconEl(actIcon, 'h-3.5 w-3.5'), el('span', actTxt));
        actBtn.addEventListener('click', () => openEditModal(r));
        col6.append(actBtn);

        tr.append(col1, col2, col3, col4, col5, col6);
        tbody.append(tr);

        // Mobile Card
        const card = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'space-y-0.5 min-w-0');
        topLeft.append(
          el('div', `${sportDisplay} · ${dayDisplay}`, 'font-bold text-sm text-slate-900 break-words'),
          el('div', scopeLabel, 'text-[11px] font-medium text-slate-600 break-words')
        );
        top.append(topLeft, el('span', tl.label, `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${tl.cls}`));

        const mid = el('div', undefined, 'flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs');
        mid.append(
          el('span', `${hoursDisplay} · ${bandDisplay}`, 'font-semibold text-slate-800'),
          el('span', `${priceStr}/60p`, 'font-bold text-emerald-700 whitespace-nowrap')
        );

        const eff = el('div', undefined, 'text-xs text-slate-600 space-y-0.5 break-words');
        eff.append(
          el('div', `Hiệu lực từ: ${validFromStr}`),
          el('div', `Hiệu lực đến: ${validToStr}`)
        );

        const mBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
        mBtn.type = 'button';
        mBtn.append(iconEl(actIcon, 'h-3.5 w-3.5'), el('span', actTxt));
        mBtn.addEventListener('click', () => openEditModal(r));

        card.append(top, mid, eff, mBtn);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function readFormSnapshot() {
      return JSON.stringify({
        sportCode: fSport.value,
        scopeMode: scopeCourtObj.r.checked ? 'COURT' : 'GENERAL',
        courtId: fCourt.value,
        dayType: fDayType.value,
        band: fBand.value,
        fromTime: fromObj.sel.value,
        toTime: toObj.sel.value,
        priceVnd: fPrice.value,
        validFrom: fValidFrom.value,
        validTo: fValidTo.value
      });
    }

    function isModalDirty() {
      if (modal.classList.contains('hidden') || form.classList.contains('hidden') || originalModalSnapshot === null) return false;
      return readFormSnapshot() !== originalModalSnapshot;
    }

    function showFormError(title, detail = '', { showConflictReload = false, focusTarget = null } = {}) {
      formErrorTitle.textContent = title;
      formErrorDetail.textContent = detail;
      formErrorDetail.classList.toggle('hidden', !detail);
      conflictReloadBtn.classList.toggle('hidden', !showConflictReload);
      formErrorWrap.classList.remove('hidden');
      form.scrollTop = form.scrollHeight;
      if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    }

    function syncPricePreview() {
      const raw = fPrice.value.trim();
      if (/^[0-9]+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 1000000000) {
        pricePreviewEl.textContent = `Hiển thị: ${moneyFmt.format(Number(raw))} ₫ / khung 60 phút`;
      } else {
        pricePreviewEl.textContent = 'Nhập số nguyên từ 1 đến 1.000.000.000 VND';
      }
    }

    function populateHoursSelects(fac, existingFrom, existingTo) {
      const openHour = /^\d{2}:00$/.test(fac?.hours?.open || '') ? Number(fac.hours.open.slice(0, 2)) : 0;
      const closeHour = /^\d{2}:00$/.test(fac?.hours?.close || '') ? Number(fac.hours.close.slice(0, 2)) : 23;
      fromObj.sel.replaceChildren();
      toObj.sel.replaceChildren();

      const fromEmpty = el('option', 'Chọn giờ mở'); fromEmpty.value = ''; fromObj.sel.append(fromEmpty);
      const toEmpty = el('option', 'Chọn giờ đóng'); toEmpty.value = ''; toObj.sel.append(toEmpty);

      for (let h = openHour; h <= closeHour; h++) {
        const txt = `${String(h).padStart(2, '0')}:00`;
        if (h < closeHour) {
          const o1 = el('option', txt); o1.value = txt; fromObj.sel.append(o1);
        }
        if (h > openHour) {
          const o2 = el('option', txt); o2.value = txt; toObj.sel.append(o2);
        }
      }

      const ensureOption = (sel, val) => {
        if (val && ![...sel.options].some(o => o.value === val)) {
          const extra = el('option', `${val} (ngoài giờ cơ sở)`);
          extra.value = val;
          sel.append(extra);
        }
        sel.value = val || '';
      };

      if (editingRule) {
        ensureOption(fromObj.sel, existingFrom || '');
        ensureOption(toObj.sel, existingTo || '');
      } else {
        fromObj.sel.value = `${String(openHour).padStart(2, '0')}:00`;
        toObj.sel.value = `${String(closeHour).padStart(2, '0')}:00`;
      }

      hoursBoundHint.textContent = fac?.hours?.open && fac?.hours?.close
        ? `Giờ dạng HH:00, nằm trong giờ hoạt động của cơ sở (${fac.hours.open} – ${fac.hours.close}), khung 60 phút; chưa hỗ trợ qua đêm hoặc mốc 24:00.`
        : 'Giờ dạng HH:00 từ 00:00 đến 23:00 theo khung 60 phút; chưa hỗ trợ qua đêm.';
    }

    function populateModalCourtPicker(sportCode, existingCourtId, isEdit) {
      fCourt.replaceChildren();
      if (isEdit) {
        if (existingCourtId) {
          const cObj = courtMap().get(existingCourtId);
          const lbl = cObj
            ? `${cObj.name} · ${cObj.id}${cObj.status !== 'ACTIVE' ? (cObj.status === 'MAINTENANCE' ? ' (Đang bảo trì)' : ' (Ngừng hoạt động)') : ''}`
            : existingCourtId;
          const opt = el('option', lbl);
          opt.value = existingCourtId;
          fCourt.append(opt);
          fCourt.value = existingCourtId;
        }
        return;
      }

      const matchingActive = courtsFacilityId === selectedFacilityId
        ? facilityCourts.filter(c => c.status === 'ACTIVE' && c.sportCode === sportCode)
        : [];
      const opt0 = el('option', matchingActive.length ? '-- Chọn sân đang hoạt động --' : (courtsError ? 'Chưa tải được danh sách sân' : 'Không có sân đang hoạt động cho môn này'));
      opt0.value = '';
      fCourt.append(opt0);
      matchingActive.forEach(c => {
        const opt = el('option', `${c.name || c.id} · ${c.id}`);
        opt.value = c.id;
        fCourt.append(opt);
      });
      fCourt.value = '';
    }

    function applyModalLockState() {
      const isEdit = Boolean(editingRule);
      const fac = currentFacilitySummary();
      const isInactiveFac = Boolean(fac && fac.status && fac.status !== 'ACTIVE');
      const readonlyMode = isInactiveFac || forceModalReadonly;

      readonlyBannerText.replaceChildren();
      if (isInactiveFac) {
        readonlyBanner.classList.remove('hidden');
        readonlyBannerText.append(
          el('div', 'Cơ sở đang ngừng hoạt động.', 'font-bold'),
          el('div', modalReadonlyReason || 'Chỉ có thể xem cấu hình bảng giá; cần kích hoạt lại cơ sở trước khi tạo hoặc chỉnh sửa mức giá.')
        );
      } else if (forceModalReadonly && modalReadonlyReason) {
        readonlyBanner.classList.remove('hidden');
        readonlyBannerText.append(el('div', modalReadonlyReason, 'font-bold'));
      } else {
        readonlyBanner.classList.add('hidden');
      }

      fSport.disabled = readonlyMode || isEdit;
      scopeGeneralObj.r.disabled = readonlyMode || isEdit;
      scopeCourtObj.r.disabled = readonlyMode || isEdit;
      fCourt.disabled = readonlyMode || isEdit;
      fDayType.disabled = readonlyMode;
      fBand.disabled = readonlyMode;
      fromObj.sel.disabled = readonlyMode;
      toObj.sel.disabled = readonlyMode;
      fPrice.disabled = readonlyMode;
      fValidFrom.disabled = readonlyMode;
      fValidTo.disabled = readonlyMode;
      clearVtBtn.classList.toggle('hidden', readonlyMode);
      modalSaveBtn.classList.toggle('hidden', readonlyMode);
    }

    function populateModalForm(rule) {
      editingRule = rule;
      forceModalReadonly = false;
      modalReadonlyReason = '';
      const isEdit = Boolean(rule);
      const fac = currentFacilitySummary();
      const isInactiveFac = Boolean(fac && fac.status && fac.status !== 'ACTIVE');
      const presetScope = rule?.courtId ? 'COURT' : 'GENERAL';

      formErrorWrap.classList.add('hidden');
      formErrorTitle.textContent = '';
      formErrorDetail.textContent = '';
      conflictReloadBtn.classList.add('hidden');

      const auxProblems = [];
      if (sportsError) auxProblems.push(sportsError);
      if (courtsError && courtsFacilityId === selectedFacilityId) auxProblems.push(courtsError);
      if (auxProblems.length) {
        modalAuxRetryText.textContent = `${auxProblems.join(' · ')} Vui lòng tải lại trước khi lưu.`;
        modalAuxRetryBox.classList.remove('hidden');
      } else {
        modalAuxRetryBox.classList.add('hidden');
      }

      modalTitle.textContent = isEdit
        ? (isInactiveFac ? `Chi tiết mức giá · ${rule.id}` : `Chỉnh sửa mức giá · ${rule.id}`)
        : 'Thêm mức giá mới';
      modalSubtitle.textContent = isInactiveFac
        ? 'Cơ sở đang ngừng hoạt động nên chỉ xem được cấu hình giá.'
        : isEdit
          ? 'Cập nhật loại ngày, phân loại khung, giờ áp dụng, số tiền hoặc thời gian hiệu lực.'
          : 'Tạo mức giá mới cho khung 60 phút (không tự ghi đè mức giá đang có).';

      const hoursInfo = fac?.hours?.open && fac?.hours?.close ? ` (${fac.hours.open} – ${fac.hours.close} · 60 phút/khung)` : '';
      fFacilityDisplay.value = fac ? `${fac.id} · ${fac.name || fac.id}${hoursInfo}` : selectedFacilityId;

      // Sport select
      const sMap = sportNameMap();
      const activeSportCodes = new Set(activeSports.map(s => s.code));
      const facSports = Array.isArray(fac?.sports) ? fac.sports : [];
      fSport.replaceChildren();
      if (isEdit) {
        const sc = rule.sportCode || '';
        const opt = el('option', sc ? (sMap.get(sc) || `${sc}${sportsLoaded && !activeSportCodes.has(sc) ? ' (đã ngừng áp dụng)' : ''}`) : 'Chưa rõ môn');
        opt.value = sc;
        fSport.append(opt);
        fSport.value = sc;
        fSportHint.textContent = 'Không thể đổi môn hoặc phạm vi sân của mức giá đã tạo.';
      } else {
        const allowedCreateSports = facSports.filter(code => activeSportCodes.has(code));
        const opt0 = el('option', allowedCreateSports.length ? '-- Chọn môn thể thao --' : 'Cơ sở chưa có môn đang áp dụng');
        opt0.value = '';
        fSport.append(opt0);
        allowedCreateSports.forEach(code => {
          const opt = el('option', sMap.get(code) || code);
          opt.value = code;
          fSport.append(opt);
        });
        fSport.value = allowedCreateSports[0] || '';
        fSportHint.textContent = 'Chỉ chọn được môn thuộc cơ sở và đang áp dụng.';
      }

      // Scope & court picker
      scopeGeneralObj.r.checked = presetScope === 'GENERAL';
      scopeCourtObj.r.checked = presetScope === 'COURT';
      courtPickerWrap.classList.toggle('hidden', presetScope !== 'COURT');
      populateModalCourtPicker(fSport.value, rule?.courtId || '', isEdit);
      scopeLockHint.textContent = isEdit
        ? 'Phạm vi giá cố định sau khi đã tạo'
        : 'Giá riêng ưu tiên trước giá chung';

      // DayType & Band (preserve cleanly even if legacy missing)
      const ensureSelectOption = (sel, val, fallbackEmpty) => {
        [...sel.options].filter(o => o.dataset.legacy === '1').forEach(o => o.remove());
        if (val && ![...sel.options].some(o => o.value === val)) {
          const opt = el('option', val);
          opt.value = val;
          opt.dataset.legacy = '1';
          sel.append(opt);
        } else if (!val && fallbackEmpty && ![...sel.options].some(o => o.value === '')) {
          const opt = el('option', fallbackEmpty);
          opt.value = '';
          opt.dataset.legacy = '1';
          sel.prepend(opt);
        }
        sel.value = val ?? '';
      };

      ensureSelectOption(fDayType, isEdit ? (rule.dayType || '') : 'WEEKDAY', 'Chọn loại ngày');
      ensureSelectOption(fBand, isEdit ? (rule.band || '') : 'OFFPEAK', 'Chọn khung giá');

      populateHoursSelects(fac, rule?.fromTime ?? '', rule?.toTime ?? '');

      fPrice.value = isEdit
        ? (rule.priceVnd !== null && rule.priceVnd !== undefined ? String(rule.priceVnd) : '')
        : '';
      syncPricePreview();

      if (isEdit) {
        fValidFrom.value = rule.validFrom ? toVnDatetimeInput(rule.validFrom) : '';
        initialValidFromFieldVal = fValidFrom.value;
        initialValidFromIso = rule.validFrom ?? null;

        fValidTo.value = rule.validTo ? toVnDatetimeInput(rule.validTo) : '';
        initialValidToFieldVal = fValidTo.value;
        initialValidToIso = rule.validTo ?? null;
      } else {
        const now = new Date();
        fValidFrom.value = toVnDatetimeInput(now.toISOString());
        initialValidFromFieldVal = fValidFrom.value;
        initialValidFromIso = null;

        fValidTo.value = '';
        initialValidToFieldVal = '';
        initialValidToIso = null;
      }

      applyModalLockState();
      originalModalSnapshot = readFormSnapshot();
    }

    async function loadSportsCategory(signal) {
      try {
        const res = await SB.request('/categories?type=SPORT', { anonymous: true, signal });
        activeSports = Array.isArray(res.data) ? res.data : [];
        sportsLoaded = true;
        sportsError = '';
        return true;
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        sportsError = error.message || 'Không tải được danh mục môn thể thao.';
        return false;
      }
    }

    async function loadAllFacilityCourts(facId, signal) {
      const collected = [];
      let p = 0;
      while (p < MAX_SUB_PAGES) {
        const res = await SB.request(`/owner/facilities/${enc(facId)}/courts${SB.query({ page: p, size: SUB_PAGE_SIZE })}`, { signal });
        const data = res.data || {};
        const batch = Array.isArray(data.items) ? data.items : [];
        collected.push(...batch);
        const pages = Number(data.totalPages ?? (batch.length < SUB_PAGE_SIZE ? p + 1 : p + 2));
        if (batch.length === 0 || p + 1 >= pages) break;
        p++;
      }
      if (facId === selectedFacilityId) {
        facilityCourts = collected;
        courtsFacilityId = facId;
        courtsLoaded = true;
        courtsError = '';
      }
    }

    async function loadAllManagedFacilities(signal) {
      const collected = [];
      let p = 0;
      while (p < MAX_SUB_PAGES) {
        const res = await SB.request(`/owner/facilities${SB.query({ page: p, size: SUB_PAGE_SIZE })}`, { signal });
        const data = res.data || {};
        const batch = Array.isArray(data.items) ? data.items : [];
        collected.push(...batch);
        const pages = Number(data.totalPages ?? (batch.length < SUB_PAGE_SIZE ? p + 1 : p + 2));
        if (batch.length === 0 || p + 1 >= pages) break;
        p++;
      }
      facilities = collected;
      facilitiesError = '';
    }

    async function ensureAuxForFacility(facId, signal, { force = false } = {}) {
      const tasks = [];
      if (!sportsLoaded || sportsError || force) tasks.push(loadSportsCategory(signal));
      if (facId && (courtsFacilityId !== facId || !courtsLoaded || courtsError || force)) {
        tasks.push(
          loadAllFacilityCourts(facId, signal).catch(error => {
            if (error.name === 'AbortError') throw error;
            if (error.status === 401 || error.status === 403) throw error;
            if (facId === selectedFacilityId) {
              courtsError = error.message || 'Không tải được danh sách sân của cơ sở.';
            }
          })
        );
      }
      await Promise.all(tasks);
    }

    async function openCreateModal() {
      if (!selectedFacilityId) return;
      const fac = currentFacilitySummary();
      if (fac && fac.status !== 'ACTIVE') return;

      lastFocused = document.activeElement;
      detailController?.abort();
      detailController = new AbortController();
      const signal = combinedSignal(detailController);
      const reqId = ++detailRequestNumber;
      const targetFacId = selectedFacilityId;

      loadingDetail = true;
      modalTitle.textContent = 'Thêm mức giá mới';
      modalSubtitle.textContent = 'Đang đồng bộ thông tin cơ sở, môn thể thao và sân con…';
      modalLoadingBox.classList.remove('hidden');
      form.classList.add('hidden');
      modal.classList.remove('hidden');
      refreshIcons();

      try {
        const [facRes] = await Promise.all([
          SB.request(`/owner/facilities/${enc(targetFacId)}`, { signal }),
          ensureAuxForFacility(targetFacId, signal, { force: !sportsLoaded || !courtsLoaded || Boolean(sportsError) || Boolean(courtsError) })
        ]);
        if (mountGeneration !== state.generation || reqId !== detailRequestNumber || targetFacId !== selectedFacilityId) return;

        if (facRes.data) selectedFacilityDetail = facRes.data;
        loadingDetail = false;
        modalLoadingBox.classList.add('hidden');
        form.classList.remove('hidden');
        populateModalForm(null);
        renderFacilityAndFilterControls();
        refreshIcons();
        fPrice.focus();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== detailRequestNumber) return;
        loadingDetail = false;
        if (error.status === 401) return;

        modal.classList.add('hidden');
        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý bảng giá tại cơ sở này.';
          selectedFacilityDetail = null;
          items = [];
          render();
          return;
        }
        if (error.status === 404) {
          showNotice(error.message || 'Cơ sở không còn tồn tại hoặc bạn không có quyền truy cập.', 'error');
          await loadPriceRules();
          return;
        }
        showNotice(error.message || 'Không tải được thông tin cơ sở. Vui lòng thử lại.', 'error');
      }
    }

    async function openEditModal(row) {
      if (!selectedFacilityId || !row?.id) return;
      lastFocused = document.activeElement;
      detailController?.abort();
      detailController = new AbortController();
      const signal = combinedSignal(detailController);
      const reqId = ++detailRequestNumber;
      const targetFacId = selectedFacilityId;

      loadingDetail = true;
      modalTitle.textContent = `Chi tiết mức giá · ${row.id}`;
      modalSubtitle.textContent = 'Đang tải thông tin mức giá mới nhất…';
      modalLoadingBox.classList.remove('hidden');
      form.classList.add('hidden');
      modal.classList.remove('hidden');
      refreshIcons();

      try {
        const [facRes, ruleRes] = await Promise.all([
          SB.request(`/owner/facilities/${enc(targetFacId)}`, { signal }),
          SB.request(`/owner/facilities/${enc(targetFacId)}/price-rules/${enc(row.id)}`, { signal }),
          ensureAuxForFacility(targetFacId, signal, { force: !sportsLoaded || Boolean(sportsError) || Boolean(courtsError) })
        ]);
        if (mountGeneration !== state.generation || reqId !== detailRequestNumber || targetFacId !== selectedFacilityId) return;

        if (facRes.data) selectedFacilityDetail = facRes.data;
        loadingDetail = false;
        modalLoadingBox.classList.add('hidden');
        form.classList.remove('hidden');
        populateModalForm(ruleRes.data);
        renderFacilityAndFilterControls();
        refreshIcons();
        if (!fPrice.disabled) fPrice.focus();
        else modalCancelBtn.focus();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== detailRequestNumber) return;
        loadingDetail = false;
        if (error.status === 401) return;

        modal.classList.add('hidden');
        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý bảng giá tại cơ sở này.';
          selectedFacilityDetail = null;
          items = [];
          render();
          return;
        }
        if (error.status === 404) {
          showNotice(error.message || 'Mức giá hoặc cơ sở không còn tồn tại hoặc bạn không còn quyền truy cập.', 'error');
          await loadPriceRules();
          return;
        }
        showNotice(error.message || 'Không tải được chi tiết mức giá. Vui lòng thử lại.', 'error');
      }
    }

    function forceCloseModal() {
      detailController?.abort();
      detailRequestNumber++;
      loadingDetail = false;
      discardModal.classList.add('hidden');
      modal.classList.add('hidden');
      editingRule = null;
      originalModalSnapshot = null;
      forceModalReadonly = false;
      modalReadonlyReason = '';
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    }

    function requestCloseModal() {
      if (savingForm) return;
      if (isModalDirty()) {
        discardModal.classList.remove('hidden');
        refreshIcons();
        discardCancelBtn.focus();
      } else {
        forceCloseModal();
      }
    }

    async function loadPriceRules({ savedOutcome = null } = {}) {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Bảng giá chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      if (!selectedFacilityId) {
        viewStatus = 'no-facility';
        items = [];
        totalElements = 0;
        totalPages = 0;
        render();
        return;
      }

      listController?.abort();
      listController = new AbortController();
      const signal = combinedSignal(listController);
      const reqId = ++listRequestNumber;
      const targetFacId = selectedFacilityId;

      viewStatus = 'loading';
      loadErrorMsg = '';
      render();

      try {
        const effectiveCourt = appliedFilters.scope === 'GENERAL' ? null : (appliedFilters.courtId || null);
        const query = SB.query({
          sportCode: appliedFilters.sportCode || null,
          dayType: appliedFilters.dayType || null,
          band: appliedFilters.band || null,
          scope: appliedFilters.scope || 'ALL',
          courtId: effectiveCourt,
          page,
          size: PAGE_SIZE
        });
        const [facRes, rulesRes] = await Promise.all([
          SB.request(`/owner/facilities/${enc(targetFacId)}`, { signal }),
          SB.request(`/owner/facilities/${enc(targetFacId)}/price-rules${query}`, { signal }),
          ensureAuxForFacility(targetFacId, signal)
        ]);
        if (mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacId !== selectedFacilityId) return;

        if (facRes.data) selectedFacilityDetail = facRes.data;
        const data = rulesRes.data || {};
        const nextItems = Array.isArray(data.items) ? data.items : [];
        const nextTotalElements = Number(data.totalElements ?? nextItems.length);
        const nextTotalPages = Number(data.totalPages ?? (nextTotalElements > 0 ? 1 : 0));

        if (savedOutcome && nextItems.length === 0 && page > 0 && nextTotalElements > 0) {
          page = Math.max(0, Math.min(page - 1, Math.max(0, nextTotalPages - 1)));
          await loadPriceRules({ savedOutcome });
          return;
        }

        items = nextItems;
        totalElements = nextTotalElements;
        totalPages = nextTotalPages;
        viewStatus = 'ready';
        if (savedOutcome) showNotice(savedOutcome.message, savedOutcome.tone);
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacId !== selectedFacilityId) return;
        if (error.status === 401) return;

        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý bảng giá tại cơ sở này.';
          selectedFacilityDetail = null;
          facilityCourts = [];
          courtsFacilityId = '';
          items = [];
          totalElements = 0;
          totalPages = 0;
          if (!savedOutcome) showNotice('');
          render();
          return;
        }

        viewStatus = 'error';
        items = [];
        totalElements = 0;
        totalPages = 0;
        loadErrorMsg = error.message || 'Không tải được bảng giá.';
        if (savedOutcome) {
          const base = String(savedOutcome.message || '').replace(/\.+$/, '');
          showNotice(`${base}. Tuy nhiên chưa tải lại được bảng giá mới nhất — vui lòng bấm Thử lại.`, 'warning');
        }
        render();
      }
    }

    async function selectFacility(nextFacId) {
      detailController?.abort();
      detailRequestNumber++;
      listController?.abort();
      listRequestNumber++;
      if (!modal.classList.contains('hidden')) forceCloseModal();

      selectedFacilityId = nextFacId;
      state.facility = nextFacId;
      selectedFacilityDetail = null;
      facilityCourts = [];
      courtsFacilityId = '';
      courtsLoaded = false;
      courtsError = '';
      items = [];
      page = 0;
      totalElements = 0;
      totalPages = 0;
      appliedFilters = { sportCode: '', dayType: '', band: '', scope: 'ALL', courtId: '' };
      spFilterObj.sel.value = '';
      dtFilterObj.sel.value = '';
      bdFilterObj.sel.value = '';
      scFilterObj.sel.value = 'ALL';
      ctFilterObj.sel.value = '';
      showNotice('');

      if (!selectedFacilityId) {
        viewStatus = 'no-facility';
        render();
        return;
      }
      await loadPriceRules();
    }

    async function initializeWorkspace() {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Bảng giá chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      facilityController?.abort();
      facilityController = new AbortController();
      const signal = combinedSignal(facilityController);
      const facReqId = ++facilityRequestNumber;

      viewStatus = selectedFacilityId ? 'loading' : 'no-facility';
      render();

      const tasks = [
        loadSportsCategory(signal),
        loadAllManagedFacilities(signal).catch(error => {
          if (error.name === 'AbortError') throw error;
          if (error.status === 401 || error.status === 403) throw error;
          facilitiesError = error.message || 'Không tải được danh sách cơ sở.';
        })
      ];

      if (selectedFacilityId) {
        await Promise.all([
          ...tasks,
          loadPriceRules()
        ]).catch(error => {
          if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
          if (error.status === 401) return;
          if (error.status === 403) {
            viewStatus = 'forbidden';
            forbiddenMsg = error.message || 'Bạn không có quyền quản lý bảng giá.';
            render();
          }
        });
      } else {
        try {
          await Promise.all(tasks);
          if (mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
          render();
        } catch (error) {
          if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
          if (error.status === 401) return;
          if (error.status === 403) {
            viewStatus = 'forbidden';
            forbiddenMsg = error.message || 'Bạn không có quyền quản lý bảng giá.';
            render();
          }
        }
      }
    }

    function buildValidatedPayload() {
      const isEdit = Boolean(editingRule);
      const fac = currentFacilitySummary();

      if (fac && fac.status && fac.status !== 'ACTIVE') {
        showFormError('Cơ sở đang ngừng hoạt động.', 'Cần kích hoạt lại cơ sở trước khi tạo hoặc sửa mức giá.');
        return null;
      }

      const sportCode = isEdit ? editingRule.sportCode : fSport.value.trim().toUpperCase();
      if (!sportCode) {
        showFormError('Chưa chọn môn thể thao.', 'Vui lòng chọn môn thể thao thuộc cơ sở.', { focusTarget: fSport });
        return null;
      }
      if (!isEdit) {
        if (!sportsLoaded || sportsError) {
          showFormError('Chưa tải được danh mục môn thể thao.', 'Vui lòng bấm “Tải lại môn / sân” trước khi tạo mức giá.');
          return null;
        }
        if (!activeSports.some(s => s.code === sportCode)) {
          showFormError('Môn thể thao không còn áp dụng.', `Môn ${sportCode} đã ngừng áp dụng trong danh mục hệ thống.`, { focusTarget: fSport });
          return null;
        }
        if (Array.isArray(fac?.sports) && !fac.sports.includes(sportCode)) {
          showFormError('Môn thể thao không thuộc cơ sở.', 'Chỉ chọn được môn nằm trong danh sách môn của cơ sở.', { focusTarget: fSport });
          return null;
        }
      }

      const isCourtScope = isEdit ? Boolean(editingRule.courtId) : scopeCourtObj.r.checked;
      let courtId = null;
      if (isCourtScope) {
        if (isEdit) {
          courtId = editingRule.courtId;
        } else {
          if (courtsError && courtsFacilityId === selectedFacilityId) {
            showFormError('Chưa tải được danh sách sân của cơ sở.', 'Vui lòng bấm “Tải lại môn / sân” trước khi chọn giá riêng cho sân.');
            return null;
          }
          courtId = fCourt.value.trim() || null;
          if (!courtId) {
            showFormError('Chưa chọn sân áp dụng giá riêng.', 'Mức giá riêng cần gắn với một sân đang hoạt động, cùng cơ sở và cùng môn.', { focusTarget: fCourt });
            return null;
          }
          const matchedCourt = courtMap().get(courtId);
          if (!matchedCourt || matchedCourt.status !== 'ACTIVE' || matchedCourt.sportCode !== sportCode) {
            showFormError('Sân được chọn không hợp lệ.', 'Chỉ chọn được sân đang hoạt động, cùng cơ sở và cùng môn thể thao.', { focusTarget: fCourt });
            return null;
          }
        }
      }

      const dayType = fDayType.value;
      if (!['WEEKDAY', 'WEEKEND', 'HOLIDAY'].includes(dayType)) {
        showFormError('Loại ngày chưa hợp lệ.', 'Vui lòng chọn Ngày thường, Cuối tuần hoặc Ngày lễ.', { focusTarget: fDayType });
        return null;
      }

      const band = fBand.value;
      if (!['OFFPEAK', 'PEAK'].includes(band)) {
        showFormError('Khung giá chưa hợp lệ.', 'Vui lòng chọn Giờ thường hoặc Giờ cao điểm.', { focusTarget: fBand });
        return null;
      }

      const hourRe = /^(?:[01][0-9]|2[0-3]):00$/;
      const fromTime = fromObj.sel.value;
      const toTime = toObj.sel.value;
      if (!hourRe.test(fromTime) || !hourRe.test(toTime)) {
        showFormError('Giờ chơi chưa hợp lệ.', 'Giờ phải ở dạng giờ tròn HH:00 từ 00:00 đến 23:00 (chưa hỗ trợ 24:00 hoặc khung 30 phút).', { focusTarget: fromObj.sel });
        return null;
      }
      if (fromTime >= toTime) {
        showFormError('Khoảng giờ chơi chưa hợp lệ.', 'Từ giờ phải trước Đến giờ trong cùng ngày (chưa hỗ trợ qua đêm).', { focusTarget: toObj.sel });
        return null;
      }
      if (fac?.hours?.slotMinutes && fac.hours.slotMinutes !== 30 && fac.hours.slotMinutes !== 60) {
        showFormError('Khung giờ cơ sở chưa phù hợp.', 'Cơ sở cần cấu hình khung 30 phút hoặc 60 phút để thiết lập bảng giá.');
        return null;
      }
      if (fac?.hours?.open && fac?.hours?.close && (fromTime < fac.hours.open || toTime > fac.hours.close)) {
        showFormError('Giờ áp dụng nằm ngoài giờ hoạt động cơ sở.', `Giờ giá phải nằm trong khoảng ${fac.hours.open} – ${fac.hours.close} của cơ sở.`, { focusTarget: fromObj.sel });
        return null;
      }

      const priceRaw = fPrice.value.trim();
      if (!/^[0-9]+$/.test(priceRaw)) {
        showFormError('Đơn giá chưa hợp lệ.', 'Vui lòng nhập số tiền là số nguyên từ 1 đến 1.000.000.000 VND cho một khung 60 phút.', { focusTarget: fPrice });
        return null;
      }
      const priceVnd = Number(priceRaw);
      if (!Number.isSafeInteger(priceVnd) || priceVnd < 1 || priceVnd > 1000000000) {
        showFormError('Đơn giá vượt giới hạn cho phép.', 'Số tiền cho khung 60 phút phải từ 1 đến 1.000.000.000 VND.', { focusTarget: fPrice });
        return null;
      }

      let validFrom;
      if (isEdit && initialValidFromIso && fValidFrom.value === initialValidFromFieldVal) {
        validFrom = initialValidFromIso;
      } else {
        const parsedVf = parseVnInputToIso(fValidFrom.value);
        if (parsedVf === null || parsedVf === undefined) {
          showFormError('Thời điểm bắt đầu hiệu lực chưa hợp lệ.', 'Vui lòng chọn ngày giờ bắt đầu hiệu lực hợp lệ theo giờ Việt Nam.', { focusTarget: fValidFrom });
          return null;
        }
        validFrom = parsedVf;
      }

      let validTo;
      if (isEdit && fValidTo.value === initialValidToFieldVal) {
        validTo = initialValidToIso;
      } else {
        const parsedVt = parseVnInputToIso(fValidTo.value);
        if (parsedVt === undefined) {
          showFormError('Thời điểm kết thúc hiệu lực chưa hợp lệ.', 'Vui lòng chọn ngày giờ hợp lệ theo giờ Việt Nam hoặc để trống.', { focusTarget: fValidTo });
          return null;
        }
        validTo = parsedVt;
      }

      if (validTo !== null && Date.parse(validTo) <= Date.parse(validFrom)) {
        showFormError('Thời gian hiệu lực chưa hợp lệ.', 'Thời điểm kết thúc hiệu lực phải sau thời điểm bắt đầu.', { focusTarget: fValidTo });
        return null;
      }

      return {
        sportCode,
        courtId,
        dayType,
        band,
        fromTime,
        toTime,
        priceVnd,
        validFrom,
        validTo
      };
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (savingForm || loadingDetail || !selectedFacilityId) return;

      formErrorWrap.classList.add('hidden');
      conflictReloadBtn.classList.add('hidden');

      const payload = buildValidatedPayload();
      if (!payload) return;

      const isEdit = Boolean(editingRule);
      const path = isEdit
        ? `/owner/facilities/${enc(selectedFacilityId)}/price-rules/${enc(editingRule.id)}`
        : `/owner/facilities/${enc(selectedFacilityId)}/price-rules`;

      savingForm = true;
      modalSaveBtn.disabled = true;
      modalCancelBtn.disabled = true;
      modalSaveLabel.textContent = 'Đang lưu…';

      try {
        const result = await SB.request(path, {
          method: isEdit ? 'PUT' : 'POST',
          body: payload
        });
        if (mountGeneration !== state.generation) return;

        const msg = result.message || 'Đã lưu quy tắc giá.';
        const tone = isPartialWriteWarning(msg) ? 'warning' : 'success';
        savingForm = false;
        forceCloseModal();
        await loadPriceRules({ savedOutcome: { message: msg, tone } });
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        if (error.status === 401) return;

        if (error.status === 403) {
          savingForm = false;
          forceCloseModal();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý bảng giá tại cơ sở này.';
          selectedFacilityDetail = null;
          facilityCourts = [];
          courtsFacilityId = '';
          items = [];
          totalElements = 0;
          totalPages = 0;
          render();
          return;
        }

        if (error.code === 'FACILITY_INACTIVE') {
          if (selectedFacilityDetail && selectedFacilityDetail.id === selectedFacilityId) {
            selectedFacilityDetail = { ...selectedFacilityDetail, status: 'INACTIVE' };
          }
          facilities = facilities.map(f => f.id === selectedFacilityId ? { ...f, status: 'INACTIVE' } : f);
          forceModalReadonly = true;
          modalReadonlyReason = error.message || 'Cơ sở đang ngừng hoạt động nên không thể tiếp tục lưu bảng giá.';
          originalModalSnapshot = null;
          applyModalLockState();
          renderFacilityAndFilterControls();
          render();
          showFormError(error.message || 'Cơ sở đang ngừng hoạt động.', 'Cần kích hoạt lại cơ sở trước khi thêm hoặc sửa bảng giá.');
          return;
        }

        if (error.code === 'PRICE_RULE_OVERLAP') {
          showFormError(
            error.message || 'Mức giá bị chồng lấp khoảng giờ và thời gian hiệu lực.',
            'Hãy kiểm tra lại khoảng Từ giờ – Đến giờ (tính theo nửa mở) và thời gian hiệu lực với các mức giá đang có cùng môn, loại ngày và phạm vi. Lưu ý nhãn Giờ cao điểm / Giờ thường không tách kiểm tra trùng; bạn có thể tải lại để đối chiếu.',
            { showConflictReload: true }
          );
          return;
        }

        if (error.code === 'PRICE_RULE_CHANGED' || error.code === 'FACILITY_CHANGED') {
          showFormError(
            error.message || 'Dữ liệu giá hoặc cơ sở vừa được thay đổi; vui lòng tải lại để đối chiếu.',
            'Các giá trị bạn vừa nhập vẫn được giữ lại. Hãy tải lại thông tin mới nhất trước khi tiếp tục.',
            { showConflictReload: true }
          );
          return;
        }

        if (error.status === 404) {
          showFormError(error.message || 'Mức giá, sân hoặc cơ sở không còn tồn tại hoặc bạn không còn quyền truy cập.');
          return;
        }

        showFormError(error.message || 'Không lưu được mức giá. Vui lòng thử lại.');
      } finally {
        savingForm = false;
        modalSaveBtn.disabled = false;
        modalCancelBtn.disabled = false;
        modalSaveLabel.textContent = 'Lưu mức giá';
      }
    });

    // Clear incompatible court selection whenever sport changes during creation
    fSport.addEventListener('change', () => {
      if (!editingRule) {
        populateModalCourtPicker(fSport.value, '', false);
      }
    });
    [scopeGeneralObj.r, scopeCourtObj.r].forEach(radio => {
      radio.addEventListener('change', () => {
        if (editingRule) return;
        const isCourt = scopeCourtObj.r.checked;
        courtPickerWrap.classList.toggle('hidden', !isCourt);
        if (isCourt) {
          populateModalCourtPicker(fSport.value, '', false);
        } else {
          fCourt.value = '';
        }
      });
    });

    fPrice.addEventListener('input', syncPricePreview);
    clearVtBtn.addEventListener('click', () => { fValidTo.value = ''; });

    async function retryAuxDataOnly() {
      await ensureAuxForFacility(selectedFacilityId, mountSignal, { force: true });
      if (mountGeneration !== state.generation) return;
      renderFacilityAndFilterControls();
      render();
      if (!modal.classList.contains('hidden')) {
        if (!editingRule && (!fSport.value || fSport.options.length <= 1)) {
          const snap = originalModalSnapshot;
          populateModalForm(null);
          originalModalSnapshot = snap;
        } else {
          if (!editingRule) populateModalCourtPicker(fSport.value, fCourt.value, false);
          modalAuxRetryBox.classList.toggle('hidden', !(sportsError || (courtsError && courtsFacilityId === selectedFacilityId)));
        }
      }
    }

    facSelect.addEventListener('change', () => {
      selectFacility(facSelect.value);
    });

    function applyFilterAndLoad() {
      const nextScope = scFilterObj.sel.value || 'ALL';
      const nextCourtId = nextScope === 'GENERAL' ? '' : ctFilterObj.sel.value;
      if (nextScope === 'GENERAL') ctFilterObj.sel.value = '';
      appliedFilters = {
        sportCode: spFilterObj.sel.value,
        dayType: dtFilterObj.sel.value,
        band: bdFilterObj.sel.value,
        scope: nextScope,
        courtId: nextCourtId
      };
      page = 0;
      showNotice('');
      loadPriceRules();
    }

    filterForm.addEventListener('submit', event => {
      event.preventDefault();
      applyFilterAndLoad();
    });
    [spFilterObj.sel, dtFilterObj.sel, bdFilterObj.sel, scFilterObj.sel, ctFilterObj.sel].forEach(sel => {
      sel.addEventListener('change', applyFilterAndLoad);
    });

    clearFiltersBtn.addEventListener('click', () => {
      spFilterObj.sel.value = '';
      dtFilterObj.sel.value = '';
      bdFilterObj.sel.value = '';
      scFilterObj.sel.value = 'ALL';
      ctFilterObj.sel.value = '';
      applyFilterAndLoad();
    });

    prevBtn.addEventListener('click', () => {
      if (page > 0) { page--; showNotice(''); loadPriceRules(); }
    });
    nextBtn.addEventListener('click', () => {
      if (page + 1 < totalPages) { page++; showNotice(''); loadPriceRules(); }
    });

    reloadBtn.addEventListener('click', () => {
      showNotice('');
      initializeWorkspace();
    });
    retryBtn.addEventListener('click', () => {
      showNotice('');
      loadPriceRules();
    });
    facRetryBtn.addEventListener('click', () => {
      showNotice('');
      initializeWorkspace();
    });
    auxRetryBtn.addEventListener('click', retryAuxDataOnly);
    modalAuxRetryBtn.addEventListener('click', retryAuxDataOnly);

    createBtn.addEventListener('click', openCreateModal);
    emptyAddBtn.addEventListener('click', openCreateModal);

    conflictReloadBtn.addEventListener('click', async () => {
      if (editingRule) {
        const target = editingRule;
        originalModalSnapshot = null;
        await openEditModal(target);
      } else if (selectedFacilityId) {
        originalModalSnapshot = null;
        await openCreateModal();
        await loadPriceRules();
      }
    });

    modalCloseBtn.addEventListener('click', requestCloseModal);
    modalCancelBtn.addEventListener('click', requestCloseModal);
    modal.addEventListener('click', event => { if (event.target === modal) requestCloseModal(); });

    discardCancelBtn.addEventListener('click', () => {
      discardModal.classList.add('hidden');
      modalCancelBtn.focus();
    });
    discardConfirmBtn.addEventListener('click', forceCloseModal);
    discardModal.addEventListener('click', event => {
      if (event.target === discardModal) discardModal.classList.add('hidden');
    });

    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!discardModal.classList.contains('hidden')) {
        discardModal.classList.add('hidden');
      } else if (!modal.classList.contains('hidden')) {
        requestCloseModal();
      }
    }, mountSignal ? { signal: mountSignal } : undefined);

    await initializeWorkspace();
  }

  window.SBPrices = { mount };
})();
