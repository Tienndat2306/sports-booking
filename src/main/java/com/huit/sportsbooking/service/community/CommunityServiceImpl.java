package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.community.FriendSummary;
import com.huit.sportsbooking.dto.community.MatchView;
import com.huit.sportsbooking.dto.community.PlayerRecommendation;
import com.huit.sportsbooking.dto.community.PlayerSocialItem;
import com.huit.sportsbooking.dto.community.SocialNetworkOverview;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.neo4j.CourtNode;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import com.huit.sportsbooking.model.neo4j.PlayerNode;
import com.huit.sportsbooking.model.neo4j.SportNode;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.neo4j.CourtNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.MatchJoinRequestProjection;
import com.huit.sportsbooking.repository.neo4j.MatchNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.PlayerSuggestionProjection;
import com.huit.sportsbooking.repository.neo4j.SportNeo4jRepository;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Service
public class CommunityServiceImpl implements CommunityService {
    private static final Logger log = LoggerFactory.getLogger(CommunityServiceImpl.class);
    private static final ObjectMapper JSON = new ObjectMapper();
    private final MatchNeo4jRepository matches;
    private final PlayerNeo4jRepository players;
    private final CourtNeo4jRepository courts;
    private final SportNeo4jRepository sports;
    private final StringRedisTemplate redis;
    private final UserMongoRepository userMongo;
    private final NotificationMongoRepository notifications;
    private final SseHub sse;
    private final BookingMongoRepository bookings;
    private final CourtMongoRepository courtMongo;
    private final FacilityMongoRepository facilityMongo;

    public CommunityServiceImpl(
            MatchNeo4jRepository matches,
            PlayerNeo4jRepository players,
            CourtNeo4jRepository courts,
            SportNeo4jRepository sports,
            StringRedisTemplate redis,
            UserMongoRepository userMongo,
            NotificationMongoRepository notifications,
            SseHub sse,
            BookingMongoRepository bookings,
            CourtMongoRepository courtMongo,
            FacilityMongoRepository facilityMongo) {
        this.bookings = bookings;
        this.matches = matches;
        this.players = players;
        this.courts = courts;
        this.sports = sports;
        this.redis = redis;
        this.userMongo = userMongo;
        this.notifications = notifications;
        this.sse = sse;
        this.courtMongo = courtMongo;
        this.facilityMongo = facilityMongo;
    }

    @Override
    public List<MatchView> listMatches(String sport) {
        return listMatches(sport, false);
    }

    @Override
    public List<MatchView> listMatches(String sport, boolean followingOnly) {
        List<MatchNode> open = sport == null || sport.isBlank() || "ALL".equals(sport)
                ? matches.findByStatusOrderByStartAtAsc("OPEN")
                : matches.findByStatusAndSportCodeOrderByStartAtAsc("OPEN", sport);
        Instant now = Instant.now();
        String viewerId = UserContext.getCurrentUserIdOrNull();
        Set<String> socialHostIds = null;
        if (followingOnly) {
            if (viewerId == null) return List.of();
            socialHostIds = new HashSet<>();
            try {
                List<String> friends = players.findFriendIds(viewerId);
                if (friends != null) socialHostIds.addAll(friends);
                List<String> following = players.findFollowingIds(viewerId);
                if (following != null) socialHostIds.addAll(following);
            } catch (Exception e) {
                log.warn("Không thể tải danh sách bạn bè/theo dõi khi lọc kèo (user={}): {}", viewerId, e.getMessage());
            }
            if (socialHostIds.isEmpty()) return List.of();
        }
        final Set<String> allowedHosts = socialHostIds;
        return open.stream()
                .filter(match -> match.getStartAt() != null && match.getStartAt().isAfter(now))
                .filter(match -> allowedHosts == null
                        || (match.getHost() != null && allowedHosts.contains(match.getHost().getId())))
                .map(match -> toMatchView(match, viewerId))
                .toList();
    }

    @Override
    public List<MatchView> listMyMatches() {
        String userId = UserContext.getCurrentUserId();
        List<String> ids = matches.findMyMatchIds(userId);
        if (ids == null || ids.isEmpty()) return List.of();
        Map<String, MatchNode> byId = new LinkedHashMap<>();
        matches.findAllById(ids).forEach(m -> byId.put(m.getId(), m));
        List<MatchView> result = new ArrayList<>();
        for (String id : ids) {
            MatchNode m = byId.get(id);
            if (m != null) result.add(toMatchView(m, userId));
        }
        return result;
    }

    @Override
    public MatchView getMatchDetail(String id) {
        MatchNode match = matches.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo giao lưu"));
        return toMatchView(match, UserContext.getCurrentUserIdOrNull());
    }

    @Override
    public MatchView createMatch(MatchNode match) {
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
            if (booking.getEndAt() != null && booking.getEndAt().isAfter(booking.getStartAt())) {
                match.setEndAt(booking.getEndAt());
                match.setDurationMinutes((int) Duration.between(booking.getStartAt(), booking.getEndAt()).toMinutes());
            } else {
                match.setDurationMinutes(60);
                match.setEndAt(booking.getStartAt().plus(Duration.ofMinutes(60)));
            }
            match.setCourt(new CourtNode(booking.getCourtId(), null, booking.getSportCode()));
        }
        if (match.getSportCode() == null || match.getStartAt() == null || match.getNeeded() < 1
                || !match.getStartAt().isAfter(Instant.now()) || match.getTitle() == null || match.getTitle().isBlank())
            throw new AppException(ErrorCode.INVALID_REQUEST, "Thông tin kèo không hợp lệ");
        if (!fromBooking) {
            normalizeAndValidateDuration(match);
        }
        if (fromBooking && matches.existsById("MATCH-BOOKING-" + match.getBookingId()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt sân đã có kèo giao lưu");
        var court = match.getCourt() != null && match.getCourt().getId() != null
                ? courts.findById(match.getCourt().getId()).orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy sân"))
                : null;
        CourtDocument courtDoc = court != null ? courtMongo.findById(court.getId()).orElse(null) : null;
        int maxPlayers = resolveMaxPlayers(courtDoc, match.getSportCode());
        int existingPlayers = match.getExistingPlayers() == null ? 1 : match.getExistingPlayers();
        if (existingPlayers < 1) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Số người nhóm bạn đã có sẵn phải từ 1 trở lên (tính cả bạn)");
        }
        if (existingPlayers >= maxPlayers) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Số người đã có sẵn đã đạt sức chứa tối đa của sân (" + maxPlayers + " người)");
        }
        if (existingPlayers + match.getNeeded() > maxPlayers) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Tổng số người (" + existingPlayers + " đã có + " + match.getNeeded()
                            + " tuyển thêm) vượt quá sức chứa tối đa của sân (" + maxPlayers + " người)");
        }
        match.setExistingPlayers(existingPlayers);
        List<MatchNode.ExistingMember> validatedMembers = validateAndNormalizeExistingMembers(existingPlayers, match.getExistingMembers(), userId);
        String membersJson = serializeExistingMembers(validatedMembers);
        match.setExistingMembers(validatedMembers);
        match.setExistingMembersJson(membersJson);

        PlayerNode host = ensurePlayerNode(userId);
        match.setId(fromBooking ? "MATCH-BOOKING-" + match.getBookingId() : IdGenerator.nextId("MATCH"));
        match.setTitle(match.getTitle().trim());
        match.setNote(match.getNote() == null ? "" : match.getNote().trim());
        String contactInfo = match.getContactInfo() == null ? "" : match.getContactInfo().trim();
        match.setContactInfo(contactInfo);
        match.setStatus("OPEN");
        match.setHost(host);
        match.setCourt(court);
        match.setSport(sports.findById(match.getSportCode()).orElseGet(() -> sports.save(new SportNode(match.getSportCode(), match.getSportCode()))));
        if (fromBooking) {
            if (court == null) throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy sân");
            String created = matches.createForBooking(match.getId(), match.getBookingId(), userId, court.getId(),
                    match.getSportCode(), match.getStartAt(), match.getEndAt(), match.getDurationMinutes(),
                    match.getExistingPlayers(), membersJson, match.getTitle(), match.getNeeded(),
                    match.getNote(), contactInfo, UUID.randomUUID().toString());
            if (created == null) throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt sân đã có kèo giao lưu");
            MatchNode saved = matches.findById(match.getId()).orElse(match);
            notifyFollowersOfNewMatch(userId, saved);
            return toMatchView(saved, userId);
        }
        matches.save(match);
        matches.addParticipant(match.getId(), userId);
        MatchNode saved = matches.findById(match.getId()).orElse(match);
        notifyFollowersOfNewMatch(userId, saved);
        return toMatchView(saved, userId);
    }

    @Override
    public MatchView joinMatch(String id, String note) {
        MatchNode match = matches.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        if (!"OPEN".equals(match.getStatus()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã đóng hoặc đủ người");
        if (match.getStartAt() != null && !match.getStartAt().isAfter(Instant.now()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã quá giờ bắt đầu");
        String userId = UserContext.getCurrentUserId();
        if (match.getHost() != null && userId.equals(match.getHost().getId()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã là chủ kèo này");
        if (matches.hasJoined(id, userId))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã được duyệt tham gia kèo này rồi");
        String existingReqStatus = matches.findRequestStatus(id, userId);
        if ("PENDING".equals(existingReqStatus))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã gửi yêu cầu tham gia, vui lòng chờ chủ kèo duyệt");

        PlayerNode requester = ensurePlayerNode(userId);
        String cleanNote = note == null ? "" : note.trim();
        if (cleanNote.length() > 200) cleanNote = cleanNote.substring(0, 200);
        String requested = matches.requestToJoin(id, userId, cleanNote);
        if (requested == null)
            throw new AppException(ErrorCode.INVALID_REQUEST, "Không thể gửi yêu cầu tham gia kèo lúc này");

        if (match.getHost() != null && match.getHost().getId() != null) {
            String requesterName = resolveDisplayName(userId, requester.getName());
            String title = requesterName + " xin tham gia kèo: " + matchTitle(match);
            notifyUser(match.getHost().getId(), "MATCH_JOIN_REQUESTED", "match-join-request", title,
                    Map.of("matchId", id, "playerId", userId, "playerName", requesterName, "note", cleanNote));
        }
        return toMatchView(matches.findById(id).orElse(match), userId);
    }

    @Override
    public MatchView approveJoinRequest(String matchId, String playerId) {
        String hostId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        requireHost(match, hostId);
        if (!"OPEN".equals(match.getStatus()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã đóng hoặc đã đủ người");
        if (match.getStartAt() != null && !match.getStartAt().isAfter(Instant.now()))
            throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã quá giờ bắt đầu");

        String approved = matches.approveRequest(matchId, playerId);
        if (approved == null) {
            String reqStatus = matches.findRequestStatus(matchId, playerId);
            if (!"PENDING".equals(reqStatus)) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Yêu cầu tham gia không còn ở trạng thái chờ duyệt");
            }
            throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã đủ số người cần tuyển");
        }

        MatchNode updated = matches.findById(matchId).orElse(match);
        String title = "Chủ kèo đã duyệt yêu cầu tham gia: " + matchTitle(updated);
        notifyUser(playerId, "MATCH_APPROVED", "match-approved", title,
                Map.of("matchId", matchId, "hostId", hostId));
        return toMatchView(updated, hostId);
    }

    @Override
    public MatchView rejectJoinRequest(String matchId, String playerId) {
        String hostId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        requireHost(match, hostId);

        String rejected = matches.rejectRequest(matchId, playerId);
        if (rejected == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Không tìm thấy yêu cầu đang chờ duyệt của người chơi này");
        }

        String title = "Chủ kèo đã từ chối yêu cầu tham gia: " + matchTitle(match);
        notifyUser(playerId, "MATCH_REJECTED", "match-rejected", title,
                Map.of("matchId", matchId, "hostId", hostId));
        return toMatchView(matches.findById(matchId).orElse(match), hostId);
    }

    @Override
    public MatchView leaveMatch(String matchId) {
        return leaveMatch(matchId, null);
    }

    @Override
    public MatchView leaveMatch(String matchId, String note) {
        String userId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        if (match.getHost() != null && userId.equals(match.getHost().getId())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chủ kèo không thể rời kèo, hãy dùng chức năng Đóng kèo");
        }
        String cancelled = matches.cancelPendingRequest(matchId, userId);
        if (cancelled != null) {
            return toMatchView(matches.findById(matchId).orElse(match), userId);
        }
        if (!matches.hasJoined(matchId, userId)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn chưa tham gia hoặc gửi yêu cầu cho kèo này");
        }
        if ("CLOSED".equals(match.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Kèo đã đóng, không thể gửi yêu cầu rời kèo");
        }
        String existingLeaveStatus = matches.findLeaveRequestStatus(matchId, userId);
        if ("PENDING".equals(existingLeaveStatus)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã gửi yêu cầu xin rời kèo, vui lòng chờ chủ kèo xác nhận");
        }
        String cleanNote = note == null ? "" : note.trim();
        if (cleanNote.length() > 200) cleanNote = cleanNote.substring(0, 200);
        String requested = matches.requestToLeave(matchId, userId, cleanNote);
        if (requested == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Không thể gửi yêu cầu xin rời kèo lúc này");
        }
        if (match.getHost() != null && match.getHost().getId() != null) {
            String playerName = resolveDisplayName(userId, userId);
            String title = playerName + " xin rời kèo: " + matchTitle(match);
            notifyUser(match.getHost().getId(), "MATCH_LEAVE_REQUESTED", "match-leave-request", title,
                    Map.of("matchId", matchId, "playerId", userId, "playerName", playerName, "note", cleanNote));
        }
        return toMatchView(matches.findById(matchId).orElse(match), userId);
    }

    @Override
    public MatchView cancelLeaveRequest(String matchId) {
        String userId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        String cancelled = matches.cancelPendingLeaveRequest(matchId, userId);
        if (cancelled == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn không có yêu cầu xin rời kèo nào đang chờ duyệt");
        }
        return toMatchView(matches.findById(matchId).orElse(match), userId);
    }

    @Override
    public MatchView approveLeaveRequest(String matchId, String playerId) {
        String hostId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        requireHost(match, hostId);

        String approved = matches.approveLeaveRequest(matchId, playerId);
        if (approved == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Không tìm thấy yêu cầu xin rời kèo đang chờ duyệt của thành viên này");
        }
        MatchNode updated = matches.findById(matchId).orElse(match);
        String title = "Chủ kèo đã đồng ý cho bạn rời kèo: " + matchTitle(updated);
        notifyUser(playerId, "MATCH_LEAVE_APPROVED", "match-leave-approved", title,
                Map.of("matchId", matchId, "hostId", hostId));
        return toMatchView(updated, hostId);
    }

    @Override
    public MatchView rejectLeaveRequest(String matchId, String playerId) {
        String hostId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        requireHost(match, hostId);

        String rejected = matches.rejectLeaveRequest(matchId, playerId);
        if (rejected == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Không tìm thấy yêu cầu xin rời kèo đang chờ duyệt của thành viên này");
        }
        String title = "Chủ kèo chưa đồng ý cho bạn rời kèo: " + matchTitle(match);
        notifyUser(playerId, "MATCH_LEAVE_REJECTED", "match-leave-rejected", title,
                Map.of("matchId", matchId, "hostId", hostId));
        return toMatchView(matches.findById(matchId).orElse(match), hostId);
    }

    @Override
    public MatchView closeMatch(String matchId) {
        String hostId = UserContext.getCurrentUserId();
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo"));
        requireHost(match, hostId);
        matches.closeMatch(matchId);
        return toMatchView(matches.findById(matchId).orElse(match), hostId);
    }

    private void requireHost(MatchNode match, String userId) {
        if (match.getHost() == null || !userId.equals(match.getHost().getId())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ chủ kèo mới được thực hiện thao tác này");
        }
    }

    private String matchTitle(MatchNode match) {
        return match.getTitle() == null || match.getTitle().isBlank() ? "kèo giao lưu" : match.getTitle();
    }

    private PlayerNode ensurePlayerNode(String userId) {
        String fullName = resolveDisplayName(userId, userId);
        return players.findById(userId).map(existing -> {
            if (existing.getName() == null || existing.getName().isBlank() || existing.getName().equals(userId)) {
                existing.setName(fullName);
                return players.save(existing);
            }
            return existing;
        }).orElseGet(() -> players.save(new PlayerNode(userId, fullName, Instant.now())));
    }

    private String resolveDisplayName(String userId, String fallback) {
        UserDocument user = userMongo.findById(userId).orElse(null);
        if (user != null && user.getFullName() != null && !user.getFullName().isBlank()) {
            return user.getFullName();
        }
        return fallback == null || fallback.isBlank() ? userId : fallback;
    }

    private void notifyUser(String recipientId, String type, String sseEvent, String title, Map<String, Object> refs) {
        NotificationDocument notification = new NotificationDocument();
        notification.setId(IdGenerator.nextId("NOTIF"));
        notification.setUserId(recipientId);
        notification.setType(type);
        notification.setTitle(title);
        notification.setRefs(refs);
        notification.setCreatedAt(Instant.now());
        notifications.save(notification);
        sse.sendToUser(recipientId, sseEvent, notification);
    }

    private MatchView toMatchView(MatchNode match, String viewerId) {
        String hostId = match.getHost() != null ? match.getHost().getId() : null;
        List<String> rawJoinedIds = matches.findJoinedPlayerIds(match.getId());
        Set<String> joinedIdSet = new LinkedHashSet<>();
        if (hostId != null) joinedIdSet.add(hostId);
        if (rawJoinedIds != null) joinedIdSet.addAll(rawJoinedIds);

        List<String> approvedGuestIds = joinedIdSet.stream()
                .filter(id -> hostId == null || !hostId.equals(id))
                .toList();
        int approvedCount = approvedGuestIds.size();
        int remainingSlots = Math.max(0, match.getNeeded() - approvedCount);

        List<MatchJoinRequestProjection> pendingList = matches.findPendingRequests(match.getId());
        if (pendingList == null) pendingList = List.of();
        int pendingCount = pendingList.size();

        List<MatchJoinRequestProjection> pendingLeaveList = matches.findPendingLeaveRequests(match.getId());
        if (pendingLeaveList == null) pendingLeaveList = List.of();
        int pendingLeaveCount = pendingLeaveList.size();

        String myStatus = "NONE";
        if (viewerId != null) {
            if (viewerId.equals(hostId)) {
                myStatus = "HOST";
            } else if (joinedIdSet.contains(viewerId)) {
                boolean hasPendingLeave = pendingLeaveList.stream()
                        .anyMatch(r -> viewerId.equals(r.playerId()));
                myStatus = hasPendingLeave ? "LEAVE_PENDING" : "JOINED";
            } else {
                String reqStatus = matches.findRequestStatus(match.getId(), viewerId);
                if ("PENDING".equals(reqStatus)) myStatus = "PENDING";
                else if ("REJECTED".equals(reqStatus)) myStatus = "REJECTED";
            }
        }

        boolean isHost = "HOST".equals(myStatus);
        boolean contactUnlocked = isHost || "JOINED".equals(myStatus) || "LEAVE_PENDING".equals(myStatus);

        Set<String> allUserIds = new LinkedHashSet<>(joinedIdSet);
        pendingList.forEach(r -> allUserIds.add(r.playerId()));
        pendingLeaveList.forEach(r -> allUserIds.add(r.playerId()));
        Map<String, UserDocument> userMap = allUserIds.isEmpty() ? Map.of() :
                userMongo.findAllById(allUserIds).stream()
                        .collect(Collectors.toMap(UserDocument::getId, u -> u, (a, b) -> a));

        UserDocument hostDoc = hostId == null ? null : userMap.get(hostId);
        String hostName = hostDoc != null && hostDoc.getFullName() != null && !hostDoc.getFullName().isBlank()
                ? hostDoc.getFullName()
                : (match.getHost() != null && match.getHost().getName() != null ? match.getHost().getName() : hostId);
        String rawHostPhone = hostDoc != null ? hostDoc.getPhone() : null;
        String rawHostEmail = hostDoc != null ? hostDoc.getEmail() : null;
        String rawContactNote = match.getContactInfo();
        MatchView.HostContact hostContact = new MatchView.HostContact(
                hostId,
                hostName,
                contactUnlocked ? rawHostPhone : maskPhone(rawHostPhone),
                contactUnlocked ? rawHostEmail : null,
                contactUnlocked ? rawContactNote : null,
                contactUnlocked
        );

        String sportCode = match.getSportCode();
        List<MatchView.ParticipantView> participants = joinedIdSet.stream().map(pid -> {
            UserDocument doc = userMap.get(pid);
            boolean pIsHost = pid.equals(hostId);
            String pName = doc != null && doc.getFullName() != null && !doc.getFullName().isBlank()
                    ? doc.getFullName()
                    : (pIsHost && hostName != null ? hostName : pid);
            Integer level = extractSkillLevel(doc, sportCode);
            return new MatchView.ParticipantView(
                    pid,
                    pName,
                    level,
                    pIsHost,
                    contactUnlocked && doc != null ? doc.getPhone() : null,
                    contactUnlocked && doc != null ? doc.getEmail() : null
            );
        }).toList();

        List<MatchView.JoinRequestView> pendingViews = isHost
                ? pendingList.stream().map(req -> {
                    UserDocument doc = userMap.get(req.playerId());
                    String rName = doc != null && doc.getFullName() != null && !doc.getFullName().isBlank()
                            ? doc.getFullName()
                            : (req.playerName() == null || req.playerName().isBlank() ? req.playerId() : req.playerName());
                    return new MatchView.JoinRequestView(
                            req.playerId(),
                            rName,
                            extractSkillLevel(doc, sportCode),
                            req.note(),
                            req.requestedAt(),
                            doc != null ? doc.getPhone() : null
                    );
                }).toList()
                : List.of();

        List<MatchView.LeaveRequestView> pendingLeaveViews = isHost
                ? pendingLeaveList.stream().map(req -> {
                    UserDocument doc = userMap.get(req.playerId());
                    String rName = doc != null && doc.getFullName() != null && !doc.getFullName().isBlank()
                            ? doc.getFullName()
                            : (req.playerName() == null || req.playerName().isBlank() ? req.playerId() : req.playerName());
                    return new MatchView.LeaveRequestView(
                            req.playerId(),
                            rName,
                            extractSkillLevel(doc, sportCode),
                            req.note(),
                            req.requestedAt(),
                            doc != null ? doc.getPhone() : null
                    );
                }).toList()
                : List.of();

        String facilityId = null;
        String facilityName = null;
        String facilityAddress = null;
        CourtDocument courtDoc = null;
        if (match.getCourt() != null && match.getCourt().getId() != null) {
            courtDoc = courtMongo.findById(match.getCourt().getId()).orElse(null);
            if (courtDoc != null && courtDoc.getFacilityId() != null) {
                facilityId = courtDoc.getFacilityId();
                FacilityDocument fac = facilityMongo.findById(facilityId).orElse(null);
                if (fac != null) {
                    facilityName = fac.getName();
                    facilityAddress = formatAddress(fac.getAddress());
                }
            }
        }

        int maxPlayers = resolveMaxPlayers(courtDoc, sportCode);
        int existingPlayers = (match.getExistingPlayers() != null && match.getExistingPlayers() >= 1)
                ? match.getExistingPlayers() : 1;
        int targetTotalPlayers = existingPlayers + match.getNeeded();
        int currentTotalPlayers = existingPlayers + approvedCount;

        Instant endAt = match.getEndAt();
        Integer durationMinutes = match.getDurationMinutes();
        if (endAt != null && match.getStartAt() != null && durationMinutes == null) {
            durationMinutes = (int) Duration.between(match.getStartAt(), endAt).toMinutes();
        } else if (endAt == null && durationMinutes != null && match.getStartAt() != null) {
            endAt = match.getStartAt().plus(Duration.ofMinutes(durationMinutes));
        }

        List<MatchView.ExistingMemberView> existingMemberViews = parseExistingMembers(match.getExistingMembersJson()).stream()
                .map(em -> new MatchView.ExistingMemberView(
                        em.getUserId(),
                        em.getFullName(),
                        contactUnlocked ? em.getPhone() : maskPhone(em.getPhone()),
                        em.getUserId() != null && !em.getUserId().isBlank()
                ))
                .toList();

        PlayerNode hostSummary = match.getHost() != null
                ? new PlayerNode(match.getHost().getId(), hostName, match.getHost().getCreatedAt())
                : (hostId != null ? new PlayerNode(hostId, hostName, null) : null);

        return new MatchView(
                match.getId(),
                match.getTitle(),
                match.getBookingId(),
                sportCode,
                match.getStartAt(),
                endAt,
                durationMinutes,
                existingPlayers,
                maxPlayers,
                currentTotalPlayers,
                targetTotalPlayers,
                match.getNeeded(),
                approvedCount,
                remainingSlots,
                pendingCount,
                match.getStatus(),
                match.getNote(),
                contactUnlocked ? rawContactNote : null,
                myStatus,
                facilityId,
                facilityName,
                facilityAddress,
                match.getCourt(),
                hostSummary,
                hostContact,
                existingMemberViews,
                participants,
                pendingViews,
                pendingLeaveCount,
                pendingLeaveViews
        );
    }

    private List<MatchNode.ExistingMember> validateAndNormalizeExistingMembers(
            int existingPlayers, List<MatchNode.ExistingMember> rawMembers, String hostId) {
        int requiredCompanions = Math.max(0, existingPlayers - 1);
        if (requiredCompanions == 0) {
            return List.of();
        }
        List<MatchNode.ExistingMember> cleaned = new ArrayList<>();
        if (rawMembers != null) {
            for (MatchNode.ExistingMember m : rawMembers) {
                if (m == null) continue;
                String uid = (m.getUserId() != null && !m.getUserId().isBlank() && !m.getUserId().trim().equals(hostId))
                        ? m.getUserId().trim() : null;
                String name = m.getFullName() == null ? "" : m.getFullName().trim();
                String phone = m.getPhone() == null ? "" : m.getPhone().trim();
                if (uid != null && (name.isBlank() || phone.isBlank())) {
                    UserDocument u = userMongo.findById(uid).orElse(null);
                    if (u != null) {
                        if (name.isBlank() && u.getFullName() != null) name = u.getFullName().trim();
                        if (phone.isBlank() && u.getPhone() != null) phone = u.getPhone().trim();
                    }
                }
                if (!name.isBlank()) {
                    cleaned.add(new MatchNode.ExistingMember(uid, name, phone));
                }
            }
        }
        if (cleaned.size() < requiredCompanions) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Nhóm của bạn có " + existingPlayers + " người (gồm bạn và " + requiredCompanions
                            + " thành viên đi cùng). Vui lòng nhập đủ danh sách " + requiredCompanions
                            + " thành viên đi cùng (viết tay hoặc chọn từ danh sách bạn bè)");
        }
        if (cleaned.size() > requiredCompanions) {
            return cleaned.subList(0, requiredCompanions);
        }
        return cleaned;
    }

    private String serializeExistingMembers(List<MatchNode.ExistingMember> list) {
        if (list == null || list.isEmpty()) return "[]";
        try {
            return JSON.writeValueAsString(list);
        } catch (Exception e) {
            return "[]";
        }
    }

    private List<MatchNode.ExistingMember> parseExistingMembers(String json) {
        if (json == null || json.isBlank() || "[]".equals(json.trim())) return List.of();
        try {
            List<MatchNode.ExistingMember> parsed = JSON.readValue(json, new TypeReference<List<MatchNode.ExistingMember>>() {});
            return parsed != null ? parsed : List.of();
        } catch (Exception e) {
            return List.of();
        }
    }

    private void normalizeAndValidateDuration(MatchNode match) {
        Instant startAt = match.getStartAt();
        if (match.getEndAt() != null) {
            if (!match.getEndAt().isAfter(startAt)) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Giờ kết thúc phải sau giờ bắt đầu");
            }
            long mins = Duration.between(startAt, match.getEndAt()).toMinutes();
            if (mins < 30 || mins > 360) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Thời lượng thi đấu phải từ 30 phút đến 6 giờ");
            }
            match.setDurationMinutes((int) mins);
        } else if (match.getDurationMinutes() != null) {
            int mins = match.getDurationMinutes();
            if (mins < 30 || mins > 360) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Thời lượng thi đấu phải từ 30 phút đến 6 giờ");
            }
            match.setEndAt(startAt.plus(Duration.ofMinutes(mins)));
        } else {
            match.setDurationMinutes(60);
            match.setEndAt(startAt.plus(Duration.ofMinutes(60)));
        }
    }

    private int resolveMaxPlayers(CourtDocument courtDoc, String sportCode) {
        if (courtDoc != null && courtDoc.getMaxPlayers() > 0) {
            return courtDoc.getMaxPlayers();
        }
        if ("FOOTBALL7".equals(sportCode)) return 14;
        if ("BADMINTON".equals(sportCode)) return 4;
        if ("VOLLEYBALL".equals(sportCode)) return 12;
        return 10;
    }

    private Integer extractSkillLevel(UserDocument doc, String sportCode) {
        if (doc == null || doc.getProfile() == null || doc.getProfile().getSkillLevels() == null || sportCode == null) {
            return null;
        }
        return doc.getProfile().getSkillLevels().get(sportCode);
    }

    private String maskPhone(String phone) {
        if (phone == null || phone.isBlank()) return null;
        String trimmed = phone.trim();
        if (trimmed.length() < 7) return "***";
        return trimmed.substring(0, 4) + " *** " + trimmed.substring(trimmed.length() - 3);
    }

    private String formatAddress(FacilityDocument.Address addr) {
        if (addr == null) return null;
        List<String> parts = new ArrayList<>();
        if (addr.getStreet() != null && !addr.getStreet().isBlank()) parts.add(addr.getStreet().trim());
        if (addr.getDistrict() != null && !addr.getDistrict().isBlank()) parts.add(addr.getDistrict().trim());
        if (addr.getCity() != null && !addr.getCity().isBlank()) parts.add(addr.getCity().trim());
        return parts.isEmpty() ? null : String.join(", ", parts);
    }

    @Override
    public List<PlayerRecommendation> recommendPlayers(String sport) {
        String userId = UserContext.getCurrentUserId();
        String key = RedisKeys.cacheRecommendation(userId, sport);
        try {
            String cached = redis.opsForValue().get(key);
            if (cached != null && cached.startsWith("v3;")) {
                List<String[]> parts = Arrays.stream(cached.substring(3).split(";"))
                        .filter(s -> !s.isBlank()).map(s -> s.split(",", -1)).filter(a -> a.length == 4).toList();
                Map<String, UserDocument> cachedUsers = userMongo.findAllById(parts.stream().map(a -> a[0]).toList())
                        .stream().collect(Collectors.toMap(UserDocument::getId, u -> u, (a, b) -> a));
                if (!parts.isEmpty()) return parts.stream().map(a -> toRecommendation(a[0], cachedUsers.get(a[0]),
                        Long.parseLong(a[1]), Long.parseLong(a[2]), Integer.parseInt(a[3]))).toList();
            }
            if (cached != null) redis.delete(key);
        } catch (Exception ignored) {}
        UserDocument user = userMongo.findById(userId).orElse(null);
        String name = user == null || user.getFullName() == null ? userId : user.getFullName();
        Map<String, Integer> levels = user != null && user.getProfile() != null && user.getProfile().getSkillLevels() != null
                ? user.getProfile().getSkillLevels() : Map.of();
        int myLevel = levels.getOrDefault(sport, 3);
        try {
            players.upsertPlayer(userId, name);
            if (!levels.containsKey(sport)) players.setSportLevel(userId, sport, myLevel);
            if (user != null && user.getProfile() != null && user.getProfile().getSkillLevels() != null)
                user.getProfile().getSkillLevels().forEach((code, level) -> { if (code != null && level != null) players.setSportLevel(userId, code, level); });
            List<PlayerSuggestionProjection> suggestions = players.friendSuggestions(userId, sport);
            if (suggestions.isEmpty()) suggestions = players.similarPlayers(userId, sport, myLevel);
            List<PlayerRecommendation> result = suggestions.stream().map(s ->
                    toRecommendation(s.playerId(), s.playerName(), userMongo.findById(s.playerId()).orElse(null),
                            value(s.commonFriendCount()), value(s.playedTogetherCount()), s.level() == null ? myLevel : s.level().intValue())).toList();
            if (!result.isEmpty()) try {
                String encoded = "v3;" + suggestions.stream().map(s -> s.playerId() + "," + value(s.commonFriendCount()) + "," +
                        value(s.playedTogetherCount()) + "," + (s.level() == null ? myLevel : s.level())).collect(Collectors.joining(";"));
                redis.opsForValue().set(key, encoded, Duration.ofMinutes(5));
            } catch (Exception ignored) {}
            return result;
        } catch (Exception e) {
            log.warn("Không thể truy vấn gợi ý người chơi từ Neo4j (user={}, sport={}): {}", userId, sport, e.getMessage());
            return List.of();
        }
    }

    private long value(Long number) { return number == null ? 0 : number; }

    private PlayerRecommendation toRecommendation(String id, UserDocument user,
                                                  long commonFriends, long playedTogether, int level) {
        return toRecommendation(id, id, user, commonFriends, playedTogether, level);
    }

    private PlayerRecommendation toRecommendation(String id, String graphName, UserDocument user,
                                                  long commonFriends, long playedTogether, int level) {
        String name = user != null && user.getFullName() != null && !user.getFullName().isBlank() ? user.getFullName() :
                (graphName == null || graphName.isBlank() ? id : graphName);
        String reason = commonFriends > 0 ? commonFriends + " bạn chung · " + level + "/5 trình độ" : "Cùng môn, trình độ " + level + "/5";
        if (playedTogether > 0) reason += " · đã chơi cùng " + playedTogether + " lần";
        return new PlayerRecommendation(id, name, level, commonFriends, playedTogether, reason);
    }

    @Override
    public List<FriendSummary> listFriends() {
        String me = UserContext.getCurrentUserId();
        try {
            List<String> friendIds = players.findFriendIds(me);
            if (friendIds == null || friendIds.isEmpty()) return List.of();
            Map<String, UserDocument> userMap = userMongo.findAllById(friendIds).stream()
                    .collect(Collectors.toMap(UserDocument::getId, u -> u, (a, b) -> a));
            List<FriendSummary> result = new ArrayList<>();
            for (String fid : friendIds) {
                UserDocument u = userMap.get(fid);
                String name = u != null && u.getFullName() != null && !u.getFullName().isBlank() ? u.getFullName() : fid;
                String phone = u != null && u.getPhone() != null ? u.getPhone() : "";
                Map<String, Integer> skills = u != null && u.getProfile() != null && u.getProfile().getSkillLevels() != null
                        ? u.getProfile().getSkillLevels() : Map.of();
                result.add(new FriendSummary(fid, name, phone, skills));
            }
            result.sort(Comparator.comparing(FriendSummary::fullName, String.CASE_INSENSITIVE_ORDER));
            return result;
        } catch (Exception e) {
            log.warn("Không thể tải danh sách bạn bè từ Neo4j (user={}): {}", me, e.getMessage());
            return List.of();
        }
    }

    @Override
    public SocialNetworkOverview getSocialNetwork() {
        String me = UserContext.getCurrentUserId();
        try {
            Set<String> friendSet = new LinkedHashSet<>(safeIdList(players.findFriendIds(me)));
            Set<String> followingSet = new LinkedHashSet<>(safeIdList(players.findFollowingIds(me)));
            Set<String> followerSet = new LinkedHashSet<>(safeIdList(players.findFollowerIds(me)));
            Set<String> incomingSet = new LinkedHashSet<>(safeIdList(players.findIncomingFriendRequestIds(me)));
            Set<String> outgoingSet = new LinkedHashSet<>(safeIdList(players.findOutgoingFriendRequestIds(me)));
            friendSet.remove(me);
            followingSet.remove(me);
            followerSet.remove(me);
            incomingSet.remove(me);
            incomingSet.removeAll(friendSet);
            outgoingSet.remove(me);
            outgoingSet.removeAll(friendSet);

            Set<String> allIds = new LinkedHashSet<>();
            allIds.addAll(friendSet);
            allIds.addAll(followingSet);
            allIds.addAll(followerSet);
            allIds.addAll(incomingSet);
            allIds.addAll(outgoingSet);

            Map<String, UserDocument> userMap = allIds.isEmpty() ? Map.of() :
                    userMongo.findAllById(allIds).stream()
                            .collect(Collectors.toMap(UserDocument::getId, u -> u, (a, b) -> a));

            List<PlayerSocialItem> friends = friendSet.stream()
                    .map(id -> toSocialItem(id, userMap.get(id), true, followingSet.contains(id), followerSet.contains(id), "FRIEND"))
                    .sorted(Comparator.comparing(PlayerSocialItem::fullName, String.CASE_INSENSITIVE_ORDER))
                    .toList();
            List<PlayerSocialItem> following = followingSet.stream()
                    .map(id -> toSocialItem(id, userMap.get(id), friendSet.contains(id), true, followerSet.contains(id),
                            resolveRequestStatus(id, friendSet, incomingSet, outgoingSet)))
                    .sorted(Comparator.comparing(PlayerSocialItem::fullName, String.CASE_INSENSITIVE_ORDER))
                    .toList();
            List<PlayerSocialItem> followers = followerSet.stream()
                    .map(id -> toSocialItem(id, userMap.get(id), friendSet.contains(id), followingSet.contains(id), true,
                            resolveRequestStatus(id, friendSet, incomingSet, outgoingSet)))
                    .sorted(Comparator.comparing(PlayerSocialItem::fullName, String.CASE_INSENSITIVE_ORDER))
                    .toList();
            List<PlayerSocialItem> incoming = incomingSet.stream()
                    .map(id -> toSocialItem(id, userMap.get(id), false, followingSet.contains(id), followerSet.contains(id), "INCOMING"))
                    .sorted(Comparator.comparing(PlayerSocialItem::fullName, String.CASE_INSENSITIVE_ORDER))
                    .toList();
            List<PlayerSocialItem> outgoing = outgoingSet.stream()
                    .map(id -> toSocialItem(id, userMap.get(id), false, followingSet.contains(id), followerSet.contains(id), "OUTGOING"))
                    .sorted(Comparator.comparing(PlayerSocialItem::fullName, String.CASE_INSENSITIVE_ORDER))
                    .toList();

            return new SocialNetworkOverview(friends, following, followers, incoming, outgoing);
        } catch (Exception e) {
            log.warn("Không thể tải mạng lưới xã hội từ Neo4j (user={}): {}", me, e.getMessage());
            return new SocialNetworkOverview(List.of(), List.of(), List.of(), List.of(), List.of());
        }
    }

    @Override
    public List<PlayerSocialItem> searchPlayers(String query, String sport) {
        String me = UserContext.getCurrentUserId();
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        String sportFilter = (sport == null || sport.isBlank() || "ALL".equalsIgnoreCase(sport))
                ? null : sport.trim().toUpperCase(Locale.ROOT);

        Set<String> friendSet = new HashSet<>();
        Set<String> followingSet = new HashSet<>();
        Set<String> followerSet = new HashSet<>();
        Set<String> incomingSet = new HashSet<>();
        Set<String> outgoingSet = new HashSet<>();
        try {
            friendSet.addAll(safeIdList(players.findFriendIds(me)));
            followingSet.addAll(safeIdList(players.findFollowingIds(me)));
            followerSet.addAll(safeIdList(players.findFollowerIds(me)));
            incomingSet.addAll(safeIdList(players.findIncomingFriendRequestIds(me)));
            outgoingSet.addAll(safeIdList(players.findOutgoingFriendRequestIds(me)));
        } catch (Exception e) {
            log.warn("Không thể tải quan hệ Neo4j khi tìm kiếm người chơi (user={}): {}", me, e.getMessage());
        }

        List<UserDocument> allUsers = userMongo.findAll();
        if (allUsers == null || allUsers.isEmpty()) return List.of();

        return allUsers.stream()
                .filter(u -> u != null && u.getId() != null && !me.equals(u.getId()))
                .filter(u -> u.getDeletedAt() == null && "ACTIVE".equalsIgnoreCase(u.getStatus()))
                .filter(u -> !u.isWalkIn() && "CUSTOMER".equalsIgnoreCase(u.getRole()))
                .filter(u -> {
                    if (q.isEmpty()) return true;
                    String name = u.getFullName() == null ? "" : u.getFullName().toLowerCase(Locale.ROOT);
                    String phone = u.getPhone() == null ? "" : u.getPhone().toLowerCase(Locale.ROOT);
                    String email = u.getEmail() == null ? "" : u.getEmail().toLowerCase(Locale.ROOT);
                    return name.contains(q) || phone.contains(q) || email.contains(q);
                })
                .filter(u -> matchesSportFilter(u, sportFilter))
                .map(u -> toSocialItem(
                        u.getId(),
                        u,
                        friendSet.contains(u.getId()),
                        followingSet.contains(u.getId()),
                        followerSet.contains(u.getId()),
                        resolveRequestStatus(u.getId(), friendSet, incomingSet, outgoingSet)
                ))
                .sorted(Comparator
                        .comparing((PlayerSocialItem p) -> !p.friend())
                        .thenComparing(p -> !p.following())
                        .thenComparing(PlayerSocialItem::fullName, String.CASE_INSENSITIVE_ORDER))
                .limit(30)
                .toList();
    }

    @Override
    public void addFriend(String id) {
        String me = UserContext.getCurrentUserId();
        if (me.equals(id)) throw new AppException(ErrorCode.INVALID_REQUEST, "Không thể kết bạn với chính mình");
        PlayerNode target = ensureTargetPlayerNode(id);
        String myName = resolveDisplayName(me, me);
        players.upsertPlayer(me, myName);

        Set<String> currentFriends = new HashSet<>(safeIdList(players.findFriendIds(me)));
        if (currentFriends.contains(target.getId())) return;

        // Nếu đối phương đã gửi lời mời trước đó -> tự động chấp nhận và thành bạn bè 2 chiều
        Set<String> incoming = new HashSet<>(safeIdList(players.findIncomingFriendRequestIds(me)));
        if (incoming.contains(target.getId())) {
            players.deleteFriendRequest(target.getId(), me);
            players.deleteFriendRequest(me, target.getId());
            players.addFriend(me, target.getId());
            evictRecommendationCaches(me);
            evictRecommendationCaches(target.getId());
            try {
                notifyUser(target.getId(), "FRIEND_ACCEPTED", "friend-accepted",
                        myName + " đã chấp nhận lời mời kết bạn của bạn",
                        Map.of("playerId", me));
            } catch (Exception ignored) {}
            return;
        }

        players.sendFriendRequest(me, target.getId());
        try {
            notifyUser(target.getId(), "FRIEND_REQUEST", "friend-request",
                    myName + " đã gửi lời mời kết bạn cho bạn",
                    Map.of("playerId", me));
        } catch (Exception ignored) {}
    }

    @Override
    public void acceptFriendRequest(String senderId) {
        String me = UserContext.getCurrentUserId();
        if (me.equals(senderId)) throw new AppException(ErrorCode.INVALID_REQUEST, "Yêu cầu không hợp lệ");
        PlayerNode sender = ensureTargetPlayerNode(senderId);
        List<String> incoming = safeIdList(players.findIncomingFriendRequestIds(me));
        if (!incoming.contains(sender.getId())) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy lời mời kết bạn đang chờ từ người chơi này");
        }
        String myName = resolveDisplayName(me, me);
        players.upsertPlayer(me, myName);
        players.deleteFriendRequest(sender.getId(), me);
        players.deleteFriendRequest(me, sender.getId());
        players.addFriend(me, sender.getId());
        evictRecommendationCaches(me);
        evictRecommendationCaches(sender.getId());
        try {
            notifyUser(sender.getId(), "FRIEND_ACCEPTED", "friend-accepted",
                    myName + " đã chấp nhận lời mời kết bạn của bạn",
                    Map.of("playerId", me));
        } catch (Exception ignored) {}
    }

    @Override
    public void rejectFriendRequest(String otherId) {
        String me = UserContext.getCurrentUserId();
        if (me.equals(otherId)) return;
        players.deleteFriendRequest(otherId, me);
        players.deleteFriendRequest(me, otherId);
    }

    @Override
    public void removeFriend(String id) {
        String me = UserContext.getCurrentUserId();
        if (me.equals(id)) return;
        players.removeFriend(me, id);
        evictRecommendationCaches(me);
    }

    @Override
    public void follow(String id) {
        String me = UserContext.getCurrentUserId();
        if (me.equals(id)) throw new AppException(ErrorCode.INVALID_REQUEST, "Không thể tự theo dõi chính mình");
        PlayerNode target = ensureTargetPlayerNode(id);
        String myName = resolveDisplayName(me, me);
        players.upsertPlayer(me, myName);
        players.follow(me, target.getId());
        try {
            notifyUser(target.getId(), "NEW_FOLLOWER", "new-follower",
                    myName + " vừa bắt đầu theo dõi bạn",
                    Map.of("playerId", me));
        } catch (Exception ignored) {}
    }

    @Override
    public void unfollow(String id) {
        String me = UserContext.getCurrentUserId();
        if (me.equals(id)) return;
        players.unfollow(me, id);
    }

    private PlayerNode ensureTargetPlayerNode(String targetId) {
        return players.findById(targetId).orElseGet(() -> {
            UserDocument user = userMongo.findById(targetId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy người chơi"));
            String name = user.getFullName() != null && !user.getFullName().isBlank() ? user.getFullName() : targetId;
            return players.save(new PlayerNode(targetId, name, Instant.now()));
        });
    }

    private void notifyFollowersOfNewMatch(String hostId, MatchNode match) {
        try {
            List<String> followerIds = safeIdList(players.findFollowerIds(hostId));
            if (followerIds.isEmpty()) return;
            String hostName = resolveDisplayName(hostId, hostId);
            String title = hostName + " (bạn đang theo dõi) vừa đăng kèo mới: " + matchTitle(match);
            for (String fid : new LinkedHashSet<>(followerIds)) {
                if (fid == null || fid.isBlank() || hostId.equals(fid)) continue;
                notifyUser(fid, "FOLLOWING_NEW_MATCH", "following-new-match", title,
                        Map.of("matchId", match.getId(), "hostId", hostId));
            }
        } catch (Exception e) {
            log.warn("Không thể gửi thông báo kèo mới cho người theo dõi của [{}]: {}", hostId, e.getMessage());
        }
    }

    private void evictRecommendationCaches(String userId) {
        try {
            for (String sport : List.of("FOOTBALL5", "FOOTBALL7", "BADMINTON", "VOLLEYBALL")) {
                redis.delete(RedisKeys.cacheRecommendation(userId, sport));
            }
        } catch (Exception ignored) {}
    }

    private List<String> safeIdList(List<String> ids) {
        return ids == null ? List.of() : ids;
    }

    private boolean matchesSportFilter(UserDocument u, String sportFilter) {
        if (sportFilter == null) return true;
        UserDocument.Profile profile = u.getProfile();
        if (profile == null) return false;
        Set<String> sportsOfUser = new HashSet<>();
        if (profile.getFavoriteSports() != null) {
            profile.getFavoriteSports().forEach(s -> { if (s != null) sportsOfUser.add(s.toUpperCase(Locale.ROOT)); });
        }
        if (profile.getSkillLevels() != null) {
            profile.getSkillLevels().keySet().forEach(s -> { if (s != null) sportsOfUser.add(s.toUpperCase(Locale.ROOT)); });
        }
        if ("FOOTBALL".equals(sportFilter)) {
            return sportsOfUser.contains("FOOTBALL") || sportsOfUser.contains("FOOTBALL5") || sportsOfUser.contains("FOOTBALL7");
        }
        return sportsOfUser.contains(sportFilter);
    }

    private String resolveRequestStatus(String id, Set<String> friendSet, Set<String> incomingSet, Set<String> outgoingSet) {
        if (friendSet.contains(id)) return "FRIEND";
        if (incomingSet.contains(id)) return "INCOMING";
        if (outgoingSet.contains(id)) return "OUTGOING";
        return "NONE";
    }

    private PlayerSocialItem toSocialItem(String id, UserDocument u, boolean friend, boolean following, boolean followsMe, String friendRequestStatus) {
        String name = u != null && u.getFullName() != null && !u.getFullName().isBlank() ? u.getFullName() : id;
        String rawPhone = u != null ? u.getPhone() : null;
        String displayPhone = friend ? (rawPhone == null ? "" : rawPhone) : (maskPhone(rawPhone) == null ? "" : maskPhone(rawPhone));
        List<String> favSports = u != null && u.getProfile() != null && u.getProfile().getFavoriteSports() != null
                ? u.getProfile().getFavoriteSports() : List.of();
        Map<String, Integer> skills = u != null && u.getProfile() != null && u.getProfile().getSkillLevels() != null
                ? u.getProfile().getSkillLevels() : Map.of();
        return new PlayerSocialItem(id, name, displayPhone, favSports, skills, friend, following, followsMe, friendRequestStatus);
    }

    @Override
    public List<CourtNode> recommendCourts(String sport) {
        String key = RedisKeys.cacheRecommendation(UserContext.getCurrentUserId(), "court-" + sport);
        try {
            String cached = redis.opsForValue().get(key);
            if (cached != null && !cached.isBlank()) {
                List<CourtNode> cachedCourts = Arrays.stream(cached.split(",")).map(id -> courts.findById(id).orElse(null)).filter(Objects::nonNull).toList();
                if (!cachedCourts.isEmpty()) return cachedCourts;
            }
            if (cached != null) redis.delete(key);
        } catch (Exception ignored) {}
        try {
            List<CourtNode> result = courts.recommendBookedByFriends(UserContext.getCurrentUserId(), sport);
            if (result.isEmpty()) result = courts.findCourtsForSport(sport);
            if (!result.isEmpty()) try { redis.opsForValue().set(key, result.stream().map(CourtNode::getId).collect(Collectors.joining(",")), Duration.ofMinutes(5)); } catch (Exception ignored) {}
            return result;
        } catch (Exception e) {
            try {
                Set<String> fallback = redis.opsForZSet().reverseRange(RedisKeys.rankCourtAll(java.time.format.DateTimeFormatter.ofPattern("yyyyMM").format(java.time.LocalDate.now())), 0, 4);
                if (fallback != null && !fallback.isEmpty()) return fallback.stream().map(id -> new CourtNode(id, id, sport)).toList();
            } catch (Exception ignored) {}
            return List.of();
        }
    }
}
