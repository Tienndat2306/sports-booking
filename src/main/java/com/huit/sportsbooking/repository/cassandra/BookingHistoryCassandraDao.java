package com.huit.sportsbooking.repository.cassandra;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.model.cassandra.BookingHistoryByUser;
import java.time.Instant;
import java.util.List;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.data.cassandra.core.cql.CqlTemplate;
import org.springframework.stereotype.Repository;

/**
 * DAO truy xuất bảng Q2: booking_history_by_user (lịch sử đặt sân của người dùng, mới nhất trước).
 */
@Repository
public class BookingHistoryCassandraDao {

    private final CassandraOperations cassandraOperations;
    private final CqlTemplate cqlTemplate;

    public BookingHistoryCassandraDao(CassandraOperations cassandraOperations, CqlTemplate cqlTemplate) {
        this.cassandraOperations = cassandraOperations;
        this.cqlTemplate = cqlTemplate;
    }

    public void save(BookingHistoryByUser entry) {
        cassandraOperations.insert(entry);
    }

    public void updateStatus(String userId, Instant startAt, String bookingId, String newStatus) {
        String cql = """
                UPDATE booking_history_by_user
                SET status = ?
                WHERE user_id = ? AND start_at = ? AND booking_id = ?
                """;
        cqlTemplate.execute(cql, newStatus, userId, startAt, bookingId);
    }

    public List<BookingHistoryByUser> findByUserId(String userId, int limit) {
        int safeLimit = limit > 0 ? Math.min(limit, 200) : 50;
        String cql = "SELECT * FROM booking_history_by_user WHERE user_id = ? LIMIT ?";
        return cassandraOperations.select(
                SimpleStatement.newInstance(cql, userId, safeLimit),
                BookingHistoryByUser.class
        );
    }
}
