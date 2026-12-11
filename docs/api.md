# Hợp đồng API phần B

Tiền tố chung `/api/v1`. Backend trả JSON theo ApiResponse với các trường success, code, message, data, timestamp. Bảng dưới phân biệt API đã có code và chức năng còn dự kiến; không coi các endpoint đề xuất trong tài liệu triển khai là đã sẵn sàng.

## API đã triển khai

| Method | Path dưới api v1 | Input | Output data | Quyền |
| --- | --- | --- | --- | --- |
| POST | `/auth/google` | JSON idToken từ Google Identity Services | token, userId, fullName, phone, role, expiresIn | Công khai, có rate limit IP |
| POST | `/auth/logout` | Bearer token, không cần body | null | Phiên hợp lệ |
| GET | `/me` hoặc `/auth/me` | Bearer token | DTO hồ sơ an toàn | Chính người dùng trong phiên |
| PUT | `/me` | Bearer token; fullName, phone, favoriteSports, skillLevels | DTO hồ sơ sau lưu | Chính người dùng trong phiên |
| GET | `/categories` | Query type tùy chọn | Mảng danh mục đang áp dụng | Công khai |
| GET | `/admin/categories` | Query type, active tùy chọn | Mảng danh mục, mặc định mọi trạng thái | ADMIN |
| POST | `/admin/categories` | type, code, name, active, meta | Danh mục vừa tạo | ADMIN |
| PUT | `/admin/categories/{id}` | Cùng body đầy đủ, giữ nguyên type/code | Danh mục sau sửa | ADMIN |
| GET | `/admin/users` | Query keyword, role, status, page, size | items và metadata phân trang | ADMIN |
| PATCH | `/admin/users/{id}/status` | status: ACTIVE hoặc LOCKED | DTO tài khoản an toàn | ADMIN |
| PATCH | `/admin/users/{id}/role` | role: CUSTOMER, STAFF, OWNER, ADMIN | DTO tài khoản an toàn | ADMIN |
| GET | `/owner/facilities` | Query keyword, status, page, size | items và metadata phân trang | OWNER trong phạm vi sở hữu, ADMIN toàn bộ |
| GET | `/owner/facilities/{id}` | ID trên path | Cơ sở có address/hours có cấu trúc | OWNER sở hữu hoặc ADMIN |
| POST | `/owner/facilities` | name, address, longitude, latitude, hours, sports, status; ownerId nếu ADMIN | Cơ sở mới | OWNER hoặc ADMIN |
| PUT | `/owner/facilities/{id}` | Đầy đủ dữ liệu chỉnh sửa, không chuyển ownerId | Cơ sở sau sửa | OWNER sở hữu hoặc ADMIN |
| GET | `/owner/facilities/{facilityId}/courts` | keyword, sportCode, status, page, size | items sân và metadata phân trang | OWNER sở hữu hoặc ADMIN |
| GET | `/owner/facilities/{facilityId}/courts/{courtId}` | ID sân thuộc đúng cơ sở | CourtResponse | OWNER sở hữu hoặc ADMIN |
| POST | `/owner/facilities/{facilityId}/courts` | sportCode, name, status, maxPlayers, attributes, amenities | CourtResponse mới | OWNER sở hữu hoặc ADMIN |
| PUT | `/owner/facilities/{facilityId}/courts/{courtId}` | Đầy đủ dữ liệu chỉnh sửa, giữ nguyên môn/cơ sở | CourtResponse sau sửa | OWNER sở hữu hoặc ADMIN |
| GET | `/owner/facilities/{facilityId}/price-rules` | sportCode, dayType, band, scope, courtId, page, size | items giá và metadata phân trang | OWNER sở hữu hoặc ADMIN |
| GET | `/owner/facilities/{facilityId}/price-rules/{id}` | ID quy tắc thuộc cơ sở | PriceRuleResponse | OWNER sở hữu hoặc ADMIN |
| POST | `/owner/facilities/{facilityId}/price-rules` | Body quy tắc giá đầy đủ | PriceRuleResponse mới | OWNER sở hữu hoặc ADMIN |
| PUT | `/owner/facilities/{facilityId}/price-rules/{id}` | Body đầy đủ, giữ nguyên môn/phạm vi sân | PriceRuleResponse sau sửa | OWNER sở hữu hoặc ADMIN |
| GET | `/courts/{courtId}/price` | day và slotStart | Giá VND cho khung 60 phút | Công khai |
| GET | `/owner/facilities/{facilityId}/policy` | version tùy chọn; bỏ để lấy hiện hành | PolicyResponse | OWNER sở hữu hoặc ADMIN |
| PUT | `/owner/facilities/{facilityId}/policy` | expectedVersion và chính sách đầy đủ | Phiên bản mới, giữ lịch sử cũ | OWNER sở hữu hoặc ADMIN |
| GET | `/staff/customers` | facilityId bắt buộc; keyword, page, size | Khách từng có đơn tại cơ sở, có phân trang | STAFF được phân công, OWNER sở hữu, ADMIN |
| GET | `/staff/customers/{id}` | facilityId | DTO khách và hạn chế toàn tài khoản | Cùng phạm vi cơ sở |
| GET | `/staff/customers/{id}/notes` | facilityId, limit | Ghi chú trong phạm vi | Cùng phạm vi cơ sở |
| POST | `/staff/customers/{id}/notes` | facilityId; JSON text | Ghi chú vừa thêm | Cùng phạm vi cơ sở |
| PATCH | `/staff/customers/{id}/restriction` | facilityId; mode, expectedVersion | Hạn chế toàn tài khoản, version mới | Cùng phạm vi cơ sở |
| GET | `/staff/bookings` | facilityId; day, status, keyword, page, size | Đơn trong cơ sở, có phân trang | Cùng phạm vi cơ sở |
| GET | `/staff/bookings/{id}` | facilityId | Chi tiết đơn chỉ đọc | Cùng phạm vi cơ sở |
| GET | `/admin/audit` | day + type hoặc userId + month; size, cursor | items, size, hasMore, nextCursor | ADMIN |

Chi tiết JSON, giới hạn dữ liệu và mã lỗi:

- [Đăng nhập và đăng xuất](HUONG_DAN_DANG_NHAP_DANG_XUAT.md).
- [Quản lý tài khoản UC04](UC04_ADMIN_USERS.md).
- [Quản lý cơ sở UC05](UC05_FACILITIES.md).
- [Quản lý sân con UC06](UC06_COURTS.md).
- [Bảng giá và tra giá UC07](UC07_PRICING.md).
- [Chính sách có phiên bản UC25](UC25_POLICY.md).
- [Khách hàng và tra cứu đơn UC22–UC23](UC22_UC23_STAFF.md), [request mẫu](http/UC22_UC23_STAFF.http).
- [Tra cứu audit UC26](UC26_AUDIT.md), [request mẫu](http/UC26_AUDIT.http).
- Request mẫu: `docs/http/UC01_AUTH.http`, `docs/http/UC03_PROFILE.http`.

## Quy tắc dùng chung

Các response thành công ở trên dùng HTTP 200. API quản trị/hồ sơ/logout yêu cầu Authorization Bearer của phiên Redis, không phải Google ID token. BE xác định ID, trạng thái và vai trò; X-User-Id, X-User-Role và role do browser gửi không cấp quyền.

Các lỗi dùng AppException/ErrorCode: 400 dữ liệu sai, 401 không xác thực, 403 bị chặn quyền/trạng thái, 404 không có bản ghi, 409 trùng mã hoặc SĐT hoặc cần liên kết Google, 429 vượt giới hạn login, 503 Redis auth không sẵn sàng. HTTP 401 có WWW-Authenticate Bearer. API riêng tư và login không cache response.

PUT chỉ thay thế đầy đủ các trường được phép sửa trong DTO, không thay thế mọi trường của document MongoDB. Hồ sơ không cho sửa email, role, status, noShowCount; danh mục không cho đổi type/code. Danh mục ngừng áp dụng bằng active false, không có DELETE.

## Chức năng còn chờ triển khai

UC26 đã có API ADMIN đọc hai phân vùng Cassandra với cursor; đã có kiểm tra tích hợp BE trên CSDL thật và FE nối API; xem [báo cáo tích hợp](INTEGRATION_THANH_VIEN_B.md). Bước tiếp theo là đăng nhập Google thật và nghiệm thu các màn hình FE. UC22/23 đã có quản lý khách và tra đơn theo phạm vi cơ sở; hạn chế giữ tính toàn tài khoản theo model hiện có, A cần thực thi khi tích hợp đặt sân. UC25 đã có GET/PUT phiên bản và factory snapshot. AuditService ghi hai bảng đã có từ UC04. UC05 cơ sở, UC06 sân con và UC07 bảng giá/tra giá đã có code. Lưới lịch/checkout của A và FE chưa nối resolver giá/policy snapshot; audit BOOKING_CREATE/PAYMENT cần luồng A ghi; bảo trì theo khung giờ thuộc C.

FE đã nối API; MongoDB/Redis/Cassandra đã có test tích hợp thật. Luồng Google đăng nhập thành công và thao tác quản trị đầy đủ trên browser còn cần nghiệm thu. Với DB cũ cần bổ sung unique partial index googleSubject từ script khởi tạo trước khi kiểm tra đăng ký đồng thời.
