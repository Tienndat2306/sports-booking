package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.springframework.stereotype.Service;
import java.util.Set;

@Service
public class StaffFacilityAccess {
    private final FacilityMongoRepository facilities;
    private final UserMongoRepository users;
    public StaffFacilityAccess(FacilityMongoRepository facilities, UserMongoRepository users) {
        this.facilities = facilities;
        this.users = users;
    }
    public FacilityDocument require(String actorId, String role, String facilityId) {
        if (role == null || !Set.of("STAFF", "OWNER", "ADMIN").contains(role)) throw forbidden();
        if (facilityId == null || !facilityId.matches("[A-Za-z0-9_-]{1,128}")) throw new AppException(ErrorCode.INVALID_REQUEST, "Cần facilityId hợp lệ");
        var actor = users.findById(actorId).filter(u -> u.getDeletedAt() == null && "ACTIVE".equals(u.getStatus()) && role.equals(u.getRole()))
                .orElseThrow(this::forbidden);
        FacilityDocument facility = facilities.findById(facilityId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy cơ sở"));
        if ("OWNER".equals(role) && !actorId.equals(facility.getOwnerId())) throw forbidden();
        if ("STAFF".equals(role) && (actor.getFacilityIds() == null || !actor.getFacilityIds().contains(facilityId))) throw forbidden();
        return facility;
    }
    private AppException forbidden() { return new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền tại cơ sở này"); }
}
