package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.category.CategoryRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DuplicateKeyException;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class CategoryServiceTest {
    private CategoryMongoRepository repository;
    private CategoryService service;

    @BeforeEach
    void setUp() {
        repository = mock(CategoryMongoRepository.class);
        service = new CategoryService(repository);
    }

    @Test
    void concurrentDuplicateIsReportedAsConflictInsteadOfOverwriting() {
        when(repository.insert(any(CategoryDocument.class))).thenThrow(new DuplicateKeyException("duplicate"));
        AppException error = assertThrows(AppException.class,
                () -> service.create(request("SPORT", "BADMINTON", true, Map.of())));
        assertEquals(ErrorCode.CATEGORY_ALREADY_EXISTS, error.getErrorCode());
        verify(repository, never()).save(any());
    }

    @Test
    void normalizesIdentifiersAndPreservesMetadata() {
        when(repository.insert(any(CategoryDocument.class))).thenAnswer(call -> call.getArgument(0));
        CategoryDocument result = service.create(request(" sport ", " badminton ", true, Map.of("maxPlayers", 4)));
        assertEquals("SPORT:BADMINTON", result.getId());
        assertEquals(4, result.getMeta().get("maxPlayers"));
    }

    @Test
    void holidayRequiresRealCalendarDate() {
        for (Map<String, Object> meta : List.<Map<String, Object>>of(Map.of(), Map.of("date", "2026-02-30"), Map.of("date", 20261126))) {
            assertThrows(AppException.class, () -> service.create(request("HOLIDAY", "TET", true, meta)));
        }
        verifyNoInteractions(repository);
    }

    @Test
    void acceptsHolidayAndExistingSlotTemplate() {
        when(repository.insert(any(CategoryDocument.class))).thenAnswer(call -> call.getArgument(0));
        assertEquals("2026-01-01", service.create(request("HOLIDAY", "NEW_YEAR", true,
                Map.of("date", "2026-01-01"))).getMeta().get("date"));
        assertEquals("SLOT_TEMPLATE", service.create(request("SLOT_TEMPLATE", "DEFAULT_60M", true,
                Map.of("minutes", 60))).getType());
    }

    @Test
    void rejectsInvalidFieldsBeforeWriting() {
        for (CategoryRequest request : List.of(request("UNKNOWN", "CODE", true, Map.of()),
                request("SPORT", "bad/code", true, Map.of()), request("SPORT", "CODE", null, Map.of()),
                new CategoryRequest("SPORT", "CODE", " ", true, Map.of()))) {
            assertThrows(AppException.class, () -> service.create(request));
        }
        verifyNoInteractions(repository);
    }

    @Test
    void updateCannotMoveIdentityAndMissingIdIsNotFound() {
        CategoryDocument existing = category("SPORT", "BADMINTON", true);
        when(repository.findById(existing.getId())).thenReturn(Optional.of(existing));
        assertThrows(AppException.class, () -> service.update(existing.getId(), request("SURFACE", "PVC", true, Map.of())));
        when(repository.findById("missing")).thenReturn(Optional.empty());
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.update("missing", request("SPORT", "BADMINTON", true, Map.of()))).getErrorCode());
        verify(repository, never()).save(any());
    }

    @Test
    void deactivationPreservesIdentityAndMetadata() {
        CategoryDocument existing = category("SLOT_TEMPLATE", "DEFAULT_60M", true);
        when(repository.findById(existing.getId())).thenReturn(Optional.of(existing));
        when(repository.save(any(CategoryDocument.class))).thenAnswer(call -> call.getArgument(0));
        CategoryDocument updated = service.update(existing.getId(), request("SLOT_TEMPLATE", "DEFAULT_60M", false,
                Map.of("minutes", 60)));
        assertEquals(existing.getId(), updated.getId());
        assertFalse(updated.isActive());
        assertEquals(60, updated.getMeta().get("minutes"));
    }

    @Test
    void filtersActiveCategoriesAndSortsByCode() {
        CategoryDocument active = category("SPORT", "BADMINTON", true);
        when(repository.findAll()).thenReturn(List.of(category("SPORT", "FOOTBALL5", false), active,
                category("AMENITY", "WIFI", true)));
        assertEquals(List.of(active), service.list(" sport ", true));
        assertEquals(3, service.list(null, null).size());
        assertEquals("AMENITY", service.list(null, null).getFirst().getType());
    }

    private CategoryRequest request(String type, String code, Boolean active, Map<String, Object> meta) {
        return new CategoryRequest(type, code, "Tên danh mục", active, meta);
    }

    private CategoryDocument category(String type, String code, boolean active) {
        CategoryDocument c = new CategoryDocument();
        c.setId(type + ":" + code);
        c.setType(type);
        c.setCode(code);
        c.setActive(active);
        return c;
    }
}
