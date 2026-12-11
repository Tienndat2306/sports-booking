/* UC25 — Chính sách đặt cọc và hoàn hủy (OWNER / ADMIN). */
(() => {
  'use strict';

  const enc = encodeURIComponent;
  const FAC_PAGE_SIZE = 100;
  const MAX_FAC_PAGES = 50;
  const MAX_INT32 = 2147483647;
  const DEFAULT_PUT_TIMEOUT_MS = 15000;

  // Giá trị gợi ý khởi tạo CHỈ điền nháp khi cơ sở chưa từng có chính sách (404 đã xác nhận).
  const INITIAL_SUGGESTION = {
    depositPercent: 30,
    holdMinutes: 5,
    graceMinutes: 15,
    noShowThreshold: 3,
    cancelTiers: [
      { beforeHours: 24, refundPercent: 100 },
      { beforeHours: 6, refundPercent: 50 },
      { beforeHours: 0, refundPercent: 0 }
    ]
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

  function isPartialWriteWarning(message) {
    return /chưa xóa được|chưa ghi đủ/i.test(String(message || ''));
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

  function parseStrictIntRange(raw, min, max, label) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      return { ok: false, msg: `${label} không được để trống.` };
    }
    if (!/^[0-9]+$/.test(trimmed)) {
      return { ok: false, msg: `${label} phải là số nguyên từ ${min} đến ${max}.` };
    }
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n < min || n > max) {
      return { ok: false, msg: `${label} phải là số nguyên từ ${min.toLocaleString('vi-VN')} đến ${max.toLocaleString('vi-VN')}.` };
    }
    return { ok: true, value: n };
  }

  function describeTierRange(tiers, idx) {
    const cur = tiers[idx];
    if (!cur) return '';
    const hRaw = String(cur.beforeHours ?? '').trim();
    const rRaw = String(cur.refundPercent ?? '').trim();
    if (!/^[0-9]+$/.test(hRaw) || !/^[0-9]+$/.test(rRaw)) {
      return 'Nhập số giờ và % hoàn hợp lệ';
    }
    const h = Number(hRaw);
    const p = Number(rRaw);
    if (idx === 0) return `Báo trước từ ${h} giờ trở lên → hoàn ${p}% tiền cọc`;
    const prevRaw = String(tiers[idx - 1]?.beforeHours ?? '').trim();
    if (/^[0-9]+$/.test(prevRaw)) {
      const prevH = Number(prevRaw);
      if (h >= prevH) return `Cần nhỏ hơn mốc phía trên (${prevH} giờ)`;
      return `Từ ${h} đến dưới ${prevH} giờ → hoàn ${p}% tiền cọc`;
    }
    return `Từ ${h} giờ trở lên → hoàn ${p}% tiền cọc`;
  }

  function trapModalTab(modalEl, event) {
    if (event.key !== 'Tab' || modalEl.classList.contains('hidden')) return;
    const focusables = [...modalEl.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])')]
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

    let facilities = [];
    let facilitiesError = '';
    let selectedFacilityId = state.facility || '';
    let selectedFacilityDetail = null;

    let currentPolicy = null; // null nếu chưa cấu hình hoặc chưa tải xong
    let isUnconfiguredFacility = false; // CHỈ true sau khi GET cơ sở thành công VÀ GET /policy trả 404
    let viewingPolicy = null; // Object từ ?version=N khi đang xem bản lịch sử (current === false)
    let editingTiers = [];
    let tierErrors = [];
    let originalFormSnapshot = null;

    let viewStatus = selectedFacilityId ? 'loading' : 'no-facility'; // no-facility | loading | ready | error | forbidden
    let loadErrorMsg = '';
    let forbiddenMsg = '';

    let facilityRequestNumber = 0;
    let facilityController = null;
    let policyRequestNumber = 0;
    let policyController = null;
    let historyRequestNumber = 0;
    let historyController = null;

    let savingPolicy = false;
    let loadingHistory = false;
    let pendingValidatedPayload = null;
    let pendingDiscardAction = null;
    let lastFocusedBeforeModal = null;

    content.replaceChildren();
    const wrapper = el('div', undefined, 'space-y-5 min-w-0 w-full');

    // 1. Tiêu đề + Mô tả + Nút Tải lại
    const headerRow = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100');
    const titleBox = el('div', undefined, 'space-y-1 min-w-0');
    const titleTop = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const scopeBadge = el('span', '', 'inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700');
    const titleEl = el('h2', 'Chính sách đặt sân', 'text-xl sm:text-2xl font-bold text-slate-900 tracking-tight');
    titleEl.id = 'uc25-page-title';
    titleTop.append(titleEl, scopeBadge);
    const descEl = el('p', 'Quản lý tỷ lệ cọc, thời gian giữ chỗ, ân hạn, ngưỡng vắng mặt và bậc hoàn tiền khi hủy sân theo từng phiên bản.', 'text-xs sm:text-sm text-slate-500');
    titleBox.append(titleTop, descEl);

    const headerActions = el('div', undefined, 'flex flex-wrap items-center gap-2 shrink-0');
    const reloadBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer');
    reloadBtn.type = 'button';
    reloadBtn.append(iconEl('refresh-cw', 'h-4 w-4'), el('span', 'Tải lại'));
    headerActions.append(reloadBtn);
    headerRow.append(titleBox, headerActions);

    // 2. Bộ chọn cơ sở
    const scopePanel = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-3');
    const scopeGrid = el('div', undefined, 'grid grid-cols-1 lg:grid-cols-12 gap-3 items-end');
    const facCol = el('div', undefined, 'lg:col-span-6');
    const facLbl = el('label', 'Cơ sở áp dụng chính sách', 'block text-xs font-semibold text-slate-700 mb-1.5');
    facLbl.htmlFor = 'uc25-facility-select';
    const facSelect = el('select', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500');
    facSelect.id = 'uc25-facility-select';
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

    const inactiveFacBanner = el('div', undefined, 'hidden rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5');
    inactiveFacBanner.setAttribute('role', 'status');
    const inactiveFacText = el('div', undefined, 'space-y-0.5');
    inactiveFacText.append(
      el('span', 'Cơ sở đang ngừng hoạt động. ', 'font-semibold'),
      el('span', 'Bạn vẫn xem được chính sách hiện hành và tra cứu phiên bản cũ, nhưng cần kích hoạt lại cơ sở trước khi lưu phiên bản mới.')
    );
    inactiveFacBanner.append(iconEl('pause-circle', 'h-4 w-4 text-amber-700 mt-0.5'), inactiveFacText);

    scopePanel.append(scopeGrid, facErrorBanner, inactiveFacBanner);

    // Thông báo kết quả thao tác chung
    const noticeEl = el('div', '', 'hidden rounded-xl px-4 py-2.5 text-xs font-medium');
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');

    // Chưa chọn cơ sở
    const needFacState = el('div', undefined, 'hidden rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-3');
    const needFacIcon = el('div', undefined, 'mx-auto h-12 w-12 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center');
    needFacIcon.append(iconEl('shield-check', 'h-6 w-6'));
    const needFacTitle = el('h3', 'Chọn cơ sở trước khi xem chính sách', 'text-base font-bold text-slate-900');
    const needFacDesc = el('p', 'Mỗi cơ sở có bộ chính sách và lịch sử phiên bản riêng. Vui lòng chọn cơ sở ở khung phía trên để xem hoặc thiết lập chính sách.', 'text-xs sm:text-sm text-slate-600 max-w-lg mx-auto');
    const quickPickBox = el('div', undefined, 'flex flex-wrap justify-center gap-2 pt-1');
    needFacState.append(needFacIcon, needFacTitle, needFacDesc, quickPickBox);

    // Đang tải
    const loadingState = el('div', undefined, 'hidden space-y-3 py-2');
    loadingState.setAttribute('aria-live', 'polite');
    const loadingHead = el('div', undefined, 'flex items-center gap-2 text-sm font-medium text-slate-600');
    loadingHead.append(iconEl('loader-2', 'h-4 w-4 animate-spin text-emerald-600'), el('span', 'Đang tải chính sách của cơ sở…'));
    const loadingCard = el('div', undefined, 'border border-slate-200 rounded-2xl p-5 space-y-3 bg-white');
    ['w-1/3', 'w-full', 'w-11/12'].forEach(w => loadingCard.append(el('div', undefined, `h-4 rounded-lg bg-slate-100 animate-pulse ${w}`)));
    loadingState.append(loadingHead, loadingCard);

    // Không có quyền (403 hoặc sai vai trò)
    const forbiddenState = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/70 p-8 text-center space-y-3');
    forbiddenState.setAttribute('role', 'alert');
    const forbidIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-amber-100 text-amber-700 grid place-items-center');
    forbidIconWrap.append(iconEl('shield-alert', 'h-5 w-5'));
    const forbidTitle = el('h3', 'Không có quyền quản lý chính sách', 'text-base font-bold text-amber-900');
    const forbidDesc = el('p', '', 'text-xs sm:text-sm text-amber-800 max-w-md mx-auto');
    forbiddenState.append(forbidIconWrap, forbidTitle, forbidDesc);

    // Lỗi tải chính sách
    const errorState = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center space-y-3');
    errorState.setAttribute('role', 'alert');
    const errIconWrap = el('div', undefined, 'mx-auto h-11 w-11 rounded-full bg-rose-100 text-rose-600 grid place-items-center');
    errIconWrap.append(iconEl('alert-triangle', 'h-5 w-5'));
    const errTitle = el('h3', 'Không tải được chính sách', 'text-base font-bold text-rose-900');
    const errDesc = el('p', '', 'text-xs sm:text-sm text-rose-700 max-w-md mx-auto');
    const retryBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 transition cursor-pointer');
    retryBtn.type = 'button';
    retryBtn.append(iconEl('rotate-ccw', 'h-4 w-4'), el('span', 'Thử lại'));
    errorState.append(errIconWrap, errTitle, errDesc, retryBtn);

    // Vùng nội dung chính sách khi sẵn sàng (hoặc chưa cấu hình 404)
    const workspaceRegion = el('div', undefined, 'hidden space-y-6');

    // Banner chưa cấu hình (404 đã xác nhận cơ sở tồn tại)
    const unconfiguredBanner = el('div', undefined, 'hidden rounded-2xl border border-amber-200 bg-amber-50/80 p-4 flex items-start gap-3');
    unconfiguredBanner.setAttribute('role', 'status');
    const unconfIcon = el('div', undefined, 'h-9 w-9 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    unconfIcon.append(iconEl('file-plus', 'h-4 w-4'));
    const unconfBody = el('div', undefined, 'space-y-1 text-xs text-amber-900');
    const unconfTitle = el('div', 'Cơ sở này chưa được cấu hình chính sách.', 'font-bold text-sm');
    const unconfDesc = el('p', '');
    unconfBody.append(unconfTitle, unconfDesc);
    unconfiguredBanner.append(unconfIcon, unconfBody);

    // Banner đang xem phiên bản lịch sử (chỉ đọc)
    const historicBanner = el('div', undefined, 'hidden rounded-2xl border border-sky-200 bg-sky-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3');
    historicBanner.setAttribute('role', 'status');
    const histLeft = el('div', undefined, 'flex items-start gap-3 text-xs text-sky-900');
    const histIcon = el('div', undefined, 'h-9 w-9 rounded-xl bg-sky-100 text-sky-700 grid place-items-center shrink-0');
    histIcon.append(iconEl('history', 'h-4 w-4'));
    const histTextWrap = el('div', undefined, 'space-y-0.5');
    const historicBannerTitle = el('div', 'Đang xem phiên bản lịch sử (chỉ đọc)', 'font-bold text-sm');
    histTextWrap.append(historicBannerTitle, el('p', 'Nội dung phiên bản cũ được giữ nguyên để đối chiếu, không thể chỉnh sửa, xóa hoặc khôi phục đè.'));
    histLeft.append(histIcon, histTextWrap);
    const backToCurrentBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shrink-0 transition cursor-pointer');
    backToCurrentBtn.type = 'button';
    backToCurrentBtn.append(iconEl('arrow-left', 'h-3.5 w-3.5'), el('span', 'Quay lại phiên bản hiện hành'));
    historicBanner.append(histLeft, backToCurrentBtn);

    // Thẻ thông tin phiên bản (chỉ đọc)
    const versionCard = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3');
    const versionHead = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2');
    const versionHeadLeft = el('div', undefined, 'flex flex-wrap items-center gap-2');
    const versionStatePill = el('span', '', 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold');
    versionHeadLeft.append(el('span', 'Thông tin phiên bản', 'text-xs font-bold uppercase tracking-wider text-slate-500'), versionStatePill);
    versionHead.append(versionHeadLeft, el('span', 'Không thay đổi điều khoản các đơn đã đặt trước đó', 'text-[11px] text-slate-500'));

    const metaGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs');
    const makeMetaTile = labelTxt => {
      const box = el('div', undefined, 'rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 space-y-0.5');
      const val = el('div', '—', 'font-semibold text-slate-900 break-words');
      box.append(el('div', labelTxt, 'text-slate-500 font-medium'), val);
      return { box, val };
    };
    const metaVerTile = makeMetaTile('Số phiên bản');
    metaVerTile.val.className = 'font-bold text-slate-900 text-sm';
    const metaEffTile = makeMetaTile('Thời điểm áp dụng (Giờ Việt Nam)');
    const metaCreatorTile = makeMetaTile('Người tạo phiên bản');
    metaCreatorTile.val.className = 'font-semibold text-slate-900 break-all';
    metaGrid.append(metaVerTile.box, metaEffTile.box, metaCreatorTile.box);
    versionCard.append(versionHead, metaGrid);

    // Biểu mẫu chính sách
    const form = el('form', undefined, 'space-y-6');
    form.noValidate = true;

    const paramsSection = el('div', undefined, 'space-y-3');
    const paramsHead = el('div', undefined, 'flex flex-wrap items-center justify-between gap-2');
    const suggestTag = el('span', 'Bản nháp gợi ý (chưa lưu)', 'hidden text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5');
    paramsHead.append(el('h3', 'Thông số quy định chung', 'text-sm font-bold text-slate-900 uppercase tracking-wider'), suggestTag);

    const makeNumberField = (id, name, labelTxt, suffixTxt, hintTxt, min, max) => {
      const wrap = el('div');
      const lbl = el('label', `${labelTxt} `, 'block text-xs font-semibold text-slate-700 mb-1.5');
      lbl.htmlFor = id;
      lbl.append(el('span', '*', 'text-rose-600'));
      const rel = el('div', undefined, 'relative');
      const inp = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 pl-3.5 pr-14 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
      inp.id = id;
      inp.name = name;
      inp.type = 'number';
      inp.min = String(min);
      if (max !== undefined) inp.max = String(max);
      inp.step = '1';
      inp.required = true;
      const suf = el('span', suffixTxt, 'absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 pointer-events-none');
      rel.append(inp, suf);
      const hint = el('p', hintTxt, 'text-[11px] text-slate-500 mt-1');
      const err = el('p', '', 'hidden text-[11px] font-medium text-rose-700 mt-1');
      wrap.append(lbl, rel, hint, err);
      return { wrap, inp, err };
    };

    const paramsGrid = el('div', undefined, 'grid grid-cols-1 sm:grid-cols-2 gap-4');
    const fDepositObj = makeNumberField('uc25-deposit', 'depositPercent', 'Tỷ lệ tiền cọc (% tổng tiền sân)', '%', 'Số nguyên từ 0 đến 100% giá trị đơn đặt.', 0, 100);
    const fHoldObj = makeNumberField('uc25-hold', 'holdMinutes', 'Thời gian giữ chỗ tạm (phút)', 'phút', 'Số nguyên từ 1 đến 30 phút chờ thanh toán cọc.', 1, 30);
    const fGraceObj = makeNumberField('uc25-grace', 'graceMinutes', 'Thời gian ân hạn nhận sân (phút)', 'phút', 'Số nguyên từ 0 đến 60 phút kể từ giờ bắt đầu.', 0, 60);
    const fNoShowObj = makeNumberField('uc25-noshow', 'noShowThreshold', 'Ngưỡng vắng mặt áp dụng hạn chế (lần)', 'lần', 'Số nguyên từ 1 lần trở lên (màn hình này chỉ lưu ngưỡng cấu hình).', 1, MAX_INT32);
    paramsGrid.append(fDepositObj.wrap, fHoldObj.wrap, fGraceObj.wrap, fNoShowObj.wrap);
    paramsSection.append(paramsHead, paramsGrid);

    // Bảng các bậc hoàn tiền (responsive grid + báo lỗi ngay tại bậc sai)
    const tiersSection = el('div', undefined, 'space-y-3 pt-3 border-t border-slate-100');
    const tiersHead = el('div', undefined, 'flex flex-col sm:flex-row sm:items-center justify-between gap-2');
    const tiersTitleBox = el('div');
    const tiersSub = el('p', '', 'text-xs text-slate-500 mt-0.5');
    tiersSub.append(
      'Tỷ lệ hoàn tính trên ',
      el('strong', 'tiền cọc khách đã đóng', 'text-slate-700 font-semibold'),
      ' (không tính trên tổng tiền sân). Thời gian báo hủy giảm dần, bậc cuối phải là 0 giờ và tỷ lệ hoàn không tăng khi sát giờ hơn.'
    );
    tiersTitleBox.append(el('h3', 'Các bậc hoàn tiền cọc khi hủy đơn', 'text-sm font-bold text-slate-900 uppercase tracking-wider'), tiersSub);

    const addTierBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-45 disabled:cursor-not-allowed shrink-0 transition cursor-pointer');
    addTierBtn.type = 'button';
    addTierBtn.id = 'uc25-add-tier';
    addTierBtn.append(iconEl('plus', 'h-3.5 w-3.5'), el('span', 'Thêm bậc hoàn tiền'));
    tiersHead.append(tiersTitleBox, addTierBtn);

    const tiersBox = el('div', undefined, 'rounded-2xl border border-slate-200 overflow-hidden bg-white');
    const tiersTableHead = el('div', undefined, 'hidden md:grid grid-cols-12 gap-3 bg-slate-50/90 border-b border-slate-200 px-4 py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500');
    [
      ['Báo hủy trước tối thiểu (giờ)', 'col-span-4'],
      ['Hoàn (% tiền cọc)', 'col-span-3'],
      ['Phạm vi áp dụng', 'col-span-4'],
      ['Xóa', 'col-span-1 text-right']
    ].forEach(([txt, cls]) => tiersTableHead.append(el('div', txt, cls)));
    const tiersContainer = el('div', undefined, 'divide-y divide-slate-100');
    tiersContainer.id = 'uc25-tiers-container';
    tiersBox.append(tiersTableHead, tiersContainer);

    const tiersFootHint = el('p', 'Hỗ trợ từ 1 đến 20 bậc hoàn tiền. Các bậc hiển thị theo thứ tự thời gian báo hủy giảm dần về mốc 0 giờ.', 'text-[11px] text-slate-500');
    tiersSection.append(tiersHead, tiersBox, tiersFootHint);

    // Khung báo lỗi / xung đột / kết quả chưa rõ khi lưu
    const formErrorWrap = el('div', undefined, 'hidden rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 space-y-2 text-xs text-rose-800');
    formErrorWrap.setAttribute('role', 'alert');
    const formErrorTitle = el('div', '', 'font-bold text-sm');
    const formErrorDetail = el('div', '', 'leading-relaxed');
    const formErrorActions = el('div', undefined, 'hidden pt-1 flex flex-wrap gap-2');
    const conflictReloadBtn = el('button', undefined, 'inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer');
    conflictReloadBtn.type = 'button';
    const conflictReloadLabel = el('span', 'Tải lại phiên bản mới nhất để đối chiếu');
    conflictReloadBtn.append(iconEl('refresh-cw', 'h-3.5 w-3.5'), conflictReloadLabel);
    formErrorActions.append(conflictReloadBtn);
    formErrorWrap.append(formErrorTitle, formErrorDetail, formErrorActions);

    // Hàng nút Lưu phiên bản mới
    const saveRow = el('div', undefined, 'pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3');
    saveRow.append(el('span', 'Lưu sẽ tạo một phiên bản mới áp dụng ngay lập tức; các bản cũ được giữ lại trong lịch sử.', 'text-xs text-slate-500'));
    const saveBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-semibold text-white shadow-sm shrink-0 transition cursor-pointer');
    saveBtn.type = 'submit';
    saveBtn.id = 'uc25-save-btn';
    const saveBtnLabel = el('span', 'Lưu phiên bản mới');
    saveBtn.append(iconEl('check', 'h-4 w-4'), saveBtnLabel);
    saveRow.append(saveBtn);

    form.append(paramsSection, tiersSection, formErrorWrap, saveRow);

    // Khu vực tra cứu phiên bản lịch sử theo số nguyên >= 1
    const historyCard = el('div', undefined, 'rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3');
    historyCard.append(
      el('h3', 'Tra cứu phiên bản chính sách đã lưu', 'text-sm font-bold text-slate-900'),
      el('p', 'Nhập số phiên bản cụ thể (số nguyên từ 1 trở lên) để xem lại nguyên văn thông số tại thời điểm đó.', 'text-xs text-slate-500 -mt-2')
    );

    const historyForm = el('form', undefined, 'flex flex-col sm:flex-row sm:items-end gap-3');
    historyForm.noValidate = true;
    const histInpCol = el('div', undefined, 'w-full sm:w-56');
    const histLbl = el('label', 'Số phiên bản cần xem', 'block text-xs font-semibold text-slate-700 mb-1.5');
    histLbl.htmlFor = 'uc25-history-version';
    const historyVersionInput = el('input', undefined, 'w-full rounded-xl border border-slate-200 bg-white text-slate-900 py-2.5 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100');
    historyVersionInput.id = 'uc25-history-version';
    historyVersionInput.name = 'version';
    historyVersionInput.type = 'number';
    historyVersionInput.min = '1';
    historyVersionInput.step = '1';
    historyVersionInput.placeholder = 'VD: 1';
    histInpCol.append(histLbl, historyVersionInput);

    const historyLookupBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:border-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed shrink-0 transition cursor-pointer');
    historyLookupBtn.type = 'submit';
    historyLookupBtn.id = 'uc25-history-btn';
    historyLookupBtn.append(iconEl('history', 'h-4 w-4'), el('span', 'Xem phiên bản này'));
    historyForm.append(histInpCol, historyLookupBtn);

    const historyErrorBox = el('div', '', 'hidden rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800');
    historyErrorBox.setAttribute('role', 'alert');
    historyCard.append(historyForm, historyErrorBox);

    workspaceRegion.append(unconfiguredBanner, historicBanner, versionCard, form, historyCard);

    // Hộp thoại Xác nhận Lưu phiên bản mới
    const confirmModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    confirmModal.setAttribute('role', 'dialog');
    confirmModal.setAttribute('aria-modal', 'true');
    confirmModal.setAttribute('aria-labelledby', 'uc25-confirm-title');
    const confirmCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const confirmBody = el('div', undefined, 'flex items-start gap-3');
    const confirmIcon = el('div', undefined, 'h-10 w-10 rounded-xl bg-emerald-100 text-emerald-700 grid place-items-center shrink-0');
    confirmIcon.append(iconEl('check-circle-2', 'h-5 w-5'));
    const confirmTextWrap = el('div', undefined, 'space-y-1.5');
    const confirmTitle = el('h3', 'Xác nhận lưu phiên bản chính sách mới', 'text-base font-bold text-slate-900');
    confirmTitle.id = 'uc25-confirm-title';
    const confirmLead = el('p', '“Chính sách mới áp dụng ngay; phiên bản cũ được giữ lại.”', 'text-sm font-semibold text-slate-800');
    const confirmSummary = el('p', '', 'text-xs text-slate-600 leading-relaxed');
    confirmTextWrap.append(confirmTitle, confirmLead, confirmSummary);
    confirmBody.append(confirmIcon, confirmTextWrap);

    const confirmFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-slate-100');
    const confirmCancelBtn = el('button', 'Quay lại chỉnh sửa', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:opacity-50 cursor-pointer');
    confirmCancelBtn.type = 'button';
    const confirmAcceptBtn = el('button', undefined, 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white cursor-pointer');
    confirmAcceptBtn.type = 'button';
    const confirmAcceptLabel = el('span', 'Đồng ý lưu phiên bản mới');
    confirmAcceptBtn.append(iconEl('check', 'h-4 w-4'), confirmAcceptLabel);
    confirmFooter.append(confirmCancelBtn, confirmAcceptBtn);
    confirmCard.append(confirmBody, confirmFooter);
    confirmModal.append(confirmCard);

    // Hộp thoại Cảnh báo Bỏ thay đổi chưa lưu
    const discardModal = el('div', undefined, 'hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4');
    discardModal.setAttribute('role', 'dialog');
    discardModal.setAttribute('aria-modal', 'true');
    discardModal.setAttribute('aria-labelledby', 'uc25-discard-title');
    const discardCard = el('div', undefined, 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl');
    const discardBody = el('div', undefined, 'flex items-start gap-3');
    const discardIcon = el('div', undefined, 'h-10 w-10 rounded-xl bg-amber-100 text-amber-700 grid place-items-center shrink-0');
    discardIcon.append(iconEl('alert-triangle', 'h-5 w-5'));
    const discardTextWrap = el('div', undefined, 'space-y-1');
    const discardTitle = el('h3', 'Bỏ thay đổi chưa lưu?', 'text-base font-bold text-slate-900');
    discardTitle.id = 'uc25-discard-title';
    const discardDesc = el('p', 'Bạn đang có thay đổi chưa lưu trong biểu mẫu chính sách. Nếu tiếp tục, các thông số vừa nhập sẽ bị thay thế.', 'text-xs sm:text-sm text-slate-600');
    discardTextWrap.append(discardTitle, discardDesc);
    discardBody.append(discardIcon, discardTextWrap);
    const discardFooter = el('div', undefined, 'flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-slate-100');
    const discardCancelBtn = el('button', 'Giữ lại sửa tiếp', 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer');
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
      loadingState,
      forbiddenState,
      errorState,
      workspaceRegion,
      confirmModal,
      discardModal
    );
    content.append(wrapper);

    function showNotice(text, tone = 'success') {
      if (!text) {
        noticeEl.className = 'hidden rounded-xl px-4 py-2.5 text-xs font-medium';
        noticeEl.textContent = '';
        return;
      }
      const tones = {
        success: 'rounded-xl px-4 py-2.5 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200',
        warning: 'rounded-xl px-4 py-2.5 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200',
        error: 'rounded-xl px-4 py-2.5 text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200'
      };
      noticeEl.textContent = text;
      noticeEl.className = tones[tone] || tones.success;
    }

    function showFormMessage({ title, detail = '', tone = 'error', actionLabel = '' } = {}) {
      if (!title) {
        formErrorWrap.classList.add('hidden');
        formErrorActions.classList.add('hidden');
        return;
      }
      if (tone === 'warning') {
        formErrorWrap.className = 'rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 space-y-2 text-xs text-amber-900';
        conflictReloadBtn.className = 'inline-flex items-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer';
      } else {
        formErrorWrap.className = 'rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 space-y-2 text-xs text-rose-800';
        conflictReloadBtn.className = 'inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer';
      }
      formErrorTitle.textContent = title;
      formErrorDetail.textContent = detail;
      formErrorDetail.classList.toggle('hidden', !detail);
      if (actionLabel) {
        conflictReloadLabel.textContent = actionLabel;
        formErrorActions.classList.remove('hidden');
      } else {
        formErrorActions.classList.add('hidden');
      }
      formErrorWrap.classList.remove('hidden');
    }

    function clearFieldErrors() {
      [fDepositObj, fHoldObj, fGraceObj, fNoShowObj].forEach(({ inp, err }) => {
        inp.classList.remove('border-rose-500', 'ring-2', 'ring-rose-200');
        err.classList.add('hidden');
        err.textContent = '';
      });
      tierErrors = [];
    }

    function markFieldError(fieldObj, message) {
      fieldObj.inp.classList.add('border-rose-500', 'ring-2', 'ring-rose-200');
      fieldObj.err.textContent = message;
      fieldObj.err.classList.remove('hidden');
    }

    function currentFacilitySummary() {
      if (selectedFacilityDetail && selectedFacilityDetail.id === selectedFacilityId) return selectedFacilityDetail;
      return facilities.find(f => f.id === selectedFacilityId) || null;
    }

    function isHistoricalViewing() {
      return Boolean(viewingPolicy && viewingPolicy.current === false);
    }

    function isFacilityInactive() {
      const fac = currentFacilitySummary();
      return Boolean(fac && fac.status && fac.status !== 'ACTIVE');
    }

    function isEditableCurrentState() {
      if (viewStatus !== 'ready') return false;
      if (isHistoricalViewing() || isFacilityInactive()) return false;
      return Boolean(currentPolicy) || isUnconfiguredFacility;
    }

    function readFormSnapshot() {
      return JSON.stringify({
        depositPercent: fDepositObj.inp.value,
        holdMinutes: fHoldObj.inp.value,
        graceMinutes: fGraceObj.inp.value,
        noShowThreshold: fNoShowObj.inp.value,
        tiers: editingTiers.map(t => ({
          beforeHours: String(t.beforeHours ?? ''),
          refundPercent: String(t.refundPercent ?? '')
        }))
      });
    }

    function isPolicyDirty() {
      if (!isEditableCurrentState() || originalFormSnapshot === null) return false;
      return readFormSnapshot() !== originalFormSnapshot;
    }

    function resetPrivatePolicyState() {
      selectedFacilityDetail = null;
      currentPolicy = null;
      isUnconfiguredFacility = false;
      viewingPolicy = null;
      editingTiers = [];
      tierErrors = [];
      originalFormSnapshot = null;
      pendingValidatedPayload = null;
      pendingDiscardAction = null;
      metaVerTile.val.textContent = '—';
      metaEffTile.val.textContent = '—';
      metaCreatorTile.val.textContent = '—';
      versionStatePill.textContent = '';
      historyVersionInput.value = '';
      fDepositObj.inp.value = '';
      fHoldObj.inp.value = '';
      fGraceObj.inp.value = '';
      fNoShowObj.inp.value = '';
      tiersContainer.replaceChildren();
      clearFieldErrors();
      showFormMessage();
      historyErrorBox.classList.add('hidden');
      confirmModal.classList.add('hidden');
      discardModal.classList.add('hidden');
    }

    function syncRoleLabels() {
      const isAdmin = SB.me?.role === 'ADMIN';
      scopeBadge.textContent = isAdmin ? 'Phạm vi: Toàn hệ thống' : 'Phạm vi: Cơ sở của bạn';
      descEl.textContent = isAdmin
        ? 'Chọn cơ sở bất kỳ để xem chính sách hiện hành, tra cứu phiên bản cũ và cập nhật chính sách mới.'
        : 'Quản lý tỷ lệ cọc, thời gian giữ chỗ, ân hạn, ngưỡng vắng mặt và bậc hoàn tiền khi hủy sân theo từng phiên bản.';
    }

    function renderFacilityControls() {
      const prevSelect = selectedFacilityId;
      facSelect.replaceChildren();
      const optEmpty = el('option', facilities.length ? '-- Chọn cơ sở để xem chính sách --' : '-- Chưa tải được danh sách cơ sở --');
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
      facSelect.value = prevSelect || '';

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
        if (currentPolicy && currentPolicy.facilityId === fac.id) {
          facMeta.append(el('span', `Phiên bản hiện hành: v${currentPolicy.version}`, 'inline-flex items-center rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700'));
        } else if (isUnconfiguredFacility && viewStatus === 'ready') {
          facMeta.append(el('span', 'Chưa có phiên bản nào', 'inline-flex items-center rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600'));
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

      inactiveFacBanner.classList.toggle('hidden', !isFacilityInactive());

      quickPickBox.replaceChildren();
      facilities.forEach(f => {
        const btn = el('button', `${f.id} · ${f.name || f.id}`, 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-600 hover:text-emerald-700 transition cursor-pointer');
        btn.type = 'button';
        btn.addEventListener('click', () => handleFacilityChangeRequest(f.id));
        quickPickBox.append(btn);
      });
    }

    function renderTierDescriptions() {
      const descs = tiersContainer.querySelectorAll('.uc25-tier-desc');
      descs.forEach((node, idx) => {
        node.textContent = describeTierRange(editingTiers, idx);
      });
    }

    function renderTiers(readOnlyMode) {
      tiersContainer.replaceChildren();
      if (!editingTiers.length && readOnlyMode) {
        tiersContainer.append(el('div', 'Chưa có bậc hoàn tiền được lưu.', 'p-4 text-xs text-slate-500 italic text-center'));
        return;
      }

      editingTiers.forEach((tier, idx) => {
        const errInfo = tierErrors[idx] || null;
        const rowWrap = el('div', undefined, `p-3.5 md:px-4 md:py-3 space-y-2 ${errInfo ? 'bg-rose-50/40' : ''}`);
        const row = el('div', undefined, 'grid grid-cols-1 md:grid-cols-12 gap-3 items-start');
        row.dataset.tierIndex = String(idx);

        // Before hours
        const hCol = el('div', undefined, 'md:col-span-4 space-y-1');
        hCol.append(el('label', 'Báo hủy trước tối thiểu (giờ)', 'md:hidden block text-[11px] font-semibold text-slate-600'));
        const hInput = el('input', undefined, `w-full rounded-xl border bg-white text-slate-900 py-2 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed ${
          errInfo?.beforeHoursBad ? 'border-rose-500 ring-2 ring-rose-200' : 'border-slate-200'
        }`);
        hInput.type = 'number';
        hInput.min = '0';
        hInput.max = String(MAX_INT32);
        hInput.step = '1';
        hInput.name = 'beforeHours';
        hInput.value = tier.beforeHours;
        hInput.disabled = readOnlyMode || savingPolicy;
        hInput.setAttribute('aria-label', `Báo hủy trước tối thiểu bậc ${idx + 1} (giờ)`);
        hInput.addEventListener('input', () => {
          editingTiers[idx].beforeHours = hInput.value;
          hInput.classList.remove('border-rose-500', 'ring-2', 'ring-rose-200');
          renderTierDescriptions();
        });
        hCol.append(hInput);

        // Refund percent
        const rCol = el('div', undefined, 'md:col-span-3 space-y-1');
        rCol.append(el('label', 'Hoàn (% tiền cọc)', 'md:hidden block text-[11px] font-semibold text-slate-600'));
        const rInput = el('input', undefined, `w-full rounded-xl border bg-white text-slate-900 py-2 px-3 text-sm outline-none focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed ${
          errInfo?.refundPercentBad ? 'border-rose-500 ring-2 ring-rose-200' : 'border-slate-200'
        }`);
        rInput.type = 'number';
        rInput.min = '0';
        rInput.max = '100';
        rInput.step = '1';
        rInput.name = 'refundPercent';
        rInput.value = tier.refundPercent;
        rInput.disabled = readOnlyMode || savingPolicy;
        rInput.setAttribute('aria-label', `Tỷ lệ hoàn bậc ${idx + 1} (% tiền cọc)`);
        rInput.addEventListener('input', () => {
          editingTiers[idx].refundPercent = rInput.value;
          rInput.classList.remove('border-rose-500', 'ring-2', 'ring-rose-200');
          renderTierDescriptions();
        });
        rCol.append(rInput);

        // Live interval summary
        const descCol = el('div', describeTierRange(editingTiers, idx), 'uc25-tier-desc md:col-span-4 text-xs text-slate-600 md:pt-2.5 break-words');

        // Delete button
        const actCol = el('div', undefined, 'md:col-span-1 flex md:justify-end md:pt-0.5');
        if (!readOnlyMode) {
          const delBtn = el('button', undefined, 'inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-600 hover:border-rose-300 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer');
          delBtn.type = 'button';
          delBtn.title = 'Xóa bậc hoàn tiền';
          delBtn.setAttribute('aria-label', `Xóa bậc hoàn tiền ${idx + 1}`);
          delBtn.disabled = savingPolicy || editingTiers.length <= 1;
          delBtn.append(iconEl('trash-2', 'h-3.5 w-3.5'), el('span', 'Bỏ bậc', 'md:hidden'));
          delBtn.addEventListener('click', () => {
            if (savingPolicy || editingTiers.length <= 1) return;
            editingTiers.splice(idx, 1);
            tierErrors = [];
            renderTiers(false);
            refreshIcons();
          });
          actCol.append(delBtn);
        }

        row.append(hCol, rCol, descCol, actCol);
        rowWrap.append(row);

        if (errInfo?.messages?.length) {
          const errLine = el('div', errInfo.messages.join(' '), 'text-xs font-medium text-rose-700 flex items-center gap-1.5');
          errLine.setAttribute('role', 'alert');
          rowWrap.append(errLine);
        }

        tiersContainer.append(rowWrap);
      });
    }

    function applySourcePolicyToInputs(sourcePolicy) {
      if (!sourcePolicy) {
        fDepositObj.inp.value = '';
        fHoldObj.inp.value = '';
        fGraceObj.inp.value = '';
        fNoShowObj.inp.value = '';
        editingTiers = [];
      } else {
        fDepositObj.inp.value = String(sourcePolicy.depositPercent ?? '');
        fHoldObj.inp.value = String(sourcePolicy.holdMinutes ?? '');
        fGraceObj.inp.value = String(sourcePolicy.graceMinutes ?? '');
        fNoShowObj.inp.value = String(sourcePolicy.noShowThreshold ?? '');
        editingTiers = Array.isArray(sourcePolicy.cancelTiers)
          ? sourcePolicy.cancelTiers.map(t => ({
            beforeHours: String(t?.beforeHours ?? ''),
            refundPercent: String(t?.refundPercent ?? '')
          }))
          : [];
      }
      tierErrors = [];
      clearFieldErrors();
      showFormMessage();
    }

    function render({ syncInputs = false } = {}) {
      syncRoleLabels();
      renderFacilityControls();

      needFacState.classList.add('hidden');
      loadingState.classList.add('hidden');
      forbiddenState.classList.add('hidden');
      errorState.classList.add('hidden');
      workspaceRegion.classList.add('hidden');

      const blocked = viewStatus === 'forbidden';
      const noFac = viewStatus === 'no-facility';

      headerActions.classList.toggle('hidden', blocked);
      scopePanel.classList.toggle('hidden', blocked);
      facSelect.disabled = savingPolicy;
      reloadBtn.disabled = savingPolicy || viewStatus === 'loading';

      if (blocked) {
        forbidDesc.textContent = forbiddenMsg || 'Tài khoản Nhân viên hoặc Khách hàng không được xem hoặc chỉnh sửa chính sách đặt cọc và hoàn hủy.';
        forbiddenState.classList.remove('hidden');
        refreshIcons();
        return;
      }

      if (noFac) {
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

      workspaceRegion.classList.remove('hidden');

      const historic = isHistoricalViewing();
      const inactiveFac = isFacilityInactive();
      const readOnlyMode = historic || inactiveFac;
      const shownPolicy = historic ? viewingPolicy : currentPolicy;
      const unconfActive = !historic && isUnconfiguredFacility && !inactiveFac;

      // Banners
      historicBanner.classList.toggle('hidden', !historic);
      if (!historic && isUnconfiguredFacility) {
        unconfiguredBanner.classList.remove('hidden');
        unconfDesc.textContent = inactiveFac
          ? 'Hiện chưa có bản chính sách nào được lưu và cơ sở đang ngừng hoạt động. Hãy kích hoạt lại cơ sở trước khi thiết lập phiên bản chính sách đầu tiên.'
          : 'Hiện chưa có bản chính sách nào được lưu cho cơ sở. Các giá trị gợi ý bên dưới chỉ là bản nháp giúp điền nhanh — chính sách chỉ chính thức được lưu sau khi bạn bấm Lưu phiên bản mới.';
      } else {
        unconfiguredBanner.classList.add('hidden');
      }
      suggestTag.classList.toggle('hidden', !unconfActive);

      // Metadata card (chỉ đọc)
      if (historic) {
        historicBannerTitle.textContent = `Đang xem phiên bản lịch sử v${viewingPolicy.version} (chỉ đọc)`;
        versionStatePill.textContent = `Lịch sử · v${viewingPolicy.version}`;
        versionStatePill.className = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-sky-100 text-sky-800';
        metaVerTile.val.textContent = `Phiên bản ${viewingPolicy.version} (Đã thay thế)`;
        metaEffTile.val.textContent = formatVnTime(viewingPolicy.effectiveFrom);
        metaCreatorTile.val.textContent = viewingPolicy.createdBy || '—';
      } else if (currentPolicy) {
        versionStatePill.textContent = 'Đang áp dụng';
        versionStatePill.className = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-700';
        metaVerTile.val.textContent = `Phiên bản ${currentPolicy.version} (Hiện hành)`;
        metaEffTile.val.textContent = formatVnTime(currentPolicy.effectiveFrom);
        metaCreatorTile.val.textContent = currentPolicy.createdBy || '—';
      } else {
        versionStatePill.textContent = 'Chưa cấu hình';
        versionStatePill.className = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-amber-100 text-amber-800';
        metaVerTile.val.textContent = 'Chưa có phiên bản nào được lưu';
        metaEffTile.val.textContent = 'Chưa áp dụng';
        metaCreatorTile.val.textContent = 'Chưa có';
      }

      if (syncInputs) {
        if (shownPolicy) {
          applySourcePolicyToInputs(shownPolicy);
        } else if (isUnconfiguredFacility && !inactiveFac) {
          applySourcePolicyToInputs(INITIAL_SUGGESTION);
        } else {
          applySourcePolicyToInputs(null);
        }
        originalFormSnapshot = (!historic && !inactiveFac && (currentPolicy || isUnconfiguredFacility))
          ? readFormSnapshot()
          : null;
      }

      [fDepositObj.inp, fHoldObj.inp, fGraceObj.inp, fNoShowObj.inp].forEach(inp => {
        inp.disabled = readOnlyMode || savingPolicy;
      });
      addTierBtn.classList.toggle('hidden', readOnlyMode);
      addTierBtn.disabled = readOnlyMode || savingPolicy || editingTiers.length >= 20;
      saveRow.classList.toggle('hidden', readOnlyMode);
      saveBtn.disabled = readOnlyMode || savingPolicy;
      historyLookupBtn.disabled = savingPolicy || loadingHistory;
      historyVersionInput.disabled = savingPolicy || loadingHistory;

      renderTiers(readOnlyMode);
      refreshIcons();
    }

    async function loadAllManagedFacilities(signal) {
      const collected = [];
      let p = 0;
      while (p < MAX_FAC_PAGES) {
        const res = await SB.request(`/owner/facilities${SB.query({ page: p, size: FAC_PAGE_SIZE })}`, { signal });
        const data = res.data || {};
        const batch = Array.isArray(data.items) ? data.items : [];
        collected.push(...batch);
        const totalPages = Number(data.totalPages ?? (batch.length < FAC_PAGE_SIZE ? p + 1 : p + 2));
        if (batch.length === 0 || p + 1 >= totalPages) break;
        p++;
      }
      facilities = collected;
      facilitiesError = '';
    }

    async function loadFacilityAndPolicy(targetFacId, { preserveNotice = false } = {}) {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        resetPrivatePolicyState();
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Chính sách đặt sân chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      if (!targetFacId) {
        resetPrivatePolicyState();
        viewStatus = 'no-facility';
        render();
        return;
      }

      policyController?.abort();
      historyController?.abort();
      policyController = new AbortController();
      const signal = mergeSignals(mountSignal, policyController.signal);
      const reqId = ++policyRequestNumber;

      if (!preserveNotice) showNotice('');
      resetPrivatePolicyState();
      viewStatus = 'loading';
      loadErrorMsg = '';
      render();

      try {
        // Bước 1: Xác nhận cơ sở tồn tại và người dùng có quyền truy cập trước khi gọi GET /policy.
        const facRes = await SB.request(`/owner/facilities/${enc(targetFacId)}`, { signal });
        if (mountGeneration !== state.generation || reqId !== policyRequestNumber || targetFacId !== selectedFacilityId) return;

        selectedFacilityDetail = facRes.data || null;
        if (!selectedFacilityDetail) {
          throw new Error('Không đọc được thông tin cơ sở.');
        }

        // Bước 2: Lấy chính sách hiện hành (KHÔNG truyền ?version).
        try {
          const polRes = await SB.request(`/owner/facilities/${enc(targetFacId)}/policy`, { signal });
          if (mountGeneration !== state.generation || reqId !== policyRequestNumber || targetFacId !== selectedFacilityId) return;
          currentPolicy = polRes.data || null;
          isUnconfiguredFacility = false;
          viewingPolicy = null;
          viewStatus = 'ready';
          render({ syncInputs: true });
        } catch (polErr) {
          if (polErr.name === 'AbortError' || mountGeneration !== state.generation || reqId !== policyRequestNumber || targetFacId !== selectedFacilityId) return;
          if (polErr.status === 401) return;

          if (polErr.status === 403) {
            resetPrivatePolicyState();
            viewStatus = 'forbidden';
            forbiddenMsg = polErr.message || 'Bạn không có quyền xem chính sách của cơ sở này.';
            render();
            return;
          }
          // Chỉ coi 404 là chưa cấu hình sau khi bước xác nhận cơ sở đã thành công.
          if (polErr.status === 404) {
            currentPolicy = null;
            isUnconfiguredFacility = true;
            viewingPolicy = null;
            viewStatus = 'ready';
            render({ syncInputs: true });
            return;
          }
          currentPolicy = null;
          isUnconfiguredFacility = false;
          viewStatus = 'error';
          loadErrorMsg = polErr.message || 'Không tải được chính sách hiện hành của cơ sở.';
          render();
        }
      } catch (facErr) {
        if (facErr.name === 'AbortError' || mountGeneration !== state.generation || reqId !== policyRequestNumber || targetFacId !== selectedFacilityId) return;
        if (facErr.status === 401) return;

        if (facErr.status === 403) {
          resetPrivatePolicyState();
          viewStatus = 'forbidden';
          forbiddenMsg = facErr.message || 'Bạn không có quyền truy cập cơ sở này.';
          render();
          return;
        }
        // Không coi lỗi cơ sở 404 / lỗi mạng / 5xx là cơ sở chưa cấu hình chính sách.
        resetPrivatePolicyState();
        viewStatus = 'error';
        loadErrorMsg = facErr.message || 'Không xác minh được cơ sở trước khi tải chính sách.';
        render();
      }
    }

    function openDiscardDialog(message, action) {
      lastFocusedBeforeModal = document.activeElement;
      pendingDiscardAction = action;
      facSelect.value = selectedFacilityId || '';
      discardDesc.textContent = message;
      discardModal.classList.remove('hidden');
      refreshIcons();
      discardCancelBtn.focus();
    }

    function closeDiscardDialog({ cancelled = false } = {}) {
      discardModal.classList.add('hidden');
      if (cancelled) {
        facSelect.value = selectedFacilityId || '';
      }
      pendingDiscardAction = null;
      if (lastFocusedBeforeModal && lastFocusedBeforeModal.isConnected && typeof lastFocusedBeforeModal.focus === 'function') {
        lastFocusedBeforeModal.focus();
      }
      lastFocusedBeforeModal = null;
    }

    function guardDiscardOrRun(message, action) {
      if (savingPolicy) return;
      if (isPolicyDirty()) {
        openDiscardDialog(message, action);
      } else {
        action();
      }
    }

    function handleFacilityChangeRequest(nextFacId) {
      const normalized = nextFacId || '';
      if (normalized === selectedFacilityId) return;
      guardDiscardOrRun(
        'Bạn đang có thay đổi chưa lưu cho cơ sở hiện tại. Nếu chuyển sang cơ sở khác, các thông số vừa nhập sẽ bị hủy.',
        async () => {
          selectedFacilityId = normalized;
          state.facility = normalized;
          historyVersionInput.value = '';
          await loadFacilityAndPolicy(normalized);
        }
      );
    }

    function validateAndBuildPayload() {
      clearFieldErrors();
      showFormMessage();

      if (isHistoricalViewing()) {
        showFormMessage({
          title: 'Đang xem phiên bản lịch sử.',
          detail: 'Phiên bản cũ chỉ để đối chiếu; hãy quay lại phiên bản hiện hành trước khi lưu chính sách mới.'
        });
        return null;
      }

      if (isFacilityInactive()) {
        showFormMessage({
          title: 'Cơ sở đang ngừng hoạt động.',
          detail: 'Cần kích hoạt lại cơ sở trước khi tạo hoặc cập nhật chính sách mới.'
        });
        return null;
      }

      // expectedVersion chỉ lấy từ phiên bản hiện hành đã xác nhận, hoặc 0 khi 404 chưa cấu hình đã xác nhận.
      let expectedVersion = null;
      if (currentPolicy && Number.isInteger(currentPolicy.version) && currentPolicy.version >= 1) {
        expectedVersion = currentPolicy.version;
      } else if (isUnconfiguredFacility) {
        expectedVersion = 0;
      }
      if (expectedVersion === null) {
        showFormMessage({
          title: 'Chưa xác định được phiên bản hiện hành.',
          detail: 'Vui lòng tải lại chính sách hiện hành trước khi lưu.'
        });
        return null;
      }

      const dep = parseStrictIntRange(fDepositObj.inp.value, 0, 100, 'Tỷ lệ tiền cọc');
      if (!dep.ok) {
        markFieldError(fDepositObj, dep.msg);
        showFormMessage({ title: 'Thông số chính sách chưa hợp lệ.', detail: dep.msg });
        fDepositObj.inp.focus();
        return null;
      }

      const hold = parseStrictIntRange(fHoldObj.inp.value, 1, 30, 'Thời gian giữ chỗ tạm');
      if (!hold.ok) {
        markFieldError(fHoldObj, hold.msg);
        showFormMessage({ title: 'Thông số chính sách chưa hợp lệ.', detail: hold.msg });
        fHoldObj.inp.focus();
        return null;
      }

      const grace = parseStrictIntRange(fGraceObj.inp.value, 0, 60, 'Thời gian ân hạn nhận sân');
      if (!grace.ok) {
        markFieldError(fGraceObj, grace.msg);
        showFormMessage({ title: 'Thông số chính sách chưa hợp lệ.', detail: grace.msg });
        fGraceObj.inp.focus();
        return null;
      }

      const noShow = parseStrictIntRange(fNoShowObj.inp.value, 1, MAX_INT32, 'Ngưỡng vắng mặt');
      if (!noShow.ok) {
        markFieldError(fNoShowObj, noShow.msg);
        showFormMessage({ title: 'Thông số chính sách chưa hợp lệ.', detail: noShow.msg });
        fNoShowObj.inp.focus();
        return null;
      }

      if (!editingTiers.length || editingTiers.length > 20) {
        showFormMessage({
          title: 'Số lượng bậc hoàn tiền chưa hợp lệ.',
          detail: 'Cần cấu hình từ 1 đến 20 bậc hoàn tiền.'
        });
        addTierBtn.focus();
        return null;
      }

      // Kiểm tra từng bậc giữ nguyên dữ liệu người dùng nhập và gắn lỗi đúng bậc liên quan.
      const rowParsed = [];
      let firstProblemMsg = '';
      let firstBadSelector = null;

      editingTiers.forEach((tier, idx) => {
        const hCheck = parseStrictIntRange(tier.beforeHours, 0, MAX_INT32, `Số giờ báo hủy ở bậc ${idx + 1}`);
        const rCheck = parseStrictIntRange(tier.refundPercent, 0, 100, `Tỷ lệ hoàn ở bậc ${idx + 1}`);
        const messages = [];
        let beforeHoursBad = false;
        let refundPercentBad = false;

        if (!hCheck.ok) {
          beforeHoursBad = true;
          messages.push(hCheck.msg);
          if (!firstProblemMsg) {
            firstProblemMsg = hCheck.msg;
            firstBadSelector = `[data-tier-index="${idx}"] input[name="beforeHours"]`;
          }
        }
        if (!rCheck.ok) {
          refundPercentBad = true;
          messages.push(rCheck.msg);
          if (!firstProblemMsg) {
            firstProblemMsg = rCheck.msg;
            firstBadSelector = `[data-tier-index="${idx}"] input[name="refundPercent"]`;
          }
        }

        if (hCheck.ok && rCheck.ok) {
          rowParsed[idx] = { beforeHours: hCheck.value, refundPercent: rCheck.value };
        }
        if (messages.length) {
          tierErrors[idx] = { beforeHoursBad, refundPercentBad, messages };
        }
      });

      // Nếu định dạng số nguyên ở các bậc đều hợp lệ, kiểm tra thứ tự giảm dần, không tăng hoàn tiền và mốc cuối = 0.
      if (!firstProblemMsg) {
        for (let idx = 1; idx < rowParsed.length; idx++) {
          const prev = rowParsed[idx - 1];
          const cur = rowParsed[idx];
          const entry = tierErrors[idx] || { beforeHoursBad: false, refundPercentBad: false, messages: [] };

          if (cur.beforeHours >= prev.beforeHours) {
            entry.beforeHoursBad = true;
            const msg = `Bậc ${idx + 1}: Mốc báo hủy (${cur.beforeHours} giờ) phải nhỏ hơn bậc phía trên (${prev.beforeHours} giờ) và không trùng nhau.`;
            entry.messages.push(msg);
            if (!firstProblemMsg) {
              firstProblemMsg = msg;
              firstBadSelector = `[data-tier-index="${idx}"] input[name="beforeHours"]`;
            }
          }
          if (cur.refundPercent > prev.refundPercent) {
            entry.refundPercentBad = true;
            const msg = `Bậc ${idx + 1}: Tỷ lệ hoàn (${cur.refundPercent}%) không được cao hơn bậc phía trên (${prev.refundPercent}%) khi hủy sát giờ hơn.`;
            entry.messages.push(msg);
            if (!firstProblemMsg) {
              firstProblemMsg = msg;
              firstBadSelector = `[data-tier-index="${idx}"] input[name="refundPercent"]`;
            }
          }
          if (entry.messages.length) tierErrors[idx] = entry;
        }

        const lastIdx = rowParsed.length - 1;
        if (rowParsed[lastIdx].beforeHours !== 0) {
          const entry = tierErrors[lastIdx] || { beforeHoursBad: false, refundPercentBad: false, messages: [] };
          entry.beforeHoursBad = true;
          const msg = 'Bậc cuối cùng bắt buộc phải có mốc báo hủy bằng 0 giờ.';
          entry.messages.push(msg);
          tierErrors[lastIdx] = entry;
          if (!firstProblemMsg) {
            firstProblemMsg = msg;
            firstBadSelector = `[data-tier-index="${lastIdx}"] input[name="beforeHours"]`;
          }
        }
      }

      if (firstProblemMsg) {
        renderTiers(false);
        refreshIcons();
        showFormMessage({
          title: 'Bậc hoàn tiền chưa hợp lệ.',
          detail: firstProblemMsg
        });
        if (firstBadSelector) {
          tiersContainer.querySelector(firstBadSelector)?.focus();
        }
        return null;
      }

      return {
        expectedVersion,
        depositPercent: dep.value,
        holdMinutes: hold.value,
        graceMinutes: grace.value,
        noShowThreshold: noShow.value,
        cancelTiers: rowParsed
      };
    }

    function openConfirmSaveModal(payload) {
      lastFocusedBeforeModal = document.activeElement;
      pendingValidatedPayload = payload;
      const nextVer = payload.expectedVersion + 1;
      confirmSummary.textContent = payload.expectedVersion === 0
        ? `Cơ sở ${selectedFacilityId} sẽ tạo chính sách đầu tiên (Phiên bản 1): cọc ${payload.depositPercent}%, giữ chỗ ${payload.holdMinutes} phút, ân hạn ${payload.graceMinutes} phút, ngưỡng vắng mặt ${payload.noShowThreshold} lần và ${payload.cancelTiers.length} bậc hoàn tiền.`
        : `Cơ sở ${selectedFacilityId} sẽ nâng từ Phiên bản ${payload.expectedVersion} lên Phiên bản ${nextVer}: cọc ${payload.depositPercent}%, giữ chỗ ${payload.holdMinutes} phút, ân hạn ${payload.graceMinutes} phút, ngưỡng vắng mặt ${payload.noShowThreshold} lần và ${payload.cancelTiers.length} bậc hoàn tiền.`;
      confirmAcceptBtn.disabled = false;
      confirmCancelBtn.disabled = false;
      confirmAcceptLabel.textContent = 'Đồng ý lưu phiên bản mới';
      confirmModal.classList.remove('hidden');
      refreshIcons();
      confirmCancelBtn.focus();
    }

    function closeConfirmSaveModal() {
      confirmModal.classList.add('hidden');
      pendingValidatedPayload = null;
      if (lastFocusedBeforeModal && lastFocusedBeforeModal.isConnected && typeof lastFocusedBeforeModal.focus === 'function') {
        lastFocusedBeforeModal.focus();
      }
      lastFocusedBeforeModal = null;
    }

    async function executePolicyPut() {
      if (savingPolicy || !pendingValidatedPayload || !selectedFacilityId) return;

      const targetFacId = selectedFacilityId;
      const payload = pendingValidatedPayload;
      savingPolicy = true;
      confirmAcceptBtn.disabled = true;
      confirmCancelBtn.disabled = true;
      confirmAcceptLabel.textContent = 'Đang lưu…';
      saveBtn.disabled = true;
      saveBtnLabel.textContent = 'Đang lưu…';
      facSelect.disabled = true;
      reloadBtn.disabled = true;
      historyLookupBtn.disabled = true;
      historyVersionInput.disabled = true;
      addTierBtn.disabled = true;

      const putTimeoutController = new AbortController();
      let putTimedOut = false;
      const timeoutMs = Number(window.SB_POLICY_PUT_TIMEOUT_MS) > 0
        ? Number(window.SB_POLICY_PUT_TIMEOUT_MS)
        : DEFAULT_PUT_TIMEOUT_MS;
      const timer = setTimeout(() => {
        putTimedOut = true;
        putTimeoutController.abort();
      }, timeoutMs);

      const signal = mergeSignals(mountSignal, putTimeoutController.signal);

      try {
        const result = await SB.request(`/owner/facilities/${enc(targetFacId)}/policy`, {
          method: 'PUT',
          body: payload,
          signal
        });
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId) return;

        const savedPolicy = result.data;
        if (!savedPolicy || typeof savedPolicy !== 'object') {
          throw new Error('Máy chủ lưu thành công nhưng không trả dữ liệu phiên bản mới.');
        }

        currentPolicy = savedPolicy;
        isUnconfiguredFacility = false;
        viewingPolicy = null;
        viewStatus = 'ready';
        savingPolicy = false;
        closeConfirmSaveModal();

        render({ syncInputs: true });
        const msg = result.message || `Đã tạo phiên bản chính sách mới v${savedPolicy.version}.`;
        showNotice(msg, isPartialWriteWarning(msg) ? 'warning' : 'success');
      } catch (error) {
        if (mountGeneration !== state.generation || targetFacId !== selectedFacilityId) return;
        savingPolicy = false;
        if (error.name === 'AbortError' && !putTimedOut) return;
        confirmModal.classList.add('hidden');
        pendingValidatedPayload = null;

        if (error.status === 401) return;

        if (error.status === 403) {
          resetPrivatePolicyState();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền cập nhật chính sách của cơ sở này.';
          render();
          return;
        }

        if (error.code === 'FACILITY_INACTIVE') {
          if (selectedFacilityDetail && selectedFacilityDetail.id === targetFacId) {
            selectedFacilityDetail = { ...selectedFacilityDetail, status: 'INACTIVE' };
          }
          facilities = facilities.map(f => f.id === targetFacId ? { ...f, status: 'INACTIVE' } : f);
          originalFormSnapshot = null; // Khóa bản ghi, giữ nội dung đã nhập ở dạng chỉ đọc
          render({ syncInputs: false });
          showFormMessage({
            title: error.message || 'Cơ sở đang ngừng hoạt động.',
            detail: 'Cần kích hoạt lại cơ sở trước khi lưu phiên bản chính sách mới.'
          });
          return;
        }

        if (error.code === 'POLICY_CHANGED' || error.code === 'FACILITY_CHANGED') {
          render({ syncInputs: false });
          showFormMessage({
            title: error.message || 'Phiên bản chính sách hoặc cơ sở hiện hành đã thay đổi trên hệ thống.',
            detail: 'Các thông số bạn vừa nhập vẫn được giữ nguyên để đối chiếu (hệ thống không tự gửi lại). Hãy tải lại phiên bản mới nhất trước khi quyết định lưu tiếp.',
            tone: 'error',
            actionLabel: 'Tải lại phiên bản mới nhất để đối chiếu'
          });
          return;
        }

        if (putTimedOut || !error.status || error.status >= 500) {
          render({ syncInputs: false });
          showFormMessage({
            title: 'Chưa xác định được kết quả lưu chính sách.',
            detail: putTimedOut
              ? 'Yêu cầu lưu vượt quá thời gian chờ phản hồi. Hệ thống chưa thể khẳng định phiên bản mới đã được lưu hay chưa; bản nháp của bạn vẫn được giữ nguyên và không tự gửi lại. Vui lòng đọc lại bản hiện hành để kiểm tra trước.'
              : `${error.message || 'Kết nối tới máy chủ bị gián đoạn.'} Kết quả lưu hiện chưa rõ; bản nháp của bạn vẫn được giữ nguyên và không tự gửi lại. Vui lòng đọc lại bản hiện hành để kiểm tra trước.`,
            tone: 'warning',
            actionLabel: 'Đọc bản hiện hành để kiểm tra'
          });
          return;
        }

        // Lỗi dữ liệu 400 / 404 — giữ nguyên bản nháp để người dùng sửa
        render({ syncInputs: false });
        showFormMessage({
          title: 'Không thể lưu chính sách.',
          detail: error.message || 'Dữ liệu gửi lên chưa hợp lệ. Vui lòng kiểm tra lại các thông số.'
        });
      } finally {
        clearTimeout(timer);
        savingPolicy = false;
        confirmAcceptBtn.disabled = false;
        confirmCancelBtn.disabled = false;
        confirmAcceptLabel.textContent = 'Đồng ý lưu phiên bản mới';
        saveBtnLabel.textContent = 'Lưu phiên bản mới';
        if (viewStatus === 'ready' && !isHistoricalViewing() && !isFacilityInactive()) {
          saveBtn.disabled = false;
          addTierBtn.disabled = editingTiers.length >= 20;
        }
        facSelect.disabled = false;
        reloadBtn.disabled = viewStatus === 'loading';
        historyLookupBtn.disabled = loadingHistory;
        historyVersionInput.disabled = loadingHistory;
      }
    }

    async function lookupHistoricalVersion(ver) {
      if (!selectedFacilityId || savingPolicy) return;
      const targetFacId = selectedFacilityId;
      historyController?.abort();
      historyController = new AbortController();
      const signal = mergeSignals(mountSignal, historyController.signal);
      const reqId = ++historyRequestNumber;

      loadingHistory = true;
      historyErrorBox.classList.add('hidden');
      historyLookupBtn.disabled = true;

      try {
        const res = await SB.request(`/owner/facilities/${enc(targetFacId)}/policy${SB.query({ version: ver })}`, { signal });
        if (mountGeneration !== state.generation || reqId !== historyRequestNumber || targetFacId !== selectedFacilityId) return;

        const found = res.data;
        if (!found) {
          historyErrorBox.textContent = `Không tìm thấy phiên bản chính sách v${ver}.`;
          historyErrorBox.classList.remove('hidden');
          return;
        }

        if (found.current) {
          currentPolicy = found;
          isUnconfiguredFacility = false;
          viewingPolicy = null;
          viewStatus = 'ready';
          render({ syncInputs: true });
          showNotice(`Phiên bản v${found.version} là phiên bản đang áp dụng hiện hành.`);
        } else {
          viewingPolicy = found;
          viewStatus = 'ready';
          showNotice('');
          render({ syncInputs: true });
        }
      } catch (error) {
        if (error.name === 'AbortError' || mountGeneration !== state.generation || reqId !== historyRequestNumber || targetFacId !== selectedFacilityId) return;
        if (error.status === 401) return;

        if (error.status === 403) {
          resetPrivatePolicyState();
          viewStatus = 'forbidden';
          forbiddenMsg = error.message || 'Bạn không có quyền xem lịch sử chính sách của cơ sở này.';
          render();
          return;
        }

        // Lịch sử 404: chỉ báo không tồn tại, KHÔNG chuyển sang chế độ chưa cấu hình tạo mới.
        historyErrorBox.textContent = error.message || `Không tìm thấy phiên bản chính sách v${ver}.`;
        historyErrorBox.classList.remove('hidden');
      } finally {
        loadingHistory = false;
        if (mountGeneration === state.generation) {
          historyLookupBtn.disabled = savingPolicy;
        }
      }
    }

    async function initializeWorkspace() {
      if (!['OWNER', 'ADMIN'].includes(SB.me?.role)) {
        resetPrivatePolicyState();
        viewStatus = 'forbidden';
        forbiddenMsg = 'Chức năng Chính sách đặt sân chỉ dành cho Chủ cơ sở hoặc Quản trị viên.';
        render();
        return;
      }

      facilityController?.abort();
      facilityController = new AbortController();
      const signal = mergeSignals(mountSignal, facilityController.signal);
      const facReqId = ++facilityRequestNumber;

      const listPromise = loadAllManagedFacilities(signal).catch(error => {
        if (error.name === 'AbortError') throw error;
        if (error.status === 401 || error.status === 403) throw error;
        facilitiesError = error.message || 'Không tải được danh sách cơ sở.';
      });

      if (selectedFacilityId) {
        await Promise.all([
          listPromise,
          loadFacilityAndPolicy(selectedFacilityId)
        ]).catch(error => {
          if (error.name === 'AbortError' || mountGeneration !== state.generation || facReqId !== facilityRequestNumber) return;
          if (error.status === 401) return;
          if (error.status === 403) {
            resetPrivatePolicyState();
            viewStatus = 'forbidden';
            forbiddenMsg = error.message || 'Bạn không có quyền quản lý chính sách.';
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
            resetPrivatePolicyState();
            viewStatus = 'forbidden';
            forbiddenMsg = error.message || 'Bạn không có quyền quản lý chính sách.';
            render();
          }
        }
      }
    }

    // Event bindings
    [fDepositObj, fHoldObj, fGraceObj, fNoShowObj].forEach(({ inp, err }) => {
      inp.addEventListener('input', () => {
        inp.classList.remove('border-rose-500', 'ring-2', 'ring-rose-200');
        err.classList.add('hidden');
        err.textContent = '';
      });
    });

    addTierBtn.addEventListener('click', () => {
      if (savingPolicy || isHistoricalViewing() || isFacilityInactive()) return;
      if (editingTiers.length >= 20) return;
      editingTiers.push({ beforeHours: '', refundPercent: '' });
      tierErrors = [];
      renderTiers(false);
      refreshIcons();
      addTierBtn.disabled = editingTiers.length >= 20;
    });

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (savingPolicy || !selectedFacilityId || viewStatus !== 'ready') return;
      if (!confirmModal.classList.contains('hidden')) return;
      const payload = validateAndBuildPayload();
      if (!payload) return;
      openConfirmSaveModal(payload);
    });

    confirmCancelBtn.addEventListener('click', () => {
      if (!savingPolicy) closeConfirmSaveModal();
    });
    confirmAcceptBtn.addEventListener('click', executePolicyPut);
    confirmModal.addEventListener('click', event => {
      if (event.target === confirmModal && !savingPolicy) closeConfirmSaveModal();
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

    facSelect.addEventListener('change', () => {
      handleFacilityChangeRequest(facSelect.value);
    });

    reloadBtn.addEventListener('click', () => {
      if (savingPolicy) return;
      guardDiscardOrRun(
        'Tải lại sẽ thay thế các thay đổi bạn đang sửa bằng chính sách hiện hành từ máy chủ.',
        () => initializeWorkspace()
      );
    });

    retryBtn.addEventListener('click', () => {
      if (!savingPolicy) loadFacilityAndPolicy(selectedFacilityId);
    });

    facRetryBtn.addEventListener('click', () => {
      if (!savingPolicy) initializeWorkspace();
    });

    conflictReloadBtn.addEventListener('click', () => {
      if (savingPolicy || !selectedFacilityId) return;
      guardDiscardOrRun(
        'Tải lại sẽ thay thế dữ liệu bạn đang sửa bằng phiên bản hiện hành mới nhất từ máy chủ để đối chiếu.',
        () => loadFacilityAndPolicy(selectedFacilityId)
      );
    });

    historyForm.addEventListener('submit', event => {
      event.preventDefault();
      if (savingPolicy || loadingHistory || !selectedFacilityId) return;
      historyErrorBox.classList.add('hidden');
      const vCheck = parseStrictIntRange(historyVersionInput.value, 1, MAX_INT32, 'Số phiên bản cần xem');
      if (!vCheck.ok) {
        historyErrorBox.textContent = vCheck.msg;
        historyErrorBox.classList.remove('hidden');
        historyVersionInput.focus();
        return;
      }
      guardDiscardOrRun(
        'Xem phiên bản lịch sử sẽ rời khỏi bản nháp bạn đang chỉnh sửa. Bạn có muốn tiếp tục không?',
        () => lookupHistoricalVersion(vCheck.value)
      );
    });

    backToCurrentBtn.addEventListener('click', () => {
      if (savingPolicy || !selectedFacilityId) return;
      loadFacilityAndPolicy(selectedFacilityId);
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
      if (!confirmModal.classList.contains('hidden')) {
        if (event.key === 'Escape' && !savingPolicy) {
          event.preventDefault();
          closeConfirmSaveModal();
        } else {
          trapModalTab(confirmModal, event);
        }
      }
    }, mountSignal ? { signal: mountSignal } : undefined);

    window.addEventListener('sb-session-expired', () => {
      policyController?.abort();
      historyController?.abort();
      facilityController?.abort();
      facilities = [];
      resetPrivatePolicyState();
      content.replaceChildren();
    }, mountSignal ? { signal: mountSignal } : undefined);

    await initializeWorkspace();
  }

  window.SBPolicy = { mount };
})();
