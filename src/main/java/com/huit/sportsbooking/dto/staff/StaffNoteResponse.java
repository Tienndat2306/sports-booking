package com.huit.sportsbooking.dto.staff;
import java.time.Instant;
import java.util.List;
public record StaffNoteResponse(Instant at, String by, String facilityId, String text) {
    public record Notes(List<StaffNoteResponse> items, long totalElements, int limit) {}
}
