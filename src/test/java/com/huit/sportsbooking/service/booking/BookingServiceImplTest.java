package com.huit.sportsbooking.service.booking;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.common.SseHub;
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
import com.huit.sportsbooking.dto.booking.SlotScheduleItem;
import com.huit.sportsbooking.dto.booking.WaitlistRequest;
import com.huit.sportsbooking.dto.booking.WaitlistResponse;
import com.huit.sportsbooking.dto.booking.WalkInBookingRequest;
import com.huit.sportsbooking.model.cassandra.PaymentByBooking;
import com.huit.sportsbooking.model.cassandra.SlotStateByCourtDay;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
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
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.ZSetOperations;
import tools.jackson.databind.ObjectMapper;

@ExtendWith(MockitoExtension.class)
class BookingServiceImplTest {

    @Mock
    private CourtMongoRepository courtRepo;
    @Mock
    private FacilityMongoRepository facilityRepo;
    @Mock
    private PriceRuleMongoRepository priceRuleRepo;
    @Mock
    private CategoryMongoRepository categoryRepo;
    @Mock
    private PolicyMongoRepository policyRepo;
    @Mock
    private BookingMongoRepository bookingRepo;
    @Mock
    private UserMongoRepository userRepo;
    @Mock
    private NotificationMongoRepository notificationRepo;
    @Mock
    private SlotStateCassandraDao slotStateDao;
    @Mock
    private BookingHistoryCassandraDao bookingHistoryDao;
    @Mock
    private BookingEventCassandraDao bookingEventDao;
    @Mock
    private PaymentCassandraDao paymentDao;
    @Mock
    private RedisLuaExecutor redisLuaExecutor;
    @Mock
    private RedisStreamPublisher streamPublisher;
    @Mock
    private StringRedisTemplate redisTemplate;
    @Mock
    private HashOperations<String, Object, Object> hashOperations;
    @Mock
    private ValueOperations<String, String> valueOperations;
    @Mock
    private ZSetOperations<String, String> zSetOperations;
    @Mock
    private SseHub sseHub;

    private static final LocalDate NEXT_FRIDAY = LocalDate.now(IdGenerator.VN_ZONE)
            .with(TemporalAdjusters.next(DayOfWeek.FRIDAY));
    private static final String NEXT_FRIDAY_STR = NEXT_FRIDAY.toString();
    private static final LocalDate NEXT_SATURDAY = NEXT_FRIDAY.plusDays(1);
    private static final String NEXT_SATURDAY_STR = NEXT_SATURDAY.toString();

    private BookingServiceImpl bookingService;

    @BeforeEach
    void setUp() {
        bookingService = new BookingServiceImpl(
                courtRepo,
                facilityRepo,
                priceRuleRepo,
                categoryRepo,
                policyRepo,
                bookingRepo,
                userRepo,
                notificationRepo,
                slotStateDao,
                bookingHistoryDao,
                bookingEventDao,
                paymentDao,
                redisLuaExecutor,
                streamPublisher,
                redisTemplate,
                sseHub,
                new ObjectMapper()
        );
    }

    @Test
    void getCourtSchedule_returns17SlotsWithAll4StatusesAndPrices() {
        LocalDate friday = NEXT_FRIDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");

        SlotStateByCourtDay booked = new SlotStateByCourtDay();
        booked.setSlotStart(LocalTime.of(18, 0));
        booked.setStatus("BOOKED");
        booked.setBookingId("01JB0001");

        SlotStateByCourtDay maintenance = new SlotStateByCourtDay();
        maintenance.setSlotStart(LocalTime.of(8, 0));
        maintenance.setStatus("MAINTENANCE");

        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", friday)).thenReturn(List.of(booked, maintenance));
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.get(anyString(), eq("FAC01-FB-01"))).thenReturn(null);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);

        List<String> holds = new ArrayList<>(Collections.nCopies(17, null));
        holds.set(9, "01JHOLD001"); // 14:00
        when(valueOperations.multiGet(anyList())).thenReturn(holds);

        CourtScheduleResponse res = bookingService.getCourtSchedule("FAC01-FB-01", friday);

        assertEquals(17, res.getSlots().size());
        assertEquals("WEEKDAY", res.getDayType());
        assertFalse(res.isFromCache());
        assertTrue(res.isRedisAvailable());

        SlotScheduleItem slot05 = res.getSlots().get(0);
        assertEquals("05:00", slot05.getSlotStart());
        assertEquals("FREE", slot05.getStatus());
        assertEquals(220_000L, slot05.getPriceVnd());
        assertEquals("OFFPEAK", slot05.getBand());

        assertEquals("MAINTENANCE", res.getSlots().get(3).getStatus());
        assertEquals("HELD", res.getSlots().get(9).getStatus());
        assertEquals("01JHOLD001", res.getSlots().get(9).getHoldId());
        assertEquals("BOOKED", res.getSlots().get(13).getStatus());
        assertEquals(350_000L, res.getSlots().get(13).getPriceVnd());

        verify(hashOperations).put(eq("sb:cache:sched:FAC01:" + NEXT_FRIDAY_STR), eq("FAC01-FB-01"), anyString());
    }

    @Test
    void getCourtSchedule_fallsBackGracefullyWhenRedisIsDown_NFR05() {
        LocalDate friday = NEXT_FRIDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");

        SlotStateByCourtDay booked = new SlotStateByCourtDay();
        booked.setSlotStart(LocalTime.of(19, 0));
        booked.setStatus("BOOKED");
        booked.setBookingId("01JB0002");

        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", friday)).thenReturn(List.of(booked));
        when(redisTemplate.opsForHash()).thenThrow(new RedisConnectionFailureException("Redis down"));

        CourtScheduleResponse res = bookingService.getCourtSchedule("FAC01-FB-01", friday);

        assertEquals(17, res.getSlots().size());
        assertFalse(res.isFromCache());
        assertFalse(res.isRedisAvailable());
        assertEquals("BOOKED", res.getSlots().get(14).getStatus());
        assertEquals("FREE", res.getSlots().get(0).getStatus());
    }

    @Test
    void getCourtSchedule_throwsNotFoundWhenCourtMissing() {
        when(courtRepo.findById("UNKNOWN")).thenReturn(Optional.empty());

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.getCourtSchedule("UNKNOWN", NEXT_FRIDAY));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, ex.getErrorCode());
    }

    @Test
    void createHold_success_createsRedisSessionQueueMongoBookingAndBroadcastsSse() {
        LocalDate friday = NEXT_FRIDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");
        setupDefaultPolicy();

        when(userRepo.findById("01JU0001")).thenReturn(Optional.empty());
        when(redisLuaExecutor.incrementRateLimit(anyString(), eq(60))).thenReturn(1L);
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", friday)).thenReturn(Collections.emptyList());
        when(redisLuaExecutor.holdSlots(eq("FAC01-FB-01"), eq(NEXT_FRIDAY_STR),
                eq(List.of("18:00", "19:00")), anyString(), eq(300))).thenReturn(true);
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(friday);
        req.setSlotStarts(List.of("19:00", "18:00"));

        HoldSlotsResponse res = bookingService.createHold(req, "01JU0001");

        assertNotNull(res.getHoldId());
        assertEquals(List.of("18:00", "19:00"), res.getSlotStarts());
        assertEquals(700_000L, res.getTotalVnd());
        assertEquals(210_000L, res.getDepositVnd());

        ArgumentCaptor<BookingDocument> bookingCaptor = ArgumentCaptor.forClass(BookingDocument.class);
        verify(bookingRepo).save(bookingCaptor.capture());
        assertEquals("HELD", bookingCaptor.getValue().getStatus());
        verify(hashOperations).putAll(eq("sb:holdses:" + res.getHoldId()), anyMap());
        verify(zSetOperations).add(eq("sb:q:holdexp"), eq(res.getHoldId()), anyDouble());
        verify(sseHub).broadcastScheduleUpdate(eq("FAC01"), any());
    }

    @Test
    void createHold_conflictWhenRedisLuaReturnsFalse_throws409SlotAlreadyHeld() {
        LocalDate friday = NEXT_FRIDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");
        setupDefaultPolicy();

        when(userRepo.findById("01JU0002")).thenReturn(Optional.empty());
        when(redisLuaExecutor.incrementRateLimit(anyString(), eq(60))).thenReturn(1L);
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", friday)).thenReturn(Collections.emptyList());
        when(redisLuaExecutor.holdSlots(eq("FAC01-FB-01"), eq(NEXT_FRIDAY_STR),
                eq(List.of("18:00")), anyString(), anyInt())).thenReturn(false);

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(friday);
        req.setSlotStarts(List.of("18:00"));

        AppException ex = assertThrows(AppException.class, () -> bookingService.createHold(req, "01JU0002"));
        assertEquals(ErrorCode.SLOT_ALREADY_HELD, ex.getErrorCode());
    }

    @Test
    void createHold_rateLimitExceeded_throws429() {
        when(redisLuaExecutor.incrementRateLimit("sb:rl:hold:01JU0001", 60)).thenReturn(11L);

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(NEXT_FRIDAY);
        req.setSlotStarts(List.of("18:00"));

        AppException ex = assertThrows(AppException.class, () -> bookingService.createHold(req, "01JU0001"));
        assertEquals(ErrorCode.RATE_LIMIT_EXCEEDED, ex.getErrorCode());
    }

    @Test
    void releaseHold_success_releasesLuaCancelsBookingAndBroadcastsSse() {
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(hashOperations.entries("sb:holdses:01JHOLD-1")).thenReturn(Map.of(
                "holdId", "01JHOLD-1",
                "bookingId", "01JB-1",
                "userId", "01JU0001",
                "facilityId", "FAC01",
                "courtId", "FAC01-FB-01",
                "bookingDate", NEXT_FRIDAY_STR,
                "slotStarts", "18:00,19:00"
        ));

        BookingDocument heldBooking = new BookingDocument();
        heldBooking.setId("01JB-1");
        heldBooking.setStatus("HELD");
        when(bookingRepo.findById("01JB-1")).thenReturn(Optional.of(heldBooking));

        bookingService.releaseHold("01JHOLD-1", "01JU0001", "CUSTOMER");

        verify(redisLuaExecutor).releaseHold("FAC01-FB-01", NEXT_FRIDAY_STR, List.of("18:00", "19:00"), "01JHOLD-1");
        assertEquals("CANCELED", heldBooking.getStatus());
        verify(bookingRepo).save(heldBooking);
        verify(sseHub).broadcastScheduleUpdate(eq("FAC01"), any());
    }

    @Test
    void releaseHold_forbiddenWhenDifferentCustomer() {
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.entries("sb:holdses:01JHOLD-1")).thenReturn(Map.of(
                "userId", "01JU0001",
                "facilityId", "FAC01"
        ));

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.releaseHold("01JHOLD-1", "01JU0002", "CUSTOMER"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
    }

    @Test
    void confirmBooking_success_claimsLwtSavesHistoryPaymentPublishesStreamAndSse() {
        BookingDocument held = createSampleHeldBooking("01JB-100", "01JU0001", List.of("18:00", "19:00"));
        when(streamPublisher.tryAcquireIdempotency("pay", "IDEM-1", 86_400L)).thenReturn(true);
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(hashOperations.entries("sb:holdses:01JHOLD-100")).thenReturn(Map.of("bookingId", "01JB-100"));
        when(bookingRepo.findById("01JB-100")).thenReturn(Optional.of(held));
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY),
                any(LocalTime.class), eq("01JB-100"), eq("01JU0001"))).thenReturn(true);

        ConfirmBookingRequest req = new ConfirmBookingRequest();
        req.setHoldId("01JHOLD-100");
        req.setPaymentMethod("TRANSFER");
        req.setIdempotencyKey("IDEM-1");

        BookingResponse res = bookingService.confirmBooking(req, "01JU0001");

        assertEquals("CONFIRMED", res.getStatus());
        assertEquals(210_000L, res.getPaidVnd());
        assertEquals(490_000L, res.getRemainingVnd());
        verify(slotStateDao, times(2)).tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY),
                any(LocalTime.class), eq("01JB-100"), eq("01JU0001"));
        verify(paymentDao).saveDual(any(), any());
        verify(bookingHistoryDao).save(any());
        verify(streamPublisher).publishEvent(eq("BookingConfirmed"), anyMap());
        verify(zSetOperations).add(eq("sb:q:noshow"), eq("01JB-100"), anyDouble());
        verify(sseHub).broadcastScheduleUpdate(eq("FAC01"), any());
    }

    @Test
    void confirmBooking_lwtFailsOnSecondSlot_rollsBackFirstSlotAndAutoRefunds() {
        BookingDocument held = createSampleHeldBooking("01JB-101", "01JU0001", List.of("18:00", "19:00"));
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(hashOperations.entries("sb:holdses:01JHOLD-101")).thenReturn(Map.of("bookingId", "01JB-101"));
        when(bookingRepo.findById("01JB-101")).thenReturn(Optional.of(held));
        when(slotStateDao.tryClaimSlot("FAC01-FB-01", NEXT_FRIDAY,
                LocalTime.of(18, 0), "01JB-101", "01JU0001")).thenReturn(true);
        when(slotStateDao.tryClaimSlot("FAC01-FB-01", NEXT_FRIDAY,
                LocalTime.of(19, 0), "01JB-101", "01JU0001")).thenReturn(false);

        ConfirmBookingRequest req = new ConfirmBookingRequest();
        req.setHoldId("01JHOLD-101");
        req.setPaymentMethod("EWALLET");

        AppException ex = assertThrows(AppException.class, () -> bookingService.confirmBooking(req, "01JU0001"));
        assertEquals(ErrorCode.SLOT_ALREADY_BOOKED, ex.getErrorCode());

        // Đảm bảo đã hoàn tác khung 18:00 và ghi 2 giao dịch (1 DEPOSIT + 1 REFUND tự động)
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", NEXT_FRIDAY,
                LocalTime.of(18, 0), "01JB-101");
        ArgumentCaptor<PaymentByBooking> payCaptor = ArgumentCaptor.forClass(PaymentByBooking.class);
        verify(paymentDao, times(2)).saveDual(payCaptor.capture(), any());
        assertEquals("DEPOSIT", payCaptor.getAllValues().get(0).getType());
        assertEquals("REFUND", payCaptor.getAllValues().get(1).getType());
        assertEquals(210_000L, payCaptor.getAllValues().get(1).getAmountVnd());
    }

    @Test
    void processPayment_duplicateIdempotencyKey_rejectsReplay() {
        when(streamPublisher.tryAcquireIdempotency("pay", "DUP-KEY", 86_400L)).thenReturn(false);

        PaymentRequest req = new PaymentRequest();
        req.setHoldId("01JHOLD-1");
        req.setIdempotencyKey("DUP-KEY");

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.processPayment(req, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
    }

    @Test
    void createWalkInBooking_staffSuccess_createsWalkInUserAndConfirmsViaLwt() {
        LocalDate friday = NEXT_FRIDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");
        setupDefaultPolicy();
        when(userRepo.findByPhone("0999888777")).thenReturn(Optional.empty());
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(friday), eq(LocalTime.of(18, 0)),
                anyString(), anyString())).thenReturn(true);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        WalkInBookingRequest req = new WalkInBookingRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(friday);
        req.setSlotStarts(List.of("18:00"));
        req.setCustomerName("Anh Khách Vãng Lai");
        req.setCustomerPhone("0999888777");
        req.setPaymentMethod("CASH");
        req.setPaidVnd(350_000L);

        BookingResponse res = bookingService.createWalkInBooking(req, "01JU0010", "STAFF");

        assertEquals("COUNTER", res.getSource());
        assertEquals("CONFIRMED", res.getStatus());
        assertEquals(350_000L, res.getPaidVnd());
        assertEquals(0L, res.getRemainingVnd());

        ArgumentCaptor<UserDocument> userCaptor = ArgumentCaptor.forClass(UserDocument.class);
        verify(userRepo).save(userCaptor.capture());
        assertTrue(userCaptor.getValue().isWalkIn());
        assertEquals("0999888777", userCaptor.getValue().getPhone());
        verify(paymentDao).saveDual(any(), any());
        verify(streamPublisher).publishEvent(eq("BookingConfirmed"), anyMap());
    }

    @Test
    void createWalkInBooking_customerRole_throwsForbidden() {
        WalkInBookingRequest req = new WalkInBookingRequest();
        req.setCourtId("FAC01-FB-01");

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.createWalkInBooking(req, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
    }

    @Test
    void concurrency50Threads_onlyOneSucceeds49GetSlotTaken_NFR01() throws InterruptedException {
        LocalDate friday = NEXT_FRIDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");
        setupDefaultPolicy();
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        // Mô phỏng hành vi nguyên tử IF NOT EXISTS của Cassandra LWT trên 1 khung giờ duy nhất
        AtomicBoolean slotClaimed = new AtomicBoolean(false);
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(friday), eq(LocalTime.of(18, 0)),
                anyString(), anyString())).thenAnswer(inv -> slotClaimed.compareAndSet(false, true));

        int threadCount = 50;
        ExecutorService pool = Executors.newFixedThreadPool(threadCount);
        CountDownLatch ready = new CountDownLatch(threadCount);
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(threadCount);
        AtomicInteger successCount = new AtomicInteger();
        AtomicInteger conflictCount = new AtomicInteger();

        for (int i = 0; i < threadCount; i++) {
            final int idx = i;
            pool.submit(() -> {
                ready.countDown();
                try {
                    start.await();
                    WalkInBookingRequest req = new WalkInBookingRequest();
                    req.setCourtId("FAC01-FB-01");
                    req.setBookingDate(friday);
                    req.setSlotStarts(List.of("18:00"));
                    req.setCustomerUserId("01JU" + idx);
                    req.setPaidVnd(105_000L);
                    bookingService.createWalkInBooking(req, "01JU0010", "STAFF");
                    successCount.incrementAndGet();
                } catch (AppException e) {
                    if (e.getErrorCode() == ErrorCode.SLOT_ALREADY_BOOKED) {
                        conflictCount.incrementAndGet();
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    done.countDown();
                }
            });
        }

        assertTrue(ready.await(5, TimeUnit.SECONDS));
        start.countDown();
        assertTrue(done.await(15, TimeUnit.SECONDS));
        pool.shutdown();

        assertEquals(1, successCount.get(), "Phải có đúng 1 đơn thành công");
        assertEquals(49, conflictCount.get(), "49 luồng còn lại phải nhận lỗi SLOT_ALREADY_BOOKED");
    }

    @Test
    void cancelBooking_before24Hours_refunds100PercentReleasesSlotAndNotifiesWaitlist() {
        BookingDocument confirmed = createSampleConfirmedBooking("01JB-200", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("18:00"));
        when(bookingRepo.findById("01JB-200")).thenReturn(Optional.of(confirmed));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(zSetOperations.popMin("sb:wait:{FAC01-FB-01:" + NEXT_FRIDAY_STR + "}:18:00"))
                .thenReturn(ZSetOperations.TypedTuple.of("01JU0005", 1700000000000.0));

        CancelBookingRequest req = new CancelBookingRequest();
        req.setReason("Bận việc đột xuất");

        CancelBookingResponse res = bookingService.cancelBooking("01JB-200", req, "01JU0001", "CUSTOMER");

        assertEquals("CANCELED", res.getStatus());
        assertEquals(100, res.getRefundPercent());
        assertEquals(105_000L, res.getRefundVnd());
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", NEXT_FRIDAY,
                LocalTime.of(18, 0), "01JB-200");
        verify(paymentDao).saveDual(any(), any());
        verify(streamPublisher).publishEvent(eq("BookingCanceled"), anyMap());
        verify(streamPublisher).publishEvent(eq("SlotReleased"), anyMap());
        verify(notificationRepo).save(any(NotificationDocument.class));
        verify(sseHub).sendToUser(eq("01JU0005"), eq("waitlist-available"), any());
    }

    @Test
    void cancelBooking_between6And24Hours_refunds50PercentUsingPolicySnapshot() {
        BookingDocument confirmed = createSampleConfirmedBooking("01JB-201", "01JU0001",
                Instant.now().plus(Duration.ofHours(10)), List.of("18:00"));
        when(bookingRepo.findById("01JB-201")).thenReturn(Optional.of(confirmed));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        CancelBookingResponse res = bookingService.cancelBooking("01JB-201", null, "01JU0001", "CUSTOMER");

        assertEquals(50, res.getRefundPercent());
        assertEquals(52_500L, res.getRefundVnd());
    }

    @Test
    void rescheduleBooking_claimsNewSlotFirstThenReleasesOldSlot() {
        BookingDocument oldBooking = createSampleConfirmedBooking("01JB-300", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("18:00"));
        LocalDate newDay = NEXT_SATURDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");
        when(bookingRepo.findById("01JB-300")).thenReturn(Optional.of(oldBooking));
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(newDay), eq(LocalTime.of(19, 0)),
                anyString(), eq("01JU0001"))).thenReturn(true);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        RescheduleBookingRequest req = new RescheduleBookingRequest();
        req.setNewBookingDate(newDay);
        req.setNewSlotStarts(List.of("19:00"));
        req.setReason("Đổi sang thứ 7");

        BookingResponse newRes = bookingService.rescheduleBooking("01JB-300", req, "01JU0001", "CUSTOMER");

        assertEquals("CONFIRMED", newRes.getStatus());
        assertEquals(NEXT_SATURDAY_STR, newRes.getBookingDate());
        assertEquals(List.of("19:00"), newRes.getSlotStarts());
        assertEquals(105_000L, newRes.getPaidVnd());
        assertEquals("CANCELED", oldBooking.getStatus());
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", NEXT_FRIDAY,
                LocalTime.of(18, 0), "01JB-300");
    }

    @Test
    void rescheduleBooking_newSlotTaken_keepsOriginalBookingUntouched() {
        BookingDocument oldBooking = createSampleConfirmedBooking("01JB-301", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("18:00"));
        LocalDate newDay = NEXT_SATURDAY;
        setupCourtFacilityAndPrices("FAC01-FB-01");
        when(bookingRepo.findById("01JB-301")).thenReturn(Optional.of(oldBooking));
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(newDay), eq(LocalTime.of(19, 0)),
                anyString(), eq("01JU0001"))).thenReturn(false);

        RescheduleBookingRequest req = new RescheduleBookingRequest();
        req.setNewBookingDate(newDay);
        req.setNewSlotStarts(List.of("19:00"));

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.rescheduleBooking("01JB-301", req, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.SLOT_ALREADY_BOOKED, ex.getErrorCode());
        assertEquals("CONFIRMED", oldBooking.getStatus());
    }

    @Test
    void rescheduleBooking_shiftOverlappingSlots_claimsNewTransfersOverlapAndReleasesOnlyDropped() {
        BookingDocument oldBooking = createSampleConfirmedBooking("01JB-SHIFT", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("06:00", "06:30"));
        oldBooking.getPricing().setTotalVnd(240_000L);
        oldBooking.getPricing().setDepositVnd(72_000L);
        oldBooking.getPricing().setPaidVnd(72_000L);

        setupCourtFacilityAndPrices("FAC01-FB-01");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));
        when(bookingRepo.findById("01JB-SHIFT")).thenReturn(Optional.of(oldBooking));

        SlotStateByCourtDay oldRow1 = new SlotStateByCourtDay();
        oldRow1.setSlotStart(LocalTime.of(6, 0));
        oldRow1.setStatus("BOOKED");
        oldRow1.setBookingId("01JB-SHIFT");
        SlotStateByCourtDay oldRow2 = new SlotStateByCourtDay();
        oldRow2.setSlotStart(LocalTime.of(6, 30));
        oldRow2.setStatus("BOOKED");
        oldRow2.setBookingId("01JB-SHIFT");
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", NEXT_FRIDAY)).thenReturn(List.of(oldRow1, oldRow2));

        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(7, 0)),
                anyString(), eq("01JU0001"))).thenReturn(true);
        when(slotStateDao.transferBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 30)),
                eq("01JB-SHIFT"), anyString(), eq("01JU0001"))).thenReturn(true);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        RescheduleBookingRequest req = new RescheduleBookingRequest();
        req.setNewCourtId("FAC01-FB-01");
        req.setNewBookingDate(NEXT_FRIDAY);
        req.setNewSlotStarts(List.of("06:30", "07:00"));
        req.setAdditionalPaidVnd(33_000L); // in case sample price requires higher deposit

        BookingResponse newRes = bookingService.rescheduleBooking("01JB-SHIFT", req, "01JU0001", "CUSTOMER");

        assertEquals("CONFIRMED", newRes.getStatus());
        assertEquals(List.of("06:30", "07:00"), newRes.getSlotStarts());
        verify(slotStateDao).tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(7, 0)), anyString(), eq("01JU0001"));
        verify(slotStateDao, never()).tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 30)), anyString(), anyString());
        verify(slotStateDao).transferBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 30)), eq("01JB-SHIFT"), anyString(), eq("01JU0001"));
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", NEXT_FRIDAY, LocalTime.of(6, 0), "01JB-SHIFT");
        verify(slotStateDao, never()).releaseBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 30)), anyString());
    }

    @Test
    void rescheduleBooking_extendDuration_keepsAllOldSlotsAndClaimsAdditionalSlots() {
        BookingDocument oldBooking = createSampleConfirmedBooking("01JB-EXT", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("06:00", "06:30"));
        oldBooking.getPricing().setTotalVnd(240_000L);
        oldBooking.getPricing().setDepositVnd(72_000L);
        oldBooking.getPricing().setPaidVnd(72_000L);

        setupCourtFacilityAndPrices("FAC01-FB-01");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));
        when(bookingRepo.findById("01JB-EXT")).thenReturn(Optional.of(oldBooking));
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", NEXT_FRIDAY)).thenReturn(List.of());

        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(7, 0)),
                anyString(), eq("01JU0001"))).thenReturn(true);
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(7, 30)),
                anyString(), eq("01JU0001"))).thenReturn(true);
        when(slotStateDao.transferBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 0)),
                eq("01JB-EXT"), anyString(), eq("01JU0001"))).thenReturn(true);
        when(slotStateDao.transferBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 30)),
                eq("01JB-EXT"), anyString(), eq("01JU0001"))).thenReturn(true);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        RescheduleBookingRequest req = new RescheduleBookingRequest();
        req.setNewCourtId("FAC01-FB-01");
        req.setNewBookingDate(NEXT_FRIDAY);
        req.setNewSlotStarts(List.of("06:00", "06:30", "07:00", "07:30"));
        req.setAdditionalPaidVnd(138_000L);

        BookingResponse newRes = bookingService.rescheduleBooking("01JB-EXT", req, "01JU0001", "CUSTOMER");

        assertEquals("CONFIRMED", newRes.getStatus());
        assertEquals(List.of("06:00", "06:30", "07:00", "07:30"), newRes.getSlotStarts());
        verify(slotStateDao, never()).releaseBookedSlot(anyString(), any(), any(), eq("01JB-EXT"));
        verify(slotStateDao).transferBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 0)), eq("01JB-EXT"), anyString(), eq("01JU0001"));
        verify(slotStateDao).transferBookedSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), eq(LocalTime.of(6, 30)), eq("01JB-EXT"), anyString(), eq("01JU0001"));
    }

    @Test
    void rescheduleBooking_identicalSchedule_throwsInvalidRequest() {
        BookingDocument oldBooking = createSampleConfirmedBooking("01JB-SAME", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("06:00", "06:30"));
        setupCourtFacilityAndPrices("FAC01-FB-01");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));
        when(bookingRepo.findById("01JB-SAME")).thenReturn(Optional.of(oldBooking));

        RescheduleBookingRequest req = new RescheduleBookingRequest();
        req.setNewCourtId("FAC01-FB-01");
        req.setNewBookingDate(NEXT_FRIDAY);
        req.setNewSlotStarts(List.of("06:00", "06:30"));

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.rescheduleBooking("01JB-SAME", req, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
    }

    @Test
    void joinWaitlist_addsUserToRedisZSetAndReturnsPosition() {
        CourtDocument court = new CourtDocument();
        court.setId("FAC01-FB-01");
        court.setFacilityId("FAC01");
        court.setStatus("ACTIVE");
        when(courtRepo.findById("FAC01-FB-01")).thenReturn(Optional.of(court));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(zSetOperations.rank("sb:wait:{FAC01-FB-01:" + NEXT_FRIDAY_STR + "}:18:00", "01JU0005")).thenReturn(0L);
        when(zSetOperations.zCard("sb:wait:{FAC01-FB-01:" + NEXT_FRIDAY_STR + "}:18:00")).thenReturn(1L);

        WaitlistRequest req = new WaitlistRequest();
        req.setBookingDate(NEXT_FRIDAY);
        req.setSlotStart("18:00");

        WaitlistResponse res = bookingService.joinWaitlist("FAC01-FB-01", req, "01JU0005");

        assertEquals(1L, res.getPosition());
        assertEquals(1L, res.getTotalWaiting());
        verify(zSetOperations).addIfAbsent(eq("sb:wait:{FAC01-FB-01:" + NEXT_FRIDAY_STR + "}:18:00"), eq("01JU0005"), anyDouble());
    }

    @Test
    void checkInBooking_staffCollectsRemainingBalanceAndRemovesFromNoShowQueue() {
        BookingDocument confirmed = createSampleConfirmedBooking("01JB-400", "01JU0001",
                Instant.now().plus(Duration.ofMinutes(10)), List.of("18:00"));
        when(bookingRepo.findById("01JB-400")).thenReturn(Optional.of(confirmed));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        CheckInRequest req = new CheckInRequest();
        req.setCollectRemaining(true);
        req.setPaymentMethod("CASH");

        BookingResponse res = bookingService.checkInBooking("01JB-400", req, "01JU0010", "STAFF");

        assertEquals("CHECKED_IN", res.getStatus());
        assertEquals(350_000L, res.getPaidVnd());
        assertEquals(0L, res.getRemainingVnd());
        verify(paymentDao).saveDual(any(), any());
        verify(zSetOperations).remove("sb:q:noshow", "01JB-400");
        verify(bookingHistoryDao).updateStatus("01JU0001", confirmed.getStartAt(), "01JB-400", "CHECKED_IN");
    }

    private BookingDocument createSampleConfirmedBooking(String bookingId, String userId,
                                                         Instant startAt, List<String> slots) {
        BookingDocument doc = new BookingDocument();
        doc.setId(bookingId);
        doc.setCode("BK-20261120-8888");
        doc.setFacilityId("FAC01");
        doc.setCourtId("FAC01-FB-01");
        doc.setSportCode("FOOTBALL5");
        doc.setUserId(userId);
        doc.setSource("ONLINE");
        doc.setBookingDate(NEXT_FRIDAY_STR);
        doc.setSlotStarts(slots);
        doc.setStartAt(startAt);
        doc.setEndAt(startAt.plus(Duration.ofHours(slots.size())));
        doc.setStatus("CONFIRMED");
        doc.setPricing(new BookingDocument.Pricing(Collections.emptyList(), 350_000L, 105_000L, 105_000L));
        doc.setPolicySnapshot(new BookingDocument.PolicySnapshot(
                "POL-FAC01-v1", 1, 30, 15,
                List.of(
                        new PolicyDocument.CancelTier(24, 100),
                        new PolicyDocument.CancelTier(6, 50),
                        new PolicyDocument.CancelTier(0, 0)
                )
        ));
        doc.setVersion(2);
        return doc;
    }

    @Test
    void processPayment_onlineNormalCustomerSendingFullAmount_rejectedOnlyDepositAllowed() {
        BookingDocument held = createSampleHeldBooking("01JB-DEP-ONLY", "01JU0001", List.of("18:00", "19:00"));
        when(bookingRepo.findById("01JB-DEP-ONLY")).thenReturn(Optional.of(held));
        when(userRepo.findById("01JU0001")).thenReturn(Optional.empty());

        PaymentRequest req = new PaymentRequest();
        req.setBookingId("01JB-DEP-ONLY");
        req.setMethod("TRANSFER");
        req.setAmountVnd(700_000L); // 100% thay vì cọc 30% (210_000đ)

        AppException ex = assertThrows(AppException.class,
                () -> bookingService.processPayment(req, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        verify(paymentDao, never()).saveDual(any(), any());
    }

    @Test
    void processPayment_restrictedCustomerRequirePrepay_accepts100PercentAndRejects30Percent() {
        BookingDocument held = createSampleHeldBooking("01JB-PREPAY", "01JU0001", List.of("18:00", "19:00"));
        held.getPricing().setDepositVnd(700_000L);
        when(bookingRepo.findById("01JB-PREPAY")).thenReturn(Optional.of(held));

        UserDocument restricted = new UserDocument();
        restricted.setId("01JU0001");
        restricted.setStatus("ACTIVE");
        restricted.setBookingRestriction(new UserDocument.BookingRestriction(true, true, Instant.now()));
        when(userRepo.findById("01JU0001")).thenReturn(Optional.of(restricted));

        PaymentRequest partialReq = new PaymentRequest();
        partialReq.setBookingId("01JB-PREPAY");
        partialReq.setMethod("TRANSFER");
        partialReq.setAmountVnd(210_000L);
        AppException ex = assertThrows(AppException.class,
                () -> bookingService.processPayment(partialReq, "01JU0001", "CUSTOMER"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());

        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(NEXT_FRIDAY), any(), eq("01JB-PREPAY"), eq("01JU0001")))
                .thenReturn(true);
        PaymentRequest fullReq = new PaymentRequest();
        fullReq.setBookingId("01JB-PREPAY");
        fullReq.setMethod("TRANSFER");
        fullReq.setAmountVnd(700_000L);
        PaymentResponse paid = bookingService.processPayment(fullReq, "01JU0001", "CUSTOMER");
        assertEquals(700_000L, paid.getAmountVnd());
        assertEquals("CONFIRMED", paid.getBookingStatus());
    }

    @Test
    void getCourtSchedule_fourTimeBandsAndSundaySurcharge_appliesCorrectRates() {
        CourtDocument court = new CourtDocument();
        court.setId("FAC01-FB-01");
        court.setFacilityId("FAC01");
        court.setSportCode("FOOTBALL5");
        court.setName("Sân bóng đá 1");
        court.setStatus("ACTIVE");
        when(courtRepo.findById("FAC01-FB-01")).thenReturn(Optional.of(court));

        FacilityDocument fac = new FacilityDocument();
        fac.setId("FAC01");
        fac.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac));
        when(categoryRepo.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(Collections.emptyList());
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.get(anyString(), eq("FAC01-FB-01"))).thenReturn(null);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.multiGet(anyList())).thenReturn(Collections.nCopies(32, null));

        PriceRuleDocument wdMorn = new PriceRuleDocument();
        wdMorn.setFromTime("06:00"); wdMorn.setToTime("11:00"); wdMorn.setPriceVnd(240_000L); wdMorn.setBand("OFFPEAK");
        PriceRuleDocument wdNoon = new PriceRuleDocument();
        wdNoon.setFromTime("11:00"); wdNoon.setToTime("16:00"); wdNoon.setPriceVnd(180_000L); wdNoon.setBand("OFFPEAK");
        PriceRuleDocument wdAft = new PriceRuleDocument();
        wdAft.setFromTime("16:00"); wdAft.setToTime("18:00"); wdAft.setPriceVnd(240_000L); wdAft.setBand("OFFPEAK");
        PriceRuleDocument wdPeak = new PriceRuleDocument();
        wdPeak.setFromTime("18:00"); wdPeak.setToTime("22:00"); wdPeak.setPriceVnd(350_000L); wdPeak.setBand("PEAK");

        PriceRuleDocument suMorn = new PriceRuleDocument();
        suMorn.setFromTime("06:00"); suMorn.setToTime("11:00"); suMorn.setPriceVnd(270_000L); suMorn.setBand("OFFPEAK");
        PriceRuleDocument suNoon = new PriceRuleDocument();
        suNoon.setFromTime("11:00"); suNoon.setToTime("16:00"); suNoon.setPriceVnd(210_000L); suNoon.setBand("OFFPEAK");
        PriceRuleDocument suAft = new PriceRuleDocument();
        suAft.setFromTime("16:00"); suAft.setToTime("18:00"); suAft.setPriceVnd(270_000L); suAft.setBand("OFFPEAK");
        PriceRuleDocument suPeak = new PriceRuleDocument();
        suPeak.setFromTime("18:00"); suPeak.setToTime("22:00"); suPeak.setPriceVnd(380_000L); suPeak.setBand("PEAK");

        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType("FAC01", "FOOTBALL5", "WEEKDAY"))
                .thenReturn(List.of(wdMorn, wdNoon, wdAft, wdPeak));
        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType("FAC01", "FOOTBALL5", "WEEKEND"))
                .thenReturn(Collections.emptyList());
        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType("FAC01", "FOOTBALL5", "SUNDAY"))
                .thenReturn(List.of(suMorn, suNoon, suAft, suPeak));

        LocalDate sunday = NEXT_SATURDAY.plusDays(1);
        when(slotStateDao.findOccupiedSlots(eq("FAC01-FB-01"), any(LocalDate.class))).thenReturn(Collections.emptyList());

        // Thứ 7 fallback về giá thường (4 khung: Sáng 120k, Trưa 90k, Chiều 120k, Tối 175k mỗi 30p)
        CourtScheduleResponse sat = bookingService.getCourtSchedule("FAC01-FB-01", NEXT_SATURDAY);
        assertEquals(32, sat.getSlots().size());
        assertEquals("06:00", sat.getSlots().get(0).getSlotStart());
        assertEquals(120_000L, sat.getSlots().stream().filter(s -> "08:00".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
        assertEquals(90_000L, sat.getSlots().stream().filter(s -> "12:00".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
        assertEquals(120_000L, sat.getSlots().stream().filter(s -> "16:30".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
        assertEquals(175_000L, sat.getSlots().stream().filter(s -> "19:00".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());

        // Chủ nhật áp phụ thu SUNDAY (+15k mỗi 30p = +30k/h)
        CourtScheduleResponse sun = bookingService.getCourtSchedule("FAC01-FB-01", sunday);
        assertEquals("SUNDAY", sun.getDayType());
        assertEquals(135_000L, sun.getSlots().stream().filter(s -> "08:00".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
        assertEquals(105_000L, sun.getSlots().stream().filter(s -> "12:00".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
        assertEquals(135_000L, sun.getSlots().stream().filter(s -> "16:30".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
        assertEquals(190_000L, sun.getSlots().stream().filter(s -> "19:00".equals(s.getSlotStart())).findFirst().orElseThrow().getPriceVnd());
    }

    @Test
    void createHold_30MinFacility_90MinuteCrossPeakPricingCalculatesExactHalfHourRates() {
        setupCourtFacilityAndPrices("FAC01-FB-01");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("05:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", NEXT_FRIDAY)).thenReturn(Collections.emptyList());
        setupDefaultPolicy();
        when(redisLuaExecutor.incrementRateLimit(anyString(), anyInt())).thenReturn(1L);
        when(redisLuaExecutor.holdSlots(eq("FAC01-FB-01"), eq(NEXT_FRIDAY_STR),
                eq(List.of("16:30", "17:00", "17:30")), anyString(), eq(300))).thenReturn(true);
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        HoldSlotsRequest req = new HoldSlotsRequest();
        req.setCourtId("FAC01-FB-01");
        req.setBookingDate(NEXT_FRIDAY);
        req.setSlotStarts(List.of("16:30", "17:00", "17:30")); // 90 phút vắt ngang giờ thường -> cao điểm

        HoldSlotsResponse res = bookingService.createHold(req, "01JU0001");

        // 30p giờ thường (110k) + 60p giờ vàng (175k + 175k) = 460.000đ; cọc 30% = 138.000đ
        assertEquals(460_000L, res.getTotalVnd());
        assertEquals(138_000L, res.getDepositVnd());
        assertEquals(3, res.getSlotStarts().size());
    }

    @Test
    void createHold_30MinFacility_rejectsSingle30MinSlotAndNonContiguousSlots() {
        CourtDocument court = new CourtDocument();
        court.setId("FAC01-FB-01");
        court.setFacilityId("FAC01");
        court.setSportCode("FOOTBALL5");
        court.setName("Sân bóng đá 1");
        court.setStatus("ACTIVE");
        when(courtRepo.findById("FAC01-FB-01")).thenReturn(Optional.of(court));

        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("05:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));
        when(redisLuaExecutor.incrementRateLimit(anyString(), anyInt())).thenReturn(1L);

        HoldSlotsRequest tooShort = new HoldSlotsRequest();
        tooShort.setCourtId("FAC01-FB-01");
        tooShort.setBookingDate(NEXT_FRIDAY);
        tooShort.setSlotStarts(List.of("18:00")); // chỉ 30 phút -> từ chối
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> bookingService.createHold(tooShort, "01JU0001")).getErrorCode());

        HoldSlotsRequest gap = new HoldSlotsRequest();
        gap.setCourtId("FAC01-FB-01");
        gap.setBookingDate(NEXT_FRIDAY);
        gap.setSlotStarts(List.of("18:00", "19:00")); // thiếu 18:30 -> không liên tiếp
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> bookingService.createHold(gap, "01JU0001")).getErrorCode());
    }

    @Test
    void getCourtSchedule_30MinFacility_returns34HalfHourSlotsWithHalfHourlyPrices() {
        setupCourtFacilityAndPrices("FAC01-FB-01");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("05:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.get(anyString(), eq("FAC01-FB-01"))).thenReturn(null);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.multiGet(anyList())).thenReturn(Collections.nCopies(34, null));
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", NEXT_FRIDAY)).thenReturn(Collections.emptyList());

        CourtScheduleResponse res = bookingService.getCourtSchedule("FAC01-FB-01", NEXT_FRIDAY);

        assertEquals(30, res.getSlotMinutes());
        assertEquals(34, res.getSlots().size());
        assertEquals("05:00", res.getSlots().get(0).getSlotStart());
        assertEquals("05:30", res.getSlots().get(0).getSlotEnd());
        assertEquals(110_000L, res.getSlots().get(0).getPriceVnd());
        assertEquals("17:00", res.getSlots().get(24).getSlotStart());
        assertEquals("17:30", res.getSlots().get(24).getSlotEnd());
        assertEquals(175_000L, res.getSlots().get(24).getPriceVnd());
    }

    @Test
    void completeBooking_unpaidRemainingBalance_rejectedUntilPaidAfterCheckIn() {
        BookingDocument booking = createSampleConfirmedBooking(
                "01JB-POSTPAY", "01JU0001", Instant.now().minusSeconds(1800), List.of("18:00"));
        booking.setEndAt(Instant.now().plusSeconds(1800));
        when(bookingRepo.findById("01JB-POSTPAY")).thenReturn(Optional.of(booking));

        // 1. Check-in vào sân trong khung giờ chơi, chưa thu 70% còn lại
        CheckInRequest checkInReq = new CheckInRequest();
        checkInReq.setCollectRemaining(false);
        BookingResponse checkedIn = bookingService.checkInBooking("01JB-POSTPAY", checkInReq, "01JU0010", "STAFF");
        assertEquals("CHECKED_IN", checkedIn.getStatus());
        assertEquals(245_000L, checkedIn.getRemainingVnd());

        // Mô phỏng trận đấu vừa kết thúc cách đây 10 phút (trong hạn thu tiền 1 tiếng sau giờ ra sân)
        booking.setEndAt(Instant.now().minusSeconds(600));

        // 2. Chưa thu 70% còn lại -> chặn hoàn tất đơn
        AppException ex = assertThrows(AppException.class,
                () -> bookingService.completeBooking("01JB-POSTPAY", "01JU0010", "STAFF"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());

        // 3. Thu 70% còn lại (BALANCE) trong hạn 1 tiếng sau khi chơi xong
        PaymentRequest balReq = new PaymentRequest();
        balReq.setBookingId("01JB-POSTPAY");
        balReq.setMethod("CASH");
        PaymentResponse bal = bookingService.processPayment(balReq, "01JU0010", "STAFF");
        assertEquals("BALANCE", bal.getType());
        assertEquals(245_000L, bal.getAmountVnd());

        // 4. Đã thu đủ 100% & hết giờ chơi -> hoàn tất đơn thành công
        BookingResponse completed = bookingService.completeBooking("01JB-POSTPAY", "01JU0010", "STAFF");
        assertEquals("COMPLETED", completed.getStatus());
    }

    @Test
    void checkInAndBalancePayment_pastOrTooEarlyWindow_enforcesStrictTimeRules() {
        // 1. Đơn đã qua giờ chơi (endAt trong quá khứ) -> chặn Check-in và chặn thu BALANCE
        BookingDocument expiredConfirmed = createSampleConfirmedBooking(
                "01JB-PAST", "01JU0001", Instant.now().minus(Duration.ofDays(5)), List.of("18:00"));
        expiredConfirmed.setEndAt(Instant.now().minus(Duration.ofDays(5)).plus(Duration.ofHours(2)));
        when(bookingRepo.findById("01JB-PAST")).thenReturn(Optional.of(expiredConfirmed));

        AppException checkInPast = assertThrows(AppException.class,
                () -> bookingService.checkInBooking("01JB-PAST", new CheckInRequest(), "01JU0010", "STAFF"));
        assertEquals(ErrorCode.INVALID_REQUEST, checkInPast.getErrorCode());

        PaymentRequest pastPayReq = new PaymentRequest();
        pastPayReq.setBookingId("01JB-PAST");
        pastPayReq.setMethod("CASH");
        AppException payPast = assertThrows(AppException.class,
                () -> bookingService.processPayment(pastPayReq, "01JU0010", "STAFF"));
        assertEquals(ErrorCode.INVALID_REQUEST, payPast.getErrorCode());

        // 2. Đơn còn hơn 30 phút nữa mới đến giờ chơi -> chặn Check-in sớm
        BookingDocument futureConfirmed = createSampleConfirmedBooking(
                "01JB-FUTURE", "01JU0001", Instant.now().plus(Duration.ofHours(3)), List.of("18:00"));
        when(bookingRepo.findById("01JB-FUTURE")).thenReturn(Optional.of(futureConfirmed));

        AppException checkInEarly = assertThrows(AppException.class,
                () -> bookingService.checkInBooking("01JB-FUTURE", new CheckInRequest(), "01JU0010", "STAFF"));
        assertEquals(ErrorCode.INVALID_REQUEST, checkInEarly.getErrorCode());
    }

    @Test
    void processPayment_after1HourPostPlayDeadline_blocksStaffButAllowsOwnerOverdueSettlement() {
        BookingDocument overdue = createSampleConfirmedBooking(
                "01JB-OVERDUE-PAY", "01JU0001", Instant.now().minus(Duration.ofHours(4)), List.of("18:00", "19:00"));
        overdue.setEndAt(Instant.now().minus(Duration.ofMinutes(75))); // quá hạn 1 tiếng (75 phút sau giờ ra sân)
        overdue.setStatus("CHECKED_IN");
        overdue.setPaymentOverdueAt(Instant.now().minus(Duration.ofMinutes(15)));
        when(bookingRepo.findById("01JB-OVERDUE-PAY")).thenReturn(Optional.of(overdue));

        PaymentRequest staffReq = new PaymentRequest();
        staffReq.setBookingId("01JB-OVERDUE-PAY");
        staffReq.setMethod("CASH");
        AppException staffDenied = assertThrows(AppException.class,
                () -> bookingService.processPayment(staffReq, "01JU0010", "STAFF"));
        assertEquals(ErrorCode.INVALID_REQUEST, staffDenied.getErrorCode());
        verify(paymentDao, never()).saveDual(any(), any());

        PaymentRequest ownerReq = new PaymentRequest();
        ownerReq.setBookingId("01JB-OVERDUE-PAY");
        ownerReq.setMethod("TRANSFER");
        PaymentResponse settled = bookingService.processPayment(ownerReq, "01JU0020", "OWNER");
        assertEquals("BALANCE", settled.getType());
        assertEquals(245_000L, settled.getAmountVnd());
        assertTrue(settled.getRefCode().startsWith("OVERDUE-BAL-"));
        assertEquals(null, overdue.getPaymentOverdueAt());
    }

    @Test
    void getMyBookings_excludesUnconfirmedHoldsExpiredAndReleasedHolds() {
        BookingDocument held = createSampleHeldBooking("01JB-HELD", "01JU0001", List.of("18:00"));

        BookingDocument expired = createSampleHeldBooking("01JB-EXP", "01JU0001", List.of("19:00"));
        expired.setStatus("EXPIRED");

        BookingDocument releasedHold = createSampleHeldBooking("01JB-REL", "01JU0001", List.of("20:00"));
        releasedHold.setStatus("CANCELED");
        BookingDocument.CancelInfo releaseCancel = new BookingDocument.CancelInfo();
        releaseCancel.setReason("Người dùng hủy phiên giữ chỗ");
        releasedHold.setCancel(releaseCancel);

        BookingDocument confirmed = createSampleConfirmedBooking(
                "01JB-CONF", "01JU0001", Instant.now().plusSeconds(86_400), List.of("17:00"));

        BookingDocument canceledConfirmed = createSampleConfirmedBooking(
                "01JB-CANC", "01JU0001", Instant.now().plusSeconds(86_400), List.of("16:00"));
        canceledConfirmed.setStatus("CANCELED");
        BookingDocument.CancelInfo realCancel = new BookingDocument.CancelInfo();
        realCancel.setReason("Khách bận đột xuất");
        canceledConfirmed.setCancel(realCancel);

        when(bookingRepo.findByUserIdOrderByCreatedAtDesc("01JU0001"))
                .thenReturn(List.of(held, expired, releasedHold, confirmed, canceledConfirmed));

        List<BookingResponse> result = bookingService.getMyBookings("01JU0001");

        assertEquals(2, result.size());
        assertEquals(List.of("01JB-CONF", "01JB-CANC"), result.stream().map(BookingResponse::getId).toList());
    }

    @Test
    void getCourtSchedule_today_overlaysPlayingStatusOnlyForActiveCheckedInBookings() {
        LocalDate today = LocalDate.now(IdGenerator.VN_ZONE);
        String todayStr = today.toString();
        setupCourtFacilityAndPrices("FAC01-FB-01");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));

        SlotStateByCourtDay s1800 = new SlotStateByCourtDay();
        s1800.setSlotStart(LocalTime.of(18, 0));
        s1800.setStatus("BOOKED");
        s1800.setBookingId("01JB-LIVE");

        SlotStateByCourtDay s1830 = new SlotStateByCourtDay();
        s1830.setSlotStart(LocalTime.of(18, 30));
        s1830.setStatus("BOOKED");
        s1830.setBookingId("01JB-LIVE");

        SlotStateByCourtDay s2000 = new SlotStateByCourtDay();
        s2000.setSlotStart(LocalTime.of(20, 0));
        s2000.setStatus("BOOKED");
        s2000.setBookingId("01JB-CONF");

        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", today)).thenReturn(List.of(s1800, s1830, s2000));
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.get(anyString(), eq("FAC01-FB-01"))).thenReturn(null);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.multiGet(anyList())).thenReturn(Collections.nCopies(32, null));

        BookingDocument activePlaying = createSampleConfirmedBooking(
                "01JB-LIVE", "01JU0001", Instant.now().minusSeconds(600), List.of("18:00", "18:30"));
        activePlaying.setBookingDate(todayStr);
        activePlaying.setStatus("CHECKED_IN");
        activePlaying.setEndAt(Instant.now().plusSeconds(3000));

        BookingDocument endedCheckedIn = createSampleConfirmedBooking(
                "01JB-ENDED", "01JU0002", Instant.now().minusSeconds(7200), List.of("10:00", "10:30"));
        endedCheckedIn.setBookingDate(todayStr);
        endedCheckedIn.setStatus("CHECKED_IN");
        endedCheckedIn.setEndAt(Instant.now().minusSeconds(300));

        BookingDocument upcomingConfirmed = createSampleConfirmedBooking(
                "01JB-CONF", "01JU0003", Instant.now().plusSeconds(3600), List.of("20:00"));
        upcomingConfirmed.setBookingDate(todayStr);
        upcomingConfirmed.setStatus("CONFIRMED");
        upcomingConfirmed.setEndAt(Instant.now().plusSeconds(7200));

        when(bookingRepo.findByCourtIdAndBookingDate("FAC01-FB-01", todayStr))
                .thenReturn(List.of(activePlaying, endedCheckedIn, upcomingConfirmed));

        CourtScheduleResponse res = bookingService.getCourtSchedule("FAC01-FB-01", today);

        assertEquals("PLAYING", res.getSlots().stream().filter(s -> "18:00".equals(s.getSlotStart())).findFirst().orElseThrow().getStatus());
        assertEquals("PLAYING", res.getSlots().stream().filter(s -> "18:30".equals(s.getSlotStart())).findFirst().orElseThrow().getStatus());
        assertEquals("FREE", res.getSlots().stream().filter(s -> "10:00".equals(s.getSlotStart())).findFirst().orElseThrow().getStatus());
        assertEquals("BOOKED", res.getSlots().stream().filter(s -> "20:00".equals(s.getSlotStart())).findFirst().orElseThrow().getStatus());
    }

    @Test
    void getCourtSchedule_today_doesNotOverlayPlayingForFutureCheckedInBooking() {
        LocalDate today = LocalDate.now(IdGenerator.VN_ZONE);
        String todayStr = today.toString();
        setupCourtFacilityAndPrices("FAC01-BM-02");
        FacilityDocument fac30 = new FacilityDocument();
        fac30.setId("FAC01");
        fac30.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(fac30));

        SlotStateByCourtDay s1800 = new SlotStateByCourtDay();
        s1800.setSlotStart(LocalTime.of(18, 0));
        s1800.setStatus("BOOKED");
        s1800.setBookingId("01JB-FUTURE-CI");

        when(slotStateDao.findOccupiedSlots("FAC01-BM-02", today)).thenReturn(List.of(s1800));
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.get(anyString(), eq("FAC01-BM-02"))).thenReturn(null);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.multiGet(anyList())).thenReturn(Collections.nCopies(32, null));

        BookingDocument futureCheckedIn = createSampleConfirmedBooking(
                "01JB-FUTURE-CI", "01JU0001", Instant.now().plusSeconds(3600), List.of("18:00"));
        futureCheckedIn.setCourtId("FAC01-BM-02");
        futureCheckedIn.setBookingDate(todayStr);
        futureCheckedIn.setStatus("CHECKED_IN");
        futureCheckedIn.setEndAt(Instant.now().plusSeconds(7200));

        when(bookingRepo.findByCourtIdAndBookingDate("FAC01-BM-02", todayStr))
                .thenReturn(List.of(futureCheckedIn));

        CourtScheduleResponse res = bookingService.getCourtSchedule("FAC01-BM-02", today);

        assertEquals("BOOKED", res.getSlots().stream()
                .filter(s -> "18:00".equals(s.getSlotStart())).findFirst().orElseThrow().getStatus());
    }

    @Test
    @SuppressWarnings("unchecked")
    void checkInBooking_broadcastsSlotPlayingSseEvent() {
        BookingDocument booking = createSampleConfirmedBooking(
                "01JB-SSE-PLAY", "01JU0001", Instant.now().minusSeconds(300), List.of("18:00", "18:30"));
        booking.setBookingDate(LocalDate.now(IdGenerator.VN_ZONE).toString());
        booking.setEndAt(Instant.now().plusSeconds(3300));
        when(bookingRepo.findById("01JB-SSE-PLAY")).thenReturn(Optional.of(booking));

        CheckInRequest req = new CheckInRequest();
        req.setCollectRemaining(false);
        bookingService.checkInBooking("01JB-SSE-PLAY", req, "01JU0010", "STAFF");

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.forClass(Map.class);
        verify(sseHub).broadcastScheduleUpdate(eq("FAC01"), payloadCaptor.capture());
        Map<String, Object> payload = payloadCaptor.getValue();
        assertEquals("SLOT_PLAYING", payload.get("type"));
        assertEquals("PLAYING", payload.get("status"));
        assertEquals("FAC01-FB-01", payload.get("courtId"));
        assertEquals(List.of("18:00", "18:30"), payload.get("slotStarts"));
    }

    private BookingDocument createSampleHeldBooking(String bookingId, String userId, List<String> slots) {
        BookingDocument doc = new BookingDocument();
        doc.setId(bookingId);
        doc.setCode("BK-20261120-9999");
        doc.setFacilityId("FAC01");
        doc.setCourtId("FAC01-FB-01");
        doc.setSportCode("FOOTBALL5");
        doc.setUserId(userId);
        doc.setSource("ONLINE");
        doc.setBookingDate(NEXT_FRIDAY_STR);
        doc.setSlotStarts(slots);
        doc.setStartAt(Instant.now().plusSeconds(3600));
        doc.setEndAt(Instant.now().plusSeconds(10800));
        doc.setStatus("HELD");
        doc.setHoldExpiresAt(Instant.now().plusSeconds(300));
        doc.setPricing(new BookingDocument.Pricing(Collections.emptyList(), 700_000L, 210_000L, 0L));
        doc.setPolicySnapshot(new BookingDocument.PolicySnapshot("POL-FAC01-v1", 1, 30, 15, Collections.emptyList()));
        doc.setVersion(1);
        return doc;
    }

    private void setupDefaultPolicy() {
        PolicyDocument policy = new PolicyDocument();
        policy.setId("POL-FAC01-v1");
        policy.setFacilityId("FAC01");
        policy.setVersion(1);
        policy.setCurrent(true);
        policy.setDepositPercent(30);
        policy.setHoldMinutes(5);
        policy.setGraceMinutes(15);
        policy.setCancelTiers(List.of(
                new PolicyDocument.CancelTier(24, 100),
                new PolicyDocument.CancelTier(6, 50),
                new PolicyDocument.CancelTier(0, 0)
        ));
        when(policyRepo.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(policy));
    }

    private void setupCourtFacilityAndPrices(String courtId) {
        CourtDocument court = new CourtDocument();
        court.setId(courtId);
        court.setFacilityId("FAC01");
        court.setSportCode("FOOTBALL5");
        court.setName("Sân bóng đá 1");
        court.setStatus("ACTIVE");
        court.setMaxPlayers(10);
        when(courtRepo.findById(courtId)).thenReturn(Optional.of(court));

        FacilityDocument facility = new FacilityDocument();
        facility.setId("FAC01");
        facility.setHours(new FacilityDocument.Hours("05:00", "22:00", 60));
        when(facilityRepo.findById("FAC01")).thenReturn(Optional.of(facility));

        when(categoryRepo.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(Collections.emptyList());

        PriceRuleDocument offPeak = new PriceRuleDocument();
        offPeak.setFacilityId("FAC01");
        offPeak.setSportCode("FOOTBALL5");
        offPeak.setDayType("WEEKDAY");
        offPeak.setBand("OFFPEAK");
        offPeak.setFromTime("05:00");
        offPeak.setToTime("17:00");
        offPeak.setPriceVnd(220_000L);

        PriceRuleDocument peak = new PriceRuleDocument();
        peak.setFacilityId("FAC01");
        peak.setSportCode("FOOTBALL5");
        peak.setDayType("WEEKDAY");
        peak.setBand("PEAK");
        peak.setFromTime("17:00");
        peak.setToTime("22:00");
        peak.setPriceVnd(350_000L);

        when(priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(eq("FAC01"), eq("FOOTBALL5"), anyString()))
                .thenReturn(List.of(offPeak, peak));
    }
}
