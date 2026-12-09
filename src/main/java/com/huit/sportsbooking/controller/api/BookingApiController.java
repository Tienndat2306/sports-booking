package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.booking.BookingResponse;
import com.huit.sportsbooking.dto.booking.CancelBookingRequest;
import com.huit.sportsbooking.dto.booking.CancelBookingResponse;
import com.huit.sportsbooking.dto.booking.CheckInRequest;
import com.huit.sportsbooking.dto.booking.ConfirmBookingRequest;
import com.huit.sportsbooking.dto.booking.CourtScheduleResponse;
import com.huit.sportsbooking.dto.booking.HoldSlotsRequest;
import com.huit.sportsbooking.dto.booking.HoldSlotsResponse;
import com.huit.sportsbooking.dto.booking.RescheduleBookingRequest;
import com.huit.sportsbooking.dto.booking.WaitlistRequest;
import com.huit.sportsbooking.dto.booking.WaitlistResponse;
import com.huit.sportsbooking.dto.booking.WalkInBookingRequest;
import com.huit.sportsbooking.service.booking.BookingService;
import com.huit.sportsbooking.worker.BookingBackgroundWorker;
import java.time.LocalDate;
import java.util.List;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST API cho Module 2: Lịch sân, Giữ chỗ, Đặt sân, Quầy POS, Hủy/Đổi lịch & Danh sách chờ (Thành viên A - UC09-UC15).
 */
@RestController
@RequestMapping("/api/v1")
public class BookingApiController {

    private final BookingService bookingService;
    private final BookingBackgroundWorker backgroundWorker;

    public BookingApiController(BookingService bookingService, BookingBackgroundWorker backgroundWorker) {
        this.bookingService = bookingService;
        this.backgroundWorker = backgroundWorker;
    }

    /**
     * UC09: Xem lịch trống 17 khung giờ theo sân và ngày.
     * GET /api/v1/courts/{id}/schedule?day=2026-11-20
     */
    @GetMapping("/courts/{id}/schedule")
    public ApiResponse<CourtScheduleResponse> getCourtSchedule(
            @PathVariable("id") String courtId,
            @RequestParam(name = "day", required = false)
            @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day) {
        CourtScheduleResponse schedule = bookingService.getCourtSchedule(courtId, day);
        return ApiResponse.ok("Lấy lịch sân thành công", schedule);
    }

    /**
     * UC10: Giữ chỗ tạm thời 5 phút cho một hoặc nhiều khung giờ (nguyên tử qua hold_slots.lua).
     * POST /api/v1/holds
     */
    @PostMapping("/holds")
    public ApiResponse<HoldSlotsResponse> createHold(@RequestBody HoldSlotsRequest request) {
        String userId = UserContext.getCurrentUserId();
        HoldSlotsResponse response = bookingService.createHold(request, userId);
        return ApiResponse.ok("Giữ chỗ tạm thời thành công", response);
    }

    /**
     * UC10: Hủy phiên giữ chỗ tạm thời và giải phóng khung giờ ngay lập tức (release_hold.lua).
     * DELETE /api/v1/holds/{holdId}
     */
    @DeleteMapping("/holds/{holdId}")
    public ApiResponse<Void> releaseHold(@PathVariable("holdId") String holdId) {
        String userId = UserContext.getCurrentUserId();
        String role = UserContext.getCurrentRole();
        bookingService.releaseHold(holdId, userId, role);
        return ApiResponse.ok("Đã hủy giữ chỗ và giải phóng khung giờ", null);
    }

    /**
     * UC11: Xác nhận đặt sân từ phiên giữ chỗ tạm thời (Cassandra LWT + thanh toán cọc + Stream Event).
     * POST /api/v1/bookings
     */
    @PostMapping("/bookings")
    public ApiResponse<BookingResponse> confirmBooking(@RequestBody ConfirmBookingRequest request) {
        String userId = UserContext.getCurrentUserId();
        BookingResponse booking = bookingService.confirmBooking(request, userId);
        return ApiResponse.ok("Xác nhận đặt sân thành công", booking);
    }

    /**
     * Danh sách đơn đặt sân của người dùng hiện tại.
     * GET /api/v1/bookings/me
     */
    @GetMapping("/bookings/me")
    public ApiResponse<List<BookingResponse>> getMyBookings() {
        String userId = UserContext.getCurrentUserId();
        return ApiResponse.ok("Lấy danh sách đơn đặt thành công", bookingService.getMyBookings(userId));
    }

    /**
     * Xem chi tiết một đơn đặt sân.
     * GET /api/v1/bookings/{id}
     */
    @GetMapping("/bookings/{id}")
    public ApiResponse<BookingResponse> getBookingDetail(@PathVariable("id") String bookingId) {
        String userId = UserContext.getCurrentUserId();
        String role = UserContext.getCurrentRole();
        return ApiResponse.ok("Lấy chi tiết đơn đặt thành công",
                bookingService.getBookingDetail(bookingId, userId, role));
    }

    /**
     * UC12: Hủy đơn đặt sân, hoàn cọc theo policySnapshot và giải phóng khung giờ.
     * POST /api/v1/bookings/{id}/cancel
     */
    @PostMapping("/bookings/{id}/cancel")
    public ApiResponse<CancelBookingResponse> cancelBooking(
            @PathVariable("id") String bookingId,
            @RequestBody(required = false) CancelBookingRequest request) {
        String actorId = UserContext.getCurrentUserId();
        String actorRole = UserContext.getCurrentRole();
        CancelBookingResponse response = bookingService.cancelBooking(bookingId, request, actorId, actorRole);
        return ApiResponse.ok("Hủy đơn đặt sân thành công", response);
    }

    /**
     * UC12: Đổi lịch thi đấu sang khung giờ / ngày / sân mới.
     * POST /api/v1/bookings/{id}/reschedule
     */
    @PostMapping("/bookings/{id}/reschedule")
    public ApiResponse<BookingResponse> rescheduleBooking(
            @PathVariable("id") String bookingId,
            @RequestBody RescheduleBookingRequest request) {
        String actorId = UserContext.getCurrentUserId();
        String actorRole = UserContext.getCurrentRole();
        BookingResponse response = bookingService.rescheduleBooking(bookingId, request, actorId, actorRole);
        return ApiResponse.ok("Đổi lịch thi đấu thành công", response);
    }

    /**
     * UC13: Đăng ký Danh sách chờ ưu tiên (Waitlist) cho khung giờ đang bị đặt hoặc giữ chỗ.
     * POST /api/v1/courts/{id}/waitlist
     */
    @PostMapping("/courts/{id}/waitlist")
    public ApiResponse<WaitlistResponse> joinWaitlist(
            @PathVariable("id") String courtId,
            @RequestBody WaitlistRequest request) {
        String userId = UserContext.getCurrentUserId();
        WaitlistResponse response = bookingService.joinWaitlist(courtId, request, userId);
        return ApiResponse.ok("Đăng ký danh sách chờ ưu tiên thành công", response);
    }

    /**
     * UC14: Nhân viên Check-in tại quầy POS & thu tiền còn thiếu.
     * POST /api/v1/staff/bookings/{id}/check-in
     */
    @PostMapping("/staff/bookings/{id}/check-in")
    public ApiResponse<BookingResponse> checkInBooking(
            @PathVariable("id") String bookingId,
            @RequestBody(required = false) CheckInRequest request) {
        String staffId = UserContext.getCurrentUserId();
        String staffRole = UserContext.getCurrentRole();
        BookingResponse response = bookingService.checkInBooking(bookingId, request, staffId, staffRole);
        return ApiResponse.ok("Check-in khách hàng thành công", response);
    }

    /** Hoàn tất đơn đã check-in sau khi khung giờ chơi kết thúc. */
    @PostMapping("/staff/bookings/{id}/complete")
    public ApiResponse<BookingResponse> completeBooking(@PathVariable("id") String bookingId) {
        BookingResponse response = bookingService.completeBooking(bookingId,
                UserContext.getCurrentUserId(), UserContext.getCurrentRole());
        return ApiResponse.ok("Đã hoàn tất đơn đặt sân", response);
    }

    /**
     * UC14 / Worker POS: Nhân viên đánh dấu khách vắng mặt (No-Show) tại quầy POS (dùng MongoDB Transaction).
     * POST /api/v1/staff/bookings/{id}/no-show
     */
    @PostMapping("/staff/bookings/{id}/no-show")
    public ApiResponse<BookingResponse> markNoShow(@PathVariable("id") String bookingId) {
        String staffId = UserContext.getCurrentUserId();
        String staffRole = UserContext.getCurrentRole();
        if (!"STAFF".equalsIgnoreCase(staffRole)
                && !"OWNER".equalsIgnoreCase(staffRole)
                && !"ADMIN".equalsIgnoreCase(staffRole)) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ nhân viên hoặc chủ sân mới có quyền đánh dấu No-Show");
        }
        BookingResponse response = backgroundWorker.markBookingNoShow(bookingId, staffId, true);
        return ApiResponse.ok("Đã đánh dấu khách không đến (NO_SHOW) và cập nhật bộ đếm vi phạm", response);
    }

    /**
     * UC15: Nhân viên tại quầy POS tạo đơn đặt sân hộ khách vãng lai (isWalkIn = true, source = COUNTER).
     * POST /api/v1/staff/bookings
     */
    @PostMapping("/staff/bookings")
    public ApiResponse<BookingResponse> createWalkInBooking(@RequestBody WalkInBookingRequest request) {
        String staffId = UserContext.getCurrentUserId();
        String staffRole = UserContext.getCurrentRole();
        BookingResponse booking = bookingService.createWalkInBooking(request, staffId, staffRole);
        return ApiResponse.ok("Tạo đơn đặt hộ tại quầy POS thành công", booking);
    }
}
