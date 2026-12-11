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

const slotStates = {};
const slotHoldIds = {}; // courtId -> { slotIndex -> holdId }
const slotPrices = {}; // courtId -> { slotIndex -> priceVnd }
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
  checkoutPayMode = saved?.checkoutPayMode === 'FULL' ? 'FULL' : 'DEPOSIT';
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
    alert('Phiên giữ chỗ đã hết hạn!');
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
  if (s === 'BOOKED') return 'booked';
  if (s === 'HELD') return 'held';
  if (s === 'MAINTENANCE') return 'mt';
  return '';
}

function slotStartToIndex(slotStart) {
  if (!slotStart) return -1;
  const hour = parseInt(slotStart.split(':')[0], 10);
  return isNaN(hour) ? -1 : hour - 5;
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
    $('#schedFacAddr').textContent = `${f.street} · Giờ mở cửa: 05:00 – 22:00`;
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
  const sports = schedFac === 'FAC01'
    ? [['ALL', 'Tất cả (7 sân)'], ['FOOTBALL5', 'Bóng đá 5v5 (3)'], ['BADMINTON', 'Cầu lông (3)'], ['VOLLEYBALL', 'Bóng chuyền (1)']]
    : [['ALL', 'Tất cả (3 sân bóng đá)']];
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
    const isWeekend = i >= 5;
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
    alert('Chỉ được đặt sân từ hôm nay đến tối đa 30 ngày tiếp theo.');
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
      body.data.slots.forEach(item => {
        const idx = slotStartToIndex(item.slotStart);
        if (idx >= 0 && idx < 17) {
          const mapped = mapApiSlotStatus(item.status);
          if (mapped) stateMap[idx] = mapped;
          if (item.holdId) holdMap[idx] = item.holdId;
          if (item.priceVnd > 0) priceMap[idx] = item.priceVnd;
        }
      });
      slotStates[c.id] = stateMap;
      slotHoldIds[c.id] = holdMap;
      slotPrices[c.id] = priceMap;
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
        if (!slotStates[msg.courtId]) slotStates[msg.courtId] = {};
        msg.slotStarts.forEach(slotStr => {
          const idx = slotStartToIndex(slotStr);
          if (idx >= 0 && idx < 17) {
            if (mapped) {
              slotStates[msg.courtId][idx] = mapped;
              sel.delete(`${msg.courtId}|${idx}`);
            } else {
              delete slotStates[msg.courtId][idx];
            }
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
        alert(`🔔 DANH SÁCH CHỜ (WAITLIST):\n${msg.title || 'Khung giờ bạn chờ vừa có chỗ trống!'}`);
        loadFacilitySchedules();
      } catch (e) {
        console.warn('Lỗi parse sự kiện SSE waitlist:', e);
      }
    });
    ['maintenance-affected', 'match-joined'].forEach(eventName => userEventSource.addEventListener(eventName, ev => {
      try {
        const msg = JSON.parse(ev.data);
        alert(`🔔 ${msg.title || (eventName === 'match-joined' ? 'Có người vừa tham gia kèo của bạn.' : 'Đơn đặt của bạn bị ảnh hưởng bởi lịch bảo trì.')}`);
      } catch (e) { console.warn(`Lỗi parse sự kiện SSE ${eventName}:`, e); }
    }));
  } catch (err) {
    console.warn('Không thể kết nối SSE thông báo người dùng:', err.message);
  }
}

function grid() {
  const gridEl = $('#grid');
  if (!gridEl) return;
  [...sel].forEach(key => {
    const hour = String(5 + Number(key.split('|')[1])).padStart(2, '0') + ':00';
    if (!isBookableSlot(schedDay, hour)) sel.delete(key);
  });
  const courts = allCourts.filter(c => c.fac === schedFac && (schedSport === 'ALL' || c.sport === schedSport));
  let h = '<table class="w-full border-separate" style="border-spacing:4px"><thead><tr><th>Sân / Khung giờ</th>' +
    Array.from({ length: 17 }, (_, i) => `<th class="text-center text-xs font-semibold ${i >= 12 ? 'text-emerald-700' : ''}">${String(5 + i).padStart(2, '0')}:00</th>`).join('') +
    '</tr></thead><tbody>';

  courts.forEach(c => {
    h += `<tr><td class="!border-0 whitespace-nowrap pr-3"><div class="font-bold text-slate-800">${c.id} · ${c.name}</div><div class="text-[11px] text-slate-400">${c.attr}</div></td>`;
    for (let i = 0; i < 17; i++) {
      const hourStr = String(5 + i).padStart(2, '0') + ':00';
      const k = `${c.id}|${i}`;
      const st = (slotStates[c.id] || {})[i];
      const cl = st || (sel.has(k) ? 'sel' : '');
      const realPriceVnd = (slotPrices[c.id] || {})[i];
      const priceK = realPriceVnd ? Math.round(realPriceVnd / 1000) : (i >= 12 ? c.peak : c.off);
      if (!isBookableSlot(schedDay, hourStr)) {
        h += `<td class="!border-0 !p-0"><button class="slot w-full bg-slate-100 text-slate-400 cursor-not-allowed" title="${hourStr} · Khung giờ đã qua hoặc ngoài hạn đặt sân" disabled>Hết hạn</button></td>`;
      } else if (st === 'booked' || st === 'held') {
        h += `<td class="!border-0 !p-0"><button title="Click để đăng ký Danh sách chờ (Waitlist UC13)" class="slot w-full ${cl}" onclick="openWaitlist('${c.id}','${hourStr}','${st}')">${st === 'held' ? 'Giữ' : 'Đã đặt'}</button></td>`;
      } else if (st === 'mt') {
        h += `<td class="!border-0 !p-0"><button class="slot w-full mt" disabled>Bảo trì</button></td>`;
      } else {
        h += `<td class="!border-0 !p-0"><button class="slot w-full ${cl}" onclick="tg('${k}','${c.id}')">${priceK}k</button></td>`;
      }
    }
    h += '</tr>';
  });
  gridEl.innerHTML = h + '</tbody></table>';

  let total = 0, chosenCourt = '', chosenHours = [];
  [...sel].sort().forEach(k => {
    const [cid, idxStr] = k.split('|');
    const idx = Number(idxStr);
    const cObj = allCourts.find(x => x.id === cid);
    if (cObj) {
      chosenCourt = cid;
      chosenHours.push(String(5 + idx).padStart(2, '0') + ':00');
      const realPriceVnd = (slotPrices[cid] || {})[idx];
      total += realPriceVnd || ((idx >= 12 ? cObj.peak : cObj.off) * 1000);
    }
  });
  const dep = Math.round(total * 0.3);
  if ($('#sumCourt')) $('#sumCourt').textContent = chosenCourt ? `Sân: ${chosenCourt} · Ngày ${schedDay} (${chosenHours.join(', ')})` : 'Chưa chọn khung giờ';
  if ($('#sum')) $('#sum').textContent = sel.size ? `Đã chọn ${sel.size} khung giờ` : 'Hãy click chọn các khung giờ trống trên lưới';
  if ($('#tot')) $('#tot').textContent = total.toLocaleString('vi-VN') + 'đ';
  if ($('#dep')) $('#dep').textContent = `Cần cọc (30%): ${dep.toLocaleString('vi-VN') + 'đ'}`;
}

function tg(k, cid) {
  const hour = String(5 + Number(k.split('|')[1])).padStart(2, '0') + ':00';
  if (!isBookableSlot(schedDay, hour)) { grid(); return; }
  [...sel].forEach(existing => { if (!existing.startsWith(cid + '|')) sel.delete(existing); });
  sel.has(k) ? sel.delete(k) : sel.add(k);
  grid();
}

function openWaitlist(courtId, hourStr, st) {
  if (!isBookableSlot(schedDay, hourStr)) {
    alert('Khung giờ đã qua hoặc ngoài thời hạn đặt sân.');
    grid();
    return;
  }
  // Nếu khung HELD này thuộc chính phiên giữ chỗ của người dùng hiện tại -> quay thẳng về trang thanh toán!
  const idx = slotStartToIndex(hourStr);
  const slotHoldId = (slotHoldIds[courtId] || {})[idx];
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
    alert('Khung giờ đã qua hoặc ngoài thời hạn đặt sân.');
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
      alert(`Đã đăng ký danh sách chờ thành công!\nVị trí ưu tiên của bạn: #${body.data.position}/${body.data.totalWaiting}.\nHệ thống sẽ báo ngay qua SSE khi có sân trống.`);
    } else {
      alert('Không thể đăng ký danh sách chờ: ' + (body.message || 'Lỗi không xác định'));
    }
  } catch (err) {
    alert('Lỗi kết nối API danh sách chờ: ' + err.message);
  }
}

/**
 * UC10: Gọi API thật POST /api/v1/holds (hold_slots.lua) và chuyển sang màn hình thanh toán đếm ngược 5 phút.
 */
async function holdAndCheckout() {
  if (!sel.size) {
    alert('Vui lòng chọn ít nhất 1 khung giờ trống!');
    return;
  }

  let courtId = '';
  const slotStarts = [];
  [...sel].forEach(k => {
    const [cid, idxStr] = k.split('|');
    courtId = cid;
    slotStarts.push(String(5 + Number(idxStr)).padStart(2, '0') + ':00');
  });
  slotStarts.sort();
  if (!slotStarts.every(slot => isBookableSlot(schedDay, slot))) {
    alert('Khung giờ đã qua hoặc ngoài thời hạn đặt sân. Vui lòng chọn lại.');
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
      alert('Không thể giữ chỗ: ' + (body.message || `HTTP ${res.status}`));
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
    alert('Lỗi kết nối API giữ chỗ: ' + err.message);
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
    ['coTotal', 'coDeposit', 'coPayNow', 'coRemaining'].forEach(id => {
      if ($('#' + id)) $('#' + id).textContent = '—';
    });
    if ($('#coLines')) $('#coLines').textContent = '';
    if ($('#coBookingCode')) $('#coBookingCode').textContent = 'Chưa giữ chỗ';
    if ($('#coFacility')) $('#coFacility').textContent = 'Chưa có phiên giữ chỗ';
    if ($('#coCourt')) $('#coCourt').textContent = '';
    if ($('#coDateSlots')) $('#coDateSlots').textContent = '';
    if ($('#coDepositLabel')) $('#coDepositLabel').textContent = 'Tiền cọc';
    if ($('#coPayDepositChip')) $('#coPayDepositChip').textContent = 'Đặt cọc';
    if ($('#coPayFullChip')) $('#coPayFullChip').textContent = 'Thanh toán đủ';
    if ($('#cd')) $('#cd').textContent = '00:00';
    return;
  }
  const totalVnd = activeHold.totalVnd;
  const depositVnd = activeHold.depositVnd;
  const pct = activeHold.depositPercent ?? 30;
  const payNow = checkoutPayMode === 'FULL' ? totalVnd : depositVnd;
  if ($('#coPayNow')) $('#coPayNow').textContent = payNow.toLocaleString('vi-VN') + 'đ';
  if ($('#coRemaining')) $('#coRemaining').textContent = Math.max(0, totalVnd - payNow).toLocaleString('vi-VN') + 'đ';
  [['coPayDepositChip', checkoutPayMode === 'DEPOSIT'], ['coPayFullChip', checkoutPayMode === 'FULL'],
   ['coMethodEwallet', checkoutMethod === 'EWALLET'], ['coMethodTransfer', checkoutMethod === 'TRANSFER']].forEach(([id, on]) => {
    if ($('#' + id)) $('#' + id).classList.toggle('on', on);
  });
  const slots = Array.isArray(activeHold.slotStarts) ? activeHold.slotStarts : [];

  if ($('#coBookingCode')) $('#coBookingCode').textContent = activeHold.bookingCode || 'Đang giữ chỗ';
  const fac = typeof facilitiesData !== 'undefined' ? facilitiesData.find(x => x.id === activeHold.facilityId) : null;
  if ($('#coFacility')) $('#coFacility').textContent = fac ? `${fac.name} (${fac.id})` : (activeHold.facilityId || '');
  if ($('#coCourt')) $('#coCourt').textContent = `Sân: ${activeHold.courtId}${activeHold.courtName ? ' · ' + activeHold.courtName : ''}`;
  if ($('#coDateSlots')) $('#coDateSlots').textContent = `Ngày: ${activeHold.bookingDate} · Khung: ${slots.join(', ')}`;
  if ($('#coPayDepositChip')) $('#coPayDepositChip').textContent = `Đặt cọc ${pct}% (${depositVnd.toLocaleString('vi-VN')}đ)`;
  if ($('#coPayFullChip')) $('#coPayFullChip').textContent = `Thanh toán đủ 100% (${totalVnd.toLocaleString('vi-VN')}đ)`;
  if ($('#coTotal')) $('#coTotal').textContent = totalVnd.toLocaleString('vi-VN') + 'đ';
  if ($('#coDepositLabel')) $('#coDepositLabel').textContent = `Tiền cọc (${pct}%)`;
  if ($('#coDeposit')) $('#coDeposit').textContent = depositVnd.toLocaleString('vi-VN') + 'đ';

  if ($('#coLines')) {
    $('#coLines').innerHTML = slots.map(s => {
      const nextHour = String(parseInt(s.split(':')[0], 10) + 1).padStart(2, '0') + ':00';
      const price = activeHold.priceLines?.find(line => line.slot === s)?.priceVnd;
      return `<div class="flex justify-between"><span>Khung ${s} – ${nextHour}</span><span>${Number.isSafeInteger(price) && price >= 0 ? price.toLocaleString('vi-VN') + 'đ' : '—'}</span></div>`;
    }).join('');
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
        alert('Phiên giữ chỗ đã hết hạn 5 phút!');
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
    alert('Không có phiên giữ chỗ đang hoạt động. Vui lòng chọn lại khung giờ!');
    go('schedule');
    return;
  }

  try {
    const note = $('#coNote') ? $('#coNote').value.trim() : '';
    const amountVnd = checkoutPayMode === 'FULL' ? activeHold.totalVnd : activeHold.depositVnd;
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
      alert('Xác nhận đặt sân thất bại: ' + (body.message || `HTTP ${res.status}`));
      loadFacilitySchedules();
      go('schedule');
      return;
    }

    const pay = body.data;
    saveActiveHold(null);
    if ($('#coNote')) $('#coNote').value = '';
    alert(`Đặt sân thành công!\nMã đơn: ${pay.bookingCode}\nTrạng thái: ${pay.bookingStatus}\nĐã thanh toán (${pay.method}): ${(pay.amountVnd || 0).toLocaleString('vi-VN')}đ${note ? '\nGhi chú: ' + note : ''}`);
    await loadMyBookings();
    go('bookings');
  } catch (err) {
    startCd();
    alert('Lỗi kết nối API xác nhận đặt sân: ' + err.message);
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
 * UC12: Gọi API thật POST /api/v1/bookings/{id}/cancel.
 */
async function cancelMyBooking(bookingId) {
  if (!confirm('Bạn có chắc muốn hủy đơn đặt sân này không?')) return;
  try {
    const res = await fetch(`/api/v1/bookings/${encodeURIComponent(bookingId)}/cancel`, {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({ reason: 'Khách hàng hủy trên cổng web' })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      alert('Không thể hủy đơn: ' + (body.message || `HTTP ${res.status}`));
      return;
    }
    const d = body.data;
    alert(`Đã hủy đơn ${d.bookingCode} thành công!\nTỷ lệ hoàn cọc (theo policySnapshot): ${d.refundPercent}% (${(d.refundVnd || 0).toLocaleString('vi-VN')}đ).`);
    await loadMyBookings();
    loadFacilitySchedules();
  } catch (err) {
    alert('Lỗi kết nối API hủy đơn: ' + err.message);
  }
}

/**
 * UC12: Gọi API thật POST /api/v1/bookings/{id}/reschedule để đổi lịch thi đấu.
 */
async function rescheduleMyBooking(bookingId, defaultDate) {
  const newDate = prompt('Nhập ngày thi đấu mới (YYYY-MM-DD):', defaultDate || schedDay);
  if (!newDate || !newDate.trim()) return;
  const slotsInput = prompt('Nhập các khung giờ mới cách nhau bằng dấu phẩy (VD: 19:00,20:00):', '19:00');
  if (!slotsInput || !slotsInput.trim()) return;
  const newSlotStarts = slotsInput.split(',').map(s => s.trim()).filter(Boolean);
  if (!newSlotStarts.length) return;
  if (!newSlotStarts.every(slot => isBookableSlot(newDate.trim(), slot))) {
    alert('Chọn khung giờ chưa bắt đầu, từ hôm nay đến tối đa 30 ngày tiếp theo.');
    return;
  }

  try {
    const res = await fetch(`/api/v1/bookings/${encodeURIComponent(bookingId)}/reschedule`, {
      method: 'POST',
      headers: getBookingHeaders(),
      body: JSON.stringify({
        newBookingDate: newDate.trim(),
        newSlotStarts,
        reason: 'Khách hàng đổi lịch trên cổng web'
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      alert('Không thể đổi lịch: ' + (body.message || `HTTP ${res.status}`));
      return;
    }
    const nb = body.data;
    alert(`Đổi lịch thành công!\nMã đơn mới: ${nb.code}\nNgày: ${nb.bookingDate} · Khung: ${(nb.slotStarts || []).join(', ')}`);
    await loadMyBookings();
    loadFacilitySchedules();
  } catch (err) {
    alert('Lỗi kết nối API đổi lịch: ' + err.message);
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
  list.forEach(b => {
    const card = bookingElement('article', '', 'card flex flex-wrap items-center justify-between gap-4');
    const info = bookingElement('div', '');
    const heading = bookingElement('div', '', 'flex flex-wrap items-center gap-2');
    const statusColor = ['CONFIRMED', 'CHECKED_IN'].includes(b.status) ? 'bg-emerald-50 text-emerald-700'
      : b.status === 'COMPLETED' ? 'bg-blue-50 text-blue-700'
      : ['CANCELED', 'NO_SHOW', 'EXPIRED'].includes(b.status) ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600';
    heading.append(bookingElement('b', b.court, 'text-base'), bookingElement('span', bookingStatusLabels[b.status] || b.status || 'Chưa rõ', 'tag ' + statusColor));
    const closed = ['CANCELED', 'EXPIRED'].includes(b.status);
    info.append(heading,
      bookingElement('p', `Mã đơn: ${b.code || '—'} · Ngày: ${b.date} · Khung: ${b.slots}`, 'mt-1 text-sm text-slate-500'),
      bookingElement('p', `Tổng: ${bookingMoney(b.totalVnd)} · Đã thanh toán: ${bookingMoney(b.paidVnd)}${closed ? '' : ' · Còn lại: ' + bookingMoney(b.remainingVnd)}`, 'mt-1 text-sm'));
    const actions = bookingElement('div', '', 'flex flex-wrap gap-2');
    const action = (label, callback, extra = '') => {
      const button = bookingElement('button', label, 'btn2 !py-1.5 text-xs ' + extra);
      button.type = 'button';
      button.addEventListener('click', callback);
      actions.append(button);
    };
    action('Xem chi tiết', () => showBookingTimeline(b.id));
    if (b.status === 'CONFIRMED') {
      action('Đổi lịch', () => rescheduleMyBooking(b.id, b.date));
      action('Tạo kèo giao lưu', () => openModal('createMatchModal'));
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

async function showReviewPrompt(bookingId, code, courtId) {
  const rating = Number(prompt(`Chấm điểm từ 1 đến 5 cho đơn ${code}:`, '5'));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;
  const comment = prompt(`Nhập nhận xét cho đơn ${code}:`, 'Mặt sân rất tốt, đèn chiếu sáng rõ!');
  if (comment === null) return;
  try {
    const res = await fetch('/api/v1/reviews', { method: 'POST', headers: getBookingHeaders(), body: JSON.stringify({ bookingId, rating, comment }) });
    const body = await res.json();
    if (res.ok && body.success) {
      const booking = myBookingsData.find(item => item.id === bookingId);
      if (booking) booking.review = body.data;
      alert('Cảm ơn bạn đã gửi đánh giá!');
      const reviewsResponse=await fetch(`/api/v1/courts/${encodeURIComponent(courtId)}/reviews`);
      const reviewsBody=await reviewsResponse.json();
      if(reviewsResponse.ok && reviewsBody.success && Array.isArray(reviewsBody.data)) {
        const reviews=reviewsBody.data;
        const average=reviews.length?reviews.reduce((sum,item)=>sum+Number(item.rating||0),0)/reviews.length:rating;
        const result=document.getElementById(`reviewResult-${bookingId}`);
        if(result) result.textContent=`Điểm sân: ★ ${average.toFixed(1)} (${reviews.length} đánh giá)`;
      }
      if ($('#fac')) renderFacilities();
      renderMyBookings();
    }
    else alert(body.message || 'Không gửi được đánh giá');
  } catch (err) { alert('Lỗi kết nối gửi đánh giá: ' + err.message); }
}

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
