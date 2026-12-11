package com.huit.sportsbooking.repository.mongo;

import com.huit.sportsbooking.model.mongo.ReviewDocument;
import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;
import java.util.Optional;

public interface ReviewMongoRepository extends MongoRepository<ReviewDocument, String> {
    List<ReviewDocument> findByCourtIdOrderByCreatedAtDesc(String courtId);
    Optional<ReviewDocument> findByBookingId(String bookingId);
    List<ReviewDocument> findByFacilityId(String facilityId);
}
