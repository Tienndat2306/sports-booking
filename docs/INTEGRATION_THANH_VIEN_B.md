# Kiểm tra tích hợp và FE phần B — 26/11/2026

Phạm vi: UC01–07, UC21–23, UC25–26 của B. Chỉ nối API và giao diện B; không triển khai đặt sân/thanh toán/check-in của A hay phân tích/bảo trì/cộng đồng của C.

## Môi trường và kết quả

Đã bật Docker Desktop và chạy `docker compose up -d`. MongoDB 7 replica set rs0, Redis 7.2, Cassandra 5 và Neo4j 5 đều healthy; các container init hoàn tất. Không xóa volume. redis-init ban đầu lỗi do CRLF từ Windows; đã đổi init.sh sang LF và thêm quy tắc `*.sh text eol=lf` trong .gitattributes. Test nhanh Lua/nhóm Stream của script init đều qua.

`MemberBIntegrationIT` chạy Spring Boot trên cổng ngẫu nhiên và gọi HTTP vào ứng dụng thật, sử dụng MongoDB/Redis/Cassandra thật. Tài khoản/phiên thử có ID ngẫu nhiên riêng; không sửa tài khoản seed. Test tự thu hồi mọi phiên đã tạo và dọn dữ liệu MongoDB/audit thuộc lần chạy đó. Sự kiện UserUpdated thử nghiệm trong Redis Stream có thể còn như dấu vết producer; chưa kiểm tra consumer Neo4j thuộc C.

| Luồng kiểm tra thật | Kết quả |
| --- | --- |
| Phiên Redis, /me, sửa hồ sơ, thu hồi phiên, chặn STAFF/OWNER ở API ADMIN | Qua |
| Google idToken không hợp lệ | Bị từ chối 401 |
| Thêm danh mục, chặn trùng mã, tạo cơ sở/sân/giá và tra giá VND | Qua |
| Policy v1→v2, giữ nội dung v1, chặn expectedVersion cũ, xóa cache Redis | Qua với index thật |
| Hai PUT policy đồng thời cùng version | Một 200, một 409; một current và đúng lịch sử |
| Aggregation khách/đơn theo cơ sở, ghi chú chứa `$passwordHash` được lưu như text, cập nhật hạn chế có version | Qua |
| STAFF mất phân công bị chặn ngay | Qua |
| Audit Cassandra theo cả hai bảng, eventId chung, cursor chuyển trang không lặp dòng biên | Qua |
| Khóa/mở và đổi vai trò làm phiên cũ vô hiệu | Qua |
| Thymeleaf /login, /profile, /admin | HTTP 200, fragment B mới được render |

Bộ hồi quy có 171 test BE dùng mock và 6 test tích hợp thật. JS có 8 test FE bằng jsdom và 2 test seed. Test FE dùng response mô phỏng; không được tính là đã thao tác quản trị bằng Google thật trong browser.

## Lỗi đã sửa khi tích hợp

MongoDB WriteConflict mã 112 có thể được Spring Data bọc thành UncategorizedMongoDbException, không đi vào nhánh ConcurrencyFailureException cũ. Bổ sung nhận diện nguyên nhân Mongo/nhãn TransientTransactionError trong các ghi transaction của sân, giá và policy để trả conflict tương ứng. Không tự lặp lại thao tác có thể thay đổi dữ liệu. Các lỗi chưa phân loại vẫn là lỗi server; response 500 không trả chi tiết host/CQL/Mongo nội bộ.

## FE đã nối

- `/login`: Google Identity Services, chỉ gửi idToken cho BE; bỏ email/role tự khai và nút đăng nhập demo. Client ID lấy từ cấu hình server. Chưa xác nhận luồng đăng nhập Google thành công bằng tài khoản thật.
- `/profile`: đọc/sửa hồ sơ, môn yêu thích và trình độ; ID/email chỉ đọc; đăng xuất gọi BE. Giữ dữ liệu form nếu lưu lỗi và hiển thị cảnh báo đồng bộ của BE.
- `/admin#admin`: workspace B với tab theo vai trò nhận từ /me. Dropdown vai trò không cấp quyền. Có danh mục/tài khoản/cơ sở/sân/giá/policy/khách/tra đơn/audit tùy quyền.
- Danh mục có lọc loại/trạng thái/từ khóa; sửa giữ metadata chưa có trường chỉnh; type/code bất biến. Cơ sở/sân/giá có form dữ liệu cấu trúc và phân trang API. Sửa sân giữ thuộc tính hiện có; sửa giá giữ phạm vi môn/sân.
- Policy đọc version mới nhất, tạo version mới, xem lịch sử và chỉnh các bậc hoàn tiền. Tải lại dữ liệu sau conflict trước khi sửa tiếp.
- Khách/đơn yêu cầu nhập mã cơ sở được phân công/sở hữu; mã được giữ khi đổi tab trong phiên trang hiện tại. Đây là lựa chọn mã cơ sở, chưa có API danh sách cơ sở được phân công riêng cho STAFF. API vẫn kiểm tra phạm vi mọi request.
- Ghi chú theo cơ sở, hạn chế có cảnh báo toàn tài khoản và gửi expectedVersion vừa đọc. Đơn chỉ đọc tiền đã lưu.
- Audit chọn đúng nhóm ngày+loại hoặc người thao tác+tháng, tải thêm bằng cursor; đổi bộ lọc bỏ cursor/kết quả cũ.
- Loading/empty/error, chống response cũ ghi đè sau đổi tab/bộ lọc, hủy đọc khi đổi tab, xóa vùng riêng tư khi 401. Dữ liệu trả về được gán textContent, không chèn HTML.

File chính: `member-b-api.js`, `member-b-admin.js`, `member-b-profile.js`, `member-b-login.js`, `member-b.css` và fragment `admin/member-b-workspace.html`. Các fragment B cũ chứa mock không còn được trang chính nhúng. Vùng UC24 của C vẫn dùng fragment bảo trì cũ; chỉ mở/đóng trong workspace, không nối nghiệp vụ C. Bảng audit mock trên dashboard được thay bằng đường dẫn tới tab audit thật.

## Chạy lại

Chuẩn bị Java 21, Maven và stack Compose đang healthy. Dùng Maven của máy hoặc wrapper theo cấu hình hiện có:

```powershell
docker compose up -d
mvn '-Dtest=*Test,!SportsbookingApplicationTests,MemberBIntegrationIT' test
npm install --prefix target/fe-test --no-audit --no-fund --package-lock=false jsdom@26
node --test src/test/js/member-b-frontend.test.cjs src/test/js/policy-seed.test.cjs
mvn spring-boot:run
```

Trong phiên làm việc này, Maven dùng cache `target/maven-cache`; plugin spring-boot:run còn thiếu dependency khi chạy offline. Ứng dụng đã chạy bằng Java/classpath từ bộ test tích hợp; log tại `target/member-b-app.log`. Chạy Maven online sẽ tải các dependency plugin còn thiếu theo cấu hình máy.

## Phần cần nghiệm thu tiếp

Cần người quản lý Google Cloud của nhóm cấu hình Authorized JavaScript origins cho OAuth Web Client: thêm `http://localhost` và `http://localhost:8080`, lưu thay đổi. Nếu dùng client khác, cấu hình GOOGLE_CLIENT_ID trên máy chạy Spring Boot và khởi động lại; không đưa client secret vào FE. [Hướng dẫn chính thức của Google](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid). Sau đó mở `/login`, đăng nhập Google thật rồi thử `/profile` và workspace quản lý bằng tài khoản đã được cấp quyền đúng quy trình. Không nâng quyền từ FE hoặc tạo endpoint bỏ qua xác thực. Kiểm tra đầy đủ thao tác lưu/tải lại ở desktop/mobile, hai người sửa cùng lúc và thông báo mất kết nối bằng phiên người dùng thật. Đã kiểm tra browser trạng thái chưa đăng nhập và nút GIS hiện. Console GIS báo “The given origin is not allowed for the given client ID”; chưa xác nhận màn hình quản trị sau đăng nhập Google thật. Template login đặt Referrer-Policy theo hướng dẫn thử localhost của Google.

Chưa kiểm tra Google OAuth thành công, consumer UserUpdated→Neo4j, toàn bộ trường hợp rollback khi chèn policy lỗi, hoặc phục hồi audit sau Cassandra outage. Các test mock vẫn bao phủ một phần lỗi phụ trợ nhưng không thay thế nghiệm thu gián đoạn dịch vụ thật. Luồng A cần tích hợp snapshot giá/policy, thực thi hạn chế đặt sân và phát audit BOOKING_CREATE/PAYMENT; đó không phải triển khai thêm trong đợt B này.
