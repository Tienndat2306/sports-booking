package com.huit.sportsbooking.dto.booking;

/**
 * Response khi đăng ký Danh sách chờ ưu tiên thành công (UC13).
 */
public class WaitlistResponse {

    private String courtId;
    private String bookingDate;
    private String slotStart;
    private String userId;
    private long position;          // Thứ tự ưu tiên trong hàng đợi (1 = người đầu tiên)
    private long totalWaiting;

    public WaitlistResponse() {
    }

    public WaitlistResponse(String courtId, String bookingDate, String slotStart,
                            String userId, long position, long totalWaiting) {
        this.courtId = courtId;
        this.bookingDate = bookingDate;
        this.slotStart = slotStart;
        this.userId = userId;
        this.position = position;
        this.totalWaiting = totalWaiting;
    }

    public String getCourtId() { return courtId; }
    public String getBookingDate() { return bookingDate; }
    public String getSlotStart() { return slotStart; }
    public String getUserId() { return userId; }
    public long getPosition() { return position; }
    public long getTotalWaiting() { return totalWaiting; }
}
