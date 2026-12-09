package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.mongo.MaintenanceDocument;
import com.huit.sportsbooking.service.stats.MaintenanceService;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/owner/maintenance")
public class MaintenanceApiController {
    private final MaintenanceService service;
    public MaintenanceApiController(MaintenanceService service) { this.service=service; }
    @PostMapping public ApiResponse<MaintenanceDocument> create(@RequestBody MaintenanceDocument request) { requireOwner(); return ApiResponse.ok("Đã tạo lịch bảo trì",service.create(request)); }
    @GetMapping public ApiResponse<List<MaintenanceDocument>> list(@RequestParam String facilityId) { requireOwner(); return ApiResponse.ok("Lấy lịch bảo trì thành công",service.list(facilityId)); }
    @GetMapping("/{id}/affected") public ApiResponse<List<MaintenanceDocument.AffectedBooking>> affected(@PathVariable String id) {
        requireOwner();
        var item=service.find(id); return ApiResponse.ok("Lấy danh sách đơn bị ảnh hưởng",item.getAffectedBookings());
    }
    @PostMapping("/{id}/complete") public ApiResponse<MaintenanceDocument> complete(@PathVariable String id) { requireOwner(); return ApiResponse.ok("Đã hoàn tất bảo trì",service.complete(id)); }
    @DeleteMapping("/{id}") public ApiResponse<MaintenanceDocument> cancel(@PathVariable String id) { requireOwner(); return ApiResponse.ok("Đã hủy lịch bảo trì",service.cancel(id)); }
    public record ResolutionRequest(String bookingId,String resolution,String newCourtId,java.time.LocalDate newBookingDate,List<String> newSlotStarts) {}
    @PostMapping("/{id}/resolve") public ApiResponse<MaintenanceDocument> resolve(@PathVariable String id,@RequestBody ResolutionRequest request) {
        requireOwner();
        return ApiResponse.ok("Đã xử lý đơn bị ảnh hưởng",service.resolve(id,request.bookingId(),request.resolution(),request.newCourtId(),request.newBookingDate(),request.newSlotStarts()));
    }

    private void requireOwner() {
        String role=UserContext.getCurrentRole();
        if(!"OWNER".equals(role) && !"ADMIN".equals(role))
            throw new AppException(ErrorCode.FORBIDDEN,"Chỉ chủ cơ sở hoặc quản trị viên mới được quản lý lịch bảo trì");
    }
}
