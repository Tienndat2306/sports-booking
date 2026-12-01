/**
 * module2-booking-schedule.js
 * Phụ trách Module 2 (Thành viên A):
 * - UC09: Lưới 17 khung giờ (GET /api/v1/courts/{id}/schedule?day=...) + SSE realtime (/api/v1/sse/schedule)
 * - UC10: Giữ chỗ tạm 5 phút (POST /api/v1/holds, DELETE /api/v1/holds/{holdId})
 * - UC11: Xác nhận đặt sân & Thanh toán cọc (POST /api/v1/bookings, POST /api/v1/payments)
 * - UC12: Hủy đơn & Đổi lịch (POST /api/v1/bookings/{id}/cancel)
 * - UC13: Danh sách chờ Waitlist (POST /api/v1/courts/{id}/waitlist + SSE /api/v1/sse/me)
 */
let schedFac = 'FAC01';
let schedSport = 'ALL';
let schedDay = '2026-11-20';
const schedDayOptions = [
  { iso: '2026-11-20', label: 'T6 20/11' },
  { iso: '2026-11-21', label: 'T7 21/11' },
  { iso: '2026-11-22', label: 'CN 22/11' },
  { iso: '2026-11-23', label: 'T2 23/11' },
  { iso: '2026-11-24', label: 'T3 24/11' },
  { iso: '2026-11-25', label: 'T4 25/11' },
  { iso: '2026-11-26', label: 'T5 26/11' }
];

const slotStates = {
  'FAC01-FB-01': { 13: 'booked', 14: 'booked', 9: 'held', 10: 'held' },
  'FAC01-BM-02': { 3: 'mt', 4: 'mt', 13: 'booked' },
  'FAC01-VB-01': { 12: 'booked' },
  'FAC02-FB-01': { 13: 'booked', 14: 'booked' }
};
const slotPrices = {}; // courtId -> { slotIndex -> priceVnd }
let sel = new Set();
let pendingWaitlist = { courtId: '', slotStart: '' };
let activeHold = null;
let checkoutPayMode = 'DEPOSIT';
let checkoutMethod = 'EWALLET';
let tm;
let scheduleEventSource = null;
let userEventSource = null;

function getBookingHeaders() {
  return {
    'Content-Type': 'application/json',
    'X-User-Id': localStorage.getItem('sb_user_id') || '01JU0001',
    'X-User-Role': localStorage.getItem('sb_role') || 'CUSTOMER'
  };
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
  if (!daysEl) return;
  daysEl.innerHTML = schedDayOptions
    .map(d => `<span class="chip ${d.iso === schedDay ? 'on' : ''}" onclick="selectScheduleDay('${d.iso}', this)">${d.label}</span>`)
    .join('');
}

function selectScheduleDay(isoDay, el) {
  schedDay = isoDay;
  sel.clear();
  if (el) selectChip(el);
  loadFacilitySchedules();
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
      const priceMap = {};
      body.data.slots.forEach(item => {
        const idx = slotStartToIndex(item.slotStart);
        if (idx >= 0 && idx < 17) {
          const mapped = mapApiSlotStatus(item.status);
          if (mapped) stateMap[idx] = mapped;
          if (item.priceVnd > 0) priceMap[idx] = item.priceVnd;
        }
      });
      slotStates[c.id] = stateMap;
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
  const userId = localStorage.getItem('sb_user_id') || '01JU0001';
  try {
    userEventSource = new EventSource(`/api/v1/sse/me?userId=${encodeURIComponent(userId)}`);
    userEventSource.addEventListener('waitlist-available', ev => {
      try {
        const msg = JSON.parse(ev.data);
        alert(`🔔 DANH SÁCH CHỜ (WAITLIST):\n${msg.title || 'Khung giờ bạn chờ vừa có chỗ trống!'}`);
        loadFacilitySchedules();
      } catch (e) {
        console.warn('Lỗi parse sự kiện SSE waitlist:', e);
      }
    });
  } catch (err) {
    console.warn('Không thể kết nối SSE thông báo người dùng:', err.message);
  }
}

function grid() {
  const gridEl = $('#grid');
  if (!gridEl) return;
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
      if (st === 'booked' || st === 'held') {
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
  [...sel].forEach(existing => { if (!existing.startsWith(cid + '|')) sel.delete(existing); });
  sel.has(k) ? sel.delete(k) : sel.add(k);
  grid();
}

function openWaitlist(courtId, hourStr, st) {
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

    activeHold = body.data;
    checkoutPayMode = 'DEPOSIT';
    checkoutMethod = 'EWALLET';
    sel.clear();
    renderCheckoutSummary();
    go('checkout');
    startCd(activeHold.holdSeconds || 300);
  } catch (err) {
    alert('Lỗi kết nối API giữ chỗ: ' + err.message);
  }
}

function selectCheckoutPayMode(mode, el) {
  checkoutPayMode = mode;
  if (el) selectChip(el);
}

function selectCheckoutMethod(method, el) {
  checkoutMethod = method;
  if (el) selectChip(el);
}

function renderCheckoutSummary() {
  if (!activeHold) return;
  const totalVnd = activeHold.totalVnd || 0;
  const depositVnd = activeHold.depositVnd || 0;
  const pct = activeHold.depositPercent || 30;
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
    const perSlotAvg = slots.length ? Math.round(totalVnd / slots.length) : 0;
    $('#coLines').innerHTML = slots.map(s => {
      const idx = slotStartToIndex(s);
      const nextHour = String(parseInt(s.split(':')[0], 10) + 1).padStart(2, '0') + ':00';
      const price = (slotPrices[activeHold.courtId] || {})[idx] || perSlotAvg;
      return `<div class="flex justify-between"><span>Khung ${s} – ${nextHour}</span><span>${price.toLocaleString('vi-VN')}đ</span></div>`;
    }).join('');
  }
}

function startCd(seconds = 300) {
  clearInterval(tm);
  let s = (activeHold && activeHold.holdSeconds) ? activeHold.holdSeconds : seconds;
  const f = () => {
    if ($('#cd')) {
      $('#cd').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }
    if (s-- <= 0) {
      clearInterval(tm);
      activeHold = null;
      alert('Phiên giữ chỗ đã hết hạn 5 phút!');
      loadFacilitySchedules();
      go('schedule');
    }
  };
  f();
  tm = setInterval(f, 1000);
}

/**
 * UC11: Gọi API thật POST /api/v1/bookings (Cassandra LWT + Thanh toán cọc + Stream Event).
 */
async function confirmBookingSuccess() {
  clearInterval(tm);
  if (!activeHold || !activeHold.holdId) {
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
      alert('Xác nhận đặt sân thất bại: ' + (body.message || `HTTP ${res.status}`));
      loadFacilitySchedules();
      go('schedule');
      return;
    }

    const pay = body.data;
    activeHold = null;
    if ($('#coNote')) $('#coNote').value = '';
    alert(`Đặt sân thành công!\nMã đơn: ${pay.bookingCode}\nTrạng thái: ${pay.bookingStatus}\nĐã thanh toán (${pay.method}): ${(pay.amountVnd || 0).toLocaleString('vi-VN')}đ${note ? '\nGhi chú: ' + note : ''}`);
    await loadMyBookings();
    go('bookings');
  } catch (err) {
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
    activeHold = null;
  }
  await loadFacilitySchedules();
  go('schedule');
}

let myBookingsData = [
  { id: '01JB0001', code: 'BK-20261120-0001', court: 'FAC01-FB-01 · Sân bóng đá 1', date: '2026-11-20', slots: '18:00, 19:00', total: '700.000đ', paid: '210.000đ', status: 'CONFIRMED' }
];

async function loadMyBookings(filter = 'ALL') {
  try {
    const res = await fetch('/api/v1/bookings/me', { headers: getBookingHeaders() });
    if (res.ok) {
      const body = await res.json();
      if (body.success && Array.isArray(body.data) && body.data.length > 0) {
        myBookingsData = body.data.map(b => ({
          id: b.id,
          code: b.code,
          court: `${b.courtId} (${b.sportCode || ''})`,
          date: b.bookingDate,
          slots: Array.isArray(b.slotStarts) ? b.slotStarts.join(', ') : '',
          total: (b.totalVnd || 0).toLocaleString('vi-VN') + 'đ',
          paid: `Đã thanh toán: ${(b.paidVnd || 0).toLocaleString('vi-VN')}đ (Còn thiếu: ${(b.remainingVnd || 0).toLocaleString('vi-VN')}đ)`,
          status: b.status
        }));
      }
    }
  } catch (err) {
    console.warn('Không thể tải danh sách đơn từ API:', err.message);
  }
  renderMyBookings(filter);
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

function renderMyBookings(filter = 'ALL') {
  const el = $('#myBookingList');
  if (!el) return;
  const list = myBookingsData.filter(b => filter === 'ALL' || b.status === filter);
  el.innerHTML = list.map(b => `
    <div class="card flex flex-wrap items-center justify-between gap-4">
      <div>
        <div class="flex items-center gap-2">
          <b class="text-base">${b.court}</b>
          <span class="tag ${b.status === 'CONFIRMED' || b.status === 'CHECKED_IN' ? 'bg-emerald-50 text-emerald-700' : b.status === 'COMPLETED' ? 'bg-blue-50 text-blue-700' : 'bg-rose-50 text-rose-700'}">${b.status}</span>
        </div>
        <div class="mt-1 text-sm text-slate-500">Mã đơn: <b>${b.code}</b> · Ngày: ${b.date} · Khung: ${b.slots}</div>
        <div class="mt-1 text-sm">Tổng: <b>${b.total}</b> · ${b.paid}</div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button class="btn2 !py-1.5 text-xs" onclick="showBookingTimeline('${b.code}')">Xem lịch sử đơn</button>
        ${b.status === 'CONFIRMED' ? `
          <button class="btn2 !py-1.5 text-xs" onclick="rescheduleMyBooking('${b.id}','${b.date}')">Đổi lịch</button>
          <button class="btn2 !py-1.5 text-xs" onclick="openModal('createMatchModal')">Tạo kèo giao lưu</button>
          <button class="btn2 !py-1.5 text-xs !text-rose-600" onclick="cancelMyBooking('${b.id}')">Hủy đơn</button>
        ` : ''}
        ${b.status === 'COMPLETED' ? `
          <button class="btn2 !py-1.5 text-xs" onclick="showReviewPrompt('${b.code}')">★ Đánh giá sân</button>
        ` : ''}
      </div>
    </div>
  `).join('');
}

function filterMyBookings(st, el) {
  selectChip(el);
  renderMyBookings(st);
}

function showBookingTimeline(code) {
  $('#eventModalTitle').textContent = `Chi tiết lịch sử – Đơn ${code}`;
  $('#eventModalBody').innerHTML = `
    <div class="rounded-xl bg-slate-50 p-3 space-y-2 text-xs">
      <div class="font-bold text-slate-700">Tiến trình xử lý đơn đặt (Cassandra booking_events_by_booking):</div>
      <div>• Tạo yêu cầu giữ chỗ 5 phút thành công (Redis hold_slots.lua)</div>
      <div>• Xác nhận thanh toán cọc & chốt khung giờ (Cassandra LWT IF NOT EXISTS)</div>
    </div>
  `;
  openModal('eventModal');
}

function showReviewPrompt(code) {
  const cmt = prompt(`Nhập nhận xét đánh giá (1-5 sao) cho đơn ${code}:`, `Mặt sân rất tốt, đèn chiếu sáng rõ!`);
  if (cmt) alert('Cảm ơn bạn đã gửi đánh giá sân thành công!');
}

// Khởi động kết nối dữ liệu thật & SSE khi trang khách hàng sẵn sàng
window.addEventListener('DOMContentLoaded', () => {
  if ($('#grid')) {
    connectScheduleSse(schedFac);
    connectUserNotificationSse();
    loadFacilitySchedules();
  }
  if ($('#myBookingList')) {
    loadMyBookings();
  }
});
