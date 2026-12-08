# API bảng giá UC07

UC07 bổ sung quản lý quy tắc giá theo cơ sở/môn/sân, loại ngày, khung giờ và thời gian hiệu lực. API ghi yêu cầu OWNER sở hữu cơ sở hoặc ADMIN. API tra giá một khung giờ được đọc công khai để màn hình lịch sử dụng. FE và kiểm tra với MongoDB/Redis/Cassandra thật thực hiện sau.

## API quản trị

Prefix `/api/v1/owner/facilities/{facilityId}/price-rules`, Authorization Bearer của phiên Redis.

| Method | Path sau prefix | Input | data HTTP 200 |
| --- | --- | --- | --- |
| GET | Không thêm path | sportCode, dayType, band, scope, courtId, page, size | items, page, size, totalElements, totalPages |
| GET | `/{id}` | ID quy tắc thuộc cơ sở | PriceRuleResponse |
| POST | Không thêm path | Body đầy đủ | PriceRuleResponse mới |
| PUT | `/{id}` | Body đầy đủ | PriceRuleResponse sau sửa |

List mặc định page 0, size 20; page >= 0, size 1–100. Sắp xếp sportCode, dayType, fromTime, ID tăng dần. Query tùy chọn khi chọn Tất cả phải được bỏ đi, không gửi chuỗi rỗng. scope mặc định ALL, nhận ALL/GENERAL/COURT: GENERAL chỉ giá chung courtId null hoặc thiếu; COURT chỉ quy tắc có courtId. Có thể lọc courtId cụ thể đã xác nhận thuộc cơ sở, nhưng không kết hợp courtId với scope GENERAL. List trả cả quy tắc đã hết hạn và tương lai để quản trị xem đầy đủ.

Mỗi request kiểm tra quyền cơ sở bằng OwnerFacilityService.requireAccess. Đổi facilityId trên path không cho phép truy cập quy tắc hoặc sân của cơ sở khác. OWNER chỉ có phạm vi facilities.ownerId của mình; ADMIN được toàn bộ. Khi ghi, cơ sở phải ACTIVE.

## Body và response

```json
{
  "sportCode": "BADMINTON",
  "courtId": null,
  "dayType": "WEEKDAY",
  "band": "PEAK",
  "fromTime": "17:00",
  "toTime": "22:00",
  "priceVnd": 120000,
  "validFrom": "2026-01-01T00:00:00Z",
  "validTo": null
}
```

courtId null hoặc bỏ qua nghĩa là giá chung cho mọi sân cùng môn tại cơ sở. Gửi ID sân cụ thể nghĩa là giá riêng cho sân đó. Body không cấp facilityId, ID hoặc quyền; facilityId lấy từ path, ID mới do IdGenerator tạo với prefix PR.

PriceRuleResponse gồm id, facilityId và các trường trong body. Không trả catalogVersion nội bộ. PUT thay đầy đủ các trường chỉnh sửa nhưng không cho đổi sportCode hoặc courtId của quy tắc đã tạo; không có DELETE hoặc active flag trong đợt này.

Quy tắc validation:

- sportCode: mã ASCII 1–64 ký tự, trim/chuyển chữ hoa, phải thuộc sports của cơ sở và danh mục SPORT đang áp dụng.
- courtId nếu có phải là sân ACTIVE, cùng cơ sở và cùng môn; chuỗi rỗng không thay thế null. ID chỉ gồm ASCII chữ/số, gạch ngang/gạch dưới, dài 1–128 ký tự.
- dayType: WEEKDAY, WEEKEND hoặc HOLIDAY; band: PEAK hoặc OFFPEAK. Được trim/chuyển chữ hoa.
- fromTime/toTime: HH:00 trong 00:00–23:00, fromTime < toTime cùng ngày, nằm trong giờ hoạt động cơ sở có khung 60 phút. Chưa có giờ qua đêm hoặc khung 30 phút.
- priceVnd: số nguyên JSON từ 1 đến 1.000.000.000, đơn vị VND cho một khung 60 phút. Giới hạn này là validation của đợt UC07; không nhận giá 0, chuỗi số, số thập phân hoặc số vượt long.
- validFrom bắt buộc; validTo null nghĩa là không có ngày kết thúc, nếu có phải sau validFrom. Gửi thời gian ISO 8601 có múi giờ; lưu Instant, độ chính xác tối đa mili giây để khớp MongoDB BSON Date.

Giờ fromTime/toTime là giờ địa phương sân; validFrom/validTo là thời điểm có múi giờ. Ví dụ để bắt đầu lúc 00:00 ngày 01/01/2027 ở Việt Nam, có thể gửi `2027-01-01T00:00:00+07:00`, tương ứng `2026-12-31T17:00:00Z`. FE cần chuyển thời gian UTC trong response sang giờ Việt Nam khi hiển thị.

## Chống chồng lấp

Trong cùng facilityId, sportCode, dayType và courtId, không cho hai quy tắc chồng cả khoảng giờ chơi lẫn khoảng hiệu lực. band chỉ là nhãn, không tạo mức ưu tiên và không tránh kiểm tra chồng lấp.

Khoảng giờ là `[fromTime, toTime)`; hiệu lực là `[validFrom, validTo)`, với null là không giới hạn phía sau. Hai quy tắc giáp nhau đúng mốc không chồng: 05:00–17:00 và 17:00–22:00; hoặc quy tắc cũ kết thúc đúng lúc quy tắc mới bắt đầu.

Giá chung và giá riêng sân có courtId khác nhau nên được phép cùng giờ/cùng thời gian. Hai sân khác nhau cũng có thể có giá riêng khác nhau. Các quy tắc cùng phạm vi nhưng khác loại ngày được độc lập.

Ví dụ đổi sang giá mới từ đầu năm: PUT quy tắc cũ để validTo bằng thời điểm chuyển giá, sau đó POST quy tắc mới với validFrom đúng thời điểm đó. Không thể thêm một quy tắc mới đè lên quy tắc cũ còn hiệu lực vô hạn trong cùng phạm vi. Hai request này chưa phải thao tác thay giá hàng loạt nguyên tử; phải kiểm tra cả hai thành công và tránh tạo khoảng trống cấu hình.

## Tra giá cho lịch và đặt sân

GET `/api/v1/courts/{courtId}/price?day=2026-11-26&slotStart=18:00` là API công khai, không cần phiên. day là ngày hợp lệ yyyy-MM-dd; slotStart dạng HH:00, toàn bộ khung 60 phút phải nằm trong giờ hoạt động. Sân và cơ sở đều phải ACTIVE. Endpoint đọc dữ liệu giá trực tiếp từ MongoDB, không dùng giá Redis có thể cũ.

ApiResponse.data:

```json
{
  "courtId": "FAC01-BM-01",
  "facilityId": "FAC01",
  "sportCode": "BADMINTON",
  "day": "2026-11-26",
  "slotStart": "18:00",
  "slotEnd": "19:00",
  "dayType": "WEEKDAY",
  "band": "PEAK",
  "priceRuleId": "PR-ID",
  "priceVnd": 120000,
  "currency": "VND"
}
```

CourtPricingService.resolve là helper BE cho A, dùng cùng logic với endpoint:

1. Ngày trùng meta.date của danh mục HOLIDAY đang áp dụng dùng HOLIDAY; nếu không thì thứ Bảy/Chủ nhật dùng WEEKEND, còn lại WEEKDAY. Ngày lễ nhiều ngày hoặc qua năm cần có các date tương ứng trong danh mục.
2. Lọc quy tắc đúng cơ sở, môn, loại ngày, phủ trọn khung 60 phút và hiệu lực tại thời điểm bắt đầu chơi ở múi giờ IdGenerator.VN_ZONE (Asia/Ho_Chi_Minh).
3. Nếu có giá riêng của sân thì chọn giá riêng; nếu không dùng giá chung courtId null/thiếu. Không fallback sang giá của sân khác hoặc loại ngày khác.
4. Không có giá trả 409 PRICE_NOT_CONFIGURED. Có nhiều giá cùng mức ưu tiên trả 409 PRICE_RULE_OVERLAP, kể cả dữ liệu cũ nhập trực tiếp vi phạm quy tắc. Không tự chọn giá cao/thấp hoặc trả 0.

Giá được xác định cho toàn bộ khung theo thời điểm bắt đầu chơi. Quote chỉ là thông tin giá, không giữ chỗ hoặc đảm bảo giá không đổi. A cần gọi resolver ở BE khi tính/chốt đơn, không tin priceVnd từ browser, và lưu snapshot số tiền/quy tắc giá vào đơn. UC07 không tự sửa đơn đã đặt, thanh toán hoặc lịch sử khi giá thay đổi. Lưới lịch của A và FE chưa được nối trong đợt BE này.

## Transaction và cache

POST/PUT dùng mongoTransactionManager trên replica set rs0. Trong transaction, BE kiểm tra và tăng catalogVersion của cơ sở, kiểm tra chồng lấp rồi ghi quy tắc giá; PUT còn kiểm tra catalogVersion của quy tắc. Các writer UC05/06/07 cùng ghi document cơ sở nên không thể cùng commit trên snapshot cũ để bỏ qua xung đột giá hoặc thay đổi sân/cơ sở. Request xung đột không tự retry.

Kiểm tra snapshot/ConcurrencyFailureException trả 409; lỗi commit chưa xác định vẫn có thể là lỗi server và cần đọc lại DB trước khi lặp POST. Không có fallback ghi ngoài transaction. Document cũ chưa có catalogVersion được coi là 0.

Chỉ sau commit mới xóa cache lịch/giá của cơ sở qua FacilityCacheInvalidator và ghi audit DATA_CHANGE, entityType PRICE_RULE, entityId ID quy tắc. Detail chứa PRICE_RULE_CREATED/PRICE_RULE_UPDATED và giá mới. Redis/Cassandra lỗi sau commit vẫn trả HTTP 200, message báo phần chưa hoàn tất. Chưa có retry bền vững; cache lịch của A có thể cũ tới TTL nếu vô hiệu hóa thất bại, còn endpoint quote vẫn đọc nguồn MongoDB.

## Mã lỗi và kiểm tra sau

400 INVALID_REQUEST cho dữ liệu/giờ/giá sai hoặc đổi phạm vi; 401 UNAUTHORIZED cho phiên thiếu/hết hạn; 403 FORBIDDEN cho không có quyền; 404 RESOURCE_NOT_FOUND cho quy tắc/sân không thuộc cơ sở hoặc sân/cơ sở ngừng hoạt động ở quote; 409 FACILITY_INACTIVE, FACILITY_CHANGED, PRICE_RULE_CHANGED, PRICE_RULE_OVERLAP hoặc PRICE_NOT_CONFIGURED theo tình huống; 503 AUTH_SERVICE_UNAVAILABLE khi Redis không xác thực được phiên.

Mẫu gọi ở `docs/http/UC07_PRICING.http`. Bước kiểm tra tích hợp cần thử các mốc giáp giờ, giáp hiệu lực, hai request tạo giá trùng đồng thời, giá riêng/chung, ngày lễ/cuối tuần, OWNER khác, cache và audit sau commit. Unit test xác nhận logic/query/transaction callback; rollback và khóa đồng thời trên replica set thật còn cần kiểm tra.

## Công việc BE tiếp theo

UC25 chính sách có phiên bản đã có code và hợp đồng tại `docs/UC25_POLICY.md`. Bước BE tiếp theo là UC22–UC23: tìm khách, ghi chú/hạn chế và tra cứu đơn theo phạm vi cơ sở. A vẫn cần nối policySnapshot của đơn để tính hoàn tiền độc lập với chính sách mới.
