package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.staff.*;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.customer.*;
import org.junit.jupiter.api.*;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.util.List;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class StaffCustomerBookingApiTest {
    private StaffCustomerService customers;
    private StaffBookingService bookings;
    private MockMvc mvc;
    @BeforeEach void setUp() {
        customers = mock(StaffCustomerService.class); bookings = mock(StaffBookingService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing token"));
        for (String role : List.of("STAFF", "OWNER", "ADMIN", "CUSTOMER")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("real-user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new StaffCustomerApiController(customers), new StaffBookingApiController(bookings))
                .addInterceptors(new AuthInterceptor(sessions)).setControllerAdvice(new GlobalExceptionHandler()).build();
    }
    @Test void anonymousAndCustomerCannotReadOrWriteCustomerManagement() throws Exception {
        mvc.perform(get("/api/v1/staff/customers").param("facilityId", "FAC01").header("X-User-Role", "STAFF")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/staff/bookings").header("Authorization", "Bearer CUSTOMER")).andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/staff/customers/C01/notes").header("Authorization", "Bearer CUSTOMER")
                .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"x\"}")).andExpect(status().isForbidden());
        mvc.perform(patch("/api/v1/staff/customers/C01/restriction").header("Authorization", "Bearer CUSTOMER")
                .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":\"NONE\",\"expectedVersion\":0}")).andExpect(status().isForbidden());
        verifyNoInteractions(customers, bookings);
    }
    @Test void staffOwnerAdminUseVerifiedIdentityAndFacilityQuery() throws Exception {
        for (String role : List.of("STAFF", "OWNER", "ADMIN")) {
            when(customers.list("real-user", role, "FAC01", null, 0, 20)).thenReturn(new StaffCustomerPage(List.of(), 0, 20, 0, 0));
            when(bookings.list("real-user", role, "FAC01", "2026-11-26", "CONFIRMED", null, 0, 20))
                    .thenReturn(new StaffBookingPage(List.of(), 0, 20, 0, 0));
            mvc.perform(get("/api/v1/staff/customers").param("facilityId", "FAC01").header("Authorization", "Bearer " + role)
                    .header("X-User-Id", "fake")).andExpect(status().isOk());
            mvc.perform(get("/api/v1/staff/bookings").param("facilityId", "FAC01").param("day", "2026-11-26").param("status", "CONFIRMED")
                    .header("Authorization", "Bearer " + role)).andExpect(status().isOk());
            verify(customers).list("real-user", role, "FAC01", null, 0, 20);
            verify(bookings).list("real-user", role, "FAC01", "2026-11-26", "CONFIRMED", null, 0, 20);
        }
    }
    @Test void noteActorAndFacilityAreNotTakenFromBodyAndAuditWarningIsVisible() throws Exception {
        var note = new StaffNoteResponse(null, "real-user", "FAC01", "Đã liên hệ");
        when(customers.addNote(eq("real-user"), eq("STAFF"), eq("FAC01"), eq("C01"), any(), eq("127.0.0.1")))
                .thenReturn(new StaffCustomerService.NoteResult(note, false));
        mvc.perform(post("/api/v1/staff/customers/C01/notes").param("facilityId", "FAC01").header("Authorization", "Bearer STAFF")
                .header("X-Forwarded-For", "fake-ip").contentType(MediaType.APPLICATION_JSON)
                .content("{\"text\":\"Đã liên hệ\",\"by\":\"fake\",\"facilityId\":\"FAC02\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.by").value("real-user"))
                .andExpect(jsonPath("$.data.facilityId").value("FAC01"))
                .andExpect(jsonPath("$.message").value("Đã thêm ghi chú; chưa ghi đủ nhật ký Cassandra"));
        verify(customers).addNote(eq("real-user"), eq("STAFF"), eq("FAC01"), eq("C01"), eq(new StaffNoteRequest("Đã liên hệ")), eq("127.0.0.1"));
    }
    @Test void restrictionBodyCannotSetRoleNoShowCountOrAccountStatus() throws Exception {
        when(customers.restrict(eq("real-user"), eq("STAFF"), eq("FAC01"), eq("C01"), any(), eq("127.0.0.1")))
                .thenReturn(new StaffCustomerService.RestrictionResult(new StaffCustomerResponse.Restriction("FULL_PREPAY", true, true, null, 1), true, true));
        mvc.perform(patch("/api/v1/staff/customers/C01/restriction").param("facilityId", "FAC01").header("Authorization", "Bearer STAFF")
                .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":\"FULL_PREPAY\",\"expectedVersion\":0,\"role\":\"ADMIN\",\"noShowCount\":0,\"status\":\"LOCKED\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.mode").value("FULL_PREPAY"))
                .andExpect(jsonPath("$.data.role").doesNotExist());
        verify(customers).restrict(eq("real-user"), eq("STAFF"), eq("FAC01"), eq("C01"), eq(new StaffRestrictionRequest("FULL_PREPAY", 0L)), eq("127.0.0.1"));
    }
    @Test void malformedBodyVersionOrPaginationReturn400() throws Exception {
        for (String body : List.of("{broken", "{\"mode\":\"NONE\",\"expectedVersion\":0.5}", "{\"mode\":\"NONE\",\"expectedVersion\":\"0\"}")) {
            mvc.perform(patch("/api/v1/staff/customers/C01/restriction").param("facilityId", "FAC01").header("Authorization", "Bearer STAFF")
                    .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/v1/staff/bookings").header("Authorization", "Bearer STAFF").param("page", "oops")).andExpect(status().isBadRequest());
        verifyNoInteractions(customers, bookings);
    }
}
