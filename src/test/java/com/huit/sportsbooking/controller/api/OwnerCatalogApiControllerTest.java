package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.catalog.OwnerFacilityService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class OwnerCatalogApiControllerTest {
    private OwnerFacilityService service;
    private MockMvc mvc;
    private ManagedFacilityResponse facility;
    private static final String BODY = """
            {"name":"Sân mới","address":{"street":"140 Lê Trọng Tấn","district":"Tân Phú","city":"TP.HCM"},
             "longitude":106.6,"latitude":10.8,"hours":{"open":"05:00","close":"22:00","slotMinutes":60},
             "sports":["BADMINTON"],"status":"ACTIVE"}
            """;

    @BeforeEach
    void setUp() {
        service = mock(OwnerFacilityService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing token"));
        for (String role : List.of("OWNER", "ADMIN", "CUSTOMER", "STAFF")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("real-user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new OwnerCatalogApiController(service))
                .addInterceptors(new AuthInterceptor(sessions)).setControllerAdvice(new GlobalExceptionHandler()).build();
        facility = new ManagedFacilityResponse("FAC01", "Sân mới", null, 106.6, 10.8, null,
                List.of("BADMINTON"), "ACTIVE", "real-user");
    }

    @Test
    void requiresVerifiedOwnerOrAdminOnEveryOperation() throws Exception {
        mvc.perform(get("/api/v1/owner/facilities").header("X-User-Role", "OWNER")).andExpect(status().isUnauthorized());
        for (String role : List.of("CUSTOMER", "STAFF")) {
            mvc.perform(get("/api/v1/owner/facilities").header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/owner/facilities/FAC01").header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/owner/facilities").header("Authorization", "Bearer " + role)
                    .contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
            mvc.perform(put("/api/v1/owner/facilities/FAC01").header("Authorization", "Bearer " + role)
                    .contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test
    void listForwardsVerifiedScopeAndPaginationForOwnerAndAdmin() throws Exception {
        for (String role : List.of("OWNER", "ADMIN")) {
            when(service.list("real-user", role, null, null, 0, 20)).thenReturn(new ManagedFacilityPage(List.of(facility), 0, 20, 1, 1));
            mvc.perform(get("/api/v1/owner/facilities").header("Authorization", "Bearer " + role)
                    .header("X-User-Id", "somebody-else"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].id").value("FAC01"));
            verify(service).list("real-user", role, null, null, 0, 20);
        }
    }

    @Test
    void writeUsesVerifiedActorAndReportsBackgroundFailures() throws Exception {
        when(service.update(eq("real-user"), eq("OWNER"), eq("FAC01"), any(), eq("127.0.0.1")))
                .thenReturn(new OwnerFacilityService.WriteResult(facility, false, false));
        mvc.perform(put("/api/v1/owner/facilities/FAC01").header("Authorization", "Bearer OWNER")
                .header("X-User-Id", "fake").header("X-Forwarded-For", "fake-ip")
                .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.longitude").value(106.6))
                .andExpect(jsonPath("$.message").value("Đã lưu cơ sở; chưa xóa được cache Redis; chưa ghi đủ nhật ký Cassandra"));
        verify(service).update(eq("real-user"), eq("OWNER"), eq("FAC01"), any(), eq("127.0.0.1"));
    }

    @Test
    void invalidPaginationJsonAndFractionalSlotMinutesReturn400() throws Exception {
        mvc.perform(get("/api/v1/owner/facilities").header("Authorization", "Bearer OWNER").param("page", "oops"))
                .andExpect(status().isBadRequest());
        for (String body : List.of("{broken", BODY.replace(":60", ":60.5"))) {
            mvc.perform(post("/api/v1/owner/facilities").header("Authorization", "Bearer OWNER")
                    .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        verifyNoInteractions(service);
    }
}
