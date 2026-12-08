package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.script.RedisScript;

import java.time.Duration;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class SessionServiceTest {
    private static final String TOKEN = "A".repeat(43);
    private StringRedisTemplate redis;
    private ValueOperations<String, String> values;
    private UserMongoRepository users;
    private SessionService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redis = mock(StringRedisTemplate.class);
        values = mock(ValueOperations.class);
        users = mock(UserMongoRepository.class);
        when(redis.opsForValue()).thenReturn(values);
        service = new SessionService(redis, users, 28800);
    }

    @Test
    void createsRandomBearerButStoresOnlyFingerprintWithExpiry() {
        activeUser(0);
        when(values.setIfAbsent(anyString(), eq("v1:0:user"), eq(Duration.ofHours(8)))).thenReturn(true);
        var first = service.create("user");
        var second = service.create("user");
        assertTrue(first.token().matches("[A-Za-z0-9_-]{43}"));
        assertNotEquals(first.token(), second.token());
        assertEquals(28800, first.expiresIn());
        verify(values).setIfAbsent(RedisKeys.authSession(SessionService.fingerprint(first.token())), "v1:0:user", Duration.ofHours(8));
    }

    @Test
    void absentOrMalformedTokenNeverReadsUserDatabase() {
        for (String authorization : List.of("", "Basic abc", "Bearer short", "Bearer sb-google-token-fake")) {
            assertEquals(ErrorCode.UNAUTHORIZED, assertThrows(AppException.class,
                    () -> service.authenticate(authorization)).getErrorCode());
        }
        assertThrows(AppException.class, () -> service.authenticate(null));
        verifyNoInteractions(users);
        verify(values, never()).get(anyString());
    }

    @Test
    void expiredOrRevokedTokenCannotAuthenticate() {
        assertEquals(ErrorCode.UNAUTHORIZED, assertThrows(AppException.class,
                () -> service.authenticate("Bearer " + TOKEN)).getErrorCode());
        when(redis.hasKey(RedisKeys.authRevoked(SessionService.fingerprint(TOKEN)))).thenReturn(true);
        assertThrows(AppException.class, () -> service.authenticate("Bearer " + TOKEN));
        verifyNoInteractions(users);
    }

    @Test
    void reloadsRoleAndAccountStatusFromMongoEveryRequest() {
        when(values.get(anyString())).thenReturn("user");
        UserDocument user = new UserDocument();
        user.setId("user");
        user.setRole("CUSTOMER");
        user.setStatus("ACTIVE");
        when(users.findById("user")).thenReturn(Optional.of(user));
        assertEquals("CUSTOMER", service.authenticate("Bearer " + TOKEN).role());
        user.setRole("STAFF");
        assertEquals("STAFF", service.authenticate("Bearer " + TOKEN).role());
        user.setStatus("LOCKED");
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.authenticate("Bearer " + TOKEN)).getErrorCode());
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void logoutUsesAtomicRevocationOfTheExactSession() {
        when(redis.execute(any(RedisScript.class), anyList())).thenReturn(1L);
        service.revoke("Bearer " + TOKEN);
        ArgumentCaptor<List<String>> keys = ArgumentCaptor.forClass(List.class);
        verify(redis).execute(any(RedisScript.class), keys.capture());
        String fingerprint = SessionService.fingerprint(TOKEN);
        assertEquals(List.of(RedisKeys.authSession(fingerprint), RedisKeys.authRevoked(fingerprint)), keys.getValue());
    }

    @Test
    void redisFailureCannotCreateOrAuthenticateSession() {
        when(values.get(anyString())).thenThrow(new RedisConnectionFailureException("offline"));
        assertEquals(ErrorCode.AUTH_SERVICE_UNAVAILABLE, assertThrows(AppException.class,
                () -> service.authenticate("Bearer " + TOKEN)).getErrorCode());
        activeUser(0);
        when(values.setIfAbsent(anyString(), anyString(), any(Duration.class))).thenThrow(new RedisConnectionFailureException("offline"));
        assertEquals(ErrorCode.AUTH_SERVICE_UNAVAILABLE, assertThrows(AppException.class,
                () -> service.create("user")).getErrorCode());
        verify(users).findById("user");
    }

    @Test
    void lockThenUnlockCannotReviveExistingVersionedOrLegacySession() {
        UserDocument user = activeUser(0);
        when(values.get(anyString())).thenReturn("v1:0:user");
        assertEquals("user", service.authenticate("Bearer " + TOKEN).userId());
        user.setStatus("LOCKED");
        user.setAuthVersion(1);
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.authenticate("Bearer " + TOKEN)).getErrorCode());
        user.setStatus("ACTIVE");
        user.setAuthVersion(2);
        assertEquals(ErrorCode.UNAUTHORIZED, assertThrows(AppException.class,
                () -> service.authenticate("Bearer " + TOKEN)).getErrorCode());
        when(values.get(anyString())).thenReturn("user");
        assertThrows(AppException.class, () -> service.authenticate("Bearer " + TOKEN));
        when(values.get(anyString())).thenReturn("v1:2:user");
        assertEquals("user", service.authenticate("Bearer " + TOKEN).userId());
    }

    @Test
    void roleChangeInvalidatesExistingSessionAndNewSessionUsesCurrentVersion() {
        UserDocument user = activeUser(3);
        when(values.get(anyString())).thenReturn("v1:2:user");
        assertEquals(ErrorCode.UNAUTHORIZED, assertThrows(AppException.class,
                () -> service.authenticate("Bearer " + TOKEN)).getErrorCode());
        when(values.setIfAbsent(anyString(), eq("v1:3:user"), any(Duration.class))).thenReturn(true);
        assertNotNull(service.create("user"));
        user.setStatus("LOCKED");
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class, () -> service.create("user")).getErrorCode());
    }

    @Test
    void malformedVersionedSessionIsRejectedBeforeDatabaseLookup() {
        for (String value : List.of("v1:x:user", "v1:-1:user", "v1:0:", "v1:0")) {
            when(values.get(anyString())).thenReturn(value);
            assertThrows(AppException.class, () -> service.authenticate("Bearer " + TOKEN));
        }
        verifyNoInteractions(users);
    }

    private UserDocument activeUser(long version) {
        UserDocument user = new UserDocument();
        user.setId("user");
        user.setStatus("ACTIVE");
        user.setRole("CUSTOMER");
        user.setAuthVersion(version);
        when(users.findById("user")).thenReturn(Optional.of(user));
        return user;
    }
}
