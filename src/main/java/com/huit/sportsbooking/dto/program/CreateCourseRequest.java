package com.huit.sportsbooking.dto.program;

import com.huit.sportsbooking.model.mongo.CourseDocument;
import java.util.List;

public record CreateCourseRequest(
        String facilityId,
        String courtId,
        String sportCode,
        String title,
        String description,
        String coachName,
        String coachBio,
        List<CourseDocument.Instructor> instructors,
        String level,
        String scheduleText,
        int totalSessions,
        String startDate,
        String endDate,
        Integer minStudents,
        int maxStudents,
        long feeVnd
) {
    public CreateCourseRequest(
            String facilityId,
            String courtId,
            String sportCode,
            String title,
            String description,
            String coachName,
            String coachBio,
            List<CourseDocument.Instructor> instructors,
            String level,
            String scheduleText,
            int totalSessions,
            String startDate,
            String endDate,
            int maxStudents,
            long feeVnd) {
        this(facilityId, courtId, sportCode, title, description, coachName, coachBio, instructors,
                level, scheduleText, totalSessions, startDate, endDate, null, maxStudents, feeVnd);
    }
}
