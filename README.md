# Hệ thống Quản lý Sân Thể thao & Đặt lịch (HUIT Sports)

Đồ án môn học **Các Hệ Cơ Sở Dữ Liệu NoSQL** – Trường Đại học Công Thương TP.HCM (HUIT).  
Hệ thống áp dụng kiến trúc **Polyglot Persistence** kết hợp đồng thời 4 hệ quản trị CSDL NoSQL (**MongoDB**, **Apache Cassandra**, **Neo4j**, **Redis**) trên nền tảng **Spring Boot 4.1 (Java 21)**.

---

## 1. Tiến độ Triển khai Hiện tại (Nhánh `main`)

| Thành viên | Phạm vi phụ trách | Trạng thái | Ghi chú chi tiết |
| :--- | :--- | :---: | :--- |
| **Nền tảng dùng chung** | Docker 4 CSDL, toàn bộ Models/Repositories, 4 Lua Scripts, `RedisStreamPublisher`, `SseHub`, Google OAuth mẫu, Facility API mẫu, 3 cổng giao diện (`/`, `/admin`, `/login`) | **Hoàn thành (100%)** | Sẵn sàng cho cả nhóm chạy ngay |
| **Thành viên A** *(Trưởng nhóm)* | **Lõi Đặt Sân, Thanh Toán, Quầy POS & Worker Nền** (`UC09 – UC15`, `BookingBackgroundWorker`, SSE realtime, Frontend `module2` & POS `module4`) | **Hoàn thành (100%)** | Đã gộp vào `main`, **23/23 unit test pass** (bao gồm test 50 luồng LWT NFR01 & fallback Redis NFR05) |
| **Thành viên B** | Tài khoản, Danh mục, Quản trị Cơ sở/Giá/Chính sách versioned & Audit Log (`UC01 – UC07, UC21 – UC23, UC25 – UC26`) | Đang triển khai | Làm trên nhánh `feature/member-b-account-catalog` |
| **Thành viên C** | Mạng xã hội Neo4j, Tìm kiếm `2dsphere`, Bảo trì & Thống kê (`UC08, UC16 – UC20, UC24`, Stream `cg-neo4j`, `cg-stats`) | Đang triển khai | Làm trên nhánh `feature/member-c-community-stats` |

---

## 2. Các Tính năng & API Đã Triển khai

### 2.1. Hạ tầng & Luồng mẫu
| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/api/v1/system/health` | Kiểm tra trạng thái kết nối đồng thời cả 4 hệ CSDL NoSQL |
| `POST` | `/api/v1/auth/google` | Đăng nhập Google OAuth 2.0 đồng bộ MongoDB `users`, Neo4j `Player` & Cassandra `audit_by_day_type` |
| `GET` | `/api/v1/facilities` | Lấy danh sách cơ sở thể thao đang hoạt động |
| `GET` | `/api/v1/facilities/{id}` | Xem chi tiết cơ sở kèm danh sách sân con |
| `GET` | `/api/v1/sse/schedule?facilityId=` | Kênh Server-Sent Events (SSE) đẩy cập nhật màu khung giờ (`HELD` / `BOOKED` / `FREE`) theo thời gian thực |
| `GET` | `/api/v1/sse/me?userId=` | Kênh SSE nhận thông báo cá nhân (cảnh báo Waitlist có chỗ trống ngay lập tức) |

### 2.2. Module 2 – Lõi Đặt Sân, Thanh Toán & Quầy POS (Thành viên A – UC09 đến UC15)
| Mã UC | Method & Endpoint | CSDL NoSQL & Kỹ thuật đã triển khai |
| :--- | :--- | :--- |
| **UC09** | `GET /api/v1/courts/{id}/schedule?day=YYYY-MM-DD` | Cache Redis Hash `sb:cache:sched:<fac>:<day>` (TTL 60s), truy vấn 1 phân vùng Cassandra `slot_state_by_court_day`, tính giá theo `price_rules` & `HOLIDAY`/`WEEKEND`/`WEEKDAY` (MongoDB), phủ trạng thái `HELD` từ `sb:hold:...`, tự fallback Cassandra khi Redis tắt (**NFR05**). |
| **UC10** | `POST /api/v1/holds`<br>`DELETE /api/v1/holds/{holdId}` | Chống spam bằng `rate_limit.lua` (`sb:rl:hold:<userId>`), giữ nguyên tử toàn bộ khung giờ bằng `hold_slots.lua` (`409` nếu trùng), lưu phiên `sb:holdses:<holdId>`, đẩy hạn 5 phút vào ZSET `sb:q:holdexp`, tạo đơn `HELD` (MongoDB), giải phóng bằng `release_hold.lua` và bắn SSE realtime. |
| **UC11** | `POST /api/v1/bookings`<br>`POST /api/v1/payments`<br>`GET /api/v1/bookings/me`<br>`GET /api/v1/bookings/{id}` | Khóa chống lặp `sb:idem:pay:<key>`, chốt khung giờ bằng **Cassandra LWT** (`INSERT ... IF NOT EXISTS`), tự **rollback + tự ghi giao dịch hoàn tiền (`REFUND`)** nếu LWT fail giữa chừng, ghi `booking_history_by_user`, `booking_events_by_booking`, `payments_by_booking`, `payments_by_facility_day`, đẩy `sb:q:noshow`, phát `BookingConfirmed` vào `sb:stream:events` và bắn SSE `SLOT_BOOKED`. |
| **UC12** | `POST /api/v1/bookings/{id}/cancel`<br>`POST /api/v1/bookings/{id}/reschedule` | Tính hoàn cọc theo bản chụp `bookings.policySnapshot.cancelTiers` (**NFR12**), trả khung bằng Cassandra LWT (`DELETE ... IF booking_id = ?`), đổi lịch chốt khung mới trước rồi mới nhả khung cũ, phát `BookingCanceled` & `SlotReleased`, tự động gọi `ZPOPMIN` thông báo người đầu Waitlist. |
| **UC13** | `POST /api/v1/courts/{id}/waitlist` | Lưu hàng đợi ưu tiên FIFO trên Redis ZSET `sb:wait:{<court>:<day>}:<HH:mm>` (`score = epochMillis`). Khi khung trống, tự động lưu `notifications` (MongoDB) và bắn SSE `waitlist-available`. |
| **UC14** | `POST /api/v1/staff/bookings/{id}/check-in`<br>`POST /api/v1/staff/bookings/{id}/no-show` | Check-in tại quầy POS, tự thu tiền còn thiếu (`BALANCE`) vào Cassandra `payments_*`, gỡ đơn khỏi `sb:q:noshow`; hoặc đánh dấu `NO_SHOW` trong **MongoDB Transaction**. |
| **UC15** | `POST /api/v1/staff/bookings` | Nhân viên tạo đơn đặt hộ khách vãng lai tại quầy (`isWalkIn = true`, `source = COUNTER`), chốt trực tiếp qua Cassandra LWT. |
| **Worker nền** | `BookingBackgroundWorker` (`@Scheduled`) | 3 job tự động: (1) quét `sb:q:holdexp` bằng `pop_due.lua` chuyển đơn quá 5 phút sang `EXPIRED`; (2) quét `sb:q:noshow` dùng **MongoDB Transaction** (`mongoTransactionManager`) chuyển sang `NO_SHOW` + tăng `users.noShowCount` & bật hạn chế đặt sân khi chạm ngưỡng; (3) Consumer `cg-cache` đọc `sb:stream:events` xóa cache `sb:cache:sched:<fac>:<day>`. |

---

## 3. Các Cổng Giao diện Chính

| Phân hệ | Đường dẫn (URL) | Đối tượng sử dụng | Mô tả chức năng |
| :--- | :--- | :--- | :--- |
| **Cổng Khách hàng** | [http://localhost:8080/](http://localhost:8080/) | Khách hàng (`CUSTOMER`) | Tìm kiếm sân, lưới 17 khung giờ (nối API + SSE realtime), giữ chỗ 5 phút, hóa đơn checkout động, quản lý đơn (Hủy/Đổi lịch), danh sách chờ Waitlist. |
| **Cổng Quản trị** | [http://localhost:8080/admin](http://localhost:8080/admin) | `ADMIN`, `STAFF`, `OWNER` | Quầy trực sân POS (đặt hộ walk-in, check-in, thu tiền còn thiếu, xử lý No-Show), thống kê doanh thu & quản lý sân/giá. |
| **Trang Đăng nhập** | [http://localhost:8080/login](http://localhost:8080/login) | Mọi người dùng | Đăng nhập Google OAuth 2.0 với tự động đồng bộ 3 CSDL và phân quyền. |

---

## 4. Hướng dẫn Chạy Dự án & Kiểm thử

### 4.1. Khởi động 4 hệ CSDL NoSQL (Docker Compose)
Mở **Docker Desktop**, sau đó chạy tại thư mục gốc dự án:
```powershell
docker compose up -d
docker compose ps
```
> Đợi khoảng **60 – 90 giây** lần đầu để `sb-mongo`, `sb-cassandra`, `sb-neo4j`, `sb-redis` đều báo `healthy`.

### 4.2. Chạy ứng dụng Spring Boot
```powershell
.\mvnw.cmd spring-boot:run
```
Kiểm tra sức khỏe 4 CSDL tại: [http://localhost:8080/api/v1/system/health](http://localhost:8080/api/v1/system/health)

### 4.3. Chạy bộ Unit Test (không cần bật Docker)
```powershell
.\mvnw.cmd test "-Dtest=BookingServiceImplTest,BookingBackgroundWorkerTest"
```
Bộ test gồm **23 test case** phủ đầy đủ:
- Lưới 17 khung giờ (4 trạng thái + giá cao điểm/thấp điểm) & fallback khi Redis tắt (**NFR05**).
- Giữ chỗ nguyên tử Lua (`409` xung đột, `429` rate limit, `403` hủy trái phép).
- Chốt LWT + rollback + tự động hoàn tiền `REFUND` khi khung sau trùng + chống lặp `idempotencyKey`.
- Kiểm thử đồng thời **50 luồng song song** tranh chấp 1 khung giờ (đúng **1 đơn thành công / 49 đơn nhận `SLOT_ALREADY_BOOKED`** – **NFR01**).
- Hủy hoàn cọc 100%/50% theo `policySnapshot` (**NFR12**), đổi lịch, Waitlist, Check-in POS.
- 3 job của `BookingBackgroundWorker` (hết hạn giữ chỗ, No-Show trong MongoDB Transaction bật hạn chế tài khoản ở ngưỡng 3, và Stream Consumer `cg-cache`).

---

## 5. Cấu trúc Thư mục Dự án

```text
sportsbooking/
├── docs/                               # Tài liệu phân công & hướng dẫn chi tiết
│   ├── PHAN_CONG_NHIEM_VU_CHI_TIET.md  # Phân công 26 UC cho 3 thành viên A, B, C
│   ├── HUONG_DAN_DANG_NHAP_DANG_XUAT.md
│   ├── HUONG_DAN_TRIEN_KHAI.md
│   └── UI_DESIGN_GUIDE_STITCH.md
├── sports-booking-db/                  # Script DDL, Cypher, Lua & Docker 4 CSDL
│   ├── cassandra/                      # 01-schema.cql (9 bảng), 02-seed.cql
│   ├── mongo/                          # 01-init.js ($jsonSchema, 2dsphere), 02-seed.js
│   ├── neo4j/                          # 01-schema.cypher, 02-seed.cypher
│   └── redis/                          # 4 Lua Scripts (hold_slots, release_hold, rate_limit, pop_due)
├── src/main/java/com/huit/sportsbooking/
│   ├── common/                         # ApiResponse, AppException, IdGenerator, RedisStreamPublisher, SseHub, UserContext
│   ├── config/                         # MongoConfig (MongoTransactionManager), RedisConfig (4 Lua beans)
│   ├── controller/api/                 # AuthApiController, FacilityApiController, BookingApiController, PaymentApiController, SseApiController
│   ├── dto/                            # account/, facility/, booking/
│   ├── model/                          # enums/, mongo/, cassandra/, neo4j/, redis/
│   ├── repository/                     # mongo/, cassandra/ (SlotState, BookingHistory, BookingEvent, Payment DAOs), neo4j/, redis/
│   ├── service/                        # account/, catalog/, booking/ (BookingServiceImpl), community/, stats/
│   └── worker/                         # BookingBackgroundWorker (HoldExp, NoShow TX, cg-cache)
├── src/main/resources/
│   ├── application.yml
│   ├── static/js/                      # core.js, admin-core.js, module1..4
│   └── templates/                      # index.html, admin/, auth/, customer/, community/
└── src/test/java/com/huit/sportsbooking/
    ├── service/booking/BookingServiceImplTest.java
    └── worker/BookingBackgroundWorkerTest.java
```

---

## 6. Thông tin Kết nối & Giám sát 4 Hệ CSDL NoSQL

| Hệ CSDL | Địa chỉ kết nối | Tài khoản / Keyspace | Thành phần dữ liệu trọng tâm |
| :--- | :--- | :--- | :--- |
| **MongoDB** | `mongodb://localhost:27018/sports_booking?directConnection=true` | DB: `sports_booking` (Replica Set `rs0`) | `users`, `facilities` (`2dsphere`), `courts`, `price_rules`, `policies`, `bookings`, `notifications`, `categories` |
| **Cassandra** | `localhost:9042` | Keyspace: `sports_booking` | `slot_state_by_court_day` (LWT), `booking_history_by_user`, `booking_events_by_booking`, `payments_by_booking`, `payments_by_facility_day`, `audit_by_day_type` |
| **Neo4j** | Browser: [http://localhost:7474](http://localhost:7474)<br>Bolt: `bolt://localhost:7687` | User: `neo4j`<br>Pass: `sbneo4j2026` | Nodes `Player`, `Sport`, `Facility`, `Court`, `Match`; quan hệ `FRIEND`, `BOOKED`, `JOINED` |
| **Redis** | `localhost:6379` | Không mật khẩu | `sb:hold:{<court>:<day>}:<HH:mm>`, `sb:holdses:<holdId>`, `sb:q:holdexp`, `sb:q:noshow`, `sb:wait:{<court>:<day>}:<HH:mm>`, `sb:cache:sched:<fac>:<day>`, `sb:idem:pay:<key>`, `sb:stream:events` |

### Lệnh kiểm tra nhanh qua Docker CLI
```powershell
# MongoDB: xem đơn đặt sân mới nhất
docker exec -i sb-mongo mongosh sports_booking --quiet --eval "db.bookings.find({}, {code:1, courtId:1, bookingDate:1, slotStarts:1, status:1}).sort({createdAt:-1}).limit(5)"

# Cassandra: xem các khung giờ đang bị chiếm (LWT)
docker exec -i sb-cassandra cqlsh -e "SELECT court_id, day, slot_start, status, booking_id FROM sports_booking.slot_state_by_court_day LIMIT 10;"

# Redis: xem các khóa nghiệp vụ đang hoạt động
docker exec -i sb-redis redis-cli KEYS "sb:*"

# Neo4j: xem danh sách người chơi
docker exec -i sb-neo4j cypher-shell -u neo4j -p sbneo4j2026 "MATCH (p:Player) RETURN p.id, p.name LIMIT 10;"
```

---

## 7. Tài khoản Mẫu (Seed Data)

- **Khách hàng (`CUSTOMER`):** `an@example.com` (`01JU0001` – mặc định khi test dev qua `UserContext`)
- **Nhân viên trực sân (`STAFF`):** `staff@example.com` (`01JU0010`, SĐT `0901000010`)
- **Chủ cơ sở thể thao (`OWNER`):** `owner@example.com` (`01JU0020`, SĐT `0901000020`)
- **Quản trị viên (`ADMIN`):** `admin@example.com` (`01JU0099`, SĐT `0901000099`)
