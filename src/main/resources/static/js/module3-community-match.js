/**
 * module3-community-match.js
 * Phụ trách Module 3: Cộng đồng & Sàn ghép kèo thể thao trên Neo4j
 * (Player, Match, Sport, Court; FRIEND, FOLLOWS, PLAYS, PLAYED_WITH, BOOKED).
 */
let currentMatchSport = 'ALL';
function getCommunityHeaders(withJson = false) {
  const headers = {};
  if (withJson) headers['Content-Type'] = 'application/json';
  const token = localStorage.getItem('sb_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}
function renderMatches(sportFilter = currentMatchSport) {
  const el = $('#matchFeed');
  if (!el) return;
  currentMatchSport = sportFilter;
  el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải kèo…</div>';
  fetch(`/api/v1/matches${sportFilter === 'ALL' ? '' : `?sport=${encodeURIComponent(sportFilter)}`}`).then(r => r.json()).then(body => {
    if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được danh sách kèo');
    if (!body.data.length) { el.innerHTML = '<div class="card text-sm text-slate-500">Chưa có kèo phù hợp. Bạn có thể đăng kèo mới.</div>'; return; }
    el.innerHTML = body.data.map(m => {
      const time = m.startAt ? new Date(m.startAt).toLocaleString('vi-VN') : 'Chưa rõ giờ';
      const court = m.court?.name || m.court?.id || 'Chưa chọn sân';
      const mine = m.host?.id === (localStorage.getItem('sb_user_id') || '01JU0001');
      return `<div class="card match-card"><div class="match-card-content"><div class="flex min-h-11 items-start justify-between gap-3"><div class="min-w-0"><span class="text-xs font-semibold text-emerald-700">${m.sportCode}</span><h3 class="font-bold leading-5">${m.title || 'Kèo giao lưu'}</h3></div><span class="tag shrink-0">${m.status}</span></div><div class="mt-2 line-clamp-2 text-sm leading-5 text-slate-500">${court} · ${time} · Cần tuyển ${m.needed} người · Chủ kèo: ${m.host?.name || m.host?.id || 'Người chơi'}</div>${m.note ? `<div class="mt-1 line-clamp-1 text-sm leading-5">${m.note}</div>` : '<div class="mt-1 h-5"></div>'}</div><div class="match-card-actions mt-3">${m.status === 'OPEN' && !mine ? `<button class="btn !py-1.5 text-xs" onclick="joinMatchApi('${m.id}')">Xin tham gia</button>` : '<span></span>'}</div></div>`;
    }).join('');
  }).catch(error => { el.innerHTML = `<div class="card text-sm text-rose-600">${error.message}</div>`; });
}

async function joinMatchApi(id) {
  const res = await fetch(`/api/v1/matches/${encodeURIComponent(id)}/join`, { method: 'POST', headers: getCommunityHeaders() });
  const body = await res.json();
  if (!res.ok || !body.success) return alert(body.message || 'Không thể tham gia kèo');
  alert('Đã tham gia kèo'); renderMatches();
}

function filterMatches(sp, el) {
  selectChip(el);
  renderMatches(sp);
}

let currentMatchBooking = null;
let matchFormRequest = 0;
let matchSubmitting = false;
let matchFormReady = false;

function updateMatchCourts() {
  if (currentMatchBooking || typeof allCourts === 'undefined') return;
  const select = $('#mCourt');
  select.replaceChildren();
  allCourts.filter(c => c.sport === $('#mSport').value).forEach(c => {
    const option = document.createElement('option');
    option.value = c.id;
    option.textContent = `${c.id} · ${c.name}`;
    select.append(option);
  });
}

async function openNewMatch(bookingId = null) {
  if (matchSubmitting) return;
  if (!localStorage.getItem('sb_token')) { alert('Vui lòng đăng nhập để đăng kèo.'); return; }
  const request = ++matchFormRequest;
  currentMatchBooking = null;
  matchFormReady = !bookingId;
  $('#mTitle').value = '';
  $('#mSport').value = 'FOOTBALL5';
  $('#mDate').value = '';
  $('#mTime').value = '';
  $('#mNeeded').value = '2';
  $('#mStatus').textContent = '';
  $('#mContext').textContent = bookingId ? 'Đang tải thông tin đơn đặt sân…' : 'Chọn sân, ngày và giờ cho kèo giao lưu.';
  ['mSport', 'mCourt', 'mDate', 'mTime'].forEach(id => { $('#' + id).disabled = Boolean(bookingId); });
  $('#mSubmit').disabled = Boolean(bookingId);
  updateMatchCourts();
  openModal('createMatchModal');
  if (!bookingId) return;
  try {
    const response = await fetch(`/api/v1/bookings/${encodeURIComponent(bookingId)}`, { headers: getCommunityHeaders(), cache: 'no-store' });
    const body = await response.json();
    if (request !== matchFormRequest) return;
    if (!response.ok || !body.success || !body.data) throw new Error(body.message || 'Không tải được đơn đặt sân.');
    const booking = body.data;
    if (booking.userId !== localStorage.getItem('sb_user_id')) throw new Error('Chỉ chủ đơn đặt sân mới được tạo kèo.');
    if (booking.status !== 'CONFIRMED' || !booking.startAt || new Date(booking.startAt).getTime() <= Date.now())
      throw new Error('Chỉ tạo kèo từ đơn đã xác nhận và chưa bắt đầu.');
    const vietnam = new Date(new Date(booking.startAt).getTime() + 7 * 3600000).toISOString();
    const ensureOption = (select, value, label) => {
      if (![...select.options].some(option => option.value === value)) {
        const option = document.createElement('option'); option.value = value; option.textContent = label; select.append(option);
      }
      select.value = value;
    };
    ensureOption($('#mSport'), booking.sportCode, booking.sportCode);
    ensureOption($('#mCourt'), booking.courtId, booking.courtId);
    $('#mDate').value = vietnam.slice(0, 10);
    $('#mTime').value = vietnam.slice(11, 16);
    $('#mTitle').value = `Giao lưu ${$('#mSport').selectedOptions[0].textContent} · ${$('#mDate').value}`;
    $('#mContext').textContent = `Từ đơn ${booking.code} · ${booking.courtId} · ${(booking.slotStarts || []).join(', ')}. Sân và giờ lấy theo đơn đã đặt.`;
    currentMatchBooking = booking;
    matchFormReady = true;
    $('#mSubmit').disabled = false;
  } catch (error) {
    if (request !== matchFormRequest) return;
    $('#mContext').textContent = '';
    $('#mStatus').textContent = error.message || 'Không tải được đơn đặt sân.';
  }
}

async function submitNewMatch() {
  if (matchSubmitting || !matchFormReady) return;
  const date = $('#mDate').value, time = $('#mTime').value;
  const title = $('#mTitle').value.trim(), needed = Number($('#mNeeded').value);
  const startAt = currentMatchBooking?.startAt || `${date}T${time}:00+07:00`;
  if (!title || !date || !time || !$('#mCourt').value || !Number.isInteger(needed) || needed < 1
      || !Number.isFinite(new Date(startAt).getTime()) || new Date(startAt).getTime() <= Date.now()) {
    $('#mStatus').textContent = 'Vui lòng nhập tiêu đề, sân, ngày giờ chưa bắt đầu và số người cần tuyển nguyên dương.';
    return;
  }
  const payload = { title, sportCode: $('#mSport').value, court: { id: $('#mCourt').value }, startAt,
    needed, note: $('#mLevel')?.value || '' };
  if (currentMatchBooking) payload.bookingId = currentMatchBooking.id;
  matchSubmitting = true;
  $('#mSubmit').disabled = true;
  $('#mStatus').textContent = 'Đang đăng kèo…';
  try {
    const response = await fetch('/api/v1/matches', { method: 'POST', headers: getCommunityHeaders(true), body: JSON.stringify(payload) });
    const body = await response.json();
    if (!response.ok || !body.success) throw new Error(body.message || 'Không thể đăng kèo.');
    $('#mStatus').textContent = '';
    closeModal('createMatchModal');
    renderMatches(currentMatchSport);
  } catch (error) {
    $('#mStatus').textContent = error.message || 'Lỗi kết nối, vui lòng kiểm tra lại trước khi thử lại.';
  } finally {
    matchSubmitting = false;
    $('#mSubmit').disabled = !matchFormReady;
  }
}
window.addEventListener('sb-session-expired', () => {
  matchFormRequest++;
  currentMatchBooking = null;
  matchFormReady = false;
  if ($('#mSubmit')) $('#mSubmit').disabled = true;
  closeModal('createMatchModal');
});

function renderTeammates() {
  const el = $('#mates');
  if (!el) return;
  el.innerHTML = '<div class="text-slate-500">Đang tải gợi ý…</div>';
  const sport = $('#mateSport')?.value || 'FOOTBALL5';
  fetch(`/api/v1/recommendations/players?sport=${encodeURIComponent(sport)}`, { headers: getCommunityHeaders() }).then(r => r.json()).then(body => {
    if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được gợi ý');
    el.innerHTML = body.data.length ? body.data.map(p => `<div class="flex items-center gap-3"><div class="grid h-9 w-9 place-items-center rounded-full bg-emerald-50 font-bold text-emerald-700">${(p.name || '?').slice(0,1)}</div><div class="flex-1"><div class="font-semibold">${p.name || p.id}</div><div class="text-xs text-slate-500">${p.reason || `Cùng môn ${sport} · Trình độ ${p.level || 3}/5`}</div></div><button class="btn2 !px-2.5 !py-1 text-xs" onclick="addFriendApi('${p.id}')">Kết bạn</button><button class="btn2 !px-2.5 !py-1 text-xs" onclick="followPlayerApi('${p.id}')">Theo dõi</button></div>`).join('') : '<div class="text-slate-500">Chưa có người chơi phù hợp. Thử môn khác hoặc kết bạn thêm.</div>';
  }).catch(error => { el.innerHTML = `<div class="text-rose-600">${error.message}</div>`; });
  renderRecommendedCourts(sport);
}

async function followPlayerApi(id) {
  const res = await fetch(`/api/v1/players/${encodeURIComponent(id)}/follow`, { method: 'POST', headers: getCommunityHeaders() });
  const body = await res.json(); if (!res.ok || !body.success) alert(body.message || 'Không thể theo dõi'); else alert('Đã theo dõi người chơi.');
}

async function renderRecommendedCourts(sport = 'FOOTBALL5') {
  const el = $('#courtRecommendations'); if (!el) return;
  el.innerHTML = '<div class="text-slate-500">Đang tải gợi ý sân…</div>';
  try {
    const res = await fetch(`/api/v1/recommendations/courts?sport=${encodeURIComponent(sport)}`, { headers: getCommunityHeaders() });
    const body = await res.json(); if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được gợi ý sân');
    el.innerHTML = body.data?.length ? body.data.map(c => `<div class="flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-2.5"><div><b>${c.name || c.id}</b><div class="text-slate-500">${c.sportCode || sport} · Được gợi ý từ mạng lưới người chơi</div></div><button class="btn2 !px-2.5 !py-1 text-xs" onclick="selectFacilityForSchedule('${String(c.id || '').split('-').slice(0,1)[0]}')">Xem sân</button></div>`).join('') : '<div class="text-slate-500">Chưa có sân được bạn bè đặt cho môn này.</div>';
  } catch (error) { el.innerHTML = `<div class="text-rose-600">${error.message}</div>`; }
}

async function addFriendApi(id) {
  const res = await fetch(`/api/v1/friends/${encodeURIComponent(id)}`, { method: 'POST', headers: getCommunityHeaders() });
  const body = await res.json(); if (!res.ok || !body.success) alert(body.message || 'Không thể kết bạn'); else renderTeammates();
}
