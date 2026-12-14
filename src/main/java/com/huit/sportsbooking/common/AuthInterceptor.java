package com.huit.sportsbooking.common;

import com.huit.sportsbooking.service.account.SessionService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;

@Component
public class AuthInterceptor implements HandlerInterceptor {
    private final SessionService sessions;

    public AuthInterceptor(SessionService sessions) {
        this.sessions = sessions;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        Object mappedPattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        // Use MVC's matched route, which already normalizes matrix parameters and path variables.
        String path = mappedPattern == null ? request.getServletPath() : mappedPattern.toString();
        if (path.isEmpty()) path = request.getRequestURI().substring(request.getContextPath().length());
        if ("POST".equals(request.getMethod())
                && ("/api/v1/auth/google".equals(path)
                || "/api/v1/auth/login".equals(path)
                || "/api/v1/auth/register".equals(path))) {
            response.setHeader("Cache-Control", "no-store");
            return true;
        }
        if (isPublicRead(request.getMethod(), path)) {
            String optionalAuth = request.getHeader("Authorization");
            if (optionalAuth != null && !optionalAuth.isBlank()) {
                try {
                    request.setAttribute(UserContext.AUTHENTICATED_USER, sessions.authenticate(optionalAuth));
                } catch (AppException ignored) {
                    // Cho phép truy cập công khai kể cả khi trình duyệt gửi token hết hạn.
                }
            }
            return true;
        }
        response.setHeader("Cache-Control", "no-store");
        String authHeader = request.getHeader("Authorization");
        if ((authHeader == null || authHeader.isBlank())
                && "GET".equals(request.getMethod())
                && "/api/v1/sse/me".equals(path)) {
            String tokenParam = request.getParameter("token");
            if (tokenParam != null && !tokenParam.isBlank()) {
                authHeader = "Bearer " + tokenParam.trim();
            }
        }
        SessionService.AuthenticatedUser user = sessions.authenticate(authHeader);
        request.setAttribute(UserContext.AUTHENTICATED_USER, user);
        if (path.startsWith("/api/v1/admin/") && !"ADMIN".equals(user.role())) throw forbidden();
        if (path.startsWith("/api/v1/owner/") && !"OWNER".equals(user.role()) && !"ADMIN".equals(user.role())) throw forbidden();
        if (path.startsWith("/api/v1/staff/") && !"STAFF".equals(user.role())
                && !"OWNER".equals(user.role()) && !"ADMIN".equals(user.role())) throw forbidden();
        return true;
    }

    private boolean isPublicRead(String method, String path) {
        if (!"GET".equals(method)) return false;
        return "/api/v1/categories".equals(path) || "/api/v1/system/health".equals(path)
                || "/api/v1/sse/schedule".equals(path) || "/api/v1/facilities".equals(path)
                || "/api/v1/matches".equals(path)
                || (path.matches("/api/v1/matches/[^/]+") && !"/api/v1/matches/mine".equals(path))
                || "/api/v1/tournaments".equals(path)
                || (path.matches("/api/v1/tournaments/[^/]+") && !"/api/v1/tournaments/mine".equals(path))
                || "/api/v1/courses".equals(path)
                || (path.matches("/api/v1/courses/[^/]+") && !"/api/v1/courses/mine".equals(path))
                || path.matches("/api/v1/facilities/[^/]+")
                || path.matches("/api/v1/courts/[^/]+/(schedule|reviews|price)")
                || path.matches("/api/v1/courses/[^/]+/reviews")
                || path.matches("/api/v1/players/[^/]+/reputation")
                || path.startsWith("/api/v1/rankings/");
    }

    private AppException forbidden() {
        return new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền truy cập chức năng này");
    }
}
