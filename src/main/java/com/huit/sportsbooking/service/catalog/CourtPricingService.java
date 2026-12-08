package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.SlotPriceResponse;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.*;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.stereotype.Service;

import java.time.*;
import java.util.List;

/** Shared read-only resolver for schedule/checkout. Always query source prices, never a stale Redis quote. */
@Service
public class CourtPricingService {
    private final CourtMongoRepository courts;
    private final FacilityMongoRepository facilities;
    private final CategoryMongoRepository categories;
    private final MongoTemplate mongo;

    public CourtPricingService(CourtMongoRepository courts, FacilityMongoRepository facilities,
                                 CategoryMongoRepository categories, MongoTemplate mongo) {
        this.courts = courts;
        this.facilities = facilities;
        this.categories = categories;
        this.mongo = mongo;
    }

    public SlotPriceResponse resolve(String courtId, LocalDate day, String slotStart) {
        if (courtId == null || !courtId.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("Mã sân không hợp lệ");
        if (day == null || slotStart == null || !slotStart.matches("(?:[01][0-9]|2[0-3]):00")) throw invalid("Cần ngày và slotStart dạng HH:00");
        CourtDocument court = courts.findById(courtId).filter(c -> "ACTIVE".equals(c.getStatus()))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy sân đang hoạt động"));
        FacilityDocument facility = facilities.findById(court.getFacilityId()).filter(f -> "ACTIVE".equals(f.getStatus()))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy cơ sở đang hoạt động"));
        if (facility.getSports() == null || !facility.getSports().contains(court.getSportCode())) throw invalid("Môn của sân không thuộc cơ sở");
        LocalTime start = LocalTime.parse(slotStart);
        if (facility.getHours() == null || facility.getHours().getSlotMinutes() != 60) throw invalid("Cơ sở chưa có khung giờ 60 phút hợp lệ");
        LocalTime open = facilityHour(facility.getHours().getOpen());
        LocalTime close = facilityHour(facility.getHours().getClose());
        if (!open.isBefore(close)) throw invalid("Giờ hoạt động cơ sở không hợp lệ");
        if (!start.isBefore(close) || start.isBefore(open) || start.getHour() == 23 || start.plusHours(1).isAfter(close)) {
            throw invalid("Khung 60 phút phải nằm trọn trong giờ hoạt động");
        }
        String end = start.plusHours(1).toString();
        boolean holiday = categories.findByTypeAndActiveTrue("HOLIDAY").stream()
                .anyMatch(c -> c.getMeta() != null && day.toString().equals(c.getMeta().get("date")));
        String type = holiday ? "HOLIDAY" : day.getDayOfWeek() == DayOfWeek.SATURDAY || day.getDayOfWeek() == DayOfWeek.SUNDAY ? "WEEKEND" : "WEEKDAY";
        Instant slotTime = day.atTime(start).atZone(IdGenerator.VN_ZONE).toInstant();
        Query query = Query.query(new Criteria().andOperator(Criteria.where("facilityId").is(facility.getId()),
                Criteria.where("sportCode").is(court.getSportCode()), Criteria.where("dayType").is(type),
                Criteria.where("fromTime").lte(slotStart), Criteria.where("toTime").gte(end),
                Criteria.where("validFrom").lte(slotTime),
                new Criteria().orOperator(Criteria.where("validTo").is(null), Criteria.where("validTo").gt(slotTime)),
                new Criteria().orOperator(Criteria.where("courtId").is(null), Criteria.where("courtId").is(courtId))));
        List<PriceRuleDocument> matches = mongo.find(query, PriceRuleDocument.class);
        List<PriceRuleDocument> specific = matches.stream().filter(p -> courtId.equals(p.getCourtId())).toList();
        List<PriceRuleDocument> selected = specific.isEmpty() ? matches.stream().filter(p -> p.getCourtId() == null).toList() : specific;
        if (selected.isEmpty()) throw new AppException(ErrorCode.PRICE_NOT_CONFIGURED, "Chưa có giá cho sân/ngày/khung giờ này");
        if (selected.size() != 1) throw new AppException(ErrorCode.PRICE_RULE_OVERLAP, "Có nhiều giá cùng mức ưu tiên; cần quản trị viên sửa cấu hình");
        PriceRuleDocument price = selected.getFirst();
        if (price.getPriceVnd() < 1 || price.getPriceVnd() > 1_000_000_000L) throw invalid("Giá lưu trong DB không hợp lệ");
        return new SlotPriceResponse(courtId, facility.getId(), court.getSportCode(), day, slotStart, end, type,
                price.getBand(), price.getId(), price.getPriceVnd(), "VND");
    }

    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
    private LocalTime facilityHour(String value) {
        if (value == null || !value.matches("(?:[01][0-9]|2[0-3]):00")) throw invalid("Giờ hoạt động cơ sở không hợp lệ");
        return LocalTime.parse(value);
    }
}
