package com.huit.sportsbooking.common;

import com.huit.sportsbooking.service.account.SessionService.AuthenticatedUser;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** Identity verified by AuthInterceptor. Client-supplied X-User-* headers are never trusted. */
public final class UserContext {
    public static final String AUTHENTICATED_USER = UserContext.class.getName() + ".authenticatedUser";

    private UserContext() {}

    public static String getCurrentUserId() {
        return current().userId();
    }

    public static String getCurrentUserIdOrNull() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs
                && attrs.getRequest().getAttribute(AUTHENTICATED_USER) instanceof AuthenticatedUser user) {
            return user.userId();
        }
        return null;
    }

    public static String getCurrentRole() {
        return current().role();
    }

    private static AuthenticatedUser current() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs
                && attrs.getRequest().getAttribute(AUTHENTICATED_USER) instanceof AuthenticatedUser user) {
            return user;
        }
        throw new AppException(ErrorCode.UNAUTHORIZED, "Cần đăng nhập để thực hiện thao tác này");
    }
}
