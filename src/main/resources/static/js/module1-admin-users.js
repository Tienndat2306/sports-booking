/* UC04 — Quản lý tài khoản (ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const PAGE_SIZE = 20;

  const ROLE_INFO = {
    CUSTOMER: { label: 'Khách hàng', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
    STAFF: { label: 'Nhân viên', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
    OWNER: { label: 'Chủ cơ sở', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
    ADMIN: { label: 'Quản trị viên', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
  };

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

  function formatContact(u) {
    const parts = [];
    if (u.email) parts.push(u.email);
    if (u.phone) parts.push(u.phone);
    return parts.length ? parts.join(' · ') : '—';
  }

  function isPartialAuditMessage(msg) {
    return /chưa ghi đủ/i.test(String(msg || ''));
  }

  async function mount({ content, state, SB }) {
    const mountGeneration = state.generation;
    const abortSignal = state.controller?.signal;

    let page = 0;
    let totalElements = 0;
    let totalPages = 0;
    let items = [];
    let appliedFilters = { keyword: '', role: '', status: '' };
    let viewStatus = 'loading'; // loading | ready | empty | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';
    let requestNumber = 0;
    let fetchController = null;

    let activeRoleUser = null;
    let activeStatusUser = null;
    let savingRole = false;
    let savingStatus = false;
    let lastFocused = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-4 min-w-0');

    // Header
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const scopeBadge = el('span', 'Chỉ dành cho Quản trị viên', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    titleTop.append(el('h2', 'Quản lý tài khoản', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight'), scopeBadge);
    titleBox.append(
      titleTop,
      el('p', 'Tra cứu người dùng, phân vai trò và khóa hoặc mở khóa quyền truy cập tài khoản.', 'text-xs sm:text-sm text-slate-500')
    );

    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-55 disabled:cursor-not-allowed transition cursor-pointer shrink-0');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));
    headerRow.append(titleBox, reloadBtn);

    // Policy note
    const policyBanner = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-2.5 flex items-start gap-2.5 text-xs text-slate-600');
    policyBanner.append(
      iconEl('info', 'h-4 w-4 text-emerald-600 shrink-0 mt-0.5'),
      el('span', 'Việc đổi vai trò hoặc khóa/mở khóa tài khoản sẽ làm các phiên đăng nhập cũ của tài khoản đó hết hiệu lực; người dùng cần đăng nhập lại. Không thể tự khóa hoặc tự hạ quyền tài khoản quản trị đang sử dụng.')
    );

    // Filter form
    const filterForm = el('form', undefined, 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end');

    const kwCol = el('div', undefined, 'sm:col-span-2 lg:col-span-5');
    const kwLabel = el('label', 'Tìm theo tên, email hoặc số điện thoại', 'block text-xs font-semibold text-slate-700 mb-1.5');
    kwLabel.htmlFor = 'uc04-search';
    const kwWrap = el('div', undefined, 'relative');
    const kwInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pr-3.5 pl-10 text-sm outline-none focus:border-emerald-600');
    kwInput.id = 'uc04-search';
    kwInput.name = 'keyword';
    kwInput.type = 'search';
    kwInput.maxLength = 100;
    kwInput.placeholder = 'Nhập tên, email hoặc SĐT…';
    kwWrap.append(iconEl('search', 'h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none'), kwInput);
    kwCol.append(kwLabel, kwWrap);

    const roleCol = el('div', undefined, 'lg:col-span-3');
    const roleLabel = el('label', 'Vai trò', 'block text-xs font-semibold text-slate-700 mb-1.5');
    roleLabel.htmlFor = 'uc04-role-filter';
    const roleFilter = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    roleFilter.id = 'uc04-role-filter';
    roleFilter.name = 'role';
    [['', 'Tất cả vai trò'], ['CUSTOMER', 'Khách hàng'], ['STAFF', 'Nhân viên'], ['OWNER', 'Chủ cơ sở'], ['ADMIN', 'Quản trị viên']].forEach(([val, txt]) => {
      const opt = el('option', txt);
      opt.value = val;
      roleFilter.append(opt);
    });
    roleCol.append(roleLabel, roleFilter);

    const statusCol = el('div', undefined, 'lg:col-span-2');
    const statusLabel = el('label', 'Trạng thái', 'block text-xs font-semibold text-slate-700 mb-1.5');
    statusLabel.htmlFor = 'uc04-status-filter';
    const statusFilter = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600');
    statusFilter.id = 'uc04-status-filter';
    statusFilter.name = 'status';
    [['', 'Tất cả trạng thái'], ['ACTIVE', 'Đang hoạt động'], ['LOCKED', 'Đã khóa']].forEach(([val, txt]) => {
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

    filterForm.append(kwCol, roleCol, statusCol, searchBtnCol);

    // Summary & operation notice bar
    const metaBar = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500');
    const summaryEl = el('div', 'Đang tải danh sách tài khoản…', 'font-medium');
    const noticeEl = el('div', '', 'hidden rounded-xl px-3.5 py-2 font-medium text-xs');
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');
    metaBar.append(summaryEl, noticeEl);

    // Loading state
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.setAttribute('aria-live', 'polite');
    const loadingHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải danh sách tài khoản…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-4 space-y-3 bg-white');
    ['w-full', 'w-11/12', 'w-10/12', 'w-9/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Forbidden state (403)
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.setAttribute('role', 'alert');
    const forbidIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIconWrap.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền truy cập', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    const forbidTextWrap = el('div', undefined, 'space-y-1');
    forbidTextWrap.append(forbidTitle, forbidDesc);
    forbiddenState.append(forbidIconWrap, forbidTextWrap);

    // Error state
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được danh sách tài khoản', 'text-base font-bold text-rose-900');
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
    emptyIconWrap.append(iconEl('users', 'h-6 w-6'));
    const emptyTitle = el('h3', 'Không tìm thấy tài khoản phù hợp', 'text-base font-bold text-slate-900');
    const emptyDesc = el('p', '', 'text-xs sm:text-sm text-slate-500 max-w-md mx-auto');
    const emptyTextWrap = el('div', undefined, 'space-y-1');
    emptyTextWrap.append(emptyTitle, emptyDesc);
    const clearFiltersBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    clearFiltersBtn.type = 'button';
    clearFiltersBtn.append(iconEl('filter-x', 'h-4 w-4'), el('span', 'Xóa bộ lọc'));
    emptyState.append(emptyIconWrap, emptyTextWrap, clearFiltersBtn);

    // Data region (Desktop table + Mobile cards + Pagination)
    const dataRegion = el('div', undefined, 'hidden space-y-4 min-w-0');
    const tableWrap = el('div', undefined, 'hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white');
    const tableEl = el('table', undefined, 'w-full text-left border-collapse min-w-[820px]');
    const thead = el('thead');
    const headTr = el('tr', undefined, 'bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Mã tài khoản', 'py-3.5 px-4'],
      ['Họ tên', 'py-3.5 px-4'],
      ['Email / SĐT', 'py-3.5 px-4'],
      ['Vai trò', 'py-3.5 px-4'],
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

    // Role modal
    const roleModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4');
    roleModal.setAttribute('role', 'dialog');
    roleModal.setAttribute('aria-modal', 'true');
    roleModal.setAttribute('aria-labelledby', 'uc04-role-modal-title');

    const roleCard = el('div', undefined, 'w-full max-w-lg rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xl');
    const roleHead = el('div', undefined, 'px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3');
    const roleTitleWrap = el('div');
    const roleTitle = el('h3', 'Đổi vai trò tài khoản', 'text-lg font-bold text-slate-900');
    roleTitle.id = 'uc04-role-modal-title';
    roleTitleWrap.append(roleTitle, el('p', 'Cập nhật quyền truy cập của tài khoản trong hệ thống.', 'text-xs text-slate-500 mt-0.5'));
    const roleCloseBtn = el('button', undefined, 'h-9 w-9 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 grid place-items-center cursor-pointer');
    roleCloseBtn.type = 'button';
    roleCloseBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    roleCloseBtn.append(iconEl('x', 'h-4 w-4'));
    roleHead.append(roleTitleWrap, roleCloseBtn);

    const roleForm = el('form', undefined, 'p-5 space-y-4');
    const rmUserBox = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-1.5 text-xs');
    const rmUserTop = el('div', undefined, 'flex items-center justify-between gap-2');
    const rmUserName = el('span', '—', 'font-bold text-sm text-slate-900 break-words');
    const rmUserId = el('span', '—', 'font-mono text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-0.5 shrink-0');
    rmUserTop.append(rmUserName, rmUserId);
    const rmUserContact = el('div', '—', 'text-slate-600 break-all');
    const rmCurrentRoleWrap = el('div', 'Vai trò hiện tại: ', 'text-slate-500');
    const rmCurrentRole = el('b', '—', 'text-slate-900');
    rmCurrentRoleWrap.append(rmCurrentRole);
    rmUserBox.append(rmUserTop, rmUserContact, rmCurrentRoleWrap);

    const rmSelectWrap = el('div', undefined, 'space-y-1.5');
    const rmSelectLbl = el('label', 'Vai trò mới', 'block text-xs font-semibold text-slate-700');
    rmSelectLbl.htmlFor = 'uc04-rm-role';
    const rmRoleSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
    rmRoleSelect.id = 'uc04-rm-role';
    rmRoleSelect.name = 'role';
    [['CUSTOMER', 'Khách hàng'], ['STAFF', 'Nhân viên'], ['OWNER', 'Chủ cơ sở'], ['ADMIN', 'Quản trị viên']].forEach(([val, txt]) => {
      const opt = el('option', txt);
      opt.value = val;
      rmRoleSelect.append(opt);
    });
    rmSelectWrap.append(rmSelectLbl, rmRoleSelect);

    const rmSelfGuardNote = el('div', 'Đây là tài khoản quản trị đang sử dụng. Bạn không thể tự hạ quyền khỏi Quản trị viên.', 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900');

    const rmImpactNote = el('div', undefined, 'rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex items-start gap-2 text-xs text-emerald-800');
    rmImpactNote.append(iconEl('info', 'h-4 w-4 shrink-0 mt-0.5'), el('span', 'Nếu thay đổi vai trò, các phiên đăng nhập cũ của tài khoản này sẽ hết hiệu lực ngay và người dùng cần đăng nhập lại. Đổi sang Nhân viên hoặc Chủ cơ sở không tự gán cơ sở phụ trách.'));

    const rmErrorWrap = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs font-medium text-rose-700');
    rmErrorWrap.setAttribute('role', 'alert');
    const rmErrorText = el('div', '');
    const rmConflictReloadBtn = el('button', 'Tải lại danh sách', 'hidden inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    rmConflictReloadBtn.type = 'button';
    rmErrorWrap.append(rmErrorText, rmConflictReloadBtn);

    const roleFooter = el('div', undefined, 'pt-2 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2');
    const roleCancelBtn = el('button', 'Hủy', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    roleCancelBtn.type = 'button';
    const roleSaveBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer');
    roleSaveBtn.type = 'submit';
    const roleSaveLabel = el('span', 'Xác nhận đổi vai trò');
    roleSaveBtn.append(iconEl('check', 'h-4 w-4'), roleSaveLabel);
    roleFooter.append(roleCancelBtn, roleSaveBtn);

    roleForm.append(rmUserBox, rmSelectWrap, rmSelfGuardNote, rmImpactNote, rmErrorWrap, roleFooter);
    roleCard.append(roleHead, roleForm);
    roleModal.append(roleCard);

    // Status (Lock / Unlock) confirmation modal
    const statusModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4');
    statusModal.setAttribute('role', 'dialog');
    statusModal.setAttribute('aria-modal', 'true');
    statusModal.setAttribute('aria-labelledby', 'uc04-status-modal-title');

    const statusCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const smHead = el('div', undefined, 'flex items-start gap-3');
    const smIconWrap = el('div', undefined, 'h-10 w-10 rounded-xl bg-rose-100 text-rose-700 grid place-items-center shrink-0');
    const smHeadText = el('div', undefined, 'space-y-1 min-w-0');
    const smTitle = el('h3', 'Xác nhận khóa tài khoản', 'text-base font-bold text-slate-900');
    smTitle.id = 'uc04-status-modal-title';
    const smQuestion = el('p', '', 'text-xs sm:text-sm text-slate-600');
    smHeadText.append(smTitle, smQuestion);
    smHead.append(smIconWrap, smHeadText);

    const smUserBox = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-1 text-xs');
    const smUserTop = el('div', undefined, 'flex items-center justify-between gap-2');
    const smUserName = el('span', '—', 'font-bold text-sm text-slate-900 break-words');
    const smUserId = el('span', '—', 'font-mono text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-0.5 shrink-0');
    smUserTop.append(smUserName, smUserId);
    const smUserContact = el('div', '—', 'text-slate-600 break-all');
    const smUserRoleWrap = el('div', 'Vai trò: ', 'text-slate-500');
    const smUserRole = el('b', '—', 'text-slate-900');
    smUserRoleWrap.append(smUserRole);
    smUserBox.append(smUserTop, smUserContact, smUserRoleWrap);

    const smSessionNotice = el('div', '', 'rounded-xl border px-3.5 py-2.5 text-xs');

    const smErrorWrap = el('div', undefined, 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 space-y-2 text-xs font-medium text-rose-700');
    smErrorWrap.setAttribute('role', 'alert');
    const smErrorText = el('div', '');
    const smConflictReloadBtn = el('button', 'Tải lại danh sách', 'hidden inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    smConflictReloadBtn.type = 'button';
    smErrorWrap.append(smErrorText, smConflictReloadBtn);

    const smFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2');
    const smCancelBtn = el('button', 'Hủy', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
    smCancelBtn.type = 'button';
    const smConfirmBtn = el('button', 'Xác nhận', 'inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white transition cursor-pointer');
    smConfirmBtn.type = 'button';
    smFooter.append(smCancelBtn, smConfirmBtn);

    statusCard.append(smHead, smUserBox, smSessionNotice, smErrorWrap, smFooter);
    statusModal.append(statusCard);

    wrapper.append(headerRow, policyBanner, filterForm, metaBar, loadingState, forbiddenState, errorState, emptyState, dataRegion, roleModal, statusModal);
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

    function roleBadge(role) {
      const info = ROLE_INFO[role] || { label: 'Khách hàng', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
      return el('span', info.label, `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${info.cls}`);
    }

    function statusBadge(status) {
      const active = status === 'ACTIVE';
      const wrap = el('span', undefined, `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
      }`);
      wrap.append(el('span', undefined, `h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-600' : 'bg-rose-500'}`), document.createTextNode(active ? 'Đang hoạt động' : 'Đã khóa'));
      return wrap;
    }

    function makeActionButton(label, iconName, cls, onClick, disabled = false, titleText = '') {
      const btn = el('button', undefined, cls);
      btn.type = 'button';
      btn.disabled = disabled;
      if (titleText) btn.title = titleText;
      btn.append(iconEl(iconName, 'h-3.5 w-3.5'), el('span', label));
      btn.addEventListener('click', onClick);
      return btn;
    }

    function render() {
      loadingState.classList.add('hidden');
      forbiddenState.classList.add('hidden');
      errorState.classList.add('hidden');
      emptyState.classList.add('hidden');
      dataRegion.classList.add('hidden');

      if (viewStatus === 'loading') {
        summaryEl.textContent = 'Đang tải danh sách tài khoản…';
        loadingState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'forbidden') {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không có quyền truy cập';
        forbidDesc.textContent = forbiddenMsg || 'Chỉ Quản trị viên mới được phép xem danh sách tài khoản, đổi vai trò hoặc khóa/mở khóa tài khoản.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (viewStatus === 'error') {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = 'Không thể tải danh sách tài khoản';
        errDesc.textContent = loadErrorMsg || 'Máy chủ tạm thời không phản hồi. Vui lòng thử lại.';
        errorState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const hasFilters = Boolean(appliedFilters.keyword || appliedFilters.role || appliedFilters.status);

      if (!items.length) {
        tbody.replaceChildren();
        mobileList.replaceChildren();
        summaryEl.textContent = '0 tài khoản phù hợp';
        emptyTitle.textContent = hasFilters ? 'Không tìm thấy tài khoản phù hợp' : 'Chưa có tài khoản nào';
        emptyDesc.textContent = hasFilters
          ? 'Không có tài khoản nào khớp với từ khóa hoặc bộ lọc đã chọn.'
          : 'Danh sách tài khoản hiện đang trống.';
        clearFiltersBtn.classList.toggle('hidden', !hasFilters);
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      const currentAdminId = SB.me?.id || '';
      const displayTotalPages = Math.max(1, totalPages);
      summaryEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · ${totalElements} tài khoản`;
      pageInfoEl.textContent = `Trang ${page + 1} / ${displayTotalPages} · Hiển thị ${items.length} / ${totalElements} tài khoản`;
      prevBtn.disabled = page === 0;
      nextBtn.disabled = page + 1 >= displayTotalPages;

      dataRegion.classList.remove('hidden');
      tbody.replaceChildren();
      mobileList.replaceChildren();

      items.forEach(u => {
        const isSelf = Boolean(currentAdminId && u.id === currentAdminId);
        const isLocked = u.status === 'LOCKED';

        // Desktop row
        const tr = el('tr', undefined, 'hover:bg-slate-50/70 transition-colors');
        const idTd = el('td', undefined, 'py-3.5 px-4 align-middle');
        idTd.append(el('div', u.id, 'font-mono text-xs font-bold text-slate-900 bg-slate-100 border border-slate-200 rounded-lg px-2 py-0.5 inline-block'));
        if (isSelf) {
          idTd.append(el('div', 'Tài khoản đang sử dụng', 'text-[11px] font-semibold text-emerald-700 mt-1'));
        }

        const nameTd = el('td', u.fullName || '—', 'py-3.5 px-4 align-middle font-semibold text-slate-900 break-words');

        const contactTd = el('td', undefined, 'py-3.5 px-4 align-middle text-xs space-y-0.5');
        contactTd.append(
          el('div', u.email || 'Chưa có email', 'text-slate-700 font-medium break-all'),
          el('div', u.phone || 'Chưa có SĐT', 'text-slate-500')
        );

        const roleTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        roleTd.append(roleBadge(u.role));

        const statusTd = el('td', undefined, 'py-3.5 px-4 align-middle whitespace-nowrap');
        statusTd.append(statusBadge(u.status));

        const actionTd = el('td', undefined, 'py-3.5 px-4 align-middle text-right whitespace-nowrap');
        const actionGroup = el('div', undefined, 'inline-flex items-center justify-end gap-1.5');
        actionGroup.append(
          makeActionButton(
            'Đổi vai trò',
            'user-cog',
            'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition',
            () => openRoleModal(u)
          ),
          makeActionButton(
            isLocked ? 'Mở khóa' : 'Khóa',
            isLocked ? 'unlock' : 'lock',
            isLocked
              ? 'inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer transition'
              : 'inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:border-rose-300 hover:bg-rose-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition',
            () => openStatusModal(u),
            isSelf && !isLocked,
            isSelf && !isLocked ? 'Không thể tự khóa tài khoản quản trị đang sử dụng' : ''
          )
        );
        actionTd.append(actionGroup);
        tr.append(idTd, nameTd, contactTd, roleTd, statusTd, actionTd);
        tbody.append(tr);

        // Mobile card
        const card = el('div', undefined, 'rounded-2xl border border-slate-200 bg-white p-4 space-y-3');
        const top = el('div', undefined, 'flex items-start justify-between gap-2');
        const topLeft = el('div', undefined, 'space-y-0.5 min-w-0');
        topLeft.append(
          el('div', u.fullName || '—', 'font-bold text-sm text-slate-900 break-words'),
          el('div', isSelf ? `${u.id} · Đang sử dụng` : u.id, 'font-mono text-[11px] font-semibold text-slate-500 break-all')
        );
        top.append(topLeft, statusBadge(u.status));

        const contactBox = el('div', formatContact(u), 'text-xs text-slate-600 break-all');
        const badges = el('div', undefined, 'flex flex-wrap items-center gap-2');
        badges.append(roleBadge(u.role));

        const btnRow = el('div', undefined, 'flex items-center gap-2 pt-2 border-t border-slate-100');
        btnRow.append(
          makeActionButton('Đổi vai trò', 'user-cog', 'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer', () => openRoleModal(u)),
          makeActionButton(
            isLocked ? 'Mở khóa' : 'Khóa',
            isLocked ? 'unlock' : 'lock',
            isLocked
              ? 'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer'
              : 'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer',
            () => openStatusModal(u),
            isSelf && !isLocked
          )
        );
        card.append(top, contactBox, badges, btnRow);
        mobileList.append(card);
      });

      refreshIcons();
    }

    function openRoleModal(user) {
      lastFocused = document.activeElement;
      activeRoleUser = user;
      const isSelf = Boolean(SB.me?.id && user.id === SB.me.id);

      rmErrorWrap.classList.add('hidden');
      rmErrorText.textContent = '';
      rmConflictReloadBtn.classList.add('hidden');

      rmUserName.textContent = user.fullName || '—';
      rmUserId.textContent = user.id;
      rmUserContact.textContent = formatContact(user);
      rmCurrentRole.textContent = ROLE_INFO[user.role]?.label || 'Khách hàng';
      rmRoleSelect.value = user.role;
      rmRoleSelect.disabled = isSelf;
      rmSelfGuardNote.classList.toggle('hidden', !isSelf);
      roleSaveBtn.disabled = isSelf;

      roleModal.classList.remove('hidden');
      refreshIcons();
      (isSelf ? roleCancelBtn : rmRoleSelect).focus();
    }

    function closeRoleModal() {
      if (savingRole) return;
      roleModal.classList.add('hidden');
      activeRoleUser = null;
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    }

    function openStatusModal(user) {
      lastFocused = document.activeElement;
      activeStatusUser = user;
      const willLock = user.status === 'ACTIVE';

      smErrorWrap.classList.add('hidden');
      smErrorText.textContent = '';
      smConflictReloadBtn.classList.add('hidden');

      smTitle.textContent = willLock ? 'Xác nhận khóa tài khoản' : 'Xác nhận mở khóa tài khoản';
      smQuestion.textContent = willLock
        ? 'Bạn có chắc chắn muốn khóa tài khoản này?'
        : 'Bạn có chắc chắn muốn mở khóa lại tài khoản này?';
      smUserName.textContent = user.fullName || '—';
      smUserId.textContent = user.id;
      smUserContact.textContent = formatContact(user);
      smUserRole.textContent = ROLE_INFO[user.role]?.label || 'Khách hàng';

      if (willLock) {
        smIconWrap.className = 'h-10 w-10 rounded-xl bg-rose-100 text-rose-700 grid place-items-center shrink-0';
        smIconWrap.replaceChildren(iconEl('lock', 'h-5 w-5'));
        smSessionNotice.textContent = 'Tài khoản bị khóa sẽ bị đăng xuất khỏi mọi phiên hiện có và không thể truy cập hệ thống cho đến khi được mở khóa.';
        smSessionNotice.className = 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800';
        smConfirmBtn.textContent = 'Xác nhận khóa tài khoản';
        smConfirmBtn.className = 'inline-flex items-center justify-center rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white transition cursor-pointer';
      } else {
        smIconWrap.className = 'h-10 w-10 rounded-xl bg-emerald-100 text-emerald-700 grid place-items-center shrink-0';
        smIconWrap.replaceChildren(iconEl('unlock', 'h-5 w-5'));
        smSessionNotice.textContent = 'Tài khoản sẽ hoạt động trở lại. Các phiên đăng nhập cũ trước khi thay đổi trạng thái đã hết hiệu lực, người dùng cần đăng nhập lại.';
        smSessionNotice.className = 'rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700';
        smConfirmBtn.textContent = 'Xác nhận mở khóa';
        smConfirmBtn.className = 'inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white transition cursor-pointer';
      }

      statusModal.classList.remove('hidden');
      refreshIcons();
      smCancelBtn.focus();
    }

    function closeStatusModal() {
      if (savingStatus) return;
      statusModal.classList.add('hidden');
      activeStatusUser = null;
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    }

    async function loadUsers({ savedOutcome = null } = {}) {
      if (SB.me?.role !== 'ADMIN') {
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chỉ quản trị viên được quản lý tài khoản';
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
          role: appliedFilters.role || null,
          status: appliedFilters.status || null,
          page,
          size: PAGE_SIZE
        });
        const response = await SB.request(`/admin/users${query}`, { signal });
        if (mountGeneration !== state.generation || reqId !== requestNumber) return;

        const data = response.data || {};
        const nextItems = Array.isArray(data.items) ? data.items : [];
        const nextTotalElements = Number(data.totalElements ?? nextItems.length);
        const nextTotalPages = Number(data.totalPages ?? (nextTotalElements > 0 ? 1 : 0));

        // If current page became empty after an update while earlier pages exist, step back one page.
        if (savedOutcome && nextItems.length === 0 && page > 0 && nextTotalElements > 0) {
          page = Math.max(0, Math.min(page - 1, Math.max(0, nextTotalPages - 1)));
          await loadUsers({ savedOutcome });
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
        if (error.status === 401) return; // Handled by sb-session-expired

        if (error.status === 403) {
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền truy cập chức năng này.';
          if (!savedOutcome) showNotice('');
          render();
          return;
        }

        viewStatus = 'error';
        loadErrorMsg = error.message || 'Không tải được danh sách tài khoản.';
        if (savedOutcome) {
          // Distinguish PATCH success from list reload failure.
          const base = String(savedOutcome.message || '').replace(/\.+$/, '');
          showNotice(`${base}. Tuy nhiên chưa tải lại được danh sách mới nhất — vui lòng bấm Thử lại.`, 'warning');
        }
        render();
      }
    }

    roleForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (!activeRoleUser || savingRole) return;

      const nextRole = rmRoleSelect.value;
      if (SB.me?.id && activeRoleUser.id === SB.me.id && nextRole !== 'ADMIN') {
        rmErrorText.textContent = 'Không được tự hạ quyền tài khoản quản trị đang sử dụng.';
        rmErrorWrap.classList.remove('hidden');
        return;
      }

      rmErrorWrap.classList.add('hidden');
      rmConflictReloadBtn.classList.add('hidden');
      savingRole = true;
      roleSaveBtn.disabled = true;
      roleCancelBtn.disabled = true;
      roleSaveLabel.textContent = 'Đang lưu…';

      try {
        const result = await SB.request(`/admin/users/${enc(activeRoleUser.id)}/role`, {
          method: 'PATCH',
          body: { role: nextRole }
        });
        if (mountGeneration !== state.generation) return;

        const msg = result.message || 'Đã cập nhật vai trò tài khoản.';
        const tone = isPartialAuditMessage(msg) ? 'warning' : 'success';
        savingRole = false;
        closeRoleModal();
        await loadUsers({ savedOutcome: { message: msg, tone } });
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        if (error.status === 401) return;

        if (error.status === 403 && !/tự hạ quyền/i.test(error.message || '')) {
          savingRole = false;
          closeRoleModal();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền thực hiện thao tác này.';
          showNotice('');
          render();
          return;
        }

        rmErrorText.textContent = error.code === 'ACCOUNT_CHANGED'
          ? (error.message || 'Tài khoản vừa được thay đổi; vui lòng tải lại danh sách trước khi sửa tiếp.')
          : (error.message || 'Không cập nhật được vai trò tài khoản.');
        rmConflictReloadBtn.classList.toggle('hidden', error.code !== 'ACCOUNT_CHANGED' && error.status !== 404);
        rmErrorWrap.classList.remove('hidden');
      } finally {
        savingRole = false;
        roleCancelBtn.disabled = false;
        if (activeRoleUser) {
          const isSelf = Boolean(SB.me?.id && activeRoleUser.id === SB.me.id);
          roleSaveBtn.disabled = isSelf;
        } else {
          roleSaveBtn.disabled = false;
        }
        roleSaveLabel.textContent = 'Xác nhận đổi vai trò';
      }
    });

    smConfirmBtn.addEventListener('click', async () => {
      if (!activeStatusUser || savingStatus) return;

      const nextStatus = activeStatusUser.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE';
      if (SB.me?.id && activeStatusUser.id === SB.me.id && nextStatus === 'LOCKED') {
        smErrorText.textContent = 'Không được tự khóa tài khoản quản trị đang sử dụng.';
        smErrorWrap.classList.remove('hidden');
        return;
      }

      smErrorWrap.classList.add('hidden');
      smConflictReloadBtn.classList.add('hidden');
      savingStatus = true;
      smConfirmBtn.disabled = true;
      smCancelBtn.disabled = true;
      const originalText = smConfirmBtn.textContent;
      smConfirmBtn.textContent = 'Đang lưu…';

      try {
        const result = await SB.request(`/admin/users/${enc(activeStatusUser.id)}/status`, {
          method: 'PATCH',
          body: { status: nextStatus }
        });
        if (mountGeneration !== state.generation) return;

        const msg = result.message || 'Đã cập nhật trạng thái tài khoản.';
        const tone = isPartialAuditMessage(msg) ? 'warning' : 'success';
        savingStatus = false;
        closeStatusModal();
        await loadUsers({ savedOutcome: { message: msg, tone } });
      } catch (error) {
        if (mountGeneration !== state.generation) return;
        if (error.status === 401) return;

        if (error.status === 403 && !/tự khóa/i.test(error.message || '')) {
          savingStatus = false;
          closeStatusModal();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền thực hiện thao tác này.';
          showNotice('');
          render();
          return;
        }

        smErrorText.textContent = error.code === 'ACCOUNT_CHANGED'
          ? (error.message || 'Tài khoản vừa được thay đổi; vui lòng tải lại danh sách trước khi sửa tiếp.')
          : (error.message || 'Không cập nhật được trạng thái tài khoản.');
        smConflictReloadBtn.classList.toggle('hidden', error.code !== 'ACCOUNT_CHANGED' && error.status !== 404);
        smErrorWrap.classList.remove('hidden');
      } finally {
        savingStatus = false;
        smConfirmBtn.disabled = false;
        smCancelBtn.disabled = false;
        smConfirmBtn.textContent = originalText;
      }
    });

    // Event bindings
    function applyFilterAndLoad() {
      appliedFilters = {
        keyword: kwInput.value.trim(),
        role: roleFilter.value,
        status: statusFilter.value
      };
      page = 0;
      showNotice('');
      loadUsers();
    }

    filterForm.addEventListener('submit', event => {
      event.preventDefault();
      applyFilterAndLoad();
    });
    roleFilter.addEventListener('change', applyFilterAndLoad);
    statusFilter.addEventListener('change', applyFilterAndLoad);

    clearFiltersBtn.addEventListener('click', () => {
      kwInput.value = '';
      roleFilter.value = '';
      statusFilter.value = '';
      applyFilterAndLoad();
    });

    prevBtn.addEventListener('click', () => {
      if (page > 0) { page--; showNotice(''); loadUsers(); }
    });
    nextBtn.addEventListener('click', () => {
      if (page + 1 < totalPages) { page++; showNotice(''); loadUsers(); }
    });

    reloadBtn.addEventListener('click', () => { showNotice(''); loadUsers(); });
    retryBtn.addEventListener('click', () => { showNotice(''); loadUsers(); });

    rmConflictReloadBtn.addEventListener('click', () => {
      closeRoleModal();
      showNotice('');
      loadUsers();
    });
    smConflictReloadBtn.addEventListener('click', () => {
      closeStatusModal();
      showNotice('');
      loadUsers();
    });

    roleCloseBtn.addEventListener('click', closeRoleModal);
    roleCancelBtn.addEventListener('click', closeRoleModal);
    smCancelBtn.addEventListener('click', closeStatusModal);
    roleModal.addEventListener('click', event => { if (event.target === roleModal) closeRoleModal(); });
    statusModal.addEventListener('click', event => { if (event.target === statusModal) closeStatusModal(); });

    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!statusModal.classList.contains('hidden')) closeStatusModal();
      else if (!roleModal.classList.contains('hidden')) closeRoleModal();
    }, abortSignal ? { signal: abortSignal } : undefined);

    await loadUsers();
  }

  window.SBAdminUsers = { mount };
})();
