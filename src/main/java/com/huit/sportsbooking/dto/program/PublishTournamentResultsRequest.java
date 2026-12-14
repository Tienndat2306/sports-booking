package com.huit.sportsbooking.dto.program;

import java.util.List;

public record PublishTournamentResultsRequest(
        List<ResultRow> standings
) {
    public record ResultRow(
            int rank,
            String registrationId,
            int points
    ) {}
}
