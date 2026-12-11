package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.AuthInterceptor;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.GlobalExceptionHandler;
import com.huit.sportsbooking.dto.account.AuthResponse;
import com.huit.sportsbooking.dto.account.ProfileResponse;
import com.huit.sportsbooking.service.account.AccountService;
import com.huit.sportsbooking.service.account.ProfileService;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.catalog.CategoryService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AuthFlowTest {
    private SessionService sessions;
    private ProfileService profiles;
    private AccountService accounts;
    private CategoryService categories;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        sessions = mock(SessionService.class);
        profiles = mock(ProfileService.class);
        accounts = mock(AccountService.class);
        categories = mock(CategoryService.class);
        when(sessions.authenticate(null)).thenThrow(new AppException(ErrorCode.UNAUTHORIZED, "Missing token"));
        when(sessions.authenticate("Bearer customer")).thenReturn(new SessionService.AuthenticatedUser("customer", "CUSTOMER"));
        when(sessions.authenticate("Bearer admin")).thenReturn(new SessionService.AuthenticatedUser("admin", "ADMIN"));
        mvc = MockMvcBuilders.standaloneSetup(new ProfileApiController(profiles), new CategoryApiController(categories),
                        new AuthApiController(accounts), new OwnerProbe())
                .addInterceptors(new AuthInterceptor(sessions)).setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    void spoofedDevelopmentHeadersCannotAuthenticate() throws Exception {
        mvc.perform(get("/api/v1/me").header("X-User-Id", "victim").header("X-User-Role", "ADMIN"))
                .andExpect(status().isUnauthorized()).andExpect(header().string("WWW-Authenticate", "Bearer"));
        verifyNoInteractions(profiles);
    }

    @Test
    void roleComesFromSessionInsteadOfBrowserHeader() throws Exception {
        mvc.perform(get("/api/v1/admin/categories").header("Authorization", "Bearer customer")
                .header("X-User-Role", "ADMIN")).andExpect(status().isForbidden());
        when(categories.list(null, null)).thenReturn(List.of());
        mvc.perform(get("/api/v1/admin/categories").header("Authorization", "Bearer admin")
                .header("X-User-Role", "CUSTOMER")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    @Test
    void profileUsesOnlyVerifiedIdentity() throws Exception {
        when(profiles.get("customer")).thenReturn(new ProfileResponse("customer", "An", null, "an@gmail.com",
                "CUSTOMER", "ACTIVE", List.of(), Map.of()));
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer customer")
                .header("X-User-Id", "victim").param("userId", "victim"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value("customer"));
        verify(profiles).get("customer");
        verify(profiles, never()).get("victim");
    }

    @Test
    void publicCatalogDoesNotRequireAuthentication() throws Exception {
        when(categories.list(null, true)).thenReturn(List.of());
        mvc.perform(get("/api/v1/categories")).andExpect(status().isOk());
        verifyNoInteractions(sessions);
    }

    @Test
    void googleLoginUsesRemoteAddressInsteadOfUntrustedForwardedHeader() throws Exception {
        when(accounts.loginOrRegisterGoogle(any(), eq("127.0.0.1")))
                .thenReturn(new AuthResponse("token", "customer", "An", "", "CUSTOMER", 28800));
        mvc.perform(post("/api/v1/auth/google").header("X-Forwarded-For", "attacker-controlled")
                .contentType(MediaType.APPLICATION_JSON).content("{\"idToken\":\"google-credential\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.expiresIn").value(28800));
        verify(accounts).loginOrRegisterGoogle(any(), eq("127.0.0.1"));
        verifyNoInteractions(sessions);
    }

    @Test
    void matrixParametersCannotBypassOwnerRoleGate() throws Exception {
        for (String path : List.of("/api/v1/owner/probe", "/api/v1/owner;ignored=1/probe")) {
            mvc.perform(get(path).header("Authorization", "Bearer customer")).andExpect(status().isForbidden());
        }
        mvc.perform(get("/api/v1/owner/probe").header("Authorization", "Bearer admin")).andExpect(status().isOk());
    }

    @Test
    void logoutRevokesCurrentBearerRatherThanClientSuppliedUserId() throws Exception {
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer customer")
                .header("X-User-Id", "victim")).andExpect(status().isOk());
        verify(accounts).logout("customer", "Bearer customer", "127.0.0.1");
    }

    @RestController
    static class OwnerProbe {
        @GetMapping("/api/v1/owner/probe")
        public String get() { return "private"; }
    }
}
