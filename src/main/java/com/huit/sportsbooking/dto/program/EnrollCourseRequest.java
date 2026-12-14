package com.huit.sportsbooking.dto.program;

public record EnrollCourseRequest(
        String studentName,
        String studentPhone,
        String paymentMethod,
        String note
) {}
