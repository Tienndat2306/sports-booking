/* UC06 — Quản lý sân con (OWNER / ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const PAGE_SIZE = 20;
  const FAC_PAGE_SIZE = 100;
  const MAX_FAC_PAGES = 50;
  const KNOWN_BOOL_ATTRS = ['indoor', 'covered', 'lighting'];
  const RESERVED_ATTR_LABELS = {
    surface: true,
    floor: true,
    indoor: true,
    covered: true,
    lighting: true
  };
  const hasOwn = (obj, key) => Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);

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

  function getSurfaceInfo(attrs) {
    if (!attrs || typeof attrs !== 'object') return { key: 'surface', code: '', hasBoth: false };
    const hasSurface = typeof attrs.surface === 'string' && attrs.surface.trim() !== '';
    const hasFloor = typeof attrs.floor === 'string' && attrs.floor.trim() !== '';
    if (hasSurface && hasFloor) return { key: 'surface', code: attrs.surface.trim(), hasBoth: true };
    if (hasSurface) return { key: 'surface', code: attrs.surface.trim(), hasBoth: false };
    if (hasFloor) return { key: 'floor', code: attrs.floor.trim(), hasBoth: false };
    return { key: 'surface', code: '', hasBoth: false };
  }

  function isFootballSport(sportCode) {
    const s = String(sportCode || '').toUpperCase();
    return s === 'FOOTBALL5' || s === 'FOOTBALL7' || s === 'FOOTBALL';
  }

  function extraAttrLabels(attrs, sportCode) {
    if (!attrs || typeof attrs !== 'object') return [];
    const isFootball = isFootballSport(sportCode);
    const labels = [];
    if (attrs.indoor === true) labels.push('Trong nhà');
    if (!isFootball && attrs.covered === true) labels.push('Có mái che');
    if (isFootball || attrs.lighting === true) labels.push('Đèn chiếu sáng (mở từ 18:00)');
    if (attrs.size !== undefined && attrs.size !== null && String(attrs.size).trim()) {
      labels.push(`Cỡ ${String(attrs.size).trim()}`);
    }
    if (attrs.airConditioned === true) labels.push('Điều hòa');
    return labels;
  }

  function preservedOtherAttrs(attrs) {
    if (!attrs || typeof attrs !== 'object') return [];
    const out = [];
    Object.entries(attrs).forEach(([key, val]) => {
      if (key === 'surface' || key === 'floor') return;
      if (KNOWN_BOOL_ATTRS.includes(key) && typeof val === 'boolean') return;
      if (key === 'size') { out.push(`Kích thước: ${val}`); return; }
      if (key === 'airConditioned' && typeof val === 'boolean') {
        out.push(val ? 'Có điều hòa' : 'Không điều hòa');
        return;
      }
      out.push(`${key}: ${typeof val === 'boolean' ? (val ? 'Có' : 'Không') : String(val)}`);
    });
    return out;
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const mountSignal = state.controller?.signal;

    let facilities = [];
    let facilitiesError = '';
    let selectedFacilityId = state.facility || '';
    let selectedFacilityDetail = null;

    let categoriesLoaded = false;
    let categoriesError = '';
    let activeSports = [];
    let activeSurfaces = [];
    let activeAmenities = [];

    let page = 0;
    let totalElements = 0;
    let totalPages = 0;
    let items = [];
    let appliedFilters = { keyword: '', sportCode: '', status: '' };
    let viewStatus = selectedFacilityId ? 'loading' : 'no-facility'; // no-facility | loading | ready | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';

    let facilityRequestNumber = 0;
    let facilityController = null;
    let listRequestNumber = 0;
    let listController = null;
    let detailRequestNumber = 0;
    let detailController = null;

    let editingCourt = null;
    let originalModalSnapshot = null;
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
    titleTop.append(el('h2', 'Quản lý sân', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight'), scopeBadge);
    const descEl = el('p', 'Chọn cơ sở để xem danh sách sân con, cập nhật mặt sân, tiện ích và trạng thái phục vụ.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-55 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));

    const createBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition cursor-pointer');
    createBtn.type = 'button';
    createBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm sân'));
    headerActions.append(reloadBtn, createBtn);
    headerRow.append(titleBox, headerActions);

    // Facility Scope Selector Panel
    const scopePanel = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-3');
    const scopeGrid = el('div', undefined, 'grid grid-cols-1 lg:grid-cols-12 gap-3 items-end');
    const facCol = el('div', undefined, 'lg:col-span-6');
    const facLabel = el('label', 'Cơ sở quản lý', 'block text-xs font-semibold text-slate-700 mb-1.5');
    facLabel.htmlFor = 'uc06-facility-select';
    const facSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    facSelect.id = 'uc06-facility-select';
    facSelect.name = 'facilityId';
    facCol.append(facLabel, facSelect);

    const facMeta = el('div', undefined, 'lg:col-span-6 flex flex-wrap items-center gap-2 text-xs text-slate-600 pb-0.5');
    scopeGrid.append(facCol, facMeta);

    const facErrorBanner = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-2');
    facErrorBanner.setAttribute('role', 'alert');
    const facErrorText = el('span', '');
    const facRetryBtn = el('button', 'Tải lại cơ sở', 'inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    facRetryBtn.type = 'button';
    facErrorBanner.append(facErrorText, facRetryBtn);

    const inactiveFacBanner = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5');
    inactiveFacBanner.setAttribute('role', 'status');
    const inactiveFacText = el('div', undefined, 'space-y-0.5');
    inactiveFacText.append(
      el('span', 'Cơ sở đang ngừng hoạt động. ', 'font-semibold'),
      el('span', 'Bạn vẫn xem được danh sách và chi tiết từng sân, nhưng không thể thêm sân mới hoặc sửa sân cho tới khi cơ sở được kích hoạt lại.')
    );
    inactiveFacBanner.append(iconEl('pause-circle', 'h-4 w-4 text-amber-700 mt-0.5'), inactiveFacText);

    const categoryErrorBanner = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2');
    categoryErrorBanner.setAttribute('role', 'alert');
    const categoryErrorText = el('span', '');
    const categoryRetryBtn = el('button', 'Tải lại danh mục', 'inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer');
    categoryRetryBtn.type = 'button';
    categoryErrorBanner.append(categoryErrorText, categoryRetryBtn);

    scopePanel.append(scopeGrid, facErrorBanner, inactiveFacBanner, categoryErrorBanner);

    // Need-facility guidance panel (before any facility is selected)
    const needFacState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-3');
    const needFacIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center');
    needFacIcon.append(iconEl('building-2', 'h-6 w-6'));
    const needFacTitle = el('h3', 'Chọn cơ sở trước khi quản lý sân', 'text-base font-bold text-slate-900');
    const needFacDesc = el('p', 'Mỗi sân con thuộc về một cơ sở cụ thể. Vui lòng chọn cơ sở ở khung phía trên để xem danh sách sân con, lọc theo môn hoặc cập nhật thông tin.', 'text-xs sm:text-sm text-slate-600 max-w-lg mx-auto');
    const quickPickBox = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    needFacState.append(needFacIcon, needFacTitle, needFacDesc, quickPickBox);

    // Filter form (keyword, sportCode, status)
    const filterForm = el('form', undefined, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end');

    const kwCol = el('div', undefined, 'sm:col-span-2 lg:col-span-5');
    const kwLabel = el('label', 'Tìm theo tên sân', 'block text-xs font-semibold text-slate-700 mb-1.5');
    kwLabel.htmlFor = 'uc06-search';
    const kwWrap = el('div', undefined, 'relative');
    const kwIco = iconEl('search', 'h-4 w-4 text-slate-400');
    kwIco.className = 'absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none inline-flex';
    const kwInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pr-3.5 pl-10 text-sm outline-none focus:border-emerald-600');
    kwInput.id = 'uc06-search';
    kwInput.name = 'keyword';
    kwInput.type = 'search';
    kwInput.maxLength = 100;
    kwInput.placeholder = 'Nhập tên sân cần tìm…';
    kwWrap.append(kwIco, kwInput);
    kwCol.append(kwLabel, kwWrap);

    const sportFilterCol = el('div', undefined, 'lg:col-span-3');
    const sportFilterLbl = el('label', 'Môn thể thao', 'block text-xs font-semibold text-slate-700 mb-1.5');
    sportFilterLbl.htmlFor = 'uc06-sport-filter';
    const sportFilter = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    sportFilter.id = 'uc06-sport-filter';
    sportFilter.name = 'sportCode';
    sportFilterCol.append(sportFilterLbl, sportFilter);

    const statusFilterCol = el('div', undefined, 'lg:col-span-2');
    const statusFilterLbl = el('label', 'Trạng thái', 'block text-xs font-semibold text-slate-700 mb-1.5');
    statusFilterLbl.htmlFor = 'uc06-status-filter';
    const statusFilter = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    statusFilter.id = 'uc06-status-filter';
    statusFilter.name = 'status';
    [['', 'Tất cả trạng thái'], ['ACTIVE', 'Đang hoạt động'], ['INACTIVE', 'Ngừng áp dụng'], ['MAINTENANCE', 'Đang bảo trì']].forEach(([val, txt]) => {
      const opt = el('option', txt);
      opt.value = val;
      statusFilter.append(opt);
    });
    statusFilterCol.append(statusFilterLbl, statusFilter);

    const searchBtnCol = el('div', undefined, 'lg:col-span-2');
    const searchBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    searchBtn.type = 'submit';
    searchBtn.append(iconEl('search', 'h-4 w-4'), el('span', 'Tra cứu'));
    searchBtnCol.append(searchBtn);
    filterForm.append(kwCol, sportFilterCol, statusFilterCol, searchBtnCol);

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
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách sân con…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-4 space-y-3 bg-white');
    ['w-full', 'w-11/12', 'w-10/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Forbidden state (403)
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.setAttribute('role', 'alert');
    const forbidIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIconWrap.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền quản lý sân', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    forbiddenState.append(forbidIconWrap, forbidTitle, forbidDesc);

    // Error state
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được danh sách sân', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const retryBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 transition cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIconWrap, errTitle, errDesc, retryBtn);

    // Empty state
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    const emptyIconWrap = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIconWrap.append(iconEl('layout-grid', 'h-6 w-6'));
    const emptyTitle = el('h3', 'Chưa có sân nào', 'text-base font-bold text-slate-900');
    const emptyDesc = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyBtns = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    const clearFiltersBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    clearFiltersBtn.type = 'button';
    clearFiltersBtn.append(iconEl('filter-x', 'h-4 w-4'), el('span', 'Xóa bộ lọc'));
    const emptyAddBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    emptyAddBtn.type = 'button';
    emptyAddBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm sân'));
    emptyBtns.append(clearFiltersBtn, emptyAddBtn);
    emptyState.append(emptyIconWrap, emptyTitle, emptyDesc, emptyBtns);

    // Data Region (Desktop table + Mobile cards + Pager)
    const dataRegion = el('div', undefined, 'hidden space-y-4 min-w-0');
    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[920px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Mã sân', 'py-3.5 px-4'],
      ['Tên sân', 'py-3.5 px-4'],
      ['Môn thể thao', 'py-3.5 px-4'],
      ['Số người tối đa', 'py-3.5 px-4'],
      ['Mặt sân & đặc điểm', 'py-3.5 px-4'],
      ['Tiện ích', 'py-3.5 px-4'],
      ['Trạng thái', 'py-3.5 px-4'],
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
    modal.setAttribute('aria-labelledby', 'uc06-modal-title');

    const modalCard = el('div', undefined, 'w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl');
    const modalHead = el('div', undefined, 'px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3');
    const modalTitleWrap = el('div');
    const modalTitle = el('h3', 'Thêm sân mới', 'text-lg font-bold text-slate-900');
    modalTitle.id = 'uc06-modal-title';
    const modalSubtitle = el('p', '', 'text-xs text-slate-500 mt-0.5');
    modalTitleWrap.append(modalTitle, modalSubtitle);
    const modalCloseBtn = el('button', undefined, 'h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 grid place-items-center cursor-pointer');
    modalCloseBtn.type = 'button';
    modalCloseBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    modalCloseBtn.append(iconEl('x', 'h-4 w-4'));
    modalHead.append(modalTitleWrap, modalCloseBtn);

    const modalLoadingBox = el('div', undefined, 'hidden p-6 space-y-3');
    modalLoadingBox.append(
      el('div', 'Đang tải thông tin sân mới nhất…', 'text-sm font-medium text-slate-600'),
      el('div', undefined, 'h-10 rounded-xl bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-24 rounded-xl bg-slate-100 animate-pulse')
    );

    const form = el('form', undefined, 'p-5 space-y-5 overflow-y-auto');
    form.noValidate = true;

    const readonlyBanner = el('div', undefined, 'hidden rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5');
    readonlyBanner.setAttribute('role', 'alert');
    const readonlyBannerText = el('div', undefined, 'space-y-0.5');
    readonlyBanner.append(iconEl('wrench', 'h-4 w-4 text-amber-700 mt-0.5'), readonlyBannerText);

    const modalCatRetryBox = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2');
    modalCatRetryBox.setAttribute('role', 'alert');
    const modalCatRetryText = el('span', '');
    const modalCatRetryBtn = el('button', 'Tải lại danh mục', 'inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer');
    modalCatRetryBtn.type = 'button';
    modalCatRetryBox.append(modalCatRetryText, modalCatRetryBtn);

    // Facility readonly display inside form
    const mFacBox = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5');
    const mFacHead = el('div', undefined, 'flex items-center justify-between gap-2');
    const mFacLbl = el('label', 'Cơ sở đang chọn', 'text-xs font-semibold text-slate-700');
    mFacLbl.htmlFor = 'uc06-f-facility';
    mFacHead.append(mFacLbl, el('span', 'Chỉ đọc', 'text-[11px] font-medium text-slate-500'));
    const fFacilityName = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-slate-100 text-slate-600 py-2.5 px-3 text-sm outline-none cursor-not-allowed');
    fFacilityName.id = 'uc06-f-facility';
    fFacilityName.name = 'facilityDisplay';
    fFacilityName.type = 'text';
    fFacilityName.readOnly = true;
    mFacBox.append(mFacHead, fFacilityName);

    // Name & Status
    const nameRow = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-3.5');
    const nameCol = el('div', undefined, 'sm:col-span-2');
    const fNameLbl = el('label', 'Tên sân ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fNameLbl.htmlFor = 'uc06-f-name';
    fNameLbl.append(el('span', '*', 'text-rose-600'));
    const fName = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fName.id = 'uc06-f-name';
    fName.name = 'name';
    fName.type = 'text';
    fName.maxLength = 150;
    fName.placeholder = 'VD: Sân cầu lông 1';
    fName.required = true;
    nameCol.append(fNameLbl, fName);

    const statusCol = el('div');
    const fStatusLbl = el('label', 'Trạng thái hoạt động ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fStatusLbl.htmlFor = 'uc06-f-status';
    fStatusLbl.append(el('span', '*', 'text-rose-600'));
    const fStatus = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fStatus.id = 'uc06-f-status';
    fStatus.name = 'status';
    statusCol.append(fStatusLbl, fStatus);
    nameRow.append(nameCol, statusCol);
    const statusHint = el('p', 'Chọn Ngừng áp dụng để tạm ẩn sân khi đặt mới mà không xóa lịch sử. Trạng thái bảo trì được xử lý tại mục Bảo trì sân.', 'text-[11px] text-slate-500 -mt-3');

    // Sport & MaxPlayers
    const sportCapRow = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');
    const spCol = el('div');
    const fSportLbl = el('label', 'Môn thể thao ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fSportLbl.htmlFor = 'uc06-f-sport';
    fSportLbl.append(el('span', '*', 'text-rose-600'));
    const fSport = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fSport.id = 'uc06-f-sport';
    fSport.name = 'sportCode';
    const fSportHint = el('p', '', 'text-[11px] text-slate-500 mt-1');
    spCol.append(fSportLbl, fSport, fSportHint);

    const capCol = el('div');
    const fMaxPlayersLbl = el('label', 'Số người tối đa ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fMaxPlayersLbl.htmlFor = 'uc06-f-max';
    fMaxPlayersLbl.append(el('span', '*', 'text-rose-600'));
    const fMaxPlayers = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fMaxPlayers.id = 'uc06-f-max';
    fMaxPlayers.name = 'maxPlayers';
    fMaxPlayers.type = 'number';
    fMaxPlayers.min = '1';
    fMaxPlayers.max = '100';
    fMaxPlayers.step = '1';
    fMaxPlayers.placeholder = 'VD: 4 hoặc 10';
    fMaxPlayers.required = true;
    capCol.append(fMaxPlayersLbl, fMaxPlayers, el('p', 'Số nguyên từ 1 đến 100 người cho mỗi sân.', 'text-[11px] text-slate-500 mt-1'));
    sportCapRow.append(spCol, capCol);

    // Surface & Attributes
    const attrWrap = el('div', undefined, 'space-y-3');
    const attrHead = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2');
    attrHead.append(el('span', 'Mặt sân & đặc điểm', 'text-xs font-bold uppercase tracking-wider text-slate-500'));
    const attrKeyHint = el('span', '', 'text-[11px] text-slate-500');
    attrHead.append(attrKeyHint);

    const surfCol = el('div');
    const fSurfLbl = el('label', 'Mặt sân / sàn sân ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fSurfLbl.htmlFor = 'uc06-f-surface';
    fSurfLbl.append(el('span', '*', 'text-rose-600'));
    const fSurface = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fSurface.id = 'uc06-f-surface';
    fSurface.name = 'surfaceCode';
    const fSurfaceWarn = el('p', '', 'hidden text-[11px] text-amber-800 mt-1');
    surfCol.append(fSurfLbl, fSurface, fSurfaceWarn);

    const boolGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1');
    const makeBoolCb = (id, name, labelTxt) => {
      const lbl = el('label', undefined, 'flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 cursor-pointer hover:border-emerald-600 transition');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.id = id;
      cb.name = name;
      cb.className = 'h-4 w-4 rounded accent-emerald-600 shrink-0 cursor-pointer';
      lbl.append(cb, el('span', labelTxt, 'text-sm font-medium text-slate-800'));
      return { lbl, cb };
    };
    const indoorObj = makeBoolCb('uc06-f-indoor', 'attrIndoor', 'Trong nhà');
    const coveredObj = makeBoolCb('uc06-f-covered', 'attrCovered', 'Có mái che');
    const lightingObj = makeBoolCb('uc06-f-lighting', 'attrLighting', 'Có đèn (mở từ 18:00)');
    boolGrid.append(indoorObj.lbl, coveredObj.lbl, lightingObj.lbl);

    const preservedAttrsBox = el('div', undefined, 'hidden rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600');
    attrWrap.append(attrHead, surfCol, boolGrid, preservedAttrsBox);

    // Amenities multi-select
    const amenWrap = el('div', undefined, 'space-y-2.5');
    const amenHead = el('div', undefined, 'flex items-center justify-between');
    amenHead.append(el('span', 'Tiện ích tại sân', 'text-xs font-bold uppercase tracking-wider text-slate-500'));
    const amenCountEl = el('span', 'Đã chọn 0 tiện ích', 'text-[11px] font-semibold text-emerald-700');
    amenHead.append(amenCountEl);
    const amenGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-2.5');
    amenWrap.append(amenHead, amenGrid);

    // Form Error + Conflict Reload Button
    const formErrorWrap = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs font-medium text-rose-700');
    formErrorWrap.setAttribute('role', 'alert');
    const formErrorText = el('div', '');
    const conflictReloadBtn = el('button', 'Tải lại thông tin mới nhất', 'hidden inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    conflictReloadBtn.type = 'button';
    formErrorWrap.append(formErrorText, conflictReloadBtn);

    const modalFooter = el('div', undefined, 'pt-3 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2');
    const modalCancelBtn = el('button', 'Đóng', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    modalCancelBtn.type = 'button';
    const modalSaveBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    modalSaveBtn.type = 'submit';
    const modalSaveLabel = el('span', 'Lưu sân');
    modalSaveBtn.append(iconEl('check', 'h-4 w-4'), modalSaveLabel);
    modalFooter.append(modalCancelBtn, modalSaveBtn);

    form.append(readonlyBanner, modalCatRetryBox, mFacBox, nameRow, statusHint, sportCapRow, attrWrap, amenWrap, formErrorWrap, modalFooter);
    modalCard.append(modalHead, modalLoadingBox, form);
    modal.append(modalCard);

    // Discard Confirmation Modal
    const discardModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    discardModal.setAttribute('role', 'dialog');
    discardModal.setAttribute('aria-modal', 'true');
    discardModal.setAttribute('aria-labelledby', 'uc06-discard-title');
    const discardCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const discardBody = el('div', undefined, 'flex items-start gap-3');
    const discardIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    discardIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const discardText = el('div', undefined, 'space-y-1');
    const discardTitle = el('h4', 'Bỏ thay đổi chưa lưu?', 'text-base font-bold text-slate-900');
    discardTitle.id = 'uc06-discard-title';
    discardText.append(discardTitle, el('p', 'Bạn đang có thông tin chưa lưu trong biểu mẫu sân. Nếu đóng lại, các chỉnh sửa vừa nhập sẽ bị hủy.', 'text-xs sm:text-sm text-slate-600'));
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

    function surfaceNameMap() {
      const m = new Map();
      activeSurfaces.forEach(s => { if (s?.code) m.set(s.code, s.name || s.code); });
      return m;
    }

    function amenityNameMap() {
      const m = new Map();
      activeAmenities.forEach(a => { if (a?.code) m.set(a.code, a.name || a.code); });
      return m;
    }

    function statusBadge(st) {
      if (st === 'ACTIVE') {
        const badge = el('span', undefined, 'inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 whitespace-nowrap shrink-0');
        badge.append(el('span', undefined, 'h-1.5 w-1.5 rounded-full bg-emerald-600'), document.createTextNode('Đang hoạt động'));
        return badge;
      }
      if (st === 'MAINTENANCE') {
        const badge = el('span', undefined, 'inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800 whitespace-nowrap shrink-0');
        badge.append(el('span', undefined, 'h-1.5 w-1.5 rounded-full bg-amber-600'), document.createTextNode('Đang bảo trì'));
        return badge;
      }
      if (st === 'INACTIVE') {
        const badge = el('span', undefined, 'inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0');
        badge.append(el('span', undefined, 'h-1.5 w-1.5 rounded-full bg-slate-400'), document.createTextNode('Ngừng áp dụng'));
        return badge;
      }
      return el('span', 'Chưa rõ', 'inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0');
    }

    function currentFacilitySummary() {
      if (selectedFacilityDetail && selectedFacilityDetail.id === selectedFacilityId) return selectedFacilityDetail;
      return facilities.find(f => f.id === selectedFacilityId) || null;
    }

    function syncRoleLabels() {
      const isAdmin = SB.me?.role === 'ADMIN';
      scopeBadge.textContent = isAdmin ? 'Phạm vi: Toàn hệ thống' : 'Phạm vi: Cơ sở của bạn';
      descEl.textContent = isAdmin
        ? 'Chọn cơ sở bất kỳ trong hệ thống để xem và quản lý danh sách sân con.'
        : 'Chọn cơ sở thuộc quyền sở hữu của bạn để xem và cập nhật danh sách sân con.';
    }

    function renderFacilityControls() {
      const prevSelect = selectedFacilityId;
      facSelect.replaceChildren();
      const optEmpty = el('option', facilities.length ? '-- Chọn cơ sở cần quản lý sân --' : '-- Chưa tải được danh sách cơ sở --');
      optEmpty.value = '';
      facSelect.append(optEmpty);

      facilities.forEach(fac => {
        const stLabel = fac.status === 'ACTIVE' ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ');
        const opt = el('option', `${fac.id} · ${fac.name || fac.id} (${stLabel})`);
        opt.value = fac.id;
        facSelect.append(opt);
      });

      if (selectedFacilityDetail && !facilities.some(f => f.id === selectedFacilityDetail.id)) {
        const fac = selectedFacilityDetail;
        const stLabel = fac.status === 'ACTIVE' ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ');
        const extra = el('option', `${fac.id} · ${fac.name || fac.id} (${stLabel})`);
        extra.value = fac.id;
        facSelect.append(extra);
      }

      facSelect.value = prevSelect || '';

      const fac = currentFacilitySummary();
      facMeta.replaceChildren();
      const sMap = sportNameMap();
      if (fac) {
        const isActiveFac = fac.status === 'ACTIVE';
        facMeta.append(el('span',
          isActiveFac ? 'Cơ sở đang hoạt động' : (fac.status === 'INACTIVE' ? 'Cơ sở ngừng hoạt động' : 'Chưa rõ trạng thái cơ sở'),
          `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
            isActiveFac ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'
          }`
        ));
        const facSports = Array.isArray(fac.sports) ? fac.sports : [];
        facSports.forEach(code => {
          facMeta.append(el('span', sMap.get(code) || code, 'inline-flex items-center rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium text-slate-600'));
        });
      } else {
        facMeta.append(el('span', 'Chưa chọn cơ sở nào.', 'text-xs text-slate-500 italic'));
      }

      if (facilitiesError) {
        facErrorText.textContent = facilitiesError;
        facErrorBanner.classList.remove('hidden');
      } else {
        facErrorBanner.classList.add('hidden');
      }

      const showInactiveBanner = Boolean(fac && fac.status === 'INACTIVE');
      inactiveFacBanner.classList.toggle('hidden', !showInactiveBanner);

      if (categoriesError) {
        categoryErrorText.textContent = categoriesError;
        categoryErrorBanner.classList.remove('hidden');
      } else {
        categoryErrorBanner.classList.add('hidden');
      }

      // Quick pick facility buttons when no facility selected yet
      quickPickBox.replaceChildren();
      facilities.forEach(f => {
        const btn = el('button', `${f.id} · ${f.name || f.id}`, 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
        btn.type = 'button';
        btn.addEventListener('click', () => selectFacility(f.id));
        quickPickBox.append(btn);
      });

      // Sport filter dropdown synced with facility sports + active categories
      const prevSportVal = sportFilter.value;
      sportFilter.replaceChildren();
      const optAll = el('option', 'Tất cả môn');
      optAll.value = '';
      sportFilter.append(optAll);
      const sportCodes = new Set([
        ...(Array.isArray(fac?.sports) ? fac.sports : []),
        ...activeSports.map(s => s.code)
      ]);
      sportCodes.forEach(code => {
        if (!code) return;
        const opt = el('option', sMap.get(code) || code);
        opt.value = code;
        sportFilter.append(opt);
      });
      sportFilter.value = [...sportFilter.options].some(o => o.value === prevSportVal) ? prevSportVal : '';
    }

    function render() {
      syncRoleLabels();
      renderFacilityControls();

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
        ? 'Vui lòng chọn cơ sở trước khi thêm sân'
        : isInactiveFac ? 'Cơ sở đang ngừng hoạt động, không thể thêm sân mới' : '';

      if (blocked) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không có quyền truy cập';
        forbidDesc.textContent = forbiddenMsg || 'Chức năng Quản lý sân chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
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
        summaryEl.textContent = 'Đang tải danh sách sân con…';
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không thể tải danh sách sân';
        errDesc.textContent = loadErrorMsg || 'Máy chủ tạm thời không phản hồi. Vui lòng thử lại.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const hasFilters = Boolean(appliedFilters.keyword || appliedFilters.sportCode || appliedFilters.status);
      if (!items.length) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = `0 sân tại ${selectedFacilityId}`;
        emptyTitle.textContent = hasFilters ? 'Không tìm thấy sân phù hợp' : 'Cơ sở chưa có sân nào';
        emptyDesc.textContent = hasFilters
          ? 'Không có sân nào khớp tên sân, môn thể thao hoặc trạng thái đã chọn.'
          : isInactiveFac
            ? 'Cơ sở đang ngừng hoạt động và chưa có sân nào được khai báo.'
            : 'Chưa có sân con nào trong cơ sở này. Bấm “Thêm sân” để tạo mới.';
        clearFiltersBtn.classList.toggle('hidden', !hasFilters);
        emptyAddBtn.classList.toggle('hidden', isInactiveFac);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const displayTotalPages = Math.max(1, totalPages);
      summaryEl.textContent = `${selectedFacilityId} · Trang ${page + 1} / ${displayTotalPages} · ${totalElements} sân`;
      pageInfoEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · Hiển thị ${items.length} / ${totalElements} sân`;
      prevBtn.disabled = page === 0;
      nextBtn.disabled = page + 1 >= displayTotalPages;

      dataRegion.classList.remove('hidden');
      tbody.replaceChildren();
      mobileList.replaceChildren();

      const sMap = sportNameMap();
      const surfMap = surfaceNameMap();
      const amenMap = amenityNameMap();

      items.forEach(c => {
        const readOnlyCourt = isInactiveFac || c.status === 'MAINTENANCE';
        const actionText = readOnlyCourt ? 'Xem chi tiết' : 'Xem / Sửa';
        const actionIcon = readOnlyCourt ? 'eye' : 'pencil';
        const surfInfo = getSurfaceInfo(c.attributes);
        const surfLabel = surfInfo.code ? (surfMap.get(surfInfo.code) || surfInfo.code) : '—';
        const attrTags = extraAttrLabels(c.attributes, c.sportCode);
        const cAmenities = Array.isArray(c.amenities) ? c.amenities : [];
        const maxPlayersTxt = Number.isInteger(c.maxPlayers) && c.maxPlayers > 0 ? `${c.maxPlayers} người` : '—';

        // Desktop Row
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');
        const idTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        idTd.append(el('span', c.id || '—', 'font-mono text-xs font-bold text-slate-900 bg-slate-100 border border-slate-200 rounded-lg px-2 py-0.5'));

        const nameTd = el('td', c.name || '—', 'py-3.5 px-4 align-middle font-semibold text-slate-900 break-words');

        const sportTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        sportTd.append(el('span', sMap.get(c.sportCode) || c.sportCode || '—', 'inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700'));

        const capTd = el('td', maxPlayersTxt, 'py-3.5 px-4 align-middle text-xs font-medium text-slate-700 whitespace-nowrap');

        const surfTd = el('td', undefined, 'py-3.5 px-4 align-middle space-y-1');
        surfTd.append(el('div', surfLabel, 'text-xs font-semibold text-slate-800'));
        if (attrTags.length) {
          const wrap = el('div', undefined, 'flex flex-wrap gap-1');
          attrTags.forEach(lbl => wrap.append(el('span', lbl, 'inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600')));
          surfTd.append(wrap);
        }

        const amenTd = el('td', undefined, 'py-3.5 px-4 align-middle');
        if (!cAmenities.length) {
          amenTd.textContent = 'Không có';
          amenTd.className += ' text-xs text-slate-400';
        } else {
          const wrap = el('div', undefined, 'flex flex-wrap gap-1');
          cAmenities.forEach(code => {
            wrap.append(el('span', amenMap.get(code) || code, 'inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700'));
          });
          amenTd.append(wrap);
        }

        const stTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        stTd.append(statusBadge(c.status));

        const actTd = el('td', undefined, 'py-3.5 px-4 align-middle text-right whitespace-nowrap');
        const actBtn = el('button', undefined, 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition');
        actBtn.type = 'button';
        actBtn.append(iconEl(actionIcon, 'h-3.5 w-3.5'), el('span', actionText));
        actBtn.addEventListener('click', () => openEditModal(c));
        actTd.append(actBtn);

        tr.append(idTd, nameTd, sportTd, capTd, surfTd, amenTd, stTd, actTd);
        tbody.append(tr);

        // Mobile Card
        const card = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'space-y-0.5 min-w-0');
        topLeft.append(
          el('div', c.name || '—', 'font-bold text-sm text-slate-900 break-words'),
          el('div', `${c.id || '—'} · ${sMap.get(c.sportCode) || c.sportCode || '—'}`, 'text-[11px] font-medium text-slate-500 break-words')
        );
        top.append(topLeft, statusBadge(c.status));

        const info = el('div', undefined, 'text-xs text-slate-600 space-y-1 break-words');
        info.append(
          el('div', `Số người tối đa: ${maxPlayersTxt}`),
          el('div', `Mặt sân: ${surfLabel}${attrTags.length ? ' · ' + attrTags.join(', ') : ''}`),
          el('div', `Tiện ích: ${cAmenities.length ? cAmenities.map(code => amenMap.get(code) || code).join(', ') : 'Không có'}`)
        );

        const mBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
        mBtn.type = 'button';
        mBtn.append(iconEl(actionIcon, 'h-3.5 w-3.5'), el('span', actionText));
        mBtn.addEventListener('click', () => openEditModal(c));

        card.append(top, info, mBtn);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function updateAmenityCount() {
      const count = amenGrid.querySelectorAll('input[name="amenities"]:checked').length;
      amenCountEl.textContent = `Đã chọn ${count} tiện ích`;
    }

    function readFormSnapshot() {
      return JSON.stringify({
        name: fName.value,
        status: fStatus.value,
        sportCode: fSport.value,
        maxPlayers: fMaxPlayers.value,
        surfaceCode: fSurface.value,
        indoor: indoorObj.cb.checked,
        covered: coveredObj.cb.checked,
        lighting: lightingObj.cb.checked,
        amenities: [...amenGrid.querySelectorAll('input[name="amenities"]:checked')].map(c => c.value).sort()
      });
    }

    function isModalDirty() {
      if (modal.classList.contains('hidden') || form.classList.contains('hidden') || originalModalSnapshot === null) return false;
      return readFormSnapshot() !== originalModalSnapshot;
    }

    function showFormError(message, { showConflictReload = false, focusTarget = null } = {}) {
      formErrorText.textContent = message;
      conflictReloadBtn.classList.toggle('hidden', !showConflictReload);
      formErrorWrap.classList.remove('hidden');
      if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    }

    function applyModalLockState() {
      const isEdit = Boolean(editingCourt);
      const isMaint = Boolean(editingCourt && editingCourt.status === 'MAINTENANCE');
      const fac = currentFacilitySummary();
      const isInactiveFac = Boolean(fac && fac.status && fac.status !== 'ACTIVE');
      const readonlyMode = isMaint || isInactiveFac || forceModalReadonly;

      readonlyBannerText.replaceChildren();
      if (isMaint) {
        readonlyBanner.classList.remove('hidden');
        readonlyBannerText.append(
          el('div', 'Sân đang ở trạng thái Đang bảo trì.', 'font-bold'),
          el('div', modalReadonlyReason || 'Không thể chỉnh sửa thông tin hoặc đổi trạng thái qua mục Quản lý sân. Vui lòng hoàn tất bảo trì tại chức năng Bảo trì sân trước khi cập nhật.')
        );
      } else if (isInactiveFac) {
        readonlyBanner.classList.remove('hidden');
        readonlyBannerText.append(
          el('div', 'Cơ sở đang ngừng hoạt động.', 'font-bold'),
          el('div', modalReadonlyReason || 'Chỉ có thể xem thông tin sân hiện có. Cần kích hoạt lại cơ sở ở mục Quản lý cơ sở trước khi thêm hoặc sửa sân.')
        );
      } else if (forceModalReadonly && modalReadonlyReason) {
        readonlyBanner.classList.remove('hidden');
        readonlyBannerText.append(el('div', modalReadonlyReason, 'font-bold'));
      } else {
        readonlyBanner.classList.add('hidden');
      }

      fName.disabled = readonlyMode;
      fStatus.disabled = readonlyMode || isMaint;
      fSport.disabled = readonlyMode || isEdit;
      fMaxPlayers.disabled = readonlyMode;
      fSurface.disabled = readonlyMode;
      const footballMode = isFootballSport(fSport.value || editingCourt?.sportCode);
      indoorObj.cb.disabled = readonlyMode;
      if (footballMode) {
        coveredObj.cb.checked = false;
        coveredObj.cb.disabled = true;
        coveredObj.lbl.title = 'Sân bóng đá không áp dụng mái che';
        lightingObj.cb.checked = true;
        lightingObj.cb.disabled = true;
        lightingObj.lbl.title = 'Sân bóng đá luôn có đèn chiếu sáng (mở ban đêm từ 18:00)';
      } else {
        coveredObj.cb.disabled = readonlyMode;
        coveredObj.lbl.title = '';
        lightingObj.cb.disabled = readonlyMode;
        lightingObj.lbl.title = '';
      }
      amenGrid.querySelectorAll('input[name="amenities"]').forEach(cb => { cb.disabled = readonlyMode; });
      modalSaveBtn.classList.toggle('hidden', readonlyMode);
    }

    function populateModalForm(court) {
      editingCourt = court;
      forceModalReadonly = false;
      modalReadonlyReason = '';
      const isEdit = Boolean(court);
      const isMaint = Boolean(court && court.status === 'MAINTENANCE');
      const fac = currentFacilitySummary();
      const isInactiveFac = Boolean(fac && fac.status && fac.status !== 'ACTIVE');
      const readonlyMode = isMaint || isInactiveFac;

      formErrorWrap.classList.add('hidden');
      formErrorText.textContent = '';
      conflictReloadBtn.classList.add('hidden');

      if (categoriesError) {
        modalCatRetryText.textContent = `${categoriesError} Vui lòng tải lại danh mục trước khi lưu.`;
        modalCatRetryBox.classList.remove('hidden');
      } else {
        modalCatRetryBox.classList.add('hidden');
      }

      modalTitle.textContent = isEdit
        ? (readonlyMode ? `Chi tiết sân · ${court.id}` : `Chỉnh sửa sân · ${court.id}`)
        : 'Thêm sân mới';
      modalSubtitle.textContent = isMaint
        ? 'Sân đang bảo trì, chỉ hiển thị thông tin để đối chiếu.'
        : isInactiveFac
          ? 'Cơ sở đang ngừng hoạt động nên chỉ xem được thông tin sân.'
          : isEdit
            ? 'Cập nhật tên sân, sức chứa, mặt sân, tiện ích hoặc trạng thái áp dụng.'
            : 'Nhập thông tin sân mới thuộc cơ sở đang chọn.';

      const facStatusTxt = fac?.status === 'ACTIVE' ? 'Đang hoạt động' : (fac?.status === 'INACTIVE' ? 'Ngừng hoạt động' : '');
      fFacilityName.value = fac ? `${fac.id} · ${fac.name || fac.id}${facStatusTxt ? ` (${facStatusTxt})` : ''}` : selectedFacilityId;

      fName.value = court?.name ?? '';

      // Status select (UC06 write allows ACTIVE / INACTIVE; MAINTENANCE shown readonly)
      fStatus.replaceChildren();
      if (isMaint) {
        const optM = el('option', 'Đang bảo trì (chỉ xem)');
        optM.value = 'MAINTENANCE';
        fStatus.append(optM);
        fStatus.value = 'MAINTENANCE';
      } else {
        [['', 'Chọn trạng thái'], ['ACTIVE', 'Đang hoạt động'], ['INACTIVE', 'Ngừng áp dụng']].forEach(([val, txt]) => {
          const opt = el('option', txt);
          opt.value = val;
          fStatus.append(opt);
        });
        fStatus.value = isEdit ? (court.status === 'ACTIVE' || court.status === 'INACTIVE' ? court.status : '') : 'ACTIVE';
      }
      statusHint.classList.toggle('hidden', isMaint);

      // Sport select
      const sMap = sportNameMap();
      const activeSportCodes = new Set(activeSports.map(s => s.code));
      const facSports = Array.isArray(fac?.sports) ? fac.sports : [];
      fSport.replaceChildren();
      if (isEdit) {
        const sc = court.sportCode || '';
        const opt = el('option', sc ? (sMap.get(sc) || `${sc}${categoriesLoaded && !activeSportCodes.has(sc) ? ' (đã ngừng áp dụng)' : ''}`) : 'Chưa rõ môn');
        opt.value = sc;
        fSport.append(opt);
        fSport.value = sc;
        fSportHint.textContent = categoriesLoaded && sc && !activeSportCodes.has(sc)
          ? 'Môn của sân đã ngừng áp dụng trong danh mục hệ thống; không thể đổi môn qua màn hình này.'
          : 'Không thể thay đổi môn thể thao sau khi đã tạo sân.';
      } else {
        const allowedCreateSports = facSports.filter(code => activeSportCodes.has(code));
        const opt0 = el('option', allowedCreateSports.length ? 'Chọn môn thể thao' : 'Không có môn đang áp dụng trong cơ sở');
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

      // maxPlayers (never invent dummy value when missing on existing legacy record)
      if (isEdit) {
        fMaxPlayers.value = court.maxPlayers !== null && court.maxPlayers !== undefined ? String(court.maxPlayers) : '';
      } else {
        const selectedSport = activeSports.find(s => s.code === fSport.value);
        const defMax = selectedSport?.meta?.defaultMaxPlayers;
        fMaxPlayers.value = Number.isInteger(defMax) && defMax >= 1 && defMax <= 100 ? String(defMax) : '';
      }

      // Surface select (supports surface/floor & retains discontinued code cleanly with warning)
      const surfMap = surfaceNameMap();
      const activeSurfCodes = new Set(activeSurfaces.map(s => s.code));
      const surfInfo = getSurfaceInfo(court?.attributes);
      fSurface.replaceChildren();
      const surfPlaceholder = el('option', 'Chọn mặt sân / sàn sân');
      surfPlaceholder.value = '';
      fSurface.append(surfPlaceholder);
      activeSurfaces.forEach(s => {
        const opt = el('option', s.name || s.code);
        opt.value = s.code;
        fSurface.append(opt);
      });
      if (surfInfo.code && !activeSurfCodes.has(surfInfo.code)) {
        const discOpt = el('option', `${surfInfo.code}${categoriesLoaded ? ' (đã ngừng áp dụng)' : ''}`);
        discOpt.value = surfInfo.code;
        fSurface.append(discOpt);
      }
      fSurface.value = surfInfo.code || (isEdit ? '' : (activeSurfaces[0]?.code || ''));

      if (surfInfo.hasBoth) {
        attrKeyHint.textContent = 'Cập nhật đồng nhất cả thông số mặt sân và sàn sân theo hợp đồng.';
      } else if (isEdit && surfInfo.key === 'floor') {
        attrKeyHint.textContent = 'Sân đang dùng thông số loại sàn (giữ nguyên khi lưu).';
      } else {
        attrKeyHint.textContent = 'Chọn loại mặt sân đang áp dụng.';
      }

      if (categoriesLoaded && surfInfo.code && !activeSurfCodes.has(surfInfo.code)) {
        fSurfaceWarn.textContent = `Mặt sân hiện tại (${surfInfo.code}) đã ngừng áp dụng — vui lòng chọn loại mặt sân đang áp dụng trước khi lưu.`;
        fSurfaceWarn.classList.remove('hidden');
      } else {
        fSurfaceWarn.textContent = '';
        fSurfaceWarn.classList.add('hidden');
      }

      // Boolean features: reflect real values without fabricating false for missing fields on submit
      const attrs = court?.attributes || {};
      const footballSport = isFootballSport(fSport.value || court?.sportCode);
      indoorObj.cb.checked = attrs.indoor === true;
      coveredObj.cb.checked = footballSport ? false : attrs.covered === true;
      lightingObj.cb.checked = footballSport ? true : attrs.lighting === true;

      const extraList = preservedOtherAttrs(attrs);
      if (extraList.length) {
        preservedAttrsBox.textContent = `Thuộc tính mở rộng được giữ nguyên khi cập nhật: ${extraList.join(' · ')}.`;
        preservedAttrsBox.classList.remove('hidden');
      } else {
        preservedAttrsBox.textContent = '';
        preservedAttrsBox.classList.add('hidden');
      }

      // Amenities checkboxes (preserve discontinued items with warning)
      const amenMap = amenityNameMap();
      const activeAmenCodes = new Set(activeAmenities.map(a => a.code));
      const existingAmenities = Array.isArray(court?.amenities) ? court.amenities : [];
      const selectedAmenSet = new Set(existingAmenities);

      const entries = activeAmenities.map(a => ({ code: a.code, name: a.name || a.code, discontinued: false }));
      existingAmenities
        .filter(code => !activeAmenCodes.has(code))
        .forEach(code => entries.push({ code, name: amenMap.get(code) || code, discontinued: true }));

      amenGrid.replaceChildren();
      if (!entries.length) {
        amenGrid.append(el('p', categoriesError ? 'Chưa tải được danh mục tiện ích.' : 'Chưa có danh mục tiện ích đang áp dụng.', 'text-xs text-slate-500 col-span-full'));
      } else {
        entries.forEach(item => {
          const checked = selectedAmenSet.has(item.code);
          const lbl = el('label', undefined, `flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 transition ${
            readonlyMode ? 'bg-slate-50 cursor-not-allowed' : 'cursor-pointer'
          } ${
            item.discontinued
              ? 'border-amber-300 bg-amber-50/50'
              : checked ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 bg-white'
          }`);
          const cb = el('input');
          cb.type = 'checkbox';
          cb.name = 'amenities';
          cb.value = item.code;
          cb.checked = checked;
          cb.className = 'mt-0.5 h-4 w-4 rounded accent-emerald-600 shrink-0 cursor-pointer';
          const textWrap = el('span', undefined, 'min-w-0');
          textWrap.append(el('span', item.name, 'block text-sm font-medium text-slate-800 break-words'));
          if (item.discontinued && categoriesLoaded) {
            textWrap.append(el('span', 'Đã ngừng áp dụng — cần bỏ chọn trước khi lưu cập nhật.', 'block text-[11px] font-medium text-amber-800 mt-0.5'));
          }
          cb.addEventListener('change', () => {
            lbl.className = `flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 cursor-pointer transition ${
              item.discontinued
                ? 'border-amber-300 bg-amber-50/50'
                : cb.checked ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 bg-white'
            }`;
            updateAmenityCount();
          });
          lbl.append(cb, textWrap);
          amenGrid.append(lbl);
        });
      }
      updateAmenityCount();

      applyModalLockState();
      originalModalSnapshot = readFormSnapshot();
    }

    async function loadCategories(signal) {
      const [spRes, surfRes, amenRes] = await Promise.all([
        SB.request('/categories?type=SPORT', { anonymous: true, signal }),
        SB.request('/categories?type=SURFACE', { anonymous: true, signal }),
        SB.request('/categories?type=AMENITY', { anonymous: true, signal })
      ]);
      activeSports = Array.isArray(spRes.data) ? spRes.data : [];
      activeSurfaces = Array.isArray(surfRes.data) ? surfRes.data : [];
      activeAmenities = Array.isArray(amenRes.data) ? amenRes.data : [];
      categoriesLoaded = true;
      categoriesError = '';
    }

    async function ensureCategories(signal, { force = false } = {}) {
      if (categoriesLoaded && !force && !categoriesError) return true;
      try {
        await loadCategories(signal);
        return true;
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        // Retain any previously loaded valid categories; do not wipe maps on failure.
        categoriesError = error.message || 'Không tải được danh mục môn thể thao, mặt sân và tiện ích.';
        return false;
      }
    }

    async function loadAllManagedFacilities(signal) {
      const collected = [];
      let p = 0;
      while (p < MAX_FAC_PAGES) {
        const res = await SB.request(`/owner/facilities${SB.query({ page: p, size: FAC_PAGE_SIZE })}`, { signal });
        const data = res.data || {};
        const batch = Array.isArray(data.items) ? data.items : [];
        collected.push(...batch);
        const pages = Number(data.totalPages ?? (batch.length < FAC_PAGE_SIZE ? p + 1 : p + 2));
        if (batch.length === 0 || p + 1 >= pages) break;
        p++;
      }
      facilities = collected;
      facilitiesError = '';
    }

    async function loadSelectedFacilityDetail(facId, signal) {
      const res = await SB.request(`/owner/facilities/${enc(facId)}`, { signal });
      return res.data || null;
    }

    function combinedSignal(controller) {
      if (!controller) return mountSignal;
      if (mountSignal && typeof AbortSignal.any === 'function') {
        return AbortSignal.any([mountSignal, controller.signal]);
      }
      return controller.signal;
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

      loadingDetail = true;
      modalTitle.textContent = 'Thêm sân mới';
      modalSubtitle.textContent = 'Đang đồng bộ thông tin cơ sở và danh mục…';
      modalLoadingBox.classList.remove('hidden');
      form.classList.add('hidden');
      modal.classList.remove('hidden');
      refreshIcons();

      try {
        const [facDetail] = await Promise.all([
          loadSelectedFacilityDetail(selectedFacilityId, signal),
          ensureCategories(signal, { force: !categoriesLoaded || Boolean(categoriesError) })
        ]);
        if (mountGeneration !== state.generation || reqId !== detailRequestNumber) return;

        if (facDetail) selectedFacilityDetail = facDetail;
        loadingDetail = false;
        modalLoadingBox.classList.add('hidden');
        form.classList.remove('hidden');
        populateModalForm(null);
        renderFacilityControls();
        refreshIcons();
        fName.focus();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== detailRequestNumber) return;
        loadingDetail = false;
        if (error.status === 401) return;

        modal.classList.add('hidden');
        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý sân tại cơ sở này.';
          selectedFacilityDetail = null;
          items = [];
          render();
          return;
        }
        if (error.status === 404) {
          showNotice(error.message || 'Cơ sở không còn tồn tại hoặc bạn không có quyền truy cập.', 'error');
          loadCourts();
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

      loadingDetail = true;
      modalTitle.textContent = `Chi tiết sân · ${row.id}`;
      modalSubtitle.textContent = 'Đang đồng bộ thông tin mới nhất…';
      modalLoadingBox.classList.remove('hidden');
      form.classList.add('hidden');
      modal.classList.remove('hidden');
      refreshIcons();

      try {
        const [facDetail, courtRes] = await Promise.all([
          loadSelectedFacilityDetail(selectedFacilityId, signal),
          SB.request(`/owner/facilities/${enc(selectedFacilityId)}/courts/${enc(row.id)}`, { signal }),
          ensureCategories(signal, { force: !categoriesLoaded || Boolean(categoriesError) })
        ]);
        if (mountGeneration !== state.generation || reqId !== detailRequestNumber) return;

        if (facDetail) selectedFacilityDetail = facDetail;
        loadingDetail = false;
        modalLoadingBox.classList.add('hidden');
        form.classList.remove('hidden');
        populateModalForm(courtRes.data);
        renderFacilityControls();
        refreshIcons();
        if (!fName.disabled) fName.focus();
        else modalCancelBtn.focus();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== detailRequestNumber) return;
        loadingDetail = false;
        if (error.status === 401) return;

        modal.classList.add('hidden');
        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý sân tại cơ sở này.';
          selectedFacilityDetail = null;
          items = [];
          render();
          return;
        }
        if (error.status === 404) {
          showNotice(error.message || 'Sân hoặc cơ sở không còn tồn tại hoặc không thuộc cơ sở đã chọn.', 'error');
          await loadCourts();
          return;
        }
        showNotice(error.message || 'Không tải được chi tiết sân. Vui lòng thử lại.', 'error');
      }
    }

    function forceCloseModal() {
      detailController?.abort();
      detailRequestNumber++;
      loadingDetail = false;
      discardModal.classList.add('hidden');
      modal.classList.add('hidden');
      editingCourt = null;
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

    async function loadCourts({ savedOutcome = null } = {}) {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Quản lý sân chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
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
      const targetFacilityId = selectedFacilityId;

      viewStatus = 'loading';
      loadErrorMsg = '';
      render();

      try {
        const query = SB.query({
          keyword: appliedFilters.keyword || null,
          sportCode: appliedFilters.sportCode || null,
          status: appliedFilters.status || null,
          page,
          size: PAGE_SIZE
        });
        const [facDetail, courtsRes] = await Promise.all([
          loadSelectedFacilityDetail(targetFacilityId, signal),
          SB.request(`/owner/facilities/${enc(targetFacilityId)}/courts${query}`, { signal }),
          ensureCategories(signal)
        ]);
        if (mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacilityId !== selectedFacilityId) return;

        if (facDetail) selectedFacilityDetail = facDetail;
        const data = courtsRes.data || {};
        const nextItems = Array.isArray(data.items) ? data.items : [];
        const nextTotalElements = Number(data.totalElements ?? nextItems.length);
        const nextTotalPages = Number(data.totalPages ?? (nextTotalElements > 0 ? 1 : 0));

        if (savedOutcome && nextItems.length === 0 && page > 0 && nextTotalElements > 0) {
          page = Math.max(0, Math.min(page - 1, Math.max(0, nextTotalPages - 1)));
          await loadCourts({ savedOutcome });
          return;
        }

        items = nextItems;
        totalElements = nextTotalElements;
        totalPages = nextTotalPages;
        viewStatus = 'ready';
        if (savedOutcome) showNotice(savedOutcome.message, savedOutcome.tone);
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacilityId !== selectedFacilityId) return;
        if (error.status === 401) return;

        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý sân tại cơ sở này.';
          selectedFacilityDetail = null;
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
        loadErrorMsg = error.message || 'Không tải được danh sách sân.';
        if (savedOutcome) {
          const base = String(savedOutcome.message || '').replace(/\.+$/, '');
          showNotice(`${base}. Tuy nhiên chưa tải lại được danh sách sân mới nhất — vui lòng bấm Thử lại.`, 'warning');
        }
        render();
      }
    }

    async function selectFacility(nextFacilityId) {
      detailController?.abort();
      detailRequestNumber++;
      listController?.abort();
      listRequestNumber++;
      if (!modal.classList.contains('hidden')) forceCloseModal();

      selectedFacilityId = nextFacilityId;
      state.facility = nextFacilityId;
      selectedFacilityDetail = null;
      items = [];
      page = 0;
      totalElements = 0;
      totalPages = 0;
      appliedFilters = { keyword: '', sportCode: '', status: '' };
      kwInput.value = '';
      sportFilter.value = '';
      statusFilter.value = '';
      showNotice('');

      if (!selectedFacilityId) {
        viewStatus = 'no-facility';
        render();
        return;
      }
      await loadCourts();
    }

    async function initializeWorkspace() {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Quản lý sân chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      facilityController?.abort();
      facilityController = new AbortController();
      const signal = combinedSignal(facilityController);
      const facReqId = ++facilityRequestNumber;

      if (selectedFacilityId) {
        viewStatus = 'loading';
      } else {
        viewStatus = 'no-facility';
      }
      render();

      const tasks = [
        ensureCategories(signal, { force: !categoriesLoaded }),
        loadAllManagedFacilities(signal).catch(error => {
          if (error.name === 'AbortError') throw error;
          if (error.status === 401 || error.status === 403) throw error;
          facilitiesError = error.message || 'Không tải được danh sách cơ sở.';
        })
      ];

      if (selectedFacilityId) {
        await Promise.all([
          ...tasks,
          loadCourts()
        ]).catch(error => {
          if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
          if (error.status === 401) return;
          if (error.status === 403) {
            viewStatus = 'forbidden';
            forbiddenMsg = error.message || 'Bạn không có quyền quản lý sân.';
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
            forbiddenMsg = error.message || 'Bạn không có quyền quản lý sân.';
            render();
          }
        }
      }
    }

    function buildValidatedPayload() {
      const isEdit = Boolean(editingCourt);
      const fac = currentFacilitySummary();

      if (editingCourt?.status === 'MAINTENANCE') {
        showFormError('Sân đang ở trạng thái bảo trì; cần hoàn tất bảo trì tại chức năng Bảo trì sân trước khi sửa.');
        return null;
      }
      if (fac && fac.status && fac.status !== 'ACTIVE') {
        showFormError('Cơ sở đang ngừng hoạt động; vui lòng kích hoạt lại cơ sở trước khi lưu sân.');
        return null;
      }
      if (!categoriesLoaded || categoriesError) {
        showFormError('Chưa tải đủ danh mục môn thể thao, mặt sân và tiện ích. Vui lòng bấm “Tải lại danh mục” trước khi lưu.');
        return null;
      }

      const name = fName.value.trim();
      if (!name || name.length > 150) {
        showFormError('Tên sân cần từ 1 đến 150 ký tự.', { focusTarget: fName });
        return null;
      }

      const status = fStatus.value;
      if (status !== 'ACTIVE' && status !== 'INACTIVE') {
        showFormError('Trạng thái sân khi lưu chỉ nhận Đang hoạt động hoặc Ngừng áp dụng.', { focusTarget: fStatus });
        return null;
      }

      const sportCode = isEdit ? editingCourt.sportCode : fSport.value.trim().toUpperCase();
      if (!sportCode) {
        showFormError('Vui lòng chọn môn thể thao hợp lệ thuộc cơ sở.', { focusTarget: fSport });
        return null;
      }
      const activeSportCodes = new Set(activeSports.map(s => s.code));
      if (!activeSportCodes.has(sportCode)) {
        showFormError(`Môn thể thao ${sportCode} đã ngừng áp dụng trong danh mục hệ thống.`, { focusTarget: fSport });
        return null;
      }
      if (Array.isArray(fac?.sports) && !fac.sports.includes(sportCode)) {
        showFormError('Môn thể thao phải thuộc danh sách môn phục vụ của cơ sở.', { focusTarget: fSport });
        return null;
      }

      const maxRaw = fMaxPlayers.value.trim();
      if (!/^[0-9]+$/.test(maxRaw)) {
        showFormError('Số người tối đa phải là số nguyên từ 1 đến 100.', { focusTarget: fMaxPlayers });
        return null;
      }
      const maxPlayers = Number(maxRaw);
      if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 100) {
        showFormError('Số người tối đa phải là số nguyên từ 1 đến 100.', { focusTarget: fMaxPlayers });
        return null;
      }

      const surfaceCode = fSurface.value.trim().toUpperCase();
      const activeSurfCodes = new Set(activeSurfaces.map(s => s.code));
      if (!surfaceCode) {
        showFormError('Vui lòng chọn loại mặt sân / sàn sân.', { focusTarget: fSurface });
        return null;
      }
      if (!activeSurfCodes.has(surfaceCode)) {
        showFormError('Loại mặt sân đã chọn hiện ngừng áp dụng. Vui lòng chọn loại mặt sân đang áp dụng.', { focusTarget: fSurface });
        return null;
      }

      const oldAttrs = isEdit && editingCourt.attributes && typeof editingCourt.attributes === 'object'
        ? editingCourt.attributes
        : {};
      const nextAttrs = { ...oldAttrs };
      const surfInfo = getSurfaceInfo(oldAttrs);

      if (surfInfo.hasBoth) {
        nextAttrs.surface = surfaceCode;
        nextAttrs.floor = surfaceCode;
      } else if (isEdit && surfInfo.key === 'floor') {
        nextAttrs.floor = surfaceCode;
      } else {
        nextAttrs.surface = surfaceCode;
      }

      const syncBoolAttr = (cb, key) => {
        if (cb.checked) {
          nextAttrs[key] = true;
        } else if (hasOwn(oldAttrs, key) && typeof oldAttrs[key] === 'boolean') {
          nextAttrs[key] = false;
        }
      };
      syncBoolAttr(indoorObj.cb, 'indoor');
      if (isFootballSport(sportCode)) {
        nextAttrs.covered = false;
        nextAttrs.lighting = true;
      } else {
        syncBoolAttr(coveredObj.cb, 'covered');
        syncBoolAttr(lightingObj.cb, 'lighting');
      }

      const amenities = Array.from(new Set(
        [...amenGrid.querySelectorAll('input[name="amenities"]:checked')].map(c => c.value.trim().toUpperCase())
      ));
      const activeAmenCodes = new Set(activeAmenities.map(a => a.code));
      const invalidAmen = amenities.find(code => !activeAmenCodes.has(code));
      if (invalidAmen) {
        showFormError(`Tiện ích ${invalidAmen} đã ngừng áp dụng — vui lòng bỏ chọn trước khi lưu.`);
        return null;
      }
      if (amenities.length > 50) {
        showFormError('Số lượng tiện ích tối đa là 50 mục.');
        return null;
      }

      return {
        sportCode,
        name,
        status,
        maxPlayers,
        attributes: nextAttrs,
        amenities
      };
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (savingForm || loadingDetail || !selectedFacilityId) return;

      formErrorWrap.classList.add('hidden');
      conflictReloadBtn.classList.add('hidden');

      const payload = buildValidatedPayload();
      if (!payload) return;

      const isEdit = Boolean(editingCourt);
      const path = isEdit
        ? `/owner/facilities/${enc(selectedFacilityId)}/courts/${enc(editingCourt.id)}`
        : `/owner/facilities/${enc(selectedFacilityId)}/courts`;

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

        const msg = result.message || 'Đã lưu sân.';
        const tone = isPartialWriteWarning(msg) ? 'warning' : 'success';
        savingForm = false;
        forceCloseModal();
        await loadCourts({ savedOutcome: { message: msg, tone } });
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        if (error.status === 401) return;

        if (error.status === 403) {
          savingForm = false;
          forceCloseModal();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý sân tại cơ sở này.';
          selectedFacilityDetail = null;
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
          modalReadonlyReason = error.message || 'Cơ sở đang ngừng hoạt động nên không thể tiếp tục lưu sân.';
          originalModalSnapshot = null;
          applyModalLockState();
          renderFacilityControls();
          render();
          showFormError(error.message || 'Cơ sở đang ngừng hoạt động; vui lòng kích hoạt lại cơ sở trước khi sửa.');
          return;
        }

        if (error.code === 'COURT_UNDER_MAINTENANCE') {
          if (editingCourt) {
            editingCourt = { ...editingCourt, status: 'MAINTENANCE' };
            items = items.map(it => it.id === editingCourt.id ? { ...it, status: 'MAINTENANCE' } : it);
          }
          const maintMsg = error.message || 'Sân đang bảo trì; cần hoàn tất bảo trì tại chức năng Bảo trì sân trước khi cập nhật.';
          populateModalForm(editingCourt);
          forceModalReadonly = true;
          modalReadonlyReason = maintMsg;
          originalModalSnapshot = null;
          applyModalLockState();
          render();
          showFormError(maintMsg);
          return;
        }

        if (error.status === 404) {
          showFormError(error.message || 'Sân hoặc cơ sở không còn tồn tại hoặc bạn không còn quyền truy cập.', { showConflictReload: false });
          return;
        }

        if (error.code === 'COURT_CHANGED' || error.code === 'FACILITY_CHANGED') {
          showFormError(error.message || 'Dữ liệu vừa được thay đổi ở phiên khác; vui lòng tải lại trước khi lưu tiếp.', { showConflictReload: true });
          return;
        }

        showFormError(error.message || 'Không lưu được thông tin sân. Vui lòng thử lại.');
      } finally {
        savingForm = false;
        modalSaveBtn.disabled = false;
        modalCancelBtn.disabled = false;
        modalSaveLabel.textContent = 'Lưu sân';
      }
    });

    fSport.addEventListener('change', () => {
      applyModalLockState();
      if (editingCourt) return;
      const selectedSport = activeSports.find(s => s.code === fSport.value);
      const defMax = selectedSport?.meta?.defaultMaxPlayers;
      if (!fMaxPlayers.value.trim() && Number.isInteger(defMax) && defMax >= 1 && defMax <= 100) {
        fMaxPlayers.value = String(defMax);
      }
    });

    async function retryCategoriesOnly() {
      const ok = await ensureCategories(mountSignal, { force: true });
      if (mountGeneration !== state.generation) return;
      if (ok && !modal.classList.contains('hidden')) {
        const draft = {
          name: fName.value,
          status: fStatus.value,
          sportCode: fSport.value,
          maxPlayers: fMaxPlayers.value,
          surfaceCode: fSurface.value,
          indoor: indoorObj.cb.checked,
          covered: coveredObj.cb.checked,
          lighting: lightingObj.cb.checked,
          amenities: [...amenGrid.querySelectorAll('input[name="amenities"]:checked')].map(c => c.value)
        };
        const snap = originalModalSnapshot;
        populateModalForm(editingCourt);
        if (!fName.disabled) {
          fName.value = draft.name;
          if ([...fStatus.options].some(o => o.value === draft.status)) fStatus.value = draft.status;
          if (!editingCourt && [...fSport.options].some(o => o.value === draft.sportCode)) fSport.value = draft.sportCode;
          fMaxPlayers.value = draft.maxPlayers;
          if ([...fSurface.options].some(o => o.value === draft.surfaceCode)) fSurface.value = draft.surfaceCode;
          indoorObj.cb.checked = draft.indoor;
          coveredObj.cb.checked = draft.covered;
          lightingObj.cb.checked = draft.lighting;
          amenGrid.querySelectorAll('input[name="amenities"]').forEach(cb => { cb.checked = draft.amenities.includes(cb.value); });
          updateAmenityCount();
        }
        originalModalSnapshot = snap;
      }
      renderFacilityControls();
      render();
    }

    facSelect.addEventListener('change', () => {
      selectFacility(facSelect.value);
    });

    function applyFilterAndLoad() {
      appliedFilters = {
        keyword: kwInput.value.trim(),
        sportCode: sportFilter.value,
        status: statusFilter.value
      };
      page = 0;
      showNotice('');
      loadCourts();
    }

    filterForm.addEventListener('submit', event => {
      event.preventDefault();
      applyFilterAndLoad();
    });
    sportFilter.addEventListener('change', applyFilterAndLoad);
    statusFilter.addEventListener('change', applyFilterAndLoad);
    clearFiltersBtn.addEventListener('click', () => {
      kwInput.value = '';
      sportFilter.value = '';
      statusFilter.value = '';
      applyFilterAndLoad();
    });

    prevBtn.addEventListener('click', () => {
      if (page > 0) { page--; showNotice(''); loadCourts(); }
    });
    nextBtn.addEventListener('click', () => {
      if (page + 1 < totalPages) { page++; showNotice(''); loadCourts(); }
    });

    reloadBtn.addEventListener('click', () => {
      showNotice('');
      initializeWorkspace();
    });
    retryBtn.addEventListener('click', () => {
      showNotice('');
      loadCourts();
    });
    facRetryBtn.addEventListener('click', () => {
      showNotice('');
      initializeWorkspace();
    });
    categoryRetryBtn.addEventListener('click', retryCategoriesOnly);
    modalCatRetryBtn.addEventListener('click', retryCategoriesOnly);

    createBtn.addEventListener('click', openCreateModal);
    emptyAddBtn.addEventListener('click', openCreateModal);

    conflictReloadBtn.addEventListener('click', async () => {
      if (editingCourt) {
        const target = editingCourt;
        originalModalSnapshot = null;
        openEditModal(target);
      } else if (selectedFacilityId) {
        await openCreateModal();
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

  window.SBCourts = { mount };
})();
