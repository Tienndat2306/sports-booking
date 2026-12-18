/**
 * module3-community-match.js
 * Phụ trách Module 3: Cộng đồng & Sàn ghép kèo thể thao trên Neo4j
 * - Chọn ngày/khoảng giờ tùy ý (nối liền chuỗi 30p giống Đặt sân)
 * - Sĩ số rõ ràng theo sức chứa sân (existingPlayers + needed <= maxPlayers)
 * - Đếm động số chỗ còn thiếu (approvedCount / remainingSlots)
 * - Cơ chế gửi yêu cầu tham gia -> chủ kèo duyệt/từ chối, tab Kèo của tôi & chi tiết liên hệ
 */
let currentMatchSport = 'ALL';
let currentMatchTab = 'open';
let currentMyMatchFilter = 'ALL';
let matchFollowingOnly = false;
let currentSocialSubTab = 'friends';
let cachedSocialNetwork = { friends: [], following: [], followers: [], incomingRequests: [], outgoingRequests: [] };
let cachedPlayerSearchResults = [];
let cachedOpenMatches = [];
let cachedMyMatches = [];
let activeDetailMatchId = null;
let pendingJoinMatchId = null;
let pendingLeaveMatchId = null;

const MATCH_SPORT_LABELS = {
  FOOTBALL5: 'Bóng đá 5 người',
  FOOTBALL7: 'Bóng đá 7 người',
  BADMINTON: 'Cầu lông',
  VOLLEYBALL: 'Bóng chuyền'
};

const MATCH_SPORT_DEFAULT_CAPACITY = {
  FOOTBALL5: 10,
  FOOTBALL7: 14,
  BADMINTON: 4,
  VOLLEYBALL: 12
};

// 32 khung giờ 30 phút từ 06:00 đến 21:30 (đóng cửa 22:00) giống phần Đặt sân
const ALL_MATCH_SLOTS = Array.from({ length: 32 }, (_, idx) => {
  const totalMins = 360 + idx * 30;
  const h = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const m = String(totalMins % 60).padStart(2, '0');
  return `${h}:${m}`;
});

let preferredMatchDuration = 60; // 60 | 90 | 120 | 150 | 180
let selectedMatchStartIdx = -1;
let selectedMatchEndIdx = -1;
let matchCourtSlotStatusMap = {}; // { 'HH:mm' -> 'FREE'|'BOOKED'|'PLAYING'|'HELD'|'MAINTENANCE'|'EVENT_LOCKED'|'CHILD_BUSY' }
let matchCourtScheduleLoading = false;
let matchCourtScheduleRequestId = 0;

function escapeMatchHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCommunityHeaders(withJson = false) {
  const headers = {};
  if (withJson) headers['Content-Type'] = 'application/json';
  const token = localStorage.getItem('sb_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function formatMatchSport(code) {
  return MATCH_SPORT_LABELS[code] || code || 'Thể thao';
}

function slotIndexToEndTime(endIdx) {
  const endMins = 360 + (endIdx + 1) * 30;
  const h = String(Math.floor(endMins / 60)).padStart(2, '0');
  const m = String(endMins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function formatDurationLabel(minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0) return '';
  if (mins % 60 === 0) return `${mins / 60}h`;
  if (mins > 60) return `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
  return `${mins}p`;
}

function formatMatchTimeRange(startIso, endIso, durationMinutes) {
  if (!startIso) return 'Chưa rõ giờ';
  const start = new Date(startIso);
  if (!Number.isFinite(start.getTime())) return 'Chưa rõ giờ';
  const datePart = start.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const startHm = start.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (endIso) {
    const end = new Date(endIso);
    if (Number.isFinite(end.getTime()) && end.getTime() > start.getTime()) {
      const endHm = end.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
      const mins = Number(durationMinutes) || Math.round((end.getTime() - start.getTime()) / 60000);
      const durText = formatDurationLabel(mins);
      return `${datePart} · ${startHm} – ${endHm}${durText ? ` (${durText})` : ''}`;
    }
  }
  return `${datePart} · ${startHm}`;
}

function getMatchVnDateBounds() {
  if (typeof getBookingDateBounds === 'function') {
    return getBookingDateBounds();
  }
  const now = new Date(Date.now() + 7 * 3600000);
  const min = now.toISOString().slice(0, 10);
  const maxDate = new Date(Date.parse(`${min}T00:00:00Z`) + 30 * 86400000);
  return { min, max: maxDate.toISOString().slice(0, 10) };
}

function addDaysIso(isoDate, deltaDays) {
  const d = new Date(Date.parse(`${isoDate}T00:00:00Z`) + deltaDays * 86400000);
  return d.toISOString().slice(0, 10);
}

function isMatchSlotInFuture(isoDate, hhmm) {
  if (!isoDate || !hhmm) return false;
  const ts = new Date(`${isoDate}T${hhmm}:00+07:00`).getTime();
  return Number.isFinite(ts) && ts > Date.now() + 5 * 60 * 1000;
}

function getStatusBadgeHtml(status) {
  if (status === 'OPEN') return '<span class="tag bg-emerald-50 border border-emerald-200 text-emerald-700 shrink-0">Đang tuyển</span>';
  if (status === 'FULL') return '<span class="tag bg-sky-50 border border-sky-200 text-sky-700 shrink-0">Đã đủ người</span>';
  if (status === 'CLOSED') return '<span class="tag bg-slate-100 border border-slate-200 text-slate-600 shrink-0">Đã đóng</span>';
  return `<span class="tag shrink-0">${escapeMatchHtml(status || '')}</span>`;
}

function getMyStatusBadgeHtml(myStatus) {
  if (myStatus === 'HOST') return '<span class="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">Chủ kèo</span>';
  if (myStatus === 'JOINED') return '<span class="rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-bold text-sky-800">Đã được duyệt</span>';
  if (myStatus === 'LEAVE_PENDING') return '<span class="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">Đang chờ duyệt rời kèo</span>';
  if (myStatus === 'PENDING') return '<span class="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">Đang chờ chủ kèo duyệt</span>';
  if (myStatus === 'REJECTED') return '<span class="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">Yêu cầu bị từ chối</span>';
  return '';
}

function switchMatchTab(tab) {
  currentMatchTab = (tab === 'mine' || tab === 'social') ? tab : 'open';
  const openPane = $('#matchTabOpen');
  const minePane = $('#matchTabMine');
  const socialPane = $('#matchTabSocial');
  const openBtn = $('#matchTabOpenBtn');
  const mineBtn = $('#matchTabMineBtn');
  const socialBtn = $('#matchTabSocialBtn');
  if (openPane) openPane.classList.toggle('hidden', currentMatchTab !== 'open');
  if (minePane) minePane.classList.toggle('hidden', currentMatchTab !== 'mine');
  if (socialPane) socialPane.classList.toggle('hidden', currentMatchTab !== 'social');
  if (openBtn) {
    openBtn.setAttribute('aria-selected', String(currentMatchTab === 'open'));
    openBtn.className = currentMatchTab === 'open'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (mineBtn) {
    mineBtn.setAttribute('aria-selected', String(currentMatchTab === 'mine'));
    mineBtn.className = currentMatchTab === 'mine'
      ? 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (socialBtn) {
    socialBtn.setAttribute('aria-selected', String(currentMatchTab === 'social'));
    socialBtn.className = currentMatchTab === 'social'
      ? 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (currentMatchTab === 'mine') renderMyMatches();
  else if (currentMatchTab === 'social') renderSocialNetworkHub();
  else renderMatches(currentMatchSport);
}

function toggleFollowingMatchesOnly() {
  if (!matchFollowingOnly && !localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để lọc kèo từ bạn bè và người bạn đang theo dõi.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  matchFollowingOnly = !matchFollowingOnly;
  const btn = $('#matchFollowingOnlyBtn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(matchFollowingOnly));
    btn.className = matchFollowingOnly
      ? 'inline-flex items-center gap-1.5 rounded-full border border-emerald-500 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 shadow-xs transition cursor-pointer'
      : 'inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:border-emerald-400 hover:text-emerald-700 transition cursor-pointer';
  }
  renderMatches(currentMatchSport);
}

function refreshMatchViews() {
  renderMatches(currentMatchSport);
  if (localStorage.getItem('sb_token')) {
    renderMyMatches();
    renderSocialNetworkHub(currentMatchTab !== 'social');
  }
  if (typeof loadPublicOverview === 'function') {
    loadPublicOverview();
  }
  if (activeDetailMatchId && $('#matchDetailModal') && !$('#matchDetailModal').classList.contains('hidden')) {
    openMatchDetail(activeDetailMatchId, true);
  }
}

function getSquadMetrics(m) {
  const maxPlayers = Math.max(2, Number(m.maxPlayers) || MATCH_SPORT_DEFAULT_CAPACITY[m.sportCode] || 10);
  const needed = Math.max(1, Number(m.needed) || 1);
  const approved = Math.max(0, Number(m.approvedCount) || 0);
  const remaining = Math.max(0, Number.isFinite(Number(m.remainingSlots)) ? Number(m.remainingSlots) : (needed - approved));
  const existing = Math.max(1, Number(m.existingPlayers) || 1);
  const targetTotal = Math.max(existing + needed, Number(m.targetTotalPlayers) || (existing + needed));
  const currentTotal = Math.max(existing + approved, Number(m.currentTotalPlayers) || (existing + approved));
  const pct = Math.min(100, Math.round((currentTotal / targetTotal) * 100));
  return { maxPlayers, needed, approved, remaining, existing, targetTotal, currentTotal, pct };
}

function renderMatchCardHtml(m, options = {}) {
  const showContactStrip = Boolean(options.showContactStrip);
  const time = formatMatchTimeRange(m.startAt, m.endAt, m.durationMinutes);
  const courtName = m.court?.name || m.court?.id || 'Chưa chọn sân';
  const facName = m.facilityName ? ` · ${m.facilityName}` : '';
  const { maxPlayers, needed, approved, remaining, targetTotal, currentTotal, pct } = getSquadMetrics(m);
  const pendingCount = Math.max(0, Number(m.pendingCount) || 0);
  const pendingLeaveCount = Math.max(0, Number(m.pendingLeaveCount) || 0);
  const totalHostPending = pendingCount + pendingLeaveCount;
  const myStatus = m.myStatus || (m.host?.id && m.host.id === localStorage.getItem('sb_user_id') ? 'HOST' : 'NONE');
  const hostName = m.hostContact?.name || m.host?.name || m.host?.id || 'Người chơi';

  const slotLabel = remaining > 0
    ? `Đã có <b class="text-slate-900">${currentTotal}/${targetTotal}</b> người · Còn thiếu <b class="text-emerald-700">${remaining}</b> người (đã duyệt ${approved}/${needed})`
    : `<b class="text-sky-700">Đã đủ ${currentTotal}/${targetTotal} người</b> (đã duyệt ${approved}/${needed})`;

  const hostPendingParts = [];
  if (pendingCount > 0) hostPendingParts.push(`${pendingCount} yêu cầu tham gia`);
  if (pendingLeaveCount > 0) hostPendingParts.push(`${pendingLeaveCount} yêu cầu xin rời kèo`);
  const pendingHostNotice = myStatus === 'HOST' && totalHostPending > 0
    ? `<div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
         <span class="font-semibold">Có ${hostPendingParts.join(' · ')} đang chờ bạn duyệt</span>
         <button type="button" class="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700" onclick="openMatchDetail('${escapeMatchHtml(m.id)}')">Xem &amp; duyệt ngay</button>
       </div>`
    : (myStatus === 'LEAVE_PENDING'
      ? `<div class="mt-2.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-800">
           Yêu cầu xin rời kèo của bạn đang chờ <b>${escapeMatchHtml(hostName)}</b> xác nhận cho phép. Bạn vẫn đang nằm trong danh sách thành viên cho đến khi chủ kèo đồng ý.
         </div>`
      : '');

  const contactStrip = showContactStrip && (myStatus === 'JOINED' || myStatus === 'LEAVE_PENDING') && m.hostContact?.unlocked
    ? `<div class="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950 space-y-1">
         <div class="font-bold text-emerald-800">Thông tin liên hệ chủ kèo (${escapeMatchHtml(hostName)})</div>
         <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
           ${m.hostContact.phone ? `<span>SĐT: <a class="font-bold underline" href="tel:${escapeMatchHtml(m.hostContact.phone)}">${escapeMatchHtml(m.hostContact.phone)}</a></span>` : ''}
           ${m.hostContact.email ? `<span>Email: <b>${escapeMatchHtml(m.hostContact.email)}</b></span>` : ''}
           ${m.hostContact.contactNote ? `<span>Ghi chú: <b>${escapeMatchHtml(m.hostContact.contactNote)}</b></span>` : ''}
         </div>
         ${m.facilityAddress ? `<div class="text-emerald-800/90">Địa chỉ: ${escapeMatchHtml(m.facilityAddress)}</div>` : ''}
       </div>`
    : '';

  const actions = [];
  actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs" onclick="openMatchDetail('${escapeMatchHtml(m.id)}')">Xem chi tiết</button>`);
  if (myStatus === 'HOST') {
    if (totalHostPending > 0) {
      actions.push(`<button type="button" class="btn !py-1.5 !px-3 text-xs" onclick="openMatchDetail('${escapeMatchHtml(m.id)}')">Duyệt yêu cầu (${totalHostPending})</button>`);
    }
  } else if (myStatus === 'PENDING') {
    actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs !text-rose-600" onclick="leaveMatchApi('${escapeMatchHtml(m.id)}', true)">Hủy yêu cầu</button>`);
  } else if (myStatus === 'JOINED' && m.status !== 'CLOSED') {
    actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs !text-rose-600" onclick="openLeaveMatchModal('${escapeMatchHtml(m.id)}')">Xin rời kèo</button>`);
  } else if (myStatus === 'LEAVE_PENDING') {
    actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs !text-amber-700" onclick="cancelLeaveMatchRequestApi('${escapeMatchHtml(m.id)}')">Hủy xin rời kèo</button>`);
  } else if (m.status === 'OPEN' && remaining > 0) {
    actions.push(`<button type="button" class="btn !py-1.5 !px-3 text-xs" onclick="openJoinMatchModal('${escapeMatchHtml(m.id)}')">Xin tham gia</button>`);
  }

  return `
    <div class="card match-card space-y-2.5">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs font-bold text-emerald-700">${escapeMatchHtml(formatMatchSport(m.sportCode))}</span>
            <span class="text-[11px] text-slate-400">· Tối đa ${maxPlayers} người</span>
            ${getMyStatusBadgeHtml(myStatus)}
          </div>
          <h3 class="mt-1 font-extrabold text-slate-900 leading-5">${escapeMatchHtml(m.title || 'Kèo giao lưu')}</h3>
        </div>
        ${getStatusBadgeHtml(m.status)}
      </div>

      <div class="text-xs sm:text-sm text-slate-600 space-y-1">
        <div><b>${escapeMatchHtml(courtName)}</b>${escapeMatchHtml(facName)} · <b>${escapeMatchHtml(time)}</b></div>
        <div>Chủ kèo: <b>${escapeMatchHtml(hostName)}</b>${m.note ? ` · ${escapeMatchHtml(m.note)}` : ''}</div>
      </div>

      <div class="space-y-1">
        <div class="flex flex-wrap items-center justify-between gap-1 text-xs text-slate-600">
          <span>${slotLabel}</span>
          ${pendingCount > 0 && myStatus !== 'HOST' ? `<span class="text-amber-700 font-medium">${pendingCount} người đang chờ duyệt</span>` : ''}
        </div>
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div class="h-full rounded-full ${remaining === 0 ? 'bg-sky-500' : 'bg-emerald-500'} transition-all" style="width:${pct}%"></div>
        </div>
      </div>

      ${pendingHostNotice}
      ${contactStrip}

      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span class="text-[11px] text-slate-400">${m.hostContact?.unlocked ? 'Đã mở thông tin liên hệ' : 'Liên hệ mở sau khi chủ kèo duyệt'}</span>
        <div class="flex flex-wrap gap-2">${actions.join('')}</div>
      </div>
    </div>`;
}

function renderMatches(sportFilter = currentMatchSport) {
  const el = $('#matchFeed');
  if (!el) return;
  currentMatchSport = sportFilter;
  el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải danh sách kèo…</div>';
  const params = new URLSearchParams();
  if (sportFilter && sportFilter !== 'ALL') params.set('sport', sportFilter);
  if (matchFollowingOnly) params.set('followingOnly', 'true');
  const queryStr = params.toString();
  fetch(`/api/v1/matches${queryStr ? `?${queryStr}` : ''}`, {
    headers: getCommunityHeaders(),
    cache: 'no-store'
  }).then(r => r.json()).then(body => {
    if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được danh sách kèo');
    cachedOpenMatches = body.data;
    if (!body.data.length) {
      el.innerHTML = matchFollowingOnly
        ? '<div class="card text-sm text-slate-500">Hiện chưa có kèo nào từ bạn bè hoặc người bạn đang theo dõi. Bạn có thể tắt bộ lọc hoặc vào tab <b>Bạn bè &amp; Theo dõi</b> để kết nối thêm người chơi.</div>'
        : '<div class="card text-sm text-slate-500">Chưa có kèo phù hợp đang tuyển người. Bạn có thể bấm <b>Đăng kèo tuyển người</b> để tạo kèo mới.</div>';
      return;
    }
    el.innerHTML = body.data.map(m => renderMatchCardHtml(m)).join('');
  }).catch(error => {
    el.innerHTML = `<div class="card text-sm text-rose-600">${escapeMatchHtml(error.message)}</div>`;
  });
}

function updateMyMatchesBadge(list) {
  const badge = $('#myMatchesBadge');
  if (!badge) return;
  const totalPendingForHost = (list || [])
    .filter(m => m.myStatus === 'HOST')
    .reduce((sum, m) => sum + (Number(m.pendingCount) || 0) + (Number(m.pendingLeaveCount) || 0), 0);
  if (totalPendingForHost > 0) {
    badge.textContent = String(totalPendingForHost);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function renderMyMatchesList() {
  const el = $('#myMatchFeed');
  if (!el) return;
  const filtered = cachedMyMatches.filter(m => {
    if (currentMyMatchFilter === 'ALL') return true;
    if (currentMyMatchFilter === 'JOINED') return m.myStatus === 'JOINED' || m.myStatus === 'LEAVE_PENDING';
    if (currentMyMatchFilter === 'PENDING') return m.myStatus === 'PENDING' || m.myStatus === 'REJECTED' || m.myStatus === 'LEAVE_PENDING';
    return m.myStatus === currentMyMatchFilter;
  });
  if (!filtered.length) {
    el.innerHTML = '<div class="card text-sm text-slate-500">Chưa có kèo nào trong mục này.</div>';
    return;
  }
  el.innerHTML = filtered.map(m => renderMatchCardHtml(m, { showContactStrip: true })).join('');
}

function renderMyMatches() {
  const el = $('#myMatchFeed');
  if (!localStorage.getItem('sb_token')) {
    cachedMyMatches = [];
    updateMyMatchesBadge([]);
    if (el) {
      el.innerHTML = '<div class="card text-sm text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem các kèo bạn đã tạo, đã tham gia hoặc đang chờ duyệt.</div>';
    }
    return;
  }
  if (el && currentMatchTab === 'mine') {
    el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải kèo của bạn…</div>';
  }
  fetch('/api/v1/matches/mine', { headers: getCommunityHeaders(), cache: 'no-store' })
    .then(r => r.json())
    .then(body => {
      if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được danh sách kèo của bạn');
      cachedMyMatches = body.data;
      updateMyMatchesBadge(cachedMyMatches);
      if (el) renderMyMatchesList();
    })
    .catch(error => {
      if (el) el.innerHTML = `<div class="card text-sm text-rose-600">${escapeMatchHtml(error.message)}</div>`;
    });
}

function filterMatches(sp, el) {
  selectChip(el);
  renderMatches(sp);
}

function filterMyMatches(filter, el) {
  selectChip(el);
  currentMyMatchFilter = filter;
  renderMyMatchesList();
}

function findCachedMatch(id) {
  return cachedOpenMatches.find(m => m.id === id) || cachedMyMatches.find(m => m.id === id) || null;
}

function openJoinMatchModal(id) {
  if (!localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để gửi yêu cầu tham gia kèo.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  const match = findCachedMatch(id);
  pendingJoinMatchId = id;
  if ($('#joinMatchTitle')) $('#joinMatchTitle').textContent = match?.title || 'Xin tham gia kèo giao lưu';
  if ($('#joinMatchMeta')) {
    if (match) {
      const time = formatMatchTimeRange(match.startAt, match.endAt, match.durationMinutes);
      const court = match.court?.name || match.court?.id || '';
      const { currentTotal, targetTotal, remaining } = getSquadMetrics(match);
      $('#joinMatchMeta').innerHTML = `
        <div><b>${escapeMatchHtml(formatMatchSport(match.sportCode))}</b> · ${escapeMatchHtml(court)}</div>
        <div>Thời gian: <b>${escapeMatchHtml(time)}</b></div>
        <div>Sĩ số: <b>${currentTotal}/${targetTotal}</b> người · Còn thiếu <b>${remaining}</b> người</div>
        <div>Chủ kèo: <b>${escapeMatchHtml(match.hostContact?.name || match.host?.name || 'Người chơi')}</b></div>`;
    } else {
      $('#joinMatchMeta').textContent = 'Gửi yêu cầu tham gia để chủ kèo xem xét và duyệt.';
    }
  }
  if ($('#joinMatchNote')) $('#joinMatchNote').value = '';
  if ($('#joinMatchSubmit')) $('#joinMatchSubmit').disabled = false;
  openModal('joinMatchModal');
}

async function submitJoinMatchRequest() {
  if (!pendingJoinMatchId) return;
  const btn = $('#joinMatchSubmit');
  if (btn) btn.disabled = true;
  const note = $('#joinMatchNote')?.value?.trim() || '';
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(pendingJoinMatchId)}/join`, {
      method: 'POST',
      headers: getCommunityHeaders(true),
      body: JSON.stringify({ note })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể gửi yêu cầu tham gia kèo lúc này.', { type: 'error', title: 'Gửi yêu cầu thất bại' });
      return;
    }
    closeModal('joinMatchModal');
    sbToast('Đã gửi yêu cầu tham gia. Bạn có thể theo dõi trạng thái duyệt trong mục Kèo của tôi.', {
      type: 'success',
      title: 'Đã gửi yêu cầu'
    });
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function copyContactText(text, label = 'thông tin liên hệ') {
  try {
    await navigator.clipboard.writeText(text);
    sbToast(`Đã sao chép ${label}: ${text}`, { type: 'success' });
  } catch (e) {
    sbToast(text, { type: 'info', title: label });
  }
}

async function openMatchDetail(id, silent = false) {
  activeDetailMatchId = id;
  if (!silent) {
    if ($('#mdTitle')) $('#mdTitle').textContent = 'Đang tải chi tiết kèo…';
    if ($('#mdBadges')) $('#mdBadges').innerHTML = '';
    if ($('#mdBody')) $('#mdBody').innerHTML = '<div class="text-slate-500">Đang tải thông tin…</div>';
    if ($('#mdActions')) $('#mdActions').innerHTML = '';
    openModal('matchDetailModal');
  }
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(id)}`, {
      headers: getCommunityHeaders(),
      cache: 'no-store'
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) throw new Error(body.message || 'Không tải được chi tiết kèo');
    renderMatchDetailModal(body.data);
  } catch (error) {
    if ($('#mdBody')) $('#mdBody').innerHTML = `<div class="text-rose-600">${escapeMatchHtml(error.message)}</div>`;
  }
}

function renderMatchDetailModal(m) {
  const myStatus = m.myStatus || 'NONE';
  const { maxPlayers, needed, approved, remaining, existing, targetTotal, currentTotal, pct } = getSquadMetrics(m);
  const timeText = formatMatchTimeRange(m.startAt, m.endAt, m.durationMinutes);

  if ($('#mdTitle')) $('#mdTitle').textContent = m.title || 'Chi tiết kèo giao lưu';
  if ($('#mdBadges')) {
    $('#mdBadges').innerHTML = `
      <span class="tag bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px]">${escapeMatchHtml(formatMatchSport(m.sportCode))}</span>
      ${getStatusBadgeHtml(m.status)}
      ${getMyStatusBadgeHtml(myStatus)}`;
  }

  const hostContact = m.hostContact || {};
  const contactHtml = hostContact.unlocked
    ? `<div class="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
         <div class="flex items-center justify-between gap-2">
           <span class="font-bold text-emerald-900">Thông tin liên hệ chủ kèo</span>
           <span class="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">Đã mở khóa</span>
         </div>
         <div class="text-xs sm:text-sm text-emerald-950 space-y-1.5">
           <div>Chủ kèo: <b>${escapeMatchHtml(hostContact.name || 'Người chơi')}</b></div>
           ${hostContact.phone ? `<div class="flex flex-wrap items-center gap-2">
             <span>Số điện thoại: <a class="font-bold underline" href="tel:${escapeMatchHtml(hostContact.phone)}">${escapeMatchHtml(hostContact.phone)}</a></span>
             <button type="button" class="rounded-lg border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100" onclick="copyContactText('${escapeMatchHtml(hostContact.phone)}', 'số điện thoại')">Sao chép</button>
           </div>` : '<div class="text-slate-600">Chủ kèo chưa cập nhật số điện thoại trên hồ sơ.</div>'}
           ${hostContact.email ? `<div>Email: <b>${escapeMatchHtml(hostContact.email)}</b></div>` : ''}
           ${hostContact.contactNote ? `<div>Liên hệ thêm: <b>${escapeMatchHtml(hostContact.contactNote)}</b></div>` : ''}
         </div>
       </div>`
    : `<div class="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
         <div class="font-bold text-slate-800">Thông tin liên hệ chủ kèo</div>
         <div class="text-xs text-slate-600">Chủ kèo: <b>${escapeMatchHtml(hostContact.name || 'Người chơi')}</b>${hostContact.phone ? ` · SĐT: <b>${escapeMatchHtml(hostContact.phone)}</b>` : ''}</div>
         <div class="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-xl px-2.5 py-1.5">
           Số điện thoại đầy đủ, email và ghi chú liên hệ sẽ tự động hiển thị ngay khi chủ kèo duyệt yêu cầu tham gia của bạn.
         </div>
       </div>`;

  const pendingSection = myStatus === 'HOST'
    ? `<div class="rounded-2xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5">
         <div class="flex items-center justify-between gap-2">
           <span class="font-bold text-amber-950">Yêu cầu chờ bạn duyệt (${(m.pendingRequests || []).length})</span>
           <span class="text-[11px] text-amber-800">Duyệt sẽ tự động cập nhật sĩ số kèo</span>
         </div>
         ${(m.pendingRequests && m.pendingRequests.length)
           ? `<div class="space-y-2">${m.pendingRequests.map(req => `
               <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-white p-2.5">
                 <div class="min-w-0 text-xs">
                   <div class="font-bold text-slate-900">${escapeMatchHtml(req.name || req.playerId)}${req.skillLevel ? ` <span class="font-semibold text-emerald-700">· Trình độ ${req.skillLevel}/5</span>` : ''}</div>
                   ${req.note ? `<div class="mt-0.5 text-slate-600">“${escapeMatchHtml(req.note)}”</div>` : '<div class="mt-0.5 text-slate-400">Không có lời nhắn kèm theo</div>'}
                   ${req.phone ? `<div class="mt-0.5 text-slate-500">SĐT: ${escapeMatchHtml(req.phone)}</div>` : ''}
                 </div>
                 <div class="flex items-center gap-1.5">
                   <button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="approveMatchRequestApi('${escapeMatchHtml(m.id)}', '${escapeMatchHtml(req.playerId)}')">Duyệt</button>
                   <button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600" onclick="rejectMatchRequestApi('${escapeMatchHtml(m.id)}', '${escapeMatchHtml(req.playerId)}')">Từ chối</button>
                 </div>
               </div>`).join('')}</div>`
           : '<div class="text-xs text-slate-500">Hiện chưa có yêu cầu mới nào đang chờ duyệt.</div>'}
       </div>`
    : '';

  const pendingLeaveList = Array.isArray(m.pendingLeaveRequests) ? m.pendingLeaveRequests : [];
  const pendingLeaveIds = new Set(pendingLeaveList.map(r => r.playerId));
  const pendingLeaveSection = myStatus === 'HOST' && pendingLeaveList.length > 0
    ? `<div class="rounded-2xl border border-rose-200 bg-rose-50/50 p-3.5 space-y-2.5">
         <div class="flex items-center justify-between gap-2">
           <span class="font-bold text-rose-950">Yêu cầu xin rời kèo chờ bạn duyệt (${pendingLeaveList.length})</span>
           <span class="text-[11px] text-rose-700">Chỉ giải phóng chỗ khi bạn cho phép</span>
         </div>
         <div class="space-y-2">${pendingLeaveList.map(req => `
           <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200/80 bg-white p-2.5">
             <div class="min-w-0 text-xs">
               <div class="font-bold text-slate-900">${escapeMatchHtml(req.name || req.playerId)}${req.skillLevel ? ` <span class="font-semibold text-emerald-700">· Trình độ ${req.skillLevel}/5</span>` : ''}</div>
               ${req.note ? `<div class="mt-0.5 text-slate-600">Lý do: “${escapeMatchHtml(req.note)}”</div>` : '<div class="mt-0.5 text-slate-400">Không có lý do kèm theo</div>'}
               ${req.phone ? `<div class="mt-0.5 text-slate-500">SĐT: ${escapeMatchHtml(req.phone)}</div>` : ''}
             </div>
             <div class="flex items-center gap-1.5">
               <button type="button" class="btn !py-1 !px-2.5 text-xs !bg-rose-600 hover:!bg-rose-700" onclick="approveLeaveRequestApi('${escapeMatchHtml(m.id)}', '${escapeMatchHtml(req.playerId)}')">Cho phép rời</button>
               <button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="rejectLeaveRequestApi('${escapeMatchHtml(m.id)}', '${escapeMatchHtml(req.playerId)}')">Từ chối</button>
             </div>
           </div>`).join('')}</div>
       </div>`
    : '';

  const leavePendingBanner = myStatus === 'LEAVE_PENDING'
    ? `<div class="rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs text-rose-900 space-y-1">
         <div class="font-bold">Yêu cầu xin rời kèo đang chờ chủ kèo xác nhận</div>
         <div>Chủ kèo <b>${escapeMatchHtml(hostContact.name || 'Chủ kèo')}</b> cần đồng ý cho phép trước khi bạn được rời khỏi danh sách thành viên. Bạn có thể liên hệ trực tiếp với chủ kèo hoặc bấm <b>Hủy xin rời kèo</b> nếu đổi ý.</div>
       </div>`
    : '';

  const companions = Array.isArray(m.existingMembers) ? m.existingMembers : [];
  const meId = localStorage.getItem('sb_user_id') || '';
  const canRateMembers = myStatus === 'HOST' || myStatus === 'JOINED' || myStatus === 'LEAVE_PENDING';
  const participantsHtml = `
    <div class="space-y-2">
      <div class="font-bold text-slate-800">Thành viên trong kèo (${(m.participants || []).length + companions.length})</div>
      <div class="grid gap-2 sm:grid-cols-2">
        ${(m.participants || []).map(p => `
          <div class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
            <div class="min-w-0">
              <div class="font-bold text-slate-900 truncate">${escapeMatchHtml(p.name || p.playerId)} ${p.host ? '<span class="text-emerald-700">(Chủ kèo)</span>' : (pendingLeaveIds.has(p.playerId) ? '<span class="text-rose-600">(Đang xin rời)</span>' : '<span class="text-sky-700">(Đã duyệt)</span>')}</div>
              <div class="text-slate-500">${p.skillLevel ? `Trình độ ${p.skillLevel}/5` : 'Thành viên'}${p.phone ? ` · ${escapeMatchHtml(p.phone)}` : ''}</div>
            </div>
            ${canRateMembers && p.playerId && p.playerId !== meId ? `<button type="button" class="btn2 !py-1 !px-2 text-[11px] shrink-0" onclick="rateMatchParticipantPrompt('${escapeMatchHtml(m.id)}', '${escapeMatchHtml(p.playerId)}', '${escapeMatchHtml(p.name || p.playerId)}')">★ Uy tín</button>` : ''}
          </div>`).join('')}
        ${companions.map(cm => `
          <div class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
            <div class="min-w-0">
              <div class="font-bold text-slate-900 truncate">${escapeMatchHtml(cm.fullName)} <span class="text-slate-500 font-medium">(Nhóm chủ kèo)</span></div>
              <div class="text-slate-500">${cm.friendLinked ? 'Bạn trên PlayCourt' : 'Thành viên đi cùng'}${cm.phone ? ` · ${escapeMatchHtml(cm.phone)}` : ''}</div>
            </div>
          </div>`).join('')}
      </div>
    </div>`;

  if ($('#mdBody')) {
    $('#mdBody').innerHTML = `
      <div class="grid gap-2.5 sm:grid-cols-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs sm:text-sm">
        <div><span class="text-slate-500">Thời gian:</span> <b class="text-slate-900">${escapeMatchHtml(timeText)}</b></div>
        <div><span class="text-slate-500">Sân:</span> <b class="text-slate-900">${escapeMatchHtml(m.court?.name || m.court?.id || 'Chưa chọn sân')}</b></div>
        ${m.facilityName ? `<div class="sm:col-span-2"><span class="text-slate-500">Cơ sở:</span> <b class="text-slate-900">${escapeMatchHtml(m.facilityName)}</b>${m.facilityAddress ? ` — ${escapeMatchHtml(m.facilityAddress)}` : ''}</div>` : ''}
        ${m.note ? `<div class="sm:col-span-2"><span class="text-slate-500">Ghi chú &amp; trình độ:</span> <span class="text-slate-800">${escapeMatchHtml(m.note)}</span></div>` : ''}
      </div>

      <div class="space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-slate-700">
          <span>${remaining > 0 ? `Đã có ${currentTotal}/${targetTotal} người · Còn thiếu ${remaining} người` : `Đã đủ ${currentTotal}/${targetTotal} người`}</span>
          <span class="text-slate-500">Nhóm chủ kèo: ${existing} · Duyệt qua sàn: ${approved}/${needed} · Sức chứa sân: ${maxPlayers}</span>
        </div>
        <div class="h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div class="h-full rounded-full ${remaining === 0 ? 'bg-sky-500' : 'bg-emerald-500'}" style="width:${pct}%"></div>
        </div>
      </div>

      ${leavePendingBanner}
      ${contactHtml}
      ${pendingLeaveSection}
      ${pendingSection}
      ${participantsHtml}`;
  }

  const footerActions = [];
  if (myStatus === 'HOST' && m.status !== 'CLOSED') {
    footerActions.push(`<button type="button" class="btn2 !text-rose-600" onclick="closeMatchApi('${escapeMatchHtml(m.id)}')">Đóng kèo</button>`);
  } else if (myStatus === 'PENDING') {
    footerActions.push(`<button type="button" class="btn2 !text-rose-600" onclick="leaveMatchApi('${escapeMatchHtml(m.id)}', true)">Hủy yêu cầu</button>`);
  } else if (myStatus === 'JOINED' && m.status !== 'CLOSED') {
    footerActions.push(`<button type="button" class="btn2 !text-rose-600" onclick="openLeaveMatchModal('${escapeMatchHtml(m.id)}')">Xin rời kèo</button>`);
  } else if (myStatus === 'LEAVE_PENDING') {
    footerActions.push(`<button type="button" class="btn2 !text-amber-700" onclick="cancelLeaveMatchRequestApi('${escapeMatchHtml(m.id)}')">Hủy xin rời kèo</button>`);
  } else if (m.status === 'OPEN' && remaining > 0) {
    footerActions.push(`<button type="button" class="btn" onclick="closeModal('matchDetailModal'); openJoinMatchModal('${escapeMatchHtml(m.id)}')">Xin tham gia kèo</button>`);
  }
  footerActions.push(`<button type="button" class="btn2" onclick="closeModal('matchDetailModal')">Đóng</button>`);
  if ($('#mdActions')) $('#mdActions').innerHTML = footerActions.join('');
}

async function approveMatchRequestApi(matchId, playerId) {
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/requests/${encodeURIComponent(playerId)}/approve`, {
      method: 'POST',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể duyệt yêu cầu này.', { type: 'error', title: 'Duyệt thất bại' });
      return;
    }
    sbToast('Đã duyệt thành viên tham gia kèo. Sĩ số và chỗ còn thiếu đã được cập nhật.', { type: 'success', title: 'Đã duyệt thành công' });
    renderMatchDetailModal(body.data);
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function rejectMatchRequestApi(matchId, playerId) {
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/requests/${encodeURIComponent(playerId)}/reject`, {
      method: 'POST',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể từ chối yêu cầu này.', { type: 'error' });
      return;
    }
    sbToast('Đã từ chối yêu cầu tham gia.', { type: 'info', title: 'Đã cập nhật' });
    renderMatchDetailModal(body.data);
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

function openLeaveMatchModal(id) {
  if (!localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để gửi yêu cầu rời kèo.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  const match = findCachedMatch(id);
  pendingLeaveMatchId = id;
  if ($('#leaveMatchTitle')) $('#leaveMatchTitle').textContent = match?.title || 'Gửi yêu cầu xin rời kèo';
  if ($('#leaveMatchMeta')) {
    if (match) {
      const time = formatMatchTimeRange(match.startAt, match.endAt, match.durationMinutes);
      const court = match.court?.name || match.court?.id || '';
      $('#leaveMatchMeta').innerHTML = `
        <div><b>${escapeMatchHtml(formatMatchSport(match.sportCode))}</b> · ${escapeMatchHtml(court)}</div>
        <div>Thời gian: <b>${escapeMatchHtml(time)}</b></div>
        <div>Chủ kèo cần xác nhận: <b>${escapeMatchHtml(match.hostContact?.name || match.host?.name || 'Chủ kèo')}</b></div>`;
    } else {
      $('#leaveMatchMeta').textContent = 'Gửi yêu cầu xin rời kèo để chủ kèo xem xét và đồng ý.';
    }
  }
  if ($('#leaveMatchNote')) $('#leaveMatchNote').value = '';
  if ($('#leaveMatchSubmit')) $('#leaveMatchSubmit').disabled = false;
  openModal('leaveMatchModal');
}

async function submitLeaveMatchRequest() {
  if (!pendingLeaveMatchId) return;
  const btn = $('#leaveMatchSubmit');
  if (btn) btn.disabled = true;
  const note = $('#leaveMatchNote')?.value?.trim() || '';
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(pendingLeaveMatchId)}/leave`, {
      method: 'POST',
      headers: getCommunityHeaders(true),
      body: JSON.stringify({ note })
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể gửi yêu cầu xin rời kèo lúc này.', { type: 'error', title: 'Gửi yêu cầu thất bại' });
      return;
    }
    closeModal('leaveMatchModal');
    sbToast(body.message || 'Đã gửi yêu cầu xin rời kèo, vui lòng chờ chủ kèo xác nhận.', {
      type: 'info',
      title: 'Đã gửi yêu cầu rời kèo'
    });
    if ($('#matchDetailModal') && !$('#matchDetailModal').classList.contains('hidden')) {
      renderMatchDetailModal(body.data);
    }
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function cancelLeaveMatchRequestApi(matchId) {
  const ok = await sbConfirm({
    title: 'Hủy yêu cầu xin rời kèo?',
    message: 'Bạn sẽ tiếp tục giữ nguyên suất đã được duyệt trong kèo này.',
    confirmText: 'Hủy xin rời kèo',
    cancelText: 'Đóng'
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/leave-request`, {
      method: 'DELETE',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể hủy yêu cầu xin rời kèo.', { type: 'error' });
      return;
    }
    sbToast('Đã hủy yêu cầu xin rời kèo. Bạn vẫn tiếp tục tham gia kèo này.', { type: 'success' });
    if ($('#matchDetailModal') && !$('#matchDetailModal').classList.contains('hidden')) {
      renderMatchDetailModal(body.data);
    }
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function approveLeaveRequestApi(matchId, playerId) {
  const ok = await sbConfirm({
    title: 'Cho phép thành viên này rời kèo?',
    message: 'Thành viên sẽ được gỡ khỏi danh sách và vị trí của họ sẽ tự động mở lại cho người chơi khác.',
    confirmText: 'Cho phép rời',
    cancelText: 'Quay lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/leave-requests/${encodeURIComponent(playerId)}/approve`, {
      method: 'POST',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể duyệt yêu cầu rời kèo.', { type: 'error' });
      return;
    }
    sbToast('Đã đồng ý cho thành viên rời kèo. Sĩ số và vị trí trống đã được cập nhật.', { type: 'success', title: 'Đã duyệt rời kèo' });
    renderMatchDetailModal(body.data);
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function rejectLeaveRequestApi(matchId, playerId) {
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/leave-requests/${encodeURIComponent(playerId)}/reject`, {
      method: 'POST',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể từ chối yêu cầu rời kèo.', { type: 'error' });
      return;
    }
    sbToast('Đã từ chối yêu cầu rời kèo. Thành viên vẫn được giữ trong danh sách.', { type: 'info', title: 'Đã cập nhật' });
    renderMatchDetailModal(body.data);
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function leaveMatchApi(matchId, isPending) {
  if (!isPending) {
    openLeaveMatchModal(matchId);
    return;
  }
  const ok = await sbConfirm({
    title: 'Hủy yêu cầu tham gia kèo?',
    message: 'Yêu cầu xin tham gia của bạn sẽ được rút lại khỏi danh sách chờ duyệt của chủ kèo.',
    confirmText: 'Hủy yêu cầu',
    cancelText: 'Giữ lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/leave`, {
      method: 'POST',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể cập nhật trạng thái tham gia.', { type: 'error' });
      return;
    }
    sbToast('Đã hủy yêu cầu tham gia kèo.', { type: 'success' });
    if ($('#matchDetailModal') && !$('#matchDetailModal').classList.contains('hidden')) {
      renderMatchDetailModal(body.data);
    }
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function closeMatchApi(matchId) {
  const ok = await sbConfirm({
    title: 'Đóng kèo giao lưu này?',
    message: 'Sau khi đóng, kèo sẽ ngừng hiển thị trên sàn và không nhận thêm yêu cầu tham gia mới.',
    note: 'Các thành viên đã được duyệt vẫn có thể xem lại thông tin kèo trong mục Kèo của tôi.',
    confirmText: 'Đóng kèo',
    cancelText: 'Quay lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/close`, {
      method: 'POST',
      headers: getCommunityHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      sbToast(body.message || 'Không thể đóng kèo.', { type: 'error' });
      return;
    }
    sbToast('Đã đóng kèo giao lưu.', { type: 'info' });
    renderMatchDetailModal(body.data);
    refreshMatchViews();
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

/* ============================================================================
 * Popup Đăng kèo mới — Chọn khoảng giờ tùy ý & Sĩ số theo sức chứa sân
 * ============================================================================ */
let currentMatchBooking = null;
let matchFormRequest = 0;
let matchSubmitting = false;
let matchFormReady = false;
let cachedMyFriends = [];

async function loadMyFriendsForMatch() {
  if (!localStorage.getItem('sb_token')) {
    cachedMyFriends = [];
    renderMatchFriendPicker();
    return;
  }
  try {
    const res = await fetch('/api/v1/friends', { headers: getCommunityHeaders(), cache: 'no-store' });
    const body = await res.json();
    cachedMyFriends = (res.ok && body.success && Array.isArray(body.data)) ? body.data : [];
  } catch (e) {
    cachedMyFriends = [];
  }
  renderMatchFriendPicker();
}

function renderMatchFriendPicker() {
  const bar = $('#mFriendPickerBar');
  if (!bar) return;
  if (!cachedMyFriends.length) {
    bar.innerHTML = '<span class="text-[11px] text-slate-500">Chưa có bạn bè trên hệ thống — bạn có thể nhập tay tên thành viên bên dưới hoặc kết bạn ở cột Gợi ý bạn chơi.</span>';
    return;
  }
  bar.innerHTML = '<span class="text-[11px] font-semibold text-slate-600">Thêm nhanh từ bạn bè:</span>' +
    cachedMyFriends.map(f => `
      <button type="button" onclick="pickFriendForMatchCompanion('${escapeMatchHtml(f.playerId)}')"
              class="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 transition cursor-pointer">
        + ${escapeMatchHtml(f.fullName)}
      </button>`).join('');
}

function getCurrentMatchCompanionsData() {
  return [...document.querySelectorAll('.m-comp-row')].map(row => ({
    userId: row.dataset.userId || '',
    fullName: row.querySelector('.m-comp-name')?.value?.trim() || '',
    phone: row.querySelector('.m-comp-phone')?.value?.trim() || ''
  }));
}

function syncMatchCompanionRows(requiredCount) {
  const box = $('#mCompanionsBox');
  const listEl = $('#mCompanionsList');
  if (!box || !listEl) return;
  if (requiredCount <= 0) {
    box.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  const existingData = getCurrentMatchCompanionsData();
  listEl.innerHTML = '';
  for (let i = 0; i < requiredCount; i++) {
    const prev = existingData[i] || { userId: '', fullName: '', phone: '' };
    const row = document.createElement('div');
    row.className = 'm-comp-row grid grid-cols-12 gap-1.5 items-center';
    row.dataset.userId = prev.userId || '';
    row.innerHTML = `
      <input class="in !py-1.5 !text-xs col-span-6 m-comp-name" placeholder="Họ tên thành viên #${i + 1} *" value="${escapeMatchHtml(prev.fullName)}" oninput="this.parentElement.dataset.userId=''; updateMatchCompanionsCounter()">
      <input class="in !py-1.5 !text-xs col-span-4 m-comp-phone" placeholder="SĐT (tùy chọn)" value="${escapeMatchHtml(prev.phone)}">
      <div class="col-span-2 flex items-center justify-end gap-1">
        ${prev.userId ? '<span class="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">Bạn bè</span>' : ''}
        <button type="button" class="rounded-lg px-1.5 py-1 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600" onclick="clearMatchCompanionRow(this)" aria-label="Xóa dòng">✕</button>
      </div>`;
    listEl.appendChild(row);
  }
  updateMatchCompanionsCounter();
}

function clearMatchCompanionRow(btn) {
  const row = btn.closest('.m-comp-row');
  if (!row) return;
  row.dataset.userId = '';
  const nameIn = row.querySelector('.m-comp-name');
  const phoneIn = row.querySelector('.m-comp-phone');
  if (nameIn) nameIn.value = '';
  if (phoneIn) phoneIn.value = '';
  const badge = row.querySelector('span');
  if (badge) badge.remove();
  updateMatchCompanionsCounter();
}

function pickFriendForMatchCompanion(playerId) {
  const friend = cachedMyFriends.find(f => f.playerId === playerId);
  if (!friend) return;
  const rows = [...document.querySelectorAll('.m-comp-row')];
  if (!rows.length) return;
  if (rows.some(r => r.dataset.userId === playerId)) {
    sbToast(`${friend.fullName} đã có trong danh sách thành viên đi cùng.`, { type: 'info' });
    return;
  }
  const target = rows.find(r => !r.querySelector('.m-comp-name')?.value?.trim()) || rows[rows.length - 1];
  target.dataset.userId = friend.playerId;
  const nameIn = target.querySelector('.m-comp-name');
  const phoneIn = target.querySelector('.m-comp-phone');
  if (nameIn) nameIn.value = friend.fullName || '';
  if (phoneIn) phoneIn.value = friend.phone || '';
  syncMatchCompanionRows(rows.length);
}

function updateMatchCompanionsCounter() {
  const rows = [...document.querySelectorAll('.m-comp-row')];
  const filled = rows.filter(r => r.querySelector('.m-comp-name')?.value?.trim()).length;
  const badge = $('#mCompanionsCounter');
  if (badge) {
    badge.textContent = `${filled}/${rows.length} thành viên`;
    badge.className = filled >= rows.length
      ? 'rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800'
      : 'rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900';
  }
}

function showMatchFormError(msg) {
  const el = $('#mStatus');
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.classList.add('hidden');
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function getSelectedCourtMaxPlayers() {
  const sport = $('#mSport')?.value || 'FOOTBALL5';
  const courtId = $('#mCourt')?.value;
  if (courtId && typeof allCourts !== 'undefined' && Array.isArray(allCourts)) {
    const found = allCourts.find(c => c.id === courtId);
    if (found && Number(found.maxPlayers) > 0) return Number(found.maxPlayers);
  }
  return MATCH_SPORT_DEFAULT_CAPACITY[sport] || 10;
}

function selectMatchSport(sportCode) {
  if (currentMatchBooking) return;
  const select = $('#mSport');
  if (select) select.value = sportCode;
  document.querySelectorAll('.m-sport-pill').forEach(btn => {
    const active = btn.dataset.sport === sportCode;
    btn.className = active
      ? 'm-sport-pill rounded-xl border border-emerald-600 bg-emerald-50 px-3 py-2 text-xs sm:text-sm font-bold text-emerald-800 transition'
      : 'm-sport-pill rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-slate-600 hover:border-emerald-400 transition';
  });
  updateMatchCourts();
  syncMatchSquadUI('sport');
}

function onMatchCourtChange() {
  selectedMatchStartIdx = -1;
  selectedMatchEndIdx = -1;
  syncMatchSquadUI('court');
  if (!currentMatchBooking) loadMatchCourtSchedule();
}

function updateMatchCourts() {
  if (currentMatchBooking) return;
  const select = $('#mCourt');
  if (!select) return;
  const sport = $('#mSport')?.value || 'FOOTBALL5';
  const courtsList = typeof allCourts !== 'undefined' && Array.isArray(allCourts)
    ? allCourts.filter(c => c.sport === sport)
    : [];
  select.replaceChildren();
  if (!courtsList.length) {
    const fallback = {
      FOOTBALL5: [{ id: 'FAC01-FB-01', name: 'Sân bóng đá 1' }, { id: 'FAC01-FB-02', name: 'Sân bóng đá 2' }],
      FOOTBALL7: [{ id: 'FAC01-FB7-01', name: 'Sân 7 người Tân Phú (Ghép Sân 1–2–3)' }],
      BADMINTON: [{ id: 'FAC01-BM-01', name: 'Sân cầu lông 1' }, { id: 'FAC01-BM-02', name: 'Sân cầu lông 2' }],
      VOLLEYBALL: [{ id: 'FAC01-VB-01', name: 'Sân bóng chuyền 1' }]
    }[sport] || [];
    fallback.forEach(c => {
      const option = document.createElement('option');
      option.value = c.id;
      option.textContent = `${c.id} · ${c.name}`;
      select.append(option);
    });
  } else {
    courtsList.forEach(c => {
      const option = document.createElement('option');
      option.value = c.id;
      option.textContent = `${c.id} · ${c.name}`;
      select.append(option);
    });
  }
  selectedMatchStartIdx = -1;
  selectedMatchEndIdx = -1;
  updateMatchFormSummary();
  loadMatchCourtSchedule();
}

function renderMatchDatePills() {
  const container = $('#mDatePills');
  const dateInput = $('#mDate');
  if (!container || !dateInput) return;
  const { min, max } = getMatchVnDateBounds();
  dateInput.min = min;
  dateInput.max = max;
  const selected = dateInput.value || min;
  const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const pills = [];
  for (let i = 0; i < 7; i++) {
    const iso = addDaysIso(min, i);
    const d = new Date(`${iso}T12:00:00+07:00`);
    const topLabel = i === 0 ? 'Hôm nay' : i === 1 ? 'Ngày mai' : weekdays[d.getDay()];
    const dayLabel = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    const active = iso === selected;
    const hasSlots = ALL_MATCH_SLOTS.some(t => isMatchSlotInFuture(iso, t));
    pills.push(`
      <button type="button" ${!hasSlots ? 'disabled' : ''}
              onclick="selectMatchQuickDate('${iso}')"
              class="rounded-xl border px-2 py-1.5 text-center transition ${
                active
                  ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                  : !hasSlots
                    ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/50'
              }">
        <div class="text-[10px] font-semibold leading-tight ${active ? 'text-emerald-50' : 'text-slate-500'}">${topLabel}</div>
        <div class="text-xs font-extrabold leading-tight mt-0.5">${dayLabel}</div>
      </button>`);
  }
  container.innerHTML = pills.join('');
}

function selectMatchQuickDate(isoDate) {
  if (currentMatchBooking) return;
  if ($('#mDate')) $('#mDate').value = isoDate;
  renderMatchDatePills();
  ensureValidRangeForDate(isoDate);
  updateMatchFormSummary();
}

function onMatchDateInputChange() {
  if (currentMatchBooking) return;
  const isoDate = $('#mDate')?.value;
  renderMatchDatePills();
  if (isoDate) ensureValidRangeForDate(isoDate);
  updateMatchFormSummary();
}

function syncMatchDurationButtons() {
  const activeMins = (selectedMatchStartIdx >= 0 && selectedMatchEndIdx >= selectedMatchStartIdx)
    ? (selectedMatchEndIdx - selectedMatchStartIdx + 1) * 30
    : preferredMatchDuration;
  document.querySelectorAll('.m-dur-btn').forEach(btn => {
    const dur = Number(btn.dataset.dur);
    const active = dur === activeMins;
    btn.className = active
      ? 'm-dur-btn rounded-lg border border-emerald-600 bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white transition'
      : 'm-dur-btn rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-emerald-400 transition';
  });
}

function getMatchSlotCourtStatus(hhmm) {
  return String(matchCourtSlotStatusMap[hhmm] || 'FREE').toUpperCase();
}

function isMatchSlotAvailable(isoDate, idx) {
  if (!isoDate || idx < 0 || idx >= ALL_MATCH_SLOTS.length) return false;
  const hhmm = ALL_MATCH_SLOTS[idx];
  if (!isMatchSlotInFuture(isoDate, hhmm)) return false;
  return getMatchSlotCourtStatus(hhmm) === 'FREE';
}

function buildContiguousMatchRangeFrom(isoDate, startIdx, desiredSlots) {
  if (!isMatchSlotAvailable(isoDate, startIdx)) return null;
  let end = startIdx;
  const maxEnd = Math.min(ALL_MATCH_SLOTS.length - 1, startIdx + Math.max(2, desiredSlots) - 1);
  while (end + 1 <= maxEnd && isMatchSlotAvailable(isoDate, end + 1)) {
    end++;
  }
  if (end - startIdx + 1 < 2) return null;
  return { start: startIdx, end };
}

async function loadMatchCourtSchedule() {
  if (currentMatchBooking) return;
  const courtId = $('#mCourt')?.value;
  const date = $('#mDate')?.value;
  const container = $('#mTimeSlots');
  if (!courtId || !date || !container) return;

  const reqId = ++matchCourtScheduleRequestId;
  matchCourtScheduleLoading = true;
  matchCourtSlotStatusMap = {};
  container.innerHTML = '<div class="col-span-full py-5 text-center text-xs text-slate-500">Đang tải lịch trống của sân…</div>';

  try {
    const res = await fetch(
      `/api/v1/courts/${encodeURIComponent(courtId)}/schedule?day=${encodeURIComponent(date)}`,
      { headers: getCommunityHeaders(), cache: 'no-store' }
    );
    if (reqId !== matchCourtScheduleRequestId) return;
    const body = await res.json();
    if (res.ok && body.success && Array.isArray(body.data?.slots)) {
      const map = {};
      body.data.slots.forEach(s => {
        if (s && s.slotStart) map[s.slotStart] = String(s.status || 'FREE').toUpperCase();
      });
      matchCourtSlotStatusMap = map;
    }
  } catch {
    // Giữ trạng thái mặc định nếu lỗi mạng tạm thời
  } finally {
    if (reqId !== matchCourtScheduleRequestId) return;
    matchCourtScheduleLoading = false;
    // Kiểm tra lại vùng đang chọn xem có ô nào không còn trống không
    if (selectedMatchStartIdx >= 0 && selectedMatchEndIdx >= selectedMatchStartIdx) {
      let allFree = true;
      for (let i = selectedMatchStartIdx; i <= selectedMatchEndIdx; i++) {
        if (!isMatchSlotAvailable(date, i)) { allFree = false; break; }
      }
      if (!allFree) {
        selectedMatchStartIdx = -1;
        selectedMatchEndIdx = -1;
      }
    }
    syncMatchTimeInputsAndGrid();
  }
}

function selectMatchDurationPreset(minutes) {
  if (currentMatchBooking) return;
  preferredMatchDuration = Math.max(60, Math.min(360, Number(minutes) || 60));
  const date = $('#mDate')?.value;
  const slotCount = Math.max(2, Math.round(preferredMatchDuration / 30));
  if (selectedMatchStartIdx >= 0 && date && isMatchSlotAvailable(date, selectedMatchStartIdx)) {
    const built = buildContiguousMatchRangeFrom(date, selectedMatchStartIdx, slotCount);
    if (built) {
      selectedMatchStartIdx = built.start;
      selectedMatchEndIdx = built.end;
      if ((built.end - built.start + 1) < slotCount) {
        sbToast('Khung giờ tiếp theo đã có người đặt hoặc quá 22:00, đã chọn tối đa khoảng trống liên tiếp.', { type: 'info' });
      }
    }
  }
  syncMatchTimeInputsAndGrid();
}

function clearMatchSlotRange() {
  if (currentMatchBooking) return;
  selectedMatchStartIdx = -1;
  selectedMatchEndIdx = -1;
  syncMatchTimeInputsAndGrid();
}

function clickMatchTimeSlot(idx) {
  if (currentMatchBooking) return;
  const date = $('#mDate')?.value;
  if (!date || !isMatchSlotAvailable(date, idx)) return;

  const defaultSlotCount = Math.max(2, Math.round(preferredMatchDuration / 30));

  // Chưa chọn gì -> bắt đầu khoảng mới tại idx theo thời lượng đang chọn (tối thiểu 60p)
  if (selectedMatchStartIdx < 0) {
    const built = buildContiguousMatchRangeFrom(date, idx, defaultSlotCount);
    if (!built) {
      sbToast('Thời lượng tối thiểu là 60 phút (cần ít nhất 2 khung 30 phút trống liên tiếp).', { type: 'warning' });
      return;
    }
    selectedMatchStartIdx = built.start;
    selectedMatchEndIdx = built.end;
    syncMatchTimeInputsAndGrid();
    return;
  }

  // Bấm vào ô đầu -> bỏ chọn nhanh để chọn giờ khác
  if (idx === selectedMatchStartIdx) {
    selectedMatchStartIdx = -1;
    selectedMatchEndIdx = -1;
    syncMatchTimeInputsAndGrid();
    return;
  }

  // Bấm vào ô cuối -> giảm 30p (nếu còn >= 60p) hoặc bỏ chọn
  if (idx === selectedMatchEndIdx) {
    if (selectedMatchEndIdx - selectedMatchStartIdx + 1 > 2) {
      selectedMatchEndIdx -= 1;
    } else {
      selectedMatchStartIdx = -1;
      selectedMatchEndIdx = -1;
    }
    syncMatchTimeInputsAndGrid();
    return;
  }

  // Bấm ô liền sau ô cuối -> nối dài thêm 30p (tối đa 6 giờ = 12 khung)
  if (idx === selectedMatchEndIdx + 1) {
    if (idx - selectedMatchStartIdx + 1 > 12) {
      sbToast('Thời lượng tối đa cho mỗi kèo là 6 giờ.', { type: 'warning' });
      return;
    }
    selectedMatchEndIdx = idx;
    syncMatchTimeInputsAndGrid();
    return;
  }

  // Bấm ô bất kỳ khác (trước start, sau end + 1, hoặc chọn lại mốc mới) -> chuyển sang mốc bắt đầu mới ngay lập tức!
  const built = buildContiguousMatchRangeFrom(date, idx, defaultSlotCount);
  if (!built) {
    sbToast('Thời lượng tối thiểu là 60 phút (cần ít nhất 2 khung 30 phút trống liên tiếp).', { type: 'warning' });
    return;
  }
  selectedMatchStartIdx = built.start;
  selectedMatchEndIdx = built.end;
  syncMatchTimeInputsAndGrid();
}

function syncMatchTimeInputsAndGrid() {
  const timeInput = $('#mTime');
  const endInput = $('#mEndTime');
  const badge = $('#mSelectedRangeBadge');
  if (selectedMatchStartIdx >= 0 && selectedMatchEndIdx >= selectedMatchStartIdx) {
    const startHm = ALL_MATCH_SLOTS[selectedMatchStartIdx];
    const endHm = slotIndexToEndTime(selectedMatchEndIdx);
    const mins = (selectedMatchEndIdx - selectedMatchStartIdx + 1) * 30;
    if (timeInput) timeInput.value = startHm;
    if (endInput) endInput.value = endHm;
    if (badge) {
      badge.textContent = `${startHm} – ${endHm} (${formatDurationLabel(mins)})`;
      badge.className = 'rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 tabular-nums';
    }
  } else {
    if (timeInput) timeInput.value = '';
    if (endInput) endInput.value = '';
    if (badge) {
      badge.textContent = 'Chưa chọn khung giờ';
      badge.className = 'rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-600';
    }
  }
  syncMatchDurationButtons();
  renderMatchTimeSlots();
  updateMatchFormSummary();
}

function renderMatchTimeSlots() {
  const container = $('#mTimeSlots');
  if (!container || matchCourtScheduleLoading) return;
  const date = $('#mDate')?.value;
  container.innerHTML = ALL_MATCH_SLOTS.map((t, idx) => {
    const inFuture = isMatchSlotInFuture(date, t);
    const st = getMatchSlotCourtStatus(t);
    const avail = inFuture && st === 'FREE';
    const inRange = avail && selectedMatchStartIdx >= 0 && idx >= selectedMatchStartIdx && idx <= selectedMatchEndIdx;
    const isEdge = inRange && (idx === selectedMatchStartIdx || idx === selectedMatchEndIdx);

    let subLabel = 'Trống';
    let cls = 'border-slate-200 bg-white text-slate-700 hover:border-emerald-500 hover:bg-emerald-50 cursor-pointer';
    if (!inFuture) {
      subLabel = 'Hết hạn';
      cls = 'border-slate-200 bg-slate-100 text-slate-400 line-through cursor-not-allowed';
    } else if (st === 'PLAYING') {
      subLabel = 'Đang chơi';
      cls = 'border-sky-300 bg-sky-100/80 text-sky-800 cursor-not-allowed';
    } else if (st === 'BOOKED') {
      subLabel = 'Đã đặt';
      cls = 'border-rose-200 bg-rose-50 text-rose-600 cursor-not-allowed';
    } else if (st === 'CHILD_BUSY') {
      subLabel = 'Bận';
      cls = 'border-orange-200 bg-orange-50 text-orange-700 cursor-not-allowed';
    } else if (st === 'HELD') {
      subLabel = 'Đang giữ';
      cls = 'border-amber-300 bg-amber-50 text-amber-700 cursor-not-allowed';
    } else if (st === 'MAINTENANCE') {
      subLabel = 'Bảo trì';
      cls = 'border-slate-200 bg-slate-100 text-slate-400 line-through cursor-not-allowed';
    } else if (st === 'EVENT_LOCKED') {
      subLabel = 'Sự kiện';
      cls = 'border-indigo-200 bg-indigo-50 text-indigo-700 cursor-not-allowed';
    } else if (isEdge) {
      subLabel = 'Đã chọn';
      cls = 'border-emerald-700 bg-emerald-600 text-white shadow-sm cursor-pointer';
    } else if (inRange) {
      subLabel = 'Đã chọn';
      cls = 'border-emerald-500 bg-emerald-500 text-white cursor-pointer';
    }

    return `
      <button type="button" ${!avail ? 'disabled' : ''}
              onclick="clickMatchTimeSlot(${idx})"
              class="rounded-xl border py-1.5 px-1 text-center transition ${cls}">
        <div class="text-xs font-bold tabular-nums leading-tight">${t}</div>
        <div class="text-[10px] font-semibold leading-tight mt-0.5 ${inRange ? 'text-emerald-100' : 'opacity-80'}">${subLabel}</div>
      </button>`;
  }).join('');
}

function ensureValidRangeForDate(isoDate) {
  selectedMatchStartIdx = -1;
  selectedMatchEndIdx = -1;
  syncMatchTimeInputsAndGrid();
  loadMatchCourtSchedule();
}

function adjustMatchExisting(delta) {
  const cur = Number($('#mExisting')?.value) || 1;
  if ($('#mExisting')) $('#mExisting').value = String(cur + delta);
  syncMatchSquadUI('existing');
}

function setMatchNeeded(val) {
  if ($('#mNeeded')) $('#mNeeded').value = String(val);
  syncMatchSquadUI('needed');
}

function adjustMatchNeeded(delta) {
  const cur = Number($('#mNeeded')?.value) || 1;
  setMatchNeeded(cur + delta);
}

function syncMatchSquadUI(source = 'init') {
  const maxPlayers = getSelectedCourtMaxPlayers();
  const maxExisting = Math.max(1, maxPlayers - 1);
  const existingInput = $('#mExisting');
  const neededInput = $('#mNeeded');
  const sportLabel = formatMatchSport($('#mSport')?.value || 'FOOTBALL5');

  let existing = Number(existingInput?.value);
  if (!Number.isFinite(existing) || existing < 1) existing = 1;
  if (existing > maxExisting) existing = maxExisting;
  if (existingInput) {
    existingInput.max = String(maxExisting);
    existingInput.value = String(existing);
  }

  const maxNeeded = Math.max(1, maxPlayers - existing);
  let needed = Number(neededInput?.value);
  if (!Number.isFinite(needed) || needed < 1) needed = 1;
  if (needed > maxNeeded) needed = maxNeeded;
  if (neededInput) {
    neededInput.max = String(maxNeeded);
    neededInput.value = String(needed);
  }

  if ($('#mCapacityBadge')) {
    $('#mCapacityBadge').textContent = `Sức chứa sân: tối đa ${maxPlayers} người (${sportLabel})`;
  }

  const presetsEl = $('#mNeededPresets');
  if (presetsEl) {
    const presetCount = Math.min(5, maxNeeded);
    const buttons = [];
    for (let i = 1; i <= presetCount; i++) {
      const active = i === needed;
      buttons.push(`<button type="button" onclick="setMatchNeeded(${i})" class="rounded-lg border px-2.5 py-1 text-xs transition ${
        active
          ? 'border-emerald-600 bg-emerald-50 font-bold text-emerald-800'
          : 'border-slate-200 bg-white font-semibold text-slate-600 hover:border-emerald-400'
      }">${i}</button>`);
    }
    if (maxNeeded > 5) {
      const activeFull = needed === maxNeeded;
      buttons.push(`<button type="button" onclick="setMatchNeeded(${maxNeeded})" class="rounded-lg border px-2 py-1 text-xs transition ${
        activeFull
          ? 'border-emerald-600 bg-emerald-50 font-bold text-emerald-800'
          : 'border-slate-200 bg-white font-semibold text-slate-600 hover:border-emerald-400'
      }">Đủ sân (${maxNeeded})</button>`);
    }
    presetsEl.innerHTML = buttons.join('');
  }

  if ($('#mSquadHint')) {
    const total = existing + needed;
    const remainCap = maxPlayers - total;
    $('#mSquadHint').innerHTML = `Tổng dự kiến: <b class="text-emerald-700">${total}/${maxPlayers} người</b> (nhóm bạn đã có <b>${existing}</b> + tuyển thêm <b>${needed}</b>)${remainCap === 0 ? ' · Đủ sĩ số chuẩn sân' : ''}`;
  }
  syncMatchCompanionRows(Math.max(0, existing - 1));
  updateMatchFormSummary();
}

function applyMatchLevelPreset(text) {
  if ($('#mLevel')) $('#mLevel').value = text;
}

function updateMatchFormSummary() {
  const el = $('#mSummary');
  if (!el) return;
  const courtLabel = $('#mCourt')?.selectedOptions?.[0]?.textContent || $('#mCourt')?.value || 'Chưa chọn sân';
  const date = $('#mDate')?.value;
  const startTime = $('#mTime')?.value;
  const endTime = $('#mEndTime')?.value;
  const existing = Number($('#mExisting')?.value) || 1;
  const needed = Number($('#mNeeded')?.value) || 0;
  const maxPlayers = getSelectedCourtMaxPlayers();
  if (!date || !startTime || !endTime) {
    el.textContent = 'Vui lòng chọn ngày và khung giờ thi đấu.';
    return;
  }
  const startIso = `${date}T${startTime}:00+07:00`;
  const endIso = `${date}T${endTime}:00+07:00`;
  const formatted = formatMatchTimeRange(startIso, endIso);
  el.textContent = `${courtLabel} · ${formatted} · Đã có ${existing} + tuyển ${needed} (${existing + needed}/${maxPlayers} người)`;
}

async function openNewMatch(bookingId = null) {
  if (matchSubmitting) return;
  if (!localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để đăng kèo giao lưu.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  const request = ++matchFormRequest;
  currentMatchBooking = null;
  matchFormReady = !bookingId;
  showMatchFormError('');
  if ($('#mTitle')) $('#mTitle').value = '';
  if ($('#mLevel')) $('#mLevel').value = 'Trình độ trung bình (2–4/5) · Chia sân đều';
  if ($('#mContact')) $('#mContact').value = '';
  if ($('#mExisting')) $('#mExisting').value = '1';
  if ($('#mNeeded')) $('#mNeeded').value = '2';
  if ($('#mCompanionsList')) $('#mCompanionsList').innerHTML = '';
  preferredMatchDuration = 60;
  selectedMatchStartIdx = -1;
  selectedMatchEndIdx = -1;
  loadMyFriendsForMatch();

  if ($('#mBookingLockedBadge')) $('#mBookingLockedBadge').classList.toggle('hidden', !bookingId);
  if ($('#mSchedulePickerBox')) $('#mSchedulePickerBox').classList.toggle('hidden', Boolean(bookingId));
  if ($('#mBookingScheduleSummary')) {
    $('#mBookingScheduleSummary').classList.toggle('hidden', !bookingId);
    $('#mBookingScheduleSummary').textContent = bookingId ? 'Đang tải ngày, giờ và sân từ đơn đặt sân…' : '';
  }
  if ($('#mContext')) {
    $('#mContext').textContent = bookingId
      ? 'Sân, môn và khoảng giờ thi đấu được lấy cố định từ đơn đặt sân đã xác nhận.'
      : 'Chọn ngày, nối chuỗi khung giờ tùy ý (60p – 6h) và sĩ số theo sức chứa sân.';
  }
  ['mSport', 'mCourt', 'mDate', 'mTime', 'mEndTime'].forEach(id => { if ($('#' + id)) $('#' + id).disabled = Boolean(bookingId); });
  document.querySelectorAll('.m-sport-pill').forEach(btn => { btn.disabled = Boolean(bookingId); });
  if ($('#mSubmit')) $('#mSubmit').disabled = Boolean(bookingId);

  if (!bookingId) {
    const { min } = getMatchVnDateBounds();
    const todayHasSlots = ALL_MATCH_SLOTS.some(t => isMatchSlotInFuture(min, t));
    const defaultDate = todayHasSlots ? min : addDaysIso(min, 1);
    if ($('#mDate')) $('#mDate').value = defaultDate;
    selectMatchSport('FOOTBALL5');
    renderMatchDatePills();
    ensureValidRangeForDate(defaultDate);
    syncMatchSquadUI('init');
  }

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
    const vnStart = new Date(new Date(booking.startAt).getTime() + 7 * 3600000).toISOString();
    const vnEnd = booking.endAt
      ? new Date(new Date(booking.endAt).getTime() + 7 * 3600000).toISOString()
      : new Date(new Date(booking.startAt).getTime() + 8 * 3600000).toISOString();
    const ensureOption = (select, value, label) => {
      if (!select) return;
      if (![...select.options].some(option => option.value === value)) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        select.append(option);
      }
      select.value = value;
    };
    ensureOption($('#mSport'), booking.sportCode, formatMatchSport(booking.sportCode));
    document.querySelectorAll('.m-sport-pill').forEach(btn => {
      const active = btn.dataset.sport === booking.sportCode;
      btn.className = active
        ? 'm-sport-pill rounded-xl border border-emerald-600 bg-emerald-50 px-3 py-2 text-xs sm:text-sm font-bold text-emerald-800 opacity-85'
        : 'm-sport-pill rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-400';
    });
    ensureOption($('#mCourt'), booking.courtId, booking.courtId);
    $('#mDate').value = vnStart.slice(0, 10);
    $('#mTime').value = vnStart.slice(11, 16);
    $('#mEndTime').value = vnEnd.slice(11, 16);
    $('#mTitle').value = `Giao lưu ${formatMatchSport(booking.sportCode)} · ${vnStart.slice(8, 10)}/${vnStart.slice(5, 7)}`;
    if ($('#mBookingScheduleSummary')) {
      $('#mBookingScheduleSummary').innerHTML = `
        <b>Từ đơn ${escapeMatchHtml(booking.code)}</b> · Sân <b>${escapeMatchHtml(booking.courtId)}</b> ·
        Ngày <b>${escapeMatchHtml(vnStart.slice(8, 10))}/${escapeMatchHtml(vnStart.slice(5, 7))}/${escapeMatchHtml(vnStart.slice(0, 4))}</b>
        từ <b>${escapeMatchHtml(vnStart.slice(11, 16))} – ${escapeMatchHtml(vnEnd.slice(11, 16))}</b>`;
    }
    currentMatchBooking = booking;
    matchFormReady = true;
    $('#mSubmit').disabled = false;
    syncMatchSquadUI('booking');
  } catch (error) {
    if (request !== matchFormRequest) return;
    if ($('#mBookingScheduleSummary')) $('#mBookingScheduleSummary').classList.add('hidden');
    showMatchFormError(error.message || 'Không tải được đơn đặt sân.');
  }
}

async function submitNewMatch() {
  if (matchSubmitting || !matchFormReady) return;
  const date = $('#mDate')?.value;
  const time = $('#mTime')?.value;
  const endTime = $('#mEndTime')?.value;
  const title = $('#mTitle')?.value?.trim() || '';
  const existingPlayers = Number($('#mExisting')?.value);
  const needed = Number($('#mNeeded')?.value);
  const maxPlayers = getSelectedCourtMaxPlayers();
  const startAt = currentMatchBooking?.startAt || `${date}T${time}:00+07:00`;
  const endAt = currentMatchBooking?.endAt || (date && endTime ? `${date}T${endTime}:00+07:00` : null);
  const startMs = new Date(startAt).getTime();
  const endMs = endAt ? new Date(endAt).getTime() : NaN;
  const durationMinutes = Number.isFinite(endMs) && Number.isFinite(startMs)
    ? Math.round((endMs - startMs) / 60000)
    : 60;

  if (!title || !date || !time || !endTime || !$('#mCourt')?.value
      || !Number.isInteger(existingPlayers) || existingPlayers < 1
      || !Number.isInteger(needed) || needed < 1
      || existingPlayers + needed > maxPlayers
      || !Number.isFinite(startMs) || startMs <= Date.now()
      || !Number.isFinite(endMs) || endMs <= startMs) {
    showMatchFormError(`Vui lòng nhập tiêu đề, chọn khoảng giờ hợp lệ và đảm bảo tổng sĩ số không vượt quá sức chứa sân (${maxPlayers} người).`);
    return;
  }

  const existingMembers = existingPlayers > 1
    ? getCurrentMatchCompanionsData().filter(m => m.fullName)
    : [];
  if (existingPlayers > 1 && existingMembers.length < existingPlayers - 1) {
    showMatchFormError(`Nhóm bạn có ${existingPlayers} người: vui lòng nhập đủ ${existingPlayers - 1} thành viên đi cùng (nhập tay hoặc bấm chọn từ bạn bè).`);
    return;
  }

  const payload = {
    title,
    sportCode: $('#mSport').value,
    court: { id: $('#mCourt').value },
    startAt,
    endAt,
    durationMinutes,
    existingPlayers,
    existingMembers,
    needed,
    note: $('#mLevel')?.value?.trim() || '',
    contactInfo: $('#mContact')?.value?.trim() || ''
  };
  if (currentMatchBooking) payload.bookingId = currentMatchBooking.id;
  matchSubmitting = true;
  $('#mSubmit').disabled = true;
  showMatchFormError('');
  try {
    const response = await fetch('/api/v1/matches', {
      method: 'POST',
      headers: getCommunityHeaders(true),
      body: JSON.stringify(payload)
    });
    const body = await response.json();
    if (!response.ok || !body.success) throw new Error(body.message || 'Không thể đăng kèo.');
    closeModal('createMatchModal');
    sbToast('Đã đăng kèo giao lưu thành công. Bạn có thể quản lý yêu cầu tham gia trong mục Kèo của tôi.', {
      type: 'success',
      title: 'Đăng kèo thành công'
    });
    refreshMatchViews();
  } catch (error) {
    showMatchFormError(error.message || 'Lỗi kết nối, vui lòng kiểm tra lại trước khi thử lại.');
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
  closeModal('joinMatchModal');
  closeModal('leaveMatchModal');
  closeModal('matchDetailModal');
});

function renderTeammates() {
  const el = $('#mates');
  if (!el) return;
  el.innerHTML = '<div class="text-slate-500">Đang tải gợi ý…</div>';
  const sport = $('#mateSport')?.value || 'FOOTBALL5';
  fetch(`/api/v1/recommendations/players?sport=${encodeURIComponent(sport)}`, { headers: getCommunityHeaders() }).then(r => r.json()).then(body => {
    if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được gợi ý');
    el.innerHTML = body.data.length ? body.data.map(p => `<div class="flex items-center gap-3"><div class="grid h-9 w-9 place-items-center rounded-full bg-emerald-50 font-bold text-emerald-700">${escapeMatchHtml((p.name || '?').slice(0, 1))}</div><div class="flex-1"><div class="font-semibold">${escapeMatchHtml(p.name || p.id)}</div><div class="text-xs text-slate-500">${escapeMatchHtml(p.reason || `Cùng môn ${formatMatchSport(sport)} · Trình độ ${p.level || 3}/5`)}</div></div><button class="btn2 !px-2.5 !py-1 text-xs" onclick="addFriendApi('${escapeMatchHtml(p.id)}')">Kết bạn</button><button class="btn2 !px-2.5 !py-1 text-xs" onclick="followPlayerApi('${escapeMatchHtml(p.id)}')">Theo dõi</button></div>`).join('') : '<div class="text-slate-500">Chưa có người chơi phù hợp. Thử môn khác hoặc kết bạn thêm.</div>';
  }).catch(error => { el.innerHTML = `<div class="text-rose-600">${escapeMatchHtml(error.message)}</div>`; });
  renderRecommendedCourts(sport);
}

async function followPlayerApi(id) {
  try {
    const res = await fetch(`/api/v1/players/${encodeURIComponent(id)}/follow`, { method: 'POST', headers: getCommunityHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) sbToast(body.message || 'Không thể theo dõi người chơi này.', { type: 'error' });
    else {
      sbToast('Đã theo dõi! Bạn sẽ nhận thông báo khi họ đăng kèo mới.', { type: 'success' });
      refreshSocialAfterMutation();
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function unfollowPlayerApi(id) {
  try {
    const res = await fetch(`/api/v1/players/${encodeURIComponent(id)}/follow`, { method: 'DELETE', headers: getCommunityHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) sbToast(body.message || 'Không thể bỏ theo dõi.', { type: 'error' });
    else {
      sbToast('Đã bỏ theo dõi người chơi.', { type: 'info' });
      refreshSocialAfterMutation();
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function renderRecommendedCourts(sport = 'FOOTBALL5') {
  const el = $('#courtRecommendations'); if (!el) return;
  el.innerHTML = '<div class="text-slate-500">Đang tải gợi ý sân…</div>';
  try {
    const res = await fetch(`/api/v1/recommendations/courts?sport=${encodeURIComponent(sport)}`, { headers: getCommunityHeaders() });
    const body = await res.json(); if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được gợi ý sân');
    el.innerHTML = body.data?.length ? body.data.map(c => `<div class="flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-2.5"><div><b>${escapeMatchHtml(c.name || c.id)}</b><div class="text-slate-500">${escapeMatchHtml(formatMatchSport(c.sportCode || sport))} · Được gợi ý từ mạng lưới người chơi</div></div><button class="btn2 !px-2.5 !py-1 text-xs" onclick="selectFacilityForSchedule('${escapeMatchHtml(String(c.id || '').split('-').slice(0, 1)[0])}')">Xem sân</button></div>`).join('') : '<div class="text-slate-500">Chưa có sân được bạn bè đặt cho môn này.</div>';
  } catch (error) { el.innerHTML = `<div class="text-rose-600">${escapeMatchHtml(error.message)}</div>`; }
}

async function addFriendApi(id) {
  try {
    const res = await fetch(`/api/v1/friends/${encodeURIComponent(id)}`, { method: 'POST', headers: getCommunityHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) sbToast(body.message || 'Không thể gửi lời mời kết bạn.', { type: 'error' });
    else {
      sbToast(body.message || 'Đã gửi lời mời kết bạn! SĐT sẽ mở khóa sau khi đối phương chấp nhận.', { type: 'success' });
      refreshSocialAfterMutation();
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function acceptFriendRequestApi(id) {
  try {
    const res = await fetch(`/api/v1/friends/${encodeURIComponent(id)}/accept`, { method: 'POST', headers: getCommunityHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) sbToast(body.message || 'Không thể chấp nhận lời mời.', { type: 'error' });
    else {
      sbToast('Đã chấp nhận lời mời kết bạn!', { type: 'success' });
      refreshSocialAfterMutation();
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function rejectFriendRequestApi(id, isCancel = false) {
  try {
    const res = await fetch(`/api/v1/friends/${encodeURIComponent(id)}/reject`, { method: 'POST', headers: getCommunityHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) sbToast(body.message || 'Không thể cập nhật lời mời.', { type: 'error' });
    else {
      sbToast(isCancel ? 'Đã hủy lời mời kết bạn.' : 'Đã từ chối lời mời kết bạn.', { type: 'info' });
      refreshSocialAfterMutation();
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

async function removeFriendApi(id, displayName = '') {
  const ok = await sbConfirm({
    title: 'Hủy kết bạn?',
    message: `Bạn có chắc muốn hủy kết bạn với ${displayName || 'người chơi này'} không?`,
    confirmText: 'Hủy kết bạn',
    cancelText: 'Giữ lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/friends/${encodeURIComponent(id)}`, { method: 'DELETE', headers: getCommunityHeaders() });
    const body = await res.json();
    if (!res.ok || !body.success) sbToast(body.message || 'Không thể hủy kết bạn.', { type: 'error' });
    else {
      sbToast('Đã hủy kết bạn.', { type: 'info' });
      refreshSocialAfterMutation();
    }
  } catch (err) {
    sbToast('Không kết nối được máy chủ. Vui lòng thử lại.', { type: 'error' });
  }
}

function refreshSocialAfterMutation() {
  renderTeammates();
  renderSocialNetworkHub(currentMatchTab !== 'social');
  if (currentMatchTab === 'social' && currentSocialSubTab === 'search') {
    runSocialPlayerSearch(true);
  }
  if (matchFollowingOnly) {
    renderMatches(currentMatchSport);
  }
}

function switchSocialSubTab(subTab) {
  currentSocialSubTab = ['friends', 'requests', 'following', 'followers', 'search'].includes(subTab) ? subTab : 'friends';
  const ids = {
    friends: '#socialSubFriendsBtn',
    requests: '#socialSubRequestsBtn',
    following: '#socialSubFollowingBtn',
    followers: '#socialSubFollowersBtn',
    search: '#socialSubSearchBtn'
  };
  Object.entries(ids).forEach(([key, sel]) => {
    const btn = $(sel);
    if (btn) btn.classList.toggle('on', key === currentSocialSubTab);
  });
  if (currentSocialSubTab === 'search' && !cachedPlayerSearchResults.length) {
    runSocialPlayerSearch(true);
    return;
  }
  renderSocialListItems();
}

function updateSocialCounters() {
  const fc = (cachedSocialNetwork.friends || []).length;
  const reqC = (cachedSocialNetwork.incomingRequests || []).length;
  const ing = (cachedSocialNetwork.following || []).length;
  const ers = (cachedSocialNetwork.followers || []).length;
  if ($('#socialCountFriends')) $('#socialCountFriends').textContent = String(fc);
  if ($('#socialCountRequests')) $('#socialCountRequests').textContent = String(reqC);
  if ($('#socialCountFollowing')) $('#socialCountFollowing').textContent = String(ing);
  if ($('#socialCountFollowers')) $('#socialCountFollowers').textContent = String(ers);
  const badge = $('#socialFriendsBadge');
  if (badge) {
    if (reqC > 0) {
      badge.textContent = `${reqC} mới`;
      badge.className = 'rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white';
      badge.classList.remove('hidden');
    } else if (fc > 0) {
      badge.textContent = String(fc);
      badge.className = 'rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white';
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
}

async function renderSocialNetworkHub(silent = false) {
  const listEl = $('#socialNetworkList');
  if (!localStorage.getItem('sb_token')) {
    cachedSocialNetwork = { friends: [], following: [], followers: [], incomingRequests: [], outgoingRequests: [] };
    updateSocialCounters();
    if (!silent && listEl) {
      listEl.innerHTML = '<div class="card text-sm text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem danh sách bạn bè, lời mời kết bạn, người theo dõi và tìm kiếm người chơi.</div>';
    }
    return;
  }
  if (!silent && listEl && currentSocialSubTab !== 'search') {
    listEl.innerHTML = '<div class="card text-sm text-slate-500">Đang tải mạng lưới bạn bè &amp; theo dõi…</div>';
  }
  try {
    const res = await fetch('/api/v1/social/network', { headers: getCommunityHeaders(), cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) throw new Error(body.message || 'Không tải được mạng lưới xã hội');
    cachedSocialNetwork = {
      friends: Array.isArray(body.data.friends) ? body.data.friends : [],
      following: Array.isArray(body.data.following) ? body.data.following : [],
      followers: Array.isArray(body.data.followers) ? body.data.followers : [],
      incomingRequests: Array.isArray(body.data.incomingRequests) ? body.data.incomingRequests : [],
      outgoingRequests: Array.isArray(body.data.outgoingRequests) ? body.data.outgoingRequests : []
    };
    updateSocialCounters();
    if (!silent && currentSocialSubTab !== 'search') {
      renderSocialListItems();
    }
  } catch (err) {
    if (!silent && listEl) {
      listEl.innerHTML = `<div class="card text-sm text-rose-600">${escapeMatchHtml(err.message)}</div>`;
    }
  }
}

async function runSocialPlayerSearch(keepSubTab = false) {
  const listEl = $('#socialNetworkList');
  if (!localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để tìm kiếm người chơi.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  if (!keepSubTab) {
    currentSocialSubTab = 'search';
    ['#socialSubFriendsBtn', '#socialSubRequestsBtn', '#socialSubFollowingBtn', '#socialSubFollowersBtn', '#socialSubSearchBtn'].forEach(sel => {
      const btn = $(sel);
      if (btn) btn.classList.toggle('on', sel === '#socialSubSearchBtn');
    });
  }
  if (listEl) listEl.innerHTML = '<div class="card text-sm text-slate-500">Đang tìm kiếm người chơi…</div>';
  const q = $('#socialSearchInput')?.value?.trim() || '';
  const sport = $('#socialSearchSport')?.value || 'ALL';
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (sport && sport !== 'ALL') params.set('sport', sport);
  try {
    const res = await fetch(`/api/v1/players/search${params.toString() ? `?${params.toString()}` : ''}`, {
      headers: getCommunityHeaders(),
      cache: 'no-store'
    });
    const body = await res.json();
    if (!res.ok || !body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tìm được người chơi');
    cachedPlayerSearchResults = body.data;
    renderSocialListItems();
  } catch (err) {
    if (listEl) listEl.innerHTML = `<div class="card text-sm text-rose-600">${escapeMatchHtml(err.message)}</div>`;
  }
}

function renderSocialPlayerCard(p) {
  const initial = (p.fullName || p.playerId || '?').trim().slice(0, 1).toUpperCase();
  const badges = [];
  if (p.friend) badges.push('<span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Bạn bè</span>');
  if (p.following) badges.push('<span class="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800">Đang theo dõi</span>');
  if (p.followsMe) badges.push('<span class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">Theo dõi bạn</span>');

  const skills = p.skillLevels || {};
  const sportCodes = Array.from(new Set([...(p.favoriteSports || []), ...Object.keys(skills)]));
  const sportChips = sportCodes.length
    ? sportCodes.map(code => {
        const lvl = skills[code];
        return `<span class="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700">${escapeMatchHtml(formatMatchSport(code))}${lvl ? ` · Lv ${lvl}/5` : ''}</span>`;
      }).join('')
    : '<span class="text-[11px] text-slate-400">Chưa cập nhật môn chơi</span>';

  const phoneHtml = p.phone
    ? (p.friend
        ? `<a href="tel:${escapeMatchHtml(p.phone)}" class="font-semibold text-emerald-700 hover:underline">☎ ${escapeMatchHtml(p.phone)}</a>`
        : `<span class="text-slate-500">SĐT: ${escapeMatchHtml(p.phone)} (kết bạn để mở đầy đủ)</span>`)
    : '';

  const reqStatus = p.friendRequestStatus || (p.friend ? 'FRIEND' : 'NONE');
  let friendBtn = '';
  if (reqStatus === 'FRIEND' || p.friend) {
    friendBtn = `<button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600" onclick="removeFriendApi('${escapeMatchHtml(p.playerId)}', '${escapeMatchHtml(p.fullName)}')">Hủy kết bạn</button>`;
  } else if (reqStatus === 'INCOMING') {
    friendBtn = `
      <button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="acceptFriendRequestApi('${escapeMatchHtml(p.playerId)}')">Chấp nhận</button>
      <button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600" onclick="rejectFriendRequestApi('${escapeMatchHtml(p.playerId)}', false)">Từ chối</button>`;
  } else if (reqStatus === 'OUTGOING') {
    friendBtn = `<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="rejectFriendRequestApi('${escapeMatchHtml(p.playerId)}', true)">Đã gửi lời mời · Hủy</button>`;
  } else {
    friendBtn = `<button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="addFriendApi('${escapeMatchHtml(p.playerId)}')">Gửi lời mời kết bạn</button>`;
  }

  const followBtn = p.following
    ? `<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="unfollowPlayerApi('${escapeMatchHtml(p.playerId)}')">Bỏ theo dõi</button>`
    : `<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="followPlayerApi('${escapeMatchHtml(p.playerId)}')">Theo dõi</button>`;

  return `
    <div class="card !p-3.5 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-start gap-3 min-w-0 flex-1">
        <div class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-50 border border-emerald-200 font-bold text-emerald-700">${escapeMatchHtml(initial)}</div>
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <b class="text-sm text-slate-900 truncate">${escapeMatchHtml(p.fullName || p.playerId)}</b>
            ${badges.join('')}
          </div>
          ${phoneHtml ? `<div class="text-xs">${phoneHtml}</div>` : ''}
          <div class="flex flex-wrap gap-1.5">${sportChips}</div>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1.5 shrink-0">
        ${friendBtn}
        ${followBtn}
      </div>
    </div>`;
}

async function rateMatchParticipantPrompt(matchId, targetUserId, targetName) {
  const ans = await sbPrompt({
    title: `Đánh giá uy tín: ${targetName}`,
    message: 'Đánh giá tinh thần thể thao, đúng giờ và hòa đồng của thành viên trong kèo.',
    fields: [
      {
        name: 'rating',
        label: 'Điểm uy tín',
        type: 'select',
        required: true,
        options: [
          { value: '5', label: '★★★★★ 5/5 – Rất uy tín, đúng giờ' },
          { value: '4', label: '★★★★☆ 4/5 – Tốt, hòa đồng' },
          { value: '3', label: '★★★☆☆ 3/5 – Bình thường' },
          { value: '2', label: '★★☆☆☆ 2/5 – Đến trễ / thiếu nhiệt tình' },
          { value: '1', label: '★☆☆☆☆ 1/5 – Không uy tín / bỏ kèo' }
        ]
      },
      { name: 'comment', label: 'Ghi chú đánh giá', placeholder: 'VD: Đá đẹp, đúng giờ, giao tiếp lịch sự' }
    ],
    confirmText: 'Gửi đánh giá'
  });
  if (!ans) return;
  try {
    const res = await fetch(`/api/v1/matches/${encodeURIComponent(matchId)}/reviews`, {
      method: 'POST',
      headers: getCommunityHeaders(true),
      body: JSON.stringify({ targetUserId, rating: Number(ans.rating) || 5, comment: ans.comment || '' })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể gửi đánh giá uy tín');
    sbToast(`Đã ghi nhận đánh giá uy tín cho ${targetName}.`, { type: 'success' });
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối máy chủ.', { type: 'error' });
  }
}

function renderSocialListItems() {
  const listEl = $('#socialNetworkList');
  if (!listEl) return;
  if (currentSocialSubTab === 'requests') {
    const incoming = cachedSocialNetwork.incomingRequests || [];
    const outgoing = cachedSocialNetwork.outgoingRequests || [];
    if (!incoming.length && !outgoing.length) {
      listEl.innerHTML = '<div class="card text-sm text-slate-500">Hiện không có lời mời kết bạn nào đang chờ xử lý.</div>';
      return;
    }
    let html = '';
    if (incoming.length) {
      html += `<div class="space-y-2"><div class="text-xs font-bold uppercase tracking-wider text-amber-700">Lời mời gửi đến bạn (${incoming.length})</div>${incoming.map(renderSocialPlayerCard).join('')}</div>`;
    }
    if (outgoing.length) {
      html += `<div class="space-y-2"><div class="text-xs font-bold uppercase tracking-wider text-slate-500">Lời mời bạn đã gửi (${outgoing.length})</div>${outgoing.map(renderSocialPlayerCard).join('')}</div>`;
    }
    listEl.innerHTML = html;
    return;
  }
  let items = [];
  let emptyMsg = '';
  if (currentSocialSubTab === 'friends') {
    items = cachedSocialNetwork.friends || [];
    emptyMsg = 'Bạn chưa kết bạn với người chơi nào. Hãy tìm kiếm ở ô phía trên hoặc bấm Kết bạn trong mục Gợi ý bên phải.';
  } else if (currentSocialSubTab === 'following') {
    items = cachedSocialNetwork.following || [];
    emptyMsg = 'Bạn chưa theo dõi ai. Khi theo dõi một người chơi, bạn sẽ nhận thông báo mỗi khi họ đăng kèo mới.';
  } else if (currentSocialSubTab === 'followers') {
    items = cachedSocialNetwork.followers || [];
    emptyMsg = 'Chưa có người chơi nào theo dõi bạn.';
  } else {
    items = cachedPlayerSearchResults || [];
    emptyMsg = 'Không tìm thấy người chơi phù hợp với từ khóa hoặc môn thể thao đã chọn.';
  }
  if (!items.length) {
    listEl.innerHTML = `<div class="card text-sm text-slate-500">${emptyMsg}</div>`;
    return;
  }
  listEl.innerHTML = items.map(renderSocialPlayerCard).join('');
}
