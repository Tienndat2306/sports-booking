package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.model.enums.UserRole;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;

@Service
public class SessionService {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final DefaultRedisScript<Long> REVOKE = new DefaultRedisScript<>("""
            local ttl = redis.call('PTTL', KEYS[1])
            if ttl <= 0 then return 0 end
            redis.call('SET', KEYS[2], '1', 'PX', ttl)
            redis.call('DEL', KEYS[1])
            return 1
            """, Long.class);
    private final StringRedisTemplate redis;
    private final UserMongoRepository users;
    private final long ttlSeconds;

    public SessionService(StringRedisTemplate redis, UserMongoRepository users,
                          @Value("${app.auth.session-ttl-seconds:28800}") long ttlSeconds) {
        if (ttlSeconds < 60 || ttlSeconds > 604800) throw new IllegalArgumentException("Session TTL must be 60–604800 seconds");
        this.redis = redis;
        this.users = users;
        this.ttlSeconds = ttlSeconds;
    }

    public SessionToken create(String userId) {
        UserDocument user = users.findById(userId).filter(u -> u.getDeletedAt() == null)
                .orElseThrow(this::unauthorized);
        if (!"ACTIVE".equals(user.getStatus())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản không hoạt động");
        }
        String sessionValue = "v1:" + user.getAuthVersion() + ":" + userId;
        try {
            for (int attempt = 0; attempt < 3; attempt++) {
                byte[] bytes = new byte[32];
                RANDOM.nextBytes(bytes);
                String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
                if (Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(RedisKeys.authSession(fingerprint(token)),
                        sessionValue, Duration.ofSeconds(ttlSeconds)))) {
                    return new SessionToken(token, ttlSeconds);
                }
            }
        } catch (DataAccessException ex) {
            throw unavailable();
        }
        throw unavailable();
    }

    public AuthenticatedUser authenticate(String authorization) {
        String token = bearerToken(authorization);
        String fingerprint = fingerprint(token);
        String sessionValue;
        try {
            if (Boolean.TRUE.equals(redis.hasKey(RedisKeys.authRevoked(fingerprint)))) throw unauthorized();
            sessionValue = redis.opsForValue().get(RedisKeys.authSession(fingerprint));
        } catch (DataAccessException ex) {
            throw unavailable();
        }
        if (sessionValue == null || sessionValue.isBlank()) throw unauthorized();
        // Sessions created before UC04 stored only userId. They represent version zero.
        String userId = sessionValue;
        long version = 0;
        if (sessionValue.startsWith("v1:")) {
            int separator = sessionValue.indexOf(':', 3);
            if (separator < 0 || separator == sessionValue.length() - 1) throw unauthorized();
            try {
                version = Long.parseLong(sessionValue.substring(3, separator));
            } catch (NumberFormatException ex) {
                throw unauthorized();
            }
            if (version < 0) throw unauthorized();
            userId = sessionValue.substring(separator + 1);
        }
        UserDocument user = users.findById(userId).filter(u -> u.getDeletedAt() == null)
                .orElseThrow(this::unauthorized);
        if (!"ACTIVE".equals(user.getStatus())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản không hoạt động");
        }
        if (version != user.getAuthVersion()) throw unauthorized();
        try {
            UserRole.valueOf(user.getRole());
        } catch (IllegalArgumentException | NullPointerException ex) {
            throw new AppException(ErrorCode.FORBIDDEN, "Vai trò tài khoản không hợp lệ");
        }
        return new AuthenticatedUser(user.getId(), user.getRole());
    }

    public void revoke(String authorization) {
        String fingerprint = fingerprint(bearerToken(authorization));
        try {
            // Atomically revoke until expiry and delete the session. A concurrent logout is harmless.
            Long result = redis.execute(REVOKE, List.of(RedisKeys.authSession(fingerprint), RedisKeys.authRevoked(fingerprint)));
            if (result == null) throw unavailable();
        } catch (DataAccessException ex) {
            throw unavailable();
        }
    }

    private String bearerToken(String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) throw unauthorized();
        String token = authorization.substring(7).trim();
        if (!token.matches("[A-Za-z0-9_-]{43}")) throw unauthorized();
        return token;
    }

    static String fingerprint(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private AppException unauthorized() {
        return new AppException(ErrorCode.UNAUTHORIZED, "Phiên đăng nhập không hợp lệ hoặc đã hết hạn");
    }

    private AppException unavailable() {
        return new AppException(ErrorCode.AUTH_SERVICE_UNAVAILABLE, "Redis chưa sẵn sàng; không thể xác thực phiên");
    }

    public record SessionToken(String token, long expiresIn) {}
    public record AuthenticatedUser(String userId, String role) {}
}
