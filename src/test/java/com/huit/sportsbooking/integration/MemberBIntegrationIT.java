package com.huit.sportsbooking.integration;

import com.huit.sportsbooking.service.account.SessionService;
import com.huit.sportsbooking.common.IdGenerator;
import org.bson.Document;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.data.cassandra.core.CassandraOperations;
import com.datastax.oss.driver.api.core.cql.SimpleStatement;
import com.huit.sportsbooking.model.cassandra.AuditByDayType;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** Explicit opt-in: runs against the real Compose databases, with isolated fixture IDs. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MemberBIntegrationIT {
    @LocalServerPort int port;
    @Autowired MongoTemplate mongo;
    @Autowired SessionService sessions;
    @Autowired CassandraOperations cassandra;
    @Autowired org.springframework.data.redis.core.StringRedisTemplate redis;
    final JsonMapper json = JsonMapper.builder().build();
    final HttpClient client = HttpClient.newHttpClient();
    final String prefix = "ITB" + UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
    final Map<String, String> tokens = new HashMap<>();
    final List<String> createdTokens = new ArrayList<>();
    String facility, court;
    final LocalDate auditDay = LocalDate.now(IdGenerator.VN_ZONE);

    @BeforeAll void fixtures() {
        for (String role : List.of("ADMIN", "OWNER", "STAFF", "CUSTOMER")) {
            mongo.insert(new Document("_id", prefix + role).append("fullName", "Integration " + role).append("role", role)
                    .append("status", "ACTIVE").append("authVersion", 0L).append("noShowCount", 0), "users");
            tokens.put(role, createSession(prefix + role));
        }
    }
    @AfterAll void cleanup() {
        for (String token : createdTokens) sessions.revoke("Bearer " + token);
        // Delete only this run's fixtures, never seed/user data or whole audit partitions by day.
        for (String collection : List.of("courts", "price_rules", "policies", "bookings")) {
            if (facility != null) mongo.remove(Query.query(Criteria.where("facilityId").is(facility)), collection);
        }
        mongo.remove(Query.query(Criteria.where("ownerId").is(prefix + "OWNER")), "facilities");
        mongo.remove(Query.query(Criteria.where("_id").regex("^" + prefix)), "users");
        mongo.remove(Query.query(Criteria.where("code").is(prefix)), "categories");
        for (LocalDate day : List.of(auditDay, auditDay.plusDays(1))) {
            var rows = cassandra.select(SimpleStatement.newInstance("SELECT * FROM audit_by_day_type WHERE day=? AND event_type=?", day, "DATA_CHANGE"), AuditByDayType.class);
            for (var row : rows) if (row.getUserId() != null && row.getUserId().startsWith(prefix)) {
                cassandra.execute(SimpleStatement.newInstance("DELETE FROM audit_by_day_type WHERE day=? AND event_type=? AND event_time=?", day, "DATA_CHANGE", row.getEventTime()));
            }
            for (String role : tokens.keySet()) cassandra.execute(SimpleStatement.newInstance(
                    "DELETE FROM audit_by_user WHERE user_id=? AND month=?", prefix + role, YearMonth.from(day).toString()));
        }
    }
    @Test @Order(1) void realSessionProfileRolesAndRevocation() throws Exception {
        request("GET", "/api/v1/admin/users", "STAFF", null, 403);
        request("GET", "/api/v1/admin/audit?day=" + auditDay + "&type=LOGIN", "OWNER", null, 403);
        request("GET", "/api/v1/me", null, null, 401);
        JsonNode me = request("PUT", "/api/v1/me", "CUSTOMER", """
                {"fullName":"Integration customer","phone":null,"favoriteSports":[],"skillLevels":{}}
                """, 200).path("data");
        assertEquals("Integration customer", me.path("fullName").asString());
        assertFalse(me.has("authVersion")); assertFalse(me.has("passwordHash"));
        String temporary = createSession(prefix + "CUSTOMER");
        sessions.revoke("Bearer " + temporary);
        HttpResponse<String> revoked = client.send(HttpRequest.newBuilder(uri("/api/v1/me")).header("Authorization", "Bearer " + temporary).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(401, revoked.statusCode());
        request("POST", "/api/v1/auth/google", null, "{\"idToken\":\"invalid\"}", 401);
    }
    @Test @Order(2) void catalogCourtPriceAndPolicyHistoryWithActualIndexes() throws Exception {
        for (String type : List.of("SPORT", "SURFACE")) request("POST", "/api/v1/admin/categories", "ADMIN",
                json.writeValueAsString(Map.of("type", type, "code", prefix, "name", "Integration", "active", true, "meta", Map.of())), 200);
        request("POST", "/api/v1/admin/categories", "ADMIN", json.writeValueAsString(Map.of("type", "SPORT", "code", prefix, "name", "Duplicate", "active", true)), 409);
        facility = request("POST", "/api/v1/owner/facilities", "OWNER", """
                {"name":"Integration facility","address":{"street":"1 Test","district":"Test","city":"Test"},
                 "longitude":106.6,"latitude":10.8,"hours":{"open":"05:00","close":"22:00","slotMinutes":60},"sports":["%s"],"status":"ACTIVE"}
                """.formatted(prefix), 200).path("data").path("id").asString();
        assertFalse(facility.isBlank());
        request("GET", "/api/v1/owner/facilities/" + facility, "STAFF", null, 403);
        mongo.updateFirst(Query.query(Criteria.where("_id").is(prefix + "STAFF")), new Update().set("facilityIds", List.of(facility)), "users");
        court = request("POST", "/api/v1/owner/facilities/" + facility + "/courts", "OWNER", """
                {"sportCode":"%s","name":"Integration court","status":"ACTIVE","maxPlayers":10,"attributes":{"surface":"%s"},"amenities":[]}
                """.formatted(prefix, prefix), 200).path("data").path("id").asString();
        request("POST", "/api/v1/owner/facilities/" + facility + "/price-rules", "OWNER", """
                {"sportCode":"%s","courtId":null,"dayType":"WEEKDAY","band":"OFFPEAK","fromTime":"05:00","toTime":"17:00",
                 "priceVnd":123000,"validFrom":"2020-01-01T00:00:00Z","validTo":null}
                """.formatted(prefix), 200);
        assertEquals(123000, request("GET", "/api/v1/courts/" + court + "/price?day=2026-11-30&slotStart=08:00", null, null, 200).path("data").path("priceVnd").asLong());
        String path = "/api/v1/owner/facilities/" + facility + "/policy";
        request("PUT", path, "OWNER", policy(0, 30), 200);
        String cacheKey = com.huit.sportsbooking.model.redis.RedisKeys.cachePolicy(facility);
        redis.opsForValue().set(cacheKey, "old-policy", Duration.ofMinutes(1));
        request("PUT", path, "OWNER", policy(1, 40), 200);
        assertFalse(Boolean.TRUE.equals(redis.hasKey(cacheKey)));
        assertEquals(30, request("GET", path + "?version=1", "OWNER", null, 200).path("data").path("depositPercent").asInt());
        assertEquals(2, request("GET", path, "OWNER", null, 200).path("data").path("version").asInt());
        request("PUT", path, "OWNER", policy(1, 50), 409);
        assertEquals(1, mongo.count(Query.query(Criteria.where("facilityId").is(facility).and("current").is(true)), "policies"));
        try (var executor = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            List<java.util.concurrent.Callable<Integer>> writes = List.of(() -> concurrentPolicy(path, 60), () -> concurrentPolicy(path, 70));
            var results = executor.invokeAll(writes);
            var statuses = new ArrayList<>(List.of(results.get(0).get(), results.get(1).get()));
            Collections.sort(statuses); assertEquals(List.of(200, 409), statuses);
        }
        assertEquals(1, mongo.count(Query.query(Criteria.where("facilityId").is(facility).and("current").is(true)), "policies"));
        assertEquals(3, mongo.count(Query.query(Criteria.where("facilityId").is(facility)), "policies"));
    }
    @Test @Order(3) void scopedCustomersLiteralNotesRestrictionsAndBookingAggregation() throws Exception {
        assertNotNull(facility);
        mongo.insert(new Document("_id", prefix + "BOOKING").append("code", prefix).append("userId", prefix + "CUSTOMER")
                .append("facilityId", facility).append("courtId", court).append("bookingDate", "2026-11-30").append("status", "CONFIRMED")
                .append("pricing", new Document("totalVnd", 123000L).append("depositVnd", 36900L).append("paidVnd", 36900L)), "bookings");
        String customerPath = "/api/v1/staff/customers/" + prefix + "CUSTOMER";
        String scope = "?facilityId=" + facility;
        assertEquals(1, request("GET", "/api/v1/staff/customers" + scope + "&keyword=Integration", "STAFF", null, 200).path("data").path("totalElements").asInt());
        request("POST", customerPath + "/notes" + scope, "STAFF", "{\"text\":\"$passwordHash\"}", 200);
        JsonNode notes = request("GET", customerPath + "/notes" + scope, "OWNER", null, 200).path("data");
        assertEquals("$passwordHash", notes.path("items").get(0).path("text").asString());
        request("PATCH", customerPath + "/restriction" + scope, "STAFF", "{\"mode\":\"FULL_PREPAY\",\"expectedVersion\":0}", 200);
        request("PATCH", customerPath + "/restriction" + scope, "STAFF", "{\"mode\":\"NONE\",\"expectedVersion\":0}", 409);
        JsonNode bookings = request("GET", "/api/v1/staff/bookings" + scope + "&day=2026-11-30&status=CONFIRMED", "OWNER", null, 200).path("data");
        assertEquals(1, bookings.path("totalElements").asInt());
        assertEquals(123000, bookings.path("items").get(0).path("pricing").path("totalVnd").asLong());
        assertEquals("Integration customer", bookings.path("items").get(0).path("customerName").asString());
        mongo.updateFirst(Query.query(Criteria.where("_id").is(prefix + "STAFF")), new Update().set("facilityIds", List.of()), "users");
        request("GET", customerPath + scope, "STAFF", null, 403);
    }
    @Test @Order(4) void realCassandraAuditBothPartitionsAndCursor() throws Exception {
        JsonNode first = request("GET", "/api/v1/admin/audit?userId=" + prefix + "OWNER&month=" + YearMonth.from(auditDay) + "&size=1", "ADMIN", null, 200).path("data");
        assertEquals(1, first.path("items").size()); assertTrue(first.path("hasMore").asBoolean());
        JsonNode next = request("GET", "/api/v1/admin/audit?userId=" + prefix + "OWNER&month=" + YearMonth.from(auditDay)
                + "&size=1&cursor=" + first.path("nextCursor").asString(), "ADMIN", null, 200).path("data");
        assertNotEquals(first.path("items").get(0).path("eventId").asString(), next.path("items").get(0).path("eventId").asString());
        assertTrue(next.path("items").get(0).path("role").isNull());
        JsonNode byDay = request("GET", "/api/v1/admin/audit?day=" + auditDay + "&type=DATA_CHANGE&size=100", "ADMIN", null, 200).path("data");
        String eventId = first.path("items").get(0).path("eventId").asString();
        assertTrue(byDay.path("items").valueStream().anyMatch(row -> eventId.equals(row.path("eventId").asString())));
        request("GET", "/api/v1/admin/audit?day=" + auditDay + "&type=PAYMENT&cursor=" + first.path("nextCursor").asString(), "ADMIN", null, 400);
    }
    @Test @Order(5) void accountLockUnlockAndRoleChangesInvalidateOldRealSessions() throws Exception {
        String base = "/api/v1/admin/users/" + prefix + "CUSTOMER";
        request("PATCH", base + "/status", "ADMIN", "{\"status\":\"LOCKED\"}", 200);
        request("GET", "/api/v1/me", "CUSTOMER", null, 403);
        request("PATCH", base + "/status", "ADMIN", "{\"status\":\"ACTIVE\"}", 200);
        request("GET", "/api/v1/me", "CUSTOMER", null, 401);
        tokens.put("CUSTOMER", createSession(prefix + "CUSTOMER"));
        request("PATCH", base + "/role", "ADMIN", "{\"role\":\"STAFF\"}", 200);
        request("GET", "/api/v1/me", "CUSTOMER", null, 401);
        tokens.put("CUSTOMER", createSession(prefix + "CUSTOMER"));
        assertEquals("STAFF", request("GET", "/api/v1/me", "CUSTOMER", null, 200).path("data").path("role").asString());
    }
    private int concurrentPolicy(String path, int percent) throws Exception {
        var response = client.send(HttpRequest.newBuilder(uri(path)).header("Authorization", "Bearer " + tokens.get("OWNER"))
                .header("Content-Type", "application/json").PUT(HttpRequest.BodyPublishers.ofString(policy(2, percent))).build(), HttpResponse.BodyHandlers.ofString());
        assertTrue(response.statusCode() == 200 || response.statusCode() == 409, response.body());
        return response.statusCode();
    }
    @Test @Order(6) void thymeleafPagesRenderNewMemberBFragmentsWithoutTemplateErrors() throws Exception {
        for (String path : List.of("/login", "/profile", "/admin")) {
            var response = client.send(HttpRequest.newBuilder(uri(path)).GET().build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode(), path);
            if (path.equals("/admin")) { assertTrue(response.body().contains("b-workspace")); assertFalse(response.body().contains("auditRows")); }
            if (path.equals("/profile")) assertTrue(response.body().contains("b-profile-form"));
            if (path.equals("/login")) { assertTrue(response.body().contains("google-button")); assertFalse(response.body().contains("quickLogin")); }
        }
    }
    private String createSession(String userId) {
        String token = sessions.create(userId).token(); createdTokens.add(token); return token;
    }
    private String policy(int version, int percent) {
        return "{\"expectedVersion\":" + version + ",\"depositPercent\":" + percent
                + ",\"holdMinutes\":5,\"graceMinutes\":15,\"noShowThreshold\":3,\"cancelTiers\":[{\"beforeHours\":24,\"refundPercent\":100},{\"beforeHours\":0,\"refundPercent\":0}]}";
    }
    private URI uri(String path) { return URI.create("http://localhost:" + port + path); }
    private JsonNode request(String method, String path, String role, String body, int expected) throws Exception {
        var builder = HttpRequest.newBuilder(uri(path)).timeout(Duration.ofSeconds(25));
        if (role != null) builder.header("Authorization", "Bearer " + tokens.get(role));
        if (body != null) builder.header("Content-Type", "application/json");
        var response = client.send(builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(expected, response.statusCode(), method + " " + path + ": " + response.body());
        return json.readTree(response.body());
    }
}
