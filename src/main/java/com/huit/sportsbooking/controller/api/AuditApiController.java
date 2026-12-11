package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.audit.AuditPage;
import com.huit.sportsbooking.service.account.AuditQueryService;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/audit")
public class AuditApiController {
    private final AuditQueryService service;
    public AuditApiController(AuditQueryService service) { this.service = service; }

    @GetMapping
    public ApiResponse<AuditPage> list(@RequestParam(required = false) String day,
            @RequestParam(required = false) String type, @RequestParam(required = false) String userId,
            @RequestParam(required = false) String month, @RequestParam(defaultValue = "20") String size,
            @RequestParam(required = false) String cursor) {
        int limit;
        try { limit = Integer.parseInt(size); }
        catch (NumberFormatException ex) { throw new AppException(ErrorCode.INVALID_REQUEST, "size phải là số nguyên"); }
        return ApiResponse.ok(service.list(UserContext.getCurrentRole(), day, type, userId, month, limit, cursor));
    }
}
