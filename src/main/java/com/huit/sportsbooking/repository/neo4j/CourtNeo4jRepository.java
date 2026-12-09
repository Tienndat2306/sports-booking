package com.huit.sportsbooking.repository.neo4j;

import com.huit.sportsbooking.model.neo4j.CourtNode;
import org.springframework.data.neo4j.repository.Neo4jRepository;

public interface CourtNeo4jRepository extends Neo4jRepository<CourtNode, String> {
    @org.springframework.data.neo4j.repository.query.Query("MATCH (me:Player {id:$playerId})-[:FRIEND]-(friend:Player)-[:BOOKED]->(c:Court) OPTIONAL MATCH (c)-[:OF_SPORT]->(s:Sport) WHERE s.code=$sport RETURN c, count(*) AS score ORDER BY score DESC LIMIT 5")
    java.util.List<CourtNode> recommendBookedByFriends(String playerId, String sport);
    @org.springframework.data.neo4j.repository.query.Query("MATCH (c:Court)-[:OF_SPORT]->(:Sport {code:$sport}) RETURN c ORDER BY c.name, c.id LIMIT 5")
    java.util.List<CourtNode> findCourtsForSport(String sport);
}
