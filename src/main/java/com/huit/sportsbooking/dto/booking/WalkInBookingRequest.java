package com.huit.sportsbooking.dto.booking;

import java.time.LocalDate;
import java.util.List;

/**
 * Request nhân viên tạo đơn đặt sân hộ khách vãng lai tại quầy POS (UC15: POST /api/v1/staff/bookings).
 */
public class WalkInBookingRequest {

    private String courtId;
    private LocalDate bookingDate;
    private List<String> slotStarts;
    private String customerUserId;      // Tùy chọn nếu khách đã có tài khoản
    private String customerName;        // Bắt buộc nếu tạo khách vãng lai (isWalkIn = true)
    private String customerPhone;
    private Integer players;
    private String paymentMethod;       // CASH | TRANSFER | EWALLET (mặc định CASH)
    private Long paidVnd;               // Số tiền khách trả ngay tại quầy (nếu null mặc định thu cọc)
    private String note;

    public String getCourtId() { return courtId; }
    public void setCourtId(String courtId) { this.courtId = courtId; }
    public LocalDate getBookingDate() { return bookingDate; }
    public void setBookingDate(LocalDate bookingDate) { this.bookingDate = bookingDate; }
    public List<String> getSlotStarts() { return slotStarts; }
    public void setSlotStarts(List<String> slotStarts) { this.slotStarts = slotStarts; }
    public String getCustomerUserId() { return customerUserId; }
    public void setCustomerUserId(String customerUserId) { this.customerUserId = customerUserId; }
    public String getCustomerName() { return customerName; }
    public void setCustomerName(String customerName) { this.customerName = customerName; }
    public String getCustomerPhone() { return customerPhone; }
    public void setCustomerPhone(String customerPhone) { this.customerPhone = customerPhone; }
    public Integer getPlayers() { return players; }
    public void setPlayers(Integer players) { this.players = players; }
    public String getPaymentMethod() { return paymentMethod; }
    public void setPaymentMethod(String paymentMethod) { this.paymentMethod = paymentMethod; }
    public Long getPaidVnd() { return paidVnd; }
    public void setPaidVnd(Long paidVnd) { this.paidVnd = paidVnd; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
}
