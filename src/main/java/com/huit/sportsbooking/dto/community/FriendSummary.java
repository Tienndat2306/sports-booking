package com.huit.sportsbooking.dto.community;

import java.util.Map;

public record FriendSummary(
        String playerId,
        String fullName,
        String phone,
        Map<String, Integer> skillLevels
) {}
