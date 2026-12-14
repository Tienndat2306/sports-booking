package com.huit.sportsbooking.service.booking;

import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.dto.booking.CourtScheduleResponse;
import com.huit.sportsbooking.dto.booking.HoldSlotsRequest;
import com.huit.sportsbooking.dto.booking.HoldSlotsResponse;
import com.huit.sportsbooking.model.cassandra.SlotStateByCourtDay;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.repository.cassandra.BookingEventCassandraDao;
import com.huit.sportsbooking.repository.cassandra.BookingHistoryCassandraDao;
import com.huit.sportsbooking.repository.cassandra.PaymentCassandraDao;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.PolicyMongoRepository;
import com.huit.sportsbooking.repository.mongo.PriceRuleMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.redis.RedisLuaExecutor;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.ZSetOperations;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CompositeCourtBookingTest {

    private CourtMongoRepository courtRepo;
    private FacilityMongoRepository facilityRepo;
    private PriceRuleMongoRepository priceRuleRepo;
    private CategoryMongoRepository categoryRepo;
    private PolicyMongoRepository policyRepo;
    private BookingMongoRepository bookingRepo;
    private UserMongoRepository userRepo;
    private NotificationMongoRepository notificationRepo;
    private SlotStateCassandraDao slotStateDao;
    private BookingHistoryCassandraDao bookingHistoryDao;
    private BookingEventCassandraDao bookingEventDao;
    private PaymentCassandraDao paymentDao;
    private RedisLuaExecutor redisLuaExecutor;
    private RedisStreamPublisher streamPublisher;
    private StringRedisTemplate redisTemplate;
    private SseHub sseHub;
    private BookingServiceImpl service;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        courtRepo = mock(CourtMongoRepository.class);
        facilityRepo = mock(FacilityMongoRepository.class);
        priceRuleRepo = mock(PriceRuleMongoRepository.class);
        categoryRepo = mock(CategoryMongoRepository.class);
        policyRepo = mock(PolicyMongoRepository.class);
        bookingRepo = mock(BookingMongoRepository.class);
        userRepo = mock(UserMongoRepository.class);
        notificationRepo = mock(NotificationMongoRepository.class);
        slotStateDao = mock(SlotStateCassandraDao.class);
        bookingHistoryDao = mock(BookingHistoryCassandraDao.class);
        bookingEventDao = mock(BookingEventCassandraDao.class);
        paymentDao = mock(PaymentCassandraDao.class);
        redisLuaExecutor = mock(RedisLuaExecutor.class);
        streamPublisher = mock(RedisStreamPublisher.class);
        redisTemplate = mock(StringRedisTemplate.class);
        sseHub = mock(SseHub.class);

        HashOperations<String, Object, Object> hashOps = mock(HashOperations.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        ZSetOperations<String, String> zSetOps = mock(ZSetOperations.class);
        when(redisTemplate.opsForHash()).thenReturn(hashOps);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOps);

        service = new BookingServiceImpl(
                courtRepo, facilityRepo, priceRuleRepo, categoryRepo, policyRepo,
                bookingRepo, userRepo, notificationRepo, slotStateDao, bookingHistoryDao,
                bookingEventDao, paymentDao, redisLuaExecutor, streamPublisher,
                redisTemplate, sseHub, new ObjectMapper());
    }

    private CourtDocument composite7Court() {
        CourtDocument c = new CourtDocument();
        c.setId("FAC01-FB7-01");
        c.setFacilityId("FAC01");
        c.setSportCode("FOOTBALL7");
        c.setName("Sân 7 người (Ghép Sân 1-2-3)");
        c.setStatus("ACTIVE");
        c.setMaxPlayers(14);
        c.setChildCourtIds(List.of("FAC01-FB-01", "FAC01-FB-02", "FAC01-FB-03"));
        return c;
    }

    private FacilityDocument sampleFacility() {
        FacilityDocument f = new FacilityDocument();
        f.setId("FAC01");
        f.setStatus("ACTIVE");
        f.setHours(new FacilityDocument.Hours("06:00", "22:00", 60));
        return f;
    }

    @Test
    void compositeCourtScheduleMarksSlotBookedWhenAnyChildCourtIsBooked() {
        LocalDate day = LocalDate.now().plusDays(2);
        CourtDocument fb7 = composite7Court();
        when(courtRepo.findById("FAC01-FB7-01")).thenReturn(Optional.of(fb7));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(sampleFacility()));
        when(categoryRepo.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(List.of());
        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(anyString(), anyString(), anyString())).thenReturn(List.of());

        SlotStateByCourtDay occupiedOnChild2 = new SlotStateByCourtDay();
        occupiedOnChild2.setCourtId("FAC01-FB-02");
        occupiedOnChild2.setSlotStart(LocalTime.of(19, 0));
        occupiedOnChild2.setStatus("BOOKED");
        occupiedOnChild2.setBookingId("BK-CHILD-01");

        when(slotStateDao.findOccupiedSlots(anyString(), eq(day))).thenReturn(List.of());
        when(slotStateDao.findOccupiedSlots("FAC01-FB-02", day)).thenReturn(List.of(occupiedOnChild2));

        CourtScheduleResponse sched = service.getCourtSchedule("FAC01-FB7-01", day);

        var slot19 = sched.getSlots().stream().filter(s -> "19:00".equals(s.getSlotStart())).findFirst().orElseThrow();
        var slot18 = sched.getSlots().stream().filter(s -> "18:00".equals(s.getSlotStart())).findFirst().orElseThrow();
        assertEquals("BOOKED", slot19.getStatus());
        assertEquals("FREE", slot18.getStatus());
    }

    @Test
    void holdOnCompositeCourtLocksParentAndAllThreeChildrenAtomically() {
        LocalDate day = LocalDate.now().plusDays(2);
        CourtDocument fb7 = composite7Court();
        when(courtRepo.findById("FAC01-FB7-01")).thenReturn(Optional.of(fb7));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(sampleFacility()));
        when(categoryRepo.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(List.of());
        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(anyString(), anyString(), anyString())).thenReturn(List.of());
        when(slotStateDao.findOccupiedSlots(anyString(), eq(day))).thenReturn(List.of());
        when(redisLuaExecutor.incrementRateLimit(anyString(), anyInt())).thenReturn(1L);
        when(redisLuaExecutor.holdSlotsMultiCourt(anyList(), eq(day.toString()), eq(List.of("19:00")), anyString(), anyInt()))
                .thenReturn(true);

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB7-01");
        req.setBookingDate(day);
        req.setSlotStarts(List.of("19:00"));

        HoldSlotsResponse res = service.createHold(req, "01JU0001");

        assertNotNull(res.getHoldId());
        List<String> expectedSortedCourts = List.of("FAC01-FB-01", "FAC01-FB-02", "FAC01-FB-03", "FAC01-FB7-01");
        verify(redisLuaExecutor).holdSlotsMultiCourt(eq(expectedSortedCourts), eq(day.toString()), eq(List.of("19:00")), anyString(), anyInt());
        verify(bookingRepo).save(argThat((BookingDocument b) -> expectedSortedCourts.equals(b.getLockedCourtIds())));
    }

    @Test
    void claimSlotsAcrossCourtsRollsBackAllPreviousCourtsOnLwtConflict() {
        LocalDate day = LocalDate.now().plusDays(2);
        List<String> lockCourts = List.of("FAC01-FB-01", "FAC01-FB-02", "FAC01-FB-03", "FAC01-FB7-01");

        when(slotStateDao.tryClaimSlot("FAC01-FB-01", day, LocalTime.of(19, 0), "BK-7", "01JU0001")).thenReturn(true);
        when(slotStateDao.tryClaimSlot("FAC01-FB-02", day, LocalTime.of(19, 0), "BK-7", "01JU0001")).thenReturn(true);
        when(slotStateDao.tryClaimSlot("FAC01-FB-03", day, LocalTime.of(19, 0), "BK-7", "01JU0001")).thenReturn(false);

        boolean claimed = service.claimSlotsAcrossCourtsOrRollback(lockCourts, day, List.of("19:00"), "BK-7", "01JU0001");

        assertFalse(claimed);
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", day, LocalTime.of(19, 0), "BK-7");
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-02", day, LocalTime.of(19, 0), "BK-7");
        verify(slotStateDao, never()).tryClaimSlot(eq("FAC01-FB7-01"), any(), any(), any(), any());
    }
}
