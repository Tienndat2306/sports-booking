package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.AuthInterceptor;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.GlobalExceptionHandler;
import com.huit.sportsbooking.dto.account.AdminUserPage;
import com.huit.sportsbooking.dto.account.AdminUserResponse;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.service.account.AdminUserService;
import com.huit.sportsbooking.service.account.SessionService;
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

class AdminUserApiControllerTest {
    private AdminUserService service;
    private MockMvc mvc;
    private AdminUserResponse user;

    @BeforeEach
    void setUp() {
        service = mock(AdminUserService.class);
        SessionService sessions = mock(SessionService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing session"));
        when(sessions.authenticate("Bearer admin")).thenReturn(new SessionService.AuthenticatedUser("real-admin", "ADMIN"));
        for (String role : List.of("CUSTOMER", "STAFF", "OWNER")) {
            when(sessions.authenticate("Bearer " + role)).thenReturn(new SessionService.AuthenticatedUser("user", role));
        }
        mvc = MockMvcBuilders.standaloneSetup(new AdminUserApiController(service))
                .addInterceptors(new AuthInterceptor(sessions)).setControllerAdvice(new GlobalExceptionHandler()).build();
        UserDocument document = new UserDocument();
        document.setId("target");
        document.setRole("CUSTOMER");
        document.setStatus("ACTIVE");
        document.setPasswordHash("secret");
        document.setGoogleSubject("private-google-id");
        document.setAuthVersion(2);
        user = AdminUserResponse.from(document);
    }

    @Test
    void onlyVerifiedAdminCanListOrMutate() throws Exception {
        mvc.perform(get("/api/v1/admin/users").header("X-User-Role", "ADMIN")).andExpect(status().isUnauthorized());
        for (String role : List.of("CUSTOMER", "STAFF", "OWNER")) {
            mvc.perform(get("/api/v1/admin/users").header("Authorization", "Bearer " + role))
                    .andExpect(status().isForbidden());
            mvc.perform(patch("/api/v1/admin/users/target/status").header("Authorization", "Bearer " + role)
                    .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"LOCKED\"}"))
                    .andExpect(status().isForbidden());
            mvc.perform(patch("/api/v1/admin/users/target/role").header("Authorization", "Bearer " + role)
                    .contentType(MediaType.APPLICATION_JSON).content("{\"role\":\"ADMIN\"}"))
                    .andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test
    void listReturnsSafeDtoAndPaginationDefaults() throws Exception {
        when(service.list(null, null, null, 0, 20)).thenReturn(new AdminUserPage(List.of(user), 0, 20, 1, 1));
        mvc.perform(get("/api/v1/admin/users").header("Authorization", "Bearer admin"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].id").value("target"))
                .andExpect(jsonPath("$.data.page").value(0)).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.items[0].passwordHash").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].googleSubject").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].authVersion").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].notes").doesNotExist());
    }

    @Test
    void nonIntegerPaginationAndMalformedJsonReturn400() throws Exception {
        mvc.perform(get("/api/v1/admin/users").header("Authorization", "Bearer admin").param("page", "oops"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        mvc.perform(patch("/api/v1/admin/users/target/role").header("Authorization", "Bearer admin")
                .contentType(MediaType.APPLICATION_JSON).content("{broken"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(service);
    }

    @Test
    void mutationUsesActorAndIpFromVerifiedRequestAndOnlyPatchField() throws Exception {
        when(service.changeRole("real-admin", "target", "STAFF", "127.0.0.1"))
                .thenReturn(new AdminUserService.ChangeResult(user, true, true));
        mvc.perform(patch("/api/v1/admin/users/target/role").header("Authorization", "Bearer admin")
                .header("X-User-Id", "fake-admin").header("X-Forwarded-For", "fake-ip")
                .contentType(MediaType.APPLICATION_JSON).content("{\"role\":\"STAFF\",\"status\":\"LOCKED\",\"authVersion\":0}"))
                .andExpect(status().isOk());
        verify(service).changeRole("real-admin", "target", "STAFF", "127.0.0.1");
        verify(service, never()).changeStatus(any(), any(), any(), any());
    }

    @Test
    void successfulMutationReportsAuditFailureWithoutPretendingRollback() throws Exception {
        when(service.changeStatus("real-admin", "target", "LOCKED", "127.0.0.1"))
                .thenReturn(new AdminUserService.ChangeResult(user, false, true));
        mvc.perform(patch("/api/v1/admin/users/target/status").header("Authorization", "Bearer admin")
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"LOCKED\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.message").value("Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ; chưa ghi đủ nhật ký Cassandra"));
    }
}
