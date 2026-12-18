package com.huit.sportsbooking.service.stats;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.dto.stats.UnifiedRevenueReport;
import com.huit.sportsbooking.model.cassandra.RevenueDaily;
import com.huit.sportsbooking.model.mongo.CourseEnrollmentDocument;
import com.huit.sportsbooking.model.mongo.TournamentRegistrationDocument;
import com.huit.sportsbooking.repository.mongo.CourseEnrollmentMongoRepository;
import com.huit.sportsbooking.repository.mongo.TournamentRegistrationMongoRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class StatsServiceImplTest {

    @Test
    void unifiedRevenueHandlesNullCassandraCounterColumnsWithoutNpe() {
        CassandraOperations cassandra = mock(CassandraOperations.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        TournamentRegistrationMongoRepository tourRepo = mock(TournamentRegistrationMongoRepository.class);
        CourseEnrollmentMongoRepository courseRepo = mock(CourseEnrollmentMongoRepository.class);

        RevenueDaily rowWithNullRefund = new RevenueDaily();
        rowWithNullRefund.setFacilityId("FAC01");
        rowWithNullRefund.setMonth("2026-12");
        rowWithNullRefund.setDay(LocalDate.of(2026, 12, 18));
        rowWithNullRefund.setRevenueVnd(331500L);
        rowWithNullRefund.setRefundVnd(null); // Cassandra counter column untouched
        rowWithNullRefund.setBookingCount(4L);

        RevenueDaily rowWithOnlyRefund = new RevenueDaily();
        rowWithOnlyRefund.setFacilityId("FAC01");
        rowWithOnlyRefund.setMonth("2026-12");
        rowWithOnlyRefund.setDay(LocalDate.of(2026, 12, 13));
        rowWithOnlyRefund.setRevenueVnd(null);
        rowWithOnlyRefund.setRefundVnd(114000L);
        rowWithOnlyRefund.setBookingCount(null);

        when(cassandra.select(any(SimpleStatement.class), eq(RevenueDaily.class)))
                .thenReturn(List.of(rowWithNullRefund, rowWithOnlyRefund))
                .thenReturn(List.of());

        TournamentRegistrationDocument paidTour = new TournamentRegistrationDocument();
        paidTour.setFacilityId("FAC01");
        paidTour.setPaymentStatus("PAID");
        paidTour.setPaidVnd(800000L);
        paidTour.setRegisteredAt(Instant.parse("2026-12-18T03:00:00Z"));

        TournamentRegistrationDocument refundedTour = new TournamentRegistrationDocument();
        refundedTour.setFacilityId("FAC01");
        refundedTour.setPaymentStatus("REFUNDED");
        refundedTour.setPaidVnd(250000L);
        refundedTour.setRegisteredAt(Instant.parse("2026-12-17T14:00:00Z"));

        when(tourRepo.findAll()).thenReturn(List.of(paidTour, refundedTour));

        CourseEnrollmentDocument paidCourse = new CourseEnrollmentDocument();
        paidCourse.setFacilityId("FAC01");
        paidCourse.setPaymentStatus("PAID");
        paidCourse.setPaidVnd(1200000L);
        paidCourse.setEnrolledAt(Instant.parse("2026-12-18T03:00:00Z"));

        when(courseRepo.findAll()).thenReturn(List.of(paidCourse));

        StatsServiceImpl service = new StatsServiceImpl(cassandra, redis);
        ReflectionTestUtils.setField(service, "tournamentRegistrations", tourRepo);
        ReflectionTestUtils.setField(service, "courseEnrollments", courseRepo);

        UnifiedRevenueReport report = service.unifiedRevenue("ALL", "2026-12");

        assertEquals(331500L, report.bookingRevenueVnd());
        assertEquals(114000L, report.bookingRefundVnd());
        assertEquals(4L, report.bookingCount());
        assertEquals(800000L, report.tournamentRevenueVnd());
        assertEquals(250000L, report.tournamentRefundVnd());
        assertEquals(1L, report.tournamentCount());
        assertEquals(1200000L, report.courseRevenueVnd());
        assertEquals(0L, report.courseRefundVnd());
        assertEquals(1L, report.courseCount());
        assertEquals(2331500L, report.totalRevenueVnd());
        assertEquals(364000L, report.totalRefundVnd());
        assertEquals(1967500L, report.netRevenueVnd());
    }
}
