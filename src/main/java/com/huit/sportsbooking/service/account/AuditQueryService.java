package com.huit.sportsbooking.service.account;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.audit.*;
import com.huit.sportsbooking.model.cassandra.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.stereotype.Service;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.*;

@Service
public class AuditQueryService {
    private static final Logger log = LoggerFactory.getLogger(AuditQueryService.class);
    private final CassandraOperations cassandra;
    public AuditQueryService(CassandraOperations cassandra) { this.cassandra = cassandra; }

    public AuditPage list(String role, String day, String type, String userId, String month, int size, String cursor) {
        if (!"ADMIN".equals(role)) throw new AppException(ErrorCode.FORBIDDEN, "Chỉ ADMIN được tra cứu audit");
        if (size < 1 || size > 100) throw invalid("size phải từ 1 đến 100");
        boolean byUser = userId != null || month != null;
        String scope;
        LocalDate date = null;
        if (byUser) {
            if (day != null || type != null || userId == null || !userId.matches("[A-Za-z0-9_-]{1,128}")
                    || month == null || !month.matches("[0-9]{4}-[0-9]{2}")) throw filters();
            try {
                YearMonth parsed = YearMonth.parse(month);
                if (parsed.getYear() < 1) throw filters();
            } catch (java.time.DateTimeException ex) { throw filters(); }
            scope = "user\n" + userId + "\n" + month;
        } else {
            if (day == null || !day.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || type == null) throw filters();
            try {
                date = LocalDate.parse(day);
                if (date.getYear() < 1) throw filters();
            } catch (java.time.DateTimeException ex) { throw filters(); }
            type = type.trim().toUpperCase(Locale.ROOT);
            if (!type.matches("[A-Z][A-Z0-9_]{0,49}")) throw filters();
            scope = "day\n" + day + "\n" + type;
        }
        UUID before = decode(cursor, scope);
        String table = byUser ? "audit_by_user" : "audit_by_day_type";
        String keys = byUser ? "user_id = ? AND month = ?" : "day = ? AND event_type = ?";
        List<Object> values = new ArrayList<>();
        values.add(byUser ? userId : date);
        values.add(byUser ? month : type);
        if (before != null) values.add(before);
        values.add(size + 1);
        // Bind values; only these fixed table/key choices enter the CQL text.
        SimpleStatement statement = SimpleStatement.newInstance("SELECT * FROM " + table + " WHERE " + keys
                + (before == null ? "" : " AND event_time < ?") + " ORDER BY event_time DESC LIMIT ?", values.toArray())
                .setPageSize(size + 1);
        List<AuditEventResponse> rows;
        try {
            rows = byUser ? cassandra.select(statement, AuditByUser.class).stream().map(AuditEventResponse::from).toList()
                    : cassandra.select(statement, AuditByDayType.class).stream().map(AuditEventResponse::from).toList();
        } catch (RuntimeException ex) {
            log.warn("Không đọc được audit từ Cassandra ({})", ex.getClass().getSimpleName());
            throw new AppException(ErrorCode.AUDIT_SERVICE_UNAVAILABLE, "Chưa đọc được nhật ký; vui lòng thử lại sau");
        }
        boolean more = rows.size() > size;
        List<AuditEventResponse> items = List.copyOf(rows.subList(0, Math.min(size, rows.size())));
        return new AuditPage(items, size, more, more ? encode(scope, items.getLast().eventId()) : null);
    }

    private UUID decode(String cursor, String scope) {
        if (cursor == null) return null;
        if (cursor.length() > 512) throw invalid("cursor không hợp lệ");
        try {
            String value = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
            String prefix = "v1\n" + scope + "\n";
            if (!value.startsWith(prefix)) throw invalid("cursor không thuộc bộ lọc hiện tại");
            String raw = value.substring(prefix.length());
            UUID id = UUID.fromString(raw);
            if (!id.toString().equals(raw) || id.version() != 1 || id.variant() != 2) throw invalid("cursor không hợp lệ");
            return id;
        } catch (IllegalArgumentException ex) { throw invalid("cursor không hợp lệ"); }
    }
    private String encode(String scope, UUID id) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(("v1\n" + scope + "\n" + id).getBytes(StandardCharsets.UTF_8));
    }
    private AppException filters() { return invalid("Chọn day (yyyy-MM-dd) + type, hoặc userId + month (yyyy-MM); không trộn hai nhóm"); }
    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
}
