package com.huit.sportsbooking.dto.facility;

import java.util.List;
import java.util.Map;
import tools.jackson.databind.annotation.JsonDeserialize;

public record ManageCourtRequest(String sportCode, String name, String status,
                                @JsonDeserialize(using = CourtCapacityDeserializer.class) Integer maxPlayers,
                                Map<String, Object> attributes, List<String> amenities) {}
