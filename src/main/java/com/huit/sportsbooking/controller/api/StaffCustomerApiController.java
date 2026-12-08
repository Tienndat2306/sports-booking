package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.staff.*;
import com.huit.sportsbooking.service.customer.StaffCustomerService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/staff/customers")
public class StaffCustomerApiController {
    private final StaffCustomerService service;
    public StaffCustomerApiController(StaffCustomerService service) { this.service = service; }
    @GetMapping
    public ApiResponse<StaffCustomerPage> list(@RequestParam(required = false) String facilityId,
            @RequestParam(required = false) String keyword, @RequestParam(defaultValue = "0") String page,
            @RequestParam(defaultValue = "20") String size) {
        return ApiResponse.ok(service.list(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, keyword, integer(page), integer(size)));
    }
    @GetMapping("/{customerId}")
    public ApiResponse<StaffCustomerResponse> get(@PathVariable String customerId, @RequestParam(required = false) String facilityId) {
        return ApiResponse.ok(service.get(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, customerId));
    }
    @GetMapping("/{customerId}/notes")
    public ApiResponse<StaffNoteResponse.Notes> notes(@PathVariable String customerId, @RequestParam(required = false) String facilityId,
            @RequestParam(defaultValue = "20") String limit) {
        return ApiResponse.ok(service.notes(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, customerId, integer(limit)));
    }
    @PostMapping("/{customerId}/notes")
    public ApiResponse<StaffNoteResponse> addNote(@PathVariable String customerId, @RequestParam(required = false) String facilityId,
            @RequestBody StaffNoteRequest request, HttpServletRequest http) {
        var result = service.addNote(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, customerId, request, http.getRemoteAddr());
        return ApiResponse.ok(result.auditRecorded() ? "Đã thêm ghi chú" : "Đã thêm ghi chú; chưa ghi đủ nhật ký Cassandra", result.note());
    }
    @PatchMapping("/{customerId}/restriction")
    public ApiResponse<StaffCustomerResponse.Restriction> restriction(@PathVariable String customerId, @RequestParam(required = false) String facilityId,
            @RequestBody StaffRestrictionRequest request, HttpServletRequest http) {
        var result = service.restrict(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, customerId, request, http.getRemoteAddr());
        String message = !result.changed() ? "Hạn chế đặt sân không thay đổi" : result.auditRecorded()
                ? "Đã cập nhật hạn chế đặt sân toàn tài khoản" : "Đã cập nhật hạn chế đặt sân toàn tài khoản; chưa ghi đủ nhật ký Cassandra";
        return ApiResponse.ok(message, result.restriction());
    }
    private int integer(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "page/size/limit phải là số nguyên"); }
    }
}
