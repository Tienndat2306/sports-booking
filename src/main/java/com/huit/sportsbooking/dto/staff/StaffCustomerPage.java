package com.huit.sportsbooking.dto.staff;
import java.util.List;
public record StaffCustomerPage(List<StaffCustomerResponse> items, int page, int size, long totalElements, long totalPages) {}
