package com.huit.sportsbooking.dto.booking;

/**
 * Request xác nhận đặt sân từ phiên giữ chỗ tạm thời (UC11: POST /api/v1/bookings).
 */
public class ConfirmBookingRequest {

    private String holdId;
    private String paymentMethod;       // TRANSFER | EWALLET | CASH (mặc định TRANSFER)
    private String idempotencyKey;      // Khóa chống bấm đúp thanh toán (sb:idem:pay:<key>)
    private String refCode;             // Mã tham chiếu giao dịch (tùy chọn)
    private String note;

    public String getHoldId() { return holdId; }
    public void setHoldId(String holdId) { this.holdId = holdId; }
    public String getPaymentMethod() { return paymentMethod; }
    public void setPaymentMethod(String paymentMethod) { this.paymentMethod = paymentMethod; }
    public String getIdempotencyKey() { return idempotencyKey; }
    public void setIdempotencyKey(String idempotencyKey) { this.idempotencyKey = idempotencyKey; }
    public String getRefCode() { return refCode; }
    public void setRefCode(String refCode) { this.refCode = refCode; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
}
