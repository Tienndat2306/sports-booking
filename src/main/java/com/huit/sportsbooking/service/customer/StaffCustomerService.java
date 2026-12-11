package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.staff.*;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.service.account.AuditService;
import org.bson.Document;
import org.springframework.data.mongodb.core.*;
import org.springframework.data.mongodb.core.aggregation.AggregationUpdate;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.stereotype.Service;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.regex.Pattern;

@Service
public class StaffCustomerService {
    private final StaffFacilityAccess access;
    private final UserMongoRepository users;
    private final MongoTemplate mongo;
    private final AuditService audit;
    public StaffCustomerService(StaffFacilityAccess access, UserMongoRepository users, MongoTemplate mongo, AuditService audit) {
        this.access = access; this.users = users; this.mongo = mongo; this.audit = audit;
    }

    public StaffCustomerPage list(String actorId, String role, String facilityId, String keyword, int page, int size) {
        access.require(actorId, role, facilityId);
        StaffQueries.page(page, size);
        Document match = new Document("role", "CUSTOMER").append("deletedAt", null);
        Pattern search = StaffQueries.keyword(keyword);
        if (search != null) match.append("$or", List.of(new Document("fullName", search), new Document("phone", search)));
        Document relation = new Document("$lookup", new Document("from", "bookings").append("let", new Document("customerId", "$_id"))
                .append("pipeline", List.of(new Document("$match", new Document("$expr", new Document("$and", List.of(
                                new Document("$eq", List.of("$userId", "$$customerId")),
                                new Document("$eq", List.of("$facilityId", new Document("$literal", facilityId))))))),
                        new Document("$limit", 1), new Document("$project", new Document("_id", 1))))
                .append("as", "_scopeBookings"));
        Document facet = mongo.aggregate(StaffQueries.aggregation(List.of(new Document("$match", match), relation,
                new Document("$match", new Document("_scopeBookings.0", new Document("$exists", true))),
                StaffQueries.facet(page, size, new Document("fullName", 1).append("_id", 1), projection()))), "users", Document.class).getUniqueMappedResult();
        List<StaffCustomerResponse> items = facet == null ? List.of() : facet.getList("items", Document.class, List.of()).stream().map(StaffCustomerResponse::from).toList();
        long total = StaffQueries.total(facet);
        return new StaffCustomerPage(items, page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }

    public StaffCustomerResponse get(String actorId, String role, String facilityId, String customerId) {
        return StaffCustomerResponse.from(customer(actorId, role, facilityId, customerId));
    }

    public StaffNoteResponse.Notes notes(String actorId, String role, String facilityId, String customerId, int limit) {
        customer(actorId, role, facilityId, customerId);
        if (limit < 1 || limit > 100) throw StaffQueries.invalid("limit ghi chú phải 1–100");
        Document sameFacility = new Document("$eq", List.of("$$n.facilityId", new Document("$literal", facilityId)));
        Document condition = "ADMIN".equals(role) ? new Document("$or", List.of(sameFacility,
                new Document("$eq", Arrays.asList(new Document("$ifNull", Arrays.asList("$$n.facilityId", null)), null)))) : sameFacility;
        Document filter = new Document("$filter", new Document("input", new Document("$ifNull", List.of("$notes", List.of())))
                .append("as", "n").append("cond", condition));
        Document data = mongo.aggregate(StaffQueries.aggregation(List.of(new Document("$match", customerQuery(customerId).getQueryObject()),
                new Document("$project", new Document("notes", filter)), new Document("$project", new Document("_id", 0)
                        .append("items", new Document("$reverseArray", new Document("$slice", List.of("$notes", -limit))))
                        .append("totalElements", new Document("$size", "$notes"))))), "users", Document.class).getUniqueMappedResult();
        if (data == null) throw changed();
        List<StaffNoteResponse> items = data.getList("items", Document.class, List.of()).stream().map(d -> new StaffNoteResponse(
                StaffCustomerResponse.instant(d.get("at")), d.getString("by"), d.getString("facilityId"), d.getString("text"))).toList();
        return new StaffNoteResponse.Notes(items, StaffCustomerResponse.number(data.get("totalElements")).longValue(), limit);
    }

    public NoteResult addNote(String actorId, String role, String facilityId, String customerId, StaffNoteRequest request, String ip) {
        customer(actorId, role, facilityId, customerId);
        if (request == null || request.text() == null || request.text().isBlank() || request.text().trim().length() > 1000) {
            throw StaffQueries.invalid("Ghi chú cần 1–1000 ký tự");
        }
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        String text = request.text().trim();
        Document note = new Document("at", Date.from(now)).append("by", actorId).append("facilityId", facilityId).append("text", text);
        // Literal array prevents text such as "$passwordHash" from becoming an aggregation expression.
        Document combined = new Document("$concatArrays", List.of(new Document("$ifNull", List.of("$notes", List.of())),
                new Document("$literal", List.of(note))));
        AggregationUpdate append = AggregationUpdate.from(List.of(context -> new Document("$set", new Document("notes", combined))));
        Query query = customerQuery(customerId);
        query.fields().include("_id");
        if (mongo.findAndModify(query, append, FindAndModifyOptions.options().returnNew(true), UserDocument.class) == null) throw changed();
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "USER", customerId, "STAFF_NOTE_ADDED facilityId=" + facilityId, ip);
        return new NoteResult(new StaffNoteResponse(now, actorId, facilityId, text), recorded);
    }

    public RestrictionResult restrict(String actorId, String role, String facilityId, String customerId, StaffRestrictionRequest request, String ip) {
        UserDocument current = customer(actorId, role, facilityId, customerId);
        String mode = request == null || request.mode() == null ? "" : request.mode().trim().toUpperCase(Locale.ROOT);
        if (request == null || request.expectedVersion() == null || request.expectedVersion() < 0 || !Set.of("NONE", "BLOCK_ONLINE", "FULL_PREPAY").contains(mode)) {
            throw StaffQueries.invalid("Cần mode NONE/BLOCK_ONLINE/FULL_PREPAY và expectedVersion nguyên >= 0");
        }
        if (request.expectedVersion() != current.getRestrictionVersion()) throw changed();
        boolean active = !"NONE".equals(mode);
        boolean prepay = "FULL_PREPAY".equals(mode);
        var old = current.getBookingRestriction();
        if ((old == null ? !active && !prepay : old.isActive() == active && old.isRequirePrepay() == prepay)) {
            return new RestrictionResult(StaffCustomerResponse.restriction(current), true, false);
        }
        if (current.getRestrictionVersion() == Long.MAX_VALUE) throw changed();
        Criteria version = current.getRestrictionVersion() == 0
                ? new Criteria().orOperator(Criteria.where("restrictionVersion").is(0), Criteria.where("restrictionVersion").exists(false))
                : Criteria.where("restrictionVersion").is(current.getRestrictionVersion());
        Criteria previous = old == null ? Criteria.where("bookingRestriction").is(null)
                : new Criteria().andOperator(booleanSnapshot("bookingRestriction.active", old.isActive()),
                        booleanSnapshot("bookingRestriction.requirePrepay", old.isRequirePrepay()),
                        Criteria.where("bookingRestriction.since").is(old.getSince()));
        Query query = Query.query(new Criteria().andOperator(
                Criteria.where("_id").is(customerId).and("role").is("CUSTOMER").and("deletedAt").is(null), version, previous));
        var restriction = new UserDocument.BookingRestriction(active, prepay, active ? Instant.now().truncatedTo(ChronoUnit.MILLIS) : null);
        UserDocument updated = mongo.findAndModify(query, new Update().set("bookingRestriction", restriction).inc("restrictionVersion", 1L),
                FindAndModifyOptions.options().returnNew(true), UserDocument.class);
        if (updated == null) throw changed();
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "USER", customerId,
                "BOOKING_RESTRICTION_CHANGED mode=" + mode + " facilityId=" + facilityId, ip);
        return new RestrictionResult(StaffCustomerResponse.restriction(updated), recorded, true);
    }

    private UserDocument customer(String actorId, String role, String facilityId, String customerId) {
        access.require(actorId, role, facilityId);
        StaffQueries.id(customerId);
        UserDocument user = users.findById(customerId).filter(u -> u.getDeletedAt() == null && "CUSTOMER".equals(u.getRole()))
                .orElseThrow(this::notFound);
        if (!mongo.exists(Query.query(Criteria.where("facilityId").is(facilityId).and("userId").is(customerId)), BookingDocument.class)) throw notFound();
        return user;
    }
    private Query customerQuery(String id) { return Query.query(Criteria.where("_id").is(id).and("role").is("CUSTOMER").and("deletedAt").is(null)); }
    private Criteria booleanSnapshot(String field, boolean value) {
        return value ? Criteria.where(field).is(true)
                : new Criteria().orOperator(Criteria.where(field).is(false), Criteria.where(field).is(null));
    }
    private Document projection() {
        return new Document("_id", 1).append("fullName", 1).append("phone", 1).append("status", 1).append("noShowCount", 1)
                .append("isWalkIn", 1).append("bookingRestriction", 1).append("restrictionVersion", 1);
    }
    private AppException changed() { return new AppException(ErrorCode.CUSTOMER_CHANGED, "Khách hoặc hạn chế vừa thay đổi; tải lại trước khi lưu"); }
    private AppException notFound() { return new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy khách có đơn tại cơ sở này"); }
    public record NoteResult(StaffNoteResponse note, boolean auditRecorded) {}
    public record RestrictionResult(StaffCustomerResponse.Restriction restriction, boolean auditRecorded, boolean changed) {}
}
