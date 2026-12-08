package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.audit.AuditPage;
import com.huit.sportsbooking.service.account.*;
import org.junit.jupiter.api.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.util.List;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AuditApiControllerTest {
    private AuditQueryService service;
    private MockMvc mvc;
    @BeforeEach void setUp() {
        service = mock(AuditQueryService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing session"));
        for (String role : List.of("ADMIN", "OWNER", "STAFF", "CUSTOMER")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("real-user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new AuditApiController(service)).addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }
    @Test void missingSessionAndNonAdminAreDeniedDespiteSpoofedHeaders() throws Exception {
        mvc.perform(get("/api/v1/admin/audit").header("X-User-Role", "ADMIN")).andExpect(status().isUnauthorized());
        for (String role : List.of("STAFF", "OWNER", "CUSTOMER")) {
            mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer " + role).header("X-User-Role", "ADMIN"))
                    .andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }
    @Test void dayFilterAndDefaultSizeUseVerifiedAdminRole() throws Exception {
        when(service.list("ADMIN", "2026-11-26", "LOGIN", null, null, 20, null)).thenReturn(new AuditPage(List.of(), 20, false, null));
        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer ADMIN").param("day", "2026-11-26").param("type", "LOGIN"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.items").isEmpty()).andExpect(jsonPath("$.data.hasMore").value(false));
        verify(service).list("ADMIN", "2026-11-26", "LOGIN", null, null, 20, null);
    }
    @Test void userMonthCursorAreForwardedAndBadSizeIs400() throws Exception {
        when(service.list("ADMIN", null, null, "U01", "2026-11", 10, "cursor")).thenReturn(new AuditPage(List.of(), 10, false, null));
        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer ADMIN").param("userId", "U01").param("month", "2026-11")
                .param("size", "10").param("cursor", "cursor")).andExpect(status().isOk());
        verify(service).list("ADMIN", null, null, "U01", "2026-11", 10, "cursor");
        clearInvocations(service);
        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer ADMIN").param("size", "1.5"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(service);
    }
    @Test void unavailableAuditIsReportedAs503() throws Exception {
        when(service.list(anyString(), any(), any(), any(), any(), anyInt(), any()))
                .thenThrow(new AppException(ErrorCode.AUDIT_SERVICE_UNAVAILABLE, "Chưa đọc được nhật ký"));
        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer ADMIN"))
                .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("AUDIT_SERVICE_UNAVAILABLE"));
    }
    @Test void unexpectedFailureDoesNotExposeDatabaseDetails() throws Exception {
        when(service.list(anyString(), any(), any(), any(), any(), anyInt(), any()))
                .thenThrow(new RuntimeException("private-host database credentials"));
        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer ADMIN"))
                .andExpect(status().isInternalServerError()).andExpect(jsonPath("$.code").value("INTERNAL_ERROR"))
                .andExpect(jsonPath("$.message").value(ErrorCode.INTERNAL_ERROR.getDefaultMessage()));
    }
}
