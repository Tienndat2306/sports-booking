package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.catalog.OwnerCourtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.util.List;
import java.util.Map;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class OwnerCourtApiControllerTest {
    private OwnerCourtService service;
    private MockMvc mvc;
    private final String path = "/api/v1/owner/facilities/FAC01/courts";
    private static final String BODY = """
            {"sportCode":"BADMINTON","name":"Sân 1","status":"ACTIVE","maxPlayers":4,
             "attributes":{"floor":"THAM_PVC","indoor":true},"amenities":["WC"]}
            """;
    @BeforeEach
    void setUp() {
        service = mock(OwnerCourtService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing token"));
        for (String role : List.of("OWNER", "ADMIN", "CUSTOMER", "STAFF")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("real-user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new OwnerCourtApiController(service)).addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    void unauthenticatedAndNonManagerRolesCannotReadOrWrite() throws Exception {
        mvc.perform(get(path).header("X-User-Role", "OWNER")).andExpect(status().isUnauthorized());
        for (String role : List.of("CUSTOMER", "STAFF")) {
            mvc.perform(get(path).header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(get(path + "/COURT01").header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(post(path).header("Authorization", "Bearer " + role).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
            mvc.perform(put(path + "/COURT01").header("Authorization", "Bearer " + role).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test
    void ownersAndAdminsUseVerifiedIdentityAndPathScope() throws Exception {
        for (String role : List.of("OWNER", "ADMIN")) {
            when(service.list("real-user", role, "FAC01", null, null, null, 0, 20))
                    .thenReturn(new ManagedCourtPage(List.of(), 0, 20, 0, 0));
            mvc.perform(get(path).header("Authorization", "Bearer " + role).header("X-User-Id", "fake-user"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.items").isArray());
            verify(service).list("real-user", role, "FAC01", null, null, null, 0, 20);
        }
    }

    @Test
    void createCannotOverrideParentThroughBodyAndReportsCacheAuditWarnings() throws Exception {
        CourtResponse court = new CourtResponse("COURT01", "FAC01", "BADMINTON", "Sân 1", "ACTIVE", 4, Map.of("floor", "THAM_PVC"), List.of("WC"));
        when(service.create(eq("real-user"), eq("OWNER"), eq("FAC01"), any(), eq("127.0.0.1")))
                .thenReturn(new OwnerCourtService.WriteResult(court, false, false));
        String body = BODY.replaceFirst("\\{", "{\"facilityId\":\"FAC02\",\"ownerId\":\"fake\",");
        mvc.perform(post(path).header("Authorization", "Bearer OWNER").header("X-Forwarded-For", "fake-ip")
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.facilityId").value("FAC01"))
                .andExpect(jsonPath("$.message").value("Đã lưu sân; chưa xóa được cache Redis; chưa ghi đủ nhật ký Cassandra"));
        verify(service).create(eq("real-user"), eq("OWNER"), eq("FAC01"), any(), eq("127.0.0.1"));
    }

    @Test
    void malformedRequestAndNonIntegerCapacityReturn400() throws Exception {
        mvc.perform(get(path).header("Authorization", "Bearer OWNER").param("page", "oops")).andExpect(status().isBadRequest());
        for (String body : List.of("{broken", BODY.replace(":4", ":4.5"), BODY.replace(":4", ":\"4\""))) {
            mvc.perform(post(path).header("Authorization", "Bearer OWNER").contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        verifyNoInteractions(service);
    }
}
