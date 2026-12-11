package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.PriceRuleMongoRepository;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.MongoTemplate;
import java.util.List;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class FacilityServiceTest {
    @Test
    void publicDetailDoesNotRevealInactiveFacility() {
        FacilityMongoRepository facilities = mock(FacilityMongoRepository.class);
        CourtMongoRepository courts = mock(CourtMongoRepository.class);
        FacilityDocument f = new FacilityDocument();
        f.setStatus("INACTIVE");
        when(facilities.findById("FAC01")).thenReturn(Optional.of(f));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> new FacilityService(facilities, courts, mock(MongoTemplate.class), mock(PriceRuleMongoRepository.class))
                        .getFacilityDetail("FAC01")).getErrorCode());
        verifyNoInteractions(courts);
    }

    @Test
    void activeDetailRetainsExistingPublicDto() {
        FacilityMongoRepository facilities = mock(FacilityMongoRepository.class);
        CourtMongoRepository courts = mock(CourtMongoRepository.class);
        FacilityDocument f = new FacilityDocument();
        f.setId("FAC01");
        f.setStatus("ACTIVE");
        when(facilities.findById("FAC01")).thenReturn(Optional.of(f));
        when(courts.findByFacilityIdAndStatus("FAC01", "ACTIVE")).thenReturn(List.of());
        assertNotNull(new FacilityService(facilities, courts, mock(MongoTemplate.class), mock(PriceRuleMongoRepository.class))
                .getFacilityDetail("FAC01"));
        verify(courts).findByFacilityIdAndStatus("FAC01", "ACTIVE");
    }
}
