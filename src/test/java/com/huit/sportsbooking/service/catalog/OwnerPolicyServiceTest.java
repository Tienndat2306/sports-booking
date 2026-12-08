package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.ManagePolicyRequest;
import com.huit.sportsbooking.dto.facility.PolicyResponse;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.PolicyMongoRepository;
import com.huit.sportsbooking.service.account.AuditService;
import com.mongodb.client.result.UpdateResult;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OwnerPolicyServiceTest {
    private OwnerFacilityService access;
    private PolicyMongoRepository policies;
    private MongoTemplate mongo;
    private FacilityCacheInvalidator cache;
    private AuditService audit;
    private PlatformTransactionManager manager;
    private OwnerPolicyService service;
    private FacilityDocument facility;

    @BeforeEach
    void setUp() {
        access = mock(OwnerFacilityService.class);
        policies = mock(PolicyMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        cache = mock(FacilityCacheInvalidator.class);
        audit = mock(AuditService.class);
        manager = mock(PlatformTransactionManager.class);
        when(manager.getTransaction(any())).thenAnswer(call -> new SimpleTransactionStatus());
        service = new OwnerPolicyService(access, policies, mongo, cache, audit, manager);
        facility = new FacilityDocument();
        facility.setId("FAC01");
        facility.setOwnerId("owner");
        facility.setStatus("ACTIVE");
        when(access.requireAccess("owner", "OWNER", "FAC01")).thenReturn(facility);
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(1, 1L, null));
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(PolicyDocument.class)))
                .thenReturn(UpdateResult.acknowledged(1, 1L, null));
        when(policies.insert(any(PolicyDocument.class))).thenAnswer(call -> call.getArgument(0));
    }

    @Test
    void createsFirstVersionOnlyWithExpectedZeroAndServerMetadata() {
        var result = service.put("owner", "OWNER", "FAC01", request(0), "ip");
        assertEquals(1, result.policy().version());
        assertEquals("POL-FAC01-v1", result.policy().id());
        assertEquals("owner", result.policy().createdBy());
        assertTrue(result.policy().current());
        assertNotNull(result.policy().effectiveFrom());
        verify(mongo, never()).updateFirst(any(Query.class), any(Update.class), eq(PolicyDocument.class));
    }

    @Test
    void replacementArchivesOnlyCurrentFlagThenInsertsAndCommitsBeforeSideEffects() {
        PolicyDocument old = current(1);
        when(policies.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(old));
        when(policies.findFirstByFacilityIdOrderByVersionDesc("FAC01")).thenReturn(Optional.of(old));
        var result = service.put("owner", "OWNER", "FAC01", request(1), "ip");
        assertEquals(2, result.policy().version());
        assertEquals("POL-FAC01-v2", result.policy().id());
        assertEquals(30, old.getDepositPercent());
        ArgumentCaptor<Update> archive = ArgumentCaptor.forClass(Update.class);
        var order = inOrder(mongo, policies, manager, cache, audit);
        order.verify(mongo).updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class));
        order.verify(mongo).updateFirst(any(Query.class), archive.capture(), eq(PolicyDocument.class));
        order.verify(policies).insert(any(PolicyDocument.class));
        order.verify(manager).commit(any());
        order.verify(cache).invalidatePolicy("FAC01");
        order.verify(audit).record("owner", "OWNER", "DATA_CHANGE", "POLICY", "POL-FAC01-v2", "POLICY_VERSION_CREATED v2", "ip");
        assertEquals(Map.of("$set", Map.of("current", false)), archive.getValue().getUpdateObject());
        verify(policies, never()).save(any());
    }

    @Test
    void staleVersionDoesNotArchiveOrInsert() {
        PolicyDocument old = current(1);
        when(policies.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(old));
        when(policies.findFirstByFacilityIdOrderByVersionDesc("FAC01")).thenReturn(Optional.of(old));
        assertEquals(ErrorCode.POLICY_CHANGED, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", request(0), "ip")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
        verify(policies, never()).insert(any(PolicyDocument.class));
    }

    @Test
    void failedInsertRollsBackArchiveAndDoesNotInvalidateCacheOrAudit() {
        PolicyDocument old = current(1);
        when(policies.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(old));
        when(policies.findFirstByFacilityIdOrderByVersionDesc("FAC01")).thenReturn(Optional.of(old));
        when(policies.insert(any(PolicyDocument.class))).thenThrow(new DuplicateKeyException("race"));
        assertEquals(ErrorCode.POLICY_CHANGED, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", request(1), "ip")).getErrorCode());
        verify(manager).rollback(any());
        verify(manager, never()).commit(any());
        verifyNoInteractions(cache, audit);
    }

    @Test
    void inconsistentHistoryCannotResetVersionNumbers() {
        when(policies.findFirstByFacilityIdOrderByVersionDesc("FAC01")).thenReturn(Optional.of(current(2)));
        assertEquals(ErrorCode.POLICY_CHANGED, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", request(0), "ip")).getErrorCode());
        when(policies.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(current(1)));
        assertThrows(AppException.class, () -> service.put("owner", "OWNER", "FAC01", request(1), "ip"));
        verifyNoInteractions(mongo, cache, audit);
    }

    @Test
    void facilityOrArchiveConflictStopsTransaction() {
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(0, 0L, null));
        assertEquals(ErrorCode.FACILITY_CHANGED, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", request(0), "ip")).getErrorCode());
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class)))
                .thenReturn(UpdateResult.acknowledged(1, 1L, null));
        when(mongo.updateFirst(any(Query.class), any(Update.class), eq(PolicyDocument.class)))
                .thenReturn(UpdateResult.acknowledged(0, 0L, null));
        PolicyDocument old = current(1);
        when(policies.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(old));
        when(policies.findFirstByFacilityIdOrderByVersionDesc("FAC01")).thenReturn(Optional.of(old));
        assertEquals(ErrorCode.POLICY_CHANGED, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", request(1), "ip")).getErrorCode());
        verifyNoInteractions(cache, audit);
    }

    @Test
    void readsCurrentAndHistoricVersionsOnlyAfterOwnershipCheck() {
        when(policies.findByFacilityIdAndCurrentTrue("FAC01")).thenReturn(Optional.of(current(2)));
        PolicyDocument historic = current(1);
        historic.setCurrent(false);
        when(policies.findByFacilityIdAndVersion("FAC01", 1)).thenReturn(Optional.of(historic));
        assertEquals(2, service.get("owner", "OWNER", "FAC01", null).version());
        assertFalse(service.get("owner", "OWNER", "FAC01", 1).current());
        assertThrows(AppException.class, () -> service.get("owner", "OWNER", "FAC01", 0));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.get("owner", "OWNER", "FAC01", 99)).getErrorCode());
        when(access.requireAccess("other", "OWNER", "FAC01")).thenThrow(new AppException(ErrorCode.FORBIDDEN, "Not owner"));
        assertThrows(AppException.class, () -> service.get("other", "OWNER", "FAC01", null));
        assertThrows(AppException.class, () -> service.put("other", "OWNER", "FAC01", request(0), "ip"));
    }

    @Test
    void snapshotDoesNotShareMutableTiersWithPolicyHistoryOrOtherSnapshots() {
        PolicyDocument p = current(1);
        PolicyResponse response = PolicyResponse.from(p);
        var booking = response.toBookingSnapshot();
        p.setDepositPercent(90);
        p.getCancelTiers().getFirst().setRefundPercent(0);
        assertEquals(30, booking.getDepositPercent());
        assertEquals(100, booking.getCancelTiers().getFirst().getRefundPercent());
        booking.getCancelTiers().getFirst().setRefundPercent(10);
        assertEquals(100, response.toBookingSnapshot().getCancelTiers().getFirst().getRefundPercent());
        assertEquals(1, booking.getVersion());
    }

    @Test
    void validatesPercentagesMinutesAndTierOrderingBeforeWriting() {
        var r = request(0);
        List<ManagePolicyRequest> bad = new ArrayList<>(List.of(
                new ManagePolicyRequest(null, 30, 5, 15, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, -1, 5, 15, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, 101, 5, 15, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, 30, 0, 15, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, 30, 31, 15, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, 30, 5, -1, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, 30, 5, 61, 3, r.cancelTiers()),
                new ManagePolicyRequest(0, 30, 5, 15, 0, r.cancelTiers())));
        for (var tiers : List.of(List.<ManagePolicyRequest.CancelTier>of(),
                List.of(tier(24, 50), tier(6, 100), tier(0, 0)), List.of(tier(6, 100), tier(24, 50), tier(0, 0)),
                List.of(tier(24, 100), tier(24, 50), tier(0, 0)), List.of(tier(24, 100)),
                List.of(tier(0, 101)), List.of(tier(-1, 0)))) {
            bad.add(new ManagePolicyRequest(0, 30, 5, 15, 3, tiers));
        }
        for (var request : bad) assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", request, "ip")).getErrorCode());
        facility.setStatus("INACTIVE");
        assertEquals(ErrorCode.FACILITY_INACTIVE, assertThrows(AppException.class,
                () -> service.put("owner", "OWNER", "FAC01", r, "ip")).getErrorCode());
        verifyNoInteractions(mongo, cache, audit);
        verify(policies, never()).insert(any(PolicyDocument.class));
    }

    @Test
    void acceptsBoundaryValuesAndSingleZeroHourTier() {
        var result = service.put("owner", "OWNER", "FAC01", new ManagePolicyRequest(0, 0, 1, 0, 1, List.of(tier(0, 0))), "ip");
        assertEquals(0, result.policy().depositPercent());
        assertEquals(1, result.policy().holdMinutes());
    }

    private ManagePolicyRequest request(int version) {
        return new ManagePolicyRequest(version, 50, 5, 15, 3, List.of(tier(24, 100), tier(6, 50), tier(0, 0)));
    }
    private ManagePolicyRequest.CancelTier tier(int hours, int refund) { return new ManagePolicyRequest.CancelTier(hours, refund); }
    private PolicyDocument current(int version) {
        PolicyDocument p = new PolicyDocument();
        p.setId("POL-FAC01-v" + version);
        p.setFacilityId("FAC01");
        p.setVersion(version);
        p.setCurrent(true);
        p.setDepositPercent(30);
        p.setGraceMinutes(15);
        p.setEffectiveFrom(Instant.parse("2026-01-01T00:00:00Z"));
        p.setCancelTiers(new ArrayList<>(List.of(new PolicyDocument.CancelTier(24, 100), new PolicyDocument.CancelTier(0, 0))));
        return p;
    }
}
