package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.GlobalExceptionHandler;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.service.account.SessionService.AuthenticatedUser;
import com.huit.sportsbooking.dto.category.CategoryRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.service.catalog.CategoryService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class CategoryApiControllerTest {
    private CategoryService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = mock(CategoryService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CategoryApiController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    void publicEndpointOnlyRequestsActiveCategories() throws Exception {
        when(service.list("SPORT", true)).thenReturn(List.of());
        mvc.perform(get("/api/v1/categories").param("type", "SPORT"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data").isArray());
        verify(service).list("SPORT", true);
    }

    @Test
    void nonAdminCannotReadOrWriteAdminCategories() throws Exception {
        mvc.perform(get("/api/v1/admin/categories").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("customer", "CUSTOMER")))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
        String body = "{\"type\":\"SPORT\",\"code\":\"BADMINTON\",\"name\":\"Cầu lông\",\"active\":true}";
        mvc.perform(post("/api/v1/admin/categories").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("owner", "OWNER"))
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        mvc.perform(put("/api/v1/admin/categories/SPORT:BADMINTON").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("staff", "STAFF"))
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        verifyNoInteractions(service);
    }

    @Test
    void adminCanFilterInactiveCategories() throws Exception {
        when(service.list(null, false)).thenReturn(List.of());
        mvc.perform(get("/api/v1/admin/categories").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("admin", "ADMIN")).param("active", "false"))
                .andExpect(status().isOk());
        verify(service).list(null, false);
    }

    @Test
    void adminCanCreateAndUpdateCategoryWithColonInId() throws Exception {
        CategoryDocument category = new CategoryDocument();
        category.setId("AMENITY:WIFI");
        category.setName("Wi-Fi");
        when(service.create(any(CategoryRequest.class))).thenReturn(category);
        when(service.update(eq("AMENITY:WIFI"), any(CategoryRequest.class))).thenReturn(category);
        String body = "{\"type\":\"AMENITY\",\"code\":\"WIFI\",\"name\":\"Wi-Fi\",\"active\":true,\"meta\":{}}";
        mvc.perform(post("/api/v1/admin/categories").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("admin", "ADMIN"))
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value("AMENITY:WIFI"));
        mvc.perform(put("/api/v1/admin/categories/AMENITY:WIFI").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("admin", "ADMIN"))
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.name").value("Wi-Fi"));
        verify(service).update(eq("AMENITY:WIFI"), any(CategoryRequest.class));
    }

    @Test
    void invalidBooleanFilterAndMalformedJsonReturnBadRequest() throws Exception {
        mvc.perform(get("/api/v1/admin/categories").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("admin", "ADMIN")).param("active", "oops"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        mvc.perform(post("/api/v1/admin/categories").requestAttr(UserContext.AUTHENTICATED_USER, new AuthenticatedUser("admin", "ADMIN"))
                .contentType(MediaType.APPLICATION_JSON).content("{broken"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(service);
    }
}
