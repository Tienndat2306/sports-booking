package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.account.*;
import com.huit.sportsbooking.service.account.AdminUserService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/users")
public class AdminUserApiController {
    private final AdminUserService service;

    public AdminUserApiController(AdminUserService service) { this.service = service; }

    @GetMapping
    public ApiResponse<AdminUserPage> list(@RequestParam(required = false) String keyword,
                                          @RequestParam(required = false) String role,
                                          @RequestParam(required = false) String status,
                                          @RequestParam(defaultValue = "0") String page,
                                          @RequestParam(defaultValue = "20") String size) {
        requireAdmin();
        return ApiResponse.ok(service.list(keyword, role, status, integer(page), integer(size)));
    }

    @PatchMapping("/{id}/status")
    public ApiResponse<AdminUserResponse> status(@PathVariable String id, @RequestBody ChangeUserStatusRequest request,
                                                HttpServletRequest httpRequest) {
        requireAdmin();
        if (request == null) throw new AppException(ErrorCode.INVALID_REQUEST, "Cần gửi trạng thái");
        return result(service.changeStatus(UserContext.getCurrentUserId(), id, request.status(), httpRequest.getRemoteAddr()));
    }

    @PatchMapping("/{id}/role")
    public ApiResponse<AdminUserResponse> role(@PathVariable String id, @RequestBody ChangeUserRoleRequest request,
                                              HttpServletRequest httpRequest) {
        requireAdmin();
        if (request == null) throw new AppException(ErrorCode.INVALID_REQUEST, "Cần gửi vai trò");
        return result(service.changeRole(UserContext.getCurrentUserId(), id, request.role(), httpRequest.getRemoteAddr()));
    }

    private ApiResponse<AdminUserResponse> result(AdminUserService.ChangeResult result) {
        String message = !result.changed() ? "Thông tin tài khoản không thay đổi"
                : result.auditRecorded() ? "Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ"
                : "Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ; chưa ghi đủ nhật ký Cassandra";
        return ApiResponse.ok(message, result.user());
    }

    private void requireAdmin() {
        if (!"ADMIN".equals(UserContext.getCurrentRole())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ quản trị viên được quản lý tài khoản");
        }
    }

    private int integer(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "page và size phải là số nguyên"); }
    }
}
