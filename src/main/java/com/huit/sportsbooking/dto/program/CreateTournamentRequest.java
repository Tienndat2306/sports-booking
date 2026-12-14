package com.huit.sportsbooking.dto.program;

import com.huit.sportsbooking.model.mongo.TournamentDocument;
import java.util.List;

public record CreateTournamentRequest(
        String facilityId,
        String sportCode,
        String title,
        String description,
        String startDate,
        String endDate,
        String registrationDeadline,
        List<String> courtIds,
        Integer minTeams,
        int maxTeams,
        int minPlayersPerTeam,
        int maxPlayersPerTeam,
        long entryFeeVnd,
        List<TournamentDocument.PrizeTier> prizes
) {}
