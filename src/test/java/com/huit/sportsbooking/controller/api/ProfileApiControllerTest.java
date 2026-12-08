package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.GlobalExceptionHandler;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.service.account.SessionService.AuthenticatedUser;
import com.huit.sportsbooking.dto.account.ProfileResponse;
import com.huit.sportsbooking.dto.account.UpdateProfileRequest;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.service.account.ProfileService;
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

class ProfileApiControllerTest {
    private ProfileService service;
    private MockMvc mvc;
    private ProfileResponse response;
    private static final String BODY = """
            {"fullName":"An","phone":"0901000001","favoriteSports":["BADMINTON"],"skillLevels":{"BADMINTON":3}}
            """;

    @BeforeEach
    void setUp() {
        service = mock(ProfileService.class);
        mvc = MockMvcBuilders.standaloneSetup(new ProfileApiController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        UserDocument user = new UserDocument();
        user.setId("current-user");
        user.setFullName("An");
        user.setRole("CUSTOMER");
        user.setStatus("ACTIVE");
        user.setPasswordHash("secret-hash");
        user.setNotes(List.of(new UserDocument.Note(null, "staff", "internal note")));
        user.setProfile(new UserDocument.Profile(List.of("BADMINTON"), Map.of("BADMINTON", 3)));
        response = ProfileResponse.from(user);
    }

    @Test
    void missingIdentityNeverFallsBackToSampleCustomer() throws Exception {
        for (String path : List.of("/api/v1/me", "/api/v1/auth/me")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
        }
        mvc.perform(put("/api/v1/me").header("X-User-Id", " ")
                .contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test
    void bothReadRoutesReturnOnlySafeProfileFields() throws Exception {
        when(service.get("current-user")).thenReturn(response);
        for (String path : List.of("/api/v1/me", "/api/v1/auth/me")) {
            mvc.perform(get(path).requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("current-user", "CUSTOMER")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value("current-user"))
                    .andExpect(jsonPath("$.data.favoriteSports[0]").value("BADMINTON"))
                    .andExpect(jsonPath("$.data.skillLevels.BADMINTON").value(3))
                    .andExpect(jsonPath("$.data.passwordHash").doesNotExist())
                    .andExpect(jsonPath("$.data.notes").doesNotExist())
                    .andExpect(jsonPath("$.data.bookingRestriction").doesNotExist());
        }
    }

    @Test
    void updateUsesCurrentIdentityAndIgnoresAdministrativeFields() throws Exception {
        when(service.update(eq("current-user"), any())).thenReturn(new ProfileService.UpdateResult(response, true));
        String maliciousBody = BODY.trim().replaceFirst("\\{", "{\"id\":\"victim\",\"role\":\"ADMIN\",\"status\":\"ACTIVE\",");
        mvc.perform(put("/api/v1/me").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("current-user", "CUSTOMER")).param("userId", "victim")
                .contentType(MediaType.APPLICATION_JSON).content(maliciousBody))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.role").value("CUSTOMER"));
        verify(service).update(eq("current-user"), eq(new UpdateProfileRequest("An", "0901000001",
                List.of("BADMINTON"), Map.of("BADMINTON", 3))));
    }

    @Test
    void reportsSavedProfileWhenRedisEventWasNotPublished() throws Exception {
        when(service.update(eq("current-user"), any())).thenReturn(new ProfileService.UpdateResult(response, false));
        mvc.perform(put("/api/v1/me").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("current-user", "CUSTOMER"))
                .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk()).andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.message").value("Đã lưu hồ sơ vào MongoDB; chưa gửi được sự kiện đồng bộ Neo4j"));
    }

    @Test
    void malformedJsonOrNonIntegerLevelsReturnBadRequest() throws Exception {
        for (String body : List.of("{broken", BODY.replace(":3", ":2.5"), BODY.replace(":3", ":\"3\""),
                BODY.replace(":3", ":true"))) {
            mvc.perform(put("/api/v1/me").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("current-user", "CUSTOMER"))
                    .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        verifyNoInteractions(service);
    }
}
