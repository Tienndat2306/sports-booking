package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.ManagePriceRuleRequest;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.*;
import com.huit.sportsbooking.service.account.AuditService;
import com.mongodb.client.result.UpdateResult;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.*;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OwnerPriceRuleServiceTest {
    private OwnerFacilityService access;
    private PriceRuleMongoRepository prices;
    private CourtMongoRepository courts;
    private CategoryMongoRepository categories;
    private MongoTemplate mongo;
    private FacilityCacheInvalidator cache;
    private AuditService audit;
    private PlatformTransactionManager manager;
    private OwnerPriceRuleService service;
    private FacilityDocument facility;
    private final Instant begin = Instant.parse("2026-01-01T00:00:00Z");
    private final Instant end = Instant.parse("2027-01-01T00:00:00Z");

    @BeforeEach
    void setUp() {
        access = mock(OwnerFacilityService.class);
        prices = mock(PriceRuleMongoRepository.class);
        courts = mock(CourtMongoRepository.class);
        categories = mock(CategoryMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        cache = mock(FacilityCacheInvalidator.class);
        audit = mock(AuditService.class);
        manager = mock(PlatformTransactionManager.class);
        when(manager.getTransaction(any())).thenAnswer(call -> new SimpleTransactionStatus());
        service = new OwnerPriceRuleService(access, prices, courts, categories, mongo, cache, audit, manager);
        facility = new FacilityDocument();
        facility.setId("FAC01");
        facility.setOwnerId("owner");
        facility.setStatus("ACTIVE");
        facility.setSports(List.of("BADMINTON", "FOOTBALL5"));
        facility.setHours(new FacilityDocument.Hours("05:00", "22:00", 60));
        when(access.requireAccess("owner", "OWNER", "FAC01")).thenReturn(facility);
        CategoryDocument badminton = new CategoryDocument();
        badminton.setCode("BADMINTON");
        when(categories.findByTypeAndActiveTrue("SPORT")).thenReturn(List.of(badminton));
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(1, 1L, null));
    }

    @Test
    void createSerializesWithFacilityAndRunsSideEffectsOnlyAfterCommit() {
        when(prices.insert(any(PriceRuleDocument.class))).thenAnswer(call -> call.getArgument(0));
        var result = service.create("owner", "OWNER", "FAC01", request(null), "ip");
        assertTrue(result.rule().id().startsWith("PR-"));
        assertEquals("FAC01", result.rule().facilityId());
        assertEquals(100000, result.rule().priceVnd());
        var order = inOrder(mongo, prices, manager, cache, audit);
        order.verify(mongo).updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class));
        order.verify(mongo).exists(any(Query.class), eq(PriceRuleDocument.class));
        order.verify(prices).insert(any(PriceRuleDocument.class));
        order.verify(manager).commit(any());
        order.verify(cache).invalidate("FAC01");
        order.verify(audit).record(eq("owner"), eq("OWNER"), eq("DATA_CHANGE"), eq("PRICE_RULE"), anyString(), eq("PRICE_RULE_CREATED priceVnd=100000"), eq("ip"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void overlapUsesHalfOpenTimeAndEffectiveIntervalsAndIgnoresBandAsPriority() {
        when(mongo.exists(any(Query.class), eq(PriceRuleDocument.class))).thenReturn(true);
        assertEquals(ErrorCode.PRICE_RULE_OVERLAP, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", request(null), "ip")).getErrorCode());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).exists(query.capture(), eq(PriceRuleDocument.class));
        List<Document> clauses = (List<Document>) query.getValue().getQueryObject().get("$and");
        assertTrue(clauses.contains(new Document("courtId", null)));
        assertTrue(clauses.contains(new Document("fromTime", new Document("$lt", "22:00"))));
        assertTrue(clauses.contains(new Document("toTime", new Document("$gt", "17:00"))));
        assertTrue(clauses.contains(new Document("validFrom", new Document("$lt", end))));
        assertTrue(clauses.contains(new Document("$or", List.of(new Document("validTo", null), new Document("validTo", new Document("$gt", begin))))));
        assertFalse(clauses.stream().anyMatch(c -> c.containsKey("band")));
        verify(manager).rollback(any());
        verify(prices, never()).insert(any(PriceRuleDocument.class));
        verifyNoInteractions(cache, audit);
    }

    @Test
    void specificCourtScopeIsValidatedAndDoesNotConflictWithGeneralScope() {
        CourtDocument court = new CourtDocument();
        court.setId("COURT01");
        court.setFacilityId("FAC01");
        court.setSportCode("BADMINTON");
        court.setStatus("ACTIVE");
        when(courts.findById("COURT01")).thenReturn(Optional.of(court));
        when(prices.insert(any(PriceRuleDocument.class))).thenAnswer(call -> call.getArgument(0));
        assertEquals("COURT01", service.create("owner", "OWNER", "FAC01", request("COURT01"), "ip").rule().courtId());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).exists(query.capture(), eq(PriceRuleDocument.class));
        assertTrue(query.getValue().getQueryObject().toString().contains("courtId=COURT01"));
        court.setFacilityId("FAC02");
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", request("COURT01"), "ip")).getErrorCode());
    }

    @Test
    void updateKeepsScopeAndOnlyChangesAllowedFields() {
        PriceRuleDocument current = rule();
        when(prices.findById("PR01")).thenReturn(Optional.of(current));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(PriceRuleDocument.class)))
                .thenReturn(current);
        service.update("owner", "OWNER", "FAC01", "PR01", request(null), "ip");
        ArgumentCaptor<Update> update = ArgumentCaptor.forClass(Update.class);
        verify(mongo).findAndModify(any(Query.class), update.capture(), any(FindAndModifyOptions.class), eq(PriceRuleDocument.class));
        assertEquals(Set.of("dayType", "band", "fromTime", "toTime", "priceVnd", "validFrom", "validTo"),
                ((Map<?, ?>) update.getValue().getUpdateObject().get("$set")).keySet());
        ArgumentCaptor<Query> overlap = ArgumentCaptor.forClass(Query.class);
        verify(mongo).exists(overlap.capture(), eq(PriceRuleDocument.class));
        assertTrue(overlap.getValue().getQueryObject().toString().contains("_id=Document{{$ne=PR01}}"));
        verify(prices, never()).save(any());
    }

    @Test
    void staleRuleOrFacilityRollsBackWithoutCacheOrAudit() {
        when(prices.findById("PR01")).thenReturn(Optional.of(rule()));
        assertEquals(ErrorCode.PRICE_RULE_CHANGED, assertThrows(AppException.class,
                () -> service.update("owner", "OWNER", "FAC01", "PR01", request(null), "ip")).getErrorCode());
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(0, 0L, null));
        assertEquals(ErrorCode.FACILITY_CHANGED, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", request(null), "ip")).getErrorCode());
        verify(manager, times(2)).rollback(any());
        verifyNoInteractions(cache, audit);
    }

    @Test
    void ownershipAndRuleParentCannotBeForged() {
        when(access.requireAccess("other", "OWNER", "FAC01")).thenThrow(new AppException(ErrorCode.FORBIDDEN, "Not owner"));
        assertThrows(AppException.class, () -> service.create("other", "OWNER", "FAC01", request(null), "ip"));
        assertThrows(AppException.class, () -> service.list("other", "OWNER", "FAC01", null, null, null, "ALL", null, 0, 20));
        PriceRuleDocument foreign = rule();
        foreign.setFacilityId("FAC02");
        when(prices.findById("PR01")).thenReturn(Optional.of(foreign));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.get("owner", "OWNER", "FAC01", "PR01")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void listFiltersGeneralPricesAndBoundsPagination() {
        when(mongo.find(any(Query.class), eq(PriceRuleDocument.class))).thenReturn(List.of());
        when(mongo.count(any(Query.class), eq(PriceRuleDocument.class))).thenReturn(21L);
        assertEquals(2, service.list("owner", "OWNER", "FAC01", "badminton", "weekday", null, "GENERAL", null, 1, 20).totalPages());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).find(query.capture(), eq(PriceRuleDocument.class));
        assertTrue(query.getValue().getQueryObject().toString().contains("courtId=null"));
        assertEquals(20, query.getValue().getSkip());
        assertThrows(AppException.class, () -> service.list("owner", "OWNER", "FAC01", null, null, null, "GENERAL", "COURT01", 0, 20));
        assertThrows(AppException.class, () -> service.list("owner", "OWNER", "FAC01", null, null, null, "ALL", null, 0, 101));
    }

    @Test
    void invalidPriceHoursEffectiveDatesAndEnumsNeverWrite() {
        var r = request(null);
        for (ManagePriceRuleRequest bad : List.of(
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), r.fromTime(), r.toTime(), 0L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), r.fromTime(), r.toTime(), 1_000_000_001L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), "17:30", r.toTime(), 100000L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), "04:00", r.toTime(), 100000L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), "22:00", "17:00", 100000L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), r.fromTime(), r.toTime(), 100000L, null, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), r.fromTime(), r.toTime(), 100000L, end, begin),
                new ManagePriceRuleRequest(r.sportCode(), null, "UNKNOWN", r.band(), r.fromTime(), r.toTime(), 100000L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), "UNKNOWN", r.fromTime(), r.toTime(), 100000L, begin, end),
                new ManagePriceRuleRequest(r.sportCode(), null, r.dayType(), r.band(), r.fromTime(), r.toTime(), 100000L, begin.plusNanos(1), end))) {
            assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                    () -> service.create("owner", "OWNER", "FAC01", bad, "ip")).getErrorCode());
        }
        facility.setStatus("INACTIVE");
        assertEquals(ErrorCode.FACILITY_INACTIVE, assertThrows(AppException.class,
                () -> service.create("owner", "OWNER", "FAC01", r, "ip")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
    }

    private ManagePriceRuleRequest request(String courtId) {
        return new ManagePriceRuleRequest("BADMINTON", courtId, "WEEKDAY", "PEAK", "17:00", "22:00", 100000L, begin, end);
    }
    private PriceRuleDocument rule() {
        PriceRuleDocument p = new PriceRuleDocument();
        p.setId("PR01");
        p.setFacilityId("FAC01");
        p.setSportCode("BADMINTON");
        return p;
    }
}
