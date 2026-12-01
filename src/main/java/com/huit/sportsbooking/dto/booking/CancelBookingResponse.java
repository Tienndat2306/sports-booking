package com.huit.sportsbooking.dto.booking;

import java.time.Instant;
import java.util.List;

/**
 * Response kết quả hủy đơn & tính hoàn cọc theo policySnapshot (UC12).
 */
public class CancelBookingResponse {

    private String bookingId;
    private String bookingCode;
    private String status;
    private int refundPercent;
    private long refundVnd;
    private long paidVnd;
    private List<String> releasedSlots;
    private Instant canceledAt;

    public CancelBookingResponse() {
    }

    public CancelBookingResponse(String bookingId, String bookingCode, String status,
                                 int refundPercent, long refundVnd, long paidVnd,
                                 List<String> releasedSlots, Instant canceledAt) {
        this.bookingId = bookingId;
        this.bookingCode = bookingCode;
        this.status = status;
        this.refundPercent = refundPercent;
        this.refundVnd = refundVnd;
        this.paidVnd = paidVnd;
        this.releasedSlots = releasedSlots;
        this.canceledAt = canceledAt;
    }

    public String getBookingId() { return bookingId; }
    public String getBookingCode() { return bookingCode; }
    public String getStatus() { return status; }
    public int getRefundPercent() { return refundPercent; }
    public long getRefundVnd() { return refundVnd; }
    public long getPaidVnd() { return paidVnd; }
    public List<String> getReleasedSlots() { return releasedSlots; }
    public Instant getCanceledAt() { return canceledAt; }
}
