package com.huit.sportsbooking.dto.booking;

import java.time.LocalDate;
import java.util.List;

/**
 * Request giữ chỗ tạm thời 5 phút (UC10: POST /api/v1/holds).
 */
public class HoldSlotsRequest {

    private String courtId;
    private LocalDate bookingDate;
    private List<String> slotStarts;    // Ví dụ: ["18:00", "19:00"]
    private Integer players;
    private String note;

    public String getCourtId() { return courtId; }
    public void setCourtId(String courtId) { this.courtId = courtId; }
    public LocalDate getBookingDate() { return bookingDate; }
    public void setBookingDate(LocalDate bookingDate) { this.bookingDate = bookingDate; }
    public List<String> getSlotStarts() { return slotStarts; }
    public void setSlotStarts(List<String> slotStarts) { this.slotStarts = slotStarts; }
    public Integer getPlayers() { return players; }
    public void setPlayers(Integer players) { this.players = players; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
}
