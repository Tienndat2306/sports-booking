package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.model.neo4j.MatchNode;
import java.util.List;

public interface CommunityService {
    List<MatchNode> listMatches(String sport);
    MatchNode createMatch(MatchNode match);
    MatchNode joinMatch(String id);
    List<com.huit.sportsbooking.dto.community.PlayerRecommendation> recommendPlayers(String sport);
    void addFriend(String playerId);
    void follow(String playerId);
    List<com.huit.sportsbooking.model.neo4j.CourtNode> recommendCourts(String sport);
}
