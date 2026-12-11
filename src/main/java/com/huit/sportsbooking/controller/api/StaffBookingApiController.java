package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.staff.*;
import com.huit.sportsbooking.service.customer.StaffBookingService;
import org.springframework.web.bind.annotation.*;

/** UC23 reads only. Booking/payment/check-in commands are not implemented here. */
@RestController
@RequestMapping("/api/v1/staff/bookings")
public class StaffBookingApiController {
    private final StaffBookingService service;
    public StaffBookingApiController(StaffBookingService service) { this.service = service; }
    @GetMapping
    public ApiResponse<StaffBookingPage> list(@RequestParam(required = false) String facilityId,
            @RequestParam(required = false) String day, @RequestParam(required = false) String status,
            @RequestParam(required = false) String keyword, @RequestParam(defaultValue = "0") String page,
            @RequestParam(defaultValue = "20") String size) {
        return ApiResponse.ok(service.list(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, day, status, keyword, integer(page), integer(size)));
    }
    @GetMapping("/{bookingId}")
    public ApiResponse<StaffBookingResponse> get(@PathVariable String bookingId, @RequestParam(required = false) String facilityId) {
        return ApiResponse.ok(service.get(UserContext.getCurrentUserId(), UserContext.getCurrentRole(), facilityId, bookingId));
    }
    private int integer(String value) {
        try { return Integer.parseInt(value); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "page và size phải là số nguyên"); }
    }
}
