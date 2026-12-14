package com.huit.sportsbooking.repository.neo4j;

import com.huit.sportsbooking.model.neo4j.PlayerNode;
import org.springframework.data.neo4j.repository.Neo4jRepository;
import org.springframework.data.neo4j.repository.query.Query;
import java.util.List;

public interface PlayerNeo4jRepository extends Neo4jRepository<PlayerNode, String> {
    @Query("MATCH (a:Player {id:$from}), (b:Player {id:$to}) MERGE (a)-[:FRIEND]-(b) RETURN a")
    PlayerNode addFriend(String from, String to);
    @Query("MATCH (:Player {id:$from})-[r:FRIEND]-(:Player {id:$to}) DELETE r")
    void removeFriend(String from, String to);
    @Query("MATCH (a:Player {id:$from}), (b:Player {id:$to}) MERGE (a)-[r:FRIEND_REQUEST]->(b) ON CREATE SET r.createdAt = datetime() RETURN a")
    PlayerNode sendFriendRequest(String from, String to);
    @Query("MATCH (:Player {id:$from})-[r:FRIEND_REQUEST]->(:Player {id:$to}) DELETE r")
    void deleteFriendRequest(String from, String to);
    @Query("MATCH (sender:Player)-[:FRIEND_REQUEST]->(:Player {id:$playerId}) RETURN DISTINCT sender.id")
    List<String> findIncomingFriendRequestIds(String playerId);
    @Query("MATCH (:Player {id:$playerId})-[:FRIEND_REQUEST]->(target:Player) RETURN DISTINCT target.id")
    List<String> findOutgoingFriendRequestIds(String playerId);
    @Query("MATCH (:Player {id:$playerId})-[:FRIEND]-(f:Player) RETURN DISTINCT f.id")
    List<String> findFriendIds(String playerId);
    @Query("MATCH (a:Player {id:$from}), (b:Player {id:$to}) MERGE (a)-[:FOLLOWS]->(b) RETURN a")
    PlayerNode follow(String from, String to);
    @Query("MATCH (:Player {id:$from})-[r:FOLLOWS]->(:Player {id:$to}) DELETE r")
    void unfollow(String from, String to);
    @Query("MATCH (:Player {id:$playerId})-[:FOLLOWS]->(t:Player) RETURN DISTINCT t.id")
    List<String> findFollowingIds(String playerId);
    @Query("MATCH (f:Player)-[:FOLLOWS]->(:Player {id:$playerId}) RETURN DISTINCT f.id")
    List<String> findFollowerIds(String playerId);
    @Query("MERGE (p:Player {id:$id}) SET p.name=$name RETURN p")
    PlayerNode upsertPlayer(String id,String name);
    @Query("MATCH (p:Player {id:$playerId}) MERGE (s:Sport {code:$sport}) MERGE (p)-[r:PLAYS]->(s) SET r.level=$level RETURN p")
    PlayerNode setSportLevel(String playerId,String sport,int level);
    @Query("MATCH (me:Player {id:$id})-[mp:PLAYS]->(sp:Sport {code:$sport}) MATCH (me)-[:FRIEND]-(friend:Player)-[:FRIEND]-(candidate:Player) MATCH (candidate)-[cp:PLAYS]->(sp) WHERE candidate.id <> $id AND NOT EXISTS { MATCH (me)-[:FRIEND]-(candidate) } AND abs(cp.level - mp.level) <= 1 WITH me,candidate,cp.level AS level,count(DISTINCT friend) AS commonFriendCount OPTIONAL MATCH (me)-[played:PLAYED_WITH]-(candidate) RETURN candidate.id AS playerId,candidate.name AS playerName,level,commonFriendCount,coalesce(sum(played.times),0) AS playedTogetherCount ORDER BY playedTogetherCount DESC,commonFriendCount DESC")
    List<PlayerSuggestionProjection> friendSuggestions(String id,String sport);
    @Query("MATCH (candidate:Player)-[cp:PLAYS]->(:Sport {code:$sport}) WHERE candidate.id <> $id AND NOT EXISTS { MATCH (candidate)-[:FRIEND]-(me:Player {id:$id}) } AND abs(cp.level - $level) <= 1 RETURN candidate.id AS playerId,candidate.name AS playerName,cp.level AS level,0 AS commonFriendCount,0 AS playedTogetherCount ORDER BY abs(cp.level - $level), candidate.name LIMIT 8")
    List<PlayerSuggestionProjection> similarPlayers(String id, String sport, int level);
    @Query("MERGE (p:Player {id:$playerId}) ON CREATE SET p.name=$playerId, p.createdAt=datetime() MERGE (c:Court {id:$courtId}) SET c.sportCode=$sportCode MERGE (s:Sport {code:$sportCode}) MERGE (c)-[:OF_SPORT]->(s) MERGE (p)-[b:BOOKED {bookingId:$bookingId}]->(c) SET b.day=$day, b.slotStarts=$slotStarts, b.sportCode=$sportCode RETURN p")
    PlayerNode recordBooking(String playerId, String courtId, String sportCode, String bookingId, String day, String slotStarts);
    @Query("MATCH (p:Player {id:$playerId})-[b:BOOKED {bookingId:$bookingId}]->(c:Court)<-[otherBooking:BOOKED]-(other:Player) WHERE other.id <> p.id AND otherBooking.day=$day AND any(slot IN split($slotStarts, ',') WHERE slot IN split(otherBooking.slotStarts, ',')) WITH p,other,otherBooking,CASE WHEN p.id < other.id THEN p ELSE other END AS leftPlayer,CASE WHEN p.id < other.id THEN other ELSE p END AS rightPlayer,CASE WHEN $bookingId < otherBooking.bookingId THEN $bookingId + ':' + otherBooking.bookingId ELSE otherBooking.bookingId + ':' + $bookingId END AS pairKey MERGE (leftPlayer)-[played:PLAYED_WITH {pairKey:pairKey}]->(rightPlayer) ON CREATE SET played.times=1, played.sportCode=$sportCode, played.lastAt=datetime() ON MATCH SET played.times=coalesce(played.times,0)+1, played.lastAt=datetime() RETURN count(played)")
    long recordPlayedWith(String playerId, String bookingId, String day, String slotStarts, String sportCode);
}
