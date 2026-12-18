package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.service.program.ScheduleRangeAvailabilityService;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.EnumSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/staff/schedule")
public class ScheduleAvailabilityApiController {

    private final ScheduleRangeAvailabilityService availability;

    public ScheduleAvailabilityApiController(ScheduleRangeAvailabilityService availability) {
        this.availability = availability;
    }

    public record AvailabilityRangeRequest(
            List<String> courtIds,
            String startDate,
            String endDate,
            List<String> weekdays
    ) {}

    @PostMapping("/availability-range")
    public ApiResponse<ScheduleRangeAvailabilityService.RangeAvailabilityResponse> checkRange(
            @RequestBody AvailabilityRangeRequest request) {
        if (request == null || request.startDate() == null || request.startDate().isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng chọn ngày bắt đầu kiểm tra lịch sân");
        }
        LocalDate start;
        LocalDate end;
        try {
            start = LocalDate.parse(request.startDate().trim());
            end = (request.endDate() == null || request.endDate().isBlank())
                    ? start
                    : LocalDate.parse(request.endDate().trim());
        } catch (Exception e) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Định dạng ngày không hợp lệ (YYYY-MM-DD)");
        }
        Set<DayOfWeek> days = EnumSet.noneOf(DayOfWeek.class);
        if (request.weekdays() != null) {
            for (String w : request.weekdays()) {
                if (w == null || w.isBlank()) continue;
                try {
                    days.add(DayOfWeek.valueOf(w.trim().toUpperCase(Locale.ROOT)));
                } catch (IllegalArgumentException ignored) {
                    // Bỏ qua thứ không hợp lệ
                }
            }
        }
        return ApiResponse.ok("Kiểm tra lịch trống sân thành công",
                availability.checkAvailability(request.courtIds(), start, end, days));
    }
}
