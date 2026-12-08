package com.huit.sportsbooking.dto.facility;

import java.util.List;

public record ManagedFacilityPage(List<ManagedFacilityResponse> items, int page, int size,
                                  long totalElements, long totalPages) {}
