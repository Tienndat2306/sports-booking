package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.booking.PaymentRequest;
import com.huit.sportsbooking.dto.booking.PaymentResponse;
import com.huit.sportsbooking.service.booking.BookingService;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST API thanh toán cọc giả lập & thu tiền còn lại (Thành viên A - UC11, UC14).
 */
@RestController
@RequestMapping("/api/v1/payments")
public class PaymentApiController {

    private final BookingService bookingService;

    public PaymentApiController(BookingService bookingService) {
        this.bookingService = bookingService;
    }

    /**
     * UC11 / UC14: Xử lý thanh toán cọc (tự động chốt LWT cho đơn HELD) hoặc thu tiền còn lại (BALANCE).
     * POST /api/v1/payments
     */
    @PostMapping
    public ApiResponse<PaymentResponse> processPayment(@RequestBody PaymentRequest request) {
        String actorId = UserContext.getCurrentUserId();
        String actorRole = UserContext.getCurrentRole();
        PaymentResponse result = bookingService.processPayment(request, actorId, actorRole);
        return ApiResponse.ok("Thanh toán thành công", result);
    }
}
