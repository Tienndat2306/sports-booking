package com.huit.sportsbooking.model.mongo;

import java.time.Instant;
import java.util.List;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

/**
 * Collection: courses — Khóa học đào tạo các môn thể thao tại cơ sở.
 */
@Document(collection = "courses")
public class CourseDocument {

    @Id
    private String id;
    private String facilityId;
    private String facilityName;
    private String courtId;
    private String sportCode;       // FOOTBALL | BADMINTON | VOLLEYBALL
    private String title;
    private String description;
    private String coachName;       // Giữ tương thích ngược (tên giáo viên chính)
    private String coachBio;
    private List<Instructor> instructors; // Tối thiểu 1 giáo viên chính (PRIMARY), tối đa 2 (1 chính + 1 phụ ASSISTANT)
    private String level;           // BEGINNER | INTERMEDIATE | ADVANCED | ALL
    private String scheduleText;    // VD: Thứ 3 - Thứ 5 - Thứ 7 · 18:00 - 19:30
    private int totalSessions;
    private String startDate;       // YYYY-MM-DD
    private String endDate;         // YYYY-MM-DD
    private int minStudents;
    private int maxStudents;
    private long feeVnd;
    private String status;          // OPEN | FULL | IN_PROGRESS | COMPLETED | CLOSED | CANCELED
    private String cancelReason;
    private double ratingAvg;
    private int ratingCount;
    private String createdBy;
    private Instant createdAt;
    private Instant updatedAt;

    public static class Instructor {
        private String fullName;
        private String role;        // PRIMARY | ASSISTANT
        private String bio;
        private String phone;
        private String email;

        public Instructor() {}

        public Instructor(String fullName, String role, String bio) {
            this(fullName, role, bio, "", "");
        }

        public Instructor(String fullName, String role, String bio, String phone, String email) {
            this.fullName = fullName;
            this.role = role;
            this.bio = bio;
            this.phone = phone;
            this.email = email;
        }

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }
        public String getRole() { return role; }
        public void setRole(String role) { this.role = role; }
        public String getBio() { return bio; }
        public void setBio(String bio) { this.bio = bio; }
        public String getPhone() { return phone; }
        public void setPhone(String phone) { this.phone = phone; }
        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getFacilityId() { return facilityId; }
    public void setFacilityId(String facilityId) { this.facilityId = facilityId; }
    public String getFacilityName() { return facilityName; }
    public void setFacilityName(String facilityName) { this.facilityName = facilityName; }
    public String getCourtId() { return courtId; }
    public void setCourtId(String courtId) { this.courtId = courtId; }
    public String getSportCode() { return sportCode; }
    public void setSportCode(String sportCode) { this.sportCode = sportCode; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public String getCoachName() { return coachName; }
    public void setCoachName(String coachName) { this.coachName = coachName; }
    public String getCoachBio() { return coachBio; }
    public void setCoachBio(String coachBio) { this.coachBio = coachBio; }
    public List<Instructor> getInstructors() { return instructors; }
    public void setInstructors(List<Instructor> instructors) { this.instructors = instructors; }
    public String getLevel() { return level; }
    public void setLevel(String level) { this.level = level; }
    public String getScheduleText() { return scheduleText; }
    public void setScheduleText(String scheduleText) { this.scheduleText = scheduleText; }
    public int getTotalSessions() { return totalSessions; }
    public void setTotalSessions(int totalSessions) { this.totalSessions = totalSessions; }
    public String getStartDate() { return startDate; }
    public void setStartDate(String startDate) { this.startDate = startDate; }
    public String getEndDate() { return endDate; }
    public void setEndDate(String endDate) { this.endDate = endDate; }
    public int getMinStudents() { return minStudents; }
    public void setMinStudents(int minStudents) { this.minStudents = minStudents; }
    public int getMaxStudents() { return maxStudents; }
    public void setMaxStudents(int maxStudents) { this.maxStudents = maxStudents; }
    public long getFeeVnd() { return feeVnd; }
    public void setFeeVnd(long feeVnd) { this.feeVnd = feeVnd; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getCancelReason() { return cancelReason; }
    public void setCancelReason(String cancelReason) { this.cancelReason = cancelReason; }
    public double getRatingAvg() { return ratingAvg; }
    public void setRatingAvg(double ratingAvg) { this.ratingAvg = ratingAvg; }
    public int getRatingCount() { return ratingCount; }
    public void setRatingCount(int ratingCount) { this.ratingCount = ratingCount; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
