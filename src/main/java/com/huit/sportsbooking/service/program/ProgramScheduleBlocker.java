package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.model.mongo.CourseDocument;
import com.huit.sportsbooking.model.mongo.TournamentDocument;
import com.huit.sportsbooking.repository.mongo.CourseMongoRepository;
import com.huit.sportsbooking.repository.mongo.TournamentMongoRepository;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/**
 * Tự động xác định các khung giờ bị khóa trên lịch sân do Khóa học hoặc Giải đấu đang hoạt động,
 * giúp chống đặt sân trùng giờ dạy học hoặc giờ thi đấu giải.
 */
@Service
public class ProgramScheduleBlocker {

    private static final Pattern TIME_RANGE_PATTERN = Pattern.compile("(\\d{1,2}:\\d{2})\\s*[–\\-]\\s*(\\d{1,2}:\\d{2})");
    private static final Set<String> ACTIVE_TOURNAMENT_STATUSES = Set.of("OPEN", "IN_PROGRESS");
    private static final Set<String> ACTIVE_COURSE_STATUSES = Set.of("OPEN", "FULL", "IN_PROGRESS");

    private final TournamentMongoRepository tournaments;
    private final CourseMongoRepository courses;

    public ProgramScheduleBlocker(TournamentMongoRepository tournaments, CourseMongoRepository courses) {
        this.tournaments = tournaments;
        this.courses = courses;
    }

    /**
     * Trả về map slotStart ("HH:mm") -> lý do khóa cho tập sân liên quan trong ngày `day`.
     */
    public Map<String, String> findBlockedSlots(List<String> courtIds, LocalDate day, List<String> allSlotStarts) {
        if (courtIds == null || courtIds.isEmpty() || day == null || allSlotStarts == null || allSlotStarts.isEmpty()) {
            return Map.of();
        }
        Set<String> courtSet = new HashSet<>(courtIds);
        Map<String, String> blocked = new LinkedHashMap<>();

        // 1. Giải đấu đang mở / đang diễn ra có sân trùng trong ngày thi đấu
        List<TournamentDocument> allTours = tournaments.findAllByOrderByStartDateAsc();
        if (allTours != null) {
            for (TournamentDocument t : allTours) {
                if (t == null || t.getStatus() == null || !ACTIVE_TOURNAMENT_STATUSES.contains(t.getStatus().toUpperCase(Locale.ROOT))) {
                    continue;
                }
                if (t.getCourtIds() == null || t.getCourtIds().stream().noneMatch(courtSet::contains)) {
                    continue;
                }
                LocalDate start = parseDateSafe(t.getStartDate());
                LocalDate end = parseDateSafe(t.getEndDate());
                if (start == null) continue;
                if (end == null) end = start;
                if (!day.isBefore(start) && !day.isAfter(end)) {
                    Set<DayOfWeek> tourDays = parseWeekdays(t.getScheduleText());
                    if (!tourDays.isEmpty() && !tourDays.contains(day.getDayOfWeek())) {
                        continue;
                    }
                    LocalTime[] range = parseTimeRange(t.getScheduleText());
                    String label = "Giải đấu: " + (t.getTitle() == null ? t.getId() : t.getTitle());
                    for (String slot : allSlotStarts) {
                        if (range == null) {
                            blocked.putIfAbsent(slot, label);
                        } else {
                            LocalTime slotTime = parseTimeSafe(slot);
                            if (slotTime != null && !slotTime.isBefore(range[0]) && slotTime.isBefore(range[1])) {
                                blocked.putIfAbsent(slot, label);
                            }
                        }
                    }
                }
            }
        }

        // 2. Khóa học đang tuyển / đủ chỗ / đang diễn ra có sân trùng đúng thứ & khung giờ
        List<CourseDocument> allCourses = courses.findAllByOrderByStartDateAsc();
        if (allCourses != null) {
            DayOfWeek dow = day.getDayOfWeek();
            for (CourseDocument c : allCourses) {
                if (c == null || c.getStatus() == null || !ACTIVE_COURSE_STATUSES.contains(c.getStatus().toUpperCase(Locale.ROOT))) {
                    continue;
                }
                if (c.getCourtId() == null || c.getCourtId().isBlank() || !courtSet.contains(c.getCourtId().trim())) {
                    continue;
                }
                LocalDate start = parseDateSafe(c.getStartDate());
                LocalDate end = parseDateSafe(c.getEndDate());
                if (start == null) continue;
                if (end == null) end = start.plusWeeks(Math.max(1, c.getTotalSessions() / 2));
                if (day.isBefore(start) || day.isAfter(end)) continue;

                Set<DayOfWeek> days = parseWeekdays(c.getScheduleText());
                if (!days.isEmpty() && !days.contains(dow)) continue;

                LocalTime[] range = parseTimeRange(c.getScheduleText());
                if (range == null) continue;
                String label = "Khóa học: " + (c.getTitle() == null ? c.getId() : c.getTitle());
                for (String slot : allSlotStarts) {
                    LocalTime slotTime = parseTimeSafe(slot);
                    if (slotTime != null && !slotTime.isBefore(range[0]) && slotTime.isBefore(range[1])) {
                        blocked.putIfAbsent(slot, label);
                    }
                }
            }
        }

        return blocked;
    }

    public String findFirstConflict(List<String> courtIds, LocalDate day, List<String> requestedSlots) {
        Map<String, String> blocked = findBlockedSlots(courtIds, day, requestedSlots);
        if (blocked.isEmpty()) return null;
        for (String s : requestedSlots) {
            if (blocked.containsKey(s)) {
                return blocked.get(s) + " (khung " + s + ")";
            }
        }
        return null;
    }

    public static Set<DayOfWeek> parseWeekdays(String scheduleText) {
        if (scheduleText == null || scheduleText.isBlank()) return Set.of();
        String s = scheduleText.toLowerCase(Locale.ROOT);
        Set<DayOfWeek> result = EnumSet.noneOf(DayOfWeek.class);
        if (s.contains("thứ 2") || s.contains("thu 2") || s.matches(".*\\bt2\\b.*")) result.add(DayOfWeek.MONDAY);
        if (s.contains("thứ 3") || s.contains("thu 3") || s.matches(".*\\bt3\\b.*")) result.add(DayOfWeek.TUESDAY);
        if (s.contains("thứ 4") || s.contains("thu 4") || s.matches(".*\\bt4\\b.*")) result.add(DayOfWeek.WEDNESDAY);
        if (s.contains("thứ 5") || s.contains("thu 5") || s.matches(".*\\bt5\\b.*")) result.add(DayOfWeek.THURSDAY);
        if (s.contains("thứ 6") || s.contains("thu 6") || s.matches(".*\\bt6\\b.*")) result.add(DayOfWeek.FRIDAY);
        if (s.contains("thứ 7") || s.contains("thu 7") || s.matches(".*\\bt7\\b.*")) result.add(DayOfWeek.SATURDAY);
        if (s.contains("chủ nhật") || s.contains("chu nhat") || s.matches(".*\\bcn\\b.*")) result.add(DayOfWeek.SUNDAY);
        return result;
    }

    public static LocalTime[] parseTimeRange(String scheduleText) {
        if (scheduleText == null || scheduleText.isBlank()) return null;
        Matcher m = TIME_RANGE_PATTERN.matcher(scheduleText);
        if (!m.find()) return null;
        LocalTime start = parseTimeSafe(m.group(1));
        LocalTime end = parseTimeSafe(m.group(2));
        if (start == null || end == null || !end.isAfter(start)) return null;
        return new LocalTime[]{start, end};
    }

    private LocalDate parseDateSafe(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return LocalDate.parse(raw.trim());
        } catch (Exception ignored) {
            return null;
        }
    }

    private static LocalTime parseTimeSafe(String raw) {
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
