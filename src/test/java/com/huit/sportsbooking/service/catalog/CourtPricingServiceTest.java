package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.*;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CourtPricingServiceTest {
    private CourtMongoRepository courts;
    private FacilityMongoRepository facilities;
    private CategoryMongoRepository categories;
    private MongoTemplate mongo;
    private CourtPricingService service;
    private CourtDocument court;
    private FacilityDocument facility;
    private final LocalDate monday = LocalDate.of(2026, 11, 23);

    @BeforeEach
    void setUp() {
        courts = mock(CourtMongoRepository.class);
        facilities = mock(FacilityMongoRepository.class);
        categories = mock(CategoryMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        service = new CourtPricingService(courts, facilities, categories, mongo);
        court = new CourtDocument();
        court.setId("COURT01");
        court.setFacilityId("FAC01");
        court.setSportCode("BADMINTON");
        court.setStatus("ACTIVE");
        facility = new FacilityDocument();
        facility.setId("FAC01");
        facility.setStatus("ACTIVE");
        facility.setSports(List.of("BADMINTON"));
        facility.setHours(new FacilityDocument.Hours("05:00", "22:00", 60));
        when(courts.findById("COURT01")).thenReturn(Optional.of(court));
        when(facilities.findById("FAC01")).thenReturn(Optional.of(facility));
        when(mongo.find(any(Query.class), eq(PriceRuleDocument.class))).thenReturn(List.of(rule(null, 100000)));
    }

    @Test
    void courtSpecificPriceWinsOverGeneralPrice() {
        when(mongo.find(any(Query.class), eq(PriceRuleDocument.class)))
                .thenReturn(List.of(rule(null, 100000), rule("COURT01", 120000)));
        var price = service.resolve("COURT01", monday, "18:00");
        assertEquals(120000, price.priceVnd());
        assertEquals("VND", price.currency());
        assertEquals("19:00", price.slotEnd());
    }

    @Test
    void fallsBackToGeneralAndRejectsMissingOrAmbiguousPrices() {
        assertEquals(100000, service.resolve("COURT01", monday, "18:00").priceVnd());
        when(mongo.find(any(Query.class), eq(PriceRuleDocument.class))).thenReturn(List.of());
        assertEquals(ErrorCode.PRICE_NOT_CONFIGURED, assertThrows(AppException.class,
                () -> service.resolve("COURT01", monday, "18:00")).getErrorCode());
        when(mongo.find(any(Query.class), eq(PriceRuleDocument.class)))
                .thenReturn(List.of(rule(null, 100000), rule(null, 200000)));
        assertEquals(ErrorCode.PRICE_RULE_OVERLAP, assertThrows(AppException.class,
                () -> service.resolve("COURT01", monday, "18:00")).getErrorCode());
        when(mongo.find(any(Query.class), eq(PriceRuleDocument.class)))
                .thenReturn(List.of(rule("COURT01", 100000), rule("COURT01", 200000)));
        assertThrows(AppException.class, () -> service.resolve("COURT01", monday, "18:00"));
    }

    @Test
    void holidayCalendarTakesPriorityOverWeekdayOrWeekend() {
        CategoryDocument holiday = new CategoryDocument();
        holiday.setMeta(Map.of("date", monday.toString()));
        when(categories.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(List.of(holiday));
        assertEquals("HOLIDAY", service.resolve("COURT01", monday, "18:00").dayType());
        when(categories.findByTypeAndActiveTrue("HOLIDAY")).thenReturn(List.of());
        assertEquals("WEEKEND", service.resolve("COURT01", LocalDate.of(2026, 11, 28), "18:00").dayType());
        assertEquals("WEEKDAY", service.resolve("COURT01", monday, "18:00").dayType());
    }

    @Test
    @SuppressWarnings("unchecked")
    void queryUsesVietnamSlotStartAndHalfOpenEffectiveRange() {
        service.resolve("COURT01", monday, "18:00");
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        verify(mongo).find(query.capture(), eq(PriceRuleDocument.class));
        List<Document> clauses = (List<Document>) query.getValue().getQueryObject().get("$and");
        Instant start = Instant.parse("2026-11-23T11:00:00Z");
        assertTrue(clauses.contains(new Document("validFrom", new Document("$lte", start))));
        assertTrue(clauses.contains(new Document("fromTime", new Document("$lte", "18:00"))));
        assertTrue(clauses.contains(new Document("toTime", new Document("$gte", "19:00"))));
        assertTrue(clauses.contains(new Document("$or", List.of(new Document("validTo", null), new Document("validTo", new Document("$gt", start))))));
    }

    @Test
    void inactiveCourtsAndOutOfHoursCannotBeQuoted() {
        court.setStatus("INACTIVE");
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class,
                () -> service.resolve("COURT01", monday, "18:00")).getErrorCode());
        court.setStatus("ACTIVE");
        for (String time : List.of("04:00", "22:00", "23:00", "18:30")) {
            assertThrows(AppException.class, () -> service.resolve("COURT01", monday, time));
        }
        verifyNoInteractions(mongo);
    }

    private PriceRuleDocument rule(String courtId, long price) {
        PriceRuleDocument p = new PriceRuleDocument();
        p.setId("PR01");
        p.setCourtId(courtId);
        p.setBand("PEAK");
        p.setPriceVnd(price);
        return p;
    }
}
