/**
 * admin-core.js – Điều hướng Cổng Quản trị (Admin Portal - /admin)
 * Dành riêng cho Quản trị viên, Nhân viên trực quầy và Chủ cơ sở.
 */
const $ = s => document.querySelector(s);

const adminPages = [
  {
    id: 'dash',
    label: 'Báo cáo & Thống kê',
    icon: 'bar-chart-3',
    roles: ['ADMIN', 'OWNER'],
    title: 'Thống kê Doanh thu & Hiệu suất sân',
    desc: 'Theo dõi tổng số lượt đặt, doanh thu và tỷ lệ sử dụng sân theo khung giờ'
  },
  {
    id: 'staff',
    label: 'Quầy trực sân (POS)',
    icon: 'monitor',
    roles: ['STAFF', 'OWNER', 'ADMIN'],
    title: 'Quầy nhân viên trực sân (POS)',
    desc: 'Tiếp nhận khách check-in, thanh toán tại quầy và điều phối sân trực tiếp'
  },
  {
    id: 'programs',
    label: 'Giải đấu & Khóa học',
    icon: 'award',
    roles: ['OWNER', 'ADMIN'],
    title: 'Quản lý Giải đấu & Khóa học thể thao',
    desc: 'Tạo giải đấu, duyệt đội đăng ký, trao giải thưởng Top đầu và quản lý các khóa huấn luyện'
  },
  {
    id: 'admin',
    label: 'Cơ sở & Quản trị',
    icon: 'building-2',
    roles: ['ADMIN', 'OWNER', 'STAFF'],
    title: 'Quản lý Cơ sở, Sân & Bảng giá',
    desc: 'Cập nhật danh sách sân, thiết lập bảng giá theo khung giờ và lịch bảo trì'
  }
];

let currentAdminRole = '';

function toggleAdminSidebar() {
  const sidebar = document.getElementById('adminSidebar');
  const backdrop = document.getElementById('pcAdminDrawerBackdrop');
  if (!sidebar) return;
  const open = sidebar.classList.toggle('pc-drawer-open');
  if (backdrop) backdrop.classList.toggle('show', open);
}

function closeAdminSidebar() {
  const sidebar = document.getElementById('adminSidebar');
  const backdrop = document.getElementById('pcAdminDrawerBackdrop');
  if (sidebar) sidebar.classList.remove('pc-drawer-open');
  if (backdrop) backdrop.classList.remove('show');
}

function renderAdminNav() {
  const navEl = $('#nav');
  if (!navEl) return;
  const currentTab = location.hash.slice(1) || window.INITIAL_TAB || 'dash';
  const bTabs = Array.isArray(window.sbAdminSidebarTabs) ? window.sbAdminSidebarTabs : [];

  const visible = adminPages.filter(p => (p.roles.includes('ALL') || p.roles.includes(currentAdminRole)) && !(bTabs.length && p.id === 'admin'));
  const renderLink = ({ href, pId, bTab, icon, label, isActive }) => {
    const activeClass = isActive
      ? 'bg-emerald-600 text-white shadow-sm font-semibold'
      : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70 font-medium';
    const iconColor = isActive ? 'text-white' : 'text-slate-400 group-hover:text-emerald-600';
    const bAttr = bTab ? ` data-btab="${bTab}"` : '';
    return `
      <a href="${href}" data-p="${pId}"${bAttr} onclick="closeAdminSidebar()" class="group rounded-xl py-2.5 px-3 flex items-center gap-2.5 text-sm transition cursor-pointer ${activeClass}">
        <i data-lucide="${icon}" class="h-4 w-4 shrink-0 ${iconColor}"></i>
        <span class="truncate">${label}</span>
      </a>
    `;
  };

  let html = visible.map(p => renderLink({
    href: `#${p.id}`,
    pId: p.id,
    icon: p.icon,
    label: p.label,
    isActive: p.id === currentTab
  })).join('');

  if (bTabs.length) {
    html += `<div class="text-[10px] font-bold text-slate-400 uppercase tracking-wider px-2.5 pt-3 pb-1">Quản trị &amp; Cấu hình</div>`;
    html += bTabs.map(t => {
      const subItems = Array.isArray(t.items) ? t.items : [t.id];
      return renderLink({
        href: '#admin',
        pId: 'admin',
        bTab: t.id,
        icon: t.icon,
        label: t.label,
        isActive: currentTab === 'admin' && subItems.includes(window.sbActiveAdminTab)
      });
    }).join('');
  }

  navEl.innerHTML = html;
  navEl.querySelectorAll('a[data-btab]').forEach(a => {
    a.addEventListener('click', () => {
      const group = bTabs.find(t => t.id === a.dataset.btab);
      const targetTab = group?.items?.[0] || a.dataset.btab;
      if (typeof window.sbOpenAdminTab === 'function') window.sbOpenAdminTab(targetTab);
    });
  });

  if (window.lucide) lucide.createIcons();
  routeAdmin();
}

function changeAdminRole() { /* Role is set only after GET /me. */ }

function go(p) {
  location.hash = p;
}

function routeAdmin() {
  const initialTab = window.INITIAL_TAB || 'dash';
  const h = location.hash.slice(1) || initialTab;
  document.body.dataset.view = h;
  closeAdminSidebar();

  document.querySelectorAll('.scr').forEach(s => s.classList.toggle('show', s.id === h));

  document.querySelectorAll('#nav a').forEach(a => {
    let isActive = a.dataset.p === h;
    if (a.dataset.btab) {
      const bTabs = Array.isArray(window.sbAdminSidebarTabs) ? window.sbAdminSidebarTabs : [];
      const group = bTabs.find(t => t.id === a.dataset.btab);
      const subItems = Array.isArray(group?.items) ? group.items : [a.dataset.btab];
      isActive = h === 'admin' && subItems.includes(window.sbActiveAdminTab);
    }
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

  const page = adminPages.find(p => p.id === h);
  if (page) {
    if ($('#pageHeaderTitle')) $('#pageHeaderTitle').textContent = page.title;
    if ($('#pageHeaderDesc')) $('#pageHeaderDesc').textContent = page.desc;
  }

  if (h === 'programs' && typeof renderAdminPrograms === 'function') {
    renderAdminPrograms();
  }

  scrollTo(0, 0);
  if (window.lucide) lucide.createIcons();
}

window.addEventListener('hashchange', routeAdmin);
window.addEventListener('keydown', e => { if (e.key === 'Escape') closeAdminSidebar(); });

function openModal(id) {
  const el = $('#' + id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = $('#' + id);
  if (el) el.classList.add('hidden');
}

function selectChip(el) {
  el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
  el.classList.add('on');
}

window.addEventListener('DOMContentLoaded', renderAdminNav);
