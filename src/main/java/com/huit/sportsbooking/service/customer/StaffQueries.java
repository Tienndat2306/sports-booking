package com.huit.sportsbooking.service.customer;

import com.huit.sportsbooking.common.*;
import org.bson.Document;
import org.springframework.data.mongodb.core.aggregation.Aggregation;
import org.springframework.data.mongodb.core.aggregation.AggregationOperation;
import java.util.*;
import java.util.regex.Pattern;

/** Internal query builders. Only literal values are supplied by request inputs. */
final class StaffQueries {
    private StaffQueries() {}
    static Aggregation aggregation(List<Document> stages) {
        List<AggregationOperation> operations = stages.stream().map(d -> (AggregationOperation) context -> d).toList();
        return Aggregation.newAggregation(operations);
    }
    static void page(int page, int size) {
        if (page < 0 || size < 1 || size > 100) throw invalid("page phải >= 0; size phải 1–100");
    }
    static Pattern keyword(String value) {
        if (value == null || value.isBlank()) return null;
        if (value.trim().length() > 100) throw invalid("Từ khóa tối đa 100 ký tự");
        return Pattern.compile(Pattern.quote(value.trim()), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }
    static void id(String id) { if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("Mã không hợp lệ"); }
    static long total(Document facet) {
        if (facet == null) return 0;
        List<Document> totals = facet.getList("total", Document.class, List.of());
        return totals.isEmpty() ? 0 : ((Number) totals.getFirst().get("value")).longValue();
    }
    static Document facet(int page, int size, Document sort, Document projection) {
        return new Document("$facet", new Document("items", List.of(new Document("$sort", sort),
                new Document("$skip", (long) page * size), new Document("$limit", size), new Document("$project", projection)))
                .append("total", List.of(new Document("$count", "value"))));
    }
    static AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
}
