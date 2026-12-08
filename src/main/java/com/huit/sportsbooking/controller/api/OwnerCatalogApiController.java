package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.catalog.OwnerFacilityService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/owner/facilities")
public class OwnerCatalogApiController {
    private final OwnerFacilityService service;
    public OwnerCatalogApiController(OwnerFacilityService service) { this.service = service; }

    @GetMapping
    public ApiResponse<ManagedFacilityPage> list(@RequestParam(required = false) String keyword,
                                                 @RequestParam(required = false) String status,
                                                 @RequestParam(defaultValue = "0") String page,
                                                 @RequestParam(defaultValue = "20") String size) {
        return ApiResponse.ok(service.list(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), keyword, status, integer(page), integer(size)));
    }

    @GetMapping("/{id}")
    public ApiResponse<ManagedFacilityResponse> get(@PathVariable String id) {
        return ApiResponse.ok(service.get(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), id));
    }

    @PostMapping
    public ApiResponse<ManagedFacilityResponse> create(@RequestBody ManageFacilityRequest request, HttpServletRequest http) {
        return result(service.create(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), request, http.getRemoteAddr()));
    }

    @PutMapping("/{id}")
    public ApiResponse<ManagedFacilityResponse> update(@PathVariable String id, @RequestBody ManageFacilityRequest request, HttpServletRequest http) {
        return result(service.update(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), id, request, http.getRemoteAddr()));
    }

    private ApiResponse<ManagedFacilityResponse> result(OwnerFacilityService.WriteResult result) {
        String message = "Đã lưu cơ sở";
        if (!result.cacheCleared()) message += "; chưa xóa được cache Redis";
        if (!result.auditRecorded()) message += "; chưa ghi đủ nhật ký Cassandra";
        return ApiResponse.ok(message, result.facility());
    }

    private int integer(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "page và size phải là số nguyên"); }
    }
}
