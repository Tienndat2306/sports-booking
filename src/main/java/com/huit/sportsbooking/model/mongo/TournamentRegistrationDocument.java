package com.huit.sportsbooking.model.mongo;

import java.time.Instant;
import java.util.List;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

/**
 * Collection: tournament_registrations — Đơn đăng ký đội tham dự giải đấu.
 */
@Document(collection = "tournament_registrations")
public class TournamentRegistrationDocument {

    @Id
    private String id;
    private String tournamentId;
    private String facilityId;
    private String captainUserId;
    private String captainName;
    private String captainPhone;
    private String teamName;
    private List<TeamMember> members;
    private long entryFeeVnd;
    private long paidVnd;
    private String paymentMethod;       // TRANSFER | EWALLET | CASH
    private String paymentRef;
    private String paymentStatus;       // UNPAID | PAID | REFUNDED
    private String status;              // PENDING | APPROVED | REJECTED | WITHDRAWN
    private String note;
    private String rejectReason;
    private Instant registeredAt;
    private Instant updatedAt;

    public static class TeamMember {
        private String userId;
        private String fullName;
        private String phone;
        private String position;
        private String jerseyNumber;

        public TeamMember() {}

        public TeamMember(String fullName, String phone, String position, String jerseyNumber) {
            this(null, fullName, phone, position, jerseyNumber);
        }

        public TeamMember(String userId, String fullName, String phone, String position, String jerseyNumber) {
            this.userId = userId;
            this.fullName = fullName;
            this.phone = phone;
            this.position = position;
            this.jerseyNumber = jerseyNumber;
        }

        public String getUserId() { return userId; }
        public void setUserId(String userId) { this.userId = userId; }
        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }
        public String getPhone() { return phone; }
        public void setPhone(String phone) { this.phone = phone; }
        public String getPosition() { return position; }
        public void setPosition(String position) { this.position = position; }
        public String getJerseyNumber() { return jerseyNumber; }
        public void setJerseyNumber(String jerseyNumber) { this.jerseyNumber = jerseyNumber; }
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getTournamentId() { return tournamentId; }
    public void setTournamentId(String tournamentId) { this.tournamentId = tournamentId; }
    public String getFacilityId() { return facilityId; }
    public void setFacilityId(String facilityId) { this.facilityId = facilityId; }
    public String getCaptainUserId() { return captainUserId; }
    public void setCaptainUserId(String captainUserId) { this.captainUserId = captainUserId; }
    public String getCaptainName() { return captainName; }
    public void setCaptainName(String captainName) { this.captainName = captainName; }
    public String getCaptainPhone() { return captainPhone; }
    public void setCaptainPhone(String captainPhone) { this.captainPhone = captainPhone; }
    public String getTeamName() { return teamName; }
    public void setTeamName(String teamName) { this.teamName = teamName; }
    public List<TeamMember> getMembers() { return members; }
    public void setMembers(List<TeamMember> members) { this.members = members; }
    public long getEntryFeeVnd() { return entryFeeVnd; }
    public void setEntryFeeVnd(long entryFeeVnd) { this.entryFeeVnd = entryFeeVnd; }
    public long getPaidVnd() { return paidVnd; }
    public void setPaidVnd(long paidVnd) { this.paidVnd = paidVnd; }
    public String getPaymentMethod() { return paymentMethod; }
    public void setPaymentMethod(String paymentMethod) { this.paymentMethod = paymentMethod; }
    public String getPaymentRef() { return paymentRef; }
    public void setPaymentRef(String paymentRef) { this.paymentRef = paymentRef; }
    public String getPaymentStatus() { return paymentStatus; }
    public void setPaymentStatus(String paymentStatus) { this.paymentStatus = paymentStatus; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public String getRejectReason() { return rejectReason; }
    public void setRejectReason(String rejectReason) { this.rejectReason = rejectReason; }
    public Instant getRegisteredAt() { return registeredAt; }
    public void setRegisteredAt(Instant registeredAt) { this.registeredAt = registeredAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
