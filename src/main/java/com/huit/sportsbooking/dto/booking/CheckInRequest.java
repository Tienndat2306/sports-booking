package com.huit.sportsbooking.dto.booking;

/**
 * Request Check-in tại quầy POS & thu tiền còn thiếu (UC14: POST /api/v1/staff/bookings/{id}/check-in).
 */
public class CheckInRequest {

    private boolean collectRemaining = true;    // Mặc định thu đủ tiền còn lại khi check-in
    private String paymentMethod;               // CASH | TRANSFER | EWALLET (mặc định CASH)
    private Long paidVnd;                       // Nếu null và collectRemaining=true sẽ thu đúng số tiền còn thiếu
    private String note;

    public boolean isCollectRemaining() { return collectRemaining; }
    public void setCollectRemaining(boolean collectRemaining) { this.collectRemaining = collectRemaining; }
    public String getPaymentMethod() { return paymentMethod; }
    public void setPaymentMethod(String paymentMethod) { this.paymentMethod = paymentMethod; }
    public Long getPaidVnd() { return paidVnd; }
    public void setPaidVnd(Long paidVnd) { this.paidVnd = paidVnd; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
}
