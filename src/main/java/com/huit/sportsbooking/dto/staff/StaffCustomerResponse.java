package com.huit.sportsbooking.dto.staff;

import com.huit.sportsbooking.model.mongo.UserDocument;
import org.bson.Document;
import java.time.Instant;
import java.util.Date;

public record StaffCustomerResponse(String id, String fullName, String phone, String status, int noShowCount,
                                     boolean walkIn, Restriction restriction) {
    public record Restriction(String mode, boolean active, boolean requirePrepay, Instant since, long version) {}

    public static Restriction restriction(UserDocument u) {
        var r = u.getBookingRestriction();
        boolean active = r != null && r.isActive();
        boolean prepay = r != null && r.isRequirePrepay();
        return new Restriction(mode(active, prepay), active, prepay, r == null ? null : r.getSince(), u.getRestrictionVersion());
    }
    public static StaffCustomerResponse from(UserDocument u) {
        return new StaffCustomerResponse(u.getId(), u.getFullName(), u.getPhone(), u.getStatus(), u.getNoShowCount(), u.isWalkIn(), restriction(u));
    }
    public static StaffCustomerResponse from(Document d) {
        Document r = d.get("bookingRestriction", Document.class);
        boolean active = r != null && Boolean.TRUE.equals(r.get("active"));
        boolean prepay = r != null && Boolean.TRUE.equals(r.get("requirePrepay"));
        return new StaffCustomerResponse(d.getString("_id"), d.getString("fullName"), d.getString("phone"), d.getString("status"),
                number(d.get("noShowCount")).intValue(), Boolean.TRUE.equals(d.get("isWalkIn")),
                new Restriction(mode(active, prepay), active, prepay, r == null ? null : instant(r.get("since")), number(d.get("restrictionVersion")).longValue()));
    }
    private static String mode(boolean active, boolean prepay) { return !active ? "NONE" : prepay ? "FULL_PREPAY" : "BLOCK_ONLINE"; }
    public static Number number(Object value) { return value instanceof Number n ? n : 0L; }
    public static Instant instant(Object value) { return value instanceof Date d ? d.toInstant() : value instanceof Instant i ? i : null; }
}
