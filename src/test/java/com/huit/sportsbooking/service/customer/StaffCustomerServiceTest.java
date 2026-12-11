package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.staff.*;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.service.account.AuditService;
import org.bson.Document;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.*;
import org.springframework.data.mongodb.core.aggregation.*;
import org.springframework.data.mongodb.core.query.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class StaffCustomerServiceTest {
    private StaffFacilityAccess access;
    private UserMongoRepository users;
    private MongoTemplate mongo;
    private AuditService audit;
    private StaffCustomerService service;
    private UserDocument customer;
    @BeforeEach void setUp() {
        access = mock(StaffFacilityAccess.class); users = mock(UserMongoRepository.class);
        mongo = mock(MongoTemplate.class); audit = mock(AuditService.class);
        service = new StaffCustomerService(access, users, mongo, audit);
        customer = new UserDocument(); customer.setId("customer"); customer.setRole("CUSTOMER"); customer.setStatus("ACTIVE");
        customer.setPasswordHash("secret"); customer.setGoogleSubject("private"); customer.setNoShowCount(3);
        when(users.findById("customer")).thenReturn(Optional.of(customer));
        when(mongo.exists(any(Query.class), eq(BookingDocument.class))).thenReturn(true);
    }
    @Test void membershipIsRequiredEvenForKnownCustomerId() {
        when(mongo.exists(any(Query.class), eq(BookingDocument.class))).thenReturn(false);
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.get("staff", "STAFF", "FAC01", "customer")).getErrorCode());
        assertThrows(AppException.class, () -> service.addNote("staff", "STAFF", "FAC01", "customer", new StaffNoteRequest("note"), "ip"));
        verify(mongo, never()).findAndModify(any(Query.class), any(UpdateDefinition.class), any(FindAndModifyOptions.class), eq(UserDocument.class));
        verifyNoInteractions(audit);
    }
    @Test void listHasScopedBookingLookupBeforeFacetAndWhitelistedFields() {
        Document row = new Document("_id", "customer").append("fullName", "An").append("noShowCount", 3);
        Document facet = new Document("items", List.of(row)).append("total", List.of(new Document("value", 1)));
        when(mongo.aggregate(any(Aggregation.class), eq("users"), eq(Document.class))).thenReturn(new AggregationResults<>(List.of(facet), new Document()));
        var page = service.list("staff", "STAFF", "FAC01", ".*", 0, 20);
        assertEquals(1, page.totalElements()); assertEquals(3, page.items().getFirst().noShowCount());
        ArgumentCaptor<Aggregation> pipeline = ArgumentCaptor.forClass(Aggregation.class);
        verify(mongo).aggregate(pipeline.capture(), eq("users"), eq(Document.class));
        List<Document> stages = pipeline.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT);
        assertTrue(stages.getFirst().toString().contains("\\Q.*\\E"));
        assertEquals("bookings", stages.get(1).get("$lookup", Document.class).getString("from"));
        assertTrue(stages.get(1).toString().contains("FAC01"));
        assertTrue(stages.get(2).toString().contains("_scopeBookings.0"));
        assertTrue(stages.getLast().containsKey("$facet"));
        assertFalse(stages.getLast().toString().contains("passwordHash"));
    }
    @Test void noteIsAppendedAsLiteralWithServerIdentityAndScope() {
        when(mongo.findAndModify(any(Query.class), any(AggregationUpdate.class), any(FindAndModifyOptions.class), eq(UserDocument.class))).thenReturn(customer);
        var result = service.addNote("staff", "STAFF", "FAC01", "customer", new StaffNoteRequest(" $passwordHash "), "ip");
        assertEquals("$passwordHash", result.note().text()); assertEquals("FAC01", result.note().facilityId());
        assertEquals("staff", result.note().by()); assertNotNull(result.note().at());
        ArgumentCaptor<AggregationUpdate> updates = ArgumentCaptor.forClass(AggregationUpdate.class);
        verify(mongo).findAndModify(any(Query.class), updates.capture(), any(FindAndModifyOptions.class), eq(UserDocument.class));
        String update = updates.getValue().getUpdateObject().toString();
        assertTrue(update.contains("$literal")); assertTrue(update.contains("$concatArrays"));
        verify(audit).record("staff", "STAFF", "DATA_CHANGE", "USER", "customer", "STAFF_NOTE_ADDED facilityId=FAC01", "ip");
        verify(users, never()).save(any());
    }
    @Test void notesAreFilteredByFacilityAndOnlyAdminSeesUnscopedLegacyNotes() {
        Document output = new Document("items", List.of()).append("totalElements", 0);
        when(mongo.aggregate(any(Aggregation.class), eq("users"), eq(Document.class))).thenReturn(new AggregationResults<>(List.of(output), new Document()));
        service.notes("staff", "STAFF", "FAC01", "customer", 20);
        service.notes("admin", "ADMIN", "FAC01", "customer", 20);
        ArgumentCaptor<Aggregation> pipelines = ArgumentCaptor.forClass(Aggregation.class);
        verify(mongo, times(2)).aggregate(pipelines.capture(), eq("users"), eq(Document.class));
        String staff = pipelines.getAllValues().getFirst().toPipeline(Aggregation.DEFAULT_CONTEXT).toString();
        String admin = pipelines.getAllValues().getLast().toPipeline(Aggregation.DEFAULT_CONTEXT).toString();
        assertTrue(staff.contains("$$n.facilityId")); assertTrue(staff.contains("FAC01")); assertFalse(staff.contains("$or"));
        assertTrue(admin.contains("$or")); assertTrue(admin.contains("$ifNull"));
    }
    @Test void restrictionOnlyChangesAllowedFieldsAndUsesOptimisticVersion() {
        UserDocument updated = new UserDocument(); updated.setRestrictionVersion(1);
        updated.setBookingRestriction(new UserDocument.BookingRestriction(true, true, null));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class))).thenReturn(updated);
        var result = service.restrict("staff", "STAFF", "FAC01", "customer", new StaffRestrictionRequest("full_prepay", 0L), "ip");
        assertEquals("FULL_PREPAY", result.restriction().mode()); assertEquals(1, result.restriction().version());
        assertFalse(result.auditRecorded());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        ArgumentCaptor<Update> update = ArgumentCaptor.forClass(Update.class);
        verify(mongo).findAndModify(query.capture(), update.capture(), any(FindAndModifyOptions.class), eq(UserDocument.class));
        assertTrue(query.getValue().getQueryObject().toString().contains("restrictionVersion"));
        assertTrue(query.getValue().getQueryObject().toString().contains("bookingRestriction=null"));
        assertEquals(Set.of("bookingRestriction"), ((Map<?, ?>) update.getValue().getUpdateObject().get("$set")).keySet());
        assertEquals(Map.of("restrictionVersion", 1L), update.getValue().getUpdateObject().get("$inc"));
        assertEquals(3, customer.getNoShowCount());
    }
    @Test void staleRestrictionOrConcurrentUpdateCannotOverwrite() {
        customer.setRestrictionVersion(2);
        assertEquals(ErrorCode.CUSTOMER_CHANGED, assertThrows(AppException.class, () -> service.restrict("staff", "STAFF", "FAC01", "customer",
                new StaffRestrictionRequest("BLOCK_ONLINE", 1L), "ip")).getErrorCode());
        assertEquals(ErrorCode.CUSTOMER_CHANGED, assertThrows(AppException.class, () -> service.restrict("staff", "STAFF", "FAC01", "customer",
                new StaffRestrictionRequest("BLOCK_ONLINE", 2L), "ip")).getErrorCode());
        verifyNoInteractions(audit);
    }
    @Test void noOpAndInvalidInputDoNotWrite() {
        assertFalse(service.restrict("staff", "STAFF", "FAC01", "customer", new StaffRestrictionRequest("NONE", 0L), "ip").changed());
        assertThrows(AppException.class, () -> service.restrict("staff", "STAFF", "FAC01", "customer", new StaffRestrictionRequest("LOCK_ACCOUNT", 0L), "ip"));
        assertThrows(AppException.class, () -> service.addNote("staff", "STAFF", "FAC01", "customer", new StaffNoteRequest(" "), "ip"));
        assertThrows(AppException.class, () -> service.addNote("staff", "STAFF", "FAC01", "customer", new StaffNoteRequest("x".repeat(1001)), "ip"));
        assertThrows(AppException.class, () -> service.list("staff", "STAFF", "FAC01", null, -1, 20));
        verify(mongo, never()).findAndModify(any(Query.class), any(UpdateDefinition.class), any(FindAndModifyOptions.class), eq(UserDocument.class));
        verifyNoInteractions(audit);
    }
    @Test void ownershipFailureStopsEveryCustomerOperation() {
        doThrow(new AppException(ErrorCode.FORBIDDEN, "Not assigned")).when(access).require("staff", "STAFF", "FAC02");
        assertThrows(AppException.class, () -> service.list("staff", "STAFF", "FAC02", null, 0, 20));
        assertThrows(AppException.class, () -> service.restrict("staff", "STAFF", "FAC02", "customer", new StaffRestrictionRequest("NONE", 0L), "ip"));
        verifyNoInteractions(users, mongo, audit);
    }
}
