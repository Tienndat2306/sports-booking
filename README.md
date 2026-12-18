# Hệ thống Quản lý Sân Thể thao & Đặt lịch (HUIT Sports)

Đồ án môn học **Các Hệ Cơ Sở Dữ Liệu NoSQL** – Trường Đại học Công Thương TP.HCM (HUIT).
Hệ thống áp dụng kiến trúc **Polyglot Persistence** kết hợp đồng thời 4 hệ quản trị CSDL NoSQL (**MongoDB**, **Apache Cassandra**, **Neo4j**, **Redis**) trên nền tảng **Spring Boot 4.1 (Java 21)**.

---

## 1. Tiến độ Triển khai Hiện tại (Nhánh `main`)

| Thành viên                                  | Phạm vi phụ trách                                                                                                                                                                                                                                     |         Trạng thái         | Ghi chú chi tiết                                                                                                                                          |
| :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Nền tảng dùng chung**              | Docker 4 CSDL, toàn bộ Models/Repositories, 4 Lua Scripts, `RedisStreamPublisher`, `SseHub`, Google OAuth mẫu, Facility API mẫu, 3 cổng giao diện (`/`, `/admin`, `/login`)                                                              | **Hoàn thành (100%)** | Sẵn sàng cho cả nhóm chạy ngay                                                                                                                         |
| **Thành viên A** *(Trưởng nhóm)* | **Lõi Đặt Sân, Thanh Toán, Quầy POS & Worker Nền** (`UC09 – UC15`, `BookingBackgroundWorker`, SSE realtime, Frontend `module2` & POS `module4`)                                                                                    | **Hoàn thành (100%)** | Đã gộp vào `main`, **23/23 unit test pass** (bao gồm test 50 luồng LWT NFR01 & fallback Redis NFR05)                                          |
| **Thành viên B**                      | Tài khoản, Danh mục, Quản trị Cơ sở/Giá/Chính sách versioned & Audit Log (`UC01 – UC07, UC21 – UC23, UC25 – UC26`)                                                                                                                        | **Hoàn thành (100%)** | Đã gộp từ nhánh `duyen` (**171/171 unit test pass** + 6 IT + test FE)                                                                          |
| **Thành viên C**                      | Mạng xã hội Neo4j, Tìm kiếm `2dsphere`, Bảo trì & Thống kê (`UC08, UC16 – UC20, UC24`, Stream `cg-neo4j`, `cg-stats`)                                                                                                                  | **Hoàn thành (100%)** | Đã gộp từ `feature/member-c-community-stats`, bổ sung phần còn thiếu (rating, maintenance LWT, `UserUpdated` $\rightarrow$ Neo4j) & unit test |
| **Mở rộng & Hoàn thiện Hệ thống** | Sân ghép 7 người (`FOOTBALL7`), Giải đấu, Khóa học, Khóa lịch sự kiện (`EVENT_LOCKED`), Mạng lưới bạn bè 2 chiều & Theo dõi, Hộp thư thông báo, Doanh thu 3 nguồn + CSV, VietQR động, 3 giao diện (Sáng/Tối/Giấy ấm) | **Hoàn thành (100%)** | Toàn bộ hệ thống đạt **256/256 test pass (`BUILD SUCCESS`)**, bỏ hoàn toàn popup trình duyệt mặc định                                 |

---

## 2. Các Tính năng & API Đã Triển khai

### 2.1. Hạ tầng & Luồng mẫu

| Method             | Endpoint                                                 | Mô tả                                                                                                                                                                 |
| :----------------- | :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`            | `/api/v1/system/health`                                | Kiểm tra trạng thái kết nối đồng thời cả 4 hệ CSDL NoSQL                                                                                                      |
| `POST`           | `/api/v1/auth/google`, `/login`, `/register`       | Đăng nhập Google ID Token / Tài khoản mật khẩu, cấp phiên Bearer trên Redis, đồng bộ MongoDB `users`, Neo4j `Player` & Cassandra `audit_by_day_type` |
| `GET`            | `/api/v1/facilities`                                   | Lấy danh sách & tìm kiếm cơ sở thể thao đang hoạt động (`2dsphere`, môn, quận, giá)                                                                     |
| `GET`            | `/api/v1/facilities/{id}`                              | Xem chi tiết cơ sở kèm danh sách sân con                                                                                                                          |
| `GET`            | `/api/v1/sse/schedule?facilityId=`                     | Kênh Server-Sent Events (SSE) đẩy cập nhật màu khung giờ (`HELD` / `BOOKED` / `FREE`) theo thời gian thực                                                |
| `GET`            | `/api/v1/sse/me`                                       | Kênh SSE nhận thông báo cá nhân thời gian thực (Waitlist, kèo giao lưu, lời mời kết bạn, theo dõi đăng kèo mới, giải đấu, khóa học, bảo trì)  |
| `GET` / `POST` | `/api/v1/notifications`, `/{id}/read`, `/read-all` | Hộp thư & chuông thông báo thật đọc từ MongoDB `notifications` (TTL 90 ngày), đếm số chưa đọc và đánh dấu đã đọc                              |

### 2.2. Module 2 – Lõi Đặt Sân, Thanh Toán & Quầy POS (Thành viên A – UC09 đến UC15)

| Mã UC                | Method & Endpoint                                                                                | CSDL NoSQL & Kỹ thuật đã triển khai                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :-------------------- | :----------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **UC09**        | `GET /api/v1/courts/{id}/schedule?day=YYYY-MM-DD`                                              | Cache Redis Hash `sb:cache:sched:<fac>:<day>` (TTL 60s), truy vấn 1 phân vùng Cassandra `slot_state_by_court_day`, tính giá theo `price_rules` & `HOLIDAY`/`WEEKEND`/`WEEKDAY` (MongoDB), phủ trạng thái `HELD` từ `sb:hold:...`, tự fallback Cassandra khi Redis tắt (**NFR05**).                                                                                                                                       |
| **UC10**        | `POST /api/v1/holdsDELETE /api/v1/holds/{holdId}`                                              | Chống spam bằng `rate_limit.lua` (`sb:rl:hold:<userId>`), giữ nguyên tử toàn bộ khung giờ bằng `hold_slots.lua` (`409` nếu trùng), lưu phiên `sb:holdses:<holdId>`, đẩy hạn 5 phút vào ZSET `sb:q:holdexp`, tạo đơn `HELD` (MongoDB), giải phóng bằng `release_hold.lua` và bắn SSE realtime.                                                                                                                   |
| **UC11**        | `POST /api/v1/bookingsPOST /api/v1/payments``GET /api/v1/bookings/meGET /api/v1/bookings/{id}` | Khóa chống lặp `sb:idem:pay:<key>`, chốt khung giờ bằng **Cassandra LWT** (`INSERT ... IF NOT EXISTS`), tự **rollback + tự ghi giao dịch hoàn tiền (`REFUND`)** nếu LWT fail giữa chừng, ghi `booking_history_by_user`, `booking_events_by_booking`, `payments_by_booking`, `payments_by_facility_day`, đẩy `sb:q:noshow`, phát `BookingConfirmed` vào `sb:stream:events` và bắn SSE `SLOT_BOOKED`. |
| **UC12**        | `POST /api/v1/bookings/{id}/cancelPOST /api/v1/bookings/{id}/reschedule`                       | Tính hoàn cọc theo bản chụp `bookings.policySnapshot.cancelTiers` (**NFR12**), trả khung bằng Cassandra LWT (`DELETE ... IF booking_id = ?`), đổi lịch chốt khung mới trước rồi mới nhả khung cũ, phát `BookingCanceled` & `SlotReleased`, tự động gọi `ZPOPMIN` thông báo người đầu Waitlist.                                                                                                               |
| **UC13**        | `POST /api/v1/courts/{id}/waitlist`                                                            | Lưu hàng đợi ưu tiên FIFO trên Redis ZSET `sb:wait:{<court>:<day>}:<HH:mm>` (`score = epochMillis`). Khi khung trống, tự động lưu `notifications` (MongoDB) và bắn SSE `waitlist-available`.                                                                                                                                                                                                                                        |
| **UC14**        | `POST /api/v1/staff/bookings/{id}/check-inPOST /api/v1/staff/bookings/{id}/no-show`            | Check-in tại quầy POS, tự thu tiền còn thiếu (`BALANCE`) vào Cassandra `payments_*`, gỡ đơn khỏi `sb:q:noshow`; hoặc đánh dấu `NO_SHOW` trong **MongoDB Transaction**.                                                                                                                                                                                                                                                       |
| **UC15**        | `POST /api/v1/staff/bookings`                                                                  | Nhân viên tạo đơn đặt hộ khách vãng lai tại quầy (`isWalkIn = true`, `source = COUNTER`), chốt trực tiếp qua Cassandra LWT.                                                                                                                                                                                                                                                                                                            |
| **Worker nền** | `BookingBackgroundWorker` & `ProgramLifecycleWorker` (`@Scheduled`)                        | (1) Quét `sb:q:holdexp` chuyển đơn quá 5 phút sang `EXPIRED`; (2) Quét `sb:q:noshow` bằng **MongoDB Transaction** tăng `noShowCount`; (3) Consumer `cg-cache` xóa cache lịch; (4) `ProgramLifecycleWorker` tự động hủy & hoàn phí các giải đấu/khóa học không đủ số đội/học viên tối thiểu trước ngày khai mạc/khai giảng và tự khai giảng lớp đủ sĩ số.                                  |

### 2.3. Nâng cấp Mở rộng (Sân 7 ghép, Giải đấu, Khóa học, Mạng xã hội & Thống kê hợp nhất)

| Phân hệ                                      | Method & Endpoint                                                                                                                                                                                           | Nghiệp vụ & Cơ chế kỹ thuật                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :--------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sân 7 ghép & Khóa sự kiện**       | `POST /api/v1/holds`, `GET /api/v1/courts/{id}/schedule`                                                                                                                                                | Ghép 3 sân 5 thành 1 sân 7 (`courts.childCourtIds`): giữ chỗ nguyên tử đồng thời sân cha + 3 sân con bằng Redis Lua & chốt Cassandra LWT (tự rollback nếu 1 sân con trùng). `ProgramScheduleBlocker` tự động phủ trạng thái `EVENT_LOCKED` và chặn đặt sân trùng giờ Khóa học / Giải đấu.                                                                                                                                                |
| **Giải đấu thể thao**                | `GET /api/v1/tournaments`, `/mine`, `/{id}POST /api/v1/tournaments/{id}/register`, `/withdrawPOST /api/v1/owner/tournaments/**`                                                                     | Chủ sân mở giải có số đội tối thiểu (`minTeams`), số người tối thiểu/đội, lệ phí (`TOURNAMENT_FEE` ghi Cassandra) và cơ cấu thưởng Top 1–2–3. Đăng ký đội hỗ trợ thêm nhanh từ danh sách bạn bè; chủ sân duyệt/từ chối/công bố Top 1–2–3. Chặn khai mạc và tự động hủy + hoàn 100% lệ phí nếu thiếu đội trước ngày khai mạc.                                                                                   |
| **Khóa học thể thao**                 | `GET /api/v1/courses`, `/mine`, `/{id}POST /api/v1/courses/{id}/enroll`, `/cancelPOST /api/v1/owner/courses/**`                                                                                     | Gộp chung môn Bóng đá (`FOOTBALL`) cùng Cầu lông, Bóng chuyền; ràng buộc **1 giáo viên chính + tối đa 1 giáo viên phụ**. Công khai Hotline cơ sở để tư vấn trước, tự động **mở khóa SĐT/Email giáo viên sau khi ghi danh**. Cho phép **đăng ký học giữa chừng** khi lớp đã khai giảng (`IN_PROGRESS`) mà còn chỗ trống; tự hủy & hoàn học phí nếu thiếu `minStudents` trước ngày khai giảng. |
| **Ghép kèo & Mạng xã hội 2 chiều** | `GET /api/v1/matches?followingOnly=trueGET /api/v1/social/network`, `/api/v1/players/searchPOST/DELETE /api/v1/friends/{id}`, `/{id}/accept`, `/{id}/rejectPOST/DELETE /api/v1/players/{id}/follow` | Chọn ngày + nối khung giờ 30 phút linh hoạt; kiểm soát sĩ số theo sức chứa sân + danh sách thành viên đi cùng; chủ kèo duyệt/từ chối và mở khóa SĐT sau khi duyệt. **Lời mời kết bạn 2 chiều** (`[:FRIEND_REQUEST]` → `[:FRIEND]` mới mở SĐT đầy đủ); **Theo dõi** (`[:FOLLOWS]`) nhận thông báo realtime khi họ đăng kèo mới và lọc nhanh kèo từ bạn bè/người theo dõi.                               |
| **Đánh giá mở rộng**                | `GET/POST /api/v1/courses/{id}/reviewsPOST /api/v1/matches/{id}/reviews`, `GET /api/v1/players/{id}/reputation`                                                                                         | Học viên đã hoàn thành đánh giá 1–5 sao cho Khóa học & Giáo viên (tự cập nhật `ratingAvg`/`ratingCount`); thành viên cùng kèo đánh giá độ uy tín lẫn nhau.                                                                                                                                                                                                                                                                                          |
| **Doanh thu hợp nhất & VietQR**        | `GET /api/v1/owner/stats/unified-revenue?facilityId=&month=`                                                                                                                                              | Tổng hợp doanh thu từ 3 nguồn (**Đặt sân · Lệ phí giải đấu · Học phí khóa học**), hiển thị tỷ trọng trên Dashboard và xuất báo cáo **CSV** (UTF-8 BOM). Tích hợp **mã VietQR động** kèm số tiền & nội dung chuyển khoản tự động cho cả Đặt sân, Giải đấu và Khóa học.                                                                                                                                          |

---

## 3. Các Cổng Giao diện Chính

**Lưu ý giao diện:** xem [quy chuẩn giao diện](docs/UI_DESIGN_GUIDE_STITCH.md). Sau khi khởi động ứng dụng, bạn có thể truy cập 3 phân hệ độc lập:

| Phân hệ                    | Đường dẫn (URL)                                       | Đối tượng sử dụng         | Mô tả chức năng                                                                                                                                                                                                                                                                                                                          |
| :--------------------------- | :-------------------------------------------------------- | :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cổng Khách hàng** | [http://localhost:8080/](http://localhost:8080/)           | Khách hàng (`CUSTOMER`)     | Tìm kiếm sân, lưới khung giờ (nối API + SSE realtime + khóa `EVENT_LOCKED`), giữ chỗ 5 phút, VietQR động, quản lý đơn (Hủy/Đổi lịch), Waitlist, Ghép kèo & Bạn bè/Theo dõi, Giải đấu, Khóa học, Chuông thông báo thật và 3 sắc thái giao diện (Sáng · Tối · Giấy ấm) trong Hồ sơ cá nhân. |
| **Cổng Quản trị**   | [http://localhost:8080/admin](http://localhost:8080/admin) | `ADMIN`, `STAFF`, `OWNER` | Quầy trực sân POS (đặt hộ walk-in, check-in, thu tiền còn thiếu, xử lý No-Show), quản lý Giải đấu & Khóa học (`/admin#programs`), thống kê doanh thu hợp nhất 3 nguồn + xuất CSV, Chuông thông báo & quản lý sân/giá/chính sách/nhật ký kiểm toán.                                                    |
| **Trang Đăng nhập** | [http://localhost:8080/login](http://localhost:8080/login) | Mọi người dùng              | Đăng nhập Google OAuth 2.0 với tự động đồng bộ 3 CSDL và phân quyền.                                                                                                                                                                                                                                                            |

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

### 4.3. Chạy bộ Unit Test

```powershell
# Chạy nhanh toàn bộ Unit Test (không cần bật Docker)
.\mvnw.cmd test "-Dtest=*Test,!SportsbookingApplicationTests"

# Hoặc chạy đầy đủ toàn bộ 256 test (bao gồm kiểm thử tích hợp Spring + 4 CSDL Docker)
.\mvnw.cmd test
```

### 4.4. Tài liệu hướng dẫn chi tiết trong thư mục `docs/`

**BE xác thực dùng Google ID token đã xác minh hoặc tài khoản/mật khẩu và phiên Bearer trên Redis.** Các header `X-User-*` không còn cấp quyền. Xem [hướng dẫn auth hiện tại](docs/HUONG_DAN_DANG_NHAP_DANG_XUAT.md) và [hợp đồng API phần B](docs/api.md). Với DB đã khởi tạo trước đó, cần chạy lại script tạo chỉ mục để bổ sung unique index `googleSubject`.

* 📄 **[Báo cáo Đồ án Nhóm 9 (Word)](docs/Nhom9_HeThongQuanLySanTheThaoVaDatLich.docx)**
* 📋 **[Bảng Phân công Nhiệm vụ Chi tiết 3 Thành viên A, B, C](docs/PHAN_CONG_NHIEM_VU_CHI_TIET.md)**
* 📘 **[Hướng dẫn Đăng nhập &amp; Đăng xuất](docs/HUONG_DAN_DANG_NHAP_DANG_XUAT.md)**
* 🚀 **[Hướng dẫn Triển khai Toàn diện](docs/HUONG_DAN_TRIEN_KHAI.md)**
* 🎨 **[Quy chuẩn Thiết kế Giao diện](docs/UI_DESIGN_GUIDE_STITCH.md)**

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
│   ├── controller/api/                 # Auth, Facility, Booking, Payment, Community, Tournament, Course, Notification, Review, Stats, Sse...
│   ├── dto/                            # account/, facility/, booking/, community/, program/, stats/
│   ├── model/                          # enums/, mongo/, cassandra/, neo4j/, redis/
│   ├── repository/                     # mongo/, cassandra/ (SlotState, BookingHistory, BookingEvent, Payment DAOs), neo4j/, redis/
│   ├── service/                        # account/, catalog/, booking/, community/, program/ (Tournament, Course, ScheduleBlocker), stats/
│   └── worker/                         # BookingBackgroundWorker, ProgramLifecycleWorker, StreamConsumerWorker
├── src/main/resources/
│   ├── application.yml
│   ├── static/css/                     # playcourt-ui.css, playcourt-themes.css (Sáng/Tối/Giấy ấm), member-b.css
│   ├── static/js/                      # core.js, admin-core.js, theme-manager.js, ui-feedback.js, notifications-center.js, module1..5
│   └── templates/                      # index.html, admin/, auth/, customer/, community/
└── src/test/java/com/huit/sportsbooking/ # 256 unit & integration tests (Booking, CompositeCourt, Community, Tournament, Course, Notification, Stats...)
```

---

## 6. Thông tin Kết nối & Giám sát 4 Hệ CSDL NoSQL

| Hệ CSDL            | Địa chỉ kết nối                                                                      | Tài khoản / Keyspace                       | Thành phần dữ liệu trọng tâm                                                                                                                                                                                                                                            |
| :------------------ | :---------------------------------------------------------------------------------------- | :------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MongoDB**   | `mongodb://localhost:27018/sports_booking?directConnection=true`                        | DB: `sports_booking` (Replica Set `rs0`) | `users`, `facilities` (`2dsphere`), `courts` (`childCourtIds`), `price_rules`, `policies`, `bookings`, `tournaments`, `tournament_registrations`, `courses`, `course_enrollments`, `reviews`, `notifications`, `categories`                     |
| **Cassandra** | `localhost:9042`                                                                        | Keyspace: `sports_booking`                 | `slot_state_by_court_day` (LWT), `booking_history_by_user`, `booking_events_by_booking`, `payments_by_booking`, `payments_by_facility_day` (`DEPOSIT`/`BALANCE`/`TOURNAMENT_FEE`/`COURSE_FEE`), `revenue_daily`, `usage_by_hour`, `audit_by_day_type` |
| **Neo4j**     | Browser: [http://localhost:7474](http://localhost:7474) · Bolt: `bolt://localhost:7687` | User: `neo4j` · Pass: `sbneo4j2026`     | Nodes `Player`, `Sport`, `Facility`, `Court`, `Match`; quan hệ `FRIEND`, `FRIEND_REQUEST`, `FOLLOWS`, `PLAYS`, `PLAYED_WITH`, `BOOKED`, `JOINED`, `REQUESTED_JOIN`                                                                                 |
| **Redis**     | `localhost:6379`                                                                        | Không mật khẩu                            | `sb:hold:{<court>:<day>}:<HH:mm>`, `sb:holdses:<holdId>`, `sb:q:holdexp`, `sb:q:noshow`, `sb:wait:{<court>:<day>}:<HH:mm>`, `sb:cache:sched:<fac>:<day>`, `sb:idem:pay:<key>`, `sb:stream:events`                                                             |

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

## 7. Hướng dẫn Kiểm tra Dữ liệu trên 4 Hệ CSDL NoSQL (GUI & CLI)

Hệ thống sử dụng đầy đủ 4 công nghệ NoSQL chuyên biệt. Bạn có thể kiểm tra dữ liệu bằng các ứng dụng giao diện (GUI) phổ biến hoặc chạy lệnh dòng lệnh (CLI) trực tiếp qua Docker:

### 7.1. MongoDB (Dữ liệu Document & Giao dịch Đặt sân)

* **Ứng dụng giao diện (MongoDB Compass):**
  1. Mở MongoDB Compass, dán chuỗi kết nối vào ô **New Connection**:
     ```text
     mongodb://localhost:27018/?directConnection=true
     ```
  2. Bấm **Connect** $\rightarrow$ chọn database **`sports_booking`**.
  3. Các Collection trọng tâm để kiểm tra:
     * `users`: Danh sách tài khoản người dùng, vai trò (`CUSTOMER`, `STAFF`, `OWNER`, `ADMIN`), trạng thái (`ACTIVE`/`LOCKED`). Tìm tài khoản Google vừa đăng nhập bằng filter: `{ email: "your_email@gmail.com" }`.
     * `facilities`: Danh sách các cụm sân, tọa độ địa lý GeoJSON `Point [kinh độ, vĩ độ]` phục vụ tìm kiếm bán kính `$nearSphere`.
     * `courts`: Các sân con trực thuộc cơ sở thể thao.
     * `price_rules`: Quy tắc giá theo loại ngày, khung giờ vàng/thường, môn thể thao.
     * `policies`: Chính sách cọc, hủy và no-show theo phiên bản (versioned).
     * `bookings`: Các đơn đặt sân với các trạng thái (`HELD`, `CONFIRMED`, `CHECKED_IN`, `CANCELLED`, `NO_SHOW`, `EXPIRED`).
* **Lệnh nhanh qua Docker Terminal:**
  ```powershell
  # Xem danh sách người dùng trong MongoDB
  docker exec -i sb-mongo mongosh sports_booking --quiet --eval "db.users.find({}, {fullName: 1, email: 1, role: 1, status: 1})"

  # Tra cứu chi tiết tài khoản theo email
  docker exec -i sb-mongo mongosh sports_booking --quiet --eval "db.users.findOne({email: 'an@example.com'})"
  ```

---

### 7.2. Neo4j (Mạng Xã hội Thể thao, Ghép trận & Gợi ý Bạn bè)

* **Xem trực tiếp trên Web Browser (Không cần cài thêm phần mềm):**
  1. Mở trình duyệt web truy cập: [http://localhost:7474](http://localhost:7474)
  2. Nhập thông tin:
     * **Connect URL:** `bolt://localhost:7687`
     * **Authentication type:** `Username / Password`
     * **Username:** `neo4j`
     * **Password:** `sbneo4j2026`
  3. Bấm **Connect**.
* **Ứng dụng giao diện (Neo4j Desktop):**
  1. Mở Neo4j Desktop $\rightarrow$ bấm **Add** (hoặc dấu `+`) $\rightarrow$ chọn **Remote connection**.
  2. Điền URL `bolt://localhost:7687`, User `neo4j`, Password `sbneo4j2026` $\rightarrow$ bấm **Connect**.
* **Các câu truy vấn Cypher trọng tâm để kiểm tra:**
  ```cypher
  // 1. Xem tất cả người chơi thể thao (Player) bao gồm tài khoản Google vừa tạo
  MATCH (p:Player) RETURN p LIMIT 25;

  // 2. Trực quan hóa toàn bộ mạng lưới (Cầu thủ, Môn thể thao, Kèo đấu, Đặt sân)
  MATCH (n) RETURN n LIMIT 100;

  // 3. Xem danh sách bạn bè thể thao giữa các người chơi
  MATCH (p1:Player)-[r:FRIEND]-(p2:Player) RETURN p1, r, p2;

  // 4. Gợi ý bạn bè chung (Mutual Friends) cho một người chơi
  MATCH (me:Player {id: '01JU0001'})-[:FRIEND]-(f:Player)-[:FRIEND]-(suggested:Player)
  WHERE NOT (me)-[:FRIEND]-(suggested) AND me <> suggested
  RETURN suggested.name, count(f) AS mutualFriends
  ORDER BY mutualFriends DESC;
  ```
* **Lệnh nhanh qua Docker Terminal:**
  ```powershell
  docker exec -i sb-neo4j cypher-shell -u neo4j -p sbneo4j2026 "MATCH (p:Player) RETURN p.id, p.name;"
  ```

---

### 7.3. Apache Cassandra (Trạng thái Khung giờ LWT, Doanh thu & Audit Log)

* **Ứng dụng giao diện (DBeaver / TablePlus / DataGrip):**
  1. Tạo kết nối mới loại **Apache Cassandra**.
  2. Cấu hình: **Host:** `localhost`, **Port:** `9042`, **Keyspace:** `sports_booking`.
  3. Các bảng (Table) trọng tâm để kiểm tra:
     * `slot_state_by_court_day`: Bảng lưu các khung giờ sân theo ngày, hỗ trợ cơ chế khóa chống đặt trùng (LWT `IF NOT EXISTS`).
     * `audit_by_day_type` & `audit_by_user`: Bảng nhật ký kiểm toán hệ thống. Mỗi khi đăng nhập, đăng xuất, phân quyền, đặt/hủy sân hay thay đổi dữ liệu, sự kiện được ghi nhận tại đây.
     * `booking_history_by_user`: Lịch sử đặt sân theo từng mã khách hàng.
     * `revenue_by_facility_day`: Doanh thu tổng hợp theo ngày của từng cơ sở.
* **Lệnh nhanh qua Docker Terminal:**
  ```powershell
  # Kiểm tra bảng nhật ký kiểm toán đăng nhập / hệ thống
  docker exec -i sb-cassandra cqlsh -e "SELECT day, event_type, user_id, detail, ip FROM sports_booking.audit_by_day_type LIMIT 10;"

  # Xem trạng thái các khung giờ sân trong ngày
  docker exec -i sb-cassandra cqlsh -e "SELECT court_id, day, slot_start, status, booking_id FROM sports_booking.slot_state_by_court_day LIMIT 10;"
  ```

---

### 7.4. Redis (Khóa Giữ chỗ Tạm 5 phút, Hàng đợi Waitlist & Cache)

* **Ứng dụng giao diện (Redis Insight):**
  1. Tải và mở công cụ **Redis Insight** (chính thức từ Redis).
  2. Bấm **Add Connection** $\rightarrow$ nhập **Host:** `localhost`, **Port:** `6379` (không cần mật khẩu) $\rightarrow$ bấm **Add Redis Database**.
  3. Khám phá các khóa (Keys) nghiệp vụ thời gian thực:
     * `sb:hold:{<courtId>:<day>}:<HH:mm>`: Khóa giữ chỗ 300 giây khi khách chọn khung giờ (TTL giảm dần từ 300s về 0).
     * `sb:wait:{<courtId>:<day>}:<HH:mm>`: Danh sách hàng đợi ưu tiên (Sorted Set - ZSET) xếp hàng nhận sân khi có người nhả chỗ.
     * `sb:rl:*`: Đếm số lượng request để ngăn chặn spam (Rate Limit).
     * `sb:stream:events`: Hàng đợi Redis Stream phân phối sự kiện bất đồng bộ sang Neo4j, Cassandra và xóa cache.
* **Lệnh nhanh qua Docker Terminal:**
  ```powershell
  # Xem danh sách tất cả các key đang có trên Redis
  docker exec -i sb-redis redis-cli KEYS "sb:*"

  # Theo dõi các lệnh Lua Script & thao tác chạy theo thời gian thực (Realtime Monitor)
  docker exec -i sb-redis redis-cli MONITOR
  ```

---

## 8. Tài khoản Mẫu (Seed Data)

Seed tạo các bản ghi sau để minh họa dữ liệu và vai trò (mật khẩu mặc định chung cho tất cả tài khoản mẫu: **`123456`**). API xác thực yêu cầu đăng nhập bằng Google ID Token hoặc tài khoản/mật khẩu để cấp phiên Bearer trên Redis.

* **Khách hàng (`CUSTOMER`):** `an@example.com` (`01JU0001`), `binh@example.com`, `cuong@example.com`, `dung@example.com`, `em@example.com` (hoặc email Google của bạn sau khi đăng nhập).
* **Nhân viên trực sân (`STAFF`):** `staff@example.com` (`01JU0010`, SĐT `0901000010`).
* **Chủ cơ sở thể thao (`OWNER`):** `owner@example.com` (`01JU0020`, SĐT `0901000020`).
* **Quản trị viên hệ thống (`ADMIN`):** `admin@example.com` (`01JU0099`, SĐT `0901000099`).
