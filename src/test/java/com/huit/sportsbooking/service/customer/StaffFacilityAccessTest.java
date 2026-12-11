package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.*;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class StaffFacilityAccessTest {
    @Test
    void staffMustBeAssignedOwnerMustOwnAdminCanSelectAnyFacility() {
        var facilities = mock(FacilityMongoRepository.class);
        var users = mock(UserMongoRepository.class);
        var access = new StaffFacilityAccess(facilities, users);
        var facility = new FacilityDocument(); facility.setId("FAC01"); facility.setOwnerId("owner");
        when(facilities.findById("FAC01")).thenReturn(Optional.of(facility));
        for (String role : List.of("STAFF", "OWNER", "ADMIN")) {
            var actor = new UserDocument(); actor.setId(role.toLowerCase()); actor.setRole(role); actor.setStatus("ACTIVE");
            actor.setFacilityIds(List.of("FAC01"));
            when(users.findById(actor.getId())).thenReturn(Optional.of(actor));
            assertEquals(facility, access.require(actor.getId(), role, "FAC01"));
        }
        var unassigned = new UserDocument(); unassigned.setRole("STAFF"); unassigned.setStatus("ACTIVE"); unassigned.setFacilityIds(List.of("FAC02"));
        when(users.findById("unassigned")).thenReturn(Optional.of(unassigned));
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class, () -> access.require("unassigned", "STAFF", "FAC01")).getErrorCode());
        var other = new UserDocument(); other.setRole("OWNER"); other.setStatus("ACTIVE"); other.setFacilityIds(List.of("FAC01"));
        when(users.findById("other")).thenReturn(Optional.of(other));
        assertThrows(AppException.class, () -> access.require("other", "OWNER", "FAC01"));
    }
    @Test
    void missingScopeAndRevokedActorOrCustomerRoleCannotPass() {
        var facilities = mock(FacilityMongoRepository.class);
        var users = mock(UserMongoRepository.class);
        var access = new StaffFacilityAccess(facilities, users);
        assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class, () -> access.require("staff", "STAFF", null)).getErrorCode());
        assertThrows(AppException.class, () -> access.require("customer", "CUSTOMER", "FAC01"));
        var actor = new UserDocument(); actor.setRole("STAFF"); actor.setStatus("LOCKED");
        when(users.findById("staff")).thenReturn(Optional.of(actor));
        assertThrows(AppException.class, () -> access.require("staff", "STAFF", "FAC01"));
        verifyNoInteractions(facilities);
    }
}
