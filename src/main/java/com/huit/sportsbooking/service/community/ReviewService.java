package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.ReviewDocument;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.ReviewMongoRepository;
import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Update;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;

@Service
public class ReviewService {
    private final BookingMongoRepository bookings;
    private final ReviewMongoRepository reviews;
    private final MongoTemplate mongo;
    public ReviewService(BookingMongoRepository bookings, ReviewMongoRepository reviews, MongoTemplate mongo) { this.bookings = bookings; this.reviews = reviews; this.mongo=mongo; }
    public ReviewDocument create(String bookingId, int rating, String comment) {
        BookingDocument booking = bookings.findById(bookingId).orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn đặt"));
        if (!UserContext.getCurrentUserId().equals(booking.getUserId())) throw new AppException(ErrorCode.FORBIDDEN, "Đơn đặt không thuộc tài khoản hiện tại");
        if (!"COMPLETED".equals(booking.getStatus())) throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ có thể đánh giá đơn đã hoàn tất");
        if (rating < 1 || rating > 5) throw new AppException(ErrorCode.INVALID_REQUEST, "Điểm đánh giá phải từ 1 đến 5");
        if (reviews.findByBookingId(bookingId).isPresent()) throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt đã được đánh giá");
        ReviewDocument review = new ReviewDocument(); review.setId(IdGenerator.nextId("REV")); review.setBookingId(bookingId);
        review.setCourtId(booking.getCourtId()); review.setFacilityId(booking.getFacilityId()); review.setUserId(booking.getUserId());
        review.setRating(rating); review.setComment(comment); review.setCreatedAt(Instant.now());
        ReviewDocument saved=reviews.save(review);
        List<ReviewDocument> all=reviews.findByCourtIdOrderByCreatedAtDesc(booking.getCourtId());
        double average=all.stream().mapToInt(ReviewDocument::getRating).average().orElse(rating);
        mongo.updateFirst(Query.query(Criteria.where("_id").is(booking.getCourtId())),new Update().set("ratingAvg",average).set("ratingCount",all.size()),CourtDocument.class);
        List<ReviewDocument> facilityReviews=reviews.findByFacilityId(booking.getFacilityId());
        double facilityAverage=facilityReviews.stream().mapToInt(ReviewDocument::getRating).average().orElse(rating);
        mongo.updateFirst(Query.query(Criteria.where("_id").is(booking.getFacilityId())),new Update().set("ratingAvg",facilityAverage).set("ratingCount",facilityReviews.size()),FacilityDocument.class);
        return saved;
    }
    public List<ReviewDocument> list(String courtId) { return reviews.findByCourtIdOrderByCreatedAtDesc(courtId); }
}
