package com.huit.sportsbooking.service.stats;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.service.booking.BookingService;
import com.huit.sportsbooking.dto.booking.RescheduleBookingRequest;
import com.huit.sportsbooking.dto.booking.CancelBookingRequest;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.MaintenanceDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.MaintenanceMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class MaintenanceService {
    private final MaintenanceMongoRepository maintenance;
    private final BookingMongoRepository bookings;
    private final NotificationMongoRepository notifications;
    private final SlotStateCassandraDao slots;
    private final SseHub sse;
    private final BookingService bookingService;
    private final FacilityMongoRepository facilities;

    public MaintenanceService(MaintenanceMongoRepository m, BookingMongoRepository b, NotificationMongoRepository n, SlotStateCassandraDao s, SseHub hub, BookingService bookingService) {
        this(m, b, n, s, hub, bookingService, null);
    }

    @Autowired
    public MaintenanceService(MaintenanceMongoRepository m, BookingMongoRepository b, NotificationMongoRepository n, SlotStateCassandraDao s, SseHub hub, BookingService bookingService, FacilityMongoRepository facilities) {
        maintenance=m; bookings=b; notifications=n; slots=s; sse=hub; this.bookingService=bookingService; this.facilities=facilities;
    }

    private int resolveSlotMinutes(String facilityId) {
        if (facilities == null || facilityId == null) return 60;
        return facilities.findById(facilityId)
                .map(FacilityDocument::getHours)
                .map(FacilityDocument.Hours::getSlotMinutes)
                .filter(m -> m == 30 || m == 60)
                .orElse(60);
    }
    public MaintenanceDocument create(MaintenanceDocument request) {
        if (request.getCourtId()==null || request.getFacilityId()==null || request.getWindows()==null || request.getWindows().isEmpty()) throw new AppException(ErrorCode.INVALID_REQUEST,"Cần chọn sân và ít nhất một khoảng bảo trì");
        request.setId(IdGenerator.nextId("MAINT")); request.setReportedBy(UserContext.getCurrentUserId()); request.setCreatedAt(Instant.now()); request.setStatus("SCHEDULED");
        List<MaintenanceDocument.AffectedBooking> affected = new ArrayList<>();
        List<Map.Entry<LocalDate,LocalTime>> locked = new ArrayList<>();
        Map<String, Set<LocalTime>> occupied = new HashMap<>();
        int stepMinutes = resolveSlotMinutes(request.getFacilityId());
        LocalDate todayVn = LocalDate.now(IdGenerator.VN_ZONE);
        LocalTime nowVn = LocalTime.now(IdGenerator.VN_ZONE);
        for (var window: request.getWindows()) {
            LocalDate day=LocalDate.parse(window.getDay()); LocalTime from=LocalTime.parse(window.getFromSlot()), to=LocalTime.parse(window.getToSlot());
            if (day.isBefore(todayVn) || !from.isBefore(to) || from.getMinute() % stepMinutes != 0 || to.getMinute() % stepMinutes != 0
                    || from.isBefore(LocalTime.of(5,0)) || to.isAfter(LocalTime.of(22,0)))
                throw new AppException(ErrorCode.INVALID_REQUEST,"Ngày hoặc khung giờ bảo trì không hợp lệ (chỉ nhận ngày hiện tại/tương lai, khung bội số " + stepMinutes + " phút trong khoảng 05:00–22:00)");
            if (day.equals(todayVn) && !from.isAfter(nowVn))
                throw new AppException(ErrorCode.INVALID_REQUEST,"Khung giờ bảo trì trong ngày phải bắt đầu trong tương lai");
            for (BookingDocument booking: bookings.findByCourtIdAndBookingDate(request.getCourtId(),window.getDay())) {
                if (List.of("CONFIRMED","CHECKED_IN").contains(booking.getStatus()) && booking.getSlotStarts()!=null && booking.getSlotStarts().stream().anyMatch(t -> !LocalTime.parse(t).isBefore(from) && LocalTime.parse(t).isBefore(to))) {
                    var ab=new MaintenanceDocument.AffectedBooking(); ab.setBookingId(booking.getId()); affected.add(ab);
                }
            }
            Set<LocalTime> already=occupied.computeIfAbsent(window.getDay(),d->slots.findOccupiedSlots(request.getCourtId(),day).stream().map(x->x.getSlotStart()).collect(java.util.stream.Collectors.toSet()));
            for(LocalTime t=from;t.isBefore(to);t=t.plusMinutes(stepMinutes)) {
                if(already.contains(t)) continue; // Khung đã đặt được giữ nguyên và liệt kê để chủ sân xử lý.
                if(!slots.lockMaintenanceSlot(request.getCourtId(),day,t,request.getId())) {
                    locked.forEach(x->slots.releaseMaintenanceSlot(request.getCourtId(),x.getKey(),x.getValue(),request.getId()));
                    throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,"Có khung giờ đã đặt hoặc đã khóa bảo trì: "+t);
                }
                locked.add(Map.entry(day,t));
                already.add(t);
            }
        }
        request.setAffectedBookings(affected); request.setStatus("ACTIVE");
        MaintenanceDocument saved=maintenance.save(request);
        for(var ab:affected) bookings.findById(ab.getBookingId()).ifPresent(booking->{
            NotificationDocument note=new NotificationDocument(); note.setId(IdGenerator.nextId("NOTIF")); note.setUserId(booking.getUserId()); note.setType("MAINTENANCE_AFFECTED"); note.setTitle("Đơn đặt bị ảnh hưởng bởi lịch bảo trì"); note.setRefs(Map.of("maintenanceId",saved.getId(),"bookingId",booking.getId())); note.setCreatedAt(Instant.now()); notifications.save(note); sse.sendToUser(booking.getUserId(),"maintenance-affected",note);
        });
        sse.broadcastScheduleUpdate(request.getFacilityId(),Map.of("type","MAINTENANCE_LOCKED","maintenanceId",saved.getId(),"courtId",saved.getCourtId()));
        return saved;
    }
    public List<MaintenanceDocument> list(String facilityId) { return maintenance.findByFacilityIdAndStatus(facilityId,"ACTIVE"); }
    public MaintenanceDocument find(String id) { return maintenance.findById(id).orElseThrow(()->new AppException(ErrorCode.RESOURCE_NOT_FOUND,"Không tìm thấy lịch bảo trì")); }
    public MaintenanceDocument resolve(String id,String bookingId,String resolution,String newCourtId,LocalDate newBookingDate,List<String> newSlotStarts) {
        MaintenanceDocument doc=find(id);
        var affected=doc.getAffectedBookings()==null?List.<MaintenanceDocument.AffectedBooking>of():doc.getAffectedBookings();
        var item=affected.stream().filter(x->bookingId.equals(x.getBookingId())).findFirst().orElseThrow(()->new AppException(ErrorCode.RESOURCE_NOT_FOUND,"Đơn đặt không thuộc lịch bảo trì này"));
        if(!List.of("RESCHEDULE_COURT","RESCHEDULE_TIME","CANCEL_FULL_REFUND").contains(resolution)) throw new AppException(ErrorCode.INVALID_REQUEST,"Phương án xử lý không hợp lệ");
        String actor=UserContext.getCurrentUserId();
        if("CANCEL_FULL_REFUND".equals(resolution)) {
            CancelBookingRequest cancel=new CancelBookingRequest(); cancel.setReason("MAINTENANCE_FULL_REFUND");
            bookingService.cancelBooking(bookingId,cancel,actor,"OWNER");
        } else {
            BookingDocument booking=bookings.findById(bookingId).orElseThrow(()->new AppException(ErrorCode.RESOURCE_NOT_FOUND,"Không tìm thấy đơn đặt"));
            RescheduleBookingRequest request=new RescheduleBookingRequest();
            request.setNewCourtId("RESCHEDULE_COURT".equals(resolution)?newCourtId:booking.getCourtId());
            request.setNewBookingDate(newBookingDate==null?LocalDate.parse(booking.getBookingDate()):newBookingDate);
            request.setNewSlotStarts(newSlotStarts==null || newSlotStarts.isEmpty()?booking.getSlotStarts():newSlotStarts);
            request.setReason("Đổi lịch do bảo trì "+id);
            bookingService.rescheduleBooking(bookingId,request,actor,"OWNER");
        }
        item.setResolution(resolution); item.setNewCourtId(newCourtId); doc.setAffectedBookings(affected); return maintenance.save(doc);
    }
    public MaintenanceDocument complete(String id) {
        MaintenanceDocument doc=maintenance.findById(id).orElseThrow(()->new AppException(ErrorCode.RESOURCE_NOT_FOUND,"Không tìm thấy lịch bảo trì"));
        int stepMinutes = resolveSlotMinutes(doc.getFacilityId());
        for(var w:doc.getWindows()) for(LocalTime t=LocalTime.parse(w.getFromSlot());t.isBefore(LocalTime.parse(w.getToSlot()));t=t.plusMinutes(stepMinutes)) slots.releaseMaintenanceSlot(doc.getCourtId(),LocalDate.parse(w.getDay()),t,id);
        doc.setStatus("DONE"); doc.setCompletedAt(Instant.now()); MaintenanceDocument saved=maintenance.save(doc);
        sse.broadcastScheduleUpdate(doc.getFacilityId(),Map.of("type","MAINTENANCE_COMPLETED","maintenanceId",id,"courtId",doc.getCourtId())); return saved;
    }
    public MaintenanceDocument cancel(String id) {
        MaintenanceDocument doc=find(id);
        int stepMinutes = resolveSlotMinutes(doc.getFacilityId());
        for(var w:doc.getWindows()) for(LocalTime t=LocalTime.parse(w.getFromSlot());t.isBefore(LocalTime.parse(w.getToSlot()));t=t.plusMinutes(stepMinutes)) slots.releaseMaintenanceSlot(doc.getCourtId(),LocalDate.parse(w.getDay()),t,id);
        doc.setStatus("CANCELED"); MaintenanceDocument saved=maintenance.save(doc);
        sse.broadcastScheduleUpdate(doc.getFacilityId(),Map.of("type","MAINTENANCE_CANCELED","maintenanceId",id,"courtId",doc.getCourtId())); return saved;
    }
}
