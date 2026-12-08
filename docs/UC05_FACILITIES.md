# API quản lý cơ sở UC05

Phần B bổ sung API quản trị cơ sở trước khi làm UC06 sân con và UC07 bảng giá. Base path `/api/v1/owner/facilities`; mọi request yêu cầu Bearer token của OWNER hoặc ADMIN. FE và kiểm tra với CSDL thật thực hiện sau theo kế hoạch đã thống nhất.

## Phạm vi quyền

OWNER chỉ xem/sửa cơ sở có `facilities.ownerId` bằng ID của mình từ phiên đã xác thực. ADMIN xem/sửa được mọi cơ sở. Danh sách OWNER được lọc ngay trong truy vấn MongoDB, không tải toàn bộ rồi lọc ở FE. Header dev và role/userId trong query/body không cấp quyền.

`ownerId` là nguồn kiểm tra quyền OWNER của UC05. Mảng `users.facilityIds` hiện có ở seed không dùng thay thế quyền sở hữu, cũng chưa được tự đồng bộ khi tạo cơ sở mới. Các chức năng cần phạm vi STAFF phải triển khai phân công nhân viên riêng.

## Danh sách và chi tiết quản trị

| Method | Path | Input | data thành công |
| --- | --- | --- | --- |
| GET | `/api/v1/owner/facilities` | Query keyword, status, page, size | items, page, size, totalElements, totalPages |
| GET | `/api/v1/owner/facilities/{id}` | ID trên path | ManagedFacilityResponse |
| POST | `/api/v1/owner/facilities` | JSON đầy đủ bên dưới | ManagedFacilityResponse vừa tạo |
| PUT | `/api/v1/owner/facilities/{id}` | JSON đầy đủ bên dưới | ManagedFacilityResponse sau sửa |

Tất cả response thành công dùng HTTP 200 và ApiResponse chung. List mặc định page 0, size 20; page >= 0, size 1–100. Keyword tìm chuỗi con trong tên cơ sở, không phân biệt hoa/thường, tối đa 100 ký tự sau trim; ký tự regex được hiểu là ký tự thường. status tùy chọn ACTIVE/INACTIVE, được trim/chuyển chữ hoa. Khi chọn Tất cả, bỏ query status thay vì gửi chuỗi rỗng. Sắp xếp ID tăng dần, trang ngoài phạm vi trả items rỗng. Quản trị được xem cả cơ sở INACTIVE trong phạm vi quyền của mình.

## Body tạo và sửa

```json
{
  "name": "Cơ sở cầu lông mới",
  "address": {
    "street": "140 Lê Trọng Tấn",
    "district": "Tân Phú",
    "city": "TP.HCM"
  },
  "longitude": 106.6286,
  "latitude": 10.8069,
  "hours": { "open": "05:00", "close": "22:00", "slotMinutes": 60 },
  "sports": ["BADMINTON"],
  "status": "ACTIVE"
}
```

Khi OWNER tạo, BE gắn ownerId bằng ID của actor. Có thể bỏ ownerId; gửi ownerId người khác bị 403. Khi ADMIN tạo, bắt buộc thêm ownerId của tài khoản OWNER đang ACTIVE và chưa xóa. BE sinh ID theo IdGenerator với prefix FAC; body không được chọn ID.

Khi sửa, ownerId có thể bỏ hoặc gửi lại giá trị hiện tại. UC05 chưa hỗ trợ chuyển chủ cơ sở, kể cả với ADMIN. PUT cần đủ các trường chỉnh sửa; không ghi đè toàn bộ document hoặc các số liệu do thành viên C bổ sung. BE chỉ sửa name, address, location, hours, sports, status và tăng catalogVersion nội bộ.

Quy tắc kiểm tra:

- name: trim, 1–150 ký tự.
- address bắt buộc; street 1–250 ký tự, district và city 1–100 ký tự sau trim.
- longitude/latitude bắt buộc là số hữu hạn; longitude trong [-180, 180], latitude trong [-90, 90]. Lưu GeoJSON Point theo thứ tự kinh độ rồi vĩ độ, tương thích index 2dsphere có sẵn.
- hours bắt buộc. Đợt này giữ khung 60 phút theo code nền: slotMinutes phải là số nguyên JSON 60; giờ dạng HH:00 từ 00:00 đến 23:00, open < close cùng ngày. Chưa hỗ trợ qua đêm, 24:00 hoặc khung 30 phút. Mẫu seed vẫn dùng 05:00–22:00. Thành viên A cần đọc cấu hình giờ cơ sở khi hoàn thiện lịch đặt sân.
- sports: 1–50 phần tử, trim/chuyển chữ hoa và gộp mã trùng; chỉ nhận mã từ danh mục SPORT đang áp dụng. Không được bỏ môn vẫn còn court ACTIVE của môn đó trong cơ sở.
- status: ACTIVE hoặc INACTIVE, trim/chuyển chữ hoa.
- ID trên path: 1–128 ký tự chữ ASCII, số, gạch ngang hoặc gạch dưới.

ManagedFacilityResponse có các trường id, name, address, longitude, latitude, hours, sports, status, ownerId. Address/hours là object giống request. Không trả catalogVersion nội bộ. Với document cũ thiếu một số dữ liệu, các trường tương ứng có thể null.

## Tác động đến API công khai và dữ liệu khác

GET `/api/v1/facilities` và GET `/api/v1/facilities/{id}` vẫn dùng DTO công khai cũ: fullAddress/openHours là chuỗi, không trả ownerId. Danh sách chỉ có ACTIVE; chi tiết INACTIVE trả 404. API quản trị dùng DTO riêng để FE có đủ trường điền form.

Không có DELETE trong đợt này; dùng PUT status INACTIVE để ngừng hiển thị cơ sở. Việc này không xóa sân, không hủy đơn đã đặt và không tự sửa lịch sử. Luồng tạo đơn của A phải kiểm tra trạng thái cơ sở để ngăn đặt mới tại cơ sở INACTIVE; UC05 không tự triển khai nghiệp vụ đặt sân.

## Đồng thời và dịch vụ phụ trợ

PUT kiểm tra ownerId/catalogVersion của snapshot vừa đọc trước khi cập nhật. Nếu có thay đổi chen giữa bước đọc và ghi, trả 409 FACILITY_CHANGED để tải lại. Document cũ chưa có catalogVersion được coi là 0. Đây là kiểm tra đồng thời phía server, chưa có If-Match do FE gửi.

Sau khi PUT lưu MongoDB, BE xóa cache Redis theo prefix `sb:cache:sched:<facilityId>:*` và `sb:cache:price:<facilityId>:*:*` bằng SCAN theo lô, không quét/xóa dữ liệu hold hoặc booking. Tạo mới chưa có cache cần xóa.

Tạo/sửa ghi DATA_CHANGE vào hai bảng audit Cassandra qua AuditService. entityType FACILITY, entityId là ID cơ sở, actor là người dùng đã xác thực; detail FACILITY_CREATED hoặc FACILITY_UPDATED.

Nếu Redis hoặc Cassandra lỗi sau khi lưu, API vẫn trả HTTP 200 và message nêu phần chưa hoàn tất: `chưa xóa được cache Redis` hoặc `chưa ghi đủ nhật ký Cassandra`. FE phải hiển thị message thực tế, không giả định hoàn tác. Chưa có retry bền vững cho các bước phụ trợ này; cache cũ có thể còn tới TTL hoặc lần vô hiệu hóa thành công kế tiếp. Chưa đồng bộ Facility sang Neo4j trong UC05.

## Mã lỗi và nghiệm thu

| HTTP | code | Trường hợp |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Query/body sai, tọa độ/giờ/môn không hợp lệ, chủ không phải OWNER ACTIVE hoặc yêu cầu chuyển chủ |
| 401 | UNAUTHORIZED | Phiên thiếu/hết hạn/thu hồi |
| 403 | FORBIDDEN | Không phải OWNER/ADMIN, cơ sở thuộc OWNER khác, OWNER tạo cho người khác |
| 404 | RESOURCE_NOT_FOUND | ID cơ sở không tồn tại; hoặc chi tiết công khai của cơ sở INACTIVE |
| 409 | FACILITY_CHANGED | Snapshot cơ sở bị thay đổi đồng thời |
| 409 | FACILITY_HAS_ACTIVE_COURTS | Bỏ môn còn sân ACTIVE |
| 503 | AUTH_SERVICE_UNAVAILABLE | Không xác thực được phiên do Redis lỗi |

Mẫu request tại `docs/http/UC05_FACILITIES.http`. Khi kiểm tra tích hợp, thử OWNER tạo cơ sở, tải lại bằng API quản trị, thử OWNER khác truy cập, thử ADMIN, sửa địa chỉ/tọa độ/giờ, ngừng hiển thị rồi gọi API công khai. Kiểm tra MongoDB GeoJSON, cache chỉ trong phạm vi cơ sở và audit của actor. Việc tạo/sửa sân con và giá thực hiện ở UC06/UC07 tiếp theo.
