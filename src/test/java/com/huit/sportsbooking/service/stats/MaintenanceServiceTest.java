package com.huit.sportsbooking.service.stats;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.booking.CancelBookingRequest;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.MaintenanceDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.MaintenanceMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.service.booking.BookingService;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MaintenanceServiceTest {

    private MaintenanceMongoRepository maintenance;
    private BookingMongoRepository bookings;
    private NotificationMongoRepository notifications;
    private SlotStateCassandraDao slots;
    private SseHub sse;
    private BookingService bookingService;
    private MaintenanceService service;

    @BeforeEach
    void setUp() {
        maintenance = mock(MaintenanceMongoRepository.class);
        bookings = mock(BookingMongoRepository.class);
        notifications = mock(NotificationMongoRepository.class);
        slots = mock(SlotStateCassandraDao.class);
        sse = mock(SseHub.class);
        bookingService = mock(BookingService.class);
        service = new MaintenanceService(maintenance, bookings, notifications, slots, sse, bookingService);

        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(UserContext.AUTHENTICATED_USER, new SessionService.AuthenticatedUser("01JU0020", "OWNER"));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void createLocksFreeSlotsAndNotifiesAffectedBooking() {
        LocalDate tomorrow = LocalDate.now().plusDays(1);
        MaintenanceDocument.Window w = new MaintenanceDocument.Window();
        w.setDay(tomorrow.toString());
        w.setFromSlot("08:00");
        w.setToSlot("10:00");

        MaintenanceDocument req = new MaintenanceDocument();
        req.setFacilityId("FAC01");
        req.setCourtId("FAC01-BM-02");
        req.setReason("Thay lưới");
        req.setWindows(List.of(w));

        BookingDocument affected = new BookingDocument();
        affected.setId("BK100");
        affected.setUserId("01JU0001");
        affected.setStatus("CONFIRMED");
        affected.setSlotStarts(List.of("08:00"));

        when(bookings.findByCourtIdAndBookingDate("FAC01-BM-02", tomorrow.toString())).thenReturn(List.of(affected));
        when(bookings.findById("BK100")).thenReturn(Optional.of(affected));
        when(slots.findOccupiedSlots("FAC01-BM-02", tomorrow)).thenReturn(List.of());
        when(slots.lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), any(LocalTime.class), anyString())).thenReturn(true);
        when(maintenance.save(any(MaintenanceDocument.class))).thenAnswer(inv -> inv.getArgument(0));

        MaintenanceDocument saved = service.create(req);

        assertEquals("ACTIVE", saved.getStatus());
        assertEquals(1, saved.getAffectedBookings().size());
        assertEquals("BK100", saved.getAffectedBookings().get(0).getBookingId());
        verify(slots).lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(8, 0)), anyString());
        verify(slots).lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(9, 0)), anyString());
        verify(notifications).save(any(NotificationDocument.class));
        verify(sse).sendToUser(eq("01JU0001"), eq("maintenance-affected"), any());
        verify(sse).broadcastScheduleUpdate(eq("FAC01"), anyMap());
    }

    @Test
    void createRollsBackPreviouslyLockedSlotWhenSecondLockFails() {
        LocalDate tomorrow = LocalDate.now().plusDays(1);
        MaintenanceDocument.Window w = new MaintenanceDocument.Window();
        w.setDay(tomorrow.toString());
        w.setFromSlot("08:00");
        w.setToSlot("10:00");

        MaintenanceDocument req = new MaintenanceDocument();
        req.setFacilityId("FAC01");
        req.setCourtId("FAC01-BM-02");
        req.setWindows(List.of(w));

        when(bookings.findByCourtIdAndBookingDate(anyString(), anyString())).thenReturn(List.of());
        when(slots.findOccupiedSlots("FAC01-BM-02", tomorrow)).thenReturn(List.of());
        when(slots.lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(8, 0)), anyString())).thenReturn(true);
        when(slots.lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(9, 0)), anyString())).thenReturn(false);

        AppException ex = assertThrows(AppException.class, () -> service.create(req));
        assertEquals(ErrorCode.SLOT_ALREADY_BOOKED, ex.getErrorCode());
        verify(slots).releaseMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(8, 0)), anyString());
        verify(maintenance, never()).save(any());
    }

    @Test
    void resolveCancelFullRefundDelegatesToBookingService() {
        MaintenanceDocument.AffectedBooking ab = new MaintenanceDocument.AffectedBooking();
        ab.setBookingId("BK100");
        MaintenanceDocument doc = new MaintenanceDocument();
        doc.setId("MAINT01");
        doc.setFacilityId("FAC01");
        doc.setAffectedBookings(List.of(ab));

        when(maintenance.findById("MAINT01")).thenReturn(Optional.of(doc));
        when(maintenance.save(any(MaintenanceDocument.class))).thenAnswer(inv -> inv.getArgument(0));

        MaintenanceDocument updated = service.resolve("MAINT01", "BK100", "CANCEL_FULL_REFUND", null, null, null);

        ArgumentCaptor<CancelBookingRequest> captor = ArgumentCaptor.forClass(CancelBookingRequest.class);
        verify(bookingService).cancelBooking(eq("BK100"), captor.capture(), eq("01JU0020"), eq("OWNER"));
        assertEquals("MAINTENANCE_FULL_REFUND", captor.getValue().getReason());
        assertEquals("CANCEL_FULL_REFUND", updated.getAffectedBookings().get(0).getResolution());
    }

    @Test
    void completeReleasesAllMaintenanceSlotsAndBroadcastsUpdate() {
        LocalDate tomorrow = LocalDate.now().plusDays(1);
        MaintenanceDocument.Window w = new MaintenanceDocument.Window();
        w.setDay(tomorrow.toString());
        w.setFromSlot("08:00");
        w.setToSlot("10:00");

        MaintenanceDocument doc = new MaintenanceDocument();
        doc.setId("MAINT01");
        doc.setFacilityId("FAC01");
        doc.setCourtId("FAC01-BM-02");
        doc.setWindows(List.of(w));

        when(maintenance.findById("MAINT01")).thenReturn(Optional.of(doc));
        when(maintenance.save(any(MaintenanceDocument.class))).thenAnswer(inv -> inv.getArgument(0));

        MaintenanceDocument done = service.complete("MAINT01");

        assertEquals("DONE", done.getStatus());
        assertNotNull(done.getCompletedAt());
        verify(slots).releaseMaintenanceSlot("FAC01-BM-02", tomorrow, LocalTime.of(8, 0), "MAINT01");
        verify(slots).releaseMaintenanceSlot("FAC01-BM-02", tomorrow, LocalTime.of(9, 0), "MAINT01");
        verify(sse).broadcastScheduleUpdate(eq("FAC01"), anyMap());
    }

    @Test
    void createAllowsHalfHourWindowWhenFacilityUses30MinuteSlots() {
        com.huit.sportsbooking.repository.mongo.FacilityMongoRepository facRepo =
                mock(com.huit.sportsbooking.repository.mongo.FacilityMongoRepository.class);
        com.huit.sportsbooking.model.mongo.FacilityDocument fac =
                new com.huit.sportsbooking.model.mongo.FacilityDocument();
        fac.setId("FAC01");
        fac.setHours(new com.huit.sportsbooking.model.mongo.FacilityDocument.Hours("06:00", "22:00", 30));
        when(facRepo.findById("FAC01")).thenReturn(Optional.of(fac));

        MaintenanceService svc30 = new MaintenanceService(maintenance, bookings, notifications, slots, sse, bookingService, facRepo);
        LocalDate tomorrow = LocalDate.now().plusDays(1);
        MaintenanceDocument.Window w = new MaintenanceDocument.Window();
        w.setDay(tomorrow.toString());
        w.setFromSlot("14:30");
        w.setToSlot("16:00");

        MaintenanceDocument req = new MaintenanceDocument();
        req.setFacilityId("FAC01");
        req.setCourtId("FAC01-BM-02");
        req.setReason("LIGHT");
        req.setWindows(List.of(w));

        when(bookings.findByCourtIdAndBookingDate("FAC01-BM-02", tomorrow.toString())).thenReturn(List.of());
        when(slots.findOccupiedSlots("FAC01-BM-02", tomorrow)).thenReturn(List.of());
        when(slots.lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), any(LocalTime.class), anyString())).thenReturn(true);
        when(maintenance.save(any(MaintenanceDocument.class))).thenAnswer(inv -> inv.getArgument(0));

        MaintenanceDocument saved = svc30.create(req);

        assertEquals("ACTIVE", saved.getStatus());
        verify(slots).lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(14, 30)), anyString());
        verify(slots).lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(15, 0)), anyString());
        verify(slots).lockMaintenanceSlot(eq("FAC01-BM-02"), eq(tomorrow), eq(LocalTime.of(15, 30)), anyString());
    }
}
