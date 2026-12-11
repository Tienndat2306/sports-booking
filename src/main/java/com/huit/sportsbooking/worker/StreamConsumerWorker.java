package com.huit.sportsbooking.worker;

import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.cassandra.StatsCassandraDao;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.connection.stream.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Component
public class StreamConsumerWorker {
    private static final Logger log=LoggerFactory.getLogger(StreamConsumerWorker.class);
    private final StringRedisTemplate redis;
    private final RedisStreamPublisher idempotency;
    private final StatsCassandraDao stats;
    private final PlayerNeo4jRepository players;
    private final ObjectMapper json = new ObjectMapper();
    private final String consumer="member-c-stream-worker";
    private volatile boolean groupReady;
    private volatile boolean neoGroupReady;
    public StreamConsumerWorker(StringRedisTemplate redis,RedisStreamPublisher idempotency,StatsCassandraDao stats,PlayerNeo4jRepository players) { this.redis=redis; this.idempotency=idempotency; this.stats=stats; this.players=players; }
    @Scheduled(fixedDelay=1000)
    public void consumeStats() {
        try {
            if(!groupReady) { try { redis.opsForStream().createGroup(RedisKeys.STREAM_EVENTS,ReadOffset.from("0-0"),RedisKeys.GROUP_STATS); } catch(Exception ignored) {} groupReady=true; }
            List<MapRecord<String,Object,Object>> records=readPendingOrNew(RedisKeys.GROUP_STATS,consumer);
            if(records==null) return;
            for(var record:records) {
                Map<String,String> data=new HashMap<>(); record.getValue().forEach((k,v)->data.put(String.valueOf(k),String.valueOf(v)));
                String eventId=data.get("eventId");
                boolean claimed=false;
                try {
                    if(eventId!=null) {
                        claimed=idempotency.tryAcquireIdempotency("evt",eventId,604800);
                        if(claimed) process(data);
                    }
                } catch(Exception e) {
                    if(claimed && eventId!=null) idempotency.releaseIdempotency("evt",eventId);
                    log.warn("Không xử lý được sự kiện thống kê {}; sẽ thử lại message pending: {}",eventId,e.getMessage());
                    continue;
                }
                try { redis.opsForStream().acknowledge(RedisKeys.STREAM_EVENTS,RedisKeys.GROUP_STATS,record.getId()); }
                catch(Exception e) { log.warn("Không ACK được sự kiện thống kê {}; lần đọc tiếp theo sẽ bỏ qua nhờ khóa idempotency",eventId); }
            }
        } catch(Exception e) { log.debug("Stream stats chưa sẵn sàng: {}",e.getMessage()); groupReady=false; }
    }
    @Scheduled(fixedDelay=1000,initialDelay=500)
    public void consumeNeo4j() {
        try {
            if(!neoGroupReady) { try { redis.opsForStream().createGroup(RedisKeys.STREAM_EVENTS,ReadOffset.from("0-0"),RedisKeys.GROUP_NEO4J); } catch(Exception ignored) {} neoGroupReady=true; }
            String neoConsumer=consumer+"-neo";
            List<MapRecord<String,Object,Object>> records=readPendingOrNew(RedisKeys.GROUP_NEO4J,neoConsumer);
            if(records==null) return;
            for(var record:records) {
                Map<String,String> data=new HashMap<>(); record.getValue().forEach((k,v)->data.put(String.valueOf(k),String.valueOf(v)));
                String eventId=String.valueOf(data.get("eventId"));
                boolean claimed=false;
                try {
                    String eventType = data.get("eventType");
                    if("BookingConfirmed".equals(eventType) && data.get("eventId")!=null) {
                        claimed=idempotency.tryAcquireIdempotency("evt-neo4j",data.get("eventId"),604800);
                        if(claimed) {
                            String starts=data.getOrDefault("slotStarts", "");
                            players.recordBooking(data.get("userId"),data.get("courtId"),data.getOrDefault("sportCode","UNKNOWN"),data.get("bookingId"),data.getOrDefault("day", ""),starts);
                            players.recordPlayedWith(data.get("userId"),data.get("bookingId"),data.getOrDefault("day", ""),starts,data.getOrDefault("sportCode","UNKNOWN"));
                        }
                    } else if("UserUpdated".equals(eventType) && data.get("eventId")!=null && data.get("userId")!=null) {
                        claimed=idempotency.tryAcquireIdempotency("evt-neo4j",data.get("eventId"),604800);
                        if(claimed) {
                            syncUserProfileToNeo4j(data);
                        }
                    }
                } catch(Exception e) {
                    if(claimed && !"null".equals(eventId)) idempotency.releaseIdempotency("evt-neo4j",eventId);
                    log.warn("Không đồng bộ được sự kiện Neo4j {}; sẽ thử lại message pending: {}",eventId,e.getMessage());
                    continue;
                }
                try { redis.opsForStream().acknowledge(RedisKeys.STREAM_EVENTS,RedisKeys.GROUP_NEO4J,record.getId()); }
                catch(Exception e) { log.warn("Không ACK được sự kiện Neo4j {}; lần đọc tiếp theo sẽ bỏ qua nhờ khóa idempotency",eventId); }
            }
        } catch(Exception e) { log.debug("Stream Neo4j chưa sẵn sàng: {}",e.getMessage()); neoGroupReady=false; }
    }

    private void syncUserProfileToNeo4j(Map<String, String> data) {
        String userId = data.get("userId");
        String fullName = data.getOrDefault("fullName", userId);
        players.upsertPlayer(userId, fullName);
        String skillJson = data.get("skillLevels");
        if (skillJson != null && !skillJson.isBlank()) {
            try {
                Map<String, Integer> skills = json.readValue(skillJson, new TypeReference<Map<String, Integer>>() {});
                if (skills != null) {
                    skills.forEach((sport, level) -> {
                        if (sport != null && !sport.isBlank() && level != null && level >= 1 && level <= 5) {
                            players.setSportLevel(userId, sport, level);
                        }
                    });
                }
            } catch (Exception ex) {
                log.warn("Không phân tích được skillLevels cho UserUpdated (userId={}): {}", userId, ex.getMessage());
            }
        }
    }

    @SuppressWarnings("unchecked")
    private List<MapRecord<String,Object,Object>> readPendingOrNew(String group,String consumerName) {
        Consumer consumerRef=Consumer.from(group,consumerName);
        List<MapRecord<String,Object,Object>> pending=redis.opsForStream().read(consumerRef,
                StreamReadOptions.empty().count(50),StreamOffset.create(RedisKeys.STREAM_EVENTS,ReadOffset.from("0")));
        if(pending!=null && !pending.isEmpty()) return pending;
        return redis.opsForStream().read(consumerRef,StreamReadOptions.empty().count(50),
                StreamOffset.create(RedisKeys.STREAM_EVENTS,ReadOffset.lastConsumed()));
    }
    private void process(Map<String,String> d) {
        String type=d.getOrDefault("eventType","");
        if(!type.equals("BookingConfirmed") && !type.equals("BookingCanceled") && !type.equals("PaymentRefunded")) return;
        String facility=d.get("facilityId"), court=d.get("courtId"), sport=d.getOrDefault("sportCode","UNKNOWN");
        if(facility==null || court==null || d.get("day")==null) return;
        LocalDate day=LocalDate.parse(d.get("day")); String month=YearMonth.from(day).toString();
        long amount=Long.parseLong(d.getOrDefault("amountVnd",d.getOrDefault("refundVnd",d.getOrDefault("totalVnd",d.getOrDefault("amount","0")))));
        if(type.equals("BookingConfirmed")) {
            List<String> slotStarts=Arrays.stream(d.getOrDefault("slotStarts","05:00").split(",")).map(String::trim).filter(s->!s.isBlank()).toList();
            stats.addBooking(facility,month,day,sport,court,amount,slotStarts);
            String ym=month.replace("-",""); double increment=1d;
            redis.opsForZSet().incrementScore(RedisKeys.rankCourtFacility(facility,ym),court,increment);
            redis.opsForZSet().incrementScore(RedisKeys.rankCourtAll(ym),court,increment);
        } else if(type.equals("BookingCanceled")) {
            List<String> slotStarts=Arrays.stream(d.getOrDefault("slotStarts","").split(",")).map(String::trim).filter(s->!s.isBlank()).toList();
            if(Boolean.parseBoolean(d.getOrDefault("countedBooking","false"))) {
                stats.cancelBooking(facility,month,day,sport,court,slotStarts,amount);
                String ym=month.replace("-","");
                redis.opsForZSet().incrementScore(RedisKeys.rankCourtFacility(facility,ym),court,-1d);
                redis.opsForZSet().incrementScore(RedisKeys.rankCourtAll(ym),court,-1d);
            }
            else if(amount>0) stats.addRefund(facility,month,day,sport,court,amount);
        } else stats.addRefund(facility,month,day,sport,court,amount);
    }
}
