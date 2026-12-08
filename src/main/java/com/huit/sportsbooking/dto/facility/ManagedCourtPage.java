package com.huit.sportsbooking.dto.facility;

import java.util.List;

public record ManagedCourtPage(List<CourtResponse> items, int page, int size, long totalElements, long totalPages) {}
