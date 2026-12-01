package com.huit.sportsbooking.dto.booking;

/**
 * Request thanh toán cọc hoặc thu tiền còn lại giả lập (UC11 & UC14: POST /api/v1/payments).
 */
public class PaymentRequest {

    private String bookingId;
    private String holdId;              // Truyền nếu thanh toán cọc cho đơn HELD
    private String type;                // DEPOSIT | BALANCE (mặc định DEPOSIT nếu HELD, BALANCE nếu CONFIRMED)
    private String method;              // CASH | TRANSFER | EWALLET
    private Long amountVnd;             // Nếu null sẽ tự tính theo depositVnd hoặc phần còn thiếu
    private String idempotencyKey;
    private String refCode;

    public String getBookingId() { return bookingId; }
    public void setBookingId(String bookingId) { this.bookingId = bookingId; }
    public String getHoldId() { return holdId; }
    public void setHoldId(String holdId) { this.holdId = holdId; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public String getMethod() { return method; }
    public void setMethod(String method) { this.method = method; }
    public Long getAmountVnd() { return amountVnd; }
    public void setAmountVnd(Long amountVnd) { this.amountVnd = amountVnd; }
    public String getIdempotencyKey() { return idempotencyKey; }
    public void setIdempotencyKey(String idempotencyKey) { this.idempotencyKey = idempotencyKey; }
    public String getRefCode() { return refCode; }
    public void setRefCode(String refCode) { this.refCode = refCode; }
}
