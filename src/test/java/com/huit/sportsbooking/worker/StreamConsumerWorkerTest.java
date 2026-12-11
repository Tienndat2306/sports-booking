package com.huit.sportsbooking.worker;

import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.cassandra.StatsCassandraDao;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.RecordId;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class StreamConsumerWorkerTest {

    private StringRedisTemplate redis;
    private StreamOperations<String, Object, Object> streamOps;
    private ZSetOperations<String, String> zsetOps;
    private RedisStreamPublisher idempotency;
    private StatsCassandraDao stats;
    private PlayerNeo4jRepository players;
    private StreamConsumerWorker worker;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        redis = mock(StringRedisTemplate.class);
        streamOps = mock(StreamOperations.class);
        zsetOps = mock(ZSetOperations.class);
        idempotency = mock(RedisStreamPublisher.class);
        stats = mock(StatsCassandraDao.class);
        players = mock(PlayerNeo4jRepository.class);

        when(redis.opsForStream()).thenReturn(streamOps);
        when(redis.opsForZSet()).thenReturn(zsetOps);
        worker = new StreamConsumerWorker(redis, idempotency, stats, players);
    }

    @Test
    void consumeStatsUpdatesCassandraCountersAndRedisRankingWithIdempotency() {
        MapRecord<String, Object, Object> record = MapRecord.create(
                RedisKeys.STREAM_EVENTS,
                Map.<Object, Object>of(
                        "eventId", "EVT-1",
                        "eventType", "BookingConfirmed",
                        "facilityId", "FAC01",
                        "courtId", "FAC01-FB-01",
                        "sportCode", "FOOTBALL5",
                        "day", "2026-12-15",
                        "amountVnd", "350000",
                        "slotStarts", "18:00,19:00"
                )
        ).withId(RecordId.of("1-0"));

        when(streamOps.read(any(Consumer.class), any(StreamReadOptions.class), any(StreamOffset.class)))
                .thenReturn(List.of(record));
        when(idempotency.tryAcquireIdempotency("evt", "EVT-1", 604800)).thenReturn(true);

        worker.consumeStats();

        verify(stats).addBooking("FAC01", "2026-12", LocalDate.of(2026, 12, 15),
                "FOOTBALL5", "FAC01-FB-01", 350000L, List.of("18:00", "19:00"));
        verify(zsetOps).incrementScore(RedisKeys.rankCourtFacility("FAC01", "202612"), "FAC01-FB-01", 1d);
        verify(zsetOps).incrementScore(RedisKeys.rankCourtAll("202612"), "FAC01-FB-01", 1d);
        verify(streamOps).acknowledge(RedisKeys.STREAM_EVENTS, RedisKeys.GROUP_STATS, RecordId.of("1-0"));
    }

    @Test
    void consumeNeo4jSyncsUserUpdatedProfileAndSkillLevels() {
        MapRecord<String, Object, Object> record = MapRecord.create(
                RedisKeys.STREAM_EVENTS,
                Map.<Object, Object>of(
                        "eventId", "EVT-USER-1",
                        "eventType", "UserUpdated",
                        "userId", "01JU0001",
                        "fullName", "Nguyễn Văn An Mới",
                        "skillLevels", "{\"FOOTBALL5\":4,\"BADMINTON\":3}"
                )
        ).withId(RecordId.of("2-0"));

        when(streamOps.read(any(Consumer.class), any(StreamReadOptions.class), any(StreamOffset.class)))
                .thenReturn(List.of(record));
        when(idempotency.tryAcquireIdempotency("evt-neo4j", "EVT-USER-1", 604800)).thenReturn(true);

        worker.consumeNeo4j();

        verify(players).upsertPlayer("01JU0001", "Nguyễn Văn An Mới");
        verify(players).setSportLevel("01JU0001", "FOOTBALL5", 4);
        verify(players).setSportLevel("01JU0001", "BADMINTON", 3);
        verify(streamOps).acknowledge(RedisKeys.STREAM_EVENTS, RedisKeys.GROUP_NEO4J, RecordId.of("2-0"));
    }

    @Test
    void consumeNeo4jRecordsBookingAndPlayedWith() {
        MapRecord<String, Object, Object> record = MapRecord.create(
                RedisKeys.STREAM_EVENTS,
                Map.<Object, Object>of(
                        "eventId", "EVT-BK-1",
                        "eventType", "BookingConfirmed",
                        "userId", "01JU0001",
                        "courtId", "FAC01-FB-01",
                        "sportCode", "FOOTBALL5",
                        "bookingId", "BK01",
                        "day", "2026-12-15",
                        "slotStarts", "18:00,19:00"
                )
        ).withId(RecordId.of("3-0"));

        when(streamOps.read(any(Consumer.class), any(StreamReadOptions.class), any(StreamOffset.class)))
                .thenReturn(List.of(record));
        when(idempotency.tryAcquireIdempotency("evt-neo4j", "EVT-BK-1", 604800)).thenReturn(true);

        worker.consumeNeo4j();

        verify(players).recordBooking("01JU0001", "FAC01-FB-01", "FOOTBALL5", "BK01", "2026-12-15", "18:00,19:00");
        verify(players).recordPlayedWith("01JU0001", "BK01", "2026-12-15", "18:00,19:00", "FOOTBALL5");
        verify(streamOps).acknowledge(RedisKeys.STREAM_EVENTS, RedisKeys.GROUP_NEO4J, RecordId.of("3-0"));
    }
}
