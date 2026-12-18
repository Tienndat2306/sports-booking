package com.huit.sportsbooking.service.stats;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.dto.stats.UnifiedRevenueReport;
import com.huit.sportsbooking.model.cassandra.RevenueDaily;
import com.huit.sportsbooking.model.cassandra.UsageByHour;
import com.huit.sportsbooking.model.mongo.CourseEnrollmentDocument;
import com.huit.sportsbooking.model.mongo.TournamentRegistrationDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.mongo.CourseEnrollmentMongoRepository;
import com.huit.sportsbooking.repository.mongo.TournamentRegistrationMongoRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

@Service
public class StatsServiceImpl implements StatsService {
    private final CassandraOperations cassandra;
    private final StringRedisTemplate redis;

    @Autowired(required = false)
    private TournamentRegistrationMongoRepository tournamentRegistrations;

    @Autowired(required = false)
    private CourseEnrollmentMongoRepository courseEnrollments;

    public StatsServiceImpl(CassandraOperations cassandra, StringRedisTemplate redis) {
        this.cassandra = cassandra;
        this.redis = redis;
    }

    @Override
    public List<RevenueDaily> revenue(String facilityId, String month) {
        return cassandra.select(
                SimpleStatement.newInstance("SELECT * FROM revenue_daily WHERE facility_id = ? AND month = ?", facilityId, month),
                RevenueDaily.class);
    }

    @Override
    public List<UsageByHour> usage(String facilityId, String month) {
        return cassandra.select(
                SimpleStatement.newInstance("SELECT * FROM usage_by_hour WHERE facility_id = ? AND month = ?", facilityId, month),
                UsageByHour.class);
    }

    @Override
    public List<String> rankings(String month) {
        String keyMonth = month.replace("-", "");
        Set<String> members = redis.opsForZSet().reverseRange(RedisKeys.rankCourtAll(keyMonth), 0, 2);
        return members == null ? List.of() : List.copyOf(members);
    }

    @Override
    public UnifiedRevenueReport unifiedRevenue(String facilityId, String month) {
        String targetMonth = (month == null || month.isBlank())
                ? LocalDate.now(IdGenerator.VN_ZONE).toString().substring(0, 7)
                : month.trim();
        boolean allFacilities = facilityId == null || facilityId.isBlank() || "ALL".equalsIgnoreCase(facilityId);
        List<String> facilityIds = allFacilities ? List.of("FAC01", "FAC02") : List.of(facilityId.trim());

        Map<String, long[]> byDay = new TreeMap<>(); // day -> [booking, tour, course, refund]
        long bookingRev = 0, bookingRefund = 0, bookingCount = 0;
        for (String fid : facilityIds) {
            List<RevenueDaily> rows = revenue(fid, targetMonth);
            if (rows == null) continue;
            for (RevenueDaily row : rows) {
                long rv = row.getRevenueVnd() == null ? 0L : row.getRevenueVnd();
                long rf = row.getRefundVnd() == null ? 0L : row.getRefundVnd();
                long bc = row.getBookingCount() == null ? 0L : row.getBookingCount();
                bookingRev += rv;
                bookingRefund += rf;
                bookingCount += bc;
                if (row.getDay() != null) {
                    long[] acc = byDay.computeIfAbsent(row.getDay().toString(), k -> new long[4]);
                    acc[0] += rv;
                    acc[3] += rf;
                }
            }
        }

        long tourRev = 0, tourRefund = 0, tourCount = 0;
        if (tournamentRegistrations != null) {
            List<TournamentRegistrationDocument> regs = tournamentRegistrations.findAll();
            if (regs != null) {
                for (TournamentRegistrationDocument r : regs) {
                    if (r == null) continue;
                    if (!allFacilities && !facilityIds.contains(r.getFacilityId())) continue;
                    String day = toVnIsoDay(r.getRegisteredAt());
                    if (day == null || !day.startsWith(targetMonth)) continue;
                    if ("PAID".equalsIgnoreCase(r.getPaymentStatus())) {
                        tourRev += r.getPaidVnd();
                        tourCount++;
                        long[] acc = byDay.computeIfAbsent(day, k -> new long[4]);
                        acc[1] += r.getPaidVnd();
                    } else if ("REFUNDED".equalsIgnoreCase(r.getPaymentStatus())) {
                        tourRefund += r.getPaidVnd();
                        long[] acc = byDay.computeIfAbsent(day, k -> new long[4]);
                        acc[3] += r.getPaidVnd();
                    }
                }
            }
        }

        long courseRev = 0, courseRefund = 0, courseCount = 0;
        if (courseEnrollments != null) {
            List<CourseEnrollmentDocument> enrs = courseEnrollments.findAll();
            if (enrs != null) {
                for (CourseEnrollmentDocument e : enrs) {
                    if (e == null) continue;
                    if (!allFacilities && !facilityIds.contains(e.getFacilityId())) continue;
                    String day = toVnIsoDay(e.getEnrolledAt());
                    if (day == null || !day.startsWith(targetMonth)) continue;
                    if ("PAID".equalsIgnoreCase(e.getPaymentStatus())) {
                        courseRev += e.getPaidVnd();
                        courseCount++;
                        long[] acc = byDay.computeIfAbsent(day, k -> new long[4]);
                        acc[2] += e.getPaidVnd();
                    } else if ("REFUNDED".equalsIgnoreCase(e.getPaymentStatus())) {
                        courseRefund += e.getPaidVnd();
                        long[] acc = byDay.computeIfAbsent(day, k -> new long[4]);
                        acc[3] += e.getPaidVnd();
                    }
                }
            }
        }

        long totalRev = bookingRev + tourRev + courseRev;
        long totalRefund = bookingRefund + tourRefund + courseRefund;
        long netRev = Math.max(0L, totalRev - totalRefund);

        List<UnifiedRevenueReport.DailyBreakdown> daily = byDay.entrySet().stream()
                .map(entry -> {
                    long[] v = entry.getValue();
                    return new UnifiedRevenueReport.DailyBreakdown(
                            entry.getKey(), v[0], v[1], v[2], v[0] + v[1] + v[2], v[3]);
                })
                .toList();

        return new UnifiedRevenueReport(
                allFacilities ? "ALL" : facilityId.trim(),
                targetMonth,
                bookingRev, bookingRefund, bookingCount,
                tourRev, tourRefund, tourCount,
                courseRev, courseRefund, courseCount,
                totalRev, totalRefund, netRev,
                daily
        );
    }

    private String toVnIsoDay(Instant instant) {
        if (instant == null) return null;
        return instant.atZone(IdGenerator.VN_ZONE).toLocalDate().toString();
    }
}
