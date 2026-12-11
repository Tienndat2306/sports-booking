package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.catalog.OwnerPolicyService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.time.Instant;
import java.util.List;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class OwnerPolicyApiControllerTest {
    private OwnerPolicyService service;
    private MockMvc mvc;
    private final String path = "/api/v1/owner/facilities/FAC01/policy";
    private static final String BODY = """
            {"expectedVersion":1,"depositPercent":30,"holdMinutes":5,"graceMinutes":15,"noShowThreshold":3,
             "cancelTiers":[{"beforeHours":24,"refundPercent":100},{"beforeHours":6,"refundPercent":50},{"beforeHours":0,"refundPercent":0}]}
            """;
    @BeforeEach
    void setUp() {
        service = mock(OwnerPolicyService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing token"));
        for (String role : List.of("OWNER", "ADMIN", "CUSTOMER", "STAFF")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("real-user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new OwnerPolicyApiController(service)).addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    void onlyVerifiedManagersCanReadOrWrite() throws Exception {
        mvc.perform(get(path).header("X-User-Role", "OWNER")).andExpect(status().isUnauthorized());
        for (String role : List.of("CUSTOMER", "STAFF")) {
            mvc.perform(get(path).header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(put(path).header("Authorization", "Bearer " + role).contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test
    void getUsesVerifiedOwnerOrAdminAndVersionSelector() throws Exception {
        for (String role : List.of("OWNER", "ADMIN")) {
            when(service.get("real-user", role, "FAC01", null)).thenReturn(response());
            mvc.perform(get(path).header("Authorization", "Bearer " + role)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.version").value(2));
            verify(service).get("real-user", role, "FAC01", null);
        }
        when(service.get("real-user", "OWNER", "FAC01", 1)).thenReturn(response());
        mvc.perform(get(path).header("Authorization", "Bearer OWNER").param("version", "1")).andExpect(status().isOk());
        verify(service).get("real-user", "OWNER", "FAC01", 1);
    }

    @Test
    void writesCannotOverrideMetadataAndReportCacheOrAuditFailures() throws Exception {
        when(service.put(eq("real-user"), eq("OWNER"), eq("FAC01"), any(), eq("127.0.0.1")))
                .thenReturn(new OwnerPolicyService.WriteResult(response(), false, false));
        String malicious = BODY.replaceFirst("\\{", "{\"facilityId\":\"FAC02\",\"createdBy\":\"fake\",\"version\":99,\"current\":false,");
        mvc.perform(put(path).header("Authorization", "Bearer OWNER").header("X-User-Id", "fake")
                .header("X-Forwarded-For", "fake-ip").contentType(MediaType.APPLICATION_JSON).content(malicious))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.facilityId").value("FAC01"))
                .andExpect(jsonPath("$.data.version").value(2))
                .andExpect(jsonPath("$.message").value("Đã tạo phiên bản chính sách mới; chưa xóa được cache chính sách Redis; chưa ghi đủ nhật ký Cassandra"));
        verify(service).put(eq("real-user"), eq("OWNER"), eq("FAC01"), argThat(r -> r.expectedVersion() == 1 && r.depositPercent() == 30), eq("127.0.0.1"));
    }

    @Test
    void malformedJsonNonIntegerQuantitiesAndInvalidVersionSelectorReturn400() throws Exception {
        for (String body : List.of("{broken", BODY.replace("\"depositPercent\":30", "\"depositPercent\":30.5"),
                BODY.replace("\"expectedVersion\":1", "\"expectedVersion\":\"1\""),
                BODY.replace("\"beforeHours\":24", "\"beforeHours\":24.5"),
                BODY.replace("\"refundPercent\":100", "\"refundPercent\":\"100\""),
                BODY.replace("\"noShowThreshold\":3", "\"noShowThreshold\":999999999999999"))) {
            mvc.perform(put(path).header("Authorization", "Bearer OWNER").contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        mvc.perform(get(path).header("Authorization", "Bearer OWNER").param("version", "oops")).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    private PolicyResponse response() {
        return new PolicyResponse("POL-FAC01-v2", "FAC01", 2, true, 30, 5, 15, 3,
                List.of(new PolicyResponse.CancelTier(0, 0)), Instant.parse("2026-11-26T00:00:00Z"), "real-user");
    }
}
