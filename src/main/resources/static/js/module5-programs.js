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
let adminTourStatusFilter = 'ALL';
let adminCourseStatusFilter = 'ALL';

function getProgCurrentMonthIso() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit'
  }).formatToParts(new Date()).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}`;
}

function shiftProgMonthIso(monthIso, deltaMonths) {
  const m = String(monthIso || '').match(/^(\d{4})-(\d{2})$/);
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + Number(deltaMonths || 0), 1))
    : new Date();
  return `${base.getUTCFullYear()}-${String(base.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatProgMonthHeading(monthIso) {
  const m = String(monthIso || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthIso || '—';
  const label = `Tháng ${m[2]}/${m[1]}`;
  return monthIso === getProgCurrentMonthIso() ? `${label} (Tháng này)` : label;
}

function getProgMonthBounds(monthIso) {
  const m = String(monthIso || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${m[1]}-${m[2]}-01`,
    end: `${m[1]}-${m[2]}-${String(lastDay).padStart(2, '0')}`
  };
}

function programOverlapsMonth(startDate, endDate, monthIso) {
  const bounds = getProgMonthBounds(monthIso);
  if (!bounds) return true;
  const s = String(startDate || endDate || '').slice(0, 10);
  const e = String(endDate || startDate || '').slice(0, 10);
  if (!s) return true;
  return s <= bounds.end && e >= bounds.start;
}

const PROG_MONTH_CONTROL_IDS = {
  tour: { input: '#tourMonth', btn: '#tourThisMonthBtn', render: () => applyTournamentViewFilters() },
  course: { input: '#courseMonth', btn: '#courseThisMonthBtn', render: () => applyCourseViewFilters() },
  adminTour: { input: '#adminTourMonth', btn: '#adminTourThisMonthBtn', render: () => renderAdminTournamentList() },
  adminCourse: { input: '#adminCourseMonth', btn: '#adminCourseThisMonthBtn', render: () => renderAdminCourseList() }
};

function ensureProgramMonth(kind) {
  const cfg = PROG_MONTH_CONTROL_IDS[kind];
  if (!cfg) return getProgCurrentMonthIso();
  const input = $(cfg.input);
  const current = getProgCurrentMonthIso();
  if (!input) return current;
  if (!/^\d{4}-\d{2}$/.test(input.value || '')) {
    input.value = current;
  }
  updateProgramMonthButtonState(kind, input.value);
  return input.value;
}

function updateProgramMonthButtonState(kind, monthIso) {
  const cfg = PROG_MONTH_CONTROL_IDS[kind];
  const btn = cfg ? $(cfg.btn) : null;
  if (!btn) return;
  const active = monthIso === getProgCurrentMonthIso();
  btn.classList.toggle('!border-emerald-600', active);
  btn.classList.toggle('!bg-emerald-50', active);
  btn.classList.toggle('!text-emerald-700', active);
}

function onProgramMonthChange(kind) {
  ensureProgramMonth(kind);
  PROG_MONTH_CONTROL_IDS[kind]?.render();
}

function shiftProgramMonth(kind, delta) {
  const cfg = PROG_MONTH_CONTROL_IDS[kind];
  if (!cfg) return;
  const cur = ensureProgramMonth(kind);
  const next = shiftProgMonthIso(cur, delta);
  const input = $(cfg.input);
  if (input) input.value = next;
  updateProgramMonthButtonState(kind, next);
  cfg.render();
}

function setProgramMonthCurrent(kind) {
  const cfg = PROG_MONTH_CONTROL_IDS[kind];
  if (!cfg) return;
  const cur = getProgCurrentMonthIso();
  const input = $(cfg.input);
  if (input) input.value = cur;
  updateProgramMonthButtonState(kind, cur);
  cfg.render();
}

function normalizeProgSearch(v) {
  return String(v || '').trim().toLowerCase();
}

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
  const monthCtrl = $('#tourMonthControls');
  if (monthCtrl) monthCtrl.classList.toggle('hidden', currentTournamentTab === 'mine');
  renderTournaments();
}

function filterTournaments(sport, el) {
  if (el) selectChip(el);
  currentTournamentSport = sport;
  renderTournaments();
}

function matchesTournamentKeyword(t, q) {
  if (!q) return true;
  const hay = [
    t.id, t.title, t.description, t.facilityId, t.facilityName,
    t.sportCode, PROG_SPORT_LABELS[t.sportCode] || '',
    t.startDate, t.endDate,
    ...(t.allRegistrations || []).map(r => `${r.teamName || ''} ${r.captainName || ''}`)
  ].join(' ').toLowerCase();
  return hay.includes(q);
}

function applyTournamentViewFilters() {
  const el = $('#tournamentFeed');
  if (!el) return;
  const monthIso = ensureProgramMonth('tour');
  const q = normalizeProgSearch($('#tourSearch')?.value);
  const summaryEl = $('#tourMonthSummary');

  const totalCount = cachedTournaments.length;
  const filtered = cachedTournaments.filter(t => {
    if (!matchesTournamentKeyword(t, q)) return false;
    // Khi có từ khóa tìm kiếm -> tìm xuyên tất cả các tháng (gồm cả tháng cũ).
    // Khi không tìm kiếm ở tab "Tất cả giải đấu" -> chỉ hiển thị giải đấu trong tháng đang chọn.
    if (!q && currentTournamentTab !== 'mine') {
      return programOverlapsMonth(t.startDate, t.endDate, monthIso);
    }
    return true;
  });

  if (summaryEl) {
    if (q) {
      summaryEl.textContent = `Tìm kiếm "${$('#tourSearch').value.trim()}" (toàn bộ các tháng) · ${filtered.length} giải đấu`;
    } else if (currentTournamentTab === 'mine') {
      summaryEl.textContent = `Giải đấu của bạn · ${filtered.length} giải đấu`;
    } else {
      summaryEl.textContent = `${formatProgMonthHeading(monthIso)} · hiển thị ${filtered.length}/${totalCount} giải đấu`;
    }
  }

  if (!filtered.length) {
    const emptyMsg = currentTournamentTab === 'mine'
      ? (q ? 'Không tìm thấy giải đấu nào phù hợp trong danh sách đã đăng ký.' : 'Bạn chưa đăng ký đội cho giải đấu nào.')
      : (q
        ? `Không tìm thấy giải đấu nào khớp "${escProg($('#tourSearch').value.trim())}".`
        : `Không có giải đấu nào trong ${escProg(formatProgMonthHeading(monthIso))}. Bạn có thể chuyển tháng hoặc nhập từ khóa để tìm giải đấu tháng cũ.`);
    el.innerHTML = `<div class="card lg:col-span-2 text-sm text-slate-500">${emptyMsg}</div>`;
    return;
  }
  el.innerHTML = filtered.map(renderTournamentCard).join('');
}

function renderTournaments() {
  const el = $('#tournamentFeed');
  if (!el) return;
  ensureProgramMonth('tour');
  if (currentTournamentTab === 'mine' && !localStorage.getItem('sb_token')) {
    el.innerHTML = '<div class="card lg:col-span-2 text-sm text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem các giải đấu đội bạn đã đăng ký.</div>';
    if ($('#tourMonthSummary')) $('#tourMonthSummary').textContent = '';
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
      applyTournamentViewFilters();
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
  const monthCtrl = $('#courseMonthControls');
  if (monthCtrl) monthCtrl.classList.toggle('hidden', currentCourseTab === 'mine');
  renderCourses();
}

function filterCoursesSport(sport, el) {
  if (el) selectChip(el);
  currentCourseSport = sport;
  renderCourses();
}

function matchesCourseKeyword(c, q) {
  if (!q) return true;
  const hay = [
    c.id, c.title, c.description, c.facilityId, c.facilityName, c.courtId,
    c.sportCode, PROG_SPORT_LABELS[c.sportCode] || '',
    c.level, PROG_LEVEL_LABELS[c.level] || '',
    c.coachName, c.scheduleText, c.startDate, c.endDate,
    ...(c.instructors || []).map(i => i.fullName || ''),
    ...(c.enrollments || []).map(e => `${e.studentName || ''} ${e.studentPhone || ''}`)
  ].join(' ').toLowerCase();
  return hay.includes(q);
}

function applyCourseViewFilters() {
  const el = $('#courseFeed');
  if (!el) return;
  const monthIso = ensureProgramMonth('course');
  const q = normalizeProgSearch($('#courseSearch')?.value);
  const summaryEl = $('#courseMonthSummary');

  const totalCount = cachedCourses.length;
  const filtered = cachedCourses.filter(c => {
    if (!matchesCourseKeyword(c, q)) return false;
    if (!q && currentCourseTab !== 'mine') {
      return programOverlapsMonth(c.startDate, c.endDate, monthIso);
    }
    return true;
  });

  if (summaryEl) {
    if (q) {
      summaryEl.textContent = `Tìm kiếm "${$('#courseSearch').value.trim()}" (toàn bộ các tháng) · ${filtered.length} khóa học`;
    } else if (currentCourseTab === 'mine') {
      summaryEl.textContent = `Khóa học của bạn · ${filtered.length} khóa học`;
    } else {
      summaryEl.textContent = `${formatProgMonthHeading(monthIso)} · hiển thị ${filtered.length}/${totalCount} khóa học`;
    }
  }

  if (!filtered.length) {
    const emptyMsg = currentCourseTab === 'mine'
      ? (q ? 'Không tìm thấy khóa học nào phù hợp trong danh sách đã đăng ký.' : 'Bạn chưa đăng ký khóa học nào.')
      : (q
        ? `Không tìm thấy khóa học nào khớp "${escProg($('#courseSearch').value.trim())}".`
        : `Không có khóa học nào trong ${escProg(formatProgMonthHeading(monthIso))}. Bạn có thể chuyển tháng hoặc nhập từ khóa để tìm khóa học tháng cũ.`);
    el.innerHTML = `<div class="card lg:col-span-2 text-sm text-slate-500">${emptyMsg}</div>`;
    return;
  }
  el.innerHTML = filtered.map(renderCourseCard).join('');
}

function renderCourses() {
  const el = $('#courseFeed');
  if (!el) return;
  ensureProgramMonth('course');
  if (currentCourseTab === 'mine' && !localStorage.getItem('sb_token')) {
    el.innerHTML = '<div class="card lg:col-span-2 text-sm text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem các khóa học bạn đã đăng ký.</div>';
    if ($('#courseMonthSummary')) $('#courseMonthSummary').textContent = '';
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
      applyCourseViewFilters();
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
  } else if ((c.status === 'OPEN' || c.status === 'IN_PROGRESS') && c.remainingSeats > 0) {
    actions.push(`<button type="button" class="btn !py-1.5 !px-3 text-xs" onclick="openCourseEnrollModal('${escProg(c.id)}')">Đăng ký</button>`);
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
            <div><span class="text-slate-500">Thời gian:</span> Khai giảng <b class="text-slate-900">${escProg(formatDateVnProg(c.startDate))}</b>${c.endDate ? ` · Kết thúc <b class="text-slate-900">${escProg(formatDateVnProg(c.endDate))}</b>` : ''}${c.courtId ? ` · Sân <b>${escProg(c.courtId)}</b>` : ''}</div>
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
                : c.status === 'IN_PROGRESS' ? (c.remainingSeats > 0 ? `Đang diễn ra · Còn ${c.remainingSeats} chỗ trống` : 'Đang diễn ra · Đã đủ sĩ số')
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
      ? `<div class="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">Lớp đã khai giảng từ <b>${escProg(formatDateVnProg(c.startDate))}</b>${c.endDate ? ` (kết thúc <b>${escProg(formatDateVnProg(c.endDate))}</b>)` : ''} và vẫn còn <b>${c.remainingSeats} chỗ trống</b>.</div>`
      : '';
    $('#ceMeta').innerHTML = `
      <div><b>${escProg(PROG_SPORT_LABELS[c.sportCode] || c.sportCode)}</b> · Trình độ: <b>${escProg(PROG_LEVEL_LABELS[c.level] || c.level)}</b> · ${c.totalSessions} buổi</div>
      <div class="space-y-1 pt-1">${formatInstructorsHtml(c)}</div>
      <div>Lịch học: <b>${escProg(c.scheduleText)}</b></div>
      <div>Thời gian: Khai giảng <b>${escProg(formatDateVnProg(c.startDate))}</b>${c.endDate ? ` · Kết thúc <b>${escProg(formatDateVnProg(c.endDate))}</b>` : ''}</div>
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
    initAdminTourSchedulePicker();
    await loadAdminTournaments();
  } else {
    initAdminCourseSchedulePicker();
    await loadAdminCourses();
  }
}

const PROG_WEEKDAY_LABELS = {
  MONDAY: 'Thứ 2',
  TUESDAY: 'Thứ 3',
  WEDNESDAY: 'Thứ 4',
  THURSDAY: 'Thứ 5',
  FRIDAY: 'Thứ 6',
  SATURDAY: 'Thứ 7',
  SUNDAY: 'Chủ nhật'
};
const PROG_WEEKDAY_ORDER = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

function matchesSportForProgram(courtSport, selectedSport) {
  const cs = String(courtSport || '').toUpperCase();
  const ss = String(selectedSport || '').toUpperCase();
  if (!ss) return true;
  if (ss === 'FOOTBALL') return cs === 'FOOTBALL5' || cs === 'FOOTBALL7' || cs === 'FOOTBALL';
  return cs === ss;
}

function renderProgramConflictDetail(el, item) {
  if (!el) return;
  if (!item || !Array.isArray(item.conflicts) || !item.conflicts.length) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  const lines = item.conflicts.map(c =>
    `<li><b>${escProg(formatDateVnProg(c.day))}</b> · Sân <b>${escProg(c.courtId)}</b>: ${escProg(c.reason)}</li>`
  ).join('');
  el.innerHTML = `
    <div class="font-bold text-amber-900">Chi tiết trùng lịch khung ${escProg(item.slotStart)}–${escProg(item.slotEnd)} (${item.conflictCount} xung đột):</div>
    <ul class="mt-1 list-disc pl-4 space-y-0.5">${lines}</ul>`;
  el.classList.remove('hidden');
}

/* --- 3A. Bộ chọn Sân & Khung giờ trực quan cho Giải đấu --- */
const adminTourPickerState = {
  initialized: false,
  mode: 'SLOTS', // SLOTS | ALL_DAY
  selectedCourts: new Set(),
  availableCourts: [],
  slots: [],
  slotMinutes: 30,
  matchedDays: 0,
  selectedSlots: new Set(),
  requestId: 0
};

function setAdminTourTimeMode(mode) {
  adminTourPickerState.mode = mode === 'ALL_DAY' ? 'ALL_DAY' : 'SLOTS';
  const sBtn = $('#atModeSlotsBtn');
  const aBtn = $('#atModeAllDayBtn');
  if (sBtn) {
    sBtn.className = adminTourPickerState.mode === 'SLOTS'
      ? 'rounded-lg px-2.5 py-1 font-semibold bg-emerald-600 text-white cursor-pointer'
      : 'rounded-lg px-2.5 py-1 font-semibold text-slate-600 hover:text-slate-900 cursor-pointer';
  }
  if (aBtn) {
    aBtn.className = adminTourPickerState.mode === 'ALL_DAY'
      ? 'rounded-lg px-2.5 py-1 font-semibold bg-emerald-600 text-white cursor-pointer'
      : 'rounded-lg px-2.5 py-1 font-semibold text-slate-600 hover:text-slate-900 cursor-pointer';
  }
  if (adminTourPickerState.mode === 'ALL_DAY') {
    const freeAll = adminTourPickerState.slots.every(s => String(s.status).toUpperCase() === 'FREE');
    if (freeAll && adminTourPickerState.slots.length) {
      adminTourPickerState.selectedSlots = new Set(adminTourPickerState.slots.map(s => s.slotStart));
    } else {
      adminTourPickerState.selectedSlots.clear();
    }
  } else {
    adminTourPickerState.selectedSlots.clear();
  }
  renderAdminTourSlotGrid();
}

function toggleAdminTourCourt(courtId) {
  if (adminTourPickerState.selectedCourts.has(courtId)) {
    adminTourPickerState.selectedCourts.delete(courtId);
  } else {
    adminTourPickerState.selectedCourts.add(courtId);
  }
  adminTourPickerState.selectedSlots.clear();
  renderAdminTourCourtChips();
  loadAdminTourAvailability();
}

function renderAdminTourCourtChips() {
  const el = $('#atCourtPicker');
  if (!el) return;
  if (!adminTourPickerState.availableCourts.length) {
    el.innerHTML = '<span class="text-rose-600">Cơ sở này chưa có sân hoạt động cho môn đã chọn.</span>';
    return;
  }
  el.innerHTML = adminTourPickerState.availableCourts.map(c => {
    const on = adminTourPickerState.selectedCourts.has(c.id);
    return `<button type="button" class="chip ${on ? 'on' : ''}" onclick="toggleAdminTourCourt('${escProg(c.id)}')">${escProg(c.id)} · ${escProg(c.name)}</button>`;
  }).join('');
}

function renderAdminTourScheduleSummary() {
  const box = $('#atScheduleSummary');
  const hidden = $('#atScheduleText');
  if (!box) return;
  const courts = [...adminTourPickerState.selectedCourts];
  const chosen = [...adminTourPickerState.selectedSlots].sort();
  const step = adminTourPickerState.slotMinutes || 30;

  if (!courts.length) {
    if (hidden) hidden.value = '';
    box.className = 'rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900';
    box.textContent = 'Vui lòng chọn ít nhất 1 sân thi đấu.';
    return;
  }

  if (!$('#atStartDate')?.value) {
    if (hidden) hidden.value = '';
    box.className = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600';
    box.textContent = `Đã chọn sân ${courts.join(', ')}. Vui lòng chọn ngày khai mạc để kiểm tra khung giờ trống.`;
    return;
  }

  if (adminTourPickerState.mode === 'ALL_DAY') {
    const conflicts = adminTourPickerState.slots.filter(s => Number(s.conflictCount || 0) > 0);
    if (conflicts.length) {
      if (hidden) hidden.value = '';
      box.className = 'rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700';
      box.innerHTML = `Không thể đặt <b>Cả ngày</b> vì có <b>${conflicts.length} khung giờ</b> bị trùng lịch trong ${adminTourPickerState.matchedDays} ngày tổ chức. Hãy chuyển sang <b>Theo khung giờ</b> hoặc đổi ngày/sân.`;
      return;
    }
    const text = 'Cả ngày · 06:00 – 22:00';
    if (hidden) hidden.value = text;
    box.className = 'rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-emerald-900';
    box.innerHTML = `<b>Đã chọn:</b> ${escProg(courts.join(', '))} · <b>${escProg(text)}</b> (trống hoàn toàn suốt ${adminTourPickerState.matchedDays} ngày).`;
    return;
  }

  if (!chosen.length) {
    if (hidden) hidden.value = '';
    box.className = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600';
    box.textContent = `Đã chọn sân ${courts.join(', ')} (${adminTourPickerState.matchedDays} ngày). Hãy bấm chọn khung giờ thi đấu còn trống bên trên.`;
    return;
  }

  const from = chosen[0];
  const to = window.SBSlotPicker ? SBSlotPicker.addMinutes(chosen[chosen.length - 1], step) : chosen[chosen.length - 1];
  const text = `${from} – ${to}`;
  if (hidden) hidden.value = text;
  box.className = 'rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-emerald-900';
  box.innerHTML = `<b>Lịch thi đấu:</b> Sân <b>${escProg(courts.join(', '))}</b> · <b>${escProg(text)}</b> (${chosen.length * step} phút/ngày · trống đủ ${adminTourPickerState.matchedDays} ngày).`;
}

function renderAdminTourSlotGrid() {
  const gridEl = $('#atSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const step = adminTourPickerState.slotMinutes || 30;
  const allStarts = adminTourPickerState.slots.map(s => s.slotStart);
  const byStart = new Map(adminTourPickerState.slots.map(s => [s.slotStart, s]));

  SBSlotPicker.renderGrid(gridEl, {
    slots: adminTourPickerState.slots,
    slotMinutes: step,
    selectedSlots: adminTourPickerState.selectedSlots,
    dayIso: null,
    allowBookedWithWarning: false,
    showPrice: false,
    onConflictInspect: item => renderProgramConflictDetail($('#atConflictDetail'), item),
    onSlotClick: item => {
      if (adminTourPickerState.mode === 'ALL_DAY') {
        setAdminTourTimeMode('SLOTS');
      }
      const res = SBSlotPicker.computeContiguousSelection({
        allSlotStarts: allStarts,
        step,
        currentSelected: [...adminTourPickerState.selectedSlots],
        clickedSlot: item.slotStart,
        defaultSlots: step === 30 ? 4 : 2,
        minSlots: 1,
        isSelectable: s => {
          const it = byStart.get(s);
          return Boolean(it && String(it.status || 'FREE').toUpperCase() === 'FREE');
        }
      });
      if (!res.ok) {
        sbToast(res.message, { type: 'warning' });
        return;
      }
      adminTourPickerState.selectedSlots = new Set(res.slots);
      renderProgramConflictDetail($('#atConflictDetail'), null);
      renderAdminTourSlotGrid();
    }
  });
  renderAdminTourScheduleSummary();
}

async function loadAdminTourAvailability() {
  const gridEl = $('#atSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const courtIds = [...adminTourPickerState.selectedCourts];
  const startDate = $('#atStartDate')?.value;
  const endDate = $('#atEndDate')?.value || startDate;
  renderProgramConflictDetail($('#atConflictDetail'), null);

  if (!courtIds.length || !startDate) {
    adminTourPickerState.slots = [];
    adminTourPickerState.matchedDays = 0;
    gridEl.innerHTML = '<div class="col-span-full py-4 text-center text-xs text-slate-500">Chọn sân thi đấu và ngày khai mạc để kiểm tra khung giờ trống.</div>';
    renderAdminTourScheduleSummary();
    return;
  }

  const reqId = ++adminTourPickerState.requestId;
  gridEl.innerHTML = '<div class="col-span-full py-4 text-center text-xs text-slate-500">Đang kiểm tra lịch trống trên các sân đã chọn…</div>';
  try {
    const data = await SBSlotPicker.fetchRangeAvailability({ courtIds, startDate, endDate, weekdays: [] });
    if (reqId !== adminTourPickerState.requestId) return;
    adminTourPickerState.slots = Array.isArray(data.slots) ? data.slots : [];
    adminTourPickerState.slotMinutes = (data.slotMinutes === 30 || data.slotMinutes === 60) ? data.slotMinutes : 30;
    adminTourPickerState.matchedDays = Number(data.matchedDays || 0);
    if (adminTourPickerState.mode === 'ALL_DAY') {
      const freeAll = adminTourPickerState.slots.every(s => String(s.status).toUpperCase() === 'FREE');
      adminTourPickerState.selectedSlots = freeAll ? new Set(adminTourPickerState.slots.map(s => s.slotStart)) : new Set();
    } else {
      // Bỏ những slot đã chọn nhưng bị trùng trong khoảng ngày mới
      [...adminTourPickerState.selectedSlots].forEach(s => {
        const it = adminTourPickerState.slots.find(x => x.slotStart === s);
        if (!it || String(it.status).toUpperCase() !== 'FREE') adminTourPickerState.selectedSlots.delete(s);
      });
    }
    renderAdminTourSlotGrid();
  } catch (err) {
    if (reqId !== adminTourPickerState.requestId) return;
    gridEl.innerHTML = `<div class="col-span-full py-4 text-center text-xs text-rose-600">${escProg(err.message || 'Không kiểm tra được lịch sân.')}</div>`;
  }
}

async function onAdminTourScheduleContextChange(reloadCourts = false) {
  if (!window.SBSlotPicker) return;
  const startDate = $('#atStartDate')?.value || '';
  const today = SBSlotPicker.getTodayIsoVn();
  if ($('#atEndDate')) {
    $('#atEndDate').min = startDate || today;
    if (startDate && $('#atEndDate').value && $('#atEndDate').value < startDate) {
      $('#atEndDate').value = startDate;
    }
  }
  if ($('#atDeadline')) {
    $('#atDeadline').min = today;
    if (startDate) $('#atDeadline').max = startDate;
    else $('#atDeadline').removeAttribute('max');
  }
  if (reloadCourts || !adminTourPickerState.availableCourts.length) {
    const facId = $('#atFacility')?.value || 'FAC01';
    const sport = $('#atSport')?.value || 'FOOTBALL7';
    try {
      const groups = await SBSlotPicker.loadAllFacilityCourts();
      const facGroup = groups.find(g => g.facility.id === facId);
      const matched = (facGroup?.courts || []).filter(c => matchesSportForProgram(c.sportCode, sport));
      adminTourPickerState.availableCourts = matched;
      adminTourPickerState.selectedCourts = new Set(matched.length ? [matched[0].id] : []);
      adminTourPickerState.selectedSlots.clear();
      renderAdminTourCourtChips();
    } catch { /* ignore */ }
  }
  loadAdminTourAvailability();
}

async function initAdminTourSchedulePicker() {
  if (!window.SBSlotPicker || !$('#atSlotGrid')) return;
  const today = SBSlotPicker.getTodayIsoVn();
  if ($('#atStartDate')) $('#atStartDate').min = today;
  if ($('#atEndDate')) $('#atEndDate').min = $('#atStartDate')?.value || today;
  if ($('#atDeadline')) $('#atDeadline').min = today;
  const needCourts = !adminTourPickerState.initialized || !adminTourPickerState.availableCourts.length;
  adminTourPickerState.initialized = true;
  await onAdminTourScheduleContextChange(needCourts);
}

/* --- 3B. Bộ chọn Sân, Thứ & Khung giờ trực quan cho Khóa học --- */
const adminCoursePickerState = {
  initialized: false,
  weekdays: new Set(['TUESDAY', 'THURSDAY', 'SATURDAY']),
  slots: [],
  slotMinutes: 30,
  matchedDays: 0,
  selectedSlots: new Set(),
  requestId: 0
};

function computeSuggestedCourseEndDate(startIso, sessions, weekdaysSet) {
  if (!startIso || !window.SBSlotPicker) return '';
  const total = Math.max(1, Number(sessions) || 12);
  const activeDays = weekdaysSet && weekdaysSet.size ? weekdaysSet : new Set(PROG_WEEKDAY_ORDER);
  const dowNames = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  let found = 0;
  let cur = startIso;
  for (let i = 0; i < 180; i++) {
    const d = new Date(`${cur}T00:00:00Z`);
    if (activeDays.has(dowNames[d.getUTCDay()])) {
      found++;
      if (found >= total) return cur;
    }
    cur = SBSlotPicker.addIsoDays(cur, 1);
  }
  return cur;
}

function toggleAdminCourseWeekday(dow, btnEl) {
  if (adminCoursePickerState.weekdays.has(dow)) {
    if (adminCoursePickerState.weekdays.size <= 1) {
      sbToast('Khóa học cần chọn ít nhất 1 ngày học trong tuần.', { type: 'warning' });
      return;
    }
    adminCoursePickerState.weekdays.delete(dow);
    if (btnEl) btnEl.classList.remove('on');
  } else {
    adminCoursePickerState.weekdays.add(dow);
    if (btnEl) btnEl.classList.add('on');
  }
  adminCoursePickerState.selectedSlots.clear();
  onAdminCourseScheduleContextChange(false);
}

function renderAdminCourseScheduleSummary() {
  const box = $('#acScheduleSummary');
  const hidden = $('#acSchedule');
  if (!box) return;
  const courtId = $('#acCourtId')?.value || '';
  const chosen = [...adminCoursePickerState.selectedSlots].sort();
  const step = adminCoursePickerState.slotMinutes || 30;
  const orderedDays = PROG_WEEKDAY_ORDER.filter(d => adminCoursePickerState.weekdays.has(d));
  const daysLabel = orderedDays.map(d => PROG_WEEKDAY_LABELS[d]).join(' – ');

  if (!courtId) {
    if (hidden) hidden.value = '';
    box.className = 'rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900';
    box.textContent = 'Vui lòng chọn sân học cho khóa học này.';
    return;
  }

  if (!chosen.length) {
    if (hidden) hidden.value = '';
    box.className = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600';
    box.innerHTML = `Ngày học: <b>${escProg(daysLabel)}</b> (${adminCoursePickerState.matchedDays} buổi trong khoảng ngày) · Chưa chọn khung giờ học.`;
    return;
  }

  const from = chosen[0];
  const to = window.SBSlotPicker ? SBSlotPicker.addMinutes(chosen[chosen.length - 1], step) : chosen[chosen.length - 1];
  const scheduleText = `${daysLabel} · ${from} – ${to}`;
  if (hidden) hidden.value = scheduleText;
  box.className = 'rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-emerald-900';
  box.innerHTML = `<b>Lịch học chuẩn:</b> ${escProg(scheduleText)} · Sân <b>${escProg(courtId)}</b> (trống hoàn toàn cả ${adminCoursePickerState.matchedDays} buổi).`;
}

function renderAdminCourseSlotGrid() {
  const gridEl = $('#acSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const step = adminCoursePickerState.slotMinutes || 30;
  const allStarts = adminCoursePickerState.slots.map(s => s.slotStart);
  const byStart = new Map(adminCoursePickerState.slots.map(s => [s.slotStart, s]));

  SBSlotPicker.renderGrid(gridEl, {
    slots: adminCoursePickerState.slots,
    slotMinutes: step,
    selectedSlots: adminCoursePickerState.selectedSlots,
    dayIso: null,
    allowBookedWithWarning: false,
    showPrice: false,
    onConflictInspect: item => renderProgramConflictDetail($('#acConflictDetail'), item),
    onSlotClick: item => {
      const res = SBSlotPicker.computeContiguousSelection({
        allSlotStarts: allStarts,
        step,
        currentSelected: [...adminCoursePickerState.selectedSlots],
        clickedSlot: item.slotStart,
        defaultSlots: step === 30 ? 3 : 2, // mặc định 90 phút / buổi học
        minSlots: step === 30 ? 2 : 1,
        isSelectable: s => {
          const it = byStart.get(s);
          return Boolean(it && String(it.status || 'FREE').toUpperCase() === 'FREE');
        }
      });
      if (!res.ok) {
        sbToast(res.message, { type: 'warning' });
        return;
      }
      adminCoursePickerState.selectedSlots = new Set(res.slots);
      renderProgramConflictDetail($('#acConflictDetail'), null);
      renderAdminCourseSlotGrid();
    }
  });
  renderAdminCourseScheduleSummary();
}

async function loadAdminCourseAvailability() {
  const gridEl = $('#acSlotGrid');
  if (!gridEl || !window.SBSlotPicker) return;
  const courtId = $('#acCourtId')?.value || '';
  const startDate = $('#acStartDate')?.value || '';
  const endDate = $('#acEndDate')?.value || computeSuggestedCourseEndDate(startDate, $('#acSessions')?.value, adminCoursePickerState.weekdays);
  renderProgramConflictDetail($('#acConflictDetail'), null);

  if (!courtId || !startDate) {
    adminCoursePickerState.slots = [];
    adminCoursePickerState.matchedDays = 0;
    gridEl.innerHTML = '<div class="col-span-full py-4 text-center text-xs text-slate-500">Chọn sân học và ngày khai giảng để kiểm tra lịch trống.</div>';
    renderAdminCourseScheduleSummary();
    return;
  }

  const reqId = ++adminCoursePickerState.requestId;
  gridEl.innerHTML = '<div class="col-span-full py-4 text-center text-xs text-slate-500">Đang kiểm tra lịch trống của tất cả các buổi học…</div>';
  try {
    const data = await SBSlotPicker.fetchRangeAvailability({
      courtIds: [courtId],
      startDate,
      endDate: endDate || startDate,
      weekdays: [...adminCoursePickerState.weekdays]
    });
    if (reqId !== adminCoursePickerState.requestId) return;
    adminCoursePickerState.slots = Array.isArray(data.slots) ? data.slots : [];
    adminCoursePickerState.slotMinutes = (data.slotMinutes === 30 || data.slotMinutes === 60) ? data.slotMinutes : 30;
    adminCoursePickerState.matchedDays = Number(data.matchedDays || 0);
    [...adminCoursePickerState.selectedSlots].forEach(s => {
      const it = adminCoursePickerState.slots.find(x => x.slotStart === s);
      if (!it || String(it.status).toUpperCase() !== 'FREE') adminCoursePickerState.selectedSlots.delete(s);
    });
    renderAdminCourseSlotGrid();
  } catch (err) {
    if (reqId !== adminCoursePickerState.requestId) return;
    gridEl.innerHTML = `<div class="col-span-full py-4 text-center text-xs text-rose-600">${escProg(err.message || 'Không kiểm tra được lịch sân.')}</div>`;
  }
}

async function onAdminCourseScheduleContextChange(reloadCourts = false) {
  if (!window.SBSlotPicker) return;
  const courtSel = $('#acCourtId');
  if (courtSel && (reloadCourts || !courtSel.value)) {
    const facId = $('#acFacility')?.value || 'FAC01';
    const sport = $('#acSport')?.value || 'FOOTBALL';
    try {
      const groups = await SBSlotPicker.loadAllFacilityCourts();
      const facGroup = groups.find(g => g.facility.id === facId);
      const matched = (facGroup?.courts || []).filter(c => matchesSportForProgram(c.sportCode, sport));
      const prev = courtSel.value;
      if (matched.length) {
        courtSel.innerHTML = matched.map(c =>
          `<option value="${escProg(c.id)}">${escProg(c.id)} · ${escProg(c.name)}</option>`
        ).join('');
        if (prev && matched.some(c => c.id === prev)) courtSel.value = prev;
      } else {
        courtSel.innerHTML = '<option value="">Cơ sở này chưa có sân cho môn đã chọn</option>';
      }
      adminCoursePickerState.selectedSlots.clear();
    } catch { /* ignore */ }
  }
  const startDate = $('#acStartDate')?.value;
  if (startDate && $('#acEndDate') && (!$('#acEndDate').value || $('#acEndDate').value < startDate)) {
    $('#acEndDate').value = computeSuggestedCourseEndDate(startDate, $('#acSessions')?.value, adminCoursePickerState.weekdays);
  }
  loadAdminCourseAvailability();
}

async function initAdminCourseSchedulePicker() {
  if (!window.SBSlotPicker || !$('#acSlotGrid')) return;
  const today = SBSlotPicker.getTodayIsoVn();
  if ($('#acStartDate')) $('#acStartDate').min = today;
  if ($('#acEndDate')) $('#acEndDate').min = $('#acStartDate')?.value || today;
  const needCourts = !adminCoursePickerState.initialized || !$('#acCourtId')?.value;
  adminCoursePickerState.initialized = true;
  await onAdminCourseScheduleContextChange(needCourts);
}

function filterAdminTourStatus(status, chipEl) {
  adminTourStatusFilter = status || 'ALL';
  if (chipEl) {
    document.querySelectorAll('#adminTourStatusFilters .chip').forEach(c => c.classList.remove('on'));
    chipEl.classList.add('on');
  }
  renderAdminTournamentList();
}

function renderAdminTournamentList() {
  const el = $('#adminTournamentList');
  if (!el) return;
  const monthIso = ensureProgramMonth('adminTour');
  const q = normalizeProgSearch($('#adminTourSearch')?.value);
  const summaryEl = $('#adminTourMonthSummary');

  const totalCount = adminTournamentsCache.length;
  const filtered = adminTournamentsCache.filter(t => {
    if (adminTourStatusFilter !== 'ALL' && t.status !== adminTourStatusFilter) return false;
    if (!matchesTournamentKeyword(t, q)) return false;
    if (!q) {
      return programOverlapsMonth(t.startDate, t.endDate, monthIso);
    }
    return true;
  });

  if (summaryEl) {
    summaryEl.textContent = q
      ? `Tìm kiếm "${$('#adminTourSearch').value.trim()}" (toàn bộ các tháng) · ${filtered.length} giải đấu`
      : `${formatProgMonthHeading(monthIso)} · hiển thị ${filtered.length}/${totalCount} giải đấu`;
  }

  if (!filtered.length) {
    el.innerHTML = `<div class="card text-sm text-slate-500">${
      !totalCount
        ? 'Chưa có giải đấu nào. Hãy tạo giải đấu mới ở biểu mẫu bên trên.'
        : q
          ? `Không tìm thấy giải đấu nào khớp "${escProg($('#adminTourSearch').value.trim())}".`
          : `Không có giải đấu nào trong ${escProg(formatProgMonthHeading(monthIso))}. Chuyển tháng hoặc nhập từ khóa để tìm giải đấu tháng cũ.`
    }</div>`;
    return;
  }

  el.innerHTML = filtered.map(t => {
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
              <p class="text-xs text-slate-500">${escProg(t.facilityName || t.facilityId)} · ${escProg(formatDateVnProg(t.startDate))} – ${escProg(formatDateVnProg(t.endDate))}${t.scheduleText ? ` · Giờ đấu: ${escProg(t.scheduleText)}` : ''}${(t.courtIds && t.courtIds.length) ? ` · Sân: ${escProg(t.courtIds.join(', '))}` : ''} · Tối thiểu ${t.minTeams || 2} đội (${t.minPlayersPerTeam} người/đội) · Lệ phí ${escProg(formatVndProg(t.entryFeeVnd))}</p>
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
}

async function loadAdminTournaments() {
  const el = $('#adminTournamentList');
  if (!el) return;
  ensureProgramMonth('adminTour');
  el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải danh sách giải đấu…</div>';
  try {
    const res = await fetch('/api/v1/tournaments', { headers: progHeaders(), cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được giải đấu');
    adminTournamentsCache = body.data || [];
    renderAdminTournamentList();
  } catch (err) {
    el.innerHTML = `<div class="card text-sm text-rose-600">${escProg(err.message)}</div>`;
  }
}

async function submitAdminCreateTournament(ev) {
  ev.preventDefault();
  const selectedCourtIds = [...adminTourPickerState.selectedCourts];
  const scheduleText = $('#atScheduleText')?.value?.trim() || '';
  if (!selectedCourtIds.length) {
    sbToast('Vui lòng chọn ít nhất 1 sân thi đấu cho giải.', { type: 'warning' });
    return;
  }
  if (!scheduleText) {
    sbToast('Vui lòng chọn khung giờ thi đấu còn trống trên lưới lịch sân.', { type: 'warning' });
    return;
  }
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
    courtIds: selectedCourtIds,
    scheduleText,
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
    adminTourPickerState.selectedSlots.clear();
    adminTourPickerState.initialized = false;
    sbToast('Đã tạo giải đấu mới và mở cổng đăng ký thành công.', { type: 'success', title: 'Tạo giải đấu thành công' });
    initAdminTourSchedulePicker();
    loadAdminTournaments();
  } catch (err) {
    sbToast(err.message || 'Không thể tạo giải đấu.', { type: 'error' });
    loadAdminTourAvailability();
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

function filterAdminCourseStatus(status, chipEl) {
  adminCourseStatusFilter = status || 'ALL';
  if (chipEl) {
    document.querySelectorAll('#adminCourseStatusFilters .chip').forEach(c => c.classList.remove('on'));
    chipEl.classList.add('on');
  }
  renderAdminCourseList();
}

function renderAdminCourseList() {
  const el = $('#adminCourseList');
  if (!el) return;
  const monthIso = ensureProgramMonth('adminCourse');
  const q = normalizeProgSearch($('#adminCourseSearch')?.value);
  const summaryEl = $('#adminCourseMonthSummary');

  const totalCount = adminCoursesCache.length;
  const filtered = adminCoursesCache.filter(c => {
    if (adminCourseStatusFilter !== 'ALL' && c.status !== adminCourseStatusFilter) return false;
    if (!matchesCourseKeyword(c, q)) return false;
    if (!q) {
      return programOverlapsMonth(c.startDate, c.endDate, monthIso);
    }
    return true;
  });

  if (summaryEl) {
    summaryEl.textContent = q
      ? `Tìm kiếm "${$('#adminCourseSearch').value.trim()}" (toàn bộ các tháng) · ${filtered.length} khóa học`
      : `${formatProgMonthHeading(monthIso)} · hiển thị ${filtered.length}/${totalCount} khóa học`;
  }

  if (!filtered.length) {
    el.innerHTML = `<div class="card text-sm text-slate-500">${
      !totalCount
        ? 'Chưa có khóa học nào. Hãy tạo khóa học mới ở biểu mẫu bên trên.'
        : q
          ? `Không tìm thấy khóa học nào khớp "${escProg($('#adminCourseSearch').value.trim())}".`
          : `Không có khóa học nào trong ${escProg(formatProgMonthHeading(monthIso))}. Chuyển tháng hoặc nhập từ khóa để tìm khóa học tháng cũ.`
    }</div>`;
    return;
  }

  el.innerHTML = filtered.map(c => {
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
              <p class="mt-1 text-xs text-slate-500">${escProg(c.scheduleText)} (${c.totalSessions} buổi) · Khai giảng ${escProg(formatDateVnProg(c.startDate))}${c.endDate ? ` – Kết thúc ${escProg(formatDateVnProg(c.endDate))}` : ''} · Sĩ số tối thiểu ${c.minStudents || 1}/${c.maxStudents} HV · Học phí ${escProg(formatVndProg(c.feeVnd))}</p>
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
}

async function loadAdminCourses() {
  const el = $('#adminCourseList');
  if (!el) return;
  ensureProgramMonth('adminCourse');
  el.innerHTML = '<div class="card text-sm text-slate-500">Đang tải danh sách khóa học…</div>';
  try {
    const res = await fetch('/api/v1/courses', { headers: progHeaders(), cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || 'Không tải được khóa học');
    adminCoursesCache = body.data || [];
    renderAdminCourseList();
  } catch (err) {
    el.innerHTML = `<div class="card text-sm text-rose-600">${escProg(err.message)}</div>`;
  }
}

async function submitAdminCreateCourse(ev) {
  ev.preventDefault();
  const courtId = $('#acCourtId')?.value?.trim() || '';
  const scheduleText = $('#acSchedule')?.value?.trim() || '';
  if (!courtId) {
    sbToast('Vui lòng chọn sân học cho khóa học.', { type: 'warning' });
    return;
  }
  if (!scheduleText) {
    sbToast('Vui lòng chọn ngày học trong tuần và khung giờ trống trên lưới lịch sân.', { type: 'warning' });
    return;
  }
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
    courtId,
    sportCode: $('#acSport')?.value || 'FOOTBALL',
    title: $('#acTitle')?.value?.trim() || '',
    description: $('#acDesc')?.value?.trim() || '',
    coachName: primaryName,
    coachBio: primaryBio,
    instructors,
    level: $('#acLevel')?.value || 'BEGINNER',
    scheduleText,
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
    adminCoursePickerState.selectedSlots.clear();
    adminCoursePickerState.initialized = false;
    sbToast('Đã mở khóa học mới thành công.', { type: 'success', title: 'Tạo khóa học thành công' });
    initAdminCourseSchedulePicker();
    loadAdminCourses();
  } catch (err) {
    sbToast(err.message || 'Không thể tạo khóa học.', { type: 'error' });
    loadAdminCourseAvailability();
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
