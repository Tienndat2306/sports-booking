package com.huit.sportsbooking.repository.neo4j;

import com.huit.sportsbooking.model.neo4j.MatchNode;
import java.util.List;
import org.springframework.data.neo4j.repository.Neo4jRepository;

public interface MatchNeo4jRepository extends Neo4jRepository<MatchNode, String> {
    List<MatchNode> findByStatusAndSportCodeOrderByStartAtAsc(String status, String sportCode);
    List<MatchNode> findByStatusOrderByStartAtAsc(String status);
    // Id cố định theo đơn + constraint match_id hiện có chặn hai yêu cầu tạo trùng.
    // Token chỉ tồn tại trong giao dịch tạo, không lưu lại sau khi hoàn tất.
    @org.springframework.data.neo4j.repository.query.Query("""
        MATCH (p:Player {id:$hostId}), (c:Court {id:$courtId}), (s:Sport {code:$sportCode})
        MERGE (m:Match {id:$matchId})
        ON CREATE SET m.title=$title, m.bookingId=$bookingId, m.sportCode=$sportCode,
          m.startAt=$startAt, m.needed=$needed, m.note=$note, m.status='OPEN', m.creationToken=$token
        WITH m,p,c,s WHERE m.creationToken=$token
        MERGE (m)-[:HOSTED_BY]->(p)
        MERGE (m)-[:AT_COURT]->(c)
        MERGE (m)-[:OF_SPORT]->(s)
        MERGE (p)-[:JOINED]->(m)
        REMOVE m.creationToken
        RETURN m.id
        """)
    String createForBooking(String matchId, String bookingId, String hostId, String courtId,
                            String sportCode, java.time.Instant startAt, String title, int needed, String note, String token);
    @org.springframework.data.neo4j.repository.query.Query("MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId}) MERGE (p)-[:JOINED]->(m) RETURN m")
    MatchNode addParticipant(String matchId, String playerId);
    @org.springframework.data.neo4j.repository.query.Query("MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId}) WHERE m.status='OPEN' SET m.joinSequence=coalesce(m.joinSequence,0)+1 WITH m,p OPTIONAL MATCH (existing:Player)-[:JOINED]->(m) WITH m,p,count(existing) AS current WHERE current < m.needed+1 MERGE (p)-[:JOINED]->(m) WITH m OPTIONAL MATCH (joined:Player)-[:JOINED]->(m) WITH m,count(joined) AS total FOREACH (_ IN CASE WHEN total >= m.needed+1 THEN [1] ELSE [] END | SET m.status='FULL') RETURN m")
    MatchNode addParticipantIfSpace(String matchId, String playerId);
    @org.springframework.data.neo4j.repository.query.Query("MATCH (m:Match {id:$matchId}) OPTIONAL MATCH (p:Player)-[:JOINED]->(m) RETURN count(p)")
    long participantCount(String matchId);
    @org.springframework.data.neo4j.repository.query.Query("MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId}) RETURN EXISTS { MATCH (p)-[:JOINED]->(m) }")
    boolean hasJoined(String matchId, String playerId);
}
