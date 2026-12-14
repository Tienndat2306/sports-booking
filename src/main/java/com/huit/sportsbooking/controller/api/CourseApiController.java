package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.dto.program.CourseView;
import com.huit.sportsbooking.dto.program.CreateCourseRequest;
import com.huit.sportsbooking.dto.program.EnrollCourseRequest;
import com.huit.sportsbooking.service.program.CourseService;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class CourseApiController {

    private final CourseService courses;

    public CourseApiController(CourseService courses) {
        this.courses = courses;
    }

    @GetMapping("/courses")
    public ApiResponse<List<CourseView>> list(
            @RequestParam(required = false) String sport,
            @RequestParam(required = false) String level) {
        return ApiResponse.ok("Lấy danh sách khóa học thành công", courses.listCourses(sport, level));
    }

    @GetMapping("/courses/mine")
    public ApiResponse<List<CourseView>> mine() {
        return ApiResponse.ok("Lấy danh sách khóa học của bạn thành công", courses.listMyCourses());
    }

    @GetMapping("/courses/{id}")
    public ApiResponse<CourseView> detail(@PathVariable String id) {
        return ApiResponse.ok("Lấy chi tiết khóa học thành công", courses.getDetail(id));
    }

    @PostMapping("/courses/{id}/enroll")
    public ApiResponse<CourseView> enroll(
            @PathVariable String id,
            @RequestBody(required = false) EnrollCourseRequest request) {
        return ApiResponse.ok("Đăng ký tham gia khóa học thành công", courses.enroll(id, request));
    }

    @PostMapping("/courses/{id}/cancel")
    public ApiResponse<CourseView> cancel(@PathVariable String id) {
        return ApiResponse.ok("Đã hủy đăng ký khóa học và hoàn học phí", courses.cancelEnrollment(id));
    }

    @PostMapping("/owner/courses")
    public ApiResponse<CourseView> create(@RequestBody CreateCourseRequest request) {
        return ApiResponse.ok("Tạo khóa học mới thành công", courses.createCourse(request));
    }

    @PostMapping("/owner/courses/{id}/status")
    public ApiResponse<CourseView> updateStatus(
            @PathVariable String id,
            @RequestBody Map<String, String> body) {
        return ApiResponse.ok("Đã cập nhật trạng thái khóa học",
                courses.updateStatus(id, body != null ? body.get("status") : null));
    }
}
