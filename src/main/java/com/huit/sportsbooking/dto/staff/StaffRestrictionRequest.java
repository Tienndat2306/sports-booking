package com.huit.sportsbooking.dto.staff;
import tools.jackson.databind.annotation.JsonDeserialize;
public record StaffRestrictionRequest(String mode,
        @JsonDeserialize(using = RestrictionVersionDeserializer.class) Long expectedVersion) {}
