package com.huit.sportsbooking.model.mongo;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

/**
 * Collection: course_enrollments — Học viên đăng ký khóa học thể thao.
 */
@Document(collection = "course_enrollments")
public class CourseEnrollmentDocument {

    @Id
    private String id;
    private String courseId;
    private String facilityId;
    private String userId;
    private String studentName;
    private String studentPhone;
    private String studentEmail;
    private String note;
    private long feeVnd;
    private long paidVnd;
    private String paymentMethod;   // TRANSFER | EWALLET | CASH
    private String paymentRef;
    private String paymentStatus;   // PAID | REFUNDED
    private String status;          // ENROLLED | COMPLETED | CANCELED
    private Instant enrolledAt;
    private Instant updatedAt;

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getCourseId() { return courseId; }
    public void setCourseId(String courseId) { this.courseId = courseId; }
    public String getFacilityId() { return facilityId; }
    public void setFacilityId(String facilityId) { this.facilityId = facilityId; }
    public String getUserId() { return userId; }
    public void setUserId(String userId) { this.userId = userId; }
    public String getStudentName() { return studentName; }
    public void setStudentName(String studentName) { this.studentName = studentName; }
    public String getStudentPhone() { return studentPhone; }
    public void setStudentPhone(String studentPhone) { this.studentPhone = studentPhone; }
    public String getStudentEmail() { return studentEmail; }
    public void setStudentEmail(String studentEmail) { this.studentEmail = studentEmail; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public long getFeeVnd() { return feeVnd; }
    public void setFeeVnd(long feeVnd) { this.feeVnd = feeVnd; }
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
    public Instant getEnrolledAt() { return enrolledAt; }
    public void setEnrolledAt(Instant enrolledAt) { this.enrolledAt = enrolledAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
