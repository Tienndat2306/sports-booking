/* UC21 — Quản lý danh mục hệ thống (ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const TYPES = ['SPORT', 'SURFACE', 'AMENITY', 'HOLIDAY', 'SLOT_TEMPLATE'];
  const TYPE_META = {
    SPORT: { label: 'Môn thể thao', badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    SURFACE: { label: 'Mặt sân', badgeCls: 'bg-sky-50 text-sky-700 border-sky-200' },
    AMENITY: { label: 'Tiện ích', badgeCls: 'bg-violet-50 text-violet-700 border-violet-200' },
    HOLIDAY: { label: 'Ngày lễ', badgeCls: 'bg-amber-50 text-amber-800 border-amber-200' },
    SLOT_TEMPLATE: { label: 'Khung giờ mẫu', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' }
  };
  const KNOWN_META_KEYS = new Set(['defaultMaxPlayers', 'date', 'open', 'close', 'slotMinutes']);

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

  const cloneMeta = meta => {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
    return JSON.parse(JSON.stringify(meta));
  };

  function isValidIsoDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function formatDateVn(isoDate) {
    if (!isValidIsoDate(isoDate)) return isoDate || '';
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
  }

  function formatRule(row) {
    const m = row.meta || {};
    if (row.type === 'SPORT') {
      return m.defaultMaxPlayers ? `Mặc định ${m.defaultMaxPlayers} người/sân` : '—';
    }
    if (row.type === 'HOLIDAY') {
      return m.date ? `Ngày ${formatDateVn(m.date)}` : 'Chưa đặt ngày lễ';
    }
    if (row.type === 'SLOT_TEMPLATE') {
      const range = m.open && m.close ? `${m.open} – ${m.close}` : 'Chưa đặt giờ';
      return m.slotMinutes ? `${range} · ${m.slotMinutes} phút/khung` : range;
    }
    if (row.type === 'AMENITY') {
      const parts = [];
      if (m.free === true) parts.push('Miễn phí');
      if (m.openFrom) parts.push(`Mở từ ${m.openFrom}`);
      if (m.note) parts.push(String(m.note));
      return parts.length ? parts.join(' · ') : '—';
    }
    return '—';
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    let items = [];
    let requestNumber = 0;
    let fetchController = null;
    let viewStatus = 'loading'; // loading | ready | error
    let errorMessage = '';
    let editingRow = null;
    let toggleTarget = null;
    let savingForm = false;
    let savingToggle = false;
    let lastFocused = null;
    let currentPage = 1;
    const PAGE_SIZE = 12;

    const abortSignal = state.controller?.signal;

    // Build workspace card matching approved Step 1 design
    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-4 min-w-0');

    // Header row
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const titleEl = el('h2', 'Danh mục hệ thống', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight');
    const pill = el('span', 'Danh mục dùng chung', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    titleTop.append(titleEl, pill);
    const descEl = el('p', 'Quản lý môn thể thao, mặt sân, tiện ích, ngày lễ và khung giờ mẫu áp dụng trên toàn hệ thống.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));

    const createBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition cursor-pointer');
    createBtn.type = 'button';
    createBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm danh mục'));

    headerActions.append(reloadBtn, createBtn);
    headerRow.append(titleBox, headerActions);

    // Quick type-filter tabs (synced with typeFilter)
    const typeTabsWrap = el('div', undefined, 'flex items-center gap-1.5 overflow-x-auto pb-1');

    // Search + Active Filter grid (1 clean row)
    const filterGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-12 gap-3');

    const searchCol = el('div', undefined, 'sm:col-span-8');
    const searchLabel = el('label', 'Tìm theo mã hoặc tên', 'sr-only');
    searchLabel.htmlFor = 'uc21-search';
    const searchWrap = el('div', undefined, 'relative');
    const searchIcon = iconEl('search', 'h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none');
    const searchInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pr-3.5 pl-10 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15');
    searchInput.id = 'uc21-search';
    searchInput.type = 'search';
    searchInput.maxLength = 100;
    searchInput.placeholder = 'Tìm theo tên hoặc mã danh mục…';
    searchWrap.append(searchIcon, searchInput);
    searchCol.append(searchLabel, searchWrap);

    const typeFilter = el('select', undefined, 'hidden');
    typeFilter.id = 'uc21-type-filter';
    [
      ['', 'Tất cả loại danh mục'],
      ['SPORT', 'Môn thể thao'],
      ['SURFACE', 'Mặt sân'],
      ['AMENITY', 'Tiện ích'],
      ['HOLIDAY', 'Ngày lễ'],
      ['SLOT_TEMPLATE', 'Khung giờ mẫu']
    ].forEach(([val, label]) => {
      const opt = el('option', label);
      opt.value = val;
      typeFilter.append(opt);
    });

    const activeCol = el('div', undefined, 'sm:col-span-4');
    const activeLabel = el('label', 'Trạng thái áp dụng', 'sr-only');
    activeLabel.htmlFor = 'uc21-active-filter';
    const activeFilter = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm font-medium outline-none focus:border-emerald-600');
    activeFilter.id = 'uc21-active-filter';
    [
      ['', 'Tất cả trạng thái'],
      ['true', 'Đang áp dụng'],
      ['false', 'Ngừng áp dụng']
    ].forEach(([val, label]) => {
      const opt = el('option', label);
      opt.value = val;
      activeFilter.append(opt);
    });
    activeCol.append(activeLabel, activeFilter);

    filterGrid.append(searchCol, typeFilter, activeCol);

    // Summary + status notice row
    const metaBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const summaryEl = el('div', 'Đang tải danh mục hệ thống…', 'font-medium');
    const noticeEl = el('div', undefined, 'hidden rounded-xl px-3 py-1.5 font-medium');
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');
    metaBar.append(summaryEl, noticeEl);

    // Loading state
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.setAttribute('aria-live', 'polite');
    const loadingHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách danh mục hệ thống…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-4 space-y-3 bg-white');
    ['w-full', 'w-11/12', 'w-10/12', 'w-9/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Error state
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được danh mục hệ thống', 'text-base font-bold text-rose-900');
    const errMsgEl = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const errTextWrap = el('div', undefined, 'space-y-1');
    errTextWrap.append(errTitle, errMsgEl);
    const retryBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 transition cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIconWrap, errTextWrap, retryBtn);

    // Empty state
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    const emptyIconWrap = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIconWrap.append(iconEl('inbox', 'h-6 w-6'));
    const emptyTitleEl = el('h3', 'Chưa có danh mục phù hợp', 'text-base font-bold text-slate-900');
    const emptyDescEl = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyTextWrap = el('div', undefined, 'space-y-1');
    emptyTextWrap.append(emptyTitleEl, emptyDescEl);
    const emptyBtns = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    const clearFiltersBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    clearFiltersBtn.type = 'button';
    clearFiltersBtn.append(iconEl('filter-x', 'h-4 w-4'), el('span', 'Xóa bộ lọc'));
    const emptyAddBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    emptyAddBtn.type = 'button';
    emptyAddBtn.append(iconEl('plus', 'h-4 w-4'), el('span', 'Thêm danh mục'));
    emptyBtns.append(clearFiltersBtn, emptyAddBtn);
    emptyState.append(emptyIconWrap, emptyTextWrap, emptyBtns);

    // Data region (Desktop table + Mobile cards)
    const dataRegion = el('div', undefined, 'hidden space-y-3 min-w-0');

    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/80 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Danh mục', 'py-3 px-4'],
      ['Loại', 'py-3 px-4'],
      ['Quy định áp dụng', 'py-3 px-4'],
      ['Trạng thái', 'py-3 px-4'],
      ['Thao tác', 'py-3 px-4 text-right']
    ].forEach(([text, cls]) => headTr.append(el('th', text, cls)));
    thead.append(headTr);
    const tbody = el('tbody', undefined, 'divide-y divide-slate-100 text-sm');
    tableEl.append(thead, tbody);
    tableWrap.append(tableEl);

    const mobileList = el('div', undefined, 'md:hidden space-y-3');

    const paginationBar = el('div', undefined, 'hidden flex items-center justify-between gap-3 pt-1 text-xs text-slate-500');
    const pageInfoEl = el('span', '');
    const pageBtns = el('div', undefined, 'flex items-center gap-1.5');
    const prevPageBtn = el('button', 'Trước', 'rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer');
    prevPageBtn.type = 'button';
    const nextPageBtn = el('button', 'Sau', 'rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer');
    nextPageBtn.type = 'button';
    pageBtns.append(prevPageBtn, nextPageBtn);
    paginationBar.append(pageInfoEl, pageBtns);

    dataRegion.append(tableWrap, mobileList, paginationBar);

    // Build Create/Edit Centered Modal
    const modal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'uc21-modal-title');

    const modalCard = el('div', undefined, 'w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl');
    const modalHeader = el('div', undefined, 'px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3');
    const modalTitleWrap = el('div');
    const modalTitle = el('h3', 'Thêm danh mục mới', 'text-lg font-bold text-slate-900');
    modalTitle.id = 'uc21-modal-title';
    const modalSubtitle = el('p', '', 'text-xs text-slate-500 mt-0.5');
    modalTitleWrap.append(modalTitle, modalSubtitle);
    const modalCloseBtn = el('button', undefined, 'h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 grid place-items-center cursor-pointer');
    modalCloseBtn.type = 'button';
    modalCloseBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    modalCloseBtn.append(iconEl('x', 'h-4 w-4'));
    modalHeader.append(modalTitleWrap, modalCloseBtn);

    const form = el('form', undefined, 'p-5 space-y-4 overflow-y-auto');
    form.noValidate = true;

    const topGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3.5');

    const typeFieldWrap = el('div');
    const fTypeLabel = el('label', 'Loại danh mục ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fTypeLabel.htmlFor = 'uc21-f-type';
    fTypeLabel.append(el('span', '*', 'text-rose-600'));
    const fType = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    fType.id = 'uc21-f-type';
    fType.name = 'type';
    fType.required = true;
    [
      ['SPORT', 'Môn thể thao'],
      ['SURFACE', 'Mặt sân'],
      ['AMENITY', 'Tiện ích'],
      ['HOLIDAY', 'Ngày lễ'],
      ['SLOT_TEMPLATE', 'Khung giờ mẫu']
    ].forEach(([val, label]) => {
      const opt = el('option', label);
      opt.value = val;
      fType.append(opt);
    });
    const fTypeHint = el('p', 'Không thể thay đổi loại sau khi tạo.', 'hidden text-[11px] text-slate-500 mt-1');
    typeFieldWrap.append(fTypeLabel, fType, fTypeHint);

    const codeFieldWrap = el('div');
    const fCodeLabel = el('label', 'Mã ký hiệu ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fCodeLabel.htmlFor = 'uc21-f-code';
    fCodeLabel.append(el('span', '*', 'text-rose-600'));
    const fCode = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm font-mono uppercase outline-none focus:border-emerald-600 read-only:bg-slate-100 read-only:text-slate-500 read-only:cursor-not-allowed');
    fCode.id = 'uc21-f-code';
    fCode.name = 'code';
    fCode.type = 'text';
    fCode.maxLength = 64;
    fCode.placeholder = 'VD: PICKLEBALL';
    fCode.required = true;
    const fCodeHint = el('p', '1–64 ký tự: chữ không dấu, số, _ hoặc -.', 'text-[11px] text-slate-500 mt-1');
    codeFieldWrap.append(fCodeLabel, fCode, fCodeHint);
    topGrid.append(typeFieldWrap, codeFieldWrap);

    const nameFieldWrap = el('div');
    const fNameLabel = el('label', 'Tên hiển thị ', 'block text-xs font-semibold text-slate-700 mb-1.5');
    fNameLabel.htmlFor = 'uc21-f-name';
    fNameLabel.append(el('span', '*', 'text-rose-600'));
    const fName = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    fName.id = 'uc21-f-name';
    fName.name = 'name';
    fName.type = 'text';
    fName.maxLength = 150;
    fName.placeholder = 'VD: Bóng đá 5 người';
    fName.required = true;
    nameFieldWrap.append(fNameLabel, fName);

    const activeWrap = el('div');
    activeWrap.append(el('span', 'Trạng thái áp dụng', 'block text-xs font-semibold text-slate-700 mb-1.5'));
    const activeGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-2.5');
    const makeRadio = (val, text, checked) => {
      const lbl = el('label', undefined, 'flex items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 py-2.5 cursor-pointer hover:border-emerald-600 transition');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'active';
      radio.value = val;
      radio.checked = checked;
      radio.className = 'accent-emerald-600';
      lbl.append(radio, el('span', text, 'text-sm font-medium text-slate-900'));
      return lbl;
    };
    activeGrid.append(makeRadio('true', 'Đang áp dụng', true), makeRadio('false', 'Ngừng áp dụng', false));
    activeWrap.append(activeGrid);

    // Dynamic meta panel
    const metaBox = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3');
    const metaBoxHead = el('div', undefined, 'flex items-center justify-between');
    metaBoxHead.append(el('span', 'Quy định theo loại', 'text-xs font-bold uppercase tracking-wider text-slate-600'));
    const fMetaTypeBadge = el('span', 'Môn thể thao', 'text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5');
    metaBoxHead.append(fMetaTypeBadge);

    // SPORT panel
    const metaSportPanel = el('div', undefined, 'space-y-1.5');
    const fSportMaxLbl = el('label', 'Số người chơi mặc định / sân', 'block text-xs font-semibold text-slate-700');
    fSportMaxLbl.htmlFor = 'uc21-f-max-players';
    const fDefaultMaxPlayers = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    fDefaultMaxPlayers.id = 'uc21-f-max-players';
    fDefaultMaxPlayers.name = 'defaultMaxPlayers';
    fDefaultMaxPlayers.type = 'number';
    fDefaultMaxPlayers.min = '1';
    fDefaultMaxPlayers.step = '1';
    fDefaultMaxPlayers.placeholder = 'VD: 10';
    metaSportPanel.append(fSportMaxLbl, fDefaultMaxPlayers, el('p', 'Gợi ý sức chứa mặc định khi tạo sân mới cho môn này.', 'text-[11px] text-slate-500'));

    // HOLIDAY panel
    const metaHolidayPanel = el('div', undefined, 'hidden space-y-1.5');
    const fHolidayLbl = el('label', 'Ngày lễ áp dụng ', 'block text-xs font-semibold text-slate-700');
    fHolidayLbl.htmlFor = 'uc21-f-holiday-date';
    fHolidayLbl.append(el('span', '*', 'text-rose-600'));
    const fHolidayDate = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    fHolidayDate.id = 'uc21-f-holiday-date';
    fHolidayDate.name = 'holidayDate';
    fHolidayDate.type = 'date';
    metaHolidayPanel.append(fHolidayLbl, fHolidayDate, el('p', 'Hệ thống dùng ngày này để áp dụng bảng giá ngày lễ.', 'text-[11px] text-slate-500'));

    // SLOT_TEMPLATE panel
    const metaSlotPanel = el('div', undefined, 'hidden grid grid-cols-1 sm:grid-cols-3 gap-3');
    const makeSlotInput = (id, name, labelText, type, extra = {}) => {
      const col = el('div');
      const lbl = el('label', labelText, 'block text-xs font-semibold text-slate-700 mb-1');
      lbl.htmlFor = id;
      const inp = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
      inp.id = id;
      inp.name = name;
      inp.type = type;
      Object.entries(extra).forEach(([k, v]) => { inp[k] = v; });
      col.append(lbl, inp);
      return { col, inp };
    };
    const slotOpenObj = makeSlotInput('uc21-f-slot-open', 'slotOpen', 'Giờ mở cửa', 'time');
    const slotCloseObj = makeSlotInput('uc21-f-slot-close', 'slotClose', 'Giờ đóng cửa', 'time');
    const slotMinsObj = makeSlotInput('uc21-f-slot-minutes', 'slotMinutes', 'Phút / khung', 'number', { min: '1', step: '1', placeholder: '60' });
    metaSlotPanel.append(slotOpenObj.col, slotCloseObj.col, slotMinsObj.col);

    // SURFACE / AMENITY panel
    const metaNonePanel = el('div', 'Loại danh mục này không yêu cầu thông số quy định bổ sung.', 'hidden text-xs text-slate-600');

    const preservedMetaNote = el('p', '', 'hidden text-[11px] text-slate-500 border-t border-slate-200 pt-2');
    metaBox.append(metaBoxHead, metaSportPanel, metaHolidayPanel, metaSlotPanel, metaNonePanel, preservedMetaNote);

    const formError = el('div', '', 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700');
    formError.setAttribute('role', 'alert');

    const modalFooter = el('div', undefined, 'pt-2 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2');
    const modalCancelBtn = el('button', 'Hủy', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    modalCancelBtn.type = 'button';
    const modalSaveBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    modalSaveBtn.type = 'submit';
    const modalSaveLabel = el('span', 'Lưu danh mục');
    modalSaveBtn.append(iconEl('check', 'h-4 w-4'), modalSaveLabel);
    modalFooter.append(modalCancelBtn, modalSaveBtn);

    form.append(topGrid, nameFieldWrap, activeWrap, metaBox, formError, modalFooter);
    modalCard.append(modalHeader, form);
    modal.append(modalCard);

    // Toggle Active Confirmation Modal
    const toggleModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    toggleModal.setAttribute('role', 'dialog');
    toggleModal.setAttribute('aria-modal', 'true');
    toggleModal.setAttribute('aria-labelledby', 'uc21-toggle-title');

    const toggleCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const toggleBody = el('div', undefined, 'flex items-start gap-3');
    const toggleIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    toggleIconWrap.append(iconEl('power', 'h-5 w-5'));
    const toggleTextWrap = el('div', undefined, 'space-y-1 min-w-0');
    const toggleTitle = el('h3', 'Xác nhận thay đổi trạng thái', 'text-base font-bold text-slate-900');
    toggleTitle.id = 'uc21-toggle-title';
    const toggleDesc = el('p', '', 'text-xs sm:text-sm text-slate-600 break-words');
    toggleTextWrap.append(toggleTitle, toggleDesc);
    toggleBody.append(toggleIconWrap, toggleTextWrap);

    const toggleError = el('div', '', 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700');
    toggleError.setAttribute('role', 'alert');

    const toggleFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2');
    const toggleCancelBtn = el('button', 'Hủy', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    toggleCancelBtn.type = 'button';
    const toggleConfirmBtn = el('button', 'Xác nhận', 'inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    toggleConfirmBtn.type = 'button';
    toggleFooter.append(toggleCancelBtn, toggleConfirmBtn);
    toggleCard.append(toggleBody, toggleError, toggleFooter);
    toggleModal.append(toggleCard);

    wrapper.append(headerRow, typeTabsWrap, filterGrid, metaBar, loadingState, errorState, emptyState, dataRegion, modal, toggleModal);
    content.append(wrapper);

    function renderTypeTabs() {
      const entries = [
        ['', 'Tất cả'],
        ['SPORT', 'Môn thể thao'],
        ['SURFACE', 'Mặt sân'],
        ['AMENITY', 'Tiện ích'],
        ['HOLIDAY', 'Ngày lễ'],
        ['SLOT_TEMPLATE', 'Khung giờ mẫu']
      ];
      const current = typeFilter.value || '';
      typeTabsWrap.replaceChildren();
      entries.forEach(([val, label]) => {
        const isActive = current === val;
        const btn = el('button', label, `inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
          isActive ? 'bg-emerald-600 text-white shadow-sm' : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
        }`);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          if (typeFilter.value === val) return;
          typeFilter.value = val;
          currentPage = 1;
          showNotice('');
          loadCategories();
        });
        typeTabsWrap.append(btn);
      });
    }

    function showNotice(message, isError = false) {
      if (!message) {
        noticeEl.className = 'hidden rounded-xl px-3 py-1.5 font-medium';
        noticeEl.textContent = '';
        return;
      }
      noticeEl.textContent = message;
      noticeEl.className = isError
        ? 'rounded-xl px-3 py-1.5 font-medium text-xs bg-rose-50 text-rose-700 border border-rose-200'
        : 'rounded-xl px-3 py-1.5 font-medium text-xs bg-emerald-50 text-emerald-700 border border-emerald-200';
    }

    function createTypeBadge(type) {
      const info = TYPE_META[type] || { label: type, badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' };
      return el('span', info.label, `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${info.badgeCls}`);
    }

    function createStatusBadge(active) {
      const wrap = el('span', undefined, `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
      }`);
      wrap.append(el('span', undefined, `h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-600' : 'bg-slate-400'}`), document.createTextNode(active ? 'Đang áp dụng' : 'Ngừng áp dụng'));
      return wrap;
    }

    function makeActionButton(label, iconName, cls, onClick) {
      const btn = el('button', undefined, cls);
      btn.type = 'button';
      btn.append(iconEl(iconName, 'h-3.5 w-3.5'), el('span', label));
      btn.addEventListener('click', onClick);
      return btn;
    }

    function filteredRows() {
      const kw = searchInput.value.trim().toLowerCase();
      if (!kw) return items;
      return items.filter(row => [row.code, row.name, row.id].some(val => String(val || '').toLowerCase().includes(kw)));
    }

    function render() {
      loadingState.classList.add('hidden');
      errorState.classList.add('hidden');
      emptyState.classList.add('hidden');
      dataRegion.classList.add('hidden');

      if (viewStatus === 'loading') {
        summaryEl.textContent = 'Đang tải danh mục hệ thống…';
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        summaryEl.textContent = 'Không thể hiển thị dữ liệu';
        errMsgEl.textContent = errorMessage || 'Không tải được danh mục hệ thống. Vui lòng thử lại.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const rows = filteredRows();
      const hasAnyFilter = Boolean(searchInput.value.trim() || typeFilter.value || activeFilter.value);
      renderTypeTabs();

      if (!rows.length) {
        summaryEl.textContent = '0 danh mục phù hợp';
        emptyTitleEl.textContent = hasAnyFilter ? 'Không tìm thấy danh mục phù hợp' : 'Chưa có danh mục nào';
        emptyDescEl.textContent = hasAnyFilter
          ? 'Không có danh mục nào khớp với từ khóa hoặc bộ lọc đã chọn.'
          : 'Hệ thống chưa có danh mục nào. Hãy bấm “Thêm danh mục” để tạo mới.';
        clearFiltersBtn.classList.toggle('hidden', !hasAnyFilter);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
      if (currentPage > totalPages) currentPage = totalPages;
      const startIdx = (currentPage - 1) * PAGE_SIZE;
      const pageRows = rows.slice(startIdx, startIdx + PAGE_SIZE);

      summaryEl.textContent = searchInput.value.trim()
        ? `Hiển thị ${rows.length} / ${items.length} danh mục`
        : `Hiển thị ${rows.length} danh mục`;
      dataRegion.classList.remove('hidden');
      paginationBar.classList.toggle('hidden', totalPages <= 1);
      pageInfoEl.textContent = `Trang ${currentPage} / ${totalPages} (${rows.length} danh mục)`;
      prevPageBtn.disabled = currentPage <= 1;
      nextPageBtn.disabled = currentPage >= totalPages;

      tbody.replaceChildren();
      mobileList.replaceChildren();

      pageRows.forEach(row => {
        // Desktop Row (5 columns: Danh mục [Tên + Mã], Loại, Quy định áp dụng, Trạng thái, Thao tác)
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');

        const nameCodeTd = el('td', undefined, 'py-3.5 px-4 align-middle');
        nameCodeTd.append(
          el('div', row.name, 'font-semibold text-slate-900 break-words'),
          el('div', row.code, 'text-xs font-mono text-slate-400 mt-0.5')
        );

        const typeTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        typeTd.append(createTypeBadge(row.type));

        const ruleTd = el('td', formatRule(row), 'py-3.5 px-4 align-middle text-xs text-slate-600');

        const statusTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        statusTd.append(createStatusBadge(row.active));

        const actionTd = el('td', undefined, 'py-3.5 px-4 align-middle text-right whitespace-nowrap');
        const actionGroup = el('div', undefined, 'inline-flex items-center justify-end gap-1.5');
        actionGroup.append(
          makeActionButton('Sửa', 'pencil', 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition', () => openEditModal(row)),
          makeActionButton(
            row.active ? 'Ngừng áp dụng' : 'Áp dụng lại',
            row.active ? 'ban' : 'rotate-ccw',
            row.active
              ? 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:border-rose-300 hover:bg-rose-50 cursor-pointer transition'
              : 'inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer transition',
            () => openToggleModal(row)
          )
        );
        actionTd.append(actionGroup);

        tr.append(nameCodeTd, typeTd, ruleTd, statusTd, actionTd);
        tbody.append(tr);

        // Mobile Card
        const card = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'space-y-1 min-w-0');
        topLeft.append(
          el('div', row.name, 'font-bold text-sm text-slate-900 break-words'),
          el('div', row.code, 'font-mono text-[11px] font-semibold text-slate-500 break-all')
        );
        top.append(topLeft, createStatusBadge(row.active));

        const metaRow = el('div', undefined, 'flex flex-wrap items-center gap-2 text-xs text-slate-600');
        metaRow.append(createTypeBadge(row.type), el('span', formatRule(row), 'text-xs text-slate-600'));

        const btnRow = el('div', undefined, 'flex items-center gap-2 pt-2 border-t border-slate-100');
        btnRow.append(
          makeActionButton('Sửa', 'pencil', 'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer', () => openEditModal(row)),
          makeActionButton(
            row.active ? 'Ngừng áp dụng' : 'Bật lại',
            row.active ? 'ban' : 'rotate-ccw',
            row.active
              ? 'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer'
              : 'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer',
            () => openToggleModal(row)
          )
        );
        card.append(top, metaRow, btnRow);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function syncMetaPanel() {
      const selectedType = editingRow ? editingRow.type : fType.value;
      fMetaTypeBadge.textContent = TYPE_META[selectedType]?.label || selectedType;
      metaSportPanel.classList.toggle('hidden', selectedType !== 'SPORT');
      metaHolidayPanel.classList.toggle('hidden', selectedType !== 'HOLIDAY');
      metaSlotPanel.classList.toggle('hidden', selectedType !== 'SLOT_TEMPLATE');
      metaNonePanel.classList.toggle('hidden', !['SURFACE', 'AMENITY'].includes(selectedType));
    }

    function openEditModal(row = null) {
      lastFocused = document.activeElement;
      editingRow = row;
      const isEdit = Boolean(row);
      formError.classList.add('hidden');
      formError.textContent = '';

      modalTitle.textContent = isEdit ? `Chỉnh sửa danh mục · ${row.code}` : 'Thêm danh mục mới';
      modalSubtitle.textContent = isEdit
        ? 'Loại và mã danh mục được giữ cố định sau khi tạo.'
        : 'Chọn loại danh mục phù hợp để nhập các thông số quy định tương ứng.';

      fType.value = row ? row.type : 'SPORT';
      fType.disabled = isEdit;
      fTypeHint.classList.toggle('hidden', !isEdit);

      fCode.value = row ? row.code : '';
      fCode.readOnly = isEdit;
      fCodeHint.textContent = isEdit
        ? 'Mã danh mục cố định, không thể chỉnh sửa.'
        : '1–64 ký tự: chữ không dấu, số, _ hoặc -.';

      fName.value = row ? row.name : '';
      const activeVal = row ? String(Boolean(row.active)) : 'true';
      form.querySelector(`input[name="active"][value="${activeVal}"]`).checked = true;

      const m = row?.meta || {};
      fDefaultMaxPlayers.value = m.defaultMaxPlayers ?? '';
      fHolidayDate.value = m.date ?? '';
      slotOpenObj.inp.value = m.open ?? (isEdit ? '' : '05:00');
      slotCloseObj.inp.value = m.close ?? (isEdit ? '' : '22:00');
      slotMinsObj.inp.value = m.slotMinutes ?? (isEdit ? '' : '60');

      const extraKeys = Object.keys(m).filter(k => !KNOWN_META_KEYS.has(k));
      if (extraKeys.length) {
        preservedMetaNote.textContent = `Các cấu hình mở rộng có sẵn (${extraKeys.join(', ')}) sẽ được giữ nguyên khi lưu.`;
        preservedMetaNote.classList.remove('hidden');
      } else {
        preservedMetaNote.classList.add('hidden');
        preservedMetaNote.textContent = '';
      }

      syncMetaPanel();
      modal.classList.remove('hidden');
      refreshIcons();
      (isEdit ? fName : fCode).focus();
    }

    function closeEditModal() {
      if (savingForm) return;
      modal.classList.add('hidden');
      editingRow = null;
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    }

    function openToggleModal(row) {
      lastFocused = document.activeElement;
      toggleTarget = row;
      toggleError.classList.add('hidden');
      toggleError.textContent = '';
      const willEnable = !row.active;
      toggleTitle.textContent = willEnable ? 'Bật lại danh mục' : 'Ngừng áp dụng danh mục';
      toggleDesc.textContent = willEnable
        ? `Bạn muốn bật lại "${row.name}" (${row.code}) để hiển thị trở lại trong hệ thống?`
        : `Bạn muốn ngừng áp dụng "${row.name}" (${row.code})? Danh mục vẫn được giữ lại để tra cứu và có thể bật lại sau.`;
      toggleConfirmBtn.textContent = willEnable ? 'Bật lại' : 'Ngừng áp dụng';
      toggleModal.classList.remove('hidden');
      refreshIcons();
      toggleConfirmBtn.focus();
    }

    function closeToggleModal() {
      if (savingToggle) return;
      toggleModal.classList.add('hidden');
      toggleTarget = null;
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    }

    async function loadCategories() {
      fetchController?.abort();
      fetchController = new AbortController();
      const signal = abortSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([abortSignal, fetchController.signal])
        : fetchController.signal;

      const reqId = ++requestNumber;
      viewStatus = 'loading';
      errorMessage = '';
      render();

      try {
        const query = SB.query({
          type: typeFilter.value || null,
          active: activeFilter.value || null
        });
        const response = await SB.request(`/admin/categories${query}`, { signal });
        if (mountGeneration !== state.generation || reqId !== requestNumber) return;
        items = Array.isArray(response.data) ? response.data : [];
        viewStatus = 'ready';
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== requestNumber) return;
        viewStatus = 'error';
        errorMessage = error.message || 'Không tải được danh mục hệ thống.';
        render();
      }
    }

    function showFormError(message, focusEl = null) {
      formError.textContent = message;
      formError.classList.remove('hidden');
      if (focusEl) focusEl.focus();
    }

    function buildPayload() {
      const type = editingRow ? editingRow.type : String(fType.value || '').trim().toUpperCase();
      if (!TYPES.includes(type)) {
        showFormError('Loại danh mục không hợp lệ.', fType);
        return null;
      }

      const rawCode = editingRow ? editingRow.code : fCode.value;
      const code = String(rawCode || '').trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(code)) {
        showFormError('Mã cần 1–64 ký tự chữ không dấu, số, gạch dưới hoặc gạch ngang.', editingRow ? null : fCode);
        return null;
      }

      const name = fName.value.trim();
      if (!name || name.length > 150) {
        showFormError('Tên hiển thị cần từ 1 đến 150 ký tự.', fName);
        return null;
      }

      const activeRadio = form.querySelector('input[name="active"]:checked');
      const active = activeRadio ? activeRadio.value === 'true' : true;
      const meta = cloneMeta(editingRow?.meta);

      if (type === 'SPORT') {
        const rawMax = fDefaultMaxPlayers.value.trim();
        if (rawMax !== '') {
          if (!/^[0-9]+$/.test(rawMax) || Number(rawMax) < 1 || !Number.isSafeInteger(Number(rawMax))) {
            showFormError('Số người chơi mặc định phải là số nguyên dương.', fDefaultMaxPlayers);
            return null;
          }
          meta.defaultMaxPlayers = Number(rawMax);
        } else {
          delete meta.defaultMaxPlayers;
        }
      } else if (type === 'HOLIDAY') {
        const dateVal = fHolidayDate.value.trim();
        if (!isValidIsoDate(dateVal)) {
          showFormError('Ngày lễ cần chọn đúng ngày hợp lệ theo định dạng yyyy-MM-dd.', fHolidayDate);
          return null;
        }
        meta.date = dateVal;
      } else if (type === 'SLOT_TEMPLATE') {
        const openVal = slotOpenObj.inp.value.trim();
        const closeVal = slotCloseObj.inp.value.trim();
        const minsVal = slotMinsObj.inp.value.trim();
        if (openVal && closeVal && openVal >= closeVal) {
          showFormError('Giờ đóng cửa phải sau giờ mở cửa.', slotCloseObj.inp);
          return null;
        }
        if (openVal) meta.open = openVal; else delete meta.open;
        if (closeVal) meta.close = closeVal; else delete meta.close;
        if (minsVal !== '') {
          if (!/^[0-9]+$/.test(minsVal) || Number(minsVal) < 1 || !Number.isSafeInteger(Number(minsVal))) {
            showFormError('Thời lượng mỗi khung phải là số phút nguyên dương.', slotMinsObj.inp);
            return null;
          }
          meta.slotMinutes = Number(minsVal);
        } else {
          delete meta.slotMinutes;
        }
      }

      return { type, code, name, active, meta };
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (savingForm) return;
      formError.classList.add('hidden');
      formError.textContent = '';

      const payload = buildPayload();
      if (!payload) return;

      savingForm = true;
      modalSaveBtn.disabled = true;
      modalCancelBtn.disabled = true;
      modalSaveLabel.textContent = 'Đang lưu…';

      try {
        const isEdit = Boolean(editingRow);
        const path = isEdit ? `/admin/categories/${enc(editingRow.id)}` : '/admin/categories';
        const result = await SB.request(path, {
          method: isEdit ? 'PUT' : 'POST',
          body: payload
        });
        if (mountGeneration !== state.generation) return;
        savingForm = false;
        closeEditModal();
        showNotice(result.message || (isEdit ? 'Đã cập nhật danh mục.' : 'Đã tạo danh mục.'));
        await loadCategories();
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        showFormError(error.message || 'Không lưu được danh mục. Vui lòng thử lại.', error.code === 'CATEGORY_ALREADY_EXISTS' && !editingRow ? fCode : null);
      } finally {
        savingForm = false;
        modalSaveBtn.disabled = false;
        modalCancelBtn.disabled = false;
        modalSaveLabel.textContent = 'Lưu danh mục';
      }
    });

    toggleConfirmBtn.addEventListener('click', async () => {
      if (!toggleTarget || savingToggle) return;
      toggleError.classList.add('hidden');
      toggleError.textContent = '';

      savingToggle = true;
      toggleConfirmBtn.disabled = true;
      toggleCancelBtn.disabled = true;
      const target = toggleTarget;
      const originalLabel = toggleConfirmBtn.textContent;
      toggleConfirmBtn.textContent = 'Đang lưu…';

      try {
        const body = {
          type: target.type,
          code: target.code,
          name: target.name,
          active: !target.active,
          meta: cloneMeta(target.meta)
        };
        const result = await SB.request(`/admin/categories/${enc(target.id)}`, {
          method: 'PUT',
          body
        });
        if (mountGeneration !== state.generation) return;
        savingToggle = false;
        closeToggleModal();
        showNotice(result.message || 'Đã cập nhật trạng thái áp dụng.');
        await loadCategories();
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        toggleError.textContent = error.message || 'Không cập nhật được trạng thái danh mục.';
        toggleError.classList.remove('hidden');
      } finally {
        savingToggle = false;
        toggleConfirmBtn.disabled = false;
        toggleCancelBtn.disabled = false;
        toggleConfirmBtn.textContent = originalLabel;
      }
    });

    // Event bindings (scoped cleanly; keydown bound to abortSignal so tab switches never leak listeners)
    fType.addEventListener('change', syncMetaPanel);
    createBtn.addEventListener('click', () => openEditModal(null));
    emptyAddBtn.addEventListener('click', () => openEditModal(null));
    reloadBtn.addEventListener('click', () => { showNotice(''); loadCategories(); });
    retryBtn.addEventListener('click', () => { showNotice(''); loadCategories(); });
    modalCloseBtn.addEventListener('click', closeEditModal);
    modalCancelBtn.addEventListener('click', closeEditModal);
    toggleCancelBtn.addEventListener('click', closeToggleModal);

    modal.addEventListener('click', event => { if (event.target === modal) closeEditModal(); });
    toggleModal.addEventListener('click', event => { if (event.target === toggleModal) closeToggleModal(); });

    searchInput.addEventListener('input', () => {
      currentPage = 1;
      if (viewStatus === 'ready') render();
    });
    typeFilter.addEventListener('change', () => {
      currentPage = 1;
      showNotice('');
      loadCategories();
    });
    activeFilter.addEventListener('change', () => {
      currentPage = 1;
      showNotice('');
      loadCategories();
    });
    prevPageBtn.addEventListener('click', () => {
      if (currentPage > 1) { currentPage--; render(); }
    });
    nextPageBtn.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(filteredRows().length / PAGE_SIZE));
      if (currentPage < totalPages) { currentPage++; render(); }
    });
    clearFiltersBtn.addEventListener('click', () => {
      const hadServerFilter = Boolean(typeFilter.value || activeFilter.value);
      searchInput.value = '';
      typeFilter.value = '';
      activeFilter.value = '';
      currentPage = 1;
      if (hadServerFilter) loadCategories();
      else render();
    });

    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!toggleModal.classList.contains('hidden')) closeToggleModal();
      else if (!modal.classList.contains('hidden')) closeEditModal();
    }, abortSignal ? { signal: abortSignal } : undefined);

    await loadCategories();
  }

  window.SBCategories = { mount };
})();
