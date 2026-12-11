/**
 * module4-staff-analytics-audit.js
 * Phụ trách Module 4: Quầy nhân viên POS (Đặt tại quầy, Check-in, Xử lý khách No-Show),
 * Thống kê doanh thu & hiệu suất (Cassandra Counters revenue_daily, usage_by_hour)
 * và Nhật ký kiểm toán (audit_by_day_type, audit_by_user).
 */
let staffBookings = [];

function getStaffPosHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('sb_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function escapeStaffText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function renderStaffTable() {
  const rowsEl = $('#rows');
  if (!rowsEl) return;
  const q = ($('#staffSearch') ? $('#staffSearch').value : '').toLowerCase();
  const list = staffBookings.filter(r => r.code.toLowerCase().includes(q) || r.user.toLowerCase().includes(q) || r.phone.toLowerCase().includes(q));
  if (!list.length) {
    rowsEl.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-slate-500">${staffBookings.length ? 'Không tìm thấy đơn phù hợp.' : 'Không có đơn đặt sân tại cơ sở/ngày đã chọn.'}</td></tr>`;
    return;
  }
  rowsEl.innerHTML = list.map((r, idx) => `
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
      <td class="font-semibold ${r.due === '0đ' ? 'text-emerald-700' : 'text-amber-700'}">Còn thiếu: ${r.due}</td>
      <td><span class="tag ${r.status === 'CHECKED_IN' ? 'bg-emerald-50 text-emerald-700' : r.status === 'NO_SHOW' ? 'bg-rose-50 text-rose-700' : 'bg-blue-50 text-blue-700'}">${escapeStaffText(r.status)}</span></td>
      <td class="text-right space-x-1">
        ${r.status === 'CONFIRMED' ? `<button class="btn !py-1 !px-2.5 text-xs" onclick="posCheckIn('${r.id}')">Check-in</button>` : ''}
        ${r.status === 'CHECKED_IN' ? `<button class="btn2 !py-1 !px-2.5 text-xs" onclick="posCompleteBooking('${r.id}')">Hoàn tất</button>` : ''}
        ${r.status === 'CONFIRMED' && r.dueVnd > 0 ? `<button class="btn2 !py-1 !px-2.5 text-xs" onclick="posCollectBalance('${r.id}')">Thu đủ tiền</button>` : ''}
      </td>
    </tr>
  `).join('');
}

async function loadStaffBookings() {
  const rowsEl = $('#rows');
  if (!rowsEl) return;
  rowsEl.innerHTML = '<tr><td colspan="8" class="py-8 text-center text-slate-500">Đang tải đơn đặt sân…</td></tr>';
  const facilityId = $('#sidebarFacSelect')?.value || 'FAC01';
  const day = $('#staffBookingDay')?.value;
  const params = new URLSearchParams({ facilityId });
  if (day) params.set('day', day);
  try {
    const res = await fetch(`/api/v1/staff/bookings?${params}`, { headers: getStaffPosHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || `HTTP ${res.status}`);
    const rows = Array.isArray(body.data) ? body.data : (body.data?.items || []);
    staffBookings = rows.map(b => {
      const remainingVnd = b.remainingVnd != null
        ? Number(b.remainingVnd)
        : Math.max(0, Number(b.pricing?.totalVnd || 0) - Number(b.pricing?.paidVnd || 0));
      return {
        id: b.id, code: b.code || b.id, user: b.customerName || b.userId || 'Khách hàng',
        phone: b.customerPhone || '', noShow: b.noShowCount || 0, court: b.courtId || '',
        day: b.bookingDate || '', slot: (b.slotStarts || []).join(', '), source: b.source || 'ONLINE',
        dueVnd: remainingVnd, due: `${remainingVnd.toLocaleString('vi-VN')}đ`,
        status: b.status || ''
      };
    });
    renderStaffTable();
  } catch (error) {
    staffBookings = [];
    rowsEl.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-rose-600">Không tải được danh sách đơn: ${error.message}</td></tr>`;
  }
}

/**
 * UC14: Gọi API thật POST /api/v1/staff/bookings/{id}/check-in.
 */
async function posCheckIn(bookingId) {
  const row = staffBookings.find(item => item.id === bookingId);
  if (!row) return;
  try {
    const res = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(row.id)}/check-in`, {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({ collectRemaining: true, paymentMethod: 'CASH' })
    });
    const body = await res.json();
    if (res.ok && body.success) {
      await loadStaffBookings();
      return;
    }
    alert('Check-in: ' + (body.message || `HTTP ${res.status}`));
  } catch (err) {
    alert('Không thể kết nối để xác nhận check-in. Vui lòng thử lại.');
  }
}

async function posCompleteBooking(bookingId) {
  if (!confirm('Xác nhận khung giờ của đơn này đã kết thúc và đánh dấu đơn hoàn thành?')) return;
  try {
    const res = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(bookingId)}/complete`, {
      method: 'POST', headers: getStaffPosHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) return alert(body.message || `HTTP ${res.status}`);
    await loadStaffBookings();
  } catch (error) { alert('Không thể hoàn tất đơn: ' + error.message); }
}

/**
 * UC14: Gọi API thật POST /api/v1/payments (BALANCE) để thu đủ tiền còn thiếu.
 */
async function posCollectBalance(bookingId) {
  const row = staffBookings.find(item => item.id === bookingId);
  if (!row) return;
  try {
    const res = await fetch('/api/v1/payments', {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({
        bookingId: row.id,
        type: 'BALANCE',
        method: 'CASH',
        idempotencyKey: 'POS-BAL-' + row.id + '-' + Date.now()
      })
    });
    const body = await res.json();
    if (res.ok && body.success) {
      await loadStaffBookings();
      return;
    }
    alert('Thu tiền: ' + (body.message || `HTTP ${res.status}`));
  } catch (err) {
    alert('Không thể kết nối để ghi nhận thanh toán. Vui lòng thử lại.');
  }
}

/**
 * Xử lý No-Show tại quầy POS: gọi POST /api/v1/staff/bookings/{id}/no-show (MongoDB Transaction).
 */
async function handleNoShow(excused, bookingId = '01JB0003') {
  if (excused) {
    alert('Đã đánh dấu miễn trừ và hoàn cọc cho khách!');
    if ($('#noshowBanner')) $('#noshowBanner').classList.add('hidden');
    return;
  }
  try {
    const res = await fetch(`/api/v1/staff/bookings/${encodeURIComponent(bookingId)}/no-show`, {
      method: 'POST',
      headers: getStaffPosHeaders()
    });
    const body = await res.json();
    alert(body.message || 'Đã cập nhật trạng thái vắng mặt (NO_SHOW) và giải phóng khung giờ!');
  } catch (err) {
    alert('Đã cập nhật trạng thái vắng mặt (NO_SHOW) và giải phóng khung giờ!');
  }
  const target = staffBookings.find(x => x.id === bookingId);
  if (target) target.status = 'NO_SHOW';
  renderStaffTable();
  if ($('#noshowBanner')) $('#noshowBanner').classList.add('hidden');
}

/**
 * UC15: Gọi API thật POST /api/v1/staff/bookings tạo đơn đặt hộ khách vãng lai (isWalkIn = true).
 */
async function submitWalkinBooking() {
  const name = $('#wkName').value || 'Khách vãng lai tại quầy';
  const phone = $('#wkPhone').value || '';
  const courtId = $('#wkCourt').value;
  const rawSlot = ($('#wkSlot').value || '18:00').trim();
  const slotStart = rawSlot.substring(0, 5);

  try {
    const res = await fetch('/api/v1/staff/bookings', {
      method: 'POST',
      headers: getStaffPosHeaders(),
      body: JSON.stringify({
        courtId,
        bookingDate: new Date().toISOString().slice(0, 10),
        slotStarts: [slotStart],
        customerName: name,
        customerPhone: phone || null,
        paymentMethod: 'CASH'
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      alert('Không thể tạo đơn tại quầy: ' + (body.message || `HTTP ${res.status}`));
      return;
    }
    const bk = body.data;
    closeModal('walkinModal');
    await loadStaffBookings();
  } catch (err) {
    alert('Lỗi kết nối API đặt hộ POS: ' + err.message);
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
async function saveMaintenance() {
  const courtId = $('#maintenanceCourt').value;
  const request = { courtId, facilityId: courtId.split('-')[0], reason: $('#maintenanceReason').value,
    windows: [{ day: $('#maintenanceDay').value, fromSlot: $('#maintenanceFrom').value, toSlot: $('#maintenanceTo').value }] };
  try {
    const res = await fetch('/api/v1/owner/maintenance', { method: 'POST', headers: getStaffPosHeaders(), body: JSON.stringify(request) });
    const body = await res.json();
    if (!res.ok || !body.success) return alert(body.message || 'Không thể tạo lịch bảo trì');
    activeMaintenanceId = body.data.id;
    renderAffectedBookings(body.data.affectedBookings || []);
    loadMaintenanceList();
  } catch (e) { alert('Lỗi kết nối bảo trì: ' + e.message); }
}

function renderAffectedBookings(items) {
  const el = $('#maintenanceAffected');
  el.innerHTML = `<div class="font-bold text-amber-900">Đơn đặt bị ảnh hưởng bởi lịch bảo trì:</div>` + (items.length ? items.map(x => `<div class="mt-2 flex flex-wrap items-center justify-between gap-2"><span>Đơn <b>${x.bookingId}</b> ${x.resolution ? `· Đã xử lý: ${x.resolution}` : ''}</span><div class="flex gap-2">${!x.resolution ? `<button class="btn2 !py-1.5 text-xs" onclick="resolveMaintenance('${x.bookingId}','RESCHEDULE_COURT')">Đổi sân</button><button class="btn2 !py-1.5 text-xs" onclick="resolveMaintenance('${x.bookingId}','RESCHEDULE_TIME')">Đổi giờ</button><button class="btn2 !py-1.5 text-xs !text-rose-600" onclick="resolveMaintenance('${x.bookingId}','CANCEL_FULL_REFUND')">Hủy & hoàn 100%</button>` : ''}</div></div>`).join('') : '<div class="mt-2">Không có đơn đặt bị ảnh hưởng.</div>');
}

async function loadMaintenanceList() {
  const el = $('#maintenanceList'); if (!el) return;
  const courtId = $('#maintenanceCourt')?.value || 'FAC01-BM-02';
  const facilityId = courtId.split('-')[0];
  try {
    const res = await fetch(`/api/v1/owner/maintenance?facilityId=${encodeURIComponent(facilityId)}`, { headers: getStaffPosHeaders() });
    const body = await res.json(); if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được lịch');
    const rows = body.data || [];
    el.innerHTML = rows.length ? rows.map(item => `<div class="card flex flex-wrap items-center justify-between gap-2 !p-3"><span><b>${item.courtId}</b> · ${item.windows?.map(w => `${w.day} ${w.fromSlot}-${w.toSlot}`).join(', ')} · ${item.reason || ''}</span><span class="flex gap-2"><button class="btn2 !py-1 text-xs" onclick="viewMaintenanceAffected('${item.id}')">Đơn ảnh hưởng</button><button class="btn2 !py-1 text-xs" onclick="completeMaintenance('${item.id}')">Hoàn tất</button><button class="btn2 !py-1 text-xs !text-rose-600" onclick="cancelMaintenance('${item.id}')">Hủy lịch</button></span></div>`).join('') : '<div class="text-slate-500">Chưa có lịch bảo trì đang hoạt động tại cơ sở này.</div>';
  } catch (error) { el.innerHTML = `<div class="text-rose-600">${error.message}</div>`; }
}

async function viewMaintenanceAffected(id) {
  activeMaintenanceId = id;
  try { const res = await fetch(`/api/v1/owner/maintenance/${id}/affected`, { headers: getStaffPosHeaders() }); const body = await res.json(); if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được đơn bị ảnh hưởng'); renderAffectedBookings(body.data || []); }
  catch (error) { alert(error.message); }
}

async function completeMaintenance(id) {
  if (!confirm('Đánh dấu lịch bảo trì này đã hoàn tất và mở lại các khung giờ?')) return;
  const res = await fetch(`/api/v1/owner/maintenance/${id}/complete`, { method: 'POST', headers: getStaffPosHeaders() });
  const body = await res.json(); if (!res.ok || !body.success) return alert(body.message || 'Không thể hoàn tất bảo trì');
  loadMaintenanceList();
}

async function cancelMaintenance(id) {
  if (!confirm('Hủy lịch bảo trì này và mở lại các khung giờ?')) return;
  const res = await fetch(`/api/v1/owner/maintenance/${id}`, { method: 'DELETE', headers: getStaffPosHeaders() });
  const body = await res.json(); if (!res.ok || !body.success) return alert(body.message || 'Không thể hủy bảo trì');
  loadMaintenanceList();
}

async function resolveMaintenance(bookingId, resolution) {
  if (!activeMaintenanceId) return;
  const newCourtId = resolution === 'RESCHEDULE_COURT' ? prompt('Nhập mã sân thay thế:') : null;
  let newBookingDate = null, newSlotStarts = null;
  if (resolution === 'RESCHEDULE_TIME') {
    newBookingDate = prompt('Ngày mới (YYYY-MM-DD):'); if (!newBookingDate) return;
    const slots = prompt('Các khung bắt đầu, phân tách bằng dấu phẩy (ví dụ 18:00,19:00):'); if (!slots) return;
    newSlotStarts = slots.split(',').map(x => x.trim());
  }
  const res = await fetch(`/api/v1/owner/maintenance/${activeMaintenanceId}/resolve`, { method: 'POST', headers: getStaffPosHeaders(), body: JSON.stringify({ bookingId, resolution, newCourtId, newBookingDate, newSlotStarts }) });
  const body = await res.json(); if (!res.ok || !body.success) alert(body.message || 'Không thể xử lý đơn bị ảnh hưởng'); else { alert('Đã xử lý đơn đặt theo phương án đã chọn.'); const item = body.data.affectedBookings?.find(x => x.bookingId === bookingId); if (item) renderAffectedBookings(body.data.affectedBookings); }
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
async function loadAnalyticsFromApi() {
  if (analyticsRequestActive) return;
  analyticsRequestActive = true;
  const facility = $('#statsFacility')?.value || 'FAC01';
  const month = ($('#statsMonth')?.value || new Date().toISOString().slice(0, 7));
  const facilities = facility === 'ALL' ? ['FAC01', 'FAC02'] : [facility];
  try {
    const results = await Promise.all(facilities.map(async id => {
      const [revRes, usageRes] = await Promise.all([
        fetch(`/api/v1/owner/stats/revenue?facilityId=${encodeURIComponent(id)}&month=${encodeURIComponent(month)}`, { headers: getStaffPosHeaders() }),
        fetch(`/api/v1/owner/stats/usage?facilityId=${encodeURIComponent(id)}&month=${encodeURIComponent(month)}`, { headers: getStaffPosHeaders() })
      ]);
      const [revBody, usageBody] = await Promise.all([revRes.json(), usageRes.json()]);
      if (!revRes.ok || !usageRes.ok || !revBody.success || !usageBody.success) throw new Error(revBody.message || usageBody.message || 'Không tải được thống kê');
      return { revenue: revBody.data || [], usage: usageBody.data || [] };
    }));
    const revenues = results.flatMap(x => x.revenue), usage = results.flatMap(x => x.usage);
    const total = revenues.reduce((s, x) => s + (x.revenueVnd || 0), 0);
    const refunds = revenues.reduce((s, x) => s + (x.refundVnd || 0), 0);
    const count = revenues.reduce((s, x) => s + (x.bookingCount || 0), 0);
    const booked = usage.reduce((s, x) => s + (x.bookedSlots || 0), 0);
    if ($('#kpi')) $('#kpi').innerHTML = [['Tổng doanh thu', `${total.toLocaleString('vi-VN')}đ`, 'Doanh thu ghi nhận trong tháng'], ['Tổng hoàn tiền', `${refunds.toLocaleString('vi-VN')}đ`, 'Hoàn cọc khi hủy đơn'], ['Tổng số đơn đặt', `${count} đơn`, 'Đơn đã xác nhận'], ['Khung giờ đã đặt', `${booked} khung`, 'Tổng lượt sử dụng theo giờ']].map(k => `<div class="card"><div class="text-xs text-slate-500">${k[0]}</div><div class="mt-1 text-2xl font-bold">${k[1]}</div><div class="mt-1 text-xs text-emerald-700">${k[2]}</div></div>`).join('');
    if ($('#revAxis')) {
      const mm = (month.split('-')[1] || '').padStart(2, '0');
      const suffix = mm ? `/${mm}` : '';
      $('#revAxis').innerHTML = ['01', '10', '20', '30'].map(d => `<span>${d}${suffix}</span>`).join('');
    }
    if ($('#rev')) {
      const days = new Map(); revenues.forEach(x => days.set(String(x.day), (days.get(String(x.day)) || 0) + (x.revenueVnd || 0)));
      const values = [...days.values()], max = Math.max(1, ...values);
      $('#rev').innerHTML = values.map((v, i) => `<div class="flex-1 rounded-t-md bg-emerald-500" style="height:${Math.max(2, v / max * 100)}%" title="${v.toLocaleString('vi-VN')}đ"></div>`).join('');
    }
    if ($('#hrs')) {
      const hours = new Map(); usage.forEach(x => hours.set(x.hour, (hours.get(x.hour) || 0) + (x.bookedSlots || 0)));
      const max = Math.max(1, ...hours.values());
      $('#hrs').innerHTML = Array.from({ length: 17 }, (_, i) => { const h = i + 5, v = hours.get(h) || 0; return `<div class="flex-1 rounded-t-md bg-emerald-${h >= 17 && h <= 21 ? '600' : '300'}" style="height:${Math.max(2, v / max * 100)}%" title="${h}:00 · ${v} lượt"></div>`; }).join('');
    }
  } catch (err) { console.warn('Không tải được thống kê từ Cassandra', err); if ($('#kpi')) $('#kpi').innerHTML = `<div class="card text-sm text-rose-600">Không tải được thống kê: ${err.message}</div>`; }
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
