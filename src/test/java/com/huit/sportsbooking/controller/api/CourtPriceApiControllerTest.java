package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.SlotPriceResponse;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.catalog.CourtPricingService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.time.LocalDate;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class CourtPriceApiControllerTest {
    @Test
    void publicQuoteDoesNotRequireSession() throws Exception {
        CourtPricingService service = mock(CourtPricingService.class);
        SessionService sessions = mock(SessionService.class);
        LocalDate day = LocalDate.of(2026, 11, 23);
        when(service.resolve("COURT01", day, "18:00")).thenReturn(new SlotPriceResponse("COURT01", "FAC01", "BADMINTON", day,
                "18:00", "19:00", "WEEKDAY", "PEAK", "PR01", 100000, "VND"));
        var mvc = MockMvcBuilders.standaloneSetup(new CourtPriceApiController(service)).addInterceptors(new AuthInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        mvc.perform(get("/api/v1/courts/COURT01/price").param("day", day.toString()).param("slotStart", "18:00"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.priceVnd").value(100000))
                .andExpect(jsonPath("$.data.currency").value("VND"));
        verifyNoInteractions(sessions);
    }
    @Test
    void missingOrInvalidDateReturns400() throws Exception {
        CourtPricingService service = mock(CourtPricingService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new CourtPriceApiController(service)).setControllerAdvice(new GlobalExceptionHandler()).build();
        mvc.perform(get("/api/v1/courts/COURT01/price")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/courts/COURT01/price").param("day", "2026-02-30")).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }
}
