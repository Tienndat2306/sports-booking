package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.catalog.OwnerPriceRuleService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/owner/facilities/{facilityId}/price-rules")
public class OwnerPriceRuleApiController {
    private final OwnerPriceRuleService service;
    public OwnerPriceRuleApiController(OwnerPriceRuleService service) { this.service = service; }
    @GetMapping
    public ApiResponse<PriceRulePage> list(@PathVariable String facilityId, @RequestParam(required = false) String sportCode,
            @RequestParam(required = false) String dayType, @RequestParam(required = false) String band,
            @RequestParam(defaultValue = "ALL") String scope, @RequestParam(required = false) String courtId,
            @RequestParam(defaultValue = "0") String page, @RequestParam(defaultValue = "20") String size) {
        return ApiResponse.ok(service.list(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId,
                sportCode, dayType, band, scope, courtId, integer(page), integer(size)));
    }
    @GetMapping("/{id}")
    public ApiResponse<PriceRuleResponse> get(@PathVariable String facilityId, @PathVariable String id) {
        return ApiResponse.ok(service.get(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, id));
    }
    @PostMapping
    public ApiResponse<PriceRuleResponse> create(@PathVariable String facilityId, @RequestBody ManagePriceRuleRequest request, HttpServletRequest http) {
        return result(service.create(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, request, http.getRemoteAddr()));
    }
    @PutMapping("/{id}")
    public ApiResponse<PriceRuleResponse> update(@PathVariable String facilityId, @PathVariable String id,
            @RequestBody ManagePriceRuleRequest request, HttpServletRequest http) {
        return result(service.update(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, id, request, http.getRemoteAddr()));
    }
    private ApiResponse<PriceRuleResponse> result(OwnerPriceRuleService.WriteResult result) {
        String message = "Đã lưu quy tắc giá";
        if (!result.cacheCleared()) message += "; chưa xóa được cache Redis";
        if (!result.auditRecorded()) message += "; chưa ghi đủ nhật ký Cassandra";
        return ApiResponse.ok(message, result.rule());
    }
    private int integer(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "page và size phải là số nguyên"); }
    }
}
