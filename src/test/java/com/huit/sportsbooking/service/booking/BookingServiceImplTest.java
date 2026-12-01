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
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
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
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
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
        LocalDate friday = LocalDate.of(2026, 11, 20);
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

        verify(hashOperations).put(eq("sb:cache:sched:FAC01:2026-11-20"), eq("FAC01-FB-01"), anyString());
    }

    @Test
    void getCourtSchedule_fallsBackGracefullyWhenRedisIsDown_NFR05() {
        LocalDate friday = LocalDate.of(2026, 11, 20);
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
                () -> bookingService.getCourtSchedule("UNKNOWN", LocalDate.of(2026, 11, 20)));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, ex.getErrorCode());
    }

    @Test
    void createHold_success_createsRedisSessionQueueMongoBookingAndBroadcastsSse() {
        LocalDate friday = LocalDate.of(2026, 11, 20);
        setupCourtFacilityAndPrices("FAC01-FB-01");
        setupDefaultPolicy();

        when(userRepo.findById("01JU0001")).thenReturn(Optional.empty());
        when(redisLuaExecutor.incrementRateLimit(anyString(), eq(60))).thenReturn(1L);
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", friday)).thenReturn(Collections.emptyList());
        when(redisLuaExecutor.holdSlots(eq("FAC01-FB-01"), eq("2026-11-20"),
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
        LocalDate friday = LocalDate.of(2026, 11, 20);
        setupCourtFacilityAndPrices("FAC01-FB-01");
        setupDefaultPolicy();

        when(userRepo.findById("01JU0002")).thenReturn(Optional.empty());
        when(redisLuaExecutor.incrementRateLimit(anyString(), eq(60))).thenReturn(1L);
        when(slotStateDao.findOccupiedSlots("FAC01-FB-01", friday)).thenReturn(Collections.emptyList());
        when(redisLuaExecutor.holdSlots(eq("FAC01-FB-01"), eq("2026-11-20"),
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
        req.setBookingDate(LocalDate.of(2026, 11, 20));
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
                "bookingDate", "2026-11-20",
                "slotStarts", "18:00,19:00"
        ));

        BookingDocument heldBooking = new BookingDocument();
        heldBooking.setId("01JB-1");
        heldBooking.setStatus("HELD");
        when(bookingRepo.findById("01JB-1")).thenReturn(Optional.of(heldBooking));

        bookingService.releaseHold("01JHOLD-1", "01JU0001", "CUSTOMER");

        verify(redisLuaExecutor).releaseHold("FAC01-FB-01", "2026-11-20", List.of("18:00", "19:00"), "01JHOLD-1");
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
        when(slotStateDao.tryClaimSlot(eq("FAC01-FB-01"), eq(LocalDate.of(2026, 11, 20)),
                any(LocalTime.class), eq("01JB-100"), eq("01JU0001"))).thenReturn(true);

        ConfirmBookingRequest req = new ConfirmBookingRequest();
        req.setHoldId("01JHOLD-100");
        req.setPaymentMethod("TRANSFER");
        req.setIdempotencyKey("IDEM-1");

        BookingResponse res = bookingService.confirmBooking(req, "01JU0001");

        assertEquals("CONFIRMED", res.getStatus());
        assertEquals(210_000L, res.getPaidVnd());
        assertEquals(490_000L, res.getRemainingVnd());
        verify(slotStateDao, times(2)).tryClaimSlot(eq("FAC01-FB-01"), eq(LocalDate.of(2026, 11, 20)),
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
        when(slotStateDao.tryClaimSlot("FAC01-FB-01", LocalDate.of(2026, 11, 20),
                LocalTime.of(18, 0), "01JB-101", "01JU0001")).thenReturn(true);
        when(slotStateDao.tryClaimSlot("FAC01-FB-01", LocalDate.of(2026, 11, 20),
                LocalTime.of(19, 0), "01JB-101", "01JU0001")).thenReturn(false);

        ConfirmBookingRequest req = new ConfirmBookingRequest();
        req.setHoldId("01JHOLD-101");
        req.setPaymentMethod("EWALLET");

        AppException ex = assertThrows(AppException.class, () -> bookingService.confirmBooking(req, "01JU0001"));
        assertEquals(ErrorCode.SLOT_ALREADY_BOOKED, ex.getErrorCode());

        // Đảm bảo đã hoàn tác khung 18:00 và ghi 2 giao dịch (1 DEPOSIT + 1 REFUND tự động)
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", LocalDate.of(2026, 11, 20),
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
        LocalDate friday = LocalDate.of(2026, 11, 20);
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
        LocalDate friday = LocalDate.of(2026, 11, 20);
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
        when(zSetOperations.popMin("sb:wait:{FAC01-FB-01:2026-11-20}:18:00"))
                .thenReturn(ZSetOperations.TypedTuple.of("01JU0005", 1700000000000.0));

        CancelBookingRequest req = new CancelBookingRequest();
        req.setReason("Bận việc đột xuất");

        CancelBookingResponse res = bookingService.cancelBooking("01JB-200", req, "01JU0001", "CUSTOMER");

        assertEquals("CANCELED", res.getStatus());
        assertEquals(100, res.getRefundPercent());
        assertEquals(105_000L, res.getRefundVnd());
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", LocalDate.of(2026, 11, 20),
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
        LocalDate newDay = LocalDate.of(2026, 11, 21);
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
        assertEquals("2026-11-21", newRes.getBookingDate());
        assertEquals(List.of("19:00"), newRes.getSlotStarts());
        assertEquals(105_000L, newRes.getPaidVnd());
        assertEquals("CANCELED", oldBooking.getStatus());
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", LocalDate.of(2026, 11, 20),
                LocalTime.of(18, 0), "01JB-300");
    }

    @Test
    void rescheduleBooking_newSlotTaken_keepsOriginalBookingUntouched() {
        BookingDocument oldBooking = createSampleConfirmedBooking("01JB-301", "01JU0001",
                Instant.now().plus(Duration.ofHours(30)), List.of("18:00"));
        LocalDate newDay = LocalDate.of(2026, 11, 21);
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
    void joinWaitlist_addsUserToRedisZSetAndReturnsPosition() {
        CourtDocument court = new CourtDocument();
        court.setId("FAC01-FB-01");
        court.setFacilityId("FAC01");
        court.setStatus("ACTIVE");
        when(courtRepo.findById("FAC01-FB-01")).thenReturn(Optional.of(court));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(zSetOperations.rank("sb:wait:{FAC01-FB-01:2026-11-20}:18:00", "01JU0005")).thenReturn(0L);
        when(zSetOperations.zCard("sb:wait:{FAC01-FB-01:2026-11-20}:18:00")).thenReturn(1L);

        WaitlistRequest req = new WaitlistRequest();
        req.setBookingDate(LocalDate.of(2026, 11, 20));
        req.setSlotStart("18:00");

        WaitlistResponse res = bookingService.joinWaitlist("FAC01-FB-01", req, "01JU0005");

        assertEquals(1L, res.getPosition());
        assertEquals(1L, res.getTotalWaiting());
        verify(zSetOperations).addIfAbsent(eq("sb:wait:{FAC01-FB-01:2026-11-20}:18:00"), eq("01JU0005"), anyDouble());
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
        doc.setBookingDate("2026-11-20");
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

    private BookingDocument createSampleHeldBooking(String bookingId, String userId, List<String> slots) {
        BookingDocument doc = new BookingDocument();
        doc.setId(bookingId);
        doc.setCode("BK-20261120-9999");
        doc.setFacilityId("FAC01");
        doc.setCourtId("FAC01-FB-01");
        doc.setSportCode("FOOTBALL5");
        doc.setUserId(userId);
        doc.setSource("ONLINE");
        doc.setBookingDate("2026-11-20");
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
