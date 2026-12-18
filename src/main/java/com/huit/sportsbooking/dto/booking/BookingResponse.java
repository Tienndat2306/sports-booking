package com.huit.sportsbooking.dto.booking;

import com.huit.sportsbooking.model.mongo.BookingDocument;
import java.time.Instant;
import java.util.List;

/**
 * Response thông tin đơn đặt sân chuẩn hóa cho Khách hàng & Quầy POS.
 */
public class BookingResponse {

    private String id;
    private String code;
    private String facilityId;
    private String courtId;
    private String sportCode;
    private String userId;
    private String source;
    private String bookingDate;
    private List<String> slotStarts;
    private Instant startAt;
    private Instant endAt;
    private int players;
    private String status;
    private long totalVnd;
    private long depositVnd;
    private int depositPercent;
    private long paidVnd;
    private long remainingVnd;
    private String note;
    private Instant createdAt;
    private Instant updatedAt;

    public static BookingResponse from(BookingDocument doc) {
        BookingResponse res = new BookingResponse();
        res.id = doc.getId();
        res.code = doc.getCode();
        res.facilityId = doc.getFacilityId();
        res.courtId = doc.getCourtId();
        res.sportCode = doc.getSportCode();
        res.userId = doc.getUserId();
        res.source = doc.getSource();
        res.bookingDate = doc.getBookingDate();
        res.slotStarts = doc.getSlotStarts();
        res.startAt = doc.getStartAt();
        res.endAt = doc.getEndAt();
        res.players = doc.getPlayers();
        res.status = doc.getStatus();
        if (doc.getPricing() != null) {
            res.totalVnd = doc.getPricing().getTotalVnd();
            res.depositVnd = doc.getPricing().getDepositVnd();
            res.paidVnd = doc.getPricing().getPaidVnd();
            res.remainingVnd = Math.max(0L, res.totalVnd - res.paidVnd);
        }
        res.depositPercent = (doc.getPolicySnapshot() != null && doc.getPolicySnapshot().getDepositPercent() > 0)
                ? doc.getPolicySnapshot().getDepositPercent()
                : 30;
        res.note = doc.getNote();
        res.createdAt = doc.getCreatedAt();
        res.updatedAt = doc.getUpdatedAt();
        return res;
    }

    public String getId() { return id; }
    public String getCode() { return code; }
    public String getFacilityId() { return facilityId; }
    public String getCourtId() { return courtId; }
    public String getSportCode() { return sportCode; }
    public String getUserId() { return userId; }
    public String getSource() { return source; }
    public String getBookingDate() { return bookingDate; }
    public List<String> getSlotStarts() { return slotStarts; }
    public Instant getStartAt() { return startAt; }
    public Instant getEndAt() { return endAt; }
    public int getPlayers() { return players; }
    public String getStatus() { return status; }
    public long getTotalVnd() { return totalVnd; }
    public long getDepositVnd() { return depositVnd; }
    public int getDepositPercent() { return depositPercent; }
    public long getPaidVnd() { return paidVnd; }
    public long getRemainingVnd() { return remainingVnd; }
    public String getNote() { return note; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
