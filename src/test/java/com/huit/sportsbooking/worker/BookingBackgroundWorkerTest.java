package com.huit.sportsbooking.worker;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.cassandra.BookingEventCassandraDao;
import com.huit.sportsbooking.repository.cassandra.BookingHistoryCassandraDao;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.PolicyMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.redis.RedisLuaExecutor;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.RecordId;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;
import org.springframework.transaction.TransactionStatus;

@ExtendWith(MockitoExtension.class)
class BookingBackgroundWorkerTest {

    @Mock
    private RedisLuaExecutor redisLuaExecutor;
    @Mock
    private StringRedisTemplate redisTemplate;
    @Mock
    private HashOperations<String, Object, Object> hashOperations;
    @Mock
    private ZSetOperations<String, String> zSetOperations;
    @Mock
    private StreamOperations<String, Object, Object> streamOperations;
    @Mock
    private BookingMongoRepository bookingRepo;
    @Mock
    private UserMongoRepository userRepo;
    @Mock
    private PolicyMongoRepository policyRepo;
    @Mock
    private NotificationMongoRepository notificationRepo;
    @Mock
    private SlotStateCassandraDao slotStateDao;
    @Mock
    private BookingHistoryCassandraDao bookingHistoryDao;
    @Mock
    private BookingEventCassandraDao bookingEventDao;
    @Mock
    private RedisStreamPublisher streamPublisher;
    @Mock
    private SseHub sseHub;
    @Mock
    private MongoTransactionManager mongoTransactionManager;

    private BookingBackgroundWorker worker;

    @BeforeEach
    void setUp() {
        worker = new BookingBackgroundWorker(
                redisLuaExecutor,
                redisTemplate,
                bookingRepo,
                userRepo,
                policyRepo,
                notificationRepo,
                slotStateDao,
                bookingHistoryDao,
                bookingEventDao,
                streamPublisher,
                sseHub,
                mongoTransactionManager
        );
    }

    @Test
    void processExpiredHolds_expiresHeldBookingReleasesLuaAndBroadcastsSse() {
        when(redisLuaExecutor.popDueItems(eq(RedisKeys.QUEUE_HOLD_EXP), anyLong(), anyInt()))
                .thenReturn(List.of("01JHOLD-EXP"));
        when(redisTemplate.opsForHash()).thenReturn(hashOperations);
        when(hashOperations.entries("sb:holdses:01JHOLD-EXP")).thenReturn(Map.of(
                "holdId", "01JHOLD-EXP",
                "bookingId", "01JB-EXP",
                "facilityId", "FAC01",
                "courtId", "FAC01-FB-01",
                "bookingDate", "2026-11-20",
                "slotStarts", "18:00,19:00"
        ));

        BookingDocument held = new BookingDocument();
        held.setId("01JB-EXP");
        held.setStatus("HELD");
        held.setVersion(1);
        when(bookingRepo.findById("01JB-EXP")).thenReturn(Optional.of(held));

        worker.processExpiredHolds();

        verify(redisLuaExecutor).releaseHold("FAC01-FB-01", "2026-11-20", List.of("18:00", "19:00"), "01JHOLD-EXP");
        verify(redisTemplate).delete("sb:holdses:01JHOLD-EXP");
        assertEquals("EXPIRED", held.getStatus());
        verify(bookingRepo).save(held);
        verify(sseHub).broadcastScheduleUpdate(eq("FAC01"), any());
    }

    @Test
    void processDueNoShows_marksNoShowIncrementsUserCounterAndEnablesRestriction() {
        when(redisLuaExecutor.popDueItems(eq(RedisKeys.QUEUE_NOSHOW), anyLong(), anyInt()))
                .thenReturn(List.of("01JB-NS1"));
        when(mongoTransactionManager.getTransaction(any())).thenReturn(mock(TransactionStatus.class));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        BookingDocument booking = new BookingDocument();
        booking.setId("01JB-NS1");
        booking.setCode("BK-20261120-5555");
        booking.setFacilityId("FAC01");
        booking.setCourtId("FAC01-FB-01");
        booking.setUserId("01JU0001");
        booking.setBookingDate("2026-11-20");
        booking.setSlotStarts(List.of("18:00"));
        booking.setStartAt(Instant.now().minusSeconds(1200));
        booking.setStatus("CONFIRMED");
        booking.setVersion(1);
        when(bookingRepo.findById("01JB-NS1")).thenReturn(Optional.of(booking));

        UserDocument user = new UserDocument();
        user.setId("01JU0001");
        user.setNoShowCount(2); // chạm ngưỡng 3 -> tự động bật bookingRestriction
        when(userRepo.findById("01JU0001")).thenReturn(Optional.of(user));

        PolicyDocument policy = new PolicyDocument();
        policy.setNoShowThreshold(3);
        when(policyRepo.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(policy));

        worker.processDueNoShows();

        assertEquals("NO_SHOW", booking.getStatus());
        assertNotNull(booking.getNoShow());
        assertEquals(3, user.getNoShowCount());
        assertNotNull(user.getBookingRestriction());
        assertTrue(user.getBookingRestriction().isActive());
        assertTrue(user.getBookingRestriction().isRequirePrepay());

        verify(bookingRepo).save(booking);
        verify(userRepo).save(user);
        verify(mongoTransactionManager).commit(any());
        verify(slotStateDao).releaseBookedSlot("FAC01-FB-01", LocalDate.of(2026, 11, 20),
                LocalTime.of(18, 0), "01JB-NS1");
        verify(streamPublisher).publishEvent(eq("BookingNoShow"), anyMap());
        verify(sseHub).broadcastScheduleUpdate(eq("FAC01"), any());
    }

    @Test
    void processDueNoShows_marksConfirmedBookingPastGracePeriodEvenBeforeEndAt() {
        when(redisLuaExecutor.popDueItems(eq(RedisKeys.QUEUE_NOSHOW), anyLong(), anyInt()))
                .thenReturn(List.of());
        when(mongoTransactionManager.getTransaction(any())).thenReturn(mock(TransactionStatus.class));
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);

        BookingDocument overdue = new BookingDocument();
        overdue.setId("01JB-GRACE-PAST");
        overdue.setCode("BK-20261218-0008");
        overdue.setFacilityId("FAC01");
        overdue.setCourtId("FAC01-BM-01");
        overdue.setUserId("01JU0001");
        overdue.setBookingDate("2026-12-18");
        overdue.setSlotStarts(List.of("14:30", "15:00"));
        overdue.setStartAt(Instant.now().minusSeconds(20 * 60)); // quá 15 phút ân hạn
        overdue.setEndAt(Instant.now().plusSeconds(40 * 60));    // vẫn chưa tới endAt
        overdue.setStatus("CONFIRMED");
        overdue.setVersion(1);
        BookingDocument.PolicySnapshot snap = new BookingDocument.PolicySnapshot();
        snap.setGraceMinutes(15);
        overdue.setPolicySnapshot(snap);

        BookingDocument withinGrace = new BookingDocument();
        withinGrace.setId("01JB-GRACE-OK");
        withinGrace.setStartAt(Instant.now().minusSeconds(5 * 60)); // mới trễ 5 phút -> chưa No-Show
        withinGrace.setEndAt(Instant.now().plusSeconds(55 * 60));
        withinGrace.setStatus("CONFIRMED");
        withinGrace.setPolicySnapshot(snap);

        when(bookingRepo.findByStatusAndStartAtBefore(eq("CONFIRMED"), any(Instant.class)))
                .thenReturn(List.of(overdue, withinGrace));
        when(bookingRepo.findByStatusAndEndAtBefore(eq("CONFIRMED"), any(Instant.class)))
                .thenReturn(List.of());
        when(bookingRepo.findById("01JB-GRACE-PAST")).thenReturn(Optional.of(overdue));

        UserDocument user = new UserDocument();
        user.setId("01JU0001");
        user.setNoShowCount(0);
        when(userRepo.findById("01JU0001")).thenReturn(Optional.of(user));
        when(policyRepo.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.empty());

        worker.processDueNoShows();

        assertEquals("NO_SHOW", overdue.getStatus());
        assertEquals("CONFIRMED", withinGrace.getStatus());
        verify(slotStateDao).releaseBookedSlot("FAC01-BM-01", LocalDate.of(2026, 12, 18), LocalTime.of(14, 30), "01JB-GRACE-PAST");
        verify(slotStateDao).releaseBookedSlot("FAC01-BM-01", LocalDate.of(2026, 12, 18), LocalTime.of(15, 0), "01JB-GRACE-PAST");
    }

    @Test
    @SuppressWarnings("unchecked")
    void consumeCacheInvalidationEvents_deletesScheduleCacheAndAcknowledges() {
        when(redisTemplate.opsForStream()).thenReturn(streamOperations);

        MapRecord<String, Object, Object> record = MapRecord.create(
                RedisKeys.STREAM_EVENTS,
                Map.<Object, Object>of(
                        "eventType", "BookingConfirmed",
                        "facilityId", "FAC01",
                        "day", "2026-11-20"
                )
        ).withId(RecordId.of("1700000000000-0"));

        when(streamOperations.read(any(Consumer.class), any(StreamReadOptions.class), any(StreamOffset.class)))
                .thenReturn(List.of(record));

        worker.consumeCacheInvalidationEvents();

        verify(redisTemplate).delete("sb:cache:sched:FAC01:2026-11-20");
        verify(streamOperations).acknowledge(RedisKeys.STREAM_EVENTS, RedisKeys.GROUP_CACHE, record.getId());
    }

    @Test
    void processPostPlaySettlements_autoCompletesPaidAndRestrictsOverdueUnpaidAfter1Hour() {
        BookingDocument paidOld = new BookingDocument();
        paidOld.setId("01JB-PAID-OLD");
        paidOld.setCode("BK-20261120-0001");
        paidOld.setFacilityId("FAC01");
        paidOld.setCourtId("FAC01-FB-01");
        paidOld.setUserId("01JU0001");
        paidOld.setStartAt(Instant.now().minusSeconds(10_800));
        paidOld.setEndAt(Instant.now().minusSeconds(7_200));
        paidOld.setStatus("CHECKED_IN");
        paidOld.setPricing(new BookingDocument.Pricing(List.of(), 700_000L, 210_000L, 700_000L));
        paidOld.setVersion(2);

        BookingDocument unpaidOverdue = new BookingDocument();
        unpaidOverdue.setId("01JB-UNPAID-OLD");
        unpaidOverdue.setCode("BK-20261120-0002");
        unpaidOverdue.setFacilityId("FAC01");
        unpaidOverdue.setCourtId("FAC01-FB-01");
        unpaidOverdue.setUserId("01JU0002");
        unpaidOverdue.setStartAt(Instant.now().minusSeconds(10_800));
        unpaidOverdue.setEndAt(Instant.now().minusSeconds(7_200));
        unpaidOverdue.setStatus("CHECKED_IN");
        unpaidOverdue.setPricing(new BookingDocument.Pricing(List.of(), 700_000L, 210_000L, 210_000L));
        unpaidOverdue.setVersion(2);

        UserDocument debtor = new UserDocument();
        debtor.setId("01JU0002");

        when(bookingRepo.findByStatusAndEndAtBefore(eq("CHECKED_IN"), any(Instant.class)))
                .thenReturn(List.of(paidOld, unpaidOverdue));
        when(userRepo.findById("01JU0002")).thenReturn(Optional.of(debtor));

        worker.processPostPlaySettlements();

        // 1. Đơn đã thanh toán đủ -> tự động chốt COMPLETED
        assertEquals("COMPLETED", paidOld.getStatus());
        verify(bookingRepo).save(paidOld);
        verify(bookingHistoryDao).updateStatus("01JU0001", paidOld.getStartAt(), "01JB-PAID-OLD", "COMPLETED");

        // 2. Đơn chưa thu đủ quá hạn 1 tiếng -> đánh dấu paymentOverdueAt, bật requirePrepay=100% và gửi thông báo
        assertEquals("CHECKED_IN", unpaidOverdue.getStatus());
        assertNotNull(unpaidOverdue.getPaymentOverdueAt());
        assertNotNull(debtor.getBookingRestriction());
        assertTrue(debtor.getBookingRestriction().isActive());
        assertTrue(debtor.getBookingRestriction().isRequirePrepay());
        verify(userRepo).save(debtor);
        verify(notificationRepo).save(any(NotificationDocument.class));
    }
}
