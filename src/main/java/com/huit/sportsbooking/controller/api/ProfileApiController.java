package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.account.ChangePasswordRequest;
import com.huit.sportsbooking.dto.account.ProfileResponse;
import com.huit.sportsbooking.dto.account.UpdateProfileRequest;
import com.huit.sportsbooking.service.account.AccountService;
import com.huit.sportsbooking.service.account.ProfileService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ProfileApiController {
    private final ProfileService service;
    private final AccountService accountService;

    public ProfileApiController(ProfileService service) {
        this(service, null);
    }

    @Autowired
    public ProfileApiController(ProfileService service, AccountService accountService) {
        this.service = service;
        this.accountService = accountService;
    }

    @GetMapping({"/me", "/auth/me"})
    public ApiResponse<ProfileResponse> get() {
        return ApiResponse.ok("Lấy hồ sơ thành công", service.get(UserContext.getCurrentUserId()));
    }

    @PutMapping("/me")
    public ApiResponse<ProfileResponse> update(@RequestBody UpdateProfileRequest request) {
        ProfileService.UpdateResult result = service.update(UserContext.getCurrentUserId(), request);
        String message = result.eventPublished() ? "Đã cập nhật hồ sơ"
                : "Đã lưu hồ sơ vào MongoDB; chưa gửi được sự kiện đồng bộ Neo4j";
        return ApiResponse.ok(message, result.profile());
    }

    @PostMapping("/me/password")
    public ApiResponse<Void> changePassword(@RequestBody ChangePasswordRequest request, HttpServletRequest httpRequest) {
        accountService.changePassword(UserContext.getCurrentUserId(), request, httpRequest.getRemoteAddr());
        return ApiResponse.ok("Đã cập nhật mật khẩu", null);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiResponse<Void>> invalidJson(HttpMessageNotReadableException ex) {
        return ResponseEntity.badRequest().body(ApiResponse.error("INVALID_REQUEST", "JSON không hợp lệ hoặc sai kiểu dữ liệu"));
    }

}
