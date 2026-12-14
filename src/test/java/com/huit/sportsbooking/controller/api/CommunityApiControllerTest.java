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
}
