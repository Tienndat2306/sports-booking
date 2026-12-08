package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.SlotPriceResponse;
import com.huit.sportsbooking.service.catalog.CourtPricingService;
import org.springframework.web.bind.annotation.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;

@RestController
@RequestMapping("/api/v1/courts/{courtId}/price")
public class CourtPriceApiController {
    private final CourtPricingService service;
    public CourtPriceApiController(CourtPricingService service) { this.service = service; }
    @GetMapping
    public ApiResponse<SlotPriceResponse> get(@PathVariable String courtId, @RequestParam(required = false) String day,
                                             @RequestParam(required = false) String slotStart) {
        if (day == null || !day.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw invalid();
        LocalDate parsed;
        try { parsed = LocalDate.parse(day); }
        catch (DateTimeParseException ex) { throw invalid(); }
        return ApiResponse.ok(service.resolve(courtId, parsed, slotStart));
    }
    private AppException invalid() { return new AppException(ErrorCode.INVALID_REQUEST, "day cần là ngày hợp lệ theo yyyy-MM-dd"); }
}
