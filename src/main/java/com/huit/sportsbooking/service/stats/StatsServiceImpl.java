package com.huit.sportsbooking.service.stats;

import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.model.cassandra.RevenueDaily;
import com.huit.sportsbooking.model.cassandra.UsageByHour;
import com.huit.sportsbooking.model.redis.RedisKeys;
import java.util.*;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

@Service
public class StatsServiceImpl implements StatsService {
    private final CassandraOperations cassandra;
    private final StringRedisTemplate redis;
    public StatsServiceImpl(CassandraOperations cassandra, StringRedisTemplate redis) { this.cassandra=cassandra; this.redis=redis; }
    @Override public List<RevenueDaily> revenue(String facilityId,String month) {
        return cassandra.select(SimpleStatement.newInstance("SELECT * FROM revenue_daily WHERE facility_id = ? AND month = ?",facilityId,month),RevenueDaily.class);
    }
    @Override public List<UsageByHour> usage(String facilityId,String month) {
        return cassandra.select(SimpleStatement.newInstance("SELECT * FROM usage_by_hour WHERE facility_id = ? AND month = ?",facilityId,month),UsageByHour.class);
    }
    @Override public List<String> rankings(String month) {
        String keyMonth=month.replace("-","");
        Set<String> members=redis.opsForZSet().reverseRange(RedisKeys.rankCourtAll(keyMonth),0,2);
        return members==null?List.of():List.copyOf(members);
    }
}
