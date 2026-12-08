package com.huit.sportsbooking.dto.facility;

import java.time.LocalDate;

public record SlotPriceResponse(String courtId, String facilityId, String sportCode, LocalDate day,
        String slotStart, String slotEnd, String dayType, String band, String priceRuleId, long priceVnd, String currency) {}
