/**
 * core.js – Điều hướng Cổng Khách hàng (User Portal - /)
 * Tông màu Trắng & Xanh Ngọc (Emerald), giao diện thân thiện, hỗ trợ drawer mobile.
 */
const $ = s => document.querySelector(s);

const userPages = [
  {
    id: 'home',
    label: 'Tìm kiếm sân',
    icon: 'layout-grid',
    title: 'Tìm kiếm sân thể thao',
    desc: 'Khám phá các cụm sân chất lượng, xem bảng giá và tìm sân gần bạn nhất'
  },
  {
    id: 'schedule',
    label: 'Lịch sân & Giữ chỗ',
    icon: 'calendar',
    title: 'Xem lịch sân & Giữ chỗ',
    desc: 'Lựa chọn khung giờ thi đấu phù hợp và giữ chỗ tiện lợi trong 5 phút'
  },
  {
    id: 'bookings',
    label: 'Đơn đặt của tôi',
    icon: 'receipt',
    title: 'Lịch sử & Đơn đặt sân',
    desc: 'Quản lý danh sách sân đã đặt, kiểm tra trạng thái thanh toán và đổi lịch'
  },
  {
    id: 'match',
    label: 'Ghép kèo giao lưu',
    icon: 'trophy',
    title: 'Cộng đồng & Ghép kèo thể thao',
    desc: 'Tạo kèo giao lưu, tìm kiếm đối thủ và giao lưu cùng bạn chơi cùng trình độ'
  },
  {
    id: 'tournaments',
    label: 'Giải đấu thể thao',
    icon: 'award',
    title: 'Giải đấu & Tranh cúp cộng đồng',
    desc: 'Đăng ký đội đủ thành viên tối thiểu, đóng lệ phí và tranh giải thưởng Top đầu'
  },
  {
    id: 'courses',
    label: 'Khóa học thể thao',
    icon: 'graduation-cap',
    title: 'Khóa học & Huấn luyện thể thao',
    desc: 'Tham gia các lớp học bài bản theo từng môn thể thao và trình độ cùng HLV'
  },
  {
    id: 'auth',
    label: 'Hồ sơ cá nhân',
    icon: 'user-cog',
    title: 'Hồ sơ cá nhân & Tài khoản',
    desc: 'Quản lý thông tin tài khoản, cập nhật trình độ và môn thể thao yêu thích'
  }
];

function toggleMobileSidebar() {
  const sidebar = document.getElementById('appSidebar');
  const backdrop = document.getElementById('pcDrawerBackdrop');
  if (!sidebar) return;
  const open = sidebar.classList.toggle('pc-drawer-open');
  if (backdrop) backdrop.classList.toggle('show', open);
}

function closeMobileSidebar() {
  const sidebar = document.getElementById('appSidebar');
  const backdrop = document.getElementById('pcDrawerBackdrop');
  if (sidebar) sidebar.classList.remove('pc-drawer-open');
  if (backdrop) backdrop.classList.remove('show');
}

function renderNav() {
  const navEl = $('#nav');
  if (!navEl) return;
  const currentTab = location.hash.slice(1) || window.INITIAL_TAB || 'home';

  navEl.innerHTML = userPages.map(p => {
    const isActive = (p.id === currentTab) || (currentTab === 'checkout' && p.id === 'schedule');
    const activeClass = isActive
      ? 'bg-emerald-600 text-white shadow-sm font-semibold'
      : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70 font-medium';
    const iconColor = isActive ? 'text-white' : 'text-slate-400 group-hover:text-emerald-600';

    return `
      <a href="#${p.id}" data-p="${p.id}" onclick="closeMobileSidebar()" class="group rounded-xl py-2.5 px-3.5 flex items-center gap-3 text-sm transition cursor-pointer ${activeClass}">
        <i data-lucide="${p.icon}" class="h-4 w-4 shrink-0 ${iconColor}"></i>
        <span class="truncate">${p.label}</span>
      </a>
    `;
  }).join('');

  if (window.lucide) lucide.createIcons();
  route();
}

function go(p) {
  location.hash = p;
}

function route() {
  const initialTab = window.INITIAL_TAB || 'home';
  let h = location.hash.slice(1) || initialTab;
  if (h === 'my') h = 'bookings';
  const screens = Array.from(document.querySelectorAll('.scr'));
  if (screens.length && !screens.some(s => s.id === h)) {
    h = initialTab;
  }
  document.body.dataset.view = h;
  closeMobileSidebar();

  screens.forEach(s => s.classList.toggle('show', s.id === h));

  document.querySelectorAll('#nav a').forEach(a => {
    const isActive = a.dataset.p === h || (h === 'checkout' && a.dataset.p === 'schedule');
    if (isActive) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
    a.classList.toggle('bg-emerald-600', isActive);
    a.classList.toggle('text-white', isActive);
    a.classList.toggle('shadow-sm', isActive);
    a.classList.toggle('font-semibold', isActive);

    a.classList.toggle('text-slate-600', !isActive);
    a.classList.toggle('hover:text-emerald-700', !isActive);
    a.classList.toggle('hover:bg-emerald-50/70', !isActive);
    a.classList.toggle('font-medium', !isActive);

    const icon = a.querySelector('i, svg');
    if (icon) {
      icon.classList.toggle('text-white', isActive);
      icon.classList.toggle('text-slate-400', !isActive);
      icon.classList.toggle('group-hover:text-emerald-600', !isActive);
    }
  });

  const page = userPages.find(p => p.id === h);
  if (page) {
    if ($('#pageHeaderTitle')) $('#pageHeaderTitle').textContent = page.title;
    if ($('#pageHeaderDesc')) $('#pageHeaderDesc').textContent = page.desc;
  }

  if (h === 'checkout') {
    if (typeof renderCheckoutSummary === 'function') renderCheckoutSummary();
    if (typeof startCd === 'function') startCd();
  }
  if (h === 'bookings' && typeof loadMyBookings === 'function') {
    loadMyBookings();
  }
  if (h === 'match' && typeof refreshMatchViews === 'function') {
    refreshMatchViews();
  }
  if (h === 'tournaments' && typeof renderTournaments === 'function') {
    renderTournaments();
  }
  if (h === 'courses' && typeof renderCourses === 'function') {
    renderCourses();
  }
  if (typeof updateActiveHoldBanner === 'function') updateActiveHoldBanner();
  scrollTo(0, 0);
  if (window.lucide) lucide.createIcons();
}

window.addEventListener('hashchange', route);
window.addEventListener('keydown', e => { if (e.key === 'Escape') closeMobileSidebar(); });

function openModal(id) {
  const el = $('#' + id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = $('#' + id);
  if (el) el.classList.add('hidden');
}

function toggleNotif() {
  const box = $('#notifBox');
  if (box) box.classList.toggle('hidden');
}

function selectChip(el) {
  el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
  el.classList.add('on');
}

// Authentication/profile live in member-b-api.js and member-b-profile.js.
window.addEventListener('DOMContentLoaded', renderNav);
