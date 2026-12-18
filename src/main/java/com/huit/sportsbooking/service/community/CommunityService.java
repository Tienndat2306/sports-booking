package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.dto.community.FriendSummary;
import com.huit.sportsbooking.dto.community.MatchView;
import com.huit.sportsbooking.dto.community.PlayerRecommendation;
import com.huit.sportsbooking.dto.community.PlayerSocialItem;
import com.huit.sportsbooking.dto.community.SocialNetworkOverview;
import com.huit.sportsbooking.model.neo4j.CourtNode;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import java.util.List;

public interface CommunityService {
    List<MatchView> listMatches(String sport);
    default List<MatchView> listMatches(String sport, boolean followingOnly) {
        return listMatches(sport);
    }
    List<MatchView> listMyMatches();
    MatchView getMatchDetail(String id);
    MatchView createMatch(MatchNode match);
    MatchView joinMatch(String id, String note);
    MatchView approveJoinRequest(String matchId, String playerId);
    MatchView rejectJoinRequest(String matchId, String playerId);
    MatchView leaveMatch(String matchId);
    default MatchView leaveMatch(String matchId, String note) {
        return leaveMatch(matchId);
    }
    MatchView cancelLeaveRequest(String matchId);
    MatchView approveLeaveRequest(String matchId, String playerId);
    MatchView rejectLeaveRequest(String matchId, String playerId);
    MatchView closeMatch(String matchId);
    List<PlayerRecommendation> recommendPlayers(String sport);
    List<FriendSummary> listFriends();
    SocialNetworkOverview getSocialNetwork();
    List<PlayerSocialItem> searchPlayers(String query, String sport);
    void addFriend(String playerId);
    void acceptFriendRequest(String playerId);
    void rejectFriendRequest(String playerId);
    void removeFriend(String playerId);
    void follow(String playerId);
    void unfollow(String playerId);
    List<CourtNode> recommendCourts(String sport);
}
