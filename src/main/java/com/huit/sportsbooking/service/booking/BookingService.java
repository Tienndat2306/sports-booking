package com.huit.sportsbooking.service.booking;

import com.huit.sportsbooking.dto.booking.BookingResponse;
import com.huit.sportsbooking.dto.booking.CancelBookingRequest;
import com.huit.sportsbooking.dto.booking.CancelBookingResponse;
import com.huit.sportsbooking.dto.booking.CheckInRequest;
import com.huit.sportsbooking.dto.booking.ConfirmBookingRequest;
import com.huit.sportsbooking.dto.booking.CourtScheduleResponse;
import com.huit.sportsbooking.dto.booking.HoldSlotsRequest;
import com.huit.sportsbooking.dto.booking.HoldSlotsResponse;
import com.huit.sportsbooking.dto.booking.PaymentRequest;
import com.huit.sportsbooking.dto.booking.PaymentResponse;
import com.huit.sportsbooking.dto.booking.RescheduleBookingRequest;
import com.huit.sportsbooking.dto.booking.WaitlistRequest;
import com.huit.sportsbooking.dto.booking.WaitlistResponse;
import com.huit.sportsbooking.dto.booking.WalkInBookingRequest;
import java.time.LocalDate;
import java.util.List;

/**
 * Service lõi quản lý đặt sân & thanh toán (Module 2 - UC09-UC15).
 * Thành viên A phụ trách:
 * - UC09: Xem lịch trống 17 khung giờ theo sân & ngày (Redis cache + Cassandra + MongoDB giá).
 * - UC10: Giữ chỗ tạm thời 5 phút (RedisLuaExecutor.holdSlots).
 * - UC11 & UC15: Chốt khung giờ bằng Cassandra LWT (SlotStateCassandraDao.tryClaimSlot), Thanh toán & POS.
 * - UC12-UC14: Hủy/Đổi lịch, Danh sách chờ (Waitlist), Check-in POS.
 */
public interface BookingService {

    CourtScheduleResponse getCourtSchedule(String courtId, LocalDate day);

    HoldSlotsResponse createHold(HoldSlotsRequest request, String userId);

    void releaseHold(String holdId, String userId, String role);

    BookingResponse confirmBooking(ConfirmBookingRequest request, String userId);

    PaymentResponse processPayment(PaymentRequest request, String actorId, String actorRole);

    BookingResponse createWalkInBooking(WalkInBookingRequest request, String staffId, String staffRole);

    /**
     * UC12: Hủy đơn đặt sân, tính hoàn cọc theo policySnapshot (NFR12), giải phóng Cassandra LWT & gọi Waitlist.
     */
    CancelBookingResponse cancelBooking(String bookingId, CancelBookingRequest request, String actorId, String actorRole);

    /**
     * UC12: Đổi lịch thi đấu sang khung giờ / ngày / sân mới (chốt khung mới LWT trước rồi mới trả khung cũ).
     */
    BookingResponse rescheduleBooking(String bookingId, RescheduleBookingRequest request, String actorId, String actorRole);

    /**
     * UC13: Đăng ký Danh sách chờ ưu tiên (Redis ZSET sb:wait:{<court>:<day>}:<HH:mm>).
     */
    WaitlistResponse joinWaitlist(String courtId, WaitlistRequest request, String userId);

    /**
     * UC14: Check-in tại quầy POS, thu tiền còn thiếu và gỡ đơn khỏi hàng đợi No-Show (sb:q:noshow).
     */
    BookingResponse checkInBooking(String bookingId, CheckInRequest request, String staffId, String staffRole);

    BookingResponse completeBooking(String bookingId, String staffId, String staffRole);

    List<BookingResponse> getMyBookings(String userId);

    BookingResponse getBookingDetail(String bookingId, String userId, String role);

    void evictScheduleCache(String facilityId, LocalDate day);
}
