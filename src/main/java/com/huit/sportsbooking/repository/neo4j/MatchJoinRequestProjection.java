package com.huit.sportsbooking.repository.neo4j;

public record MatchJoinRequestProjection(
        String playerId,
        String playerName,
        String note,
        String requestedAt
) {}
