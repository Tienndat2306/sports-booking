package com.huit.sportsbooking.dto.booking;

/**
 * Request hủy đơn đặt sân (UC12: POST /api/v1/bookings/{id}/cancel).
 */
public class CancelBookingRequest {

    private String reason;

    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }
}
