package com.huit.sportsbooking.dto.audit;

import com.datastax.oss.driver.api.core.uuid.Uuids;
import com.huit.sportsbooking.model.cassandra.AuditByDayType;
import com.huit.sportsbooking.model.cassandra.AuditByUser;
import java.time.Instant;
import java.util.UUID;

public record AuditEventResponse(UUID eventId, Instant occurredAt, String userId, String role,
        String type, String entityType, String entityId, String detail, String ip) {
    public static AuditEventResponse from(AuditByDayType row) {
        return new AuditEventResponse(row.getEventTime(), time(row.getEventTime()), row.getUserId(), row.getRole(),
                row.getEventType(), row.getEntityType(), row.getEntityId(), row.getDetail(), row.getIp());
    }
    public static AuditEventResponse from(AuditByUser row) {
        // This projection has no historical role; do not substitute the user's current role.
        return new AuditEventResponse(row.getEventTime(), time(row.getEventTime()), row.getUserId(), null,
                row.getEventType(), row.getEntityType(), row.getEntityId(), row.getDetail(), row.getIp());
    }
    private static Instant time(UUID id) { return Instant.ofEpochMilli(Uuids.unixTimestamp(id)); }
}
