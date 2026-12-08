package com.huit.sportsbooking.dto.account;

import com.huit.sportsbooking.model.mongo.UserDocument;
import java.util.List;
import java.util.Map;

/** Public account fields only: never expose passwordHash, staff notes or restrictions. */
public record ProfileResponse(String id, String fullName, String phone, String email,
                              String role, String status, List<String> favoriteSports,
                              Map<String, Integer> skillLevels) {
    public static ProfileResponse from(UserDocument user) {
        UserDocument.Profile profile = user.getProfile();
        return new ProfileResponse(user.getId(), user.getFullName(), user.getPhone(), user.getEmail(),
                user.getRole(), user.getStatus(),
                profile == null || profile.getFavoriteSports() == null ? List.of() : List.copyOf(profile.getFavoriteSports()),
                profile == null || profile.getSkillLevels() == null ? Map.of() : Map.copyOf(profile.getSkillLevels()));
    }
}
