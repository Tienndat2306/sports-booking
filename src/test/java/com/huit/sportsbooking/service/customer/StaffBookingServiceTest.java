package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import org.bson.Document;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.aggregation.*;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class StaffBookingServiceTest {
    private StaffFacilityAccess access;
    private MongoTemplate mongo;
    private StaffBookingService service;
    @BeforeEach void setUp() {
        access = mock(StaffFacilityAccess.class); mongo = mock(MongoTemplate.class);
        service = new StaffBookingService(access, mongo);
    }
    @Test void listScopesBeforeJoinFiltersDayStatusAndUsesOnlySafeProjection() {
        Document booking = new Document("_id", "B01").append("facilityId", "FAC01").append("code", "BK01")
                .append("status", "CONFIRMED").append("pricing", new Document("totalVnd", 100000L).append("depositVnd", 30000L).append("paidVnd", 30000L))
                .append("_customer", new Document("fullName", "An").append("phone", "0901000001"));
        Document facet = new Document("items", List.of(booking)).append("total", List.of(new Document("value", 1)));
        when(mongo.aggregate(any(Aggregation.class), eq("bookings"), eq(Document.class))).thenReturn(new AggregationResults<>(List.of(facet), new Document()));
        var page = service.list("staff", "STAFF", "FAC01", "2026-11-26", "confirmed", ".*", 0, 20);
        assertEquals(1, page.totalElements()); assertEquals(100000, page.items().getFirst().pricing().totalVnd());
        assertEquals("0901000001", page.items().getFirst().customerPhone());
        ArgumentCaptor<Aggregation> query = ArgumentCaptor.forClass(Aggregation.class);
        verify(mongo).aggregate(query.capture(), eq("bookings"), eq(Document.class));
        var stages = query.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT);
        assertEquals(new Document("$match", new Document("facilityId", "FAC01").append("bookingDate", "2026-11-26").append("status", "CONFIRMED")), stages.getFirst());
        assertTrue(stages.get(3).toString().contains("\\Q.*\\E"));
        assertTrue(stages.get(1).toString().contains("deletedAt=null"));
        assertFalse(stages.getLast().toString().contains("policySnapshot"));
        assertFalse(stages.getLast().toString().contains("note="));
        assertFalse(stages.getLast().toString().contains("passwordHash"));
    }
    @Test void forgedFacilityPathCannotReturnBookingFromAnotherFacility() {
        when(mongo.aggregate(any(Aggregation.class), eq("bookings"), eq(Document.class))).thenReturn(new AggregationResults<>(List.of(), new Document()));
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.get("staff", "STAFF", "FAC01", "B01")).getErrorCode());
        ArgumentCaptor<Aggregation> query = ArgumentCaptor.forClass(Aggregation.class);
        verify(mongo).aggregate(query.capture(), eq("bookings"), eq(Document.class));
        assertEquals(new Document("$match", new Document("_id", "B01").append("facilityId", "FAC01")), query.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT).getFirst());
    }
    @Test void invalidDatesStatusesAndPaginationNeverQueryBookings() {
        for (String day : List.of("2026-02-30", "26/11/2026", "")) assertThrows(AppException.class,
                () -> service.list("staff", "STAFF", "FAC01", day, null, null, 0, 20));
        assertThrows(AppException.class, () -> service.list("staff", "STAFF", "FAC01", null, "CANCELLED", null, 0, 20));
        assertThrows(AppException.class, () -> service.list("staff", "STAFF", "FAC01", null, null, null, 0, 101));
        verifyNoInteractions(mongo);
    }
    @Test void scopeFailureStopsBookingLookup() {
        doThrow(new AppException(ErrorCode.FORBIDDEN, "Not assigned")).when(access).require("staff", "STAFF", "FAC02");
        assertThrows(AppException.class, () -> service.list("staff", "STAFF", "FAC02", null, null, null, 0, 20));
        assertThrows(AppException.class, () -> service.get("staff", "STAFF", "FAC02", "B01"));
        verifyNoInteractions(mongo);
    }
}
