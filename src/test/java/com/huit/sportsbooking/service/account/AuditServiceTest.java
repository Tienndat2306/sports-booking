package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.model.cassandra.AuditByDayType;
import com.huit.sportsbooking.model.cassandra.AuditByUser;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.cassandra.core.CassandraOperations;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AuditServiceTest {
    @Test
    void writesSameTimeUuidAndActorToBothProjections() {
        CassandraOperations cassandra = mock(CassandraOperations.class);
        AuditService service = new AuditService(cassandra);
        assertTrue(service.record("admin", "ADMIN", "DATA_CHANGE", "USER", "target", "role changed", "ip"));
        ArgumentCaptor<AuditByDayType> day = ArgumentCaptor.forClass(AuditByDayType.class);
        ArgumentCaptor<AuditByUser> user = ArgumentCaptor.forClass(AuditByUser.class);
        verify(cassandra).insert(day.capture());
        verify(cassandra).insert(user.capture());
        assertEquals(1, day.getValue().getEventTime().version());
        assertEquals(day.getValue().getEventTime(), user.getValue().getEventTime());
        assertEquals("admin", user.getValue().getUserId());
        assertEquals("target", user.getValue().getEntityId());
        assertEquals("DATA_CHANGE", user.getValue().getEventType());
        assertEquals(day.getValue().getDay().toString().substring(0, 7), user.getValue().getMonth());
    }

    @Test
    void failureOfFirstProjectionDoesNotSkipSecondAndReturnsWarning() {
        CassandraOperations cassandra = mock(CassandraOperations.class);
        doThrow(new RuntimeException("offline")).when(cassandra).insert(any(AuditByDayType.class));
        assertFalse(new AuditService(cassandra).record("admin", "ADMIN", "DATA_CHANGE", "USER", "target", "role changed", "ip"));
        verify(cassandra).insert(any(AuditByUser.class));
    }
}
