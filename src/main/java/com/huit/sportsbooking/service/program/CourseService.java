package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.program.CourseView;
import com.huit.sportsbooking.dto.program.CreateCourseRequest;
import com.huit.sportsbooking.dto.program.EnrollCourseRequest;
import com.huit.sportsbooking.model.cassandra.PaymentByFacilityDay;
import com.huit.sportsbooking.model.mongo.CourseDocument;
import com.huit.sportsbooking.model.mongo.CourseEnrollmentDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.cassandra.PaymentCassandraDao;
import com.huit.sportsbooking.repository.mongo.CourseEnrollmentMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourseMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class CourseService {
    private static final Logger log = LoggerFactory.getLogger(CourseService.class);
    private static final Set<String> VALID_LEVELS = Set.of("BEGINNER", "INTERMEDIATE", "ADVANCED", "ALL");
    private static final Set<String> VALID_STATUSES = Set.of("OPEN", "FULL", "IN_PROGRESS", "COMPLETED", "CLOSED", "CANCELED");

    private final CourseMongoRepository courses;
    private final CourseEnrollmentMongoRepository enrollments;
    private final FacilityMongoRepository facilities;
    private final UserMongoRepository users;
    private final NotificationMongoRepository notifications;
    private final PaymentCassandraDao paymentDao;
    private final SseHub sseHub;

    @Autowired(required = false)
    private ScheduleRangeAvailabilityService availabilityService;

    public CourseService(
            CourseMongoRepository courses,
            CourseEnrollmentMongoRepository enrollments,
            FacilityMongoRepository facilities,
            UserMongoRepository users,
            NotificationMongoRepository notifications,
            PaymentCassandraDao paymentDao,
            SseHub sseHub) {
        this.courses = courses;
        this.enrollments = enrollments;
        this.facilities = facilities;
        this.users = users;
        this.notifications = notifications;
        this.paymentDao = paymentDao;
        this.sseHub = sseHub;
    }

    public List<CourseView> listCourses(String sport, String level) {
        String normalizedSport = normalizeCourseSport(sport);
        List<CourseDocument> rows;
        if (normalizedSport == null || "ALL".equals(normalizedSport)) {
            rows = courses.findAllByOrderByStartDateAsc();
        } else if ("FOOTBALL".equals(normalizedSport)) {
            rows = courses.findAllByOrderByStartDateAsc().stream()
                    .filter(c -> "FOOTBALL".equals(normalizeCourseSport(c.getSportCode())))
                    .toList();
        } else {
            rows = courses.findBySportCodeOrderByStartDateAsc(normalizedSport);
        }
        String viewerId = UserContext.getCurrentUserIdOrNull();
        boolean privileged = isPrivilegedViewer();
        return rows.stream()
                .filter(c -> level == null || level.isBlank() || "ALL".equalsIgnoreCase(level)
                        || level.equalsIgnoreCase(c.getLevel()))
                .map(c -> toView(c, viewerId, privileged))
                .toList();
    }

    public List<CourseView> listMyCourses() {
        String userId = UserContext.getCurrentUserId();
        List<CourseEnrollmentDocument> myEnrollments = enrollments.findByUserIdOrderByEnrolledAtDesc(userId);
        if (myEnrollments.isEmpty()) return List.of();
        List<String> ids = myEnrollments.stream().map(CourseEnrollmentDocument::getCourseId).distinct().toList();
        Map<String, CourseDocument> byId = new LinkedHashMap<>();
        courses.findAllById(ids).forEach(c -> byId.put(c.getId(), c));
        boolean privileged = isPrivilegedViewer();
        List<CourseView> out = new ArrayList<>();
        for (String id : ids) {
            CourseDocument c = byId.get(id);
            if (c != null) out.add(toView(c, userId, privileged));
        }
        return out;
    }

    public CourseView getDetail(String id) {
        CourseDocument course = courses.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy khóa học"));
        return toView(course, UserContext.getCurrentUserIdOrNull(), isPrivilegedViewer());
    }

    public CourseView createCourse(CreateCourseRequest req) {
        String actorId = UserContext.getCurrentUserId();
        if (req == null || req.title() == null || req.title().isBlank()
                || req.facilityId() == null || req.facilityId().isBlank()
                || req.sportCode() == null || req.sportCode().isBlank()
                || req.scheduleText() == null || req.scheduleText().isBlank()
                || req.startDate() == null || req.startDate().isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Vui lòng nhập đầy đủ tên khóa học, cơ sở, môn, lịch học và ngày khai giảng");
        }
        List<CourseDocument.Instructor> normalizedInstructors = normalizeAndValidateInstructors(req);
        if (req.maxStudents() < 1 || req.maxStudents() > 100) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Sĩ số tối đa phải từ 1 đến 100 học viên");
        }
        int minStudents = (req.minStudents() == null || req.minStudents() <= 0)
                ? Math.min(3, req.maxStudents())
                : req.minStudents();
        if (minStudents < 1 || minStudents > req.maxStudents()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Số học viên tối thiểu để khai giảng phải từ 1 đến " + req.maxStudents() + " học viên");
        }
        if (req.totalSessions() < 1 || req.totalSessions() > 100) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Số buổi học phải từ 1 đến 100 buổi");
        }
        if (req.feeVnd() < 0) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Học phí không hợp lệ");
        }
        LocalDate start = parseIsoDate(req.startDate(), "Ngày khai giảng không hợp lệ");
        LocalDate end = (req.endDate() != null && !req.endDate().isBlank())
                ? parseIsoDate(req.endDate(), "Ngày kết thúc không hợp lệ")
                : start.plusWeeks(Math.max(1, req.totalSessions() / 2));
        if (end.isBefore(start)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Ngày kết thúc phải sau ngày khai giảng");
        }
        String level = (req.level() == null || req.level().isBlank()) ? "BEGINNER" : req.level().trim().toUpperCase();
        if (!VALID_LEVELS.contains(level)) level = "ALL";

        FacilityDocument fac = facilities.findById(req.facilityId().trim())
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy cơ sở thể thao"));

        String courtId = req.courtId() == null ? "" : req.courtId().trim();
        if (availabilityService != null && !courtId.isBlank()) {
            java.time.LocalTime[] range = ProgramScheduleBlocker.parseTimeRange(req.scheduleText());
            Set<java.time.DayOfWeek> weekdays = ProgramScheduleBlocker.parseWeekdays(req.scheduleText());
            if (range != null) {
                String conflict = availabilityService.findFirstConflictMessage(
                        List.of(courtId), start, end, weekdays, range[0], range[1]);
                if (conflict != null) {
                    throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                            "Không thể mở khóa học do trùng lịch sân: " + conflict + ". Vui lòng chọn sân hoặc khung giờ khác.");
                }
            }
        }

        CourseDocument.Instructor primary = normalizedInstructors.get(0);
        Instant now = Instant.now();
        CourseDocument doc = new CourseDocument();
        doc.setId(IdGenerator.nextId("COURSE"));
        doc.setFacilityId(fac.getId());
        doc.setFacilityName(fac.getName());
        doc.setCourtId(courtId);
        doc.setSportCode(normalizeCourseSport(req.sportCode()));
        doc.setTitle(req.title().trim());
        doc.setDescription(req.description() == null ? "" : req.description().trim());
        doc.setCoachName(primary.getFullName());
        doc.setCoachBio(primary.getBio());
        doc.setInstructors(normalizedInstructors);
        doc.setLevel(level);
        doc.setScheduleText(req.scheduleText().trim());
        doc.setTotalSessions(req.totalSessions());
        doc.setStartDate(start.toString());
        doc.setEndDate(end.toString());
        doc.setMinStudents(minStudents);
        doc.setMaxStudents(req.maxStudents());
        doc.setFeeVnd(req.feeVnd());
        doc.setStatus("OPEN");
        doc.setCreatedBy(actorId);
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        courses.save(doc);

        return toView(doc, actorId, true);
    }

    public CourseView enroll(String courseId, EnrollCourseRequest req) {
        String userId = UserContext.getCurrentUserId();
        CourseDocument course = courses.findById(courseId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy khóa học"));
        boolean isOpen = "OPEN".equalsIgnoreCase(course.getStatus());
        boolean isMidCourse = "IN_PROGRESS".equalsIgnoreCase(course.getStatus());
        if (!isOpen && !isMidCourse) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Khóa học đã đủ học viên, đã kết thúc hoặc đã bị hủy");
        }
        if (isMidCourse && course.getEndDate() != null && !course.getEndDate().isBlank()) {
            try {
                LocalDate endDate = LocalDate.parse(course.getEndDate().trim());
                if (LocalDate.now(IdGenerator.VN_ZONE).isAfter(endDate)) {
                    throw new AppException(ErrorCode.INVALID_REQUEST, "Khóa học đã kết thúc thời gian giảng dạy");
                }
            } catch (AppException e) {
                throw e;
            } catch (Exception ignored) {
                // Bỏ qua nếu ngày kết thúc không đúng định dạng
            }
        }
        List<CourseEnrollmentDocument> existing = enrollments.findByCourseIdOrderByEnrolledAtAsc(courseId);
        if (existing == null) existing = List.of();
        boolean alreadyEnrolled = existing.stream()
                .anyMatch(e -> userId.equals(e.getUserId())
                        && ("ENROLLED".equals(e.getStatus()) || "COMPLETED".equals(e.getStatus())));
        if (alreadyEnrolled) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã đăng ký khóa học này rồi");
        }
        long activeCount = existing.stream()
                .filter(e -> "ENROLLED".equals(e.getStatus()) || "COMPLETED".equals(e.getStatus()))
                .count();
        if (activeCount >= course.getMaxStudents()) {
            if (isOpen) {
                course.setStatus("FULL");
                course.setUpdatedAt(Instant.now());
                courses.save(course);
            }
            throw new AppException(ErrorCode.INVALID_REQUEST, "Khóa học đã đủ số lượng học viên tối đa");
        }

        UserDocument user = users.findById(userId).orElse(null);
        String studentName = (req != null && req.studentName() != null && !req.studentName().isBlank())
                ? req.studentName().trim()
                : (user != null && user.getFullName() != null && !user.getFullName().isBlank() ? user.getFullName() : userId);
        String studentPhone = (req != null && req.studentPhone() != null && !req.studentPhone().isBlank())
                ? req.studentPhone().trim()
                : (user != null && user.getPhone() != null ? user.getPhone() : "");
        String studentEmail = user != null && user.getEmail() != null ? user.getEmail() : "";
        String method = (req != null && req.paymentMethod() != null && !req.paymentMethod().isBlank())
                ? req.paymentMethod().trim().toUpperCase() : "TRANSFER";

        Instant now = Instant.now();
        String enrId = IdGenerator.nextId("CENR");
        CourseEnrollmentDocument enr = new CourseEnrollmentDocument();
        enr.setId(enrId);
        enr.setCourseId(courseId);
        enr.setFacilityId(course.getFacilityId());
        enr.setUserId(userId);
        enr.setStudentName(studentName);
        enr.setStudentPhone(studentPhone);
        enr.setStudentEmail(studentEmail);
        enr.setNote(req != null && req.note() != null ? req.note().trim() : "");
        enr.setFeeVnd(course.getFeeVnd());
        enr.setPaidVnd(course.getFeeVnd());
        enr.setPaymentMethod(method);
        enr.setPaymentRef(course.getFeeVnd() > 0 ? "COURSE-FEE-" + enrId : "FREE");
        enr.setPaymentStatus("PAID");
        enr.setStatus("ENROLLED");
        enr.setEnrolledAt(now);
        enr.setUpdatedAt(now);
        enrollments.save(enr);

        if (isOpen && activeCount + 1 >= course.getMaxStudents()) {
            course.setStatus("FULL");
            course.setUpdatedAt(now);
            courses.save(course);
        }

        if (course.getFeeVnd() > 0) {
            recordCourseFeeSafe(course.getFacilityId(), enrId, method, course.getFeeVnd(), now);
        }

        String notifTitle = isMidCourse
                ? "Bạn đã đăng ký vào học giữa chừng thành công khóa học: " + course.getTitle()
                : "Bạn đã đăng ký thành công khóa học: " + course.getTitle();
        notifyUser(userId, "COURSE_ENROLLED", "course-enrolled",
                notifTitle,
                Map.of("courseId", courseId, "enrollmentId", enrId, "midCourse", isMidCourse));

        return toView(course, userId, isPrivilegedViewer());
    }

    public CourseView cancelEnrollment(String courseId) {
        String userId = UserContext.getCurrentUserId();
        CourseDocument course = courses.findById(courseId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy khóa học"));
        if ("COMPLETED".equalsIgnoreCase(course.getStatus()) || "IN_PROGRESS".equalsIgnoreCase(course.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Không thể hủy đăng ký khi khóa học đã khai giảng hoặc hoàn tất");
        }
        CourseEnrollmentDocument enr = enrollments.findByCourseIdOrderByEnrolledAtAsc(courseId).stream()
                .filter(e -> userId.equals(e.getUserId()) && "ENROLLED".equals(e.getStatus()))
                .findFirst()
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Bạn chưa đăng ký khóa học này"));

        Instant now = Instant.now();
        enr.setStatus("CANCELED");
        if ("PAID".equals(enr.getPaymentStatus()) && enr.getPaidVnd() > 0) {
            enr.setPaymentStatus("REFUNDED");
        }
        enr.setUpdatedAt(now);
        enrollments.save(enr);

        if ("FULL".equalsIgnoreCase(course.getStatus())) {
            course.setStatus("OPEN");
            course.setUpdatedAt(now);
            courses.save(course);
        }
        return toView(course, userId, isPrivilegedViewer());
    }

    public CourseView updateStatus(String courseId, String status) {
        CourseDocument course = courses.findById(courseId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy khóa học"));
        String normalized = status == null ? "" : status.trim().toUpperCase();
        if (!VALID_STATUSES.contains(normalized)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Trạng thái khóa học không hợp lệ");
        }
        if ("IN_PROGRESS".equals(normalized)) {
            List<CourseEnrollmentDocument> existing = enrollments.findByCourseIdOrderByEnrolledAtAsc(courseId);
            long enrolledCount = existing == null ? 0 : existing.stream()
                    .filter(e -> "ENROLLED".equals(e.getStatus()) || "COMPLETED".equals(e.getStatus()))
                    .count();
            int required = effectiveMinStudents(course);
            if (enrolledCount < required) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Chưa đủ số học viên tối thiểu để khai giảng (" + enrolledCount + "/" + required
                                + " học viên). Vui lòng tuyển thêm học viên hoặc hủy khóa học.");
            }
        }
        if ("CANCELED".equals(normalized)) {
            cancelCourseAndRefund(course, "Cơ sở đã hủy khóa học và hoàn lại 100% học phí cho học viên đã đăng ký.");
            return toView(course, UserContext.getCurrentUserId(), true);
        }
        Instant now = Instant.now();
        course.setStatus(normalized);
        course.setUpdatedAt(now);
        courses.save(course);

        if ("COMPLETED".equals(normalized)) {
            List<CourseEnrollmentDocument> existing = enrollments.findByCourseIdOrderByEnrolledAtAsc(courseId);
            if (existing != null) {
                for (CourseEnrollmentDocument e : existing) {
                    if ("ENROLLED".equals(e.getStatus())) {
                        e.setStatus("COMPLETED");
                        e.setUpdatedAt(now);
                        enrollments.save(e);
                    }
                }
            }
        }
        return toView(course, UserContext.getCurrentUserId(), true);
    }

    /**
     * Đối soát các khóa học đến/quá ngày khai giảng:
     * - Nếu số học viên < minStudents -> tự động HỦY (CANCELED) và hoàn học phí.
     * - Nếu số học viên >= minStudents -> tự động KHAI GIẢNG (IN_PROGRESS); nếu vẫn còn chỗ < maxStudents,
     *   học viên mới vẫn có thể tiếp tục đăng ký vào học giữa chừng.
     * @return int[]{openedCount, canceledCount}
     */
    public int[] reconcileCourseOpenings(LocalDate today) {
        if (today == null) today = LocalDate.now(IdGenerator.VN_ZONE);
        List<CourseDocument> all = courses.findAllByOrderByStartDateAsc();
        if (all == null || all.isEmpty()) return new int[]{0, 0};
        int opened = 0;
        int canceled = 0;
        Instant now = Instant.now();
        for (CourseDocument course : all) {
            if (!"OPEN".equalsIgnoreCase(course.getStatus()) && !"FULL".equalsIgnoreCase(course.getStatus())) {
                continue;
            }
            if (course.getStartDate() == null || course.getStartDate().isBlank()) continue;
            LocalDate start;
            try {
                start = LocalDate.parse(course.getStartDate().trim());
            } catch (Exception ignored) {
                continue;
            }
            if (today.isBefore(start)) continue;

            List<CourseEnrollmentDocument> existing = enrollments.findByCourseIdOrderByEnrolledAtAsc(course.getId());
            long enrolledCount = existing == null ? 0 : existing.stream()
                    .filter(e -> "ENROLLED".equals(e.getStatus()) || "COMPLETED".equals(e.getStatus()))
                    .count();
            int required = effectiveMinStudents(course);
            if (enrolledCount < required) {
                String reason = "Tự động hủy do không đủ số học viên tối thiểu trước ngày khai giảng ("
                        + enrolledCount + "/" + required + " học viên). Học phí đã được hoàn lại.";
                cancelCourseAndRefund(course, reason);
                canceled++;
            } else {
                course.setStatus("IN_PROGRESS");
                course.setUpdatedAt(now);
                courses.save(course);
                opened++;
            }
        }
        return new int[]{opened, canceled};
    }

    private void cancelCourseAndRefund(CourseDocument course, String reason) {
        Instant now = Instant.now();
        course.setStatus("CANCELED");
        course.setCancelReason(reason);
        course.setUpdatedAt(now);
        courses.save(course);

        List<CourseEnrollmentDocument> existing = enrollments.findByCourseIdOrderByEnrolledAtAsc(course.getId());
        if (existing != null) {
            for (CourseEnrollmentDocument enr : existing) {
                if ("ENROLLED".equals(enr.getStatus())) {
                    enr.setStatus("CANCELED");
                    if ("PAID".equals(enr.getPaymentStatus()) && enr.getPaidVnd() > 0) {
                        enr.setPaymentStatus("REFUNDED");
                    }
                    enr.setUpdatedAt(now);
                    enrollments.save(enr);
                    if (enr.getUserId() != null && !enr.getUserId().isBlank()) {
                        notifyUser(enr.getUserId(), "COURSE_CANCELED", "course-canceled",
                                "Khóa học \"" + course.getTitle() + "\" đã bị hủy: " + reason,
                                Map.of("courseId", course.getId(), "enrollmentId", enr.getId()));
                    }
                }
            }
        }
        if (course.getCreatedBy() != null && !course.getCreatedBy().isBlank()) {
            notifyUser(course.getCreatedBy(), "COURSE_CANCELED", "course-canceled",
                    "Khóa học \"" + course.getTitle() + "\" đã chuyển sang Đã hủy: " + reason,
                    Map.of("courseId", course.getId()));
        }
    }

    private int effectiveMinStudents(CourseDocument course) {
        int max = Math.max(1, course.getMaxStudents());
        int min = course.getMinStudents();
        if (min < 1) return Math.min(3, max);
        return Math.min(min, max);
    }

    private CourseView toView(CourseDocument course, String viewerId, boolean privileged) {
        List<CourseEnrollmentDocument> all = enrollments.findByCourseIdOrderByEnrolledAtAsc(course.getId());
        if (all == null) all = List.of();
        int enrolledCount = (int) all.stream()
                .filter(e -> "ENROLLED".equals(e.getStatus()) || "COMPLETED".equals(e.getStatus()))
                .count();
        int remaining = Math.max(0, course.getMaxStudents() - enrolledCount);

        CourseEnrollmentDocument myEnr = viewerId == null ? null :
                all.stream().filter(e -> viewerId.equals(e.getUserId()))
                        .max(Comparator.comparing(CourseEnrollmentDocument::getEnrolledAt, Comparator.nullsLast(Comparator.naturalOrder())))
                        .orElse(null);

        String facilityAddress = null;
        String facilityContactName = null;
        String facilityHotline = null;
        String facilityEmail = null;
        String ownerUserId = null;
        if (course.getFacilityId() != null) {
            FacilityDocument fac = facilities.findById(course.getFacilityId()).orElse(null);
            if (fac != null) {
                ownerUserId = fac.getOwnerId();
                if (fac.getAddress() != null) {
                    List<String> parts = new ArrayList<>();
                    if (fac.getAddress().getStreet() != null) parts.add(fac.getAddress().getStreet());
                    if (fac.getAddress().getDistrict() != null) parts.add(fac.getAddress().getDistrict());
                    if (fac.getAddress().getCity() != null) parts.add(fac.getAddress().getCity());
                    facilityAddress = String.join(", ", parts);
                }
            }
        }
        String contactUserId = (ownerUserId != null && !ownerUserId.isBlank()) ? ownerUserId : course.getCreatedBy();
        if (contactUserId != null && !contactUserId.isBlank()) {
            UserDocument owner = users.findById(contactUserId).orElse(null);
            if (owner != null) {
                facilityContactName = owner.getFullName();
                facilityHotline = owner.getPhone();
                facilityEmail = owner.getEmail();
            }
        }

        boolean instructorContactUnlocked = privileged
                || (myEnr != null && ("ENROLLED".equals(myEnr.getStatus()) || "COMPLETED".equals(myEnr.getStatus())));

        List<CourseDocument.Instructor> resolvedInstructors = resolveViewInstructors(course, instructorContactUnlocked);
        String primaryCoachName = resolvedInstructors.isEmpty() ? course.getCoachName() : resolvedInstructors.get(0).getFullName();
        String primaryCoachBio = resolvedInstructors.isEmpty() ? course.getCoachBio() : resolvedInstructors.get(0).getBio();

        return new CourseView(
                course.getId(),
                course.getFacilityId(),
                course.getFacilityName(),
                facilityAddress,
                facilityContactName,
                facilityHotline,
                facilityEmail,
                course.getCourtId(),
                normalizeCourseSport(course.getSportCode()),
                course.getTitle(),
                course.getDescription(),
                primaryCoachName,
                primaryCoachBio,
                instructorContactUnlocked,
                resolvedInstructors,
                course.getLevel(),
                course.getScheduleText(),
                course.getTotalSessions(),
                course.getStartDate(),
                course.getEndDate(),
                effectiveMinStudents(course),
                course.getMaxStudents(),
                enrolledCount,
                remaining,
                "IN_PROGRESS".equalsIgnoreCase(course.getStatus()) && remaining > 0,
                course.getFeeVnd(),
                course.getStatus(),
                course.getCancelReason(),
                course.getRatingAvg(),
                course.getRatingCount(),
                myEnr,
                privileged ? all : List.of(),
                course.getCreatedAt()
        );
    }

    private boolean isPrivilegedViewer() {
        try {
            String role = UserContext.getCurrentRole();
            return "OWNER".equalsIgnoreCase(role) || "ADMIN".equalsIgnoreCase(role) || "STAFF".equalsIgnoreCase(role);
        } catch (AppException ignored) {
            return false;
        }
    }

    private List<CourseDocument.Instructor> normalizeAndValidateInstructors(CreateCourseRequest req) {
        List<CourseDocument.Instructor> raw = req.instructors();
        List<CourseDocument.Instructor> cleaned = new ArrayList<>();
        if (raw != null && !raw.isEmpty()) {
            for (CourseDocument.Instructor ins : raw) {
                if (ins == null || ins.getFullName() == null || ins.getFullName().isBlank()) continue;
                String role = (ins.getRole() == null || ins.getRole().isBlank())
                        ? (cleaned.isEmpty() ? "PRIMARY" : "ASSISTANT")
                        : ins.getRole().trim().toUpperCase();
                if (!"PRIMARY".equals(role) && !"ASSISTANT".equals(role)) {
                    throw new AppException(ErrorCode.INVALID_REQUEST, "Vai trò giáo viên chỉ gồm Giáo viên chính (PRIMARY) hoặc Giáo viên phụ (ASSISTANT)");
                }
                cleaned.add(new CourseDocument.Instructor(
                        ins.getFullName().trim(),
                        role,
                        ins.getBio() == null ? "" : ins.getBio().trim(),
                        ins.getPhone() == null ? "" : ins.getPhone().trim(),
                        ins.getEmail() == null ? "" : ins.getEmail().trim()
                ));
            }
        } else if (req.coachName() != null && !req.coachName().isBlank()) {
            cleaned.add(new CourseDocument.Instructor(
                    req.coachName().trim(),
                    "PRIMARY",
                    req.coachBio() == null ? "" : req.coachBio().trim()
            ));
        }

        if (cleaned.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Mỗi khóa học phải có ít nhất 1 giáo viên chính");
        }
        if (cleaned.size() > 2) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Mỗi khóa học chỉ có tối đa 2 giáo viên (1 giáo viên chính và 1 giáo viên phụ)");
        }
        long primaryCount = cleaned.stream().filter(i -> "PRIMARY".equals(i.getRole())).count();
        long assistantCount = cleaned.stream().filter(i -> "ASSISTANT".equals(i.getRole())).count();
        if (primaryCount != 1 || assistantCount > 1) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Khóa học phải có đúng 1 giáo viên chính và tối đa 1 giáo viên phụ");
        }
        cleaned.sort(Comparator.comparingInt(i -> "PRIMARY".equals(i.getRole()) ? 0 : 1));
        return cleaned;
    }

    private List<CourseDocument.Instructor> resolveViewInstructors(CourseDocument course, boolean revealContact) {
        List<CourseDocument.Instructor> source;
        if (course.getInstructors() != null && !course.getInstructors().isEmpty()) {
            source = course.getInstructors();
        } else if (course.getCoachName() != null && !course.getCoachName().isBlank()) {
            source = List.of(new CourseDocument.Instructor(
                    course.getCoachName(), "PRIMARY", course.getCoachBio() == null ? "" : course.getCoachBio()));
        } else {
            return List.of();
        }
        return source.stream()
                .map(ins -> new CourseDocument.Instructor(
                        ins.getFullName(),
                        ins.getRole(),
                        ins.getBio() == null ? "" : ins.getBio(),
                        revealContact && ins.getPhone() != null && !ins.getPhone().isBlank() ? ins.getPhone().trim() : null,
                        revealContact && ins.getEmail() != null && !ins.getEmail().isBlank() ? ins.getEmail().trim() : null
                ))
                .toList();
    }

    private String normalizeCourseSport(String sport) {
        if (sport == null || sport.isBlank()) return null;
        String code = sport.trim().toUpperCase();
        if ("FOOTBALL5".equals(code) || "FOOTBALL7".equals(code)) return "FOOTBALL";
        return code;
    }

    private LocalDate parseIsoDate(String raw, String errMsg) {
        try {
            return LocalDate.parse(raw.trim());
        } catch (Exception e) {
            throw new AppException(ErrorCode.INVALID_REQUEST, errMsg);
        }
    }

    private void recordCourseFeeSafe(String facilityId, String refId, String method, long amountVnd, Instant now) {
        try {
            PaymentByFacilityDay pay = new PaymentByFacilityDay();
            pay.setFacilityId(facilityId);
            pay.setDay(LocalDate.now(IdGenerator.VN_ZONE));
            pay.setPaidAt(now);
            pay.setPaymentId(IdGenerator.nextId("01JPAY"));
            pay.setBookingId(refId);
            pay.setType("COURSE_FEE");
            pay.setMethod(method);
            pay.setAmountVnd(amountVnd);
            pay.setStatus("SUCCESS");
            paymentDao.saveByFacilityDay(pay);
        } catch (Exception e) {
            log.warn("Không thể ghi giao dịch COURSE_FEE vào Cassandra cho [{}]: {}", refId, e.getMessage());
        }
    }

    private void notifyUser(String recipientId, String type, String sseEvent, String title, Map<String, Object> refs) {
        try {
            NotificationDocument n = new NotificationDocument();
            n.setId(IdGenerator.nextId("NOTIF"));
            n.setUserId(recipientId);
            n.setType(type);
            n.setTitle(title);
            n.setRefs(refs);
            n.setCreatedAt(Instant.now());
            notifications.save(n);
            sseHub.sendToUser(recipientId, sseEvent, n);
        } catch (Exception e) {
            log.warn("Không thể gửi thông báo khóa học tới [{}]: {}", recipientId, e.getMessage());
        }
    }
}
