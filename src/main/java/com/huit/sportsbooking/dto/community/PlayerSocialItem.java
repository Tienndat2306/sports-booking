package com.huit.sportsbooking.dto.community;

import java.util.List;
import java.util.Map;

public record PlayerSocialItem(
        String playerId,
        String fullName,
        String phone,
        List<String> favoriteSports,
        Map<String, Integer> skillLevels,
        boolean friend,
        boolean following,
        boolean followsMe,
        String friendRequestStatus // NONE | OUTGOING | INCOMING | FRIEND
) {
    public PlayerSocialItem(
            String playerId,
            String fullName,
            String phone,
            List<String> favoriteSports,
            Map<String, Integer> skillLevels,
            boolean friend,
            boolean following,
            boolean followsMe) {
        this(playerId, fullName, phone, favoriteSports, skillLevels, friend, following, followsMe,
                friend ? "FRIEND" : "NONE");
    }
}
