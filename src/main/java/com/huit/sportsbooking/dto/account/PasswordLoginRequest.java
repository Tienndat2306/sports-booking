package com.huit.sportsbooking.dto.account;

/**
 * Request đăng nhập bằng email hoặc tên đăng nhập + mật khẩu.
 */
public record PasswordLoginRequest(String identifier, String password) {
}
