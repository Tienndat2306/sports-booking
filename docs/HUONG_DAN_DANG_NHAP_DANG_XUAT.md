# Hướng dẫn đăng nhập và đăng xuất Google

BE UC01–UC02 của HUIT Sports xác minh Google ID token, tạo phiên Bearer trên Redis và dùng danh tính của phiên cho các API riêng tư. FE sẽ được tích hợp sau theo kế hoạch phần B. Các nút nhập email/tài khoản demo cũ không còn là phương thức đăng nhập hợp lệ.

## 1. Luồng API

1. Google Identity Services trên FE trả `response.credential`, là Google ID token có chữ ký.
2. FE gửi credential trong trường `idToken` của POST `/api/v1/auth/google`.
3. BE kiểm tra giới hạn IP bằng Lua Redis rồi xác minh chữ ký RS256 qua khóa công khai Google, issuer, audience khớp `GOOGLE_CLIENT_ID`, thời hạn và các claims bắt buộc. Email phải được Google xác minh.
4. BE tìm người dùng theo Google `sub` đã xác minh, lưu dưới `users.googleSubject`. Với người mới, tạo CUSTOMER; không nhận role từ browser.
5. BE tạo token phiên ngẫu nhiên 256 bit và lưu phiên Redis trong 8 giờ mặc định. Token phiên này khác Google ID token.
6. FE dùng token phiên với `Authorization: Bearer <token>` cho các API riêng tư.
7. POST `/api/v1/auth/logout` thu hồi phiên hiện tại; các request mới bằng token này không được chấp nhận.

Cách kiểm tra ID token dựa trên [hướng dẫn Google](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) và thư viện JWT của [Spring Security](https://docs.spring.io/spring-security/reference/servlet/oauth2/resource-server/jwt.html). `JwtValidators.createDefault()` có dung sai đồng hồ mặc định của thư viện; chữ ký vẫn phải hợp lệ và có exp/iat/sub.

## 2. Đăng nhập và đăng ký

POST `/api/v1/auth/google`, Content-Type `application/json`:

```json
{ "idToken": "credential từ Google Identity Services" }
```

Các trường cũ `email`, `name`, `avatarUrl`, `role` có thể vẫn xuất hiện trong request của FE cũ nhưng không dùng để xác thực, liên kết danh tính hoặc cấp quyền. Không chấp nhận request chỉ có email. Tên và email của người mới lấy từ token đã xác minh; không ghi đè tên hồ sơ đã chỉnh khi đăng nhập lại.

Response HTTP 200 có `data`:

```json
{
  "token": "token phiên Redis",
  "userId": "ID người dùng",
  "fullName": "Tên đã lưu",
  "phone": "",
  "role": "CUSTOMER",
  "expiresIn": 28800
}
```

Toàn bộ response bọc bằng ApiResponse của dự án. Login và API riêng tư đặt `Cache-Control: no-store`. Không ghi token thật vào repository, ảnh chụp hoặc log.

## 3. Liên kết tài khoản hiện có

Google sub là định danh chính sau khi liên kết. Nếu chưa có sub nhưng đã có email tương ứng trong MongoDB, chỉ tự liên kết khi email đã xác minh và Google có thẩm quyền với email đó: Gmail hoặc Google Workspace có claim hd. Việc gắn sub chỉ được cập nhật nguyên tử khi tài khoản vẫn ACTIVE, chưa xóa và chưa liên kết.

Không ghi đè sub đã có. Với email bên thứ ba trùng tài khoản hiện có nhưng không đủ điều kiện tự liên kết, trả 409 `ACCOUNT_LINK_REQUIRED`; cần một luồng liên kết riêng có xác minh quyền sở hữu. Luồng liên kết thủ công này chưa thuộc đợt UC01–UC02 hiện tại.

Tài khoản seed như `admin@example.com` không thể đăng nhập chỉ bằng cách gõ email. Khi tới bước thử quyền ADMIN, cần dùng một tài khoản Google thật rồi thực hiện cấp vai trò ban đầu qua quy trình quản trị DB của nhóm. Không thêm endpoint công khai tự nâng quyền hoặc chế độ bỏ kiểm tra Google.

## 4. Phiên Redis và phân quyền

Token phiên là chuỗi Base64 URL dài 43 ký tự, được tạo từ 32 byte SecureRandom. Redis chỉ lưu fingerprint SHA-256 trong tên khóa:

- `sb:auth:session:<fingerprint>`: giá trị `v1:<authVersion>:<userId>`, có TTL. Phiên cũ chỉ lưu userId được coi là phiên bản 0.
- `sb:auth:revoked:<fingerprint>`: dấu thu hồi, TTL bằng thời gian còn lại của phiên.
- `sb:rl:login:<ip>`: bộ đếm theo cửa sổ, mặc định 10 lần gọi login trong 60 giây, tính cả lần thành công.

Logout dùng một Lua script để đánh dấu thu hồi và xóa phiên nguyên tử. Chỉ thu hồi phiên gửi trong Authorization, các phiên khác vẫn hoạt động. Không có refresh token; hết hạn phải đăng nhập Google lại.

Mỗi request riêng tư kiểm tra phiên Redis và đọc trạng thái/vai trò/authVersion hiện tại từ MongoDB. UC04 tăng authVersion nguyên tử khi đổi role/status; phiên cũ không sống lại sau khi mở khóa và phải đăng nhập lại sau đổi quyền. Nếu Redis không hoạt động, trả 503 thay vì bỏ qua xác thực. Xem `docs/UC04_ADMIN_USERS.md`.

`UserContext` chỉ đọc danh tính do AuthInterceptor gắn vào request sau xác thực. Header `X-User-Id`, `X-User-Role`, ID trong query/body và dropdown đổi vai trò không cấp quyền. Mặc định không còn tài khoản CUSTOMER mẫu tự động.

Phân quyền chung theo route:

| Route | Quyền |
| --- | --- |
| `/api/v1/admin/**` | ADMIN |
| `/api/v1/owner/**` | OWNER hoặc ADMIN |
| `/api/v1/staff/**` | STAFF, OWNER hoặc ADMIN |
| API riêng tư khác | Phiên hợp lệ; controller/service kiểm tra thêm theo nghiệp vụ |

Kiểm tra quyền sở hữu cơ sở hoặc đơn cụ thể phải được bổ sung trong service của từng UC khi triển khai; quyền vai trò chung chưa thay thế kiểm tra này.

Các API đọc công khai gồm GET danh mục, danh sách/chi tiết cơ sở, lịch sân, đánh giá sân, bảng xếp hạng, SSE lịch và system health. POST login công khai. Những API khác dưới `/api/v1/**` yêu cầu Bearer token. Trang HTML vẫn có thể mở, nhưng dữ liệu riêng tư chỉ tải được khi API cho phép.

SSE cá nhân `/api/v1/sse/me` lấy userId từ phiên, không cho chọn người khác bằng query. FE cần dùng cách đọc streaming có Authorization, như fetch; native EventSource không có tùy chọn custom header. Không đưa Bearer token vào URL. Việc đóng ngay mọi stream cá nhân đang mở khi phiên hết hạn/thu hồi chưa được triển khai trong đợt này; cần hoàn thiện khi tích hợp SSE của C.

## 5. Đăng xuất và mã lỗi

POST `/api/v1/auth/logout` cần Authorization Bearer và không cần body. Sau HTTP 200, FE xóa token và trạng thái người dùng. Xóa localStorage riêng lẻ không thu hồi phiên trên server. Nếu API trả 503, FE cần báo chưa xác nhận được thu hồi thay vì khẳng định server đã đăng xuất.

| HTTP | code | Ý nghĩa |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Thiếu idToken hoặc JSON sai |
| 401 | UNAUTHORIZED | Token Google không hợp lệ/chưa xác minh email, hoặc phiên thiếu/hết hạn/thu hồi |
| 403 | FORBIDDEN | Tài khoản không ACTIVE hoặc không đủ quyền |
| 409 | ACCOUNT_LINK_REQUIRED | Không thể tự liên kết email với Google sub |
| 429 | RATE_LIMIT_EXCEEDED | Vượt số lần login theo IP |
| 503 | AUTH_SERVICE_UNAVAILABLE | Redis chưa sẵn sàng để giới hạn tần suất hoặc xác thực phiên |

IP lấy từ remote address của request, không tin X-Forwarded-For do client tự gửi. Nếu triển khai sau reverse proxy, nhóm cần cấu hình proxy tin cậy và cách chuyển remote address phù hợp; nếu không, nhiều người dùng có thể bị tính chung IP của proxy.

## 6. Dữ liệu và cấu hình

MongoDB lưu thêm `googleSubject`, có unique partial index cho giá trị kiểu string. Với DB đang tồn tại, cần chạy lại script chỉ mục trước khi kiểm tra luồng đăng ký đồng thời. Khi tới bước kiểm tra, dùng PowerShell tại thư mục dự án:

```powershell
Get-Content -Raw sports-booking-db/mongo/01-init.js | docker exec -i sb-mongo mongosh --quiet
```

Script khởi tạo dùng database `sports_booking` và giữ lại dữ liệu hiện có. Việc thêm field không yêu cầu xóa volume hoặc nạp lại seed.

Các biến cấu hình:

| Biến | Mặc định | Công dụng |
| --- | --- | --- |
| GOOGLE_CLIENT_ID | Giá trị dự án trong application.yml | Audience của ID token; phải khớp cấu hình GIS trên FE |
| AUTH_SESSION_TTL_SECONDS | 28800 | Thời hạn phiên; cho phép 60–604800 giây |
| AUTH_LOGIN_MAX_ATTEMPTS | 10 | Số lần login tối đa trong cửa sổ |
| AUTH_LOGIN_WINDOW_SECONDS | 60 | Độ dài cửa sổ giới hạn login |

Google keys được tải qua HTTPS và cache bởi NimbusJwtDecoder. Cần mạng để lấy/đổi khóa Google khi cache chưa có hoặc khóa xoay vòng. Không dùng endpoint tokeninfo như bộ kiểm tra production.

Khi tạo người mới, BE vẫn thử đồng bộ Player sang Neo4j như code nền. Khi login/logout thành công, BE thử ghi hai bảng audit Cassandra bằng cùng timeuuid. Neo4j/Cassandra lỗi được ghi log, không làm mất phiên đã tạo hoặc khôi phục phiên đã thu hồi; chưa có cơ chế retry bền vững cho các bước này.

## 7. Công việc FE và bước kiểm tra sau

FE giữ callback GIS thật đang có ở trang login và gửi response.credential tới backend. Cần thay các helper gọi API sang Bearer token, loại bỏ các nút đăng nhập giả lập bằng email và nối nút Logout tới API. Các phần FE này chưa sửa trong đợt BE.

Mẫu request tại `docs/http/UC01_AUTH.http` và `docs/http/UC03_PROFILE.http`. Khi bắt đầu kiểm tra tích hợp, bật CSDL và app, bổ sung chỉ mục trên DB cũ, rồi thử login thật, GET hồ sơ, kiểm tra vai trò, logout và dùng lại token cũ. Kiểm tra thêm rate limit, Redis dừng, tài khoản bị khóa và hai request đăng ký cùng Google identity.
