package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.program.CourseView;
import com.huit.sportsbooking.dto.program.CreateCourseRequest;
import com.huit.sportsbooking.dto.program.EnrollCourseRequest;
import com.huit.sportsbooking.model.mongo.CourseDocument;
import com.huit.sportsbooking.model.mongo.CourseEnrollmentDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.cassandra.PaymentCassandraDao;
import com.huit.sportsbooking.repository.mongo.CourseEnrollmentMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourseMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.service.account.SessionService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CourseServiceTest {

    private CourseMongoRepository courses;
    private CourseEnrollmentMongoRepository enrollments;
    private FacilityMongoRepository facilities;
    private UserMongoRepository users;
    private NotificationMongoRepository notifications;
    private PaymentCassandraDao paymentDao;
    private SseHub sseHub;
    private CourseService service;

    @BeforeEach
    void setUp() {
        courses = mock(CourseMongoRepository.class);
        enrollments = mock(CourseEnrollmentMongoRepository.class);
        facilities = mock(FacilityMongoRepository.class);
        users = mock(UserMongoRepository.class);
        notifications = mock(NotificationMongoRepository.class);
        paymentDao = mock(PaymentCassandraDao.class);
        sseHub = mock(SseHub.class);
        service = new CourseService(courses, enrollments, facilities, users, notifications, paymentDao, sseHub);
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private void authenticate(String userId, String role) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(UserContext.AUTHENTICATED_USER, new SessionService.AuthenticatedUser(userId, role));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    private CourseDocument sampleCourse(int maxStudents, String status) {
        CourseDocument c = new CourseDocument();
        c.setId("COURSE-01");
        c.setFacilityId("FAC01");
        c.setFacilityName("PlayCourt Tân Phú");
        c.setSportCode("BADMINTON");
        c.setTitle("Cầu lông Cơ bản 12 buổi");
        c.setCoachName("HLV Trung");
        c.setLevel("BEGINNER");
        c.setScheduleText("T3-T5-T7 · 18:00");
        c.setTotalSessions(12);
        c.setStartDate(LocalDate.now().plusDays(7).toString());
        c.setMaxStudents(maxStudents);
        c.setFeeVnd(1_200_000L);
        c.setStatus(status);
        return c;
    }

    @Test
    void enrollLastSeatMarksCourseFullAndRecordsPayment() {
        authenticate("01JU0001", "CUSTOMER");
        CourseDocument course = sampleCourse(1, "OPEN");
        when(courses.findById("COURSE-01")).thenReturn(Optional.of(course));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc("COURSE-01")).thenReturn(List.of());
        UserDocument u = new UserDocument();
        u.setId("01JU0001");
        u.setFullName("Nguyễn Văn An");
        u.setPhone("0901000001");
        when(users.findById("01JU0001")).thenReturn(Optional.of(u));

        service.enroll("COURSE-01", new EnrollCourseRequest("Nguyễn Văn An", "0901000001", "TRANSFER", "Học cơ bản"));

        assertEquals("FULL", course.getStatus());
        verify(enrollments).save(argThat(e -> "ENROLLED".equals(e.getStatus()) && e.getPaidVnd() == 1_200_000L));
        verify(courses).save(argThat(c -> "FULL".equals(c.getStatus())));
        verify(paymentDao).saveByFacilityDay(argThat(p -> "COURSE_FEE".equals(p.getType()) && p.getAmountVnd() == 1_200_000L));
    }

    @Test
    void cancelEnrollmentRefundsFeeAndReopensFullCourse() {
        authenticate("01JU0001", "CUSTOMER");
        CourseDocument course = sampleCourse(1, "FULL");
        CourseEnrollmentDocument enr = new CourseEnrollmentDocument();
        enr.setId("CENR-1");
        enr.setCourseId("COURSE-01");
        enr.setUserId("01JU0001");
        enr.setPaidVnd(1_200_000L);
        enr.setPaymentStatus("PAID");
        enr.setStatus("ENROLLED");
        enr.setEnrolledAt(Instant.now());

        when(courses.findById("COURSE-01")).thenReturn(Optional.of(course));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc("COURSE-01")).thenReturn(List.of(enr));

        CourseView view = service.cancelEnrollment("COURSE-01");

        assertEquals("OPEN", view.status());
        assertEquals("CANCELED", enr.getStatus());
        assertEquals("REFUNDED", enr.getPaymentStatus());
        verify(courses).save(argThat(c -> "OPEN".equals(c.getStatus())));
    }

    @Test
    void footballCourseUnifiesFootball5AndFootball7IntoFootball() {
        CourseDocument legacyFb5 = sampleCourse(12, "OPEN");
        legacyFb5.setId("COURSE-FB5");
        legacyFb5.setSportCode("FOOTBALL5");
        CourseDocument unifiedFb = sampleCourse(14, "OPEN");
        unifiedFb.setId("COURSE-FB");
        unifiedFb.setSportCode("FOOTBALL");
        CourseDocument bm = sampleCourse(10, "OPEN");
        bm.setId("COURSE-BM");
        bm.setSportCode("BADMINTON");

        when(courses.findAllByOrderByStartDateAsc()).thenReturn(List.of(legacyFb5, unifiedFb, bm));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc(anyString())).thenReturn(List.of());

        List<CourseView> footballCourses = service.listCourses("FOOTBALL", null);

        assertEquals(2, footballCourses.size());
        assertTrue(footballCourses.stream().allMatch(c -> "FOOTBALL".equals(c.sportCode())));
    }

    @Test
    void createCourseEnforcesOnePrimaryAndAtMostOneAssistantInstructor() {
        authenticate("01JU0020", "OWNER");
        FacilityDocument fac = new FacilityDocument();
        fac.setId("FAC01");
        fac.setName("PlayCourt Tân Phú");
        when(facilities.findById("FAC01")).thenReturn(Optional.of(fac));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc(anyString())).thenReturn(List.of());

        // Quá 2 giáo viên -> bị từ chối
        CreateCourseRequest tooMany = new CreateCourseRequest(
                "FAC01", "FAC01-FB-01", "FOOTBALL", "Lớp bóng đá", "",
                null, null,
                List.of(
                        new CourseDocument.Instructor("GV 1", "PRIMARY", ""),
                        new CourseDocument.Instructor("GV 2", "ASSISTANT", ""),
                        new CourseDocument.Instructor("GV 3", "ASSISTANT", "")
                ),
                "BEGINNER", "T3-T5 18:00", 10, LocalDate.now().plusDays(5).toString(), null, 12, 1_000_000L
        );
        AppException ex = assertThrows(AppException.class, () -> service.createCourse(tooMany));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());

        // Đúng 1 GV chính + 1 GV phụ -> thành công
        CreateCourseRequest valid = new CreateCourseRequest(
                "FAC01", "FAC01-FB-01", "FOOTBALL7", "Lớp bóng đá cơ bản", "Áp dụng mọi sân",
                null, null,
                List.of(
                        new CourseDocument.Instructor("HLV Quang Hải", "PRIMARY", "HLV trưởng"),
                        new CourseDocument.Instructor("Trợ giảng Khánh", "ASSISTANT", "HLV thể lực")
                ),
                "BEGINNER", "T3-T5 18:00", 10, LocalDate.now().plusDays(5).toString(), null, 12, 1_000_000L
        );
        CourseView created = service.createCourse(valid);

        assertEquals("FOOTBALL", created.sportCode());
        assertEquals(2, created.instructors().size());
        assertEquals("PRIMARY", created.instructors().get(0).getRole());
        assertEquals("ASSISTANT", created.instructors().get(1).getRole());
        assertEquals("HLV Quang Hải", created.coachName());
    }

    @Test
    void instructorContactIsMaskedForPublicAndUnlockedForEnrolledOrOwner() {
        CourseDocument course = sampleCourse(10, "OPEN");
        course.setInstructors(List.of(
                new CourseDocument.Instructor("HLV Trung", "PRIMARY", "8 năm KN", "0908111001", "trung@playcourt.vn"),
                new CourseDocument.Instructor("Trợ giảng Nhật", "ASSISTANT", "Kỹ thuật", "0908111002", "nhat@playcourt.vn")
        ));

        FacilityDocument fac = new FacilityDocument();
        fac.setId("FAC01");
        fac.setName("PlayCourt Tân Phú");
        fac.setOwnerId("01JU0020");

        UserDocument owner = new UserDocument();
        owner.setId("01JU0020");
        owner.setFullName("Đặng Quốc Chủ");
        owner.setPhone("0901000020");
        owner.setEmail("owner@example.com");

        CourseEnrollmentDocument enrolled = new CourseEnrollmentDocument();
        enrolled.setId("CENR-10");
        enrolled.setCourseId("COURSE-01");
        enrolled.setUserId("01JU0001");
        enrolled.setStatus("ENROLLED");
        enrolled.setEnrolledAt(Instant.now());

        when(courses.findById("COURSE-01")).thenReturn(Optional.of(course));
        when(facilities.findById("FAC01")).thenReturn(Optional.of(fac));
        when(users.findById("01JU0020")).thenReturn(Optional.of(owner));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc("COURSE-01")).thenReturn(List.of(enrolled));

        // 1. Khách chưa đăng ký -> thấy hotline cơ sở công khai, nhưng SĐT/Email GV bị ẩn
        authenticate("01JU0002", "CUSTOMER");
        CourseView guestView = service.getDetail("COURSE-01");
        assertEquals("0901000020", guestView.facilityHotline());
        assertEquals("owner@example.com", guestView.facilityEmail());
        assertFalse(guestView.instructorContactUnlocked());
        assertNull(guestView.instructors().get(0).getPhone());
        assertNull(guestView.instructors().get(0).getEmail());
        assertNull(guestView.instructors().get(1).getPhone());

        // 2. Học viên đã đăng ký -> mở khóa SĐT & Email giáo viên chính + phụ
        authenticate("01JU0001", "CUSTOMER");
        CourseView studentView = service.getDetail("COURSE-01");
        assertTrue(studentView.instructorContactUnlocked());
        assertEquals("0908111001", studentView.instructors().get(0).getPhone());
        assertEquals("trung@playcourt.vn", studentView.instructors().get(0).getEmail());
        assertEquals("0908111002", studentView.instructors().get(1).getPhone());
        assertEquals("nhat@playcourt.vn", studentView.instructors().get(1).getEmail());

        // 3. Chủ sân (OWNER) -> luôn thấy SĐT & Email giáo viên
        authenticate("01JU0020", "OWNER");
        CourseView ownerView = service.getDetail("COURSE-01");
        assertTrue(ownerView.instructorContactUnlocked());
        assertEquals("0908111001", ownerView.instructors().get(0).getPhone());
    }

    @Test
    void midCourseEnrollmentAllowedWhenInProgressWithRemainingSeats() {
        authenticate("01JU0001", "CUSTOMER");
        CourseDocument course = sampleCourse(5, "IN_PROGRESS");
        course.setMinStudents(3);
        course.setStartDate(LocalDate.now().minusDays(3).toString());
        course.setEndDate(LocalDate.now().plusDays(20).toString());

        CourseEnrollmentDocument existing1 = new CourseEnrollmentDocument();
        existing1.setId("CENR-A");
        existing1.setCourseId("COURSE-01");
        existing1.setUserId("01JU0002");
        existing1.setStatus("ENROLLED");

        when(courses.findById("COURSE-01")).thenReturn(Optional.of(course));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc("COURSE-01")).thenReturn(List.of(existing1));
        UserDocument student = new UserDocument();
        student.setId("01JU0001");
        student.setFullName("Nguyễn Văn An");
        student.setPhone("0901000001");
        when(users.findById("01JU0001")).thenReturn(Optional.of(student));

        CourseView view = service.enroll("COURSE-01",
                new EnrollCourseRequest("Nguyễn Văn An", "0901000001", "TRANSFER", "Xin vào học giữa chừng"));

        // Vẫn giữ nguyên trạng thái IN_PROGRESS (không chuyển sang FULL/OPEN)
        assertEquals("IN_PROGRESS", course.getStatus());
        assertEquals("IN_PROGRESS", view.status());
        verify(enrollments).save(argThat(e -> "01JU0001".equals(e.getUserId()) && "ENROLLED".equals(e.getStatus())));
        verify(paymentDao).saveByFacilityDay(argThat(p -> "COURSE_FEE".equals(p.getType())));
    }

    @Test
    void underEnrolledCourseCannotStartAndAutoCancelsWithRefundOnStartDate() {
        authenticate("01JU0020", "OWNER");
        CourseDocument course = sampleCourse(10, "OPEN");
        course.setMinStudents(4);
        course.setStartDate(LocalDate.now().toString());
        course.setCreatedBy("01JU0020");

        CourseEnrollmentDocument enr = new CourseEnrollmentDocument();
        enr.setId("CENR-1");
        enr.setCourseId("COURSE-01");
        enr.setUserId("01JU0001");
        enr.setPaidVnd(1_200_000L);
        enr.setPaymentStatus("PAID");
        enr.setStatus("ENROLLED");

        when(courses.findById("COURSE-01")).thenReturn(Optional.of(course));
        when(courses.findAllByOrderByStartDateAsc()).thenReturn(List.of(course));
        when(enrollments.findByCourseIdOrderByEnrolledAtAsc("COURSE-01")).thenReturn(List.of(enr));

        // Chủ sân cố bấm Khai giảng khi mới có 1/4 học viên -> bị chặn
        AppException ex = assertThrows(AppException.class, () -> service.updateStatus("COURSE-01", "IN_PROGRESS"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        assertTrue(ex.getMessage().contains("1/4"));

        // Đến ngày khai giảng, hệ thống tự động hủy khóa & hoàn học phí cho học viên
        int[] stats = service.reconcileCourseOpenings(LocalDate.now());
        assertEquals(0, stats[0]);
        assertEquals(1, stats[1]);
        assertEquals("CANCELED", course.getStatus());
        assertNotNull(course.getCancelReason());
        assertEquals("CANCELED", enr.getStatus());
        assertEquals("REFUNDED", enr.getPaymentStatus());
    }
}
