package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourseDocument;
import com.huit.sportsbooking.model.mongo.CourseEnrollmentDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.ReviewDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourseEnrollmentMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourseMongoRepository;
import com.huit.sportsbooking.repository.mongo.ReviewMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.neo4j.MatchNeo4jRepository;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

@Service
public class ReviewService {
    private final BookingMongoRepository bookings;
    private final ReviewMongoRepository reviews;
    private final MongoTemplate mongo;

    @Autowired(required = false)
    private CourseMongoRepository courses;

    @Autowired(required = false)
    private CourseEnrollmentMongoRepository courseEnrollments;

    @Autowired(required = false)
    private MatchNeo4jRepository matches;

    @Autowired(required = false)
    private UserMongoRepository users;

    public record ReviewSummary(double averageRating, int reviewCount, List<ReviewDocument> items) {}

    public ReviewService(BookingMongoRepository bookings, ReviewMongoRepository reviews, MongoTemplate mongo) {
        this.bookings = bookings;
        this.reviews = reviews;
        this.mongo = mongo;
    }

    public ReviewDocument create(String bookingId, int rating, String comment) {
        BookingDocument booking = bookings.findById(bookingId).orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn đặt"));
        if (!UserContext.getCurrentUserId().equals(booking.getUserId())) throw new AppException(ErrorCode.FORBIDDEN, "Đơn đặt không thuộc tài khoản hiện tại");
        if (!"COMPLETED".equals(booking.getStatus())) throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ có thể đánh giá đơn đã hoàn tất");
        if (rating < 1 || rating > 5) throw new AppException(ErrorCode.INVALID_REQUEST, "Điểm đánh giá phải từ 1 đến 5");
        if (reviews.findByBookingId(bookingId).isPresent()) throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt đã được đánh giá");
        ReviewDocument review = new ReviewDocument();
        review.setId(IdGenerator.nextId("REV"));
        review.setBookingId(bookingId);
        review.setCourtId(booking.getCourtId());
        review.setFacilityId(booking.getFacilityId());
        review.setUserId(booking.getUserId());
        review.setReviewerName(resolveUserName(booking.getUserId()));
        review.setTargetType("COURT");
        review.setTargetId(booking.getCourtId());
        review.setRating(rating);
        review.setComment(comment);
        review.setCreatedAt(Instant.now());
        ReviewDocument saved = reviews.save(review);
        List<ReviewDocument> all = reviews.findByCourtIdOrderByCreatedAtDesc(booking.getCourtId());
        double average = all.stream().mapToInt(ReviewDocument::getRating).average().orElse(rating);
        mongo.updateFirst(Query.query(Criteria.where("_id").is(booking.getCourtId())), new Update().set("ratingAvg", average).set("ratingCount", all.size()), CourtDocument.class);
        List<ReviewDocument> facilityReviews = reviews.findByFacilityId(booking.getFacilityId()).stream()
                .filter(r -> r != null
                        && (r.getTargetType() == null || "COURT".equalsIgnoreCase(r.getTargetType()))
                        && r.getRating() >= 1 && r.getRating() <= 5)
                .toList();
        double facilityAverage = facilityReviews.stream().mapToInt(ReviewDocument::getRating).average().orElse(rating);
        mongo.updateFirst(Query.query(Criteria.where("_id").is(booking.getFacilityId())), new Update().set("ratingAvg", facilityAverage).set("ratingCount", facilityReviews.size()), FacilityDocument.class);
        return saved;
    }

    public List<ReviewDocument> list(String courtId) {
        return reviews.findByCourtIdOrderByCreatedAtDesc(courtId);
    }

    public ReviewDocument reviewCourse(String courseId, int rating, String comment) {
        if (courses == null || courseEnrollments == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chức năng đánh giá khóa học chưa sẵn sàng");
        }
        String userId = UserContext.getCurrentUserId();
        if (rating < 1 || rating > 5) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Điểm đánh giá phải từ 1 đến 5 sao");
        }
        CourseDocument course = courses.findById(courseId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy khóa học"));
        List<CourseEnrollmentDocument> enrs = courseEnrollments.findByCourseIdOrderByEnrolledAtAsc(courseId);
        boolean eligible = enrs != null && enrs.stream().anyMatch(e ->
                userId.equals(e.getUserId())
                        && ("COMPLETED".equals(e.getStatus())
                        || ("ENROLLED".equals(e.getStatus()) && "COMPLETED".equalsIgnoreCase(course.getStatus()))));
        if (!eligible) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ học viên đã hoàn thành khóa học mới có thể gửi đánh giá");
        }
        if (reviews.findByTargetTypeAndTargetIdAndUserId("COURSE", courseId, userId).isPresent()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã đánh giá khóa học này rồi");
        }

        ReviewDocument doc = new ReviewDocument();
        doc.setId(IdGenerator.nextId("CREV"));
        doc.setFacilityId(course.getFacilityId());
        doc.setUserId(userId);
        doc.setReviewerName(resolveUserName(userId));
        doc.setTargetType("COURSE");
        doc.setTargetId(courseId);
        doc.setRating(rating);
        doc.setComment(comment == null ? "" : comment.trim());
        doc.setCreatedAt(Instant.now());
        ReviewDocument saved = reviews.save(doc);

        List<ReviewDocument> all = reviews.findByTargetTypeAndTargetIdOrderByCreatedAtDesc("COURSE", courseId);
        double avg = all.stream().mapToInt(ReviewDocument::getRating).average().orElse(rating);
        double rounded = Math.round(avg * 10.0) / 10.0;
        mongo.updateFirst(Query.query(Criteria.where("_id").is(courseId)),
                new Update().set("ratingAvg", rounded).set("ratingCount", all.size()),
                CourseDocument.class);
        return saved;
    }

    public ReviewSummary listCourseReviews(String courseId) {
        List<ReviewDocument> items = reviews.findByTargetTypeAndTargetIdOrderByCreatedAtDesc("COURSE", courseId);
        if (items == null) items = List.of();
        double avg = items.stream().mapToInt(ReviewDocument::getRating).average().orElse(0.0);
        return new ReviewSummary(Math.round(avg * 10.0) / 10.0, items.size(), items);
    }

    public ReviewDocument reviewMatchParticipant(String matchId, String targetUserId, int rating, String comment) {
        if (matches == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chức năng đánh giá ghép kèo chưa sẵn sàng");
        }
        String me = UserContext.getCurrentUserId();
        if (targetUserId == null || targetUserId.isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng chọn thành viên cần đánh giá");
        }
        if (me.equals(targetUserId)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn không thể tự đánh giá chính mình");
        }
        if (rating < 1 || rating > 5) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Điểm uy tín phải từ 1 đến 5 sao");
        }
        MatchNode match = matches.findById(matchId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy kèo giao lưu"));

        Set<String> members = new LinkedHashSet<>();
        if (match.getHost() != null && match.getHost().getId() != null) members.add(match.getHost().getId());
        List<String> joined = matches.findJoinedPlayerIds(matchId);
        if (joined != null) members.addAll(joined);

        if (!members.contains(me) || !members.contains(targetUserId)) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ các thành viên đã cùng tham gia kèo mới có thể đánh giá uy tín lẫn nhau");
        }
        if (reviews.findByMatchIdAndUserIdAndTargetUserId(matchId, me, targetUserId).isPresent()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã đánh giá thành viên này trong kèo này rồi");
        }

        ReviewDocument doc = new ReviewDocument();
        doc.setId(IdGenerator.nextId("MREV"));
        doc.setUserId(me);
        doc.setReviewerName(resolveUserName(me));
        doc.setTargetType("MATCH_PLAYER");
        doc.setTargetId(targetUserId);
        doc.setMatchId(matchId);
        doc.setTargetUserId(targetUserId);
        doc.setRating(rating);
        doc.setComment(comment == null ? "" : comment.trim());
        doc.setCreatedAt(Instant.now());
        return reviews.save(doc);
    }

    public ReviewSummary getPlayerReputation(String playerId) {
        List<ReviewDocument> items = reviews.findByTargetTypeAndTargetUserIdOrderByCreatedAtDesc("MATCH_PLAYER", playerId);
        if (items == null) items = List.of();
        double avg = items.stream().mapToInt(ReviewDocument::getRating).average().orElse(0.0);
        return new ReviewSummary(Math.round(avg * 10.0) / 10.0, items.size(), items);
    }

    private String resolveUserName(String userId) {
        if (users == null || userId == null) return userId;
        UserDocument u = users.findById(userId).orElse(null);
        return (u != null && u.getFullName() != null && !u.getFullName().isBlank()) ? u.getFullName() : userId;
    }
}
