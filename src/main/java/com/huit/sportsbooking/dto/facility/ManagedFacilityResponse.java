package com.huit.sportsbooking.dto.facility;

import com.huit.sportsbooking.model.mongo.FacilityDocument;
import java.util.List;

public record ManagedFacilityResponse(String id, String name, ManageFacilityRequest.Address address,
                                       Double longitude, Double latitude, ManageFacilityRequest.Hours hours,
                                       List<String> sports, String status, String ownerId) {
    public static ManagedFacilityResponse from(FacilityDocument f) {
        var a = f.getAddress();
        var h = f.getHours();
        return new ManagedFacilityResponse(f.getId(), f.getName(),
                a == null ? null : new ManageFacilityRequest.Address(a.getStreet(), a.getDistrict(), a.getCity()),
                f.getLocation() == null ? null : f.getLocation().getX(),
                f.getLocation() == null ? null : f.getLocation().getY(),
                h == null ? null : new ManageFacilityRequest.Hours(h.getOpen(), h.getClose(), h.getSlotMinutes()),
                f.getSports() == null ? List.of() : List.copyOf(f.getSports()), f.getStatus(), f.getOwnerId());
    }
}
