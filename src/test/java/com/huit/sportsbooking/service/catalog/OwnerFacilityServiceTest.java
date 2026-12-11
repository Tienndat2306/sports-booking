package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.facility.ManageFacilityRequest;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.*;
import com.huit.sportsbooking.service.account.AuditService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OwnerFacilityServiceTest {
    private FacilityMongoRepository facilities;
    private UserMongoRepository users;
    private CategoryMongoRepository categories;
    private CourtMongoRepository courts;
    private MongoTemplate mongo;
    private AuditService audit;
    private FacilityCacheInvalidator cache;
    private OwnerFacilityService service;

    @BeforeEach
    void setUp() {
        facilities = mock(FacilityMongoRepository.class);
        users = mock(UserMongoRepository.class);
        categories = mock(CategoryMongoRepository.class);
        courts = mock(CourtMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        audit = mock(AuditService.class);
        cache = mock(FacilityCacheInvalidator.class);
        service = new OwnerFacilityService(facilities, users, categories, courts, mongo, audit, cache);
        CategoryDocument sport = new CategoryDocument();
        sport.setCode("BADMINTON");
        when(categories.findByTypeAndActiveTrue("SPORT")).thenReturn(List.of(sport));
    }

    @Test
    void ownerListIsRestrictedInDatabaseAndAdminCanSeeAll() {
        when(mongo.find(any(Query.class), eq(FacilityDocument.class))).thenReturn(List.of());
        when(mongo.count(any(Query.class), eq(FacilityDocument.class))).thenReturn(21L);
        var page = service.list("owner", "OWNER", null, " active ", 1, 20);
        assertEquals(2, page.totalPages());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).find(query.capture(), eq(FacilityDocument.class));
        assertTrue(query.getValue().getQueryObject().toJson().contains("\"ownerId\": \"owner\""));
        assertTrue(query.getValue().getQueryObject().toJson().contains("ACTIVE"));
        assertEquals(20, query.getValue().getSkip());
        clearInvocations(mongo);
        service.list("admin", "ADMIN", null, null, 0, 20);
        verify(mongo).find(query.capture(), eq(FacilityDocument.class));
        assertFalse(query.getValue().getQueryObject().toJson().contains("ownerId"));
    }

    @Test
    void ownerCreatesOwnFacilityUsingVerifiedIdentityAndGeoJsonLongitudeFirst() {
        UserDocument owner = new UserDocument();
        owner.setRole("OWNER");
        owner.setStatus("ACTIVE");
        when(users.findById("owner")).thenReturn(Optional.of(owner));
        when(facilities.insert(any(FacilityDocument.class))).thenAnswer(call -> call.getArgument(0));
        var result = service.create("owner", "OWNER", request(null), "ip");
        assertEquals("owner", result.facility().ownerId());
        assertTrue(result.facility().id().startsWith("FAC-"));
        ArgumentCaptor<FacilityDocument> inserted = ArgumentCaptor.forClass(FacilityDocument.class);
        verify(facilities).insert(inserted.capture());
        assertEquals(106.6, inserted.getValue().getLocation().getX());
        assertEquals(10.8, inserted.getValue().getLocation().getY());
        assertEquals("Sân mới", inserted.getValue().getName());
        verify(audit).record(eq("owner"), eq("OWNER"), eq("DATA_CHANGE"), eq("FACILITY"), anyString(), eq("FACILITY_CREATED"), eq("ip"));
    }

    @Test
    void ownerCannotCreateForSomeoneElseAndAdminRequiresActiveOwner() {
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", request("someone-else"), "ip")).getErrorCode());
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> service.create("admin", "ADMIN", request(null), "ip")).getErrorCode());
        UserDocument staff = new UserDocument();
        staff.setRole("STAFF");
        staff.setStatus("ACTIVE");
        when(users.findById("staff")).thenReturn(Optional.of(staff));
        assertThrows(AppException.class, () -> service.create("admin", "ADMIN", request("staff"), "ip"));
        verify(facilities, never()).insert(any(FacilityDocument.class));
    }

    @Test
    void cannotReadOrModifyAnotherOwnersFacilityButAdminCanReadIt() {
        when(facilities.findById("FAC01")).thenReturn(Optional.of(facility("other-owner")));
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.get("owner", "OWNER", "FAC01")).getErrorCode());
        assertThrows(AppException.class, () -> service.update("owner", "OWNER", "FAC01", request(null), "ip"));
        assertEquals("other-owner", service.get("admin", "ADMIN", "FAC01").ownerId());
        assertThrows(AppException.class, () -> service.list("staff", "STAFF", null, null, 0, 20));
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void updatePreservesOwnerAndUnrelatedFieldsAndReportsCacheOrAuditFailure() {
        when(facilities.findById("FAC01")).thenReturn(Optional.of(facility("owner")));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(FacilityDocument.class)))
                .thenReturn(facility("owner"));
        var result = service.update("owner", "OWNER", "FAC01", request(null), "ip");
        assertFalse(result.auditRecorded());
        assertFalse(result.cacheCleared());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        ArgumentCaptor<Update> changes = ArgumentCaptor.forClass(Update.class);
        var order = inOrder(mongo, cache, audit);
        order.verify(mongo).findAndModify(query.capture(), changes.capture(), any(FindAndModifyOptions.class), eq(FacilityDocument.class));
        order.verify(cache).invalidate("FAC01");
        order.verify(audit).record("owner", "OWNER", "DATA_CHANGE", "FACILITY", "FAC01", "FACILITY_UPDATED", "ip");
        Map<?, ?> fields = (Map<?, ?>) changes.getValue().getUpdateObject().get("$set");
        assertEquals(java.util.Set.of("name", "address", "location", "hours", "sports", "status"), fields.keySet());
        assertEquals(Map.of("catalogVersion", 1L), changes.getValue().getUpdateObject().get("$inc"));
        assertTrue(query.getValue().getQueryObject().toJson().contains("ownerId"));
        assertTrue(query.getValue().getQueryObject().toJson().contains("$exists"));
        verify(facilities, never()).save(any());
    }

    @Test
    void cannotTransferOwnerOrRemoveSportWithActiveCourts() {
        when(facilities.findById("FAC01")).thenReturn(Optional.of(facility("owner")));
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> service.update("admin", "ADMIN", "FAC01", request("new-owner"), "ip")).getErrorCode());
        CourtDocument court = new CourtDocument();
        court.setSportCode("FOOTBALL5");
        when(courts.findByFacilityIdAndStatus("FAC01", "ACTIVE")).thenReturn(List.of(court));
        assertEquals(ErrorCode.FACILITY_HAS_ACTIVE_COURTS, assertThrows(AppException.class,
                () -> service.update("owner", "OWNER", "FAC01", request(null), "ip")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void rejectsBadCoordinatesTimeAndUnknownSportsBeforeAnyWrite() {
        var r = request(null);
        for (var bad : List.of(
                new ManageFacilityRequest("", r.address(), r.longitude(), r.latitude(), r.hours(), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), null, r.longitude(), r.latitude(), r.hours(), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), 181.0, r.latitude(), r.hours(), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), Double.NaN, r.hours(), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), 91.0, r.hours(), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), r.latitude(), new ManageFacilityRequest.Hours("22:00", "05:00", 60), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), r.latitude(), new ManageFacilityRequest.Hours("05:30", "22:00", 60), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), r.latitude(), new ManageFacilityRequest.Hours("05:00", "22:00", 30), r.sports(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), r.latitude(), r.hours(), List.of("UNKNOWN"), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), r.latitude(), r.hours(), List.of(), r.status(), null),
                new ManageFacilityRequest(r.name(), r.address(), r.longitude(), r.latitude(), r.hours(), r.sports(), "DELETED", null))) {
            assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                    () -> service.create("owner", "OWNER", bad, "ip")).getErrorCode());
        }
        verify(facilities, never()).insert(any(FacilityDocument.class));
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void missingAndConcurrentChangesDoNotWriteAuditOrClearCache() {
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.get("owner", "OWNER", "FAC01")).getErrorCode());
        when(facilities.findById("FAC01")).thenReturn(Optional.of(facility("owner")));
        assertEquals(ErrorCode.FACILITY_CHANGED, assertThrows(AppException.class,
                () -> service.update("owner", "OWNER", "FAC01", request(null), "ip")).getErrorCode());
        verifyNoInteractions(cache, audit);
    }

    @Test
    void invalidPaginationOrStatusIsRejectedBeforeDatabaseLookup() {
        assertThrows(AppException.class, () -> service.list("owner", "OWNER", null, null, -1, 20));
        assertThrows(AppException.class, () -> service.list("owner", "OWNER", null, null, 0, 101));
        assertThrows(AppException.class, () -> service.list("owner", "OWNER", null, "UNKNOWN", 0, 20));
        verifyNoInteractions(mongo);
    }

    private ManageFacilityRequest request(String ownerId) {
        return new ManageFacilityRequest(" Sân mới ", new ManageFacilityRequest.Address("140 Lê Trọng Tấn", "Tân Phú", "TP.HCM"),
                106.6, 10.8, new ManageFacilityRequest.Hours("05:00", "22:00", 60), List.of("BADMINTON"), "ACTIVE", ownerId);
    }

    private FacilityDocument facility(String ownerId) {
        FacilityDocument f = new FacilityDocument();
        f.setId("FAC01");
        f.setOwnerId(ownerId);
        f.setStatus("ACTIVE");
        f.setSports(List.of("BADMINTON"));
        return f;
    }
}
