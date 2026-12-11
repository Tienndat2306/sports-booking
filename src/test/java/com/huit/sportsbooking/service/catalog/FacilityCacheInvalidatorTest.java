package com.huit.sportsbooking.service.catalog;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class FacilityCacheInvalidatorTest {
    @Test
    void scansOnlyFacilityScheduleAndPricePrefixesAndClosesCursors() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        Cursor<String> schedules = cursor(List.of("sb:cache:sched:FAC01:2026-11-26"));
        Cursor<String> prices = cursor(List.of("sb:cache:price:FAC01:BADMINTON:WEEKDAY"));
        when(redis.scan(any(ScanOptions.class))).thenReturn(schedules).thenReturn(prices);
        List<String> deleted = new ArrayList<>();
        when(redis.delete(anyCollection())).thenAnswer(call -> {
            java.util.Collection<String> argument = call.getArgument(0);
            List<String> keys = new ArrayList<>(argument);
            deleted.addAll(keys);
            return (long) keys.size();
        });
        assertTrue(new FacilityCacheInvalidator(redis).invalidate("FAC01"));
        ArgumentCaptor<ScanOptions> scans = ArgumentCaptor.forClass(ScanOptions.class);
        verify(redis, times(2)).scan(scans.capture());
        assertEquals("sb:cache:sched:FAC01:*", scans.getAllValues().get(0).getPattern());
        assertEquals("sb:cache:price:FAC01:*:*", scans.getAllValues().get(1).getPattern());
        assertEquals(2, deleted.size());
        verify(schedules).close();
        verify(prices).close();
    }

    @Test
    void redisFailureIsReportedWithoutThrowingAfterDatabaseSave() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.scan(any(ScanOptions.class))).thenThrow(new RedisConnectionFailureException("offline"));
        assertFalse(new FacilityCacheInvalidator(redis).invalidate("FAC01"));
    }

    @Test
    void policyInvalidationUsesExactKeyAndMissingKeyIsSuccess() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.delete("sb:cache:policy:FAC01")).thenReturn(false);
        assertTrue(new FacilityCacheInvalidator(redis).invalidatePolicy("FAC01"));
        verify(redis).delete("sb:cache:policy:FAC01");
        verify(redis, never()).scan(any(ScanOptions.class));
    }

    @Test
    void policyRedisFailureDoesNotPretendCacheWasCleared() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.delete("sb:cache:policy:FAC01")).thenThrow(new RedisConnectionFailureException("offline"));
        assertFalse(new FacilityCacheInvalidator(redis).invalidatePolicy("FAC01"));
    }

    @Test
    void globCharactersCannotExpandDeletionScope() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        assertFalse(new FacilityCacheInvalidator(redis).invalidate("FAC*"));
        verifyNoInteractions(redis);
    }

    @SuppressWarnings("unchecked")
    private Cursor<String> cursor(List<String> values) {
        Cursor<String> cursor = mock(Cursor.class);
        Iterator<String> iterator = values.iterator();
        when(cursor.hasNext()).thenAnswer(call -> iterator.hasNext());
        when(cursor.next()).thenAnswer(call -> iterator.next());
        return cursor;
    }
}
