/* UC26 — Nhật ký hoạt động chỉ đọc (chỉ ADMIN). */
(() => {
  'use strict';

  const DEFAULT_SIZE = 20;
  const MIN_SIZE = 1;
  const MAX_SIZE = 100;
  const VALID_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
  const VALID_TYPE_RE = /^[A-Z][A-Z0-9_]{0,49}$/;
  const KNOWN_EVENT_TYPES = ['DATA_CHANGE', 'LOGIN', 'LOGOUT', 'BOOKING_CREATE', 'BOOKING_CANCEL', 'PAYMENT'];

  const EVENT_TYPE_META = {
    LOGIN: { label: 'Đăng nhập', cls: 'bg-sky-50 text-sky-700 border border-sky-200' },
    LOGOUT: { label: 'Đăng xuất', cls: 'bg-slate-100 text-slate-700 border border-slate-200' },
    BOOKING_CREATE: { label: 'Tạo đơn đặt sân', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
    BOOKING_CANCEL: { label: 'Hủy đơn đặt sân', cls: 'bg-amber-50 text-amber-800 border border-amber-200' },
    PAYMENT: { label: 'Thanh toán', cls: 'bg-teal-50 text-teal-800 border border-teal-200' },
    DATA_CHANGE: { label: 'Thay đổi dữ liệu', cls: 'bg-indigo-50 text-indigo-700 border border-indigo-200' }
  };

  const ROLE_LABELS = {
    ADMIN: 'Quản trị viên',
    OWNER: 'Chủ cơ sở',
    STAFF: 'Nhân viên',
    CUSTOMER: 'Khách hàng'
  };

  const ENTITY_TYPE_LABELS = {
    USER: 'Tài khoản',
    BOOKING: 'Đơn đặt sân',
    FACILITY: 'Cơ sở',
    COURT: 'Sân con',
    PRICE_RULE: 'Bảng giá',
    POLICY: 'Chính sách',
    CATEGORY: 'Danh mục',
    PAYMENT: 'Giao dịch'
  };

  const vnTimeFmt = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });

  const vnDateInputFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });

  function currentVnDay() {
    try {
      return vnDateInputFmt.format(new Date());
    } catch {
      return '';
    }
  }

  function currentVnMonth() {
    const day = currentVnDay();
    return day ? day.slice(0, 7) : '';
  }

  function isValidIsoDay(val) {
    const trimmed = String(val || '').trim();
    const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y < 1 || y > 9999) return false;
    const utc = new Date(Date.UTC(0, mo - 1, d));
    utc.setUTCFullYear(y);
    return utc.getUTCFullYear() === y && utc.getUTCMonth() === mo - 1 && utc.getUTCDate() === d;
  }

  function isValidYearMonth(val) {
    const trimmed = String(val || '').trim();
    const m = trimmed.match(/^(\d{4})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    return y >= 1 && y <= 9999 && mo >= 1 && mo <= 12;
  }

  function formatVnTimestamp(iso) {
    if (iso === null || iso === undefined || iso === '') return 'Chưa có thông tin';
    const ms = Date.parse(String(iso));
    if (!Number.isFinite(ms)) return 'Chưa có thông tin';
    try {
      const parts = vnTimeFmt.formatToParts(new Date(ms));
      const pick = type => (parts.find(p => p.type === type) || {}).value || '';
      const hh = pick('hour');
      const mm = pick('minute');
      const ss = pick('second');
      const dd = pick('day');
      const mo = pick('month');
      const yyyy = pick('year');
      if (hh && mm && ss && dd && mo && yyyy) {
        return `${hh}:${mm}:${ss} · ${dd}/${mo}/${yyyy}`;
      }
    } catch {
      // Fallback sang định dạng trực tiếp nếu trình duyệt thiếu formatToParts.
    }
    return vnTimeFmt.format(new Date(ms));
  }

  function formatHumanDate(ymd) {
    const m = String(ymd || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(ymd || '');
  }

  function formatHumanMonth(ym) {
    const m = String(ym || '').trim().match(/^(\d{4})-(\d{2})$/);
    return m ? `${m[2]}/${m[1]}` : String(ym || '');
  }

  function typeMeta(typeCode) {
    if (typeCode === null || typeCode === undefined || typeCode === '') {
      return { label: 'Chưa có thông tin', cls: 'bg-slate-100 text-slate-600 border border-slate-200' };
    }
    const key = String(typeCode).trim();
    return EVENT_TYPE_META[key] || { label: key, cls: 'bg-slate-100 text-slate-700 border border-slate-200' };
  }

  function roleDisplay(roleCode) {
    if (roleCode === null || roleCode === undefined || roleCode === '') {
      return { text: 'Không có thông tin vai trò lịch sử', missing: true };
    }
    const key = String(roleCode).trim();
    return { text: ROLE_LABELS[key] || key, missing: false };
  }

  function entityDisplay(entityType, entityId) {
    if (!entityType && !entityId) {
      return { primary: 'Chưa có thông tin', secondary: '', missing: true };
    }
    const label = entityType ? (ENTITY_TYPE_LABELS[String(entityType).trim()] || String(entityType)) : 'Chưa rõ đối tượng';
    return { primary: label, secondary: entityId ? String(entityId) : 'Chưa có mã đối tượng', missing: false };
  }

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
    const focusables = [...modalEl.querySelectorAll('button:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      .filter(n => n.offsetParent !== null || n === modalEl.ownerDocument?.activeElement);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && modalEl.ownerDocument?.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && modalEl.ownerDocument?.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const mountSignal = state.controller?.signal;
    const role = SB.me?.role || '';
    const isAdmin = role === 'ADMIN';

    let queryMode = 'day'; // 'day' | 'user'
    let size = DEFAULT_SIZE;
    let appliedParams = null; // { queryMode, day, type, userId, month, size }

    let items = [];
    let hasMore = false;
    let nextCursor = null;

    let viewStatus = isAdmin ? 'idle' : 'forbidden'; // idle | loading | ready | error | forbidden
    let initialErrorMsg = '';
    let initialErrorIsUnavailable = false;
    let loadMoreErrorMsg = '';
    let loadMoreIsBadCursor = false;
    let isLoadingMore = false;

    let openedEvent = null;
    let lastFocused = null;
    let requestToken = 0;
    let activeController = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-5 min-w-0 w-full');

    // 1. Tiêu đề + Nhãn phạm vi + Nút Tải lại
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const titleEl = el('h2', 'Nhật ký hoạt động', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight');
    titleEl.id = 'uc26-page-title';
    const scopeBadge = el('span', 'Chỉ dành cho Quản trị viên', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    const roBadge = el('span', 'Chế độ chỉ đọc', 'inline-flex items-center rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600');
    titleTop.append(titleEl, scopeBadge, roBadge);
    const descEl = el('p', 'Tra cứu các sự kiện đã ghi nhận trên hệ thống theo ngày và loại sự kiện hoặc theo người thực hiện và tháng.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.id = 'uc26-reload-btn';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));
    headerActions.append(reloadBtn);
    headerRow.append(titleBox, headerActions);

    // Trạng thái Không có quyền
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.id = 'uc26-forbidden';
    forbiddenState.setAttribute('role', 'alert');
    const forbidIcon = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIcon.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền xem nhật ký hoạt động', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', 'Chức năng Nhật ký hoạt động chỉ dành riêng cho Quản trị viên hệ thống.', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    forbiddenState.append(forbidIcon, forbidTitle, forbidDesc);

    // 2 & 3. Bộ chọn 2 chế độ tra cứu tách biệt (không trộn)
    const filterForm = el('form', undefined, 'hidden rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-4');
    filterForm.id = 'uc26-filter-form';
    filterForm.noValidate = true;

    const modeSection = el('div', undefined, 'space-y-2');
    modeSection.append(el('div', 'Chế độ tra cứu (chọn một trong hai nhóm, không trộn chung)', 'text-xs font-bold text-slate-700'));
    const modeGroup = el('div', undefined, 'inline-flex flex-wrap gap-2');
    modeGroup.setAttribute('role', 'radiogroup');
    modeGroup.setAttribute('aria-label', 'Chế độ tra cứu nhật ký');

    const modeDayBtn = el('button', undefined, '');
    modeDayBtn.type = 'button';
    modeDayBtn.id = 'uc26-mode-day-btn';
    modeDayBtn.append(iconEl('calendar-days', 'h-4 w-4'), el('span', 'Theo ngày và loại sự kiện'));

    const modeUserBtn = el('button', undefined, '');
    modeUserBtn.type = 'button';
    modeUserBtn.id = 'uc26-mode-user-btn';
    modeUserBtn.append(iconEl('user-check', 'h-4 w-4'), el('span', 'Theo người thực hiện và tháng'));

    modeGroup.append(modeDayBtn, modeUserBtn);
    modeSection.append(modeGroup);

    // Nhóm 1: Theo ngày + loại sự kiện
    const dayFields = el('div', undefined, 'grid grid-cols-1 md:grid-cols-12 gap-3 items-start');
    dayFields.id = 'uc26-day-fields';

    const dayCol = el('div', undefined, 'md:col-span-4 min-w-0');
    const dayLbl = el('label', 'Ngày hoạt động', 'block text-xs font-semibold text-slate-700 mb-1.5');
    dayLbl.htmlFor = 'uc26-day';
    const dayInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    dayInput.id = 'uc26-day';
    dayInput.type = 'date';
    dayInput.name = 'day';
    dayInput.value = currentVnDay();
    dayCol.append(dayLbl, dayInput, el('p', 'Bắt buộc chọn 1 ngày cụ thể theo giờ Việt Nam.', 'text-[11px] text-slate-500 mt-1'));

    const typeCol = el('div', undefined, 'md:col-span-5 min-w-0');
    const typeLbl = el('label', 'Loại sự kiện', 'block text-xs font-semibold text-slate-700 mb-1.5');
    typeLbl.htmlFor = 'uc26-type';
    const typeSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    typeSelect.id = 'uc26-type';
    typeSelect.name = 'type';
    KNOWN_EVENT_TYPES.forEach(code => {
      const opt = el('option', EVENT_TYPE_META[code].label);
      opt.value = code;
      typeSelect.append(opt);
    });
    typeCol.append(typeLbl, typeSelect, el('p', 'Bắt buộc chọn 1 loại sự kiện khi lọc theo ngày.', 'text-[11px] text-slate-500 mt-1'));

    const sizeDayCol = el('div', undefined, 'md:col-span-3 min-w-0');
    const sizeDayLbl = el('label', 'Số dòng mỗi lần tải', 'block text-xs font-semibold text-slate-700 mb-1.5');
    sizeDayLbl.htmlFor = 'uc26-size-day';
    const sizeDaySelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    sizeDaySelect.id = 'uc26-size-day';
    [10, 20, 50, 100].forEach(n => {
      const opt = el('option', `${n} sự kiện`);
      opt.value = String(n);
      if (n === DEFAULT_SIZE) opt.selected = true;
      sizeDaySelect.append(opt);
    });
    sizeDayCol.append(sizeDayLbl, sizeDaySelect);

    dayFields.append(dayCol, typeCol, sizeDayCol);

    // Nhóm 2: Theo người thực hiện + tháng
    const userFields = el('div', undefined, 'hidden space-y-3');
    userFields.id = 'uc26-user-fields';

    const userGrid = el('div', undefined, 'grid grid-cols-1 md:grid-cols-12 gap-3 items-start');
    const userIdCol = el('div', undefined, 'md:col-span-5 min-w-0');
    const userIdLbl = el('label', 'Mã người thực hiện', 'block text-xs font-semibold text-slate-700 mb-1.5');
    userIdLbl.htmlFor = 'uc26-user-id';
    const userIdInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    userIdInput.id = 'uc26-user-id';
    userIdInput.type = 'text';
    userIdInput.name = 'userId';
    userIdInput.maxLength = 128;
    userIdInput.placeholder = 'Nhập mã người đã thực hiện thao tác…';
    userIdCol.append(
      userIdLbl,
      userIdInput,
      el('p', 'Là mã người đã thao tác (không phải mã đối tượng bị sửa); vẫn tra được lịch sử người không còn tài khoản.', 'text-[11px] text-slate-500 mt-1')
    );

    const monthCol = el('div', undefined, 'md:col-span-4 min-w-0');
    const monthLbl = el('label', 'Tháng hoạt động', 'block text-xs font-semibold text-slate-700 mb-1.5');
    monthLbl.htmlFor = 'uc26-month';
    const monthInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    monthInput.id = 'uc26-month';
    monthInput.type = 'month';
    monthInput.name = 'month';
    monthInput.value = currentVnMonth();
    monthCol.append(monthLbl, monthInput, el('p', 'Bắt buộc chọn tháng theo giờ Việt Nam.', 'text-[11px] text-slate-500 mt-1'));

    const sizeUserCol = el('div', undefined, 'md:col-span-3 min-w-0');
    const sizeUserLbl = el('label', 'Số dòng mỗi lần tải', 'block text-xs font-semibold text-slate-700 mb-1.5');
    sizeUserLbl.htmlFor = 'uc26-size-user';
    const sizeUserSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    sizeUserSelect.id = 'uc26-size-user';
    [10, 20, 50, 100].forEach(n => {
      const opt = el('option', `${n} sự kiện`);
      opt.value = String(n);
      if (n === DEFAULT_SIZE) opt.selected = true;
      sizeUserSelect.append(opt);
    });
    sizeUserCol.append(sizeUserLbl, sizeUserSelect);

    userGrid.append(userIdCol, monthCol, sizeUserCol);

    const roleMissingNote = el('div', undefined, 'rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-700 flex items-start gap-2');
    roleMissingNote.append(
      iconEl('info', 'h-4 w-4 text-slate-500 shrink-0 mt-0.5'),
      el('span', 'Chế độ tra cứu theo người thực hiện không lưu vai trò lịch sử tại thời điểm thao tác; giao diện sẽ hiển thị “Không có thông tin vai trò lịch sử”.')
    );
    userFields.append(userGrid, roleMissingNote);

    const filterErrEl = el('p', '', 'hidden text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2');
    filterErrEl.id = 'uc26-filter-err';
    filterErrEl.setAttribute('role', 'alert');

    const filterFoot = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-200/80');
    filterFoot.append(el('p', 'Không hỗ trợ lọc cơ sở, khoảng nhiều ngày hoặc tìm tự do trong nội dung. Đổi chế độ hoặc thay bộ lọc sẽ làm mới danh sách.', 'text-[11px] text-slate-500'));
    const filterBtns = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');

    const clearBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition');
    clearBtn.type = 'button';
    clearBtn.id = 'uc26-clear-btn';
    clearBtn.append(iconEl('x', 'h-4 w-4'), el('span', 'Xóa bộ lọc'));

    const submitBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 text-sm font-semibold text-white cursor-pointer transition');
    submitBtn.type = 'submit';
    submitBtn.id = 'uc26-submit-btn';
    submitBtn.append(iconEl('search', 'h-4 w-4'), el('span', 'Tra cứu'));

    filterBtns.append(clearBtn, submitBtn);
    filterFoot.append(filterBtns);

    filterForm.append(modeSection, dayFields, userFields, filterErrEl, filterFoot);

    // Chưa tra cứu
    const idleState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-3');
    idleState.id = 'uc26-idle';
    const idleIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center');
    idleIcon.append(iconEl('scroll-text', 'h-6 w-6'));
    const idleTitle = el('h3', 'Chọn bộ lọc và bấm Tra cứu để xem nhật ký', 'text-base font-bold text-slate-900');
    const idleDesc = el('p', 'Chọn ngày hoạt động kèm loại sự kiện, hoặc chuyển sang chế độ nhập mã người thực hiện kèm tháng rồi nhấn “Tra cứu”.', 'text-xs sm:text-sm text-slate-600 max-w-lg mx-auto');
    idleState.append(idleIcon, idleTitle, idleDesc);

    // Đang tải lần đầu
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.id = 'uc26-loading';
    loadingState.setAttribute('aria-live', 'polite');
    const loadHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải nhật ký hoạt động…'));
    const skelBox = el('div', undefined, 'border border-slate-200 rounded-2xl p-5 space-y-3 bg-white');
    skelBox.append(
      el('div', undefined, 'h-4 w-1/3 rounded bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-10 w-full rounded bg-slate-100 animate-pulse'),
      el('div', undefined, 'h-10 w-11/12 rounded bg-slate-100 animate-pulse')
    );
    loadingState.append(loadHead, skelBox);

    // Lỗi tải lần đầu / Dịch vụ tạm gián đoạn (503) / 400
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.id = 'uc26-error';
    errorState.setAttribute('role', 'alert');
    const errIcon = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIcon.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', '', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const retryInitialBtn = el('button', undefined, 'inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    retryInitialBtn.type = 'button';
    retryInitialBtn.id = 'uc26-retry-initial-btn';
    retryInitialBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIcon, errTitle, errDesc, retryInitialBtn);

    // Danh sách rỗng
    const emptyState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center space-y-3');
    emptyState.id = 'uc26-empty';
    const emptyIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-500 grid place-items-center');
    emptyIcon.append(iconEl('file-search', 'h-6 w-6'));
    emptyState.append(
      emptyIcon,
      el('h3', 'Không có sự kiện nào khớp điều kiện tra cứu', 'text-base font-bold text-slate-900'),
      el('p', 'Chưa có nhật ký nào được ghi nhận cho bộ lọc vừa chọn.', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto')
    );

    // 4 & 5. Vùng dữ liệu + Nút Tải thêm
    const dataRegion = el('div', undefined, 'hidden space-y-4');
    dataRegion.id = 'uc26-data-region';

    const dataHeader = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const countSummaryEl = el('div', '', 'font-semibold text-slate-700');
    countSummaryEl.id = 'uc26-count-summary';
    dataHeader.append(countSummaryEl, el('div', 'Sắp xếp từ sự kiện mới nhất đến cũ hơn · Thời gian hiển thị theo giờ Việt Nam'));

    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[780px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Thời gian', 'py-3 px-3'],
      ['Loại sự kiện', 'py-3 px-3'],
      ['Người thực hiện', 'py-3 px-3'],
      ['Vai trò lịch sử', 'py-3 px-3'],
      ['Đối tượng tác động', 'py-3 px-3'],
      ['Nội dung', 'py-3 px-3'],
      ['Địa chỉ IP', 'py-3 px-3'],
      ['Chi tiết', 'py-3 px-3 text-right']
    ].forEach(([lbl, cls]) => headTr.append(el('th', lbl, cls)));
    thead.append(headTr);
    const tbody = el('tbody', undefined, 'divide-y divide-slate-100 text-sm');
    tableEl.append(thead, tbody);
    tableWrap.append(tableEl);

    const mobileList = el('div', undefined, 'md:hidden space-y-3');

    // Khung Lỗi Tải thêm (giữ nguyên các dòng đã tải)
    const loadMoreErrorBox = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-800');
    loadMoreErrorBox.id = 'uc26-load-more-error';
    loadMoreErrorBox.setAttribute('role', 'alert');
    const lmErrLeft = el('div', undefined, 'flex items-start gap-2');
    const lmErrText = el('span', '');
    lmErrLeft.append(iconEl('alert-circle', 'h-4 w-4 text-rose-600 shrink-0 mt-0.5'), lmErrText);
    const lmErrActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const retryMoreBtn = el('button', undefined, 'inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    retryMoreBtn.type = 'button';
    retryMoreBtn.id = 'uc26-retry-more-btn';
    retryMoreBtn.append(iconEl('rotate-ccw', 'h-3.5 w-3.5'), el('span', 'Thử lại tải thêm'));
    const restartFromTopBtn = el('button', 'Tra cứu lại từ đầu', 'hidden inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 cursor-pointer');
    restartFromTopBtn.type = 'button';
    restartFromTopBtn.id = 'uc26-restart-top-btn';
    lmErrActions.append(retryMoreBtn, restartFromTopBtn);
    loadMoreErrorBox.append(lmErrLeft, lmErrActions);

    // Thanh chân Tải thêm
    const footerBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100');
    const footerInfoEl = el('div', '', 'text-xs text-slate-600 font-medium');
    footerInfoEl.id = 'uc26-footer-info';
    const loadMoreBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition');
    loadMoreBtn.type = 'button';
    loadMoreBtn.id = 'uc26-load-more-btn';
    const loadMoreLabel = el('span', 'Tải thêm');
    loadMoreBtn.append(iconEl('chevrons-down', 'h-4 w-4'), loadMoreLabel);
    footerBar.append(footerInfoEl, loadMoreBtn);

    dataRegion.append(dataHeader, tableWrap, mobileList, loadMoreErrorBox, footerBar);

    wrapper.append(
      headerRow,
      forbiddenState,
      filterForm,
      idleState,
      loadingState,
      errorState,
      emptyState,
      dataRegion
    );

    // 6. Hộp thoại Chi tiết sự kiện chỉ đọc (từ dữ liệu đã tải, không gọi thêm API)
    const detailModal = el('div', undefined, 'hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto');
    detailModal.setAttribute('role', 'dialog');
    detailModal.setAttribute('aria-modal', 'true');
    detailModal.setAttribute('aria-labelledby', 'uc26-detail-title');

    const detailCard = el('div', undefined, 'bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl my-auto max-h-[92vh] flex flex-col overflow-hidden');
    const detailHead = el('div', undefined, 'px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0');
    const detailHeadLeft = el('div', undefined, 'min-w-0 space-y-1');
    const detailTitleRow = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const detailTitle = el('h3', 'Chi tiết sự kiện nhật ký', 'text-lg font-bold text-slate-900 leading-tight');
    detailTitle.id = 'uc26-detail-title';
    const detailTypeBadge = el('span', '', 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap');
    detailTitleRow.append(detailTitle, detailTypeBadge);
    detailHeadLeft.append(detailTitleRow, el('p', 'Hiển thị toàn bộ nội dung gốc đã lưu trong phản hồi hiện tại ở chế độ chỉ đọc.', 'text-xs text-slate-500'));

    const detailCloseBtn = el('button', undefined, 'rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0');
    detailCloseBtn.type = 'button';
    detailCloseBtn.setAttribute('aria-label', 'Đóng chi tiết sự kiện');
    detailCloseBtn.append(iconEl('x', 'h-5 w-5'));
    detailHead.append(detailHeadLeft, detailCloseBtn);

    const detailBody = el('div', undefined, 'p-5 overflow-y-auto space-y-4 text-sm');
    const detailFoot = el('div', undefined, 'px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0');
    const detailFooterCloseBtn = el('button', 'Đóng', 'rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
    detailFooterCloseBtn.type = 'button';
    detailFoot.append(detailFooterCloseBtn);

    detailCard.append(detailHead, detailBody, detailFoot);
    detailModal.append(detailCard);
    wrapper.append(detailModal);
    content.append(wrapper);

    function resetSearchResults({ toIdle = true } = {}) {
      activeController?.abort();
      requestToken++;
      isLoadingMore = false;
      items = [];
      hasMore = false;
      nextCursor = null;
      appliedParams = null;
      initialErrorMsg = '';
      initialErrorIsUnavailable = false;
      loadMoreErrorMsg = '';
      loadMoreIsBadCursor = false;
      tbody.replaceChildren();
      mobileList.replaceChildren();
      loadMoreBtn.classList.add('hidden');
      loadMoreBtn.disabled = false;
      loadMoreLabel.textContent = 'Tải thêm';
      loadMoreErrorBox.classList.add('hidden');
      forceCloseDetailModal();
      if (toIdle && isAdmin) viewStatus = 'idle';
    }

    function openDetailModal(ev) {
      if (!ev || !content.isConnected) return;
      lastFocused = content.ownerDocument?.activeElement || null;
      openedEvent = ev;

      const tMeta = typeMeta(ev.type);
      const rInfo = roleDisplay(ev.role);
      const eInfo = entityDisplay(ev.entityType, ev.entityId);

      detailTypeBadge.textContent = tMeta.label;
      detailTypeBadge.className = `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${tMeta.cls}`;

      detailBody.replaceChildren();

      const makeCell = (lbl, val, missing = false) => {
        const box = el('div');
        box.append(
          el('div', lbl, 'text-slate-500'),
          el('div', val, missing ? 'italic text-slate-400 mt-0.5' : 'font-semibold text-slate-900 mt-0.5 break-all')
        );
        return box;
      };

      const infoCard = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3');
      const infoHead = el('div', undefined, 'text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5');
      infoHead.append(iconEl('info', 'h-3.5 w-3.5 text-emerald-600'), el('span', 'Thông tin sự kiện'));
      const grid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs');
      grid.append(
        makeCell('Thời gian (Giờ Việt Nam)', formatVnTimestamp(ev.occurredAt), !ev.occurredAt),
        makeCell('Loại sự kiện', tMeta.label, !ev.type),
        makeCell('Người thực hiện', ev.userId || 'Chưa có thông tin', !ev.userId),
        makeCell('Vai trò tại thời điểm thực hiện', rInfo.text, rInfo.missing),
        makeCell('Đối tượng bị tác động', eInfo.missing ? eInfo.primary : `${eInfo.primary} (${eInfo.secondary})`, eInfo.missing),
        makeCell('Địa chỉ IP', ev.ip || 'Chưa có thông tin', !ev.ip),
        makeCell('Mã sự kiện', ev.eventId || 'Chưa có thông tin', !ev.eventId)
      );
      infoCard.append(infoHead, grid);

      const rawCard = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-2');
      const rawHead = el('div', undefined, 'text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5');
      rawHead.append(iconEl('file-text', 'h-3.5 w-3.5 text-emerald-600'), el('span', 'Nội dung chi tiết đã lưu'));
      const hasDetail = ev.detail !== null && ev.detail !== undefined && ev.detail !== '';
      rawCard.append(
        rawHead,
        el('div', hasDetail ? ev.detail : 'Chưa có thông tin', hasDetail
          ? 'rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-800 whitespace-pre-wrap break-words font-mono leading-relaxed'
          : 'rounded-xl border border-dashed border-slate-200 bg-white p-3 text-xs italic text-slate-400')
      );

      detailBody.append(infoCard, rawCard);
      detailModal.classList.remove('hidden');
      refreshIcons();
      detailCloseBtn.focus();
    }

    function forceCloseDetailModal() {
      openedEvent = null;
      detailBody.replaceChildren();
      detailModal.classList.add('hidden');
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') {
        lastFocused.focus();
      }
      lastFocused = null;
    }

    function renderRows() {
      tbody.replaceChildren();
      mobileList.replaceChildren();

      items.forEach(ev => {
        const tMeta = typeMeta(ev.type);
        const timeText = formatVnTimestamp(ev.occurredAt);
        const rInfo = roleDisplay(ev.role);
        const eInfo = entityDisplay(ev.entityType, ev.entityId);
        const hasDetail = ev.detail !== null && ev.detail !== undefined && ev.detail !== '';
        const detailText = hasDetail ? String(ev.detail) : 'Chưa có thông tin';
        const hasIp = ev.ip !== null && ev.ip !== undefined && ev.ip !== '';
        const ipText = hasIp ? String(ev.ip) : 'Chưa có thông tin';

        // Bảng Desktop — dùng textContent hoàn toàn để bảo toàn nguyên văn log an toàn XSS
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');

        const tdTime = el('td', undefined, 'py-3 px-3 align-top whitespace-nowrap');
        tdTime.append(el('div', timeText, 'font-semibold text-slate-900 text-xs'), el('div', 'Giờ Việt Nam', 'text-[11px] text-slate-400 mt-0.5'));
        tr.append(tdTime);

        const tdType = el('td', undefined, 'py-3 px-3 align-top whitespace-nowrap');
        tdType.append(el('span', tMeta.label, `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tMeta.cls}`));
        tr.append(tdType);

        const tdActor = el('td', undefined, 'py-3 px-3 align-top whitespace-nowrap');
        tdActor.append(el('div', ev.userId || 'Chưa có thông tin', ev.userId ? 'font-semibold text-slate-900 text-xs' : 'text-xs italic text-slate-400'));
        tr.append(tdActor);

        const tdRole = el('td', undefined, 'py-3 px-3 align-top');
        tdRole.append(el('span', rInfo.text, rInfo.missing
          ? 'text-xs italic text-slate-400'
          : 'inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 whitespace-nowrap'));
        tr.append(tdRole);

        const tdEnt = el('td', undefined, 'py-3 px-3 align-top max-w-[150px]');
        if (eInfo.missing) {
          tdEnt.append(el('span', eInfo.primary, 'text-xs italic text-slate-400'));
        } else {
          tdEnt.append(
            el('div', eInfo.primary, 'font-medium text-slate-800 text-xs whitespace-nowrap'),
            el('div', eInfo.secondary, 'text-[11px] text-slate-500 mt-0.5 break-all')
          );
        }
        tr.append(tdEnt);

        const tdDetail = el('td', undefined, 'py-3 px-3 align-top max-w-[220px]');
        tdDetail.append(el('div', detailText, hasDetail ? 'text-xs text-slate-700 break-words line-clamp-2' : 'text-xs italic text-slate-400'));
        tr.append(tdDetail);

        const tdIp = el('td', undefined, 'py-3 px-3 align-top whitespace-nowrap');
        tdIp.append(el('span', ipText, hasIp ? 'text-xs font-mono text-slate-600' : 'text-xs italic text-slate-400'));
        tr.append(tdIp);

        const tdAct = el('td', undefined, 'py-3 px-3 align-top text-right whitespace-nowrap');
        const viewBtn = el('button', undefined, 'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer transition whitespace-nowrap');
        viewBtn.type = 'button';
        viewBtn.append(iconEl('file-text', 'h-3.5 w-3.5'), el('span', 'Chi tiết'));
        viewBtn.addEventListener('click', () => openDetailModal(ev));
        tdAct.append(viewBtn);
        tr.append(tdAct);

        tbody.append(tr);

        // Thẻ Mobile
        const card = el('article', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'min-w-0 space-y-0.5');
        topLeft.append(
          el('div', timeText, 'font-bold text-xs text-slate-900'),
          el('div', `Người thực hiện: ${ev.userId || 'Chưa có thông tin'}`, 'text-xs text-slate-600 break-words')
        );
        top.append(topLeft, el('span', tMeta.label, `inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold shrink-0 whitespace-nowrap ${tMeta.cls}`));

        const mid = el('div', undefined, 'rounded-xl bg-slate-50 border border-slate-100 p-2.5 text-xs space-y-1.5');
        const rRole = el('div', undefined, 'flex items-start justify-between gap-2');
        rRole.append(
          el('span', 'Vai trò lịch sử', 'text-slate-500 shrink-0 whitespace-nowrap'),
          el('span', rInfo.text, rInfo.missing ? 'italic text-slate-400 text-right' : 'font-semibold text-slate-800 text-right')
        );
        const rEnt = el('div', undefined, 'flex items-start justify-between gap-2');
        rEnt.append(
          el('span', 'Đối tượng', 'text-slate-500 shrink-0 whitespace-nowrap'),
          el('span', eInfo.missing ? eInfo.primary : `${eInfo.primary} · ${eInfo.secondary}`, 'text-right font-medium text-slate-800 break-all')
        );
        const rIp = el('div', undefined, 'flex items-center justify-between gap-2');
        rIp.append(
          el('span', 'Địa chỉ IP', 'text-slate-500 shrink-0 whitespace-nowrap'),
          el('span', ipText, hasIp ? 'font-mono text-slate-700' : 'italic text-slate-400')
        );
        const rDet = el('div', undefined, 'pt-1.5 border-t border-slate-200/70 space-y-1');
        rDet.append(
          el('div', 'Nội dung', 'text-slate-500'),
          el('div', detailText, hasDetail ? 'text-slate-800 break-words line-clamp-2' : 'italic text-slate-400')
        );
        mid.append(rRole, rEnt, rIp, rDet);

        const mBtn = el('button', undefined, 'w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
        mBtn.type = 'button';
        mBtn.append(iconEl('file-text', 'h-3.5 w-3.5'), el('span', 'Xem chi tiết nội dung'));
        mBtn.addEventListener('click', () => openDetailModal(ev));

        card.append(top, mid, mBtn);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function renderModeSwitch() {
      const isDay = queryMode === 'day';
      modeDayBtn.setAttribute('aria-pressed', String(isDay));
      modeUserBtn.setAttribute('aria-pressed', String(!isDay));

      modeDayBtn.className = `px-3.5 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer inline-flex items-center gap-2 ${
        isDay ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-600'
      }`;
      modeUserBtn.className = `px-3.5 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer inline-flex items-center gap-2 ${
        !isDay ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-600'
      }`;

      dayFields.classList.toggle('hidden', !isDay);
      userFields.classList.toggle('hidden', isDay);
      sizeDaySelect.value = String(size);
      sizeUserSelect.value = String(size);
    }

    function render() {
      if (!content.isConnected) return;

      forbiddenState.classList.add('hidden');
      idleState.classList.add('hidden');
      loadingState.classList.add('hidden');
      errorState.classList.add('hidden');
      emptyState.classList.add('hidden');
      dataRegion.classList.add('hidden');

      const blocked = viewStatus === 'forbidden' || !isAdmin;
      headerActions.classList.toggle('hidden', blocked);
      filterForm.classList.toggle('hidden', blocked);
      reloadBtn.disabled = viewStatus === 'loading' || isLoadingMore;
      submitBtn.disabled = viewStatus === 'loading';

      if (blocked) {
        scopeBadge.textContent = 'Không có quyền truy cập';
        forbidDesc.textContent = initialErrorMsg || 'Chức năng Nhật ký hoạt động chỉ dành riêng cho Quản trị viên hệ thống; Chủ cơ sở, Nhân viên và Khách hàng không được phép truy cập.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      scopeBadge.textContent = 'Chỉ dành cho Quản trị viên';
      renderModeSwitch();

      if (viewStatus === 'idle') {
        idleState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'loading') {
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        errTitle.textContent = initialErrorIsUnavailable
          ? 'Dịch vụ nhật ký tạm thời không khả dụng'
          : 'Không tải được nhật ký hoạt động';
        errDesc.textContent = initialErrorMsg || 'Máy chủ tạm thời không phản hồi. Vui lòng thử lại sau.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (!items.length) {
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const modeSummary = appliedParams?.queryMode === 'day'
        ? `Ngày ${formatHumanDate(appliedParams.day)} · ${typeMeta(appliedParams.type).label}`
        : `Người thực hiện ${appliedParams?.userId || ''} · Tháng ${formatHumanMonth(appliedParams?.month || '')}`;
      countSummaryEl.textContent = `Đã tải ${items.length} sự kiện (${modeSummary})`;

      loadMoreErrorBox.classList.toggle('hidden', !loadMoreErrorMsg);
      if (loadMoreErrorMsg) {
        lmErrText.textContent = loadMoreErrorMsg;
        retryMoreBtn.classList.toggle('hidden', loadMoreIsBadCursor);
        restartFromTopBtn.classList.toggle('hidden', !loadMoreIsBadCursor);
      }

      if (hasMore) {
        footerInfoEl.textContent = isLoadingMore
          ? `Đã tải ${items.length} sự kiện · Đang tải thêm sự kiện cũ hơn…`
          : `Đã tải ${items.length} sự kiện · Còn dữ liệu cũ hơn, bấm “Tải thêm” để xem tiếp.`;
        loadMoreBtn.classList.remove('hidden');
        loadMoreBtn.disabled = isLoadingMore;
        loadMoreLabel.textContent = isLoadingMore ? 'Đang tải thêm…' : 'Tải thêm';
      } else {
        footerInfoEl.textContent = `Đã tải ${items.length} sự kiện · Đã tải hết các sự kiện khớp điều kiện.`;
        loadMoreBtn.classList.add('hidden');
        loadMoreBtn.disabled = true;
      }

      dataRegion.classList.remove('hidden');
      renderRows();
    }

    function readAndValidateFilters() {
      filterErrEl.classList.add('hidden');
      filterErrEl.textContent = '';

      if (!Number.isInteger(size) || size < MIN_SIZE || size > MAX_SIZE) {
        filterErrEl.textContent = 'Số dòng mỗi lần tải phải là số nguyên từ 1 đến 100.';
        filterErrEl.classList.remove('hidden');
        return null;
      }

      if (queryMode === 'day') {
        const dayVal = dayInput.value.trim();
        if (!isValidIsoDay(dayVal)) {
          filterErrEl.textContent = 'Ngày hoạt động phải là ngày tồn tại theo định dạng yyyy-MM-dd (năm từ 0001 đến 9999).';
          filterErrEl.classList.remove('hidden');
          dayInput.focus();
          return null;
        }
        const typeVal = typeSelect.value.trim().toUpperCase();
        if (!typeVal || !VALID_TYPE_RE.test(typeVal)) {
          filterErrEl.textContent = 'Vui lòng chọn đúng 1 loại sự kiện hợp lệ khi tra cứu theo ngày.';
          filterErrEl.classList.remove('hidden');
          typeSelect.focus();
          return null;
        }
        return { queryMode: 'day', day: dayVal, type: typeVal, userId: '', month: '', size };
      }

      const userVal = userIdInput.value.trim();
      if (!VALID_ID_RE.test(userVal)) {
        filterErrEl.textContent = 'Mã người thực hiện phải dài 1–128 ký tự (chỉ gồm chữ, số, dấu gạch dưới hoặc gạch ngang).';
        filterErrEl.classList.remove('hidden');
        userIdInput.focus();
        return null;
      }
      const monthVal = monthInput.value.trim();
      if (!isValidYearMonth(monthVal)) {
        filterErrEl.textContent = 'Tháng hoạt động phải hợp lệ theo định dạng yyyy-MM (năm từ 0001 đến 9999).';
        filterErrEl.classList.remove('hidden');
        monthInput.focus();
        return null;
      }
      return { queryMode: 'user', day: '', type: '', userId: userVal, month: monthVal, size };
    }

    function buildQueryParams(params, cursorValue = null) {
      if (params.queryMode === 'day') {
        return SB.query({
          day: params.day,
          type: params.type,
          size: params.size,
          cursor: cursorValue || null
        });
      }
      return SB.query({
        userId: params.userId,
        month: params.month,
        size: params.size,
        cursor: cursorValue || null
      });
    }

    async function fetchFirstPage(params) {
      if (!isAdmin) {
        resetSearchResults({ toIdle: false });
        viewStatus = 'forbidden';
        initialErrorMsg = 'Chỉ Quản trị viên mới được phép tra cứu nhật ký hoạt động.';
        render();
        return;
      }

      resetSearchResults({ toIdle: false });
      appliedParams = { ...params };
      activeController = new AbortController();
      const signal = mergeSignals(mountSignal, activeController.signal);
      const token = requestToken;

      viewStatus = 'loading';
      render();

      try {
        const res = await SB.request(`/admin/audit${buildQueryParams(params, null)}`, { signal });
        if (mountGeneration !== state.generation || mountSignal?.aborted || !content.isConnected || token !== requestToken) return;

        const data = res?.data;
        if (!data || !Array.isArray(data.items)) {
          throw new Error('Phản hồi nhật ký từ máy chủ không đúng cấu trúc.');
        }
        const rawHasMore = Boolean(data.hasMore);
        const rawCursor = data.nextCursor ?? null;
        if (rawHasMore && (!rawCursor || typeof rawCursor !== 'string' || !rawCursor.trim())) {
          throw new Error('Phản hồi phân trang từ máy chủ không nhất quán (thiếu vị trí tải tiếp theo).');
        }

        items = data.items.slice();
        hasMore = rawHasMore;
        nextCursor = rawHasMore ? rawCursor : null;
        viewStatus = 'ready';
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || mountSignal?.aborted || !content.isConnected || token !== requestToken) return;
        if (error.status === 401) return;

        resetSearchResults({ toIdle: false });
        if (error.status === 403) {
          viewStatus = 'forbidden';
          initialErrorMsg = error.message || 'Bạn không có quyền xem nhật ký hoạt động.';
          render();
          return;
        }
        viewStatus = 'error';
        initialErrorIsUnavailable = error.status === 503 || error.code === 'AUDIT_SERVICE_UNAVAILABLE' || error.code === 'AUTH_SERVICE_UNAVAILABLE';
        initialErrorMsg = error.message || (initialErrorIsUnavailable
          ? 'Dịch vụ nhật ký tạm thời không khả dụng. Vui lòng thử lại sau.'
          : 'Không tải được nhật ký hoạt động.');
        render();
      }
    }

    async function fetchNextPage() {
      if (!isAdmin || !appliedParams || viewStatus !== 'ready' || !hasMore || !nextCursor || isLoadingMore) return;

      const sentCursor = nextCursor;
      const paramsSnapshot = { ...appliedParams };
      activeController?.abort();
      activeController = new AbortController();
      const signal = mergeSignals(mountSignal, activeController.signal);
      const token = ++requestToken;

      isLoadingMore = true;
      loadMoreErrorMsg = '';
      loadMoreIsBadCursor = false;
      render();

      try {
        const res = await SB.request(`/admin/audit${buildQueryParams(paramsSnapshot, sentCursor)}`, { signal });
        if (mountGeneration !== state.generation || mountSignal?.aborted || !content.isConnected || token !== requestToken) return;

        const data = res?.data;
        if (!data || !Array.isArray(data.items)) {
          throw new Error('Phản hồi tải thêm không hợp lệ.');
        }
        const rawHasMore = Boolean(data.hasMore);
        const rawCursor = data.nextCursor ?? null;
        if (rawHasMore && (!rawCursor || typeof rawCursor !== 'string' || !rawCursor.trim() || rawCursor === sentCursor)) {
          throw new Error('Phản hồi phân trang không nhất quán khi tải thêm. Vui lòng tra cứu lại từ đầu.');
        }

        items = [...items, ...data.items];
        hasMore = rawHasMore;
        nextCursor = rawHasMore ? rawCursor : null;
        isLoadingMore = false;
        loadMoreErrorMsg = '';
        loadMoreIsBadCursor = false;
        render();
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || mountSignal?.aborted || !content.isConnected || token !== requestToken) return;
        isLoadingMore = false;
        if (error.status === 401) return;

        if (error.status === 403) {
          resetSearchResults({ toIdle: false });
          viewStatus = 'forbidden';
          initialErrorMsg = error.message || 'Bạn không có quyền xem nhật ký hoạt động.';
          render();
          return;
        }

        // Giữ nguyên items đã có và nextCursor trước lỗi để thử lại an toàn.
        loadMoreIsBadCursor = error.status === 400;
        loadMoreErrorMsg = error.message || 'Không tải thêm được sự kiện. Danh sách đã tải vẫn được giữ nguyên.';
        render();
      }
    }

    function onFilterEdited() {
      filterErrEl.classList.add('hidden');
      if (viewStatus !== 'idle' || isLoadingMore) {
        resetSearchResults({ toIdle: true });
        render();
      }
    }

    // Gắn sự kiện tương tác
    modeDayBtn.addEventListener('click', () => {
      if (queryMode === 'day') return;
      queryMode = 'day';
      filterErrEl.classList.add('hidden');
      resetSearchResults({ toIdle: true });
      render();
    });

    modeUserBtn.addEventListener('click', () => {
      if (queryMode === 'user') return;
      queryMode = 'user';
      filterErrEl.classList.add('hidden');
      resetSearchResults({ toIdle: true });
      render();
    });

    [dayInput, typeSelect, monthInput].forEach(ctrl => {
      ctrl.addEventListener('change', onFilterEdited);
    });
    userIdInput.addEventListener('input', onFilterEdited);

    [sizeDaySelect, sizeUserSelect].forEach(sel => {
      sel.addEventListener('change', () => {
        const n = Number(sel.value);
        size = Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE ? n : DEFAULT_SIZE;
        onFilterEdited();
      });
    });

    filterForm.addEventListener('submit', event => {
      event.preventDefault();
      const params = readAndValidateFilters();
      if (!params) return;
      fetchFirstPage(params);
    });

    clearBtn.addEventListener('click', () => {
      filterErrEl.classList.add('hidden');
      dayInput.value = currentVnDay();
      typeSelect.value = KNOWN_EVENT_TYPES[0];
      userIdInput.value = '';
      monthInput.value = currentVnMonth();
      size = DEFAULT_SIZE;
      resetSearchResults({ toIdle: true });
      render();
    });

    reloadBtn.addEventListener('click', () => {
      if (!isAdmin) return;
      const params = appliedParams ? { ...appliedParams } : readAndValidateFilters();
      if (!params) return;
      fetchFirstPage(params);
    });

    retryInitialBtn.addEventListener('click', () => {
      const params = appliedParams ? { ...appliedParams } : readAndValidateFilters();
      if (!params) return;
      fetchFirstPage(params);
    });

    loadMoreBtn.addEventListener('click', fetchNextPage);
    retryMoreBtn.addEventListener('click', fetchNextPage);
    restartFromTopBtn.addEventListener('click', () => {
      const params = readAndValidateFilters();
      if (!params) return;
      fetchFirstPage(params);
    });

    detailCloseBtn.addEventListener('click', forceCloseDetailModal);
    detailFooterCloseBtn.addEventListener('click', forceCloseDetailModal);
    detailModal.addEventListener('click', event => {
      if (event.target === detailModal) forceCloseDetailModal();
    });

    content.ownerDocument?.addEventListener('keydown', event => {
      if (detailModal.classList.contains('hidden')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        forceCloseDetailModal();
      } else {
        trapModalTab(detailModal, event);
      }
    }, mountSignal ? { signal: mountSignal } : undefined);

    window.addEventListener('sb-session-expired', () => {
      resetSearchResults({ toIdle: false });
      content.replaceChildren();
    }, mountSignal ? { signal: mountSignal } : undefined);

    // Khởi tạo giao diện — chỉ ADMIN đã xác minh qua /me mới thấy bộ lọc (chưa tự gọi audit cho tới khi Tra cứu hoặc mở ở chế độ chờ tra cứu)
    render();
  }

  window.SBAudit = { mount };
})();
