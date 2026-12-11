package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import com.huit.sportsbooking.model.neo4j.PlayerNode;
import com.huit.sportsbooking.repository.neo4j.MatchNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.CourtNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.SportNeo4jRepository;
import com.huit.sportsbooking.model.neo4j.SportNode;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.common.SseHub;
import java.time.Instant;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.data.redis.core.StringRedisTemplate;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@Service
public class CommunityServiceImpl implements CommunityService {
    private static final Logger log=LoggerFactory.getLogger(CommunityServiceImpl.class);
    private final MatchNeo4jRepository matches;
    private final PlayerNeo4jRepository players;
    private final CourtNeo4jRepository courts;
    private final SportNeo4jRepository sports;
    private final StringRedisTemplate redis;
    private final UserMongoRepository userMongo;
    private final NotificationMongoRepository notifications;
    private final SseHub sse;
    private final com.huit.sportsbooking.repository.mongo.BookingMongoRepository bookings;

    public CommunityServiceImpl(MatchNeo4jRepository matches, PlayerNeo4jRepository players, CourtNeo4jRepository courts, SportNeo4jRepository sports, StringRedisTemplate redis, UserMongoRepository userMongo, NotificationMongoRepository notifications, SseHub sse, com.huit.sportsbooking.repository.mongo.BookingMongoRepository bookings) {
        this.bookings = bookings;
        this.matches = matches;
        this.players = players;
        this.courts=courts; this.sports=sports; this.redis=redis; this.userMongo=userMongo; this.notifications=notifications; this.sse=sse;
    }

    @Override public List<MatchNode> listMatches(String sport) {
        List<MatchNode> open=sport==null || sport.isBlank() || "ALL".equals(sport)
                ? matches.findByStatusOrderByStartAtAsc("OPEN")
                : matches.findByStatusAndSportCodeOrderByStartAtAsc("OPEN", sport);
        Instant now=Instant.now();
        return open.stream().filter(match -> match.getStartAt()!=null && match.getStartAt().isAfter(now)).toList();
    }

    @Override public MatchNode createMatch(MatchNode match) {
        String userId = UserContext.getCurrentUserId();
        if (match == null) throw new AppException(ErrorCode.INVALID_REQUEST, "Thiếu thông tin kèo");
        boolean fromBooking = match.getBookingId() != null && !match.getBookingId().isBlank();
        if (fromBooking) {
            var booking = bookings.findById(match.getBookingId()).orElseThrow(() ->
                    new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn đặt sân"));
            if (!userId.equals(booking.getUserId()))
                throw new AppException(ErrorCode.FORBIDDEN, "Chỉ chủ đơn đặt sân mới được tạo kèo từ đơn này");
            if (!"CONFIRMED".equals(booking.getStatus()) || booking.getStartAt() == null || !booking.getStartAt().isAfter(Instant.now()))
                throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ tạo kèo từ đơn đã xác nhận và chưa bắt đầu");
            if (booking.getMatchId() != null && !booking.getMatchId().isBlank())
                throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt sân đã có kèo giao lưu");
            // Không tin sân/môn/giờ gửi từ trình duyệt: lấy bản chốt trên đơn.
            match.setSportCode(booking.getSportCode());
            match.setStartAt(booking.getStartAt());
            match.setCourt(new com.huit.sportsbooking.model.neo4j.CourtNode(booking.getCourtId(), null, booking.getSportCode()));
        }
        if (match.getSportCode() == null || match.getStartAt() == null || match.getNeeded() < 1
                || !match.getStartAt().isAfter(Instant.now()) || match.getTitle() == null || match.getTitle().isBlank())
            throw new AppException(ErrorCode.INVALID_REQUEST, "Thông tin kèo không hợp lệ");
        if (fromBooking && matches.existsById("MATCH-BOOKING-" + match.getBookingId()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt sân đã có kèo giao lưu");
        var court = match.getCourt() != null && match.getCourt().getId() != null
                ? courts.findById(match.getCourt().getId()).orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy sân")) : null;
        PlayerNode host = players.findById(userId).orElseGet(() -> players.save(new PlayerNode(userId, userId, Instant.now())));
        match.setId(fromBooking ? "MATCH-BOOKING-" + match.getBookingId() : IdGenerator.nextId("MATCH"));
        match.setStatus("OPEN");
        match.setHost(host);
        match.setCourt(court);
        match.setSport(sports.findById(match.getSportCode()).orElseGet(() -> sports.save(new SportNode(match.getSportCode(), match.getSportCode()))));
        if (fromBooking) {
            String created = matches.createForBooking(match.getId(), match.getBookingId(), userId, court.getId(),
                    match.getSportCode(), match.getStartAt(), match.getTitle().trim(), match.getNeeded(), match.getNote(), UUID.randomUUID().toString());
            if (created == null) throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt sân đã có kèo giao lưu");
            return match;
        }
        matches.save(match);
        return matches.addParticipant(match.getId(), userId);
    }

    @Override public MatchNode joinMatch(String id) {
        MatchNode match = matches.findById(id).orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        if (!"OPEN".equals(match.getStatus())) throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã đóng hoặc đủ người");
        String userId=UserContext.getCurrentUserId();
        if (match.getHost() != null && userId.equals(match.getHost().getId())) throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã là chủ kèo này");
        if (matches.hasJoined(id,userId)) throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã tham gia kèo này rồi");
        players.findById(userId).orElseGet(() -> players.save(new PlayerNode(userId,userId,Instant.now())));
        MatchNode saved=matches.addParticipantIfSpace(id,userId);
        if(saved==null) throw new AppException(ErrorCode.INVALID_REQUEST,"Kèo vừa đủ người tham gia");
        if (match.getHost() != null && match.getHost().getId() != null) {
            NotificationDocument notification=new NotificationDocument();
            notification.setId(IdGenerator.nextId("NOTIF")); notification.setUserId(match.getHost().getId());
            notification.setType("MATCH_JOINED"); notification.setTitle("Có người tham gia kèo: " + (match.getTitle()==null?"kèo giao lưu":match.getTitle()));
            notification.setRefs(Map.of("matchId",id,"playerId",userId)); notification.setCreatedAt(Instant.now());
            notifications.save(notification); sse.sendToUser(match.getHost().getId(),"match-joined",notification);
        }
        return saved;
    }
    @Override public List<com.huit.sportsbooking.dto.community.PlayerRecommendation> recommendPlayers(String sport) {
        String userId=UserContext.getCurrentUserId();
        String key=RedisKeys.cacheRecommendation(userId,sport);
        try {
            String cached=redis.opsForValue().get(key);
            if(cached!=null && cached.startsWith("v3;")) {
                List<String[]> parts=Arrays.stream(cached.substring(3).split(";"))
                        .filter(s->!s.isBlank()).map(s->s.split(",",-1)).filter(a->a.length==4).toList();
                Map<String,UserDocument> cachedUsers=userMongo.findAllById(parts.stream().map(a->a[0]).toList())
                        .stream().collect(java.util.stream.Collectors.toMap(UserDocument::getId,u->u,(a,b)->a));
                if(!parts.isEmpty()) return parts.stream().map(a -> toRecommendation(a[0],cachedUsers.get(a[0]),
                        Long.parseLong(a[1]),Long.parseLong(a[2]),Integer.parseInt(a[3]))).toList();
            }
            if(cached!=null) redis.delete(key);
        } catch(Exception ignored) {}
        UserDocument user=userMongo.findById(userId).orElse(null);
        String name=user==null || user.getFullName()==null?userId:user.getFullName();
        Map<String,Integer> levels=user!=null && user.getProfile()!=null && user.getProfile().getSkillLevels()!=null
                ? user.getProfile().getSkillLevels() : Map.of();
        int myLevel=levels.getOrDefault(sport,3);
        try {
            players.upsertPlayer(userId,name);
            if(!levels.containsKey(sport)) players.setSportLevel(userId,sport,myLevel);
            if(user!=null && user.getProfile()!=null && user.getProfile().getSkillLevels()!=null)
                user.getProfile().getSkillLevels().forEach((code,level)->{ if(code!=null && level!=null) players.setSportLevel(userId,code,level); });
            List<com.huit.sportsbooking.repository.neo4j.PlayerSuggestionProjection> suggestions=players.friendSuggestions(userId,sport);
            if(suggestions.isEmpty()) suggestions=players.similarPlayers(userId,sport,myLevel);
            List<com.huit.sportsbooking.dto.community.PlayerRecommendation> result=suggestions.stream().map(s ->
                    toRecommendation(s.playerId(),s.playerName(),userMongo.findById(s.playerId()).orElse(null),
                            value(s.commonFriendCount()),value(s.playedTogetherCount()),s.level()==null?myLevel:s.level().intValue())).toList();
            if(!result.isEmpty()) try {
                String encoded="v3;"+suggestions.stream().map(s->s.playerId()+","+value(s.commonFriendCount())+","+
                        value(s.playedTogetherCount())+","+(s.level()==null?myLevel:s.level())).collect(java.util.stream.Collectors.joining(";"));
                redis.opsForValue().set(key,encoded,Duration.ofMinutes(5));
            } catch(Exception ignored) {}
            return result;
        } catch(Exception e) {
            log.warn("Không thể truy vấn gợi ý người chơi từ Neo4j (user={}, sport={}): {}",userId,sport,e.getMessage());
            return List.of();
        }
    }

    private long value(Long number) { return number == null ? 0 : number; }
    private com.huit.sportsbooking.dto.community.PlayerRecommendation toRecommendation(String id,UserDocument user,
                                                                                       long commonFriends,long playedTogether,int level) {
        return toRecommendation(id,id,user,commonFriends,playedTogether,level);
    }
    private com.huit.sportsbooking.dto.community.PlayerRecommendation toRecommendation(String id,String graphName,UserDocument user,
                                                                                        long commonFriends,long playedTogether,int level) {
        String name=user!=null && user.getFullName()!=null && !user.getFullName().isBlank()?user.getFullName():
                (graphName==null || graphName.isBlank()?id:graphName);
        String reason=commonFriends>0 ? commonFriends+" bạn chung · "+level+"/5 trình độ" : "Cùng môn, trình độ "+level+"/5";
        if(playedTogether>0) reason += " · đã chơi cùng "+playedTogether+" lần";
        return new com.huit.sportsbooking.dto.community.PlayerRecommendation(id,name,level,commonFriends,playedTogether,reason);
    }
    @Override public void addFriend(String id) {
        String me=UserContext.getCurrentUserId();
        if (me.equals(id)) throw new AppException(ErrorCode.INVALID_REQUEST,"Không thể kết bạn với chính mình");
        PlayerNode target=players.findById(id).orElseThrow(()->new AppException(ErrorCode.RESOURCE_NOT_FOUND,"Không tìm thấy người chơi"));
        String name=userMongo.findById(me).map(UserDocument::getFullName).orElse(me); players.upsertPlayer(me,name); players.addFriend(me,target.getId());
        try { for (String sport : List.of("FOOTBALL5","BADMINTON","VOLLEYBALL")) redis.delete(RedisKeys.cacheRecommendation(me,sport)); } catch(Exception ignored) {}
    }
    @Override public void follow(String id) { String me=UserContext.getCurrentUserId(); players.findById(id).orElseThrow(()->new AppException(ErrorCode.RESOURCE_NOT_FOUND,"Không tìm thấy người chơi")); players.follow(me,id); }
    @Override public List<com.huit.sportsbooking.model.neo4j.CourtNode> recommendCourts(String sport) {
        String key=RedisKeys.cacheRecommendation(UserContext.getCurrentUserId(),"court-"+sport);
        try {
            String cached=redis.opsForValue().get(key);
            if(cached!=null && !cached.isBlank()) {
                List<com.huit.sportsbooking.model.neo4j.CourtNode> cachedCourts=Arrays.stream(cached.split(",")).map(id->courts.findById(id).orElse(null)).filter(Objects::nonNull).toList();
                if(!cachedCourts.isEmpty()) return cachedCourts;
            }
            if(cached!=null) redis.delete(key);
        } catch(Exception ignored) {}
        try {
            List<com.huit.sportsbooking.model.neo4j.CourtNode> result=courts.recommendBookedByFriends(UserContext.getCurrentUserId(),sport);
            if(result.isEmpty()) result=courts.findCourtsForSport(sport);
            if(!result.isEmpty()) try { redis.opsForValue().set(key,result.stream().map(com.huit.sportsbooking.model.neo4j.CourtNode::getId).collect(java.util.stream.Collectors.joining(",")),Duration.ofMinutes(5)); } catch(Exception ignored) {}
            return result;
        } catch(Exception e) {
            try {
                Set<String> fallback=redis.opsForZSet().reverseRange(RedisKeys.rankCourtAll(java.time.format.DateTimeFormatter.ofPattern("yyyyMM").format(java.time.LocalDate.now())),0,4);
                if(fallback!=null && !fallback.isEmpty()) return fallback.stream().map(id->new com.huit.sportsbooking.model.neo4j.CourtNode(id,id,sport)).toList();
            } catch(Exception ignored) {}
            return List.of();
        }
    }
}
