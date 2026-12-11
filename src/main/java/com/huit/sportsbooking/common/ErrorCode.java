package com.huit.sportsbooking.common;

import org.springframework.http.HttpStatus;

/**
 * Danh mục mã lỗi dùng chung cho toàn bộ các module.
 */
public enum ErrorCode {
    INVALID_REQUEST(HttpStatus.BAD_REQUEST, "Yêu cầu không hợp lệ"),
    RESOURCE_NOT_FOUND(HttpStatus.NOT_FOUND, "Không tìm thấy dữ liệu"),
    UNAUTHORIZED(HttpStatus.UNAUTHORIZED, "Chưa xác thực hoặc phiên đăng nhập hết hạn"),
    FORBIDDEN(HttpStatus.FORBIDDEN, "Không có quyền thực hiện thao tác này"),
    CATEGORY_ALREADY_EXISTS(HttpStatus.CONFLICT, "Mã danh mục đã tồn tại"),
    PHONE_ALREADY_EXISTS(HttpStatus.CONFLICT, "Số điện thoại đã được sử dụng"),
    ACCOUNT_ALREADY_EXISTS(HttpStatus.CONFLICT, "Tên đăng nhập hoặc email đã được sử dụng"),
    ACCOUNT_LINK_REQUIRED(HttpStatus.CONFLICT, "Tài khoản cần được liên kết Google trước khi đăng nhập"),
    ACCOUNT_CHANGED(HttpStatus.CONFLICT, "Tài khoản đã thay đổi, vui lòng tải lại dữ liệu"),
    FACILITY_CHANGED(HttpStatus.CONFLICT, "Cơ sở đã thay đổi, vui lòng tải lại dữ liệu"),
    FACILITY_HAS_ACTIVE_COURTS(HttpStatus.CONFLICT, "Môn thể thao vẫn còn sân đang hoạt động"),
    FACILITY_INACTIVE(HttpStatus.CONFLICT, "Cơ sở đang ngừng hoạt động"),
    COURT_CHANGED(HttpStatus.CONFLICT, "Sân đã thay đổi, vui lòng tải lại dữ liệu"),
    COURT_UNDER_MAINTENANCE(HttpStatus.CONFLICT, "Sân đang được quản lý bảo trì"),
    PRICE_RULE_OVERLAP(HttpStatus.CONFLICT, "Quy tắc giá bị chồng lấp"),
    PRICE_RULE_CHANGED(HttpStatus.CONFLICT, "Quy tắc giá đã thay đổi, vui lòng tải lại"),
    PRICE_NOT_CONFIGURED(HttpStatus.CONFLICT, "Chưa cấu hình giá cho khung giờ"),
    POLICY_CHANGED(HttpStatus.CONFLICT, "Chính sách đã thay đổi, vui lòng tải lại phiên bản hiện hành"),
    CUSTOMER_CHANGED(HttpStatus.CONFLICT, "Thông tin khách hàng đã thay đổi, vui lòng tải lại"),
    AUTH_SERVICE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "Dịch vụ xác thực tạm thời không khả dụng"),
    AUDIT_SERVICE_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "Dịch vụ nhật ký tạm thời không khả dụng"),
    SLOT_ALREADY_HELD(HttpStatus.CONFLICT, "Khung giờ đang được người khác giữ chỗ"),
    SLOT_ALREADY_BOOKED(HttpStatus.CONFLICT, "Khung giờ đã có người đặt hoặc đang bảo trì"),
    HOLD_EXPIRED(HttpStatus.GONE, "Phiên giữ chỗ đã hết hạn"),
    RATE_LIMIT_EXCEEDED(HttpStatus.TOO_MANY_REQUESTS, "Thao tác quá nhanh, vui lòng thử lại sau"),
    INTERNAL_ERROR(HttpStatus.INTERNAL_SERVER_ERROR, "Lỗi hệ thống nội bộ");

    private final HttpStatus httpStatus;
    private final String defaultMessage;

    ErrorCode(HttpStatus httpStatus, String defaultMessage) {
        this.httpStatus = httpStatus;
        this.defaultMessage = defaultMessage;
    }

    public HttpStatus getHttpStatus() {
        return httpStatus;
    }

    public String getDefaultMessage() {
        return defaultMessage;
    }
}
