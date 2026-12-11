package com.huit.sportsbooking.dto.category;

import java.util.Map;

/** PUT replaces name, active and meta; type and code are immutable. */
public record CategoryRequest(String type, String code, String name,
                              Boolean active, Map<String, Object> meta) {}
