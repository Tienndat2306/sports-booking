package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.AuthInterceptor;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.GlobalExceptionHandler;
import com.huit.sportsbooking.dto.community.MatchView;
import com.huit.sportsbooking.model.neo4j.CourtNode;
import com.huit.sportsbooking.model.neo4j.PlayerNode;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.community.CommunityService;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class CommunityApiControllerTest {

    private MatchView sampleView(String myStatus, int remainingSlots) {
        Instant start = Instant.now().plusSeconds(3600);
        return new MatchView(
                "MATCH-01",
                "Giao lưu 5v5",
                null,
                "FOOTBALL5",
                start,
                start.plusSeconds(5400),
                90,
                8,
                10,
                8 + (2 - remainingSlots),
                10,
                2,
                2 - remainingSlots,
                remainingSlots,
                1,
                "OPEN",
                "Trình độ 2-4",
                null,
                myStatus,
                "FAC01",
                "PlayCourt Tân Phú",
                "140 Lê Trọng Tấn, Tân Phú, TP.HCM",
                new CourtNode("FAC01-FB-01", "Sân bóng đá 1", "FOOTBALL5"),
                new PlayerNode("01JU0001", "Nguyễn Văn An", Instant.now()),
                new MatchView.HostContact("01JU0001", "Nguyễn Văn An", "0901 *** 001", null, null, false),
                List.of(),
                List.of(),
                List.of(),
                0,
                List.of()
        );
    }

    @Test
    void listMatchesWorksAnonymouslyAndIgnoresStaleToken() throws Exception {
        CommunityService service = mock(CommunityService.class);
        SessionService sessions = mock(SessionService.class);
        when(service.listMatches(null)).thenReturn(List.of(sampleView("NONE", 1)));
        when(sessions.authenticate("Bearer stale")).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Hết hạn"));

        var mvc = MockMvcBuilders.standaloneSetup(new CommunityApiController(service))
                .addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(get("/api/v1/matches"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].remainingSlots").value(1));

        mvc.perform(get("/api/v1/matches").header("Authorization", "Bearer stale"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value("MATCH-01"));
    }

    @Test
    void myMatchesRequiresAuthentication() throws Exception {
        CommunityService service = mock(CommunityService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Cần đăng nhập"));
        when(sessions.authenticate("Bearer ok")).thenReturn(new SessionService.AuthenticatedUser("01JU0001", "CUSTOMER"));
        when(service.listMyMatches()).thenReturn(List.of(sampleView("HOST", 1)));

        var mvc = MockMvcBuilders.standaloneSetup(new CommunityApiController(service))
                .addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(get("/api/v1/matches/mine")).andExpect(status().isUnauthorized());

        mvc.perform(get("/api/v1/matches/mine").header("Authorization", "Bearer ok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].myStatus").value("HOST"));
    }

    @Test
    void joinAndApproveEndpointsWireNoteAndPlayerId() throws Exception {
        CommunityService service = mock(CommunityService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate("Bearer ok")).thenReturn(new SessionService.AuthenticatedUser("01JU0001", "CUSTOMER"));
        when(service.joinMatch("MATCH-01", "Đá tiền đạo")).thenReturn(sampleView("PENDING", 2));
        when(service.approveJoinRequest("MATCH-01", "01JU0003")).thenReturn(sampleView("HOST", 1));

        var mvc = MockMvcBuilders.standaloneSetup(new CommunityApiController(service))
                .addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(post("/api/v1/matches/MATCH-01/join")
                        .header("Authorization", "Bearer ok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"note\":\"Đá tiền đạo\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.myStatus").value("PENDING"));

        mvc.perform(post("/api/v1/matches/MATCH-01/requests/01JU0003/approve")
                        .header("Authorization", "Bearer ok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.remainingSlots").value(1));

        verify(service).joinMatch(eq("MATCH-01"), eq("Đá tiền đạo"));
        verify(service).approveJoinRequest(eq("MATCH-01"), eq("01JU0003"));
    }

    @Test
    void createAndListMatchesSerializeCleanJsonWhenHostHasCyclicFriendsAndFollowing() throws Exception {
        CommunityService service = mock(CommunityService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate("Bearer ok")).thenReturn(new SessionService.AuthenticatedUser("01JU0001", "CUSTOMER"));

        PlayerNode host = new PlayerNode("01JU0001", "Nguyễn Văn An", Instant.now());
        PlayerNode friend = new PlayerNode("01JU0002", "Trần Thị Bình", Instant.now());
        host.getFriends().add(friend);
        friend.getFriends().add(host);
        host.getFollowing().add(friend);
        friend.getFollowing().add(host);

        MatchView cyclicView = new MatchView(
                "MATCH-CYCLE",
                "Giao lưu Cầu lông",
                null,
                "BADMINTON",
                Instant.now().plusSeconds(3600),
                Instant.now().plusSeconds(7200),
                60,
                1,
                4,
                1,
                3,
                2,
                0,
                2,
                0,
                "OPEN",
                "Vui vẻ",
                null,
                "HOST",
                "FAC01",
                "PlayCourt Tân Phú",
                "140 Lê Trọng Tấn",
                new CourtNode("FAC01-BD-01", "Sân cầu lông 1", "BADMINTON"),
                host,
                new MatchView.HostContact("01JU0001", "Nguyễn Văn An", "0901000001", "an@example.com", null, true),
                List.of(),
                List.of(),
                List.of(),
                0,
                List.of()
        );
        when(service.createMatch(any())).thenReturn(cyclicView);
        when(service.listMatches(null)).thenReturn(List.of(cyclicView));

        var mvc = MockMvcBuilders.standaloneSetup(new CommunityApiController(service))
                .addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(post("/api/v1/matches")
                        .header("Authorization", "Bearer ok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Giao lưu Cầu lông\",\"sportCode\":\"BADMINTON\",\"needed\":2}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value("MATCH-CYCLE"))
                .andExpect(jsonPath("$.data.host.id").value("01JU0001"))
                .andExpect(jsonPath("$.data.host.friends").doesNotExist())
                .andExpect(jsonPath("$.data.host.following").doesNotExist());

        mvc.perform(get("/api/v1/matches"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data[0].host.id").value("01JU0001"))
                .andExpect(jsonPath("$.data[0].host.friends").doesNotExist())
                .andExpect(jsonPath("$.data[0].host.following").doesNotExist());
    }

    @Test
    void leaveRequestApprovalEndpointsWireNoteAndPlayerId() throws Exception {
        CommunityService service = mock(CommunityService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate("Bearer ok")).thenReturn(new SessionService.AuthenticatedUser("01JU0001", "CUSTOMER"));
        when(service.leaveMatch("MATCH-01", "Bận đột xuất")).thenReturn(sampleView("LEAVE_PENDING", 1));
        when(service.cancelLeaveRequest("MATCH-01")).thenReturn(sampleView("JOINED", 1));
        when(service.approveLeaveRequest("MATCH-01", "01JU0003")).thenReturn(sampleView("HOST", 2));
        when(service.rejectLeaveRequest("MATCH-01", "01JU0003")).thenReturn(sampleView("HOST", 1));

        var mvc = MockMvcBuilders.standaloneSetup(new CommunityApiController(service))
                .addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(post("/api/v1/matches/MATCH-01/leave")
                        .header("Authorization", "Bearer ok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"note\":\"Bận đột xuất\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.myStatus").value("LEAVE_PENDING"));

        mvc.perform(delete("/api/v1/matches/MATCH-01/leave-request")
                        .header("Authorization", "Bearer ok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.myStatus").value("JOINED"));

        mvc.perform(post("/api/v1/matches/MATCH-01/leave-requests/01JU0003/approve")
                        .header("Authorization", "Bearer ok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.remainingSlots").value(2));

        mvc.perform(post("/api/v1/matches/MATCH-01/leave-requests/01JU0003/reject")
                        .header("Authorization", "Bearer ok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.remainingSlots").value(1));

        verify(service).leaveMatch(eq("MATCH-01"), eq("Bận đột xuất"));
        verify(service).cancelLeaveRequest(eq("MATCH-01"));
        verify(service).approveLeaveRequest(eq("MATCH-01"), eq("01JU0003"));
        verify(service).rejectLeaveRequest(eq("MATCH-01"), eq("01JU0003"));
    }
}
