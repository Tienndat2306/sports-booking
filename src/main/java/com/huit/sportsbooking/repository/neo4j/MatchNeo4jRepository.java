package com.huit.sportsbooking.repository.neo4j;

import com.huit.sportsbooking.model.neo4j.MatchNode;
import java.util.List;
import org.springframework.data.neo4j.repository.Neo4jRepository;
import org.springframework.data.neo4j.repository.query.Query;

public interface MatchNeo4jRepository extends Neo4jRepository<MatchNode, String> {
    List<MatchNode> findByStatusAndSportCodeOrderByStartAtAsc(String status, String sportCode);
    List<MatchNode> findByStatusOrderByStartAtAsc(String status);

    // Id cố định theo đơn + constraint match_id hiện có chặn hai yêu cầu tạo trùng.
    // Token chỉ tồn tại trong giao dịch tạo, không lưu lại sau khi hoàn tất.
    @Query("""
        MATCH (p:Player {id:$hostId}), (c:Court {id:$courtId}), (s:Sport {code:$sportCode})
        MERGE (m:Match {id:$matchId})
        ON CREATE SET m.title=$title, m.bookingId=$bookingId, m.sportCode=$sportCode,
          m.startAt=$startAt, m.endAt=$endAt, m.durationMinutes=$durationMinutes,
          m.existingPlayers=$existingPlayers, m.existingMembersJson=$existingMembersJson,
          m.needed=$needed, m.note=$note,
          m.contactInfo=$contactInfo, m.status='OPEN', m.creationToken=$token
        WITH m,p,c,s WHERE m.creationToken=$token
        MERGE (m)-[:HOSTED_BY]->(p)
        MERGE (m)-[:AT_COURT]->(c)
        MERGE (m)-[:OF_SPORT]->(s)
        MERGE (p)-[:JOINED]->(m)
        REMOVE m.creationToken
        RETURN m.id
        """)
    String createForBooking(String matchId, String bookingId, String hostId, String courtId,
                            String sportCode, java.time.Instant startAt, java.time.Instant endAt,
                            Integer durationMinutes, Integer existingPlayers, String existingMembersJson,
                            String title, int needed, String note, String contactInfo, String token);

    @Query("MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId}) MERGE (p)-[:JOINED]->(m) RETURN m")
    MatchNode addParticipant(String matchId, String playerId);

    @Query("MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId}) WHERE m.status='OPEN' SET m.joinSequence=coalesce(m.joinSequence,0)+1 WITH m,p OPTIONAL MATCH (existing:Player)-[:JOINED]->(m) WITH m,p,count(existing) AS current WHERE current < m.needed+1 MERGE (p)-[:JOINED]->(m) WITH m OPTIONAL MATCH (joined:Player)-[:JOINED]->(m) WITH m,count(joined) AS total FOREACH (_ IN CASE WHEN total >= m.needed+1 THEN [1] ELSE [] END | SET m.status='FULL') RETURN m")
    MatchNode addParticipantIfSpace(String matchId, String playerId);

    @Query("MATCH (m:Match {id:$matchId}) OPTIONAL MATCH (p:Player)-[:JOINED]->(m) RETURN count(p)")
    long participantCount(String matchId);

    @Query("MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId}) RETURN EXISTS { MATCH (p)-[:JOINED]->(m) }")
    boolean hasJoined(String matchId, String playerId);

    @Query("MATCH (p:Player)-[:JOINED]->(m:Match {id:$matchId}) RETURN DISTINCT p.id")
    List<String> findJoinedPlayerIds(String matchId);

    @Query("""
        MATCH (p:Player)-[r:REQUESTED]->(m:Match {id:$matchId})
        WHERE r.status = 'PENDING'
        RETURN p.id AS playerId, p.name AS playerName, coalesce(r.note, '') AS note,
               toString(r.createdAt) AS requestedAt
        ORDER BY r.createdAt ASC
        """)
    List<MatchJoinRequestProjection> findPendingRequests(String matchId);

    @Query("MATCH (p:Player {id:$playerId})-[r:REQUESTED]->(m:Match {id:$matchId}) RETURN r.status LIMIT 1")
    String findRequestStatus(String matchId, String playerId);

    @Query("""
        MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId})
        WHERE m.status = 'OPEN'
          AND NOT EXISTS { MATCH (p)-[:JOINED]->(m) }
          AND NOT EXISTS { MATCH (p)-[existing:REQUESTED]->(m) WHERE existing.status = 'PENDING' }
        MERGE (p)-[r:REQUESTED]->(m)
        SET r.status = 'PENDING', r.note = $note, r.createdAt = datetime(), r.updatedAt = datetime()
        RETURN m.id
        """)
    String requestToJoin(String matchId, String playerId, String note);

    @Query("""
        MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId})
        WHERE m.status = 'OPEN'
        MATCH (p)-[req:REQUESTED]->(m)
        WHERE req.status = 'PENDING'
        SET m.joinSequence = coalesce(m.joinSequence, 0) + 1
        WITH m, p, req
        OPTIONAL MATCH (m)-[:HOSTED_BY]->(host:Player)
        OPTIONAL MATCH (existing:Player)-[:JOINED]->(m)
        WHERE host IS NULL OR existing.id <> host.id
        WITH m, p, req, host, count(DISTINCT existing) AS approvedGuests
        WHERE approvedGuests < m.needed
        DELETE req
        MERGE (p)-[j:JOINED]->(m)
        SET j.joinedAt = datetime()
        WITH m, host
        OPTIONAL MATCH (joined:Player)-[:JOINED]->(m)
        WHERE host IS NULL OR joined.id <> host.id
        WITH m, count(DISTINCT joined) AS totalGuests
        FOREACH (_ IN CASE WHEN totalGuests >= m.needed THEN [1] ELSE [] END | SET m.status = 'FULL')
        RETURN m.id
        """)
    String approveRequest(String matchId, String playerId);

    @Query("""
        MATCH (p:Player {id:$playerId})-[req:REQUESTED]->(m:Match {id:$matchId})
        WHERE req.status = 'PENDING'
        SET req.status = 'REJECTED', req.updatedAt = datetime()
        RETURN m.id
        """)
    String rejectRequest(String matchId, String playerId);

    @Query("""
        MATCH (p:Player {id:$playerId})-[req:REQUESTED]->(m:Match {id:$matchId})
        WHERE req.status = 'PENDING'
        DELETE req
        RETURN m.id
        """)
    String cancelPendingRequest(String matchId, String playerId);

    @Query("""
        MATCH (p:Player)-[lr:LEAVE_REQUESTED]->(m:Match {id:$matchId})
        WHERE lr.status = 'PENDING'
          AND EXISTS { MATCH (p)-[:JOINED]->(m) }
        RETURN p.id AS playerId, p.name AS playerName, coalesce(lr.note, '') AS note,
               toString(lr.createdAt) AS requestedAt
        ORDER BY lr.createdAt ASC
        """)
    List<MatchJoinRequestProjection> findPendingLeaveRequests(String matchId);

    @Query("MATCH (p:Player {id:$playerId})-[lr:LEAVE_REQUESTED]->(m:Match {id:$matchId}) RETURN lr.status LIMIT 1")
    String findLeaveRequestStatus(String matchId, String playerId);

    @Query("""
        MATCH (m:Match {id:$matchId}), (p:Player {id:$playerId})
        OPTIONAL MATCH (m)-[:HOSTED_BY]->(host:Player)
        WITH m, p, host
        WHERE (host IS NULL OR host.id <> $playerId)
          AND m.status <> 'CLOSED'
          AND EXISTS { MATCH (p)-[:JOINED]->(m) }
          AND NOT EXISTS { MATCH (p)-[existing:LEAVE_REQUESTED]->(m) WHERE existing.status = 'PENDING' }
        MERGE (p)-[lr:LEAVE_REQUESTED]->(m)
        SET lr.status = 'PENDING', lr.note = $note, lr.createdAt = datetime(), lr.updatedAt = datetime()
        RETURN m.id
        """)
    String requestToLeave(String matchId, String playerId, String note);

    @Query("""
        MATCH (p:Player {id:$playerId})-[lr:LEAVE_REQUESTED]->(m:Match {id:$matchId})
        WHERE lr.status = 'PENDING'
        DELETE lr
        RETURN m.id
        """)
    String cancelPendingLeaveRequest(String matchId, String playerId);

    @Query("""
        MATCH (m:Match {id:$matchId})
        OPTIONAL MATCH (m)-[:HOSTED_BY]->(host:Player)
        WITH m, host
        WHERE host IS NULL OR host.id <> $playerId
        MATCH (p:Player {id:$playerId})-[lr:LEAVE_REQUESTED]->(m)
        WHERE lr.status = 'PENDING'
        MATCH (p)-[j:JOINED]->(m)
        SET m.joinSequence = coalesce(m.joinSequence, 0) + 1
        DELETE lr, j
        WITH m, host
        OPTIONAL MATCH (joined:Player)-[:JOINED]->(m)
        WHERE host IS NULL OR joined.id <> host.id
        WITH m, count(DISTINCT joined) AS totalGuests
        FOREACH (_ IN CASE WHEN m.status = 'FULL' AND totalGuests < m.needed AND m.startAt > datetime() THEN [1] ELSE [] END | SET m.status = 'OPEN')
        RETURN m.id
        """)
    String approveLeaveRequest(String matchId, String playerId);

    @Query("""
        MATCH (p:Player {id:$playerId})-[lr:LEAVE_REQUESTED]->(m:Match {id:$matchId})
        WHERE lr.status = 'PENDING'
        SET lr.status = 'REJECTED', lr.updatedAt = datetime()
        RETURN m.id
        """)
    String rejectLeaveRequest(String matchId, String playerId);

    @Query("""
        MATCH (m:Match {id:$matchId})
        OPTIONAL MATCH (m)-[:HOSTED_BY]->(host:Player)
        WITH m, host
        WHERE host IS NULL OR host.id <> $playerId
        MATCH (p:Player {id:$playerId})-[j:JOINED]->(m)
        SET m.joinSequence = coalesce(m.joinSequence, 0) + 1
        DELETE j
        WITH m, host
        OPTIONAL MATCH (joined:Player)-[:JOINED]->(m)
        WHERE host IS NULL OR joined.id <> host.id
        WITH m, count(DISTINCT joined) AS totalGuests
        FOREACH (_ IN CASE WHEN m.status = 'FULL' AND totalGuests < m.needed AND m.startAt > datetime() THEN [1] ELSE [] END | SET m.status = 'OPEN')
        RETURN m.id
        """)
    String removeParticipant(String matchId, String playerId);

    @Query("MATCH (m:Match {id:$matchId}) SET m.status = 'CLOSED' RETURN m.id")
    String closeMatch(String matchId);

    @Query("""
        MATCH (m:Match)
        WHERE EXISTS { MATCH (m)-[:HOSTED_BY]->(:Player {id:$playerId}) }
           OR EXISTS { MATCH (:Player {id:$playerId})-[:JOINED]->(m) }
           OR EXISTS { MATCH (:Player {id:$playerId})-[:REQUESTED]->(m) }
        RETURN m.id
        ORDER BY m.startAt DESC
        """)
    List<String> findMyMatchIds(String playerId);
}
