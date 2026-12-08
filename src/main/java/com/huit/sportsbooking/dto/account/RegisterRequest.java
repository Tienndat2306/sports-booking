package com.huit.sportsbooking.dto.account;

/**
 * Request đăng ký tài khoản mới bằng tên đăng nhập, email và mật khẩu.
 */
public record RegisterRequest(String username, String email, String fullName, String password) {
}
