package com.huit.sportsbooking.dto.facility;

import java.util.List;
import tools.jackson.databind.annotation.JsonDeserialize;

public record ManagePolicyRequest(
        @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer expectedVersion,
        @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer depositPercent,
        @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer holdMinutes,
        @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer graceMinutes,
        @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer noShowThreshold,
        List<CancelTier> cancelTiers) {
    public record CancelTier(
            @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer beforeHours,
            @JsonDeserialize(using = PolicyIntegerDeserializer.class) Integer refundPercent) {}
}
