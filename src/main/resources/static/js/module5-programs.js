/**
 * module5-programs.js
 * Phụ trách 2 phân hệ:
 *  1) Giải đấu thể thao (Tournaments: đội tối thiểu, lệ phí, giải thưởng Top đầu, duyệt đội & công bố kết quả)
 *  2) Khóa học thể thao (Sports Courses: tạo khóa, đăng ký học, thanh toán học phí, sĩ số động, quản lý học viên)
 * Dùng chung cho Cổng Khách hàng (/) và Cổng Quản trị (/admin).
 */
let currentTournamentTab = 'all';
let currentTournamentSport = 'ALL';
let cachedTournaments = [];
let activeRegisterTournament = null;

let currentCourseTab = 'all';
let currentCourseSport = 'ALL';
let cachedCourses = [];
let activeEnrollCourse = null;

let adminProgramsSubTab = 'tournaments';
let adminTournamentsCache = [];
let adminCoursesCache = [];

const PROG_SPORT_LABELS = {
  FOOTBALL: 'Bóng đá',
  FOOTBALL5: 'Bóng đá 5 người',
  FOOTBALL7: 'Bóng đá 7 người (Ghép 3 sân 5)',
  BADMINTON: 'Cầu lông',
  VOLLEYBALL: 'Bóng chuyền'
};

const PROG_LEVEL_LABELS = {
  BEGINNER: 'Cơ bản',
  INTERMEDIATE: 'Trung bình',
  ADVANCED: 'Nâng cao',
  ALL: 'Mọi trình độ'
};

function escProg(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function progHeaders(withJson = false) {
  const h = {};
  if (withJson) h['Content-Type'] = 'application/json';
  const token = localStorage.getItem('sb_token');
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function formatVndProg(amount) {
  const n = Number(amount) || 0;
  if (n <= 0) return 'Miễn phí';
  return n.toLocaleString('vi-VN') + 'đ';
}

function formatDateVnProg(iso) {
  if (!iso) return '—';
  const parts = String(iso).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

function progStatusTag(status) {
  const map = {
    OPEN: ['Đang mở đăng ký', 'bg-emerald-50 border border-emerald-200 text-emerald-700'],
    FULL: ['Đã đủ chỗ', 'bg-sky-50 border border-sky-200 text-sky-700'],
    IN_PROGRESS: ['Đang diễn ra', 'bg-amber-50 border border-amber-200 text-amber-800'],
    COMPLETED: ['Đã hoàn tất', 'bg-slate-100 border border-slate-200 text-slate-700'],
    CLOSED: ['Đã đóng', 'bg-slate-100 border border-slate-200 text-slate-600'],
    CANCELED: ['Đã hủy', 'bg-rose-50 border border-rose-200 text-rose-700']
  };
  const [label, cls] = map[status] || [status || '—', 'bg-slate-100 text-slate-700'];
  return `<span class="tag ${cls} shrink-0">${escProg(label)}</span>`;
}

function regStatusBadge(status) {
  const map = {
    PENDING: ['Chờ BTC duyệt', 'bg-amber-100 text-amber-900'],
    APPROVED: ['Đã được duyệt', 'bg-emerald-100 text-emerald-800'],
    REJECTED: ['Bị từ chối (đã hoàn lệ phí)', 'bg-rose-100 text-rose-800'],
    WITHDRAWN: ['Đã rút đội', 'bg-slate-200 text-slate-700'],
    ENROLLED: ['Đã đăng ký học', 'bg-emerald-100 text-emerald-800'],
    COMPLETED: ['Đã hoàn thành khóa học', 'bg-sky-100 text-sky-800'],
    CANCELED: ['Đã hủy (đã hoàn phí)', 'bg-slate-200 text-slate-700']
  };
  const [label, cls] = map[status] || [status, 'bg-slate-100 text-slate-700'];
  return `<span class="rounded-full px-2.5 py-0.5 text-[11px] font-bold ${cls}">${escProg(label)}</span>`;
}

function refreshProgramViews() {
  if ($('#tournamentFeed')) renderTournaments();
  if ($('#courseFeed')) renderCourses();
  if ($('#adminProgramsRoot')) renderAdminPrograms();
}

/* ============================================================================
 * 1. GIẢI ĐẤU THỂ THAO — CỔNG KHÁCH HÀNG
 * ============================================================================ */
function switchTournamentTab(tab) {
  currentTournamentTab = tab === 'mine' ? 'mine' : 'all';
  const allBtn = $('#tourTabAllBtn');
  const mineBtn = $('#tourTabMineBtn');
  const filters = $('#tourSportFilters');
  if (allBtn) {
    allBtn.setAttribute('aria-selected', String(currentTournamentTab === 'all'));
    allBtn.className = currentTournamentTab === 'all'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (mineBtn) {
    mineBtn.setAttribute('aria-selected', String(currentTournamentTab === 'mine'));
    mineBtn.className = currentTournamentTab === 'mine'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (filters) filters.classList.toggle('hidden', currentTournamentTab === 'mine');
  renderTournaments();
}

function filterTournaments(sport, el) {
  if (el) selectChip(el);
  currentTournamentSport = sport;
  renderTournaments();
}

function renderTournaments() {
  const el = $('#tournamentFeed');
  if (!el) return;
  if (currentTournamentTab === 'mine' && !localStorage.getItem('sb_token')) {
    el.innerHTML = '<div class="card lg:col-span-2 text-sm text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem các giải đấu đội bạn đã đăng ký.</div>';
    return;
  }
  el.innerHTML = '<div class="card lg:col-span-2 text-sm text-slate-500">Đang tải danh sách giải đấu…</div>';
  const url = currentTournamentTab === 'mine'
    ? '/api/v1/tournaments/mine'
    : `/api/v1/tournaments${currentTournamentSport === 'ALL' ? '' : `?sport=${encodeURIComponent(currentTournamentSport)}`}`;

  fetch(url, { headers: progHeaders(), cache: 'no-store' })
    .then(r => r.json())
    .then(body => {
      if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được danh sách giải đấu');
      cachedTournaments = body.data;
      if (!body.data.length) {
        el.innerHTML = `<div class="card lg:col-span-2 text-sm text-slate-500">${
          currentTournamentTab === 'mine'
            ? 'Bạn chưa đăng ký đội cho giải đấu nào.'
            : 'Chưa có giải đấu nào cho môn này.'
        }</div>`;
        return;
      }
      el.innerHTML = body.data.map(renderTournamentCard).join('');
    })
    .catch(err => {
      el.innerHTML = `<div class="card lg:col-span-2 text-sm text-rose-600">${escProg(err.message)}</div>`;
    });
}

function renderTournamentCard(t) {
  const pct = Math.min(100, Math.round(((Number(t.approvedTeamsCount) || 0) / Math.max(1, Number(t.maxTeams) || 1)) * 100));
  const topPrize = (t.prizes || []).find(p => p.rank === 1) || (t.prizes || [])[0];
  const myReg = t.myRegistration;
  const hasActiveReg = myReg && (myReg.status === 'PENDING' || myReg.status === 'APPROVED');

  const actions = [`<button type="button" class="btn2 !py-1.5 !px-3 text-xs" onclick="openTournamentDetail('${escProg(t.id)}')">Chi tiết &amp; Giải thưởng</button>`];
  if (hasActiveReg) {
    if (t.status === 'OPEN') {
      actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs !text-rose-600" onclick="withdrawTournamentApi('${escProg(t.id)}')">Rút đội</button>`);
    }
  } else if (t.status === 'OPEN' && t.remainingTeamSlots > 0) {
    actions.push(`<button type="button" class="btn !py-1.5 !px-3 text-xs" onclick="openTournamentRegisterModal('${escProg(t.id)}')">Đăng ký đội</button>`);
  }

  return `
    <div class="card space-y-3 flex flex-col justify-between">
      <div class="space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-bold text-emerald-700">${escProg(PROG_SPORT_LABELS[t.sportCode] || t.sportCode)}</span>
              ${myReg ? regStatusBadge(myReg.status) : ''}
            </div>
            <h3 class="mt-1 text-base font-extrabold text-slate-900 leading-snug">${escProg(t.title)}</h3>
          </div>
          ${progStatusTag(t.status)}
        </div>

        <p class="text-xs text-slate-600 line-clamp-2">${escProg(t.description || '')}</p>

        <div class="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
          <div><span class="text-slate-500">Thời gian:</span> <b class="text-slate-900">${escProg(formatDateVnProg(t.startDate))} – ${escProg(formatDateVnProg(t.endDate))}</b></div>
          <div><span class="text-slate-500">Hạn ĐK:</span> <b class="text-slate-900">${escProg(formatDateVnProg(t.registrationDeadline))}</b></div>
          <div><span class="text-slate-500">Đội hình tối thiểu:</span> <b class="text-slate-900">${t.minPlayersPerTeam} – ${t.maxPlayersPerTeam} người</b></div>
          <div><span class="text-slate-500">Lệ phí tham gia:</span> <b class="text-emerald-700 tabular-nums">${escProg(formatVndProg(t.entryFeeVnd))}</b></div>
        </div>

        ${t.status === 'COMPLETED' && t.standings && t.standings.length ? `
          <div class="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-950 space-y-0.5">
            <div class="font-bold">Kết quả chung cuộc</div>
            ${t.standings.slice(0, 3).map(s => `<div>Hạng ${s.rank} (${escProg(s.prizeTitle)}): <b>${escProg(s.teamName)}</b></div>`).join('')}
          </div>` : (topPrize ? `
          <div class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
            <span class="font-bold">Tổng thưởng ${escProg(formatVndProg(t.totalPrizePoolVnd))}</span> · Top 1: ${escProg(topPrize.rewardText || formatVndProg(topPrize.amountVnd))}
          </div>` : '')}

        ${t.status === 'CANCELED' && t.cancelReason ? `
          <div class="rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-800">
            <b>Lý do hủy:</b> ${escProg(t.cancelReason)}
          </div>` : ''}

        ${myReg ? `
          <div class="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-950">
            Đội của bạn: <b>${escProg(myReg.teamName)}</b> (${(myReg.members || []).length} thành viên) · Lệ phí: <b>${myReg.paymentStatus === 'PAID' ? 'Đã nộp' : myReg.paymentStatus === 'REFUNDED' ? 'Đã hoàn' : 'Chưa nộp'}</b>
          </div>` : ''}

        <div class="space-y-1">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span>Đã duyệt <b>${t.approvedTeamsCount}/${t.maxTeams}</b> đội (tối thiểu <b>${t.minTeams || 2}</b>)${t.pendingTeamsCount ? ` · ${t.pendingTeamsCount} chờ duyệt` : ''}</span>
            <span class="font-semibold ${t.status === 'COMPLETED' || t.status === 'CANCELED' ? 'text-slate-600' : 'text-emerald-700'}">${t.status === 'COMPLETED' ? 'Đã kết thúc &amp; trao giải' : t.status === 'CANCELED' ? 'Đã hủy (hoàn lệ phí)' : `Còn ${t.remainingTeamSlots} suất`}</span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full bg-emerald-500" style="width:${pct}%"></div>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
        <span class="text-[11px] text-slate-500 truncate">${escProg(t.facilityName || t.facilityId)}</span>
        <div class="flex flex-wrap gap-2">${actions.join('')}</div>
      </div>
    </div>`;
}

let cachedTourFriends = [];

async function loadFriendsForTournamentModal() {
  const bar = $('#trFriendPickerBar');
  if (!localStorage.getItem('sb_token')) {
    cachedTourFriends = [];
    if (bar) bar.innerHTML = '';
    return;
  }
  try {
    const res = await fetch('/api/v1/friends', { headers: progHeaders(), cache: 'no-store' });
    const body = await res.json();
    cachedTourFriends = (res.ok && body.success && Array.isArray(body.data)) ? body.data : [];
  } catch (e) {
    cachedTourFriends = [];
  }
  if (!bar) return;
  if (!cachedTourFriends.length) {
    bar.innerHTML = '<span class="text-[11px] text-slate-500">Chưa có bạn bè trên hệ thống — bạn có thể nhập tay danh sách đội bên dưới hoặc kết bạn ở mục Ghép kèo.</span>';
    return;
  }
  bar.innerHTML = '<span class="text-[11px] font-semibold text-slate-600">Thêm nhanh từ bạn bè:</span>' +
    cachedTourFriends.map(f => `
      <button type="button" onclick="pickFriendForTournamentMember('${escProg(f.playerId)}')"
              class="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 transition cursor-pointer">
        + ${escProg(f.fullName)}
      </button>`).join('');
}

function pickFriendForTournamentMember(playerId) {
  const friend = cachedTourFriends.find(f => f.playerId === playerId);
  if (!friend) return;
  const rows = [...document.querySelectorAll('.tr-member-row')];
  if (rows.some(r => r.dataset.userId === playerId)) {
    sbToast(`${friend.fullName} đã có trong danh sách thành viên đội.`, { type: 'info' });
    return;
  }
  let target = rows.find(r => !r.querySelector('.tr-m-name')?.value?.trim());
  if (!target) {
    addTournamentMemberRow({ userId: friend.playerId, fullName: friend.fullName, phone: friend.phone || '', position: 'Bạn bè' });
    return;
  }
  target.dataset.userId = friend.playerId;
  const nameIn = target.querySelector('.tr-m-name');
  const phoneIn = target.querySelector('.tr-m-phone');
  const posIn = target.querySelector('.tr-m-pos');
  if (nameIn) nameIn.value = friend.fullName || '';
  if (phoneIn) phoneIn.value = friend.phone || '';
  if (posIn && !posIn.value.trim()) posIn.value = 'Thành viên';
  updateTournamentRosterCounter();
}

function openTournamentRegisterModal(tournamentId) {
  if (!localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để đăng ký đội tham dự giải đấu.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  const tour = cachedTournaments.find(t => t.id === tournamentId);
  if (!tour) return;
  activeRegisterTournament = tour;
  if ($('#trModalTitle')) $('#trModalTitle').textContent = tour.title;
  if ($('#trModalSubtitle')) {
    $('#trModalSubtitle').textContent = `${PROG_SPORT_LABELS[tour.sportCode] || tour.sportCode} · ${tour.facilityName || tour.facilityId} · Khai mạc ${formatDateVnProg(tour.startDate)}`;
  }
  if ($('#trRosterRequirement')) {
    $('#trRosterRequirement').textContent = `Bắt buộc từ ${tour.minPlayersPerTeam} đến ${tour.maxPlayersPerTeam} thành viên để đủ điều kiện tham dự.`;
  }
  if ($('#trFeeDisplay')) $('#trFeeDisplay').textContent = formatVndProg(tour.entryFeeVnd);
  if (typeof renderDynamicVietQr === 'function') {
    renderDynamicVietQr('trVietQrBox', tour.entryFeeVnd, `TOUR-FEE-${tour.id}`, 'Quét mã VietQR để nộp lệ phí tham dự giải đấu');
  }
  if ($('#trTeamName')) $('#trTeamName').value = '';
  if ($('#trCaptainPhone')) $('#trCaptainPhone').value = '';
  if ($('#trNote')) $('#trNote').value = '';
  showTournamentRegError('');
  loadFriendsForTournamentModal();

  const listEl = $('#trMembersList');
  if (listEl) {
    listEl.innerHTML = '';
    const initialRows = Math.max(1, Number(tour.minPlayersPerTeam) || 5);
    for (let i = 0; i < initialRows; i++) {
      addTournamentMemberRow(i === 0 ? { position: 'Đội trưởng' } : {});
    }
  }
  updateTournamentRosterCounter();
  openModal('tournamentRegisterModal');
}

function showTournamentRegError(msg) {
  const el = $('#trError');
  if (!el) return;
  if (!msg) { el.textContent = ''; el.classList.add('hidden'); }
  else { el.textContent = msg; el.classList.remove('hidden'); }
}

function addTournamentMemberRow(prefill = {}) {
  const listEl = $('#trMembersList');
  if (!listEl) return;
  const maxAllowed = activeRegisterTournament?.maxPlayersPerTeam || 15;
  if (listEl.children.length >= maxAllowed) {
    sbToast(`Đội chỉ được đăng ký tối đa ${maxAllowed} thành viên.`, { type: 'warning' });
    return;
  }
  const idx = listEl.children.length + 1;
  const row = document.createElement('div');
  row.className = 'tr-member-row grid grid-cols-12 gap-1.5 items-center';
  row.dataset.userId = prefill.userId || '';
  row.innerHTML = `
    <input class="in !py-1.5 !text-xs col-span-5 tr-m-name" placeholder="Họ tên thành viên #${idx}" value="${escProg(prefill.fullName || '')}" oninput="this.parentElement.dataset.userId=''; updateTournamentRosterCounter()">
    <input class="in !py-1.5 !text-xs col-span-3 tr-m-phone" placeholder="SĐT" value="${escProg(prefill.phone || '')}">
    <input class="in !py-1.5 !text-xs col-span-3 tr-m-pos" placeholder="Vị trí" value="${escProg(prefill.position || '')}">
    <button type="button" class="col-span-1 rounded-lg py-1.5 text-xs font-bold text-slate-400 hover:bg-rose-50 hover:text-rose-600" onclick="this.parentElement.remove(); updateTournamentRosterCounter();" aria-label="Xóa dòng">✕</button>`;
  listEl.appendChild(row);
  updateTournamentRosterCounter();
}

function updateTournamentRosterCounter() {
  const rows = [...document.querySelectorAll('.tr-member-row')];
  const filled = rows.filter(r => r.querySelector('.tr-m-name')?.value?.trim()).length;
  const minReq = activeRegisterTournament?.minPlayersPerTeam || 1;
  const badge = $('#trRosterCounter');
  if (badge) {
    badge.textContent = `${filled}/${minReq} thành viên tối thiểu`;
    badge.className = filled >= minReq
      ? 'rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800'
      : 'rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900';
  }
}

async function submitTournamentRegistration() {
  if (!activeRegisterTournament) return;
  const teamName = $('#trTeamName')?.value?.trim() || '';
  const captainPhone = $('#trCaptainPhone')?.value?.trim() || '';
  const paymentMethod = $('#trPayMethod')?.value || 'TRANSFER';
  const note = $('#trNote')?.value?.trim() || '';
  const members = [...document.querySelectorAll('.tr-member-row')]
    .map((r, i) => ({
      userId: r.dataset.userId || null,
      fullName: r.querySelector('.tr-m-name')?.value?.trim() || '',
      phone: r.querySelector('.tr-m-phone')?.value?.trim() || '',
      position: r.querySelector('.tr-m-pos')?.value?.trim() || '',
      jerseyNumber: String(i + 1)
    }))
    .filter(m => m.fullName);

  if (!teamName) {
    showTournamentRegError('Vui lòng nhập tên đội tham dự.');
    return;
  }
  if (members.length < activeRegisterTournament.minPlayersPerTeam) {
    showTournamentRegError(`Đội phải điền tối thiểu ${activeRegisterTournament.minPlayersPerTeam} thành viên (hiện mới có ${members.length}).`);
    return;
  }

  const btn = $('#trSubmitBtn');
  if (btn) btn.disabled = true;
  showTournamentRegError('');
  try {
    const res = await fetch(`/api/v1/tournaments/${encodeURIComponent(activeRegisterTournament.id)}/register`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({ teamName, captainPhone, members, paymentMethod, note })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể đăng ký đội');
    closeModal('tournamentRegisterModal');
    sbToast('Đã nộp lệ phí và gửi hồ sơ đăng ký đội. Ban tổ chức sẽ sớm duyệt đội của bạn.', {
      type: 'success',
      title: 'Đăng ký giải thành công'
    });
    refreshProgramViews();
  } catch (err) {
    showTournamentRegError(err.message || 'Lỗi kết nối máy chủ.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function withdrawTournamentApi(tournamentId) {
  const ok = await sbConfirm({
    title: 'Rút đội khỏi giải đấu?',
    message: 'Hồ sơ đăng ký đội của bạn sẽ bị hủy và lệ phí đã nộp sẽ được hoàn lại.',
    confirmText: 'Rút đội',
    cancelText: 'Quay lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/tournaments/${encodeURIComponent(tournamentId)}/withdraw`, {
      method: 'POST',
      headers: progHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể rút đội');
    sbToast('Đã rút đội khỏi giải đấu và ghi nhận hoàn lệ phí.', { type: 'success' });
    refreshProgramViews();
  } catch (err) {
    sbToast(err.message || 'Không thể kết nối máy chủ.', { type: 'error' });
  }
}

async function openTournamentDetail(tournamentId) {
  if ($('#tdTitle')) $('#tdTitle').textContent = 'Đang tải chi tiết giải đấu…';
  if ($('#tdBody')) $('#tdBody').innerHTML = '<div class="text-slate-500">Đang tải thông tin…</div>';
  if ($('#tdActions')) $('#tdActions').innerHTML = '';
  openModal('tournamentDetailModal');
  try {
    const res = await fetch(`/api/v1/tournaments/${encodeURIComponent(tournamentId)}`, {
      headers: progHeaders(),
      cache: 'no-store'
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) throw new Error(body.message || 'Không tải được chi tiết giải đấu');
    const t = body.data;
    if ($('#tdTitle')) $('#tdTitle').textContent = t.title;
    if ($('#tdBadges')) {
      $('#tdBadges').innerHTML = `
        <span class="tag bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px]">${escProg(PROG_SPORT_LABELS[t.sportCode] || t.sportCode)}</span>
        ${progStatusTag(t.status)}`;
    }
    const prizesHtml = (t.prizes || []).map(p => `
      <div class="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs">
        <span class="font-bold text-amber-950">#${p.rank} · ${escProg(p.title)}</span>
        <span class="font-semibold text-amber-900">${escProg(p.rewardText || formatVndProg(p.amountVnd))}</span>
      </div>`).join('');

    const standingsHtml = (t.standings && t.standings.length)
      ? `<div class="space-y-2">
           <div class="font-bold text-slate-900">Kết quả &amp; Đội đoạt giải chính thức</div>
           <div class="space-y-1.5">${t.standings.map(s => `
             <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
               <div><b>Hạng ${s.rank} · ${escProg(s.teamName)}</b> <span class="text-emerald-800">(${escProg(s.prizeTitle)})</span></div>
               <div class="font-semibold text-emerald-900">${escProg(s.rewardText)}</div>
             </div>`).join('')}</div>
         </div>`
      : '';

    const approvedHtml = `
      <div class="space-y-2">
        <div class="font-bold text-slate-800">Các đội đã được duyệt (${(t.approvedTeams || []).length}/${t.maxTeams})</div>
        ${(t.approvedTeams && t.approvedTeams.length)
          ? `<div class="grid gap-2 sm:grid-cols-2">${t.approvedTeams.map(tm => `
              <div class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
                <div class="font-bold text-slate-900">${escProg(tm.teamName)}</div>
                <div class="text-slate-500">Đội trưởng: ${escProg(tm.captainName)} · ${tm.memberCount} thành viên</div>
              </div>`).join('')}</div>`
          : '<div class="text-xs text-slate-500">Chưa có đội nào được duyệt chính thức.</div>'}
      </div>`;

    if ($('#tdBody')) {
      $('#tdBody').innerHTML = `
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 grid gap-2 sm:grid-cols-2 text-xs sm:text-sm">
          <div><span class="text-slate-500">Cơ sở:</span> <b>${escProg(t.facilityName || t.facilityId)}</b></div>
          <div><span class="text-slate-500">Thời gian:</span> <b>${escProg(formatDateVnProg(t.startDate))} – ${escProg(formatDateVnProg(t.endDate))}</b></div>
          <div><span class="text-slate-500">Sĩ số đội:</span> <b>${t.minPlayersPerTeam} – ${t.maxPlayersPerTeam} người/đội</b></div>
          <div><span class="text-slate-500">Lệ phí:</span> <b class="text-emerald-700">${escProg(formatVndProg(t.entryFeeVnd))}</b></div>
          ${t.facilityAddress ? `<div class="sm:col-span-2"><span class="text-slate-500">Địa chỉ:</span> ${escProg(t.facilityAddress)}</div>` : ''}
          ${t.description ? `<div class="sm:col-span-2 text-slate-700">${escProg(t.description)}</div>` : ''}
        </div>
        <div class="space-y-2">
          <div class="font-bold text-slate-800">Cơ cấu giải thưởng (Tổng: ${escProg(formatVndProg(t.totalPrizePoolVnd))})</div>
          <div class="space-y-1.5">${prizesHtml || '<div class="text-xs text-slate-500">Đang cập nhật.</div>'}</div>
        </div>
        ${standingsHtml}
        ${approvedHtml}`;
    }

    const myReg = t.myRegistration;
    const hasActive = myReg && (myReg.status === 'PENDING' || myReg.status === 'APPROVED');
    const btns = [];
    if (!hasActive && t.status === 'OPEN' && t.remainingTeamSlots > 0) {
      btns.push(`<button type="button" class="btn" onclick="closeModal('tournamentDetailModal'); openTournamentRegisterModal('${escProg(t.id)}')">Đăng ký đội ngay</button>`);
    }
    btns.push('<button type="button" class="btn2" onclick="closeModal(\'tournamentDetailModal\')">Đóng</button>');
    if ($('#tdActions')) $('#tdActions').innerHTML = btns.join('');
  } catch (err) {
    if ($('#tdBody')) $('#tdBody').innerHTML = `<div class="text-rose-600">${escProg(err.message)}</div>`;
  }
}

/* ============================================================================
 * 2. KHÓA HỌC THỂ THAO — CỔNG KHÁCH HÀNG
 * ============================================================================ */
function switchCourseTab(tab) {
  currentCourseTab = tab === 'mine' ? 'mine' : 'all';
  const allBtn = $('#courseTabAllBtn');
  const mineBtn = $('#courseTabMineBtn');
  if (allBtn) {
    allBtn.setAttribute('aria-selected', String(currentCourseTab === 'all'));
    allBtn.className = currentCourseTab === 'all'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (mineBtn) {
    mineBtn.setAttribute('aria-selected', String(currentCourseTab === 'mine'));
    mineBtn.className = currentCourseTab === 'mine'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  renderCourses();
}

function filterCoursesSport(sport, el) {
  if (el) selectChip(el);
  currentCourseSport = sport;
  renderCourses();
}

function renderCourses() {
  const el = $('#courseFeed');
  if (!el) return;
  if (currentCourseTab === 'mine' && !localStorage.getItem('sb_token')) {
    el.innerHTML = '<div class="card lg:col-span-2 text-sm text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem các khóa học bạn đã đăng ký.</div>';
    return;
  }
  el.innerHTML = '<div class="card lg:col-span-2 text-sm text-slate-500">Đang tải danh sách khóa học…</div>';
  const level = $('#courseLevelFilter')?.value || 'ALL';
  const params = new URLSearchParams();
  if (currentCourseSport !== 'ALL') params.set('sport', currentCourseSport);
  if (level !== 'ALL') params.set('level', level);
  const url = currentCourseTab === 'mine'
    ? '/api/v1/courses/mine'
    : `/api/v1/courses${params.toString() ? `?${params.toString()}` : ''}`;

  fetch(url, { headers: progHeaders(), cache: 'no-store' })
    .then(r => r.json())
    .then(body => {
      if (!body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được danh sách khóa học');
      cachedCourses = body.data;
      if (!body.data.length) {
        el.innerHTML = `<div class="card lg:col-span-2 text-sm text-slate-500">${
          currentCourseTab === 'mine' ? 'Bạn chưa đăng ký khóa học nào.' : 'Chưa có khóa học phù hợp bộ lọc hiện tại.'
        }</div>`;
        return;
      }
      el.innerHTML = body.data.map(renderCourseCard).join('');
    })
    .catch(err => {
      el.innerHTML = `<div class="card lg:col-span-2 text-sm text-rose-600">${escProg(err.message)}</div>`;
    });
}

function formatInstructorsHtml(c) {
  const list = Array.isArray(c.instructors) && c.instructors.length
    ? c.instructors
    : (c.coachName ? [{ fullName: c.coachName, role: 'PRIMARY', bio: c.coachBio || '' }] : []);
  if (!list.length) return '<div><span class="text-slate-500">Giáo viên:</span> Chưa cập nhật</div>';
  return list.map(ins => {
    const isPrimary = (ins.role || 'PRIMARY') === 'PRIMARY';
    const roleBadge = isPrimary
      ? '<span class="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">GV chính</span>'
      : '<span class="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">GV phụ</span>';
    const contactChips = [];
    if (c.instructorContactUnlocked && ins.phone) {
      contactChips.push(`<a href="tel:${escProg(ins.phone)}" class="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100">☎ ${escProg(ins.phone)}</a>`);
    }
    if (c.instructorContactUnlocked && ins.email) {
      contactChips.push(`<a href="mailto:${escProg(ins.email)}" class="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100">✉ ${escProg(ins.email)}</a>`);
    }
    return `
      <div class="space-y-1">
        <div class="flex flex-wrap items-baseline gap-1.5">${roleBadge} <b class="text-slate-900">${escProg(ins.fullName)}</b>${ins.bio ? `<span class="text-slate-500">— ${escProg(ins.bio)}</span>` : ''}</div>
        ${contactChips.length ? `<div class="flex flex-wrap items-center gap-1.5 pl-1">${contactChips.join('')}</div>` : ''}
      </div>`;
  }).join('');
}

function formatCourseContactBoxHtml(c) {
  const hasHotline = !!(c.facilityHotline || c.facilityEmail);
  const hotlineHtml = hasHotline ? `
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-slate-500">Hotline tư vấn cơ sở:</span>
      ${c.facilityHotline ? `<a href="tel:${escProg(c.facilityHotline)}" class="font-bold text-emerald-700 hover:underline">${escProg(c.facilityHotline)}</a>` : ''}
      ${c.facilityHotline && c.facilityEmail ? '<span class="text-slate-400">·</span>' : ''}
      ${c.facilityEmail ? `<a href="mailto:${escProg(c.facilityEmail)}" class="font-semibold text-sky-700 hover:underline">${escProg(c.facilityEmail)}</a>` : ''}
    </div>` : '';

  const privacyNote = c.instructorContactUnlocked
    ? '<div class="text-[11px] font-semibold text-emerald-700">✓ Đã mở khóa SĐT / Email liên hệ trực tiếp với giáo viên.</div>'
    : '<div class="text-[11px] text-slate-500">🔒 SĐT &amp; Email giáo viên sẽ tự động mở khóa sau khi bạn đăng ký khóa học (liên hệ Hotline cơ sở nếu cần tư vấn trước).</div>';

  return `
    <div class="rounded-xl border border-slate-200 bg-white/80 px-2.5 py-2 text-xs space-y-1">
      ${hotlineHtml}
      ${privacyNote}
    </div>`;
}

function renderCourseCard(c) {
  const pct = Math.min(100, Math.round(((Number(c.enrolledCount) || 0) / Math.max(1, Number(c.maxStudents) || 1)) * 100));
  const myEnr = c.myEnrollment;
  const isEnrolled = myEnr && myEnr.status === 'ENROLLED';

  const actions = [];
  if (c.ratingCount > 0) {
    actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs" onclick="viewCourseReviewsApi('${escProg(c.id)}', '${escProg(c.title)}')">★ ${Number(c.ratingAvg || 0).toFixed(1)} (${c.ratingCount})</button>`);
  }
  if (myEnr && (myEnr.status === 'COMPLETED' || (myEnr.status === 'ENROLLED' && c.status === 'COMPLETED'))) {
    actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs !text-amber-700" onclick="openCourseReviewPrompt('${escProg(c.id)}', '${escProg(c.title)}')">Đánh giá khóa học</button>`);
  }
  if (isEnrolled) {
    if (c.status === 'OPEN' || c.status === 'FULL') {
      actions.push(`<button type="button" class="btn2 !py-1.5 !px-3 text-xs !text-rose-600" onclick="cancelCourseEnrollmentApi('${escProg(c.id)}')">Hủy đăng ký</button>`);
    }
  } else if (c.status === 'OPEN' && c.remainingSeats > 0) {
    actions.push(`<button type="button" class="btn !py-1.5 !px-3 text-xs" onclick="openCourseEnrollModal('${escProg(c.id)}')">Đăng ký học</button>`);
  } else if (c.status === 'IN_PROGRESS' && c.remainingSeats > 0) {
    actions.push(`<button type="button" class="btn !py-1.5 !px-3 text-xs" onclick="openCourseEnrollModal('${escProg(c.id)}')">Đăng ký học giữa chừng</button>`);
  }

  return `
    <div class="card space-y-3 flex flex-col justify-between">
      <div class="space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-bold text-emerald-700">${escProg(PROG_SPORT_LABELS[c.sportCode] || c.sportCode)}</span>
              <span class="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800">${escProg(PROG_LEVEL_LABELS[c.level] || c.level)}</span>
              ${myEnr ? regStatusBadge(myEnr.status) : ''}
            </div>
            <h3 class="mt-1 text-base font-extrabold text-slate-900 leading-snug">${escProg(c.title)}</h3>
          </div>
          ${progStatusTag(c.status)}
        </div>

        <p class="text-xs text-slate-600">${escProg(c.description || '')}</p>

        <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs space-y-1.5">
          <div class="space-y-1">${formatInstructorsHtml(c)}</div>
          <div class="pt-1 border-t border-slate-200/70 space-y-1">
            <div><span class="text-slate-500">Lịch học:</span> <b class="text-slate-900">${escProg(c.scheduleText)}</b> (${c.totalSessions} buổi)</div>
            <div><span class="text-slate-500">Khai giảng:</span> <b class="text-slate-900">${escProg(formatDateVnProg(c.startDate))}</b>${c.courtId ? ` · Sân <b>${escProg(c.courtId)}</b>` : ''}</div>
            <div><span class="text-slate-500">Địa điểm:</span> ${escProg(c.facilityName || c.facilityId)}${c.facilityAddress ? ` (${escProg(c.facilityAddress)})` : ''}</div>
          </div>
        </div>

        ${formatCourseContactBoxHtml(c)}

        ${c.status === 'CANCELED' && c.cancelReason ? `
          <div class="rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-800">
            <b>Lý do hủy lớp:</b> ${escProg(c.cancelReason)}
          </div>` : ''}

        <div class="space-y-1">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span>Sĩ số: <b>${c.enrolledCount}/${c.maxStudents}</b> HV (tối thiểu <b>${c.minStudents || 1}</b>)</span>
            <span class="font-semibold ${c.status === 'COMPLETED' || c.status === 'CLOSED' || c.status === 'CANCELED' ? 'text-slate-600' : c.remainingSeats > 0 ? 'text-emerald-700' : 'text-sky-700'}">${
              c.status === 'COMPLETED' ? 'Đã bế giảng'
                : c.status === 'CANCELED' ? 'Đã hủy (hoàn học phí)'
                : c.status === 'CLOSED' ? 'Đã đóng tuyển sinh'
                : c.status === 'IN_PROGRESS' ? (c.remainingSeats > 0 ? `Đang diễn ra · Còn ${c.remainingSeats} chỗ (vào học giữa chừng)` : 'Đang diễn ra · Đã đủ sĩ số')
                : c.remainingSeats > 0 ? `Còn ${c.remainingSeats} chỗ trống` : 'Đã kín lớp'
            }</span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full ${c.remainingSeats === 0 ? 'bg-sky-500' : 'bg-emerald-500'}" style="width:${pct}%"></div>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
        <div>
          <span class="text-[11px] text-slate-500">Học phí trọn khóa: </span>
          <b class="text-sm text-emerald-700 tabular-nums">${escProg(formatVndProg(c.feeVnd))}</b>
        </div>
        <div class="flex flex-wrap gap-2">${actions.join('')}</div>
      </div>
    </div>`;
}

function openCourseEnrollModal(courseId) {
  if (!localStorage.getItem('sb_token')) {
    sbToast('Vui lòng đăng nhập để đăng ký khóa học.', { type: 'warning', title: 'Cần đăng nhập' });
    return;
  }
  const c = cachedCourses.find(item => item.id === courseId);
  if (!c) return;
  activeEnrollCourse = c;
  if ($('#ceTitle')) $('#ceTitle').textContent = c.title;
  if ($('#ceMeta')) {
    const midNotice = c.status === 'IN_PROGRESS'
      ? `<div class="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">Lớp đã khai giảng từ <b>${escProg(formatDateVnProg(c.startDate))}</b> và vẫn còn <b>${c.remainingSeats} chỗ</b> — bạn đang đăng ký vào học giữa chừng.</div>`
      : '';
    $('#ceMeta').innerHTML = `
      <div><b>${escProg(PROG_SPORT_LABELS[c.sportCode] || c.sportCode)}</b> · Trình độ: <b>${escProg(PROG_LEVEL_LABELS[c.level] || c.level)}</b> · ${c.totalSessions} buổi</div>
      <div class="space-y-1 pt-1">${formatInstructorsHtml(c)}</div>
      <div>Lịch học: <b>${escProg(c.scheduleText)}</b> (Khai giảng ${escProg(formatDateVnProg(c.startDate))})</div>
      ${midNotice}`;
  }
  if ($('#ceFeeDisplay')) $('#ceFeeDisplay').textContent = formatVndProg(c.feeVnd);
  if (typeof renderDynamicVietQr === 'function') {
    renderDynamicVietQr('ceVietQrBox', c.feeVnd, `COURSE-FEE-${c.id}`, 'Quét mã VietQR để thanh toán học phí trọn khóa');
  }
  if ($('#ceName')) $('#ceName').value = '';
  if ($('#cePhone')) $('#cePhone').value = '';
  if ($('#ceNote')) $('#ceNote').value = '';
  openModal('courseEnrollModal');
}

async function submitCourseEnrollment() {
  if (!activeEnrollCourse) return;
  const btn = $('#ceSubmitBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`/api/v1/courses/${encodeURIComponent(activeEnrollCourse.id)}/enroll`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({
        studentName: $('#ceName')?.value?.trim() || '',
        studentPhone: $('#cePhone')?.value?.trim() || '',
        paymentMethod: $('#cePayMethod')?.value || 'TRANSFER',
        note: $('#ceNote')?.value?.trim() || ''
      })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể đăng ký khóa học');
    closeModal('courseEnrollModal');
    sbToast('Đăng ký khóa học thành công! Bạn có thể xem lịch học trong mục Khóa học của tôi.', {
      type: 'success',
      title: 'Đã đăng ký khóa học'
    });
    refreshProgramViews();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối máy chủ.', { type: 'error' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function cancelCourseEnrollmentApi(courseId) {
  const ok = await sbConfirm({
    title: 'Hủy đăng ký khóa học?',
    message: 'Chỗ của bạn sẽ được nhả lại cho học viên khác và học phí đã đóng sẽ được hoàn trả.',
    confirmText: 'Hủy đăng ký',
    cancelText: 'Giữ lại',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await fetch(`/api/v1/courses/${encodeURIComponent(courseId)}/cancel`, {
      method: 'POST',
      headers: progHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể hủy đăng ký');
    sbToast('Đã hủy đăng ký khóa học và ghi nhận hoàn học phí.', { type: 'success' });
    refreshProgramViews();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối máy chủ.', { type: 'error' });
  }
}

async function openCourseReviewPrompt(courseId, title) {
  const ans = await sbPrompt({
    title: 'Đánh giá Khóa học & Giáo viên',
    message: `Chia sẻ cảm nhận của bạn sau khi hoàn thành khóa "${title}".`,
    fields: [
      {
        name: 'rating',
        label: 'Mức độ hài lòng',
        type: 'select',
        required: true,
        options: [
          { value: '5', label: '★★★★★ 5/5 – Rất xuất sắc' },
          { value: '4', label: '★★★★☆ 4/5 – Tốt' },
          { value: '3', label: '★★★☆☆ 3/5 – Khá' },
          { value: '2', label: '★★☆☆☆ 2/5 – Cần cải thiện' },
          { value: '1', label: '★☆☆☆☆ 1/5 – Chưa hài lòng' }
        ]
      },
      { name: 'comment', label: 'Nhận xét chi tiết', placeholder: 'VD: HLV hướng dẫn tận tâm, cải thiện rõ kỹ thuật sau khóa học' }
    ],
    confirmText: 'Gửi đánh giá'
  });
  if (!ans) return;
  try {
    const res = await fetch(`/api/v1/courses/${encodeURIComponent(courseId)}/reviews`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({ rating: Number(ans.rating) || 5, comment: ans.comment || '' })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể gửi đánh giá');
    sbToast('Cảm ơn bạn đã gửi đánh giá khóa học!', { type: 'success' });
    refreshProgramViews();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối máy chủ.', { type: 'error' });
  }
}

async function viewCourseReviewsApi(courseId, title) {
  try {
    const res = await fetch(`/api/v1/courses/${encodeURIComponent(courseId)}/reviews`, { cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) throw new Error(body.message || 'Không tải được đánh giá');
    const summary = body.data;
    const lines = (summary.items || []).slice(0, 6).map(r =>
      `• ${r.reviewerName || r.userId} (${r.rating}/5★): ${r.comment || 'Không có nhận xét thêm'}`
    );
    await sbConfirm({
      title: `Đánh giá "${title}" (${summary.averageRating}/5★ · ${summary.reviewCount} lượt)`,
      message: lines.length ? lines.join('\n') : 'Chưa có đánh giá nào cho khóa học này.',
      confirmText: 'Đóng',
      cancelText: ''
    });
  } catch (err) {
    sbToast(err.message || 'Không tải được đánh giá.', { type: 'error' });
  }
}

/* ============================================================================
 * 3. QUẢN LÝ GIẢI ĐẤU & KHÓA HỌC — CỔNG QUẢN TRỊ (/admin)
 * ============================================================================ */
function switchAdminProgramsTab(tab) {
  adminProgramsSubTab = tab === 'courses' ? 'courses' : 'tournaments';
  const tPane = $('#adminToursPane');
  const cPane = $('#adminCoursesPane');
  const tBtn = $('#adminToursTabBtn');
  const cBtn = $('#adminCoursesTabBtn');
  if (tPane) tPane.classList.toggle('hidden', adminProgramsSubTab !== 'tournaments');
  if (cPane) cPane.classList.toggle('hidden', adminProgramsSubTab !== 'courses');
  if (tBtn) {
    tBtn.className = adminProgramsSubTab === 'tournaments'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  if (cBtn) {
    cBtn.className = adminProgramsSubTab === 'courses'
      ? 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition bg-white text-emerald-700 shadow-sm'
      : 'rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition text-slate-600 hover:text-slate-900';
  }
  renderAdminPrograms();
}

async function renderAdminPrograms() {
  if (!$('#adminProgramsRoot')) return;
  if (adminProgramsSubTab === 'tournaments') {
    await loadAdminTournaments();
  } else {
    await loadAdminCourses();
  }
}

async function loadAdminTournaments() {
  const el = $('#adminTournamentList');
  if (!el) return;
  el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải danh sách giải đấu…</div>';
  try {
    const res = await fetch('/api/v1/tournaments', { headers: progHeaders(), cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được giải đấu');
    adminTournamentsCache = body.data || [];
    if (!adminTournamentsCache.length) {
      el.innerHTML = '<div class="card text-sm text-slate-500">Chưa có giải đấu nào. Hãy tạo giải đấu mới ở biểu mẫu bên trên.</div>';
      return;
    }
    el.innerHTML = adminTournamentsCache.map(t => {
      const regs = t.allRegistrations || [];
      const regRows = regs.length
        ? regs.map(r => `
            <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <b class="text-slate-900">${escProg(r.teamName)}</b>
                  ${regStatusBadge(r.status)}
                  <span class="text-slate-500">· ${(r.members || []).length} thành viên · Lệ phí: ${escProg(formatVndProg(r.paidVnd))} (${escProg(r.paymentStatus)})</span>
                </div>
                <div class="text-slate-500 mt-0.5">Đội trưởng: ${escProg(r.captainName)} (${escProg(r.captainPhone || '—')})</div>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${r.status === 'PENDING' ? `
                  <button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="adminApproveTeam('${escProg(t.id)}', '${escProg(r.id)}')">Duyệt đội</button>
                  <button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600" onclick="adminRejectTeam('${escProg(t.id)}', '${escProg(r.id)}')">Từ chối</button>
                ` : ''}
              </div>
            </div>`).join('')
        : '<div class="text-xs text-slate-500">Chưa có đội nào đăng ký.</div>';

      return `
        <div class="card space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-xs font-bold text-emerald-700">${escProg(PROG_SPORT_LABELS[t.sportCode] || t.sportCode)}</span>
                ${progStatusTag(t.status)}
              </div>
              <h4 class="mt-1 font-extrabold text-slate-900">${escProg(t.title)}</h4>
              <p class="text-xs text-slate-500">${escProg(t.facilityName || t.facilityId)} · ${escProg(formatDateVnProg(t.startDate))} – ${escProg(formatDateVnProg(t.endDate))} · Tối thiểu ${t.minTeams || 2} đội (${t.minPlayersPerTeam} người/đội) · Lệ phí ${escProg(formatVndProg(t.entryFeeVnd))}</p>
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${t.status === 'OPEN' ? `<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="adminUpdateTourStatus('${escProg(t.id)}', 'IN_PROGRESS')">Bắt đầu giải</button>` : ''}
              ${(t.status === 'OPEN' || t.status === 'IN_PROGRESS') && (t.approvedTeams || []).length > 0 ? `<button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="adminPublishResultsPrompt('${escProg(t.id)}')">Công bố Top &amp; Trao giải</button>` : ''}
              ${t.status !== 'CANCELED' && t.status !== 'COMPLETED' ? `<button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600" onclick="adminUpdateTourStatus('${escProg(t.id)}', 'CANCELED')">Hủy giải</button>` : ''}
            </div>
          </div>
          ${t.status === 'CANCELED' && t.cancelReason ? `
          <div class="rounded-xl border border-rose-200 bg-rose-50/80 p-2.5 text-xs text-rose-800">
            <b>Lý do hủy:</b> ${escProg(t.cancelReason)}
          </div>` : ''}
          ${t.standings && t.standings.length ? `
          <div class="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-950 space-y-1">
            <div class="font-bold">Bảng xếp hạng đã công bố</div>
            ${t.standings.map(s => `<div>Hạng ${s.rank} (${escProg(s.prizeTitle)}): <b>${escProg(s.teamName)}</b> · ${escProg(s.rewardText)}</div>`).join('')}
          </div>` : ''}
          <div class="space-y-1.5">
            <div class="text-xs font-bold text-slate-700">Danh sách đội đăng ký (${regs.length} hồ sơ · ${t.approvedTeamsCount}/${t.maxTeams} đã duyệt)</div>
            ${regRows}
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    el.innerHTML = `<div class="card text-sm text-rose-600">${escProg(err.message)}</div>`;
  }
}

async function submitAdminCreateTournament(ev) {
  ev.preventDefault();
  const prize1 = Number($('#atPrize1')?.value) || 0;
  const prize2 = Number($('#atPrize2')?.value) || 0;
  const prize3 = Number($('#atPrize3')?.value) || 0;
  const payload = {
    facilityId: $('#atFacility')?.value || 'FAC01',
    sportCode: $('#atSport')?.value || 'FOOTBALL7',
    title: $('#atTitle')?.value?.trim() || '',
    description: $('#atDesc')?.value?.trim() || '',
    startDate: $('#atStartDate')?.value || '',
    endDate: $('#atEndDate')?.value || $('#atStartDate')?.value || '',
    registrationDeadline: $('#atDeadline')?.value || $('#atStartDate')?.value || '',
    courtIds: [],
    minTeams: Number($('#atMinTeams')?.value) || 2,
    maxTeams: Number($('#atMaxTeams')?.value) || 8,
    minPlayersPerTeam: Number($('#atMinPlayers')?.value) || 7,
    maxPlayersPerTeam: Number($('#atMaxPlayers')?.value) || 12,
    entryFeeVnd: Number($('#atEntryFee')?.value) || 0,
    prizes: [
      { rank: 1, title: 'Vô địch', amountVnd: prize1, rewardText: `${formatVndProg(prize1)} + Cúp Vàng` },
      { rank: 2, title: 'Á quân', amountVnd: prize2, rewardText: `${formatVndProg(prize2)} + Huy chương Bạc` },
      { rank: 3, title: 'Hạng Ba', amountVnd: prize3, rewardText: `${formatVndProg(prize3)} + Huy chương Đồng` }
    ]
  };
  try {
    const res = await fetch('/api/v1/owner/tournaments', {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify(payload)
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể tạo giải đấu');
    ev.target.reset();
    sbToast('Đã tạo giải đấu mới và mở cổng đăng ký thành công.', { type: 'success', title: 'Tạo giải đấu thành công' });
    loadAdminTournaments();
  } catch (err) {
    sbToast(err.message || 'Không thể tạo giải đấu.', { type: 'error' });
  }
}

async function adminApproveTeam(tourId, regId) {
  try {
    const res = await fetch(`/api/v1/owner/tournaments/${encodeURIComponent(tourId)}/registrations/${encodeURIComponent(regId)}/approve`, {
      method: 'POST',
      headers: progHeaders()
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể duyệt đội');
    sbToast('Đã duyệt đội tham dự giải đấu.', { type: 'success' });
    loadAdminTournaments();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối.', { type: 'error' });
  }
}

async function adminRejectTeam(tourId, regId) {
  const result = await sbPrompt({
    title: 'Từ chối hồ sơ đội tham dự?',
    message: 'Đội bị từ chối sẽ được ghi nhận hoàn lệ phí đã đóng.',
    fields: [{ name: 'reason', label: 'Lý do từ chối (tùy chọn)', placeholder: 'VD: Chưa đúng độ tuổi hoặc hồ sơ không hợp lệ' }],
    confirmText: 'Từ chối & Hoàn lệ phí',
    danger: true
  });
  if (!result) return;
  try {
    const res = await fetch(`/api/v1/owner/tournaments/${encodeURIComponent(tourId)}/registrations/${encodeURIComponent(regId)}/reject`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({ reason: result.reason || '' })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể từ chối đội');
    sbToast('Đã từ chối đội và hoàn lệ phí.', { type: 'info' });
    loadAdminTournaments();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối.', { type: 'error' });
  }
}

async function adminUpdateTourStatus(tourId, status) {
  if (status === 'CANCELED') {
    const ok = await sbConfirm({
      title: 'Hủy giải đấu và hoàn lệ phí?',
      message: 'Tất cả các đội đã đăng ký sẽ được tự động hoàn 100% lệ phí và nhận thông báo hủy giải.',
      confirmText: 'Hủy giải & Hoàn lệ phí',
      cancelText: 'Quay lại',
      danger: true
    });
    if (!ok) return;
  }
  try {
    const res = await fetch(`/api/v1/owner/tournaments/${encodeURIComponent(tourId)}/status`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({ status })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể cập nhật trạng thái');
    sbToast('Đã cập nhật trạng thái giải đấu.', { type: 'success' });
    loadAdminTournaments();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối.', { type: 'error' });
  }
}

async function adminPublishResultsPrompt(tourId) {
  const tour = adminTournamentsCache.find(t => t.id === tourId);
  if (!tour || !(tour.approvedTeams || []).length) return;
  const options = [{ value: '', label: '— Không chọn —' }]
    .concat(tour.approvedTeams.map(tm => ({ value: tm.registrationId, label: `${tm.teamName} (${tm.captainName})` })));
  const fields = [
    { name: 'rank1', label: 'Hạng 1 (Vô địch)', type: 'select', options, required: true },
    { name: 'rank2', label: 'Hạng 2 (Á quân)', type: 'select', options },
    { name: 'rank3', label: 'Hạng 3 (Hạng Ba)', type: 'select', options }
  ];
  const ans = await sbPrompt({
    title: 'Công bố đội đoạt giải',
    message: `Chọn các đội đứng đầu cho giải "${tour.title}". Giải đấu sẽ tự động chuyển sang trạng thái Hoàn tất.`,
    fields,
    confirmText: 'Công bố kết quả'
  });
  if (!ans) return;
  const standings = [];
  if (ans.rank1) standings.push({ rank: 1, registrationId: ans.rank1, points: 9 });
  if (ans.rank2 && ans.rank2 !== ans.rank1) standings.push({ rank: 2, registrationId: ans.rank2, points: 6 });
  if (ans.rank3 && ans.rank3 !== ans.rank1 && ans.rank3 !== ans.rank2) standings.push({ rank: 3, registrationId: ans.rank3, points: 3 });
  try {
    const res = await fetch(`/api/v1/owner/tournaments/${encodeURIComponent(tourId)}/results`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({ standings })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể công bố kết quả');
    sbToast('Đã công bố đội vô địch và gửi thông báo tới các đội đoạt giải.', { type: 'success', title: 'Đã trao giải' });
    loadAdminTournaments();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối.', { type: 'error' });
  }
}

async function loadAdminCourses() {
  const el = $('#adminCourseList');
  if (!el) return;
  el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải danh sách khóa học…</div>';
  try {
    const res = await fetch('/api/v1/courses', { headers: progHeaders(), cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được khóa học');
    adminCoursesCache = body.data || [];
    if (!adminCoursesCache.length) {
      el.innerHTML = '<div class="card text-sm text-slate-500">Chưa có khóa học nào. Hãy tạo khóa học mới ở biểu mẫu bên trên.</div>';
      return;
    }
    el.innerHTML = adminCoursesCache.map(c => {
      const students = (c.enrollments || []).filter(e => e.status === 'ENROLLED' || e.status === 'COMPLETED');
      const studentRows = students.length
        ? `<div class="grid gap-2 sm:grid-cols-2">${students.map(s => `
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
              <div class="font-bold text-slate-900">${escProg(s.studentName)}</div>
              <div class="text-slate-500">${escProg(s.studentPhone || '—')} · ${escProg(formatVndProg(s.paidVnd))} (${escProg(s.paymentStatus)})</div>
            </div>`).join('')}</div>`
        : '<div class="text-xs text-slate-500">Chưa có học viên đăng ký.</div>';

      return `
        <div class="card space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-xs font-bold text-emerald-700">${escProg(PROG_SPORT_LABELS[c.sportCode] || c.sportCode)}</span>
                <span class="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800">${escProg(PROG_LEVEL_LABELS[c.level] || c.level)}</span>
                ${progStatusTag(c.status)}
              </div>
              <h4 class="mt-1 font-extrabold text-slate-900">${escProg(c.title)}</h4>
              <div class="mt-1 space-y-0.5 text-xs">${formatInstructorsHtml(c)}</div>
              <p class="mt-1 text-xs text-slate-500">${escProg(c.scheduleText)} (${c.totalSessions} buổi) · Sĩ số tối thiểu ${c.minStudents || 1}/${c.maxStudents} HV · Học phí ${escProg(formatVndProg(c.feeVnd))}</p>
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${c.status === 'OPEN' || c.status === 'FULL' ? `<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="adminUpdateCourseStatus('${escProg(c.id)}', 'IN_PROGRESS')">Khai giảng</button>` : ''}
              ${c.status === 'IN_PROGRESS' ? `<button type="button" class="btn !py-1 !px-2.5 text-xs" onclick="adminUpdateCourseStatus('${escProg(c.id)}', 'COMPLETED')">Hoàn tất khóa</button>` : ''}
              ${c.status !== 'CLOSED' && c.status !== 'COMPLETED' && c.status !== 'CANCELED' ? `<button type="button" class="btn2 !py-1 !px-2.5 text-xs" onclick="adminUpdateCourseStatus('${escProg(c.id)}', 'CLOSED')">Đóng tuyển sinh</button>` : ''}
              ${c.status !== 'COMPLETED' && c.status !== 'CANCELED' ? `<button type="button" class="btn2 !py-1 !px-2.5 text-xs !text-rose-600" onclick="adminUpdateCourseStatus('${escProg(c.id)}', 'CANCELED')">Hủy lớp &amp; Hoàn phí</button>` : ''}
            </div>
          </div>
          ${c.status === 'CANCELED' && c.cancelReason ? `
          <div class="rounded-xl border border-rose-200 bg-rose-50/80 p-2.5 text-xs text-rose-800">
            <b>Lý do hủy lớp:</b> ${escProg(c.cancelReason)}
          </div>` : ''}
          <div class="space-y-1.5">
            <div class="text-xs font-bold text-slate-700">Danh sách học viên (${c.enrolledCount}/${c.maxStudents} · tối thiểu ${c.minStudents || 1})</div>
            ${studentRows}
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    el.innerHTML = `<div class="card text-sm text-rose-600">${escProg(err.message)}</div>`;
  }
}

async function submitAdminCreateCourse(ev) {
  ev.preventDefault();
  const primaryName = $('#acCoach')?.value?.trim() || '';
  const primaryBio = $('#acCoachBio')?.value?.trim() || '';
  const primaryPhone = $('#acCoachPhone')?.value?.trim() || '';
  const primaryEmail = $('#acCoachEmail')?.value?.trim() || '';
  const assistantName = $('#acAssistantCoach')?.value?.trim() || '';
  const assistantBio = $('#acAssistantBio')?.value?.trim() || '';
  const assistantPhone = $('#acAssistantPhone')?.value?.trim() || '';
  const assistantEmail = $('#acAssistantEmail')?.value?.trim() || '';
  const instructors = [];
  if (primaryName) instructors.push({ fullName: primaryName, role: 'PRIMARY', bio: primaryBio, phone: primaryPhone, email: primaryEmail });
  if (assistantName) instructors.push({ fullName: assistantName, role: 'ASSISTANT', bio: assistantBio, phone: assistantPhone, email: assistantEmail });

  const payload = {
    facilityId: $('#acFacility')?.value || 'FAC01',
    courtId: $('#acCourtId')?.value?.trim() || '',
    sportCode: $('#acSport')?.value || 'FOOTBALL',
    title: $('#acTitle')?.value?.trim() || '',
    description: $('#acDesc')?.value?.trim() || '',
    coachName: primaryName,
    coachBio: primaryBio,
    instructors,
    level: $('#acLevel')?.value || 'BEGINNER',
    scheduleText: $('#acSchedule')?.value?.trim() || '',
    totalSessions: Number($('#acSessions')?.value) || 12,
    startDate: $('#acStartDate')?.value || '',
    endDate: $('#acEndDate')?.value || '',
    minStudents: Number($('#acMinStudents')?.value) || 3,
    maxStudents: Number($('#acMaxStudents')?.value) || 12,
    feeVnd: Number($('#acFee')?.value) || 0
  };
  try {
    const res = await fetch('/api/v1/owner/courses', {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify(payload)
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể tạo khóa học');
    ev.target.reset();
    sbToast('Đã mở khóa học mới thành công.', { type: 'success', title: 'Tạo khóa học thành công' });
    loadAdminCourses();
  } catch (err) {
    sbToast(err.message || 'Không thể tạo khóa học.', { type: 'error' });
  }
}

async function adminUpdateCourseStatus(courseId, status) {
  if (status === 'CANCELED') {
    const ok = await sbConfirm({
      title: 'Hủy khóa học và hoàn học phí?',
      message: 'Toàn bộ học viên đã đăng ký sẽ được tự động hoàn 100% học phí và nhận thông báo hủy lớp.',
      confirmText: 'Hủy lớp & Hoàn phí',
      cancelText: 'Quay lại',
      danger: true
    });
    if (!ok) return;
  }
  try {
    const res = await fetch(`/api/v1/owner/courses/${encodeURIComponent(courseId)}/status`, {
      method: 'POST',
      headers: progHeaders(true),
      body: JSON.stringify({ status })
    });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không thể cập nhật trạng thái khóa học');
    sbToast('Đã cập nhật trạng thái khóa học.', { type: 'success' });
    loadAdminCourses();
  } catch (err) {
    sbToast(err.message || 'Lỗi kết nối.', { type: 'error' });
  }
}
