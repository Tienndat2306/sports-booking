package com.huit.sportsbooking.dto.account;

/**
 * Only idToken is used for authentication. Legacy display fields are ignored by the backend.
 */
public record GoogleLoginRequest(
        String idToken,
        String email,
        String name,
        String avatarUrl,
        String role
) {}
