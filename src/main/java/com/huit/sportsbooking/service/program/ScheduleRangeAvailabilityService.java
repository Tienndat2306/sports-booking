package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.MaintenanceDocument;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.MaintenanceMongoRepository;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Kiểm tra khả dụng khung giờ trên một hoặc nhiều sân trong khoảng ngày (có lọc theo thứ trong tuần).
 * Dùng chung cho giao diện chọn khung giờ trực quan và kiểm tra xung đột ở Khóa học, Giải đấu, Bảo trì.
 */
@Service
public class ScheduleRangeAvailabilityService {

    private static final int MAX_RANGE_DAYS = 90;
    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");

    private final CourtMongoRepository courts;
    private final FacilityMongoRepository facilities;
    private final BookingMongoRepository bookings;
    private final MaintenanceMongoRepository maintenance;
    private final ProgramScheduleBlocker programBlocker;

    @Autowired
    public ScheduleRangeAvailabilityService(
            CourtMongoRepository courts,
            FacilityMongoRepository facilities,
            BookingMongoRepository bookings,
            MaintenanceMongoRepository maintenance,
            ProgramScheduleBlocker programBlocker) {
        this.courts = courts;
        this.facilities = facilities;
        this.bookings = bookings;
        this.maintenance = maintenance;
        this.programBlocker = programBlocker;
    }

    public record ConflictDetail(String day, String courtId, String type, String reason) {}

    public record RangeSlotItem(
            String slotStart,
            String slotEnd,
            String status,          // FREE | BOOKED | MAINTENANCE | EVENT_LOCKED | PAST
            int conflictCount,
            int bookingConflictCount,
            List<ConflictDetail> conflicts
    ) {}

    public record RangeAvailabilityResponse(
            int slotMinutes,
            String openTime,
            String closeTime,
            int matchedDays,
            List<String> courtsChecked,
            List<RangeSlotItem> slots
    ) {}

    public RangeAvailabilityResponse checkAvailability(
            List<String> rawCourtIds,
            LocalDate startDate,
            LocalDate endDate,
            Set<DayOfWeek> weekdays) {
        if (rawCourtIds == null || rawCourtIds.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng chọn ít nhất một sân");
        }
        if (startDate == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng chọn ngày bắt đầu");
        }
        LocalDate effectiveEnd = (endDate == null || endDate.isBefore(startDate)) ? startDate : endDate;
        if (startDate.plusDays(MAX_RANGE_DAYS).isBefore(effectiveEnd)) {
            effectiveEnd = startDate.plusDays(MAX_RANGE_DAYS);
        }

        List<String> requestedCourts = rawCourtIds.stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isBlank())
                .distinct()
                .toList();
        if (requestedCourts.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Danh sách mã sân không hợp lệ");
        }

        // Xác định giờ mở cửa, đóng cửa, bước khung giờ và các sân liên quan (kể cả sân ghép/sân con)
        LocalTime openTime = LocalTime.of(6, 0);
        LocalTime closeTime = LocalTime.of(22, 0);
        int slotMinutes = 30;
        Set<String> facilityIds = new LinkedHashSet<>();
        Map<String, List<String>> relatedCourtsByRequested = new LinkedHashMap<>();

        for (String cid : requestedCourts) {
            CourtDocument court = courts.findById(cid).orElse(null);
            Set<String> related = new LinkedHashSet<>();
            related.add(cid);
            if (court != null) {
                if (court.getFacilityId() != null) {
                    facilityIds.add(court.getFacilityId());
                }
                if (court.getChildCourtIds() != null) {
                    court.getChildCourtIds().stream().filter(Objects::nonNull).forEach(related::add);
                }
                List<CourtDocument> parents = courts.findByChildCourtIdsContaining(cid);
                if (parents != null) {
                    parents.stream().filter(Objects::nonNull).map(CourtDocument::getId).filter(Objects::nonNull).forEach(related::add);
                }
            }
            relatedCourtsByRequested.put(cid, new ArrayList<>(related));
        }

        if (!facilityIds.isEmpty()) {
            FacilityDocument fac = facilities.findById(facilityIds.iterator().next()).orElse(null);
            if (fac != null && fac.getHours() != null) {
                LocalTime parsedOpen = parseTimeSafe(fac.getHours().getOpen());
                LocalTime parsedClose = parseTimeSafe(fac.getHours().getClose());
                if (parsedOpen != null) openTime = parsedOpen;
                if (parsedClose != null && parsedClose.isAfter(openTime)) closeTime = parsedClose;
                if (fac.getHours().getSlotMinutes() == 30 || fac.getHours().getSlotMinutes() == 60) {
                    slotMinutes = fac.getHours().getSlotMinutes();
                }
            }
        }

        List<String> allSlotStarts = new ArrayList<>();
        for (LocalTime t = openTime; t.isBefore(closeTime); t = t.plusMinutes(slotMinutes)) {
            allSlotStarts.add(t.format(HH_MM));
        }

        // Tập hợp các ngày khớp thứ trong tuần
        List<LocalDate> matchedDates = new ArrayList<>();
        Set<DayOfWeek> dayFilter = (weekdays == null || weekdays.isEmpty()) ? Set.of() : weekdays;
        for (LocalDate d = startDate; !d.isAfter(effectiveEnd); d = d.plusDays(1)) {
            if (dayFilter.isEmpty() || dayFilter.contains(d.getDayOfWeek())) {
                matchedDates.add(d);
            }
        }

        // Nạp tất cả lịch bảo trì đang ACTIVE của các cơ sở liên quan 1 lần
        List<MaintenanceDocument> activeMaintenances = new ArrayList<>();
        if (maintenance != null) {
            for (String fid : facilityIds) {
                List<MaintenanceDocument> list = maintenance.findByFacilityIdAndStatus(fid, "ACTIVE");
                if (list != null) activeMaintenances.addAll(list);
            }
        }

        Map<String, List<ConflictDetail>> conflictsBySlot = new LinkedHashMap<>();
        allSlotStarts.forEach(s -> conflictsBySlot.put(s, new ArrayList<>()));

        Instant now = Instant.now();
        LocalDate todayVn = LocalDate.now(IdGenerator.VN_ZONE);
        LocalTime nowVn = LocalTime.now(IdGenerator.VN_ZONE);

        for (LocalDate day : matchedDates) {
            String dayStr = day.toString();
            for (Map.Entry<String, List<String>> entry : relatedCourtsByRequested.entrySet()) {
                String reqCourtId = entry.getKey();
                List<String> relatedCourts = entry.getValue();
                Set<String> relatedSet = new HashSet<>(relatedCourts);

                // 1. Đơn đặt sân đang chiếm chỗ (CONFIRMED, CHECKED_IN, HELD chưa hết hạn)
                for (String cid : relatedCourts) {
                    List<BookingDocument> dayBookings = bookings.findByCourtIdAndBookingDate(cid, dayStr);
                    if (dayBookings == null) continue;
                    for (BookingDocument b : dayBookings) {
                        if (b == null || b.getStatus() == null || b.getSlotStarts() == null) continue;
                        String st = b.getStatus().toUpperCase(Locale.ROOT);
                        boolean active = "CONFIRMED".equals(st) || "CHECKED_IN".equals(st)
                                || ("HELD".equals(st) && (b.getHoldExpiresAt() == null || b.getHoldExpiresAt().isAfter(now)));
                        if (!active) continue;
                        String label = (b.getCode() != null && !b.getCode().isBlank() ? "Đơn " + b.getCode() : "Đã đặt sân")
                                + (!cid.equals(reqCourtId) ? " (trùng sân " + cid + ")" : "");
                        for (String s : b.getSlotStarts()) {
                            if (s != null && conflictsBySlot.containsKey(s.trim())) {
                                addConflictIfAbsent(conflictsBySlot.get(s.trim()),
                                        new ConflictDetail(dayStr, reqCourtId, "BOOKED", label));
                            }
                        }
                    }
                }

                // 2. Bảo trì đang hoạt động
                for (MaintenanceDocument m : activeMaintenances) {
                    if (m == null || m.getCourtId() == null || !relatedSet.contains(m.getCourtId()) || m.getWindows() == null) {
                        continue;
                    }
                    for (MaintenanceDocument.Window w : m.getWindows()) {
                        if (w == null || !dayStr.equals(w.getDay())) continue;
                        LocalTime from = parseTimeSafe(w.getFromSlot());
                        LocalTime to = parseTimeSafe(w.getToSlot());
                        if (from == null || to == null) continue;
                        String label = "Bảo trì sân" + (m.getReason() != null && !m.getReason().isBlank() ? " (" + m.getReason() + ")" : "");
                        for (String s : allSlotStarts) {
                            LocalTime st = parseTimeSafe(s);
                            if (st != null && !st.isBefore(from) && st.isBefore(to)) {
                                addConflictIfAbsent(conflictsBySlot.get(s),
                                        new ConflictDetail(dayStr, reqCourtId, "MAINTENANCE", label));
                            }
                        }
                    }
                }

                // 3. Giải đấu / Khóa học đang hoạt động
                if (programBlocker != null) {
                    Map<String, String> blocked = programBlocker.findBlockedSlots(relatedCourts, day, allSlotStarts);
                    for (Map.Entry<String, String> be : blocked.entrySet()) {
                        if (conflictsBySlot.containsKey(be.getKey())) {
                            addConflictIfAbsent(conflictsBySlot.get(be.getKey()),
                                    new ConflictDetail(dayStr, reqCourtId, "EVENT_LOCKED", be.getValue()));
                        }
                    }
                }
            }
        }

        List<RangeSlotItem> items = new ArrayList<>();
        boolean onlyToday = matchedDates.size() == 1 && matchedDates.get(0).equals(todayVn);
        for (String slotStart : allSlotStarts) {
            LocalTime t = LocalTime.parse(slotStart);
            String slotEnd = t.plusMinutes(slotMinutes).format(HH_MM);
            List<ConflictDetail> list = conflictsBySlot.getOrDefault(slotStart, List.of());
            int bookingConflicts = (int) list.stream().filter(c -> "BOOKED".equals(c.type())).count();

            String status;
            if (!list.isEmpty()) {
                if (list.stream().anyMatch(c -> "BOOKED".equals(c.type()))) {
                    status = "BOOKED";
                } else if (list.stream().anyMatch(c -> "MAINTENANCE".equals(c.type()))) {
                    status = "MAINTENANCE";
                } else {
                    status = "EVENT_LOCKED";
                }
            } else if (onlyToday && !t.isAfter(nowVn)) {
                status = "PAST";
            } else {
                status = "FREE";
            }

            List<ConflictDetail> preview = list.size() > 8 ? list.subList(0, 8) : list;
            items.add(new RangeSlotItem(slotStart, slotEnd, status, list.size(), bookingConflicts, preview));
        }

        return new RangeAvailabilityResponse(
                slotMinutes,
                openTime.format(HH_MM),
                closeTime.format(HH_MM),
                matchedDates.size(),
                requestedCourts,
                items
        );
    }

    /**
     * Trả về thông báo lỗi xung đột đầu tiên nếu khoảng giờ [fromTime, toTime) bị trùng lịch sân.
     * Nếu fromTime/toTime là null thì kiểm tra toàn bộ khung giờ trong ngày.
     */
    public String findFirstConflictMessage(
            List<String> courtIds,
            LocalDate startDate,
            LocalDate endDate,
            Set<DayOfWeek> weekdays,
            LocalTime fromTime,
            LocalTime toTime) {
        if (courtIds == null || courtIds.isEmpty() || startDate == null) return null;
        RangeAvailabilityResponse resp = checkAvailability(courtIds, startDate, endDate, weekdays);
        for (RangeSlotItem item : resp.slots()) {
            if (item.conflictCount() <= 0 || item.conflicts().isEmpty()) continue;
            LocalTime slotTime = parseTimeSafe(item.slotStart());
            if (slotTime == null) continue;
            if (fromTime != null && toTime != null && (slotTime.isBefore(fromTime) || !slotTime.isBefore(toTime))) {
                continue;
            }
            ConflictDetail first = item.conflicts().get(0);
            return String.format("Khung %s–%s ngày %s (sân %s) đang bị trùng với %s",
                    item.slotStart(), item.slotEnd(), first.day(), first.courtId(), first.reason());
        }
        return null;
    }

    private void addConflictIfAbsent(List<ConflictDetail> list, ConflictDetail detail) {
        boolean dup = list.stream().anyMatch(x ->
                x.day().equals(detail.day()) && x.courtId().equals(detail.courtId()) && x.reason().equals(detail.reason()));
        if (!dup) list.add(detail);
    }

    private LocalTime parseTimeSafe(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            String[] parts = raw.trim().split(":");
            if (parts.length != 2) return null;
            return LocalTime.of(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]));
        } catch (Exception ignored) {
            return null;
        }
    }
}
