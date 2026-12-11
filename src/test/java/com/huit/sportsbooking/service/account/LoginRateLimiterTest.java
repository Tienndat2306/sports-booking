package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.repository.redis.RedisLuaExecutor;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class LoginRateLimiterTest {
    @Test
    void allowsConfiguredLimitAndRejectsNextAttempt() {
        RedisLuaExecutor lua = mock(RedisLuaExecutor.class);
        LoginRateLimiter limiter = new LoginRateLimiter(lua, 10, 60);
        when(lua.incrementRateLimit("sb:rl:login:ip", 60)).thenReturn(10L, 11L);
        assertDoesNotThrow(() -> limiter.check("ip"));
        assertEquals(ErrorCode.RATE_LIMIT_EXCEEDED, assertThrows(AppException.class, () -> limiter.check("ip")).getErrorCode());
    }

    @Test
    void redisFailureOrMissingCounterCannotBypassLimit() {
        RedisLuaExecutor lua = mock(RedisLuaExecutor.class);
        LoginRateLimiter limiter = new LoginRateLimiter(lua, 10, 60);
        when(lua.incrementRateLimit("sb:rl:login:ip", 60)).thenReturn(0L)
                .thenThrow(new RedisConnectionFailureException("offline"));
        assertEquals(ErrorCode.AUTH_SERVICE_UNAVAILABLE, assertThrows(AppException.class, () -> limiter.check("ip")).getErrorCode());
        assertEquals(ErrorCode.AUTH_SERVICE_UNAVAILABLE, assertThrows(AppException.class, () -> limiter.check("ip")).getErrorCode());
    }
}
