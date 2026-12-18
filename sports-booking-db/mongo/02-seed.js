// Nạp dữ liệu mẫu chuẩn cho MongoDB theo Chương 3 (mục 3.1.1 & 3.4.3).
// Dùng upsert; riêng policies chỉ khởi tạo khi cơ sở chưa có lịch sử chính sách.
const sb = db.getSiblingDB('sports_booking');

function upsertMany(collName, docs) {
  const coll = sb.getCollection(collName);
  docs.forEach(doc => {
    // Policy versions are application history. Never reactivate or replace v1 on a seeded database.
    if (collName === 'policies') {
      if (!coll.findOne({ facilityId: doc.facilityId })) {
        coll.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
      }
      return;
    }
    coll.replaceOne({ _id: doc._id }, doc, { upsert: true });
  });
  const action = collName === 'policies' ? 'đã kiểm tra dữ liệu mẫu, giữ lịch sử' : 'đã nạp';
  print(`[SEED] ${collName.padEnd(14)}: ${action} ${docs.length} bản ghi (tổng hiện có: ${coll.countDocuments()})`);
}

// 1. Danh mục (categories) - 3 môn thể thao, mặt sân, tiện ích, khung giờ chuẩn
upsertMany('categories', [
  { _id: 'SPORT:FOOTBALL5', type: 'SPORT', code: 'FOOTBALL5', name: 'Bóng đá 5 người', active: true, meta: { defaultMaxPlayers: 10 } },
  { _id: 'SPORT:FOOTBALL7', type: 'SPORT', code: 'FOOTBALL7', name: 'Bóng đá 7 người (Ghép 3 sân 5)', active: true, meta: { defaultMaxPlayers: 14, compositeOf: 'FOOTBALL5', childCount: 3 } },
  { _id: 'SPORT:BADMINTON', type: 'SPORT', code: 'BADMINTON', name: 'Cầu lông', active: true, meta: { defaultMaxPlayers: 4 } },
  { _id: 'SPORT:VOLLEYBALL', type: 'SPORT', code: 'VOLLEYBALL', name: 'Bóng chuyền', active: true, meta: { defaultMaxPlayers: 12 } },
  { _id: 'SURFACE:CO_NHAN_TAO', type: 'SURFACE', code: 'CO_NHAN_TAO', name: 'Cỏ nhân tạo', active: true, meta: {} },
  { _id: 'SURFACE:THAM_PVC', type: 'SURFACE', code: 'THAM_PVC', name: 'Thảm PVC', active: true, meta: {} },
  { _id: 'SURFACE:CAT', type: 'SURFACE', code: 'CAT', name: 'Sân cát / xi măng ngoài trời', active: true, meta: {} },
  { _id: 'AMENITY:WC', type: 'AMENITY', code: 'WC', name: 'Nhà vệ sinh & phòng thay đồ', active: true, meta: { note: 'Sạch sẽ, phân khu nam/nữ riêng' } },
  { _id: 'AMENITY:PARKING', type: 'AMENITY', code: 'PARKING', name: 'Bãi giữ xe', active: true, meta: { note: 'Giữ xe máy và ô tô có mái che' } },
  { _id: 'AMENITY:RACKET_RENTAL', type: 'AMENITY', code: 'RACKET_RENTAL', name: 'Cho thuê vợt / bóng', active: true, meta: { note: 'Vợt cầu lông, cầu, bóng đá, bóng chuyền' } },
  { _id: 'AMENITY:LIGHTING_NIGHT', type: 'AMENITY', code: 'LIGHTING_NIGHT', name: 'Đèn chiếu sáng buổi tối (mở từ 18:00)', active: true, meta: { openFrom: '18:00', note: 'Bật đèn LED sân từ 18:00 – 22:00' } },
  { _id: 'AMENITY:VENDING_MACHINE', type: 'AMENITY', code: 'VENDING_MACHINE', name: 'Máy bán nước tự động', active: true, meta: { note: 'Nước suối, điện giải, nước tăng lực 24/7' } },
  { _id: 'AMENITY:FREE_ICED_TEA', type: 'AMENITY', code: 'FREE_ICED_TEA', name: 'Nước trà đá (miễn phí)', active: true, meta: { free: true, note: 'Phục vụ trà đá miễn phí tại khu nghỉ' } },
  { _id: 'AMENITY:WIFI_FREE', type: 'AMENITY', code: 'WIFI_FREE', name: 'Wi-Fi tốc độ cao (miễn phí)', active: true, meta: { free: true, note: 'Phủ sóng toàn bộ khu vực sân và căn tin' } },
  { _id: 'AMENITY:SHOWER_LOCKER', type: 'AMENITY', code: 'SHOWER_LOCKER', name: 'Phòng tắm nóng lạnh & tủ gửi đồ', active: true, meta: { note: 'Tủ khóa cá nhân và phòng tắm riêng' } },
  { _id: 'AMENITY:CANTEEN', type: 'AMENITY', code: 'CANTEEN', name: 'Căn tin & đồ ăn nhẹ', active: true, meta: { note: 'Đồ ăn nhẹ, cà phê và nước giải khát' } },
  { _id: 'AMENITY:WAITING_AREA', type: 'AMENITY', code: 'WAITING_AREA', name: 'Khu ghế ngồi nghỉ & mái che', active: true, meta: { free: true, note: 'Ghế chờ có mái che và quạt mát' } },
  { _id: 'AMENITY:BIB_SHOE_RENTAL', type: 'AMENITY', code: 'BIB_SHOE_RENTAL', name: 'Cho thuê áo tập & giày thể thao', active: true, meta: { note: 'Áo bib phân đội và giày sân cỏ đủ size' } },
  { _id: 'AMENITY:FIRST_AID', type: 'AMENITY', code: 'FIRST_AID', name: 'Tủ sơ cứu y tế & chườm đá', active: true, meta: { free: true, note: 'Hỗ trợ băng gạc, xịt lạnh, đá chườm miễn phí' } },
  { _id: 'SLOT_TEMPLATE:DEFAULT_30M', type: 'SLOT_TEMPLATE', code: 'DEFAULT_30M', name: 'Khung 30 phút (06:00 - 22:00, đặt 60/90/120p)', active: true,
    meta: { open: '06:00', close: '22:00', slotMinutes: 30 } },
  { _id: 'SLOT_TEMPLATE:DEFAULT_60M', type: 'SLOT_TEMPLATE', code: 'DEFAULT_60M', name: 'Khung 60 phút (06:00 - 22:00)', active: true,
    meta: { open: '06:00', close: '22:00', slotMinutes: 60 } }
]);

// 2. Người dùng mẫu (users) - mật khẩu mẫu: "123456" (BCrypt hash)
const DEFAULT_HASH = '$2a$10$xWfH0kQXKI1ooXl9tk2heOqT6vA.NA93JwsowuWKbxJ1fKtHj4S4.';
upsertMany('users', [
  {
    _id: '01JU0001', role: 'CUSTOMER', fullName: 'Nguyễn Văn An', phone: '0901000001', email: 'an@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['FOOTBALL5', 'BADMINTON'], skillLevels: { FOOTBALL5: 3, BADMINTON: 2 } },
    noShowCount: 1, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [{ at: ISODate('2026-11-02T10:00:00Z'), by: '01JU0010', text: 'Khách quen, hay đặt tối thứ sáu' }],
    facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-01T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0002', role: 'CUSTOMER', fullName: 'Trần Thị Bình', phone: '0901000002', email: 'binh@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['FOOTBALL5'], skillLevels: { FOOTBALL5: 3 } },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-02T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0003', role: 'CUSTOMER', fullName: 'Lê Hoàng Cường', phone: '0901000003', email: 'cuong@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['FOOTBALL5', 'VOLLEYBALL'], skillLevels: { FOOTBALL5: 3, VOLLEYBALL: 4 } },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-03T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0004', role: 'CUSTOMER', fullName: 'Phạm Minh Dũng', phone: '0901000004', email: 'dung@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['FOOTBALL5', 'BADMINTON'], skillLevels: { FOOTBALL5: 2, BADMINTON: 3 } },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-04T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0005', role: 'CUSTOMER', fullName: 'Hoàng Thảo Em', phone: '0901000005', email: 'em@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['BADMINTON'], skillLevels: { BADMINTON: 4 } },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-05T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0006', role: 'CUSTOMER', fullName: 'Nguyễn Thanh Trả Trước (Bắt buộc cọc 100%)', phone: '0901000006', email: 'prepay@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['FOOTBALL5'], skillLevels: { FOOTBALL5: 3 } },
    noShowCount: 3, bookingRestriction: { active: true, requirePrepay: true, since: ISODate('2026-12-10T12:00:00Z') },
    restrictionVersion: NumberLong(1),
    notes: [{ at: ISODate('2026-12-10T12:00:00Z'), by: '01JU0010', facilityId: 'FAC01', text: 'Vắng mặt đủ 3 lần, bật yêu cầu thanh toán trước 100% khi đặt online.' }],
    facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-10T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0007', role: 'CUSTOMER', fullName: 'Trần Minh Chặn Online (Cấm đặt trực tuyến)', phone: '0901000007', email: 'blocked@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: ['FOOTBALL5', 'BADMINTON'], skillLevels: { FOOTBALL5: 2, BADMINTON: 3 } },
    noShowCount: 4, bookingRestriction: { active: true, requirePrepay: false, since: ISODate('2026-12-11T12:00:00Z') },
    restrictionVersion: NumberLong(1),
    notes: [{ at: ISODate('2026-12-11T12:00:00Z'), by: '01JU0020', facilityId: 'FAC01', text: 'Bỏ sân 4 lần, chủ sân chặn đặt online (chỉ nhận đặt trực tiếp tại quầy).' }],
    facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-11T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0008', role: 'CUSTOMER', fullName: 'Lê Quốc Khóa Tài Khoản (Bị khóa LOCKED)', phone: '0901000008', email: 'locked@example.com',
    passwordHash: DEFAULT_HASH, status: 'LOCKED',
    profile: { favoriteSports: ['VOLLEYBALL'], skillLevels: { VOLLEYBALL: 3 } },
    noShowCount: 5, bookingRestriction: { active: true, requirePrepay: false, since: ISODate('2026-12-12T12:00:00Z') },
    restrictionVersion: NumberLong(1),
    notes: [{ at: ISODate('2026-12-12T12:00:00Z'), by: '01JU0099', facilityId: 'FAC01', text: 'Quản trị viên khóa tài khoản do vi phạm nhiều lần.' }],
    facilityIds: [], isWalkIn: false, createdAt: ISODate('2026-10-12T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0010', role: 'STAFF', fullName: 'Võ Thanh Nhân (Nhân viên trực sân)', phone: '0901000010', email: 'staff@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: [], skillLevels: {} },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: ['FAC01', 'FAC02'], isWalkIn: false, createdAt: ISODate('2026-09-15T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0020', role: 'OWNER', fullName: 'Đặng Quốc Chủ (Chủ cụm sân)', phone: '0901000020', email: 'owner@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: [], skillLevels: {} },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: ['FAC01', 'FAC02'], isWalkIn: false, createdAt: ISODate('2026-09-01T03:00:00Z'), deletedAt: null
  },
  {
    _id: '01JU0099', role: 'ADMIN', fullName: 'Quản Trị Hệ Thống', phone: '0901000099', email: 'admin@example.com',
    passwordHash: DEFAULT_HASH, status: 'ACTIVE',
    profile: { favoriteSports: [], skillLevels: {} },
    noShowCount: 0, bookingRestriction: { active: false, requirePrepay: false, since: null },
    notes: [], facilityIds: ['FAC01', 'FAC02'], isWalkIn: false, createdAt: ISODate('2026-09-01T00:00:00Z'), deletedAt: null
  }
]);

// 3. Cơ sở thể thao (facilities) - 2 cơ sở tại TP.HCM (mục 3.1.1)
upsertMany('facilities', [
  {
    _id: 'FAC01',
    name: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    address: { street: '140 Lê Trọng Tấn', district: 'Tân Phú', city: 'TP.HCM' },
    location: { type: 'Point', coordinates: [106.6286, 10.8069] },
    hours: { open: '06:00', close: '22:00', slotMinutes: 30 },
    sports: ['FOOTBALL5', 'FOOTBALL7', 'BADMINTON', 'VOLLEYBALL'],
    ownerId: '01JU0020',
    status: 'ACTIVE'
  },
  {
    _id: 'FAC02',
    name: 'Cụm Sân Bóng Đá PlayCourt Tân Bình',
    address: { street: '300 Cộng Hòa', district: 'Tân Bình', city: 'TP.HCM' },
    location: { type: 'Point', coordinates: [106.6438, 10.8016] },
    hours: { open: '06:00', close: '22:00', slotMinutes: 30 },
    sports: ['FOOTBALL5', 'FOOTBALL7'],
    ownerId: '01JU0020',
    status: 'ACTIVE'
  }
]);

// 4. Danh sách 10 sân (courts) - 7 sân ở FAC01, 3 sân ở FAC02 (mục 3.1.1)
upsertMany('courts', [
  { _id: 'FAC01-FB-01', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân bóng đá 1', status: 'ACTIVE', maxPlayers: 10,
    attributes: { surface: 'CO_NHAN_TAO', size: '5x5', lighting: true, covered: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'BIB_SHOE_RENTAL', 'FIRST_AID'] },
  { _id: 'FAC01-FB-02', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân bóng đá 2', status: 'ACTIVE', maxPlayers: 10,
    attributes: { surface: 'CO_NHAN_TAO', size: '5x5', lighting: true, covered: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'WAITING_AREA'] },
  { _id: 'FAC01-FB-03', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân bóng đá 3', status: 'ACTIVE', maxPlayers: 10,
    attributes: { surface: 'CO_NHAN_TAO', size: '5x5', lighting: true, covered: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'SHOWER_LOCKER', 'WIFI_FREE', 'CANTEEN'] },
  { _id: 'FAC01-BM-01', facilityId: 'FAC01', sportCode: 'BADMINTON', name: 'Sân cầu lông 1', status: 'ACTIVE', maxPlayers: 4,
    attributes: { indoor: true, floor: 'THAM_PVC', lighting: true, airConditioned: true }, amenities: ['WC', 'RACKET_RENTAL', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'WIFI_FREE', 'SHOWER_LOCKER'] },
  { _id: 'FAC01-BM-02', facilityId: 'FAC01', sportCode: 'BADMINTON', name: 'Sân cầu lông 2', status: 'ACTIVE', maxPlayers: 4,
    attributes: { indoor: true, floor: 'THAM_PVC', lighting: true, airConditioned: true }, amenities: ['WC', 'RACKET_RENTAL', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'WIFI_FREE'] },
  { _id: 'FAC01-BM-03', facilityId: 'FAC01', sportCode: 'BADMINTON', name: 'Sân cầu lông 3', status: 'ACTIVE', maxPlayers: 4,
    attributes: { indoor: true, floor: 'THAM_PVC', lighting: true, airConditioned: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'WAITING_AREA'] },
  { _id: 'FAC01-VB-01', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', name: 'Sân bóng chuyền 1', status: 'ACTIVE', maxPlayers: 12,
    attributes: { indoor: false, surface: 'CAT', lighting: true }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'FIRST_AID'] },
  { _id: 'FAC02-FB-01', facilityId: 'FAC02', sportCode: 'FOOTBALL5', name: 'Sân bóng đá 2A', status: 'ACTIVE', maxPlayers: 10,
    attributes: { surface: 'CO_NHAN_TAO', size: '5x5', lighting: true, covered: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'CANTEEN', 'BIB_SHOE_RENTAL'] },
  { _id: 'FAC02-FB-02', facilityId: 'FAC02', sportCode: 'FOOTBALL5', name: 'Sân bóng đá 2B', status: 'ACTIVE', maxPlayers: 10,
    attributes: { surface: 'CO_NHAN_TAO', size: '5x5', lighting: true, covered: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'WAITING_AREA'] },
  { _id: 'FAC02-FB-03', facilityId: 'FAC02', sportCode: 'FOOTBALL5', name: 'Sân bóng đá 2C', status: 'ACTIVE', maxPlayers: 10,
    attributes: { surface: 'CO_NHAN_TAO', size: '5x5', lighting: true, covered: false }, amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'SHOWER_LOCKER', 'WIFI_FREE', 'FIRST_AID'] },
  // 2 sân ghép 7 người (mỗi sân ghép đồng thời 3 sân 5 con)
  { _id: 'FAC01-FB7-01', facilityId: 'FAC01', sportCode: 'FOOTBALL7', name: 'Sân 7 người Tân Phú (Ghép Sân 1–2–3)', status: 'ACTIVE', maxPlayers: 14,
    childCourtIds: ['FAC01-FB-01', 'FAC01-FB-02', 'FAC01-FB-03'],
    attributes: { surface: 'CO_NHAN_TAO', size: '7x7', composite: true, lighting: true, covered: false },
    amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'BIB_SHOE_RENTAL', 'SHOWER_LOCKER', 'FIRST_AID'] },
  { _id: 'FAC02-FB7-01', facilityId: 'FAC02', sportCode: 'FOOTBALL7', name: 'Sân 7 người Tân Bình (Ghép 2A–2B–2C)', status: 'ACTIVE', maxPlayers: 14,
    childCourtIds: ['FAC02-FB-01', 'FAC02-FB-02', 'FAC02-FB-03'],
    attributes: { surface: 'CO_NHAN_TAO', size: '7x7', composite: true, lighting: true, covered: false },
    amenities: ['WC', 'PARKING', 'LIGHTING_NIGHT', 'FREE_ICED_TEA', 'VENDING_MACHINE', 'CANTEEN', 'SHOWER_LOCKER', 'FIRST_AID'] }
]);

// 5. Bảng giá (price_rules): Sáng 06-11h (gốc), Trưa 11-16h (giảm), Chiều 16-18h (gốc), Tối 18-22h (tăng mở đèn); Chủ nhật (SUNDAY) cao hơn
upsertMany('price_rules', [
  // FAC01 - FOOTBALL5 (Thứ 2 – Thứ 7)
  { _id: 'PR-FAC01-FB-WD-MORN', facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 240000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB-WD-NOON', facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 180000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB-WD-AFT',  facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 240000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB-WD-PEAK', facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 350000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  // FAC01 - FOOTBALL5 (Chủ nhật +30k/h)
  { _id: 'PR-FAC01-FB-SU-MORN', facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 270000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB-SU-NOON', facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 210000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB-SU-AFT',  facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 270000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB-SU-PEAK', facilityId: 'FAC01', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 380000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },

  // FAC01 - BADMINTON (Thứ 2 – Thứ 7)
  { _id: 'PR-FAC01-BM-WD-MORN', facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 90000,  validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-BM-WD-NOON', facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 70000,  validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-BM-WD-AFT',  facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 90000,  validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-BM-WD-PEAK', facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'WEEKDAY', band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 120000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  // FAC01 - BADMINTON (Chủ nhật +10k/h)
  { _id: 'PR-FAC01-BM-SU-MORN', facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 100000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-BM-SU-NOON', facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 80000,  validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-BM-SU-AFT',  facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 100000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-BM-SU-PEAK', facilityId: 'FAC01', sportCode: 'BADMINTON', dayType: 'SUNDAY',  band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 130000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },

  // FAC01 - VOLLEYBALL (Thứ 2 – Thứ 7)
  { _id: 'PR-FAC01-VB-WD-MORN', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 190000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-VB-WD-NOON', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 150000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-VB-WD-AFT',  facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 190000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-VB-WD-PEAK', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'WEEKDAY', band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 260000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  // FAC01 - VOLLEYBALL (Chủ nhật +20k/h)
  { _id: 'PR-FAC01-VB-SU-MORN', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 210000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-VB-SU-NOON', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 170000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-VB-SU-AFT',  facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 210000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-VB-SU-PEAK', facilityId: 'FAC01', sportCode: 'VOLLEYBALL', dayType: 'SUNDAY',  band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 280000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },

  // FAC02 - FOOTBALL5 (Thứ 2 – Thứ 7)
  { _id: 'PR-FAC02-FB-WD-MORN', facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 220000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB-WD-NOON', facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 160000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB-WD-AFT',  facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 220000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB-WD-PEAK', facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'WEEKDAY', band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 320000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  // FAC02 - FOOTBALL5 (Chủ nhật +30k/h)
  { _id: 'PR-FAC02-FB-SU-MORN', facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 250000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB-SU-NOON', facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 190000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB-SU-AFT',  facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 250000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB-SU-PEAK', facilityId: 'FAC02', sportCode: 'FOOTBALL5', dayType: 'SUNDAY',  band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 350000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },

  // FAC01 - FOOTBALL7 (Sân 7 ghép từ 3 sân 5)
  { _id: 'PR-FAC01-FB7-WD-MORN', facilityId: 'FAC01', sportCode: 'FOOTBALL7', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '06:00', toTime: '11:00', priceVnd: 600000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB7-WD-NOON', facilityId: 'FAC01', sportCode: 'FOOTBALL7', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '11:00', toTime: '16:00', priceVnd: 480000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB7-WD-AFT',  facilityId: 'FAC01', sportCode: 'FOOTBALL7', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '16:00', toTime: '18:00', priceVnd: 620000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB7-WD-PEAK', facilityId: 'FAC01', sportCode: 'FOOTBALL7', dayType: 'WEEKDAY', band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 900000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB7-SU-MORN', facilityId: 'FAC01', sportCode: 'FOOTBALL7', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '06:00', toTime: '18:00', priceVnd: 680000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC01-FB7-SU-PEAK', facilityId: 'FAC01', sportCode: 'FOOTBALL7', dayType: 'SUNDAY',  band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 980000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },

  // FAC02 - FOOTBALL7 (Sân 7 ghép từ 3 sân 5 Tân Bình)
  { _id: 'PR-FAC02-FB7-WD-MORN', facilityId: 'FAC02', sportCode: 'FOOTBALL7', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '06:00', toTime: '18:00', priceVnd: 560000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB7-WD-PEAK', facilityId: 'FAC02', sportCode: 'FOOTBALL7', dayType: 'WEEKDAY', band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 840000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB7-SU-MORN', facilityId: 'FAC02', sportCode: 'FOOTBALL7', dayType: 'SUNDAY',  band: 'OFFPEAK', fromTime: '06:00', toTime: '18:00', priceVnd: 640000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null },
  { _id: 'PR-FAC02-FB7-SU-PEAK', facilityId: 'FAC02', sportCode: 'FOOTBALL7', dayType: 'SUNDAY',  band: 'PEAK',    fromTime: '18:00', toTime: '22:00', priceVnd: 920000, validFrom: ISODate('2026-01-01T00:00:00Z'), validTo: null }
]);

// 6. Chính sách đặt cọc và hoàn hủy (policies - tuân thủ $jsonSchema trong 01-init.js)
upsertMany('policies', [
  {
    _id: 'POL-FAC01-v1',
    facilityId: 'FAC01',
    version: 1,
    current: true,
    depositPercent: 30,
    holdMinutes: 5,
    graceMinutes: 15,
    noShowThreshold: 3,
    cancelTiers: [
      { beforeHours: 24, refundPercent: 100 },
      { beforeHours: 6, refundPercent: 50 },
      { beforeHours: 0, refundPercent: 0 }
    ],
    effectiveFrom: ISODate('2026-11-01T00:00:00Z'),
    createdBy: '01JU0020'
  },
  {
    _id: 'POL-FAC02-v1',
    facilityId: 'FAC02',
    version: 1,
    current: true,
    depositPercent: 30,
    holdMinutes: 5,
    graceMinutes: 15,
    noShowThreshold: 3,
    cancelTiers: [
      { beforeHours: 24, refundPercent: 100 },
      { beforeHours: 6, refundPercent: 50 },
      { beforeHours: 0, refundPercent: 0 }
    ],
    effectiveFrom: ISODate('2026-11-01T00:00:00Z'),
    createdBy: '01JU0020'
  }
]);

// 7. Đơn đặt sân mẫu (bookings) — bao gồm lịch sử hoàn tất và các đơn đang chơi hôm nay (CHECKED_IN) + sắp tới (CONFIRMED)
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const vnNow = new Date(Date.now() + VN_OFFSET_MS);
const todayStr = vnNow.toISOString().slice(0, 10);
const todayCompact = todayStr.replace(/-/g, '');
const vnMinsNow = vnNow.getUTCHours() * 60 + vnNow.getUTCMinutes();
// Chọn khung bắt đầu đang chơi theo giờ hiện tại (làm tròn xuống bội 30p, giới hạn 06:00–20:00; ngoài giờ mở cửa mặc định 18:00)
const liveStartMins = (vnMinsNow >= 360 && vnMinsNow < 1260)
  ? Math.min(1200, Math.floor(vnMinsNow / 30) * 30)
  : 1080;

function formatSlotMins(mins) {
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}
function vnSlotDate(dayStr, mins) {
  return new Date(Date.parse(`${dayStr}T00:00:00Z`) + (mins - 420) * 60 * 1000);
}
function buildHalfHourSlots(startMins, count) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push(formatSlotMins(startMins + i * 30));
  }
  return list;
}

const live3Slots = buildHalfHourSlots(liveStartMins, 3); // 90 phút đang chơi
const live2Slots = buildHalfHourSlots(liveStartMins, 2); // 60 phút đang chơi
const nextStartMins1 = Math.min(1260, liveStartMins + 120); // Cách 2 tiếng sau giờ bắt đầu
const nextStartMins2 = Math.min(1260, liveStartMins + 90);  // Cách 1.5 tiếng sau giờ bắt đầu
const conf1CourtId = nextStartMins1 < liveStartMins + 90 ? 'FAC01-FB-03' : 'FAC01-FB-01';
const upcoming2SlotsA = buildHalfHourSlots(nextStartMins1, 2);
const upcoming2SlotsB = buildHalfHourSlots(nextStartMins2, 2);

const policyFac01Snap = {
  policyId: 'POL-FAC01-v1',
  version: 1,
  depositPercent: 30,
  graceMinutes: 15,
  cancelTiers: [
    { beforeHours: 24, refundPercent: 100 },
    { beforeHours: 6, refundPercent: 50 },
    { beforeHours: 0, refundPercent: 0 }
  ]
};
const policyFac02Snap = { ...policyFac01Snap, policyId: 'POL-FAC02-v1' };

upsertMany('bookings', [
  {
    _id: '01JB0001',
    code: 'BK-20261120-0001',
    facilityId: 'FAC01',
    courtId: 'FAC01-FB-01',
    sportCode: 'FOOTBALL5',
    userId: '01JU0001',
    createdBy: '01JU0001',
    source: 'ONLINE',
    bookingDate: '2026-11-20',
    slotStarts: ['18:00', '19:00'],
    startAt: ISODate('2026-11-20T11:00:00Z'),
    endAt: ISODate('2026-11-20T13:00:00Z'),
    players: 10,
    status: 'COMPLETED',
    pricing: {
      lines: [
        { slot: '18:00', priceVnd: 350000 },
        { slot: '19:00', priceVnd: 350000 }
      ],
      totalVnd: 700000,
      depositVnd: 210000,
      paidVnd: 700000
    },
    policySnapshot: policyFac01Snap,
    holdExpiresAt: null,
    checkedInAt: ISODate('2026-11-20T10:55:00Z'),
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'Đặt sân giao hữu tối thứ Sáu',
    version: 1,
    createdAt: ISODate('2026-11-16T09:00:00Z'),
    updatedAt: ISODate('2026-11-16T09:03:00Z')
  },
  {
    _id: '01JB-LIVE-01',
    code: `BK-${todayCompact}-1001`,
    facilityId: 'FAC01',
    courtId: 'FAC01-FB-01',
    sportCode: 'FOOTBALL5',
    userId: '01JU0001',
    createdBy: '01JU0001',
    source: 'ONLINE',
    bookingDate: todayStr,
    slotStarts: live3Slots,
    startAt: vnSlotDate(todayStr, liveStartMins),
    endAt: vnSlotDate(todayStr, liveStartMins + 90),
    players: 10,
    status: 'CHECKED_IN',
    pricing: {
      lines: live3Slots.map(s => ({ slot: s, priceVnd: 190000 })),
      totalVnd: 570000,
      depositVnd: 171000,
      paidVnd: 171000
    },
    policySnapshot: policyFac01Snap,
    holdExpiresAt: null,
    checkedInAt: vnSlotDate(todayStr, liveStartMins - 5),
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'Đội bóng đá 5 người đã check-in và đang thi đấu',
    version: 2,
    createdAt: vnSlotDate(todayStr, liveStartMins - 180),
    updatedAt: vnSlotDate(todayStr, liveStartMins - 5)
  },
  {
    _id: '01JB-LIVE-02',
    code: `BK-${todayCompact}-1002`,
    facilityId: 'FAC01',
    courtId: 'FAC01-BM-01',
    sportCode: 'BADMINTON',
    userId: '01JU0005',
    createdBy: '01JU0005',
    source: 'ONLINE',
    bookingDate: todayStr,
    slotStarts: live2Slots,
    startAt: vnSlotDate(todayStr, liveStartMins),
    endAt: vnSlotDate(todayStr, liveStartMins + 60),
    players: 4,
    status: 'CHECKED_IN',
    pricing: {
      lines: live2Slots.map(s => ({ slot: s, priceVnd: 65000 })),
      totalVnd: 130000,
      depositVnd: 39000,
      paidVnd: 130000
    },
    policySnapshot: policyFac01Snap,
    holdExpiresAt: null,
    checkedInAt: vnSlotDate(todayStr, liveStartMins - 3),
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'Nhóm cầu lông đánh đôi đã nhận sân và thanh toán đủ',
    version: 2,
    createdAt: vnSlotDate(todayStr, liveStartMins - 120),
    updatedAt: vnSlotDate(todayStr, liveStartMins - 3)
  },
  {
    _id: '01JB-LIVE-03',
    code: `BK-${todayCompact}-1003`,
    facilityId: 'FAC01',
    courtId: 'FAC01-VB-01',
    sportCode: 'VOLLEYBALL',
    userId: '01JU0003',
    createdBy: '01JU0010',
    source: 'COUNTER',
    bookingDate: todayStr,
    slotStarts: live3Slots,
    startAt: vnSlotDate(todayStr, liveStartMins),
    endAt: vnSlotDate(todayStr, liveStartMins + 90),
    players: 12,
    status: 'CHECKED_IN',
    pricing: {
      lines: live3Slots.map(s => ({ slot: s, priceVnd: 140000 })),
      totalVnd: 420000,
      depositVnd: 126000,
      paidVnd: 420000
    },
    policySnapshot: policyFac01Snap,
    holdExpiresAt: null,
    checkedInAt: vnSlotDate(todayStr, liveStartMins - 2),
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'CLB bóng chuyền đặt trực tiếp tại quầy và đang chơi',
    version: 2,
    createdAt: vnSlotDate(todayStr, liveStartMins - 30),
    updatedAt: vnSlotDate(todayStr, liveStartMins - 2)
  },
  {
    _id: '01JB-LIVE-04',
    code: `BK-${todayCompact}-1004`,
    facilityId: 'FAC02',
    courtId: 'FAC02-FB-01',
    sportCode: 'FOOTBALL5',
    userId: '01JU0002',
    createdBy: '01JU0002',
    source: 'ONLINE',
    bookingDate: todayStr,
    slotStarts: live2Slots,
    startAt: vnSlotDate(todayStr, liveStartMins),
    endAt: vnSlotDate(todayStr, liveStartMins + 60),
    players: 10,
    status: 'CHECKED_IN',
    pricing: {
      lines: live2Slots.map(s => ({ slot: s, priceVnd: 175000 })),
      totalVnd: 350000,
      depositVnd: 105000,
      paidVnd: 105000
    },
    policySnapshot: policyFac02Snap,
    holdExpiresAt: null,
    checkedInAt: vnSlotDate(todayStr, liveStartMins - 4),
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'Đơn đang thi đấu tại cụm sân Tân Bình',
    version: 2,
    createdAt: vnSlotDate(todayStr, liveStartMins - 150),
    updatedAt: vnSlotDate(todayStr, liveStartMins - 4)
  },
  {
    _id: '01JB-CONF-01',
    code: `BK-${todayCompact}-1005`,
    facilityId: 'FAC01',
    courtId: conf1CourtId,
    sportCode: 'FOOTBALL5',
    userId: '01JU0004',
    createdBy: '01JU0004',
    source: 'ONLINE',
    bookingDate: todayStr,
    slotStarts: upcoming2SlotsA,
    startAt: vnSlotDate(todayStr, nextStartMins1),
    endAt: vnSlotDate(todayStr, nextStartMins1 + 60),
    players: 10,
    status: 'CONFIRMED',
    pricing: {
      lines: upcoming2SlotsA.map(s => ({ slot: s, priceVnd: 190000 })),
      totalVnd: 380000,
      depositVnd: 114000,
      paidVnd: 114000
    },
    policySnapshot: policyFac01Snap,
    holdExpiresAt: null,
    checkedInAt: null,
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'Đơn đặt trước ca tiếp theo (chờ check-in)',
    version: 1,
    createdAt: vnSlotDate(todayStr, liveStartMins - 90),
    updatedAt: vnSlotDate(todayStr, liveStartMins - 90)
  },
  {
    _id: '01JB-CONF-02',
    code: `BK-${todayCompact}-1006`,
    facilityId: 'FAC01',
    courtId: 'FAC01-FB-02',
    sportCode: 'FOOTBALL5',
    userId: '01JU0002',
    createdBy: '01JU0002',
    source: 'ONLINE',
    bookingDate: todayStr,
    slotStarts: upcoming2SlotsB,
    startAt: vnSlotDate(todayStr, nextStartMins2),
    endAt: vnSlotDate(todayStr, nextStartMins2 + 60),
    players: 10,
    status: 'CONFIRMED',
    pricing: {
      lines: upcoming2SlotsB.map(s => ({ slot: s, priceVnd: 190000 })),
      totalVnd: 380000,
      depositVnd: 114000,
      paidVnd: 114000
    },
    policySnapshot: policyFac01Snap,
    holdExpiresAt: null,
    checkedInAt: null,
    noShow: null,
    cancel: null,
    rescheduledFrom: null,
    matchId: null,
    note: 'Đơn giao hữu buổi tối đã xác nhận cọc',
    version: 1,
    createdAt: vnSlotDate(todayStr, liveStartMins - 60),
    updatedAt: vnSlotDate(todayStr, liveStartMins - 60)
  }
]);

// 8. Bảo trì mẫu (maintenance)
upsertMany('maintenance', [
  {
    _id: '01JM0001',
    facilityId: 'FAC01',
    courtId: 'FAC01-BM-02',
    reason: 'LIGHT',
    description: 'Bảo dưỡng hệ thống đèn chiếu sáng',
    emergency: false,
    windows: [{ day: '2026-11-22', fromSlot: '08:00', toSlot: '10:00' }],
    status: 'ACTIVE',
    affectedBookings: [],
    reportedBy: '01JU0010',
    completedAt: null,
    createdAt: ISODate('2026-11-16T08:00:00Z')
  }
]);

// 9. Đánh giá mẫu (reviews)
upsertMany('reviews', [
  {
    _id: '01JR0001',
    bookingId: '01JB0001',
    courtId: 'FAC01-FB-01',
    facilityId: 'FAC01',
    userId: '01JU0001',
    rating: 5,
    comment: 'Mặt cỏ nhân tạo mới, đèn sáng và có chỗ đậu xe rộng rãi.',
    createdAt: ISODate('2026-11-17T02:00:00Z')
  }
]);

// 10. Thông báo mẫu (notifications)
upsertMany('notifications', [
  {
    _id: '01JN0001',
    userId: '01JU0001',
    type: 'BOOKING_CONFIRMED',
    title: 'Đơn đặt sân BK-20261120-0001 đã được xác nhận',
    refs: { bookingId: '01JB0001', courtId: 'FAC01-FB-01', day: '2026-11-20' },
    readAt: null,
    createdAt: ISODate('2026-11-16T09:03:00Z')
  }
]);

// 11. Giải đấu thể thao mẫu (tournaments & tournament_registrations)
const addDaysFromToday = days => new Date(Date.parse(`${todayStr}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

upsertMany('tournaments', [
  {
    _id: 'TOUR-2026-FB7-01',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    sportCode: 'FOOTBALL7',
    title: 'Cúp Bóng đá Sân 7 PlayCourt Tân Phú Mở rộng',
    description: 'Giải đấu phong trào sân 7 ghép 3 sân 5 cỏ nhân tạo chuẩn, chia 2 bảng đấu vòng tròn chọn 4 đội vào bán kết.',
    startDate: addDaysFromToday(14),
    endDate: addDaysFromToday(21),
    registrationDeadline: addDaysFromToday(11),
    courtIds: ['FAC01-FB7-01'],
    minTeams: 4,
    maxTeams: 8,
    minPlayersPerTeam: 7,
    maxPlayersPerTeam: 12,
    entryFeeVnd: 800000,
    prizes: [
      { rank: 1, title: 'Vô địch', amountVnd: 6000000, rewardText: '6.000.000đ + Cúp Vàng + Huy chương + 2 suất sân miễn phí' },
      { rank: 2, title: 'Á quân', amountVnd: 3000000, rewardText: '3.000.000đ + Huy chương Bạc' },
      { rank: 3, title: 'Hạng Ba', amountVnd: 1500000, rewardText: '1.500.000đ + Huy chương Đồng' }
    ],
    standings: [],
    status: 'OPEN',
    createdBy: '01JU0020',
    createdAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'TOUR-2026-BM-01',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    sportCode: 'BADMINTON',
    title: 'Giải Cầu Lông Đôi Nam – Nữ PlayCourt Cup',
    description: 'Thi đấu trên thảm PVC trong nhà có điều hòa, thể thức vòng bảng + loại trực tiếp dành cho người chơi phong trào.',
    startDate: addDaysFromToday(10),
    endDate: addDaysFromToday(12),
    registrationDeadline: addDaysFromToday(7),
    courtIds: ['FAC01-BM-01', 'FAC01-BM-02'],
    minTeams: 4,
    maxTeams: 12,
    minPlayersPerTeam: 2,
    maxPlayersPerTeam: 3,
    entryFeeVnd: 250000,
    prizes: [
      { rank: 1, title: 'Vô địch', amountVnd: 2000000, rewardText: '2.000.000đ + Cúp + 2 ống cầu thi đấu' },
      { rank: 2, title: 'Á quân', amountVnd: 1000000, rewardText: '1.000.000đ + Huy chương Bạc' },
      { rank: 3, title: 'Hạng Ba', amountVnd: 500000, rewardText: '500.000đ + Huy chương Đồng' }
    ],
    standings: [],
    status: 'OPEN',
    createdBy: '01JU0020',
    createdAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'TOUR-2026-FB5-DONE',
    facilityId: 'FAC02',
    facilityName: 'Cụm Sân Bóng Đá PlayCourt Tân Bình',
    sportCode: 'FOOTBALL5',
    title: 'Giải Bóng đá Sân 5 Mùa Thu PlayCourt 2026',
    description: 'Giải đấu sân 5 phong trào quy tụ các đội bóng khu vực Tân Bình – Tân Phú, thi đấu vòng tròn tính điểm và tranh cúp.',
    startDate: addDaysFromToday(-28),
    endDate: addDaysFromToday(-21),
    registrationDeadline: addDaysFromToday(-32),
    courtIds: ['FAC02-FB-01', 'FAC02-FB-02'],
    minTeams: 3,
    maxTeams: 6,
    minPlayersPerTeam: 5,
    maxPlayersPerTeam: 8,
    entryFeeVnd: 500000,
    prizes: [
      { rank: 1, title: 'Vô địch', amountVnd: 4000000, rewardText: '4.000.000đ + Cúp Vàng + Huy chương' },
      { rank: 2, title: 'Á quân', amountVnd: 2000000, rewardText: '2.000.000đ + Huy chương Bạc' },
      { rank: 3, title: 'Hạng Ba', amountVnd: 1000000, rewardText: '1.000.000đ + Huy chương Đồng' }
    ],
    standings: [
      { rank: 1, registrationId: 'TREG-DONE-FB5-01', teamName: 'FC Sao Vàng Tân Bình', captainUserId: '01JU0001', points: 9, prizeTitle: 'Vô địch', rewardText: '4.000.000đ + Cúp Vàng + Huy chương' },
      { rank: 2, registrationId: 'TREG-DONE-FB5-02', teamName: 'FC Lửa Việt', captainUserId: '01JU0002', points: 6, prizeTitle: 'Á quân', rewardText: '2.000.000đ + Huy chương Bạc' },
      { rank: 3, registrationId: 'TREG-DONE-FB5-03', teamName: 'FC HUIT All-Stars', captainUserId: '01JU0003', points: 3, prizeTitle: 'Hạng Ba', rewardText: '1.000.000đ + Huy chương Đồng' }
    ],
    status: 'COMPLETED',
    createdBy: '01JU0020',
    createdAt: new Date(Date.now() - 40 * 86400000),
    updatedAt: new Date(Date.now() - 20 * 86400000)
  },
  {
    _id: 'TOUR-2026-VB-DONE',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    sportCode: 'VOLLEYBALL',
    title: 'Cúp Bóng chuyền Phong trào Tân Phú 2026',
    description: 'Giải bóng chuyền 6 người ngoài trời giao lưu giữa các CLB phong trào và đội tuyển sinh viên khu vực.',
    startDate: addDaysFromToday(-42),
    endDate: addDaysFromToday(-35),
    registrationDeadline: addDaysFromToday(-46),
    courtIds: ['FAC01-VB-01'],
    minTeams: 3,
    maxTeams: 6,
    minPlayersPerTeam: 6,
    maxPlayersPerTeam: 10,
    entryFeeVnd: 400000,
    prizes: [
      { rank: 1, title: 'Vô địch', amountVnd: 3000000, rewardText: '3.000.000đ + Cúp + Cờ lưu niệm' },
      { rank: 2, title: 'Á quân', amountVnd: 1500000, rewardText: '1.500.000đ + Huy chương Bạc' },
      { rank: 3, title: 'Hạng Ba', amountVnd: 700000, rewardText: '700.000đ + Huy chương Đồng' }
    ],
    standings: [
      { rank: 1, registrationId: 'TREG-DONE-VB-01', teamName: 'CLB Bóng chuyền Sấm Sét', captainUserId: '01JU0003', points: 9, prizeTitle: 'Vô địch', rewardText: '3.000.000đ + Cúp + Cờ lưu niệm' },
      { rank: 2, registrationId: 'TREG-DONE-VB-02', teamName: 'Tân Phú Spikers', captainUserId: '01JU0004', points: 6, prizeTitle: 'Á quân', rewardText: '1.500.000đ + Huy chương Bạc' },
      { rank: 3, registrationId: 'TREG-DONE-VB-03', teamName: 'CLB Gió Mới', captainUserId: '01JU0005', points: 3, prizeTitle: 'Hạng Ba', rewardText: '700.000đ + Huy chương Đồng' }
    ],
    status: 'COMPLETED',
    createdBy: '01JU0020',
    createdAt: new Date(Date.now() - 55 * 86400000),
    updatedAt: new Date(Date.now() - 34 * 86400000)
  },
  {
    _id: 'TOUR-2026-FB5-CANCELED',
    facilityId: 'FAC02',
    facilityName: 'Cụm Sân Bóng Đá PlayCourt Tân Bình',
    sportCode: 'FOOTBALL5',
    title: 'Giải Giao hữu Sân 5 Khởi động Đầu Tháng',
    description: 'Giải đấu giao lưu sân 5 yêu cầu tối thiểu 4 đội để tổ chức vòng tròn.',
    startDate: addDaysFromToday(-10),
    endDate: addDaysFromToday(-8),
    registrationDeadline: addDaysFromToday(-12),
    courtIds: ['FAC02-FB-01'],
    minTeams: 4,
    maxTeams: 8,
    minPlayersPerTeam: 5,
    maxPlayersPerTeam: 8,
    entryFeeVnd: 400000,
    prizes: [
      { rank: 1, title: 'Vô địch', amountVnd: 2500000, rewardText: '2.500.000đ + Cúp' },
      { rank: 2, title: 'Á quân', amountVnd: 1200000, rewardText: '1.200.000đ' }
    ],
    standings: [],
    status: 'CANCELED',
    cancelReason: 'Tự động hủy do không đủ số đội tối thiểu trước ngày khai mạc (1/4 đội được duyệt). Lệ phí đã được hoàn lại cho các đội.',
    createdBy: '01JU0020',
    createdAt: new Date(Date.now() - 25 * 86400000),
    updatedAt: new Date(Date.now() - 10 * 86400000)
  }
]);

upsertMany('tournament_registrations', [
  {
    _id: 'TREG-SEED-01',
    tournamentId: 'TOUR-2026-FB7-01',
    facilityId: 'FAC01',
    captainUserId: '01JU0002',
    captainName: 'Trần Thị Bình',
    captainPhone: '0901000002',
    teamName: 'FC Tân Phú United',
    members: [
      { fullName: 'Trần Thị Bình', phone: '0901000002', position: 'Đội trưởng / Tiền vệ', jerseyNumber: '10' },
      { fullName: 'Nguyễn Minh Khoa', phone: '0902000011', position: 'Thủ môn', jerseyNumber: '1' },
      { fullName: 'Lê Quốc Bảo', phone: '0902000012', position: 'Hậu vệ', jerseyNumber: '4' },
      { fullName: 'Phạm Tuấn Anh', phone: '0902000013', position: 'Hậu vệ', jerseyNumber: '5' },
      { fullName: 'Võ Hoàng Nam', phone: '0902000014', position: 'Tiền vệ', jerseyNumber: '8' },
      { fullName: 'Đỗ Gia Huy', phone: '0902000015', position: 'Tiền đạo', jerseyNumber: '9' },
      { fullName: 'Bùi Thanh Long', phone: '0902000016', position: 'Tiền đạo', jerseyNumber: '11' }
    ],
    entryFeeVnd: 800000,
    paidVnd: 800000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'TOUR-FEE-SEED01',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Đội phong trào sinh hoạt định kỳ thứ 6 hàng tuần',
    rejectReason: '',
    registeredAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'TREG-DONE-FB5-01',
    tournamentId: 'TOUR-2026-FB5-DONE',
    facilityId: 'FAC02',
    captainUserId: '01JU0001',
    captainName: 'Nguyễn Văn An',
    captainPhone: '0901000001',
    teamName: 'FC Sao Vàng Tân Bình',
    members: [
      { userId: '01JU0001', fullName: 'Nguyễn Văn An', phone: '0901000001', position: 'Đội trưởng', jerseyNumber: '10' },
      { fullName: 'Trần Quốc Trung', phone: '0903111001', position: 'Thủ môn', jerseyNumber: '1' },
      { fullName: 'Lê Minh Nhật', phone: '0903111002', position: 'Fixo', jerseyNumber: '4' },
      { fullName: 'Phạm Đức Mạnh', phone: '0903111003', position: 'Ala', jerseyNumber: '7' },
      { fullName: 'Ngô Thanh Tùng', phone: '0903111004', position: 'Pivot', jerseyNumber: '9' }
    ],
    entryFeeVnd: 500000,
    paidVnd: 500000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'TOUR-FEE-DONEFB501',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Nhà vô địch giải Mùa Thu 2026',
    rejectReason: '',
    registeredAt: new Date(Date.now() - 36 * 86400000),
    updatedAt: new Date(Date.now() - 35 * 86400000)
  },
  {
    _id: 'TREG-DONE-FB5-02',
    tournamentId: 'TOUR-2026-FB5-DONE',
    facilityId: 'FAC02',
    captainUserId: '01JU0002',
    captainName: 'Trần Thị Bình',
    captainPhone: '0901000002',
    teamName: 'FC Lửa Việt',
    members: [
      { userId: '01JU0002', fullName: 'Trần Thị Bình', phone: '0901000002', position: 'Đội trưởng', jerseyNumber: '8' },
      { fullName: 'Đặng Hữu Phước', phone: '0903111011', position: 'Thủ môn', jerseyNumber: '1' },
      { fullName: 'Vũ Gia Hưng', phone: '0903111012', position: 'Hậu vệ', jerseyNumber: '3' },
      { fullName: 'Lý Quang Vinh', phone: '0903111013', position: 'Tiền vệ', jerseyNumber: '6' },
      { fullName: 'Hồ Minh Triết', phone: '0903111014', position: 'Tiền đạo', jerseyNumber: '11' }
    ],
    entryFeeVnd: 500000,
    paidVnd: 500000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'TOUR-FEE-DONEFB502',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Á quân giải Mùa Thu 2026',
    rejectReason: '',
    registeredAt: new Date(Date.now() - 35 * 86400000),
    updatedAt: new Date(Date.now() - 34 * 86400000)
  },
  {
    _id: 'TREG-DONE-FB5-03',
    tournamentId: 'TOUR-2026-FB5-DONE',
    facilityId: 'FAC02',
    captainUserId: '01JU0003',
    captainName: 'Lê Hoàng Cường',
    captainPhone: '0901000003',
    teamName: 'FC HUIT All-Stars',
    members: [
      { userId: '01JU0003', fullName: 'Lê Hoàng Cường', phone: '0901000003', position: 'Đội trưởng', jerseyNumber: '9' },
      { fullName: 'Nguyễn Tấn Phát', phone: '0903111021', position: 'Thủ môn', jerseyNumber: '1' },
      { fullName: 'Bùi Hoàng Anh', phone: '0903111022', position: 'Hậu vệ', jerseyNumber: '5' },
      { fullName: 'Trịnh Văn Đạt', phone: '0903111023', position: 'Tiền vệ', jerseyNumber: '7' },
      { fullName: 'Cao Đình Khôi', phone: '0903111024', position: 'Tiền đạo', jerseyNumber: '10' }
    ],
    entryFeeVnd: 500000,
    paidVnd: 500000,
    paymentMethod: 'MOMO',
    paymentRef: 'TOUR-FEE-DONEFB503',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Hạng Ba giải Mùa Thu 2026',
    rejectReason: '',
    registeredAt: new Date(Date.now() - 34 * 86400000),
    updatedAt: new Date(Date.now() - 33 * 86400000)
  },
  {
    _id: 'TREG-DONE-VB-01',
    tournamentId: 'TOUR-2026-VB-DONE',
    facilityId: 'FAC01',
    captainUserId: '01JU0003',
    captainName: 'Lê Hoàng Cường',
    captainPhone: '0901000003',
    teamName: 'CLB Bóng chuyền Sấm Sét',
    members: [
      { userId: '01JU0003', fullName: 'Lê Hoàng Cường', phone: '0901000003', position: 'Chủ công', jerseyNumber: '4' },
      { fullName: 'Nguyễn Hải Đăng', phone: '0903222001', position: 'Chuyền 2', jerseyNumber: '2' },
      { fullName: 'Phan Thanh Sơn', phone: '0903222002', position: 'Phụ công', jerseyNumber: '6' },
      { fullName: 'Võ Duy Khánh', phone: '0903222003', position: 'Đối chuyền', jerseyNumber: '9' },
      { fullName: 'Lâm Tấn Tài', phone: '0903222004', position: 'Phụ công', jerseyNumber: '12' },
      { fullName: 'Trần Hữu Nghĩa', phone: '0903222005', position: 'Libero', jerseyNumber: '1' }
    ],
    entryFeeVnd: 400000,
    paidVnd: 400000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'TOUR-FEE-DONEVB01',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Vô địch Cúp Bóng chuyền Tân Phú',
    rejectReason: '',
    registeredAt: new Date(Date.now() - 50 * 86400000),
    updatedAt: new Date(Date.now() - 49 * 86400000)
  },
  {
    _id: 'TREG-DONE-VB-02',
    tournamentId: 'TOUR-2026-VB-DONE',
    facilityId: 'FAC01',
    captainUserId: '01JU0004',
    captainName: 'Phạm Minh Dũng',
    captainPhone: '0901000004',
    teamName: 'Tân Phú Spikers',
    members: [
      { userId: '01JU0004', fullName: 'Phạm Minh Dũng', phone: '0901000004', position: 'Chủ công', jerseyNumber: '7' },
      { fullName: 'Đỗ Hoàng Phúc', phone: '0903222011', position: 'Chuyền 2', jerseyNumber: '3' },
      { fullName: 'Ngô Minh Khoa', phone: '0903222012', position: 'Phụ công', jerseyNumber: '5' },
      { fullName: 'Huỳnh Quốc Huy', phone: '0903222013', position: 'Đối chuyền', jerseyNumber: '8' },
      { fullName: 'Lê Thanh Bình', phone: '0903222014', position: 'Phụ công', jerseyNumber: '11' },
      { fullName: 'Mai Anh Tuấn', phone: '0903222015', position: 'Libero', jerseyNumber: '1' }
    ],
    entryFeeVnd: 400000,
    paidVnd: 400000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'TOUR-FEE-DONEVB02',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Á quân Cúp Bóng chuyền Tân Phú',
    rejectReason: '',
    registeredAt: new Date(Date.now() - 49 * 86400000),
    updatedAt: new Date(Date.now() - 48 * 86400000)
  },
  {
    _id: 'TREG-DONE-VB-03',
    tournamentId: 'TOUR-2026-VB-DONE',
    facilityId: 'FAC01',
    captainUserId: '01JU0005',
    captainName: 'Hoàng Thảo Em',
    captainPhone: '0901000005',
    teamName: 'CLB Gió Mới',
    members: [
      { userId: '01JU0005', fullName: 'Hoàng Thảo Em', phone: '0901000005', position: 'Chuyền 2', jerseyNumber: '5' },
      { fullName: 'Nguyễn Bảo Châu', phone: '0903222021', position: 'Chủ công', jerseyNumber: '9' },
      { fullName: 'Trần Ngọc Lan', phone: '0903222022', position: 'Phụ công', jerseyNumber: '6' },
      { fullName: 'Lê Thu Hà', phone: '0903222023', position: 'Đối chuyền', jerseyNumber: '10' },
      { fullName: 'Phạm Yến Nhi', phone: '0903222024', position: 'Chủ công', jerseyNumber: '12' },
      { fullName: 'Võ Mỹ Linh', phone: '0903222025', position: 'Libero', jerseyNumber: '1' }
    ],
    entryFeeVnd: 400000,
    paidVnd: 400000,
    paymentMethod: 'MOMO',
    paymentRef: 'TOUR-FEE-DONEVB03',
    paymentStatus: 'PAID',
    status: 'APPROVED',
    note: 'Hạng Ba Cúp Bóng chuyền Tân Phú',
    rejectReason: '',
    registeredAt: new Date(Date.now() - 48 * 86400000),
    updatedAt: new Date(Date.now() - 47 * 86400000)
  }
]);

// 12. Khóa học thể thao mẫu (courses & course_enrollments)
upsertMany('courses', [
  {
    _id: 'COURSE-2026-BM-01',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    courtId: 'FAC01-BM-01',
    sportCode: 'BADMINTON',
    title: 'Cầu lông Cơ bản & Kỹ thuật Di chuyển (12 buổi)',
    description: 'Lớp thực chiến cho người mới bắt đầu: cầm vợt chuẩn, bộ chân 4 góc, phát cầu, phông cầu và đánh đôi căn bản.',
    coachName: 'HLV Nguyễn Thành Trung',
    coachBio: 'Cựu VĐV cấp 1 TP.HCM · 8 năm kinh nghiệm huấn luyện phong trào',
    instructors: [
      { fullName: 'HLV Nguyễn Thành Trung', role: 'PRIMARY', bio: 'Cựu VĐV cấp 1 TP.HCM · 8 năm kinh nghiệm huấn luyện phong trào', phone: '0908111001', email: 'trung.hlv@playcourt.vn' },
      { fullName: 'Trợ giảng Phạm Minh Nhật', role: 'ASSISTANT', bio: 'Phụ trách chỉnh tư thế cầm vợt và bộ chân cho học viên mới', phone: '0908111002', email: 'nhat.assistant@playcourt.vn' }
    ],
    level: 'BEGINNER',
    scheduleText: 'Thứ 3 – Thứ 5 – Thứ 7 · 18:00 – 19:30',
    totalSessions: 12,
    startDate: addDaysFromToday(5),
    endDate: addDaysFromToday(33),
    minStudents: 4,
    maxStudents: 10,
    feeVnd: 1200000,
    status: 'OPEN',
    createdBy: '01JU0020',
    createdAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'COURSE-2026-FB-01',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    courtId: 'FAC01-FB-03',
    sportCode: 'FOOTBALL',
    title: 'Bóng đá – Kiểm soát bóng, Dứt điểm & Chiến thuật thực chiến',
    description: 'Nâng cao kỹ năng đỡ bước 1, chuyền 1 chạm, di chuyển không bóng và tư duy chiến thuật áp dụng chung cho sân 5 & sân 7.',
    coachName: 'HLV Trần Quang Hải',
    coachBio: 'Chứng chỉ HLV Futsal AFC Level 1 · 6 năm đào tạo CLB phong trào',
    instructors: [
      { fullName: 'HLV Trần Quang Hải', role: 'PRIMARY', bio: 'Chứng chỉ HLV Futsal AFC Level 1 · 6 năm đào tạo CLB phong trào', phone: '0908222001', email: 'hai.hlv@playcourt.vn' },
      { fullName: 'HLV Phụ Võ Quốc Khánh', role: 'ASSISTANT', bio: 'Chuyên rèn thể lực, phản xạ và kỹ năng dứt điểm', phone: '0908222002', email: 'khanh.assistant@playcourt.vn' }
    ],
    level: 'INTERMEDIATE',
    scheduleText: 'Thứ 2 – Thứ 4 – Thứ 6 · 19:00 – 20:30',
    totalSessions: 10,
    startDate: addDaysFromToday(7),
    endDate: addDaysFromToday(30),
    minStudents: 5,
    maxStudents: 14,
    feeVnd: 1500000,
    status: 'OPEN',
    createdBy: '01JU0020',
    createdAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'COURSE-2026-VB-01',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    courtId: 'FAC01-VB-01',
    sportCode: 'VOLLEYBALL',
    title: 'Bóng chuyền Phong trào – Chuyền 2 & Đập bóng chuẩn kỹ thuật',
    description: 'Rèn kỹ thuật đệm bóng, chuyền hai chính xác, bật nhảy an toàn và phối hợp hàng công cho mọi trình độ.',
    coachName: 'HLV Lê Minh Phương',
    coachBio: 'GV Giáo dục thể chất · Huấn luyện đội tuyển sinh viên TP.HCM',
    instructors: [
      { fullName: 'HLV Lê Minh Phương', role: 'PRIMARY', bio: 'GV Giáo dục thể chất · Huấn luyện đội tuyển sinh viên TP.HCM', phone: '0908333001', email: 'phuong.hlv@playcourt.vn' }
    ],
    level: 'ALL',
    scheduleText: 'Thứ 7 – Chủ nhật · 07:30 – 09:00',
    totalSessions: 8,
    startDate: addDaysFromToday(6),
    endDate: addDaysFromToday(34),
    minStudents: 4,
    maxStudents: 12,
    feeVnd: 950000,
    status: 'OPEN',
    createdBy: '01JU0020',
    createdAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'COURSE-2026-FB-DONE',
    facilityId: 'FAC02',
    facilityName: 'Cụm Sân Bóng Đá PlayCourt Tân Bình',
    courtId: 'FAC02-FB-01',
    sportCode: 'FOOTBALL',
    title: 'Bóng đá Nền tảng – Khóa K01 (Đã bế giảng)',
    description: 'Khóa nền tảng đã hoàn thành 10 buổi tập: đỡ bóng bước 1, chuyền ngắn, thể lực và thi đấu đối kháng tổng kết trên sân 5 & sân 7.',
    coachName: 'HLV Trần Quang Hải',
    coachBio: 'Chứng chỉ HLV Futsal AFC Level 1 · 6 năm đào tạo CLB phong trào',
    instructors: [
      { fullName: 'HLV Trần Quang Hải', role: 'PRIMARY', bio: 'Chứng chỉ HLV Futsal AFC Level 1 · 6 năm đào tạo CLB phong trào', phone: '0908222001', email: 'hai.hlv@playcourt.vn' },
      { fullName: 'HLV Phụ Võ Quốc Khánh', role: 'ASSISTANT', bio: 'Chuyên rèn thể lực, phản xạ và kỹ năng dứt điểm', phone: '0908222002', email: 'khanh.assistant@playcourt.vn' }
    ],
    level: 'BEGINNER',
    scheduleText: 'Thứ 2 – Thứ 4 – Thứ 6 · 18:30 – 20:00',
    totalSessions: 10,
    startDate: addDaysFromToday(-45),
    endDate: addDaysFromToday(-15),
    minStudents: 3,
    maxStudents: 12,
    feeVnd: 1300000,
    status: 'COMPLETED',
    createdBy: '01JU0020',
    createdAt: new Date(Date.now() - 55 * 86400000),
    updatedAt: new Date(Date.now() - 14 * 86400000)
  },
  {
    _id: 'COURSE-2026-BM-DONE',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    courtId: 'FAC01-BM-02',
    sportCode: 'BADMINTON',
    title: 'Cầu lông Đánh đôi Thực chiến – Khóa K01 (Đã bế giảng)',
    description: 'Khóa trung cấp đã hoàn tất 12 buổi huấn luyện phối hợp công – thủ, đập cầu cuối sân và di chuyển xoay vòng khi đánh đôi.',
    coachName: 'HLV Nguyễn Thành Trung',
    coachBio: 'Cựu VĐV cấp 1 TP.HCM · 8 năm kinh nghiệm huấn luyện phong trào',
    instructors: [
      { fullName: 'HLV Nguyễn Thành Trung', role: 'PRIMARY', bio: 'Cựu VĐV cấp 1 TP.HCM · 8 năm kinh nghiệm huấn luyện phong trào', phone: '0908111001', email: 'trung.hlv@playcourt.vn' }
    ],
    level: 'INTERMEDIATE',
    scheduleText: 'Thứ 3 – Thứ 5 – Thứ 7 · 19:30 – 21:00',
    totalSessions: 12,
    startDate: addDaysFromToday(-50),
    endDate: addDaysFromToday(-18),
    minStudents: 2,
    maxStudents: 8,
    feeVnd: 1400000,
    status: 'COMPLETED',
    createdBy: '01JU0020',
    createdAt: new Date(Date.now() - 60 * 86400000),
    updatedAt: new Date(Date.now() - 17 * 86400000)
  },
  {
    _id: 'COURSE-2026-FB-MID',
    facilityId: 'FAC01',
    facilityName: 'Tổ hợp Thể thao PlayCourt Tân Phú',
    courtId: 'FAC01-FB-02',
    sportCode: 'FOOTBALL',
    title: 'Bóng đá Kỹ thuật – Lớp K02 Đang Diễn Ra',
    description: 'Lớp đã khai giảng thành công với đủ học viên tối thiểu (3/10 HV), hiện vẫn còn chỗ trống cho học viên mới đăng ký.',
    coachName: 'HLV Trần Quang Hải',
    coachBio: 'Chứng chỉ HLV Futsal AFC Level 1 · 6 năm đào tạo CLB phong trào',
    instructors: [
      { fullName: 'HLV Trần Quang Hải', role: 'PRIMARY', bio: 'Chứng chỉ HLV Futsal AFC Level 1 · 6 năm đào tạo CLB phong trào', phone: '0908222001', email: 'hai.hlv@playcourt.vn' },
      { fullName: 'HLV Phụ Võ Quốc Khánh', role: 'ASSISTANT', bio: 'Chuyên rèn thể lực, phản xạ và kỹ năng dứt điểm', phone: '0908222002', email: 'khanh.assistant@playcourt.vn' }
    ],
    level: 'ALL',
    scheduleText: 'Thứ 3 – Thứ 5 · 19:00 – 20:30',
    totalSessions: 10,
    startDate: addDaysFromToday(-5),
    endDate: addDaysFromToday(25),
    minStudents: 3,
    maxStudents: 10,
    feeVnd: 1350000,
    status: 'IN_PROGRESS',
    createdBy: '01JU0020',
    createdAt: new Date(Date.now() - 15 * 86400000),
    updatedAt: new Date(Date.now() - 5 * 86400000)
  }
]);

upsertMany('course_enrollments', [
  {
    _id: 'CENR-SEED-01',
    courseId: 'COURSE-2026-BM-01',
    facilityId: 'FAC01',
    userId: '01JU0004',
    studentName: 'Phạm Minh Dũng',
    studentPhone: '0901000004',
    studentEmail: 'dung@example.com',
    note: 'Muốn học chỉnh bộ chân và phông cuối sân',
    feeVnd: 1200000,
    paidVnd: 1200000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'COURSE-FEE-SEED01',
    paymentStatus: 'PAID',
    status: 'ENROLLED',
    enrolledAt: new Date(),
    updatedAt: new Date()
  },
  {
    _id: 'CENR-DONE-FB-01',
    courseId: 'COURSE-2026-FB-DONE',
    facilityId: 'FAC02',
    userId: '01JU0001',
    studentName: 'Nguyễn Văn An',
    studentPhone: '0901000001',
    studentEmail: 'an@example.com',
    note: 'Hoàn thành 10/10 buổi, cải thiện rõ khả năng đỡ bóng bước 1',
    feeVnd: 1300000,
    paidVnd: 1300000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'COURSE-FEE-DONEFB01',
    paymentStatus: 'PAID',
    status: 'COMPLETED',
    enrolledAt: new Date(Date.now() - 50 * 86400000),
    updatedAt: new Date(Date.now() - 14 * 86400000)
  },
  {
    _id: 'CENR-DONE-FB-02',
    courseId: 'COURSE-2026-FB-DONE',
    facilityId: 'FAC02',
    userId: '01JU0002',
    studentName: 'Trần Thị Bình',
    studentPhone: '0901000002',
    studentEmail: 'binh@example.com',
    note: 'Hoàn thành khóa K01',
    feeVnd: 1300000,
    paidVnd: 1300000,
    paymentMethod: 'MOMO',
    paymentRef: 'COURSE-FEE-DONEFB02',
    paymentStatus: 'PAID',
    status: 'COMPLETED',
    enrolledAt: new Date(Date.now() - 49 * 86400000),
    updatedAt: new Date(Date.now() - 14 * 86400000)
  },
  {
    _id: 'CENR-DONE-FB-03',
    courseId: 'COURSE-2026-FB-DONE',
    facilityId: 'FAC02',
    userId: '01JU0003',
    studentName: 'Lê Hoàng Cường',
    studentPhone: '0901000003',
    studentEmail: 'cuong@example.com',
    note: 'Hoàn thành khóa K01',
    feeVnd: 1300000,
    paidVnd: 1300000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'COURSE-FEE-DONEFB03',
    paymentStatus: 'PAID',
    status: 'COMPLETED',
    enrolledAt: new Date(Date.now() - 48 * 86400000),
    updatedAt: new Date(Date.now() - 14 * 86400000)
  },
  {
    _id: 'CENR-DONE-BM-01',
    courseId: 'COURSE-2026-BM-DONE',
    facilityId: 'FAC01',
    userId: '01JU0004',
    studentName: 'Phạm Minh Dũng',
    studentPhone: '0901000004',
    studentEmail: 'dung@example.com',
    note: 'Hoàn thành 12/12 buổi cầu lông đôi',
    feeVnd: 1400000,
    paidVnd: 1400000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'COURSE-FEE-DONEBM01',
    paymentStatus: 'PAID',
    status: 'COMPLETED',
    enrolledAt: new Date(Date.now() - 54 * 86400000),
    updatedAt: new Date(Date.now() - 17 * 86400000)
  },
  {
    _id: 'CENR-DONE-BM-02',
    courseId: 'COURSE-2026-BM-DONE',
    facilityId: 'FAC01',
    userId: '01JU0005',
    studentName: 'Hoàng Thảo Em',
    studentPhone: '0901000005',
    studentEmail: 'em@example.com',
    note: 'Hoàn thành khóa đánh đôi K01',
    feeVnd: 1400000,
    paidVnd: 1400000,
    paymentMethod: 'MOMO',
    paymentRef: 'COURSE-FEE-DONEBM02',
    paymentStatus: 'PAID',
    status: 'COMPLETED',
    enrolledAt: new Date(Date.now() - 53 * 86400000),
    updatedAt: new Date(Date.now() - 17 * 86400000)
  },
  {
    _id: 'CENR-MID-FB-01',
    courseId: 'COURSE-2026-FB-MID',
    facilityId: 'FAC01',
    userId: '01JU0002',
    studentName: 'Trần Thị Bình',
    studentPhone: '0901000002',
    studentEmail: 'binh@example.com',
    note: 'Học viên khai giảng từ buổi 1',
    feeVnd: 1350000,
    paidVnd: 1350000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'COURSE-FEE-MIDFB01',
    paymentStatus: 'PAID',
    status: 'ENROLLED',
    enrolledAt: new Date(Date.now() - 10 * 86400000),
    updatedAt: new Date(Date.now() - 10 * 86400000)
  },
  {
    _id: 'CENR-MID-FB-02',
    courseId: 'COURSE-2026-FB-MID',
    facilityId: 'FAC01',
    userId: '01JU0003',
    studentName: 'Lê Hoàng Cường',
    studentPhone: '0901000003',
    studentEmail: 'cuong@example.com',
    note: 'Học viên khai giảng từ buổi 1',
    feeVnd: 1350000,
    paidVnd: 1350000,
    paymentMethod: 'TRANSFER',
    paymentRef: 'COURSE-FEE-MIDFB02',
    paymentStatus: 'PAID',
    status: 'ENROLLED',
    enrolledAt: new Date(Date.now() - 9 * 86400000),
    updatedAt: new Date(Date.now() - 9 * 86400000)
  },
  {
    _id: 'CENR-MID-FB-03',
    courseId: 'COURSE-2026-FB-MID',
    facilityId: 'FAC01',
    userId: '01JU0004',
    studentName: 'Phạm Minh Dũng',
    studentPhone: '0901000004',
    studentEmail: 'dung@example.com',
    note: 'Học viên khai giảng từ buổi 1',
    feeVnd: 1350000,
    paidVnd: 1350000,
    paymentMethod: 'MOMO',
    paymentRef: 'COURSE-FEE-MIDFB03',
    paymentStatus: 'PAID',
    status: 'ENROLLED',
    enrolledAt: new Date(Date.now() - 8 * 86400000),
    updatedAt: new Date(Date.now() - 8 * 86400000)
  }
]);

// Đồng bộ lại ratingAvg và ratingCount cho facilities và courts từ collection reviews hiện có
if (typeof sb.getCollection('reviews').find === 'function') {
  const courtReviews = sb.getCollection('reviews').find({
    $or: [{ targetType: { $exists: false } }, { targetType: null }, { targetType: 'COURT' }]
  }).toArray();
  const facStats = {};
  const courtStats = {};
  courtReviews.forEach(r => {
    if (typeof r.rating !== 'number' || r.rating < 1 || r.rating > 5) return;
    if (r.facilityId) {
      if (!facStats[r.facilityId]) facStats[r.facilityId] = { sum: 0, count: 0 };
      facStats[r.facilityId].sum += r.rating;
      facStats[r.facilityId].count += 1;
    }
    if (r.courtId) {
      if (!courtStats[r.courtId]) courtStats[r.courtId] = { sum: 0, count: 0 };
      courtStats[r.courtId].sum += r.rating;
      courtStats[r.courtId].count += 1;
    }
  });
  Object.keys(facStats).forEach(fid => {
    const s = facStats[fid];
    sb.getCollection('facilities').updateOne(
      { _id: fid },
      { $set: { ratingAvg: Math.round((s.sum / s.count) * 100) / 100, ratingCount: s.count } }
    );
  });
  Object.keys(courtStats).forEach(cid => {
    const s = courtStats[cid];
    sb.getCollection('courts').updateOne(
      { _id: cid },
      { $set: { ratingAvg: Math.round((s.sum / s.count) * 100) / 100, ratingCount: s.count } }
    );
  });
}

print('=== Hoàn tất nạp dữ liệu mẫu MongoDB ===');
