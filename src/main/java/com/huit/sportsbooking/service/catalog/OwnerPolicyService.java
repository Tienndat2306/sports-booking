package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.ManagePolicyRequest;
import com.huit.sportsbooking.dto.facility.PolicyResponse;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import com.huit.sportsbooking.repository.mongo.PolicyMongoRepository;
import com.huit.sportsbooking.service.account.AuditService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Objects;

@Service
public class OwnerPolicyService {
    private final OwnerFacilityService access;
    private final PolicyMongoRepository policies;
    private final MongoTemplate mongo;
    private final FacilityCacheInvalidator cache;
    private final AuditService audit;
    private final TransactionTemplate transactions;

    public OwnerPolicyService(OwnerFacilityService access, PolicyMongoRepository policies, MongoTemplate mongo,
            FacilityCacheInvalidator cache, AuditService audit,
            @Qualifier("mongoTransactionManager") PlatformTransactionManager manager) {
        this.access = access;
        this.policies = policies;
        this.mongo = mongo;
        this.cache = cache;
        this.audit = audit;
        this.transactions = new TransactionTemplate(manager);
    }

    public PolicyResponse get(String actorId, String role, String facilityId, Integer version) {
        access.requireAccess(actorId, role, facilityId);
        if (version != null && version < 1) throw invalid("version cần >= 1 hoặc bỏ query để lấy bản hiện hành");
        PolicyDocument policy = (version == null ? policies.findByFacilityIdAndCurrentTrue(facilityId)
                : policies.findByFacilityIdAndVersion(facilityId, version))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy phiên bản chính sách"));
        return PolicyResponse.from(policy);
    }

    public WriteResult put(String actorId, String role, String facilityId, ManagePolicyRequest request, String ip) {
        PolicyDocument saved;
        try {
            saved = transactions.execute(tx -> {
                FacilityDocument facility = access.requireAccess(actorId, role, facilityId);
                if (!"ACTIVE".equals(facility.getStatus())) throw new AppException(ErrorCode.FACILITY_INACTIVE, "Cần kích hoạt cơ sở trước khi cập nhật chính sách");
                PolicyDocument data = validate(request);
                PolicyDocument current = policies.findByFacilityIdAndCurrentTrue(facilityId).orElse(null);
                PolicyDocument latest = policies.findFirstByFacilityIdOrderByVersionDesc(facilityId).orElse(null);
                if (current == null && latest != null || current != null && (latest == null || !current.getId().equals(latest.getId()) || current.getVersion() < 1)) {
                    throw conflict("Lịch sử chính sách không nhất quán; cần kiểm tra dữ liệu");
                }
                int currentVersion = current == null ? 0 : current.getVersion();
                if (request.expectedVersion() != currentVersion) throw conflict("Phiên bản hiện hành đã thay đổi; tải lại trước khi lưu");
                if (currentVersion == Integer.MAX_VALUE) throw conflict("Đã đạt giới hạn số phiên bản");
                guardFacility(facility);
                if (current != null) {
                    Query old = Query.query(Criteria.where("_id").is(current.getId()).and("facilityId").is(facilityId)
                            .and("version").is(currentVersion).and("current").is(true));
                    if (mongo.updateFirst(old, new Update().set("current", false), PolicyDocument.class).getModifiedCount() != 1) {
                        throw conflict("Chính sách vừa được thay đổi; vui lòng tải lại");
                    }
                }
                int next = currentVersion + 1;
                data.setId("POL-" + facilityId + "-v" + next);
                data.setFacilityId(facilityId);
                data.setVersion(next);
                data.setCurrent(true);
                data.setCreatedBy(actorId);
                data.setEffectiveFrom(Instant.now().truncatedTo(ChronoUnit.MILLIS));
                return policies.insert(data);
            });
        } catch (DataAccessException ex) {
            if (!MongoWriteConflicts.isConflict(ex)) throw ex;
            throw conflict("Chính sách hoặc cơ sở vừa được thay đổi; vui lòng tải lại");
        }
        PolicyDocument committed = Objects.requireNonNull(saved);
        // Only after the transaction commits; existing booking snapshots are never touched.
        boolean cleared = cache.invalidatePolicy(facilityId);
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "POLICY", committed.getId(),
                "POLICY_VERSION_CREATED v" + committed.getVersion(), ip);
        return new WriteResult(PolicyResponse.from(committed), recorded, cleared);
    }

    private void guardFacility(FacilityDocument facility) {
        Criteria version = facility.getCatalogVersion() == 0
                ? new Criteria().orOperator(Criteria.where("catalogVersion").is(0), Criteria.where("catalogVersion").exists(false))
                : Criteria.where("catalogVersion").is(facility.getCatalogVersion());
        Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(facility.getId()),
                Criteria.where("ownerId").is(facility.getOwnerId()), Criteria.where("status").is("ACTIVE"), version));
        if (mongo.updateFirst(query, new Update().inc("catalogVersion", 1L), FacilityDocument.class).getModifiedCount() != 1) {
            throw new AppException(ErrorCode.FACILITY_CHANGED, "Cơ sở vừa được thay đổi; vui lòng tải lại");
        }
    }

    private PolicyDocument validate(ManagePolicyRequest request) {
        if (request == null) throw invalid("Cần gửi chính sách");
        range(request.expectedVersion(), 0, Integer.MAX_VALUE, "expectedVersion");
        range(request.depositPercent(), 0, 100, "depositPercent");
        range(request.holdMinutes(), 1, 30, "holdMinutes");
        range(request.graceMinutes(), 0, 60, "graceMinutes");
        range(request.noShowThreshold(), 1, Integer.MAX_VALUE, "noShowThreshold");
        if (request.cancelTiers() == null || request.cancelTiers().isEmpty() || request.cancelTiers().size() > 20) throw invalid("cancelTiers cần 1–20 bậc");
        ArrayList<PolicyDocument.CancelTier> tiers = new ArrayList<>();
        Integer previousHours = null;
        int previousRefund = 100;
        for (ManagePolicyRequest.CancelTier tier : request.cancelTiers()) {
            if (tier == null) throw invalid("Bậc hoàn tiền không được null");
            range(tier.beforeHours(), 0, Integer.MAX_VALUE, "beforeHours");
            range(tier.refundPercent(), 0, 100, "refundPercent");
            if (previousHours != null && tier.beforeHours() >= previousHours) throw invalid("Mốc beforeHours phải giảm dần, không trùng");
            if (tier.refundPercent() > previousRefund) throw invalid("Báo hủy sát giờ hơn không được tăng tỷ lệ hoàn");
            tiers.add(new PolicyDocument.CancelTier(tier.beforeHours(), tier.refundPercent()));
            previousHours = tier.beforeHours();
            previousRefund = tier.refundPercent();
        }
        if (tiers.getLast().getBeforeHours() != 0) throw invalid("Bậc cuối cần beforeHours bằng 0");
        PolicyDocument data = new PolicyDocument();
        data.setDepositPercent(request.depositPercent());
        data.setHoldMinutes(request.holdMinutes());
        data.setGraceMinutes(request.graceMinutes());
        data.setNoShowThreshold(request.noShowThreshold());
        data.setCancelTiers(tiers);
        return data;
    }

    private void range(Integer value, int min, int max, String field) {
        if (value == null || value < min || value > max) throw invalid(field + " cần là số nguyên từ " + min + " đến " + max);
    }
    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
    private AppException conflict(String message) { return new AppException(ErrorCode.POLICY_CHANGED, message); }
    public record WriteResult(PolicyResponse policy, boolean auditRecorded, boolean cacheCleared) {}
}
