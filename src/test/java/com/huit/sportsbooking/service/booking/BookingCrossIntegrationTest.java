package com.huit.sportsbooking.service.booking;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.dto.booking.CancelBookingRequest;
import com.huit.sportsbooking.dto.booking.HoldSlotsRequest;
import com.huit.sportsbooking.dto.booking.HoldSlotsResponse;
import com.huit.sportsbooking.dto.booking.PaymentRequest;
import com.huit.sportsbooking.model.enums.BookingStatus;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import com.huit.sportsbooking.model.mongo.PriceRuleDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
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
import com.huit.sportsbooking.service.account.AuditService;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class BookingCrossIntegrationTest {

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
    private AuditService auditService;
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
        auditService = mock(AuditService.class);

        HashOperations<String, Object, Object> hashOps = mock(HashOperations.class);
        ZSetOperations<String, String> zsetOps = mock(ZSetOperations.class);
        when(redisTemplate.opsForHash()).thenReturn(hashOps);
        when(redisTemplate.opsForZSet()).thenReturn(zsetOps);
        when(redisLuaExecutor.incrementRateLimit(anyString(), anyInt())).thenReturn(1L);

        service = new BookingServiceImpl(
                courtRepo, facilityRepo, priceRuleRepo, categoryRepo, policyRepo,
                bookingRepo, userRepo, notificationRepo, slotStateDao, bookingHistoryDao,
                bookingEventDao, paymentDao, redisLuaExecutor, streamPublisher,
                redisTemplate, sseHub, new ObjectMapper(), auditService
        );
    }

    @Test
    void createHoldBlocksUserWithOnlineBookingRestriction() {
        UserDocument restricted = new UserDocument();
        restricted.setId("01JU0001");
        restricted.setStatus("ACTIVE");
        restricted.setBookingRestriction(new UserDocument.BookingRestriction(true, false, Instant.now()));
        when(userRepo.findById("01JU0001")).thenReturn(Optional.of(restricted));

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(LocalDate.now().plusDays(1));
        req.setSlotStarts(List.of("18:00"));

        AppException ex = assertThrows(AppException.class, () -> service.createHold(req, "01JU0001"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
    }

    @Test
    void createHoldEnforces100PercentDepositWhenRequirePrepayActive() {
        UserDocument prepayUser = new UserDocument();
        prepayUser.setId("01JU0001");
        prepayUser.setStatus("ACTIVE");
        prepayUser.setBookingRestriction(new UserDocument.BookingRestriction(true, true, Instant.now()));
        when(userRepo.findById("01JU0001")).thenReturn(Optional.of(prepayUser));

        CourtDocument court = new CourtDocument();
        court.setId("FAC01-FB-01");
        court.setFacilityId("FAC01");
        court.setSportCode("FOOTBALL5");
        court.setStatus("ACTIVE");
        when(courtRepo.findById("FAC01-FB-01")).thenReturn(Optional.of(court));

        FacilityDocument fac = new FacilityDocument();
        fac.setId("FAC01");
        fac.setHours(new FacilityDocument.Hours("05:00", "22:00", 60));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac));
        when(slotStateDao.findOccupiedSlots(eq("FAC01-FB-01"), any())).thenReturn(List.of());
        when(categoryRepo.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(List.of());

        PriceRuleDocument rule = new PriceRuleDocument();
        rule.setFromTime("05:00");
        rule.setToTime("22:00");
        rule.setPriceVnd(300_000L);
        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(anyString(), anyString(), anyString()))
                .thenReturn(List.of(rule));

        PolicyDocument policy = new PolicyDocument();
        policy.setDepositPercent(30);
        policy.setHoldMinutes(5);
        policy.setGraceMinutes(15);
        when(policyRepo.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(policy));
        when(redisLuaExecutor.holdSlots(anyString(), anyString(), anyList(), anyString(), anyInt())).thenReturn(true);

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(LocalDate.now().plusDays(1));
        req.setSlotStarts(List.of("18:00"));

        HoldSlotsResponse resp = service.createHold(req, "01JU0001");
        assertEquals(300_000L, resp.getTotalVnd());
        assertEquals(300_000L, resp.getDepositVnd());
    }

    @Test
    void processPaymentBlocksUserRestrictedAfterHoldCreated() {
        BookingDocument held = new BookingDocument();
        held.setId("01JB01");
        held.setCode("BK-20261215-001");
        held.setUserId("01JU0001");
        held.setFacilityId("FAC01");
        held.setCourtId("FAC01-FB-01");
        held.setBookingDate(LocalDate.now().plusDays(1).toString());
        held.setSlotStarts(List.of("18:00"));
        held.setStatus(BookingStatus.HELD.name());
        held.setHoldExpiresAt(Instant.now().plusSeconds(120));

        UserDocument restricted = new UserDocument();
        restricted.setId("01JU0001");
        restricted.setStatus("ACTIVE");
        restricted.setBookingRestriction(new UserDocument.BookingRestriction(true, false, Instant.now()));

        when(bookingRepo.findById("01JB01")).thenReturn(Optional.of(held));
        when(userRepo.findById("01JU0001")).thenReturn(Optional.of(restricted));

        PaymentRequest req = new PaymentRequest();
        req.setBookingId("01JB01");
        req.setMethod("TRANSFER");

        AppException ex = assertThrows(AppException.class, () -> service.processPayment(req, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
        verifyNoInteractions(paymentDao);
    }

    @Test
    void processPaymentAndCancelRecordAuditEventsInCassandra() {
        LocalDate tomorrow = LocalDate.now().plusDays(1);
        BookingDocument.Pricing pricing = new BookingDocument.Pricing();
        pricing.setTotalVnd(300_000L);
        pricing.setDepositVnd(90_000L);
        pricing.setPaidVnd(0L);

        BookingDocument held = new BookingDocument();
        held.setId("01JB02");
        held.setCode("BK-20261215-002");
        held.setUserId("01JU0001");
        held.setFacilityId("FAC01");
        held.setCourtId("FAC01-FB-01");
        held.setSportCode("FOOTBALL5");
        held.setSource("ONLINE");
        held.setBookingDate(tomorrow.toString());
        held.setSlotStarts(List.of("18:00"));
        held.setStartAt(Instant.now().plusSeconds(86_400));
        held.setStatus(BookingStatus.HELD.name());
        held.setHoldExpiresAt(Instant.now().plusSeconds(120));
        held.setPricing(pricing);

        when(bookingRepo.findById("01JB02")).thenReturn(Optional.of(held));
        when(userRepo.findById("01JU0001")).thenReturn(Optional.empty());
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(tomorrow), eq(LocalTime.of(18, 0)), eq("01JB02"), eq("01JU0001")))
                .thenReturn(true);

        PaymentRequest payReq = new PaymentRequest();
        payReq.setBookingId("01JB02");
        payReq.setMethod("TRANSFER");
        service.processPayment(payReq, "01JU0001", "CUSTOMER");

        verify(auditService).record(eq("01JU0001"), eq("CUSTOMER"), eq("PAYMENT"), eq("PAYMENT"), anyString(), contains("DEPOSIT"), isNull());
        verify(auditService).record(eq("01JU0001"), eq("CUSTOMER"), eq("BOOKING_CREATE"), eq("BOOKING"), eq("01JB02"), contains("FAC01-FB-01"), isNull());

        CancelBookingRequest cancelReq = new CancelBookingRequest();
        cancelReq.setReason("Bận đột xuất");
        service.cancelBooking("01JB02", cancelReq, "01JU0001", "CUSTOMER");

        verify(auditService).record(eq("01JU0001"), eq("CUSTOMER"), eq("BOOKING_CANCEL"), eq("BOOKING"), eq("01JB02"), contains("Bận đột xuất"), isNull());
    }
}
