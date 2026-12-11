/* UC22 — Quản lý khách hàng (STAFF / OWNER / ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const PAGE_SIZE = 20;
  const FAC_PAGE_SIZE = 100;
  const MAX_FAC_PAGES = 50;
  const DEFAULT_NOTES_LIMIT = 20;
  const MAX_NOTES_LIMIT = 100;
  const DEFAULT_WRITE_TIMEOUT_MS = 15000;
  const VALID_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

  const RESTRICTION_META = {
    NONE: { label: 'Không hạn chế', cls: 'bg-slate-100 text-slate-700' },
    BLOCK_ONLINE: { label: 'Chặn đặt trực tuyến', cls: 'bg-amber-50 text-amber-800 border border-amber-200' },
    FULL_PREPAY: { label: 'Trả trước toàn bộ', cls: 'bg-rose-50 text-rose-800 border border-rose-200' }
  };

  const vnDateFmt = new Intl.DateTimeFormat('vi-VN', {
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

  function formatVnTime(isoStr) {
    if (!isoStr) return '—';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return '—';
    return vnDateFmt.format(new Date(ms));
  }

  function isPartialAuditWarning(message) {
    return /chưa ghi đủ/i.test(String(message || ''));
  }

  function isUnchangedRestrictionMessage(message) {
    return /không thay đổi/i.test(String(message || ''));
  }

  function restrictionBadge(mode) {
    const meta = RESTRICTION_META[mode] || RESTRICTION_META.NONE;
    return el('span', meta.label, `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${meta.cls}`);
  }

  function mergeSignals(...signals) {
    const active = signals.filter(Boolean);
    if (!active.length) return undefined;
    if (active.length === 1) return active[0];
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
      return AbortSignal.any(active);
    }
    const relay = new AbortController();
    const onAbort = () => relay.abort();
    for (const sig of active) {
      if (sig.aborted) {
        relay.abort();
        return relay.signal;
      }
      sig.addEventListener('abort', onAbort, { once: true });
    }
    return relay.signal;
  }

  function trapModalTab(modalEl, event) {
    if (event.key !== 'Tab' || modalEl.classList.contains('hidden')) return;
    const focusables = [...modalEl.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      .filter(n => n.offsetParent !== null || n === document.activeElement);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const mountSignal = state.controller?.signal;
    const role = SB.me?.role || '';
    const isStaffRole = role === 'STAFF';
    const isManagerRole = role === 'OWNER' || role === 'ADMIN';

    let facilities = [];
    let facilitiesError = '';
    let selectedFacilityId = state.facility || '';

    let page = 0;
    let totalElements = 0;
    let totalPages = 0;
    let items = [];
    let appliedKeyword = '';
    let viewStatus = selectedFacilityId ? 'loading' : 'no-facility'; // no-facility | loading | ready | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';

    let openedCustomer = null;
    let openedNotes = [];
    let notesTotalElements = 0;
    let notesLimit = DEFAULT_NOTES_LIMIT;
    let loadingDetail = false;
    let detailLoadError = '';
    let loadingNotes = false;
    let notesLoadError = '';

    let savingNote = false;
    let savingRestriction = false;
    let pendingRestrictMode = null;
    let pendingDiscardAction = null;
    let lastFocused = null;

    let facilityRequestNumber = 0;
    let facilityController = null;
    let listRequestNumber = 0;
    let listController = null;
    let detailRequestNumber = 0;
    let detailController = null;
    let notesRequestNumber = 0;
    let notesController = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-5 min-w-0 w-full');

    // 1. Tiêu đề + Phạm vi + Tải lại
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const titleEl = el('h2', 'Quản lý khách hàng', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight');
    titleEl.id = 'uc22-page-title';
    const scopeBadge = el('span', '', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    titleTop.append(titleEl, scopeBadge);
    const descEl = el('p', 'Tra cứu khách đã từng đặt sân tại cơ sở, theo dõi số lần vắng mặt, thêm ghi chú phục vụ và cập nhật hạn chế đặt sân.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));
    headerActions.append(reloadBtn);
    headerRow.append(titleBox, headerActions);

    // 2. Bộ chọn cơ sở (OWNER/ADMIN dùng danh sách quản trị; STAFF dùng ô mã cơ sở được phân công)
    const scopePanel = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-2.5');

    // Khung chọn cơ sở cho OWNER / ADMIN
    const mgrScopeRow = el('div', undefined, 'hidden grid grid-cols-1 lg:grid-cols-12 gap-3 items-end');
    const facCol = el('div', undefined, 'lg:col-span-6');
    const facLbl = el('label', 'Cơ sở quản lý khách', 'block text-xs font-semibold text-slate-700 mb-1.5');
    facLbl.htmlFor = 'uc22-facility-select';
    const facSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    facSelect.id = 'uc22-facility-select';
    facSelect.name = 'facilityId';
    facCol.append(facLbl, facSelect);
    const facMeta = el('div', undefined, 'lg:col-span-6 flex flex-wrap items-center gap-2 text-xs text-slate-600 pb-0.5');
    mgrScopeRow.append(facCol, facMeta);

    const facErrorBanner = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-2');
    facErrorBanner.setAttribute('role', 'alert');
    const facErrorText = el('span', '');
    const facRetryBtn = el('button', 'Tải lại cơ sở', 'inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    facRetryBtn.type = 'button';
    facErrorBanner.append(facErrorText, facRetryBtn);

    // Khung nhập mã cơ sở được phân công cho STAFF (không gọi /owner/facilities hay API công khai)
    const staffScopeForm = el('form', undefined, 'hidden space-y-2');
    staffScopeForm.noValidate = true;
    const staffScopeGrid = el('div', undefined, 'flex flex-col sm:flex-row sm:items-end gap-2.5');
    const staffInpCol = el('div', undefined, 'flex-1 min-w-0 max-w-md');
    const staffFacLbl = el('label', 'Mã cơ sở được phân công', 'block text-xs font-semibold text-slate-700 mb-1.5');
    staffFacLbl.htmlFor = 'uc22-staff-facility-input';
    const staffFacInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100');
    staffFacInput.id = 'uc22-staff-facility-input';
    staffFacInput.name = 'staffFacilityId';
    staffFacInput.type = 'text';
    staffFacInput.maxLength = 128;
    staffFacInput.placeholder = 'Nhập mã cơ sở bạn được phân công…';
    staffInpCol.append(staffFacLbl, staffFacInput);
    const staffOpenBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white shrink-0 transition cursor-pointer');
    staffOpenBtn.type = 'submit';
    staffOpenBtn.id = 'uc22-staff-open-btn';
    staffOpenBtn.append(iconEl('folder-open', 'h-4 w-4'), el('span', 'Mở danh sách khách'));
    const staffActiveBadgeWrap = el('div', undefined, 'flex items-center pb-1');
    staffScopeGrid.append(staffInpCol, staffOpenBtn, staffActiveBadgeWrap);
    const staffScopeErr = el('p', '', 'hidden text-xs font-medium text-rose-700');
    staffScopeErr.setAttribute('role', 'alert');
    staffScopeForm.append(staffScopeGrid, staffScopeErr, el('p', 'Quyền truy cập cơ sở được máy chủ kiểm tra theo tài khoản nhân viên khi mở danh sách khách.', 'text-[11px] text-slate-500'));

    const inactiveFacBanner = el('div', undefined, 'hidden rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-700 flex items-center gap-2');
    inactiveFacBanner.setAttribute('role', 'status');
    inactiveFacBanner.append(iconEl('info', 'h-3.5 w-3.5 text-slate-500 shrink-0'), el('span', 'Cơ sở đang ngừng hoạt động — bạn vẫn có thể tra cứu khách cũ, thêm ghi chú và cập nhật hạn chế đặt sân.'));

    scopePanel.append(mgrScopeRow, facErrorBanner, staffScopeForm, inactiveFacBanner);

    // Thông báo thao tác chung
    const noticeEl = el('div', '', 'hidden rounded-xl px-4 py-2.5 text-xs font-medium');
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');

    // Hướng dẫn chưa chọn cơ sở
    const needFacState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-3');
    const needFacIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center');
    needFacIcon.append(iconEl('users', 'h-6 w-6'));
    const needFacTitle = el('h3', 'Chọn cơ sở trước khi tra cứu khách hàng', 'text-base font-bold text-slate-900');
    const needFacDesc = el('p', 'Danh sách chỉ hiển thị khách hàng chưa bị xóa và đã từng có ít nhất một đơn đặt tại cơ sở được chọn.', 'text-xs sm:text-sm text-slate-600 max-w-lg mx-auto');
    const quickPickBox = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    needFacState.append(needFacIcon, needFacTitle, needFacDesc, quickPickBox);

    // 3. Form tìm kiếm theo tên hoặc SĐT
    const searchForm = el('form', undefined, 'hidden space-y-2');
    searchForm.noValidate = true;
    const searchRow = el('div', undefined, 'flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end');
    const kwCol = el('div', undefined, 'flex-1 min-w-0');
    const kwLbl = el('label', 'Tìm theo họ tên hoặc số điện thoại', 'block text-xs font-semibold text-slate-700 mb-1.5');
    kwLbl.htmlFor = 'uc22-keyword';
    const kwWrap = el('div', undefined, 'relative');
    const kwIco = iconEl('search', 'h-4 w-4 text-slate-400');
    kwIco.className = 'absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none inline-flex';
    const kwInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pr-3.5 pl-10 text-sm outline-none focus:border-emerald-600');
    kwInput.id = 'uc22-keyword';
    kwInput.name = 'keyword';
    kwInput.type = 'search';
    kwInput.maxLength = 100;
    kwInput.placeholder = 'Nhập họ tên khách hoặc số điện thoại…';
    kwWrap.append(kwIco, kwInput);
    kwCol.append(kwLbl, kwWrap);

    const searchBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white shrink-0 transition cursor-pointer');
    searchBtn.type = 'submit';
    searchBtn.append(iconEl('search', 'h-4 w-4'), el('span', 'Tìm kiếm'));
    const clearSearchBtn = el('button', undefined, 'hidden inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 shrink-0 transition cursor-pointer');
    clearSearchBtn.type = 'button';
    clearSearchBtn.append(iconEl('x', 'h-4 w-4'), el('span', 'Xóa tìm'));
    searchRow.append(kwCol, searchBtn, clearSearchBtn);
    searchForm.append(searchRow, el('p', 'Chỉ hiển thị khách đã có ít nhất một đơn đặt tại cơ sở đang chọn (không phải toàn bộ tài khoản hệ thống).', 'text-[11px] text-slate-500'));

    // Trạng thái đang tải
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.setAttribute('aria-live', 'polite');
    const loadingHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách khách hàng của cơ sở…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-5 space-y-3 bg-white');
    ['w-1/3', 'w-full', 'w-11/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Không có quyền
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.setAttribute('role', 'alert');
    const forbidIcon = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIcon.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền quản lý khách hàng', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    forbiddenState.append(forbidIcon, forbidTitle, forbidDesc);

    // Lỗi tải danh sách
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIcon = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIcon.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được danh sách khách hàng', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const retryBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 transition cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIcon, errTitle, errDesc, retryBtn);

    // Banner khách không còn trong phạm vi (404 khi mở chi tiết hoặc ghi dữ liệu)
    const outOfScopeBanner = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-start justify-between gap-3 text-xs text-rose-800');
    outOfScopeBanner.setAttribute('role', 'alert');
    const oosLeft = el('div', undefined, 'flex items-start gap-2.5');
    oosLeft.append(iconEl('user-x', 'h-4 w-4 text-rose-600 mt-0.5'));
    const oosTextWrap = el('div');
    const oosTitle = el('div', 'Không tìm thấy khách hàng trong phạm vi cơ sở', 'font-bold text-sm text-rose-900');
    const oosDesc = el('p', '', 'mt-0.5');
    oosTextWrap.append(oosTitle, oosDesc);
    oosLeft.append(oosTextWrap);
    const dismissOosBtn = el('button', 'Đóng', 'text-rose-700 font-semibold hover:underline shrink-0 cursor-pointer');
    dismissOosBtn.type = 'button';
    outOfScopeBanner.append(oosLeft, dismissOosBtn);

    // Rỗng / Không khớp tìm kiếm
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    const emptyIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIcon.append(iconEl('user-search', 'h-6 w-6'));
    const emptyTitle = el('h3', 'Chưa có khách hàng tại cơ sở', 'text-base font-bold text-slate-900');
    const emptyDesc = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyClearBtn = el('button', undefined, 'hidden inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    emptyClearBtn.type = 'button';
    emptyClearBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Hiển thị tất cả khách tại cơ sở'));
    emptyState.append(emptyIcon, emptyTitle, emptyDesc, emptyClearBtn);

    // 4. Vùng dữ liệu (Bảng desktop + Thẻ mobile + Phân trang)
    const dataRegion = el('div', undefined, 'hidden space-y-4 min-w-0');
    const summaryRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const summaryEl = el('div', '', 'font-medium');
    summaryRow.append(summaryEl, el('div', 'Nhấn “Xem chi tiết” để xem lịch sử vắng mặt, ghi chú tại cơ sở và hạn chế toàn tài khoản.'));

    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[780px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Mã khách', 'py-3.5 px-4'],
      ['Họ tên', 'py-3.5 px-4'],
      ['Số điện thoại', 'py-3.5 px-4'],
      ['Số lần không đến (toàn tài khoản)', 'py-3.5 px-4'],
      ['Hạn chế hiện tại', 'py-3.5 px-4'],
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
    dataRegion.append(summaryRow, tableWrap, mobileList, pagerBar);

    // 5. Hộp thoại Chi tiết khách hàng (Ghi chú riêng & Hạn chế riêng)
    const detailModal = el('div', undefined, 'hidden fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4');
    detailModal.setAttribute('role', 'dialog');
    detailModal.setAttribute('aria-modal', 'true');
    detailModal.setAttribute('aria-labelledby', 'uc22-detail-title');

    const detailCard = el('div', undefined, 'w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl');
    const detailHead = el('div', undefined, 'px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3');
    const detailHeadWrap = el('div');
    const detailTitle = el('h3', 'Chi tiết khách hàng', 'text-lg font-bold text-slate-900');
    detailTitle.id = 'uc22-detail-title';
    const detailSub = el('p', '', 'text-xs text-slate-500 mt-0.5');
    detailHeadWrap.append(detailTitle, detailSub);
    const detailCloseBtn = el('button', undefined, 'h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 grid place-items-center cursor-pointer');
    detailCloseBtn.type = 'button';
    detailCloseBtn.setAttribute('aria-label', 'Đóng chi tiết khách hàng');
    detailCloseBtn.append(iconEl('x', 'h-4 w-4'));
    detailHead.append(detailHeadWrap, detailCloseBtn);

    const detailLoadingBox = el('div', undefined, 'hidden p-6 space-y-3');
    detailLoadingBox.append(
      el('div', 'Đang tải thông tin mới nhất của khách hàng…', 'text-sm font-medium text-slate-600'),
      el('div', undefined, 'h-16 rounded-xl bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-24 rounded-xl bg-slate-100 animate-pulse')
    );

    const detailErrorBox = el('div', undefined, 'hidden p-6 text-center space-y-3');
    detailErrorBox.setAttribute('role', 'alert');
    const detailErrorMsgEl = el('p', '', 'text-sm text-rose-700');
    const detailRetryBtn = el('button', 'Thử lại', 'inline-flex items-center justify-center rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    detailRetryBtn.type = 'button';
    detailErrorBox.append(el('div', 'Không tải được chi tiết khách hàng', 'font-bold text-rose-900'), detailErrorMsgEl, detailRetryBtn);

    const detailBody = el('div', undefined, 'p-5 space-y-6 overflow-y-auto');

    // 5a. Thông tin tài khoản (chỉ đọc)
    const infoBox = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3');
    const infoTop = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2');
    infoTop.append(el('span', 'Thông tin tài khoản (chỉ đọc)', 'text-xs font-bold uppercase tracking-wider text-slate-500'));
    const accountBadges = el('div', undefined, 'flex flex-wrap items-center gap-1.5');
    infoTop.append(accountBadges);

    const infoGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs');
    const makeInfoTile = (lblTxt, valCls = 'font-bold text-slate-900 break-words', cardCls = 'rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 space-y-0.5', subTxt = '') => {
      const tile = el('div', undefined, cardCls);
      tile.append(el('div', lblTxt, 'text-slate-500 font-medium'));
      const val = el('div', '—', valCls);
      tile.append(val);
      if (subTxt) tile.append(el('div', subTxt, 'text-[11px] text-amber-800'));
      return { tile, val };
    };
    const dIdTile = makeInfoTile('Mã khách', 'font-bold text-slate-900 break-all');
    const dNameTile = makeInfoTile('Họ tên', 'font-bold text-slate-900 break-words');
    const dPhoneTile = makeInfoTile('Số điện thoại', 'font-semibold text-slate-900');
    const dNoShowTile = makeInfoTile('Số lần không đến', 'font-bold text-base text-amber-950', 'rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 space-y-0.5', 'Chỉ số toàn tài khoản (chỉ đọc)');
    infoGrid.append(dIdTile.tile, dNameTile.tile, dPhoneTile.tile, dNoShowTile.tile);
    infoBox.append(infoTop, infoGrid);

    // 5b. Ghi chú phục vụ (lưu riêng)
    const notesCard = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-4');
    const notesHead = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100');
    const notesTitleWrap = el('div');
    const notesScopeDesc = el('p', '', 'text-xs text-slate-500 mt-0.5');
    notesTitleWrap.append(el('h4', 'Ghi chú phục vụ', 'text-sm font-bold text-slate-900 uppercase tracking-wider'), notesScopeDesc);
    const notesMetaBtns = el('div', undefined, 'flex items-center gap-2 shrink-0');
    const notesCountPill = el('span', '', 'inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700');
    const notesLimitBtn = el('button', 'Xem tối đa 100 ghi chú', 'hidden inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
    notesLimitBtn.type = 'button';
    notesMetaBtns.append(notesCountPill, notesLimitBtn);
    notesHead.append(notesTitleWrap, notesMetaBtns);

    const notesListBox = el('div', undefined, 'space-y-2.5 max-h-60 overflow-y-auto pr-1');
    notesListBox.id = 'uc22-notes-list';

    const addNoteForm = el('form', undefined, 'pt-3 border-t border-slate-100 space-y-2.5');
    addNoteForm.noValidate = true;
    addNoteForm.id = 'uc22-note-form';
    const noteLblRow = el('div', undefined, 'flex items-center justify-between gap-2');
    const noteLbl = el('label', 'Thêm ghi chú mới ', 'block text-xs font-semibold text-slate-700');
    noteLbl.htmlFor = 'uc22-note-input';
    noteLbl.append(el('span', '*', 'text-rose-600'));
    const noteCounter = el('span', '0 / 1.000 ký tự', 'text-[11px] text-slate-500');
    noteLblRow.append(noteLbl, noteCounter);

    const noteInput = el('textarea', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2 px-3 text-sm outline-none focus:border-emerald-600 resize-y disabled:bg-slate-100');
    noteInput.id = 'uc22-note-input';
    noteInput.name = 'text';
    noteInput.rows = 3;
    noteInput.maxLength = 1000;
    noteInput.placeholder = 'Nhập thông tin hỗ trợ hoặc lưu ý với khách tại cơ sở…';

    const noteErrorBox = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 space-y-1.5 text-xs text-rose-800');
    noteErrorBox.setAttribute('role', 'alert');
    const noteErrorText = el('div', '');
    const noteCheckReloadBtn = el('button', 'Kiểm tra ghi chú mới nhất', 'hidden inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer');
    noteCheckReloadBtn.type = 'button';
    noteErrorBox.append(noteErrorText, noteCheckReloadBtn);

    const noteStatusBox = el('div', '', 'hidden rounded-xl px-3.5 py-2 text-xs font-medium');
    noteStatusBox.setAttribute('role', 'status');

    const noteFooterRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2');
    noteFooterRow.append(el('span', 'Ghi chú gắn với cơ sở đang chọn; thời gian và người ghi được hệ thống tự ghi nhận.', 'text-[11px] text-slate-500'));
    const saveNoteBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-3.5 py-2 text-xs font-semibold text-white shrink-0 transition cursor-pointer');
    saveNoteBtn.type = 'submit';
    saveNoteBtn.id = 'uc22-save-note-btn';
    const saveNoteLabel = el('span', 'Lưu ghi chú');
    saveNoteBtn.append(iconEl('message-square-plus', 'h-4 w-4'), saveNoteLabel);
    noteFooterRow.append(saveNoteBtn);

    addNoteForm.append(noteLblRow, noteInput, noteErrorBox, noteStatusBox, noteFooterRow);
    notesCard.append(notesHead, notesListBox, addNoteForm);

    // 5c. Khu vực Hạn chế đặt sân (toàn tài khoản, lưu riêng)
    const restrictCard = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-4');
    const restrictHead = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100');
    const restrictTitleWrap = el('div');
    restrictTitleWrap.append(
      el('h4', 'Hạn chế đặt sân', 'text-sm font-bold text-slate-900 uppercase tracking-wider'),
      el('p', 'Thiết lập thủ công khi cần áp dụng biện pháp đặt cọc hoặc tạm chặn đặt trực tuyến.', 'text-xs text-slate-500 mt-0.5')
    );
    const detailRestrictBadgeWrap = el('div');
    restrictHead.append(restrictTitleWrap, detailRestrictBadgeWrap);

    const accountScopeAlert = el('div', undefined, 'rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5');
    const alertCopyWrap = el('div', undefined, 'space-y-0.5');
    const alertDesc = el('p');
    alertDesc.append('Thay đổi tại đây áp dụng cho khách hàng này tại ', el('strong', 'mọi cơ sở'), ' trong hệ thống, không chỉ riêng cơ sở đang chọn. Hạn chế chỉ thay đổi khi bạn xác nhận thủ công (không tự bật theo số lần vắng mặt).');
    alertCopyWrap.append(el('div', 'Lưu ý quan trọng: Hạn chế áp dụng trên TOÀN TÀI KHOẢN khách hàng', 'font-bold'), alertDesc);
    accountScopeAlert.append(iconEl('alert-circle', 'h-4 w-4 text-amber-700 mt-0.5'), alertCopyWrap);

    const restrictForm = el('form', undefined, 'space-y-3');
    restrictForm.noValidate = true;
    restrictForm.id = 'uc22-restriction-form';

    const radioGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-2.5');
    const makeRadioOption = (val, titleTxt, descTxt) => {
      const lbl = el('label', undefined, 'flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-3 cursor-pointer hover:border-emerald-600 transition');
      const r = el('input');
      r.type = 'radio';
      r.name = 'restrictionMode';
      r.value = val;
      r.className = 'mt-0.5 h-4 w-4 accent-emerald-600 shrink-0 cursor-pointer';
      const txt = el('span', undefined, 'text-xs space-y-0.5');
      txt.append(el('span', titleTxt, 'block font-bold text-slate-900'), el('span', descTxt, 'block text-slate-500'));
      lbl.append(r, txt);
      return { lbl, r };
    };
    const rNone = makeRadioOption('NONE', 'Không hạn chế', 'Khách đặt trực tuyến và đặt cọc theo quy định chung.');
    const rBlock = makeRadioOption('BLOCK_ONLINE', 'Chặn đặt trực tuyến', 'Khách không thể tự đặt qua mạng, chỉ hỗ trợ tại quầy.');
    const rPrepay = makeRadioOption('FULL_PREPAY', 'Trả trước toàn bộ', 'Khách phải thanh toán đủ 100% giá trị khi đặt sân.');
    radioGrid.append(rNone.lbl, rBlock.lbl, rPrepay.lbl);

    const restrictSinceLine = el('div', '', 'text-[11px] text-slate-500');

    const restrictErrorBox = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs text-rose-800');
    restrictErrorBox.setAttribute('role', 'alert');
    const restrictErrorTitle = el('div', '', 'font-bold');
    const restrictErrorDetail = el('p', '');
    const restrictReloadBtn = el('button', undefined, 'hidden inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    restrictReloadBtn.type = 'button';
    restrictReloadBtn.append(iconEl('refresh-cw', 'h-3.5 w-3.5'), el('span', 'Tải lại thông tin khách mới nhất'));
    restrictErrorBox.append(restrictErrorTitle, restrictErrorDetail, restrictReloadBtn);

    const restrictStatusBox = el('div', '', 'hidden rounded-xl px-3.5 py-2 text-xs font-medium');
    restrictStatusBox.setAttribute('role', 'status');

    const restrictFooterRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100');
    restrictFooterRow.append(el('span', 'Thao tác này chỉ cập nhật hạn chế đặt sân, không lưu kèm ghi chú ở khung trên.', 'text-[11px] text-slate-500'));
    const openRestrictConfirmBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-3.5 py-2 text-xs font-semibold text-white shrink-0 transition cursor-pointer');
    openRestrictConfirmBtn.type = 'submit';
    openRestrictConfirmBtn.id = 'uc22-restrict-submit-btn';
    openRestrictConfirmBtn.append(iconEl('shield-alert', 'h-4 w-4'), el('span', 'Cập nhật hạn chế'));
    restrictFooterRow.append(openRestrictConfirmBtn);

    restrictForm.append(radioGrid, restrictSinceLine, restrictErrorBox, restrictStatusBox, restrictFooterRow);
    restrictCard.append(restrictHead, accountScopeAlert, restrictForm);

    detailBody.append(infoBox, notesCard, restrictCard);

    const detailFoot = el('div', undefined, 'px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end');
    const detailFooterCloseBtn = el('button', 'Đóng', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
    detailFooterCloseBtn.type = 'button';
    detailFoot.append(detailFooterCloseBtn);

    detailCard.append(detailHead, detailLoadingBox, detailErrorBox, detailBody, detailFoot);
    detailModal.append(detailCard);

    // 6. Hộp thoại Xác nhận thay đổi hạn chế (cảnh báo mọi cơ sở)
    const confirmRestrictModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    confirmRestrictModal.setAttribute('role', 'dialog');
    confirmRestrictModal.setAttribute('aria-modal', 'true');
    confirmRestrictModal.setAttribute('aria-labelledby', 'uc22-confirm-title');

    const confirmCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const confirmBody = el('div', undefined, 'flex items-start gap-3');
    const confirmIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    confirmIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const confirmTextWrap = el('div', undefined, 'space-y-1.5');
    const confirmTitle = el('h3', 'Xác nhận cập nhật hạn chế đặt sân', 'text-base font-bold text-slate-900');
    confirmTitle.id = 'uc22-confirm-title';
    const confirmTargetText = el('p', '', 'text-sm font-semibold text-slate-900');
    const confirmTransitionText = el('p', '', 'text-xs font-medium text-slate-700');
    const confirmWarnBox = el('div', undefined, 'rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900');
    confirmWarnBox.append(el('strong', 'Cảnh báo phạm vi toàn tài khoản: '), 'Hạn chế mới sẽ có hiệu lực với khách hàng này tại ', el('strong', 'mọi cơ sở trong hệ thống'), ', không chỉ riêng cơ sở đang chọn.');
    confirmTextWrap.append(confirmTitle, confirmTargetText, confirmTransitionText, confirmWarnBox);
    confirmBody.append(confirmIconWrap, confirmTextWrap);

    const confirmFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-slate-100');
    const confirmCancelBtn = el('button', 'Quay lại', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-50 cursor-pointer');
    confirmCancelBtn.type = 'button';
    const confirmAcceptBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white cursor-pointer');
    confirmAcceptBtn.type = 'button';
    const confirmAcceptLabel = el('span', 'Đồng ý áp dụng mọi cơ sở');
    confirmAcceptBtn.append(iconEl('check', 'h-4 w-4'), confirmAcceptLabel);
    confirmFooter.append(confirmCancelBtn, confirmAcceptBtn);
    confirmCard.append(confirmBody, confirmFooter);
    confirmRestrictModal.append(confirmCard);

    // Hộp thoại Cảnh báo Bỏ thay đổi chưa lưu
    const discardModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    discardModal.setAttribute('role', 'dialog');
    discardModal.setAttribute('aria-modal', 'true');
    discardModal.setAttribute('aria-labelledby', 'uc22-discard-title');
    const discardCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const discardBody = el('div', undefined, 'flex items-start gap-3');
    const discardIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    discardIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const discardTextWrap = el('div', undefined, 'space-y-1');
    const discardTitle = el('h3', 'Bỏ nội dung chưa lưu?', 'text-base font-bold text-slate-900');
    discardTitle.id = 'uc22-discard-title';
    const discardDesc = el('p', 'Bạn đang có nội dung ghi chú hoặc lựa chọn hạn chế chưa lưu. Nếu tiếp tục, thay đổi vừa nhập sẽ bị hủy.', 'text-xs sm:text-sm text-slate-600');
    discardTextWrap.append(discardTitle, discardDesc);
    discardBody.append(discardIconWrap, discardTextWrap);
    const discardFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-slate-100');
    const discardCancelBtn = el('button', 'Giữ lại', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
    discardCancelBtn.type = 'button';
    const discardConfirmBtn = el('button', 'Tiếp tục và bỏ thay đổi', 'inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white cursor-pointer');
    discardConfirmBtn.type = 'button';
    discardFooter.append(discardCancelBtn, discardConfirmBtn);
    discardCard.append(discardBody, discardFooter);
    discardModal.append(discardCard);

    wrapper.append(
      headerRow,
      scopePanel,
      noticeEl,
      needFacState,
      searchForm,
      loadingState,
      forbiddenState,
      errorState,
      outOfScopeBanner,
      emptyState,
      dataRegion,
      detailModal,
      confirmRestrictModal,
      discardModal
    );
    content.append(wrapper);

    function showNotice(text, tone = 'success') {
      if (!text) {
        noticeEl.className = 'hidden rounded-xl px-4 py-2.5 text-xs font-medium';
        noticeEl.textContent = '';
        return;
      }
      const cls = {
        success: 'rounded-xl px-4 py-2.5 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200',
        warning: 'rounded-xl px-4 py-2.5 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200',
        error: 'rounded-xl px-4 py-2.5 text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200'
      };
      noticeEl.textContent = text;
      noticeEl.className = cls[tone] || cls.success;
    }

    function selectedFacilityObj() {
      if (!selectedFacilityId) return null;
      return facilities.find(f => f.id === selectedFacilityId) || null;
    }

    function selectedRestrictionRadio() {
      const checked = restrictForm.querySelector('input[name="restrictionMode"]:checked');
      return checked ? checked.value : '';
    }

    function isDetailDirty() {
      if (detailModal.classList.contains('hidden') || !openedCustomer) return false;
      if (noteInput.value.trim().length > 0) return true;
      const curMode = openedCustomer.restriction?.mode || 'NONE';
      const chosen = selectedRestrictionRadio();
      return Boolean(chosen && chosen !== curMode);
    }

    function wipePrivateData() {
      items = [];
      totalElements = 0;
      totalPages = 0;
      page = 0;
      appliedKeyword = '';
      kwInput.value = '';
      openedCustomer = null;
      openedNotes = [];
      notesTotalElements = 0;
      notesLimit = DEFAULT_NOTES_LIMIT;
      detailLoadError = '';
      notesLoadError = '';
      pendingRestrictMode = null;
      pendingDiscardAction = null;

      dIdTile.val.textContent = '—';
      dNameTile.val.textContent = '—';
      dPhoneTile.val.textContent = '—';
      dNoShowTile.val.textContent = '—';
      accountBadges.replaceChildren();
      detailRestrictBadgeWrap.replaceChildren();
      notesListBox.replaceChildren();
      noteInput.value = '';
      noteCounter.textContent = '0 / 1.000 ký tự';
      noteErrorBox.classList.add('hidden');
      noteStatusBox.classList.add('hidden');
      restrictErrorBox.classList.add('hidden');
      restrictStatusBox.classList.add('hidden');
      [rNone.r, rBlock.r, rPrepay.r].forEach(r => { r.checked = false; });

      tbody.replaceChildren();
      mobileList.replaceChildren();
      detailModal.classList.add('hidden');
      confirmRestrictModal.classList.add('hidden');
      discardModal.classList.add('hidden');
    }

    function syncRoleLabels() {
      if (role === 'ADMIN') scopeBadge.textContent = 'Phạm vi: Toàn hệ thống';
      else if (role === 'OWNER') scopeBadge.textContent = 'Phạm vi: Cơ sở của bạn';
      else if (isStaffRole) scopeBadge.textContent = 'Phạm vi: Cơ sở được phân công';
      else scopeBadge.textContent = 'Không có quyền truy cập';
    }

    function renderFacilityControls() {
      mgrScopeRow.classList.toggle('hidden', !isManagerRole || viewStatus === 'forbidden');
      staffScopeForm.classList.toggle('hidden', !isStaffRole || viewStatus === 'forbidden');

      if (isManagerRole) {
        facSelect.replaceChildren();
        const optEmpty = el('option', facilities.length ? '-- Chọn cơ sở để xem khách hàng --' : '-- Chưa tải được danh sách cơ sở --');
        optEmpty.value = '';
        facSelect.append(optEmpty);
        facilities.forEach(fac => {
          const stTxt = fac.status === 'ACTIVE' ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ');
          const opt = el('option', `${fac.id} · ${fac.name || fac.id} (${stTxt})`);
          opt.value = fac.id;
          facSelect.append(opt);
        });
        facSelect.value = selectedFacilityId || '';

        const fac = selectedFacilityObj();
        facMeta.replaceChildren();
        if (fac) {
          const active = fac.status === 'ACTIVE';
          facMeta.append(el('span', active ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ trạng thái'),
            `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
              active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-700 border-slate-300'
            }`));
        } else {
          facMeta.append(el('span', 'Chưa chọn cơ sở nào.', 'text-xs text-slate-500 italic'));
        }

        if (facilitiesError) {
          facErrorText.textContent = facilitiesError;
          facErrorBanner.classList.remove('hidden');
        } else {
          facErrorBanner.classList.add('hidden');
        }

        inactiveFacBanner.classList.toggle('hidden', !fac || fac.status !== 'INACTIVE');

        quickPickBox.replaceChildren();
        facilities.forEach(f => {
          const btn = el('button', `${f.id} · ${f.name || f.id}`, 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
          btn.type = 'button';
          btn.addEventListener('click', () => handleFacilityChangeRequest(f.id));
          quickPickBox.append(btn);
        });
      } else if (isStaffRole) {
        facErrorBanner.classList.add('hidden');
        inactiveFacBanner.classList.add('hidden');
        quickPickBox.replaceChildren();
        if (document.activeElement !== staffFacInput) {
          staffFacInput.value = selectedFacilityId || '';
        }
        staffActiveBadgeWrap.replaceChildren();
        if (selectedFacilityId) {
          staffActiveBadgeWrap.append(el('span', `Đang xem: ${selectedFacilityId}`, 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-700'));
        }
      }
    }

    function renderListRowsOnly() {
      tbody.replaceChildren();
      mobileList.replaceChildren();

      items.forEach(c => {
        const resMode = c.restriction?.mode || 'NONE';

        // Desktop Row
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');
        tr.append(el('td', c.id || '—', 'py-3.5 px-4 font-semibold text-slate-900 whitespace-nowrap'));

        const tdName = el('td', undefined, 'py-3.5 px-4 space-y-1');
        tdName.append(el('div', c.fullName || '—', 'font-semibold text-slate-900 break-words'));
        const tags = el('div', undefined, 'flex flex-wrap gap-1');
        if (c.walkIn) tags.append(el('span', 'Khách tại quầy', 'inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600'));
        if (c.status === 'LOCKED') tags.append(el('span', 'Tài khoản bị khóa', 'inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700'));
        if (tags.childElementCount) tdName.append(tags);
        tr.append(tdName);

        tr.append(el('td', c.phone || '—', 'py-3.5 px-4 text-slate-700 whitespace-nowrap'));

        const tdNoShow = el('td', undefined, 'py-3.5 px-4 whitespace-nowrap');
        const noShowVal = Number.isFinite(Number(c.noShowCount)) ? Number(c.noShowCount) : 0;
        tdNoShow.append(el('span', `${noShowVal} lần`, `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
          noShowVal >= 3 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-700'
        }`));
        tr.append(tdNoShow);

        const tdRes = el('td', undefined, 'py-3.5 px-4 whitespace-nowrap');
        tdRes.append(restrictionBadge(resMode));
        tr.append(tdRes);

        const tdAct = el('td', undefined, 'py-3.5 px-4 text-right whitespace-nowrap');
        const detailBtn = el('button', undefined, 'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition');
        detailBtn.type = 'button';
        detailBtn.append(iconEl('eye', 'h-3.5 w-3.5'), el('span', 'Xem chi tiết'));
        detailBtn.addEventListener('click', () => openCustomerDetail(c.id));
        tdAct.append(detailBtn);
        tr.append(tdAct);
        tbody.append(tr);

        // Mobile Card
        const card = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'space-y-0.5 min-w-0');
        topLeft.append(
          el('div', c.fullName || '—', 'font-bold text-sm text-slate-900 break-words'),
          el('div', `${c.id || '—'} · ${c.phone || 'Chưa có SĐT'}`, 'text-xs text-slate-500')
        );
        top.append(topLeft, restrictionBadge(resMode));

        const mid = el('div', undefined, 'flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs');
        mid.append(
          el('span', 'Không đến (toàn tài khoản)', 'text-slate-600'),
          el('span', `${noShowVal} lần`, 'font-bold text-slate-900')
        );

        const mBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
        mBtn.type = 'button';
        mBtn.append(iconEl('eye', 'h-3.5 w-3.5'), el('span', 'Xem chi tiết'));
        mBtn.addEventListener('click', () => openCustomerDetail(c.id));

        card.append(top, mid, mBtn);
        mobileList.append(card);
      });

      refreshIcons();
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

      headerActions.classList.toggle('hidden', blocked);
      scopePanel.classList.toggle('hidden', blocked);
      searchForm.classList.toggle('hidden', blocked || noFac || viewStatus === 'loading' || viewStatus === 'error');
      clearSearchBtn.classList.toggle('hidden', !appliedKeyword);
      reloadBtn.disabled = viewStatus === 'loading' || savingNote || savingRestriction;

      if (blocked) {
        forbidDesc.textContent = forbiddenMsg || 'Chức năng Quản lý khách hàng chỉ dành cho Nhân viên được phân công, Chủ cơ sở hoặc Quản trị viên.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (noFac) {
        needFacTitle.textContent = isStaffRole ? 'Nhập mã cơ sở được phân công trước khi tra cứu' : 'Chọn cơ sở trước khi tra cứu khách hàng';
        needFacState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'loading') {
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        errDesc.textContent = loadErrorMsg || 'Máy chủ tạm thời không phản hồi. Vui lòng thử lại.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (!items.length) {
        const hasSearch = Boolean(appliedKeyword);
        emptyTitle.textContent = hasSearch ? 'Không tìm thấy khách hàng phù hợp' : 'Chưa có khách hàng tại cơ sở';
        emptyDesc.textContent = hasSearch
          ? `Không có khách hàng nào tại cơ sở ${selectedFacilityId} khớp với từ khóa “${appliedKeyword}”.`
          : `Chưa có tài khoản khách hàng nào từng đặt sân tại cơ sở ${selectedFacilityId}.`;
        emptyClearBtn.classList.toggle('hidden', !hasSearch);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const displayTotalPages = Math.max(1, totalPages);
      summaryEl.textContent = `${selectedFacilityId} · Trang ${page + 1} / ${displayTotalPages} · ${totalElements} khách hàng`;
      pageInfoEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · Hiển thị ${items.length} / ${totalElements} khách hàng`;
      prevBtn.disabled = page === 0;
      nextBtn.disabled = page + 1 >= displayTotalPages;

      dataRegion.classList.remove('hidden');
      renderListRowsOnly();
    }

    function renderNotesPanel() {
      notesScopeDesc.textContent = role === 'ADMIN'
        ? `Hiển thị ghi chú tại ${selectedFacilityId} cùng ghi chú cũ chưa gắn cơ sở (mới nhất trước). Chỉ hỗ trợ thêm mới.`
        : `Chỉ hiển thị ghi chú thuộc cơ sở ${selectedFacilityId} (mới nhất trước). Chỉ hỗ trợ thêm mới.`;

      notesListBox.replaceChildren();

      if (loadingNotes) {
        notesCountPill.textContent = 'Đang tải…';
        notesLimitBtn.classList.add('hidden');
        notesListBox.append(el('div', 'Đang tải ghi chú mới nhất…', 'text-xs text-slate-500 py-3 text-center'));
        return;
      }

      if (notesLoadError) {
        notesCountPill.textContent = 'Lỗi tải';
        notesLimitBtn.classList.add('hidden');
        const errWrap = el('div', undefined, 'rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-center space-y-2');
        errWrap.setAttribute('role', 'alert');
        errWrap.append(el('div', notesLoadError, 'text-xs font-medium text-rose-800'));
        const retryNotesBtn = el('button', 'Thử lại tải ghi chú', 'inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
        retryNotesBtn.type = 'button';
        retryNotesBtn.addEventListener('click', () => reloadNotesOnly());
        errWrap.append(retryNotesBtn);
        notesListBox.append(errWrap);
        return;
      }

      notesCountPill.textContent = `${openedNotes.length} / ${notesTotalElements} ghi chú`;
      if (notesTotalElements > DEFAULT_NOTES_LIMIT || notesLimit !== DEFAULT_NOTES_LIMIT) {
        notesLimitBtn.classList.remove('hidden');
        notesLimitBtn.textContent = notesLimit === DEFAULT_NOTES_LIMIT
          ? `Xem tối đa ${MAX_NOTES_LIMIT} ghi chú`
          : `Thu gọn còn ${DEFAULT_NOTES_LIMIT} ghi chú`;
      } else {
        notesLimitBtn.classList.add('hidden');
      }

      if (!openedNotes.length) {
        notesListBox.append(el('div', 'Chưa có ghi chú nào cho khách hàng này tại cơ sở đang chọn.', 'rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-xs text-slate-500 text-center'));
        return;
      }

      openedNotes.forEach(n => {
        const item = el('div', undefined, 'rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 space-y-1');
        const head = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2 text-[11px]');
        const left = el('div', undefined, 'flex flex-wrap items-center gap-1.5');
        left.append(
          el('span', n.by || '—', 'font-bold text-slate-800'),
          el('span', n.facilityId ? `Cơ sở ${n.facilityId}` : 'Ghi chú cũ chưa gắn cơ sở',
            `inline-flex items-center rounded-md px-2 py-0.5 font-semibold ${n.facilityId ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-700'}`)
        );
        head.append(left, el('span', formatVnTime(n.at), 'text-slate-500'));
        const body = el('p', n.text || '', 'text-xs text-slate-800 leading-relaxed whitespace-pre-wrap break-words');
        item.append(head, body);
        notesListBox.append(item);
      });
    }

    function renderDetailContent({ syncRestrictionRadio = true } = {}) {
      detailLoadingBox.classList.toggle('hidden', !loadingDetail);
      detailErrorBox.classList.toggle('hidden', loadingDetail || !detailLoadError);
      detailBody.classList.toggle('hidden', loadingDetail || Boolean(detailLoadError) || !openedCustomer);

      if (loadingDetail) {
        detailTitle.textContent = 'Chi tiết khách hàng';
        detailSub.textContent = `Đang đọc thông tin trong phạm vi cơ sở ${selectedFacilityId}…`;
        return;
      }
      if (detailLoadError) {
        detailErrorMsgEl.textContent = detailLoadError;
        return;
      }
      if (!openedCustomer) return;

      detailTitle.textContent = `Chi tiết khách hàng · ${openedCustomer.fullName || openedCustomer.id}`;
      detailSub.textContent = `Đang quản lý trong phạm vi cơ sở ${selectedFacilityId}`;

      accountBadges.replaceChildren(
        el('span', openedCustomer.status === 'LOCKED' ? 'Tài khoản bị khóa' : 'Đang hoạt động',
          `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            openedCustomer.status === 'LOCKED' ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          }`),
        el('span', openedCustomer.walkIn ? 'Khách tại quầy' : 'Khách đặt trực tuyến',
          'inline-flex items-center rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium text-slate-600')
      );

      dIdTile.val.textContent = openedCustomer.id || '—';
      dNameTile.val.textContent = openedCustomer.fullName || '—';
      dPhoneTile.val.textContent = openedCustomer.phone || 'Chưa có SĐT';
      dNoShowTile.val.textContent = `${Number.isFinite(Number(openedCustomer.noShowCount)) ? Number(openedCustomer.noShowCount) : 0} lần`;

      renderNotesPanel();

      const res = openedCustomer.restriction || {};
      const curMode = res.mode || 'NONE';
      detailRestrictBadgeWrap.replaceChildren(restrictionBadge(curMode));
      restrictSinceLine.textContent = res.active && res.since
        ? `Hiệu lực từ: ${formatVnTime(res.since)} (Giờ Việt Nam)`
        : 'Hiện chưa áp dụng hạn chế đặt sân nào.';

      if (syncRestrictionRadio) {
        const targetRadio = restrictForm.querySelector(`input[name="restrictionMode"][value="${curMode}"]`);
        if (targetRadio) targetRadio.checked = true;
      }

      const hasValidVersion = typeof res.version === 'number' && Number.isSafeInteger(res.version) && res.version >= 0;
      openRestrictConfirmBtn.disabled = savingRestriction || !hasValidVersion;
      refreshIcons();
    }

    async function loadAllManagedFacilities(signal) {
      if (!isManagerRole) return;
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

    async function loadCustomers({ preserveNotice = false } = {}) {
      if (!['STAFF', 'OWNER', 'ADMIN'].includes(role)) {
        wipePrivateData();
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Quản lý khách hàng chỉ dành cho Nhân viên, Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      if (!selectedFacilityId) {
        wipePrivateData();
        viewStatus = 'no-facility';
        render();
        return;
      }

      listController?.abort();
      detailController?.abort();
      notesController?.abort();
      listController = new AbortController();
      const signal = mergeSignals(mountSignal, listController.signal);
      const reqId = ++listRequestNumber;
      const targetFacId = selectedFacilityId;

      if (!preserveNotice) showNotice('');
      outOfScopeBanner.classList.add('hidden');
      viewStatus = 'loading';
      loadErrorMsg = '';
      render();

      try {
        const query = SB.query({
          facilityId: targetFacId,
          keyword: appliedKeyword || null,
          page,
          size: PAGE_SIZE
        });
        const res = await SB.request(`/staff/customers${query}`, { signal });
        if (mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacId !== selectedFacilityId) return;

        const data = res.data || {};
        items = Array.isArray(data.items) ? data.items : [];
        totalElements = Number(data.totalElements ?? items.length);
        totalPages = Number(data.totalPages ?? (totalElements > 0 ? 1 : 0));
        viewStatus = 'ready';
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacId !== selectedFacilityId) return;
        if (error.status === 401) return;

        wipePrivateData();
        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền quản lý khách hàng tại cơ sở này.';
          render();
          return;
        }
        viewStatus = 'error';
        loadErrorMsg = error.message || 'Không tải được danh sách khách hàng.';
        render();
      }
    }

    async function reloadNotesOnly({ preserveStatus = false } = {}) {
      if (!selectedFacilityId || !openedCustomer?.id) return false;
      const targetFacId = selectedFacilityId;
      const targetCustId = openedCustomer.id;

      notesController?.abort();
      notesController = new AbortController();
      const signal = mergeSignals(mountSignal, notesController.signal);
      const reqId = ++notesRequestNumber;

      loadingNotes = true;
      notesLoadError = '';
      renderNotesPanel();

      try {
        const res = await SB.request(`/staff/customers/${enc(targetCustId)}/notes${SB.query({ facilityId: targetFacId, limit: notesLimit })}`, { signal });
        if (mountGeneration !== state.generation || reqId !== notesRequestNumber || targetFacId !== selectedFacilityId || openedCustomer?.id !== targetCustId) {
          return false;
        }
        const data = res.data || {};
        openedNotes = Array.isArray(data.items) ? data.items : [];
        notesTotalElements = Number(data.totalElements ?? openedNotes.length);
        loadingNotes = false;
        notesLoadError = '';
        if (!preserveStatus) {
          noteErrorBox.classList.add('hidden');
        }
        renderNotesPanel();
        return true;
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== notesRequestNumber || targetFacId !== selectedFacilityId) return false;
        loadingNotes = false;
        if (error.status === 401) return false;

        if (error.status === 403) {
          wipePrivateData();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền xem ghi chú tại cơ sở này.';
          render();
          return false;
        }
        if (error.status === 404) {
          const msg = error.message || 'Khách hàng này không còn thuộc phạm vi quản lý của cơ sở đang chọn.';
          wipePrivateData();
          oosDesc.textContent = msg;
          outOfScopeBanner.classList.remove('hidden');
          await loadCustomers({ preserveNotice: true });
          return false;
        }

        notesLoadError = error.message || 'Không tải được danh sách ghi chú của khách hàng.';
        renderNotesPanel();
        return false;
      }
    }

    async function openCustomerDetail(customerId, { keepRestrictionSelection = false, keepNoteDraft = false } = {}) {
      if (!selectedFacilityId || !customerId) return;
      lastFocused = document.activeElement;
      const targetFacId = selectedFacilityId;

      detailController?.abort();
      notesController?.abort();
      detailController = new AbortController();
      const signal = mergeSignals(mountSignal, detailController.signal);
      const reqId = ++detailRequestNumber;

      const preservedDraft = keepNoteDraft ? noteInput.value : '';
      const preservedMode = keepRestrictionSelection ? selectedRestrictionRadio() : '';

      loadingDetail = true;
      detailLoadError = '';
      notesLoadError = '';
      openedCustomer = { id: customerId }; // đánh dấu đang mở đúng khách này trong lúc tải
      openedNotes = [];
      notesTotalElements = 0;
      if (!keepNoteDraft) {
        noteInput.value = '';
        noteCounter.textContent = '0 / 1.000 ký tự';
        noteErrorBox.classList.add('hidden');
        noteStatusBox.classList.add('hidden');
      }
      if (!keepRestrictionSelection) {
        restrictErrorBox.classList.add('hidden');
        restrictStatusBox.classList.add('hidden');
      }

      detailModal.classList.remove('hidden');
      renderDetailContent();
      detailCloseBtn.focus();

      try {
        // Luôn đọc chi tiết khách mới nhất (và restriction.version) trước khi cho chỉnh hạn chế.
        const custRes = await SB.request(`/staff/customers/${enc(customerId)}${SB.query({ facilityId: targetFacId })}`, { signal });
        if (mountGeneration !== state.generation || reqId !== detailRequestNumber || targetFacId !== selectedFacilityId) return;

        const custData = custRes.data;
        if (!custData || typeof custData !== 'object') {
          throw new Error('Không đọc được thông tin chi tiết khách hàng.');
        }

        openedCustomer = custData;
        loadingDetail = false;
        detailLoadError = '';

        // Đồng bộ lại dòng khách trong bảng nếu dữ liệu mới vừa thay đổi
        items = items.map(row => row.id === custData.id ? custData : row);
        renderListRowsOnly();

        renderDetailContent({ syncRestrictionRadio: !keepRestrictionSelection });
        if (keepNoteDraft) {
          noteInput.value = preservedDraft;
          noteCounter.textContent = `${preservedDraft.length} / 1.000 ký tự`;
        }
        if (keepRestrictionSelection && preservedMode) {
          const r = restrictForm.querySelector(`input[name="restrictionMode"][value="${preservedMode}"]`);
          if (r) r.checked = true;
        }

        // Tải ghi chú riêng biệt — lỗi tải ghi chú chỉ hiển thị ở vùng ghi chú, không biến thành rỗng.
        await reloadNotesOnly();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== detailRequestNumber || targetFacId !== selectedFacilityId) return;
        loadingDetail = false;
        if (error.status === 401) return;

        if (error.status === 403) {
          wipePrivateData();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền xem chi tiết khách hàng tại cơ sở này.';
          render();
          return;
        }

        if (error.status === 404) {
          const msg = error.message || 'Khách hàng này không còn thuộc danh sách có đơn tại cơ sở đang chọn.';
          wipePrivateData();
          oosDesc.textContent = msg;
          outOfScopeBanner.classList.remove('hidden');
          await loadCustomers({ preserveNotice: true });
          return;
        }

        openedCustomer = null;
        detailLoadError = error.message || 'Không tải được chi tiết khách hàng.';
        renderDetailContent();
      }
    }

    function openDiscardDialog(message, action) {
      pendingDiscardAction = action;
      if (isManagerRole) facSelect.value = selectedFacilityId || '';
      else if (isStaffRole) staffFacInput.value = selectedFacilityId || '';
      discardDesc.textContent = message;
      discardModal.classList.remove('hidden');
      refreshIcons();
      discardCancelBtn.focus();
    }

    function closeDiscardDialog({ cancelled = false } = {}) {
      discardModal.classList.add('hidden');
      if (cancelled) {
        if (isManagerRole) facSelect.value = selectedFacilityId || '';
        else if (isStaffRole) staffFacInput.value = selectedFacilityId || '';
      }
      pendingDiscardAction = null;
    }

    function guardDiscardOrRun(message, action) {
      if (savingNote || savingRestriction) return;
      if (isDetailDirty()) {
        openDiscardDialog(message, action);
      } else {
        action();
      }
    }

    function forceCloseDetailModal() {
      detailController?.abort();
      notesController?.abort();
      detailRequestNumber++;
      notesRequestNumber++;
      loadingDetail = false;
      loadingNotes = false;
      openedCustomer = null;
      openedNotes = [];
      notesTotalElements = 0;
      notesLimit = DEFAULT_NOTES_LIMIT;
      detailLoadError = '';
      notesLoadError = '';
      pendingRestrictMode = null;
      confirmRestrictModal.classList.add('hidden');
      detailModal.classList.add('hidden');
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    }

    function requestCloseDetailModal() {
      if (savingNote || savingRestriction) return;
      guardDiscardOrRun(
        'Bạn đang có nội dung ghi chú hoặc lựa chọn hạn chế chưa lưu. Nếu đóng chi tiết khách hàng, thay đổi vừa nhập sẽ bị hủy.',
        forceCloseDetailModal
      );
    }

    function handleFacilityChangeRequest(nextFacId) {
      const normalized = String(nextFacId || '').trim();
      if (normalized === selectedFacilityId) return;
      guardDiscardOrRun(
        'Đổi cơ sở sẽ đóng chi tiết khách hàng hiện tại và bỏ các nội dung ghi chú hoặc hạn chế bạn chưa lưu.',
        async () => {
          forceCloseDetailModal();
          wipePrivateData();
          selectedFacilityId = normalized;
          state.facility = normalized;
          page = 0;
          appliedKeyword = '';
          kwInput.value = '';
          await loadCustomers();
        }
      );
    }

    async function executeSaveNote() {
      if (savingNote || !selectedFacilityId || !openedCustomer?.id) return;

      noteErrorBox.classList.add('hidden');
      noteCheckReloadBtn.classList.add('hidden');
      noteStatusBox.classList.add('hidden');

      const trimmed = noteInput.value.trim();
      if (!trimmed || trimmed.length > 1000) {
        noteErrorText.textContent = 'Nội dung ghi chú sau khi bỏ khoảng trắng phải dài từ 1 đến 1.000 ký tự.';
        noteErrorBox.classList.remove('hidden');
        noteInput.focus();
        return;
      }

      const targetFacId = selectedFacilityId;
      const targetCustId = openedCustomer.id;
      savingNote = true;
      saveNoteBtn.disabled = true;
      noteInput.disabled = true;
      saveNoteLabel.textContent = 'Đang lưu…';

      const timeoutCtrl = new AbortController();
      let timedOut = false;
      const ms = Number(window.SB_CUSTOMER_WRITE_TIMEOUT_MS) > 0
        ? Number(window.SB_CUSTOMER_WRITE_TIMEOUT_MS)
        : DEFAULT_WRITE_TIMEOUT_MS;
      const timer = setTimeout(() => { timedOut = true; timeoutCtrl.abort(); }, ms);
      const signal = mergeSignals(mountSignal, timeoutCtrl.signal);

      try {
        const res = await SB.request(`/staff/customers/${enc(targetCustId)}/notes${SB.query({ facilityId: targetFacId })}`, {
          method: 'POST',
          body: { text: trimmed },
          signal
        });
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId || openedCustomer?.id !== targetCustId) return;

        // Chỉ xóa ô nhập SAU khi POST ghi chú thành công
        noteInput.value = '';
        noteCounter.textContent = '0 / 1.000 ký tự';
        noteErrorBox.classList.add('hidden');
        savingNote = false;

        const msg = res.message || 'Đã thêm ghi chú.';
        const partial = isPartialAuditWarning(msg);
        const reloaded = await reloadNotesOnly({ preserveStatus: true });
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId || openedCustomer?.id !== targetCustId) return;

        if (reloaded) {
          noteStatusBox.textContent = msg;
          noteStatusBox.className = partial
            ? 'rounded-xl px-3.5 py-2 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200'
            : 'rounded-xl px-3.5 py-2 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200';
        } else {
          // Phân biệt lưu ghi chú thành công với lỗi tải lại danh sách ghi chú
          const base = String(msg).replace(/\.+$/, '');
          noteStatusBox.textContent = `${base}. Tuy nhiên chưa tải lại được danh sách ghi chú mới nhất — vui lòng bấm Thử lại ở khung ghi chú.`;
          noteStatusBox.className = 'rounded-xl px-3.5 py-2 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200';
        }
        noteStatusBox.classList.remove('hidden');
      } catch (error) {
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId || openedCustomer?.id !== targetCustId) return;
        savingNote = false;
        if (error.name === 'AbortError' && !timedOut) return;

        if (error.status === 401) return;

        if (error.status === 403) {
          wipePrivateData();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền thêm ghi chú tại cơ sở này.';
          render();
          return;
        }

        if (error.status === 404) {
          const msg = error.message || 'Khách hàng này không còn thuộc phạm vi quản lý của cơ sở đang chọn.';
          wipePrivateData();
          oosDesc.textContent = msg;
          outOfScopeBanner.classList.remove('hidden');
          await loadCustomers({ preserveNotice: true });
          return;
        }

        if (timedOut || !error.status || error.status >= 500) {
          noteErrorBox.className = 'rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 space-y-1.5 text-xs text-amber-900';
          noteErrorText.textContent = timedOut
            ? 'Yêu cầu lưu ghi chú quá thời gian chờ phản hồi. Kết quả lưu hiện chưa rõ; nội dung bạn nhập vẫn được giữ nguyên và hệ thống không tự gửi lại. Hãy kiểm tra danh sách ghi chú mới nhất trước khi gửi lại.'
            : `${error.message || 'Kết nối tới máy chủ bị gián đoạn.'} Kết quả lưu ghi chú hiện chưa rõ; nội dung bạn nhập vẫn được giữ nguyên và hệ thống không tự gửi lại. Hãy kiểm tra ghi chú mới nhất trước khi gửi lại.`;
          noteCheckReloadBtn.classList.remove('hidden');
          noteErrorBox.classList.remove('hidden');
          return;
        }

        noteErrorBox.className = 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 space-y-1.5 text-xs text-rose-800';
        noteErrorText.textContent = error.message || 'Không lưu được ghi chú. Nội dung của bạn vẫn được giữ nguyên.';
        noteCheckReloadBtn.classList.add('hidden');
        noteErrorBox.classList.remove('hidden');
      } finally {
        clearTimeout(timer);
        savingNote = false;
        saveNoteBtn.disabled = false;
        noteInput.disabled = false;
        saveNoteLabel.textContent = 'Lưu ghi chú';
      }
    }

    async function executeRestrictionPatch() {
      if (savingRestriction || !selectedFacilityId || !openedCustomer?.id || !pendingRestrictMode) return;

      const resVersion = openedCustomer.restriction?.version;
      if (typeof resVersion !== 'number' || !Number.isSafeInteger(resVersion) || resVersion < 0) {
        confirmRestrictModal.classList.add('hidden');
        pendingRestrictMode = null;
        restrictErrorTitle.textContent = 'Chưa có phiên bản hạn chế hợp lệ từ máy chủ.';
        restrictErrorDetail.textContent = 'Vui lòng tải lại chi tiết khách hàng trước khi cập nhật hạn chế.';
        restrictReloadBtn.classList.remove('hidden');
        restrictErrorBox.classList.remove('hidden');
        return;
      }

      const targetFacId = selectedFacilityId;
      const targetCustId = openedCustomer.id;
      const mode = pendingRestrictMode;
      savingRestriction = true;
      confirmAcceptBtn.disabled = true;
      confirmCancelBtn.disabled = true;
      confirmAcceptLabel.textContent = 'Đang cập nhật…';
      openRestrictConfirmBtn.disabled = true;

      const timeoutCtrl = new AbortController();
      let timedOut = false;
      const ms = Number(window.SB_CUSTOMER_WRITE_TIMEOUT_MS) > 0
        ? Number(window.SB_CUSTOMER_WRITE_TIMEOUT_MS)
        : DEFAULT_WRITE_TIMEOUT_MS;
      const timer = setTimeout(() => { timedOut = true; timeoutCtrl.abort(); }, ms);
      const signal = mergeSignals(mountSignal, timeoutCtrl.signal);

      try {
        const res = await SB.request(`/staff/customers/${enc(targetCustId)}/restriction${SB.query({ facilityId: targetFacId })}`, {
          method: 'PATCH',
          body: { mode, expectedVersion: resVersion },
          signal
        });
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId || openedCustomer?.id !== targetCustId) return;

        const nextRestriction = res.data;
        if (nextRestriction && typeof nextRestriction === 'object') {
          openedCustomer.restriction = nextRestriction;
          items = items.map(row => row.id === targetCustId ? { ...row, restriction: nextRestriction } : row);
          renderListRowsOnly();
        }

        savingRestriction = false;
        pendingRestrictMode = null;
        confirmRestrictModal.classList.add('hidden');
        restrictErrorBox.classList.add('hidden');
        renderDetailContent({ syncRestrictionRadio: true });

        const msg = res.message || 'Đã cập nhật hạn chế đặt sân toàn tài khoản.';
        restrictStatusBox.textContent = msg;
        if (isUnchangedRestrictionMessage(msg)) {
          restrictStatusBox.className = 'rounded-xl px-3.5 py-2 text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200';
        } else if (isPartialAuditWarning(msg)) {
          restrictStatusBox.className = 'rounded-xl px-3.5 py-2 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200';
        } else {
          restrictStatusBox.className = 'rounded-xl px-3.5 py-2 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200';
        }
        restrictStatusBox.classList.remove('hidden');
      } catch (error) {
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId || openedCustomer?.id !== targetCustId) return;
        savingRestriction = false;
        if (error.name === 'AbortError' && !timedOut) return;

        confirmRestrictModal.classList.add('hidden');
        pendingRestrictMode = null;

        if (error.status === 401) return;

        if (error.status === 403) {
          wipePrivateData();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền thay đổi hạn chế khách hàng tại cơ sở này.';
          render();
          return;
        }

        if (error.status === 404) {
          const msg = error.message || 'Khách hàng này không còn thuộc phạm vi quản lý của cơ sở đang chọn.';
          wipePrivateData();
          oosDesc.textContent = msg;
          outOfScopeBanner.classList.remove('hidden');
          await loadCustomers({ preserveNotice: true });
          return;
        }

        if (error.code === 'CUSTOMER_CHANGED') {
          restrictErrorBox.className = 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs text-rose-800';
          restrictErrorTitle.textContent = error.message || 'Thông tin khách hoặc hạn chế vừa được người khác thay đổi.';
          restrictErrorDetail.textContent = 'Lựa chọn của bạn vẫn được giữ nguyên để đối chiếu (hệ thống không tự gửi đè). Hãy tải lại thông tin khách mới nhất trước khi lưu.';
          restrictReloadBtn.classList.remove('hidden');
          restrictErrorBox.classList.remove('hidden');
          return;
        }

        if (timedOut || !error.status || error.status >= 500) {
          restrictErrorBox.className = 'rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 space-y-2 text-xs text-amber-900';
          restrictErrorTitle.textContent = 'Chưa xác định được kết quả cập nhật hạn chế.';
          restrictErrorDetail.textContent = timedOut
            ? 'Yêu cầu cập nhật quá thời gian chờ phản hồi. Lựa chọn của bạn vẫn được giữ nguyên; hãy tải lại chi tiết khách để kiểm tra trạng thái hiện tại trước khi gửi lại.'
            : `${error.message || 'Kết nối tới máy chủ bị gián đoạn.'} Kết quả cập nhật hiện chưa rõ; hãy tải lại chi tiết khách để kiểm tra trước khi gửi lại.`;
          restrictReloadBtn.classList.remove('hidden');
          restrictErrorBox.classList.remove('hidden');
          return;
        }

        restrictErrorBox.className = 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs text-rose-800';
        restrictErrorTitle.textContent = 'Không cập nhật được hạn chế.';
        restrictErrorDetail.textContent = error.message || 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.';
        restrictReloadBtn.classList.add('hidden');
        restrictErrorBox.classList.remove('hidden');
      } finally {
        clearTimeout(timer);
        savingRestriction = false;
        confirmAcceptBtn.disabled = false;
        confirmCancelBtn.disabled = false;
        confirmAcceptLabel.textContent = 'Đồng ý áp dụng mọi cơ sở';
        if (openedCustomer?.restriction) {
          const v = openedCustomer.restriction.version;
          openRestrictConfirmBtn.disabled = !(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
        }
      }
    }

    async function initializeWorkspace() {
      if (!['STAFF', 'OWNER', 'ADMIN'].includes(role)) {
        wipePrivateData();
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Quản lý khách hàng chỉ dành cho Nhân viên, Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      facilityController?.abort();
      facilityController = new AbortController();
      const signal = mergeSignals(mountSignal, facilityController.signal);
      const facReqId = ++facilityRequestNumber;

      if (isManagerRole) {
        const listPromise = loadAllManagedFacilities(signal).catch(error => {
          if (error.name === 'AbortError') throw error;
          if (error.status === 401 || error.status === 403) throw error;
          facilitiesError = error.message || 'Không tải được danh sách cơ sở.';
        });

        if (selectedFacilityId) {
          await Promise.all([listPromise, loadCustomers()]).catch(error => {
            if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
            if (error.status === 401) return;
            if (error.status === 403) {
              wipePrivateData();
              viewStatus = 'forbidden';
              forbiddenMsg = error.message || 'Bạn không có quyền quản lý khách hàng.';
              render();
            }
          });
          if (mountGeneration === state.generation && viewStatus !== 'forbidden') {
            renderFacilityControls();
          }
        } else {
          viewStatus = 'no-facility';
          render();
          try {
            await listPromise;
            if (mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
            if (viewStatus !== 'forbidden') renderFacilityControls();
          } catch (error) {
            if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
            if (error.status === 401) return;
            if (error.status === 403) {
              wipePrivateData();
              viewStatus = 'forbidden';
              forbiddenMsg = error.message || 'Bạn không có quyền quản lý khách hàng.';
              render();
            }
          }
        }
      } else {
        // Vai trò STAFF: tuyệt đối không gọi /owner/facilities hay API công khai.
        if (selectedFacilityId) {
          await loadCustomers();
        } else {
          viewStatus = 'no-facility';
          render();
        }
      }
    }

    // Event bindings
    facSelect.addEventListener('change', () => {
      handleFacilityChangeRequest(facSelect.value);
    });

    staffScopeForm.addEventListener('submit', event => {
      event.preventDefault();
      staffScopeErr.classList.add('hidden');
      const val = staffFacInput.value.trim();
      if (!val) {
        staffScopeErr.textContent = 'Vui lòng nhập mã cơ sở được phân công trước khi mở danh sách.';
        staffScopeErr.classList.remove('hidden');
        staffFacInput.focus();
        return;
      }
      if (!VALID_ID_RE.test(val)) {
        staffScopeErr.textContent = 'Mã cơ sở chỉ gồm chữ, số, dấu gạch dưới hoặc gạch ngang (tối đa 128 ký tự).';
        staffScopeErr.classList.remove('hidden');
        staffFacInput.focus();
        return;
      }
      if (val === selectedFacilityId) {
        guardDiscardOrRun(
          'Tải lại cơ sở hiện tại sẽ bỏ các thay đổi bạn chưa lưu trong chi tiết khách.',
          () => {
            forceCloseDetailModal();
            page = 0;
            loadCustomers();
          }
        );
        return;
      }
      handleFacilityChangeRequest(val);
    });

    searchForm.addEventListener('submit', event => {
      event.preventDefault();
      appliedKeyword = kwInput.value.trim();
      page = 0;
      showNotice('');
      loadCustomers();
    });

    const resetKeywordAndSearch = () => {
      appliedKeyword = '';
      kwInput.value = '';
      page = 0;
      showNotice('');
      loadCustomers();
    };
    clearSearchBtn.addEventListener('click', resetKeywordAndSearch);
    emptyClearBtn.addEventListener('click', resetKeywordAndSearch);

    prevBtn.addEventListener('click', () => { if (page > 0) { page--; showNotice(''); loadCustomers(); } });
    nextBtn.addEventListener('click', () => { if (page + 1 < totalPages) { page++; showNotice(''); loadCustomers(); } });

    reloadBtn.addEventListener('click', () => {
      guardDiscardOrRun(
        'Tải lại sẽ đóng chi tiết khách hiện tại và hủy các nội dung chưa lưu.',
        () => {
          forceCloseDetailModal();
          showNotice('');
          initializeWorkspace();
        }
      );
    });
    retryBtn.addEventListener('click', () => loadCustomers());
    facRetryBtn.addEventListener('click', () => initializeWorkspace());
    dismissOosBtn.addEventListener('click', () => outOfScopeBanner.classList.add('hidden'));

    detailCloseBtn.addEventListener('click', requestCloseDetailModal);
    detailFooterCloseBtn.addEventListener('click', requestCloseDetailModal);
    detailModal.addEventListener('click', event => { if (event.target === detailModal) requestCloseDetailModal(); });
    detailRetryBtn.addEventListener('click', () => {
      if (openedCustomer?.id) openCustomerDetail(openedCustomer.id);
    });

    noteInput.addEventListener('input', () => {
      noteCounter.textContent = `${noteInput.value.length} / 1.000 ký tự`;
      noteErrorBox.classList.add('hidden');
    });
    addNoteForm.addEventListener('submit', event => {
      event.preventDefault();
      executeSaveNote();
    });
    noteCheckReloadBtn.addEventListener('click', () => reloadNotesOnly({ preserveStatus: true }));
    notesLimitBtn.addEventListener('click', () => {
      if (loadingNotes || savingNote) return;
      notesLimit = notesLimit === DEFAULT_NOTES_LIMIT ? MAX_NOTES_LIMIT : DEFAULT_NOTES_LIMIT;
      reloadNotesOnly();
    });

    restrictForm.addEventListener('submit', event => {
      event.preventDefault();
      if (savingRestriction || !openedCustomer) return;

      restrictErrorBox.classList.add('hidden');
      restrictStatusBox.classList.add('hidden');

      const res = openedCustomer.restriction;
      if (!res || typeof res.version !== 'number' || !Number.isSafeInteger(res.version) || res.version < 0) {
        restrictErrorTitle.textContent = 'Chưa đọc được phiên bản hạn chế hiện tại của khách hàng.';
        restrictErrorDetail.textContent = 'Vui lòng tải lại chi tiết khách trước khi cập nhật hạn chế.';
        restrictReloadBtn.classList.remove('hidden');
        restrictErrorBox.classList.remove('hidden');
        return;
      }

      const nextMode = selectedRestrictionRadio();
      if (!['NONE', 'BLOCK_ONLINE', 'FULL_PREPAY'].includes(nextMode)) return;

      if (nextMode === (res.mode || 'NONE')) {
        restrictStatusBox.textContent = 'Hạn chế đặt sân hiện tại đã ở chế độ này, không có thay đổi mới.';
        restrictStatusBox.className = 'rounded-xl px-3.5 py-2 text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200';
        restrictStatusBox.classList.remove('hidden');
        return;
      }

      pendingRestrictMode = nextMode;
      const oldLbl = (RESTRICTION_META[res.mode] || RESTRICTION_META.NONE).label;
      const newLbl = (RESTRICTION_META[nextMode] || RESTRICTION_META.NONE).label;
      confirmTargetText.textContent = `Khách hàng: ${openedCustomer.fullName || 'Chưa rõ tên'} (${openedCustomer.id})`;
      confirmTransitionText.textContent = `Thay đổi: ${oldLbl} → ${newLbl}`;
      confirmAcceptBtn.disabled = false;
      confirmCancelBtn.disabled = false;
      confirmAcceptLabel.textContent = 'Đồng ý áp dụng mọi cơ sở';
      confirmRestrictModal.classList.remove('hidden');
      refreshIcons();
      confirmCancelBtn.focus();
    });

    confirmCancelBtn.addEventListener('click', () => {
      if (savingRestriction) return;
      pendingRestrictMode = null;
      confirmRestrictModal.classList.add('hidden');
      openRestrictConfirmBtn.focus();
    });
    confirmAcceptBtn.addEventListener('click', executeRestrictionPatch);
    confirmRestrictModal.addEventListener('click', event => {
      if (event.target === confirmRestrictModal && !savingRestriction) {
        pendingRestrictMode = null;
        confirmRestrictModal.classList.add('hidden');
      }
    });

    restrictReloadBtn.addEventListener('click', () => {
      if (openedCustomer?.id) {
        openCustomerDetail(openedCustomer.id, { keepRestrictionSelection: false, keepNoteDraft: true });
      }
    });

    discardCancelBtn.addEventListener('click', () => closeDiscardDialog({ cancelled: true }));
    discardConfirmBtn.addEventListener('click', async () => {
      const action = pendingDiscardAction;
      closeDiscardDialog({ cancelled: false });
      if (typeof action === 'function') await action();
    });
    discardModal.addEventListener('click', event => {
      if (event.target === discardModal) closeDiscardDialog({ cancelled: true });
    });

    document.addEventListener('keydown', event => {
      if (!discardModal.classList.contains('hidden')) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeDiscardDialog({ cancelled: true });
        } else {
          trapModalTab(discardModal, event);
        }
        return;
      }
      if (!confirmRestrictModal.classList.contains('hidden')) {
        if (event.key === 'Escape' && !savingRestriction) {
          event.preventDefault();
          pendingRestrictMode = null;
          confirmRestrictModal.classList.add('hidden');
          openRestrictConfirmBtn.focus();
        } else {
          trapModalTab(confirmRestrictModal, event);
        }
        return;
      }
      if (!detailModal.classList.contains('hidden')) {
        if (event.key === 'Escape') {
          event.preventDefault();
          requestCloseDetailModal();
        } else {
          trapModalTab(detailModal, event);
        }
      }
    }, mountSignal ? { signal: mountSignal } : undefined);

    window.addEventListener('sb-session-expired', () => {
      facilityController?.abort();
      listController?.abort();
      detailController?.abort();
      notesController?.abort();
      facilities = [];
      wipePrivateData();
      content.replaceChildren();
    }, mountSignal ? { signal: mountSignal } : undefined);

    await initializeWorkspace();
  }

  window.SBCustomers = { mount };
})();
