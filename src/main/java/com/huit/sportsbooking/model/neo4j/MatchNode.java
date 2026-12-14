package com.huit.sportsbooking.model.neo4j;

import java.time.Instant;
import java.util.List;
import org.springframework.data.annotation.Transient;
import org.springframework.data.neo4j.core.schema.Id;
import org.springframework.data.neo4j.core.schema.Node;
import org.springframework.data.neo4j.core.schema.Relationship;

/**
 * Node: Match - Kèo giao lưu thể thao (Mục 3.6.1).
 * status: OPEN, FULL, CLOSED, BOOKED.
 */
@Node("Match")
public class MatchNode {

    public static class ExistingMember {
        private String userId;
        private String fullName;
        private String phone;

        public ExistingMember() {}

        public ExistingMember(String userId, String fullName, String phone) {
            this.userId = userId;
            this.fullName = fullName;
            this.phone = phone;
        }

        public String getUserId() { return userId; }
        public void setUserId(String userId) { this.userId = userId; }
        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }
        public String getPhone() { return phone; }
        public void setPhone(String phone) { this.phone = phone; }
    }

    @Id
    private String id;
    private String title;
    private String bookingId;
    private String sportCode;
    private Instant startAt;
    private Instant endAt;
    private Integer durationMinutes;
    private Instant deadline;
    private Integer existingPlayers; // Số người nhóm chủ kèo đã có sẵn (tính cả chủ kèo)
    private String existingMembersJson; // JSON lưu danh sách thành viên đi cùng trên Neo4j
    @Transient
    private List<ExistingMember> existingMembers;
    private int needed;
    private int minLevel;
    private int maxLevel;
    private String status;          // OPEN | FULL | CLOSED | BOOKED
    private String note;
    private String contactInfo;

    @Relationship(type = "OF_SPORT", direction = Relationship.Direction.OUTGOING)
    private SportNode sport;

    @Relationship(type = "AT_COURT", direction = Relationship.Direction.OUTGOING)
    private CourtNode court;

    @Relationship(type = "HOSTED_BY", direction = Relationship.Direction.OUTGOING)
    private PlayerNode host;

    public MatchNode() {}

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getBookingId() { return bookingId; }
    public void setBookingId(String bookingId) { this.bookingId = bookingId; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getSportCode() { return sportCode; }
    public void setSportCode(String sportCode) { this.sportCode = sportCode; }
    public Instant getStartAt() { return startAt; }
    public void setStartAt(Instant startAt) { this.startAt = startAt; }
    public Instant getEndAt() { return endAt; }
    public void setEndAt(Instant endAt) { this.endAt = endAt; }
    public Integer getDurationMinutes() { return durationMinutes; }
    public void setDurationMinutes(Integer durationMinutes) { this.durationMinutes = durationMinutes; }
    public Instant getDeadline() { return deadline; }
    public void setDeadline(Instant deadline) { this.deadline = deadline; }
    public Integer getExistingPlayers() { return existingPlayers; }
    public void setExistingPlayers(Integer existingPlayers) { this.existingPlayers = existingPlayers; }
    public String getExistingMembersJson() { return existingMembersJson; }
    public void setExistingMembersJson(String existingMembersJson) { this.existingMembersJson = existingMembersJson; }
    public List<ExistingMember> getExistingMembers() { return existingMembers; }
    public void setExistingMembers(List<ExistingMember> existingMembers) { this.existingMembers = existingMembers; }
    public int getNeeded() { return needed; }
    public void setNeeded(int needed) { this.needed = needed; }
    public int getMinLevel() { return minLevel; }
    public void setMinLevel(int minLevel) { this.minLevel = minLevel; }
    public int getMaxLevel() { return maxLevel; }
    public void setMaxLevel(int maxLevel) { this.maxLevel = maxLevel; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public String getContactInfo() { return contactInfo; }
    public void setContactInfo(String contactInfo) { this.contactInfo = contactInfo; }
    public SportNode getSport() { return sport; }
    public void setSport(SportNode sport) { this.sport = sport; }
    public CourtNode getCourt() { return court; }
    public void setCourt(CourtNode court) { this.court = court; }
    public PlayerNode getHost() { return host; }
    public void setHost(PlayerNode host) { this.host = host; }
}
