/* Tổng quan công khai từ sân, đánh giá và kèo hiện có. Không dùng số mẫu. */
let publicOverviewRequest = 0;
async function loadPublicOverview() {
  if (!document.getElementById('overviewCourts')) return;
  const request = ++publicOverviewRequest;
  const text = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  const current = () => request === publicOverviewRequest;
  const get = async path => {
    const response = await fetch('/api/v1' + path, { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok || !body.success) throw new Error('Không tải được dữ liệu');
    return body.data;
  };
  const list = value => { if (!Array.isArray(value)) throw new Error('Dữ liệu không hợp lệ'); return value; };
  ['overviewCourts', 'overviewRating', 'overviewMatches', 'overviewHours'].forEach(id => text(id, '—'));
  text('overviewFacilities', 'Đang tải sân…'); text('overviewReviews', 'Đang tải đánh giá…');
  text('overviewMatchStatus', 'Đang tải kèo…'); text('overviewHoursStatus', 'Đang tải giờ mở cửa…');

  const matches = async () => {
    try {
      const rows = list(await get('/matches'));
      if (!current()) return;
      const count = rows.filter(m => m.status === 'OPEN' && new Date(m.startAt).getTime() > Date.now()).length;
      text('overviewMatches', `${count} kèo`);
      text('overviewMatchStatus', count ? 'Đang tìm thêm bạn chơi cùng' : 'Chưa có kèo đang tuyển người');
    } catch (error) { if (current()) text('overviewMatchStatus', 'Không tải được số kèo'); }
  };
  const facilities = async () => {
    try {
      const rows = list(await get('/facilities')).filter(f => f.status === 'ACTIVE');
      if (!current()) return;
      const hours = [...new Set(rows.map(f => f.openHours).filter(Boolean))];
      text('overviewHours', hours.length === 1 ? hours[0] : hours.length > 1 ? 'Theo cơ sở' : '—');
      text('overviewHoursStatus', hours.length > 1 ? 'Mỗi cơ sở có giờ hoạt động riêng' : rows.length ? 'Theo thông tin cơ sở' : 'Chưa có cơ sở đang hoạt động');
      const details = await Promise.all(rows.map(f => get('/facilities/' + encodeURIComponent(f.id))));
      const courts = [...new Map(details.flatMap(detail => list(detail.courts)).filter(c => c.status === 'ACTIVE').map(c => [c.id, c])).values()];
      if (!current()) return;
      text('overviewCourts', `${courts.length} sân`);
      text('overviewFacilities', `Tại ${rows.length} cơ sở đang hoạt động`);
      try {
        const reviews = (await Promise.all(courts.map(c => get('/courts/' + encodeURIComponent(c.id) + '/reviews')))).flatMap(list);
        if (!current()) return;
        if (reviews.some(r => !Number.isFinite(r.rating) || r.rating < 1 || r.rating > 5)) throw new Error('Đánh giá không hợp lệ');
        text('overviewRating', reviews.length ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
        text('overviewReviews', reviews.length ? `Từ ${reviews.length} đánh giá` : 'Chưa có đánh giá');
      } catch (error) { if (current()) text('overviewReviews', 'Không tải đủ dữ liệu đánh giá'); }
    } catch (error) {
      if (!current()) return;
      text('overviewFacilities', 'Không tải đủ dữ liệu sân');
      text('overviewReviews', 'Không tải được dữ liệu đánh giá');
      text('overviewHoursStatus', 'Không tải đủ dữ liệu cơ sở');
    }
  };
  await Promise.all([matches(), facilities()]);
}
window.addEventListener('DOMContentLoaded', loadPublicOverview);
