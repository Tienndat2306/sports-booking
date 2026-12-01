package com.huit.sportsbooking.repository.cassandra;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.model.cassandra.PaymentByBooking;
import com.huit.sportsbooking.model.cassandra.PaymentByFacilityDay;
import java.time.LocalDate;
import java.util.List;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.stereotype.Repository;

/**
 * DAO truy xuất 2 bảng thanh toán Q4 (payments_by_booking) và Q5 (payments_by_facility_day).
 */
@Repository
public class PaymentCassandraDao {

    private final CassandraOperations cassandraOperations;

    public PaymentCassandraDao(CassandraOperations cassandraOperations) {
        this.cassandraOperations = cassandraOperations;
    }

    /**
     * Ghi đồng thời vào cả 2 bảng phi chuẩn hóa Q4 và Q5.
     */
    public void saveDual(PaymentByBooking byBooking, PaymentByFacilityDay byFacilityDay) {
        cassandraOperations.insert(byBooking);
        cassandraOperations.insert(byFacilityDay);
    }

    public void saveByBooking(PaymentByBooking payment) {
        cassandraOperations.insert(payment);
    }

    public void saveByFacilityDay(PaymentByFacilityDay payment) {
        cassandraOperations.insert(payment);
    }

    public List<PaymentByBooking> findByBookingId(String bookingId) {
        String cql = "SELECT * FROM payments_by_booking WHERE booking_id = ?";
        return cassandraOperations.select(
                SimpleStatement.newInstance(cql, bookingId),
                PaymentByBooking.class
        );
    }

    public List<PaymentByFacilityDay> findByFacilityAndDay(String facilityId, LocalDate day) {
        String cql = "SELECT * FROM payments_by_facility_day WHERE facility_id = ? AND day = ?";
        return cassandraOperations.select(
                SimpleStatement.newInstance(cql, facilityId, day),
                PaymentByFacilityDay.class
        );
    }
}
