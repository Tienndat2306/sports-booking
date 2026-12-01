package com.huit.sportsbooking.dto.booking;

import java.time.Instant;

/**
 * Response kết quả giao dịch thanh toán (UC11, UC14, UC15).
 */
public class PaymentResponse {

    private String paymentId;
    private String bookingId;
    private String bookingCode;
    private String bookingStatus;
    private String type;        // DEPOSIT | BALANCE | REFUND
    private String method;      // CASH | TRANSFER | EWALLET
    private long amountVnd;
    private String status;      // SUCCESS | FAILED | PENDING
    private String refCode;
    private Instant paidAt;

    public PaymentResponse() {
    }

    public PaymentResponse(String paymentId, String bookingId, String bookingCode,
                           String bookingStatus, String type, String method,
                           long amountVnd, String status, String refCode, Instant paidAt) {
        this.paymentId = paymentId;
        this.bookingId = bookingId;
        this.bookingCode = bookingCode;
        this.bookingStatus = bookingStatus;
        this.type = type;
        this.method = method;
        this.amountVnd = amountVnd;
        this.status = status;
        this.refCode = refCode;
        this.paidAt = paidAt;
    }

    public String getPaymentId() { return paymentId; }
    public String getBookingId() { return bookingId; }
    public String getBookingCode() { return bookingCode; }
    public String getBookingStatus() { return bookingStatus; }
    public String getType() { return type; }
    public String getMethod() { return method; }
    public long getAmountVnd() { return amountVnd; }
    public String getStatus() { return status; }
    public String getRefCode() { return refCode; }
    public Instant getPaidAt() { return paidAt; }
}
