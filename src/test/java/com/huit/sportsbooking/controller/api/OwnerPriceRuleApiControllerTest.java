package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.catalog.OwnerPriceRuleService;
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

class OwnerPriceRuleApiControllerTest {
    private OwnerPriceRuleService service;
    private MockMvc mvc;
    private final String path = "/api/v1/owner/facilities/FAC01/price-rules";
    private static final String BODY = """
            {"sportCode":"BADMINTON","courtId":null,"dayType":"WEEKDAY","band":"PEAK",
             "fromTime":"17:00","toTime":"22:00","priceVnd":100000,
             "validFrom":"2026-01-01T00:00:00Z","validTo":null}
            """;
    @BeforeEach
    void setUp() {
        service = mock(OwnerPriceRuleService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing token"));
        for (String role : List.of("OWNER", "ADMIN", "CUSTOMER", "STAFF")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("real-user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new OwnerPriceRuleApiController(service)).addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }
    @Test
    void onlyVerifiedManagersCanReadOrWrite() throws Exception {
        mvc.perform(get(path).header("X-User-Role", "OWNER")).andExpect(status().isUnauthorized());
        for (String role : List.of("CUSTOMER", "STAFF")) {
            mvc.perform(get(path).header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(get(path + "/PR01").header("Authorization", "Bearer " + role)).andExpect(status().isForbidden());
            mvc.perform(post(path).header("Authorization", "Bearer " + role).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
            mvc.perform(put(path + "/PR01").header("Authorization", "Bearer " + role).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }
    @Test
    void listUsesVerifiedIdentityAndDefaultScopePagination() throws Exception {
        for (String role : List.of("OWNER", "ADMIN")) {
            when(service.list("real-user", role, "FAC01", null, null, null, "ALL", null, 0, 20))
                    .thenReturn(new PriceRulePage(List.of(), 0, 20, 0, 0));
            mvc.perform(get(path).header("Authorization", "Bearer " + role)).andExpect(status().isOk());
            verify(service).list("real-user", role, "FAC01", null, null, null, "ALL", null, 0, 20);
        }
    }
    @Test
    void createBindsFacilityFromPathAndReportsPostCommitFailures() throws Exception {
        PriceRuleResponse price = new PriceRuleResponse("PR01", "FAC01", "BADMINTON", null, "WEEKDAY", "PEAK", "17:00", "22:00",
                100000, Instant.parse("2026-01-01T00:00:00Z"), null);
        when(service.create(eq("real-user"), eq("OWNER"), eq("FAC01"), any(), eq("127.0.0.1")))
                .thenReturn(new OwnerPriceRuleService.WriteResult(price, false, false));
        mvc.perform(post(path).header("Authorization", "Bearer OWNER").header("X-Forwarded-For", "fake")
                .contentType(MediaType.APPLICATION_JSON).content(BODY.replaceFirst("\\{", "{\"facilityId\":\"FAC02\",")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.facilityId").value("FAC01"))
                .andExpect(jsonPath("$.data.priceVnd").value(100000))
                .andExpect(jsonPath("$.message").value("Đã lưu quy tắc giá; chưa xóa được cache Redis; chưa ghi đủ nhật ký Cassandra"));
    }
    @Test
    void rejectsFractionalStringOrOverflowMoneyAndBadPagination() throws Exception {
        for (String body : List.of("{broken", BODY.replace(":100000", ":100000.5"), BODY.replace(":100000", ":\"100000\""),
                BODY.replace(":100000", ":9999999999999999999999999"))) {
            mvc.perform(post(path).header("Authorization", "Bearer OWNER").contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        mvc.perform(get(path).header("Authorization", "Bearer OWNER").param("page", "oops")).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }
}
