package com.huit.sportsbooking.dto.stats;

import java.util.List;

/**
 * Báo cáo doanh thu hợp nhất từ 3 nguồn: Đặt sân (Cassandra revenue_daily),
 * Lệ phí giải đấu (tournament_registrations) và Học phí khóa học (course_enrollments).
 */
public record UnifiedRevenueReport(
        String facilityId,
        String month,
        long bookingRevenueVnd,
        long bookingRefundVnd,
        long bookingCount,
        long tournamentRevenueVnd,
        long tournamentRefundVnd,
        long tournamentCount,
        long courseRevenueVnd,
        long courseRefundVnd,
        long courseCount,
        long totalRevenueVnd,
        long totalRefundVnd,
        long netRevenueVnd,
        List<DailyBreakdown> daily
) {
    public record DailyBreakdown(
            String day,
            long bookingRevenueVnd,
            long tournamentRevenueVnd,
            long courseRevenueVnd,
            long totalRevenueVnd,
            long refundVnd
    ) {}
}
