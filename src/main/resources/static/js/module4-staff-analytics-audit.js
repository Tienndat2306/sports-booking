/**
 * module4-staff-analytics-audit.js
 * Phụ trách Module 4: Quầy nhân viên POS (Đặt tại quầy, Check-in, Xử lý khách No-Show),
 * Thống kê doanh thu & hiệu suất (Cassandra Counters revenue_daily, usage_by_hour)
 * và Nhật ký kiểm toán (audit_by_day_type, audit_by_user).
 */
let staffBookings = [];
let staffStatusFilter = 'ALL';
let overdueNoShowBooking = null;
const dismissedNoShowIds = new Set();

const POS_CHECKIN_EARLY_MS = 30 * 60 * 1000;
const POS_GRACE_MS = 15 * 60 * 1000;
const POS_PAYMENT_WINDOW_MS = 60 * 60 * 1000;

function getPosCurrentRole() {
  return (typeof currentAdminRole === 'string' && currentAdminRole)
    || ($('#adminRoleSelect')?.value || '');
}

function isPosManagerRole() {
  const role = getPosCurrentRole().toUpperCase();
  return role === 'OWNER' || role === 'ADMIN';
}

function formatPosVnTime(ms) {
  if (!Number.isFinite(ms)) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(ms));
}

function formatPosVnDateTime(ms) {
  if (!Number.isFinite(ms)) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
    day: '2-digit', month: '2-digit', hour12: false
  }).format(new Date(ms));
}

function formatPosMinutesLeft(diffMs) {
  const mins = Math.max(1, Math.ceil(diffMs / 60000));
  if (mins < 60) return `${mins} phút`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}g ${m}p` : `${h} giờ`;
}

function resolvePosTimeBounds(row) {
  const sorted = Array.isArray(row.slotStarts) ? [...row.slotStarts].sort() : [];
  let step = 60;
  if (sorted.some(s => String(s).endsWith(':30'))) step = 30;
  else if (sorted.length >= 2) {
    const diff = posSlotToMinutes(sorted[1]) - posSlotToMinutes(sorted[0]);
    if (diff === 30 || diff === 60) step = diff;
  }
  const startMs = row.startAt
    ? new Date(row.startAt).getTime()
    : (row.day && sorted.length ? new Date(`${row.day}T${sorted[0]}:00+07:00`).getTime() : NaN);
  const endMs = row.endAt
    ? new Date(row.endAt).getTime()
    : (row.day && sorted.length
      ? new Date(`${row.day}T${posAddMinutes(sorted[sorted.length - 1], step)}:00+07:00`).getTime()
      : NaN);
  return {
    startMs,
    endMs,
    checkInOpenMs: Number.isFinite(startMs) ? startMs - POS_CHECKIN_EARLY_MS : NaN,
    graceDeadlineMs: Number.isFinite(startMs) ? startMs + POS_GRACE_MS : NaN,
    paymentDeadlineMs: Number.isFinite(endMs) ? endMs + POS_PAYMENT_WINDOW_MS : NaN
  };
}

/**
 * Đánh giá trạng thái vận hành thực tế theo thời gian hiện tại cho từng dòng đơn POS.
 */
function evaluatePosTiming(row, nowMs = Date.now()) {
  const t = resolvePosTimeBounds(row);
  if (row.status === 'CONFIRMED') {
    if (Number.isFinite(t.endMs) && nowMs >= t.endMs) {
      return {
        ...t, phase: 'CHECKIN_EXPIRED',
        badgeLabel: 'Hết hạn check-in',
        badgeCls: 'bg-rose-100 text-rose-700 border border-rose-200',
        note: `Đã qua giờ chơi (${formatPosVnDateTime(t.endMs)}) · Cần đánh dấu Không đến`,
        noteCls: 'text-rose-600 font-semibold',
        canCheckIn: false, canCollect: false, canNoShow: true
      };
    }
    if (Number.isFinite(t.graceDeadlineMs) && nowMs > t.graceDeadlineMs) {
      return {
        ...t, phase: 'NOSHOW_OVERDUE',
        badgeLabel: 'Trễ giờ (>15p)',
        badgeCls: 'bg-amber-100 text-amber-800 border border-amber-300',
        note: `Quá 15p ân hạn từ ${formatPosVnTime(t.startMs)} · Chưa check-in`,
        noteCls: 'text-amber-700 font-semibold',
        canCheckIn: true, canCollect: true, canNoShow: true
      };
    }
    if (Number.isFinite(t.startMs) && nowMs >= t.startMs) {
      return {
        ...t, phase: 'ARRIVAL_DUE',
        badgeLabel: 'Đã đến giờ nhận sân',
        badgeCls: 'bg-emerald-100 text-emerald-800 border border-emerald-300',
        note: `Bắt đầu lúc ${formatPosVnTime(t.startMs)} · Sẵn sàng check-in`,
        noteCls: 'text-emerald-700 font-semibold',
        canCheckIn: true, canCollect: true, canNoShow: true
      };
    }
    if (Number.isFinite(t.checkInOpenMs) && nowMs >= t.checkInOpenMs) {
      return {
        ...t, phase: 'ARRIVAL_SOON',
        badgeLabel: 'Sắp đến giờ',
        badgeCls: 'bg-sky-50 text-sky-700 border border-sky-200',
        note: `Còn ${formatPosMinutesLeft(t.startMs - nowMs)} tới giờ chơi (${formatPosVnTime(t.startMs)})`,
        noteCls: 'text-sky-700 font-medium',
        canCheckIn: true, canCollect: true, canNoShow: false
      };
    }
    return {
      ...t, phase: 'UPCOMING',
      badgeLabel: 'Đã xác nhận',
      badgeCls: 'bg-blue-50 text-blue-700',
      note: Number.isFinite(t.checkInOpenMs) ? `Mở check-in từ ${formatPosVnDateTime(t.checkInOpenMs)}` : '',
      noteCls: 'text-slate-500',
      canCheckIn: false, canCollect: true, canNoShow: false
    };
  }

  if (row.status === 'CHECKED_IN') {
    if (Number.isFinite(t.endMs) && nowMs < t.endMs) {
      return {
        ...t, phase: 'PLAYING',
        badgeLabel: 'Đang chơi (Check-in)',
        badgeCls: 'bg-emerald-50 text-emerald-700',
        note: `Hết giờ lúc ${formatPosVnTime(t.endMs)} (còn ${formatPosMinutesLeft(t.endMs - nowMs)})`,
        noteCls: 'text-emerald-700',
        canCollect: row.dueVnd > 0, canOverdueSettle: false, canComplete: false
      };
    }
    if (Number.isFinite(t.paymentDeadlineMs) && nowMs <= t.paymentDeadlineMs) {
      if (row.dueVnd > 0) {
        return {
          ...t, phase: 'PAYMENT_DUE',
          badgeLabel: 'Hết giờ · Chờ thu tiền',
          badgeCls: 'bg-amber-100 text-amber-800 border border-amber-300',
          note: `Hạn thu đến ${formatPosVnTime(t.paymentDeadlineMs)} (còn ${formatPosMinutesLeft(t.paymentDeadlineMs - nowMs)})`,
          noteCls: 'text-amber-700 font-semibold',
          canCollect: true, canOverdueSettle: false, canComplete: false
        };
      }
      return {
        ...t, phase: 'READY_COMPLETE',
        badgeLabel: 'Hết giờ · Chờ hoàn tất',
        badgeCls: 'bg-sky-50 text-sky-700 border border-sky-200',
        note: `Đã kết thúc lúc ${formatPosVnTime(t.endMs)} · Đã thu đủ`,
        noteCls: 'text-sky-700',
        canCollect: false, canOverdueSettle: false, canComplete: true
      };
    }
    if (row.dueVnd > 0) {
      return {
        ...t, phase: 'PAYMENT_OVERDUE',
        badgeLabel: 'Quá hạn thu tiền (>1h)',
        badgeCls: 'bg-rose-100 text-rose-700 border border-rose-300',
        note: `Hết hạn thu lúc ${formatPosVnDateTime(t.paymentDeadlineMs)} · Quá 1 tiếng sau giờ ra sân`,
        noteCls: 'text-rose-600 font-semibold',
        canCollect: false, canOverdueSettle: isPosManagerRole(), canComplete: false
      };
    }
    return {
      ...t, phase: 'OVERDUE_CLOSE',
      badgeLabel: 'Đã hết giờ · Chờ chốt',
      badgeCls: 'bg-slate-100 text-slate-700 border border-slate-300',
      note: `Đã qua giờ chơi (${formatPosVnDateTime(t.endMs)}) · Đã thu đủ, cần hoàn tất`,
      noteCls: 'text-slate-600 font-medium',
      canCollect: false, canOverdueSettle: false, canComplete: true
    };
  }

  const fallback = POS_STATUS_META[row.status] || { label: row.status || '—', cls: 'bg-slate-100 text-slate-600' };
  return { ...t, phase: row.status, badgeLabel: fallback.label, badgeCls: fallback.cls, note: '', noteCls: 'text-slate-500' };
}

function getPosTodayIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function posSlotToMinutes(slotStr) {
  if (!slotStr || !slotStr.includes(':')) return -1;
  const [h, m] = slotStr.split(':').map(Number);
  return (isNaN(h) || isNaN(m)) ? -1 : h * 60 + m;
}

function posAddMinutes(slotStr, mins) {
  const base = posSlotToMinutes(slotStr);
  if (base < 0) return slotStr;
  const next = base + mins;
  return `${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}`;
}

function formatPosSlotRange(slots) {
  if (!Array.isArray(slots) || !slots.length) return '—';
  const sorted = [...slots].sort();
  let step = 60;
  if (sorted.some(s => String(s).endsWith(':30'))) step = 30;
  else if (sorted.length >= 2) {
    const diff = posSlotToMinutes(sorted[1]) - posSlotToMinutes(sorted[0]);
    if (diff === 30 || diff === 60) step = diff;
  }
  const contiguous = sorted.every((s, i) => i === 0 || (posSlotToMinutes(s) - posSlotToMinutes(sorted[i - 1]) === step));
  if (contiguous) {
    return `${sorted[0]} – ${posAddMinutes(sorted[sorted.length - 1], step)} (${sorted.length * step}p)`;
  }
  return sorted.join(', ');
}

function filterStaffStatus(status, chipEl) {
  staffStatusFilter = status || 'ALL';
  if (chipEl) {
    document.querySelectorAll('#staffStatusFilters .chip').forEach(c => c.classList.remove('on'));
    chipEl.classList.add('on');
  }
  renderStaffTable();
}

function addPosIsoDays(isoDay, deltaDays) {
  const m = String(isoDay || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays))
    : new Date();
  return base.toISOString().slice(0, 10);
}

function formatPosDayHeading(isoDay) {
  const m = String(isoDay || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDay || '—';
  const utc = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const dows = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const label = `${dows[utc.getUTCDay()]}, ${m[3]}/${m[2]}/${m[1]}`;
  return isoDay === getPosTodayIso() ? `${label} (Hôm nay)` : label;
}

function ensureStaffBookingDay() {
  const input = $('#staffBookingDay');
  if (!input) return getPosTodayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.value || '')) {
    input.value = getPosTodayIso();
  }
  return input.value;
}

function updateStaffDateButtonsState(dayIso) {
  const active = dayIso === getPosTodayIso();
  const btn = $('#staffTodayBtn');
  if (!btn) return;
  btn.classList.toggle('!border-emerald-600', active);
  btn.classList.toggle('!bg-emerald-50', active);
  btn.classList.toggle('!text-emerald-700', active);
}

function updateStaffDaySummary(shownCount) {
  const summaryEl = $('#staffPosDaySummary');
  if (!summaryEl) return;
  const dayIso = ensureStaffBookingDay();
  const totalCount = staffBookings.length;
  const countText = shownCount === totalCount
    ? `${totalCount} đơn`
    : `hiển thị ${shownCount}/${totalCount} đơn`;
  summaryEl.textContent = `${formatPosDayHeading(dayIso)} · ${countText}`;
}

function onStaffBookingDayChange() {
  ensureStaffBookingDay();
  loadStaffBookings();
}

function shiftStaffBookingDay(deltaDays) {
  const input = $('#staffBookingDay');
  const current = ensureStaffBookingDay();
  const next = addPosIsoDays(current, Number(deltaDays) || 0);
  if (input) input.value = next;
  loadStaffBookings();
}

function setStaffBookingDayOffset(deltaFromToday) {
  const input = $('#staffBookingDay');
  const target = addPosIsoDays(getPosTodayIso(), Number(deltaFromToday) || 0);
  if (input) input.value = target;
  loadStaffBookings();
}

function setStaffBookingDayToday() {
  setStaffBookingDayOffset(0);
}

function updateOverdueNoShowBanner() {
  const banner = $('#noshowBanner');
  if (!banner) return;
  const nowMs = Date.now();
  const overdueList = staffBookings.filter(r => {
    if (r.status !== 'CONFIRMED' || dismissedNoShowIds.has(r.id)) return false;
    const ev = evaluatePosTiming(r, nowMs);
    return ev.phase === 'NOSHOW_OVERDUE' || ev.phase === 'CHECKIN_EXPIRED';
  });

  if (!overdueList.length) {
    overdueNoShowBooking = null;
    banner.classList.add('hidden');
  } else {
    overdueNoShowBooking = overdueList[0];
    const titleEl = $('#noshowBannerTitle');
    const detailEl = $('#noshowBannerDetail');
    const b = overdueNoShowBooking;
    const ev = evaluatePosTiming(b, nowMs);
    if (titleEl) {
      titleEl.textContent = overdueList.length > 1
        ? `Có ${overdueList.length} đơn quá hạn chưa check-in cần xử lý:`
        : (ev.phase === 'CHECKIN_EXPIRED'
          ? 'Đơn đã hết giờ chơi nhưng chưa check-in (hết hạn nhận sân):'
          : 'Cảnh báo khách chưa check-in quá 15 phút ân hạn:');
    }
    if (detailEl) {
      detailEl.textContent = `Đơn ${b.code} · Khách: ${b.user}${b.phone ? ' (' + b.phone + ')' : ''} · Sân ${b.court} (${b.day} · ${b.slot}) — ${ev.note}`;
    }
    banner.classList.remove('hidden');
  }

  renderPosTimeAlerts(nowMs);
  if (window.lucide) lucide.createIcons();
}

function renderPosTimeAlerts(nowMs = Date.now()) {
  const box = $('#posTimeAlerts');
  if (!box) return;
  const alerts = [];

  const overduePay = [];
  const duePay = [];
  const arrivalNow = [];

  staffBookings.forEach(r => {
    const ev = evaluatePosTiming(r, nowMs);
    if (ev.phase === 'PAYMENT_OVERDUE') overduePay.push({ r, ev });
    else if (ev.phase === 'PAYMENT_DUE') duePay.push({ r, ev });
    else if (ev.phase === 'ARRIVAL_DUE' || ev.phase === 'ARRIVAL_SOON') arrivalNow.push({ r, ev });
  });

  if (overduePay.length) {
    const first = overduePay[0];
    const actionHtml = isPosManagerRole()
      ? `<button type="button" class="btn !bg-rose-600 !bg-none hover:!bg-rose-700 !py-1.5 text-xs" onclick="posCollectBalance('${first.r.id}', true)">Thu bù quá hạn (${first.r.due})</button>`
      : `<span class="tag bg-rose-100 text-rose-700">Chờ Chủ sân / Admin đối soát</span>`;
    alerts.push(`
      <div class="rounded-2xl border border-rose-300 bg-rose-50/90 p-3.5 text-sm text-rose-950 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-100 text-rose-700"><i data-lucide="alarm-clock-off" class="h-5 w-5"></i></span>
          <div>
            <b class="font-bold">Quá hạn thu tiền (>1 tiếng sau giờ ra sân) — ${overduePay.length} đơn:</b>
            <div class="text-xs text-rose-800 mt-0.5">Đơn ${escapeStaffText(first.r.code)} · ${escapeStaffText(first.r.user)} · Sân ${escapeStaffText(first.r.court)} (${escapeStaffText(first.r.day)} · ${escapeStaffText(first.r.slot)}) · Còn thiếu <b>${escapeStaffText(first.r.due)}</b> (${escapeStaffText(first.ev.note)})</div>
          </div>
        </div>
        <div>${actionHtml}</div>
      </div>`);
  }

  if (duePay.length) {
    const first = duePay[0];
    alerts.push(`
      <div class="rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 text-sm text-amber-950 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700"><i data-lucide="clock-alert" class="h-5 w-5"></i></span>
          <div>
            <b class="font-bold">Hết giờ chơi — cần thu phần còn lại trong hạn 1 tiếng (${duePay.length} đơn):</b>
            <div class="text-xs text-amber-900 mt-0.5">Đơn ${escapeStaffText(first.r.code)} · ${escapeStaffText(first.r.user)} · Sân ${escapeStaffText(first.r.court)} · Còn thiếu <b>${escapeStaffText(first.r.due)}</b> · ${escapeStaffText(first.ev.note)}</div>
          </div>
        </div>
        <button type="button" class="btn !py-1.5 text-xs" onclick="posCollectBalance('${first.r.id}', false)">Thu ngay (${escapeStaffText(first.r.due)})</button>
      </div>`);
  }

  if (arrivalNow.length) {
    const first = arrivalNow[0];
    alerts.push(`
      <div class="rounded-2xl border border-emerald-300 bg-emerald-50/85 p-3.5 text-sm text-emerald-950 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700"><i data-lucide="bell-ring" class="h-5 w-5"></i></span>
          <div>
            <b class="font-bold">${first.ev.phase === 'ARRIVAL_DUE' ? 'Đã đến giờ nhận sân' : 'Sắp đến giờ nhận sân'} (${arrivalNow.length} đơn):</b>
            <div class="text-xs text-emerald-900 mt-0.5">Đơn ${escapeStaffText(first.r.code)} · ${escapeStaffText(first.r.user)} · Sân ${escapeStaffText(first.r.court)} (${escapeStaffText(first.r.slot)}) · ${escapeStaffText(first.ev.note)}</div>
          </div>
        </div>
        <button type="button" class="btn !py-1.5 text-xs" onclick="posCheckIn('${first.r.id}')">Check-in vào sân</button>
      </div>`);
  }

  if (!alerts.length) {
    box.innerHTML = '';
    box.classList.add('hidden');
    return;
  }
  box.innerHTML = alerts.join('');
  box.classList.remove('hidden');
}

function dismissNoShowBanner() {
  if (overdueNoShowBooking) dismissedNoShowIds.add(overdueNoShowBooking.id);
  updateOverdueNoShowBanner();
}

function handleOverdueBannerNoShow() {
  if (!overdueNoShowBooking) return;
  handleNoShow(false, overdueNoShowBooking.id);
}

function getStaffPosHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('sb_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function escapeStaffText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

const POS_STATUS_META = {
  CONFIRMED: { label: 'Đã xác nhận', cls: 'bg-blue-50 text-blue-700' },
  CHECKED_IN: { label: 'Đang chơi (Check-in)', cls: 'bg-emerald-50 text-emerald-700' },
  COMPLETED: { label: 'Hoàn thành', cls: 'bg-slate-100 text-slate-700' },
  NO_SHOW: { label: 'Không đến', cls: 'bg-rose-50 text-rose-700' },
  CANCELED: { label: 'Đã hủy', cls: 'bg-rose-50 text-rose-700' },
  HELD: { label: 'Đang giữ chỗ', cls: 'bg-amber-50 text-amber-700' },
  EXPIRED: { label: 'Hết hạn', cls: 'bg-slate-100 text-slate-500' }
};

function renderStaffTable() {
  const rowsEl = $('#rows');
  if (!rowsEl) return;
  const q = ($('#staffSearch') ? $('#staffSearch').value : '').trim().toLowerCase();
  const list = staffBookings.filter(r => {
    if (staffStatusFilter !== 'ALL' && r.status !== staffStatusFilter) return false;
    if (!q) return true;
    return r.code.toLowerCase().includes(q)
      || r.user.toLowerCase().includes(q)
      || r.phone.toLowerCase().includes(q)
      || r.court.toLowerCase().includes(q);
  });
  updateStaffDaySummary(list.length);
  if (!list.length) {
    rowsEl.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-slate-500">${staffBookings.length ? 'Không tìm thấy đơn phù hợp với bộ lọc.' : `Không có đơn đặt sân trong ngày ${escapeStaffText(formatPosDayHeading(ensureStaffBookingDay()))}.`}</td></tr>`;
    return;
  }
  const nowMs = Date.now();
  rowsEl.innerHTML = list.map(r => {
    const ev = evaluatePosTiming(r, nowMs);
    const actions = [];
    if (r.status === 'CONFIRMED') {
      if (ev.canCheckIn) {
        actions.push(`<button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="posCheckIn('${r.id}')">Check-in vào sân</button>`);
      } else if (ev.phase === 'UPCOMING') {
        actions.push(`<button type="button" class="btn2 !py-1 !px-2.5 text-xs opacity-60 cursor-not-allowed" disabled title="${escapeStaffText(ev.note)}">Chưa đến giờ</button>`);
      }
      if (ev.canCollect && r.dueVnd > 0) {
        actions.push(`<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="posCollectBalance('${r.id}', false)">Thu trước</button>`);
      }
      if (ev.canNoShow) {
        actions.push(`<button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600 hover:!border-rose-400 hover:!bg-rose-50" onclick="handleNoShow(false, '${r.id}')">Không đến</button>`);
      }
    } else if (r.status === 'CHECKED_IN') {
      if (ev.canCollect && r.dueVnd > 0) {
        const payBtnCls = ev.phase === 'PAYMENT_DUE' ? 'btn !bg-amber-600 !bg-none hover:!bg-amber-700' : 'btn';
        actions.push(`<button type="button" class="${payBtnCls} !py-1 !px-2.5 text-xs" onclick="posCollectBalance('${r.id}', false)">Thu phần còn lại</button>`);
      } else if (ev.phase === 'PAYMENT_OVERDUE') {
        if (ev.canOverdueSettle) {
          actions.push(`<button type="button" class="btn !bg-rose-600 !bg-none hover:!bg-rose-700 !py-1 !px-2.5 text-xs" onclick="posCollectBalance('${r.id}', true)">Thu bù quá hạn</button>`);
        } else {
          actions.push(`<span class="inline-block text-[11px] font-semibold text-rose-600">Khóa thu · Báo Chủ sân/Admin</span>`);
        }
      } else if (ev.canComplete) {
        actions.push(`<button type="button" class="btn2 !py-1 !px-2.5 text-xs !border-emerald-300 !text-emerald-700 hover:!bg-emerald-50" onclick="posCompleteBooking('${r.id}')">Hoàn tất</button>`);
      } else if (ev.phase === 'PLAYING' && r.dueVnd === 0) {
        actions.push(`<span class="text-xs text-slate-400">Chờ hết giờ (${formatPosVnTime(ev.endMs)})</span>`);
      }
    }
    return `
    <tr>
      <td class="font-bold">${escapeStaffText(r.code)}</td>
      <td>
        <div>${escapeStaffText(r.user)}</div>
        ${r.phone ? `<div class="text-xs text-slate-500">${escapeStaffText(r.phone)}</div>` : ''}
        ${r.noShow > 0 ? `<span class="tag bg-amber-50 text-amber-700">Vắng: ${r.noShow} lần</span>` : ''}
      </td>
      <td>${escapeStaffText(r.court)}<div class="text-xs text-slate-500">${escapeStaffText(r.day)}</div></td>
      <td>${escapeStaffText(r.slot)}</td>
      <td><span class="tag bg-slate-100 text-slate-700">${escapeStaffText(r.source)}</span></td>
      <td>
        <div class="font-semibold ${r.dueVnd === 0 ? 'text-emerald-700' : (ev.phase === 'PAYMENT_OVERDUE' ? 'text-rose-600' : 'text-amber-700')}">${r.dueVnd === 0 ? 'Đã thu đủ' : 'Còn thiếu: ' + r.due}</div>
        ${r.totalVnd > 0 ? `<div class="text-[11px] text-slate-500">Đã thu ${r.paidVnd.toLocaleString('vi-VN')}đ / ${r.totalVnd.toLocaleString('vi-VN')}đ</div>` : ''}
      </td>
      <td>
        <span class="tag ${ev.badgeCls}">${escapeStaffText(ev.badgeLabel)}</span>
        ${ev.note ? `<div class="mt-1 text-[11px] ${ev.noteCls}">${escapeStaffText(ev.note)}</div>` : ''}
      </td>
      <td class="text-right whitespace-nowrap space-x-1">${actions.join('') || '<span class="text-xs text-slate-400">—</span>'}</td>
    </tr>`;
  }).join('');
}

async function loadStaffBookings() {
  const rowsEl = $('#rows');
  if (!rowsEl) return;
  const facilityId = $('#sidebarFacSelect')?.value || 'FAC01';
  const day = ensureStaffBookingDay();
  updateStaffDateButtonsState(day);
  rowsEl.innerHTML = '<tr><td colspan="8" class="py-8 text-center text-slate-500">Đang tải đơn đặt sân…</td></tr>';
  try {
    const allRows = [];
    let page = 0;
    let totalPages = 1;
    const pageSize = 100;
    while (page < totalPages && page < 10) {
      const params = new URLSearchParams({ facilityId, day, page: String(page), size: String(pageSize) });
      const res = await fetch(`/api/v1/staff/bookings?${params}`, { headers: getStaffPosHeaders() });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message || `HTTP ${res.status}`);
      const pageItems = Array.isArray(body.data) ? body.data : (body.data?.items || []);
      allRows.push(...pageItems);
      totalPages = Array.isArray(body.data) ? 1 : Math.max(1, Number(body.data?.totalPages || 1));
      page++;
    }
    staffBookings = allRows.map(b => {
      const totalVnd = Number(b.totalVnd ?? b.pricing?.totalVnd ?? 0);
      const paidVnd = Number(b.paidVnd ?? b.pricing?.paidVnd ?? 0);
      const remainingVnd = b.remainingVnd != null
        ? Number(b.remainingVnd)
        : Math.max(0, totalVnd - paidVnd);
      const slotStarts = Array.isArray(b.slotStarts) ? [...b.slotStarts].sort() : [];
      return {
        id: b.id, code: b.code || b.id, user: b.customerName || b.userId || 'Khách hàng',
        phone: b.customerPhone || '', noShow: b.noShowCount || 0, court: b.courtId || '',
        day: b.bookingDate || '', startAt: b.startAt || null, endAt: b.endAt || null, slotStarts,
        slot: formatPosSlotRange(slotStarts), source: b.source || 'ONLINE',
        totalVnd, paidVnd, dueVnd: remainingVnd, due: `${remainingVnd.toLocaleString('vi-VN')}đ`,
        status: b.status || ''
      };
    });
    updateOverdueNoShowBanner();
    renderStaffTable();
  } catch (error) {
    staffBookings = [];
    rowsEl.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-rose-600">Không tải được danh sách đơn: ${error.message}</td></tr>`;
  }
}

/**
 * UC14: Check-in nhận sân trước (collectRemaining = false) để khách vào sân chơi;
 * phần còn lại (70%) sẽ thu sau khi kết thúc trận (phù hợp chia tiền kèo 6/4, 7/3...).
 */
async function posCheckIn(bookingId) {
  const row = staffBookings.find(item => item.id === bookingId);
  if (!row) return;
  try {
    const res = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(row.id)}/check-in`, {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({ collectRemaining: false })
    });
    const body = await res.json();
    if (res.ok && body.success) {
      const note = row.dueVnd > 0
        ? `Phần còn thiếu (${row.due}) sẽ thu sau khi kết thúc trận.`
        : 'Đơn này đã thanh toán đủ.';
      sbToast(`Đã check-in đơn ${row.code} vào sân.\n${note}`, { type: 'success', title: 'Check-in vào sân thành công' });
      await loadStaffBookings();
      return;
    }
    sbToast(body.message || 'Không thể check-in đơn này.', { type: 'error', title: 'Check-in thất bại' });
  } catch (err) {
    sbToast('Không thể kết nối để xác nhận check-in. Vui lòng thử lại.', { type: 'error', title: 'Lỗi kết nối' });
  }
}

async function posCompleteBooking(bookingId) {
  const row = staffBookings.find(item => item.id === bookingId);
  if (row && row.dueVnd > 0) {
    sbToast(`Đơn ${row.code} vẫn còn thiếu ${row.due}. Vui lòng thu phần còn lại trước khi hoàn tất.`, {
      type: 'warning',
      title: 'Chưa thu đủ tiền'
    });
    return;
  }
  const ok = await sbConfirm({
    title: 'Hoàn tất đơn đặt sân',
    message: 'Xác nhận khung giờ của đơn này đã kết thúc và đánh dấu đơn hoàn thành?',
    details: row ? [['Mã đơn', row.code], ['Khách hàng', row.user], ['Sân', `${row.court} · ${row.slot}`]] : [],
    confirmText: 'Đánh dấu hoàn thành',
    cancelText: 'Quay lại'
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(bookingId)}/complete`, {
      method: 'POST', headers: getStaffPosHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể hoàn tất đơn.', { type: 'error' });
      return;
    }
    sbToast('Đã đánh dấu đơn đặt sân hoàn thành.', { type: 'success' });
    await loadStaffBookings();
  } catch (error) {
    sbToast('Không thể kết nối để hoàn tất đơn. Vui lòng thử lại.', { type: 'error' });
  }
}

/**
 * UC14: Gọi API thật POST /api/v1/payments (BALANCE) để thu phần còn lại (70%) sau khi chơi xong.
 * Hỗ trợ cả đối soát thu bù quá hạn (>1 tiếng sau giờ ra sân) cho Chủ sân / Quản trị viên.
 */
async function posCollectBalance(bookingId, isOverdueSettlement = false) {
  const row = staffBookings.find(item => item.id === bookingId);
  if (!row) return;
  const ev = evaluatePosTiming(row);
  const overdueMode = isOverdueSettlement || ev.phase === 'PAYMENT_OVERDUE';
  const result = await sbPrompt({
    title: overdueMode ? 'Đối soát thu bù quá hạn (Quản lý)' : 'Thu tiền sân còn lại',
    message: overdueMode
      ? 'Đơn này đã vượt hạn thu tiền 1 tiếng sau khi kết thúc giờ chơi. Xác nhận thu bù công nợ và ghi nhận vào nhật ký kiểm toán?'
      : 'Xác nhận thu phần tiền sân còn thiếu (sau khi đã trừ tiền cọc) tại quầy (hạn chót trong vòng 1 tiếng sau giờ ra sân).',
    details: [
      ['Mã đơn', row.code],
      ['Khách hàng', row.user],
      ['Sân & giờ', `${row.court} · ${row.day} (${row.slot})`],
      ['Hạn thu tiền', Number.isFinite(ev.paymentDeadlineMs) ? formatPosVnDateTime(ev.paymentDeadlineMs) : '—'],
      ['Tổng tiền sân', `${row.totalVnd.toLocaleString('vi-VN')}đ`],
      ['Đã thanh toán (cọc)', `${row.paidVnd.toLocaleString('vi-VN')}đ`],
      ['Còn phải thu', row.due]
    ],
    fields: [{
      name: 'method',
      label: 'Phương thức thanh toán',
      type: 'select',
      value: 'CASH',
      options: [
        { value: 'CASH', label: 'Tiền mặt tại quầy (CASH)' },
        { value: 'TRANSFER', label: 'Chuyển khoản VietQR (TRANSFER)' },
        { value: 'EWALLET', label: 'Ví MoMo / VNPay (EWALLET)' }
      ]
    }],
    confirmText: overdueMode ? `Xác nhận thu bù ${row.due}` : `Xác nhận đã thu ${row.due}`,
    cancelText: 'Để sau'
  });
  if (!result) return;
  try {
    const res = await fetch('/api/v1/payments', {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({
        bookingId: row.id,
        type: 'BALANCE',
        method: result.method || 'CASH',
        idempotencyKey: 'POS-BAL-' + row.id + '-' + Date.now()
      })
    });
    const body = await res.json();
    if (res.ok && body.success) {
      sbToast(
        overdueMode
          ? `Đã đối soát thu bù ${row.due} cho đơn ${row.code}. Bạn có thể bấm Hoàn tất để đóng đơn.`
          : `Đã thu đủ ${row.due} cho đơn ${row.code}. Bạn có thể bấm Hoàn tất sau khi kết thúc giờ chơi.`,
        { type: 'success', title: overdueMode ? 'Thu bù quá hạn thành công' : 'Thu tiền thành công' }
      );
      await loadStaffBookings();
      return;
    }
    sbToast(body.message || 'Không thể ghi nhận thanh toán.', { type: 'error', title: 'Thu tiền thất bại' });
  } catch (err) {
    sbToast('Không thể kết nối để ghi nhận thanh toán. Vui lòng thử lại.', { type: 'error', title: 'Lỗi kết nối' });
  }
}

// Tự động cập nhật đồng hồ đếm ngược / cảnh báo đến giờ & hết hạn thu tiền mỗi 30 giây trên Quầy POS
window.setInterval(() => {
  if (staffBookings.length && document.visibilityState === 'visible' && $('#rows')) {
    updateOverdueNoShowBanner();
    renderStaffTable();
  }
}, 30_000);

/**
 * Xử lý No-Show tại quầy POS: gọi POST /api/v1/staff/bookings/{id}/no-show (MongoDB Transaction).
 */
async function handleNoShow(excused, bookingId) {
  if (!bookingId) return;
  const target = staffBookings.find(x => x.id === bookingId);
  const ok = await sbConfirm({
    title: 'Xác nhận khách không đến sân (No-Show)',
    message: 'Đánh dấu đơn này là khách vắng mặt sẽ tăng bộ đếm vi phạm của khách và mở lại khung giờ trên lịch sân.',
    details: target ? [
      ['Mã đơn', target.code],
      ['Khách hàng', target.user],
      ['Sân & giờ', `${target.court} · ${target.day} (${target.slot})`]
    ] : [],
    confirmText: 'Xác nhận không đến',
    cancelText: 'Quay lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(bookingId)}/no-show`, {
      method: 'POST',
      headers: getStaffPosHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể cập nhật trạng thái vắng mặt.', { type: 'error' });
      return;
    }
    sbToast(body.message || 'Đã cập nhật trạng thái vắng mặt và giải phóng khung giờ.', { type: 'warning', title: 'Đã ghi nhận vắng mặt' });
    await loadStaffBookings();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

function toggleWalkinCustomAmount() {
  const mode = $('#wkPayMode')?.value || 'POSTPAY';
  const wrap = $('#wkAmountWrap');
  if (wrap) wrap.classList.toggle('hidden', mode !== 'CUSTOM');
}

const walkinPickerState = {
  courtId: '',
  day: '',
  quickStart: '',
  slotMinutes: 30,
  slots: [],
  selectedSlots: new Set(),
  requestId: 0
};

function setWalkinSlotStatus(msg = '') {
  const el = $('#wkSlotStatus');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function renderWalkinQuickDays() {
  if (!window.SBSlotPicker) return;
  const today = SBSlotPicker.getTodayIsoVn();
  const maxDay = SBSlotPicker.addIsoDays(today, 30);
  SBSlotPicker.renderQuickDays($('#wkQuickDays'), {
    selectedDay: walkinPickerState.day,
    startDay: walkinPickerState.quickStart || today,
    minDay: today,
    maxDay,
    prevBtn: $('#wkPrevDays'),
    nextBtn: $('#wkNextDays'),
    onSelect: iso => {
      walkinPickerState.day = iso;
      if ($('#wkDate')) $('#wkDate').value = iso;
      walkinPickerState.selectedSlots.clear();
      setWalkinSlotStatus('');
      renderWalkinQuickDays();
      loadWalkinSlots();
    }
  });
}

function shiftWalkinDays(deltaDays) {
  if (!window.SBSlotPicker) return;
  const today = SBSlotPicker.getTodayIsoVn();
  const maxStart = SBSlotPicker.addIsoDays(today, 24);
  let next = SBSlotPicker.addIsoDays(walkinPickerState.quickStart || today, deltaDays);
  if (next < today) next = today;
  if (next > maxStart) next = maxStart;
  walkinPickerState.quickStart = next;
  renderWalkinQuickDays();
}

function renderWalkinSlotSummary() {
  const chosen = [...walkinPickerState.selectedSlots].sort();
  const rangeEl = $('#wkSelectedRangeText');
  const totalEl = $('#wkEstimatedTotal');
  const submitBtn = $('#wkSubmitBtn');
  const step = walkinPickerState.slotMinutes || 30;
  const minRequired = step === 30 ? 2 : 1;

  if (!chosen.length) {
    if (rangeEl) rangeEl.textContent = 'Chưa chọn khung giờ';
    if (totalEl) totalEl.textContent = '—';
    if (submitBtn) submitBtn.disabled = true;
    return;
  }

  const label = window.SBSlotPicker
    ? SBSlotPicker.formatRangeSummary(chosen, step)
    : formatPosSlotRange(chosen);
  const total = chosen.reduce((sum, s) => {
    const it = walkinPickerState.slots.find(x => x.slotStart === s);
    return sum + (Number(it?.priceVnd) || 0);
  }, 0);
  const deposit = Math.round(total * 0.3);

  if (rangeEl) rangeEl.textContent = `${walkinPickerState.day} · ${label}`;
  if (totalEl) totalEl.textContent = total > 0 ? `${total.toLocaleString('vi-VN')}đ (Cọc 30%: ${deposit.toLocaleString('vi-VN')}đ)` : 'Theo bảng giá sân';

  const valid = chosen.length >= minRequired;
  if (submitBtn) submitBtn.disabled = !valid;
  if (!valid) {
    setWalkinSlotStatus('Vui lòng chọn ít nhất 2 khung 30 phút liên tiếp (tối thiểu 60 phút).');
  } else {
    setWalkinSlotStatus('');
  }
}

function renderWalkinSlotGrid() {
  const gridEl = $('#wkSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const step = walkinPickerState.slotMinutes || 30;
  const allStarts = walkinPickerState.slots.map(s => s.slotStart);
  const byStart = new Map(walkinPickerState.slots.map(s => [s.slotStart, s]));

  SBSlotPicker.renderGrid(gridEl, {
    slots: walkinPickerState.slots,
    slotMinutes: step,
    selectedSlots: walkinPickerState.selectedSlots,
    dayIso: walkinPickerState.day,
    allowBookedWithWarning: false,
    showPrice: true,
    onSlotClick: item => {
      const res = SBSlotPicker.computeContiguousSelection({
        allSlotStarts: allStarts,
        step,
        currentSelected: [...walkinPickerState.selectedSlots],
        clickedSlot: item.slotStart,
        defaultSlots: step === 30 ? 2 : 1,
        minSlots: step === 30 ? 2 : 1,
        isSelectable: s => {
          const it = byStart.get(s);
          return Boolean(it && String(it.status || 'FREE').toUpperCase() === 'FREE' && SBSlotPicker.isFutureSlotVn(walkinPickerState.day, s));
        }
      });
      if (!res.ok) {
        setWalkinSlotStatus(res.message);
        return;
      }
      walkinPickerState.selectedSlots = new Set(res.slots);
      setWalkinSlotStatus('');
      renderWalkinSlotGrid();
      renderWalkinSlotSummary();
    }
  });
  renderWalkinSlotSummary();
}

async function loadWalkinSlots() {
  const gridEl = $('#wkSlotGrid');
  if (!gridEl || !window.SBSlotPicker || !walkinPickerState.courtId || !walkinPickerState.day) return;
  const reqId = ++walkinPickerState.requestId;
  walkinPickerState.slots = [];
  gridEl.innerHTML = '<div class="col-span-full py-6 text-center text-xs text-slate-500">Đang tải khung giờ trống của sân…</div>';
  renderWalkinSlotSummary();
  try {
    const data = await SBSlotPicker.fetchSingleDaySchedule(walkinPickerState.courtId, walkinPickerState.day);
    if (reqId !== walkinPickerState.requestId) return;
    walkinPickerState.slots = Array.isArray(data.slots) ? data.slots : [];
    walkinPickerState.slotMinutes = (data.slotMinutes === 30 || data.slotMinutes === 60) ? data.slotMinutes : 30;
    walkinPickerState.selectedSlots.clear();
    renderWalkinSlotGrid();
  } catch (err) {
    if (reqId !== walkinPickerState.requestId) return;
    gridEl.innerHTML = `<div class="col-span-full py-6 text-center text-xs text-rose-600">${escapeStaffText(err.message || 'Không tải được lịch sân.')}</div>`;
  }
}

function onWalkinFilterChange() {
  walkinPickerState.courtId = $('#wkCourt')?.value || '';
  walkinPickerState.selectedSlots.clear();
  setWalkinSlotStatus('');
  loadWalkinSlots();
}

function onWalkinDateChange() {
  const val = $('#wkDate')?.value;
  if (!val) return;
  walkinPickerState.day = val;
  walkinPickerState.quickStart = val;
  walkinPickerState.selectedSlots.clear();
  setWalkinSlotStatus('');
  renderWalkinQuickDays();
  loadWalkinSlots();
}

async function openWalkinModal() {
  const today = window.SBSlotPicker ? SBSlotPicker.getTodayIsoVn() : getPosTodayIso();
  const maxDay = window.SBSlotPicker ? SBSlotPicker.addIsoDays(today, 30) : '';
  const initialDay = ($('#staffBookingDay')?.value && $('#staffBookingDay').value >= today)
    ? $('#staffBookingDay').value
    : today;

  const dateInput = $('#wkDate');
  if (dateInput) {
    dateInput.min = today;
    if (maxDay) dateInput.max = maxDay;
    dateInput.value = initialDay;
  }
  if ($('#wkName')) $('#wkName').value = '';
  if ($('#wkPhone')) $('#wkPhone').value = '';
  if ($('#wkPayMode')) $('#wkPayMode').value = 'POSTPAY';
  if ($('#wkAmount')) $('#wkAmount').value = '';
  toggleWalkinCustomAmount();

  const facId = $('#sidebarFacSelect')?.value || 'FAC01';
  const courtSel = $('#wkCourt');
  if (courtSel) {
    let courts = allCourts.filter(c => c.fac === facId);
    if (typeof loadFacilityCourtsFromApi === 'function') {
      courts = await loadFacilityCourtsFromApi(facId);
    }
    if (courts.length) {
      courtSel.innerHTML = courts.map(c => `<option value="${escapeStaffText(c.id)}">${escapeStaffText(c.id)} · ${escapeStaffText(c.name)}</option>`).join('');
    } else {
      courtSel.innerHTML = '<option value="">Chưa có sân đang hoạt động tại cơ sở này</option>';
    }
  }

  walkinPickerState.courtId = courtSel?.value || '';
  walkinPickerState.day = initialDay;
  walkinPickerState.quickStart = initialDay;
  walkinPickerState.selectedSlots.clear();
  setWalkinSlotStatus('');

  openModal('walkinModal');
  renderWalkinQuickDays();
  loadWalkinSlots();
}

/**
 * UC15: Gọi API thật POST /api/v1/staff/bookings tạo đơn đặt hộ khách vãng lai với khung giờ đã chọn trực quan.
 */
async function submitWalkinBooking() {
  const name = ($('#wkName')?.value || '').trim() || 'Khách vãng lai tại quầy';
  const phone = ($('#wkPhone')?.value || '').trim();
  const courtId = $('#wkCourt')?.value;
  if (!courtId) {
    sbToast('Cơ sở hiện chưa có sân hoạt động để đặt tại quầy.', { type: 'warning' });
    return;
  }
  const bookingDate = walkinPickerState.day || $('#wkDate')?.value || getPosTodayIso();
  const slotStarts = [...walkinPickerState.selectedSlots].sort();
  const minRequired = walkinPickerState.slotMinutes === 30 ? 2 : 1;
  if (slotStarts.length < minRequired) {
    setWalkinSlotStatus('Vui lòng chọn ít nhất 2 khung 30 phút liên tiếp (tối thiểu 60 phút) trên lưới lịch sân.');
    return;
  }
  const method = $('#wkMethod')?.value || 'CASH';
  const payMode = $('#wkPayMode')?.value || 'POSTPAY';

  let paidVnd = 0;
  if (payMode === 'DEPOSIT') {
    paidVnd = null; // Để backend tự áp mức cọc 30% theo chính sách
  } else if (payMode === 'CUSTOM') {
    const rawAmt = Number($('#wkAmount')?.value || 0);
    if (!Number.isFinite(rawAmt) || rawAmt < 0) {
      sbToast('Số tiền đã thu không hợp lệ.', { type: 'warning' });
      return;
    }
    paidVnd = Math.round(rawAmt);
  }

  const payload = {
    courtId,
    bookingDate,
    slotStarts,
    customerName: name,
    customerPhone: phone || null,
    paymentMethod: method
  };
  if (paidVnd !== null) payload.paidVnd = paidVnd;

  try {
    const res = await fetch('/api/v1/staff/bookings', {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify(payload)
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      sbToast(body.message || 'Không thể tạo đơn tại quầy. Vui lòng kiểm tra lại.', { type: 'error', title: 'Tạo đơn thất bại' });
      loadWalkinSlots();
      return;
    }
    const bk = body.data;
    closeModal('walkinModal');
    sbToast(`Mã đơn: ${bk.code || bk.id}\nSân ${courtId} · ${bookingDate} (${formatPosSlotRange(slotStarts)})`, {
      type: 'success',
      title: 'Đã tạo đơn tại quầy'
    });
    await loadStaffBookings();
  } catch (err) {
    sbToast('Không kết nối được máy chủ khi tạo đơn tại quầy. Vui lòng thử lại.', { type: 'error', title: 'Lỗi kết nối' });
  }
}

const auditData = [
  { time: '2026-11-17 09:03:00', type: 'BOOKING_CREATE', user: '01JU0001 (Nguyễn Văn An)', role: 'CUSTOMER', entity: 'BOOKING · 01JB0001', detail: 'Đặt sân FAC01-FB-01 ngày 2026-11-20 (18:00–20:00)', ip: '127.0.0.1' },
  { time: '2026-11-17 09:03:02', type: 'PAYMENT', user: '01JU0001 (Nguyễn Văn An)', role: 'CUSTOMER', entity: 'PAYMENT · 01JP0001', detail: 'Thanh toán cọc DEPOSIT 210.000đ qua EWALLET', ip: '127.0.0.1' },
  { time: '2026-11-17 08:30:11', type: 'DATA_CHANGE', user: '01JU0020 (Đặng Quốc Chủ)', role: 'OWNER', entity: 'POLICY · POL-FAC01-v1', detail: 'Cập nhật chính sách hoàn hủy cơ sở FAC01', ip: '192.168.1.15' },
  { time: '2026-11-17 08:00:00', type: 'DATA_CHANGE', user: '01JU0010 (Võ Thanh Nhân)', role: 'STAFF', entity: 'MAINTENANCE · 01JM0001', detail: 'Khóa bảo trì sân FAC01-BM-02 ngày 2026-11-22 (08:00–10:00)', ip: '192.168.1.10' },
  { time: '2026-11-17 07:45:20', type: 'LOGIN', user: '01JU0099 (Quản Trị Hệ Thống)', role: 'ADMIN', entity: 'USER · 01JU0099', detail: 'Đăng nhập hệ thống quản trị thành công', ip: '127.0.0.1' }
];

function renderAnalyticsCharts() {
  if ($('#kpi')) $('#kpi').innerHTML = '<div class="card text-sm text-slate-500">Đang tải thống kê từ Cassandra…</div>';
  if ($('#rev')) $('#rev').innerHTML = '';
  if ($('#hrs')) $('#hrs').innerHTML = '';
}

let activeMaintenanceId = null;

const maintPickerState = {
  initialized: false,
  courtId: '',
  day: '',
  quickStart: '',
  slotMinutes: 30,
  slots: [],
  selectedSlots: new Set(),
  requestId: 0
};

function setMaintSlotStatus(msg = '') {
  const el = $('#maintSlotStatus');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function renderMaintenanceQuickDays() {
  if (!window.SBSlotPicker) return;
  const today = SBSlotPicker.getTodayIsoVn();
  SBSlotPicker.renderQuickDays($('#maintQuickDays'), {
    selectedDay: maintPickerState.day,
    startDay: maintPickerState.quickStart || today,
    minDay: today,
    prevBtn: $('#maintPrevDays'),
    nextBtn: $('#maintNextDays'),
    onSelect: iso => {
      maintPickerState.day = iso;
      if ($('#maintenanceDay')) $('#maintenanceDay').value = iso;
      maintPickerState.selectedSlots.clear();
      setMaintSlotStatus('');
      renderMaintenanceQuickDays();
      loadMaintenanceSlots();
    }
  });
}

function shiftMaintenanceDays(deltaDays) {
  if (!window.SBSlotPicker) return;
  const today = SBSlotPicker.getTodayIsoVn();
  let next = SBSlotPicker.addIsoDays(maintPickerState.quickStart || today, deltaDays);
  if (next < today) next = today;
  maintPickerState.quickStart = next;
  renderMaintenanceQuickDays();
}

function renderMaintenanceSelectionSummary() {
  const chosen = [...maintPickerState.selectedSlots].sort();
  const box = $('#maintSelectionSummary');
  const saveBtn = $('#maintSaveBtn');
  const fromEl = $('#maintenanceFrom');
  const toEl = $('#maintenanceTo');
  const step = maintPickerState.slotMinutes || 30;

  if (!chosen.length) {
    if (fromEl) fromEl.value = '';
    if (toEl) toEl.value = '';
    if (saveBtn) saveBtn.disabled = true;
    if (box) {
      box.className = 'rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2';
      box.innerHTML = '<span>Chưa chọn khung giờ bảo trì. Hãy bấm vào các ô khung giờ bên trên để chọn.</span>';
    }
    return;
  }

  const fromSlot = chosen[0];
  const toSlot = window.SBSlotPicker ? SBSlotPicker.addMinutes(chosen[chosen.length - 1], step) : posAddMinutes(chosen[chosen.length - 1], step);
  if (fromEl) fromEl.value = fromSlot;
  if (toEl) toEl.value = toSlot;
  if (saveBtn) saveBtn.disabled = false;

  const affectedBookingIds = new Set();
  let bookedSlotCount = 0;
  chosen.forEach(s => {
    const it = maintPickerState.slots.find(x => x.slotStart === s);
    const st = String(it?.status || 'FREE').toUpperCase();
    if (st === 'BOOKED' || st === 'PLAYING') {
      bookedSlotCount++;
      if (it?.bookingId) affectedBookingIds.add(it.bookingId);
    }
  });

  const summaryText = window.SBSlotPicker
    ? SBSlotPicker.formatRangeSummary(chosen, step)
    : `${fromSlot} – ${toSlot}`;

  if (box) {
    if (bookedSlotCount > 0) {
      const bookingLabel = affectedBookingIds.size > 0
        ? `${affectedBookingIds.size} đơn đặt sân`
        : `${bookedSlotCount} khung đã có khách đặt`;
      box.className = 'rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2';
      box.innerHTML = `
        <span>Khung bảo trì: <b>${escapeStaffText(maintPickerState.day)} · ${escapeStaffText(summaryText)}</b></span>
        <span class="font-bold text-amber-800">⚠ Cảnh báo: trùng ${escapeStaffText(bookingLabel)} — hệ thống sẽ gửi thông báo &amp; liệt kê để bạn xử lý sau khi lưu.</span>`;
    } else {
      box.className = 'rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2';
      box.innerHTML = `
        <span>Khung bảo trì: <b>${escapeStaffText(maintPickerState.day)} · ${escapeStaffText(summaryText)}</b></span>
        <span class="font-semibold text-emerald-700">✓ Toàn bộ khung đang trống, không ảnh hưởng đơn đặt nào.</span>`;
    }
  }
}

function renderMaintenanceSlotGrid() {
  const gridEl = $('#maintSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const step = maintPickerState.slotMinutes || 30;
  const allStarts = maintPickerState.slots.map(s => s.slotStart);
  const byStart = new Map(maintPickerState.slots.map(s => [s.slotStart, s]));

  SBSlotPicker.renderGrid(gridEl, {
    slots: maintPickerState.slots,
    slotMinutes: step,
    selectedSlots: maintPickerState.selectedSlots,
    dayIso: maintPickerState.day,
    allowBookedWithWarning: true,
    showPrice: false,
    onSlotClick: item => {
      const res = SBSlotPicker.computeContiguousSelection({
        allSlotStarts: allStarts,
        step,
        currentSelected: [...maintPickerState.selectedSlots],
        clickedSlot: item.slotStart,
        defaultSlots: step === 30 ? 2 : 1,
        minSlots: 1,
        isSelectable: s => {
          const it = byStart.get(s);
          if (!it || !SBSlotPicker.isFutureSlotVn(maintPickerState.day, s)) return false;
          const st = String(it.status || 'FREE').toUpperCase();
          return st === 'FREE' || st === 'BOOKED' || st === 'PLAYING';
        }
      });
      if (!res.ok) {
        setMaintSlotStatus(res.message);
        return;
      }
      maintPickerState.selectedSlots = new Set(res.slots);
      setMaintSlotStatus('');
      renderMaintenanceSlotGrid();
      renderMaintenanceSelectionSummary();
    }
  });
  renderMaintenanceSelectionSummary();
}

async function loadMaintenanceSlots() {
  const gridEl = $('#maintSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const courtId = $('#maintenanceCourt')?.value || maintPickerState.courtId;
  const day = $('#maintenanceDay')?.value || maintPickerState.day;
  if (!courtId || !day) return;
  maintPickerState.courtId = courtId;
  maintPickerState.day = day;
  const reqId = ++maintPickerState.requestId;
  maintPickerState.slots = [];
  gridEl.innerHTML = '<div class="col-span-full py-6 text-center text-xs text-slate-500">Đang tải lịch sân…</div>';
  renderMaintenanceSelectionSummary();
  try {
    const data = await SBSlotPicker.fetchSingleDaySchedule(courtId, day);
    if (reqId !== maintPickerState.requestId) return;
    maintPickerState.slots = Array.isArray(data.slots) ? data.slots : [];
    maintPickerState.slotMinutes = (data.slotMinutes === 30 || data.slotMinutes === 60) ? data.slotMinutes : 30;
    maintPickerState.selectedSlots.clear();
    renderMaintenanceSlotGrid();
  } catch (err) {
    if (reqId !== maintPickerState.requestId) return;
    gridEl.innerHTML = `<div class="col-span-full py-6 text-center text-xs text-rose-600">${escapeStaffText(err.message || 'Không tải được lịch sân.')}</div>`;
  }
}

function clearMaintenanceSelection() {
  maintPickerState.selectedSlots.clear();
  setMaintSlotStatus('');
  renderMaintenanceSlotGrid();
}

function onMaintenanceFilterChange() {
  maintPickerState.courtId = $('#maintenanceCourt')?.value || '';
  maintPickerState.selectedSlots.clear();
  setMaintSlotStatus('');
  loadMaintenanceSlots();
  loadMaintenanceList();
}

function onMaintenanceDateChange() {
  const val = $('#maintenanceDay')?.value;
  if (!val) return;
  maintPickerState.day = val;
  maintPickerState.quickStart = val;
  maintPickerState.selectedSlots.clear();
  setMaintSlotStatus('');
  renderMaintenanceQuickDays();
  loadMaintenanceSlots();
}

async function initMaintenancePicker() {
  const courtSel = $('#maintenanceCourt');
  const dayInput = $('#maintenanceDay');
  if (!courtSel || !dayInput || !window.SBSlotPicker) return;

  const today = SBSlotPicker.getTodayIsoVn();
  dayInput.min = today;
  if (!dayInput.value || dayInput.value < today) {
    dayInput.value = SBSlotPicker.addIsoDays(today, 1);
  }
  maintPickerState.day = dayInput.value;
  maintPickerState.quickStart = dayInput.value;

  try {
    const groups = await SBSlotPicker.loadAllFacilityCourts();
    if (groups.length) {
      const prev = courtSel.value;
      courtSel.innerHTML = groups.map(g => {
        const opts = (g.courts || []).map(c =>
          `<option value="${escapeStaffText(c.id)}">${escapeStaffText(c.id)} · ${escapeStaffText(c.name)}</option>`
        ).join('');
        return `<optgroup label="${escapeStaffText(g.facility.id)} – ${escapeStaffText(g.facility.name)}">${opts}</optgroup>`;
      }).join('');
      if (prev && [...courtSel.options].some(o => o.value === prev)) {
        courtSel.value = prev;
      }
    }
  } catch { /* fallback to existing options */ }

  maintPickerState.courtId = courtSel.value;
  maintPickerState.initialized = true;
  renderMaintenanceQuickDays();
  loadMaintenanceSlots();
  loadMaintenanceList();
}

async function saveMaintenance() {
  const courtId = $('#maintenanceCourt')?.value;
  const day = $('#maintenanceDay')?.value;
  const fromSlot = $('#maintenanceFrom')?.value;
  const toSlot = $('#maintenanceTo')?.value;
  if (!courtId || !day || !fromSlot || !toSlot) {
    setMaintSlotStatus('Vui lòng chọn khung giờ bảo trì trên lịch sân trước khi lưu.');
    return;
  }
  const request = {
    courtId,
    facilityId: courtId.split('-')[0],
    reason: $('#maintenanceReason')?.value || 'REPAIR',
    windows: [{ day, fromSlot, toSlot }]
  };
  try {
    const res = await fetch('/api/v1/owner/maintenance', { method: 'POST', headers: getStaffPosHeaders(), body: JSON.stringify(request) });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể tạo lịch bảo trì.', { type: 'error', title: 'Tạo lịch bảo trì thất bại' });
      return;
    }
    activeMaintenanceId = body.data.id;
    sbToast(`Đã lưu lịch bảo trì sân ${courtId} (${day} · ${fromSlot}–${toSlot}).`, { type: 'success' });
    maintPickerState.selectedSlots.clear();
    renderAffectedBookings(body.data.affectedBookings || []);
    loadMaintenanceSlots();
    loadMaintenanceList();
  } catch (e) {
    sbToast('Không kết nối được máy chủ khi lưu lịch bảo trì.', { type: 'error' });
  }
}

function renderAffectedBookings(items) {
  const el = $('#maintenanceAffected');
  if (!el) return;
  el.innerHTML = `<div class="font-bold text-amber-900">Đơn đặt bị ảnh hưởng bởi lịch bảo trì:</div>` + (items.length ? items.map(x => `<div class="mt-2 flex flex-wrap items-center justify-between gap-2"><span>Đơn <b>${escapeStaffText(x.bookingId)}</b> ${x.resolution ? `· Đã xử lý: ${escapeStaffText(x.resolution)}` : ''}</span><div class="flex gap-2">${!x.resolution ? `<button type="button" class="btn2 !py-1.5 text-xs" onclick="resolveMaintenance('${escapeStaffText(x.bookingId)}','RESCHEDULE_COURT')">Đổi sân</button><button type="button" class="btn2 !py-1.5 text-xs" onclick="resolveMaintenance('${escapeStaffText(x.bookingId)}','RESCHEDULE_TIME')">Đổi giờ</button><button type="button" class="btn2 !py-1.5 text-xs !text-rose-600" onclick="resolveMaintenance('${escapeStaffText(x.bookingId)}','CANCEL_FULL_REFUND')">Hủy & hoàn 100%</button>` : ''}</div></div>`).join('') : '<div class="mt-2">Không có đơn đặt bị ảnh hưởng.</div>');
}

async function loadMaintenanceList() {
  const el = $('#maintenanceList'); if (!el) return;
  const courtId = $('#maintenanceCourt')?.value || 'FAC01-BM-02';
  const facilityId = courtId.split('-')[0];
  try {
    const res = await fetch(`/api/v1/owner/maintenance?facilityId=${encodeURIComponent(facilityId)}`, { headers: getStaffPosHeaders() });
    const body = await res.json(); if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được lịch');
    const rows = body.data || [];
    el.innerHTML = rows.length ? rows.map(item => `<div class="card flex flex-wrap items-center justify-between gap-2 !p-3"><span><b>${escapeStaffText(item.courtId)}</b> · ${escapeStaffText(item.windows?.map(w => `${w.day} ${w.fromSlot}-${w.toSlot}`).join(', '))} · ${escapeStaffText(item.reason || '')}</span><span class="flex gap-2"><button type="button" class="btn2 !py-1 text-xs" onclick="viewMaintenanceAffected('${escapeStaffText(item.id)}')">Đơn ảnh hưởng</button><button type="button" class="btn2 !py-1 text-xs" onclick="completeMaintenance('${escapeStaffText(item.id)}')">Hoàn tất</button><button type="button" class="btn2 !py-1 text-xs !text-rose-600" onclick="cancelMaintenance('${escapeStaffText(item.id)}')">Hủy lịch</button></span></div>`).join('') : '<div class="text-slate-500">Chưa có lịch bảo trì đang hoạt động tại cơ sở này.</div>';
  } catch (error) { el.innerHTML = `<div class="text-rose-600">${escapeStaffText(error.message)}</div>`; }
}

async function viewMaintenanceAffected(id) {
  activeMaintenanceId = id;
  try {
    const res = await fetch(`/api/v1/owner/maintenance/${id}/affected`, { headers: getStaffPosHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được đơn bị ảnh hưởng');
    renderAffectedBookings(body.data || []);
  } catch (error) {
    sbToast(error.message || 'Không tải được đơn bị ảnh hưởng.', { type: 'error' });
  }
}

async function completeMaintenance(id) {
  const ok = await sbConfirm({
    title: 'Hoàn tất lịch bảo trì',
    message: 'Đánh dấu lịch bảo trì này đã hoàn tất và mở lại các khung giờ cho khách đặt?',
    confirmText: 'Hoàn tất bảo trì',
    cancelText: 'Quay lại'
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/owner/maintenance/${id}/complete`, { method: 'POST', headers: getStaffPosHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể hoàn tất lịch bảo trì.', { type: 'error' });
      return;
    }
    sbToast('Đã hoàn tất lịch bảo trì và mở lại khung giờ.', { type: 'success' });
    loadMaintenanceList();
    loadMaintenanceSlots();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function cancelMaintenance(id) {
  const ok = await sbConfirm({
    title: 'Hủy lịch bảo trì',
    message: 'Hủy lịch bảo trì này và mở lại toàn bộ khung giờ đang bị khóa?',
    confirmText: 'Hủy lịch bảo trì',
    cancelText: 'Giữ lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/owner/maintenance/${id}`, { method: 'DELETE', headers: getStaffPosHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể hủy lịch bảo trì.', { type: 'error' });
      return;
    }
    sbToast('Đã hủy lịch bảo trì và mở lại khung giờ.', { type: 'success' });
    loadMaintenanceList();
    loadMaintenanceSlots();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

const maintResolveState = {
  bookingId: '',
  resolution: 'RESCHEDULE_TIME',
  courtId: '',
  day: '',
  quickStart: '',
  slotMinutes: 30,
  slots: [],
  selectedSlots: new Set(),
  requestId: 0
};

function setMaintResolveStatus(msg = '') {
  const el = $('#mrStatus');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function closeMaintResolveModal() {
  maintResolveState.requestId++;
  maintResolveState.selectedSlots.clear();
  setMaintResolveStatus('');
  closeModal('maintResolveModal');
}

function renderMaintResolveQuickDays() {
  if (!window.SBSlotPicker) return;
  const today = SBSlotPicker.getTodayIsoVn();
  const maxDay = SBSlotPicker.addIsoDays(today, 30);
  SBSlotPicker.renderQuickDays($('#mrQuickDays'), {
    selectedDay: maintResolveState.day,
    startDay: maintResolveState.quickStart || today,
    minDay: today,
    maxDay,
    prevBtn: $('#mrPrevDays'),
    nextBtn: $('#mrNextDays'),
    onSelect: iso => {
      maintResolveState.day = iso;
      if ($('#mrDate')) $('#mrDate').value = iso;
      maintResolveState.selectedSlots.clear();
      setMaintResolveStatus('');
      renderMaintResolveQuickDays();
      loadMaintResolveSlots();
    }
  });
}

function shiftMaintResolveDays(deltaDays) {
  if (!window.SBSlotPicker) return;
  const today = SBSlotPicker.getTodayIsoVn();
  let next = SBSlotPicker.addIsoDays(maintResolveState.quickStart || today, deltaDays);
  if (next < today) next = today;
  maintResolveState.quickStart = next;
  renderMaintResolveQuickDays();
}

function renderMaintResolveSummary() {
  const chosen = [...maintResolveState.selectedSlots].sort();
  const el = $('#mrSelectedSummary');
  const submitBtn = $('#mrSubmitBtn');
  const step = maintResolveState.slotMinutes || 30;
  const minReq = step === 30 ? 2 : 1;

  if (!chosen.length) {
    if (el) el.textContent = 'Chưa chọn khung giờ';
    if (submitBtn) submitBtn.disabled = true;
    return;
  }
  const label = window.SBSlotPicker ? SBSlotPicker.formatRangeSummary(chosen, step) : formatPosSlotRange(chosen);
  if (el) el.textContent = `${maintResolveState.courtId} · ${maintResolveState.day} · ${label}`;
  const valid = chosen.length >= minReq;
  if (submitBtn) submitBtn.disabled = !valid;
  if (!valid) {
    setMaintResolveStatus('Vui lòng chọn ít nhất 2 khung 30 phút liên tiếp (tối thiểu 60 phút).');
  } else {
    setMaintResolveStatus('');
  }
}

function renderMaintResolveSlotGrid() {
  const gridEl = $('#mrSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const step = maintResolveState.slotMinutes || 30;
  const allStarts = maintResolveState.slots.map(s => s.slotStart);
  const byStart = new Map(maintResolveState.slots.map(s => [s.slotStart, s]));

  SBSlotPicker.renderGrid(gridEl, {
    slots: maintResolveState.slots,
    slotMinutes: step,
    selectedSlots: maintResolveState.selectedSlots,
    dayIso: maintResolveState.day,
    allowBookedWithWarning: false,
    showPrice: true,
    onSlotClick: item => {
      const res = SBSlotPicker.computeContiguousSelection({
        allSlotStarts: allStarts,
        step,
        currentSelected: [...maintResolveState.selectedSlots],
        clickedSlot: item.slotStart,
        defaultSlots: step === 30 ? 2 : 1,
        minSlots: step === 30 ? 2 : 1,
        isSelectable: s => {
          const it = byStart.get(s);
          return Boolean(it && String(it.status || 'FREE').toUpperCase() === 'FREE' && SBSlotPicker.isFutureSlotVn(maintResolveState.day, s));
        }
      });
      if (!res.ok) {
        setMaintResolveStatus(res.message);
        return;
      }
      maintResolveState.selectedSlots = new Set(res.slots);
      setMaintResolveStatus('');
      renderMaintResolveSlotGrid();
      renderMaintResolveSummary();
    }
  });
  renderMaintResolveSummary();
}

async function loadMaintResolveSlots() {
  const gridEl = $('#mrSlotGrid');
  if (!gridEl || !window.SBSlotPicker || !maintResolveState.courtId || !maintResolveState.day) return;
  const reqId = ++maintResolveState.requestId;
  maintResolveState.slots = [];
  gridEl.innerHTML = '<div class="col-span-full py-6 text-center text-xs text-slate-500">Đang tải lịch sân…</div>';
  renderMaintResolveSummary();
  try {
    const data = await SBSlotPicker.fetchSingleDaySchedule(maintResolveState.courtId, maintResolveState.day);
    if (reqId !== maintResolveState.requestId) return;
    maintResolveState.slots = Array.isArray(data.slots) ? data.slots : [];
    maintResolveState.slotMinutes = (data.slotMinutes === 30 || data.slotMinutes === 60) ? data.slotMinutes : 30;
    maintResolveState.selectedSlots.clear();
    renderMaintResolveSlotGrid();
  } catch (err) {
    if (reqId !== maintResolveState.requestId) return;
    gridEl.innerHTML = `<div class="col-span-full py-6 text-center text-xs text-rose-600">${escapeStaffText(err.message || 'Không tải được lịch sân.')}</div>`;
  }
}

function onMaintResolveFilterChange() {
  maintResolveState.courtId = $('#mrCourt')?.value || '';
  maintResolveState.selectedSlots.clear();
  setMaintResolveStatus('');
  loadMaintResolveSlots();
}

function onMaintResolveDateChange() {
  const val = $('#mrDate')?.value;
  if (!val) return;
  maintResolveState.day = val;
  maintResolveState.quickStart = val;
  maintResolveState.selectedSlots.clear();
  setMaintResolveStatus('');
  renderMaintResolveQuickDays();
  loadMaintResolveSlots();
}

async function openMaintResolveModal(bookingId, resolution) {
  const today = window.SBSlotPicker ? SBSlotPicker.getTodayIsoVn() : getPosTodayIso();
  const maxDay = window.SBSlotPicker ? SBSlotPicker.addIsoDays(today, 30) : '';
  const defaultDay = ($('#maintenanceDay')?.value && $('#maintenanceDay').value >= today)
    ? $('#maintenanceDay').value
    : today;

  maintResolveState.bookingId = bookingId;
  maintResolveState.resolution = resolution;
  maintResolveState.day = defaultDay;
  maintResolveState.quickStart = defaultDay;
  maintResolveState.selectedSlots.clear();

  if ($('#mrModalTitle')) {
    $('#mrModalTitle').textContent = resolution === 'RESCHEDULE_COURT'
      ? `Đổi sân cho đơn ${bookingId}`
      : `Đổi giờ cho đơn ${bookingId}`;
  }
  if ($('#mrDate')) {
    $('#mrDate').min = today;
    if (maxDay) $('#mrDate').max = maxDay;
    $('#mrDate').value = defaultDay;
  }

  const courtSel = $('#mrCourt');
  if (courtSel && window.SBSlotPicker) {
    try {
      const groups = await SBSlotPicker.loadAllFacilityCourts();
      courtSel.innerHTML = groups.map(g => {
        const opts = (g.courts || []).map(c =>
          `<option value="${escapeStaffText(c.id)}">${escapeStaffText(c.id)} · ${escapeStaffText(c.name)}</option>`
        ).join('');
        return `<optgroup label="${escapeStaffText(g.facility.id)} – ${escapeStaffText(g.facility.name)}">${opts}</optgroup>`;
      }).join('');
    } catch { /* fallback */ }
    const maintCourt = $('#maintenanceCourt')?.value;
    if (resolution === 'RESCHEDULE_TIME' && maintCourt && [...courtSel.options].some(o => o.value === maintCourt)) {
      courtSel.value = maintCourt;
    } else if (resolution === 'RESCHEDULE_COURT' && maintCourt) {
      const alt = [...courtSel.options].find(o => o.value !== maintCourt);
      if (alt) courtSel.value = alt.value;
    }
    maintResolveState.courtId = courtSel.value;
  }

  setMaintResolveStatus('');
  openModal('maintResolveModal');
  renderMaintResolveQuickDays();
  loadMaintResolveSlots();
}

async function submitMaintResolveModal() {
  if (!activeMaintenanceId || !maintResolveState.bookingId) return;
  const chosen = [...maintResolveState.selectedSlots].sort();
  if (!chosen.length) {
    setMaintResolveStatus('Vui lòng chọn khung giờ trống trên lịch sân.');
    return;
  }
  try {
    const res = await fetch(`/api/v1/owner/maintenance/${activeMaintenanceId}/resolve`, {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({
        bookingId: maintResolveState.bookingId,
        resolution: maintResolveState.resolution,
        newCourtId: maintResolveState.courtId,
        newBookingDate: maintResolveState.day,
        newSlotStarts: chosen
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      setMaintResolveStatus(body.message || 'Không thể xử lý đơn bị ảnh hưởng.');
      loadMaintResolveSlots();
      return;
    }
    closeMaintResolveModal();
    sbToast('Đã đổi lịch thành công cho đơn bị ảnh hưởng bảo trì.', { type: 'success' });
    if (body.data?.affectedBookings) renderAffectedBookings(body.data.affectedBookings);
    loadMaintenanceSlots();
  } catch (err) {
    setMaintResolveStatus('Không kết nối được máy chủ. Vui lòng thử lại.');
  }
}

async function resolveMaintenance(bookingId, resolution) {
  if (!activeMaintenanceId) return;
  if (resolution === 'RESCHEDULE_COURT' || resolution === 'RESCHEDULE_TIME') {
    await openMaintResolveModal(bookingId, resolution);
    return;
  }
  if (resolution === 'CANCEL_FULL_REFUND') {
    const ok = await sbConfirm({
      title: 'Hủy đơn & hoàn 100% tiền cọc',
      message: `Xác nhận hủy đơn ${bookingId} do bảo trì sân và hoàn lại 100% tiền đã thanh toán cho khách?`,
      confirmText: 'Hủy & hoàn 100%',
      cancelText: 'Quay lại',
      danger: true
    });
    if (!ok) return;
  }
  try {
    const res = await fetch(`/api/v1/owner/maintenance/${activeMaintenanceId}/resolve`, {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({ bookingId, resolution, newCourtId: null, newBookingDate: null, newSlotStarts: null })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể xử lý đơn bị ảnh hưởng.', { type: 'error' });
      return;
    }
    sbToast('Đã xử lý đơn đặt bị ảnh hưởng theo phương án đã chọn.', { type: 'success' });
    if (body.data?.affectedBookings) renderAffectedBookings(body.data.affectedBookings);
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function loadSystemHealth() {
  const bar = $('#dbHealthBar');
  if (!bar) return;
  try {
    const res = await fetch('/api/v1/system/health', { cache: 'no-store' });
    const body = await res.json();
    const data = body?.data || {};
    const items = [
      ['mongodb', 'MongoDB'],
      ['cassandra', 'Cassandra'],
      ['neo4j', 'Neo4j'],
      ['redis', 'Redis']
    ];
    bar.innerHTML = items.map(([key, label]) => {
      const up = String(data[key]?.status || '').toUpperCase() === 'UP';
      const tone = up
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : 'border-rose-200 bg-rose-50 text-rose-700';
      const dot = up ? 'bg-emerald-500' : 'bg-rose-500';
      return `<span class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${tone}"><span class="h-1.5 w-1.5 rounded-full ${dot}"></span>${label}: ${up ? 'UP' : 'DOWN'}</span>`;
    }).join('');
  } catch {
    bar.innerHTML = '<span class="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700">Không kết nối được API sức khỏe hệ thống</span>';
  }
}

let analyticsRequestActive = false;
let latestUnifiedReport = null;

function exportAnalyticsCsv() {
  if (!latestUnifiedReport) {
    sbToast('Chưa có dữ liệu báo cáo tháng để xuất CSV.', { type: 'warning' });
    return;
  }
  const r = latestUnifiedReport;
  const rows = [
    ['Ngày', 'Doanh thu Đặt sân (VNĐ)', 'Lệ phí Giải đấu (VNĐ)', 'Học phí Khóa học (VNĐ)', 'Tổng Doanh thu (VNĐ)', 'Hoàn tiền (VNĐ)']
  ];
  (r.daily || []).forEach(d => {
    rows.push([d.day, d.bookingRevenueVnd, d.tournamentRevenueVnd, d.courseRevenueVnd, d.totalRevenueVnd, d.refundVnd]);
  });
  rows.push(['TỔNG CỘNG', r.bookingRevenueVnd, r.tournamentRevenueVnd, r.courseRevenueVnd, r.totalRevenueVnd, r.totalRefundVnd]);
  const csv = '\uFEFF' + rows.map(line => line.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `playcourt-doanh-thu-${r.facilityId || 'ALL'}-${r.month || 'thang'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  sbToast('Đã xuất báo cáo doanh thu CSV thành công.', { type: 'success' });
}

function renderUnifiedRevenueBreakdown(u) {
  const box = $('#unifiedRevenueBreakdown');
  const netBadge = $('#unifiedNetBadge');
  if (!box || !u) return;
  const total = Math.max(1, Number(u.totalRevenueVnd) || 0);
  const bPct = Math.round(((Number(u.bookingRevenueVnd) || 0) / total) * 100);
  const tPct = Math.round(((Number(u.tournamentRevenueVnd) || 0) / total) * 100);
  const cPct = Math.max(0, 100 - bPct - tPct);
  if (netBadge) {
    netBadge.textContent = `Thực thu: ${(Number(u.netRevenueVnd) || 0).toLocaleString('vi-VN')}đ`;
  }
  const hasAny = (Number(u.totalRevenueVnd) || 0) > 0;
  box.innerHTML = `
    <div class="h-3 w-full overflow-hidden rounded-full bg-slate-100 flex">
      ${hasAny ? `
        <div class="bg-emerald-500 h-full" style="width:${bPct}%" title="Đặt sân: ${bPct}%"></div>
        <div class="bg-amber-500 h-full" style="width:${tPct}%" title="Giải đấu: ${tPct}%"></div>
        <div class="bg-sky-500 h-full" style="width:${cPct}%" title="Khóa học: ${cPct}%"></div>` : ''}
    </div>
    <div class="grid gap-3 sm:grid-cols-3">
      <div class="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
        <div class="flex items-center justify-between text-emerald-800 font-bold">
          <span>● Đặt sân trực tuyến &amp; quầy</span><span>${hasAny ? `${bPct}%` : '0%'}</span>
        </div>
        <div class="mt-1 text-base font-extrabold text-slate-900 tabular-nums">${(Number(u.bookingRevenueVnd) || 0).toLocaleString('vi-VN')}đ</div>
        <div class="text-[11px] text-slate-500">${u.bookingCount || 0} đơn · Hoàn ${(Number(u.bookingRefundVnd) || 0).toLocaleString('vi-VN')}đ</div>
      </div>
      <div class="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
        <div class="flex items-center justify-between text-amber-800 font-bold">
          <span>● Lệ phí Giải đấu</span><span>${hasAny ? `${tPct}%` : '0%'}</span>
        </div>
        <div class="mt-1 text-base font-extrabold text-slate-900 tabular-nums">${(Number(u.tournamentRevenueVnd) || 0).toLocaleString('vi-VN')}đ</div>
        <div class="text-[11px] text-slate-500">${u.tournamentCount || 0} đội nộp phí · Hoàn ${(Number(u.tournamentRefundVnd) || 0).toLocaleString('vi-VN')}đ</div>
      </div>
      <div class="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
        <div class="flex items-center justify-between text-sky-800 font-bold">
          <span>● Học phí Khóa học</span><span>${hasAny ? `${cPct}%` : '0%'}</span>
        </div>
        <div class="mt-1 text-base font-extrabold text-slate-900 tabular-nums">${(Number(u.courseRevenueVnd) || 0).toLocaleString('vi-VN')}đ</div>
        <div class="text-[11px] text-slate-500">${u.courseCount || 0} học viên nộp phí · Hoàn ${(Number(u.courseRefundVnd) || 0).toLocaleString('vi-VN')}đ</div>
      </div>
    </div>`;
}

async function loadAnalyticsFromApi() {
  if (analyticsRequestActive) return;
  analyticsRequestActive = true;
  const facility = $('#statsFacility')?.value || 'FAC01';
  const month = ($('#statsMonth')?.value || new Date().toISOString().slice(0, 7));
  const facilities = facility === 'ALL' ? ['FAC01', 'FAC02'] : [facility];
  try {
    const [unifiedRes, ...results] = await Promise.all([
      fetch(`/api/v1/owner/stats/unified-revenue?facilityId=${encodeURIComponent(facility)}&month=${encodeURIComponent(month)}`, { headers: getStaffPosHeaders() })
        .then(r => r.json()).catch(() => null),
      ...facilities.map(async id => {
        const [revRes, usageRes] = await Promise.all([
          fetch(`/api/v1/owner/stats/revenue?facilityId=${encodeURIComponent(id)}&month=${encodeURIComponent(month)}`, { headers: getStaffPosHeaders() }),
          fetch(`/api/v1/owner/stats/usage?facilityId=${encodeURIComponent(id)}&month=${encodeURIComponent(month)}`, { headers: getStaffPosHeaders() })
        ]);
        const [revBody, usageBody] = await Promise.all([revRes.json(), usageRes.json()]);
        if (!revRes.ok || !usageRes.ok || !revBody.success || !usageBody.success) throw new Error(revBody.message || usageBody.message || 'Không tải được thống kê');
        return { revenue: revBody.data || [], usage: usageBody.data || [] };
      })
    ]);
    const unified = unifiedRes && unifiedRes.success ? unifiedRes.data : null;
    latestUnifiedReport = unified;
    if (unified) {
      renderUnifiedRevenueBreakdown(unified);
    } else {
      const box = $('#unifiedRevenueBreakdown');
      const netBadge = $('#unifiedNetBadge');
      if (netBadge) netBadge.textContent = 'Thực thu: —';
      if (box) box.innerHTML = `<div class="text-xs text-rose-600">Không tải được cơ cấu doanh thu 3 nguồn${unifiedRes?.message ? `: ${escapeStaffText(unifiedRes.message)}` : '.'}</div>`;
    }

    const revenues = results.flatMap(x => x.revenue), usage = results.flatMap(x => x.usage);
    const total = unified ? (unified.totalRevenueVnd || 0) : revenues.reduce((s, x) => s + (x.revenueVnd || 0), 0);
    const refunds = unified ? (unified.totalRefundVnd || 0) : revenues.reduce((s, x) => s + (x.refundVnd || 0), 0);
    const count = revenues.reduce((s, x) => s + (x.bookingCount || 0), 0);
    const booked = usage.reduce((s, x) => s + (x.bookedSlots || 0), 0);
    if ($('#kpi')) $('#kpi').innerHTML = [
      ['Tổng doanh thu hợp nhất', `${total.toLocaleString('vi-VN')}đ`, 'Đặt sân + Giải đấu + Khóa học'],
      ['Tổng hoàn tiền', `${refunds.toLocaleString('vi-VN')}đ`, 'Hoàn cọc / lệ phí / học phí'],
      ['Tổng số đơn đặt sân', `${count} đơn`, `${unified ? `${(unified.tournamentCount || 0) + (unified.courseCount || 0)} lượt giải & khóa học` : 'Đơn đã xác nhận'}`],
      ['Khung giờ đã đặt', `${booked} khung`, 'Tổng lượt sử dụng theo giờ']
    ].map(k => `<div class="card"><div class="text-xs text-slate-500">${k[0]}</div><div class="mt-1 text-2xl font-bold tabular-nums">${k[1]}</div><div class="mt-1 text-xs text-emerald-700">${k[2]}</div></div>`).join('');
    const [yrNum, moNum] = month.split('-').map(Number);
    const daysInMonth = (yrNum && moNum) ? new Date(yrNum, moNum, 0).getDate() : 30;
    if ($('#revAxis')) {
      const mm = String(moNum || '').padStart(2, '0');
      const suffix = mm ? `/${mm}` : '';
      $('#revAxis').innerHTML = ['01', '10', '20', String(daysInMonth).padStart(2, '0')].map(d => `<span>${d}${suffix}</span>`).join('');
    }
    if ($('#rev')) {
      const byDay = new Map();
      if (unified && Array.isArray(unified.daily) && unified.daily.length) {
        unified.daily.forEach(d => byDay.set(String(d.day), (byDay.get(String(d.day)) || 0) + (d.totalRevenueVnd || 0)));
      } else {
        revenues.forEach(x => byDay.set(String(x.day), (byDay.get(String(x.day)) || 0) + (x.revenueVnd || 0)));
      }
      const series = Array.from({ length: daysInMonth }, (_, idx) => {
        const dd = String(idx + 1).padStart(2, '0');
        const iso = `${month}-${dd}`;
        return { iso, label: `${dd}/${String(moNum || '').padStart(2, '0')}/${yrNum || ''}`, value: byDay.get(iso) || 0 };
      });
      const max = Math.max(1, ...series.map(s => s.value));
      $('#rev').innerHTML = series.map(s => {
        const cls = s.value > 0
          ? 'flex-1 rounded-t-md bg-emerald-500 hover:bg-emerald-600 transition-colors'
          : 'flex-1 rounded-t-sm bg-slate-200/80';
        const pct = s.value > 0 ? Math.max(4, (s.value / max) * 100) : 2;
        return `<div class="${cls}" style="height:${pct}%" title="${s.label}: ${s.value.toLocaleString('vi-VN')}đ"></div>`;
      }).join('');
    }
    if ($('#hrs')) {
      const hours = new Map(); usage.forEach(x => hours.set(x.hour, (hours.get(x.hour) || 0) + (x.bookedSlots || 0)));
      const max = Math.max(1, ...hours.values());
      $('#hrs').innerHTML = Array.from({ length: 17 }, (_, i) => { const h = i + 5, v = hours.get(h) || 0; return `<div class="flex-1 rounded-t-md bg-emerald-${h >= 17 && h <= 21 ? '600' : '300'}" style="height:${Math.max(2, v / max * 100)}%" title="${h}:00 · ${v} lượt"></div>`; }).join('');
    }
  } catch (err) {
    console.warn('Không tải được thống kê từ Cassandra', err);
    if ($('#kpi')) $('#kpi').innerHTML = `<div class="card text-sm text-rose-600">Không tải được thống kê: ${escapeStaffText(err.message)}</div>`;
    if ($('#unifiedRevenueBreakdown')) $('#unifiedRevenueBreakdown').innerHTML = `<div class="text-xs text-rose-600">Không tải được cơ cấu doanh thu 3 nguồn: ${escapeStaffText(err.message)}</div>`;
    if ($('#unifiedNetBadge')) $('#unifiedNetBadge').textContent = 'Thực thu: —';
  }
  finally { analyticsRequestActive = false; }
}

function renderAuditLogs() {
  const el = $('#auditRows');
  if (!el) return;
  const f = $('#auditTypeFilter') ? $('#auditTypeFilter').value : 'ALL';
  const list = auditData.filter(a => f === 'ALL' || a.type === f);
  el.innerHTML = list.map(a => `
    <tr>
      <td class="text-xs text-slate-500 font-mono">${a.time}</td>
      <td><span class="tag bg-slate-100 text-slate-700">${a.type}</span></td>
      <td class="font-medium">${a.user}</td>
      <td><span class="text-xs font-semibold text-emerald-700">${a.role}</span></td>
      <td class="text-xs font-mono">${a.entity}</td>
      <td class="text-xs text-slate-600">${a.detail}</td>
      <td class="text-xs text-slate-400">${a.ip}</td>
    </tr>
  `).join('');
}
