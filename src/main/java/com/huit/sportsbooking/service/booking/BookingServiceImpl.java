package com.huit.sportsbooking.service.booking;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.dto.booking.BookingResponse;
import com.huit.sportsbooking.dto.booking.CancelBookingRequest;
import com.huit.sportsbooking.dto.booking.CancelBookingResponse;
import com.huit.sportsbooking.dto.booking.CheckInRequest;
import com.huit.sportsbooking.dto.booking.ConfirmBookingRequest;
import com.huit.sportsbooking.dto.booking.CourtScheduleResponse;
import com.huit.sportsbooking.dto.booking.HoldSlotsRequest;
import com.huit.sportsbooking.dto.booking.HoldSlotsResponse;
import com.huit.sportsbooking.dto.booking.PaymentRequest;
import com.huit.sportsbooking.dto.booking.PaymentResponse;
import com.huit.sportsbooking.dto.booking.RescheduleBookingRequest;
import com.huit.sportsbooking.dto.booking.SlotScheduleItem;
import com.huit.sportsbooking.dto.booking.WaitlistRequest;
import com.huit.sportsbooking.dto.booking.WaitlistResponse;
import com.huit.sportsbooking.dto.booking.WalkInBookingRequest;
import com.huit.sportsbooking.model.cassandra.BookingHistoryByUser;
import com.huit.sportsbooking.model.cassandra.PaymentByBooking;
import com.huit.sportsbooking.model.cassandra.PaymentByFacilityDay;
import com.huit.sportsbooking.model.cassandra.SlotStateByCourtDay;
import com.huit.sportsbooking.model.enums.BookingStatus;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import com.huit.sportsbooking.model.mongo.PriceRuleDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.cassandra.BookingEventCassandraDao;
import com.huit.sportsbooking.repository.cassandra.BookingHistoryCassandraDao;
import com.huit.sportsbooking.repository.cassandra.PaymentCassandraDao;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.PolicyMongoRepository;
import com.huit.sportsbooking.repository.mongo.PriceRuleMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.redis.RedisLuaExecutor;
import com.huit.sportsbooking.service.account.AuditService;
import com.huit.sportsbooking.service.program.ProgramScheduleBlocker;
import org.springframework.beans.factory.annotation.Autowired;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Triển khai nghiệp vụ lõi đặt sân (Thành viên A - Module 2).
 */
@Service
public class BookingServiceImpl implements BookingService {

    private static final Logger log = LoggerFactory.getLogger(BookingServiceImpl.class);
    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter VN_DATE_TIME = DateTimeFormatter.ofPattern("HH:mm dd/MM/yyyy")
            .withZone(IdGenerator.VN_ZONE);
    private static final Duration SCHEDULE_CACHE_TTL = Duration.ofSeconds(60);
    private static final LocalTime DEFAULT_OPEN = LocalTime.of(5, 0);
    private static final LocalTime DEFAULT_CLOSE = LocalTime.of(22, 0);
    private static final int DEFAULT_SLOT_MINUTES = 60;
    private static final int DEFAULT_HOLD_MINUTES = 5;
    private static final int MAX_ADVANCE_BOOKING_DAYS = 30;
    private static final int DEFAULT_DEPOSIT_PERCENT = 30;
    private static final int DEFAULT_GRACE_MINUTES = 15;
    static final int CHECKIN_EARLY_MINUTES = 30;
    static final int POST_PLAY_PAYMENT_WINDOW_MINUTES = 60;
    private static final int HOLD_RATE_LIMIT_WINDOW_SECONDS = 60;
    private static final long HOLD_RATE_LIMIT_MAX_REQUESTS = 10;
    private static final long PAYMENT_IDEMPOTENCY_TTL_SECONDS = 86_400L;

    @Autowired(required = false)
    private ProgramScheduleBlocker programScheduleBlocker;

    private final CourtMongoRepository courtRepo;
    private final FacilityMongoRepository facilityRepo;
    private final PriceRuleMongoRepository priceRuleRepo;
    private final CategoryMongoRepository categoryRepo;
    private final PolicyMongoRepository policyRepo;
    private final BookingMongoRepository bookingRepo;
    private final UserMongoRepository userRepo;
    private final NotificationMongoRepository notificationRepo;
    private final SlotStateCassandraDao slotStateDao;
    private final BookingHistoryCassandraDao bookingHistoryDao;
    private final BookingEventCassandraDao bookingEventDao;
    private final PaymentCassandraDao paymentDao;
    private final RedisLuaExecutor redisLuaExecutor;
    private final RedisStreamPublisher streamPublisher;
    private final StringRedisTemplate redisTemplate;
    private final SseHub sseHub;
    private final ObjectMapper objectMapper;
    private final AuditService auditService;

    public BookingServiceImpl(CourtMongoRepository courtRepo,
                              FacilityMongoRepository facilityRepo,
                              PriceRuleMongoRepository priceRuleRepo,
                              CategoryMongoRepository categoryRepo,
                              PolicyMongoRepository policyRepo,
                              BookingMongoRepository bookingRepo,
                              UserMongoRepository userRepo,
                              NotificationMongoRepository notificationRepo,
                              SlotStateCassandraDao slotStateDao,
                              BookingHistoryCassandraDao bookingHistoryDao,
                              BookingEventCassandraDao bookingEventDao,
                              PaymentCassandraDao paymentDao,
                              RedisLuaExecutor redisLuaExecutor,
                              RedisStreamPublisher streamPublisher,
                              StringRedisTemplate redisTemplate,
                              SseHub sseHub,
                              ObjectMapper objectMapper) {
        this(courtRepo, facilityRepo, priceRuleRepo, categoryRepo, policyRepo, bookingRepo, userRepo,
                notificationRepo, slotStateDao, bookingHistoryDao, bookingEventDao, paymentDao,
                redisLuaExecutor, streamPublisher, redisTemplate, sseHub, objectMapper, null);
    }

    @Autowired
    public BookingServiceImpl(CourtMongoRepository courtRepo,
                              FacilityMongoRepository facilityRepo,
                              PriceRuleMongoRepository priceRuleRepo,
                              CategoryMongoRepository categoryRepo,
                              PolicyMongoRepository policyRepo,
                              BookingMongoRepository bookingRepo,
                              UserMongoRepository userRepo,
                              NotificationMongoRepository notificationRepo,
                              SlotStateCassandraDao slotStateDao,
                              BookingHistoryCassandraDao bookingHistoryDao,
                              BookingEventCassandraDao bookingEventDao,
                              PaymentCassandraDao paymentDao,
                              RedisLuaExecutor redisLuaExecutor,
                              RedisStreamPublisher streamPublisher,
                              StringRedisTemplate redisTemplate,
                              SseHub sseHub,
                              ObjectMapper objectMapper,
                              AuditService auditService) {
        this.courtRepo = courtRepo;
        this.facilityRepo = facilityRepo;
        this.priceRuleRepo = priceRuleRepo;
        this.categoryRepo = categoryRepo;
        this.policyRepo = policyRepo;
        this.bookingRepo = bookingRepo;
        this.userRepo = userRepo;
        this.notificationRepo = notificationRepo;
        this.slotStateDao = slotStateDao;
        this.bookingHistoryDao = bookingHistoryDao;
        this.bookingEventDao = bookingEventDao;
        this.paymentDao = paymentDao;
        this.redisLuaExecutor = redisLuaExecutor;
        this.streamPublisher = streamPublisher;
        this.redisTemplate = redisTemplate;
        this.sseHub = sseHub;
        this.objectMapper = objectMapper;
        this.auditService = auditService;
    }

    @Override
    public CourtScheduleResponse getCourtSchedule(String courtId, LocalDate day) {
        LocalDate targetDay = day != null ? day : LocalDate.now(IdGenerator.VN_ZONE);
        String dayStr = targetDay.toString();

        CourtDocument court = courtRepo.findById(courtId)
                .orElseThrow(() -> new AppException(
                        ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy sân với mã: " + courtId));

        String cacheKey = RedisKeys.cacheSchedule(court.getFacilityId(), dayStr);
        boolean redisAvailable = true;
        CourtScheduleResponse response = null;

        // 1. Thử đọc lịch nền (Cassandra + giá) từ Redis Hash cache (TTL 60s)
        try {
            Object cachedObj = redisTemplate.opsForHash().get(cacheKey, courtId);
            if (cachedObj instanceof String cachedJson && !cachedJson.isBlank()) {
                response = objectMapper.readValue(cachedJson, CourtScheduleResponse.class);
                response.setFromCache(true);
            }
        } catch (Exception e) {
            redisAvailable = false;
            log.warn("Redis không khả dụng khi đọc cache lịch [{}], fallback sang Cassandra (NFR05): {}",
                    cacheKey, e.getMessage());
        }

        // 2. Cache miss hoặc Redis tắt -> truy vấn Cassandra + MongoDB và dựng lưới 17 khung giờ
        if (response == null) {
            response = buildBaseScheduleFromSources(court, targetDay, dayStr);
            response.setFromCache(false);

            if (redisAvailable) {
                try {
                    String json = objectMapper.writeValueAsString(response);
                    redisTemplate.opsForHash().put(cacheKey, courtId, json);
                    redisTemplate.expire(cacheKey, SCHEDULE_CACHE_TTL);
                } catch (Exception e) {
                    redisAvailable = false;
                    log.warn("Không thể ghi cache lịch Redis [{}] (NFR05): {}", cacheKey, e.getMessage());
                }
            }
        }

        // 3. Phủ trạng thái HELD thời gian thực từ khóa sb:hold:{<court>:<day>}:<HH:mm> (bao gồm sân con & sân ghép cha liên quan)
        List<String> scheduleCourtIds = resolveConflictCheckCourtIds(court);
        if (redisAvailable && response.getSlots() != null && !response.getSlots().isEmpty()) {
            redisAvailable = overlayActiveHolds(court, scheduleCourtIds, dayStr, response.getSlots());
        }

        // 4. Phủ trạng thái PLAYING cho các khung giờ thuộc đơn đã CHECKED_IN và đang trong giờ chơi hôm nay
        if (targetDay.equals(LocalDate.now(IdGenerator.VN_ZONE))
                && response.getSlots() != null && !response.getSlots().isEmpty()) {
            overlayPlayingSlots(court, scheduleCourtIds, dayStr, response.getSlots());
        }

        // 5. Phủ trạng thái EVENT_LOCKED cho các khung giờ thuộc Khóa học hoặc Giải đấu đang hoạt động
        if (programScheduleBlocker != null && response.getSlots() != null && !response.getSlots().isEmpty()) {
            overlayProgramBlockedSlots(scheduleCourtIds, targetDay, response.getSlots());
        }

        response.setRedisAvailable(redisAvailable);
        return response;
    }

    @Override
    public HoldSlotsResponse createHold(HoldSlotsRequest request, String userId) {
        if (request == null || request.getCourtId() == null || request.getCourtId().isBlank()
                || request.getBookingDate() == null
                || request.getSlotStarts() == null || request.getSlotStarts().isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Thiếu thông tin bắt buộc (courtId, bookingDate, slotStarts)");
        }

        List<String> normalizedSlots = normalizeAndValidateSlots(request.getSlotStarts());
        LocalDate bookingDate = request.getBookingDate();
        validateOnlineBookingTime(bookingDate, normalizedSlots, Instant.now());
        String dayStr = bookingDate.toString();

        // 1. Kiểm tra giới hạn tần suất giữ chỗ bằng Redis Lua (rate_limit.lua)
        try {
            long attempts = redisLuaExecutor.incrementRateLimit(
                    RedisKeys.rateLimitHold(userId), HOLD_RATE_LIMIT_WINDOW_SECONDS);
            if (attempts > HOLD_RATE_LIMIT_MAX_REQUESTS) {
                throw new AppException(ErrorCode.RATE_LIMIT_EXCEEDED,
                        "Bạn thao tác giữ chỗ quá nhanh, vui lòng thử lại sau ít phút");
            }
        } catch (AppException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Không thể kiểm tra rate limit giữ chỗ trên Redis: {}", e.getMessage());
        }

        // 2. Kiểm tra trạng thái & hạn chế đặt sân của người dùng (nếu có bản ghi trong users)
        boolean requirePrepay = false;
        UserDocument user = userRepo.findById(userId).orElse(null);
        if (user != null) {
            if ("LOCKED".equalsIgnoreCase(user.getStatus())) {
                throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản của bạn đang bị khóa");
            }
            if (user.getBookingRestriction() != null && user.getBookingRestriction().isActive()) {
                if (!user.getBookingRestriction().isRequirePrepay()) {
                    throw new AppException(ErrorCode.FORBIDDEN,
                            "Tài khoản đang bị hạn chế đặt sân trực tuyến do vi phạm không đến");
                }
                requirePrepay = true;
            }
        }

        // 3. Kiểm tra sân, cơ sở và chính sách hiện hành
        CourtDocument court = requireActiveCourt(request.getCourtId());
        FacilityHours hours = resolveFacilityHours(court.getFacilityId());
        validateSlotsWithinHours(normalizedSlots, hours);

        // 4. Kiểm tra các khung giờ đã bị chiếm trên Cassandra / MongoDB / Redis hold hoặc khóa cho Khóa học / Giải đấu
        //    (kiểm tra cả sân con nếu là sân ghép và sân ghép cha nếu là sân con)
        List<String> lockCourtIds = resolveLockCourtIds(court);
        List<String> conflictCourtIds = resolveConflictCheckCourtIds(court);
        ensureSlotsNotOccupiedInCassandra(conflictCourtIds, bookingDate, normalizedSlots);
        ensureSlotsNotOccupiedInMongo(conflictCourtIds, dayStr, normalizedSlots, null);
        ensureSlotsNotBlockedByProgram(conflictCourtIds, bookingDate, normalizedSlots);
        ensureSlotsNotHeldInRedis(conflictCourtIds, dayStr, normalizedSlots);

        // 5. Tính giá & đọc chính sách cọc/giữ chỗ hiện hành
        PolicyDocument policy = policyRepo.findByFacilityIdAndCurrentTrue(court.getFacilityId()).orElse(null);
        int holdMinutes = (policy != null && policy.getHoldMinutes() > 0) ? policy.getHoldMinutes() : DEFAULT_HOLD_MINUTES;
        int depositPercent = requirePrepay
                ? 100
                : ((policy != null && policy.getDepositPercent() > 0) ? policy.getDepositPercent() : DEFAULT_DEPOSIT_PERCENT);
        int graceMinutes = (policy != null && policy.getGraceMinutes() > 0) ? policy.getGraceMinutes() : DEFAULT_GRACE_MINUTES;
        int holdSeconds = holdMinutes * 60;

        Instant now = Instant.now();
        BookingDocument.Pricing pricing = calculatePricing(court, bookingDate, normalizedSlots, hours.slotMinutes(), depositPercent, now);

        // 6. Chốt giữ chỗ nguyên tử trên Redis bằng hold_slots.lua (hỗ trợ cả sân đơn và sân ghép 7 người = 3 sân 5)
        String holdId = IdGenerator.nextId("01JHOLD");
        String bookingId = IdGenerator.nextId("01JB");
        String bookingCode = IdGenerator.nextBookingCode(bookingDate);

        boolean held = lockCourtIds.size() == 1
                ? redisLuaExecutor.holdSlots(court.getId(), dayStr, normalizedSlots, holdId, holdSeconds)
                : redisLuaExecutor.holdSlotsMultiCourt(lockCourtIds, dayStr, normalizedSlots, holdId, holdSeconds);
        if (!held) {
            throw new AppException(ErrorCode.SLOT_ALREADY_HELD,
                    lockCourtIds.size() > 1
                            ? "Ít nhất 1 sân con trong tổ hợp sân ghép đang được giữ chỗ ở khung giờ này"
                            : "Một hoặc nhiều khung giờ đã chọn đang được người khác giữ chỗ");
        }

        Instant expiresAt = now.plusSeconds(holdSeconds);
        try {
            // 7. Lưu phiên giữ chỗ sb:holdses:<holdId> và đẩy vào hàng đợi hết hạn sb:q:holdexp
            String sessionKey = RedisKeys.holdSession(holdId);
            Map<String, String> sessionData = new LinkedHashMap<>();
            sessionData.put("holdId", holdId);
            sessionData.put("bookingId", bookingId);
            sessionData.put("userId", userId);
            sessionData.put("facilityId", court.getFacilityId());
            sessionData.put("courtId", court.getId());
            if (lockCourtIds.size() > 1) {
                sessionData.put("lockedCourtIds", String.join(",", lockCourtIds));
            }
            sessionData.put("bookingDate", dayStr);
            sessionData.put("slotStarts", String.join(",", normalizedSlots));
            sessionData.put("expiresAt", String.valueOf(expiresAt.getEpochSecond()));
            redisTemplate.opsForHash().putAll(sessionKey, sessionData);
            redisTemplate.expire(sessionKey, Duration.ofSeconds(holdSeconds + 60L));
            redisTemplate.opsForZSet().add(RedisKeys.QUEUE_HOLD_EXP, holdId, expiresAt.getEpochSecond());

            // 8. Tạo đơn trạng thái HELD trong MongoDB bookings
            BookingDocument booking = buildBookingDocument(
                    bookingId, bookingCode, court, userId, userId, "ONLINE",
                    bookingDate, normalizedSlots, hours.slotMinutes(),
                    request.getPlayers(), BookingStatus.HELD.name(),
                    pricing, buildPolicySnapshot(policy, depositPercent, graceMinutes),
                    expiresAt, request.getNote(), now
            );
            if (lockCourtIds.size() > 1) {
                booking.setLockedCourtIds(lockCourtIds);
            }
            bookingRepo.save(booking);
        } catch (Exception e) {
            safeReleaseRedisHold(lockCourtIds, dayStr, normalizedSlots, holdId);
            throw e;
        }

        // 9. Ghi sự kiện HOLD_CREATED vào Cassandra (best-effort) và đẩy SSE realtime đổi màu ô sang HELD
        appendEventSafe(bookingId, "HOLD_CREATED", userId, null, BookingStatus.HELD.name(),
                Map.of("holdId", holdId, "slots", String.join(",", normalizedSlots)));

        for (String affectedCourtId : resolveSseAffectedCourtIds(lockCourtIds)) {
            sseHub.broadcastScheduleUpdate(court.getFacilityId(), Map.of(
                    "type", "SLOT_HELD",
                    "facilityId", court.getFacilityId(),
                    "courtId", affectedCourtId,
                    "bookingDate", dayStr,
                    "slotStarts", normalizedSlots,
                    "status", "HELD",
                    "holdId", holdId,
                    "expiresAt", expiresAt.toString()
            ));
        }

        HoldSlotsResponse response = new HoldSlotsResponse(
                holdId,
                bookingId,
                bookingCode,
                court.getFacilityId(),
                court.getId(),
                court.getName(),
                dayStr,
                normalizedSlots,
                pricing.getTotalVnd(),
                pricing.getDepositVnd(),
                depositPercent,
                holdSeconds,
                expiresAt
        );
        response.setPriceLines(pricing.getLines().stream()
                .map(line -> new HoldSlotsResponse.PriceLine(line.getSlot(), line.getPriceVnd())).toList());
        return response;
    }

    @Override
    public void releaseHold(String holdId, String userId, String role) {
        if (holdId == null || holdId.isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Mã giữ chỗ (holdId) không hợp lệ");
        }

        String sessionKey = RedisKeys.holdSession(holdId);
        Map<Object, Object> session = redisTemplate.opsForHash().entries(sessionKey);
        if (session == null || session.isEmpty()) {
            throw new AppException(ErrorCode.HOLD_EXPIRED,
                    "Phiên giữ chỗ không tồn tại hoặc đã hết hạn");
        }

        String ownerUserId = String.valueOf(session.getOrDefault("userId", ""));
        if (!isPrivilegedRole(role) && !ownerUserId.equals(userId)) {
            throw new AppException(ErrorCode.FORBIDDEN,
                    "Bạn không có quyền hủy phiên giữ chỗ của người khác");
        }

        String facilityId = String.valueOf(session.getOrDefault("facilityId", ""));
        String courtId = String.valueOf(session.getOrDefault("courtId", ""));
        String bookingDate = String.valueOf(session.getOrDefault("bookingDate", ""));
        String bookingId = String.valueOf(session.getOrDefault("bookingId", ""));
        List<String> slotStarts = parseCsvSlots(String.valueOf(session.getOrDefault("slotStarts", "")));
        List<String> lockedCourts = parseCsvSlots(String.valueOf(session.getOrDefault("lockedCourtIds", "")));
        if (lockedCourts.isEmpty() && !courtId.isBlank()) {
            lockedCourts = List.of(courtId);
        }

        // 1. Giải phóng khóa hold bằng release_hold.lua, xóa phiên & hàng đợi hết hạn
        if (!slotStarts.isEmpty()) {
            if (lockedCourts.size() == 1) {
                redisLuaExecutor.releaseHold(courtId, bookingDate, slotStarts, holdId);
            } else {
                redisLuaExecutor.releaseHoldMultiCourt(lockedCourts, bookingDate, slotStarts, holdId);
            }
        }
        redisTemplate.delete(sessionKey);
        redisTemplate.opsForZSet().remove(RedisKeys.QUEUE_HOLD_EXP, holdId);

        // 2. Cập nhật đơn HELD trong MongoDB sang CANCELED
        if (!bookingId.isBlank()) {
            bookingRepo.findById(bookingId).ifPresent(booking -> {
                if (BookingStatus.HELD.name().equals(booking.getStatus())) {
                    Instant now = Instant.now();
                    booking.setStatus(BookingStatus.CANCELED.name());
                    BookingDocument.CancelInfo cancelInfo = new BookingDocument.CancelInfo();
                    cancelInfo.setAt(now);
                    cancelInfo.setBy(userId);
                    cancelInfo.setRefundVnd(0L);
                    cancelInfo.setReason("Người dùng hủy phiên giữ chỗ");
                    booking.setCancel(cancelInfo);
                    booking.setUpdatedAt(now);
                    bookingRepo.save(booking);
                }
            });

            appendEventSafe(bookingId, "HOLD_RELEASED", userId,
                    BookingStatus.HELD.name(), BookingStatus.CANCELED.name(),
                    Map.of("holdId", holdId));
        }

        // 3. Phát SSE realtime trả các khung giờ về trạng thái FREE (gồm cả sân ghép cha / sân con)
        if (!facilityId.isBlank()) {
            for (String affectedCourtId : resolveSseAffectedCourtIds(lockedCourts)) {
                sseHub.broadcastScheduleUpdate(facilityId, Map.of(
                        "type", "SLOT_RELEASED",
                        "facilityId", facilityId,
                        "courtId", affectedCourtId,
                        "bookingDate", bookingDate,
                        "slotStarts", slotStarts,
                        "status", "FREE",
                        "holdId", holdId
                ));
            }
        }
    }

    @Override
    public BookingResponse confirmBooking(ConfirmBookingRequest request, String userId) {
        if (request == null || request.getHoldId() == null || request.getHoldId().isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Thiếu mã giữ chỗ (holdId)");
        }

        PaymentRequest payReq = new PaymentRequest();
        payReq.setHoldId(request.getHoldId());
        payReq.setType("DEPOSIT");
        payReq.setMethod(normalizePaymentMethod(request.getPaymentMethod(), "TRANSFER"));
        payReq.setIdempotencyKey(request.getIdempotencyKey());
        payReq.setRefCode(request.getRefCode());

        PaymentResponse payment = processPayment(payReq, userId, "CUSTOMER");
        BookingDocument booking = bookingRepo.findById(payment.getBookingId())
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn đặt sân"));
        if (request.getNote() != null && !request.getNote().isBlank()) {
            booking.setNote(request.getNote());
            booking.setUpdatedAt(Instant.now());
            bookingRepo.save(booking);
        }
        return BookingResponse.from(booking);
    }

    @Override
    public BookingResponse completeBooking(String bookingId, String staffId, String staffRole) {
        if (!isPrivilegedRole(staffRole)) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ nhân viên hoặc chủ sân mới có quyền hoàn tất đơn");
        }
        BookingDocument booking = bookingRepo.findById(bookingId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn đặt sân: " + bookingId));
        if (!BookingStatus.CHECKED_IN.name().equals(booking.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ có thể hoàn tất đơn đã check-in");
        }
        long remainingVnd = booking.getPricing() != null
                ? Math.max(0L, booking.getPricing().getTotalVnd() - booking.getPricing().getPaidVnd())
                : 0L;
        if (remainingVnd > 0L) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Đơn đặt sân vẫn còn thiếu " + remainingVnd + "đ chưa thanh toán; vui lòng thu đủ tiền trước khi hoàn tất đơn");
        }
        if (booking.getEndAt() == null || booking.getEndAt().isAfter(Instant.now())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ có thể hoàn tất đơn sau khi khung giờ chơi kết thúc");
        }
        booking.setStatus(BookingStatus.COMPLETED.name());
        booking.setVersion(booking.getVersion() + 1);
        booking.setUpdatedAt(Instant.now());
        bookingRepo.save(booking);
        updateHistoryStatusSafe(booking, BookingStatus.COMPLETED.name());
        appendEventSafe(bookingId, "BOOKING_COMPLETED", staffId, BookingStatus.CHECKED_IN.name(),
                BookingStatus.COMPLETED.name(), Map.of("completedBy", staffId));
        return BookingResponse.from(booking);
    }

    @Override
    public PaymentResponse processPayment(PaymentRequest request, String actorId, String actorRole) {
        if (request == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Thiếu thông tin thanh toán");
        }

        // 1. Chống bấm đúp / lặp thanh toán bằng Redis Idempotency (sb:idem:pay:<key>)
        String idemKey = (request.getIdempotencyKey() != null && !request.getIdempotencyKey().isBlank())
                ? request.getIdempotencyKey().trim()
                : null;
        if (idemKey != null) {
            boolean firstTime = streamPublisher.tryAcquireIdempotency("pay", idemKey, PAYMENT_IDEMPOTENCY_TTL_SECONDS);
            if (!firstTime) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Giao dịch thanh toán này đã được xử lý trước đó (trùng idempotencyKey)");
            }
        }

        // 2. Xác định đơn đặt sân từ holdId hoặc bookingId
        String holdId = request.getHoldId();
        String bookingId = request.getBookingId();
        Map<Object, Object> holdSession = null;

        if (holdId != null && !holdId.isBlank()) {
            holdSession = redisTemplate.opsForHash().entries(RedisKeys.holdSession(holdId));
            if (holdSession == null || holdSession.isEmpty()) {
                throw new AppException(ErrorCode.HOLD_EXPIRED,
                        "Phiên giữ chỗ đã hết hạn, vui lòng chọn lại khung giờ");
            }
            bookingId = String.valueOf(holdSession.getOrDefault("bookingId", ""));
        }

        if (bookingId == null || bookingId.isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Cần cung cấp holdId hoặc bookingId");
        }

        String finalBookingId = bookingId;
        BookingDocument booking = bookingRepo.findById(finalBookingId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy đơn đặt sân: " + finalBookingId));

        if (!isPrivilegedRole(actorRole) && !actorId.equals(booking.getUserId())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền thanh toán cho đơn này");
        }

        String method = normalizePaymentMethod(request.getMethod(), "TRANSFER");
        Instant now = Instant.now();

        // 3A. Thanh toán cọc cho đơn HELD -> chốt khung giờ bằng Cassandra LWT (UC11)
        if (BookingStatus.HELD.name().equals(booking.getStatus())) {
            if (booking.getHoldExpiresAt() != null && now.isAfter(booking.getHoldExpiresAt())) {
                throw new AppException(ErrorCode.HOLD_EXPIRED, "Phiên giữ chỗ đã hết hạn");
            }

            validateOnlineBookingTime(LocalDate.parse(booking.getBookingDate()), booking.getSlotStarts(), now);

            boolean forceFullPrepay = false;
            if (!isPrivilegedRole(actorRole)) {
                UserDocument customer = userRepo.findById(booking.getUserId()).orElse(null);
                if (customer != null) {
                    if ("LOCKED".equalsIgnoreCase(customer.getStatus())) {
                        throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản của bạn đang bị khóa");
                    }
                    if (customer.getBookingRestriction() != null && customer.getBookingRestriction().isActive()) {
                        if (!customer.getBookingRestriction().isRequirePrepay()) {
                            throw new AppException(ErrorCode.FORBIDDEN,
                                    "Tài khoản đang bị hạn chế đặt sân trực tuyến do vi phạm không đến");
                        }
                        forceFullPrepay = true;
                    }
                }
            }

            long totalVnd = booking.getPricing() != null ? booking.getPricing().getTotalVnd() : 0L;
            long policyDepositVnd = booking.getPricing() != null ? booking.getPricing().getDepositVnd() : 0L;
            long depositAmount;
            if (!isPrivilegedRole(actorRole)) {
                long requiredOnlineAmount = forceFullPrepay ? totalVnd : policyDepositVnd;
                if (request.getAmountVnd() != null && request.getAmountVnd() > 0) {
                    if (forceFullPrepay && request.getAmountVnd() < totalVnd) {
                        throw new AppException(ErrorCode.FORBIDDEN,
                                "Tài khoản đang áp dụng yêu cầu thanh toán trước 100% giá trị đơn");
                    }
                    if (request.getAmountVnd() != requiredOnlineAmount) {
                        throw new AppException(ErrorCode.INVALID_REQUEST,
                                "Đặt sân trực tuyến chỉ áp dụng đặt cọc theo chính sách cơ sở ("
                                        + requiredOnlineAmount + "đ); phần còn lại thanh toán tại quầy khi nhận sân");
                    }
                }
                depositAmount = requiredOnlineAmount;
            } else {
                depositAmount = (request.getAmountVnd() != null && request.getAmountVnd() > 0)
                        ? request.getAmountVnd()
                        : policyDepositVnd;
            }

            LocalDate bookingDate = LocalDate.parse(booking.getBookingDate());
            String paymentId = IdGenerator.nextId("01JPAY");
            String refCode = (request.getRefCode() != null && !request.getRefCode().isBlank())
                    ? request.getRefCode().trim()
                    : "MOCK-" + paymentId;

            // Ghi nhận giao dịch thanh toán cọc trước khi chốt LWT (nếu LWT fail sẽ tự hoàn tiền)
            if (depositAmount > 0) {
                recordDualPayment(booking, bookingDate, paymentId, "DEPOSIT", method,
                        depositAmount, "SUCCESS", refCode, isPrivilegedRole(actorRole) ? actorId : null, now);
            }

            // Chốt từng khung giờ bằng Cassandra LWT (hỗ trợ cả sân đơn và sân ghép 7 người = 3 sân 5)
            // Đồng thời kiểm tra xung đột với sân ghép cha (nếu đây là sân con) trước khi chốt
            List<String> lockCourtIds = resolveBookingLockCourtIds(booking);
            List<String> parentConflictCourts = resolveParentCompositeCourtIds(booking.getCourtId());
            boolean parentOccupied = !parentConflictCourts.isEmpty()
                    && (hasOccupiedSlotsInCassandra(parentConflictCourts, bookingDate, booking.getSlotStarts())
                        || hasOccupiedSlotsInMongo(parentConflictCourts, booking.getBookingDate(), booking.getSlotStarts(), booking.getId()));
            boolean claimed = !parentOccupied && (lockCourtIds.size() == 1
                    ? claimSlotsAtomicallyOrRollback(booking.getCourtId(), bookingDate, booking.getSlotStarts(), booking.getId(), booking.getUserId())
                    : claimSlotsAcrossCourtsOrRollback(lockCourtIds, bookingDate, booking.getSlotStarts(), booking.getId(), booking.getUserId()));

            if (!claimed) {
                // Tự động ghi giao dịch hoàn tiền khi LWT thất bại (NFR01)
                if (depositAmount > 0) {
                    String refundId = IdGenerator.nextId("01JREF");
                    recordDualPayment(booking, bookingDate, refundId, "REFUND", method,
                            depositAmount, "SUCCESS", "AUTO-REFUND-" + paymentId, null, Instant.now());
                }
                appendEventSafe(booking.getId(), "BOOKING_CONFLICT_REFUNDED", actorId,
                        BookingStatus.HELD.name(), BookingStatus.EXPIRED.name(),
                        Map.of("paymentId", paymentId, "reason", "LWT_SLOT_TAKEN"));

                if (holdId != null && !holdId.isBlank()) {
                    safeReleaseRedisHold(lockCourtIds, booking.getBookingDate(), booking.getSlotStarts(), holdId);
                }
                throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                        "Khung giờ đã có người đặt trước; giao dịch cọc đã được hoàn tiền tự động");
            }

            // LWT thành công -> cập nhật MongoDB, Cassandra history/event, giải phóng hold, phát Stream & SSE
            if (booking.getPricing() != null) {
                booking.getPricing().setPaidVnd(booking.getPricing().getPaidVnd() + depositAmount);
            }
            booking.setStatus(BookingStatus.CONFIRMED.name());
            booking.setHoldExpiresAt(null);
            booking.setVersion(booking.getVersion() + 1);
            booking.setUpdatedAt(now);
            bookingRepo.save(booking);

            finalizeConfirmedBookingSideEffects(booking, bookingDate, holdId, actorId, depositAmount);

            return new PaymentResponse(
                    paymentId, booking.getId(), booking.getCode(), booking.getStatus(),
                    "DEPOSIT", method, depositAmount, "SUCCESS", refCode, now
            );
        }

        // 3B. Thanh toán phần còn lại (BALANCE) cho đơn CONFIRMED / CHECKED_IN
        if (BookingStatus.CONFIRMED.name().equals(booking.getStatus())
                || BookingStatus.CHECKED_IN.name().equals(booking.getStatus())) {
            boolean isOverdueSettlement = false;
            if (BookingStatus.CONFIRMED.name().equals(booking.getStatus())
                    && booking.getEndAt() != null && !now.isBefore(booking.getEndAt())) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Khung giờ đặt sân đã kết thúc lúc " + VN_DATE_TIME.format(booking.getEndAt())
                                + " và khách chưa check-in nhận sân, không thể thu tiền phần còn lại. "
                                + "Vui lòng đánh dấu Không đến (No-Show).");
            }
            if (BookingStatus.CHECKED_IN.name().equals(booking.getStatus()) && booking.getEndAt() != null) {
                Instant paymentDeadline = booking.getEndAt().plus(Duration.ofMinutes(POST_PLAY_PAYMENT_WINDOW_MINUTES));
                if (now.isAfter(paymentDeadline)) {
                    if (!isManagerRole(actorRole)) {
                        throw new AppException(ErrorCode.INVALID_REQUEST,
                                "Đơn đã quá hạn thu tiền 1 tiếng sau khi kết thúc giờ chơi (hạn chót "
                                        + VN_DATE_TIME.format(paymentDeadline)
                                        + "). Vui lòng báo Chủ sân hoặc Quản trị viên để xử lý đối soát thu bù quá hạn.");
                    }
                    isOverdueSettlement = true;
                }
            }

            long remaining = booking.getPricing() != null
                    ? Math.max(0L, booking.getPricing().getTotalVnd() - booking.getPricing().getPaidVnd())
                    : 0L;
            long amount = (request.getAmountVnd() != null && request.getAmountVnd() > 0)
                    ? request.getAmountVnd()
                    : remaining;
            if (amount <= 0) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Đơn đặt sân đã thanh toán đủ");
            }

            String paymentId = IdGenerator.nextId("01JPAY");
            String refCode = (request.getRefCode() != null && !request.getRefCode().isBlank())
                    ? request.getRefCode().trim()
                    : (isOverdueSettlement ? "OVERDUE-BAL-" : "BAL-") + paymentId;
            LocalDate bookingDate = LocalDate.parse(booking.getBookingDate());

            recordDualPayment(booking, bookingDate, paymentId, "BALANCE", method,
                    amount, "SUCCESS", refCode, isPrivilegedRole(actorRole) ? actorId : null, now);

            if (booking.getPricing() != null) {
                booking.getPricing().setPaidVnd(booking.getPricing().getPaidVnd() + amount);
                if (booking.getPricing().getPaidVnd() >= booking.getPricing().getTotalVnd()) {
                    booking.setPaymentOverdueAt(null);
                }
            }
            booking.setUpdatedAt(now);
            bookingRepo.save(booking);

            appendEventSafe(booking.getId(), isOverdueSettlement ? "OVERDUE_BALANCE_PAID" : "BALANCE_PAID", actorId,
                    booking.getStatus(), booking.getStatus(),
                    Map.of("paymentId", paymentId, "amountVnd", String.valueOf(amount),
                            "overdueSettlement", String.valueOf(isOverdueSettlement)));

            return new PaymentResponse(
                    paymentId, booking.getId(), booking.getCode(), booking.getStatus(),
                    "BALANCE", method, amount, "SUCCESS", refCode, now
            );
        }

        throw new AppException(ErrorCode.INVALID_REQUEST,
                "Không thể thanh toán cho đơn ở trạng thái: " + booking.getStatus());
    }

    @Override
    public BookingResponse createWalkInBooking(WalkInBookingRequest request, String staffId, String staffRole) {
        if (!isPrivilegedRole(staffRole)) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ nhân viên hoặc chủ sân mới có quyền tạo đơn tại quầy POS");
        }
        if (request == null || request.getCourtId() == null || request.getCourtId().isBlank()
                || request.getBookingDate() == null
                || request.getSlotStarts() == null || request.getSlotStarts().isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Thiếu thông tin bắt buộc (courtId, bookingDate, slotStarts)");
        }

        List<String> normalizedSlots = normalizeAndValidateSlots(request.getSlotStarts());
        LocalDate bookingDate = request.getBookingDate();

        CourtDocument court = requireActiveCourt(request.getCourtId());
        FacilityHours hours = resolveFacilityHours(court.getFacilityId());
        validateSlotsWithinHours(normalizedSlots, hours);

        // Xác định hoặc tạo tài khoản khách vãng lai (isWalkIn = true)
        String customerUserId = resolveOrCreateWalkInCustomer(request);

        PolicyDocument policy = policyRepo.findByFacilityIdAndCurrentTrue(court.getFacilityId()).orElse(null);
        int depositPercent = (policy != null && policy.getDepositPercent() > 0) ? policy.getDepositPercent() : DEFAULT_DEPOSIT_PERCENT;
        int graceMinutes = (policy != null && policy.getGraceMinutes() > 0) ? policy.getGraceMinutes() : DEFAULT_GRACE_MINUTES;

        Instant now = Instant.now();
        BookingDocument.Pricing pricing = calculatePricing(court, bookingDate, normalizedSlots, hours.slotMinutes(), depositPercent, now);
        long paidVnd = (request.getPaidVnd() != null && request.getPaidVnd() >= 0)
                ? request.getPaidVnd()
                : pricing.getDepositVnd();
        pricing.setPaidVnd(paidVnd);

        String bookingId = IdGenerator.nextId("01JB");
        String bookingCode = IdGenerator.nextBookingCode(bookingDate);

        // Chốt khung giờ trực tiếp bằng Cassandra LWT (kiểm tra cả sân ghép cha / sân con / hold / chương trình)
        List<String> lockCourtIds = resolveLockCourtIds(court);
        List<String> conflictCourtIds = resolveConflictCheckCourtIds(court);
        ensureSlotsNotOccupiedInCassandra(conflictCourtIds, bookingDate, normalizedSlots);
        ensureSlotsNotOccupiedInMongo(conflictCourtIds, bookingDate.toString(), normalizedSlots, null);
        ensureSlotsNotBlockedByProgram(conflictCourtIds, bookingDate, normalizedSlots);
        ensureSlotsNotHeldInRedis(conflictCourtIds, bookingDate.toString(), normalizedSlots);
        boolean claimed = lockCourtIds.size() == 1
                ? claimSlotsAtomicallyOrRollback(court.getId(), bookingDate, normalizedSlots, bookingId, customerUserId)
                : claimSlotsAcrossCourtsOrRollback(lockCourtIds, bookingDate, normalizedSlots, bookingId, customerUserId);
        if (!claimed) {
            throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                    "Một hoặc nhiều khung giờ đã có người đặt hoặc đang bảo trì");
        }

        BookingDocument booking = buildBookingDocument(
                bookingId, bookingCode, court, customerUserId, staffId, "COUNTER",
                bookingDate, normalizedSlots, hours.slotMinutes(),
                request.getPlayers(), BookingStatus.CONFIRMED.name(),
                pricing, buildPolicySnapshot(policy, depositPercent, graceMinutes),
                null, request.getNote(), now
        );
        if (lockCourtIds.size() > 1) {
            booking.setLockedCourtIds(lockCourtIds);
        }
        bookingRepo.save(booking);

        if (paidVnd > 0) {
            String method = normalizePaymentMethod(request.getPaymentMethod(), "CASH");
            String payType = paidVnd >= pricing.getTotalVnd() ? "BALANCE" : "DEPOSIT";
            String paymentId = IdGenerator.nextId("01JPAY");
            recordDualPayment(booking, bookingDate, paymentId, payType, method,
                    paidVnd, "SUCCESS", "POS-" + bookingCode, staffId, now);
        }

        finalizeConfirmedBookingSideEffects(booking, bookingDate, null, staffId, paidVnd);
        return BookingResponse.from(booking);
    }

    @Override
    public CancelBookingResponse cancelBooking(String bookingId, CancelBookingRequest request,
                                               String actorId, String actorRole) {
        BookingDocument booking = bookingRepo.findById(bookingId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy đơn đặt sân: " + bookingId));

        if (!isPrivilegedRole(actorRole) && !actorId.equals(booking.getUserId())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền hủy đơn đặt sân này");
        }

        if (!BookingStatus.CONFIRMED.name().equals(booking.getStatus())
                && !BookingStatus.HELD.name().equals(booking.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Chỉ có thể hủy đơn ở trạng thái CONFIRMED hoặc HELD (hiện tại: " + booking.getStatus() + ")");
        }

        Instant now = Instant.now();
        String previousStatus = booking.getStatus();
        long paidVnd = booking.getPricing() != null ? booking.getPricing().getPaidVnd() : 0L;
        boolean maintenanceFullRefund = isPrivilegedRole(actorRole) && request != null
                && "MAINTENANCE_FULL_REFUND".equals(request.getReason());
        int refundPercent = maintenanceFullRefund ? 100 : BookingStatus.CONFIRMED.name().equals(previousStatus)
                ? calculateRefundPercent(booking.getPolicySnapshot(), booking.getStartAt(), now)
                : 0;
        long refundVnd = Math.round(paidVnd * (refundPercent / 100.0));

        LocalDate bookingDate = LocalDate.parse(booking.getBookingDate());
        List<String> slots = booking.getSlotStarts() != null ? booking.getSlotStarts() : Collections.emptyList();

        // 1. Giải phóng khung giờ trên Cassandra bằng LWT (trên toàn bộ sân ghép + sân con nếu có)
        if (BookingStatus.CONFIRMED.name().equals(previousStatus)) {
            List<String> lockCourtIds = resolveBookingLockCourtIds(booking);
            for (String lockedCourtId : lockCourtIds) {
                for (String slotStr : slots) {
                    slotStateDao.releaseBookedSlot(lockedCourtId, bookingDate,
                            LocalTime.parse(slotStr, HH_MM), booking.getId());
                }
            }
        }

        // 2. Ghi giao dịch hoàn tiền nếu refundVnd > 0
        if (refundVnd > 0) {
            String refundId = IdGenerator.nextId("01JREF");
            recordDualPayment(booking, bookingDate, refundId, "REFUND", "TRANSFER",
                    refundVnd, "SUCCESS", "CANCEL-" + booking.getCode(),
                    isPrivilegedRole(actorRole) ? actorId : null, now);
        }

        // 3. Cập nhật MongoDB bookings sang CANCELED
        String reason = (request != null && request.getReason() != null && !request.getReason().isBlank())
                ? request.getReason().trim() : "Khách hàng hủy đơn";
        BookingDocument.CancelInfo cancelInfo = new BookingDocument.CancelInfo();
        cancelInfo.setAt(now);
        cancelInfo.setBy(actorId);
        cancelInfo.setRefundVnd(refundVnd);
        cancelInfo.setReason(reason);

        booking.setStatus(BookingStatus.CANCELED.name());
        booking.setCancel(cancelInfo);
        booking.setVersion(booking.getVersion() + 1);
        booking.setUpdatedAt(now);
        bookingRepo.save(booking);

        // 4. Cập nhật Cassandra history/event, gỡ khỏi hàng đợi No-Show & xóa cache lịch
        updateHistoryStatusSafe(booking, BookingStatus.CANCELED.name());
        appendEventSafe(booking.getId(), "BOOKING_CANCELED", actorId, previousStatus,
                BookingStatus.CANCELED.name(),
                Map.of("refundPercent", String.valueOf(refundPercent),
                        "refundVnd", String.valueOf(refundVnd),
                        "reason", reason));
        recordAuditSafe(actorId, actorRole, "BOOKING_CANCEL", "BOOKING", booking.getId(),
                "Hủy đơn " + booking.getCode() + " (hoàn " + refundPercent + "% = " + refundVnd + "đ): " + reason);

        removeFromNoShowQueueSafe(booking.getId());
        evictScheduleCache(booking.getFacilityId(), bookingDate);

        // 5. Phát sự kiện BookingCanceled & SlotReleased vào Redis Stream + SSE + thông báo Waitlist (UC13)
        Map<String, String> cancelPayload = new LinkedHashMap<>();
        cancelPayload.put("bookingId", booking.getId());
        cancelPayload.put("facilityId", booking.getFacilityId());
        cancelPayload.put("courtId", booking.getCourtId());
        cancelPayload.put("sportCode", booking.getSportCode());
        cancelPayload.put("userId", booking.getUserId());
        cancelPayload.put("day", booking.getBookingDate());
        cancelPayload.put("slotStarts", String.join(",", slots));
        cancelPayload.put("slotCount", String.valueOf(slots.size()));
        cancelPayload.put("refundVnd", String.valueOf(refundVnd));
        cancelPayload.put("countedBooking", String.valueOf(BookingStatus.CONFIRMED.name().equals(previousStatus)));
        streamPublisher.publishEvent("BookingCanceled", cancelPayload);

        if (BookingStatus.CONFIRMED.name().equals(previousStatus) && !slots.isEmpty()) {
            streamPublisher.publishEvent("SlotReleased", Map.of(
                    "facilityId", booking.getFacilityId(),
                    "courtId", booking.getCourtId(),
                    "day", booking.getBookingDate(),
                    "slotStarts", String.join(",", slots)
            ));

            List<String> affectedReleaseCourts = resolveSseAffectedCourtIds(resolveBookingLockCourtIds(booking));
            for (String affectedCourtId : affectedReleaseCourts) {
                sseHub.broadcastScheduleUpdate(booking.getFacilityId(), Map.of(
                        "type", "SLOT_RELEASED",
                        "facilityId", booking.getFacilityId(),
                        "courtId", affectedCourtId,
                        "bookingDate", booking.getBookingDate(),
                        "slotStarts", slots,
                        "status", "FREE",
                        "bookingId", booking.getId()
                ));
            }

            notifyWaitlistForReleasedSlots(booking.getFacilityId(), booking.getCourtId(), booking.getBookingDate(), slots);
        }

        return new CancelBookingResponse(
                booking.getId(), booking.getCode(), booking.getStatus(),
                refundPercent, refundVnd, paidVnd, slots, now
        );
    }

    @Override
    public BookingResponse rescheduleBooking(String bookingId, RescheduleBookingRequest request,
                                             String actorId, String actorRole) {
        if (request == null || request.getNewBookingDate() == null
                || request.getNewSlotStarts() == null || request.getNewSlotStarts().isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Thiếu thông tin ngày mới hoặc khung giờ mới để đổi lịch");
        }

        BookingDocument oldBooking = bookingRepo.findById(bookingId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy đơn đặt sân: " + bookingId));

        if (!isPrivilegedRole(actorRole) && !actorId.equals(oldBooking.getUserId())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền đổi lịch cho đơn này");
        }
        if (!BookingStatus.CONFIRMED.name().equals(oldBooking.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Chỉ có thể đổi lịch cho đơn ở trạng thái CONFIRMED");
        }

        List<String> newSlots = normalizeAndValidateSlots(request.getNewSlotStarts());
        LocalDate newDate = request.getNewBookingDate();
        Instant now = Instant.now();
        validateOnlineBookingTime(newDate, newSlots, now);

        String targetCourtId = (request.getNewCourtId() != null && !request.getNewCourtId().isBlank())
                ? request.getNewCourtId().trim() : oldBooking.getCourtId();
        CourtDocument newCourt = requireActiveCourt(targetCourtId);
        FacilityHours hours = resolveFacilityHours(newCourt.getFacilityId());
        validateSlotsWithinHours(newSlots, hours);

        int depositPercent = (oldBooking.getPolicySnapshot() != null && oldBooking.getPolicySnapshot().getDepositPercent() > 0)
                ? oldBooking.getPolicySnapshot().getDepositPercent() : DEFAULT_DEPOSIT_PERCENT;
        if (!isPrivilegedRole(actorRole)) {
            UserDocument customer = userRepo.findById(oldBooking.getUserId()).orElse(null);
            if (customer != null && customer.getBookingRestriction() != null
                    && customer.getBookingRestriction().isActive()
                    && customer.getBookingRestriction().isRequirePrepay()) {
                depositPercent = 100;
            }
        }

        BookingDocument.Pricing newPricing = calculatePricing(newCourt, newDate, newSlots, hours.slotMinutes(), depositPercent, now);
        long carriedPaidVnd = oldBooking.getPricing() != null ? oldBooking.getPricing().getPaidVnd() : 0L;
        long requiredExtraDepositVnd = Math.max(0L, newPricing.getDepositVnd() - carriedPaidVnd);
        long maxAdditionalVnd = Math.max(0L, newPricing.getTotalVnd() - carriedPaidVnd);
        long requestedExtraPaid = request.getAdditionalPaidVnd() != null ? request.getAdditionalPaidVnd() : 0L;
        if (requestedExtraPaid < 0L) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Số tiền cọc đóng thêm không hợp lệ");
        }
        if (!isPrivilegedRole(actorRole)) {
            if (requiredExtraDepositVnd > 0L && requestedExtraPaid < requiredExtraDepositVnd) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Khung giờ mới có tổng tiền " + newPricing.getTotalVnd() + "đ, yêu cầu cọc tối thiểu "
                                + depositPercent + "% (" + newPricing.getDepositVnd() + "đ). Bạn đã thanh toán "
                                + carriedPaidVnd + "đ, cần đóng thêm tối thiểu " + requiredExtraDepositVnd
                                + "đ trước khi xác nhận đổi lịch.");
            }
            if (requestedExtraPaid > maxAdditionalVnd) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Số tiền đóng thêm (" + requestedExtraPaid + "đ) vượt quá phần còn lại của đơn mới ("
                                + maxAdditionalVnd + "đ)");
            }
        }
        long effectiveExtraPaidVnd = Math.min(requestedExtraPaid, maxAdditionalVnd);
        newPricing.setPaidVnd(carriedPaidVnd + effectiveExtraPaidVnd);

        LocalDate oldDate = LocalDate.parse(oldBooking.getBookingDate());
        List<String> oldSlots = oldBooking.getSlotStarts() != null ? oldBooking.getSlotStarts() : Collections.emptyList();
        if (targetCourtId.equals(oldBooking.getCourtId())
                && newDate.equals(oldDate)
                && new HashSet<>(newSlots).equals(new HashSet<>(oldSlots))) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Lịch mới đang trùng hoàn toàn với lịch hiện tại; vui lòng chọn sân, ngày hoặc khung giờ khác");
        }

        String newBookingId = IdGenerator.nextId("01JB");
        String newBookingCode = IdGenerator.nextBookingCode(newDate);

        // 1. Kiểm tra xung đột (bỏ qua chính khung cũ của oldBooking để hỗ trợ dời giờ trùng một phần / tăng thời lượng)
        List<String> newLockCourtIds = resolveLockCourtIds(newCourt);
        List<String> newConflictCourtIds = resolveConflictCheckCourtIds(newCourt);
        List<String> oldLockedCourts = resolveBookingLockCourtIds(oldBooking);
        ensureSlotsNotOccupiedInCassandra(newConflictCourtIds, newDate, newSlots, oldBooking.getId());
        ensureSlotsNotOccupiedInMongo(newConflictCourtIds, newDate.toString(), newSlots, oldBooking.getId());
        ensureSlotsNotBlockedByProgram(newConflictCourtIds, newDate, newSlots);
        ensureSlotsNotHeldInRedis(newConflictCourtIds, newDate.toString(), newSlots);

        boolean sameDay = newDate.equals(oldDate);
        Set<String> oldOwnedPairs = new HashSet<>();
        if (sameDay) {
            for (String oldCid : oldLockedCourts) {
                for (String s : oldSlots) {
                    if (s != null && !s.isBlank()) oldOwnedPairs.add(oldCid + "|" + s.trim());
                }
            }
        }
        Set<String> newTargetPairs = new HashSet<>();
        List<Map.Entry<String, LocalTime>> pairsToClaim = new ArrayList<>();
        List<Map.Entry<String, LocalTime>> pairsToTransfer = new ArrayList<>();
        for (String cid : newLockCourtIds) {
            for (String slotStr : newSlots) {
                String key = cid + "|" + slotStr;
                newTargetPairs.add(key);
                LocalTime slotTime = LocalTime.parse(slotStr, HH_MM);
                if (oldOwnedPairs.contains(key)) {
                    pairsToTransfer.add(Map.entry(cid, slotTime));
                } else {
                    pairsToClaim.add(Map.entry(cid, slotTime));
                }
            }
        }

        boolean claimed = claimAndTransferRescheduleSlotsOrRollback(
                newDate, pairsToClaim, pairsToTransfer, oldBooking.getId(), newBookingId, oldBooking.getUserId());
        if (!claimed) {
            throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                    "Khung giờ mới đã có người đặt hoặc đang bảo trì; đơn cũ của bạn vẫn được giữ nguyên");
        }

        // 2. Chỉ giải phóng những (sân, khung) cũ KHÔNG còn nằm trong đơn mới
        List<String> releasedPrimarySlots = new ArrayList<>();
        for (String oldLockedCourt : oldLockedCourts) {
            for (String slotStr : oldSlots) {
                if (slotStr == null || slotStr.isBlank()) continue;
                String trimmed = slotStr.trim();
                boolean keptOnSameCourtDay = sameDay && newTargetPairs.contains(oldLockedCourt + "|" + trimmed);
                if (!keptOnSameCourtDay) {
                    slotStateDao.releaseBookedSlot(oldLockedCourt, oldDate,
                            LocalTime.parse(trimmed, HH_MM), oldBooking.getId());
                    if (oldLockedCourt.equals(oldBooking.getCourtId()) && !releasedPrimarySlots.contains(trimmed)) {
                        releasedPrimarySlots.add(trimmed);
                    }
                }
            }
        }

        // 3. Tạo đơn mới CONFIRMED (giữ policySnapshot & cộng thêm tiền cọc đóng bổ sung nếu có) và đóng đơn cũ
        BookingDocument newBooking = buildBookingDocument(
                newBookingId, newBookingCode, newCourt, oldBooking.getUserId(), actorId,
                oldBooking.getSource(), newDate, newSlots, hours.slotMinutes(),
                oldBooking.getPlayers(), BookingStatus.CONFIRMED.name(),
                newPricing, oldBooking.getPolicySnapshot(), null,
                request.getReason() != null ? request.getReason() : oldBooking.getNote(), now
        );
        if (newLockCourtIds.size() > 1) {
            newBooking.setLockedCourtIds(newLockCourtIds);
        }
        newBooking.setRescheduledFrom(oldBooking.getId());
        bookingRepo.save(newBooking);

        if (effectiveExtraPaidVnd > 0L) {
            String extraMethod = normalizePaymentMethod(request.getPaymentMethod(), "TRANSFER");
            String extraPaymentId = IdGenerator.nextId("01JPAY");
            String extraRef = (request.getPaymentRef() != null && !request.getPaymentRef().isBlank())
                    ? request.getPaymentRef().trim()
                    : "RESCHED-" + newBookingCode;
            recordDualPayment(newBooking, newDate, extraPaymentId, "DEPOSIT", extraMethod,
                    effectiveExtraPaidVnd, "SUCCESS", extraRef,
                    isPrivilegedRole(actorRole) ? actorId : null, now);
        }

        BookingDocument.CancelInfo cancelInfo = new BookingDocument.CancelInfo();
        cancelInfo.setAt(now);
        cancelInfo.setBy(actorId);
        cancelInfo.setRefundVnd(0L);
        cancelInfo.setReason("Đổi lịch sang đơn mới " + newBookingCode);
        oldBooking.setStatus(BookingStatus.CANCELED.name());
        oldBooking.setCancel(cancelInfo);
        oldBooking.setVersion(oldBooking.getVersion() + 1);
        oldBooking.setUpdatedAt(now);
        bookingRepo.save(oldBooking);

        // 4. Cập nhật history/event/cache/No-Show/Stream/SSE & thông báo Waitlist cho khung cũ
        updateHistoryStatusSafe(oldBooking, BookingStatus.CANCELED.name());
        appendEventSafe(oldBooking.getId(), "BOOKING_RESCHEDULED", actorId,
                BookingStatus.CONFIRMED.name(), BookingStatus.CANCELED.name(),
                Map.of("newBookingId", newBookingId,
                        "newBookingCode", newBookingCode,
                        "additionalPaidVnd", String.valueOf(effectiveExtraPaidVnd)));
        removeFromNoShowQueueSafe(oldBooking.getId());
        evictScheduleCache(oldBooking.getFacilityId(), oldDate);

        if (!releasedPrimarySlots.isEmpty()) {
            streamPublisher.publishEvent("SlotReleased", Map.of(
                    "facilityId", oldBooking.getFacilityId(),
                    "courtId", oldBooking.getCourtId(),
                    "day", oldBooking.getBookingDate(),
                    "slotStarts", String.join(",", releasedPrimarySlots)
            ));
            for (String affectedOldCourt : resolveSseAffectedCourtIds(oldLockedCourts)) {
                sseHub.broadcastScheduleUpdate(oldBooking.getFacilityId(), Map.of(
                        "type", "SLOT_RELEASED",
                        "facilityId", oldBooking.getFacilityId(),
                        "courtId", affectedOldCourt,
                        "bookingDate", oldBooking.getBookingDate(),
                        "slotStarts", releasedPrimarySlots,
                        "status", "FREE",
                        "bookingId", oldBooking.getId()
                ));
            }
            notifyWaitlistForReleasedSlots(oldBooking.getFacilityId(), oldBooking.getCourtId(),
                    oldBooking.getBookingDate(), releasedPrimarySlots);
        }

        finalizeConfirmedBookingSideEffects(newBooking, newDate, null, actorId, effectiveExtraPaidVnd);
        return BookingResponse.from(newBooking);
    }

    @Override
    public WaitlistResponse joinWaitlist(String courtId, WaitlistRequest request, String userId) {
        if (request == null || request.getBookingDate() == null
                || request.getSlotStart() == null || request.getSlotStart().isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Thiếu thông tin ngày (bookingDate) hoặc khung giờ (slotStart)");
        }

        List<String> normalized = normalizeAndValidateSlots(List.of(request.getSlotStart()));
        validateOnlineBookingTime(request.getBookingDate(), normalized, Instant.now());
        requireActiveCourt(courtId);
        String slotStr = normalized.get(0);
        String dayStr = request.getBookingDate().toString();

        String waitlistKey = RedisKeys.waitlist(courtId, dayStr, slotStr);
        long score = System.currentTimeMillis();

        // Thêm vào Redis ZSET theo thứ tự ưu tiên FIFO (score = epochMillis)
        redisTemplate.opsForZSet().addIfAbsent(waitlistKey, userId, score);
        redisTemplate.expire(waitlistKey, Duration.ofDays(7));

        Long rank = redisTemplate.opsForZSet().rank(waitlistKey, userId);
        Long total = redisTemplate.opsForZSet().zCard(waitlistKey);
        long position = rank != null ? rank + 1 : 1L;
        long totalWaiting = total != null ? total : position;

        return new WaitlistResponse(courtId, dayStr, slotStr, userId, position, totalWaiting);
    }

    @Override
    public BookingResponse checkInBooking(String bookingId, CheckInRequest request,
                                          String staffId, String staffRole) {
        if (!isPrivilegedRole(staffRole)) {
            throw new AppException(ErrorCode.FORBIDDEN,
                    "Chỉ nhân viên hoặc chủ sân mới có quyền check-in tại quầy POS");
        }

        BookingDocument booking = bookingRepo.findById(bookingId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy đơn đặt sân: " + bookingId));

        if (!BookingStatus.CONFIRMED.name().equals(booking.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Chỉ có thể check-in đơn ở trạng thái CONFIRMED (hiện tại: " + booking.getStatus() + ")");
        }

        Instant now = Instant.now();
        if (booking.getEndAt() != null && !now.isBefore(booking.getEndAt())) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Khung giờ đặt sân đã kết thúc lúc " + VN_DATE_TIME.format(booking.getEndAt())
                            + ", không thể check-in vào sân. Vui lòng đánh dấu Không đến (No-Show).");
        }
        if (booking.getStartAt() != null) {
            Instant checkInOpenAt = booking.getStartAt().minus(Duration.ofMinutes(CHECKIN_EARLY_MINUTES));
            if (now.isBefore(checkInOpenAt)) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Chưa đến giờ nhận sân (mở check-in trước giờ chơi " + CHECKIN_EARLY_MINUTES
                                + " phút, từ " + VN_DATE_TIME.format(checkInOpenAt) + ").");
            }
        }
        boolean collectRemaining = request == null || request.isCollectRemaining();
        long remaining = booking.getPricing() != null
                ? Math.max(0L, booking.getPricing().getTotalVnd() - booking.getPricing().getPaidVnd())
                : 0L;

        long amountToCollect = 0L;
        if (request != null && request.getPaidVnd() != null && request.getPaidVnd() > 0) {
            amountToCollect = request.getPaidVnd();
        } else if (collectRemaining && remaining > 0) {
            amountToCollect = remaining;
        }

        if (amountToCollect > 0) {
            String method = normalizePaymentMethod(request != null ? request.getPaymentMethod() : null, "CASH");
            String paymentId = IdGenerator.nextId("01JPAY");
            LocalDate bookingDate = LocalDate.parse(booking.getBookingDate());
            recordDualPayment(booking, bookingDate, paymentId, "BALANCE", method,
                    amountToCollect, "SUCCESS", "CHECKIN-" + booking.getCode(), staffId, now);
            if (booking.getPricing() != null) {
                booking.getPricing().setPaidVnd(booking.getPricing().getPaidVnd() + amountToCollect);
            }
        }

        booking.setStatus(BookingStatus.CHECKED_IN.name());
        booking.setCheckedInAt(now);
        if (request != null && request.getNote() != null && !request.getNote().isBlank()) {
            booking.setNote(request.getNote().trim());
        }
        booking.setVersion(booking.getVersion() + 1);
        booking.setUpdatedAt(now);
        bookingRepo.save(booking);

        // Cập nhật Cassandra history, ghi sự kiện CHECKED_IN và gỡ khỏi hàng đợi No-Show (sb:q:noshow)
        updateHistoryStatusSafe(booking, BookingStatus.CHECKED_IN.name());
        appendEventSafe(booking.getId(), "CHECKED_IN", staffId,
                BookingStatus.CONFIRMED.name(), BookingStatus.CHECKED_IN.name(),
                Map.of("collectedVnd", String.valueOf(amountToCollect)));
        removeFromNoShowQueueSafe(booking.getId());

        // Đẩy SSE realtime để lưới lịch sân chuyển ngay các khung giờ sang trạng thái Đang chơi (PLAYING)
        if (booking.getFacilityId() != null && booking.getCourtId() != null
                && booking.getBookingDate() != null
                && booking.getSlotStarts() != null && !booking.getSlotStarts().isEmpty()) {
            for (String affectedCourtId : resolveSseAffectedCourtIds(resolveBookingLockCourtIds(booking))) {
                sseHub.broadcastScheduleUpdate(booking.getFacilityId(), Map.of(
                        "type", "SLOT_PLAYING",
                        "facilityId", booking.getFacilityId(),
                        "courtId", affectedCourtId,
                        "bookingDate", booking.getBookingDate(),
                        "slotStarts", booking.getSlotStarts(),
                        "status", "PLAYING",
                        "bookingId", booking.getId()
                ));
            }
        }

        return BookingResponse.from(booking);
    }

    int calculateRefundPercent(BookingDocument.PolicySnapshot snapshot, Instant startAt, Instant now) {
        if (snapshot == null || snapshot.getCancelTiers() == null || snapshot.getCancelTiers().isEmpty()
                || startAt == null) {
            return 0;
        }
        long hoursBeforeStart = Duration.between(now, startAt).toHours();
        if (now.isAfter(startAt)) {
            return 0;
        }
        List<PolicyDocument.CancelTier> sorted = new ArrayList<>(snapshot.getCancelTiers());
        sorted.sort(Comparator.comparingInt(PolicyDocument.CancelTier::getBeforeHours).reversed());
        for (PolicyDocument.CancelTier tier : sorted) {
            if (hoursBeforeStart >= tier.getBeforeHours()) {
                return Math.max(0, Math.min(100, tier.getRefundPercent()));
            }
        }
        return 0;
    }

    private void notifyWaitlistForReleasedSlots(String facilityId, String courtId,
                                                String dayStr, List<String> releasedSlots) {
        for (String slotStr : releasedSlots) {
            String waitlistKey = RedisKeys.waitlist(courtId, dayStr, slotStr);
            try {
                ZSetOperations.TypedTuple<String> next = redisTemplate.opsForZSet().popMin(waitlistKey);
                if (next != null && next.getValue() != null && !next.getValue().isBlank()) {
                    String nextUserId = next.getValue();
                    NotificationDocument noti = new NotificationDocument();
                    noti.setId(IdGenerator.nextId("01JN"));
                    noti.setUserId(nextUserId);
                    noti.setType("WAITLIST_SLOT_FREE");
                    noti.setTitle("Khung giờ " + slotStr + " ngày " + dayStr + " tại sân " + courtId + " vừa trống!");
                    noti.setRefs(Map.of(
                            "facilityId", facilityId,
                            "courtId", courtId,
                            "bookingDate", dayStr,
                            "slotStart", slotStr
                    ));
                    noti.setCreatedAt(Instant.now());
                    notificationRepo.save(noti);

                    sseHub.sendToUser(nextUserId, "waitlist-available", Map.of(
                            "notificationId", noti.getId(),
                            "facilityId", facilityId,
                            "courtId", courtId,
                            "bookingDate", dayStr,
                            "slotStart", slotStr,
                            "title", noti.getTitle()
                    ));
                }
            } catch (Exception e) {
                log.warn("Không thể gọi danh sách chờ Redis [{}]: {}", waitlistKey, e.getMessage());
            }
        }
    }

    private void updateHistoryStatusSafe(BookingDocument booking, String newStatus) {
        try {
            if (booking.getUserId() != null && booking.getStartAt() != null) {
                bookingHistoryDao.updateStatus(booking.getUserId(), booking.getStartAt(), booking.getId(), newStatus);
            }
        } catch (Exception e) {
            log.warn("Không thể cập nhật trạng thái booking_history_by_user cho đơn [{}]: {}",
                    booking.getId(), e.getMessage());
        }
    }

    private void removeFromNoShowQueueSafe(String bookingId) {
        try {
            redisTemplate.opsForZSet().remove(RedisKeys.QUEUE_NOSHOW, bookingId);
        } catch (Exception e) {
            log.warn("Không thể gỡ đơn [{}] khỏi sb:q:noshow: {}", bookingId, e.getMessage());
        }
    }

    @Override
    public List<BookingResponse> getMyBookings(String userId) {
        return bookingRepo.findByUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(booking -> !isUnconfirmedHoldRecord(booking))
                .map(BookingResponse::from)
                .toList();
    }

    /**
     * Phiên giữ chỗ tạm (HELD), hết hạn giữ chỗ (EXPIRED) hoặc hủy giữ chỗ khi chưa từng xác nhận đặt sân
     * không được tính là đơn đặt sân trong "Đơn đặt của tôi".
     */
    private boolean isUnconfirmedHoldRecord(BookingDocument booking) {
        if (booking == null) {
            return true;
        }
        String status = booking.getStatus();
        if (BookingStatus.HELD.name().equals(status) || BookingStatus.EXPIRED.name().equals(status)) {
            return true;
        }
        if (BookingStatus.CANCELED.name().equals(status)) {
            if (booking.getCancel() != null
                    && "Người dùng hủy phiên giữ chỗ".equals(booking.getCancel().getReason())) {
                return true;
            }
            long paidVnd = booking.getPricing() != null ? booking.getPricing().getPaidVnd() : 0L;
            if (booking.getHoldExpiresAt() != null
                    && paidVnd <= 0L
                    && !"COUNTER".equalsIgnoreCase(booking.getSource())) {
                return true;
            }
        }
        return false;
    }

    @Override
    public BookingResponse getBookingDetail(String bookingId, String userId, String role) {
        BookingDocument booking = bookingRepo.findById(bookingId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy đơn đặt sân: " + bookingId));
        if (!isPrivilegedRole(role) && !userId.equals(booking.getUserId())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền xem đơn đặt sân này");
        }
        return BookingResponse.from(booking);
    }

    @Override
    public void evictScheduleCache(String facilityId, LocalDate day) {
        if (facilityId == null || day == null) {
            return;
        }
        String cacheKey = RedisKeys.cacheSchedule(facilityId, day.toString());
        try {
            redisTemplate.delete(cacheKey);
        } catch (Exception e) {
            log.warn("Không thể xóa cache lịch Redis [{}]: {}", cacheKey, e.getMessage());
        }
    }

    /**
     * Chốt tất cả các khung giờ bằng Cassandra LWT (IF NOT EXISTS).
     * Nếu bất kỳ khung giờ nào thất bại, tự động hoàn tác các khung đã chốt trước đó.
     */
    boolean claimSlotsAtomicallyOrRollback(String courtId, LocalDate bookingDate,
                                           List<String> sortedSlots, String bookingId, String userId) {
        List<LocalTime> claimedSlots = new ArrayList<>();
        for (String slotStr : sortedSlots) {
            LocalTime slotTime = LocalTime.parse(slotStr, HH_MM);
            boolean applied = slotStateDao.tryClaimSlot(courtId, bookingDate, slotTime, bookingId, userId);
            if (!applied) {
                for (LocalTime prev : claimedSlots) {
                    try {
                        slotStateDao.releaseBookedSlot(courtId, bookingDate, prev, bookingId);
                    } catch (Exception ex) {
                        log.error("Lỗi hoàn tác LWT khung [{}] của đơn [{}]: {}", prev, bookingId, ex.getMessage());
                    }
                }
                return false;
            }
            claimedSlots.add(slotTime);
        }
        return true;
    }

    private void finalizeConfirmedBookingSideEffects(BookingDocument booking, LocalDate bookingDate,
                                                     String holdId, String actorId, long paidNowVnd) {
        // 1. Ghi bảng lịch sử Q2 trên Cassandra (booking_history_by_user)
        try {
            BookingHistoryByUser history = new BookingHistoryByUser();
            history.setUserId(booking.getUserId());
            history.setStartAt(booking.getStartAt());
            history.setBookingId(booking.getId());
            history.setFacilityId(booking.getFacilityId());
            history.setCourtId(booking.getCourtId());
            history.setSportCode(booking.getSportCode());
            history.setSlotCount(booking.getSlotStarts() != null ? booking.getSlotStarts().size() : 0);
            history.setTotalVnd(booking.getPricing() != null ? booking.getPricing().getTotalVnd() : 0L);
            history.setStatus(booking.getStatus());
            bookingHistoryDao.save(history);
        } catch (Exception e) {
            log.warn("Không thể ghi booking_history_by_user cho đơn [{}]: {}", booking.getId(), e.getMessage());
        }

        // 2. Ghi sự kiện Q3 (booking_events_by_booking) & Audit Log Cassandra (UC26)
        appendEventSafe(booking.getId(), "BOOKING_CONFIRMED", actorId,
                holdId != null ? BookingStatus.HELD.name() : null,
                BookingStatus.CONFIRMED.name(),
                Map.of("source", booking.getSource(), "paidVnd", String.valueOf(paidNowVnd)));
        String actorRole = "COUNTER".equalsIgnoreCase(booking.getSource()) ? "STAFF" : "CUSTOMER";
        recordAuditSafe(actorId, actorRole, "BOOKING_CREATE", "BOOKING", booking.getId(),
                "Đặt sân " + booking.getCourtId() + " ngày " + booking.getBookingDate()
                        + " (" + String.join(",", booking.getSlotStarts() != null ? booking.getSlotStarts() : List.of()) + ")");

        // 3. Giải phóng khóa hold Redis (nếu có) & xóa cache lịch sân
        if (holdId != null && !holdId.isBlank()) {
            safeReleaseRedisHold(resolveBookingLockCourtIds(booking), booking.getBookingDate(), booking.getSlotStarts(), holdId);
        }
        evictScheduleCache(booking.getFacilityId(), bookingDate);

        // 4. Đẩy hạn No-Show vào Redis ZSET sb:q:noshow (startAt + graceMinutes)
        try {
            int graceMinutes = (booking.getPolicySnapshot() != null && booking.getPolicySnapshot().getGraceMinutes() > 0)
                    ? booking.getPolicySnapshot().getGraceMinutes()
                    : DEFAULT_GRACE_MINUTES;
            if (booking.getStartAt() != null) {
                long noShowEpoch = booking.getStartAt().plusSeconds(graceMinutes * 60L).getEpochSecond();
                redisTemplate.opsForZSet().add(RedisKeys.QUEUE_NOSHOW, booking.getId(), noShowEpoch);
            }
        } catch (Exception e) {
            log.warn("Không thể đẩy đơn [{}] vào hàng đợi sb:q:noshow: {}", booking.getId(), e.getMessage());
        }

        // 5. Phát sự kiện BookingConfirmed vào Redis Stream sb:stream:events (cho cg-neo4j, cg-stats, cg-cache)
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("bookingId", booking.getId());
        payload.put("bookingCode", booking.getCode());
        payload.put("facilityId", booking.getFacilityId());
        payload.put("courtId", booking.getCourtId());
        payload.put("sportCode", booking.getSportCode());
        payload.put("userId", booking.getUserId());
        payload.put("day", booking.getBookingDate());
        payload.put("slotStarts", String.join(",", booking.getSlotStarts()));
        payload.put("slotCount", String.valueOf(booking.getSlotStarts().size()));
        payload.put("totalVnd", String.valueOf(booking.getPricing() != null ? booking.getPricing().getTotalVnd() : 0L));
        payload.put("paidVnd", String.valueOf(paidNowVnd));
        streamPublisher.publishEvent("BookingConfirmed", payload);

        // 6. Phát SSE realtime đổi màu ô sang BOOKED cho toàn bộ sân bị ảnh hưởng (sân ghép + sân con)
        for (String affectedCourtId : resolveSseAffectedCourtIds(resolveBookingLockCourtIds(booking))) {
            sseHub.broadcastScheduleUpdate(booking.getFacilityId(), Map.of(
                    "type", "SLOT_BOOKED",
                    "facilityId", booking.getFacilityId(),
                    "courtId", affectedCourtId,
                    "bookingDate", booking.getBookingDate(),
                    "slotStarts", booking.getSlotStarts(),
                    "status", "BOOKED",
                    "bookingId", booking.getId()
            ));
        }
    }

    private void recordDualPayment(BookingDocument booking, LocalDate bookingDate, String paymentId,
                                   String type, String method, long amountVnd, String status,
                                   String refCode, String staffId, Instant paidAt) {
        PaymentByBooking byBooking = new PaymentByBooking();
        byBooking.setBookingId(booking.getId());
        byBooking.setPaidAt(paidAt);
        byBooking.setPaymentId(paymentId);
        byBooking.setType(type);
        byBooking.setMethod(method);
        byBooking.setAmountVnd(amountVnd);
        byBooking.setStatus(status);
        byBooking.setRefCode(refCode);
        byBooking.setStaffId(staffId);

        PaymentByFacilityDay byFacilityDay = new PaymentByFacilityDay();
        byFacilityDay.setFacilityId(booking.getFacilityId());
        byFacilityDay.setDay(bookingDate);
        byFacilityDay.setPaidAt(paidAt);
        byFacilityDay.setPaymentId(paymentId);
        byFacilityDay.setBookingId(booking.getId());
        byFacilityDay.setType(type);
        byFacilityDay.setMethod(method);
        byFacilityDay.setAmountVnd(amountVnd);
        byFacilityDay.setStatus(status);

        paymentDao.saveDual(byBooking, byFacilityDay);
        String payActor = (staffId != null && !staffId.isBlank()) ? staffId : booking.getUserId();
        String payRole = (staffId != null && !staffId.isBlank()) ? "STAFF" : "CUSTOMER";
        recordAuditSafe(payActor, payRole, "PAYMENT", "PAYMENT", paymentId,
                type + " " + amountVnd + "đ qua " + method + " cho đơn " + booking.getCode());
    }

    private void recordAuditSafe(String actorId, String actorRole, String eventType,
                                 String entityType, String entityId, String detail) {
        if (auditService == null) {
            return;
        }
        try {
            auditService.record(actorId, actorRole, eventType, entityType, entityId, detail, null);
        } catch (Exception e) {
            log.warn("Không thể ghi audit {} cho {}: {}", eventType, entityId, e.getMessage());
        }
    }

    private String resolveOrCreateWalkInCustomer(WalkInBookingRequest request) {
        if (request.getCustomerUserId() != null && !request.getCustomerUserId().isBlank()) {
            return request.getCustomerUserId().trim();
        }
        if (request.getCustomerPhone() != null && !request.getCustomerPhone().isBlank()) {
            String phone = request.getCustomerPhone().trim();
            UserDocument existing = userRepo.findByPhone(phone).orElse(null);
            if (existing != null) {
                return existing.getId();
            }
            UserDocument walkIn = new UserDocument();
            walkIn.setId(IdGenerator.nextId("01JU"));
            walkIn.setRole("CUSTOMER");
            walkIn.setFullName(request.getCustomerName() != null && !request.getCustomerName().isBlank()
                    ? request.getCustomerName().trim() : "Khách vãng lai");
            walkIn.setPhone(phone);
            walkIn.setStatus("ACTIVE");
            walkIn.setWalkIn(true);
            walkIn.setCreatedAt(Instant.now());
            userRepo.save(walkIn);
            return walkIn.getId();
        }

        UserDocument walkIn = new UserDocument();
        walkIn.setId(IdGenerator.nextId("01JU"));
        walkIn.setRole("CUSTOMER");
        walkIn.setFullName(request.getCustomerName() != null && !request.getCustomerName().isBlank()
                ? request.getCustomerName().trim() : "Khách vãng lai");
        walkIn.setStatus("ACTIVE");
        walkIn.setWalkIn(true);
        walkIn.setCreatedAt(Instant.now());
        userRepo.save(walkIn);
        return walkIn.getId();
    }

    private CourtDocument requireActiveCourt(String courtId) {
        CourtDocument court = courtRepo.findById(courtId)
                .orElseThrow(() -> new AppException(
                        ErrorCode.RESOURCE_NOT_FOUND,
                        "Không tìm thấy sân với mã: " + courtId));
        if (!"ACTIVE".equalsIgnoreCase(court.getStatus())) {
            throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                    "Sân hiện đang bảo trì hoặc ngừng hoạt động");
        }
        return court;
    }

    private FacilityHours resolveFacilityHours(String facilityId) {
        FacilityDocument facility = facilityRepo.findById(facilityId).orElse(null);
        LocalTime openTime = DEFAULT_OPEN;
        LocalTime closeTime = DEFAULT_CLOSE;
        int slotMinutes = DEFAULT_SLOT_MINUTES;
        if (facility != null && facility.getHours() != null) {
            openTime = parseTimeOrDefault(facility.getHours().getOpen(), DEFAULT_OPEN);
            closeTime = parseTimeOrDefault(facility.getHours().getClose(), DEFAULT_CLOSE);
            if (facility.getHours().getSlotMinutes() > 0) {
                slotMinutes = facility.getHours().getSlotMinutes();
            }
        }
        return new FacilityHours(openTime, closeTime, slotMinutes);
    }

    private void validateSlotsWithinHours(List<String> normalizedSlots, FacilityHours hours) {
        LocalTime prev = null;
        for (String slotStr : normalizedSlots) {
            LocalTime slotTime = LocalTime.parse(slotStr, HH_MM);
            if (slotTime.getMinute() % hours.slotMinutes() != 0) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Khung giờ " + slotStr + " không khớp với bước " + hours.slotMinutes() + " phút của cơ sở");
            }
            if (slotTime.isBefore(hours.openTime())
                    || slotTime.plusMinutes(hours.slotMinutes()).isAfter(hours.closeTime())) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Khung giờ " + slotStr + " nằm ngoài giờ hoạt động của cơ sở");
            }
            if (hours.slotMinutes() == 30 && prev != null && !prev.plusMinutes(30).equals(slotTime)) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Các khung giờ 30 phút trong cùng một đơn đặt phải liên tiếp nhau");
            }
            prev = slotTime;
        }
        if (hours.slotMinutes() == 30 && normalizedSlots.size() * hours.slotMinutes() < 60) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Thời lượng đặt sân tối thiểu là 60 phút (ít nhất 2 khung 30 phút liên tiếp)");
        }
    }

    /**
     * Chốt khung giờ xuyên nhiều sân (sân ghép 7 người + 3 sân 5 con) theo thứ tự courtId cố định
     * bằng Cassandra LWT. Nếu bất kỳ (sân, khung) nào thất bại, tự động hoàn tác toàn bộ phần đã chốt.
     */
    boolean claimSlotsAcrossCourtsOrRollback(List<String> lockCourtIds, LocalDate bookingDate,
                                             List<String> sortedSlots, String bookingId, String userId) {
        List<Map.Entry<String, LocalTime>> claimed = new ArrayList<>();
        for (String cid : lockCourtIds) {
            for (String slotStr : sortedSlots) {
                LocalTime slotTime = LocalTime.parse(slotStr, HH_MM);
                boolean applied = slotStateDao.tryClaimSlot(cid, bookingDate, slotTime, bookingId, userId);
                if (!applied) {
                    for (Map.Entry<String, LocalTime> prev : claimed) {
                        try {
                            slotStateDao.releaseBookedSlot(prev.getKey(), bookingDate, prev.getValue(), bookingId);
                        } catch (Exception ex) {
                            log.error("Lỗi hoàn tác LWT sân [{}] khung [{}] của đơn [{}]: {}",
                                    prev.getKey(), prev.getValue(), bookingId, ex.getMessage());
                        }
                    }
                    return false;
                }
                claimed.add(Map.entry(cid, slotTime));
            }
        }
        return true;
    }

    private List<String> resolveLockCourtIds(CourtDocument court) {
        if (court == null || court.getId() == null) return List.of();
        if (court.getChildCourtIds() == null || court.getChildCourtIds().isEmpty()) {
            return List.of(court.getId());
        }
        Set<String> sorted = new TreeSet<>();
        sorted.add(court.getId());
        for (String childId : court.getChildCourtIds()) {
            if (childId != null && !childId.isBlank()) {
                sorted.add(childId.trim());
            }
        }
        return new ArrayList<>(sorted);
    }

    private List<String> resolveParentCompositeCourtIds(String courtId) {
        if (courtId == null || courtId.isBlank()) return List.of();
        List<CourtDocument> parents = courtRepo.findByChildCourtIdsContaining(courtId.trim());
        if (parents == null || parents.isEmpty()) return List.of();
        Set<String> sorted = new TreeSet<>();
        for (CourtDocument parent : parents) {
            if (parent != null && parent.getId() != null && !parent.getId().isBlank()
                    && !courtId.equals(parent.getId())) {
                sorted.add(parent.getId().trim());
            }
        }
        return new ArrayList<>(sorted);
    }

    /**
     * Toàn bộ mã sân cần đối chiếu xung đột: gồm sân hiện tại, các sân con (nếu là sân ghép)
     * và các sân ghép cha chứa sân này (nếu là sân con).
     */
    private List<String> resolveConflictCheckCourtIds(CourtDocument court) {
        if (court == null || court.getId() == null) return List.of();
        Set<String> sorted = new TreeSet<>(resolveLockCourtIds(court));
        sorted.addAll(resolveParentCompositeCourtIds(court.getId()));
        return new ArrayList<>(sorted);
    }

    private List<String> resolveSseAffectedCourtIds(List<String> lockCourtIds) {
        if (lockCourtIds == null || lockCourtIds.isEmpty()) return List.of();
        Set<String> sorted = new TreeSet<>();
        for (String cid : lockCourtIds) {
            if (cid == null || cid.isBlank()) continue;
            sorted.add(cid.trim());
            sorted.addAll(resolveParentCompositeCourtIds(cid));
        }
        return new ArrayList<>(sorted);
    }

    private List<String> resolveBookingLockCourtIds(BookingDocument booking) {
        if (booking == null) return List.of();
        if (booking.getLockedCourtIds() != null && !booking.getLockedCourtIds().isEmpty()) {
            return booking.getLockedCourtIds();
        }
        if (booking.getCourtId() == null) return List.of();
        CourtDocument court = courtRepo.findById(booking.getCourtId()).orElse(null);
        return court != null ? resolveLockCourtIds(court) : List.of(booking.getCourtId());
    }

    private boolean hasOccupiedSlotsInCassandra(List<String> courtIds, LocalDate bookingDate, List<String> slots) {
        if (courtIds == null || courtIds.isEmpty() || slots == null || slots.isEmpty()) return false;
        Set<String> occupiedSlots = new HashSet<>();
        for (String cid : courtIds) {
            List<SlotStateByCourtDay> occupiedList = slotStateDao.findOccupiedSlots(cid, bookingDate);
            if (occupiedList == null) continue;
            for (SlotStateByCourtDay row : occupiedList) {
                if (row.getSlotStart() != null) {
                    occupiedSlots.add(row.getSlotStart().format(HH_MM));
                }
            }
        }
        for (String slotStr : slots) {
            if (occupiedSlots.contains(slotStr)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Chốt các khung giờ mới phát sinh (tryClaimSlot) và chuyển quyền sở hữu các khung trùng với đơn cũ (transferBookedSlot)
     * bằng Cassandra LWT; nếu bất kỳ bước nào thất bại sẽ tự động hoàn tác để giữ nguyên đơn cũ.
     */
    private boolean claimAndTransferRescheduleSlotsOrRollback(
            LocalDate newDate,
            List<Map.Entry<String, LocalTime>> pairsToClaim,
            List<Map.Entry<String, LocalTime>> pairsToTransfer,
            String oldBookingId,
            String newBookingId,
            String userId) {
        List<Map.Entry<String, LocalTime>> claimedNew = new ArrayList<>();
        List<Map.Entry<String, LocalTime>> transferred = new ArrayList<>();

        for (Map.Entry<String, LocalTime> pair : pairsToClaim) {
            boolean applied = slotStateDao.tryClaimSlot(pair.getKey(), newDate, pair.getValue(), newBookingId, userId);
            if (!applied) {
                rollbackClaimedAndTransferred(newDate, claimedNew, transferred, oldBookingId, newBookingId, userId);
                return false;
            }
            claimedNew.add(pair);
        }

        for (Map.Entry<String, LocalTime> pair : pairsToTransfer) {
            boolean moved = slotStateDao.transferBookedSlot(
                    pair.getKey(), newDate, pair.getValue(), oldBookingId, newBookingId, userId);
            if (moved) {
                transferred.add(pair);
            } else {
                // Phòng trường hợp đơn mẫu cũ chưa có dòng tương ứng trên Cassandra
                boolean fallbackClaimed = slotStateDao.tryClaimSlot(
                        pair.getKey(), newDate, pair.getValue(), newBookingId, userId);
                if (!fallbackClaimed) {
                    rollbackClaimedAndTransferred(newDate, claimedNew, transferred, oldBookingId, newBookingId, userId);
                    return false;
                }
                claimedNew.add(pair);
            }
        }
        return true;
    }

    private void rollbackClaimedAndTransferred(
            LocalDate date,
            List<Map.Entry<String, LocalTime>> claimedNew,
            List<Map.Entry<String, LocalTime>> transferred,
            String oldBookingId,
            String newBookingId,
            String userId) {
        for (Map.Entry<String, LocalTime> pair : transferred) {
            try {
                slotStateDao.transferBookedSlot(pair.getKey(), date, pair.getValue(), newBookingId, oldBookingId, userId);
            } catch (Exception ex) {
                log.error("Lỗi hoàn tác chuyển khung LWT sân [{}] khung [{}] về đơn [{}]: {}",
                        pair.getKey(), pair.getValue(), oldBookingId, ex.getMessage());
            }
        }
        for (Map.Entry<String, LocalTime> pair : claimedNew) {
            try {
                slotStateDao.releaseBookedSlot(pair.getKey(), date, pair.getValue(), newBookingId);
            } catch (Exception ex) {
                log.error("Lỗi hoàn tác LWT sân [{}] khung [{}] của đơn [{}]: {}",
                        pair.getKey(), pair.getValue(), newBookingId, ex.getMessage());
            }
        }
    }

    private void ensureSlotsNotOccupiedInCassandra(List<String> courtIds, LocalDate bookingDate, List<String> slots) {
        ensureSlotsNotOccupiedInCassandra(courtIds, bookingDate, slots, null);
    }

    private void ensureSlotsNotOccupiedInCassandra(List<String> courtIds, LocalDate bookingDate, List<String> slots, String excludeBookingId) {
        Set<String> occupiedSlots = new TreeSet<>();
        for (String cid : courtIds) {
            List<SlotStateByCourtDay> occupiedList = slotStateDao.findOccupiedSlots(cid, bookingDate);
            if (occupiedList == null) continue;
            for (SlotStateByCourtDay row : occupiedList) {
                if (row.getSlotStart() != null) {
                    if (excludeBookingId != null
                            && !"MAINTENANCE".equalsIgnoreCase(row.getStatus())
                            && excludeBookingId.equals(row.getBookingId())) {
                        continue;
                    }
                    occupiedSlots.add(row.getSlotStart().format(HH_MM));
                }
            }
        }
        for (String slotStr : slots) {
            if (occupiedSlots.contains(slotStr)) {
                throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                        courtIds.size() > 1
                                ? "Khung giờ " + slotStr + " không khả dụng do sân ghép hoặc sân con liên quan đã được đặt hoặc bảo trì"
                                : "Khung giờ " + slotStr + " đã có người đặt hoặc đang bảo trì");
            }
        }
    }

    private boolean hasOccupiedSlotsInMongo(List<String> courtIds, String dayStr, List<String> slots, String excludeBookingId) {
        if (courtIds == null || courtIds.isEmpty() || dayStr == null || slots == null || slots.isEmpty()) return false;
        Set<String> requested = new HashSet<>(slots);
        for (String cid : courtIds) {
            List<BookingDocument> bookings = bookingRepo.findByCourtIdAndBookingDate(cid, dayStr);
            if (bookings == null || bookings.isEmpty()) continue;
            for (BookingDocument b : bookings) {
                if (b == null || b.getSlotStarts() == null) continue;
                if (excludeBookingId != null && excludeBookingId.equals(b.getId())) continue;
                if (!BookingStatus.CONFIRMED.name().equals(b.getStatus())
                        && !BookingStatus.CHECKED_IN.name().equals(b.getStatus())) {
                    continue;
                }
                for (String s : b.getSlotStarts()) {
                    if (s != null && requested.contains(s.trim())) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private void ensureSlotsNotOccupiedInMongo(List<String> courtIds, String dayStr, List<String> slots, String excludeBookingId) {
        if (courtIds == null || courtIds.isEmpty() || dayStr == null || slots == null || slots.isEmpty()) return;
        Set<String> requested = new HashSet<>(slots);
        for (String cid : courtIds) {
            List<BookingDocument> bookings = bookingRepo.findByCourtIdAndBookingDate(cid, dayStr);
            if (bookings == null || bookings.isEmpty()) continue;
            for (BookingDocument b : bookings) {
                if (b == null || b.getSlotStarts() == null) continue;
                if (excludeBookingId != null && excludeBookingId.equals(b.getId())) continue;
                if (!BookingStatus.CONFIRMED.name().equals(b.getStatus())
                        && !BookingStatus.CHECKED_IN.name().equals(b.getStatus())) {
                    continue;
                }
                for (String s : b.getSlotStarts()) {
                    if (s != null && requested.contains(s.trim())) {
                        throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                                courtIds.size() > 1
                                        ? "Khung giờ " + s.trim() + " không khả dụng do sân ghép hoặc sân con liên quan đã được đặt"
                                        : "Khung giờ " + s.trim() + " đã có người đặt");
                    }
                }
            }
        }
    }

    private void ensureSlotsNotHeldInRedis(List<String> courtIds, String dayStr, List<String> slots) {
        if (courtIds == null || courtIds.isEmpty() || dayStr == null || slots == null || slots.isEmpty()) return;
        try {
            for (String cid : courtIds) {
                List<String> holdKeys = RedisKeys.holdSlots(cid, dayStr, slots);
                List<String> values = redisTemplate.opsForValue().multiGet(holdKeys);
                if (values == null) continue;
                for (int i = 0; i < slots.size() && i < values.size(); i++) {
                    if (values.get(i) != null && !values.get(i).isBlank()) {
                        throw new AppException(ErrorCode.SLOT_ALREADY_HELD,
                                courtIds.size() > 1
                                        ? "Khung giờ " + slots.get(i) + " đang được giữ chỗ trên sân ghép hoặc sân con liên quan"
                                        : "Một hoặc nhiều khung giờ đã chọn đang được người khác giữ chỗ");
                    }
                }
            }
        } catch (AppException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Không thể kiểm tra khóa giữ chỗ Redis trước khi thao tác: {}", e.getMessage());
        }
    }

    private BookingDocument.Pricing calculatePricing(CourtDocument court, LocalDate bookingDate,
                                                     List<String> normalizedSlots, int slotMinutes,
                                                     int depositPercent, Instant now) {
        String dayType = resolveDayType(bookingDate);
        List<PriceRuleDocument> priceRules = loadApplicablePriceRules(
                court.getFacilityId(), court.getSportCode(), dayType);

        List<BookingDocument.PriceLine> priceLines = new ArrayList<>();
        long totalVnd = 0L;
        double slotHourRatio = slotMinutes / 60.0;
        for (String slotStr : normalizedSlots) {
            LocalTime slotTime = LocalTime.parse(slotStr, HH_MM);
            PriceRuleDocument rule = matchPriceRule(priceRules, court.getId(), slotTime, now);
            long price = rule != null ? Math.round(rule.getPriceVnd() * slotHourRatio) : 0L;
            priceLines.add(new BookingDocument.PriceLine(slotStr, price));
            totalVnd += price;
        }
        long depositVnd = Math.round(totalVnd * (depositPercent / 100.0));
        return new BookingDocument.Pricing(priceLines, totalVnd, depositVnd, 0L);
    }

    private BookingDocument.PolicySnapshot buildPolicySnapshot(PolicyDocument policy, int depositPercent, int graceMinutes) {
        return new BookingDocument.PolicySnapshot(
                policy != null ? policy.getId() : "POL-DEFAULT",
                policy != null ? policy.getVersion() : 1,
                depositPercent,
                graceMinutes,
                policy != null && policy.getCancelTiers() != null
                        ? policy.getCancelTiers() : Collections.emptyList()
        );
    }

    private BookingDocument buildBookingDocument(String bookingId, String bookingCode, CourtDocument court,
                                                 String userId, String createdBy, String source,
                                                 LocalDate bookingDate, List<String> normalizedSlots, int slotMinutes,
                                                 Integer players, String status, BookingDocument.Pricing pricing,
                                                 BookingDocument.PolicySnapshot policySnapshot,
                                                 Instant holdExpiresAt, String note, Instant now) {
        LocalTime firstSlot = LocalTime.parse(normalizedSlots.get(0), HH_MM);
        LocalTime lastSlotEnd = LocalTime.parse(normalizedSlots.get(normalizedSlots.size() - 1), HH_MM)
                .plusMinutes(slotMinutes);

        BookingDocument booking = new BookingDocument();
        booking.setId(bookingId);
        booking.setCode(bookingCode);
        booking.setFacilityId(court.getFacilityId());
        booking.setCourtId(court.getId());
        booking.setSportCode(court.getSportCode());
        booking.setUserId(userId);
        booking.setCreatedBy(createdBy);
        booking.setSource(source);
        booking.setBookingDate(bookingDate.toString());
        booking.setSlotStarts(normalizedSlots);
        booking.setStartAt(bookingDate.atTime(firstSlot).atZone(IdGenerator.VN_ZONE).toInstant());
        booking.setEndAt(bookingDate.atTime(lastSlotEnd).atZone(IdGenerator.VN_ZONE).toInstant());
        booking.setPlayers(players != null && players > 0 ? players : court.getMaxPlayers());
        booking.setStatus(status);
        booking.setPricing(pricing);
        booking.setPolicySnapshot(policySnapshot);
        booking.setHoldExpiresAt(holdExpiresAt);
        booking.setNote(note);
        booking.setVersion(1);
        booking.setCreatedAt(now);
        booking.setUpdatedAt(now);
        return booking;
    }

    private void appendEventSafe(String bookingId, String eventType, String actorId,
                                 String fromStatus, String toStatus, Map<String, String> detail) {
        try {
            bookingEventDao.append(bookingId, eventType, actorId, fromStatus, toStatus, detail);
        } catch (Exception e) {
            log.warn("Không thể ghi sự kiện [{}] vào Cassandra cho đơn [{}]: {}", eventType, bookingId, e.getMessage());
        }
    }

    private boolean isPrivilegedRole(String role) {
        return "STAFF".equalsIgnoreCase(role)
                || "OWNER".equalsIgnoreCase(role)
                || "ADMIN".equalsIgnoreCase(role);
    }

    private boolean isManagerRole(String role) {
        return "OWNER".equalsIgnoreCase(role) || "ADMIN".equalsIgnoreCase(role);
    }

    private String normalizePaymentMethod(String method, String fallback) {
        if (method == null || method.isBlank()) {
            return fallback;
        }
        return method.trim().toUpperCase();
    }

    private List<String> parseCsvSlots(String csv) {
        if (csv == null || csv.isBlank()) {
            return Collections.emptyList();
        }
        return Arrays.stream(csv.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
    }

    // Giới hạn ngày đặt online theo giờ Việt Nam; không áp dụng cho POS tại quầy.
    static void validateOnlineBookingTime(LocalDate day, List<String> slots, Instant now) {
        LocalDate today = now.atZone(IdGenerator.VN_ZONE).toLocalDate();
        if (day.isBefore(today) || day.isAfter(today.plusDays(MAX_ADVANCE_BOOKING_DAYS))) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Chỉ được đặt sân từ hôm nay đến tối đa 30 ngày tiếp theo");
        }
        for (String slot : slots) {
            Instant start = day.atTime(LocalTime.parse(slot, HH_MM)).atZone(IdGenerator.VN_ZONE).toInstant();
            if (!start.isAfter(now)) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Khung giờ đã bắt đầu hoặc đã qua, vui lòng chọn khung giờ khác");
            }
        }
    }

    private List<String> normalizeAndValidateSlots(List<String> rawSlots) {
        Set<LocalTime> uniqueSorted = new TreeSet<>();
        for (String raw : rawSlots) {
            if (raw == null || raw.isBlank()) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Khung giờ không được để trống");
            }
            try {
                uniqueSorted.add(LocalTime.parse(raw.trim(), HH_MM));
            } catch (Exception e) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Định dạng khung giờ không hợp lệ (cần HH:mm): " + raw);
            }
        }
        if (uniqueSorted.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng chọn ít nhất 1 khung giờ");
        }
        return uniqueSorted.stream().map(t -> t.format(HH_MM)).toList();
    }

    private void safeReleaseRedisHold(List<String> courtIds, String dayStr, List<String> slots, String holdId) {
        try {
            if (courtIds == null || courtIds.isEmpty()) return;
            if (courtIds.size() == 1) {
                redisLuaExecutor.releaseHold(courtIds.get(0), dayStr, slots, holdId);
            } else {
                redisLuaExecutor.releaseHoldMultiCourt(courtIds, dayStr, slots, holdId);
            }
            redisTemplate.delete(RedisKeys.holdSession(holdId));
            redisTemplate.opsForZSet().remove(RedisKeys.QUEUE_HOLD_EXP, holdId);
        } catch (Exception ex) {
            log.warn("Không thể hoàn tác khóa giữ chỗ Redis [{}]: {}", holdId, ex.getMessage());
        }
    }

    private CourtScheduleResponse buildBaseScheduleFromSources(CourtDocument court, LocalDate day, String dayStr) {
        FacilityHours hours = resolveFacilityHours(court.getFacilityId());
        String dayType = resolveDayType(day);
        List<PriceRuleDocument> priceRules = loadApplicablePriceRules(
                court.getFacilityId(), court.getSportCode(), dayType);

        List<String> conflictCourtIds = resolveConflictCheckCourtIds(court);
        Set<String> directChildIds = court.getChildCourtIds() != null
                ? new HashSet<>(court.getChildCourtIds())
                : Collections.emptySet();
        Map<String, SlotStateByCourtDay> directOccupiedBySlot = new HashMap<>();
        Map<String, Set<String>> childBusyCourtsBySlot = new HashMap<>();
        Map<String, SlotStateByCourtDay> childMaintenanceBySlot = new HashMap<>();
        boolean childUnderMaintenance = false;
        Instant fallbackNow = Instant.now();
        for (String cid : conflictCourtIds) {
            boolean isDirectChild = directChildIds.contains(cid);
            if (isDirectChild) {
                CourtDocument child = courtRepo.findById(cid).orElse(null);
                if (child != null && ("MAINTENANCE".equalsIgnoreCase(child.getStatus()) || "INACTIVE".equalsIgnoreCase(child.getStatus()))) {
                    childUnderMaintenance = true;
                }
            }
            List<SlotStateByCourtDay> occupiedList = slotStateDao.findOccupiedSlots(cid, day);
            if (occupiedList != null) {
                for (SlotStateByCourtDay row : occupiedList) {
                    if (row.getSlotStart() != null) {
                        String key = row.getSlotStart().format(HH_MM);
                        if (isDirectChild) {
                            if ("MAINTENANCE".equalsIgnoreCase(row.getStatus())) {
                                childMaintenanceBySlot.putIfAbsent(key, row);
                            } else {
                                childBusyCourtsBySlot.computeIfAbsent(key, k -> new TreeSet<>()).add(cid);
                            }
                        } else {
                            SlotStateByCourtDay existing = directOccupiedBySlot.get(key);
                            if (existing == null || "MAINTENANCE".equalsIgnoreCase(row.getStatus())) {
                                directOccupiedBySlot.put(key, row);
                            }
                        }
                    }
                }
            }
            // Đối soát thêm các đơn CONFIRMED/CHECKED_IN còn hiệu lực trong MongoDB (phòng trường hợp sân ghép cha hoặc đơn seed chưa đồng bộ đủ sang Cassandra)
            List<BookingDocument> activeMongoBookings = bookingRepo.findByCourtIdAndBookingDate(cid, dayStr);
            if (activeMongoBookings != null) {
                for (BookingDocument b : activeMongoBookings) {
                    if (b == null || b.getSlotStarts() == null) continue;
                    if (!BookingStatus.CONFIRMED.name().equals(b.getStatus())
                            && !BookingStatus.CHECKED_IN.name().equals(b.getStatus())) {
                        continue;
                    }
                    if (b.getEndAt() != null && !fallbackNow.isBefore(b.getEndAt())) {
                        continue;
                    }
                    for (String slot : b.getSlotStarts()) {
                        if (slot == null || slot.isBlank()) continue;
                        String key = slot.trim();
                        if (isDirectChild) {
                            childBusyCourtsBySlot.computeIfAbsent(key, k -> new TreeSet<>()).add(cid);
                        } else if (!directOccupiedBySlot.containsKey(key)) {
                            SlotStateByCourtDay synthetic = new SlotStateByCourtDay();
                            synthetic.setCourtId(cid);
                            synthetic.setDay(day);
                            synthetic.setStatus("BOOKED");
                            synthetic.setBookingId(b.getId());
                            directOccupiedBySlot.put(key, synthetic);
                        }
                    }
                }
            }
        }

        boolean courtUnderMaintenance = childUnderMaintenance
                || "MAINTENANCE".equalsIgnoreCase(court.getStatus())
                || "INACTIVE".equalsIgnoreCase(court.getStatus());

        List<SlotScheduleItem> slots = new ArrayList<>();
        Instant now = Instant.now();
        for (LocalTime current = hours.openTime();
             !current.plusMinutes(hours.slotMinutes()).isAfter(hours.closeTime());
             current = current.plusMinutes(hours.slotMinutes())) {

            LocalTime next = current.plusMinutes(hours.slotMinutes());
            String startStr = current.format(HH_MM);
            String endStr = next.format(HH_MM);

            PriceRuleDocument matchedRule = matchPriceRule(priceRules, court.getId(), current, now);
            long priceVnd = matchedRule != null
                    ? Math.round(matchedRule.getPriceVnd() * (hours.slotMinutes() / 60.0))
                    : 0L;
            String band = matchedRule != null && matchedRule.getBand() != null
                    ? matchedRule.getBand()
                    : (current.getHour() >= 17 ? "PEAK" : "OFFPEAK");

            String status = "FREE";
            String bookingId = null;
            String blockReason = null;
            if (courtUnderMaintenance) {
                status = "MAINTENANCE";
            } else {
                SlotStateByCourtDay directOccupied = directOccupiedBySlot.get(startStr);
                SlotStateByCourtDay childMaint = childMaintenanceBySlot.get(startStr);
                Set<String> busyChildren = childBusyCourtsBySlot.get(startStr);
                if (directOccupied != null && directOccupied.getStatus() != null) {
                    status = directOccupied.getStatus().toUpperCase();
                    bookingId = directOccupied.getBookingId();
                } else if (childMaint != null) {
                    status = "MAINTENANCE";
                } else if (busyChildren != null && !busyChildren.isEmpty()) {
                    status = "CHILD_BUSY";
                    blockReason = "Sân con đang bận: " + String.join(", ", busyChildren);
                }
            }

            SlotScheduleItem item = new SlotScheduleItem(startStr, endStr, status, priceVnd, band, bookingId, null);
            if (blockReason != null) {
                item.setBlockReason(blockReason);
            }
            slots.add(item);
        }

        CourtScheduleResponse response = new CourtScheduleResponse(
                court.getId(),
                court.getName(),
                court.getFacilityId(),
                court.getSportCode(),
                dayStr,
                dayType,
                false,
                true,
                slots
        );
        response.setSlotMinutes(hours.slotMinutes());
        return response;
    }

    private boolean overlayActiveHolds(CourtDocument court, List<String> courtIds, String dayStr, List<SlotScheduleItem> slots) {
        List<String> slotStarts = slots.stream().map(SlotScheduleItem::getSlotStart).toList();
        Set<String> directChildIds = (court != null && court.getChildCourtIds() != null)
                ? new HashSet<>(court.getChildCourtIds())
                : Collections.emptySet();
        // Kiểm tra sân chính & sân ghép cha trước (HELD), sau đó mới tới sân con (CHILD_BUSY)
        List<String> ordered = new ArrayList<>();
        for (String cid : courtIds) {
            if (!directChildIds.contains(cid)) ordered.add(cid);
        }
        for (String cid : courtIds) {
            if (directChildIds.contains(cid)) ordered.add(cid);
        }
        try {
            for (String cid : ordered) {
                boolean isDirectChild = directChildIds.contains(cid);
                List<String> holdKeys = RedisKeys.holdSlots(cid, dayStr, slotStarts);
                List<String> holdValues = redisTemplate.opsForValue().multiGet(holdKeys);
                if (holdValues != null) {
                    for (int i = 0; i < slots.size() && i < holdValues.size(); i++) {
                        SlotScheduleItem item = slots.get(i);
                        String holdId = holdValues.get(i);
                        if ("FREE".equals(item.getStatus()) && holdId != null && !holdId.isBlank()) {
                            if (isDirectChild) {
                                item.setStatus("CHILD_BUSY");
                                item.setBlockReason("Sân con đang giữ chỗ: " + cid);
                            } else {
                                item.setStatus("HELD");
                                item.setHoldId(holdId);
                            }
                        }
                    }
                }
            }
            return true;
        } catch (Exception e) {
            log.warn("Không thể đọc khóa giữ chỗ Redis cho sân {} ngày [{}] (NFR05): {}",
                    courtIds, dayStr, e.getMessage());
            return false;
        }
    }

    private void overlayProgramBlockedSlots(List<String> courtIds, LocalDate day, List<SlotScheduleItem> slots) {
        try {
            List<String> slotStarts = slots.stream().map(SlotScheduleItem::getSlotStart).toList();
            Map<String, String> blocked = programScheduleBlocker.findBlockedSlots(courtIds, day, slotStarts);
            if (blocked.isEmpty()) return;
            for (SlotScheduleItem item : slots) {
                String reason = blocked.get(item.getSlotStart());
                if (reason != null && "FREE".equalsIgnoreCase(item.getStatus())) {
                    item.setStatus("EVENT_LOCKED");
                    item.setBlockReason(reason);
                }
            }
        } catch (Exception e) {
            log.warn("Không thể đối soát khung giờ Khóa học/Giải đấu cho sân {} ngày [{}]: {}", courtIds, day, e.getMessage());
        }
    }

    private void ensureSlotsNotBlockedByProgram(List<String> courtIds, LocalDate day, List<String> slots) {
        if (programScheduleBlocker == null) return;
        String conflict = programScheduleBlocker.findFirstConflict(courtIds, day, slots);
        if (conflict != null) {
            throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                    "Khung giờ này đã được khóa cho " + conflict + ". Vui lòng chọn sân hoặc khung giờ khác.");
        }
    }

    private void overlayPlayingSlots(CourtDocument court, List<String> courtIds, String dayStr, List<SlotScheduleItem> slots) {
        try {
            Instant now = Instant.now();
            Set<String> directChildIds = (court != null && court.getChildCourtIds() != null)
                    ? new HashSet<>(court.getChildCourtIds())
                    : Collections.emptySet();
            Set<String> playingSlots = new HashSet<>();
            Map<String, String> playingBookingIds = new HashMap<>();
            for (String cid : courtIds) {
                if (directChildIds.contains(cid)) {
                    // Sân con đang chơi không làm sân ghép 7 người hiển thị "Đang chơi" (sân 7 giữ trạng thái Bận)
                    continue;
                }
                List<BookingDocument> bookings = bookingRepo.findByCourtIdAndBookingDate(cid, dayStr);
                if (bookings == null || bookings.isEmpty()) continue;
                for (BookingDocument b : bookings) {
                    if (b == null || !BookingStatus.CHECKED_IN.name().equals(b.getStatus())) {
                        continue;
                    }
                    if (b.getStartAt() != null && now.isBefore(b.getStartAt())) {
                        continue;
                    }
                    if (b.getEndAt() != null && !now.isBefore(b.getEndAt())) {
                        continue;
                    }
                    if (b.getSlotStarts() != null) {
                        for (String slot : b.getSlotStarts()) {
                            if (slot != null && !slot.isBlank()) {
                                String trimmed = slot.trim();
                                playingSlots.add(trimmed);
                                if (b.getId() != null) {
                                    playingBookingIds.put(trimmed, b.getId());
                                }
                            }
                        }
                    }
                }
            }
            if (playingSlots.isEmpty()) {
                return;
            }
            for (SlotScheduleItem item : slots) {
                if (playingSlots.contains(item.getSlotStart())
                        && !"MAINTENANCE".equalsIgnoreCase(item.getStatus())) {
                    item.setStatus("PLAYING");
                    if (item.getBookingId() == null) {
                        item.setBookingId(playingBookingIds.get(item.getSlotStart()));
                    }
                }
            }
        } catch (Exception e) {
            log.warn("Không thể phủ trạng thái Đang chơi cho sân {} ngày [{}]: {}",
                    courtIds, dayStr, e.getMessage());
        }
    }

    private String resolveDayType(LocalDate day) {
        String dayStr = day.toString();
        List<CategoryDocument> holidays = categoryRepo.findByTypeAndActiveTrue("HOLIDAY");
        for (CategoryDocument h : holidays) {
            if (dayStr.equals(h.getCode())
                    || (h.getMeta() != null && dayStr.equals(h.getMeta().get("date")))) {
                return "HOLIDAY";
            }
        }
        DayOfWeek dow = day.getDayOfWeek();
        if (dow == DayOfWeek.SUNDAY) {
            return "SUNDAY";
        }
        if (dow == DayOfWeek.SATURDAY) {
            return "WEEKEND";
        }
        return "WEEKDAY";
    }

    private List<PriceRuleDocument> loadApplicablePriceRules(String facilityId, String sportCode, String dayType) {
        List<PriceRuleDocument> rules = priceRuleRepo
                .findByFacilityIdAndSportCodeAndDayType(facilityId, sportCode, dayType);
        if (rules.isEmpty() && "HOLIDAY".equals(dayType)) {
            rules = priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(facilityId, sportCode, "SUNDAY");
        }
        if (rules.isEmpty() && ("HOLIDAY".equals(dayType) || "SUNDAY".equals(dayType))) {
            rules = priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(facilityId, sportCode, "WEEKEND");
        }
        if (rules.isEmpty() && !"WEEKDAY".equals(dayType)) {
            rules = priceRuleRepo.findByFacilityIdAndSportCodeAndDayType(facilityId, sportCode, "WEEKDAY");
        }
        return rules;
    }

    private PriceRuleDocument matchPriceRule(List<PriceRuleDocument> rules, String courtId,
                                             LocalTime slotStart, Instant now) {
        PriceRuleDocument courtSpecific = null;
        PriceRuleDocument facilityWide = null;

        for (PriceRuleDocument rule : rules) {
            if (rule.getValidFrom() != null && now.isBefore(rule.getValidFrom())) {
                continue;
            }
            if (rule.getValidTo() != null && now.isAfter(rule.getValidTo())) {
                continue;
            }
            LocalTime from = parseTimeOrDefault(rule.getFromTime(), LocalTime.MIN);
            LocalTime to = parseTimeOrDefault(rule.getToTime(), LocalTime.MAX);
            if (!slotStart.isBefore(from) && slotStart.isBefore(to)) {
                if (courtId.equals(rule.getCourtId())) {
                    courtSpecific = rule;
                    break;
                }
                if (rule.getCourtId() == null || rule.getCourtId().isBlank()) {
                    facilityWide = rule;
                }
            }
        }
        return courtSpecific != null ? courtSpecific : facilityWide;
    }

    private LocalTime parseTimeOrDefault(String value, LocalTime fallback) {
        if (value == null || value.isBlank()) {
            return fallback;
        }
        try {
            return LocalTime.parse(value, HH_MM);
        } catch (Exception e) {
            return fallback;
        }
    }

    private record FacilityHours(LocalTime openTime, LocalTime closeTime, int slotMinutes) {
    }
}
