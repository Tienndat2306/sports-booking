/**
 * slot-picker.js
 * Bộ chọn khung giờ trực quan dùng chung (phong cách đồng bộ với modal Đổi lịch thi đấu).
 * Dùng cho: Lịch bảo trì sân, Đổi lịch đơn bị ảnh hưởng bảo trì, Đặt hộ tại quầy POS,
 * Tạo Khóa học và Tạo Giải đấu.
 */
(function (global) {
  'use strict';

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function toMinutes(hhmm) {
    if (!hhmm || !String(hhmm).includes(':')) return -1;
    const [h, m] = String(hhmm).trim().split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
  }

  function fromMinutes(totalMins) {
    const h = String(Math.floor(totalMins / 60)).padStart(2, '0');
    const m = String(totalMins % 60).padStart(2, '0');
    return `${h}:${m}`;
  }

  function addMinutes(hhmm, delta) {
    const base = toMinutes(hhmm);
    return base < 0 ? hhmm : fromMinutes(base + delta);
  }

  function getTodayIsoVn() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function addIsoDays(iso, deltaDays) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const base = m
      ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays))
      : new Date();
    return base.toISOString().slice(0, 10);
  }

  function formatShortViDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return { dow: '', dm: iso || '', isWeekend: false };
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    const labels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const dowIdx = d.getUTCDay();
    return {
      dow: labels[dowIdx],
      dm: `${m[3]}/${m[2]}`,
      isWeekend: dowIdx === 0 || dowIdx === 6
    };
  }

  function isFutureSlotVn(dayIso, slotStart) {
    if (!dayIso || !slotStart) return false;
    const slotMs = new Date(`${dayIso}T${slotStart}:00+07:00`).getTime();
    return Number.isFinite(slotMs) && slotMs > Date.now();
  }

  function formatRangeSummary(slots, stepMinutes = 30) {
    const sorted = [...(slots || [])].sort();
    if (!sorted.length) return 'Chưa chọn khung giờ';
    const start = sorted[0];
    const end = addMinutes(sorted[sorted.length - 1], stepMinutes);
    const totalMins = sorted.length * stepMinutes;
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    const durText = h > 0 ? (m > 0 ? `${h}g ${m}p` : `${h} giờ`) : `${m} phút`;
    return `${start} – ${end} (${durText} · ${sorted.length} khung)`;
  }

  function computeContiguousSelection({
    allSlotStarts,
    step = 30,
    currentSelected = [],
    clickedSlot,
    isSelectable,
    defaultSlots = 2,
    minSlots = 1
  }) {
    const cols = Array.isArray(allSlotStarts) ? allSlotStarts : [];
    const current = [...currentSelected].sort();
    const clickIdx = cols.indexOf(clickedSlot);
    if (clickIdx < 0) return { ok: false, message: 'Khung giờ không hợp lệ.' };

    if (!current.length) {
      if (!isSelectable(clickedSlot)) {
        return { ok: false, message: `Khung ${clickedSlot} không khả dụng.` };
      }
      const picked = [clickedSlot];
      const want = Math.max(1, defaultSlots);
      for (let i = 1; i < want && clickIdx + i < cols.length; i++) {
        const nextSlot = cols[clickIdx + i];
        if (toMinutes(nextSlot) - toMinutes(cols[clickIdx + i - 1]) !== step) break;
        if (!isSelectable(nextSlot)) break;
        picked.push(nextSlot);
      }
      return { ok: true, slots: picked };
    }

    const firstIdx = cols.indexOf(current[0]);
    const lastIdx = cols.indexOf(current[current.length - 1]);

    // Bấm lại vào chính ô đầu/cuối khi chỉ có 1 hoặc bằng minSlots -> bỏ chọn
    if (current.includes(clickedSlot)) {
      if (current.length <= 1) {
        return { ok: true, slots: [] };
      }
      if (clickIdx === firstIdx) {
        const trimmed = current.slice(1);
        return { ok: true, slots: trimmed.length < minSlots ? [] : trimmed };
      }
      if (clickIdx === lastIdx) {
        const trimmed = current.slice(0, -1);
        return { ok: true, slots: trimmed.length < minSlots ? [] : trimmed };
      }
      // Bấm vào ô giữa -> thu gọn tới ô đó
      return { ok: true, slots: cols.slice(firstIdx, clickIdx + 1) };
    }

    // Mở rộng liền chuỗi từ [min(firstIdx, clickIdx) .. max(lastIdx, clickIdx)]
    const fromIdx = Math.min(firstIdx, clickIdx);
    const toIdx = Math.max(lastIdx, clickIdx);
    const range = [];
    for (let i = fromIdx; i <= toIdx; i++) {
      const s = cols[i];
      if (i > fromIdx && toMinutes(s) - toMinutes(cols[i - 1]) !== step) {
        return { ok: false, message: 'Vui lòng chọn các khung giờ liên tiếp nhau.' };
      }
      if (!isSelectable(s)) {
        return {
          ok: false,
          message: `Không thể nối liền đến ${addMinutes(clickedSlot, step)} vì khung ${s}–${addMinutes(s, step)} đã bận hoặc không khả dụng.`
        };
      }
      range.push(s);
    }
    return { ok: true, slots: range };
  }

  function renderQuickDays(containerEl, {
    selectedDay,
    startDay,
    minDay,
    maxDay = null,
    onSelect,
    prevBtn = null,
    nextBtn = null
  }) {
    if (!containerEl) return;
    const today = getTodayIsoVn();
    const min = minDay || today;
    const base = startDay && startDay >= min ? startDay : min;

    containerEl.replaceChildren();
    let lastIso = base;
    for (let i = 0; i < 7; i++) {
      const iso = addIsoDays(base, i);
      lastIso = iso;
      const outOfRange = iso < min || (maxDay && iso > maxDay);
      const isSelected = iso === selectedDay;
      const isToday = iso === today;
      const { dow, dm, isWeekend } = formatShortViDate(iso);

      const cls = isSelected
        ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
        : isWeekend
          ? 'bg-amber-50/70 border-amber-200 text-slate-700 hover:border-emerald-500'
          : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-500';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.disabled = Boolean(outOfRange);
      btn.className = `flex flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${cls}`;
      btn.innerHTML = `
        <span class="text-[10px] font-semibold ${isSelected ? 'text-emerald-100' : 'text-slate-400'}">${esc(isToday ? 'Hôm nay' : dow)}</span>
        <span class="text-xs font-bold tabular-nums mt-0.5">${esc(dm)}</span>`;
      btn.addEventListener('click', () => {
        if (!outOfRange && typeof onSelect === 'function') onSelect(iso);
      });
      containerEl.appendChild(btn);
    }

    if (prevBtn) prevBtn.disabled = base <= min;
    if (nextBtn) nextBtn.disabled = Boolean(maxDay && lastIso >= maxDay);
  }

  function renderGrid(containerEl, {
    slots = [],
    slotMinutes = 30,
    selectedSlots = new Set(),
    dayIso = null,
    allowBookedWithWarning = false,
    showPrice = false,
    onSlotClick = null,
    onConflictInspect = null
  }) {
    if (!containerEl) return;
    containerEl.replaceChildren();

    if (!slots.length) {
      containerEl.innerHTML = '<div class="col-span-full py-6 text-center text-xs text-slate-500">Không có khung giờ nào trong ngày/khoảng đã chọn.</div>';
      return;
    }

    slots.forEach(item => {
      const slotStart = item.slotStart;
      const slotEnd = item.slotEnd || addMinutes(slotStart, slotMinutes || 30);
      const rawStatus = String(item.status || 'FREE').toUpperCase();
      const expired = dayIso ? !isFutureSlotVn(dayIso, slotStart) : rawStatus === 'PAST';
      const isSelected = selectedSlots.has(slotStart);
      const conflictCount = Number(item.conflictCount || 0);

      let badgeText = '';
      let disabled = false;
      let cls = '';
      let isWarningBooked = false;

      if (expired) {
        disabled = true;
        badgeText = 'Hết hạn';
        cls = 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed';
      } else if (rawStatus === 'MAINTENANCE') {
        disabled = true;
        badgeText = conflictCount > 1 ? `Bảo trì (${conflictCount})` : 'Bảo trì';
        cls = 'border-slate-200 bg-slate-100 text-slate-500 line-through cursor-not-allowed';
      } else if (rawStatus === 'PLAYING') {
        disabled = !allowBookedWithWarning;
        isWarningBooked = allowBookedWithWarning;
        badgeText = allowBookedWithWarning
          ? (isSelected ? 'Đang chơi · Chọn' : 'Đang chơi ⚠')
          : 'Đang chơi';
        cls = isSelected
          ? 'border-amber-600 bg-amber-600 text-white shadow-sm cursor-pointer'
          : (allowBookedWithWarning
            ? 'border-sky-300 bg-sky-50 text-sky-800 hover:border-amber-500 cursor-pointer'
            : 'border-sky-300 bg-sky-100/80 text-sky-800 font-semibold cursor-not-allowed');
      } else if (rawStatus === 'BOOKED') {
        disabled = !allowBookedWithWarning;
        isWarningBooked = allowBookedWithWarning;
        badgeText = allowBookedWithWarning
          ? (isSelected ? 'Có đơn · Chọn' : 'Có đơn ⚠')
          : (conflictCount > 1 ? `Trùng ${conflictCount} đơn` : 'Đã đặt');
        cls = isSelected
          ? 'border-amber-600 bg-amber-600 text-white shadow-sm cursor-pointer'
          : (allowBookedWithWarning
            ? 'border-rose-300 bg-rose-50 text-rose-700 hover:border-amber-500 cursor-pointer'
            : 'border-rose-200 bg-rose-50 text-rose-600 cursor-not-allowed');
      } else if (rawStatus === 'CHILD_BUSY') {
        disabled = true;
        badgeText = 'Trùng sân con';
        cls = 'border-orange-200 bg-orange-50 text-orange-700 cursor-not-allowed';
      } else if (rawStatus === 'HELD') {
        disabled = true;
        badgeText = 'Đang giữ';
        cls = 'border-amber-300 bg-amber-50 text-amber-700 cursor-not-allowed';
      } else if (rawStatus === 'EVENT_LOCKED') {
        disabled = true;
        badgeText = conflictCount > 1 ? `Sự kiện (${conflictCount})` : 'Sự kiện';
        cls = 'border-indigo-200 bg-indigo-50 text-indigo-700 cursor-not-allowed';
      } else if (isSelected) {
        badgeText = showPrice && item.priceVnd
          ? `${Math.round(item.priceVnd / 1000)}k · Đã chọn`
          : 'Đã chọn';
        cls = 'border-emerald-600 bg-emerald-600 text-white shadow-sm cursor-pointer';
      } else {
        badgeText = showPrice && item.priceVnd
          ? `${Math.round(item.priceVnd / 1000)}k`
          : 'Trống';
        cls = 'border-slate-200 bg-white text-slate-700 hover:border-emerald-500 hover:bg-emerald-50/50 cursor-pointer';
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      // Nếu có danh sách conflicts & callback inspect thì cho bấm xem chi tiết dù ô bị khóa
      const canInspectConflict = disabled && conflictCount > 0 && typeof onConflictInspect === 'function';
      btn.disabled = disabled && !canInspectConflict;
      btn.className = `flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center transition ${cls}${canInspectConflict ? ' !cursor-help hover:ring-1 hover:ring-rose-300' : ''}`;
      btn.dataset.slotStart = slotStart;
      btn.dataset.slotStatus = rawStatus;
      if (isWarningBooked) btn.dataset.warnBooked = '1';

      if (Array.isArray(item.conflicts) && item.conflicts.length) {
        btn.title = item.conflicts.map(c => `${c.day} · ${c.courtId}: ${c.reason}`).join('\n');
      }

      btn.innerHTML = `
        <span class="text-xs font-bold tabular-nums leading-tight">${esc(slotStart)}–${esc(slotEnd)}</span>
        <span class="mt-0.5 text-[11px] font-semibold ${isSelected ? 'text-white/90' : 'opacity-85'}">${esc(badgeText)}</span>`;

      if (!disabled && typeof onSlotClick === 'function') {
        btn.addEventListener('click', () => onSlotClick(item));
      } else if (canInspectConflict) {
        btn.addEventListener('click', () => onConflictInspect(item));
      }

      containerEl.appendChild(btn);
    });
  }

  function authHeaders(json = false) {
    const headers = {};
    if (json) headers['Content-Type'] = 'application/json';
    const token = localStorage.getItem('sb_token');
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  async function fetchSingleDaySchedule(courtId, dayIso) {
    const res = await fetch(
      `/api/v1/courts/${encodeURIComponent(courtId)}/schedule?day=${encodeURIComponent(dayIso)}`,
      { headers: authHeaders(false), cache: 'no-store' }
    );
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      throw new Error(body.message || 'Không tải được lịch sân.');
    }
    return body.data;
  }

  async function fetchRangeAvailability({ courtIds, startDate, endDate, weekdays = [] }) {
    const res = await fetch('/api/v1/staff/schedule/availability-range', {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ courtIds, startDate, endDate, weekdays })
    });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) {
      throw new Error(body.message || 'Không kiểm tra được lịch trống của sân.');
    }
    return body.data;
  }

  let catalogCachePromise = null;
  async function loadAllFacilityCourts(force = false) {
    if (!force && catalogCachePromise) return catalogCachePromise;
    catalogCachePromise = (async () => {
      const res = await fetch('/api/v1/facilities', { cache: 'no-store' });
      const body = await res.json();
      const facs = (res.ok && body.success && Array.isArray(body.data)) ? body.data : [];
      const details = await Promise.all(facs.map(async f => {
        try {
          const dr = await fetch(`/api/v1/facilities/${encodeURIComponent(f.id)}`, { cache: 'no-store' });
          const db = await dr.json();
          const courts = (dr.ok && db.success && Array.isArray(db.data?.courts)) ? db.data.courts : [];
          return { facility: f, courts };
        } catch {
          return { facility: f, courts: [] };
        }
      }));
      return details;
    })().catch(err => {
      catalogCachePromise = null;
      throw err;
    });
    return catalogCachePromise;
  }

  global.SBSlotPicker = {
    esc,
    toMinutes,
    fromMinutes,
    addMinutes,
    getTodayIsoVn,
    addIsoDays,
    formatShortViDate,
    isFutureSlotVn,
    formatRangeSummary,
    computeContiguousSelection,
    renderQuickDays,
    renderGrid,
    fetchSingleDaySchedule,
    fetchRangeAvailability,
    loadAllFacilityCourts
  };
})(window);
