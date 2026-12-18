package com.huit.sportsbooking.dto.program;

import com.huit.sportsbooking.model.mongo.TournamentDocument;
import com.huit.sportsbooking.model.mongo.TournamentRegistrationDocument;
import java.time.Instant;
import java.util.List;

public record TournamentView(
        String id,
        String facilityId,
        String facilityName,
        String facilityAddress,
        String sportCode,
        String title,
        String description,
        String startDate,
        String endDate,
        String registrationDeadline,
        List<String> courtIds,
        String scheduleText,
        int minTeams,
        int maxTeams,
        int minPlayersPerTeam,
        int maxPlayersPerTeam,
        long entryFeeVnd,
        long totalPrizePoolVnd,
        int approvedTeamsCount,
        int pendingTeamsCount,
        int remainingTeamSlots,
        String status,
        String cancelReason,
        List<TournamentDocument.PrizeTier> prizes,
        List<TournamentDocument.StandingEntry> standings,
        TournamentRegistrationDocument myRegistration,
        List<TeamSummary> approvedTeams,
        List<TournamentRegistrationDocument> allRegistrations,
        Instant createdAt
) {
    public record TeamSummary(
            String registrationId,
            String teamName,
            String captainName,
            int memberCount,
            String status
    ) {}
}
