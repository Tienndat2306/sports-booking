/**
 * module1-search-admin.js
 * Phụ trách Module 1: Tìm kiếm sân (MongoDB 2dsphere + Redis ZSET Ranking),
 * Quản trị Cơ sở, Sân, Bảng giá, Chính sách ($jsonSchema), Khách hàng và Danh mục.
 */
const facilitiesData = [
  {
    id: 'FAC01',
    name: 'Tổ hợp Thể thao HUIT Cơ sở 1 (Tân Phú)',
    street: '140 Lê Trọng Tấn, Quận Tân Phú, TP.HCM',
    district: 'Tân Phú',
    coords: '[106.6286, 10.8069]',
    dist: '1,2 km',
    priceRange: '80.000đ – 380.000đ/giờ',
    rating: '4,8',
    courtCount: 7,
    sports: [
      { code: 'FOOTBALL5', label: 'Bóng đá 5 người (3 sân)' },
      { code: 'BADMINTON', label: 'Cầu lông (3 sân)' },
      { code: 'VOLLEYBALL', label: 'Bóng chuyền (1 sân)' }
    ]
  },
  {
    id: 'FAC02',
    name: 'Cụm Sân Bóng Đá HUIT Cơ sở 2 (Tân Bình)',
    street: '300 Cộng Hòa, Quận Tân Bình, TP.HCM',
    district: 'Tân Bình',
    coords: '[106.6438, 10.8016]',
    dist: '3,5 km',
    priceRange: '200.000đ – 350.000đ/giờ',
    rating: '4,6',
    courtCount: 3,
    sports: [
      { code: 'FOOTBALL5', label: 'Bóng đá 5 người (3 sân)' }
    ]
  }
];

const allCourts = [
  { id: 'FAC01-FB-01', fac: 'FAC01', sport: 'FOOTBALL5', name: 'Sân bóng đá 1', attr: 'Cỏ nhân tạo 5x5 · Có đèn', off: 220, peak: 350 },
  { id: 'FAC01-FB-02', fac: 'FAC01', sport: 'FOOTBALL5', name: 'Sân bóng đá 2', attr: 'Cỏ nhân tạo 5x5 · Có đèn', off: 220, peak: 350 },
  { id: 'FAC01-FB-03', fac: 'FAC01', sport: 'FOOTBALL5', name: 'Sân bóng đá 3 (Mái che)', attr: 'Cỏ nhân tạo 5x5 · Mái che', off: 220, peak: 350 },
  { id: 'FAC01-BM-01', fac: 'FAC01', sport: 'BADMINTON', name: 'Sân cầu lông 1', attr: 'Trong nhà · Thảm PVC · Điều hòa', off: 80, peak: 120 },
  { id: 'FAC01-BM-02', fac: 'FAC01', sport: 'BADMINTON', name: 'Sân cầu lông 2', attr: 'Trong nhà · Thảm PVC · Điều hòa', off: 80, peak: 120 },
  { id: 'FAC01-BM-03', fac: 'FAC01', sport: 'BADMINTON', name: 'Sân cầu lông 3', attr: 'Trong nhà · Thảm PVC', off: 80, peak: 120 },
  { id: 'FAC01-VB-01', fac: 'FAC01', sport: 'VOLLEYBALL', name: 'Sân bóng chuyền 1', attr: 'Ngoài trời · Sân cát · Có đèn', off: 180, peak: 260 },
  { id: 'FAC02-FB-01', fac: 'FAC02', sport: 'FOOTBALL5', name: 'Sân bóng đá 2A', attr: 'Cỏ nhân tạo 5x5 · Có đèn', off: 200, peak: 320 },
  { id: 'FAC02-FB-02', fac: 'FAC02', sport: 'FOOTBALL5', name: 'Sân bóng đá 2B', attr: 'Cỏ nhân tạo 5x5 · Có đèn', off: 200, peak: 320 },
  { id: 'FAC02-FB-03', fac: 'FAC02', sport: 'FOOTBALL5', name: 'Sân bóng đá 2C (Mái che)', attr: 'Cỏ nhân tạo 5x5 · Mái che', off: 200, peak: 320 }
];

let activeSearchLocation = null;

async function loadTopCourts() {
  const month = new Date().toISOString().slice(0, 7).replace('-', '');
  try {
    const res = await fetch(`/api/v1/rankings/courts?month=${month}`);
    const body = await res.json();
    if (!res.ok || !body.success || !Array.isArray(body.data)) throw new Error(body.message || 'Không tải được xếp hạng');
    if (!body.data.length) { $('#topCourts').innerHTML = '<div class="card text-sm text-slate-500">Chưa có dữ liệu xếp hạng trong tháng này.</div>'; return; }
    const ranks = ['🥇 Top 1', '🥈 Top 2', '🥉 Top 3'];
    const el = $('#topCourts');
    el.innerHTML = body.data.map((id, i) => {
      const c = allCourts.find(x => x.id === id);
      return `<div class="card !p-4"><span class="tag bg-emerald-100 text-emerald-800">${ranks[i]}</span><div class="mt-1.5 font-bold">${c ? c.name : id}</div><div class="text-xs text-slate-500">Mã sân: ${id}</div></div>`;
    }).join('');
  } catch (error) {
    const el = $('#topCourts');
    if (el) el.innerHTML = `<div class="card text-sm text-rose-600">Không tải được xếp hạng: ${error.message}</div>`;
  }
}

async function renderFacilities() {
  const facEl = $('#fac');
  if (!facEl) return;
  facEl.innerHTML = '<div class="card text-sm text-slate-500">Đang tìm sân…</div>';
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
    facEl.innerHTML = list.length ? list.map(f => `
      <div class="card flex flex-col justify-between">
        <div><span class="text-xs font-semibold text-emerald-700">${f.id}</span><h3 class="text-lg font-bold">${f.name}</h3>
          <div class="text-sm text-slate-500">${f.fullAddress || 'Chưa có địa chỉ'}</div>
          <div class="mt-1 text-amber-700">★ ${Number(f.ratingAvg || 0).toFixed(1)} <span class="text-xs text-slate-400">(${f.ratingCount || 0} đánh giá)</span></div>
          <div class="mt-2 flex flex-wrap gap-1.5">${(f.sports || []).map(s => `<span class="tag bg-emerald-50 text-emerald-700">${s}</span>`).join('')}</div>
        </div><div class="mt-4 text-right"><button class="btn !py-2" onclick="selectFacilityForSchedule('${f.id}')">Xem lịch đặt sân</button></div>
      </div>`).join('') : '<div class="card text-sm text-slate-500">Không tìm thấy cơ sở phù hợp với bộ lọc.</div>';
  } catch (error) {
    facEl.innerHTML = `<div class="card text-sm text-rose-600">Không tải được danh sách sân: ${error.message}</div>`;
  }
}

function useMyLocation() {
  if (!navigator.geolocation) return alert('Trình duyệt không hỗ trợ định vị.');
  navigator.geolocation.getCurrentPosition(position => {
    activeSearchLocation = { lat: position.coords.latitude, lng: position.coords.longitude };
    renderFacilities();
  }, error => alert(error.code === 1 ? 'Bạn chưa cho phép truy cập vị trí.' : 'Không lấy được vị trí hiện tại.'), { enableHighAccuracy: true, timeout: 10000 });
}

function switchAdminSubTab(tabId, chipEl) {
  if (chipEl) selectChip(chipEl);
  document.querySelectorAll('.admin-subtab').forEach(el => {
    el.classList.toggle('hidden', el.id !== tabId);
  });
  if (tabId === 'subtab-maintenance' && typeof loadMaintenanceList === 'function') loadMaintenanceList();
}
