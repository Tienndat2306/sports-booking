package com.huit.sportsbooking.repository.mongo;

import com.huit.sportsbooking.model.mongo.CourseEnrollmentDocument;
import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface CourseEnrollmentMongoRepository extends MongoRepository<CourseEnrollmentDocument, String> {
    List<CourseEnrollmentDocument> findByCourseIdOrderByEnrolledAtAsc(String courseId);
    List<CourseEnrollmentDocument> findByUserIdOrderByEnrolledAtDesc(String userId);
}
