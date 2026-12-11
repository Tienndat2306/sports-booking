package com.huit.sportsbooking.repository.neo4j;

public record PlayerSuggestionProjection(String playerId, String playerName, Long level,
                                         Long commonFriendCount, Long playedTogetherCount) {}
