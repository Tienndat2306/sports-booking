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
    private Long additionalPaidVnd;     // Tiền cọc đóng thêm khi đổi sang khung giờ có giá cao hơn
    private String paymentMethod;       // TRANSFER | EWALLET | CASH
    private String paymentRef;

    public String getNewCourtId() { return newCourtId; }
    public void setNewCourtId(String newCourtId) { this.newCourtId = newCourtId; }
    public LocalDate getNewBookingDate() { return newBookingDate; }
    public void setNewBookingDate(LocalDate newBookingDate) { this.newBookingDate = newBookingDate; }
    public List<String> getNewSlotStarts() { return newSlotStarts; }
    public void setNewSlotStarts(List<String> newSlotStarts) { this.newSlotStarts = newSlotStarts; }
    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }
    public Long getAdditionalPaidVnd() { return additionalPaidVnd; }
    public void setAdditionalPaidVnd(Long additionalPaidVnd) { this.additionalPaidVnd = additionalPaidVnd; }
    public String getPaymentMethod() { return paymentMethod; }
    public void setPaymentMethod(String paymentMethod) { this.paymentMethod = paymentMethod; }
    public String getPaymentRef() { return paymentRef; }
    public void setPaymentRef(String paymentRef) { this.paymentRef = paymentRef; }
}
