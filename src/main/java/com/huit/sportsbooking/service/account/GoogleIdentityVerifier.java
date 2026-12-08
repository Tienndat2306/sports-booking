package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.stereotype.Component;

import java.util.Locale;

@Component
public class GoogleIdentityVerifier {
    private final JwtDecoder decoder;

    public GoogleIdentityVerifier(@Qualifier("googleIdTokenDecoder") JwtDecoder decoder) {
        this.decoder = decoder;
    }

    public GoogleIdentity verify(String idToken) {
        if (idToken == null || idToken.isBlank() || idToken.length() > 16384) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Cần gửi idToken từ Google Identity Services");
        }
        try {
            Jwt jwt = decoder.decode(idToken);
            String email = jwt.getClaimAsString("email");
            if (!Boolean.TRUE.equals(jwt.getClaimAsBoolean("email_verified")) || email == null
                    || email.isBlank() || email.length() > 254 || !email.contains("@")) {
                throw new AppException(ErrorCode.UNAUTHORIZED, "Email Google chưa được xác minh");
            }
            email = email.trim().toLowerCase(Locale.ROOT);
            String name = jwt.getClaimAsString("name");
            if (name == null || name.isBlank()) name = email.substring(0, email.indexOf('@'));
            name = name.trim();
            if (name.length() > 150) name = name.substring(0, 150);
            String domain = jwt.getClaimAsString("hd");
            boolean authoritative = email.endsWith("@gmail.com") || (domain != null && !domain.isBlank());
            return new GoogleIdentity(jwt.getSubject(), email, name, authoritative);
        } catch (JwtException | IllegalArgumentException ex) {
            throw new AppException(ErrorCode.UNAUTHORIZED, "Google ID token không hợp lệ hoặc đã hết hạn");
        }
    }

    public record GoogleIdentity(String subject, String email, String name, boolean authoritativeEmail) {}
}
