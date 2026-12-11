package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.model.redis.RedisKeys;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

@Component
public class FacilityCacheInvalidator {
    private final StringRedisTemplate redis;

    public FacilityCacheInvalidator(StringRedisTemplate redis) { this.redis = redis; }

    public boolean invalidate(String facilityId) {
        // IDs created by UC05 and seed IDs contain no Redis glob characters.
        if (facilityId == null || !facilityId.matches("[A-Za-z0-9_-]{1,128}")) return false;
        try {
            deleteMatching(RedisKeys.cacheSchedule(facilityId, "") + "*");
            deleteMatching(RedisKeys.cachePrice(facilityId, "*", "*"));
            return true;
        } catch (DataAccessException ex) {
            return false;
        }
    }

    public boolean invalidatePolicy(String facilityId) {
        if (facilityId == null || !facilityId.matches("[A-Za-z0-9_-]{1,128}")) return false;
        try {
            // Exact key only: never delete holds, auth sessions or a different facility's policy.
            Boolean deleted = redis.delete(RedisKeys.cachePolicy(facilityId));
            return deleted != null; // false means no cache key existed, which is already a clean state.
        } catch (DataAccessException ex) {
            return false;
        }
    }

    private void deleteMatching(String pattern) {
        try (var cursor = redis.scan(ScanOptions.scanOptions().match(pattern).count(100).build())) {
            List<String> batch = new ArrayList<>();
            while (cursor.hasNext()) {
                batch.add(cursor.next());
                if (batch.size() == 100) {
                    redis.delete(batch);
                    batch.clear();
                }
            }
            if (!batch.isEmpty()) redis.delete(batch);
        }
    }
}
