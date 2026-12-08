package com.huit.sportsbooking.dto.facility;

import com.huit.sportsbooking.model.mongo.PriceRuleDocument;
import java.time.Instant;

public record PriceRuleResponse(String id, String facilityId, String sportCode, String courtId,
        String dayType, String band, String fromTime, String toTime, long priceVnd, Instant validFrom, Instant validTo) {
    public static PriceRuleResponse from(PriceRuleDocument p) {
        return new PriceRuleResponse(p.getId(), p.getFacilityId(), p.getSportCode(), p.getCourtId(), p.getDayType(),
                p.getBand(), p.getFromTime(), p.getToTime(), p.getPriceVnd(), p.getValidFrom(), p.getValidTo());
    }
}
