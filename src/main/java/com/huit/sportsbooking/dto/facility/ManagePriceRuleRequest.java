package com.huit.sportsbooking.dto.facility;

import java.time.Instant;
import tools.jackson.databind.annotation.JsonDeserialize;

public record ManagePriceRuleRequest(String sportCode, String courtId, String dayType, String band,
        String fromTime, String toTime, @JsonDeserialize(using = PriceVndDeserializer.class) Long priceVnd,
        Instant validFrom, Instant validTo) {}
