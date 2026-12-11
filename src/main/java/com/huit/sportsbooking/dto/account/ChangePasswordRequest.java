package com.huit.sportsbooking.dto.account;

/**
 * Request đổi hoặc đặt mật khẩu mới cho tài khoản đang đăng nhập.
 */
public record ChangePasswordRequest(String currentPassword, String newPassword) {
}
