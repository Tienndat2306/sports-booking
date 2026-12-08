package com.huit.sportsbooking.dto.facility;

import java.util.List;
import tools.jackson.databind.annotation.JsonDeserialize;

public record ManageFacilityRequest(String name, Address address, Double longitude, Double latitude,
                                     Hours hours, List<String> sports, String status, String ownerId) {
    public record Address(String street, String district, String city) {}
    public record Hours(String open, String close,
                        @JsonDeserialize(using = SlotMinutesDeserializer.class) Integer slotMinutes) {}
}
