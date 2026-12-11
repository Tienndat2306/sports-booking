package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.config.GoogleAuthConfig;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.Date;

import static org.junit.jupiter.api.Assertions.*;

class GoogleIdentityVerifierTest {
    private static KeyPair keys;
    private GoogleIdentityVerifier verifier;

    @BeforeAll
    static void keys() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        keys = generator.generateKeyPair();
    }

    @BeforeEach
    void setUp() {
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withPublicKey((RSAPublicKey) keys.getPublic()).build();
        decoder.setClaimSetConverter(GoogleAuthConfig.googleClaimConverter());
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefault(), GoogleAuthConfig.googleClaims("client")));
        verifier = new GoogleIdentityVerifier(decoder);
    }

    @Test
    void acceptsSignedGoogleClaimsAndUsesStableSubject() throws Exception {
        var identity = verifier.verify(token(claims()));
        assertEquals("google-subject", identity.subject());
        assertEquals("owner@gmail.com", identity.email());
        assertTrue(identity.authoritativeEmail());
        assertEquals("google-subject", verifier.verify(token(claims().issuer("accounts.google.com"))).subject());
    }

    @Test
    void rejectsWrongAudienceIssuerExpiryAndUnverifiedEmail() throws Exception {
        for (JWTClaimsSet.Builder invalid : new JWTClaimsSet.Builder[] {
                claims().audience("other-client"), claims().issuer("https://attacker.example"),
                claims().expirationTime(Date.from(Instant.now().minusSeconds(120))),
                claims().expirationTime(null), claims().audience(java.util.List.of()),
                claims().issueTime(null), claims().subject(null), claims().claim("email_verified", false) }) {
            String token = token(invalid);
            assertThrows(AppException.class, () -> verifier.verify(token), invalid.build().getClaims().toString());
        }
    }

    @Test
    void rejectsDifferentSignatureAndMissingIdToken() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.RS256), claims().build());
        jwt.sign(new RSASSASigner(generator.generateKeyPair().getPrivate()));
        assertThrows(AppException.class, () -> verifier.verify(jwt.serialize()));
        assertThrows(AppException.class, () -> verifier.verify(null));
    }

    @Test
    void thirdPartyEmailIsNotAuthoritativeForAutomaticLinking() throws Exception {
        var identity = verifier.verify(token(claims().claim("email", "owner@example.com")));
        assertFalse(identity.authoritativeEmail());
    }

    private JWTClaimsSet.Builder claims() {
        return new JWTClaimsSet.Builder().issuer("https://accounts.google.com").audience("client")
                .subject("google-subject").issueTime(new Date()).expirationTime(Date.from(Instant.now().plusSeconds(300)))
                .claim("email", "owner@gmail.com").claim("email_verified", true).claim("name", "Owner");
    }

    private String token(JWTClaimsSet.Builder claims) throws Exception {
        SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.RS256), claims.build());
        jwt.sign(new RSASSASigner(keys.getPrivate()));
        return jwt.serialize();
    }
}
