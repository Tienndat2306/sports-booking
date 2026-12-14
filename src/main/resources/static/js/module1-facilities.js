/* UC05 — Quản lý cơ sở thể thao (OWNER / ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const PAGE_SIZE = 20;
  const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  const iconEl = (name, cls) => {
    const node = document.createElement('i');
    node.setAttribute('data-lucide', name);
    if (cls) node.className = cls;
    return node;
  };

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function formatAddress(addr) {
    if (!addr || typeof addr !== 'object') return '—';
    const parts = [addr.street, addr.district, addr.city].map(v => String(v || '').trim()).filter(Boolean);
    return parts.length ? parts.join(', ') : '—';
  }

  function formatHours(hours) {
    if (!hours || (!hours.open && !hours.close)) return '—';
    const range = `${hours.open || '?'} – ${hours.close || '?'}`;
    return hours.slotMinutes ? `${range} · ${hours.slotMinutes} phút/khung` : range;
  }

  function isPartialWriteWarning(message) {
    return /chưa xóa được|chưa ghi đủ/i.test(String(message || ''));
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const abortSignal = state.controller?.signal;

    let page = 0;
    let totalElements = 0;
    let totalPages = 0;
    let items = [];
    let activeSports = [];
    let appliedFilters = { keyword: '', status: '' };
    let viewStatus = 'loading'; // loading | ready | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';
    let requestNumber = 0;
    let fetchController = null;
    let detailController = null;
    let detailRequestNumber = 0;

    let editingFac = null;
    let initialSnapshot = null;
    let savingForm = false;
    let loadingDetail = false;
    let lastFocused = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-4 min-w-0');

    // Header
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const scopeBadge = el('span', '', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    titleTop.append(el('h2', 'Quản lý cơ sở', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight'), scopeBadge);
    const descEl = el('p', '', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-55 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));

    const createBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition cursor-pointer');
    createBtn.type = 'button';
    createBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm cơ sở'));
    headerActions.append(reloadBtn, createBtn);
    headerRow.append(titleBox, headerActions);

    // Filter form (keyword by name, status ACTIVE/INACTIVE)
    const filterForm = el('form', undefined, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end');

    const kwCol = el('div', undefined, 'sm:col-span-2 lg:col-span-6');
    const kwLabel = el('label', 'Tìm theo tên cơ sở', 'block text-xs font-semibold text-slate-700 mb-1.5');
    kwLabel.htmlFor = 'uc05-search';
    const kwWrap = el('div', undefined, 'relative');
    const kwInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pr-3.5 pl-10 text-sm outline-none focus:border-emerald-600');
    kwInput.id = 'uc05-search';
    kwInput.name = 'keyword';
    kwInput.type = 'search';
    kwInput.maxLength = 100;
    kwInput.placeholder = 'Nhập tên cơ sở cần tìm…';
    kwWrap.append(iconEl('search', 'h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none'), kwInput);
    kwCol.append(kwLabel, kwWrap);

    const statusCol = el('div', undefined, 'lg:col-span-4');
    const statusLabel = el('label', 'Trạng thái hoạt động', 'block text-xs font-semibold text-slate-700 mb-1.5');
    statusLabel.htmlFor = 'uc05-status-filter';
    const statusFilter = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    statusFilter.id = 'uc05-status-filter';
    statusFilter.name = 'status';
    [['', 'Tất cả trạng thái'], ['ACTIVE', 'Đang hoạt động'], ['INACTIVE', 'Ngừng hiển thị']].forEach(([val, txt]) => {
      const opt = el('option', txt);
      opt.value = val;
      statusFilter.append(opt);
    });
    statusCol.append(statusLabel, statusFilter);

    const searchBtnCol = el('div', undefined, 'lg:col-span-2');
    const searchBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    searchBtn.type = 'submit';
    searchBtn.append(iconEl('search', 'h-4 w-4'), el('span', 'Tra cứu'));
    searchBtnCol.append(searchBtn);
    filterForm.append(kwCol, statusCol, searchBtnCol);

    // Summary & operation notice
    const metaBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const summaryEl = el('div', 'Đang tải danh sách cơ sở…', 'font-medium');
    const noticeEl = el('div', '', 'hidden rounded-xl px-3.5 py-2 font-medium text-xs');
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');
    metaBar.append(summaryEl, noticeEl);

    // Loading state
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.setAttribute('aria-live', 'polite');
    const loadingHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách cơ sở…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-4 space-y-3 bg-white');
    ['w-full', 'w-11/12', 'w-10/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Forbidden state (403)
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.setAttribute('role', 'alert');
    const forbidIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIconWrap.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền quản lý cơ sở', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    const forbidTextWrap = el('div', undefined, 'space-y-1');
    forbidTextWrap.append(forbidTitle, forbidDesc);
    forbiddenState.append(forbidIconWrap, forbidTextWrap);

    // Error state
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được danh sách cơ sở', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const errTextWrap = el('div', undefined, 'space-y-1');
    errTextWrap.append(errTitle, errDesc);
    const retryBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 transition cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIconWrap, errTextWrap, retryBtn);

    // Empty state
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    const emptyIconWrap = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIconWrap.append(iconEl('building-2', 'h-6 w-6'));
    const emptyTitle = el('h3', 'Chưa có cơ sở nào', 'text-base font-bold text-slate-900');
    const emptyDesc = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyTextWrap = el('div', undefined, 'space-y-1');
    emptyTextWrap.append(emptyTitle, emptyDesc);
    const emptyBtns = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    const clearFiltersBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    clearFiltersBtn.type = 'button';
    clearFiltersBtn.append(iconEl('filter-x', 'h-4 w-4'), el('span', 'Xóa bộ lọc'));
    const emptyAddBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    emptyAddBtn.type = 'button';
    emptyAddBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm cơ sở'));
    emptyBtns.append(clearFiltersBtn, emptyAddBtn);
    emptyState.append(emptyIconWrap, emptyTextWrap, emptyBtns);

    // Data region
    const dataRegion = el('div', undefined, 'hidden space-y-4 min-w-0');
    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[880px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Mã cơ sở', 'py-3.5 px-4'],
      ['Tên cơ sở', 'py-3.5 px-4'],
      ['Địa chỉ', 'py-3.5 px-4'],
      ['Môn thể thao', 'py-3.5 px-4'],
      ['Giờ hoạt động', 'py-3.5 px-4'],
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

    // Create / Edit Modal
    const modal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'uc05-modal-title');

    const modalCard = el('div', undefined, 'w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl');
    const modalHead = el('div', undefined, 'px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3');
    const modalTitleWrap = el('div');
    const modalTitle = el('h3', 'Thêm cơ sở mới', 'text-lg font-bold text-slate-900');
    modalTitle.id = 'uc05-modal-title';
    const modalSubtitle = el('p', '', 'text-xs text-slate-500 mt-0.5');
    modalTitleWrap.append(modalTitle, modalSubtitle);
    const modalCloseBtn = el('button', undefined, 'h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 grid place-items-center cursor-pointer');
    modalCloseBtn.type = 'button';
    modalCloseBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    modalCloseBtn.append(iconEl('x', 'h-4 w-4'));
    modalHead.append(modalTitleWrap, modalCloseBtn);

    const modalLoadingBox = el('div', undefined, 'hidden p-6 space-y-3');
    modalLoadingBox.append(
      el('div', 'Đang tải thông tin cơ sở mới nhất…', 'text-sm font-medium text-slate-600'),
      el('div', undefined, 'h-10 rounded-xl bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-24 rounded-xl bg-slate-100 animate-pulse')
    );

    const form = el('form', undefined, 'p-5 space-y-5 overflow-y-auto');
    form.noValidate = true;

    // Owner section
    const ownerSection = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2');
    const ownerHead = el('div', undefined, 'flex items-center justify-between gap-2');
    const ownerLbl = el('label', 'Chủ cơ sở ', 'text-xs font-semibold text-slate-700');
    ownerLbl.htmlFor = 'uc05-f-owner';
    const ownerStar = el('span', '*', 'text-rose-600');
    ownerLbl.append(ownerStar);
    const ownerTag = el('span', '', 'text-[11px] font-medium text-slate-500');
    ownerHead.append(ownerLbl, ownerTag);
    const fOwnerId = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm font-mono outline-none focus:border-emerald-600 read-only:bg-slate-100 read-only:text-slate-500 read-only:cursor-not-allowed');
    fOwnerId.id = 'uc05-f-owner';
    fOwnerId.name = 'ownerId';
    fOwnerId.type = 'text';
    fOwnerId.maxLength = 128;
    fOwnerId.placeholder = 'Nhập mã tài khoản Chủ cơ sở';
    const ownerHelp = el('p', '', 'text-[11px] text-slate-500');
    ownerSection.append(ownerHead, fOwnerId, ownerHelp);

    // Name & Status
    const nameRow = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-3.5');
    const nameCol = el('div', undefined, 'sm:col-span-2');
    const fNameLbl = el('label', 'Tên cơ sở ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fNameLbl.htmlFor = 'uc05-f-name';
    fNameLbl.append(el('span', '*', 'text-rose-600'));
    const fName = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    fName.id = 'uc05-f-name';
    fName.name = 'name';
    fName.type = 'text';
    fName.maxLength = 150;
    fName.placeholder = 'VD: Cụm sân thể thao Tân Phú';
    fName.required = true;
    nameCol.append(fNameLbl, fName);

    const stCol = el('div');
    const fStatusLbl = el('label', 'Trạng thái hoạt động ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fStatusLbl.htmlFor = 'uc05-f-status';
    fStatusLbl.append(el('span', '*', 'text-rose-600'));
    const fStatus = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    fStatus.id = 'uc05-f-status';
    fStatus.name = 'status';
    const optStEmpty = el('option', 'Chọn trạng thái'); optStEmpty.value = '';
    const optStActive = el('option', 'Đang hoạt động'); optStActive.value = 'ACTIVE';
    const optStInactive = el('option', 'Ngừng hiển thị'); optStInactive.value = 'INACTIVE';
    fStatus.append(optStEmpty, optStActive, optStInactive);
    stCol.append(fStatusLbl, fStatus);
    nameRow.append(nameCol, stCol);
    const statusHint = el('p', 'Khi chọn Ngừng hiển thị, cơ sở tạm ẩn khỏi tìm kiếm mới của khách; không xóa sân hoặc hủy các đơn đặt cũ.', 'text-[11px] text-slate-500 -mt-2');

    // Address
    const addrWrap = el('div', undefined, 'space-y-3');
    addrWrap.append(el('div', 'Địa chỉ cơ sở', 'text-xs font-bold uppercase tracking-wider text-slate-500'));
    const addrGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');

    const makeTextCol = (id, name, labelTxt, placeholder, maxLen, extraCls = '') => {
      const col = el('div', undefined, extraCls);
      const lbl = el('label', `${labelTxt} `, 'block text-xs font-semibold text-slate-700 mb-1.5');
      lbl.htmlFor = id;
      lbl.append(el('span', '*', 'text-rose-600'));
      const inp = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
      inp.id = id;
      inp.name = name;
      inp.type = 'text';
      inp.maxLength = maxLen;
      inp.placeholder = placeholder;
      inp.required = true;
      col.append(lbl, inp);
      return { col, inp };
    };

    const streetObj = makeTextCol('uc05-f-street', 'street', 'Đường / số nhà', 'VD: 140 Lê Trọng Tấn', 250, 'sm:col-span-2');
    const districtObj = makeTextCol('uc05-f-district', 'district', 'Quận / huyện', 'VD: Tân Phú', 100);
    const cityObj = makeTextCol('uc05-f-city', 'city', 'Tỉnh / thành phố', 'VD: TP.HCM', 100);
    addrGrid.append(streetObj.col, districtObj.col, cityObj.col);
    addrWrap.append(addrGrid);

    // Coordinates
    const coordWrap = el('div', undefined, 'space-y-2.5');
    coordWrap.append(el('div', 'Tọa độ vị trí', 'text-xs font-bold uppercase tracking-wider text-slate-500'));
    const coordGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');

    const makeNumCol = (id, name, labelTxt, min, max, placeholder, helpTxt) => {
      const col = el('div');
      const lbl = el('label', `${labelTxt} `, 'block text-xs font-semibold text-slate-700 mb-1.5');
      lbl.htmlFor = id;
      lbl.append(el('span', '*', 'text-rose-600'));
      const inp = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
      inp.id = id;
      inp.name = name;
      inp.type = 'number';
      inp.step = 'any';
      inp.min = String(min);
      inp.max = String(max);
      inp.placeholder = placeholder;
      inp.required = true;
      col.append(lbl, inp, el('p', helpTxt, 'text-[11px] text-slate-500 mt-1'));
      return { col, inp };
    };

    const lngObj = makeNumCol('uc05-f-lng', 'longitude', 'Kinh độ', -180, 180, 'VD: 106.6286', 'Giá trị từ -180 đến 180 (khu vực TP.HCM khoảng 106.6).');
    const latObj = makeNumCol('uc05-f-lat', 'latitude', 'Vĩ độ', -90, 90, 'VD: 10.8069', 'Giá trị từ -90 đến 90 (khu vực TP.HCM khoảng 10.8).');
    coordGrid.append(lngObj.col, latObj.col);
    coordWrap.append(coordGrid, el('p', 'Tọa độ dùng để tính khoảng cách khi người chơi tìm sân gần vị trí hiện tại.', 'text-[11px] text-slate-500'));

    // Hours
    const hoursWrap = el('div', undefined, 'space-y-2.5');
    const hoursHead = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2');
    hoursHead.append(
      el('span', 'Giờ hoạt động', 'text-xs font-bold uppercase tracking-wider text-slate-500'),
      el('span', 'Khung giờ cố định: 60 phút/lượt', 'inline-flex items-center rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700')
    );
    const hoursGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');

    const makeHourSelect = (id, name, labelTxt, emptyTxt) => {
      const col = el('div');
      const lbl = el('label', `${labelTxt} `, 'block text-xs font-semibold text-slate-700 mb-1.5');
      lbl.htmlFor = id;
      lbl.append(el('span', '*', 'text-rose-600'));
      const sel = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
      sel.id = id;
      sel.name = name;
      const opt0 = el('option', emptyTxt); opt0.value = '';
      sel.append(opt0);
      HOUR_OPTIONS.forEach(h => {
        const opt = el('option', h);
        opt.value = h;
        sel.append(opt);
      });
      col.append(lbl, sel);
      return { col, sel };
    };
    const openObj = makeHourSelect('uc05-f-open', 'open', 'Giờ mở cửa', 'Chọn giờ mở cửa');
    const closeObj = makeHourSelect('uc05-f-close', 'close', 'Giờ đóng cửa', 'Chọn giờ đóng cửa');
    hoursGrid.append(openObj.col, closeObj.col);
    hoursWrap.append(hoursHead, hoursGrid, el('p', 'Chọn giờ tròn trong cùng ngày (giờ mở phải trước giờ đóng).', 'text-[11px] text-slate-500'));

    // Sports checkboxes
    const sportsWrap = el('div', undefined, 'space-y-2.5');
    const sportsHead = el('div', undefined, 'flex items-center justify-between');
    const sportsLbl = el('span', 'Các môn thể thao phục vụ ', 'text-xs font-bold uppercase tracking-wider text-slate-500');
    sportsLbl.append(el('span', '*', 'text-rose-600'));
    const sportsCountEl = el('span', 'Đã chọn 0 môn', 'text-[11px] font-semibold text-emerald-700');
    sportsHead.append(sportsLbl, sportsCountEl);
    const sportsGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-2.5');
    sportsWrap.append(sportsHead, sportsGrid, el('p', 'Không thể bỏ chọn môn nếu cơ sở vẫn còn sân đang hoạt động của môn đó.', 'text-[11px] text-slate-500'));

    // Form error + conflict reload button
    const formErrorWrap = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs font-medium text-rose-700');
    formErrorWrap.setAttribute('role', 'alert');
    const formErrorText = el('div', '');
    const conflictReloadBtn = el('button', 'Tải lại chi tiết cơ sở', 'hidden inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    conflictReloadBtn.type = 'button';
    formErrorWrap.append(formErrorText, conflictReloadBtn);

    const modalFooter = el('div', undefined, 'pt-3 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2');
    const modalCancelBtn = el('button', 'Hủy', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    modalCancelBtn.type = 'button';
    const modalSaveBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    modalSaveBtn.type = 'submit';
    const modalSaveLabel = el('span', 'Lưu cơ sở');
    modalSaveBtn.append(iconEl('check', 'h-4 w-4'), modalSaveLabel);
    modalFooter.append(modalCancelBtn, modalSaveBtn);

    form.append(ownerSection, nameRow, statusHint, addrWrap, coordWrap, hoursWrap, sportsWrap, formErrorWrap, modalFooter);
    modalCard.append(modalHead, modalLoadingBox, form);
    modal.append(modalCard);

    // Discard unsaved changes confirmation modal
    const discardModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    discardModal.setAttribute('role', 'dialog');
    discardModal.setAttribute('aria-modal', 'true');
    discardModal.setAttribute('aria-labelledby', 'uc05-discard-title');
    const discardCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const discardBody = el('div', undefined, 'flex items-start gap-3');
    const discardIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    discardIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const discardText = el('div', undefined, 'space-y-1');
    const discardTitle = el('h4', 'Bỏ thay đổi chưa lưu?', 'text-base font-bold text-slate-900');
    discardTitle.id = 'uc05-discard-title';
    discardText.append(discardTitle, el('p', 'Bạn đang có thông tin chưa lưu trong biểu mẫu cơ sở. Nếu đóng lại, các chỉnh sửa vừa nhập sẽ bị hủy.', 'text-xs sm:text-sm text-slate-600'));
    discardBody.append(discardIconWrap, discardText);
    const discardFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2');
    const discardCancelBtn = el('button', 'Giữ lại sửa tiếp', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    discardCancelBtn.type = 'button';
    const discardConfirmBtn = el('button', 'Bỏ thay đổi', 'inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    discardConfirmBtn.type = 'button';
    discardFooter.append(discardCancelBtn, discardConfirmBtn);
    discardCard.append(discardBody, discardFooter);
    discardModal.append(discardCard);

    wrapper.append(headerRow, filterForm, metaBar, loadingState, forbiddenState, errorState, emptyState, dataRegion, modal, discardModal);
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

    function statusBadge(st) {
      if (st !== 'ACTIVE' && st !== 'INACTIVE') {
        return el('span', 'Chưa rõ', 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold bg-slate-100 text-slate-600');
      }
      const active = st === 'ACTIVE';
      const wrap = el('span', undefined, `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
      }`);
      wrap.append(el('span', undefined, `h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-600' : 'bg-slate-400'}`), document.createTextNode(active ? 'Đang hoạt động' : 'Ngừng hiển thị'));
      return wrap;
    }

    function sportNameMap() {
      const map = new Map();
      activeSports.forEach(s => { if (s?.code) map.set(s.code, s.name || s.code); });
      return map;
    }

    function updateSelectedCount() {
      const count = sportsGrid.querySelectorAll('input[name="sports"]:checked').length;
      sportsCountEl.textContent = `Đã chọn ${count} môn`;
    }

    function renderSportCheckboxes(selectedSports) {
      sportsGrid.replaceChildren();
      const selectedList = Array.isArray(selectedSports) ? selectedSports : [];
      const selectedSet = new Set(selectedList);
      const activeCodes = new Set(activeSports.map(s => s.code));

      const entries = activeSports.map(s => ({ code: s.code, name: s.name || s.code, discontinued: false }));
      selectedList
        .filter(code => !activeCodes.has(code))
        .forEach(code => entries.push({ code, name: code, discontinued: true }));

      if (!entries.length) {
        sportsGrid.append(el('p', 'Chưa có danh mục môn thể thao đang áp dụng.', 'text-xs text-slate-500 col-span-full'));
        updateSelectedCount();
        return;
      }

      entries.forEach(s => {
        const checked = selectedSet.has(s.code);
        const lbl = el('label', undefined, `flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 cursor-pointer transition ${
          s.discontinued
            ? 'border-amber-300 bg-amber-50/50'
            : checked ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 bg-white'
        }`);
        const left = el('span', undefined, 'flex items-start gap-2.5 min-w-0');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.name = 'sports';
        cb.value = s.code;
        cb.checked = checked;
        cb.className = 'mt-0.5 h-4 w-4 rounded accent-emerald-600 shrink-0 cursor-pointer';
        const textWrap = el('span', undefined, 'min-w-0');
        textWrap.append(el('span', s.name, 'block text-sm font-medium text-slate-900 break-words'));
        if (s.discontinued) {
          textWrap.append(el('span', 'Đã ngừng áp dụng — cần bỏ chọn hoặc thay bằng môn đang áp dụng trước khi lưu.', 'block text-[11px] font-medium text-amber-800 mt-0.5'));
        }
        left.append(cb, textWrap);
        lbl.append(left, el('span', s.code, 'font-mono text-[10px] font-semibold text-slate-500 shrink-0 mt-0.5'));

        cb.addEventListener('change', () => {
          lbl.className = `flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 cursor-pointer transition ${
            s.discontinued
              ? 'border-amber-300 bg-amber-50/50'
              : cb.checked ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-200 bg-white'
          }`;
          updateSelectedCount();
        });

        sportsGrid.append(lbl);
      });
      updateSelectedCount();
    }

    function readFormSnapshot() {
      return JSON.stringify({
        ownerId: fOwnerId.value,
        name: fName.value,
        status: fStatus.value,
        street: streetObj.inp.value,
        district: districtObj.inp.value,
        city: cityObj.inp.value,
        longitude: lngObj.inp.value,
        latitude: latObj.inp.value,
        open: openObj.sel.value,
        close: closeObj.sel.value,
        sports: [...sportsGrid.querySelectorAll('input[name="sports"]:checked')].map(c => c.value).sort()
      });
    }

    function isModalDirty() {
      if (modal.classList.contains('hidden') || form.classList.contains('hidden') || initialSnapshot === null) return false;
      return readFormSnapshot() !== initialSnapshot;
    }

    function syncRoleLabels() {
      const isAdmin = SB.me?.role === 'ADMIN';
      scopeBadge.textContent = isAdmin ? 'Phạm vi: Toàn hệ thống' : 'Phạm vi: Cơ sở của bạn';
      descEl.textContent = isAdmin
        ? 'Xem và quản lý toàn bộ cơ sở của các chủ cơ sở trong hệ thống.'
        : 'Xem và cập nhật các cơ sở thuộc quyền sở hữu của bạn.';
    }

    function render() {
      syncRoleLabels();
      loadingState.classList.add('hidden');
      forbiddenState.classList.add('hidden');
      errorState.classList.add('hidden');
      emptyState.classList.add('hidden');
      dataRegion.classList.add('hidden');

      const blocked = viewStatus === 'forbidden';
      headerActions.classList.toggle('hidden', blocked);
      filterForm.classList.toggle('hidden', blocked);

      if (viewStatus === 'loading') {
        summaryEl.textContent = 'Đang tải danh sách cơ sở…';
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'forbidden') {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không có quyền truy cập';
        forbidDesc.textContent = forbiddenMsg || 'Chức năng Quản lý cơ sở chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không thể tải danh sách cơ sở';
        errDesc.textContent = loadErrorMsg || 'Máy chủ tạm thời không phản hồi. Vui lòng thử lại.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const hasFilters = Boolean(appliedFilters.keyword || appliedFilters.status);
      if (!items.length) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = '0 cơ sở phù hợp';
        emptyTitle.textContent = hasFilters ? 'Không tìm thấy cơ sở phù hợp' : 'Chưa có cơ sở nào';
        emptyDesc.textContent = hasFilters
          ? 'Không có cơ sở nào khớp với tên hoặc trạng thái đã chọn.'
          : 'Chưa có cơ sở nào trong phạm vi quản lý. Bấm “Thêm cơ sở” để tạo mới.';
        clearFiltersBtn.classList.toggle('hidden', !hasFilters);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const isAdmin = SB.me?.role === 'ADMIN';
      const displayTotalPages = Math.max(1, totalPages);
      summaryEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · ${totalElements} cơ sở`;
      pageInfoEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · Hiển thị ${items.length} / ${totalElements} cơ sở`;
      prevBtn.disabled = page === 0;
      nextBtn.disabled = page + 1 >= displayTotalPages;

      dataRegion.classList.remove('hidden');
      tbody.replaceChildren();
      mobileList.replaceChildren();

      const namesMap = sportNameMap();

      items.forEach(f => {
        const facSports = Array.isArray(f.sports) ? f.sports : [];

        // Desktop Row
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');
        const idTd = el('td', undefined, 'py-3.5 px-4 align-middle');
        idTd.append(el('div', f.id || '—', 'font-mono text-xs font-bold text-slate-900 bg-slate-100 border border-slate-200 rounded-lg px-2 py-0.5 inline-block'));
        if (isAdmin && f.ownerId) {
          idTd.append(el('div', `Chủ: ${f.ownerId}`, 'text-[11px] text-slate-500 font-mono mt-1'));
        }

        const nameTd = el('td', f.name || '—', 'py-3.5 px-4 align-middle font-semibold text-slate-900 break-words');
        const addrTd = el('td', formatAddress(f.address), 'py-3.5 px-4 align-middle text-xs text-slate-600 max-w-xs break-words');

        const sportsTd = el('td', undefined, 'py-3.5 px-4 align-middle');
        if (!facSports.length) {
          sportsTd.textContent = '—';
        } else {
          const wrap = el('div', undefined, 'flex flex-wrap gap-1');
          facSports.forEach(code => {
            wrap.append(el('span', namesMap.get(code) || code, 'inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'));
          });
          sportsTd.append(wrap);
        }

        const hoursTd = el('td', undefined, 'py-3.5 px-4 align-middle text-xs text-slate-700 whitespace-nowrap');
        if (!f.hours || (!f.hours.open && !f.hours.close)) {
          hoursTd.textContent = '—';
        } else {
          hoursTd.append(
            el('div', `${f.hours.open || '?'} – ${f.hours.close || '?'}`, 'font-semibold'),
            ...(f.hours.slotMinutes ? [el('div', `${f.hours.slotMinutes} phút/khung`, 'text-[11px] text-slate-500')] : [])
          );
        }

        const stTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        stTd.append(statusBadge(f.status));

        const actTd = el('td', undefined, 'py-3.5 px-4 align-middle text-right whitespace-nowrap');
        const editBtn = el('button', undefined, 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition');
        editBtn.type = 'button';
        editBtn.append(iconEl('pencil', 'h-3.5 w-3.5'), el('span', 'Xem / Sửa'));
        editBtn.addEventListener('click', () => openEditModal(f));
        actTd.append(editBtn);

        tr.append(idTd, nameTd, addrTd, sportsTd, hoursTd, stTd, actTd);
        tbody.append(tr);

        // Mobile Card
        const card = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'space-y-0.5 min-w-0');
        topLeft.append(
          el('div', f.name || '—', 'font-bold text-sm text-slate-900 break-words'),
          el('div', isAdmin && f.ownerId ? `${f.id} · Chủ: ${f.ownerId}` : (f.id || '—'), 'font-mono text-[11px] font-semibold text-slate-500 break-all')
        );
        top.append(topLeft, statusBadge(f.status));

        const infoList = el('div', undefined, 'text-xs text-slate-600 space-y-1 break-words');
        infoList.append(
          el('div', `Địa chỉ: ${formatAddress(f.address)}`),
          el('div', `Giờ hoạt động: ${formatHours(f.hours)}`)
        );

        const mSports = el('div', undefined, 'flex flex-wrap gap-1');
        facSports.forEach(code => {
          mSports.append(el('span', namesMap.get(code) || code, 'inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'));
        });

        const mBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
        mBtn.type = 'button';
        mBtn.append(iconEl('pencil', 'h-3.5 w-3.5'), el('span', 'Xem / Sửa cơ sở'));
        mBtn.addEventListener('click', () => openEditModal(f));

        card.append(top, infoList, ...(facSports.length ? [mSports] : []), mBtn);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function populateModalForm(fac) {
      editingFac = fac;
      const isEdit = Boolean(fac);
      const isAdmin = SB.me?.role === 'ADMIN';

      formErrorWrap.classList.add('hidden');
      formErrorText.textContent = '';
      conflictReloadBtn.classList.add('hidden');

      modalTitle.textContent = isEdit ? `Chỉnh sửa cơ sở · ${fac.id}` : 'Thêm cơ sở mới';
      modalSubtitle.textContent = isEdit
        ? 'Cập nhật thông tin cơ sở, giờ hoạt động và các môn thể thao phục vụ.'
        : 'Nhập thông tin địa điểm, tọa độ và môn thể thao của cơ sở mới.';

      if (!isAdmin) {
        ownerSection.classList.toggle('hidden', !isEdit);
        fOwnerId.value = isEdit ? (fac.ownerId ?? '') : '';
        fOwnerId.readOnly = true;
        ownerStar.classList.add('hidden');
        ownerTag.textContent = 'Chủ cơ sở hiện tại';
        ownerHelp.textContent = 'Không thể chuyển quyền sở hữu cơ sở sang tài khoản khác.';
      } else {
        ownerSection.classList.remove('hidden');
        fOwnerId.value = isEdit ? (fac.ownerId ?? '') : '';
        fOwnerId.readOnly = isEdit;
        ownerStar.classList.toggle('hidden', isEdit);
        ownerTag.textContent = isEdit ? 'Cố định sau khi tạo' : 'Bắt buộc với Quản trị viên';
        ownerHelp.textContent = isEdit
          ? 'Không hỗ trợ chuyển chủ cơ sở sau khi đã tạo.'
          : 'Nhập mã tài khoản Chủ cơ sở đang hoạt động.';
      }

      fName.value = fac?.name ?? '';
      fStatus.value = isEdit ? (fac?.status ?? '') : 'ACTIVE';
      streetObj.inp.value = fac?.address?.street ?? '';
      districtObj.inp.value = fac?.address?.district ?? '';
      cityObj.inp.value = fac?.address?.city ?? '';
      lngObj.inp.value = fac && fac.longitude !== null && fac.longitude !== undefined ? String(fac.longitude) : '';
      latObj.inp.value = fac && fac.latitude !== null && fac.latitude !== undefined ? String(fac.latitude) : '';

      // Preserve exact existing hour value if an old doc has a non-empty hour not in standard HH:00
      const ensureHourOption = (sel, val) => {
        [...sel.options].filter(o => o.dataset.legacy === '1').forEach(o => o.remove());
        if (val && !HOUR_OPTIONS.includes(val)) {
          const extra = el('option', val);
          extra.value = val;
          extra.dataset.legacy = '1';
          sel.append(extra);
        }
        sel.value = val || '';
      };

      ensureHourOption(openObj.sel, isEdit ? (fac?.hours?.open ?? '') : '05:00');
      ensureHourOption(closeObj.sel, isEdit ? (fac?.hours?.close ?? '') : '22:00');

      renderSportCheckboxes(isEdit ? (Array.isArray(fac?.sports) ? fac.sports : []) : []);
      initialSnapshot = readFormSnapshot();
    }

    async function ensureSportsLoaded(signal) {
      try {
        const res = await SB.request('/categories?type=SPORT', { anonymous: true, signal });
        if (mountGeneration !== state.generation) return;
        activeSports = Array.isArray(res.data) ? res.data : [];
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        // Keep previously loaded activeSports if temporary category read fails
      }
    }

    async function openCreateModal() {
      lastFocused = document.activeElement;
      detailController?.abort();
      detailRequestNumber++;
      loadingDetail = false;
      modalLoadingBox.classList.add('hidden');
      form.classList.remove('hidden');

      detailController = new AbortController();
      const signal = abortSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([abortSignal, detailController.signal])
        : detailController.signal;

      await ensureSportsLoaded(signal).catch(() => {});
      if (mountGeneration !== state.generation) return;

      populateModalForm(null);
      modal.classList.remove('hidden');
      refreshIcons();
      (SB.me?.role === 'ADMIN' ? fOwnerId : fName).focus();
    }

    async function openEditModal(row) {
      lastFocused = document.activeElement;
      detailController?.abort();
      detailController = new AbortController();
      const signal = abortSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([abortSignal, detailController.signal])
        : detailController.signal;
      const reqId = ++detailRequestNumber;

      loadingDetail = true;
      modalTitle.textContent = `Chi tiết cơ sở · ${row.id}`;
      modalSubtitle.textContent = 'Đang đồng bộ thông tin mới nhất…';
      modalLoadingBox.classList.remove('hidden');
      form.classList.add('hidden');
      modal.classList.remove('hidden');
      refreshIcons();

      try {
        const [detailRes] = await Promise.all([
          SB.request(`/owner/facilities/${enc(row.id)}`, { signal }),
          ensureSportsLoaded(signal)
        ]);
        if (mountGeneration !== state.generation || reqId !== detailRequestNumber) return;

        loadingDetail = false;
        modalLoadingBox.classList.add('hidden');
        form.classList.remove('hidden');
        populateModalForm(detailRes.data);
        refreshIcons();
        fName.focus();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== detailRequestNumber) return;
        loadingDetail = false;
        if (error.status === 401) return;

        modal.classList.add('hidden');
        if (error.status === 403) {
          showNotice(error.message || 'Bạn không có quyền xem cơ sở này.', 'error');
          await loadFacilities();
          return;
        }
        if (error.status === 404) {
          showNotice(error.message || 'Cơ sở không còn tồn tại hoặc bạn không có quyền truy cập.', 'error');
          await loadFacilities();
          return;
        }
        showNotice(error.message || 'Không tải được chi tiết cơ sở. Vui lòng thử lại.', 'error');
      }
    }

    function forceCloseModal() {
      detailController?.abort();
      detailRequestNumber++;
      loadingDetail = false;
      discardModal.classList.add('hidden');
      modal.classList.add('hidden');
      editingFac = null;
      initialSnapshot = null;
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

    async function loadFacilities({ savedOutcome = null } = {}) {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Quản lý cơ sở chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      fetchController?.abort();
      fetchController = new AbortController();
      const signal = abortSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([abortSignal, fetchController.signal])
        : fetchController.signal;

      const reqId = ++requestNumber;
      viewStatus = 'loading';
      loadErrorMsg = '';
      render();

      try {
        const query = SB.query({
          keyword: appliedFilters.keyword || null,
          status: appliedFilters.status || null,
          page,
          size: PAGE_SIZE
        });
        const [facRes] = await Promise.all([
          SB.request(`/owner/facilities${query}`, { signal }),
          ensureSportsLoaded(signal)
        ]);
        if (mountGeneration !== state.generation || reqId !== requestNumber) return;

        const data = facRes.data || {};
        const nextItems = Array.isArray(data.items) ? data.items : [];
        const nextTotalElements = Number(data.totalElements ?? nextItems.length);
        const nextTotalPages = Number(data.totalPages ?? (nextTotalElements > 0 ? 1 : 0));

        if (savedOutcome && nextItems.length === 0 && page > 0 && nextTotalElements > 0) {
          page = Math.max(0, Math.min(page - 1, Math.max(0, nextTotalPages - 1)));
          await loadFacilities({ savedOutcome });
          return;
        }

        items = nextItems;
        totalElements = nextTotalElements;
        totalPages = nextTotalPages;
        viewStatus = 'ready';
        if (savedOutcome) showNotice(savedOutcome.message, savedOutcome.tone);
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== requestNumber) return;
        if (error.status === 401) return;

        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý cơ sở.';
          if (!savedOutcome) showNotice('');
          render();
          return;
        }

        viewStatus = 'error';
        loadErrorMsg = error.message || 'Không tải được danh sách cơ sở.';
        if (savedOutcome) {
          const base = String(savedOutcome.message || '').replace(/\.+$/, '');
          showNotice(`${base}. Tuy nhiên chưa tải lại được danh sách mới nhất — vui lòng bấm Thử lại.`, 'warning');
        }
        render();
      }
    }

    function showFormError(message, { showConflictReload = false, focusTarget = null } = {}) {
      formErrorText.textContent = message;
      conflictReloadBtn.classList.toggle('hidden', !showConflictReload);
      formErrorWrap.classList.remove('hidden');
      if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    }

    function buildValidatedPayload() {
      const isEdit = Boolean(editingFac);
      const isAdmin = SB.me?.role === 'ADMIN';

      const ownerId = fOwnerId.value.trim();
      if (isAdmin && !isEdit && (!ownerId || ownerId.length > 128)) {
        showFormError('Quản trị viên cần nhập mã tài khoản Chủ cơ sở đang hoạt động.', { focusTarget: fOwnerId });
        return null;
      }

      const name = fName.value.trim();
      if (!name || name.length > 150) {
        showFormError('Tên cơ sở cần từ 1 đến 150 ký tự.', { focusTarget: fName });
        return null;
      }

      const status = fStatus.value;
      if (status !== 'ACTIVE' && status !== 'INACTIVE') {
        showFormError('Vui lòng chọn trạng thái hoạt động hợp lệ.', { focusTarget: fStatus });
        return null;
      }

      const street = streetObj.inp.value.trim();
      const district = districtObj.inp.value.trim();
      const city = cityObj.inp.value.trim();
      if (!street || street.length > 250 || !district || district.length > 100 || !city || city.length > 100) {
        showFormError('Vui lòng nhập đầy đủ đường/số nhà, quận/huyện và tỉnh/thành phố trong giới hạn cho phép.');
        return null;
      }

      const rawLng = lngObj.inp.value.trim();
      const rawLat = latObj.inp.value.trim();
      if (rawLng === '' || rawLat === '') {
        showFormError('Kinh độ và vĩ độ không được để trống.', { focusTarget: rawLng === '' ? lngObj.inp : latObj.inp });
        return null;
      }
      const longitude = Number(rawLng);
      const latitude = Number(rawLat);
      if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) {
        showFormError('Kinh độ phải là số hữu hạn trong khoảng [-180, 180].', { focusTarget: lngObj.inp });
        return null;
      }
      if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) {
        showFormError('Vĩ độ phải là số hữu hạn trong khoảng [-90, 90].', { focusTarget: latObj.inp });
        return null;
      }

      const open = openObj.sel.value;
      const close = closeObj.sel.value;
      const hourRe = /^(?:[01][0-9]|2[0-3]):00$/;
      if (!hourRe.test(open) || !hourRe.test(close)) {
        showFormError('Giờ mở cửa và giờ đóng cửa phải là giờ tròn dạng HH:00 từ 00:00 đến 23:00.', { focusTarget: openObj.sel });
        return null;
      }
      if (open >= close) {
        showFormError('Giờ mở cửa phải trước giờ đóng cửa trong cùng ngày.', { focusTarget: closeObj.sel });
        return null;
      }

      const sports = [...sportsGrid.querySelectorAll('input[name="sports"]:checked')].map(c => c.value);
      if (!sports.length || sports.length > 50) {
        showFormError('Vui lòng chọn từ 1 đến 50 môn thể thao.');
        return null;
      }

      const body = {
        name,
        address: { street, district, city },
        longitude,
        latitude,
        hours: { open, close, slotMinutes: editingFac?.hours?.slotMinutes === 30 ? 30 : 60 },
        sports,
        status
      };
      if (isAdmin && !isEdit) {
        body.ownerId = ownerId;
      }
      return body;
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (savingForm || loadingDetail) return;

      formErrorWrap.classList.add('hidden');
      conflictReloadBtn.classList.add('hidden');

      const payload = buildValidatedPayload();
      if (!payload) return;

      const isEdit = Boolean(editingFac);
      const path = isEdit ? `/owner/facilities/${enc(editingFac.id)}` : '/owner/facilities';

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

        const msg = result.message || 'Đã lưu cơ sở.';
        const tone = isPartialWriteWarning(msg) ? 'warning' : 'success';
        savingForm = false;
        forceCloseModal();
        await loadFacilities({ savedOutcome: { message: msg, tone } });
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        if (error.status === 401) return;

        if (error.status === 404) {
          showFormError(error.message || 'Cơ sở không còn tồn tại hoặc bạn không có quyền truy cập.', { showConflictReload: false });
          return;
        }
        if (error.code === 'FACILITY_CHANGED') {
          showFormError(error.message || 'Cơ sở vừa được thay đổi; vui lòng tải lại trước khi lưu tiếp.', { showConflictReload: true });
          return;
        }
        showFormError(error.message || 'Không lưu được cơ sở. Vui lòng thử lại.');
      } finally {
        savingForm = false;
        modalSaveBtn.disabled = false;
        modalCancelBtn.disabled = false;
        modalSaveLabel.textContent = 'Lưu cơ sở';
      }
    });

    function applyFilterAndLoad() {
      appliedFilters = {
        keyword: kwInput.value.trim(),
        status: statusFilter.value
      };
      page = 0;
      showNotice('');
      loadFacilities();
    }

    filterForm.addEventListener('submit', event => {
      event.preventDefault();
      applyFilterAndLoad();
    });
    statusFilter.addEventListener('change', applyFilterAndLoad);
    clearFiltersBtn.addEventListener('click', () => {
      kwInput.value = '';
      statusFilter.value = '';
      applyFilterAndLoad();
    });

    prevBtn.addEventListener('click', () => {
      if (page > 0) { page--; showNotice(''); loadFacilities(); }
    });
    nextBtn.addEventListener('click', () => {
      if (page + 1 < totalPages) { page++; showNotice(''); loadFacilities(); }
    });

    reloadBtn.addEventListener('click', () => { showNotice(''); loadFacilities(); });
    retryBtn.addEventListener('click', () => { showNotice(''); loadFacilities(); });
    createBtn.addEventListener('click', openCreateModal);
    emptyAddBtn.addEventListener('click', openCreateModal);

    conflictReloadBtn.addEventListener('click', () => {
      if (!editingFac) return;
      const target = editingFac;
      initialSnapshot = null;
      openEditModal(target);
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
    }, abortSignal ? { signal: abortSignal } : undefined);

    await loadFacilities();
  }

  window.SBFacilities = { mount };
})();
