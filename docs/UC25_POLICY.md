# API chính sách đặt cọc và hoàn hủy UC25

Prefix `/api/v1/owner/facilities/{facilityId}/policy`, yêu cầu Bearer token OWNER sở hữu cơ sở hoặc ADMIN. Quyền kiểm tra qua facilities.ownerId và OwnerFacilityService.requireAccess như UC05–UC07. FE và kiểm tra với CSDL thật thực hiện sau.

## Xem bản hiện hành và lịch sử

GET prefix trên lấy bản current true; thêm `?version=1` để xem bản cụ thể của chính cơ sở đó. Query version phải là số nguyên >= 1, bỏ query để lấy hiện hành. Không có chính sách hoặc phiên bản được chọn trả 404 RESOURCE_NOT_FOUND. Được đọc khi cơ sở INACTIVE nhưng ghi yêu cầu cơ sở ACTIVE.

HTTP 200 dùng ApiResponse chung, data gồm id, facilityId, version, current, depositPercent, holdMinutes, graceMinutes, noShowThreshold, cancelTiers, effectiveFrom, createdBy. Các bản lịch sử giữ nguyên nội dung và metadata lúc tạo; chỉ current chuyển false khi thay bằng bản mới. Không có API sửa/xóa nội dung lịch sử.

## Tạo hoặc thay chính sách

PUT prefix trên với JSON đầy đủ:

```json
{
  "expectedVersion": 1,
  "depositPercent": 30,
  "holdMinutes": 5,
  "graceMinutes": 15,
  "noShowThreshold": 3,
  "cancelTiers": [
    { "beforeHours": 24, "refundPercent": 100 },
    { "beforeHours": 6, "refundPercent": 50 },
    { "beforeHours": 0, "refundPercent": 0 }
  ]
}
```

expectedVersion lấy từ GET trước khi sửa. Cơ sở chưa từng có chính sách dùng 0 để tạo v1. Khi v1 hiện hành, gửi 1 tạo v2. Nếu có người lưu trước đó, trả 409 POLICY_CHANGED: tải lại để đối chiếu, không tự đổi expectedVersion rồi gửi lại mù quáng. Nếu lịch sử không có current hoặc current không phải bản mới nhất, BE báo conflict để kiểm tra dữ liệu, không đặt lại version về 1.

Mọi PUT thành công tạo bản mới, kể cả nội dung giống hiện hành. Gửi lại expectedVersion cũ bị 409. ID mới theo `POL-<facilityId>-v<next>`, facilityId từ path, version/current/effectiveFrom/createdBy do server gắn; metadata dư trong body không được dùng để ghi. Bản mới áp dụng ngay, không có lịch kích hoạt tương lai. Response PUT có cùng cấu trúc data với GET và version mới.

## Kiểm tra dữ liệu

Tất cả số bắt buộc là số nguyên JSON, không nhận null, chuỗi số, số thập phân hoặc số vượt Integer.

| Trường | Quy tắc |
| --- | --- |
| expectedVersion | 0–2147483647; 0 chỉ khi chưa có chính sách |
| depositPercent | 0–100, tỷ lệ tiền cọc |
| holdMinutes | 1–30 phút |
| graceMinutes | 0–60 phút |
| noShowThreshold | 1–2147483647 |
| cancelTiers | Array có 1–20 bậc, không có phần tử null |
| beforeHours | Số giờ báo hủy tối thiểu, 0–2147483647 |
| refundPercent | 0–100, tỷ lệ hoàn trên tiền cọc |

beforeHours giảm dần nghiêm ngặt, không trùng; bậc cuối phải là 0. refundPercent không tăng khi báo hủy sát giờ hơn, có thể bằng nhau. Cho phép chỉ một bậc beforeHours 0. Ví dụ 24h/100%, 6h/50%, 0h/0% nghĩa là đủ 24 giờ báo trước dùng 100%, từ 6 đến dưới 24 giờ dùng 50%, từ 0 đến dưới 6 giờ dùng 0%.

Giới hạn phần trăm/phút và ngưỡng tối thiểu bám theo schema policies có sẵn. Kiểm tra thứ tự, trùng mốc, bậc 0 và giới hạn 20 bậc được bổ sung ở BE; ghi trực tiếp DB không thay thế validation này. UC25 chỉ lưu cấu hình, chưa thực hiện hủy/hoàn tiền. A cần kiểm tra thời gian thực tế và quy tắc sau giờ bắt đầu, không làm tròn tăng thời gian báo trước để áp bậc có lợi hơn.

## Transaction và chỉ mục

PUT dùng TransactionTemplate và mongoTransactionManager trên replica set rs0. Sau khi validate và kiểm tra expectedVersion, BE tăng catalogVersion của cơ sở với điều kiện snapshot còn khớp, chuyển current của bản cũ sang false, rồi insert bản mới current true. Chỉ current được sửa ở document cũ; không save đè nội dung. Lỗi transaction phải rollback cả hạ current và ghi mới, không có fallback ghi rời. DuplicateKeyException/ConcurrencyFailureException và WriteConflict/TransientTransactionError được bọc bởi Spring Data trả POLICY_CHANGED. Lỗi commit chưa xác định có thể là lỗi server; đọc lại trước khi quyết định gửi tiếp.

Giữ unique partial index facilityId khi current true để giới hạn một bản hiện hành; bổ sung unique index facilityId/version để bảo vệ lịch sử. Unique constraint của partial index chỉ áp dụng cho document đáp ứng bộ lọc. [Tài liệu MongoDB về partial index](https://www.mongodb.com/docs/v7.0/core/index-partial/).

DB cũ cần chạy lại `sports-booking-db/mongo/01-init.js` để thêm index phiên bản. Nếu có version trùng, điều tra dữ liệu thay vì tự xóa lịch sử. Đã kiểm tra chuyển current và insert mới cùng transaction với các unique index trên MongoDB 7 replica set thật bằng MemberBIntegrationIT, gồm cập nhật đồng thời; các trường hợp phục hồi sau lỗi khác vẫn cần nghiệm thu riêng.

## Snapshot của đơn

UC25 không ghi vào bookings. Đơn cũ dùng policySnapshot đã lưu, không tra chính sách hiện hành để tính lại cọc/hoàn tiền.

Factory `PolicyResponse.from(policy).toBookingSnapshot()` dành cho A tạo bản sao policyId, version, depositPercent, graceMinutes và cancelTiers theo model BookingDocument.PolicySnapshot hiện có. Tier được copy thành object mới, không chia sẻ tham chiếu có thể sửa với document chính sách hoặc snapshot khác. A phải lưu snapshot ở đúng bước chốt đơn và không tin tỷ lệ/version do browser gửi. API quản trị vẫn yêu cầu OWNER/ADMIN.

holdMinutes/noShowThreshold không nằm trong model snapshot hiện tại; A dùng theo nghiệp vụ tương ứng. UC25 không tự thay thời hạn hold hoặc hạn chế khách đã tồn tại.

## Cache audit và seed

Sau commit, xóa đúng `sb:cache:policy:<facilityId>`; key chưa tồn tại cũng được coi là đã sạch. Không xóa hold, session, đơn hoặc cache cơ sở khác. GET UC25 đọc từ MongoDB.

Audit DATA_CHANGE có entityType POLICY, entityId ID bản mới, detail POLICY_VERSION_CREATED vN, actor/role từ phiên. Redis/Cassandra lỗi sau commit vẫn trả HTTP 200 cùng dữ liệu đã lưu, message báo `chưa xóa được cache chính sách Redis` hoặc `chưa ghi đủ nhật ký Cassandra`. Chưa có retry bền vững.

Seed policies chỉ khởi tạo cho cơ sở chưa có bất kỳ lịch sử nào, không thay hoặc bật lại v1 khi v2 đã tồn tại. Test bằng `node --test src/test/js/policy-seed.test.cjs`. Collection khác trong seed vẫn replace/upsert dữ liệu mẫu; seed đầy đủ dùng trên DB thử nghiệm theo quy trình nhóm.

## Mã lỗi và tích hợp FE

400 INVALID_REQUEST cho dữ liệu sai; 401 UNAUTHORIZED cho phiên thiếu/hết hạn; 403 FORBIDDEN cho thiếu quyền; 404 RESOURCE_NOT_FOUND cho bản không tồn tại; 409 POLICY_CHANGED cho version cũ/lịch sử không nhất quán/tranh chấp; 409 FACILITY_INACTIVE hoặc FACILITY_CHANGED theo cơ sở; 503 AUTH_SERVICE_UNAVAILABLE khi Redis không xác thực được phiên.

FE đọc current trước khi mở form, giữ expectedVersion từ response, gửi đầy đủ trường và hiển thị phiên bản mới sau 200. GET hiện hành trả 404 thì hiển thị chưa có chính sách và cho tạo với expectedVersion 0, không giả định chính sách mặc định đã lưu. Metadata chỉ đọc; lịch sử chọn bằng query version. Hiển thị lỗi BE và message dịch vụ phụ trợ đúng thực tế.

Request mẫu: `docs/http/UC25_POLICY.http`. MemberBIntegrationIT đã thử v1→v2 trên index thật, một current, nội dung v1 còn nguyên, hai PUT cùng expectedVersion (một 200/một 409) và xóa cache. Còn cần nghiệm thu lỗi insert rollback và snapshot đơn cũ cùng luồng A; xem [báo cáo tích hợp](INTEGRATION_THANH_VIEN_B.md).

## Việc BE tiếp theo

UC22–UC23 và UC26 đã có backend, xem [khách/đơn](UC22_UC23_STAFF.md) và [audit](UC26_AUDIT.md). Bước tiếp theo của B là kiểm tra tích hợp CSDL thật, sau đó nối FE theo kế hoạch.
