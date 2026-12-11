package com.huit.sportsbooking.service.account;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.datastax.oss.driver.api.core.uuid.Uuids;
import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.audit.AuditPage;
import com.huit.sportsbooking.model.cassandra.*;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.data.cassandra.core.CassandraOperations;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AuditQueryServiceTest {
    private CassandraOperations cassandra;
    private AuditQueryService service;
    @BeforeEach void setUp() { cassandra = mock(CassandraOperations.class); service = new AuditQueryService(cassandra); }

    @Test void onlyAdminMayReachCassandra() {
        for (String role : Arrays.asList(null, "CUSTOMER", "STAFF", "OWNER")) {
            assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                    () -> service.list(role, "2026-11-26", "LOGIN", null, null, 20, null)).getErrorCode());
        }
        verifyNoInteractions(cassandra);
    }
    @Test void dayPartitionUsesBoundValuesAndLimitedDescendingQuery() {
        AuditByDayType row = dayRow();
        when(cassandra.select(any(SimpleStatement.class), eq(AuditByDayType.class))).thenReturn(List.of(row));
        AuditPage result = service.list("ADMIN", "2026-11-26", " data_change ", null, null, 20, null);
        var query = ArgumentCaptor.forClass(SimpleStatement.class);
        verify(cassandra).select(query.capture(), eq(AuditByDayType.class));
        assertEquals("SELECT * FROM audit_by_day_type WHERE day = ? AND event_type = ? ORDER BY event_time DESC LIMIT ?", query.getValue().getQuery());
        assertEquals(List.of(LocalDate.of(2026, 11, 26), "DATA_CHANGE", 21), query.getValue().getPositionalValues());
        assertEquals(21, query.getValue().getPageSize());
        assertEquals("OWNER", result.items().getFirst().role());
        assertEquals(row.getEventTime(), result.items().getFirst().eventId());
        assertNotNull(result.items().getFirst().occurredAt());
        assertFalse(result.hasMore()); assertNull(result.nextCursor());
    }
    @Test void cursorUsesLastReturnedEventAndStrictClusteringBoundary() {
        AuditByDayType newest = dayRow(), last = dayRow(), lookahead = dayRow();
        when(cassandra.select(any(SimpleStatement.class), eq(AuditByDayType.class))).thenReturn(List.of(newest, last, lookahead));
        AuditPage first = service.list("ADMIN", "2026-11-26", "LOGIN", null, null, 2, null);
        assertTrue(first.hasMore()); assertEquals(2, first.items().size());
        when(cassandra.select(any(SimpleStatement.class), eq(AuditByDayType.class))).thenReturn(List.of(lookahead));
        AuditPage next = service.list("ADMIN", "2026-11-26", "LOGIN", null, null, 2, first.nextCursor());
        var statements = ArgumentCaptor.forClass(SimpleStatement.class);
        verify(cassandra, times(2)).select(statements.capture(), eq(AuditByDayType.class));
        SimpleStatement second = statements.getAllValues().getLast();
        assertTrue(second.getQuery().contains("AND event_time < ?"));
        assertEquals(last.getEventTime(), second.getPositionalValues().get(2));
        assertEquals(lookahead.getEventTime(), next.items().getFirst().eventId());
        assertFalse(next.hasMore()); assertNull(next.nextCursor());
        clearInvocations(cassandra);
        assertInvalid(() -> service.list("ADMIN", "2026-11-27", "LOGIN", null, null, 2, first.nextCursor()));
        assertInvalid(() -> service.list("ADMIN", "2026-11-26", "PAYMENT", null, null, 2, first.nextCursor()));
        verifyNoInteractions(cassandra);
    }
    @Test void userMonthUsesSeparateProjectionWithNoInventedHistoricalRole() {
        AuditByUser row = new AuditByUser(); row.setUserId("U01"); row.setMonth("2026-11");
        row.setEventTime(Uuids.timeBased()); row.setEventType("PAYMENT"); row.setDetail("Payment recorded");
        when(cassandra.select(any(SimpleStatement.class), eq(AuditByUser.class))).thenReturn(List.of(row));
        AuditPage result = service.list("ADMIN", null, null, "U01", "2026-11", 1, null);
        var statement = ArgumentCaptor.forClass(SimpleStatement.class);
        verify(cassandra).select(statement.capture(), eq(AuditByUser.class));
        assertEquals("SELECT * FROM audit_by_user WHERE user_id = ? AND month = ? ORDER BY event_time DESC LIMIT ?", statement.getValue().getQuery());
        assertEquals(List.of("U01", "2026-11", 2), statement.getValue().getPositionalValues());
        assertNull(result.items().getFirst().role());
        assertEquals("Payment recorded", result.items().getFirst().detail());
    }
    @Test void emptyPartitionIsSuccessfulEmptyPage() {
        when(cassandra.select(any(SimpleStatement.class), eq(AuditByDayType.class))).thenReturn(List.of());
        AuditPage result = service.list("ADMIN", "2026-11-26", "LOGIN", null, null, 100, null);
        assertTrue(result.items().isEmpty()); assertFalse(result.hasMore()); assertNull(result.nextCursor());
    }
    @Test void invalidOrMixedFiltersNeverQueryCassandra() {
        for (String day : List.of("2026-02-30", "2026-1-01", "0000-01-01", "")) {
            assertInvalid(() -> service.list("ADMIN", day, "LOGIN", null, null, 20, null));
        }
        for (String month : List.of("2026-13", "2026-1", "0000-01", "")) {
            assertInvalid(() -> service.list("ADMIN", null, null, "U01", month, 20, null));
        }
        assertInvalid(() -> service.list("ADMIN", null, null, null, null, 20, null));
        assertInvalid(() -> service.list("ADMIN", "2026-11-26", null, null, null, 20, null));
        assertInvalid(() -> service.list("ADMIN", "2026-11-26", "LOGIN' OR 1=1", null, null, 20, null));
        assertInvalid(() -> service.list("ADMIN", "2026-11-26", "LOGIN", "U01", "2026-11", 20, null));
        assertInvalid(() -> service.list("ADMIN", null, null, "U01", null, 20, null));
        assertInvalid(() -> service.list("ADMIN", null, null, "U01'", "2026-11", 20, null));
        for (int size : List.of(0, -1, 101)) assertInvalid(() -> service.list("ADMIN", "2026-11-26", "LOGIN", null, null, size, null));
        verifyNoInteractions(cassandra);
    }
    @Test void malformedCursorAndNonTimeUuidAreRejectedBeforeQuery() {
        for (String cursor : List.of("", "@@", "x".repeat(513), encoded("v1\nday\n2026-11-26\nLOGIN\n" + UUID.randomUUID()),
                encoded("v1\nday\n2026-11-26\nLOGIN\n1-1-1-1-1"))) {
            assertInvalid(() -> service.list("ADMIN", "2026-11-26", "LOGIN", null, null, 20, cursor));
        }
        verifyNoInteractions(cassandra);
    }
    @Test void databaseFailureIs503WithoutLeakingInfrastructureDetails() {
        when(cassandra.select(any(SimpleStatement.class), eq(AuditByDayType.class))).thenThrow(new RuntimeException("private-host credentials"));
        AppException ex = assertThrows(AppException.class, () -> service.list("ADMIN", "2026-11-26", "LOGIN", null, null, 20, null));
        assertEquals(ErrorCode.AUDIT_SERVICE_UNAVAILABLE, ex.getErrorCode());
        assertFalse(ex.getMessage().contains("private-host"));
    }
    private AuditByDayType dayRow() {
        AuditByDayType row = new AuditByDayType(); row.setDay(LocalDate.of(2026, 11, 26)); row.setEventType("LOGIN");
        row.setEventTime(Uuids.timeBased()); row.setUserId("U01"); row.setRole("OWNER"); return row;
    }
    private void assertInvalid(Runnable action) { assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class, action::run).getErrorCode()); }
    private String encoded(String value) { return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8)); }
}
