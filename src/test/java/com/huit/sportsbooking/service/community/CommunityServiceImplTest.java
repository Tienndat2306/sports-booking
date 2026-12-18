package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.community.MatchView;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.neo4j.CourtNode;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import com.huit.sportsbooking.model.neo4j.PlayerNode;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.neo4j.CourtNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.MatchJoinRequestProjection;
import com.huit.sportsbooking.repository.neo4j.MatchNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import com.huit.sportsbooking.repository.neo4j.SportNeo4jRepository;
import com.huit.sportsbooking.service.account.SessionService;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CommunityServiceImplTest {

    private MatchNeo4jRepository matches;
    private PlayerNeo4jRepository players;
    private CourtNeo4jRepository courts;
    private SportNeo4jRepository sports;
    private StringRedisTemplate redis;
    private UserMongoRepository userMongo;
    private NotificationMongoRepository notifications;
    private SseHub sse;
    private BookingMongoRepository bookings;
    private CourtMongoRepository courtMongo;
    private FacilityMongoRepository facilityMongo;
    private CommunityServiceImpl service;

    @BeforeEach
    void setUp() {
        matches = mock(MatchNeo4jRepository.class);
        players = mock(PlayerNeo4jRepository.class);
        courts = mock(CourtNeo4jRepository.class);
        sports = mock(SportNeo4jRepository.class);
        redis = mock(StringRedisTemplate.class);
        userMongo = mock(UserMongoRepository.class);
        notifications = mock(NotificationMongoRepository.class);
        sse = mock(SseHub.class);
        bookings = mock(BookingMongoRepository.class);
        courtMongo = mock(CourtMongoRepository.class);
        facilityMongo = mock(FacilityMongoRepository.class);
        service = new CommunityServiceImpl(
                matches, players, courts, sports, redis,
                userMongo, notifications, sse, bookings, courtMongo, facilityMongo);
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private void authenticate(String userId) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(UserContext.AUTHENTICATED_USER, new SessionService.AuthenticatedUser(userId, "CUSTOMER"));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    private MatchNode sampleMatch(String id, String hostId, int needed, String status) {
        MatchNode m = new MatchNode();
        m.setId(id);
        m.setTitle("Giao lưu 5v5 tối mai");
        m.setSportCode("FOOTBALL5");
        Instant start = Instant.now().plus(1, ChronoUnit.DAYS);
        m.setStartAt(start);
        m.setEndAt(start.plus(90, ChronoUnit.MINUTES));
        m.setDurationMinutes(90);
        m.setExistingPlayers(8);
        m.setNeeded(needed);
        m.setStatus(status);
        m.setNote("Trình độ 2-4");
        m.setContactInfo("Zalo 0901000001");
        m.setHost(new PlayerNode(hostId, "Nguyễn Văn An", Instant.now()));
        m.setCourt(new CourtNode("FAC01-FB-01", "Sân bóng đá 1", "FOOTBALL5"));
        return m;
    }

    private UserDocument sampleUser(String id, String name, String phone, String email, int fbLevel) {
        UserDocument u = new UserDocument();
        u.setId(id);
        u.setFullName(name);
        u.setPhone(phone);
        u.setEmail(email);
        u.setProfile(new UserDocument.Profile(List.of("FOOTBALL5"), Map.of("FOOTBALL5", fbLevel)));
        return u;
    }

    private void stubFacility() {
        CourtDocument courtDoc = new CourtDocument();
        courtDoc.setId("FAC01-FB-01");
        courtDoc.setFacilityId("FAC01");
        when(courtMongo.findById("FAC01-FB-01")).thenReturn(Optional.of(courtDoc));

        FacilityDocument fac = new FacilityDocument();
        fac.setId("FAC01");
        fac.setName("PlayCourt Tân Phú");
        fac.setAddress(new FacilityDocument.Address("140 Lê Trọng Tấn", "Tân Phú", "TP.HCM"));
        when(facilityMongo.findById("FAC01")).thenReturn(Optional.of(fac));
    }

    @Test
    void joinMatchCreatesPendingRequestMasksHostContactAndDoesNotReduceSlotsYet() {
        authenticate("01JU0003");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument requester = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.hasJoined("MATCH-01", "01JU0003")).thenReturn(false);
        when(matches.findRequestStatus("MATCH-01", "01JU0003")).thenReturn(null, "PENDING");
        when(userMongo.findById("01JU0003")).thenReturn(Optional.of(requester));
        when(players.findById("01JU0003")).thenReturn(Optional.of(new PlayerNode("01JU0003", "Lê Hoàng Cường", Instant.now())));
        when(matches.requestToJoin("MATCH-01", "01JU0003", "Mình đá hậu vệ")).thenReturn("MATCH-01");
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of(
                new MatchJoinRequestProjection("01JU0003", "Lê Hoàng Cường", "Mình đá hậu vệ", "2026-12-14T15:00:00Z")));
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, requester));

        MatchView view = service.joinMatch("MATCH-01", "Mình đá hậu vệ");

        assertEquals("PENDING", view.myStatus());
        assertEquals(0, view.approvedCount());
        assertEquals(2, view.remainingSlots());
        assertEquals(1, view.pendingCount());
        assertFalse(view.hostContact().unlocked());
        assertEquals("0901 *** 001", view.hostContact().phone());
        assertNull(view.hostContact().email());
        assertTrue(view.pendingRequests().isEmpty()); // Non-host cannot inspect pending request queue
        verify(notifications).save(argThat(n -> "MATCH_JOIN_REQUESTED".equals(n.getType()) && "01JU0001".equals(n.getUserId())));
        verify(sse).sendToUser(eq("01JU0001"), eq("match-join-request"), any(NotificationDocument.class));
    }

    @Test
    void approveJoinRequestDecrementsRemainingSlotsAndNotifiesRequester() {
        authenticate("01JU0001");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument approvedGuest = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.approveRequest("MATCH-01", "01JU0003")).thenReturn("MATCH-01");
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001", "01JU0003"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, approvedGuest));

        MatchView view = service.approveJoinRequest("MATCH-01", "01JU0003");

        assertEquals("HOST", view.myStatus());
        assertEquals(1, view.approvedCount());
        assertEquals(1, view.remainingSlots()); // 2 - 1 = 1
        assertEquals(8, view.existingPlayers());
        assertEquals(9, view.currentTotalPlayers()); // 8 + 1 = 9
        assertEquals(10, view.targetTotalPlayers());
        assertEquals(10, view.maxPlayers());
        assertEquals(90, view.durationMinutes());
        assertEquals(2, view.participants().size());
        assertTrue(view.hostContact().unlocked());
        assertEquals("0901000001", view.hostContact().phone());
        verify(notifications).save(argThat(n -> "MATCH_APPROVED".equals(n.getType()) && "01JU0003".equals(n.getUserId())));
        verify(sse).sendToUser(eq("01JU0003"), eq("match-approved"), any(NotificationDocument.class));
    }

    @Test
    void approvedMemberSeesFullHostContactAndFacilityAddress() {
        authenticate("01JU0003");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument guest = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001", "01JU0003"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, guest));

        MatchView detail = service.getMatchDetail("MATCH-01");

        assertEquals("JOINED", detail.myStatus());
        assertEquals(1, detail.approvedCount());
        assertEquals(1, detail.remainingSlots());
        assertTrue(detail.hostContact().unlocked());
        assertEquals("0901000001", detail.hostContact().phone());
        assertEquals("an@example.com", detail.hostContact().email());
        assertEquals("Zalo 0901000001", detail.hostContact().contactNote());
        assertEquals("PlayCourt Tân Phú", detail.facilityName());
        assertEquals("140 Lê Trọng Tấn, Tân Phú, TP.HCM", detail.facilityAddress());
    }

    @Test
    void nonHostCannotApproveJoinRequest() {
        authenticate("01JU0002");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));

        AppException ex = assertThrows(AppException.class, () -> service.approveJoinRequest("MATCH-01", "01JU0003"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
        verify(matches, never()).approveRequest(anyString(), anyString());
    }

    @Test
    void leaveMatchForApprovedMemberCreatesLeaveRequestAndNotifiesHost() {
        authenticate("01JU0003");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument guest = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.cancelPendingRequest("MATCH-01", "01JU0003")).thenReturn(null);
        when(matches.hasJoined("MATCH-01", "01JU0003")).thenReturn(true);
        when(matches.findLeaveRequestStatus("MATCH-01", "01JU0003")).thenReturn(null);
        when(matches.requestToLeave("MATCH-01", "01JU0003", "Bận đột xuất")).thenReturn("MATCH-01");
        when(userMongo.findById("01JU0003")).thenReturn(Optional.of(guest));
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001", "01JU0003"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(matches.findPendingLeaveRequests("MATCH-01")).thenReturn(List.of(
                new MatchJoinRequestProjection("01JU0003", "Lê Hoàng Cường", "Bận đột xuất", "2026-12-18T10:00:00Z")));
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, guest));

        MatchView view = service.leaveMatch("MATCH-01", "Bận đột xuất");

        assertEquals("LEAVE_PENDING", view.myStatus());
        assertEquals(1, view.approvedCount());
        assertEquals(1, view.remainingSlots());
        assertEquals(1, view.pendingLeaveCount());
        assertTrue(view.pendingLeaveRequests().isEmpty()); // Chỉ chủ kèo mới thấy danh sách yêu cầu xin rời
        assertTrue(view.hostContact().unlocked()); // Thành viên đang chờ duyệt rời vẫn giữ liên hệ để trao đổi chủ kèo
        verify(matches, never()).removeParticipant(anyString(), anyString());
        verify(notifications).save(argThat(n -> "MATCH_LEAVE_REQUESTED".equals(n.getType()) && "01JU0001".equals(n.getUserId())));
        verify(sse).sendToUser(eq("01JU0001"), eq("match-leave-request"), any(NotificationDocument.class));
    }

    @Test
    void leaveMatchForPendingJoinRequesterCancelsImmediatelyWithoutHostApproval() {
        authenticate("01JU0003");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.cancelPendingRequest("MATCH-01", "01JU0003")).thenReturn("MATCH-01");
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(matches.findPendingLeaveRequests("MATCH-01")).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host));

        MatchView view = service.leaveMatch("MATCH-01");

        assertEquals("NONE", view.myStatus());
        verify(matches, never()).requestToLeave(anyString(), anyString(), anyString());
    }

    @Test
    void approveLeaveRequestRemovesParticipantRestoresSlotAndNotifiesMember() {
        authenticate("01JU0001");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.approveLeaveRequest("MATCH-01", "01JU0003")).thenReturn("MATCH-01");
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(matches.findPendingLeaveRequests("MATCH-01")).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host));

        MatchView view = service.approveLeaveRequest("MATCH-01", "01JU0003");

        assertEquals("HOST", view.myStatus());
        assertEquals(0, view.approvedCount());
        assertEquals(2, view.remainingSlots());
        assertEquals(0, view.pendingLeaveCount());
        verify(notifications).save(argThat(n -> "MATCH_LEAVE_APPROVED".equals(n.getType()) && "01JU0003".equals(n.getUserId())));
        verify(sse).sendToUser(eq("01JU0003"), eq("match-leave-approved"), any(NotificationDocument.class));
    }

    @Test
    void rejectLeaveRequestKeepsParticipantAndNotifiesMember() {
        authenticate("01JU0001");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument guest = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.rejectLeaveRequest("MATCH-01", "01JU0003")).thenReturn("MATCH-01");
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001", "01JU0003"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(matches.findPendingLeaveRequests("MATCH-01")).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, guest));

        MatchView view = service.rejectLeaveRequest("MATCH-01", "01JU0003");

        assertEquals("HOST", view.myStatus());
        assertEquals(1, view.approvedCount());
        assertEquals(1, view.remainingSlots());
        assertEquals(0, view.pendingLeaveCount());
        verify(notifications).save(argThat(n -> "MATCH_LEAVE_REJECTED".equals(n.getType()) && "01JU0003".equals(n.getUserId())));
        verify(sse).sendToUser(eq("01JU0003"), eq("match-leave-rejected"), any(NotificationDocument.class));
    }

    @Test
    void cancelLeaveRequestRestoresJoinedStatus() {
        authenticate("01JU0003");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument guest = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.cancelPendingLeaveRequest("MATCH-01", "01JU0003")).thenReturn("MATCH-01");
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001", "01JU0003"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(matches.findPendingLeaveRequests("MATCH-01")).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, guest));

        MatchView view = service.cancelLeaveRequest("MATCH-01");

        assertEquals("JOINED", view.myStatus());
        assertEquals(0, view.pendingLeaveCount());
    }

    @Test
    void hostSeesPendingLeaveRequestsAndNonHostCannotApproveLeave() {
        authenticate("01JU0001");
        MatchNode match = sampleMatch("MATCH-01", "01JU0001", 2, "OPEN");
        UserDocument host = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument guest = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 3);
        stubFacility();

        when(matches.findById("MATCH-01")).thenReturn(Optional.of(match));
        when(matches.findJoinedPlayerIds("MATCH-01")).thenReturn(List.of("01JU0001", "01JU0003"));
        when(matches.findPendingRequests("MATCH-01")).thenReturn(List.of());
        when(matches.findPendingLeaveRequests("MATCH-01")).thenReturn(List.of(
                new MatchJoinRequestProjection("01JU0003", "Lê Hoàng Cường", "Xin nghỉ sớm", "2026-12-18T10:00:00Z")));
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(host, guest));

        MatchView hostView = service.getMatchDetail("MATCH-01");
        assertEquals(1, hostView.pendingLeaveCount());
        assertEquals(1, hostView.pendingLeaveRequests().size());
        assertEquals("01JU0003", hostView.pendingLeaveRequests().get(0).playerId());
        assertEquals("Xin nghỉ sớm", hostView.pendingLeaveRequests().get(0).note());

        authenticate("01JU0003");
        AppException ex = assertThrows(AppException.class, () -> service.approveLeaveRequest("MATCH-01", "01JU0003"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
    }

    @Test
    void createMatchRejectsWhenSquadExceedsCourtCapacity() {
        authenticate("01JU0005");
        MatchNode req = new MatchNode();
        req.setTitle("Cầu lông đánh đôi");
        req.setSportCode("BADMINTON");
        Instant start = Instant.now().plus(1, ChronoUnit.DAYS);
        req.setStartAt(start);
        req.setEndAt(start.plus(90, ChronoUnit.MINUTES));
        req.setExistingPlayers(2);
        req.setNeeded(3); // 2 + 3 = 5 > maxPlayers(4)
        req.setCourt(new CourtNode("FAC01-BM-01", "Sân cầu lông 1", "BADMINTON"));

        when(courts.findById("FAC01-BM-01")).thenReturn(Optional.of(new CourtNode("FAC01-BM-01", "Sân cầu lông 1", "BADMINTON")));
        CourtDocument bmCourt = new CourtDocument();
        bmCourt.setId("FAC01-BM-01");
        bmCourt.setMaxPlayers(4);
        when(courtMongo.findById("FAC01-BM-01")).thenReturn(Optional.of(bmCourt));

        AppException ex = assertThrows(AppException.class, () -> service.createMatch(req));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        assertTrue(ex.getMessage().contains("4"));
    }

    @Test
    void createMatchRejectsInvalidEndTimeOrExcessiveDuration() {
        authenticate("01JU0001");
        MatchNode req = new MatchNode();
        req.setTitle("Kèo quá dài");
        req.setSportCode("FOOTBALL5");
        Instant start = Instant.now().plus(1, ChronoUnit.DAYS);
        req.setStartAt(start);
        req.setEndAt(start.plus(420, ChronoUnit.MINUTES)); // 7h > max 6h
        req.setExistingPlayers(5);
        req.setNeeded(5);
        req.setCourt(new CourtNode("FAC01-FB-01", "Sân bóng đá 1", "FOOTBALL5"));

        AppException ex = assertThrows(AppException.class, () -> service.createMatch(req));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
    }

    @Test
    void createMatchRequiresExistingMembersRosterWhenGroupHasMoreThanHost() {
        authenticate("01JU0001");
        MatchNode req = new MatchNode();
        req.setTitle("Giao hữu đội 3 người tuyển thêm 2");
        req.setSportCode("FOOTBALL5");
        Instant start = Instant.now().plus(1, ChronoUnit.DAYS);
        req.setStartAt(start);
        req.setEndAt(start.plus(90, ChronoUnit.MINUTES));
        req.setExistingPlayers(3); // Cần 2 thành viên đi cùng
        req.setExistingMembers(List.of(new MatchNode.ExistingMember(null, "Bạn A", "0909"))); // Thiếu 1 người
        req.setNeeded(2);
        req.setCourt(new CourtNode("FAC01-FB-01", "Sân bóng đá 1", "FOOTBALL5"));

        when(courts.findById("FAC01-FB-01")).thenReturn(Optional.of(new CourtNode("FAC01-FB-01", "Sân bóng đá 1", "FOOTBALL5")));
        CourtDocument fbCourt = new CourtDocument();
        fbCourt.setId("FAC01-FB-01");
        fbCourt.setMaxPlayers(10);
        when(courtMongo.findById("FAC01-FB-01")).thenReturn(Optional.of(fbCourt));

        AppException ex = assertThrows(AppException.class, () -> service.createMatch(req));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        assertTrue(ex.getMessage().contains("2"));
    }

    @Test
    void listFriendsReturnsEnrichedFriendSummaries() {
        authenticate("01JU0001");
        when(players.findFriendIds("01JU0001")).thenReturn(List.of("01JU0002", "01JU0004"));
        UserDocument binh = sampleUser("01JU0002", "Trần Thị Bình", "0901000002", "binh@example.com", 3);
        UserDocument dung = sampleUser("01JU0004", "Phạm Minh Dũng", "0901000004", "dung@example.com", 2);
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(binh, dung));

        var friends = service.listFriends();

        assertEquals(2, friends.size());
        assertEquals("Phạm Minh Dũng", friends.get(0).fullName());
        assertEquals("Trần Thị Bình", friends.get(1).fullName());
        assertEquals("0901000002", friends.get(1).phone());
    }

    @Test
    void socialNetworkAndPlayerSearchEnforcePhonePrivacy() {
        authenticate("01JU0001");
        when(players.findFriendIds("01JU0001")).thenReturn(List.of("01JU0002"));
        when(players.findFollowingIds("01JU0001")).thenReturn(List.of("01JU0003"));
        when(players.findFollowerIds("01JU0001")).thenReturn(List.of("01JU0004"));

        UserDocument an = sampleUser("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", 3);
        UserDocument binh = sampleUser("01JU0002", "Trần Thị Bình", "0901000002", "binh@example.com", 3);
        UserDocument cuong = sampleUser("01JU0003", "Lê Hoàng Cường", "0901000003", "cuong@example.com", 4);
        UserDocument dung = sampleUser("01JU0004", "Phạm Minh Dũng", "0901000004", "dung@example.com", 2);
        for (UserDocument u : List.of(an, binh, cuong, dung)) {
            u.setRole("CUSTOMER");
            u.setStatus("ACTIVE");
            u.getProfile().setFavoriteSports(List.of("FOOTBALL5"));
        }

        when(userMongo.findAllById(anyIterable())).thenReturn(List.of(binh, cuong, dung));
        when(userMongo.findAll()).thenReturn(List.of(an, binh, cuong, dung));

        var network = service.getSocialNetwork();
        assertEquals(1, network.friends().size());
        assertEquals("0901000002", network.friends().get(0).phone()); // Bạn bè thấy đủ SĐT
        assertEquals(1, network.following().size());
        assertTrue(network.following().get(0).phone().contains("***")); // Chưa là bạn bè -> che SĐT
        assertEquals(1, network.followers().size());
        assertEquals("Phạm Minh Dũng", network.followers().get(0).fullName());

        var search = service.searchPlayers("Cường", "FOOTBALL");
        assertEquals(1, search.size());
        assertEquals("01JU0003", search.get(0).playerId());
        assertTrue(search.get(0).following());
        assertFalse(search.get(0).friend());
    }

    @Test
    void listMatchesFollowingOnlyFiltersByFriendsAndFollowing() {
        authenticate("01JU0001");
        MatchNode byFriend = sampleMatch("M-FRIEND", "01JU0002", 2, "OPEN");
        MatchNode byFollowing = sampleMatch("M-FOLLOW", "01JU0003", 2, "OPEN");
        MatchNode byStranger = sampleMatch("M-STRANGER", "01JU0005", 2, "OPEN");

        when(matches.findByStatusOrderByStartAtAsc("OPEN")).thenReturn(List.of(byFriend, byFollowing, byStranger));
        when(players.findFriendIds("01JU0001")).thenReturn(List.of("01JU0002"));
        when(players.findFollowingIds("01JU0001")).thenReturn(List.of("01JU0003"));
        when(matches.findJoinedPlayerIds(anyString())).thenReturn(List.of());
        when(matches.findPendingRequests(anyString())).thenReturn(List.of());
        when(userMongo.findAllById(anyIterable())).thenReturn(List.of());

        var filtered = service.listMatches("ALL", true);

        assertEquals(2, filtered.size());
        assertTrue(filtered.stream().anyMatch(m -> "M-FRIEND".equals(m.id())));
        assertTrue(filtered.stream().anyMatch(m -> "M-FOLLOW".equals(m.id())));
        assertFalse(filtered.stream().anyMatch(m -> "M-STRANGER".equals(m.id())));
    }

    @Test
    void removeFriendAndUnfollowInvokeNeo4jDeletes() {
        authenticate("01JU0001");
        service.removeFriend("01JU0002");
        service.unfollow("01JU0003");
        verify(players).removeFriend("01JU0001", "01JU0002");
        verify(players).unfollow("01JU0001", "01JU0003");
    }

    @Test
    void twoWayFriendRequestSendsPendingAndAcceptCreatesFriendship() {
        authenticate("01JU0001");
        when(players.findById("01JU0003")).thenReturn(Optional.of(new PlayerNode("01JU0003", "Lê Hoàng Cường", Instant.now())));
        when(players.findFriendIds("01JU0001")).thenReturn(List.of());
        when(players.findIncomingFriendRequestIds("01JU0001")).thenReturn(List.of());

        // Gửi lời mời kết bạn -> tạo FRIEND_REQUEST (chưa thành bạn bè ngay)
        service.addFriend("01JU0003");
        verify(players).sendFriendRequest("01JU0001", "01JU0003");
        verify(players, never()).addFriend("01JU0001", "01JU0003");

        // Phía 01JU0003 chấp nhận lời mời -> xóa FRIEND_REQUEST & tạo FRIEND 2 chiều
        authenticate("01JU0003");
        when(players.findById("01JU0001")).thenReturn(Optional.of(new PlayerNode("01JU0001", "Nguyễn Văn An", Instant.now())));
        when(players.findIncomingFriendRequestIds("01JU0003")).thenReturn(List.of("01JU0001"));

        service.acceptFriendRequest("01JU0001");
        verify(players).deleteFriendRequest("01JU0001", "01JU0003");
        verify(players).addFriend("01JU0003", "01JU0001");
    }
}
