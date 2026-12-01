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
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.cassandra.BookingEventCassandraDao;
import com.huit.sportsbooking.repository.cassandra.BookingHistoryCassandraDao;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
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
}
