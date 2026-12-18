/**
 * module2-booking-schedule.js
 * Phụ trách Module 2 (Thành viên A):
 * - UC09: Lưới 17 khung giờ (GET /api/v1/courts/{id}/schedule?day=...) + SSE realtime (/api/v1/sse/schedule)
 * - UC10: Giữ chỗ tạm 5 phút (POST /api/v1/holds, DELETE /api/v1/holds/{holdId})
 * - UC11: Xác nhận đặt sân & Thanh toán cọc (POST /api/v1/bookings, POST /api/v1/payments)
 * - UC12: Hủy đơn & Đổi lịch (POST /api/v1/bookings/{id}/cancel)
 * - UC13: Danh sách chờ Waitlist (POST /api/v1/courts/{id}/waitlist + SSE /api/v1/sse/me)
 */
function formatLocalIsoDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoDateLocal(iso) {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

function getMondayOfWeek(dateObj) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  const day = d.getDay(); // 0 = CN, 1 = T2, ..., 6 = T7
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return d;
}

// Ngày và giờ đặt sân luôn tính theo Việt Nam, kể cả khi trình duyệt ở múi giờ khác.
const bookingDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
});
function getBookingDateBounds(now = new Date()) {
  const parts = Object.fromEntries(bookingDateFormatter.formatToParts(now).map(p => [p.type, p.value]));
  const min = `${parts.year}-${parts.month}-${parts.day}`;
  const last = new Date(`${min}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + 30);
  return { min, max: last.toISOString().slice(0, 10) };
}
function isScheduleDayAllowed(day, now = new Date()) {
  const { min, max } = getBookingDateBounds(now);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= min && day <= max
    && formatLocalIsoDate(parseIsoDateLocal(day)) === day;
}
function isBookableSlot(day, time, now = new Date()) {
  return isScheduleDayAllowed(day, now) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    && new Date(`${day}T${time}:00+07:00`).getTime() > now.getTime();
}

let schedFac = 'FAC01';
let schedSport = 'ALL';
let schedDay = getBookingDateBounds().min;
let schedWeekStart = getMondayOfWeek(parseIsoDateLocal(schedDay));
let schedSlotMinutes = 30;
let schedDurationMinutes = 60; // 60 | 90 | 120 | 0 (tự chọn)
let schedSlotColumns = [];

const slotStates = {};  // courtId -> { 'HH:mm' -> 'playing'|'booked'|'held'|'mt'|'event' }
const slotBlockReasons = {}; // courtId -> { 'HH:mm' -> 'Khóa học: ...' | 'Giải đấu: ...' }
const slotHoldIds = {}; // courtId -> { 'HH:mm' -> holdId }
const slotPrices = {};  // courtId -> { 'HH:mm' -> priceVnd }
let sel = new Set();
let pendingWaitlist = { courtId: '', slotStart: '' };
let activeHold = null;
let checkoutPayMode = 'DEPOSIT';
let checkoutMethod = 'EWALLET';
let tm;
let scheduleEventSource = null;
let userEventSource = null;
const ACTIVE_HOLD_STORAGE_KEY = 'sb_active_hold';

function saveActiveHold(hold) {
  activeHold = hold;
  try {
    if (hold) {
      sessionStorage.setItem(ACTIVE_HOLD_STORAGE_KEY, JSON.stringify({ ...hold, checkoutPayMode, checkoutMethod }));
    } else {
      sessionStorage.removeItem(ACTIVE_HOLD_STORAGE_KEY);
    }
  } catch (e) { /* ignore storage errors */ }
  updateActiveHoldBanner();
  renderCheckoutSummary();
}

function isUsableHold(hold) {
  return Boolean(hold && hold.holdId && Array.isArray(hold.slotStarts) && hold.slotStarts.length
    && Number.isSafeInteger(hold.totalVnd) && hold.totalVnd >= 0
    && Number.isSafeInteger(hold.depositVnd) && hold.depositVnd >= 0 && hold.depositVnd <= hold.totalVnd
    && new Date(hold.expiresAt).getTime() > Date.now());
}

function restoreActiveHold() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(ACTIVE_HOLD_STORAGE_KEY)); } catch (e) { /* invalid snapshot */ }
  checkoutPayMode = 'DEPOSIT';
  checkoutMethod = saved?.checkoutMethod === 'TRANSFER' ? 'TRANSFER' : 'EWALLET';
  saveActiveHold(isUsableHold(saved) ? saved : null);
  if (activeHold) startCd();
  else if (location.hash === '#checkout') go('schedule');
}

function getRemainingHoldSeconds() {
  if (!activeHold || !activeHold.expiresAt) return 0;
  const diff = Math.floor((new Date(activeHold.expiresAt).getTime() - Date.now()) / 1000);
  return Math.max(0, diff);
}

function updateActiveHoldBanner() {
  const banner = $('#activeHoldBanner');
  if (!banner) return;
  const onCheckout = (location.hash.slice(1) || '') === 'checkout';
  const remaining = getRemainingHoldSeconds();
  if (!activeHold || remaining <= 0 || onCheckout) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  const slots = Array.isArray(activeHold.slotStarts) ? activeHold.slotStarts.join(', ') : '';
  if ($('#activeHoldBannerText')) {
    $('#activeHoldBannerText').textContent = `Sân ${activeHold.courtId} · Ngày ${activeHold.bookingDate} (${slots}) · Cọc ${(activeHold.depositVnd || 0).toLocaleString('vi-VN')}đ`;
  }
  if ($('#activeHoldBannerTimer')) {
    $('#activeHoldBannerTimer').textContent = String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + String(remaining % 60).padStart(2, '0');
  }
  if (window.lucide) lucide.createIcons();
}

function resumeActiveHold() {
  if (!activeHold || getRemainingHoldSeconds() <= 0) {
    saveActiveHold(null);
    sbToast('Phiên giữ chỗ đã hết hạn. Vui lòng chọn lại khung giờ trống.', { type: 'warning', title: 'Hết thời gian giữ chỗ' });
    return;
  }
  renderCheckoutSummary();
  go('checkout');
  startCd();
}

function getBookingHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('sb_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function mapApiSlotStatus(status) {
  const s = (status || '').toUpperCase();
  if (s === 'PLAYING') return 'playing';
  if (s === 'BOOKED') return 'booked';
  if (s === 'CHILD_BUSY') return 'busy';
  if (s === 'HELD') return 'held';
  if (s === 'MAINTENANCE') return 'mt';
  if (s === 'EVENT_LOCKED') return 'event';
  return '';
}

function buildDefaultSlotStarts(stepMinutes = 30, openHour = 6, closeHour = 22) {
  const step = stepMinutes === 60 ? 60 : 30;
  const result = [];
  for (let mins = openHour * 60; mins + step <= closeHour * 60; mins += step) {
    const h = String(Math.floor(mins / 60)).padStart(2, '0');
    const m = String(mins % 60).padStart(2, '0');
    result.push(`${h}:${m}`);
  }
  return result;
}

function slotToMinutes(slotStart) {
  if (!slotStart || !slotStart.includes(':')) return -1;
  const [h, m] = slotStart.split(':').map(Number);
  return (isNaN(h) || isNaN(m)) ? -1 : h * 60 + m;
}

function addMinutesToSlot(slotStart, deltaMinutes) {
  const total = slotToMinutes(slotStart);
  if (total < 0) return slotStart;
  const next = total + deltaMinutes;
  const h = String(Math.floor(next / 60)).padStart(2, '0');
  const m = String(next % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function areSlotsContiguous(sortedSlots, stepMinutes) {
  if (sortedSlots.length <= 1) return true;
  for (let i = 1; i < sortedSlots.length; i++) {
    if (slotToMinutes(sortedSlots[i]) - slotToMinutes(sortedSlots[i - 1]) !== stepMinutes) {
      return false;
    }
  }
  return true;
}

function detectStepMinutesFromSlots(slots, fallback = schedSlotMinutes || 30) {
  if (!Array.isArray(slots) || !slots.length) return fallback;
  if (slots.some(s => String(s).endsWith(':30'))) return 30;
  if (slots.length >= 2) {
    const sorted = [...slots].sort();
    const diff = slotToMinutes(sorted[1]) - slotToMinutes(sorted[0]);
    if (diff === 30 || diff === 60) return diff;
  }
  return fallback;
}

function formatSlotRangeLabel(slots, stepMinutes = schedSlotMinutes || 30) {
  if (!Array.isArray(slots) || !slots.length) return 'Chưa chọn khung giờ';
  const sorted = [...slots].sort();
  const totalMins = sorted.length * stepMinutes;
  if (areSlotsContiguous(sorted, stepMinutes)) {
    const start = sorted[0];
    const end = addMinutesToSlot(sorted[sorted.length - 1], stepMinutes);
    return `${start} – ${end} (${totalMins} phút)`;
  }
  return `${sorted.join(', ')} (${totalMins} phút)`;
}

function computeChainedSlotRange({ cols, step, currentSlots, clickedSlot, defaultMinutes = 60, isFree }) {
  const minSlots = step === 30 ? 2 : 1;
  const initSlots = Math.max(minSlots, Math.round((defaultMinutes || 60) / step));
  const clickIdx = cols.indexOf(clickedSlot);
  if (clickIdx < 0) return { ok: false, message: 'Khung giờ không hợp lệ.' };

  const startFresh = () => {
    if (clickIdx + initSlots > cols.length) {
      return {
        ok: false,
        message: `Không đủ tối thiểu ${initSlots * step} phút từ khung ${clickedSlot} trước giờ đóng cửa sân.`
      };
    }
    const target = cols.slice(clickIdx, clickIdx + initSlots);
    const blocked = target.find(s => !isFree(s));
    if (blocked) {
      return {
        ok: false,
        message: `Khung ${blocked} không còn trống nên không đủ ${initSlots * step} phút từ ${clickedSlot}.`
      };
    }
    return { ok: true, slots: target };
  };

  if (!currentSlots.length) {
    return startFresh();
  }

  const sorted = [...currentSlots].sort();
  const firstIdx = cols.indexOf(sorted[0]);
  const lastIdx = cols.indexOf(sorted[sorted.length - 1]);
  if (firstIdx < 0 || lastIdx < 0) {
    return startFresh();
  }

  // Bấm ô phía SAU chuỗi đang chọn -> tự động nối liền toàn bộ khoảng thời gian
  if (clickIdx > lastIdx) {
    const target = cols.slice(firstIdx, clickIdx + 1);
    const blocked = target.find(s => !isFree(s));
    if (blocked) {
      return {
        ok: false,
        message: `Không thể nối liền đến ${addMinutesToSlot(clickedSlot, step)} vì khung ${blocked} ở giữa không còn trống.`
      };
    }
    return { ok: true, slots: target };
  }

  // Bấm ô phía TRƯỚC chuỗi đang chọn -> chọn mới tối thiểu 1 tiếng từ giờ đó
  if (clickIdx < firstIdx) {
    return startFresh();
  }

  // Bấm ô nằm trong chuỗi đang chọn
  if (clickIdx === firstIdx) {
    return { ok: true, slots: [] };
  }
  if (clickIdx === lastIdx) {
    if (sorted.length <= minSlots) {
      return { ok: true, slots: [] };
    }
    return { ok: true, slots: cols.slice(firstIdx, lastIdx) };
  }
  const trimmed = cols.slice(firstIdx, clickIdx + 1);
  return { ok: true, slots: trimmed.length < minSlots ? [] : trimmed };
}

function clearSlotSelection() {
  sel.clear();
  grid();
}

function selectScheduleDuration(minutes) {
  schedDurationMinutes = Math.max(60, Number(minutes) || 60);
  document.querySelectorAll('#schedDurationBar [data-duration]').forEach(btn => {
    btn.classList.toggle('on', Number(btn.dataset.duration) === schedDurationMinutes);
  });
  const hint = $('#schedDurationHint');
  if (hint) {
    hint.textContent = `Chọn nhanh ${schedDurationMinutes} phút · Sau đó bấm thêm giờ phía sau để tự động nối liền chuỗi · Giá mỗi ô tính theo ${schedSlotMinutes}p`;
  }

  // Nếu người dùng đã chọn sẵn 1 chuỗi trên lưới -> tự điều chỉnh độ dài ngay từ giờ bắt đầu đang chọn
  if (sel.size) {
    const step = schedSlotMinutes === 60 ? 60 : 30;
    const cols = schedSlotColumns.length ? schedSlotColumns : buildDefaultSlotStarts(step);
    const entries = [...sel].map(k => k.split('|'));
    const cid = entries[0]?.[0];
    const startSlot = entries.map(e => e[1]).sort()[0];
    const startIdx = cols.indexOf(startSlot);
    const slotsNeeded = Math.max(step === 30 ? 2 : 1, Math.round(schedDurationMinutes / step));
    if (cid && startIdx >= 0) {
      if (startIdx + slotsNeeded > cols.length) {
        sbToast(`Không đủ ${schedDurationMinutes} phút từ khung ${startSlot} trước giờ đóng cửa sân.`, { type: 'warning' });
        return;
      }
      const target = cols.slice(startIdx, startIdx + slotsNeeded);
      const blocked = target.find(s => !isBookableSlot(schedDay, s) || Boolean((slotStates[cid] || {})[s]));
      if (blocked) {
        sbToast(`Khung ${blocked} không còn trống nên không thể đổi sang gói ${schedDurationMinutes} phút từ ${startSlot}.`, { type: 'warning' });
        return;
      }
      sel.clear();
      target.forEach(s => sel.add(`${cid}|${s}`));
      grid();
    }
  }
}

function selectFacilityForSchedule(facId) {
  const selEl = $('#schedFacSelect');
  if (selEl) selEl.value = facId;
  changeScheduleFacility(facId);
  go('schedule');
}

function changeScheduleFacility(facId) {
  schedFac = facId;
  schedSport = 'ALL';
  sel.clear();
  const f = facilitiesData.find(x => x.id === facId);
  if (f && $('#schedFacAddr')) {
    $('#schedFacAddr').textContent = `${f.street} · Giờ mở cửa: 06:00 – 22:00`;
  }
  renderScheduleSportTabs();
  connectScheduleSse(facId);
  loadFacilitySchedules();
  loadScheduleReviews();
}

async function loadScheduleReviews() {
  const list = $('#scheduleReviewList');
  const summary = $('#scheduleReviewSummary');
  if (!list || !summary) return;
  list.innerHTML = '<p class="text-sm text-slate-500">Đang tải đánh giá…</p>';
  const courts = allCourts.filter(court => court.fac === schedFac);
  try {
    const responses = await Promise.all(courts.map(async court => {
      const response = await fetch(`/api/v1/courts/${encodeURIComponent(court.id)}/reviews`);
      const body = await response.json();
      if (!response.ok || !body.success || !Array.isArray(body.data)) return [];
      return body.data.map(review => ({ ...review, courtId: review.courtId || court.id }));
    }));
    const reviews = responses.flat().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const average = reviews.length
      ? reviews.reduce((total, review) => total + Number(review.rating || 0), 0) / reviews.length
      : 0;
    summary.textContent = `★ ${average.toFixed(1)} / 5.0 · ${reviews.length} đánh giá`;
    if (!reviews.length) {
      list.innerHTML = '<p class="text-sm text-slate-500">Chưa có đánh giá nào cho các sân tại cơ sở này.</p>';
      return;
    }
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
    list.innerHTML = reviews.map(review => {
      const rating = Math.max(0, Math.min(5, Number(review.rating) || 0));
      const date = review.createdAt ? new Date(review.createdAt).toLocaleDateString('vi-VN') : '';
      const reviewer = review.userId && review.userId === localStorage.getItem('sb_user_id')
        ? 'Bạn'
        : (review.userId || 'Người chơi');
      return `<article class="rounded-xl border border-slate-100 bg-slate-50 p-3">
        <div class="flex items-center justify-between gap-2">
          <b>${escapeHtml(reviewer)} · <span class="text-emerald-700">${escapeHtml(review.courtId)}</span></b>
          <span class="text-amber-500 font-bold">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</span>
        </div>
        <p class="mt-1 whitespace-pre-wrap text-xs text-slate-600">${escapeHtml(review.comment || 'Không có nhận xét.')}</p>
        <div class="mt-1 text-right text-xs text-slate-400">${escapeHtml(date)}</div>
      </article>`;
    }).join('');
  } catch (err) {
    summary.textContent = 'Không tải được đánh giá';
    list.innerHTML = '<p class="text-sm text-rose-600">Không thể kết nối để tải đánh giá sân. Hãy thử tải lại trang.</p>';
    console.warn('Không thể tải đánh giá cơ sở:', err.message);
  }
}

function renderScheduleSportTabs() {
  const el = $('#schedSportTabs');
  if (!el) return;
  const facCourts = allCourts.filter(c => c.fac === schedFac);
  const counts = new Map();
  facCourts.forEach(c => counts.set(c.sport, (counts.get(c.sport) || 0) + 1));
  const labels = (typeof SPORT_LABELS !== 'undefined') ? SPORT_LABELS : {
    FOOTBALL5: 'Bóng đá 5 người', BADMINTON: 'Cầu lông', VOLLEYBALL: 'Bóng chuyền'
  };
  const sports = [['ALL', `Tất cả (${facCourts.length} sân)`]];
  counts.forEach((cnt, code) => sports.push([code, `${labels[code] || code} (${cnt})`]));
  if (schedSport !== 'ALL' && !counts.has(schedSport)) schedSport = 'ALL';
  el.innerHTML = sports.map(s =>
    `<span class="chip ${schedSport === s[0] ? 'on' : ''}" onclick="schedSport='${s[0]}';renderScheduleSportTabs();grid()">${s[1]}</span>`
  ).join('');
}

function renderDaysBar() {
  const daysEl = $('#days');
  const picker = $('#schedDatePicker');
  const bounds = getBookingDateBounds();
  if (picker) {
    picker.min = bounds.min;
    picker.max = bounds.max;
    picker.value = schedDay;
  }
  if ($('#schedPrevWeek')) $('#schedPrevWeek').disabled = schedDay <= bounds.min;
  if ($('#schedNextWeek')) $('#schedNextWeek').disabled = schedDay >= bounds.max;

  const monday = getMondayOfWeek(schedWeekStart);
  schedWeekStart = monday;
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);

  if ($('#schedWeekLabel')) {
    const fmt = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    $('#schedWeekLabel').textContent = `Tuần ${fmt(monday)} – ${fmt(sunday)}/${sunday.getFullYear()}`;
  }
  if (!daysEl) return;

  const todayIso = bounds.min;
  const dayLabels = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];
  const cards = [];

  for (let i = 0; i < 7; i++) {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const iso = formatLocalIsoDate(d);
    const isSelected = iso === schedDay;
    const isToday = iso === todayIso;
    const isWeekend = i === 6; // Chủ nhật áp phụ thu giá cuối tuần
    const dateShort = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

    const baseStyle = isSelected
      ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
      : isWeekend
        ? 'bg-amber-50/60 border-amber-200 text-slate-700 hover:border-emerald-500'
        : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-500';
    const subTextStyle = isSelected
      ? 'text-emerald-100'
      : isWeekend ? 'text-amber-700' : 'text-slate-400';

    cards.push(`
      <button type="button" ${iso < bounds.min || iso > bounds.max ? 'disabled title="Ngoài thời hạn đặt sân 30 ngày"' : ''} onclick="selectScheduleDay('${iso}')"
        class="flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${baseStyle}">
        <span class="text-[11px] font-semibold ${subTextStyle}">${dayLabels[i]}</span>
        <span class="mt-0.5 text-sm font-bold tabular-nums">${dateShort}</span>
        ${isToday ? `<span class="mt-0.5 rounded-full px-1.5 text-[10px] font-semibold ${isSelected ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-700'}">Hôm nay</span>` : '<span class="mt-0.5 h-3.5"></span>'}
      </button>
    `);
  }
  daysEl.innerHTML = cards.join('');
}

function selectScheduleDay(isoDay) {
  if (!isScheduleDayAllowed(isoDay)) {
    sbToast('Chỉ được đặt sân từ hôm nay đến tối đa 30 ngày tiếp theo.', { type: 'warning' });
    renderDaysBar();
    return;
  }
  schedDay = isoDay;
  schedWeekStart = getMondayOfWeek(parseIsoDateLocal(isoDay));
  sel.clear();
  renderDaysBar();
  loadFacilitySchedules();
}

function shiftScheduleWeek(deltaDays) {
  const current = parseIsoDateLocal(schedDay);
  current.setDate(current.getDate() + deltaDays);
  const bounds = getBookingDateBounds();
  const target = formatLocalIsoDate(current);
  selectScheduleDay(target < bounds.min ? bounds.min : target > bounds.max ? bounds.max : target);
}

function jumpToTodaySchedule() {
  selectScheduleDay(getBookingDateBounds().min);
}

/**
 * UC09: Gọi API thật GET /api/v1/courts/{id}/schedule?day={schedDay} cho toàn bộ sân của cơ sở đang chọn.
 */
async function loadFacilitySchedules() {
  if (typeof loadFacilityCourtsFromApi === 'function') {
    await loadFacilityCourtsFromApi(schedFac);
    const fac = facilitiesData.find(x => x.id === schedFac);
    if (fac && $('#schedFacAddr')) {
      $('#schedFacAddr').textContent = `${fac.street} · Giờ mở cửa: ${fac.openHours || '06:00 – 22:00'}`;
    }
    renderScheduleSportTabs();
  }
  const courts = allCourts.filter(c => c.fac === schedFac);
  if (!courts.length) {
    grid();
    return;
  }

  try {
    await Promise.all(courts.map(async c => {
      const res = await fetch(`/api/v1/courts/${encodeURIComponent(c.id)}/schedule?day=${encodeURIComponent(schedDay)}`, {
        headers: getBookingHeaders()
      });
      if (!res.ok) return;
      const body = await res.json();
      if (!body.success || !body.data || !Array.isArray(body.data.slots)) return;

      const stateMap = {};
      const holdMap = {};
      const priceMap = {};
      const reasonMap = {};
      if (body.data.slotMinutes === 30 || body.data.slotMinutes === 60) {
        schedSlotMinutes = body.data.slotMinutes;
      } else if (body.data.slots.length >= 2) {
        const diff = slotToMinutes(body.data.slots[1].slotStart) - slotToMinutes(body.data.slots[0].slotStart);
        if (diff === 30 || diff === 60) schedSlotMinutes = diff;
      }
      const cols = [];
      body.data.slots.forEach(item => {
        const slotStr = item.slotStart;
        if (!slotStr) return;
        cols.push(slotStr);
        const mapped = mapApiSlotStatus(item.status);
        if (mapped) stateMap[slotStr] = mapped;
        if (item.holdId) holdMap[slotStr] = item.holdId;
        if (item.priceVnd > 0) priceMap[slotStr] = item.priceVnd;
        if (item.blockReason) reasonMap[slotStr] = item.blockReason;
      });
      if (cols.length) schedSlotColumns = cols;
      slotStates[c.id] = stateMap;
      slotHoldIds[c.id] = holdMap;
      slotPrices[c.id] = priceMap;
      slotBlockReasons[c.id] = reasonMap;
    }));
  } catch (err) {
    console.warn('Không thể tải lịch sân từ API (giữ dữ liệu hiển thị tạm):', err.message);
  }
  grid();
}

/**
 * Kết nối SSE thời gian thực cho lưới lịch sân (/api/v1/sse/schedule?facilityId=...).
 */
function connectScheduleSse(facilityId) {
  if (typeof EventSource === 'undefined') return;
  if (scheduleEventSource) {
    scheduleEventSource.close();
  }
  try {
    scheduleEventSource = new EventSource(`/api/v1/sse/schedule?facilityId=${encodeURIComponent(facilityId)}`);
    scheduleEventSource.addEventListener('schedule-update', ev => {
      try {
        const msg = JSON.parse(ev.data);
        if (['MAINTENANCE_LOCKED', 'MAINTENANCE_CANCELED', 'MAINTENANCE_COMPLETED'].includes(msg.type)) {
          loadFacilitySchedules();
          return;
        }
        if (msg.bookingDate && msg.bookingDate !== schedDay) return;
        if (!msg.courtId || !Array.isArray(msg.slotStarts)) return;

        const mapped = mapApiSlotStatus(msg.status);
        const touchedComposite = allCourts.some(c => c.id === msg.courtId && Array.isArray(c.childCourtIds) && c.childCourtIds.length);
        if (msg.type === 'SLOT_RELEASED' || touchedComposite) {
          loadFacilitySchedules();
          return;
        }
        if (!slotStates[msg.courtId]) slotStates[msg.courtId] = {};
        msg.slotStarts.forEach(slotStr => {
          if (!slotStr) return;
          if (mapped) {
            slotStates[msg.courtId][slotStr] = mapped;
            sel.delete(`${msg.courtId}|${slotStr}`);
          } else {
            delete slotStates[msg.courtId][slotStr];
          }
        });
        grid();
      } catch (e) {
        console.warn('Lỗi parse sự kiện SSE schedule-update:', e);
      }
    });
  } catch (err) {
    console.warn('Không thể kết nối SSE lịch sân:', err.message);
  }
}

/**
 * Kết nối SSE thông báo cá nhân (/api/v1/sse/me) để nhận cảnh báo Waitlist có chỗ trống ngay lập tức.
 */
function connectUserNotificationSse() {
  if (typeof EventSource === 'undefined' || userEventSource) return;
  const token = localStorage.getItem('sb_token');
  if (!token) return;
  try {
    userEventSource = new EventSource(`/api/v1/sse/me?token=${encodeURIComponent(token)}`);
    userEventSource.addEventListener('waitlist-available', ev => {
      try {
        const msg = JSON.parse(ev.data);
        sbToast(msg.title || 'Khung giờ bạn đăng ký chờ vừa có chỗ trống!', {
          type: 'success',
          title: 'Danh sách chờ có chỗ trống',
          duration: 9000
        });
        loadFacilitySchedules();
      } catch (e) {
        console.warn('Lỗi parse sự kiện SSE waitlist:', e);
      }
    });
    ['maintenance-affected', 'match-joined', 'match-join-request', 'match-approved', 'match-rejected', 'match-left',
      'match-leave-request', 'match-leave-approved', 'match-leave-rejected',
      'following-new-match', 'friend-added', 'friend-request', 'friend-accepted', 'new-follower'].forEach(eventName => userEventSource.addEventListener(eventName, ev => {
      try {
        const msg = JSON.parse(ev.data);
        const isMatch = eventName.startsWith('match-') || eventName === 'following-new-match';
        const isSocial = eventName === 'friend-added' || eventName === 'friend-request' || eventName === 'friend-accepted' || eventName === 'new-follower';
        const toastConfig = {
          'match-join-request': { type: 'info', title: 'Yêu cầu tham gia kèo mới' },
          'match-approved': { type: 'success', title: 'Yêu cầu tham gia đã được duyệt' },
          'match-rejected': { type: 'warning', title: 'Yêu cầu tham gia bị từ chối' },
          'match-left': { type: 'info', title: 'Thành viên rời kèo' },
          'match-leave-request': { type: 'warning', title: 'Thành viên xin rời kèo' },
          'match-leave-approved': { type: 'success', title: 'Chủ kèo đã đồng ý cho rời kèo' },
          'match-leave-rejected': { type: 'warning', title: 'Yêu cầu rời kèo chưa được đồng ý' },
          'match-joined': { type: 'info', title: 'Cập nhật kèo giao lưu' },
          'following-new-match': { type: 'info', title: 'Kèo mới từ người bạn theo dõi' },
          'friend-added': { type: 'success', title: 'Bạn mới trên PlayCourt' },
          'friend-request': { type: 'info', title: 'Lời mời kết bạn mới' },
          'friend-accepted': { type: 'success', title: 'Lời mời kết bạn được chấp nhận' },
          'new-follower': { type: 'info', title: 'Người theo dõi mới' },
          'maintenance-affected': { type: 'warning', title: 'Thông báo lịch bảo trì' }
        }[eventName] || { type: 'info', title: 'Thông báo mới' };
        sbToast(msg.title || toastConfig.title, {
          type: toastConfig.type,
          title: toastConfig.title,
          duration: 8000
        });
        if (isMatch && typeof refreshMatchViews === 'function') {
          refreshMatchViews();
        }
        if (isSocial && typeof renderSocialNetworkHub === 'function') {
          renderSocialNetworkHub();
        }
        if (typeof refreshNotificationInbox === 'function') {
          refreshNotificationInbox();
        }
      } catch (e) { console.warn(`Lỗi parse sự kiện SSE ${eventName}:`, e); }
    }));
  } catch (err) {
    console.warn('Không thể kết nối SSE thông báo người dùng:', err.message);
  }
}

function grid() {
  const gridEl = $('#grid');
  if (!gridEl) return;
  const cols = schedSlotColumns.length ? schedSlotColumns : buildDefaultSlotStarts(schedSlotMinutes);
  const step = schedSlotMinutes === 60 ? 60 : 30;
  [...sel].forEach(key => {
    const slotStr = key.split('|')[1];
    if (!isBookableSlot(schedDay, slotStr)) sel.delete(key);
  });
  const courts = allCourts.filter(c => c.fac === schedFac && (schedSport === 'ALL' || c.sport === schedSport));
  let h = '<table class="w-full border-separate" style="border-spacing:4px"><thead><tr><th class="sticky left-0 z-[2] bg-slate-50 shadow-[2px_0_6px_-4px_rgba(15,23,42,0.18)]">Sân / Khung giờ</th>' +
    cols.map(slotStr => {
      const hr = parseInt(slotStr.split(':')[0], 10);
      const isPeak = hr >= 18;
      const isNoonDiscount = hr >= 11 && hr < 16;
      const tone = isPeak ? 'text-amber-700' : isNoonDiscount ? 'text-sky-700' : '';
      const endStr = addMinutesToSlot(slotStr, step);
      return `<th class="text-center text-xs font-semibold whitespace-nowrap leading-tight ${tone}" title="Khung ${slotStr} – ${endStr} (${step} phút)"><div>${slotStr}</div><div class="text-[10px] font-medium opacity-65">–${endStr}</div></th>`;
    }).join('') +
    '</tr></thead><tbody>';

  courts.forEach(c => {
    h += `<tr><td class="!border-0 whitespace-nowrap pr-3 sticky left-0 z-[2] bg-white shadow-[2px_0_6px_-4px_rgba(15,23,42,0.14)]"><div class="font-bold text-slate-800">${c.id} · ${c.name}</div><div class="text-[11px] text-slate-400">${c.attr}</div></td>`;
    cols.forEach(slotStr => {
      const hr = parseInt(slotStr.split(':')[0], 10);
      const k = `${c.id}|${slotStr}`;
      const st = (slotStates[c.id] || {})[slotStr];
      const cl = st || (sel.has(k) ? 'sel' : '');
      const realPriceVnd = (slotPrices[c.id] || {})[slotStr];
      const fallbackHourK = hr >= 18 ? c.peak : c.off;
      const fallbackSlotVnd = Math.round(fallbackHourK * 1000 * (step / 60));
      const priceVnd = realPriceVnd || fallbackSlotVnd;
      const priceK = Math.round(priceVnd / 1000);
      const endStr = addMinutesToSlot(slotStr, step);
      if (st === 'playing') {
        h += `<td class="!border-0 !p-0"><button type="button" class="slot w-full playing" title="${slotStr}–${endStr} · Sân đang có người chơi (đã check-in)" disabled><span class="slot-live-dot" aria-hidden="true"></span><span>Đang chơi</span></button></td>`;
      } else if (!isBookableSlot(schedDay, slotStr)) {
        h += `<td class="!border-0 !p-0"><button class="slot w-full bg-slate-100 text-slate-400 cursor-not-allowed" title="${slotStr}–${endStr} · Khung giờ đã qua hoặc ngoài hạn đặt sân" disabled>Hết hạn</button></td>`;
      } else if (st === 'booked' || st === 'held') {
        h += `<td class="!border-0 !p-0"><button title="${slotStr}–${endStr} · Click để đăng ký Danh sách chờ (Waitlist UC13)" class="slot w-full ${cl}" onclick="openWaitlist('${c.id}','${slotStr}','${st}')">${st === 'held' ? 'Giữ' : 'Đã đặt'}</button></td>`;
      } else if (st === 'busy') {
        const busyReason = ((slotBlockReasons[c.id] || {})[slotStr] || 'Sân con đang bận').replace(/"/g, '&quot;');
        h += `<td class="!border-0 !p-0"><button type="button" class="slot w-full busy cursor-not-allowed" title="${slotStr}–${endStr} · ${busyReason}" disabled>Bận</button></td>`;
      } else if (st === 'mt') {
        h += `<td class="!border-0 !p-0"><button class="slot w-full mt" title="${slotStr}–${endStr} · Bảo trì" disabled>Bảo trì</button></td>`;
      } else if (st === 'event') {
        const evReason = ((slotBlockReasons[c.id] || {})[slotStr] || 'Khóa học / Giải đấu').replace(/"/g, '&quot;');
        h += `<td class="!border-0 !p-0"><button type="button" class="slot w-full bg-indigo-50 border border-indigo-200 text-indigo-700 font-semibold cursor-not-allowed" title="${slotStr}–${endStr} · ${evReason}" disabled>Sự kiện</button></td>`;
      } else {
        h += `<td class="!border-0 !p-0"><button title="${slotStr}–${endStr} · ${priceVnd.toLocaleString('vi-VN')}đ (${step} phút) · Bấm để chọn tối thiểu 1h hoặc nối thêm giờ" class="slot w-full ${cl}" onclick="tg('${c.id}','${slotStr}')">${priceK}k</button></td>`;
      }
    });
    h += '</tr>';
  });
  gridEl.innerHTML = h + '</tbody></table>';

  let total = 0, chosenCourt = '', chosenSlots = [];
  [...sel].sort().forEach(k => {
    const [cid, slotStr] = k.split('|');
    const cObj = allCourts.find(x => x.id === cid);
    if (cObj) {
      chosenCourt = cid;
      chosenSlots.push(slotStr);
      const realPriceVnd = (slotPrices[cid] || {})[slotStr];
      const hr = parseInt(slotStr.split(':')[0], 10);
      const fallbackVnd = Math.round(((hr >= 18 ? cObj.peak : cObj.off) * 1000) * (step / 60));
      total += realPriceVnd || fallbackVnd;
    }
  });
  chosenSlots.sort();
  const dep = Math.round(total * 0.3);
  const rangeText = formatSlotRangeLabel(chosenSlots, step);
  if ($('#sumCourt')) $('#sumCourt').textContent = chosenCourt ? `Sân: ${chosenCourt} · Ngày ${schedDay}` : 'Chưa chọn khung giờ';
  if ($('#sum')) $('#sum').textContent = sel.size
    ? `${rangeText} · Bấm giờ phía sau để nối thêm giờ`
    : 'Bấm 1 ô giờ bắt đầu (tối thiểu 1 tiếng), sau đó bấm giờ phía sau để nối thêm';
  if ($('#tot')) $('#tot').textContent = total.toLocaleString('vi-VN') + 'đ';
  if ($('#dep')) $('#dep').textContent = `Cần cọc (30%): ${dep.toLocaleString('vi-VN') + 'đ'}`;
  if ($('#btnClearSlots')) $('#btnClearSlots').classList.toggle('hidden', sel.size === 0);
}

function tg(cid, slotStr) {
  if (!isBookableSlot(schedDay, slotStr)) { grid(); return; }
  const step = schedSlotMinutes === 60 ? 60 : 30;
  const cols = schedSlotColumns.length ? schedSlotColumns : buildDefaultSlotStarts(step);
  const currentForCourt = [...sel]
    .filter(k => k.startsWith(cid + '|'))
    .map(k => k.split('|')[1])
    .sort();

  const result = computeChainedSlotRange({
    cols,
    step,
    currentSlots: currentForCourt,
    clickedSlot: slotStr,
    defaultMinutes: schedDurationMinutes >= 60 ? schedDurationMinutes : 60,
    isFree: s => isBookableSlot(schedDay, s) && !((slotStates[cid] || {})[s])
  });

  if (!result.ok) {
    sbToast(result.message, { type: 'warning' });
    return;
  }

  sel.clear();
  result.slots.forEach(s => sel.add(`${cid}|${s}`));
  grid();
}

function openWaitlist(courtId, hourStr, st) {
  if (!isBookableSlot(schedDay, hourStr)) {
    sbToast('Khung giờ đã qua hoặc ngoài thời hạn đặt sân.', { type: 'warning' });
    grid();
    return;
  }
  // Nếu khung HELD này thuộc chính phiên giữ chỗ của người dùng hiện tại -> quay thẳng về trang thanh toán!
  const slotHoldId = (slotHoldIds[courtId] || {})[hourStr];
  if (st === 'held' && activeHold && activeHold.holdId
      && (slotHoldId === activeHold.holdId
          || (activeHold.courtId === courtId && activeHold.bookingDate === schedDay
              && Array.isArray(activeHold.slotStarts) && activeHold.slotStarts.includes(hourStr)))) {
    resumeActiveHold();
    return;
  }
  pendingWaitlist = { courtId, slotStart: hourStr };
  $('#waitlistDesc').innerHTML = `Khung <b>${hourStr}</b> ngày <b>${schedDay}</b> tại sân <b>${courtId}</b> đang ở trạng thái <b>${st === 'held' ? 'Đang giữ chỗ' : 'Đã đặt'}</b>. Bạn có muốn đăng ký vào danh sách chờ ưu tiên không?`;
  openModal('waitlistModal');
}

/**
 * UC13: Gọi API thật POST /api/v1/courts/{id}/waitlist.
 */
async function confirmWaitlist() {
  closeModal('waitlistModal');
  if (!pendingWaitlist.courtId || !pendingWaitlist.slotStart) return;
  if (!isBookableSlot(schedDay, pendingWaitlist.slotStart)) {
    sbToast('Khung giờ đã qua hoặc ngoài thời hạn đặt sân.', { type: 'warning' });
    grid();
    return;
  }
  try {
    const res = await fetch(`/api/v1/courts/${encodeURIComponent(pendingWaitlist.courtId)}/waitlist`, {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({
        bookingDate: schedDay,
        slotStart: pendingWaitlist.slotStart
      })
    });
    const body = await res.json();
    if (body.success && body.data) {
      sbToast(`Vị trí ưu tiên của bạn: #${body.data.position}/${body.data.totalWaiting}.\nHệ thống sẽ báo ngay khi có sân trống.`, {
        type: 'success',
        title: 'Đã đăng ký danh sách chờ',
        duration: 6000
      });
    } else {
      sbToast(body.message || 'Không thể đăng ký danh sách chờ. Vui lòng thử lại.', {
        type: 'error',
        title: 'Đăng ký danh sách chờ thất bại'
      });
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.', {
      type: 'error',
      title: 'Lỗi kết nối'
    });
  }
}

/**
 * UC10: Gọi API thật POST /api/v1/holds (hold_slots.lua) và chuyển sang màn hình thanh toán đếm ngược 5 phút.
 */
async function holdAndCheckout() {
  if (!sel.size) {
    sbToast('Vui lòng chọn ít nhất 1 khung giờ trống trên lưới lịch sân.', { type: 'warning' });
    return;
  }

  let courtId = '';
  const slotStarts = [];
  [...sel].forEach(k => {
    const [cid, slotStr] = k.split('|');
    courtId = cid;
    slotStarts.push(slotStr);
  });
  slotStarts.sort();
  if (schedSlotMinutes === 30) {
    if (slotStarts.length < 2) {
      sbToast('Thời lượng đặt sân tối thiểu là 60 phút (ít nhất 2 khung 30 phút liên tiếp).', { type: 'warning' });
      return;
    }
    if (!areSlotsContiguous(slotStarts, 30)) {
      sbToast('Vui lòng chọn các khung 30 phút liên tiếp nhau (VD: 18:00, 18:30, 19:00 cho gói 90 phút).', { type: 'warning' });
      return;
    }
  }
  if (!slotStarts.every(slot => isBookableSlot(schedDay, slot))) {
    sbToast('Khung giờ đã qua hoặc ngoài thời hạn đặt sân. Vui lòng chọn lại.', { type: 'warning' });
    grid();
    return;
  }

  try {
    const res = await fetch('/api/v1/holds', {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({
        courtId,
        bookingDate: schedDay,
        slotStarts
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      sbToast(body.message || 'Không thể giữ khung giờ đã chọn. Vui lòng thử lại.', {
        type: 'error',
        title: 'Không thể giữ chỗ'
      });
      loadFacilitySchedules();
      return;
    }

    checkoutPayMode = 'DEPOSIT';
    checkoutMethod = 'EWALLET';
    saveActiveHold(body.data);
    sel.clear();
    renderCheckoutSummary();
    go('checkout');
    startCd();
  } catch (err) {
    sbToast('Không kết nối được máy chủ khi giữ chỗ. Vui lòng thử lại.', {
      type: 'error',
      title: 'Lỗi kết nối'
    });
  }
}

function selectCheckoutPayMode(mode, el) {
  checkoutPayMode = mode;
  saveActiveHold(activeHold);
}

function selectCheckoutMethod(method, el) {
  checkoutMethod = method;
  saveActiveHold(activeHold);
}

function renderCheckoutSummary() {
  const usable = isUsableHold(activeHold);
  if ($('#coConfirmPay')) $('#coConfirmPay').disabled = !usable;
  if ($('#coHoldStatus')) $('#coHoldStatus').hidden = usable;
  if (!usable) {
    ['coTotal', 'coDeposit', 'coPayNow', 'coRemaining', 'coPayModeAmount'].forEach(id => {
      if ($('#' + id)) $('#' + id).textContent = '—';
    });
    if ($('#coLines')) $('#coLines').textContent = '';
    if ($('#coBookingCode')) $('#coBookingCode').textContent = 'Chưa giữ chỗ';
    if ($('#coFacility')) $('#coFacility').textContent = 'Chưa có phiên giữ chỗ';
    if ($('#coCourt')) $('#coCourt').textContent = '';
    if ($('#coDateSlots')) $('#coDateSlots').textContent = '';
    if ($('#coDepositLabel')) $('#coDepositLabel').textContent = 'Tiền cọc';
    if ($('#coPayModeTitle')) $('#coPayModeTitle').textContent = 'Đặt cọc giữ sân';
    if ($('#coPayModeHint')) $('#coPayModeHint').textContent = 'Đặt sân trực tuyến chỉ thanh toán tiền cọc theo chính sách cơ sở; phần còn lại thanh toán tại quầy sau khi chơi xong.';
    if ($('#cd')) $('#cd').textContent = '00:00';
    return;
  }
  const totalVnd = activeHold.totalVnd;
  const depositVnd = activeHold.depositVnd;
  const pct = activeHold.depositPercent ?? 30;
  const isFullPrepayRequired = pct >= 100 || (totalVnd > 0 && depositVnd >= totalVnd);
  const payNow = depositVnd;
  if ($('#coPayNow')) $('#coPayNow').textContent = payNow.toLocaleString('vi-VN') + 'đ';
  if ($('#coRemaining')) $('#coRemaining').textContent = Math.max(0, totalVnd - payNow).toLocaleString('vi-VN') + 'đ';
  [['coMethodEwallet', checkoutMethod === 'EWALLET'], ['coMethodTransfer', checkoutMethod === 'TRANSFER']].forEach(([id, on]) => {
    if ($('#' + id)) $('#' + id).classList.toggle('on', on);
  });
  const slots = Array.isArray(activeHold.slotStarts) ? activeHold.slotStarts : [];

  if ($('#coBookingCode')) $('#coBookingCode').textContent = activeHold.bookingCode || 'Đang giữ chỗ';
  const fac = typeof facilitiesData !== 'undefined' ? facilitiesData.find(x => x.id === activeHold.facilityId) : null;
  if ($('#coFacility')) $('#coFacility').textContent = fac ? `${fac.name} (${fac.id})` : (activeHold.facilityId || '');
  if ($('#coCourt')) $('#coCourt').textContent = `Sân: ${activeHold.courtId}${activeHold.courtName ? ' · ' + activeHold.courtName : ''}`;
  const holdStep = detectStepMinutesFromSlots(slots, schedSlotMinutes || 30);
  if ($('#coDateSlots')) $('#coDateSlots').textContent = `Ngày: ${activeHold.bookingDate} · ${formatSlotRangeLabel(slots, holdStep)}`;
  if ($('#coPayModeAmount')) $('#coPayModeAmount').textContent = depositVnd.toLocaleString('vi-VN') + 'đ';
  if ($('#coPayPolicyBox')) {
    $('#coPayPolicyBox').className = isFullPrepayRequired
      ? 'mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs space-y-1'
      : 'mt-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs space-y-1';
  }
  if ($('#coPayModeTitle')) {
    $('#coPayModeTitle').textContent = isFullPrepayRequired
      ? 'Yêu cầu thanh toán trước 100% giá trị đơn'
      : `Đặt cọc giữ sân theo chính sách (${pct}%)`;
    $('#coPayModeTitle').className = isFullPrepayRequired ? 'font-bold text-amber-900' : 'font-bold text-emerald-900';
  }
  if ($('#coPayModeHint')) {
    $('#coPayModeHint').textContent = isFullPrepayRequired
      ? 'Tài khoản của bạn đang áp dụng yêu cầu thanh toán trước 100% do lịch sử không đến (No-Show).'
      : `Đặt sân trực tuyến chỉ cần đóng cọc ${pct}%. Phần còn lại (${Math.max(0, totalVnd - payNow).toLocaleString('vi-VN')}đ) thanh toán tại quầy sau khi chơi xong.`;
    $('#coPayModeHint').className = isFullPrepayRequired ? 'text-amber-800 leading-relaxed' : 'text-emerald-800/90 leading-relaxed';
  }
  if ($('#coTotal')) $('#coTotal').textContent = totalVnd.toLocaleString('vi-VN') + 'đ';
  if ($('#coDepositLabel')) $('#coDepositLabel').textContent = isFullPrepayRequired ? 'Thanh toán trước (100%)' : `Tiền cọc (${pct}%)`;
  if ($('#coDeposit')) $('#coDeposit').textContent = depositVnd.toLocaleString('vi-VN') + 'đ';

  if ($('#coLines')) {
    $('#coLines').innerHTML = slots.map(s => {
      const nextTime = addMinutesToSlot(s, holdStep);
      const price = activeHold.priceLines?.find(line => line.slot === s)?.priceVnd;
      return `<div class="flex justify-between"><span>Khung ${s} – ${nextTime}</span><span>${Number.isSafeInteger(price) && price >= 0 ? price.toLocaleString('vi-VN') + 'đ' : '—'}</span></div>`;
    }).join('');
  }
  if (typeof renderDynamicVietQr === 'function') {
    renderDynamicVietQr('coVietQrBox', payNow, activeHold.bookingCode || activeHold.bookingId || 'PLAYCOURT', 'Quét mã bằng app ngân hàng để chuyển khoản đặt cọc');
  }
}

function startCd() {
  clearInterval(tm);
  if (!activeHold) return;
  const tick = () => {
    const s = getRemainingHoldSeconds();
    const formatted = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    if ($('#cd')) $('#cd').textContent = formatted;
    if ($('#activeHoldBannerTimer')) $('#activeHoldBannerTimer').textContent = formatted;
    if (s <= 0) {
      clearInterval(tm);
      const wasOnCheckout = (location.hash.slice(1) || '') === 'checkout';
      saveActiveHold(null);
      loadFacilitySchedules();
      if (wasOnCheckout) {
        sbToast('Phiên giữ chỗ 5 phút đã hết hạn. Vui lòng chọn lại khung giờ trống.', {
          type: 'warning',
          title: 'Hết thời gian giữ chỗ',
          duration: 6000
        });
        go('schedule');
      }
    }
  };
  tick();
  if (activeHold) tm = setInterval(tick, 1000);
}

/**
 * UC11: Gọi API thật POST /api/v1/bookings (Cassandra LWT + Thanh toán cọc + Stream Event).
 */
async function confirmBookingSuccess() {
  clearInterval(tm);
  if (!isUsableHold(activeHold)) {
    saveActiveHold(null);
    sbToast('Không có phiên giữ chỗ đang hoạt động. Vui lòng chọn lại khung giờ.', {
      type: 'warning',
      title: 'Phiên giữ chỗ không hợp lệ'
    });
    go('schedule');
    return;
  }

  try {
    const note = $('#coNote') ? $('#coNote').value.trim() : '';
    const amountVnd = activeHold.depositVnd;
    const res = await fetch('/api/v1/payments', {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({
        holdId: activeHold.holdId,
        type: 'DEPOSIT',
        method: checkoutMethod || 'TRANSFER',
        amountVnd,
        idempotencyKey: 'PAY-' + activeHold.holdId
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      if (body.code === 'HOLD_EXPIRED') saveActiveHold(null);
      else startCd();
      sbToast(body.message || 'Không thể xác nhận thanh toán. Vui lòng thử lại.', {
        type: 'error',
        title: 'Xác nhận đặt sân thất bại'
      });
      loadFacilitySchedules();
      go('schedule');
      return;
    }

    const pay = body.data;
    saveActiveHold(null);
    if ($('#coNote')) $('#coNote').value = '';
    const methodLabel = pay.method === 'TRANSFER' ? 'Chuyển khoản' : pay.method === 'EWALLET' ? 'Ví điện tử' : (pay.method || 'Thanh toán');
    sbToast(
      `Mã đơn: ${pay.bookingCode}\nĐã thanh toán (${methodLabel}): ${(pay.amountVnd || 0).toLocaleString('vi-VN')}đ${note ? '\nGhi chú: ' + note : ''}`,
      { type: 'success', title: 'Đặt sân thành công', duration: 6500 }
    );
    await loadMyBookings();
    go('bookings');
  } catch (err) {
    startCd();
    sbToast('Không kết nối được máy chủ khi xác nhận thanh toán. Vui lòng thử lại.', {
      type: 'error',
      title: 'Lỗi kết nối'
    });
  }
}

/**
 * UC10: Hủy phiên giữ chỗ hiện tại (DELETE /api/v1/holds/{holdId}).
 */
async function cancelHoldAndBack() {
  clearInterval(tm);
  if (activeHold && activeHold.holdId) {
    try {
      await fetch(`/api/v1/holds/${encodeURIComponent(activeHold.holdId)}`, {
        method: 'DELETE',
        headers: getBookingHeaders()
      });
    } catch (err) {
      console.warn('Lỗi hủy hold:', err.message);
    }
    saveActiveHold(null);
  }
  await loadFacilitySchedules();
  go('schedule');
}

let myBookingsData = [];
let myBookingsFilter = 'ALL';
let myBookingsLoadState = 'idle';
let myBookingsRequest = 0;
let myBookingDetailRequest = 0;
const bookingStatusLabels = {
  HELD: 'Đang giữ chỗ', CONFIRMED: 'Đã xác nhận', CHECKED_IN: 'Đã nhận sân',
  COMPLETED: 'Hoàn thành', CANCELED: 'Đã hủy', NO_SHOW: 'Không đến', EXPIRED: 'Hết hạn'
};
const bookingMoney = value => Number.isFinite(value) && value >= 0 ? value.toLocaleString('vi-VN') + 'đ' : '—';
function bookingElement(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
function clearMyBookingsSession() {
  myBookingsRequest++;
  myBookingDetailRequest++;
  myBookingsData = [];
  myBookingsLoadState = 'unauthenticated';
  renderMyBookings();
  const detail = $('#eventModalBody');
  if (detail) detail.replaceChildren(bookingElement('p', 'Đăng nhập để xem thông tin đơn đặt sân.'));
}
window.addEventListener('sb-session-expired', clearMyBookingsSession);

async function loadMyBookings(filter = myBookingsFilter) {
  myBookingsFilter = filter;
  if (!localStorage.getItem('sb_token')) { clearMyBookingsSession(); return; }
  const request = ++myBookingsRequest;
  myBookingsData = [];
  myBookingsLoadState = 'loading';
  renderMyBookings();
  try {
    const res = await fetch('/api/v1/bookings/me', { headers: getBookingHeaders(), cache: 'no-store' });
    if (request !== myBookingsRequest) return;
    if (res.status === 401) { clearMyBookingsSession(); return; }
    const body = await res.json();
    if (!res.ok || !body.success || !Array.isArray(body.data)) throw new Error('Invalid booking response');
    const records = body.data.map(b => ({
      ...b, court: `${b.courtId || 'Chưa có thông tin sân'}${b.sportCode ? ' (' + b.sportCode + ')' : ''}`,
      date: b.bookingDate || '—', slots: Array.isArray(b.slotStarts) ? b.slotStarts.join(', ') : '—', review: null
    }));
    const completed = records.filter(b => b.status === 'COMPLETED' && b.courtId);
    await Promise.all([...new Set(completed.map(b => b.courtId))].map(async courtId => {
      try {
        const response = await fetch(`/api/v1/courts/${encodeURIComponent(courtId)}/reviews`);
        const result = await response.json();
        if (response.ok && result.success && Array.isArray(result.data)) {
          result.data.forEach(review => {
            const booking = completed.find(item => item.id === review.bookingId);
            if (booking) booking.review = review;
          });
        }
      } catch (err) { console.warn('Không thể tải đánh giá sân:', err.message); }
    }));
    if (request !== myBookingsRequest) return;
    myBookingsData = records;
    myBookingsLoadState = 'ready';
  } catch (err) {
    if (request !== myBookingsRequest) return;
    myBookingsData = [];
    myBookingsLoadState = 'error';
  }
  renderMyBookings();
}

/**
 * UC12: Hủy đơn đặt sân qua hộp thoại xác nhận trong ứng dụng (POST /api/v1/bookings/{id}/cancel).
 */
async function cancelMyBooking(bookingId) {
  const booking = myBookingsData.find(item => item.id === bookingId);
  const details = booking ? [
    ['Mã đơn', booking.code || '—'],
    ['Sân', booking.court || booking.courtId || '—'],
    ['Thời gian', `${booking.date || '—'} · ${booking.slots || '—'}`],
    ['Đã thanh toán', bookingMoney(booking.paidVnd)]
  ] : [];

  const result = await sbPrompt({
    title: 'Xác nhận hủy đơn đặt sân',
    message: 'Khung giờ đã đặt sẽ được mở lại cho người chơi khác ngay sau khi hủy.',
    details,
    note: 'Tỷ lệ hoàn tiền cọc được tính tự động theo chính sách đã lưu khi bạn đặt đơn.',
    fields: [{
      name: 'reason',
      label: 'Lý do hủy (không bắt buộc)',
      placeholder: 'VD: Bận việc đột xuất, đổi kế hoạch…'
    }],
    confirmText: 'Xác nhận hủy đơn',
    cancelText: 'Giữ lại đơn',
    danger: true
  });
  if (!result) return;

  try {
    const res = await fetch(`/api/v1/bookings/${encodeURIComponent(bookingId)}/cancel`, {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({ reason: result.reason || 'Khách hàng hủy trên cổng web' })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể hủy đơn lúc này. Vui lòng thử lại.', {
        type: 'error',
        title: 'Hủy đơn thất bại'
      });
      return;
    }
    const d = body.data;
    sbToast(
      `Mã đơn: ${d.bookingCode}\nHoàn cọc ${d.refundPercent}% (${(d.refundVnd || 0).toLocaleString('vi-VN')}đ) theo chính sách của đơn.`,
      { type: 'success', title: 'Đã hủy đơn đặt sân', duration: 6500 }
    );
    await loadMyBookings();
    loadFacilitySchedules();
  } catch (err) {
    sbToast('Không kết nối được máy chủ khi hủy đơn. Vui lòng thử lại.', {
      type: 'error',
      title: 'Lỗi kết nối'
    });
  }
}

/**
 * UC12: Đổi lịch thi đấu trực quan — chọn sân, ngày và khung giờ trống thật từ lịch sân.
 */
const rescheduleState = {
  booking: null,
  courtId: '',
  day: '',
  quickStart: '',
  slotMinutes: 30,
  slots: [],
  selectedSlots: new Set(),
  additionalDepositVnd: 0,
  newDepositVnd: 0,
  newTotalVnd: 0,
  requestId: 0,
  submitting: false
};

function formatShortViDate(iso) {
  const d = parseIsoDateLocal(iso);
  const labels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return { dow: labels[d.getDay()], dm: `${dd}/${mm}`, isWeekend: d.getDay() === 0 || d.getDay() === 6 };
}

function setRescheduleStatus(msg = '') {
  const el = $('#rsStatus');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function closeRescheduleModal() {
  if (rescheduleState.submitting) return;
  rescheduleState.requestId++;
  rescheduleState.booking = null;
  rescheduleState.selectedSlots.clear();
  setRescheduleStatus('');
  closeModal('rescheduleModal');
}

function renderRescheduleQuickDays() {
  const el = $('#rsQuickDays');
  if (!el) return;
  const bounds = getBookingDateBounds();
  const base = parseIsoDateLocal(rescheduleState.quickStart || bounds.min);
  const items = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    const iso = formatLocalIsoDate(d);
    const outOfRange = iso < bounds.min || iso > bounds.max;
    const isSelected = iso === rescheduleState.day;
    const isToday = iso === bounds.min;
    const { dow, dm, isWeekend } = formatShortViDate(iso);
    const cls = isSelected
      ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
      : isWeekend
        ? 'bg-amber-50/70 border-amber-200 text-slate-700 hover:border-emerald-500'
        : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-500';
    items.push({ iso, outOfRange, isSelected, isToday, dow, dm, cls });
  }

  el.replaceChildren();
  items.forEach(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.disabled = item.outOfRange;
    btn.className = `flex flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${item.cls}`;
    const dowEl = bookingElement('span', item.isToday ? 'Hôm nay' : item.dow, `text-[10px] font-semibold ${item.isSelected ? 'text-emerald-100' : 'text-slate-400'}`);
    const dmEl = bookingElement('span', item.dm, 'text-xs font-bold tabular-nums mt-0.5');
    btn.append(dowEl, dmEl);
    btn.addEventListener('click', () => {
      if (item.outOfRange) return;
      rescheduleState.day = item.iso;
      if ($('#rsDate')) $('#rsDate').value = item.iso;
      rescheduleState.selectedSlots.clear();
      setRescheduleStatus('');
      renderRescheduleQuickDays();
      loadRescheduleSlots();
    });
    el.appendChild(btn);
  });

  const prevBtn = $('#rsPrevDays');
  const nextBtn = $('#rsNextDays');
  const lastInStrip = items[items.length - 1]?.iso || bounds.max;
  if (prevBtn) prevBtn.disabled = (rescheduleState.quickStart || bounds.min) <= bounds.min;
  if (nextBtn) nextBtn.disabled = lastInStrip >= bounds.max;
}

function clampRescheduleQuickStart(targetIso) {
  const bounds = getBookingDateBounds();
  const maxStartDate = parseIsoDateLocal(bounds.max);
  maxStartDate.setDate(maxStartDate.getDate() - 6);
  const maxStart = formatLocalIsoDate(maxStartDate);
  let start = targetIso || bounds.min;
  if (start < bounds.min) start = bounds.min;
  if (maxStart >= bounds.min && start > maxStart) start = maxStart;
  return start;
}

function shiftRescheduleDays(deltaDays) {
  const bounds = getBookingDateBounds();
  const base = parseIsoDateLocal(rescheduleState.quickStart || bounds.min);
  base.setDate(base.getDate() + deltaDays);
  rescheduleState.quickStart = clampRescheduleQuickStart(formatLocalIsoDate(base));
  renderRescheduleQuickDays();
}

function renderRescheduleSummary() {
  const b = rescheduleState.booking;
  const chosen = [...rescheduleState.selectedSlots].sort();
  const slotsTextEl = $('#rsSelectedSlotsText');
  const newTotalEl = $('#rsNewTotal');
  const newDepositLabelEl = $('#rsNewDepositLabel');
  const newDepositEl = $('#rsNewDeposit');
  const carriedEl = $('#rsCarriedPaid');
  const extraDepEl = $('#rsAdditionalDeposit');
  const remEl = $('#rsEstimatedRemaining');
  const extraPayBox = $('#rsExtraPayBox');
  const extraPayHint = $('#rsExtraPayHint');
  const extraPayBadge = $('#rsExtraPayBadge');
  const submitBtn = $('#rsSubmitBtn');

  const carriedPaid = Number(b?.paidVnd || 0);
  const depositPct = Number(b?.depositPercent) > 0
    ? Number(b.depositPercent)
    : (Number(b?.totalVnd) > 0 && Number(b?.depositVnd) >= Number(b?.totalVnd) ? 100 : 30);
  if (carriedEl) carriedEl.textContent = bookingMoney(carriedPaid);
  if (newDepositLabelEl) newDepositLabelEl.textContent = `Cọc mới (${depositPct}%):`;

  if (!chosen.length) {
    rescheduleState.newTotalVnd = 0;
    rescheduleState.newDepositVnd = 0;
    rescheduleState.additionalDepositVnd = 0;
    if (slotsTextEl) slotsTextEl.textContent = 'Chưa chọn khung giờ';
    if (newTotalEl) newTotalEl.textContent = '—';
    if (newDepositEl) newDepositEl.textContent = '—';
    if (extraDepEl) extraDepEl.textContent = '—';
    if (remEl) remEl.textContent = '—';
    if (extraPayBox) extraPayBox.classList.add('hidden');
    if (submitBtn) {
      submitBtn.textContent = 'Xác nhận đổi lịch';
      submitBtn.disabled = true;
    }
    return;
  }

  const rsStep = rescheduleState.slotMinutes || detectStepMinutesFromSlots(chosen, 30);
  const slotLabel = formatSlotRangeLabel(chosen, rsStep);
  const newTotal = chosen.reduce((sum, slotStart) => {
    const item = rescheduleState.slots.find(x => x.slotStart === slotStart);
    return sum + (Number(item?.priceVnd) || 0);
  }, 0);
  const newDeposit = Math.round(newTotal * (depositPct / 100));
  const additionalDeposit = Math.max(0, newDeposit - carriedPaid);
  const remainingAtCounter = Math.max(0, newTotal - (carriedPaid + additionalDeposit));

  rescheduleState.newTotalVnd = newTotal;
  rescheduleState.newDepositVnd = newDeposit;
  rescheduleState.additionalDepositVnd = additionalDeposit;

  if (slotsTextEl) slotsTextEl.textContent = `${rescheduleState.day} · ${slotLabel}`;
  if (newTotalEl) newTotalEl.textContent = bookingMoney(newTotal);
  if (newDepositEl) newDepositEl.textContent = bookingMoney(newDeposit);
  if (extraDepEl) {
    extraDepEl.textContent = additionalDeposit > 0 ? bookingMoney(additionalDeposit) : '0đ (Không cần đóng thêm)';
    extraDepEl.className = additionalDeposit > 0 ? 'font-extrabold text-amber-700' : 'font-semibold text-emerald-700';
  }
  if (remEl) remEl.textContent = bookingMoney(remainingAtCounter);

  if (extraPayBox) {
    if (additionalDeposit > 0) {
      extraPayBox.classList.remove('hidden');
      if (extraPayBadge) extraPayBadge.textContent = `+${bookingMoney(additionalDeposit)}`;
      if (extraPayHint) {
        extraPayHint.textContent = `Khung giờ mới có giá ${bookingMoney(newTotal)}, yêu cầu cọc ${depositPct}% (${bookingMoney(newDeposit)}). Bạn đã đóng ${bookingMoney(carriedPaid)}, cần đóng bổ sung ${bookingMoney(additionalDeposit)} để hoàn tất đổi lịch.`;
      }
      if (typeof renderDynamicVietQr === 'function') {
        renderDynamicVietQr(
          'rsVietQrBox',
          additionalDeposit,
          `DOILICH-${b?.code || b?.id || 'PLAYCOURT'}`,
          'Quét mã bằng app ngân hàng để đóng bổ sung tiền cọc đổi lịch'
        );
      }
    } else {
      extraPayBox.classList.add('hidden');
    }
  }

  const oldSameCourtDay = Boolean(b && b.courtId === rescheduleState.courtId && b.bookingDate === rescheduleState.day);
  const oldSlotSet = new Set(Array.isArray(b?.slotStarts) ? b.slotStarts : []);
  const isIdenticalToOld = oldSameCourtDay
    && chosen.length === oldSlotSet.size
    && chosen.every(s => oldSlotSet.has(s));

  const valid30 = rsStep !== 30 || (chosen.length >= 2 && areSlotsContiguous(chosen, 30));
  if (submitBtn) {
    submitBtn.disabled = rescheduleState.submitting || !valid30 || isIdenticalToOld;
    if (!rescheduleState.submitting) {
      submitBtn.textContent = additionalDeposit > 0
        ? `Đóng thêm ${bookingMoney(additionalDeposit)} & Đổi lịch`
        : 'Xác nhận đổi lịch';
    }
  }
  if (!valid30) {
    setRescheduleStatus('Vui lòng chọn ít nhất 2 khung 30 phút liên tiếp (tối thiểu 60 phút, VD: 60p, 90p hoặc 120p).');
  } else if (isIdenticalToOld) {
    setRescheduleStatus('Bạn đang chọn trùng hoàn toàn với lịch hiện tại. Hãy bấm thêm khung phía sau để tăng thời lượng hoặc chọn khung khác để dời giờ.');
  } else {
    setRescheduleStatus('');
  }
}

function isRescheduleSlotSelectable(item, oldSameCourtDay, oldSlots) {
  if (!item) return false;
  if (!isBookableSlot(rescheduleState.day, item.slotStart)) return false;
  const st = (item.status || 'FREE').toUpperCase();
  if (st === 'FREE') return true;
  const isOld = oldSameCourtDay && oldSlots.has(item.slotStart);
  return isOld && st !== 'MAINTENANCE' && st !== 'EVENT_LOCKED' && st !== 'PLAYING';
}

function renderRescheduleSlotGrid() {
  const gridEl = $('#rsSlotGrid');
  if (!gridEl) return;
  gridEl.replaceChildren();

  const b = rescheduleState.booking;
  const oldSameCourtDay = Boolean(b && b.courtId === rescheduleState.courtId && b.bookingDate === rescheduleState.day);
  const oldSlots = new Set(Array.isArray(b?.slotStarts) ? b.slotStarts : []);

  rescheduleState.slots.forEach(item => {
    const slotStart = item.slotStart;
    const slotEnd = item.slotEnd || addMinutesToSlot(slotStart, rescheduleState.slotMinutes || 30);
    const rawStatus = (item.status || 'FREE').toUpperCase();
    const isOwnOldSlot = oldSameCourtDay && oldSlots.has(slotStart);
    const expired = !isBookableSlot(rescheduleState.day, slotStart);
    const isSelected = rescheduleState.selectedSlots.has(slotStart);

    const btn = document.createElement('button');
    btn.type = 'button';

    let badgeText = '';
    let disabled = false;
    let cls = '';

    if (rawStatus === 'PLAYING') {
      disabled = true;
      badgeText = 'Đang chơi';
      cls = 'border-sky-300 bg-sky-100/80 text-sky-800 font-semibold cursor-not-allowed';
    } else if (expired) {
      disabled = true;
      badgeText = 'Hết hạn';
      cls = 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed';
    } else if (rawStatus === 'MAINTENANCE') {
      disabled = true;
      badgeText = 'Bảo trì';
      cls = 'border-slate-200 bg-slate-100 text-slate-400 line-through cursor-not-allowed';
    } else if (rawStatus === 'EVENT_LOCKED') {
      disabled = true;
      badgeText = 'Sự kiện';
      cls = 'border-indigo-200 bg-indigo-50 text-indigo-700 cursor-not-allowed';
    } else if (isOwnOldSlot) {
      // Cho phép chọn lại các khung thuộc chính đơn cũ để dời giờ (VD: 06:00-07:00 -> 06:30-07:30) hoặc tăng thời lượng (06:00-08:00)
      disabled = false;
      if (isSelected) {
        badgeText = item.priceVnd ? `${Math.round(item.priceVnd / 1000)}k · Giữ lại` : 'Đơn cũ · Đã chọn';
        cls = 'border-emerald-600 bg-emerald-600 text-white shadow-sm cursor-pointer';
      } else {
        badgeText = item.priceVnd ? `${Math.round(item.priceVnd / 1000)}k · Đơn cũ` : 'Đơn cũ';
        cls = 'border-sky-300 bg-sky-50 text-sky-800 hover:border-emerald-500 hover:bg-emerald-50/70 cursor-pointer';
      }
    } else if (rawStatus === 'BOOKED') {
      disabled = true;
      badgeText = 'Đã đặt';
      cls = 'border-rose-200 bg-rose-50 text-rose-600 cursor-not-allowed';
    } else if (rawStatus === 'CHILD_BUSY') {
      disabled = true;
      badgeText = 'Bận';
      cls = 'border-orange-200 bg-orange-50 text-orange-700 cursor-not-allowed';
    } else if (rawStatus === 'HELD') {
      disabled = true;
      badgeText = 'Đang giữ';
      cls = 'border-amber-300 bg-amber-50 text-amber-700 cursor-not-allowed';
    } else if (isSelected) {
      badgeText = item.priceVnd ? `${Math.round(item.priceVnd / 1000)}k · Đã chọn` : 'Đã chọn';
      cls = 'border-emerald-600 bg-emerald-600 text-white shadow-sm cursor-pointer';
    } else {
      badgeText = item.priceVnd ? `${Math.round(item.priceVnd / 1000)}k` : 'Trống';
      cls = 'border-slate-200 bg-white text-slate-700 hover:border-emerald-500 hover:bg-emerald-50/50 cursor-pointer';
    }

    btn.disabled = disabled;
    btn.className = `flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center transition ${cls}`;
    btn.append(
      bookingElement('span', `${slotStart}–${slotEnd}`, 'text-xs font-bold tabular-nums leading-tight'),
      bookingElement('span', badgeText, `mt-0.5 text-[11px] font-semibold ${isSelected ? 'text-emerald-100' : 'opacity-85'}`)
    );

    if (!disabled) {
      btn.addEventListener('click', () => {
        const rsStep = rescheduleState.slotMinutes === 60 ? 60 : 30;
        const rsCols = rescheduleState.slots.map(x => x.slotStart);
        const slotByStart = new Map(rescheduleState.slots.map(x => [x.slotStart, x]));
        const result = computeChainedSlotRange({
          cols: rsCols,
          step: rsStep,
          currentSlots: [...rescheduleState.selectedSlots].sort(),
          clickedSlot: slotStart,
          defaultMinutes: 60,
          isFree: s => isRescheduleSlotSelectable(slotByStart.get(s), oldSameCourtDay, oldSlots)
        });
        if (!result.ok) {
          setRescheduleStatus(result.message);
          return;
        }
        rescheduleState.selectedSlots.clear();
        result.slots.forEach(s => rescheduleState.selectedSlots.add(s));
        setRescheduleStatus('');
        renderRescheduleSlotGrid();
        renderRescheduleSummary();
      });
    }
    gridEl.appendChild(btn);
  });

  renderRescheduleSummary();
}

async function loadRescheduleSlots() {
  const gridEl = $('#rsSlotGrid');
  if (!gridEl || !rescheduleState.courtId || !rescheduleState.day) return;
  const reqId = ++rescheduleState.requestId;
  rescheduleState.slots = [];
  gridEl.replaceChildren(
    bookingElement('div', 'Đang tải khung giờ trống của sân…', 'col-span-full py-8 text-center text-xs text-slate-500')
  );
  renderRescheduleSummary();

  try {
    const res = await fetch(
      `/api/v1/courts/${encodeURIComponent(rescheduleState.courtId)}/schedule?day=${encodeURIComponent(rescheduleState.day)}`,
      { headers: getBookingHeaders(), cache: 'no-store' }
    );
    if (reqId !== rescheduleState.requestId) return;
    const body = await res.json();
    if (!res.ok || !body.success || !Array.isArray(body.data?.slots)) {
      throw new Error(body.message || 'Không tải được lịch sân.');
    }
    rescheduleState.slots = body.data.slots;
    if (body.data.slotMinutes === 30 || body.data.slotMinutes === 60) {
      rescheduleState.slotMinutes = body.data.slotMinutes;
    } else {
      rescheduleState.slotMinutes = detectStepMinutesFromSlots(body.data.slots.map(s => s.slotStart), 30);
    }
    // Bỏ những khung giờ vừa chọn nếu không còn khả dụng hoặc đã qua giờ (vẫn giữ nếu thuộc chính đơn cũ)
    const oldB = rescheduleState.booking;
    const sameCourtDay = Boolean(oldB && oldB.courtId === rescheduleState.courtId && oldB.bookingDate === rescheduleState.day);
    const oldSet = new Set(Array.isArray(oldB?.slotStarts) ? oldB.slotStarts : []);
    [...rescheduleState.selectedSlots].forEach(slotStart => {
      const found = rescheduleState.slots.find(s => s.slotStart === slotStart);
      if (!isRescheduleSlotSelectable(found, sameCourtDay, oldSet)) {
        rescheduleState.selectedSlots.delete(slotStart);
      }
    });
    renderRescheduleSlotGrid();
  } catch (err) {
    if (reqId !== rescheduleState.requestId) return;
    gridEl.replaceChildren();
    const wrap = bookingElement('div', '', 'col-span-full py-6 text-center space-y-2');
    wrap.append(bookingElement('p', err.message || 'Không tải được lịch trống của sân.', 'text-xs text-rose-600'));
    const retry = bookingElement('button', 'Tải lại lịch sân', 'btn2 !py-1.5 text-xs');
    retry.type = 'button';
    retry.addEventListener('click', loadRescheduleSlots);
    wrap.append(retry);
    gridEl.appendChild(wrap);
  }
}

function onRescheduleFilterChange() {
  const courtSel = $('#rsCourt');
  if (courtSel) rescheduleState.courtId = courtSel.value;
  rescheduleState.selectedSlots.clear();
  setRescheduleStatus('');
  loadRescheduleSlots();
}

function onRescheduleDateInput() {
  const dateInput = $('#rsDate');
  if (!dateInput) return;
  const val = dateInput.value;
  if (!isScheduleDayAllowed(val)) {
    setRescheduleStatus('Chỉ được đổi lịch từ hôm nay đến tối đa 30 ngày tiếp theo.');
    dateInput.value = rescheduleState.day;
    return;
  }
  rescheduleState.day = val;
  rescheduleState.quickStart = clampRescheduleQuickStart(val);
  rescheduleState.selectedSlots.clear();
  setRescheduleStatus('');
  renderRescheduleQuickDays();
  loadRescheduleSlots();
}

async function rescheduleMyBooking(bookingId, defaultDate) {
  const booking = myBookingsData.find(item => item.id === bookingId);
  if (booking?.facilityId && typeof loadFacilityCourtsFromApi === 'function') {
    await loadFacilityCourtsFromApi(booking.facilityId);
  }
  if (!booking) {
    sbToast('Không tìm thấy thông tin đơn đặt sân để đổi lịch.', { type: 'error' });
    return;
  }

  const bounds = getBookingDateBounds();
  let initialDay = defaultDate || booking.bookingDate || bounds.min;
  if (!isScheduleDayAllowed(initialDay)) initialDay = bounds.min;

  rescheduleState.booking = booking;
  rescheduleState.courtId = booking.courtId;
  rescheduleState.day = initialDay;
  rescheduleState.quickStart = clampRescheduleQuickStart(initialDay);
  rescheduleState.selectedSlots.clear();
  rescheduleState.submitting = false;

  const infoEl = $('#rsCurrentInfo');
  if (infoEl) {
    infoEl.replaceChildren();
    const row1 = bookingElement('div', '', 'flex flex-wrap items-center justify-between gap-2');
    row1.append(
      bookingElement('span', `Đơn hiện tại: ${booking.code || booking.id}`, 'font-bold text-slate-800'),
      bookingElement('span', `Đã thanh toán: ${bookingMoney(booking.paidVnd)}`, 'font-semibold text-emerald-700')
    );
    const row2 = bookingElement(
      'div',
      `Sân ${booking.courtId || '—'} · Ngày ${booking.bookingDate || '—'} · Khung cũ: ${(booking.slotStarts || []).join(', ') || '—'}`,
      'text-slate-600'
    );
    infoEl.append(row1, row2);
  }

  const courtSelect = $('#rsCourt');
  if (courtSelect) {
    courtSelect.replaceChildren();
    const sameSportCourts = (typeof allCourts !== 'undefined' ? allCourts : [])
      .filter(c => !booking.sportCode || c.sport === booking.sportCode);
    const list = sameSportCourts.length ? sameSportCourts : [{ id: booking.courtId, name: booking.courtId, fac: booking.facilityId || '' }];
    if (!list.some(c => c.id === booking.courtId)) {
      list.unshift({ id: booking.courtId, name: booking.courtId, fac: booking.facilityId || '' });
    }
    list.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name && c.name !== c.id
        ? `${c.id} · ${c.name}${c.id === booking.courtId ? ' (Sân hiện tại)' : ''}`
        : `${c.id}${c.id === booking.courtId ? ' (Sân hiện tại)' : ''}`;
      courtSelect.appendChild(opt);
    });
    courtSelect.value = booking.courtId;
  }

  const dateInput = $('#rsDate');
  if (dateInput) {
    dateInput.min = bounds.min;
    dateInput.max = bounds.max;
    dateInput.value = initialDay;
  }
  if ($('#rsReason')) $('#rsReason').value = '';
  setRescheduleStatus('');
  if ($('#rsSubmitBtn')) {
    $('#rsSubmitBtn').textContent = 'Xác nhận đổi lịch';
    $('#rsSubmitBtn').disabled = true;
  }

  renderRescheduleQuickDays();
  openModal('rescheduleModal');
  if (window.lucide) lucide.createIcons();
  await loadRescheduleSlots();
}

async function submitRescheduleBooking() {
  if (rescheduleState.submitting || !rescheduleState.booking) return;
  const newSlotStarts = [...rescheduleState.selectedSlots].sort();
  if (!newSlotStarts.length) {
    setRescheduleStatus('Vui lòng chọn ít nhất 1 khung giờ trống.');
    return;
  }
  if (!newSlotStarts.every(slot => isBookableSlot(rescheduleState.day, slot))) {
    setRescheduleStatus('Có khung giờ đã bắt đầu hoặc vượt quá 30 ngày. Vui lòng chọn lại.');
    renderRescheduleSlotGrid();
    return;
  }

  rescheduleState.submitting = true;
  const submitBtn = $('#rsSubmitBtn');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang đổi lịch…';
  }
  setRescheduleStatus('');

  try {
    const reason = ($('#rsReason')?.value || '').trim() || 'Khách hàng đổi lịch trên cổng web';
    const additionalPaidVnd = Math.max(0, Number(rescheduleState.additionalDepositVnd || 0));
    const paymentMethod = $('#rsPayMethod')?.value || 'TRANSFER';
    const res = await fetch(`/api/v1/bookings/${encodeURIComponent(rescheduleState.booking.id)}/reschedule`, {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({
        newCourtId: rescheduleState.courtId,
        newBookingDate: rescheduleState.day,
        newSlotStarts,
        reason,
        additionalPaidVnd,
        paymentMethod
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      setRescheduleStatus(body.message || 'Không thể đổi lịch. Đơn cũ của bạn vẫn được giữ nguyên.');
      await loadRescheduleSlots();
      return;
    }
    const nb = body.data;
    rescheduleState.submitting = false;
    closeRescheduleModal();
    const extraLine = additionalPaidVnd > 0 ? `\nĐã đóng bổ sung tiền cọc: ${bookingMoney(additionalPaidVnd)}` : '';
    sbToast(
      `Mã đơn mới: ${nb.code}\nSân ${nb.courtId} · Ngày ${nb.bookingDate} · Khung: ${(nb.slotStarts || []).join(', ')}${extraLine}`,
      { type: 'success', title: 'Đổi lịch thi đấu thành công', duration: 6500 }
    );
    await loadMyBookings();
    loadFacilitySchedules();
  } catch (err) {
    setRescheduleStatus('Không kết nối được máy chủ. Vui lòng thử lại.');
  } finally {
    rescheduleState.submitting = false;
    if (submitBtn) {
      submitBtn.textContent = rescheduleState.additionalDepositVnd > 0
        ? `Đóng thêm ${bookingMoney(rescheduleState.additionalDepositVnd)} & Đổi lịch`
        : 'Xác nhận đổi lịch';
      submitBtn.disabled = !rescheduleState.selectedSlots.size;
    }
  }
}

function renderMyBookings(filter = myBookingsFilter) {
  const el = $('#myBookingList');
  if (!el) return;
  el.replaceChildren();
  el.setAttribute('aria-busy', String(myBookingsLoadState === 'loading'));
  if (myBookingsLoadState === 'unauthenticated' || !localStorage.getItem('sb_token')) {
    el.append(bookingElement('p', 'Đăng nhập để xem đơn đặt sân của bạn.', 'card text-sm text-slate-600'));
    const link = bookingElement('a', 'Đăng nhập', 'btn');
    link.href = '/login';
    el.append(link);
    return;
  }
  if (myBookingsLoadState === 'idle' || myBookingsLoadState === 'loading') {
    el.append(bookingElement('p', 'Đang tải đơn đặt sân…', 'card text-sm text-slate-500'));
    return;
  }
  if (myBookingsLoadState === 'error') {
    el.append(bookingElement('p', 'Không tải được đơn đặt sân. Vui lòng thử lại.', 'card text-sm text-rose-600'));
    const retry = bookingElement('button', 'Thử lại', 'btn2');
    retry.type = 'button';
    retry.addEventListener('click', () => loadMyBookings());
    el.append(retry);
    return;
  }
  const list = myBookingsData.filter(b => filter === 'ALL' || b.status === filter);
  if (!list.length) {
    el.append(bookingElement('p', myBookingsData.length ? 'Không có đơn ở trạng thái đã chọn.' : 'Chưa có đơn đặt sân.', 'card text-sm text-slate-500'));
    return;
  }
  const nowMs = Date.now();
  list.forEach(b => {
    const card = bookingElement('article', '', 'card flex flex-wrap items-center justify-between gap-4');
    const info = bookingElement('div', '');
    const heading = bookingElement('div', '', 'flex flex-wrap items-center gap-2');
    const startMs = b.startAt ? new Date(b.startAt).getTime() : NaN;
    const endMs = b.endAt ? new Date(b.endAt).getTime() : NaN;
    const payDeadlineMs = Number.isFinite(endMs) ? endMs + 60 * 60 * 1000 : NaN;
    const hasRemaining = Number(b.remainingVnd || 0) > 0;

    let displayStatus = bookingStatusLabels[b.status] || b.status || 'Chưa rõ';
    let statusColor = ['CONFIRMED', 'CHECKED_IN'].includes(b.status) ? 'bg-emerald-50 text-emerald-700'
      : b.status === 'COMPLETED' ? 'bg-blue-50 text-blue-700'
      : ['CANCELED', 'NO_SHOW', 'EXPIRED'].includes(b.status) ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600';
    let timeNote = '';
    let timeNoteCls = 'mt-1 text-xs text-slate-500';
    let pastConfirmed = false;

    if (b.status === 'CONFIRMED' && Number.isFinite(endMs) && nowMs >= endMs) {
      pastConfirmed = true;
      displayStatus = 'Hết hạn check-in';
      statusColor = 'bg-rose-50 text-rose-700';
      timeNote = 'Khung giờ đặt sân đã kết thúc mà chưa check-in nhận sân.';
      timeNoteCls = 'mt-1 text-xs font-medium text-rose-600';
    } else if (b.status === 'CONFIRMED' && Number.isFinite(startMs) && nowMs >= startMs - 30 * 60 * 1000 && nowMs < endMs) {
      timeNote = nowMs >= startMs ? 'Đã đến giờ chơi — vui lòng check-in tại quầy.' : 'Sắp đến giờ chơi — quầy đã mở check-in.';
      timeNoteCls = 'mt-1 text-xs font-semibold text-emerald-700';
    } else if (b.status === 'CHECKED_IN' && Number.isFinite(endMs) && nowMs >= endMs) {
      if (hasRemaining && Number.isFinite(payDeadlineMs) && nowMs > payDeadlineMs) {
        displayStatus = 'Quá hạn thanh toán (>1h)';
        statusColor = 'bg-rose-100 text-rose-700';
        timeNote = 'Đã quá hạn 1 tiếng sau giờ ra sân. Vui lòng liên hệ quầy/chủ sân để tất toán.';
        timeNoteCls = 'mt-1 text-xs font-semibold text-rose-600';
      } else if (hasRemaining) {
        const minsLeft = Math.max(1, Math.ceil((payDeadlineMs - nowMs) / 60000));
        displayStatus = 'Hết giờ · Chờ thanh toán';
        statusColor = 'bg-amber-100 text-amber-800';
        timeNote = `Vui lòng thanh toán phần còn lại tại quầy trong ${minsLeft} phút tới (hạn 1 tiếng sau giờ ra sân).`;
        timeNoteCls = 'mt-1 text-xs font-semibold text-amber-700';
      } else {
        displayStatus = 'Đã hết giờ chơi';
        statusColor = 'bg-slate-100 text-slate-700';
      }
    }

    heading.append(bookingElement('b', b.court, 'text-base'), bookingElement('span', displayStatus, 'tag ' + statusColor));
    const closed = ['CANCELED', 'EXPIRED'].includes(b.status);
    info.append(heading,
      bookingElement('p', `Mã đơn: ${b.code || '—'} · Ngày: ${b.date} · Khung: ${b.slots}`, 'mt-1 text-sm text-slate-500'),
      bookingElement('p', `Tổng: ${bookingMoney(b.totalVnd)} · Đã thanh toán: ${bookingMoney(b.paidVnd)}${closed ? '' : ' · Còn lại: ' + bookingMoney(b.remainingVnd)}`, 'mt-1 text-sm'));
    if (timeNote) info.append(bookingElement('p', timeNote, timeNoteCls));
    const actions = bookingElement('div', '', 'flex flex-wrap gap-2');
    const action = (label, callback, extra = '') => {
      const button = bookingElement('button', label, 'btn2 !py-1.5 text-xs ' + extra);
      button.type = 'button';
      button.addEventListener('click', callback);
      actions.append(button);
    };
    action('Xem chi tiết', () => showBookingTimeline(b.id));
    if (b.status === 'CONFIRMED' && !pastConfirmed) {
      action('Đổi lịch', () => rescheduleMyBooking(b.id, b.date));
      action('Tạo kèo giao lưu', () => openNewMatch(b.id));
      action('Hủy đơn', () => cancelMyBooking(b.id), '!text-rose-600');
    }
    if (b.status === 'COMPLETED') {
      if (b.review) action(`★ Xem đánh giá (${b.review.rating}/5)`, () => showSavedReview(b.id));
      else action('★ Đánh giá sân', () => showReviewPrompt(b.id, b.code, b.courtId));
    }
    card.append(info, actions);
    el.append(card);
  });
}

function showSavedReview(bookingId) {
  const booking = myBookingsData.find(item => item.id === bookingId);
  if (!booking?.review) return;
  const review = booking.review;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  $('#eventModalTitle').textContent = `Đánh giá sân – Đơn ${booking.code}`;
  $('#eventModalBody').innerHTML = `
    <div class="rounded-xl bg-slate-50 p-4 space-y-2">
      <div class="font-bold text-amber-500">${'★'.repeat(Math.max(0, Math.min(5, Number(review.rating) || 0)))}${'☆'.repeat(5 - Math.max(0, Math.min(5, Number(review.rating) || 0)))} <span class="text-slate-700">${escapeHtml(review.rating)}/5</span></div>
      <p class="text-sm text-slate-700 whitespace-pre-wrap">${escapeHtml(review.comment || 'Không có nhận xét.')}</p>
      <div class="text-xs text-slate-500">${escapeHtml(review.createdAt ? new Date(review.createdAt).toLocaleString('vi-VN') : '')}</div>
    </div>`;
  openModal('eventModal');
}

function filterMyBookings(st, el) {
  if (el) selectChip(el);
  myBookingsFilter = st;
  renderMyBookings();
}

async function showBookingTimeline(bookingId) {
  const request = ++myBookingDetailRequest;
  const container = $('#eventModalBody');
  $('#eventModalTitle').textContent = 'Chi tiết đơn đặt sân';
  container.replaceChildren(bookingElement('p', 'Đang tải chi tiết đơn…', 'text-slate-500'));
  openModal('eventModal');
  try {
    const response = await fetch(`/api/v1/bookings/${encodeURIComponent(bookingId)}`, { headers: getBookingHeaders(), cache: 'no-store' });
    if (request !== myBookingDetailRequest) return;
    if (response.status === 401) { clearMyBookingsSession(); return; }
    const result = await response.json();
    if (!response.ok || !result.success || !result.data) throw new Error('Invalid booking detail');
    if (request !== myBookingDetailRequest) return;
    const b = result.data;
    container.replaceChildren();
    const dateTime = value => {
      const date = value ? new Date(value) : null;
      return date && Number.isFinite(date.getTime()) ? date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—';
    };
    [
      ['Mã đơn', b.code || '—'], ['Sân', b.courtId || '—'],
      ['Ngày', b.bookingDate || '—'], ['Khung giờ', Array.isArray(b.slotStarts) ? b.slotStarts.join(', ') : '—'],
      ['Trạng thái', bookingStatusLabels[b.status] || b.status || 'Chưa rõ'],
      ['Tổng tiền', bookingMoney(b.totalVnd)], ['Đã thanh toán', bookingMoney(b.paidVnd)],
      ...(['CANCELED', 'EXPIRED'].includes(b.status) ? [] : [['Còn lại', bookingMoney(b.remainingVnd)]]),
      ['Tạo lúc', dateTime(b.createdAt)], ['Cập nhật gần nhất', dateTime(b.updatedAt)]
    ].forEach(([label, value]) => container.append(bookingElement('p', `${label}: ${value}`)));
  } catch (err) {
    if (request !== myBookingDetailRequest) return;
    container.replaceChildren(bookingElement('p', 'Không tải được chi tiết đơn. Vui lòng thử lại.', 'text-rose-600'));
    const retry = bookingElement('button', 'Thử lại', 'btn2');
    retry.type = 'button';
    retry.addEventListener('click', () => showBookingTimeline(bookingId));
    container.append(retry);
  }
}

const reviewModalState = {
  bookingId: '',
  code: '',
  courtId: '',
  rating: 5,
  submitting: false
};
const REVIEW_LABELS = {
  1: 'Rất tệ (1/5)',
  2: 'Chưa hài lòng (2/5)',
  3: 'Bình thường (3/5)',
  4: 'Tốt (4/5)',
  5: 'Tuyệt vời (5/5)'
};

function renderReviewStars() {
  const wrap = $('#rvStars');
  if (!wrap) return;
  wrap.replaceChildren();
  for (let i = 1; i <= 5; i++) {
    const active = i <= reviewModalState.rating;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(i === reviewModalState.rating));
    btn.setAttribute('aria-label', `${i} sao`);
    btn.className = `text-2xl leading-none transition cursor-pointer hover:scale-110 ${active ? 'text-amber-400' : 'text-slate-300'}`;
    btn.textContent = '★';
    btn.addEventListener('click', () => {
      reviewModalState.rating = i;
      renderReviewStars();
    });
    wrap.appendChild(btn);
  }
  if ($('#rvRatingLabel')) $('#rvRatingLabel').textContent = REVIEW_LABELS[reviewModalState.rating] || `${reviewModalState.rating}/5`;
}

function closeReviewModal() {
  if (reviewModalState.submitting) return;
  closeModal('reviewModal');
}

function showReviewPrompt(bookingId, code, courtId) {
  reviewModalState.bookingId = bookingId;
  reviewModalState.code = code;
  reviewModalState.courtId = courtId;
  reviewModalState.rating = 5;
  reviewModalState.submitting = false;
  if ($('#rvSubtitle')) $('#rvSubtitle').textContent = `Đơn ${code} · Sân ${courtId}`;
  if ($('#rvComment')) $('#rvComment').value = '';
  if ($('#rvStatus')) { $('#rvStatus').textContent = ''; $('#rvStatus').classList.add('hidden'); }
  if ($('#rvSubmitBtn')) { $('#rvSubmitBtn').disabled = false; $('#rvSubmitBtn').textContent = 'Gửi đánh giá'; }
  renderReviewStars();
  openModal('reviewModal');
  if (window.lucide) lucide.createIcons();
}

async function submitReviewModal() {
  if (reviewModalState.submitting || !reviewModalState.bookingId) return;
  const { bookingId, courtId, rating } = reviewModalState;
  const comment = ($('#rvComment')?.value || '').trim();
  const statusEl = $('#rvStatus');
  const submitBtn = $('#rvSubmitBtn');

  reviewModalState.submitting = true;
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Đang gửi…'; }
  if (statusEl) statusEl.classList.add('hidden');

  try {
    const res = await fetch('/api/v1/reviews', {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({ bookingId, rating, comment })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      if (statusEl) {
        statusEl.textContent = body.message || 'Không gửi được đánh giá. Vui lòng thử lại.';
        statusEl.classList.remove('hidden');
      }
      return;
    }
    const booking = myBookingsData.find(item => item.id === bookingId);
    if (booking) booking.review = body.data;
    reviewModalState.submitting = false;
    closeReviewModal();
    sbToast('Cảm ơn bạn đã chia sẻ đánh giá về sân!', { type: 'success', title: 'Đã gửi đánh giá' });

    const reviewsResponse = await fetch(`/api/v1/courts/${encodeURIComponent(courtId)}/reviews`);
    const reviewsBody = await reviewsResponse.json();
    if (reviewsResponse.ok && reviewsBody.success && Array.isArray(reviewsBody.data)) {
      const reviews = reviewsBody.data;
      const average = reviews.length ? reviews.reduce((sum, item) => sum + Number(item.rating || 0), 0) / reviews.length : rating;
      const result = document.getElementById(`reviewResult-${bookingId}`);
      if (result) result.textContent = `Điểm sân: ★ ${average.toFixed(1)} (${reviews.length} đánh giá)`;
    }
    if ($('#fac')) renderFacilities();
    renderMyBookings();
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = 'Không kết nối được máy chủ. Vui lòng thử lại.';
      statusEl.classList.remove('hidden');
    }
  } finally {
    reviewModalState.submitting = false;
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Gửi đánh giá'; }
  }
}

window.addEventListener('keydown', ev => {
  if (ev.key !== 'Escape') return;
  if ($('#rescheduleModal') && !$('#rescheduleModal').classList.contains('hidden')) closeRescheduleModal();
  else if ($('#reviewModal') && !$('#reviewModal').classList.contains('hidden')) closeReviewModal();
});
window.addEventListener('sb-session-expired', () => {
  closeRescheduleModal();
  closeReviewModal();
});

// Khởi động kết nối dữ liệu thật, khôi phục phiên giữ chỗ & SSE khi trang khách hàng sẵn sàng
window.addEventListener('DOMContentLoaded', () => {
  restoreActiveHold();
  renderDaysBar();
  if ($('#grid')) {
    connectScheduleSse(schedFac);
    connectUserNotificationSse();
    loadFacilitySchedules();
    loadScheduleReviews();
  }
  if ($('#myBookingList')) {
    loadMyBookings();
  }
});
