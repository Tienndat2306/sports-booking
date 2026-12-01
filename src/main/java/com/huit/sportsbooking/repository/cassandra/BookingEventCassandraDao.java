package com.huit.sportsbooking.repository.cassandra;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.datastax.oss.driver.api.core.uuid.Uuids;
import com.huit.sportsbooking.model.cassandra.BookingEventByBooking;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.stereotype.Repository;

/**
 * DAO truy xuất bảng Q3: booking_events_by_booking (nhật ký chuyển trạng thái append-only của đơn đặt).
 */
@Repository
public class BookingEventCassandraDao {

    private final CassandraOperations cassandraOperations;

    public BookingEventCassandraDao(CassandraOperations cassandraOperations) {
        this.cassandraOperations = cassandraOperations;
    }

    public void append(BookingEventByBooking event) {
        if (event.getEventTime() == null) {
            event.setEventTime(Uuids.timeBased());
        }
        if (event.getDetail() == null) {
            event.setDetail(Collections.emptyMap());
        }
        cassandraOperations.insert(event);
    }

    public void append(String bookingId, String eventType, String actorId,
                       String fromStatus, String toStatus, Map<String, String> detail) {
        BookingEventByBooking event = new BookingEventByBooking();
        event.setBookingId(bookingId);
        event.setEventTime(Uuids.timeBased());
        event.setEventType(eventType);
        event.setActorId(actorId);
        event.setFromStatus(fromStatus);
        event.setToStatus(toStatus);
        event.setDetail(detail != null ? detail : Collections.emptyMap());
        cassandraOperations.insert(event);
    }

    public List<BookingEventByBooking> findByBookingId(String bookingId) {
        String cql = "SELECT * FROM booking_events_by_booking WHERE booking_id = ?";
        return cassandraOperations.select(
                SimpleStatement.newInstance(cql, bookingId),
                BookingEventByBooking.class
        );
    }
}
