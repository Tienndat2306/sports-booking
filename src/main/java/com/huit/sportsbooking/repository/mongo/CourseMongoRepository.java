package com.huit.sportsbooking.repository.mongo;

import com.huit.sportsbooking.model.mongo.CourseDocument;
import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface CourseMongoRepository extends MongoRepository<CourseDocument, String> {
    List<CourseDocument> findAllByOrderByStartDateAsc();
    List<CourseDocument> findBySportCodeOrderByStartDateAsc(String sportCode);
}
