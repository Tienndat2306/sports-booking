package com.huit.sportsbooking.service.community;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.ReviewDocument;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.ReviewMongoRepository;
import com.huit.sportsbooking.service.account.SessionService;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ReviewServiceTest {

    private BookingMongoRepository bookings;
    private ReviewMongoRepository reviews;
    private MongoTemplate mongo;
    private ReviewService service;

    @BeforeEach
    void setUp() {
        bookings = mock(BookingMongoRepository.class);
        reviews = mock(ReviewMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        service = new ReviewService(bookings, reviews, mongo);
        authenticate("01JU0001", "CUSTOMER");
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

    @Test
    void createReviewSuccessRecalculatesCourtAndFacilityRatings() {
        BookingDocument booking = new BookingDocument();
        booking.setId("BK01");
        booking.setUserId("01JU0001");
        booking.setCourtId("FAC01-FB-01");
        booking.setFacilityId("FAC01");
        booking.setStatus("COMPLETED");

        when(bookings.findById("BK01")).thenReturn(Optional.of(booking));
        when(reviews.findByBookingId("BK01")).thenReturn(Optional.empty());
        when(reviews.save(any(ReviewDocument.class))).thenAnswer(inv -> inv.getArgument(0));

        ReviewDocument r1 = new ReviewDocument();
        r1.setRating(4);
        ReviewDocument r2 = new ReviewDocument();
        r2.setRating(5);
        when(reviews.findByCourtIdOrderByCreatedAtDesc("FAC01-FB-01")).thenReturn(List.of(r1, r2));
        when(reviews.findByFacilityId("FAC01")).thenReturn(List.of(r1, r2));

        ReviewDocument created = service.create("BK01", 5, "Sân đẹp, đèn sáng");

        assertNotNull(created.getId());
        assertEquals(5, created.getRating());
        assertEquals("FAC01-FB-01", created.getCourtId());
        verify(mongo).updateFirst(any(Query.class), any(Update.class), eq(CourtDocument.class));
        verify(mongo).updateFirst(any(Query.class), any(Update.class), eq(FacilityDocument.class));
    }

    @Test
    void createReviewRejectsNonCompletedBooking() {
        BookingDocument booking = new BookingDocument();
        booking.setId("BK02");
        booking.setUserId("01JU0001");
        booking.setStatus("CONFIRMED");
        when(bookings.findById("BK02")).thenReturn(Optional.of(booking));

        AppException ex = assertThrows(AppException.class, () -> service.create("BK02", 5, "Ok"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        verify(reviews, never()).save(any());
    }

    @Test
    void createReviewRejectsOtherUsersBooking() {
        BookingDocument booking = new BookingDocument();
        booking.setId("BK03");
        booking.setUserId("01JU9999");
        booking.setStatus("COMPLETED");
        when(bookings.findById("BK03")).thenReturn(Optional.of(booking));

        AppException ex = assertThrows(AppException.class, () -> service.create("BK03", 5, "Ok"));
        assertEquals(ErrorCode.FORBIDDEN, ex.getErrorCode());
    }

    @Test
    void createReviewRejectsDuplicateReview() {
        BookingDocument booking = new BookingDocument();
        booking.setId("BK04");
        booking.setUserId("01JU0001");
        booking.setStatus("COMPLETED");
        when(bookings.findById("BK04")).thenReturn(Optional.of(booking));
        when(reviews.findByBookingId("BK04")).thenReturn(Optional.of(new ReviewDocument()));

        AppException ex = assertThrows(AppException.class, () -> service.create("BK04", 4, "Lần 2"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
    }

    @Test
    void createReviewIgnoresCourseReviewsWhenRecalculatingFacilityRating() {
        BookingDocument booking = new BookingDocument();
        booking.setId("BK05");
        booking.setUserId("01JU0001");
        booking.setCourtId("FAC01-FB-01");
        booking.setFacilityId("FAC01");
        booking.setStatus("COMPLETED");

        when(bookings.findById("BK05")).thenReturn(Optional.of(booking));
        when(reviews.findByBookingId("BK05")).thenReturn(Optional.empty());
        when(reviews.save(any(ReviewDocument.class))).thenAnswer(inv -> inv.getArgument(0));

        ReviewDocument courtRev = new ReviewDocument();
        courtRev.setFacilityId("FAC01");
        courtRev.setCourtId("FAC01-FB-01");
        courtRev.setTargetType("COURT");
        courtRev.setRating(5);

        ReviewDocument courseRev = new ReviewDocument();
        courseRev.setFacilityId("FAC01");
        courseRev.setTargetType("COURSE");
        courseRev.setRating(1);

        when(reviews.findByCourtIdOrderByCreatedAtDesc("FAC01-FB-01")).thenReturn(List.of(courtRev));
        when(reviews.findByFacilityId("FAC01")).thenReturn(List.of(courtRev, courseRev));

        service.create("BK05", 5, "Sân tốt");

        org.mockito.ArgumentCaptor<Update> updateCaptor = org.mockito.ArgumentCaptor.forClass(Update.class);
        verify(mongo).updateFirst(any(Query.class), updateCaptor.capture(), eq(FacilityDocument.class));
        org.bson.Document setDoc = (org.bson.Document) updateCaptor.getValue().getUpdateObject().get("$set");
        assertEquals(5.0, ((Number) setDoc.get("ratingAvg")).doubleValue(), 0.001);
        assertEquals(1, ((Number) setDoc.get("ratingCount")).intValue());
    }
}
