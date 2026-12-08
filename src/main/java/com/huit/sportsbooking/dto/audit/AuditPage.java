package com.huit.sportsbooking.dto.audit;

import java.util.List;

public record AuditPage(List<AuditEventResponse> items, int size, boolean hasMore, String nextCursor) {}
