package com.huit.sportsbooking.dto.staff;
import java.util.List;
public record StaffBookingPage(List<StaffBookingResponse> items, int page, int size, long totalElements, long totalPages) {}
