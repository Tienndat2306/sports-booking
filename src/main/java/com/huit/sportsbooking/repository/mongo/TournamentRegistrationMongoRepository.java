package com.huit.sportsbooking.repository.mongo;

import com.huit.sportsbooking.model.mongo.TournamentRegistrationDocument;
import java.util.List;
import java.util.Optional;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface TournamentRegistrationMongoRepository extends MongoRepository<TournamentRegistrationDocument, String> {
    List<TournamentRegistrationDocument> findByTournamentIdOrderByRegisteredAtAsc(String tournamentId);
    List<TournamentRegistrationDocument> findByCaptainUserIdOrderByRegisteredAtDesc(String captainUserId);
    Optional<TournamentRegistrationDocument> findByTournamentIdAndCaptainUserId(String tournamentId, String captainUserId);
}
