package com.huit.sportsbooking.dto.booking;

import java.time.LocalDate;

/**
 * Request đăng ký Danh sách chờ ưu tiên (UC13: POST /api/v1/courts/{id}/waitlist).
 */
public class WaitlistRequest {

    private LocalDate bookingDate;
    private String slotStart;           // Ví dụ: "18:00"

    public LocalDate getBookingDate() { return bookingDate; }
    public void setBookingDate(LocalDate bookingDate) { this.bookingDate = bookingDate; }
    public String getSlotStart() { return slotStart; }
    public void setSlotStart(String slotStart) { this.slotStart = slotStart; }
}
