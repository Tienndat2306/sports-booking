package com.huit.sportsbooking.service.stats;

import com.huit.sportsbooking.dto.stats.UnifiedRevenueReport;
import com.huit.sportsbooking.model.cassandra.RevenueDaily;
import com.huit.sportsbooking.model.cassandra.UsageByHour;
import java.util.List;

public interface StatsService {
    List<RevenueDaily> revenue(String facilityId, String month);
    List<UsageByHour> usage(String facilityId, String month);
    List<String> rankings(String month);
    UnifiedRevenueReport unifiedRevenue(String facilityId, String month);
}
