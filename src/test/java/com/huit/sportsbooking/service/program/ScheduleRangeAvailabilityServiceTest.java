package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.MaintenanceDocument;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.MaintenanceMongoRepository;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ScheduleRangeAvailabilityServiceTest {

    @Test
    void checkAvailabilityDetectsBookingsCompositeChildrenMaintenanceAndEvents() {
        CourtMongoRepository courts = mock(CourtMongoRepository.class);
        FacilityMongoRepository facilities = mock(FacilityMongoRepository.class);
        BookingMongoRepository bookings = mock(BookingMongoRepository.class);
        MaintenanceMongoRepository maintenance = mock(MaintenanceMongoRepository.class);
        ProgramScheduleBlocker blocker = mock(ProgramScheduleBlocker.class);

        CourtDocument fb7 = new CourtDocument();
        fb7.setId("FAC01-FB7-01");
        fb7.setFacilityId("FAC01");
        fb7.setChildCourtIds(List.of("FAC01-FB-01", "FAC01-FB-02", "FAC01-FB-03"));
        when(courts.findById("FAC01-FB7-01")).thenReturn(Optional.of(fb7));
        when(courts.findByChildCourtIdsContaining("FAC01-FB7-01")).thenReturn(List.of());

        FacilityDocument fac = new FacilityDocument();
        fac.setId("FAC01");
        fac.setHours(new FacilityDocument.Hours("06:00", "22:00", 30));
        when(facilities.findById("FAC01")).thenReturn(Optional.of(fac));

        LocalDate tue = LocalDate.of(2026, 12, 22); // Tuesday
        BookingDocument childBooking = new BookingDocument();
        childBooking.setCode("BK-CHILD-1");
        childBooking.setCourtId("FAC01-FB-01");
        childBooking.setBookingDate(tue.toString());
        childBooking.setStatus("CONFIRMED");
        childBooking.setSlotStarts(List.of("18:00", "18:30"));

        when(bookings.findByCourtIdAndBookingDate(anyString(), anyString())).thenReturn(List.of());
        when(bookings.findByCourtIdAndBookingDate("FAC01-FB-01", tue.toString())).thenReturn(List.of(childBooking));

        MaintenanceDocument.Window mw = new MaintenanceDocument.Window();
        mw.setDay(tue.toString());
        mw.setFromSlot("08:00");
        mw.setToSlot("09:00");
        MaintenanceDocument maint = new MaintenanceDocument();
        maint.setId("MAINT-1");
        maint.setFacilityId("FAC01");
        maint.setCourtId("FAC01-FB-02");
        maint.setReason("LIGHT");
        maint.setStatus("ACTIVE");
        maint.setWindows(List.of(mw));
        when(maintenance.findByFacilityIdAndStatus("FAC01", "ACTIVE")).thenReturn(List.of(maint));

        when(blocker.findBlockedSlots(anyList(), eq(tue), anyList()))
                .thenReturn(Map.of("19:30", "Khóa học: Bóng đá"));

        ScheduleRangeAvailabilityService service =
                new ScheduleRangeAvailabilityService(courts, facilities, bookings, maintenance, blocker);

        var resp = service.checkAvailability(List.of("FAC01-FB7-01"), tue, tue, Set.of(DayOfWeek.TUESDAY));

        assertEquals(30, resp.slotMinutes());
        assertEquals(1, resp.matchedDays());
        assertEquals("BOOKED", resp.slots().stream().filter(s -> "18:00".equals(s.slotStart())).findFirst().orElseThrow().status());
        assertEquals("MAINTENANCE", resp.slots().stream().filter(s -> "08:00".equals(s.slotStart())).findFirst().orElseThrow().status());
        assertEquals("EVENT_LOCKED", resp.slots().stream().filter(s -> "19:30".equals(s.slotStart())).findFirst().orElseThrow().status());
        assertEquals("FREE", resp.slots().stream().filter(s -> "10:00".equals(s.slotStart())).findFirst().orElseThrow().status());

        String conflictMsg = service.findFirstConflictMessage(
                List.of("FAC01-FB7-01"), tue, tue, Set.of(DayOfWeek.TUESDAY),
                LocalTime.of(18, 0), LocalTime.of(19, 0));
        assertNotNull(conflictMsg);
        assertTrue(conflictMsg.contains("BK-CHILD-1"));

        String noConflict = service.findFirstConflictMessage(
                List.of("FAC01-FB7-01"), tue, tue, Set.of(DayOfWeek.TUESDAY),
                LocalTime.of(10, 0), LocalTime.of(11, 30));
        assertNull(noConflict);
    }
}
