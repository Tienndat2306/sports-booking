package com.huit.sportsbooking.service.account;

import com.datastax.oss.driver.api.core.uuid.Uuids;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.model.cassandra.AuditByDayType;
import com.huit.sportsbooking.model.cassandra.AuditByUser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.UUID;

@Service
public class AuditService {
    private static final Logger log = LoggerFactory.getLogger(AuditService.class);
    private final CassandraOperations cassandra;

    public AuditService(CassandraOperations cassandra) {
        this.cassandra = cassandra;
    }

    /** Best effort; returns false if either projection could not be stored. */
    public boolean record(String actorId, String actorRole, String eventType, String entityType,
                          String entityId, String detail, String ip) {
        LocalDate day = LocalDate.now(IdGenerator.VN_ZONE);
        UUID eventTime = Uuids.timeBased();
        AuditByDayType byDay = new AuditByDayType();
        byDay.setDay(day);
        byDay.setEventType(eventType);
        byDay.setEventTime(eventTime);
        byDay.setUserId(actorId);
        byDay.setRole(actorRole);
        byDay.setEntityType(entityType);
        byDay.setEntityId(entityId);
        byDay.setDetail(detail);
        byDay.setIp(ip);
        AuditByUser byUser = new AuditByUser();
        byUser.setUserId(actorId);
        byUser.setMonth(YearMonth.from(day).toString());
        byUser.setEventTime(eventTime);
        byUser.setEventType(eventType);
        byUser.setEntityType(entityType);
        byUser.setEntityId(entityId);
        byUser.setDetail(detail);
        byUser.setIp(ip);
        boolean success = true;
        try {
            cassandra.insert(byDay);
        } catch (Exception ex) {
            log.warn("Chưa ghi được audit theo ngày cho sự kiện {}", eventType);
            success = false;
        }
        try {
            cassandra.insert(byUser);
        } catch (Exception ex) {
            log.warn("Chưa ghi được audit theo người dùng cho sự kiện {}", eventType);
            success = false;
        }
        return success;
    }
}
