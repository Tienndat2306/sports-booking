package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.catalog.OwnerCourtService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/owner/facilities/{facilityId}/courts")
public class OwnerCourtApiController {
    private final OwnerCourtService service;
    public OwnerCourtApiController(OwnerCourtService service) { this.service = service; }

    @GetMapping
    public ApiResponse<ManagedCourtPage> list(@PathVariable String facilityId, @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String sportCode, @RequestParam(required = false) String status,
            @RequestParam(defaultValue = "0") String page, @RequestParam(defaultValue = "20") String size) {
        return ApiResponse.ok(service.list(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId,
                keyword, sportCode, status, integer(page), integer(size)));
    }
    @GetMapping("/{courtId}")
    public ApiResponse<CourtResponse> get(@PathVariable String facilityId, @PathVariable String courtId) {
        return ApiResponse.ok(service.get(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, courtId));
    }
    @PostMapping
    public ApiResponse<CourtResponse> create(@PathVariable String facilityId, @RequestBody ManageCourtRequest request, HttpServletRequest http) {
        return result(service.create(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, request, http.getRemoteAddr()));
    }
    @PutMapping("/{courtId}")
    public ApiResponse<CourtResponse> update(@PathVariable String facilityId, @PathVariable String courtId,
            @RequestBody ManageCourtRequest request, HttpServletRequest http) {
        return result(service.update(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, courtId, request, http.getRemoteAddr()));
    }
    private ApiResponse<CourtResponse> result(OwnerCourtService.WriteResult result) {
        String message = "Đã lưu sân";
        if (!result.cacheCleared()) message += "; chưa xóa được cache Redis";
        if (!result.auditRecorded()) message += "; chưa ghi đủ nhật ký Cassandra";
        return ApiResponse.ok(message, result.court());
    }
    private int integer(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "page và size phải là số nguyên"); }
    }
}
