package com.huit.sportsbooking.dto.booking;

/**
 * Thông tin một khung giờ (60 phút) trên lưới lịch sân (UC09).
 */
public class SlotScheduleItem {

    private String slotStart;   // "05:00" .. "21:00"
    private String slotEnd;     // "06:00" .. "22:00"
    private String status;      // FREE | HELD | BOOKED | PLAYING | MAINTENANCE | EVENT_LOCKED
    private long priceVnd;
    private String band;        // OFFPEAK | PEAK
    private String bookingId;   // có giá trị khi BOOKED hoặc PLAYING
    private String holdId;      // có giá trị khi HELD
    private String blockReason; // lý do khóa khi EVENT_LOCKED (Giải đấu / Khóa học)

    public SlotScheduleItem() {
    }

    public SlotScheduleItem(String slotStart, String slotEnd, String status,
                            long priceVnd, String band, String bookingId, String holdId) {
        this.slotStart = slotStart;
        this.slotEnd = slotEnd;
        this.status = status;
        this.priceVnd = priceVnd;
        this.band = band;
        this.bookingId = bookingId;
        this.holdId = holdId;
    }

    public String getSlotStart() { return slotStart; }
    public void setSlotStart(String slotStart) { this.slotStart = slotStart; }
    public String getSlotEnd() { return slotEnd; }
    public void setSlotEnd(String slotEnd) { this.slotEnd = slotEnd; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public long getPriceVnd() { return priceVnd; }
    public void setPriceVnd(long priceVnd) { this.priceVnd = priceVnd; }
    public String getBand() { return band; }
    public void setBand(String band) { this.band = band; }
    public String getBookingId() { return bookingId; }
    public void setBookingId(String bookingId) { this.bookingId = bookingId; }
    public String getHoldId() { return holdId; }
    public void setHoldId(String holdId) { this.holdId = holdId; }
    public String getBlockReason() { return blockReason; }
    public void setBlockReason(String blockReason) { this.blockReason = blockReason; }
}
