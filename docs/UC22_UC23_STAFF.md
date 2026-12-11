# UC22–UC23: Khách hàng và tra cứu đơn — phần B

Đã có backend, FE nối API và test tích hợp MongoDB/Redis/Cassandra thật; xem [báo cáo kiểm tra](INTEGRATION_THANH_VIEN_B.md) để phân biệt phần đã chạy và phần chờ nghiệm thu. Mọi API dùng Bearer token phiên Redis và trả ApiResponse (`success`, `code`, `message`, `data`, `timestamp`), thành công HTTP 200.

## Phạm vi quyền

Mọi request bắt buộc có query `facilityId`, kể cả ADMIN. BE kiểm tra phiên, đọc lại trạng thái/vai trò tài khoản và phạm vi cơ sở: STAFF có ID trong `users.facilityIds`; OWNER có `facilities.ownerId` bằng ID của mình; ADMIN được chọn cơ sở bất kỳ. CUSTOMER không được gọi API này. Cơ sở ngừng hoạt động vẫn được tra cứu lịch sử.

UC22 chỉ thấy tài khoản CUSTOMER chưa xóa có ít nhất một đơn tại cơ sở đang chọn, kể cả đơn đã hủy. Khách chưa từng có đơn tại cơ sở không hiện trong kết quả; ID khách không thuộc phạm vi trả 404. Header X-User-Id/X-User-Role và danh tính trong body không cấp quyền.

## API

Tiền tố `/api/v1/staff`. Các ID chỉ nhận chữ, số, `_`, `-`, dài 1–128 ký tự. `keyword` tối đa 100 ký tự, tìm chuỗi con theo nghĩa đen, không phân biệt hoa thường; không nhận biểu thức regex từ người dùng. Phân trang `page` từ 0, `size` 1–100, mặc định 20.

| Method | Path | Input ngoài facilityId | data |
| --- | --- | --- | --- |
| GET | `/customers` | keyword tên/SĐT, page, size | items, page, size, totalElements, totalPages |
| GET | `/customers/{id}` | Không | Khách |
| GET | `/customers/{id}/notes` | limit 1–100, mặc định 20 | items, totalElements, limit |
| POST | `/customers/{id}/notes` | JSON text | Ghi chú vừa thêm |
| PATCH | `/customers/{id}/restriction` | JSON mode, expectedVersion | Hạn chế sau cập nhật |
| GET | `/bookings` | day, status, keyword, page, size | items, page, size, totalElements, totalPages |
| GET | `/bookings/{id}` | Không | Chi tiết đơn chỉ đọc |

Khách trả các trường `id, fullName, phone, status, noShowCount, walkIn, restriction`. Hạn chế có `mode, active, requirePrepay, since, version`. Không trả passwordHash, Google subject, email, phiên, toàn bộ profile hoặc ghi chú trong danh sách khách.

### Ghi chú UC22

Body `{"text":"Khách cần hỗ trợ đổi giờ"}`, sau trim dài 1–1000 ký tự. BE tự ghi thời gian UTC, ID nhân viên và facilityId. Response ghi chú có `at, by, facilityId, text`. Thêm nguyên tử vào `users.notes`, không ghi đè toàn bộ tài khoản; dữ liệu cũ thiếu hoặc null notes được xử lý như mảng rỗng.

STAFF/OWNER chỉ đọc ghi chú của cơ sở đang chọn. ADMIN được đọc thêm ghi chú cũ chưa có facilityId của khách đó; không tự chuyển ghi chú cũ sang cơ sở bất kỳ. Danh sách trả ghi chú được thêm gần nhất trước, tối đa limit; totalElements là tổng ghi chú nhìn thấy trong phạm vi. Chưa có sửa/xóa ghi chú.

### Hạn chế UC22

Body ví dụ `{"mode":"FULL_PREPAY","expectedVersion":0}`. expectedVersion bắt buộc là số nguyên JSON không âm; lấy từ restriction.version của lần đọc gần nhất. Dữ liệu cũ chưa có restrictionVersion được đọc là 0. Sai phiên bản hoặc tranh chấp trả HTTP 409 CUSTOMER_CHANGED; FE tải lại dữ liệu trước khi cho lưu tiếp.

| mode | active | requirePrepay | Ý nghĩa |
| --- | --- | --- | --- |
| NONE | false | false | Bỏ hạn chế |
| BLOCK_ONLINE | true | false | Chặn đặt online |
| FULL_PREPAY | true | true | Yêu cầu trả trước toàn bộ |

**Hạn chế nằm trên toàn tài khoản theo model bookingRestriction hiện có, có tác dụng xuyên cơ sở.** facilityId xác định quyền quản lý khách, không biến hạn chế thành dữ liệu riêng của cơ sở. FE phải hiển thị rõ ảnh hưởng này trước khi lưu. noShowCount cũng là chỉ số toàn tài khoản và chỉ đọc ở UC22.

Đổi hạn chế tăng restrictionVersion; gửi lại cùng chế độ và đúng version là no-op. BE dùng cập nhật có điều kiện với cả phiên bản và giá trị hạn chế đã đọc, tránh ghi đè thay đổi đồng thời. Không sửa role, status, noShowCount, authVersion. Luồng đặt sân/thanh toán của A cần đọc và thực thi các cờ hạn chế khi tích hợp; UC22 chỉ quản lý các cờ, không triển khai luồng đặt sân của A.

Thêm ghi chú/đổi hạn chế ghi audit DATA_CHANGE USER sau khi lưu. Nội dung ghi chú không đưa vào audit. Nếu Cassandra lỗi, thay đổi MongoDB vẫn thành công và message thông báo chưa ghi được audit. Không có cache khách cần xóa trong các API này.

### Tra cứu đơn UC23

day là ngày đặt sân `bookingDate`, định dạng yyyy-MM-dd và phải là ngày tồn tại. status nhận HELD, CONFIRMED, CHECKED_IN, COMPLETED, CANCELED, NO_SHOW, EXPIRED. Bỏ query không cần lọc; FE bỏ hẳn day/status nếu chọn tất cả. keyword tìm mã đơn hoặc tên/SĐT hiện tại của khách.

Đơn trả `id, code, facilityId, courtId, sportCode, userId, customerName, customerPhone, bookingDate, slotStarts, status, players, source, startAt, endAt, pricing`. pricing chỉ gồm totalVnd/depositVnd/paidVnd đã lưu, không tính lại giá, thu tiền hay chuyển trạng thái. Khách đã xóa/không còn bản ghi thì thông tin liên hệ null; đơn lịch sử vẫn hiện. ID đơn thuộc cơ sở khác trả 404.

## Lỗi và tích hợp

400 INVALID_REQUEST: dữ liệu sai/thiếu facilityId; 401 UNAUTHORIZED: thiếu/hết phiên; 403 FORBIDDEN: sai vai trò hoặc phạm vi; 404 RESOURCE_NOT_FOUND: không có cơ sở/khách/đơn phù hợp; 409 CUSTOMER_CHANGED: cần tải lại trước khi lưu. Redis xác thực không sẵn sàng trả 503 AUTH_SERVICE_UNAVAILABLE.

Script `sports-booking-db/mongo/01-init.js` bổ sung index bookings `{userId:1,facilityId:1}`. Với DB đã tạo, chạy bổ sung `db.bookings.createIndex({userId:1,facilityId:1})` trong database ứng dụng; không xóa volume hoặc seed lại dữ liệu để thêm index. restrictionVersion và notes.facilityId không bắt buộc migration phá hủy dữ liệu cũ.

Test tự động dùng mock kiểm tra query/aggregation, phạm vi ba vai trò, dữ liệu đầu vào, cập nhật nguyên tử và DTO an toàn. Còn phải kiểm tra aggregation thực tế, dữ liệu cũ, hai request đồng thời, phân quyền bằng phiên Redis thật và audit Cassandra. Request mẫu: [UC22_UC23_STAFF.http](http/UC22_UC23_STAFF.http).

Yêu cầu giao diện: chọn cơ sở trước khi tải; xóa dữ liệu màn hình khi đổi cơ sở; truyền facilityId mọi request; phân trang trên server; dùng version vừa đọc cho form hạn chế; tải lại sau 409; hiển thị message audit nếu có. Không thêm nút thanh toán/check-in/hủy đơn trong phạm vi UC23 của B.

## Việc tiếp theo

BE UC26 đã có API tra cứu audit ADMIN theo ngày/loại hoặc người thao tác/tháng, phân trang cursor; xem [UC26_AUDIT.md](UC26_AUDIT.md). Bước tiếp theo là kiểm tra tích hợp CSDL thật phần B và nối FE theo thứ tự đã thống nhất.
