package com.huit.sportsbooking.dto.account;

import com.huit.sportsbooking.model.mongo.UserDocument;
import java.time.Instant;

/** Whitelist of fields needed by account administration. */
public record AdminUserResponse(String id, String fullName, String email, String phone,
                                String role, String status, Instant createdAt) {
    public static AdminUserResponse from(UserDocument user) {
        return new AdminUserResponse(user.getId(), user.getFullName(), user.getEmail(), user.getPhone(),
                user.getRole(), user.getStatus(), user.getCreatedAt());
    }
}
