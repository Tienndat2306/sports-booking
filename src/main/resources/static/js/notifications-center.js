/**
 * notifications-center.js
 * Hộp thư & Chuông thông báo thật kết nối MongoDB (/api/v1/notifications) + SSE realtime.
 * Dùng chung cho cả Cổng Khách hàng (/) và Cổng Quản trị (/admin).
 */
(function () {
  let notifItems = [];
  let notifUnread = 0;
  let notifOpen = false;

  function escNotif(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (diffSec < 60) return 'Vừa xong';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} phút trước`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} giờ trước`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay} ngày trước`;
    return new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function notifCategoryMeta(type) {
    const t = String(type || '').toUpperCase();
    if (t.includes('TOURNAMENT')) return { label: 'Giải đấu', cls: 'bg-amber-100 text-amber-800', target: 'tournaments' };
    if (t.includes('COURSE')) return { label: 'Khóa học', cls: 'bg-sky-100 text-sky-800', target: 'courses' };
    if (t.includes('FRIEND') || t.includes('FOLLOWER')) return { label: 'Bạn bè', cls: 'bg-purple-100 text-purple-800', target: 'match-social' };
    if (t.includes('MATCH') || t.includes('FOLLOWING_NEW_MATCH')) return { label: 'Ghép kèo', cls: 'bg-emerald-100 text-emerald-800', target: 'match' };
    if (t.includes('WAITLIST')) return { label: 'Hàng đợi', cls: 'bg-teal-100 text-teal-800', target: 'schedule' };
    if (t.includes('MAINTENANCE')) return { label: 'Bảo trì', cls: 'bg-rose-100 text-rose-800', target: 'bookings' };
    return { label: 'Đặt sân', cls: 'bg-slate-100 text-slate-700', target: 'bookings' };
  }

  function ensureModalDom() {
    if (document.getElementById('pcNotifModal')) return;
    const modal = document.createElement('div');
    modal.id = 'pcNotifModal';
    modal.className = 'hidden fixed inset-0 z-50 flex items-start justify-end bg-slate-900/40 p-3 sm:p-5';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'pcNotifModalTitle');
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div class="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-100">
          <div>
            <h3 id="pcNotifModalTitle" class="text-sm sm:text-base font-extrabold text-slate-900">Hộp thư thông báo</h3>
            <p class="text-[11px] text-slate-500">Lưu tối đa 90 ngày · Cập nhật thời gian thực</p>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" id="pcNotifMarkAllBtn" class="btn2 !py-1 !px-2.5 text-[11px]" onclick="markAllNotificationsRead()">Đọc tất cả</button>
            <button type="button" aria-label="Đóng hộp thư" class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer" onclick="closeNotificationInbox()">✕</button>
          </div>
        </div>
        <div id="pcNotifList" class="flex-1 overflow-y-auto p-3 space-y-2 text-xs"></div>
      </div>`;
    modal.addEventListener('click', ev => {
      if (ev.target === modal) closeNotificationInbox();
    });
    document.body.appendChild(modal);
  }

  function updateBellBadges() {
    const badges = document.querySelectorAll('[data-notif-badge]');
    badges.forEach(b => {
      if (notifUnread > 0) {
        b.textContent = notifUnread > 99 ? '99+' : String(notifUnread);
        b.classList.remove('hidden');
      } else {
        b.classList.add('hidden');
      }
    });
  }

  function renderInboxList() {
    const listEl = document.getElementById('pcNotifList');
    if (!listEl) return;
    if (!localStorage.getItem('sb_token')) {
      listEl.innerHTML = '<div class="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-slate-600">Vui lòng <a href="/login" class="font-bold text-emerald-700 underline">đăng nhập</a> để xem thông báo của bạn.</div>';
      return;
    }
    if (!notifItems.length) {
      listEl.innerHTML = '<div class="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center text-slate-500">Bạn chưa có thông báo nào.</div>';
      return;
    }
    listEl.innerHTML = notifItems.map(n => {
      const meta = notifCategoryMeta(n.type);
      const unread = !n.readAt;
      return `
        <button type="button" onclick="openNotificationItem('${escNotif(n.id)}', '${escNotif(meta.target)}')"
                class="w-full text-left rounded-xl border p-3 transition cursor-pointer ${
                  unread
                    ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }">
          <div class="flex items-center justify-between gap-2">
            <span class="rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.cls}">${escNotif(meta.label)}</span>
            <span class="text-[11px] text-slate-400 flex items-center gap-1.5">
              ${unread ? '<span class="inline-block h-2 w-2 rounded-full bg-emerald-500"></span>' : ''}
              ${escNotif(formatRelativeTime(n.createdAt))}
            </span>
          </div>
          <div class="mt-1.5 text-xs ${unread ? 'font-bold text-slate-900' : 'font-medium text-slate-700'} leading-relaxed">${escNotif(n.title || 'Thông báo mới')}</div>
        </button>`;
    }).join('');
  }

  async function refreshNotificationInbox() {
    const token = localStorage.getItem('sb_token');
    if (!token) {
      notifItems = [];
      notifUnread = 0;
      updateBellBadges();
      if (notifOpen) renderInboxList();
      return;
    }
    try {
      const res = await fetch('/api/v1/notifications?limit=40', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
      });
      const body = await res.json();
      if (!res.ok || !body.success || !body.data) return;
      notifItems = Array.isArray(body.data.items) ? body.data.items : [];
      notifUnread = Number(body.data.unreadCount) || 0;
      updateBellBadges();
      if (notifOpen) renderInboxList();
    } catch (e) {
      // Bỏ qua lỗi mạng tạm thời
    }
  }

  function openNotificationInbox() {
    ensureModalDom();
    notifOpen = true;
    const modal = document.getElementById('pcNotifModal');
    if (modal) modal.classList.remove('hidden');
    renderInboxList();
    refreshNotificationInbox();
  }

  function closeNotificationInbox() {
    notifOpen = false;
    const modal = document.getElementById('pcNotifModal');
    if (modal) modal.classList.add('hidden');
  }

  async function openNotificationItem(id, target) {
    const token = localStorage.getItem('sb_token');
    const item = notifItems.find(x => x.id === id);
    if (token && item && !item.readAt) {
      try {
        await fetch(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
        item.readAt = new Date().toISOString();
        notifUnread = Math.max(0, notifUnread - 1);
        updateBellBadges();
      } catch (e) {}
    }
    closeNotificationInbox();
    const isAdminPage = location.pathname.startsWith('/admin');
    if (isAdminPage) {
      if ((target === 'tournaments' || target === 'courses') && typeof go === 'function') {
        go('programs');
      } else if ((target === 'bookings' || target === 'schedule') && typeof go === 'function') {
        go('staff');
        if (typeof loadStaffBookings === 'function') loadStaffBookings();
      } else if (target === 'match' || target === 'match-social') {
        location.href = '/#match';
      }
      return;
    }
    if (target === 'match-social' && typeof go === 'function') {
      go('match');
      if (typeof switchMatchTab === 'function') switchMatchTab('social');
    } else if (target && typeof go === 'function') {
      const normalized = target === 'my' ? 'bookings' : target;
      go(normalized);
      if (normalized === 'bookings' && typeof loadMyBookings === 'function') {
        loadMyBookings();
      } else if (normalized === 'schedule' && typeof grid === 'function') {
        grid();
      }
    }
  }

  async function markAllNotificationsRead() {
    const token = localStorage.getItem('sb_token');
    if (!token) return;
    try {
      const res = await fetch('/api/v1/notifications/read-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const body = await res.json();
      if (res.ok && body.success) {
        const nowIso = new Date().toISOString();
        notifItems.forEach(n => { if (!n.readAt) n.readAt = nowIso; });
        notifUnread = 0;
        updateBellBadges();
        renderInboxList();
        if (typeof sbToast === 'function') sbToast('Đã đánh dấu tất cả thông báo đã đọc.', { type: 'success' });
      }
    } catch (e) {}
  }

  window.refreshNotificationInbox = refreshNotificationInbox;
  window.openNotificationInbox = openNotificationInbox;
  window.closeNotificationInbox = closeNotificationInbox;
  window.openNotificationItem = openNotificationItem;
  window.markAllNotificationsRead = markAllNotificationsRead;

  window.addEventListener('DOMContentLoaded', () => {
    refreshNotificationInbox();
  });
  window.addEventListener('sb-session-expired', () => {
    notifItems = [];
    notifUnread = 0;
    updateBellBadges();
    closeNotificationInbox();
  });
})();
