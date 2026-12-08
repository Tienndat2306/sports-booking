package com.huit.sportsbooking.dto.facility;

import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

public record PolicyResponse(String id, String facilityId, int version, boolean current,
        int depositPercent, int holdMinutes, int graceMinutes, int noShowThreshold,
        List<CancelTier> cancelTiers, Instant effectiveFrom, String createdBy) {
    public record CancelTier(int beforeHours, int refundPercent) {}

    public static PolicyResponse from(PolicyDocument p) {
        List<CancelTier> tiers = p.getCancelTiers() == null ? List.of() : p.getCancelTiers().stream()
                .map(t -> new CancelTier(t.getBeforeHours(), t.getRefundPercent())).toList();
        return new PolicyResponse(p.getId(), p.getFacilityId(), p.getVersion(), p.isCurrent(), p.getDepositPercent(),
                p.getHoldMinutes(), p.getGraceMinutes(), p.getNoShowThreshold(), tiers, p.getEffectiveFrom(), p.getCreatedBy());
    }

    /** A may use this factory after reading the applicable policy; never retain shared mutable tier objects. */
    public BookingDocument.PolicySnapshot toBookingSnapshot() {
        List<PolicyDocument.CancelTier> copy = new ArrayList<>();
        for (CancelTier tier : cancelTiers) copy.add(new PolicyDocument.CancelTier(tier.beforeHours(), tier.refundPercent()));
        return new BookingDocument.PolicySnapshot(id, version, depositPercent, graceMinutes, copy);
    }
}
