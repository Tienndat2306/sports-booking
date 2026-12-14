package com.huit.sportsbooking.repository.mongo;

import com.huit.sportsbooking.model.mongo.TournamentDocument;
import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface TournamentMongoRepository extends MongoRepository<TournamentDocument, String> {
    List<TournamentDocument> findAllByOrderByStartDateAsc();
    List<TournamentDocument> findBySportCodeOrderByStartDateAsc(String sportCode);
}
