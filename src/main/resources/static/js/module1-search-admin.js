/**
 * module1-search-admin.js
 * Phụ trách Module 1: Tìm kiếm sân (MongoDB 2dsphere + Redis ZSET Ranking),
 * Quản trị Cơ sở, Sân, Bảng giá, Chính sách ($jsonSchema), Khách hàng và Danh mục.
 */
const facilitiesData = [
  {
    id: 'FAC01',
    name: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    street: '140 Lê Trọng Tấn, Quận Tân Phú, TP.HCM',
    district: 'Tân Phú',
    coords: '[106.6286, 10.8069]',
    dist: '1,2 km',
    priceRange: '80.000đ – 380.000đ/giờ',
    rating: '4,8',
    courtCount: 7,
    sports: [
      { code: 'FOOTBALL5', label: 'Bóng đá 5 người (3 sân)' },
      { code: 'FOOTBALL7', label: 'Bóng đá 7 người (Ghép 3 sân 5)' },
      { code: 'BADMINTON', label: 'Cầu lông (3 sân)' },
      { code: 'VOLLEYBALL', label: 'Bóng chuyền (1 sân)' }
    ]
  },
  {
    id: 'FAC02',
    name: 'Cụm Sân Bóng Đá PlayCourt Tân Bình',
    street: '300 Cộng Hòa, Quận Tân Bình, TP.HCM',
    district: 'Tân Bình',
    coords: '[106.6438, 10.8016]',
    dist: '3,5 km',
    priceRange: '200.000đ – 350.000đ/giờ',
    rating: '4,6',
    courtCount: 4,
    sports: [
      { code: 'FOOTBALL5', label: 'Bóng đá 5 người (3 sân)' },
      { code: 'FOOTBALL7', label: 'Bóng đá 7 người (Ghép 3 sân 5)' }
    ]
  }
];

const SPORT_LABELS = {
  FOOTBALL5: 'Bóng đá 5 người',
  FOOTBALL7: 'Bóng đá 7 người (Ghép 3 sân 5)',
  BADMINTON: 'Cầu lông',
  VOLLEYBALL: 'Bóng chuyền',
  PICKLEBALL: 'Pickleball',
  TENNIS: 'Quần vợt'
};

const allCourts = [
  { id: 'FAC01-FB-01', fac: 'FAC01', sport: 'FOOTBALL5', name: 'Sân bóng đá 1', maxPlayers: 10, attr: 'Cỏ nhân tạo 5x5 · Có đèn (mở từ 18:00)', off: 220, peak: 350 },
  { id: 'FAC01-FB-02', fac: 'FAC01', sport: 'FOOTBALL5', name: 'Sân bóng đá 2', maxPlayers: 10, attr: 'Cỏ nhân tạo 5x5 · Có đèn (mở từ 18:00)', off: 220, peak: 350 },
  { id: 'FAC01-FB-03', fac: 'FAC01', sport: 'FOOTBALL5', name: 'Sân bóng đá 3', maxPlayers: 10, attr: 'Cỏ nhân tạo 5x5 · Có đèn (mở từ 18:00)', off: 220, peak: 350 },
  { id: 'FAC01-FB7-01', fac: 'FAC01', sport: 'FOOTBALL7', name: 'Sân 7 người Tân Phú (Ghép Sân 1–2–3)', maxPlayers: 14, childCourtIds: ['FAC01-FB-01', 'FAC01-FB-02', 'FAC01-FB-03'], attr: 'Ghép 3 sân 5 · Cỏ nhân tạo 7x7 · Có đèn (mở từ 18:00)', off: 600, peak: 900 },
  { id: 'FAC01-BM-01', fac: 'FAC01', sport: 'BADMINTON', name: 'Sân cầu lông 1', maxPlayers: 4, attr: 'Trong nhà · Thảm PVC · Điều hòa', off: 80, peak: 120 },
  { id: 'FAC01-BM-02', fac: 'FAC01', sport: 'BADMINTON', name: 'Sân cầu lông 2', maxPlayers: 4, attr: 'Trong nhà · Thảm PVC · Điều hòa', off: 80, peak: 120 },
  { id: 'FAC01-BM-03', fac: 'FAC01', sport: 'BADMINTON', name: 'Sân cầu lông 3', maxPlayers: 4, attr: 'Trong nhà · Thảm PVC', off: 80, peak: 120 },
  { id: 'FAC01-VB-01', fac: 'FAC01', sport: 'VOLLEYBALL', name: 'Sân bóng chuyền 1', maxPlayers: 12, attr: 'Ngoài trời · Sân cát · Có đèn (mở từ 18:00)', off: 180, peak: 260 },
  { id: 'FAC02-FB-01', fac: 'FAC02', sport: 'FOOTBALL5', name: 'Sân bóng đá 2A', maxPlayers: 10, attr: 'Cỏ nhân tạo 5x5 · Có đèn (mở từ 18:00)', off: 200, peak: 320 },
  { id: 'FAC02-FB-02', fac: 'FAC02', sport: 'FOOTBALL5', name: 'Sân bóng đá 2B', maxPlayers: 10, attr: 'Cỏ nhân tạo 5x5 · Có đèn (mở từ 18:00)', off: 200, peak: 320 },
  { id: 'FAC02-FB-03', fac: 'FAC02', sport: 'FOOTBALL5', name: 'Sân bóng đá 2C', maxPlayers: 10, attr: 'Cỏ nhân tạo 5x5 · Có đèn (mở từ 18:00)', off: 200, peak: 320 },
  { id: 'FAC02-FB7-01', fac: 'FAC02', sport: 'FOOTBALL7', name: 'Sân 7 người Tân Bình (Ghép 2A–2B–2C)', maxPlayers: 14, childCourtIds: ['FAC02-FB-01', 'FAC02-FB-02', 'FAC02-FB-03'], attr: 'Ghép 3 sân 5 · Cỏ nhân tạo 7x7 · Có đèn (mở từ 18:00)', off: 560, peak: 840 }
];

let activeSearchLocation = null;

function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

async function loadTopCourts() {
  const month = new Date().toISOString().slice(0, 7).replace('-', '');
  const el = $('#topCourts');
  if (!el) return;
  try {
    const res = await fetch(`/api/v1/rankings/courts?month=${month}`);
    const body = await res.json();
    if (!res.ok || !body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được xếp hạng');
    if (!body.data.length) {
      el.innerHTML = '<div class="card text-sm text-slate-500 sm:col-span-3">Chưa có dữ liệu xếp hạng trong tháng này.</div>';
      return;
    }
    const rankStyles = [
      { label: 'Hạng 1', badge: 'bg-amber-100 text-amber-800 border border-amber-200', icon: 'award' },
      { label: 'Hạng 2', badge: 'bg-slate-100 text-slate-700 border border-slate-200', icon: 'medal' },
      { label: 'Hạng 3', badge: 'bg-orange-100 text-orange-800 border border-orange-200', icon: 'medal' }
    ];
    el.innerHTML = body.data.map((id, i) => {
      const c = allCourts.find(x => x.id === id);
      const rk = rankStyles[i] || { label: `Hạng ${i + 1}`, badge: 'bg-emerald-50 text-emerald-700', icon: 'award' };
      const facId = c ? c.fac : (id.split('-')[0] || 'FAC01');
      const sportText = c ? (SPORT_LABELS[c.sport] || c.sport) : 'Sân thể thao';
      return `
        <div class="card card-interactive !p-4 flex flex-col justify-between gap-3">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="tag ${rk.badge}">
                <i data-lucide="${rk.icon}" class="h-3 w-3"></i>
                <span>${rk.label}</span>
              </span>
              <span class="text-[11px] font-semibold text-slate-400">${escHtml(id)}</span>
            </div>
            <div>
              <div class="font-bold text-slate-900">${escHtml(c ? c.name : id)}</div>
              <div class="text-xs text-slate-500 mt-0.5">${escHtml(c ? c.attr : sportText)}</div>
            </div>
          </div>
          <div class="flex items-center justify-between pt-2 border-t border-slate-100">
            <span class="text-xs font-semibold text-emerald-700">${escHtml(sportText)}</span>
            <button type="button" onclick="selectFacilityForSchedule('${escHtml(facId)}')"
                    class="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer">
              <span>Đặt sân</span>
              <i data-lucide="arrow-right" class="h-3.5 w-3.5"></i>
            </button>
          </div>
        </div>`;
    }).join('');
    if (window.lucide) lucide.createIcons();
  } catch (error) {
    el.innerHTML = `<div class="card text-sm text-rose-600 sm:col-span-3">Không tải được xếp hạng: ${escHtml(error.message)}</div>`;
  }
}

async function renderFacilities() {
  const facEl = $('#fac');
  if (!facEl) return;
  facEl.innerHTML = '<div class="card text-sm text-slate-500 md:col-span-2">Đang tìm sân…</div>';
  const sp = $('#filterSport') ? $('#filterSport').value : 'ALL';
  const dist = $('#filterDistrict') ? $('#filterDistrict').value : 'ALL';
  const params = new URLSearchParams();
  if (sp !== 'ALL') params.set('sport', sp);
  if (dist !== 'ALL') params.set('district', dist);
  if (activeSearchLocation) {
    params.set('lat', activeSearchLocation.lat);
    params.set('lng', activeSearchLocation.lng);
    params.set('radius', $('#filterRadius')?.value || '5');
  }
  const maxPrice = Number($('#filterMaxPrice')?.value || 0);
  if (maxPrice > 0) params.set('maxPrice', String(maxPrice));
  try {
    const res = await fetch(`/api/v1/facilities?${params}`);
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error(body.message || `HTTP ${res.status}`);
    const list = body.data || [];
    facEl.innerHTML = list.length ? list.map(f => {
      const rating = Number(f.ratingAvg || 0);
      const ratingCount = Number(f.ratingCount || 0);
      const sportTags = (f.sports || []).map(s =>
        `<span class="tag bg-emerald-50 border border-emerald-200/70 text-emerald-700">${escHtml(SPORT_LABELS[s] || s)}</span>`
      ).join('');
      const openHours = f.openHours || ((f.openTime && f.closeTime) ? `${f.openTime} – ${f.closeTime}` : '06:00 – 22:00');
      return `
      <article class="card card-interactive !p-4 flex flex-col justify-between gap-4">
        <div class="space-y-3.5">
          <div class="pc-fac-cover">
            <img src="/images/san_bong_da_mini.jpg" alt="${escHtml(f.name)}">
            <div class="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-slate-950/15 to-transparent"></div>
            <div class="absolute top-3 left-3 flex items-center gap-1.5">
              <span class="rounded-lg bg-white/95 backdrop-blur px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800 shadow-sm">${escHtml(f.id)}</span>
            </div>
            <div class="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-slate-900/75 backdrop-blur px-2.5 py-0.5 text-xs font-bold text-amber-300">
              <i data-lucide="star" class="h-3.5 w-3.5 fill-amber-400 text-amber-400"></i>
              <span>${rating.toFixed(1)}</span>
              <span class="text-[11px] font-medium text-slate-200">(${ratingCount})</span>
            </div>
            <div class="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs text-white/95">
              <span class="inline-flex items-center gap-1 font-semibold">
                <i data-lucide="clock" class="h-3.5 w-3.5 text-emerald-300"></i>
                <span>${escHtml(openHours)}</span>
              </span>
              <span class="rounded-full bg-emerald-500/90 px-2.5 py-0.5 text-[11px] font-bold text-white">Đang mở cửa</span>
            </div>
          </div>

          <div class="space-y-2 px-0.5">
            <h3 class="text-lg font-extrabold text-slate-900 leading-snug">${escHtml(f.name)}</h3>
            <div class="flex items-start gap-1.5 text-xs sm:text-sm text-slate-500">
              <i data-lucide="map-pin" class="h-4 w-4 shrink-0 text-emerald-600 mt-0.5"></i>
              <span>${escHtml(f.fullAddress || 'Chưa có địa chỉ')}</span>
            </div>
            <div class="pt-1 flex flex-wrap gap-1.5">${sportTags}</div>
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <span class="text-xs font-medium text-slate-500">Cọc 30% giữ sân · Thanh toán sau khi chơi</span>
          <button type="button" class="btn !py-2 !px-4 text-xs sm:text-sm" onclick="selectFacilityForSchedule('${escHtml(f.id)}')">
            <span>Xem lịch đặt sân</span>
            <i data-lucide="arrow-right" class="h-4 w-4"></i>
          </button>
        </div>
      </article>`;
    }).join('') : '<div class="card text-sm text-slate-500 md:col-span-2">Không tìm thấy cơ sở phù hợp với bộ lọc.</div>';
    if (window.lucide) lucide.createIcons();
  } catch (error) {
    facEl.innerHTML = `<div class="card text-sm text-rose-600 md:col-span-2">Không tải được danh sách sân: ${escHtml(error.message)}</div>`;
  }
}

function useMyLocation() {
  if (!navigator.geolocation) {
    sbToast('Trình duyệt hiện tại không hỗ trợ định vị vị trí.', { type: 'warning' });
    return;
  }
  navigator.geolocation.getCurrentPosition(position => {
    activeSearchLocation = { lat: position.coords.latitude, lng: position.coords.longitude };
    sbToast('Đã cập nhật vị trí để tìm sân gần bạn nhất.', { type: 'success' });
    renderFacilities();
  }, error => {
    sbToast(error.code === 1 ? 'Bạn chưa cho phép trình duyệt truy cập vị trí.' : 'Không lấy được vị trí hiện tại. Vui lòng thử lại.', { type: 'warning' });
  }, { enableHighAccuracy: true, timeout: 10000 });
}

function formatCourtAttrSummary(court) {
  const attrs = court?.attributes || {};
  const sport = String(court?.sportCode || court?.sport || '').toUpperCase();
  const isFootball = sport === 'FOOTBALL5' || sport === 'FOOTBALL7' || sport === 'FOOTBALL';
  const parts = [];
  const surfaceMap = { CO_NHAN_TAO: 'Cỏ nhân tạo', THAM_PVC: 'Thảm PVC', CAT: 'Sân cát' };
  if (attrs.surface) parts.push(surfaceMap[attrs.surface] || attrs.surface);
  if (attrs.size) parts.push(attrs.size);
  if (attrs.indoor) parts.push('Trong nhà');
  if (isFootball || attrs.lighting) parts.push('Có đèn (mở từ 18:00)');
  if (!isFootball && attrs.covered) parts.push('Mái che');
  if (attrs.ac || attrs.airConditioned) parts.push('Điều hòa');
  return parts.length ? parts.join(' · ') : (SPORT_LABELS[court?.sportCode] || 'Sân thể thao');
}

function syncFacilitySelectOptions(facilities) {
  if (!Array.isArray(facilities) || !facilities.length) return;
  const sync = (selId, includeAll = false, fmt = f => `${f.id} – ${f.name}`) => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const prev = sel.value;
    const opts = [];
    if (includeAll) opts.push(`<option value="ALL">Tất cả cơ sở (${facilities.map(f => f.id).join(' & ')})</option>`);
    facilities.forEach(f => opts.push(`<option value="${escHtml(f.id)}">${escHtml(fmt(f))}</option>`));
    sel.innerHTML = opts.join('');
    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  };
  sync('schedFacSelect', false, f => `${f.id} – ${f.name}`);
  sync('sidebarFacSelect', false, f => f.name);
  sync('statsFacility', true, f => `${f.id} – ${f.name}`);
}

async function loadActiveFacilitiesFromApi() {
  try {
    const res = await fetch('/api/v1/facilities', { cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success || !Array.isArray(body.data) || !body.data.length) return facilitiesData;
    facilitiesData.length = 0;
    body.data.forEach(f => {
      facilitiesData.push({
        id: f.id,
        name: f.name,
        street: f.fullAddress || '',
        district: f.district || '',
        openHours: f.openHours || '06:00 – 22:00',
        rating: Number(f.ratingAvg || 0).toFixed(1),
        sports: (f.sports || []).map(code => ({ code, label: SPORT_LABELS[code] || code }))
      });
    });
    syncFacilitySelectOptions(facilitiesData);
    return facilitiesData;
  } catch (err) {
    console.warn('Không tải được danh sách cơ sở động:', err.message);
    return facilitiesData;
  }
}

async function loadFacilityCourtsFromApi(facilityId) {
  if (!facilityId) return allCourts;
  try {
    const res = await fetch(`/api/v1/facilities/${encodeURIComponent(facilityId)}`, { cache: 'no-store' });
    const body = await res.json();
    if (!res.ok || !body.success || !body.data) return allCourts.filter(c => c.fac === facilityId);

    const fac = body.data.facility;
    const apiCourts = Array.isArray(body.data.courts) ? body.data.courts : [];
    if (fac) {
      const existingIdx = facilitiesData.findIndex(x => x.id === fac.id);
      const updatedFac = {
        id: fac.id,
        name: fac.name,
        street: fac.fullAddress || '',
        district: fac.district || '',
        openHours: fac.openHours || '06:00 – 22:00',
        rating: Number(fac.ratingAvg || 0).toFixed(1),
        courtCount: apiCourts.length,
        sports: (fac.sports || []).map(code => ({ code, label: SPORT_LABELS[code] || code }))
      };
      if (existingIdx >= 0) facilitiesData[existingIdx] = updatedFac;
      else facilitiesData.push(updatedFac);
    }

    // Thay danh sách sân của cơ sở này bằng dữ liệu mới nhất từ MongoDB
    const mapped = apiCourts.map(c => {
      const prev = allCourts.find(x => x.id === c.id);
      const defaultRates = c.sportCode === 'BADMINTON' ? [90, 120]
        : c.sportCode === 'VOLLEYBALL' ? [190, 260]
        : c.sportCode === 'FOOTBALL7' ? [600, 900] : [240, 350];
      const defaultMax = c.sportCode === 'BADMINTON' ? 4
        : c.sportCode === 'VOLLEYBALL' ? 12
        : c.sportCode === 'FOOTBALL7' ? 14 : 10;
      const children = Array.isArray(c.childCourtIds) ? c.childCourtIds : (prev?.childCourtIds || []);
      return {
        id: c.id,
        fac: c.facilityId || facilityId,
        sport: c.sportCode || 'FOOTBALL5',
        name: c.name || c.id,
        maxPlayers: Number(c.maxPlayers) > 0 ? Number(c.maxPlayers) : (prev?.maxPlayers || defaultMax),
        childCourtIds: children,
        attr: (children.length ? `Ghép ${children.length} sân con · ` : '') + formatCourtAttrSummary(c),
        off: prev ? prev.off : defaultRates[0],
        peak: prev ? prev.peak : defaultRates[1]
      };
    });

    for (let i = allCourts.length - 1; i >= 0; i--) {
      if (allCourts[i].fac === facilityId) allCourts.splice(i, 1);
    }
    allCourts.push(...mapped);
    syncSidebarFacilityOptions();
    return mapped;
  } catch (err) {
    console.warn(`Không tải được danh sách sân của ${facilityId}:`, err.message);
    return allCourts.filter(c => c.fac === facilityId);
  }
}

function syncSidebarFacilityOptions() {
  const select = document.getElementById('sidebarFacSelect');
  if (!select || !Array.isArray(facilitiesData) || !facilitiesData.length) return;
  const current = select.value;
  select.innerHTML = facilitiesData.map(f => {
    const count = allCourts.filter(c => c.fac === f.id).length || f.courtCount || 0;
    const shortName = (f.name || f.id).replace(/^Tổ hợp Thể thao\s+/i, '').replace(/^Cụm Sân Bóng Đá\s+/i, '');
    return `<option value="${escHtml(f.id)}">${escHtml(shortName)} (${count} sân)</option>`;
  }).join('');
  if (current && facilitiesData.some(f => f.id === current)) {
    select.value = current;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  syncSidebarFacilityOptions();
  loadActiveFacilitiesFromApi().then(() => syncSidebarFacilityOptions());
});

function switchAdminSubTab(tabId, chipEl) {
  if (chipEl) selectChip(chipEl);
  document.querySelectorAll('.admin-subtab').forEach(el => {
    el.classList.toggle('hidden', el.id !== tabId);
  });
  if (tabId === 'subtab-maintenance' && typeof loadMaintenanceList === 'function') loadMaintenanceList();
}
