package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.dto.stats.UnifiedRevenueReport;
import com.huit.sportsbooking.model.cassandra.RevenueDaily;
import com.huit.sportsbooking.model.cassandra.UsageByHour;
import com.huit.sportsbooking.service.stats.StatsService;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class StatsApiController {
    private final StatsService stats;
    public StatsApiController(StatsService stats) { this.stats=stats; }
    @GetMapping("/owner/stats/revenue") public ApiResponse<List<RevenueDaily>> revenue(@RequestParam String facilityId,@RequestParam String month) { return ApiResponse.ok("Lấy doanh thu thành công",stats.revenue(facilityId,month)); }
    @GetMapping("/owner/stats/unified-revenue") public ApiResponse<UnifiedRevenueReport> unifiedRevenue(@RequestParam(defaultValue = "ALL") String facilityId, @RequestParam String month) { return ApiResponse.ok("Lấy báo cáo doanh thu hợp nhất thành công", stats.unifiedRevenue(facilityId, month)); }
    @GetMapping("/owner/stats/usage") public ApiResponse<List<UsageByHour>> usage(@RequestParam String facilityId,@RequestParam String month) { return ApiResponse.ok("Lấy hiệu suất sử dụng thành công",stats.usage(facilityId,month)); }
    @GetMapping("/rankings/courts") public ApiResponse<List<String>> rankings(@RequestParam String month) { return ApiResponse.ok("Lấy xếp hạng sân thành công",stats.rankings(month)); }
}
