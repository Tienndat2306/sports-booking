package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.model.mongo.CourseDocument;
import com.huit.sportsbooking.model.mongo.TournamentDocument;
import com.huit.sportsbooking.repository.mongo.CourseMongoRepository;
import com.huit.sportsbooking.repository.mongo.TournamentMongoRepository;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ProgramScheduleBlockerTest {

    @Test
    void blocksCourseWeekdaysAndTimeSlotsOnly() {
        TournamentMongoRepository tourRepo = mock(TournamentMongoRepository.class);
        CourseMongoRepository courseRepo = mock(CourseMongoRepository.class);
        when(tourRepo.findAllByOrderByStartDateAsc()).thenReturn(List.of());

        CourseDocument course = new CourseDocument();
        course.setId("COURSE-BM-01");
        course.setCourtId("FAC01-BM-01");
        course.setTitle("Cầu lông Cơ bản");
        course.setScheduleText("Thứ 3 – Thứ 5 – Thứ 7 · 18:00 – 19:30");
        course.setStartDate("2026-12-01");
        course.setEndDate("2026-12-31");
        course.setStatus("OPEN");
        when(courseRepo.findAllByOrderByStartDateAsc()).thenReturn(List.of(course));

        ProgramScheduleBlocker blocker = new ProgramScheduleBlocker(tourRepo, courseRepo);
        List<String> slots = List.of("17:30", "18:00", "18:30", "19:00", "19:30");

        // 2026-12-15 là Thứ 3 -> khóa 18:00, 18:30, 19:00 (không khóa 17:30 và 19:30)
        LocalDate tuesday = LocalDate.of(2026, 12, 15);
        assertEquals(DayOfWeek.TUESDAY, tuesday.getDayOfWeek());
        Map<String, String> blockedTue = blocker.findBlockedSlots(List.of("FAC01-BM-01"), tuesday, slots);
        assertEquals(3, blockedTue.size());
        assertTrue(blockedTue.containsKey("18:00"));
        assertTrue(blockedTue.containsKey("18:30"));
        assertTrue(blockedTue.containsKey("19:00"));
        assertFalse(blockedTue.containsKey("17:30"));
        assertFalse(blockedTue.containsKey("19:30"));

        // 2026-12-16 là Thứ 4 -> không trùng ngày học -> không khóa
        LocalDate wednesday = LocalDate.of(2026, 12, 16);
        assertTrue(blocker.findBlockedSlots(List.of("FAC01-BM-01"), wednesday, slots).isEmpty());
    }

    @Test
    void blocksTournamentCourtsAcrossTournamentDates() {
        TournamentMongoRepository tourRepo = mock(TournamentMongoRepository.class);
        CourseMongoRepository courseRepo = mock(CourseMongoRepository.class);
        when(courseRepo.findAllByOrderByStartDateAsc()).thenReturn(List.of());

        TournamentDocument tour = new TournamentDocument();
        tour.setId("TOUR-01");
        tour.setTitle("Cúp Sân 7 Mở rộng");
        tour.setCourtIds(List.of("FAC01-FB7-01"));
        tour.setStartDate("2026-12-20");
        tour.setEndDate("2026-12-22");
        tour.setStatus("OPEN");
        when(tourRepo.findAllByOrderByStartDateAsc()).thenReturn(List.of(tour));

        ProgramScheduleBlocker blocker = new ProgramScheduleBlocker(tourRepo, courseRepo);
        String conflict = blocker.findFirstConflict(
                List.of("FAC01-FB7-01", "FAC01-FB-01"),
                LocalDate.of(2026, 12, 21),
                List.of("18:00", "18:30"));
        assertNotNull(conflict);
        assertTrue(conflict.contains("Cúp Sân 7 Mở rộng"));
    }

    @Test
    void blocksOnlyTournamentTimeRangeWhenScheduleTextSpecifiesHours() {
        TournamentMongoRepository tourRepo = mock(TournamentMongoRepository.class);
        CourseMongoRepository courseRepo = mock(CourseMongoRepository.class);
        when(courseRepo.findAllByOrderByStartDateAsc()).thenReturn(List.of());

        TournamentDocument tour = new TournamentDocument();
        tour.setId("TOUR-02");
        tour.setTitle("Giải Đấu Buổi Tối");
        tour.setCourtIds(List.of("FAC01-FB-01"));
        tour.setStartDate("2026-12-20");
        tour.setEndDate("2026-12-22");
        tour.setScheduleText("18:00 – 21:00");
        tour.setStatus("OPEN");
        when(tourRepo.findAllByOrderByStartDateAsc()).thenReturn(List.of(tour));

        ProgramScheduleBlocker blocker = new ProgramScheduleBlocker(tourRepo, courseRepo);
        List<String> slots = List.of("09:00", "17:30", "18:00", "18:30", "20:30", "21:00");
        Map<String, String> blocked = blocker.findBlockedSlots(List.of("FAC01-FB-01"), LocalDate.of(2026, 12, 21), slots);

        assertFalse(blocked.containsKey("09:00"));
        assertFalse(blocked.containsKey("17:30"));
        assertTrue(blocked.containsKey("18:00"));
        assertTrue(blocked.containsKey("18:30"));
        assertTrue(blocked.containsKey("20:30"));
        assertFalse(blocked.containsKey("21:00"));
    }
}
