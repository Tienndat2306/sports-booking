package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AdminUserServiceTest {
    private MongoTemplate mongo;
    private UserMongoRepository users;
    private AuditService audit;
    private AdminUserService service;

    @BeforeEach
    void setUp() {
        mongo = mock(MongoTemplate.class);
        users = mock(UserMongoRepository.class);
        audit = mock(AuditService.class);
        service = new AdminUserService(mongo, users, audit);
    }

    @Test
    @SuppressWarnings("unchecked")
    void listAppliesLiteralSearchFiltersAndPaginationInMongo() {
        when(mongo.count(any(Query.class), eq(UserDocument.class))).thenReturn(101L);
        when(mongo.find(any(Query.class), eq(UserDocument.class))).thenReturn(List.of(user("target", "CUSTOMER", "ACTIVE", 0)));
        var page = service.list(" .* ", " customer ", " active ", 2, 20);
        assertEquals(101, page.totalElements());
        assertEquals(6, page.totalPages());
        assertEquals(2, page.page());
        assertEquals("target", page.items().getFirst().id());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).find(query.capture(), eq(UserDocument.class));
        assertEquals(40, query.getValue().getSkip());
        assertEquals(20, query.getValue().getLimit());
        assertEquals(new Document("createdAt", -1).append("_id", 1), query.getValue().getSortObject());
        assertEquals(Map.of("_id", 1, "fullName", 1, "email", 1, "phone", 1, "role", 1, "status", 1, "createdAt", 1),
                query.getValue().getFieldsObject());
        List<Document> filters = (List<Document>) query.getValue().getQueryObject().get("$and");
        assertTrue(filters.contains(new Document("deletedAt", null)));
        assertTrue(filters.contains(new Document("role", "CUSTOMER")));
        assertTrue(filters.contains(new Document("status", "ACTIVE")));
        List<Document> search = (List<Document>) filters.getLast().get("$or");
        Pattern literal = (Pattern) search.getFirst().get("fullName");
        assertTrue(literal.matcher("name.*here").find());
        assertFalse(literal.matcher("anything").find());
    }

    @Test
    void rejectsInvalidFiltersAndUnboundedPaginationBeforeReadingDatabase() {
        assertThrows(AppException.class, () -> service.list(null, null, null, -1, 20));
        assertThrows(AppException.class, () -> service.list(null, null, null, 0, 0));
        assertThrows(AppException.class, () -> service.list(null, null, null, 0, 101));
        assertThrows(AppException.class, () -> service.list(null, "SUPERADMIN", null, 0, 20));
        assertThrows(AppException.class, () -> service.list(null, null, "DELETED", 0, 20));
        assertThrows(AppException.class, () -> service.list("x".repeat(101), null, null, 0, 20));
        verifyNoInteractions(mongo, users, audit);
    }

    @Test
    void emptyOrOutOfRangePageHasValidMetadata() {
        when(mongo.find(any(Query.class), eq(UserDocument.class))).thenReturn(List.of());
        var empty = service.list(null, null, null, 0, 20);
        assertEquals(0, empty.totalPages());
        assertTrue(empty.items().isEmpty());
        when(mongo.count(any(Query.class), eq(UserDocument.class))).thenReturn(1L);
        assertEquals(1, service.list(null, null, null, 100, 20).totalPages());
    }

    @Test
    void lockChangesOnlyStatusAndSessionVersionThenAuditsActorAndTarget() {
        when(users.findById("target")).thenReturn(Optional.of(user("target", "CUSTOMER", "ACTIVE", 0)));
        UserDocument updated = user("target", "CUSTOMER", "LOCKED", 1);
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class))).thenReturn(updated);
        when(audit.record(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(), anyString())).thenReturn(true);
        var result = service.changeStatus("admin", "target", " locked ", "ip");
        assertTrue(result.changed());
        assertTrue(result.auditRecorded());
        assertEquals("LOCKED", result.user().status());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        ArgumentCaptor<Update> update = ArgumentCaptor.forClass(Update.class);
        var order = inOrder(mongo, audit);
        order.verify(mongo).findAndModify(query.capture(), update.capture(), any(FindAndModifyOptions.class), eq(UserDocument.class));
        order.verify(audit).record("admin", "ADMIN", "DATA_CHANGE", "USER", "target", "USER_STATUS_CHANGED ACTIVE -> LOCKED", "ip");
        assertEquals(Map.of("$set", Map.of("status", "LOCKED"), "$inc", Map.of("authVersion", 1L)), update.getValue().getUpdateObject());
        assertTrue(query.getValue().getQueryObject().toJson().contains("$exists"));
        verify(users, never()).save(any());
    }

    @Test
    void roleChangeIncrementsExistingVersionAndKeepsSuccessfulMutationOnAuditFailure() {
        when(users.findById("target")).thenReturn(Optional.of(user("target", "CUSTOMER", "ACTIVE", 2)));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class)))
                .thenReturn(user("target", "STAFF", "ACTIVE", 3));
        var result = service.changeRole("admin", "target", "staff", "ip");
        assertTrue(result.changed());
        assertFalse(result.auditRecorded());
        assertEquals("STAFF", result.user().role());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).findAndModify(query.capture(), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class));
        assertTrue(query.getValue().getQueryObject().toJson().contains("\"authVersion\": 2"));
    }

    @Test
    void noOpDoesNotInvalidateSessionsOrWriteAudit() {
        when(users.findById("target")).thenReturn(Optional.of(user("target", "CUSTOMER", "ACTIVE", 0)));
        assertFalse(service.changeRole("admin", "target", "CUSTOMER", "ip").changed());
        assertFalse(service.changeStatus("admin", "target", "ACTIVE", "ip").changed());
        verifyNoInteractions(mongo, audit);
    }

    @Test
    void cannotSelfLockOrSelfDemoteOrSendInvalidEnums() {
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.changeStatus("admin", "admin", "LOCKED", "ip")).getErrorCode());
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.changeRole("admin", "admin", "OWNER", "ip")).getErrorCode());
        assertThrows(AppException.class, () -> service.changeStatus("admin", "target", null, "ip"));
        assertThrows(AppException.class, () -> service.changeRole("admin", "target", "SUPERADMIN", "ip"));
        verifyNoInteractions(mongo, users, audit);
    }

    @Test
    void missingOrDeletedUserCannotBeMutated() {
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.changeStatus("admin", "missing", "LOCKED", "ip")).getErrorCode());
        UserDocument deleted = user("target", "CUSTOMER", "ACTIVE", 0);
        deleted.setDeletedAt(Instant.now());
        when(users.findById("target")).thenReturn(Optional.of(deleted));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.changeRole("admin", "target", "OWNER", "ip")).getErrorCode());
        verifyNoInteractions(mongo, audit);
    }

    @Test
    void concurrentSecurityChangeReturnsConflictInsteadOfOverwriting() {
        when(users.findById("target")).thenReturn(Optional.of(user("target", "CUSTOMER", "ACTIVE", 0)));
        assertEquals(ErrorCode.ACCOUNT_CHANGED, assertThrows(AppException.class,
                () -> service.changeRole("admin", "target", "STAFF", "ip")).getErrorCode());
        verifyNoInteractions(audit);
    }

    private UserDocument user(String id, String role, String status, long version) {
        UserDocument user = new UserDocument();
        user.setId(id);
        user.setRole(role);
        user.setStatus(status);
        user.setAuthVersion(version);
        return user;
    }
}
