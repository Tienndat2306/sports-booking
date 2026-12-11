package com.huit.sportsbooking.dto.facility;

import java.util.List;

public record PriceRulePage(List<PriceRuleResponse> items, int page, int size, long totalElements, long totalPages) {}
