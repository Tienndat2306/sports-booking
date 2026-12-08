package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.redis.RedisLuaExecutor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;

@Component
public class LoginRateLimiter {
    private final RedisLuaExecutor lua;
    private final int maxAttempts;
    private final int windowSeconds;

    public LoginRateLimiter(RedisLuaExecutor lua,
                            @Value("${app.auth.login-max-attempts:10}") int maxAttempts,
                            @Value("${app.auth.login-window-seconds:60}") int windowSeconds) {
        if (maxAttempts < 1 || windowSeconds < 1) throw new IllegalArgumentException("Invalid login rate limit");
        this.lua = lua;
        this.maxAttempts = maxAttempts;
        this.windowSeconds = windowSeconds;
    }

    public void check(String ip) {
        long count;
        try {
            count = lua.incrementRateLimit(RedisKeys.rateLimitLogin(ip), windowSeconds);
        } catch (DataAccessException ex) {
            throw unavailable();
        }
        if (count <= 0) throw unavailable();
        if (count > maxAttempts) {
            throw new AppException(ErrorCode.RATE_LIMIT_EXCEEDED, "Quá nhiều lần đăng nhập; vui lòng thử lại sau");
        }
    }

    private AppException unavailable() {
        return new AppException(ErrorCode.AUTH_SERVICE_UNAVAILABLE, "Redis chưa sẵn sàng; tạm ngưng đăng nhập");
    }
}
