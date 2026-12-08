# API quản lý sân con UC06

UC06 cung cấp API quản lý sân theo cơ sở. Prefix `/api/v1/owner/facilities/{facilityId}/courts`; mọi request cần Bearer token OWNER hoặc ADMIN. BE kiểm tra quyền qua cùng OwnerFacilityService.requireAccess của UC05, dựa trên facilities.ownerId. OWNER chỉ quản lý cơ sở của mình; ADMIN được quản lý toàn bộ. FE và kiểm tra với CSDL thật thực hiện sau.

## Danh sách và chi tiết

| Method | Path sau prefix | Input | data HTTP 200 |
| --- | --- | --- | --- |
| GET | Không thêm path | keyword, sportCode, status, page, size | items, page, size, totalElements, totalPages |
| GET | `/{courtId}` | ID sân | CourtResponse |
| POST | Không thêm path | Body đầy đủ bên dưới | CourtResponse mới |
| PUT | `/{courtId}` | Body đầy đủ bên dưới | CourtResponse sau sửa |

List luôn lọc facilityId trong MongoDB trước khi phân trang. page mặc định 0, phải >= 0; size mặc định 20, từ 1–100. Keyword tùy chọn, tìm chuỗi con trong name không phân biệt hoa/thường, tối đa 100 ký tự sau trim và coi ký tự regex là ký tự thường. sportCode được trim/chuyển chữ hoa. status để lọc nhận ACTIVE, INACTIVE, MAINTENANCE. Chọn Tất cả thì bỏ query tương ứng, không gửi chuỗi rỗng. Sắp xếp ID tăng dần; trang ngoài phạm vi trả items rỗng.

Sau khi kiểm tra quyền trên cơ sở, GET/PUT còn kiểm tra court.facilityId đúng với facilityId trên path. Biết ID sân của cơ sở khác không cho phép truy cập qua path cơ sở đang sở hữu; trả 404 khi sân không thuộc cơ sở được chọn. ID sân trên path chỉ nhận 1–128 ký tự ASCII chữ/số, gạch ngang hoặc gạch dưới.

## Body tạo và sửa

```json
{
  "sportCode": "BADMINTON",
  "name": "Sân cầu lông mới",
  "status": "ACTIVE",
  "maxPlayers": 4,
  "attributes": { "floor": "THAM_PVC", "indoor": true, "lighting": true },
  "amenities": ["WC", "PARKING"]
}
```

BE sinh ID từ IdGenerator với prefix COURT và lấy facilityId từ path, không nhận ID/facilityId/ownerId từ body để gắn sân. PUT là thay thế đầy đủ các trường chỉnh sửa; phải gửi lại mọi attributes/amenities muốn giữ. Không đổi facilityId hoặc sportCode của sân đã tạo vì các bảng giá, đơn và lịch sử có thể tham chiếu chúng. Để có sân thuộc môn khác, tạo bản ghi mới và xử lý ngừng áp dụng sân cũ theo nghiệp vụ.

Quy tắc dữ liệu:

- sportCode bắt buộc, mã ASCII chữ/số/gạch ngang/gạch dưới, 1–64 ký tự, trim/chuyển chữ hoa. Môn phải thuộc danh sách sports của cơ sở và danh mục SPORT đang áp dụng.
- name sau trim cần 1–150 ký tự.
- maxPlayers bắt buộc là số nguyên JSON từ 1–100; không nhận chuỗi số, số thập phân, null hoặc 0. Đây là giới hạn validation UC06, không tự suy ra số người trong một đơn hoặc kèo thi đấu.
- status khi ghi chỉ nhận ACTIVE hoặc INACTIVE. Không cho ghi MAINTENANCE qua UC06. Sân có status MAINTENANCE không được sửa qua UC06 cho tới khi hoàn tất bảo trì bằng UC24.
- Cơ sở phải ACTIVE mới được tạo/sửa sân. Quản trị vẫn đọc danh sách/chi tiết sân trong cơ sở INACTIVE nhưng cần kích hoạt cơ sở trước khi ghi.
- attributes bắt buộc là object có 1–30 trường. Key gồm chữ ASCII, số, gạch dưới, bắt đầu bằng chữ, tối đa 64 ký tự. Giá trị chỉ nhận chuỗi không trắng tối đa 200 ký tự, boolean hoặc số hữu hạn. Không nhận object/array lồng, null, key chứa dấu chấm hoặc bắt đầu bằng `$`.
- Cần attributes.surface hoặc attributes.floor là mã danh mục SURFACE đang áp dụng. Hỗ trợ cả surface của sân bóng và floor của sân cầu lông trong seed hiện tại. Nếu gửi cả hai, chúng phải cùng mã. Mã được trim/chuyển chữ hoa; các thuộc tính khác như indoor, covered, lighting hoặc size được giữ theo request đã kiểm tra.
- amenities bắt buộc là array, có thể gửi []; tối đa 50 phần tử, các mã được trim/chuyển chữ hoa/gộp trùng và phải thuộc danh mục AMENITY đang áp dụng.

Các trường dư ngoài DTO không được cập nhật. Dữ liệu danh mục cho form lấy qua GET `/api/v1/categories?type=SPORT`, `type=SURFACE`, `type=AMENITY`; FE lọc môn theo sports của cơ sở quản trị đang chọn.

## Response

ApiResponse.data của GET chi tiết và POST/PUT là CourtResponse đã có trong dự án:

```json
{
  "id": "COURT-ID-do-server-sinh",
  "facilityId": "FAC01",
  "sportCode": "BADMINTON",
  "name": "Sân cầu lông mới",
  "status": "ACTIVE",
  "maxPlayers": 4,
  "attributes": { "floor": "THAM_PVC", "indoor": true, "lighting": true },
  "amenities": ["WC", "PARKING"]
}
```

ApiResponse.data.items của list chứa các CourtResponse, cùng metadata phân trang. Không trả catalogVersion nội bộ. API chi tiết cơ sở công khai hiện có chỉ lấy các sân ACTIVE; sân INACTIVE được giữ để quản trị/lịch sử, không có DELETE trong đợt này.

## Transaction và đồng thời

Tạo/sửa dùng TransactionTemplate với bean mongoTransactionManager. Cần MongoDB replica set rs0 theo cấu hình dự án; không thể thay bằng Mongo standalone không hỗ trợ transaction. Không có fallback tự ghi hai document ngoài transaction.

Trong transaction, BE đọc và kiểm tra cơ sở, tăng catalogVersion của cơ sở với điều kiện ownerId, trạng thái ACTIVE, môn thuộc sports và phiên bản snapshot vẫn khớp; sau đó mới insert/update sân. Vì UC05 cũng kiểm tra catalogVersion, UC05 không thể bỏ môn hoặc thay đổi cơ sở đồng thời rồi để UC06 tạo sân dựa trên snapshot cũ. Cập nhật sân còn kiểm tra trạng thái/catalogVersion của sân và tăng phiên bản đó. Document cũ thiếu phiên bản được coi là 0.

Nếu bước ghi sân thất bại, transaction phải rollback cả lần tăng phiên bản cơ sở. BE không retry tự động. Một số xung đột được trả 409 theo kiểm tra snapshot/ConcurrencyFailureException; lỗi commit chưa xác định vẫn là lỗi server và cần kiểm tra lại DB trước khi lặp thao tác tạo.

Cache và audit chỉ được gọi sau khi transaction commit. Cache Redis lịch/giá của cơ sở được vô hiệu hóa qua FacilityCacheInvalidator. Audit dùng DATA_CHANGE, entityType COURT, entityId là ID sân, detail COURT_CREATED hoặc COURT_UPDATED, actor là người dùng đã xác thực.

Nếu dịch vụ phụ trợ lỗi sau commit, vẫn trả HTTP 200 với message `chưa xóa được cache Redis` hoặc `chưa ghi đủ nhật ký Cassandra`; FE cần hiển thị đúng message. Chưa có retry bền vững cho các bước phụ trợ.

## Phạm vi phối hợp với A và C

UC06 không xóa/giải phóng hold, không hủy hoặc đổi đơn đã đặt, không khóa khung Cassandra và chưa đồng bộ Court sang Neo4j. Luồng đặt sân của A phải kiểm tra cả cơ sở và sân ACTIVE trước khi giữ/chốt chỗ. Quy trình MAINTENANCE theo khung giờ và đơn bị ảnh hưởng thuộc UC24 của C; đổi status danh mục không thay thế quy trình đó. UC07 sẽ bổ sung bảng giá, UC06 không tự tạo giá cho sân mới.

Các writer khác thay đổi trạng thái sân/cơ sở cần phối hợp với catalogVersion hoặc cùng điều kiện cập nhật để giữ kiểm tra đồng thời. Phần này cần được kiểm tra trên replica set thật khi tích hợp.

## Mã lỗi và kiểm tra sau

| HTTP | code | Trường hợp |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Query/body sai, danh mục sai, số người sai, đổi sportCode hoặc yêu cầu ghi MAINTENANCE |
| 401 | UNAUTHORIZED | Phiên thiếu/hết hạn/thu hồi |
| 403 | FORBIDDEN | Không phải OWNER/ADMIN hoặc không sở hữu cơ sở |
| 404 | RESOURCE_NOT_FOUND | Cơ sở không tồn tại; sân không tồn tại hoặc không thuộc cơ sở trên path |
| 409 | FACILITY_INACTIVE | Cơ sở không ACTIVE khi ghi |
| 409 | FACILITY_CHANGED | Snapshot cơ sở không còn phù hợp |
| 409 | COURT_CHANGED | Snapshot sân hoặc ghi đồng thời bị xung đột |
| 409 | COURT_UNDER_MAINTENANCE | Sân đang ở trạng thái bảo trì |
| 503 | AUTH_SERVICE_UNAVAILABLE | Redis xác thực phiên không sẵn sàng |

Mẫu request ở `docs/http/UC06_COURTS.http`. Khi tích hợp, kiểm tra tạo/đọc/sửa, list/filter/page, quyền OWNER khác và ADMIN, đổi path để trỏ sân cơ sở khác, validation taxonomy, ngừng áp dụng và cache. Kiểm tra riêng rollback trên MongoDB replica set, xung đột UC05/UC06 và audit sau commit; unit test dùng transaction manager giả chưa chứng minh behavior của DB thật.
