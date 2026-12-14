package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.model.mongo.ReviewDocument;
import com.huit.sportsbooking.service.community.ReviewService;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ReviewApiController {
    private final ReviewService reviews;
    public ReviewApiController(ReviewService reviews) { this.reviews = reviews; }
    public record CreateReview(String bookingId, int rating, String comment) {}
    public record CourseReviewRequest(int rating, String comment) {}
    public record MatchReviewRequest(String targetUserId, int rating, String comment) {}

    @PostMapping("/reviews") public ApiResponse<ReviewDocument> create(@RequestBody CreateReview request) {
        return ApiResponse.ok("Đánh giá thành công", reviews.create(request.bookingId(), request.rating(), request.comment()));
    }
    @GetMapping("/courts/{id}/reviews") public ApiResponse<List<ReviewDocument>> list(@PathVariable String id) {
        return ApiResponse.ok("Lấy đánh giá thành công", reviews.list(id));
    }
    @PostMapping("/courses/{id}/reviews")
    public ApiResponse<ReviewDocument> reviewCourse(@PathVariable String id, @RequestBody CourseReviewRequest request) {
        return ApiResponse.ok("Đã gửi đánh giá khóa học & giáo viên",
                reviews.reviewCourse(id, request.rating(), request.comment()));
    }
    @GetMapping("/courses/{id}/reviews")
    public ApiResponse<ReviewService.ReviewSummary> listCourseReviews(@PathVariable String id) {
        return ApiResponse.ok("Lấy đánh giá khóa học thành công", reviews.listCourseReviews(id));
    }
    @PostMapping("/matches/{id}/reviews")
    public ApiResponse<ReviewDocument> reviewMatchPlayer(@PathVariable String id, @RequestBody MatchReviewRequest request) {
        return ApiResponse.ok("Đã gửi đánh giá uy tín thành viên",
                reviews.reviewMatchParticipant(id, request.targetUserId(), request.rating(), request.comment()));
    }
    @GetMapping("/players/{id}/reputation")
    public ApiResponse<ReviewService.ReviewSummary> playerReputation(@PathVariable String id) {
        return ApiResponse.ok("Lấy điểm uy tín người chơi thành công", reviews.getPlayerReputation(id));
    }
}
