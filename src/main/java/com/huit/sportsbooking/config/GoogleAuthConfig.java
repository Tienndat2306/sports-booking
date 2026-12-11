package com.huit.sportsbooking.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.MappedJwtClaimSetConverter;
import java.util.Map;

@Configuration
public class GoogleAuthConfig {
    @Bean
    public JwtDecoder googleIdTokenDecoder(@Value("${app.auth.google-client-id}") String clientId) {
        if (clientId == null || clientId.isBlank()) throw new IllegalArgumentException("Google Client ID is required");
        NimbusJwtDecoder decoder = NimbusJwtDecoder
                .withJwkSetUri("https://www.googleapis.com/oauth2/v3/certs")
                .jwsAlgorithm(SignatureAlgorithm.RS256).build();
        decoder.setClaimSetConverter(googleClaimConverter());
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefault(), googleClaims(clientId)));
        return decoder;
    }

    public static Converter<Map<String, Object>, Map<String, Object>> googleClaimConverter() {
        MappedJwtClaimSetConverter defaults = MappedJwtClaimSetConverter.withDefaults(Map.of());
        return claims -> {
            // Spring can synthesize iat from exp; require the issuer's original claim instead.
            if (claims.get("iat") == null) throw new BadJwtException("Google ID token is missing iat");
            return defaults.convert(claims);
        };
    }

    public static OAuth2TokenValidator<Jwt> googleClaims(String clientId) {
        return jwt -> {
            String issuer = jwt.getClaimAsString("iss");
            boolean valid = ("accounts.google.com".equals(issuer) || "https://accounts.google.com".equals(issuer))
                    && jwt.getAudience() != null && jwt.getAudience().contains(clientId)
                    && jwt.getExpiresAt() != null && jwt.getIssuedAt() != null
                    && jwt.getSubject() != null && !jwt.getSubject().isBlank();
            return valid ? OAuth2TokenValidatorResult.success()
                    : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "Invalid Google ID token claims", null));
        };
    }
}
