package com.huit.sportsbooking.repository.mongo;

import com.huit.sportsbooking.model.mongo.ReviewDocument;
import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;
import java.util.Optional;

public interface ReviewMongoRepository extends MongoRepository<ReviewDocument, String> {
    List<ReviewDocument> findByCourtIdOrderByCreatedAtDesc(String courtId);
    Optional<ReviewDocument> findByBookingId(String bookingId);
    List<ReviewDocument> findByFacilityId(String facilityId);
    List<ReviewDocument> findByTargetTypeAndTargetIdOrderByCreatedAtDesc(String targetType, String targetId);
    Optional<ReviewDocument> findByTargetTypeAndTargetIdAndUserId(String targetType, String targetId, String userId);
    List<ReviewDocument> findByTargetTypeAndTargetUserIdOrderByCreatedAtDesc(String targetType, String targetUserId);
    Optional<ReviewDocument> findByMatchIdAndUserIdAndTargetUserId(String matchId, String userId, String targetUserId);
}
