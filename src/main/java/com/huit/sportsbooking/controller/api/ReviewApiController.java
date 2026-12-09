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
    @PostMapping("/reviews") public ApiResponse<ReviewDocument> create(@RequestBody CreateReview request) {
        return ApiResponse.ok("Đánh giá thành công", reviews.create(request.bookingId(), request.rating(), request.comment()));
    }
    @GetMapping("/courts/{id}/reviews") public ApiResponse<List<ReviewDocument>> list(@PathVariable String id) {
        return ApiResponse.ok("Lấy đánh giá thành công", reviews.list(id));
    }
}
