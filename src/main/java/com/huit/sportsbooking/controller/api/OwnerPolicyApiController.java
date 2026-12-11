package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.ManagePolicyRequest;
import com.huit.sportsbooking.dto.facility.PolicyResponse;
import com.huit.sportsbooking.service.catalog.OwnerPolicyService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/owner/facilities/{facilityId}/policy")
public class OwnerPolicyApiController {
    private final OwnerPolicyService service;
    public OwnerPolicyApiController(OwnerPolicyService service) { this.service = service; }

    @GetMapping
    public ApiResponse<PolicyResponse> get(@PathVariable String facilityId, @RequestParam(required = false) String version) {
        Integer selected = null;
        if (version != null) {
            try { selected = Integer.valueOf(version); }
            catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "version phải là số nguyên"); }
        }
        return ApiResponse.ok(service.get(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, selected));
    }

    @PutMapping
    public ApiResponse<PolicyResponse> put(@PathVariable String facilityId, @RequestBody ManagePolicyRequest request, HttpServletRequest http) {
        OwnerPolicyService.WriteResult result = service.put(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, request, http.getRemoteAddr());
        String message = "Đã tạo phiên bản chính sách mới";
        if (!result.cacheCleared()) message += "; chưa xóa được cache chính sách Redis";
        if (!result.auditRecorded()) message += "; chưa ghi đủ nhật ký Cassandra";
        return ApiResponse.ok(message, result.policy());
    }
}
