package com.huit.sportsbooking.dto.booking;

import java.time.LocalDate;
import java.util.List;

/**
 * Request đổi lịch thi đấu sang khung giờ / ngày / sân mới (UC12: POST /api/v1/bookings/{id}/reschedule).
 */
public class RescheduleBookingRequest {

    private String newCourtId;          // Nếu null giữ nguyên sân cũ
    private LocalDate newBookingDate;
    private List<String> newSlotStarts;
    private String reason;

    public String getNewCourtId() { return newCourtId; }
    public void setNewCourtId(String newCourtId) { this.newCourtId = newCourtId; }
    public LocalDate getNewBookingDate() { return newBookingDate; }
    public void setNewBookingDate(LocalDate newBookingDate) { this.newBookingDate = newBookingDate; }
    public List<String> getNewSlotStarts() { return newSlotStarts; }
    public void setNewSlotStarts(List<String> newSlotStarts) { this.newSlotStarts = newSlotStarts; }
    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }
}
