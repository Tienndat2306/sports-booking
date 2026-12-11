package com.huit.sportsbooking.dto.staff;
import org.bson.Document;
import java.time.Instant;
import java.util.List;
public record StaffBookingResponse(String id, String code, String facilityId, String courtId, String sportCode,
        String userId, String customerName, String customerPhone, String bookingDate, List<String> slotStarts,
        String status, int players, String source, Instant startAt, Instant endAt, Pricing pricing) {
    public record Pricing(long totalVnd, long depositVnd, long paidVnd) {}
    public static StaffBookingResponse from(Document d) {
        Document p = d.get("pricing", Document.class);
        Document customer = d.get("_customer", Document.class);
        return new StaffBookingResponse(d.getString("_id"), d.getString("code"), d.getString("facilityId"),
                d.getString("courtId"), d.getString("sportCode"), d.getString("userId"),
                customer == null ? null : customer.getString("fullName"), customer == null ? null : customer.getString("phone"),
                d.getString("bookingDate"), d.getList("slotStarts", String.class, List.of()), d.getString("status"),
                StaffCustomerResponse.number(d.get("players")).intValue(), d.getString("source"),
                StaffCustomerResponse.instant(d.get("startAt")), StaffCustomerResponse.instant(d.get("endAt")),
                p == null ? null : new Pricing(StaffCustomerResponse.number(p.get("totalVnd")).longValue(),
                        StaffCustomerResponse.number(p.get("depositVnd")).longValue(), StaffCustomerResponse.number(p.get("paidVnd")).longValue()));
    }
}
