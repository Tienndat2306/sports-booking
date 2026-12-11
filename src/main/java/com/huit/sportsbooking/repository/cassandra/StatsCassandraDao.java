package com.huit.sportsbooking.repository.cassandra;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import java.time.LocalDate;
import org.springframework.data.cassandra.core.cql.CqlTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class StatsCassandraDao {
    private final CqlTemplate cql;
    public StatsCassandraDao(CqlTemplate cql) { this.cql=cql; }
    public void addBooking(String facility,String month,LocalDate day,String sport,String court,long revenue,java.util.List<String> slotStarts) {
        long slots=slotStarts.size();
        cql.execute(SimpleStatement.newInstance("UPDATE revenue_daily SET revenue_vnd = revenue_vnd + ?, booking_count = booking_count + 1, booked_slots = booked_slots + ? WHERE facility_id = ? AND month = ? AND day = ? AND sport_code = ? AND court_id = ?",revenue,slots,facility,month,day,sport,court));
        for(String slot:slotStarts) { int hour=java.time.LocalTime.parse(slot).getHour(); cql.execute(SimpleStatement.newInstance("UPDATE usage_by_hour SET booked_slots = booked_slots + 1 WHERE facility_id = ? AND month = ? AND hour = ? AND day = ?",facility,month,hour,day)); }
    }
    public void addRefund(String facility,String month,LocalDate day,String sport,String court,long refund) {
        cql.execute(SimpleStatement.newInstance("UPDATE revenue_daily SET refund_vnd = refund_vnd + ? WHERE facility_id = ? AND month = ? AND day = ? AND sport_code = ? AND court_id = ?",refund,facility,month,day,sport,court));
    }
    public void cancelBooking(String facility,String month,LocalDate day,String sport,String court,java.util.List<String> slotStarts,long refund) {
        long slots=slotStarts.size();
        cql.execute(SimpleStatement.newInstance("UPDATE revenue_daily SET refund_vnd = refund_vnd + ?, booking_count = booking_count - 1, booked_slots = booked_slots - ? WHERE facility_id = ? AND month = ? AND day = ? AND sport_code = ? AND court_id = ?",refund,slots,facility,month,day,sport,court));
        for(String slot:slotStarts) { int hour=java.time.LocalTime.parse(slot).getHour(); cql.execute(SimpleStatement.newInstance("UPDATE usage_by_hour SET booked_slots = booked_slots - 1 WHERE facility_id = ? AND month = ? AND hour = ? AND day = ?",facility,month,hour,day)); }
    }
}
