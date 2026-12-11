/* UC23 — Tra cứu đơn đặt chỉ đọc (STAFF / OWNER / ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const DEFAULT_PAGE_SIZE = 20;
  const FAC_PAGE_SIZE = 100;
  const MAX_FAC_PAGES = 50;
  const MAX_KEYWORD_LEN = 100;
  const VALID_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
  const ALLOWED_STATUSES = ['HELD', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELED', 'NO_SHOW', 'EXPIRED'];

  const BOOKING_STATUS_META = {
    HELD: { label: 'Đang giữ chỗ tạm', cls: 'bg-sky-50 text-sky-700 border border-sky-200' },
    CONFIRMED: { label: 'Đã xác nhận', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
    CHECKED_IN: { label: 'Đã nhận sân', cls: 'bg-teal-50 text-teal-800 border border-teal-200' },
    COMPLETED: { label: 'Hoàn tất', cls: 'bg-slate-100 text-slate-700 border border-slate-200' },
    CANCELED: { label: 'Đã hủy', cls: 'bg-rose-50 text-rose-700 border border-rose-200' },
    NO_SHOW: { label: 'Không đến sân', cls: 'bg-amber-50 text-amber-800 border border-amber-200' },
    EXPIRED: { label: 'Hết hạn giữ chỗ', cls: 'bg-slate-100 text-slate-600 border border-slate-200' }
  };

  const SOURCE_LABELS = {
    ONLINE: 'Đặt trực tuyến',
    COUNTER: 'Đặt tại quầy'
  };

  const vnDateTimeFmt = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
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

  // Định dạng trực tiếp chuỗi yyyy-MM-dd, tuyệt đối không qua Date() tránh lệch múi giờ UTC.
  function formatBookingDate(ymd) {
    if (ymd === null || ymd === undefined || ymd === '') return 'Chưa có thông tin';
    const trimmed = String(ymd).trim();
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return trimmed;
    return `${match[3]}/${match[2]}/${match[1]}`;
  }

  function isValidDayFilter(val) {
    const trimmed = String(val || '').trim();
    const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const utc = new Date(Date.UTC(y, mo - 1, d));
    return utc.getUTCFullYear() === y && utc.getUTCMonth() === mo - 1 && utc.getUTCDate() === d;
  }

  // Thời điểm startAt / endAt hiển thị theo giờ Việt Nam (Asia/Ho_Chi_Minh).
  function formatVnTime(isoStr) {
    if (isoStr === null || isoStr === undefined || isoStr === '') return 'Chưa có thông tin';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return 'Chưa có thông tin';
    try {
      const parts = vnDateTimeFmt.formatToParts(new Date(ms));
      const pick = type => (parts.find(p => p.type === type) || {}).value || '';
      const hh = pick('hour');
      const mm = pick('minute');
      const dd = pick('day');
      const mo = pick('month');
      const yyyy = pick('year');
      if (hh && mm && dd && mo && yyyy) return `${hh}:${mm} · ${dd}/${mo}/${yyyy}`;
    } catch {
      // Fallback sang định dạng mặc định nếu trình duyệt không hỗ trợ formatToParts.
    }
    return vnDateTimeFmt.format(new Date(ms));
  }

  // Giá trị 0 thật hiển thị "0 đ"; chỉ null / undefined / chuỗi rỗng / không hợp lệ mới báo chưa có thông tin.
  function formatVndStrict(val) {
    if (val === null || val === undefined || val === '') return 'Chưa có thông tin';
    const num = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(num)) return 'Chưa có thông tin';
    return `${num.toLocaleString('vi-VN')} đ`;
  }

  function hasNumericValue(val) {
    if (val === null || val === undefined || val === '') return false;
    const num = typeof val === 'number' ? val : Number(val);
    return Number.isFinite(num);
  }

  function statusMeta(status) {
    if (status === null || status === undefined || status === '') {
      return { label: 'Chưa có thông tin', cls: 'bg-slate-100 text-slate-600 border border-slate-200' };
    }
    const key = String(status).trim();
    return BOOKING_STATUS_META[key] || {
      label: key,
      cls: 'bg-slate-100 text-slate-700 border border-slate-200'
    };
  }

  function sourceLabel(source) {
    if (source === null || source === undefined || source === '') return 'Chưa có thông tin';
    const key = String(source).trim();
    return SOURCE_LABELS[key] || key;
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
    const focusables = [...modalEl.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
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

  function renderSlotChipList(slotStarts) {
    const wrap = el('div', undefined, 'flex flex-wrap gap-1');
    if (!Array.isArray(slotStarts) || !slotStarts.length) {
      wrap.append(el('span', 'Chưa có thông tin', 'text-xs italic text-slate-400'));
      return wrap;
    }
    slotStarts.forEach(s => {
      wrap.append(el('span', s, 'inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 whitespace-nowrap'));
    });
    return wrap;
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const mountSignal = state.controller?.signal;
    const role = SB.me?.role || '';
    const isStaffRole = role === 'STAFF';
    const isManagerRole = role === 'OWNER' || role === 'ADMIN';
    const isAuthorizedRole = isStaffRole || isManagerRole;

    let facilities = [];
    let facilitiesError = '';
    let selectedFacilityId = state.facility || '';
    const sportNameByCode = new Map();

    let page = 0;
    let size = DEFAULT_PAGE_SIZE;
    let totalElements = 0;
    let totalPages = 0;
    let items = [];

    let appliedKeyword = '';
    let appliedDay = '';
    let appliedStatus = '';

    let viewStatus = !isAuthorizedRole
      ? 'role-blocked'
      : selectedFacilityId
        ? 'loading'
        : 'no-facility'; // role-blocked | no-facility | loading | ready | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';

    let openedBooking = null;
    let openedBookingTargetId = '';
    let loadingDetail = false;
    let detailErrorMsg = '';
    let detailIsNotFound = false;
    let lastFocused = null;

    let facilityRequestNumber = 0;
    let facilityController = null;
    let sportController = null;
    let listRequestNumber = 0;
    let listController = null;
    let detailRequestNumber = 0;
    let detailController = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-5 min-w-0 w-full');

    // 1. Tiêu đề + Nhãn phạm vi + Nút Tải lại
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const titleEl = el('h2', 'Tra cứu đơn đặt', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight');
    titleEl.id = 'uc23-page-title';
    const scopeBadge = el('span', '', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    const readOnlyBadge = el('span', 'Chế độ chỉ đọc', 'inline-flex items-center rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600');
    titleTop.append(titleEl, scopeBadge, readOnlyBadge);
    const descEl = el('p', 'Tìm kiếm đơn đặt sân theo mã đơn, khách hàng, ngày sử dụng sân hoặc trạng thái và xem thông tin chi tiết đã lưu của cơ sở.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.id = 'uc23-reload-btn';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));
    headerActions.append(reloadBtn);
    headerRow.append(titleBox, headerActions);

    // 2. Bộ chọn cơ sở (OWNER/ADMIN dùng API cơ sở quản trị; STAFF dùng mã cơ sở trong workspace hoặc ô nhập)
    const scopePanel = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-2.5');

    const mgrScopeRow = el('div', undefined, 'hidden grid grid-cols-1 lg:grid-cols-12 gap-3 items-end');
    const facCol = el('div', undefined, 'lg:col-span-6');
    const facLbl = el('label', 'Cơ sở tra cứu đơn', 'block text-xs font-semibold text-slate-700 mb-1.5');
    facLbl.htmlFor = 'uc23-facility-select';
    const facSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    facSelect.id = 'uc23-facility-select';
    facSelect.name = 'facilityId';
    facCol.append(facLbl, facSelect);
    const facMeta = el('div', undefined, 'lg:col-span-6 flex flex-wrap items-center gap-2 text-xs text-slate-600 pb-0.5');
    mgrScopeRow.append(facCol, facMeta);

    const facErrorBanner = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-2');
    facErrorBanner.setAttribute('role', 'alert');
    const facErrorText = el('span', '');
    const facRetryBtn = el('button', 'Tải lại cơ sở', 'inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    facRetryBtn.type = 'button';
    facRetryBtn.id = 'uc23-fac-retry-btn';
    facErrorBanner.append(facErrorText, facRetryBtn);

    const staffScopeForm = el('form', undefined, 'hidden space-y-2');
    staffScopeForm.noValidate = true;
    const staffScopeGrid = el('div', undefined, 'flex flex-col sm:flex-row sm:items-end gap-2.5');
    const staffInpCol = el('div', undefined, 'flex-1 min-w-0 max-w-md');
    const staffFacLbl = el('label', 'Mã cơ sở được phân công', 'block text-xs font-semibold text-slate-700 mb-1.5');
    staffFacLbl.htmlFor = 'uc23-staff-facility-input';
    const staffFacInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100');
    staffFacInput.id = 'uc23-staff-facility-input';
    staffFacInput.name = 'staffFacilityId';
    staffFacInput.type = 'text';
    staffFacInput.maxLength = 128;
    staffFacInput.placeholder = 'Nhập mã cơ sở bạn được phân công…';
    staffInpCol.append(staffFacLbl, staffFacInput);
    const staffOpenBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white shrink-0 transition cursor-pointer');
    staffOpenBtn.type = 'submit';
    staffOpenBtn.id = 'uc23-staff-open-btn';
    staffOpenBtn.append(iconEl('folder-open', 'h-4 w-4'), el('span', 'Mở danh sách đơn'));
    const staffActiveBadgeWrap = el('div', undefined, 'flex items-center pb-1');
    staffScopeGrid.append(staffInpCol, staffOpenBtn, staffActiveBadgeWrap);
    const staffScopeErr = el('p', '', 'hidden text-xs font-medium text-rose-700');
    staffScopeErr.setAttribute('role', 'alert');
    staffScopeForm.append(
      staffScopeGrid,
      staffScopeErr,
      el('p', 'Quyền truy cập cơ sở được máy chủ kiểm tra theo tài khoản nhân viên khi mở danh sách đơn.', 'text-[11px] text-slate-500')
    );

    const inactiveFacBanner = el('div', undefined, 'hidden rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-700 flex items-center gap-2');
    inactiveFacBanner.id = 'uc23-inactive-banner';
    inactiveFacBanner.setAttribute('role', 'status');
    inactiveFacBanner.append(iconEl('info', 'h-3.5 w-3.5 text-slate-500 shrink-0'), el('span', 'Cơ sở đang ngừng hoạt động — bạn vẫn có thể tra cứu các đơn đặt lịch sử đã lưu tại cơ sở này.'));

    scopePanel.append(mgrScopeRow, facErrorBanner, staffScopeForm, inactiveFacBanner);

    // Chưa chọn cơ sở
    const needFacState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-3');
    needFacState.id = 'uc23-need-facility';
    const needFacIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center');
    needFacIcon.append(iconEl('calendar-search', 'h-6 w-6'));
    const needFacTitle = el('h3', 'Chọn cơ sở trước khi tra cứu đơn đặt', 'text-base font-bold text-slate-900');
    const needFacDesc = el('p', 'Mọi yêu cầu tra cứu đơn đều bắt buộc xác định một cơ sở cụ thể trước khi hiển thị dữ liệu.', 'text-xs sm:text-sm text-slate-600 max-w-lg mx-auto');
    const quickPickBox = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    needFacState.append(needFacIcon, needFacTitle, needFacDesc, quickPickBox);

    // 3. Bộ lọc tra cứu (keyword + day + status)
    const filterForm = el('form', undefined, 'hidden space-y-3 rounded-2xl border border-slate-200 bg-slate-50/50 p-3.5 sm:p-4');
    filterForm.id = 'uc23-filter-form';
    filterForm.noValidate = true;

    const filterGrid = el('div', undefined, 'grid grid-cols-1 md:grid-cols-12 gap-3 items-end');

    const kwCol = el('div', undefined, 'md:col-span-5 min-w-0');
    const kwLbl = el('label', 'Mã đơn, tên hoặc SĐT khách', 'block text-xs font-semibold text-slate-700 mb-1.5');
    kwLbl.htmlFor = 'uc23-keyword';
    const kwWrap = el('div', undefined, 'relative');
    const kwIcon = iconEl('search', 'h-4 w-4 text-slate-400');
    kwIcon.className += ' absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none';
    const kwInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pl-10 pr-3 text-sm outline-none focus:border-emerald-600');
    kwInput.id = 'uc23-keyword';
    kwInput.type = 'search';
    kwInput.name = 'keyword';
    kwInput.maxLength = MAX_KEYWORD_LEN;
    kwInput.placeholder = 'Nhập mã đơn, tên hoặc SĐT khách…';
    kwWrap.append(kwIcon, kwInput);
    kwCol.append(kwLbl, kwWrap);

    const dayCol = el('div', undefined, 'md:col-span-3 min-w-0');
    const dayLbl = el('label', 'Ngày đặt sân', 'block text-xs font-semibold text-slate-700 mb-1.5');
    dayLbl.htmlFor = 'uc23-day';
    const dayInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    dayInput.id = 'uc23-day';
    dayInput.type = 'date';
    dayInput.name = 'day';
    dayCol.append(dayLbl, dayInput);

    const statusCol = el('div', undefined, 'md:col-span-4 min-w-0');
    const statusLbl = el('label', 'Trạng thái đơn', 'block text-xs font-semibold text-slate-700 mb-1.5');
    statusLbl.htmlFor = 'uc23-status';
    const statusSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    statusSelect.id = 'uc23-status';
    statusSelect.name = 'status';
    const optAll = el('option', 'Tất cả trạng thái');
    optAll.value = '';
    statusSelect.append(optAll);
    ALLOWED_STATUSES.forEach(code => {
      const opt = el('option', BOOKING_STATUS_META[code].label);
      opt.value = code;
      statusSelect.append(opt);
    });
    statusCol.append(statusLbl, statusSelect);

    filterGrid.append(kwCol, dayCol, statusCol);

    const filterFooter = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1');
    const filterHelp = el('p', 'Lọc ngày áp dụng theo ngày đặt sân; chọn “Tất cả trạng thái” hoặc bỏ trống để xem toàn bộ đơn.', 'text-[11px] text-slate-500');
    const filterBtns = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');

    const clearFilterBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer');
    clearFilterBtn.type = 'button';
    clearFilterBtn.id = 'uc23-clear-filter-btn';
    clearFilterBtn.append(iconEl('x', 'h-4 w-4'), el('span', 'Xóa bộ lọc'));

    const submitFilterBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    submitFilterBtn.type = 'submit';
    submitFilterBtn.id = 'uc23-submit-filter-btn';
    submitFilterBtn.append(iconEl('search', 'h-4 w-4'), el('span', 'Tra cứu'));

    filterBtns.append(clearFilterBtn, submitFilterBtn);
    filterFooter.append(filterHelp, filterBtns);

    const filterErrText = el('p', '', 'hidden text-xs font-medium text-rose-700');
    filterErrText.setAttribute('role', 'alert');

    filterForm.append(filterGrid, filterFooter, filterErrText);

    // Đang tải danh sách
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.id = 'uc23-loading';
    loadingState.setAttribute('aria-live', 'polite');
    const loadHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách đơn đặt của cơ sở…'));
    const skelBox = el('div', undefined, 'border border-slate-200 rounded-2xl p-5 space-y-3 bg-white');
    skelBox.append(
      el('div', undefined, 'h-4 w-1/3 rounded bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-10 w-full rounded bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-10 w-11/12 rounded bg-slate-100 animate-pulse')
    );
    loadingState.append(loadHead, skelBox);

    // Không có quyền
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.id = 'uc23-forbidden';
    forbiddenState.setAttribute('role', 'alert');
    const forbidIcon = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIcon.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền tra cứu đơn đặt', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    forbiddenState.append(forbidIcon, forbidTitle, forbidDesc);

    // Lỗi tải danh sách
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.id = 'uc23-error';
    errorState.setAttribute('role', 'alert');
    const errIcon = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIcon.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được danh sách đơn đặt', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const retryBtn = el('button', undefined, 'inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.id = 'uc23-retry-btn';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIcon, errTitle, errDesc, retryBtn);

    // Danh sách rỗng hoặc không khớp bộ lọc
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    emptyState.id = 'uc23-empty';
    const emptyIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIcon.append(iconEl('calendar-x', 'h-6 w-6'));
    const emptyTitle = el('h3', '', 'text-base font-bold text-slate-900');
    const emptyDesc = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyClearBtn = el('button', undefined, 'hidden inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
    emptyClearBtn.type = 'button';
    emptyClearBtn.id = 'uc23-empty-clear-btn';
    emptyClearBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Xóa bộ lọc để xem toàn bộ'));
    emptyState.append(emptyIcon, emptyTitle, emptyDesc, emptyClearBtn);

    // 4. Vùng dữ liệu (Bảng desktop + Thẻ mobile + Phân trang)
    const dataRegion = el('div', undefined, 'hidden space-y-4');
    dataRegion.id = 'uc23-data-region';
    const dataHeader = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const summaryEl = el('div', '', 'font-medium text-slate-700');
    summaryEl.id = 'uc23-summary';
    dataHeader.append(summaryEl, el('div', 'Nhấn “Xem chi tiết” để đọc đầy đủ thông tin đơn ở chế độ chỉ đọc.'));

    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[920px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Mã đơn', 'py-3.5 px-4'],
      ['Khách hàng & SĐT', 'py-3.5 px-4'],
      ['Sân', 'py-3.5 px-4'],
      ['Ngày & Khung giờ', 'py-3.5 px-4'],
      ['Trạng thái', 'py-3.5 px-4'],
      ['Số tiền đã lưu', 'py-3.5 px-4'],
      ['Thao tác', 'py-3.5 px-4 text-right']
    ].forEach(([lbl, cls]) => headTr.append(el('th', lbl, cls)));
    thead.append(headTr);
    const tbody = el('tbody', undefined, 'divide-y divide-slate-100 text-sm');
    tableEl.append(thead, tbody);
    tableWrap.append(tableEl);

    const mobileList = el('div', undefined, 'md:hidden space-y-3');

    const pagerBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1');
    const pagerLeft = el('div', undefined, 'flex flex-wrap items-center gap-2 text-xs text-slate-600');
    const pageInfoEl = el('span', 'Trang 1 / 1');
    pageInfoEl.id = 'uc23-page-info';
    const pageSizeLabel = el('label', 'Mỗi trang:', 'text-slate-500');
    pageSizeLabel.htmlFor = 'uc23-page-size';
    const pageSizeSelect = el('select', undefined, 'rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-600');
    pageSizeSelect.id = 'uc23-page-size';
    [10, 20, 50].forEach(n => {
      const opt = el('option', `${n} đơn`);
      opt.value = String(n);
      if (n === DEFAULT_PAGE_SIZE) opt.selected = true;
      pageSizeSelect.append(opt);
    });
    pagerLeft.append(pageInfoEl, el('span', '·', 'text-slate-300'), pageSizeLabel, pageSizeSelect);

    const pagerBtns = el('div', undefined, 'flex items-center gap-2');
    const prevBtn = el('button', undefined, 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition');
    prevBtn.type = 'button';
    prevBtn.id = 'uc23-prev-btn';
    prevBtn.append(iconEl('chevron-left', 'h-4 w-4'), el('span', 'Trang trước'));
    const nextBtn = el('button', undefined, 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition');
    nextBtn.type = 'button';
    nextBtn.id = 'uc23-next-btn';
    nextBtn.append(el('span', 'Trang sau'), iconEl('chevron-right', 'h-4 w-4'));
    pagerBtns.append(prevBtn, nextBtn);
    pagerBar.append(pagerLeft, pagerBtns);

    dataRegion.append(dataHeader, tableWrap, mobileList, pagerBar);

    wrapper.append(
      headerRow,
      scopePanel,
      needFacState,
      filterForm,
      loadingState,
      forbiddenState,
      errorState,
      emptyState,
      dataRegion
    );

    // 5. Hộp thoại Chi tiết đơn đặt (chỉ đọc)
    const detailModal = el('div', undefined, 'hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto');
    detailModal.setAttribute('role', 'dialog');
    detailModal.setAttribute('aria-modal', 'true');
    detailModal.setAttribute('aria-labelledby', 'uc23-detail-title');

    const detailCard = el('div', undefined, 'bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden');
    const detailHead = el('div', undefined, 'px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0');
    const detailHeadText = el('div', undefined, 'min-w-0 space-y-1');
    const detailTitleRow = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const detailTitle = el('h3', 'Chi tiết đơn đặt', 'text-lg font-bold text-slate-900 leading-tight');
    detailTitle.id = 'uc23-detail-title';
    const detailCodeChip = el('span', '', 'hidden inline-flex items-center rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800');
    const detailStatusBadge = el('span', '', 'hidden inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold');
    detailTitleRow.append(detailTitle, detailCodeChip, detailStatusBadge);
    const detailSub = el('p', 'Chế độ chỉ đọc — hiển thị đúng thông tin đã lưu trên đơn đặt của cơ sở.', 'text-xs text-slate-500');
    detailHeadText.append(detailTitleRow, detailSub);

    const detailCloseBtn = el('button', undefined, 'rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0');
    detailCloseBtn.type = 'button';
    detailCloseBtn.setAttribute('aria-label', 'Đóng chi tiết đơn');
    detailCloseBtn.append(iconEl('x', 'h-5 w-5'));
    detailHead.append(detailHeadText, detailCloseBtn);

    const detailScroll = el('div', undefined, 'p-5 overflow-y-auto space-y-4 text-sm');

    const detailLoadingBox = el('div', undefined, 'hidden py-8 text-center space-y-2');
    detailLoadingBox.append(
      iconEl('loader-2', 'h-6 w-6 animate-spin text-emerald-600 mx-auto'),
      el('div', 'Đang tải thông tin chi tiết đơn đặt…', 'text-xs font-medium text-slate-600')
    );

    const detailErrorBox = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    detailErrorBox.setAttribute('role', 'alert');
    const detailErrIcon = el('div', undefined, 'mx-auto h-10 w-10 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    detailErrIcon.append(iconEl('search-x', 'h-5 w-5'));
    const detailErrTitle = el('h4', '', 'text-sm font-bold text-rose-900');
    const detailErrMsgEl = el('p', '', 'text-xs text-rose-800 max-w-md mx-auto');
    const detailErrActions = el('div', undefined, 'flex flex-wrap items-center justify-center gap-2');
    const detailRetryBtn = el('button', 'Thử lại', 'hidden rounded-xl border border-rose-300 bg-white px-4 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    detailRetryBtn.type = 'button';
    const detailErrBackBtn = el('button', 'Quay lại danh sách', 'rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 cursor-pointer');
    detailErrBackBtn.type = 'button';
    detailErrActions.append(detailRetryBtn, detailErrBackBtn);
    detailErrorBox.append(detailErrIcon, detailErrTitle, detailErrMsgEl, detailErrActions);

    const detailBody = el('div', undefined, 'hidden space-y-4');
    detailScroll.append(detailLoadingBox, detailErrorBox, detailBody);

    const detailFoot = el('div', undefined, 'px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0');
    const detailFooterCloseBtn = el('button', 'Đóng', 'rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
    detailFooterCloseBtn.type = 'button';
    detailFoot.append(detailFooterCloseBtn);

    detailCard.append(detailHead, detailScroll, detailFoot);
    detailModal.append(detailCard);
    wrapper.append(detailModal);
    content.append(wrapper);

    function hasActiveFilters() {
      return Boolean(appliedKeyword || appliedDay || appliedStatus);
    }

    function selectedFacilityObj() {
      if (!selectedFacilityId) return null;
      return facilities.find(f => f.id === selectedFacilityId) || null;
    }

    function resolveSportLabel(sportCode) {
      if (sportCode === null || sportCode === undefined || sportCode === '') return 'Chưa có thông tin';
      const code = String(sportCode).trim();
      return sportNameByCode.get(code) || code;
    }

    function resolveFacilityDisplayText(facId) {
      if (!facId) return 'Chưa có thông tin';
      const fac = facilities.find(f => f.id === facId);
      if (isManagerRole && fac && fac.name) return `${fac.name} (${fac.id})`;
      return facId;
    }

    function wipePrivateData({ resetFilters = false } = {}) {
      items = [];
      totalElements = 0;
      totalPages = 0;
      page = 0;
      openedBooking = null;
      openedBookingTargetId = '';
      loadingDetail = false;
      detailErrorMsg = '';
      detailIsNotFound = false;

      if (resetFilters) {
        appliedKeyword = '';
        appliedDay = '';
        appliedStatus = '';
        kwInput.value = '';
        dayInput.value = '';
        statusSelect.value = '';
        filterErrText.classList.add('hidden');
      }

      tbody.replaceChildren();
      mobileList.replaceChildren();
      detailBody.replaceChildren();
      detailCodeChip.textContent = '';
      detailCodeChip.classList.add('hidden');
      detailStatusBadge.textContent = '';
      detailStatusBadge.classList.add('hidden');
      detailModal.classList.add('hidden');
    }

    function syncRoleLabels() {
      if (role === 'ADMIN') scopeBadge.textContent = 'Phạm vi: Toàn hệ thống';
      else if (role === 'OWNER') scopeBadge.textContent = 'Phạm vi: Cơ sở của bạn';
      else if (isStaffRole) scopeBadge.textContent = 'Phạm vi: Cơ sở được phân công';
      else scopeBadge.textContent = 'Không có quyền truy cập';
    }

    function renderFacilityControls() {
      const hideScope = viewStatus === 'role-blocked';
      mgrScopeRow.classList.toggle('hidden', hideScope || !isManagerRole);
      staffScopeForm.classList.toggle('hidden', hideScope || !isStaffRole);

      if (hideScope) {
        facErrorBanner.classList.add('hidden');
        inactiveFacBanner.classList.add('hidden');
        return;
      }

      if (isManagerRole) {
        facSelect.replaceChildren();
        const optEmpty = el('option', facilities.length ? '-- Chọn cơ sở để tra cứu đơn --' : '-- Chưa tải được danh sách cơ sở --');
        optEmpty.value = '';
        facSelect.append(optEmpty);
        facilities.forEach(fac => {
          const stTxt = fac.status === 'ACTIVE' ? 'Đang hoạt động' : (fac.status === 'INACTIVE' ? 'Ngừng hoạt động' : 'Chưa rõ trạng thái');
          const opt = el('option', `${fac.id} · ${fac.name || fac.id} (${stTxt})`);
          opt.value = fac.id;
          facSelect.append(opt);
        });
        facSelect.value = selectedFacilityId || '';

        const fac = selectedFacilityObj();
        facMeta.replaceChildren();
        if (fac) {
          const active = fac.status === 'ACTIVE';
          const inactive = fac.status === 'INACTIVE';
          facMeta.append(el('span', active ? 'Đang hoạt động' : (inactive ? 'Ngừng hoạt động' : 'Chưa rõ trạng thái'),
            `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
              active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-700 border-slate-300'
            }`));
        } else if (selectedFacilityId) {
          facMeta.append(el('span', `Mã cơ sở: ${selectedFacilityId}`, 'text-xs text-slate-600 font-medium'));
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
        // Không gọi API quản trị hay suy đoán tên/trạng thái cơ sở cho STAFF khi BE chưa cung cấp nguồn đọc riêng.
        facErrorBanner.classList.add('hidden');
        inactiveFacBanner.classList.add('hidden');
        quickPickBox.replaceChildren();
        const activeDoc = content.ownerDocument;
        if (!activeDoc || activeDoc.activeElement !== staffFacInput) {
          staffFacInput.value = selectedFacilityId || '';
        }
        staffActiveBadgeWrap.replaceChildren();
        if (selectedFacilityId) {
          staffActiveBadgeWrap.append(el('span', `Đang mở: ${selectedFacilityId}`, 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-700'));
        }
      }
    }

    function createPricingSummaryNode(pricing, alignRight = false) {
      if (!pricing) {
        return el('div', 'Chưa có thông tin', `text-xs text-slate-400 italic${alignRight ? ' text-right' : ''}`);
      }
      const box = el('div', undefined, `space-y-0.5 text-xs${alignRight ? ' text-right min-w-0' : ''}`);
      box.append(el('div', `Tổng: ${formatVndStrict(pricing.totalVnd)}`, 'font-bold text-slate-900 whitespace-nowrap'));
      const line2 = el('div', undefined, 'text-slate-500 space-y-0.5' + (alignRight ? ' text-[11px]' : ''));
      line2.append(
        el('div', `Cọc: ${formatVndStrict(pricing.depositVnd)}`, 'whitespace-nowrap'),
        el('div', `Đã trả: ${formatVndStrict(pricing.paidVnd)}`, 'whitespace-nowrap font-medium text-slate-700')
      );
      box.append(line2);
      return box;
    }

    function renderListRowsOnly() {
      tbody.replaceChildren();
      mobileList.replaceChildren();

      items.forEach(item => {
        const st = statusMeta(item.status);
        const cname = item.customerName ? item.customerName : null;
        const cphone = item.customerPhone ? item.customerPhone : null;
        const courtText = item.courtId || 'Chưa có thông tin';
        const sportText = resolveSportLabel(item.sportCode);
        const dateText = formatBookingDate(item.bookingDate);

        // Dòng bảng Desktop
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');

        const tdCode = el('td', undefined, 'py-3.5 px-4 align-top whitespace-nowrap');
        tdCode.append(
          el('div', item.code || 'Chưa có thông tin', 'font-bold text-slate-900'),
          el('div', sourceLabel(item.source), 'text-[11px] text-slate-400 mt-0.5')
        );
        tr.append(tdCode);

        const tdCust = el('td', undefined, 'py-3.5 px-4 align-top');
        tdCust.append(
          el('div', cname || 'Chưa có thông tin', cname ? 'font-semibold text-slate-900 break-words' : 'text-xs italic text-slate-400'),
          el('div', cphone || 'Chưa có thông tin', cphone ? 'text-xs text-slate-500 mt-0.5 whitespace-nowrap' : 'text-xs italic text-slate-400 mt-0.5')
        );
        tr.append(tdCust);

        const tdCourt = el('td', undefined, 'py-3.5 px-4 align-top');
        tdCourt.append(
          el('div', courtText, 'font-medium text-slate-800 break-words'),
          el('div', sportText, 'text-xs text-slate-500 mt-0.5')
        );
        tr.append(tdCourt);

        const tdDate = el('td', undefined, 'py-3.5 px-4 align-top space-y-1');
        tdDate.append(el('div', dateText, 'font-semibold text-slate-900 whitespace-nowrap'), renderSlotChipList(item.slotStarts));
        tr.append(tdDate);

        const tdStatus = el('td', undefined, 'py-3.5 px-4 align-top whitespace-nowrap');
        tdStatus.append(el('span', st.label, `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${st.cls}`));
        tr.append(tdStatus);

        const tdPrice = el('td', undefined, 'py-3.5 px-4 align-top');
        tdPrice.append(createPricingSummaryNode(item.pricing, false));
        tr.append(tdPrice);

        const tdAct = el('td', undefined, 'py-3.5 px-4 align-top text-right whitespace-nowrap');
        const detailBtn = el('button', undefined, 'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition whitespace-nowrap');
        detailBtn.type = 'button';
        detailBtn.append(iconEl('file-search', 'h-3.5 w-3.5'), el('span', 'Xem chi tiết'));
        detailBtn.addEventListener('click', () => openBookingDetail(item.id));
        tdAct.append(detailBtn);
        tr.append(tdAct);
        tbody.append(tr);

        // Thẻ Mobile
        const card = el('article', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const cardTop = el('div', undefined, 'flex items-start justify-between gap-2');
        const cardLeft = el('div', undefined, 'min-w-0 space-y-0.5');
        cardLeft.append(
          el('div', item.code || 'Chưa có thông tin', 'font-bold text-sm text-slate-900 break-words'),
          el('div', `${courtText} · ${sportText}`, 'text-xs text-slate-500 break-words')
        );
        cardTop.append(cardLeft, el('span', st.label, `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold shrink-0 whitespace-nowrap ${st.cls}`));

        const cardBody = el('div', undefined, 'rounded-xl bg-slate-50 border border-slate-100 p-2.5 text-xs space-y-1.5');
        const r1 = el('div', undefined, 'flex items-start justify-between gap-2');
        r1.append(
          el('span', 'Khách hàng', 'text-slate-500 shrink-0 whitespace-nowrap'),
          el('span', `${cname || 'Chưa có thông tin'} · ${cphone || 'Chưa có thông tin'}`, 'text-right font-medium text-slate-800 break-words')
        );
        const r2 = el('div', undefined, 'flex items-center justify-between gap-2');
        r2.append(
          el('span', 'Ngày đặt sân', 'text-slate-500 shrink-0 whitespace-nowrap'),
          el('span', dateText, 'font-semibold text-slate-900 whitespace-nowrap')
        );
        const r3 = el('div', undefined, 'flex items-start justify-between gap-2');
        const slotsWrap = renderSlotChipList(item.slotStarts);
        slotsWrap.classList.add('justify-end');
        r3.append(el('span', 'Khung giờ', 'text-slate-500 pt-0.5 shrink-0 whitespace-nowrap'), slotsWrap);
        const r4 = el('div', undefined, 'flex items-start justify-between gap-2 pt-1 border-t border-slate-200/70');
        r4.append(el('span', 'Số tiền đã lưu', 'text-slate-500 shrink-0 whitespace-nowrap'), createPricingSummaryNode(item.pricing, true));

        cardBody.append(r1, r2, r3, r4);

        const mBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
        mBtn.type = 'button';
        mBtn.append(iconEl('file-search', 'h-3.5 w-3.5'), el('span', 'Xem chi tiết'));
        mBtn.addEventListener('click', () => openBookingDetail(item.id));

        card.append(cardTop, cardBody, mBtn);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function buildKvCell(label, valueText, isItalicMuted = false) {
      const wrap = el('div');
      wrap.append(
        el('div', label, 'text-slate-500'),
        el('div', valueText, isItalicMuted ? 'italic text-slate-400 mt-0.5' : 'font-semibold text-slate-900 mt-0.5 break-words')
      );
      return wrap;
    }

    function renderDetailContent() {
      detailLoadingBox.classList.toggle('hidden', !loadingDetail);
      detailErrorBox.classList.toggle('hidden', loadingDetail || !detailErrorMsg);
      detailBody.classList.toggle('hidden', loadingDetail || Boolean(detailErrorMsg) || !openedBooking);

      if (loadingDetail) {
        detailTitle.textContent = 'Chi tiết đơn đặt';
        detailCodeChip.classList.add('hidden');
        detailStatusBadge.classList.add('hidden');
        detailSub.textContent = `Đang đọc thông tin đơn trong phạm vi cơ sở ${selectedFacilityId}…`;
        return;
      }

      if (detailErrorMsg) {
        detailTitle.textContent = detailIsNotFound ? 'Không tìm thấy đơn đặt' : 'Không tải được chi tiết đơn';
        detailCodeChip.classList.add('hidden');
        detailStatusBadge.classList.add('hidden');
        detailSub.textContent = `Phản hồi tra cứu trong phạm vi cơ sở ${selectedFacilityId}`;
        detailErrTitle.textContent = detailIsNotFound ? 'Không tìm thấy đơn trong cơ sở này' : 'Đã xảy ra lỗi khi đọc chi tiết đơn';
        detailErrMsgEl.textContent = detailErrorMsg;
        detailRetryBtn.classList.toggle('hidden', detailIsNotFound);
        refreshIcons();
        return;
      }

      if (!openedBooking) return;
      const b = openedBooking;
      const st = statusMeta(b.status);

      detailTitle.textContent = 'Chi tiết đơn đặt';
      detailCodeChip.textContent = b.code || b.id || '—';
      detailCodeChip.classList.remove('hidden');
      detailStatusBadge.textContent = st.label;
      detailStatusBadge.className = `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${st.cls}`;
      detailStatusBadge.classList.remove('hidden');
      detailSub.textContent = 'Chế độ chỉ đọc — hiển thị đúng dữ liệu đã lưu trên đơn.';

      detailBody.replaceChildren();

      const facObj = selectedFacilityObj();
      if (isManagerRole && facObj && facObj.status === 'INACTIVE') {
        const notice = el('div', undefined, 'rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 flex items-center gap-2');
        notice.append(iconEl('info', 'h-4 w-4 text-slate-500 shrink-0'), el('span', 'Cơ sở này đã ngừng hoạt động. Dữ liệu bên dưới là thông tin đơn lịch sử đã lưu.'));
        detailBody.append(notice);
      }

      // 1. Thông tin chung & sân
      const sec1 = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3');
      const sec1Title = el('div', undefined, 'text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5');
      sec1Title.append(iconEl('clipboard-list', 'h-3.5 w-3.5 text-emerald-600'), el('span', 'Thông tin sân & đơn đặt'));
      const g1 = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs');
      g1.append(
        buildKvCell('Mã đơn', b.code || 'Chưa có thông tin', !b.code),
        buildKvCell('Cơ sở', resolveFacilityDisplayText(b.facilityId || selectedFacilityId)),
        buildKvCell('Sân', b.courtId || 'Chưa có thông tin', !b.courtId),
        buildKvCell('Môn thể thao', resolveSportLabel(b.sportCode), !b.sportCode),
        buildKvCell('Số người chơi', hasNumericValue(b.players) ? `${Number(b.players)} người` : 'Chưa có thông tin', !hasNumericValue(b.players)),
        buildKvCell('Nguồn đặt', sourceLabel(b.source), b.source === null || b.source === undefined || b.source === '')
      );
      sec1.append(sec1Title, g1);

      // 2. Thông tin khách hàng hiện tại
      const sec2 = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-2.5');
      const sec2Title = el('div', undefined, 'text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5');
      sec2Title.append(iconEl('user', 'h-3.5 w-3.5 text-emerald-600'), el('span', 'Thông tin khách hàng hiện có'));
      const g2 = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs');
      g2.append(
        buildKvCell('Họ tên khách', b.customerName || 'Chưa có thông tin', !b.customerName),
        buildKvCell('Số điện thoại', b.customerPhone || 'Chưa có thông tin', !b.customerPhone)
      );
      sec2.append(sec2Title, g2);
      if (!b.customerName || !b.customerPhone) {
        sec2.append(el('p', 'Một số thông tin liên hệ hiện không có sẵn trong dữ liệu trả về.', 'text-[11px] text-slate-500'));
      }

      // 3. Thời gian đặt sân
      const sec3 = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3');
      const sec3Title = el('div', undefined, 'text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5');
      sec3Title.append(iconEl('clock', 'h-3.5 w-3.5 text-emerald-600'), el('span', 'Ngày đặt sân & khung giờ'));
      const g3 = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs');
      const slotFieldWrap = el('div');
      slotFieldWrap.append(el('div', 'Các khung giờ đã lưu', 'text-slate-500 mb-1'), renderSlotChipList(b.slotStarts));
      g3.append(
        buildKvCell('Ngày đặt sân', formatBookingDate(b.bookingDate), !b.bookingDate),
        slotFieldWrap,
        buildKvCell('Thời điểm bắt đầu (Giờ Việt Nam)', formatVnTime(b.startAt), !b.startAt),
        buildKvCell('Thời điểm kết thúc (Giờ Việt Nam)', formatVnTime(b.endAt), !b.endAt)
      );
      sec3.append(sec3Title, g3);

      // 4. Ba khoản tiền đã lưu (chỉ đọc, không suy đoán công nợ/hoàn/tính lại giá)
      const sec4 = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-2.5');
      const sec4Head = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-1');
      const sec4Title = el('div', undefined, 'text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5');
      sec4Title.append(iconEl('wallet', 'h-3.5 w-3.5 text-emerald-600'), el('span', 'Số tiền đã lưu trên đơn'));
      sec4Head.append(sec4Title, el('span', 'Hiển thị nguyên trạng đã lưu, không tính lại theo bảng giá hiện tại', 'text-[11px] text-slate-500'));
      sec4.append(sec4Head);

      if (!b.pricing || typeof b.pricing !== 'object') {
        sec4.append(el('div', 'Chưa có thông tin thanh toán được lưu trên đơn này.', 'rounded-xl border border-dashed border-slate-200 bg-white px-4 py-3 text-xs text-slate-500'));
      } else {
        const pGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-2.5');
        [
          ['Tổng tiền', b.pricing.totalVnd, 'text-slate-900'],
          ['Tiền cọc', b.pricing.depositVnd, 'text-slate-900'],
          ['Đã thanh toán', b.pricing.paidVnd, 'text-emerald-700']
        ].forEach(([lbl, val, numCls]) => {
          const box = el('div', undefined, 'rounded-xl border border-slate-200 bg-white p-3');
          const txt = formatVndStrict(val);
          const missing = txt === 'Chưa có thông tin';
          box.append(
            el('div', lbl, 'text-[11px] font-semibold text-slate-500'),
            el('div', txt, missing ? 'text-xs italic text-slate-400 mt-1.5' : `text-base font-bold mt-1 ${numCls}`)
          );
          pGrid.append(box);
        });
        sec4.append(pGrid);
      }

      detailBody.append(sec1, sec2, sec3, sec4);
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

      const roleBlocked = viewStatus === 'role-blocked';
      const facForbidden = viewStatus === 'forbidden';
      const noFac = viewStatus === 'no-facility';

      headerActions.classList.toggle('hidden', roleBlocked);
      scopePanel.classList.toggle('hidden', roleBlocked);
      filterForm.classList.toggle('hidden', roleBlocked || facForbidden || noFac || viewStatus === 'loading' || viewStatus === 'error');
      clearFilterBtn.disabled = !hasActiveFilters();
      reloadBtn.disabled = viewStatus === 'loading';

      if (roleBlocked || facForbidden) {
        forbidTitle.textContent = roleBlocked ? 'Không có quyền tra cứu đơn đặt' : 'Không có quyền truy cập đơn đặt của cơ sở';
        forbidDesc.textContent = forbiddenMsg || 'Chức năng Tra cứu đơn đặt chỉ dành cho Nhân viên được phân công, Chủ cơ sở hoặc Quản trị viên.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (noFac) {
        needFacTitle.textContent = isStaffRole ? 'Nhập mã cơ sở được phân công trước khi tra cứu' : 'Chọn cơ sở trước khi tra cứu đơn đặt';
        needFacDesc.textContent = isStaffRole
          ? 'Nhập mã cơ sở nơi bạn trực quầy vào ô phía trên và nhấn “Mở danh sách đơn”. Hệ thống chỉ hiển thị đơn sau khi xác nhận đúng cơ sở.'
          : 'Chọn một cơ sở trong danh sách phía trên để xem đơn đặt sân (bao gồm cả đơn lịch sử ở cơ sở đã ngừng hoạt động).';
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
        const filtered = hasActiveFilters();
        emptyTitle.textContent = filtered ? 'Không tìm thấy đơn phù hợp với bộ lọc' : 'Chưa có đơn đặt nào tại cơ sở';
        emptyDesc.textContent = filtered
          ? `Không có đơn đặt nào tại cơ sở ${selectedFacilityId} khớp với điều kiện bạn vừa lọc.`
          : `Chưa có đơn đặt sân nào được ghi nhận tại cơ sở ${selectedFacilityId}.`;
        emptyClearBtn.classList.toggle('hidden', !filtered);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const displayTotalPages = Math.max(1, totalPages);
      const fromIdx = page * size + 1;
      const toIdx = fromIdx + items.length - 1;
      summaryEl.textContent = `Hiển thị ${fromIdx}–${toIdx} trên tổng ${totalElements} đơn của ${resolveFacilityDisplayText(selectedFacilityId)}`;
      pageInfoEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · Tổng ${totalElements} đơn`;
      pageSizeSelect.value = String(size);
      prevBtn.disabled = page <= 0;
      nextBtn.disabled = page + 1 >= displayTotalPages;

      dataRegion.classList.remove('hidden');
      renderListRowsOnly();
    }

    async function loadSportCategories(signal) {
      if (!isAuthorizedRole) return;
      try {
        const res = await SB.request('/categories?type=SPORT', { signal });
        if (mountGeneration !== state.generation || mountSignal?.aborted || !content.isConnected) return;
        const rows = Array.isArray(res?.data) ? res.data : [];
        rows.forEach(cat => {
          if (cat?.code && cat?.name) {
            sportNameByCode.set(String(cat.code).trim(), String(cat.name));
          }
        });
        if (viewStatus === 'ready' && items.length) renderListRowsOnly();
        if (openedBooking && !loadingDetail && !detailErrorMsg) renderDetailContent();
      } catch (error) {
        if (error.name === 'AbortError' || error.status === 401) return;
        // Lỗi tải danh mục phụ trợ không làm hỏng chức năng tra cứu đơn; giữ hiển thị mã môn gốc an toàn.
      }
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

    async function loadBookings() {
      if (!isAuthorizedRole) {
        wipePrivateData({ resetFilters: true });
        viewStatus = 'role-blocked';
        forbiddenMsg = 'Chức năng Tra cứu đơn đặt chỉ dành cho Nhân viên, Chủ cơ sở hoặc Quản trị viên.';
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
      listController = new AbortController();
      const signal = mergeSignals(mountSignal, listController.signal);
      const reqId = ++listRequestNumber;
      const targetFacId = selectedFacilityId;

      viewStatus = 'loading';
      loadErrorMsg = '';
      render();

      try {
        const query = SB.query({
          facilityId: targetFacId,
          keyword: appliedKeyword || null,
          day: appliedDay || null,
          status: appliedStatus || null,
          page,
          size
        });
        const res = await SB.request(`/staff/bookings${query}`, { signal });
        if (mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacId !== selectedFacilityId) return;

        const data = res.data || {};
        items = Array.isArray(data.items) ? data.items : [];
        totalElements = Number(data.totalElements ?? items.length);
        totalPages = Number(data.totalPages ?? (totalElements > 0 ? 1 : 0));
        if (Number.isFinite(Number(data.page))) page = Number(data.page);
        if (Number.isFinite(Number(data.size)) && Number(data.size) > 0) size = Number(data.size);
        viewStatus = 'ready';
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== listRequestNumber || targetFacId !== selectedFacilityId) return;
        if (error.status === 401) return;

        wipePrivateData();
        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || `Bạn không có quyền tra cứu đơn đặt của cơ sở ${targetFacId}.`;
          render();
          return;
        }
        viewStatus = 'error';
        loadErrorMsg = error.message || 'Không tải được danh sách đơn đặt.';
        render();
      }
    }

    async function openBookingDetail(bookingId) {
      if (!selectedFacilityId || !bookingId) return;
      lastFocused = document.activeElement;
      const targetFacId = selectedFacilityId;
      const targetBookingId = String(bookingId);

      detailController?.abort();
      detailController = new AbortController();
      const signal = mergeSignals(mountSignal, detailController.signal);
      const reqId = ++detailRequestNumber;

      // Xóa ngay chi tiết cũ để không bao giờ lộ dữ liệu đơn/cơ sở trước đó trong lúc chờ hoặc khi lỗi.
      openedBooking = null;
      openedBookingTargetId = targetBookingId;
      detailIsNotFound = false;

      if (!VALID_ID_RE.test(targetBookingId)) {
        loadingDetail = false;
        detailErrorMsg = 'Mã đơn không hợp lệ để tra cứu chi tiết.';
        detailModal.classList.remove('hidden');
        renderDetailContent();
        detailCloseBtn.focus();
        return;
      }

      loadingDetail = true;
      detailErrorMsg = '';

      detailModal.classList.remove('hidden');
      renderDetailContent();
      detailCloseBtn.focus();

      try {
        const res = await SB.request(`/staff/bookings/${enc(targetBookingId)}${SB.query({ facilityId: targetFacId })}`, { signal });
        if (
          mountGeneration !== state.generation ||
          reqId !== detailRequestNumber ||
          targetFacId !== selectedFacilityId ||
          openedBookingTargetId !== targetBookingId
        ) {
          return;
        }

        const data = res.data;
        if (!data || typeof data !== 'object') {
          throw new Error('Không đọc được thông tin chi tiết đơn đặt.');
        }

        openedBooking = data;
        loadingDetail = false;
        detailErrorMsg = '';
        detailIsNotFound = false;
        renderDetailContent();
      } catch (error) {
        if (
          error.name === 'AbortError' ||
          mountGeneration !== state.generation ||
          reqId !== detailRequestNumber ||
          targetFacId !== selectedFacilityId ||
          openedBookingTargetId !== targetBookingId
        ) {
          return;
        }

        loadingDetail = false;
        openedBooking = null;
        if (error.status === 401) return;

        if (error.status === 403) {
          wipePrivateData();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || `Bạn không có quyền xem chi tiết đơn tại cơ sở ${targetFacId}.`;
          render();
          return;
        }

        if (error.status === 404) {
          // 404 chi tiết đơn: bỏ chi tiết cũ, báo rõ không tìm thấy trong cơ sở, không suy ra cả cơ sở rỗng.
          detailIsNotFound = true;
          detailErrorMsg = error.message || `Không tìm thấy đơn này trong phạm vi cơ sở ${targetFacId}.`;
          renderDetailContent();
          return;
        }

        detailIsNotFound = false;
        detailErrorMsg = error.message || 'Không tải được chi tiết đơn đặt.';
        renderDetailContent();
      }
    }

    function forceCloseDetailModal() {
      detailController?.abort();
      detailRequestNumber++;
      loadingDetail = false;
      openedBooking = null;
      openedBookingTargetId = '';
      detailErrorMsg = '';
      detailIsNotFound = false;
      detailModal.classList.add('hidden');
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') {
        lastFocused.focus();
      }
      lastFocused = null;
    }

    async function handleFacilityChangeRequest(nextFacId) {
      const normalized = String(nextFacId || '').trim();
      if (normalized === selectedFacilityId && viewStatus !== 'forbidden' && viewStatus !== 'error') return;

      forceCloseDetailModal();
      listController?.abort();
      listRequestNumber++;
      wipePrivateData({ resetFilters: true });
      selectedFacilityId = normalized;
      state.facility = normalized;
      await loadBookings();
    }

    async function initializeWorkspace() {
      if (!isAuthorizedRole) {
        wipePrivateData({ resetFilters: true });
        viewStatus = 'role-blocked';
        forbiddenMsg = 'Chức năng Tra cứu đơn đặt chỉ dành cho Nhân viên được phân công, Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      facilityController?.abort();
      sportController?.abort();
      facilityController = new AbortController();
      sportController = new AbortController();
      const facSignal = mergeSignals(mountSignal, facilityController.signal);
      const catSignal = mergeSignals(mountSignal, sportController.signal);
      const facReqId = ++facilityRequestNumber;

      // Nạp bản đồ tên môn từ danh mục hệ thống (đọc phụ trợ cho mọi vai trò, lỗi không chặn tra cứu).
      loadSportCategories(catSignal);

      if (isManagerRole) {
        const listPromise = loadAllManagedFacilities(facSignal).catch(error => {
          if (error.name === 'AbortError') throw error;
          if (error.status === 401 || error.status === 403) throw error;
          facilitiesError = error.message || 'Không tải được danh sách cơ sở.';
        });

        if (selectedFacilityId) {
          await Promise.all([listPromise, loadBookings()]).catch(error => {
            if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
            if (error.status === 401) return;
            if (error.status === 403) {
              wipePrivateData({ resetFilters: true });
              viewStatus = 'forbidden';
              forbiddenMsg = error.message || 'Bạn không có quyền tra cứu đơn đặt.';
              render();
            }
          });
          if (mountGeneration === state.generation && viewStatus !== 'forbidden' && viewStatus !== 'role-blocked') {
            renderFacilityControls();
          }
        } else {
          viewStatus = 'no-facility';
          render();
          try {
            await listPromise;
            if (mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
            if (viewStatus !== 'forbidden' && viewStatus !== 'role-blocked') renderFacilityControls();
          } catch (error) {
            if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
            if (error.status === 401) return;
            if (error.status === 403) {
              wipePrivateData({ resetFilters: true });
              viewStatus = 'forbidden';
              forbiddenMsg = error.message || 'Bạn không có quyền tra cứu đơn đặt.';
              render();
            }
          }
        }
      } else {
        // STAFF: không gọi /owner/facilities hoặc danh sách công khai.
        if (selectedFacilityId) {
          await loadBookings();
        } else {
          viewStatus = 'no-facility';
          render();
        }
      }
    }

    // Gắn sự kiện tương tác
    facSelect.addEventListener('change', () => {
      handleFacilityChangeRequest(facSelect.value);
    });

    staffScopeForm.addEventListener('submit', event => {
      event.preventDefault();
      staffScopeErr.classList.add('hidden');
      const val = staffFacInput.value.trim();
      if (!val) {
        staffScopeErr.textContent = 'Vui lòng nhập mã cơ sở được phân công trước khi mở danh sách đơn.';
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
        forceCloseDetailModal();
        page = 0;
        loadBookings();
        return;
      }
      handleFacilityChangeRequest(val);
    });

    filterForm.addEventListener('submit', event => {
      event.preventDefault();
      filterErrText.classList.add('hidden');

      const nextKw = kwInput.value.trim();
      if (nextKw.length > MAX_KEYWORD_LEN) {
        filterErrText.textContent = `Từ khóa tìm kiếm tối đa ${MAX_KEYWORD_LEN} ký tự.`;
        filterErrText.classList.remove('hidden');
        kwInput.focus();
        return;
      }

      const nextDay = dayInput.value.trim();
      if (nextDay && !isValidDayFilter(nextDay)) {
        filterErrText.textContent = 'Ngày đặt sân không hợp lệ (cần đúng dạng yyyy-MM-dd).';
        filterErrText.classList.remove('hidden');
        dayInput.focus();
        return;
      }

      const nextStatus = statusSelect.value.trim();
      if (nextStatus && !ALLOWED_STATUSES.includes(nextStatus)) {
        filterErrText.textContent = 'Trạng thái lọc không hợp lệ.';
        filterErrText.classList.remove('hidden');
        statusSelect.focus();
        return;
      }

      appliedKeyword = nextKw;
      appliedDay = nextDay;
      appliedStatus = nextStatus;
      page = 0;
      loadBookings();
    });

    function clearAllFiltersAndReload() {
      filterErrText.classList.add('hidden');
      appliedKeyword = '';
      appliedDay = '';
      appliedStatus = '';
      kwInput.value = '';
      dayInput.value = '';
      statusSelect.value = '';
      page = 0;
      loadBookings();
    }

    clearFilterBtn.addEventListener('click', clearAllFiltersAndReload);
    emptyClearBtn.addEventListener('click', clearAllFiltersAndReload);

    pageSizeSelect.addEventListener('change', () => {
      const n = Number(pageSizeSelect.value);
      size = Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_PAGE_SIZE;
      page = 0;
      loadBookings();
    });

    prevBtn.addEventListener('click', () => {
      if (page > 0) {
        page--;
        loadBookings();
      }
    });

    nextBtn.addEventListener('click', () => {
      if (page + 1 < totalPages) {
        page++;
        loadBookings();
      }
    });

    reloadBtn.addEventListener('click', () => {
      forceCloseDetailModal();
      initializeWorkspace();
    });
    retryBtn.addEventListener('click', () => loadBookings());
    facRetryBtn.addEventListener('click', () => initializeWorkspace());

    detailCloseBtn.addEventListener('click', forceCloseDetailModal);
    detailFooterCloseBtn.addEventListener('click', forceCloseDetailModal);
    detailErrBackBtn.addEventListener('click', forceCloseDetailModal);
    detailRetryBtn.addEventListener('click', () => {
      if (openedBookingTargetId) openBookingDetail(openedBookingTargetId);
    });
    detailModal.addEventListener('click', event => {
      if (event.target === detailModal) forceCloseDetailModal();
    });

    document.addEventListener('keydown', event => {
      if (detailModal.classList.contains('hidden')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        forceCloseDetailModal();
      } else {
        trapModalTab(detailModal, event);
      }
    }, mountSignal ? { signal: mountSignal } : undefined);

    window.addEventListener('sb-session-expired', () => {
      facilityController?.abort();
      sportController?.abort();
      listController?.abort();
      detailController?.abort();
      facilities = [];
      wipePrivateData({ resetFilters: true });
      content.replaceChildren();
    }, mountSignal ? { signal: mountSignal } : undefined);

    await initializeWorkspace();
  }

  window.SBBookings = { mount };
})();
