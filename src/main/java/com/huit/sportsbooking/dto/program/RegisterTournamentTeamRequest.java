package com.huit.sportsbooking.dto.program;

import com.huit.sportsbooking.model.mongo.TournamentRegistrationDocument;
import java.util.List;

public record RegisterTournamentTeamRequest(
        String teamName,
        String captainPhone,
        List<TournamentRegistrationDocument.TeamMember> members,
        String paymentMethod,
        String note
) {}
