# API quản lý tài khoản UC04

Phần B cung cấp danh sách tài khoản, khóa/mở khóa và đổi vai trò. Tất cả API dưới đây dùng tiền tố `/api/v1/admin/users`, yêu cầu `Authorization: Bearer <token phiên Redis>` của người dùng ADMIN. Không sử dụng header dev để cấp quyền. FE sẽ được tích hợp sau.

## Danh sách và tìm kiếm

GET `/api/v1/admin/users?keyword=an&role=CUSTOMER&status=ACTIVE&page=0&size=20`.

| Query | Quy tắc |
| --- | --- |
| keyword | Tùy chọn, tìm chuỗi con không phân biệt hoa/thường trong fullName, email hoặc phone; tối đa 100 ký tự sau trim; ký tự regex được hiểu là ký tự thường |
| role | Tùy chọn: CUSTOMER, STAFF, OWNER, ADMIN |
| status | Tùy chọn: ACTIVE, LOCKED |
| page | Số nguyên từ 0, mặc định 0 |
| size | Số nguyên 1–100, mặc định 20 |

Role/status được trim và chuẩn hóa chữ hoa. Khi chọn Tất cả trên FE, bỏ query tương ứng thay vì gửi chuỗi rỗng. Keyword trắng được bỏ qua. Không trả tài khoản có deletedAt. Lọc và phân trang thực hiện trên MongoDB, sắp xếp createdAt giảm dần rồi ID tăng dần. Trang ngoài phạm vi trả items rỗng, không tự chuyển sang trang cuối.

HTTP 200, bên trong ApiResponse.data:

```json
{
  "items": [
    {
      "id": "01JU0001",
      "fullName": "Nguyễn Văn An",
      "email": "an@example.com",
      "phone": "0901000001",
      "role": "CUSTOMER",
      "status": "ACTIVE",
      "createdAt": "2026-11-01T00:00:00Z"
    }
  ],
  "page": 0,
  "size": 20,
  "totalElements": 1,
  "totalPages": 1
}
```

Chỉ bảy trường tài khoản trên được trả. Các trường chưa có dữ liệu có thể null. Không trả passwordHash, googleSubject, authVersion, ghi chú nhân viên, hạn chế đặt sân hoặc dữ liệu phiên.

## Khóa và mở khóa

PATCH `/api/v1/admin/users/{id}/status`, JSON:

```json
{ "status": "LOCKED" }
```

Mở khóa dùng `{ "status": "ACTIVE" }`. Không được tự khóa tài khoản quản trị đang sử dụng. ID lấy từ path, actor lấy từ phiên đã xác thực, IP lấy remote address của request.

## Đổi vai trò

PATCH `/api/v1/admin/users/{id}/role`, JSON:

```json
{ "role": "STAFF" }
```

Chấp nhận CUSTOMER, STAFF, OWNER, ADMIN. Không được tự hạ vai trò của tài khoản quản trị đang sử dụng. Đổi role không tự gán cơ sở quản lý: facilityIds và quyền trên từng cơ sở cần được xử lý ở chức năng tương ứng.

Cả hai PATCH trả HTTP 200 với data là một AdminUserResponse, cùng cấu trúc phần tử trong items. Body DTO chỉ lấy trường tương ứng, các trường dư không được cập nhật. Gửi lại giá trị hiện tại là thao tác không đổi: trả 200, không tăng authVersion và không tạo audit mới.

## Thu hồi phiên và xử lý đồng thời

Mỗi thay đổi role/status thật sự tăng `users.authVersion` cùng thao tác Mongo findAndModify. Phiên mới lưu Redis value theo định dạng `v1:<authVersion>:<userId>`. Khi xác thực, BE so phiên bản trong Redis với giá trị hiện tại trong MongoDB. Do đó phiên cũ không được dùng lại sau khi mở khóa hoặc đổi vai trò; người dùng cần đăng nhập lại.

Phiên cũ từ trước UC04 chỉ lưu userId được coi là authVersion 0. Document chưa có trường authVersion cũng được coi là 0; không cần xóa users hoặc nạp lại seed. Các Redis key cũ có thể còn đến hết TTL nhưng không còn được chấp nhận khi phiên bản đã đổi. Logout một phiên vẫn dùng khóa thu hồi và Lua riêng như UC02.

Status LOCKED bị chặn 403. Sau khi mở khóa, phiên có phiên bản cũ bị chặn 401; chỉ phiên đăng nhập mới dùng được. Thay đổi role cũng thu hồi phiên cũ để người dùng đăng nhập lại với quyền mới.

BE chỉ sửa role hoặc status và tăng authVersion, không save đè toàn bộ UserDocument. Điều kiện cập nhật kiểm tra role/status/authVersion của snapshot vừa đọc từ DB. Nếu có thay đổi bảo mật khác chen vào giữa bước đọc và ghi, trả 409 ACCOUNT_CHANGED. Đây là kiểm tra đồng thời phía server; API chưa cung cấp If-Match hoặc phiên bản do FE gửi.

## Audit và mã lỗi

Sau khi MongoDB cập nhật thành công, AuditService thử ghi hai bảng Cassandra audit_by_day_type và audit_by_user với cùng timeuuid. eventType là DATA_CHANGE, entityType là USER, entityId là ID tài khoản bị sửa. userId trong audit là ADMIN thực hiện thao tác. Detail ghi USER_STATUS_CHANGED hoặc USER_ROLE_CHANGED và giá trị trước/sau; không ghi token hay mật khẩu.

Nếu Cassandra không ghi đủ hai bảng, API vẫn trả 200 với dữ liệu đã lưu và message `Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ; chưa ghi đủ nhật ký Cassandra`. Không hoàn tác việc khóa hoặc thu hồi phiên. Chưa có hàng đợi retry bền vững cho audit.

| HTTP | code | Trường hợp |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Query/body sai, enum sai, page/size ngoài giới hạn |
| 401 | UNAUTHORIZED | Phiên thiếu, hết hạn hoặc phiên bản cũ |
| 403 | FORBIDDEN | Không phải ADMIN, tài khoản bị khóa, tự khóa/tự hạ quyền |
| 404 | RESOURCE_NOT_FOUND | Tài khoản đích không tồn tại hoặc đã xóa |
| 409 | ACCOUNT_CHANGED | Snapshot bảo mật vừa bị thay đổi đồng thời |
| 503 | AUTH_SERVICE_UNAVAILABLE | Redis không thể xác thực phiên |

## Nối FE và kiểm tra sau

FE dùng bảng với tìm kiếm, bộ lọc role/status và phân trang server. Có xác nhận trước khi khóa hoặc đổi vai trò, khóa nút trong lúc gửi, hiển thị nguyên message khi audit chưa ghi đủ. Sau PATCH thành công, tải lại danh sách đang lọc; nếu trang cuối trở thành rỗng thì lùi một trang và tải lại. 409 cần tải lại dữ liệu trước khi người dùng quyết định gửi tiếp.

Request mẫu ở `docs/http/UC04_ADMIN_USERS.http`. Khi tới bước tích hợp, dùng hai tài khoản thực: một ADMIN và một tài khoản đích. Thử list/filter/page, đổi role, thử token cũ, đăng nhập mới, khóa/mở khóa và kiểm tra token cũ không sống lại. Kiểm tra audit theo actor ADMIN và DATA_CHANGE. Không dùng tài khoản ADMIN đang thao tác làm đối tượng khóa thử.
