package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.facility.FacilityResponse;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.ReviewDocument;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.PriceRuleMongoRepository;
import com.huit.sportsbooking.repository.mongo.ReviewMongoRepository;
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

    @Test
    void getAllActiveFacilitiesComputesRatingFromCourtReviewsWhenStoredFieldsAreZero() {
        FacilityMongoRepository facilities = mock(FacilityMongoRepository.class);
        CourtMongoRepository courts = mock(CourtMongoRepository.class);
        ReviewMongoRepository reviews = mock(ReviewMongoRepository.class);

        FacilityDocument fac01 = new FacilityDocument();
        fac01.setId("FAC01");
        fac01.setName("PlayCourt Tân Phú");
        fac01.setStatus("ACTIVE");
        // Stored fields default to 0.0 / 0 (e.g. after seed replaceOne)

        ReviewDocument r1 = new ReviewDocument();
        r1.setFacilityId("FAC01");
        r1.setCourtId("FAC01-FB-01");
        r1.setRating(5); // legacy seeded review has targetType == null

        ReviewDocument r2 = new ReviewDocument();
        r2.setFacilityId("FAC01");
        r2.setCourtId("FAC01-VB-01");
        r2.setTargetType("COURT");
        r2.setRating(4);

        ReviewDocument courseReview = new ReviewDocument();
        courseReview.setFacilityId("FAC01");
        courseReview.setTargetType("COURSE");
        courseReview.setRating(1); // must NOT pollute court/facility rating

        when(facilities.findByStatus("ACTIVE")).thenReturn(List.of(fac01));
        when(reviews.findByFacilityId("FAC01")).thenReturn(List.of(r1, r2, courseReview));

        FacilityService service = new FacilityService(
                facilities, courts, mock(MongoTemplate.class), mock(PriceRuleMongoRepository.class), reviews);
        List<FacilityResponse> result = service.getAllActiveFacilities();

        assertEquals(1, result.size());
        assertEquals(2, result.get(0).ratingCount());
        assertEquals(4.5, result.get(0).ratingAvg(), 0.001);
    }
}
