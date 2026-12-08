package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.staff.*;
import com.huit.sportsbooking.model.enums.BookingStatus;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Service;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.regex.Pattern;

/** UC23 read-only lookup; creation/payment/cancel/check-in remain module A responsibilities. */
@Service
public class StaffBookingService {
    private final StaffFacilityAccess access;
    private final MongoTemplate mongo;
    public StaffBookingService(StaffFacilityAccess access, MongoTemplate mongo) { this.access = access; this.mongo = mongo; }

    public StaffBookingPage list(String actorId, String role, String facilityId, String day, String status, String keyword, int page, int size) {
        access.require(actorId, role, facilityId);
        StaffQueries.page(page, size);
        Document match = new Document("facilityId", facilityId);
        if (day != null) match.append("bookingDate", day(day));
        if (status != null) {
            try { match.append("status", BookingStatus.valueOf(status.trim().toUpperCase(Locale.ROOT)).name()); }
            catch (IllegalArgumentException ex) { throw StaffQueries.invalid("Trạng thái đơn không hợp lệ"); }
        }
        List<Document> pipeline = new ArrayList<>(List.of(new Document("$match", match), customerLookup(),
                new Document("$unwind", new Document("path", "$_customer").append("preserveNullAndEmptyArrays", true))));
        Pattern search = StaffQueries.keyword(keyword);
        if (search != null) pipeline.add(new Document("$match", new Document("$or", List.of(new Document("code", search),
                new Document("_customer.fullName", search), new Document("_customer.phone", search)))));
        pipeline.add(StaffQueries.facet(page, size, new Document("bookingDate", -1).append("startAt", -1).append("_id", 1), projection()));
        Document facet = mongo.aggregate(StaffQueries.aggregation(pipeline), "bookings", Document.class).getUniqueMappedResult();
        List<StaffBookingResponse> items = facet == null ? List.of() : facet.getList("items", Document.class, List.of()).stream().map(StaffBookingResponse::from).toList();
        long total = StaffQueries.total(facet);
        return new StaffBookingPage(items, page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }

    public StaffBookingResponse get(String actorId, String role, String facilityId, String bookingId) {
        access.require(actorId, role, facilityId);
        StaffQueries.id(bookingId);
        Document result = mongo.aggregate(StaffQueries.aggregation(List.of(new Document("$match", new Document("_id", bookingId).append("facilityId", facilityId)),
                customerLookup(), new Document("$unwind", new Document("path", "$_customer").append("preserveNullAndEmptyArrays", true)),
                new Document("$project", projection()))), "bookings", Document.class).getUniqueMappedResult();
        if (result == null) throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn trong cơ sở này");
        return StaffBookingResponse.from(result);
    }
    private Document customerLookup() {
        return new Document("$lookup", new Document("from", "users").append("let", new Document("customerId", "$userId"))
                .append("pipeline", List.of(new Document("$match", new Document("$expr", new Document("$eq", List.of("$_id", "$$customerId"))).append("deletedAt", null)),
                        new Document("$project", new Document("_id", 0).append("fullName", 1).append("phone", 1))))
                .append("as", "_customer"));
    }
    private Document projection() {
        return new Document("_id", 1).append("code", 1).append("facilityId", 1).append("courtId", 1).append("sportCode", 1)
                .append("userId", 1).append("bookingDate", 1).append("slotStarts", 1).append("status", 1).append("players", 1)
                .append("source", 1).append("startAt", 1).append("endAt", 1).append("pricing.totalVnd", 1)
                .append("pricing.depositVnd", 1).append("pricing.paidVnd", 1).append("_customer", 1);
    }
    private String day(String value) {
        if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw StaffQueries.invalid("day cần yyyy-MM-dd");
        try { return LocalDate.parse(value).toString(); }
        catch (DateTimeParseException ex) { throw StaffQueries.invalid("Ngày không hợp lệ"); }
    }
}
