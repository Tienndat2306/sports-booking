package com.huit.sportsbooking.model.mongo;

import java.time.Instant;
import java.util.List;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

/**
 * Collection: tournaments — Giải đấu thể thao tại cơ sở.
 */
@Document(collection = "tournaments")
public class TournamentDocument {

    @Id
    private String id;
    private String facilityId;
    private String facilityName;
    private String sportCode;           // FOOTBALL5 | FOOTBALL7 | BADMINTON | VOLLEYBALL
    private String title;
    private String description;
    private String startDate;           // YYYY-MM-DD
    private String endDate;             // YYYY-MM-DD
    private String registrationDeadline;// YYYY-MM-DD
    private List<String> courtIds;
    private String scheduleText;        // VD: "08:00 – 17:00" hoặc "Cả ngày · 06:00 – 22:00"
    private int minTeams;
    private int maxTeams;
    private int minPlayersPerTeam;
    private int maxPlayersPerTeam;
    private long entryFeeVnd;
    private List<PrizeTier> prizes;
    private List<StandingEntry> standings;
    private String status;              // OPEN | IN_PROGRESS | COMPLETED | CANCELED
    private String cancelReason;
    private String createdBy;
    private Instant createdAt;
    private Instant updatedAt;

    public static class PrizeTier {
        private int rank;               // 1, 2, 3
        private String title;           // Vô địch, Á quân, Hạng Ba
        private long amountVnd;
        private String rewardText;      // 5.000.000đ + Cúp + Huy chương

        public PrizeTier() {}

        public PrizeTier(int rank, String title, long amountVnd, String rewardText) {
            this.rank = rank;
            this.title = title;
            this.amountVnd = amountVnd;
            this.rewardText = rewardText;
        }

        public int getRank() { return rank; }
        public void setRank(int rank) { this.rank = rank; }
        public String getTitle() { return title; }
        public void setTitle(String title) { this.title = title; }
        public long getAmountVnd() { return amountVnd; }
        public void setAmountVnd(long amountVnd) { this.amountVnd = amountVnd; }
        public String getRewardText() { return rewardText; }
        public void setRewardText(String rewardText) { this.rewardText = rewardText; }
    }

    public static class StandingEntry {
        private int rank;
        private String registrationId;
        private String teamName;
        private String captainUserId;
        private int points;
        private String prizeTitle;
        private String rewardText;

        public StandingEntry() {}

        public StandingEntry(int rank, String registrationId, String teamName, String captainUserId,
                             int points, String prizeTitle, String rewardText) {
            this.rank = rank;
            this.registrationId = registrationId;
            this.teamName = teamName;
            this.captainUserId = captainUserId;
            this.points = points;
            this.prizeTitle = prizeTitle;
            this.rewardText = rewardText;
        }

        public int getRank() { return rank; }
        public void setRank(int rank) { this.rank = rank; }
        public String getRegistrationId() { return registrationId; }
        public void setRegistrationId(String registrationId) { this.registrationId = registrationId; }
        public String getTeamName() { return teamName; }
        public void setTeamName(String teamName) { this.teamName = teamName; }
        public String getCaptainUserId() { return captainUserId; }
        public void setCaptainUserId(String captainUserId) { this.captainUserId = captainUserId; }
        public int getPoints() { return points; }
        public void setPoints(int points) { this.points = points; }
        public String getPrizeTitle() { return prizeTitle; }
        public void setPrizeTitle(String prizeTitle) { this.prizeTitle = prizeTitle; }
        public String getRewardText() { return rewardText; }
        public void setRewardText(String rewardText) { this.rewardText = rewardText; }
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getFacilityId() { return facilityId; }
    public void setFacilityId(String facilityId) { this.facilityId = facilityId; }
    public String getFacilityName() { return facilityName; }
    public void setFacilityName(String facilityName) { this.facilityName = facilityName; }
    public String getSportCode() { return sportCode; }
    public void setSportCode(String sportCode) { this.sportCode = sportCode; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public String getStartDate() { return startDate; }
    public void setStartDate(String startDate) { this.startDate = startDate; }
    public String getEndDate() { return endDate; }
    public void setEndDate(String endDate) { this.endDate = endDate; }
    public String getRegistrationDeadline() { return registrationDeadline; }
    public void setRegistrationDeadline(String registrationDeadline) { this.registrationDeadline = registrationDeadline; }
    public List<String> getCourtIds() { return courtIds; }
    public void setCourtIds(List<String> courtIds) { this.courtIds = courtIds; }
    public String getScheduleText() { return scheduleText; }
    public void setScheduleText(String scheduleText) { this.scheduleText = scheduleText; }
    public int getMinTeams() { return minTeams; }
    public void setMinTeams(int minTeams) { this.minTeams = minTeams; }
    public int getMaxTeams() { return maxTeams; }
    public void setMaxTeams(int maxTeams) { this.maxTeams = maxTeams; }
    public int getMinPlayersPerTeam() { return minPlayersPerTeam; }
    public void setMinPlayersPerTeam(int minPlayersPerTeam) { this.minPlayersPerTeam = minPlayersPerTeam; }
    public int getMaxPlayersPerTeam() { return maxPlayersPerTeam; }
    public void setMaxPlayersPerTeam(int maxPlayersPerTeam) { this.maxPlayersPerTeam = maxPlayersPerTeam; }
    public long getEntryFeeVnd() { return entryFeeVnd; }
    public void setEntryFeeVnd(long entryFeeVnd) { this.entryFeeVnd = entryFeeVnd; }
    public List<PrizeTier> getPrizes() { return prizes; }
    public void setPrizes(List<PrizeTier> prizes) { this.prizes = prizes; }
    public List<StandingEntry> getStandings() { return standings; }
    public void setStandings(List<StandingEntry> standings) { this.standings = standings; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getCancelReason() { return cancelReason; }
    public void setCancelReason(String cancelReason) { this.cancelReason = cancelReason; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
