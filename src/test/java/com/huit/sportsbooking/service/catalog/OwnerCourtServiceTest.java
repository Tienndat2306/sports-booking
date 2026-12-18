package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.facility.ManageCourtRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.service.account.AuditService;
import com.mongodb.client.result.UpdateResult;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OwnerCourtServiceTest {
    private OwnerFacilityService access;
    private CourtMongoRepository courts;
    private CategoryMongoRepository categories;
    private MongoTemplate mongo;
    private AuditService audit;
    private FacilityCacheInvalidator cache;
    private PlatformTransactionManager manager;
    private OwnerCourtService service;
    private FacilityDocument facility;

    @BeforeEach
    void setUp() {
        access = mock(OwnerFacilityService.class);
        courts = mock(CourtMongoRepository.class);
        categories = mock(CategoryMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        audit = mock(AuditService.class);
        cache = mock(FacilityCacheInvalidator.class);
        manager = mock(PlatformTransactionManager.class);
        when(manager.getTransaction(any())).thenAnswer(call -> new SimpleTransactionStatus());
        service = new OwnerCourtService(access, courts, categories, mongo, audit, cache, manager);
        facility = new FacilityDocument();
        facility.setId("FAC01");
        facility.setOwnerId("owner");
        facility.setStatus("ACTIVE");
        facility.setSports(List.of("BADMINTON", "FOOTBALL5"));
        when(access.requireAccess("owner", "OWNER", "FAC01")).thenReturn(facility);
        when(categories.findByTypeAndActiveTrue("SPORT")).thenReturn(List.of(category("BADMINTON"), category("FOOTBALL5")));
        when(categories.findByTypeAndActiveTrue("SURFACE")).thenReturn(List.of(category("THAM_PVC"), category("CO_NHAN_TAO")));
        when(categories.findByTypeAndActiveTrue("AMENITY")).thenReturn(List.of(category("WC")));
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(1, 1L, null));
    }

    @Test
    void createCommitsParentGuardAndCourtBeforeCacheAndAudit() {
        when(courts.insert(any(CourtDocument.class))).thenAnswer(call -> call.getArgument(0));
        when(cache.invalidate("FAC01")).thenReturn(true);
        when(audit.record(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(), anyString())).thenReturn(true);
        var result = service.create("owner", "OWNER", "FAC01", request(), "ip");
        assertEquals("FAC01", result.court().facilityId());
        assertTrue(result.court().id().startsWith("COURT-"));
        assertEquals("THAM_PVC", result.court().attributes().get("floor"));
        assertEquals(List.of("WC"), result.court().amenities());
        var order = inOrder(mongo, courts, manager, cache, audit);
        order.verify(mongo).updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class));
        order.verify(courts).insert(any(CourtDocument.class));
        order.verify(manager).commit(any());
        order.verify(cache).invalidate("FAC01");
        order.verify(audit).record(eq("owner"), eq("OWNER"), eq("DATA_CHANGE"), eq("COURT"), anyString(), eq("COURT_CREATED"), eq("ip"));
        assertTrue(result.auditRecorded());
    }

    @Test
    void createRollsBackWhenFacilitySnapshotChanged() {
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(0, 0L, null));
        assertEquals(ErrorCode.FACILITY_CHANGED, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", request(), "ip")).getErrorCode());
        verify(manager).rollback(any());
        verify(courts, never()).insert(any(CourtDocument.class));
        verifyNoInteractions(cache, audit);
    }

    @Test
    void updateOnlyEditableFieldsAndReturnsWarningsAfterCommit() {
        CourtDocument current = court("FAC01", "ACTIVE");
        when(courts.findById("COURT01")).thenReturn(Optional.of(current));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(CourtDocument.class)))
                .thenReturn(current);
        var result = service.update("owner", "OWNER", "FAC01", "COURT01", request(), "ip");
        assertFalse(result.cacheCleared());
        assertFalse(result.auditRecorded());
        ArgumentCaptor<Update> updates = ArgumentCaptor.forClass(Update.class);
        verify(mongo).findAndModify(any(Query.class), updates.capture(), any(FindAndModifyOptions.class), eq(CourtDocument.class));
        assertEquals(java.util.Set.of("name", "status", "maxPlayers", "attributes", "amenities"),
                ((Map<?, ?>) updates.getValue().getUpdateObject().get("$set")).keySet());
        assertEquals(Map.of("catalogVersion", 1L), updates.getValue().getUpdateObject().get("$inc"));
        verify(manager).commit(any());
        verify(courts, never()).save(any());
    }

    @Test
    void staleCourtRollsBackParentGuardAndSkipsSideEffects() {
        when(courts.findById("COURT01")).thenReturn(Optional.of(court("FAC01", "ACTIVE")));
        assertEquals(ErrorCode.COURT_CHANGED, assertThrows(AppException.class,
                () -> service.update("owner", "OWNER", "FAC01", "COURT01", request(), "ip")).getErrorCode());
        verify(manager).rollback(any());
        verify(manager, never()).commit(any());
        verifyNoInteractions(cache, audit);
    }

    @Test
    void cannotSelectForeignCourtByForgingOwnedParentPath() {
        when(courts.findById("COURT01")).thenReturn(Optional.of(court("FAC02", "ACTIVE")));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.get("owner", "OWNER", "FAC01", "COURT01")).getErrorCode());
        assertThrows(AppException.class, () -> service.update("owner", "OWNER", "FAC01", "COURT01", request(), "ip"));
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void ownershipFailureStopsListingAndWritingBeforeCourtAccess() {
        when(access.requireAccess("other", "OWNER", "FAC01")).thenThrow(new AppException(ErrorCode.FORBIDDEN, "Not owner"));
        assertThrows(AppException.class, () -> service.list("other", "OWNER", "FAC01", null, null, null, 0, 20));
        assertThrows(AppException.class, () -> service.create("other", "OWNER", "FAC01", request(), "ip"));
        verifyNoInteractions(courts, mongo, audit, cache);
    }

    @Test
    void rejectsInactiveParentAndDirectMaintenanceWrites() {
        facility.setStatus("INACTIVE");
        assertEquals(ErrorCode.FACILITY_INACTIVE, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", request(), "ip")).getErrorCode());
        facility.setStatus("ACTIVE");
        when(courts.findById("COURT01")).thenReturn(Optional.of(court("FAC01", "MAINTENANCE")));
        assertEquals(ErrorCode.COURT_UNDER_MAINTENANCE, assertThrows(AppException.class,
                () -> service.update("owner", "OWNER", "FAC01", "COURT01", request(), "ip")).getErrorCode());
        var r = request();
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class, () -> service.create("owner", "OWNER", "FAC01",
                new ManageCourtRequest(r.sportCode(), r.name(), "MAINTENANCE", r.maxPlayers(), r.attributes(), r.amenities()), "ip")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void cannotChangeEstablishedCourtSport() {
        when(courts.findById("COURT01")).thenReturn(Optional.of(court("FAC01", "ACTIVE")));
        var r = request();
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class, () -> service.update("owner", "OWNER", "FAC01", "COURT01",
                new ManageCourtRequest("FOOTBALL5", r.name(), r.status(), r.maxPlayers(), r.attributes(), r.amenities()), "ip")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void listAlwaysScopesFacilityAndPaginatesInMongo() {
        when(mongo.find(any(Query.class), eq(CourtDocument.class))).thenReturn(List.of());
        when(mongo.count(any(Query.class), eq(CourtDocument.class))).thenReturn(21L);
        var page = service.list("owner", "OWNER", "FAC01", ".*", " badminton ", "active", 1, 20);
        assertEquals(2, page.totalPages());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).find(query.capture(), eq(CourtDocument.class));
        String filter = query.getValue().getQueryObject().toString();
        assertTrue(filter.contains("facilityId=FAC01"));
        assertTrue(filter.contains("sportCode=BADMINTON"));
        assertTrue(filter.contains("\\Q.*\\E"));
        assertEquals(20, query.getValue().getSkip());
        assertEquals(20, query.getValue().getLimit());
    }

    @Test
    void rejectsCapacityUnknownTaxonomyAndUnsafeAttributes() {
        var r = request();
        for (ManageCourtRequest bad : List.of(
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 0, r.attributes(), r.amenities()),
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 101, r.attributes(), r.amenities()),
                new ManageCourtRequest("VOLLEYBALL", r.name(), r.status(), 4, r.attributes(), r.amenities()),
                new ManageCourtRequest(r.sportCode(), " ", r.status(), 4, r.attributes(), r.amenities()),
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 4, Map.of("surface", "UNKNOWN"), r.amenities()),
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 4, Map.of("floor", "THAM_PVC", "surface", "CO_NHAN_TAO"), r.amenities()),
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 4, Map.of("floor", "THAM_PVC", "$set", true), r.amenities()),
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 4, Map.of("floor", "THAM_PVC", "nested", Map.of("x", true)), r.amenities()),
                new ManageCourtRequest(r.sportCode(), r.name(), r.status(), 4, r.attributes(), List.of("UNKNOWN")))) {
            assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                    () -> service.create("owner", "OWNER", "FAC01", bad, "ip")).getErrorCode());
        }
        verifyNoInteractions(mongo, cache, audit);
        verify(courts, never()).insert(any(CourtDocument.class));
    }

    @Test
    void footballCourtRejectsCoveredAndNoLightingAndForcesDefaults() {
        when(courts.insert(any(CourtDocument.class))).thenAnswer(call -> call.getArgument(0));
        when(cache.invalidate("FAC01")).thenReturn(true);
        when(audit.record(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(), anyString())).thenReturn(true);

        var coveredFootball = new ManageCourtRequest("FOOTBALL5", "Sân bóng đá 3", "ACTIVE", 10,
                Map.of("surface", "CO_NHAN_TAO", "covered", true, "lighting", true), List.of("WC"));
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", coveredFootball, "ip")).getErrorCode());

        var darkFootball = new ManageCourtRequest("FOOTBALL5", "Sân bóng đá 3", "ACTIVE", 10,
                Map.of("surface", "CO_NHAN_TAO", "covered", false, "lighting", false), List.of("WC"));
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", darkFootball, "ip")).getErrorCode());

        var validFootball = new ManageCourtRequest("FOOTBALL5", "Sân bóng đá 3", "ACTIVE", 10,
                Map.of("surface", "CO_NHAN_TAO"), List.of("WC"));
        var res = service.create("owner", "OWNER", "FAC01", validFootball, "ip");
        assertEquals(false, res.court().attributes().get("covered"));
        assertEquals(true, res.court().attributes().get("lighting"));
    }

    private ManageCourtRequest request() {
        return new ManageCourtRequest(" badminton ", " Sân cầu lông ", "ACTIVE", 4,
                Map.of("floor", " tham_pvc ", "indoor", true), List.of("wc", "WC"));
    }
    private CourtDocument court(String facilityId, String status) {
        CourtDocument court = new CourtDocument();
        court.setId("COURT01");
        court.setFacilityId(facilityId);
        court.setSportCode("BADMINTON");
        court.setStatus(status);
        return court;
    }
    private CategoryDocument category(String code) {
        CategoryDocument category = new CategoryDocument();
        category.setCode(code);
        return category;
    }
}
