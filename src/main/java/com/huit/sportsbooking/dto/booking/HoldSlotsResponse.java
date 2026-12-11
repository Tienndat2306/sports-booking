package com.huit.sportsbooking.dto.booking;

import java.time.Instant;
import java.util.List;

/**
 * Response khi giữ chỗ tạm thời thành công (UC10: POST /api/v1/holds).
 */
public class HoldSlotsResponse {

    private String holdId;
    private String bookingId;
    private String bookingCode;
    private String facilityId;
    private String courtId;
    private String courtName;
    private String bookingDate;
    private List<String> slotStarts;
    private long totalVnd;
    private long depositVnd;
    private int depositPercent;
    private int holdSeconds;
    private Instant expiresAt;
    private List<PriceLine> priceLines;

    public record PriceLine(String slot, long priceVnd) {}

    public HoldSlotsResponse() {
    }

    public HoldSlotsResponse(String holdId, String bookingId, String bookingCode,
                             String facilityId, String courtId, String courtName,
                             String bookingDate, List<String> slotStarts,
                             long totalVnd, long depositVnd, int depositPercent,
                             int holdSeconds, Instant expiresAt) {
        this.holdId = holdId;
        this.bookingId = bookingId;
        this.bookingCode = bookingCode;
        this.facilityId = facilityId;
        this.courtId = courtId;
        this.courtName = courtName;
        this.bookingDate = bookingDate;
        this.slotStarts = slotStarts;
        this.totalVnd = totalVnd;
        this.depositVnd = depositVnd;
        this.depositPercent = depositPercent;
        this.holdSeconds = holdSeconds;
        this.expiresAt = expiresAt;
    }

    public List<PriceLine> getPriceLines() { return priceLines; }
    public void setPriceLines(List<PriceLine> priceLines) { this.priceLines = priceLines; }

    public String getHoldId() { return holdId; }
    public void setHoldId(String holdId) { this.holdId = holdId; }
    public String getBookingId() { return bookingId; }
    public void setBookingId(String bookingId) { this.bookingId = bookingId; }
    public String getBookingCode() { return bookingCode; }
    public void setBookingCode(String bookingCode) { this.bookingCode = bookingCode; }
    public String getFacilityId() { return facilityId; }
    public void setFacilityId(String facilityId) { this.facilityId = facilityId; }
    public String getCourtId() { return courtId; }
    public void setCourtId(String courtId) { this.courtId = courtId; }
    public String getCourtName() { return courtName; }
    public void setCourtName(String courtName) { this.courtName = courtName; }
    public String getBookingDate() { return bookingDate; }
    public void setBookingDate(String bookingDate) { this.bookingDate = bookingDate; }
    public List<String> getSlotStarts() { return slotStarts; }
    public void setSlotStarts(List<String> slotStarts) { this.slotStarts = slotStarts; }
    public long getTotalVnd() { return totalVnd; }
    public void setTotalVnd(long totalVnd) { this.totalVnd = totalVnd; }
    public long getDepositVnd() { return depositVnd; }
    public void setDepositVnd(long depositVnd) { this.depositVnd = depositVnd; }
    public int getDepositPercent() { return depositPercent; }
    public void setDepositPercent(int depositPercent) { this.depositPercent = depositPercent; }
    public int getHoldSeconds() { return holdSeconds; }
    public void setHoldSeconds(int holdSeconds) { this.holdSeconds = holdSeconds; }
    public Instant getExpiresAt() { return expiresAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }
}
