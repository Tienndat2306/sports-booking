package com.huit.sportsbooking.worker;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.dto.booking.BookingResponse;
import com.huit.sportsbooking.model.enums.BookingStatus;
import com.huit.sportsbooking.model.mongo.BookingDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.PolicyDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.redis.RedisKeys;
import com.huit.sportsbooking.repository.cassandra.BookingEventCassandraDao;
import com.huit.sportsbooking.repository.cassandra.BookingHistoryCassandraDao;
import com.huit.sportsbooking.repository.cassandra.SlotStateCassandraDao;
import com.huit.sportsbooking.repository.mongo.BookingMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.PolicyMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.redis.RedisLuaExecutor;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.data.mongodb.MongoTransactionManager;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Worker nền tự động cho Module 2 (Thành viên A):
 * 1. Quét hàng đợi giữ chỗ hết hạn (sb:q:holdexp) bằng pop_due.lua -> chuyển đơn sang EXPIRED & nhả khung.
 * 2. Quét hàng đợi vắng mặt (sb:q:noshow) bằng pop_due.lua -> dùng MongoDB Transaction chuyển sang NO_SHOW & tăng users.noShowCount.
 * 3. Consumer nhóm cg-cache đọc Redis Stream (sb:stream:events) -> xóa cache lịch sân sb:cache:sched:<fac>:<day>.
 */
@Component
public class BookingBackgroundWorker {

    private static final Logger log = LoggerFactory.getLogger(BookingBackgroundWorker.class);
    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");
    private static final int DEFAULT_NOSHOW_THRESHOLD = 3;
    private static final int POST_PLAY_PAYMENT_WINDOW_MINUTES = 60;
    private static final int BATCH_SIZE = 50;
    private static final String CACHE_CONSUMER_NAME = "cache-worker-1";

    private final RedisLuaExecutor redisLuaExecutor;
    private final StringRedisTemplate redisTemplate;
    private final BookingMongoRepository bookingRepo;
    private final UserMongoRepository userRepo;
    private final PolicyMongoRepository policyRepo;
    private final NotificationMongoRepository notificationRepo;
    private final SlotStateCassandraDao slotStateDao;
    private final BookingHistoryCassandraDao bookingHistoryDao;
    private final BookingEventCassandraDao bookingEventDao;
    private final RedisStreamPublisher streamPublisher;
    private final SseHub sseHub;
    private final TransactionTemplate mongoTxTemplate;
    private final AtomicBoolean cacheGroupInitialized = new AtomicBoolean(false);

    public BookingBackgroundWorker(RedisLuaExecutor redisLuaExecutor,
                                   StringRedisTemplate redisTemplate,
                                   BookingMongoRepository bookingRepo,
                                   UserMongoRepository userRepo,
                                   PolicyMongoRepository policyRepo,
                                   SlotStateCassandraDao slotStateDao,
                                   BookingHistoryCassandraDao bookingHistoryDao,
                                   BookingEventCassandraDao bookingEventDao,
                                   RedisStreamPublisher streamPublisher,
                                   SseHub sseHub,
                                   MongoTransactionManager mongoTransactionManager) {
        this(redisLuaExecutor, redisTemplate, bookingRepo, userRepo, policyRepo, null,
                slotStateDao, bookingHistoryDao, bookingEventDao, streamPublisher, sseHub, mongoTransactionManager);
    }

    @Autowired
    public BookingBackgroundWorker(RedisLuaExecutor redisLuaExecutor,
                                   StringRedisTemplate redisTemplate,
                                   BookingMongoRepository bookingRepo,
                                   UserMongoRepository userRepo,
                                   PolicyMongoRepository policyRepo,
                                   NotificationMongoRepository notificationRepo,
                                   SlotStateCassandraDao slotStateDao,
                                   BookingHistoryCassandraDao bookingHistoryDao,
                                   BookingEventCassandraDao bookingEventDao,
                                   RedisStreamPublisher streamPublisher,
                                   SseHub sseHub,
                                   @Qualifier("mongoTransactionManager") MongoTransactionManager mongoTransactionManager) {
        this.redisLuaExecutor = redisLuaExecutor;
        this.redisTemplate = redisTemplate;
        this.bookingRepo = bookingRepo;
        this.userRepo = userRepo;
        this.policyRepo = policyRepo;
        this.notificationRepo = notificationRepo;
        this.slotStateDao = slotStateDao;
        this.bookingHistoryDao = bookingHistoryDao;
        this.bookingEventDao = bookingEventDao;
        this.streamPublisher = streamPublisher;
        this.sseHub = sseHub;
        this.mongoTxTemplate = new TransactionTemplate(mongoTransactionManager);
    }

    /**
     * Job 1: Xử lý các phiên giữ chỗ quá hạn 5 phút (mỗi 10 giây).
     */
    @Scheduled(fixedDelay = 10_000)
    public void processExpiredHolds() {
        List<String> dueHoldIds;
        try {
            dueHoldIds = redisLuaExecutor.popDueItems(
                    RedisKeys.QUEUE_HOLD_EXP, Instant.now().getEpochSecond(), BATCH_SIZE);
        } catch (Exception e) {
            log.debug("Bỏ qua quét sb:q:holdexp do Redis chưa sẵn sàng: {}", e.getMessage());
            return;
        }

        for (String holdId : dueHoldIds) {
            try {
                expireSingleHold(holdId);
            } catch (Exception e) {
                log.warn("Lỗi xử lý hết hạn giữ chỗ [{}]: {}", holdId, e.getMessage());
            }
        }
    }

    /**
     * Job 2: Xử lý các đơn quá giờ ân hạn chưa check-in -> NO_SHOW (mỗi 30 giây).
     * Quét cả hàng đợi Redis sb:q:noshow lẫn fallback MongoDB cho các đơn CONFIRMED đã qua giờ kết thúc (endAt).
     */
    @Scheduled(fixedDelay = 30_000)
    public void processDueNoShows() {
        Set<String> dueBookingIds = new LinkedHashSet<>();
        Instant now = Instant.now();
        try {
            List<String> fromQueue = redisLuaExecutor.popDueItems(
                    RedisKeys.QUEUE_NOSHOW, now.getEpochSecond(), BATCH_SIZE);
            if (fromQueue != null) {
                dueBookingIds.addAll(fromQueue);
            }
        } catch (Exception e) {
            log.debug("Bỏ qua quét sb:q:noshow do Redis chưa sẵn sàng: {}", e.getMessage());
        }

        // Quét bổ sung các đơn CONFIRMED đã quá thời gian ân hạn (startAt + graceMinutes) hoặc đã kết thúc (endAt) trong MongoDB
        try {
            List<BookingDocument> startedConfirmed = bookingRepo.findByStatusAndStartAtBefore(
                    BookingStatus.CONFIRMED.name(), now);
            if (startedConfirmed != null) {
                for (BookingDocument b : startedConfirmed) {
                    if (b == null || b.getId() == null || b.getStartAt() == null) continue;
                    int graceMinutes = (b.getPolicySnapshot() != null && b.getPolicySnapshot().getGraceMinutes() > 0)
                            ? b.getPolicySnapshot().getGraceMinutes()
                            : 15;
                    Instant graceDeadline = b.getStartAt().plus(Duration.ofMinutes(graceMinutes));
                    if (!now.isBefore(graceDeadline)) {
                        dueBookingIds.add(b.getId());
                    }
                }
            }
            List<BookingDocument> pastConfirmed = bookingRepo.findByStatusAndEndAtBefore(
                    BookingStatus.CONFIRMED.name(), now);
            if (pastConfirmed != null) {
                for (BookingDocument b : pastConfirmed) {
                    if (b != null && b.getId() != null) {
                        dueBookingIds.add(b.getId());
                    }
                }
            }
        } catch (Exception e) {
            log.debug("Không thể quét đơn CONFIRMED quá giờ trên MongoDB: {}", e.getMessage());
        }

        for (String bookingId : dueBookingIds) {
            try {
                markBookingNoShow(bookingId, "SYSTEM_WORKER", false);
            } catch (Exception e) {
                log.warn("Lỗi xử lý No-Show cho đơn [{}]: {}", bookingId, e.getMessage());
            }
        }
    }

    /**
     * Job 4: Đối soát sau khi khách ra khỏi sân quá hạn 1 tiếng (endAt + 60 phút, chạy mỗi 60 giây):
     * - Đơn CHECKED_IN đã thanh toán đủ -> tự động chốt COMPLETED để tránh treo trạng thái "Đang chơi".
     * - Đơn CHECKED_IN vẫn còn thiếu tiền quá hạn 1 tiếng -> đánh dấu paymentOverdueAt, bật yêu cầu trả trước 100%
     *   cho tài khoản khách và gửi thông báo cảnh báo công nợ để Chủ sân / Quản trị viên xử lý.
     */
    @Scheduled(fixedDelay = 60_000)
    public void processPostPlaySettlements() {
        Instant now = Instant.now();
        Instant paymentCutoff = now.minus(Duration.ofMinutes(POST_PLAY_PAYMENT_WINDOW_MINUTES));
        List<BookingDocument> overdueCheckedIn;
        try {
            overdueCheckedIn = bookingRepo.findByStatusAndEndAtBefore(BookingStatus.CHECKED_IN.name(), paymentCutoff);
        } catch (Exception e) {
            log.debug("Không thể quét đơn CHECKED_IN quá hạn thu tiền trên MongoDB: {}", e.getMessage());
            return;
        }
        if (overdueCheckedIn == null || overdueCheckedIn.isEmpty()) {
            return;
        }

        for (BookingDocument booking : overdueCheckedIn) {
            try {
                handlePostPlayCheckedInBooking(booking, now);
            } catch (Exception e) {
                log.warn("Lỗi đối soát sau giờ chơi cho đơn [{}]: {}", booking.getId(), e.getMessage());
            }
        }
    }

    private void handlePostPlayCheckedInBooking(BookingDocument booking, Instant now) {
        if (booking == null || !BookingStatus.CHECKED_IN.name().equals(booking.getStatus())) {
            return;
        }
        long totalVnd = booking.getPricing() != null ? booking.getPricing().getTotalVnd() : 0L;
        long paidVnd = booking.getPricing() != null ? booking.getPricing().getPaidVnd() : 0L;
        long remainingVnd = Math.max(0L, totalVnd - paidVnd);

        // Trường hợp 1: Đã thu đủ 100% -> tự động chuyển COMPLETED để không còn treo "Đang chơi"
        if (remainingVnd <= 0L) {
            booking.setStatus(BookingStatus.COMPLETED.name());
            booking.setPaymentOverdueAt(null);
            booking.setVersion(booking.getVersion() + 1);
            booking.setUpdatedAt(now);
            bookingRepo.save(booking);

            try {
                if (booking.getUserId() != null && booking.getStartAt() != null) {
                    bookingHistoryDao.updateStatus(booking.getUserId(), booking.getStartAt(),
                            booking.getId(), BookingStatus.COMPLETED.name());
                }
            } catch (Exception e) {
                log.warn("Không thể cập nhật booking_history_by_user sang COMPLETED cho đơn [{}]: {}",
                        booking.getId(), e.getMessage());
            }
            try {
                bookingEventDao.append(booking.getId(), "BOOKING_AUTO_COMPLETED", "SYSTEM_WORKER",
                        BookingStatus.CHECKED_IN.name(), BookingStatus.COMPLETED.name(),
                        Map.of("reason", "AUTO_CLOSED_AFTER_1H_WINDOW"));
            } catch (Exception e) {
                log.warn("Không thể ghi sự kiện BOOKING_AUTO_COMPLETED cho đơn [{}]: {}",
                        booking.getId(), e.getMessage());
            }
            return;
        }

        // Trường hợp 2: Quá hạn 1 tiếng sau giờ ra sân mà vẫn chưa thu đủ tiền (chỉ đánh dấu 1 lần)
        if (booking.getPaymentOverdueAt() != null) {
            return;
        }
        booking.setPaymentOverdueAt(now);
        String overdueNote = "Quá hạn thu tiền 1 tiếng sau giờ ra sân (còn thiếu " + remainingVnd + "đ)";
        booking.setNote(booking.getNote() == null || booking.getNote().isBlank()
                ? overdueNote
                : booking.getNote() + " | " + overdueNote);
        booking.setVersion(booking.getVersion() + 1);
        booking.setUpdatedAt(now);
        bookingRepo.save(booking);

        // Bật hạn chế yêu cầu trả trước 100% cho các đơn tiếp theo của khách chưa thanh toán đúng hạn
        if (booking.getUserId() != null) {
            userRepo.findById(booking.getUserId()).ifPresent(user -> {
                UserDocument.BookingRestriction restriction = user.getBookingRestriction();
                if (restriction == null) {
                    restriction = new UserDocument.BookingRestriction(true, true, now);
                } else {
                    restriction.setActive(true);
                    restriction.setRequirePrepay(true);
                    if (restriction.getSince() == null) {
                        restriction.setSince(now);
                    }
                }
                user.setBookingRestriction(restriction);
                userRepo.save(user);
            });
        }

        if (notificationRepo != null && booking.getUserId() != null) {
            try {
                NotificationDocument noti = new NotificationDocument();
                noti.setId(IdGenerator.nextId("01JN"));
                noti.setUserId(booking.getUserId());
                noti.setType("PAYMENT_OVERDUE");
                noti.setTitle("Đơn " + booking.getCode() + " đã quá hạn thanh toán phần còn lại (" + remainingVnd + "đ)");
                noti.setRefs(Map.of(
                        "bookingId", booking.getId(),
                        "facilityId", booking.getFacilityId() != null ? booking.getFacilityId() : "",
                        "courtId", booking.getCourtId() != null ? booking.getCourtId() : ""
                ));
                noti.setCreatedAt(now);
                notificationRepo.save(noti);
            } catch (Exception e) {
                log.warn("Không thể tạo thông báo quá hạn thanh toán cho đơn [{}]: {}", booking.getId(), e.getMessage());
            }
        }

        try {
            bookingEventDao.append(booking.getId(), "PAYMENT_OVERDUE", "SYSTEM_WORKER",
                    BookingStatus.CHECKED_IN.name(), BookingStatus.CHECKED_IN.name(),
                    Map.of("remainingVnd", String.valueOf(remainingVnd),
                            "paymentWindowMinutes", String.valueOf(POST_PLAY_PAYMENT_WINDOW_MINUTES)));
        } catch (Exception e) {
            log.warn("Không thể ghi sự kiện PAYMENT_OVERDUE cho đơn [{}]: {}", booking.getId(), e.getMessage());
        }
    }

    /**
     * Job 3: Consumer nhóm cg-cache lắng nghe Redis Stream (sb:stream:events) để xóa cache lịch sân.
     */
    @Scheduled(fixedDelay = 5_000)
    @SuppressWarnings("unchecked")
    public void consumeCacheInvalidationEvents() {
        try {
            ensureCacheConsumerGroup();
            List<MapRecord<String, Object, Object>> records = redisTemplate.opsForStream().read(
                    Consumer.from(RedisKeys.GROUP_CACHE, CACHE_CONSUMER_NAME),
                    StreamReadOptions.empty().count(BATCH_SIZE),
                    StreamOffset.create(RedisKeys.STREAM_EVENTS, ReadOffset.lastConsumed())
            );
            if (records == null || records.isEmpty()) {
                return;
            }

            for (MapRecord<String, Object, Object> record : records) {
                Map<Object, Object> body = record.getValue();
                String facilityId = body.get("facilityId") != null ? String.valueOf(body.get("facilityId")) : "";
                String day = body.get("day") != null
                        ? String.valueOf(body.get("day"))
                        : (body.get("bookingDate") != null ? String.valueOf(body.get("bookingDate")) : "");

                if (!facilityId.isBlank() && !day.isBlank()) {
                    redisTemplate.delete(RedisKeys.cacheSchedule(facilityId, day));
                    log.debug("[cg-cache] Đã xóa cache lịch sb:cache:sched:{}:{} từ sự kiện {}",
                            facilityId, day, body.get("eventType"));
                }
                redisTemplate.opsForStream().acknowledge(RedisKeys.STREAM_EVENTS, RedisKeys.GROUP_CACHE, record.getId());
            }
        } catch (Exception e) {
            log.debug("Bỏ qua đọc Redis Stream [cg-cache] do Redis chưa sẵn sàng: {}", e.getMessage());
        }
    }

    /**
     * Đánh dấu đơn đặt sân là NO_SHOW trong 1 MongoDB Transaction (cập nhật bookings + tăng users.noShowCount
     * và bật hạn chế đặt sân nếu vượt ngưỡng). Dùng chung cho cả Worker nền và nút xử lý trên quầy POS.
     */
    public BookingResponse markBookingNoShow(String bookingId, String actorId, boolean throwIfInvalidState) {
        AtomicReference<BookingDocument> updatedRef = new AtomicReference<>();

        mongoTxTemplate.executeWithoutResult(status -> {
            BookingDocument booking = bookingRepo.findById(bookingId).orElse(null);
            if (booking == null) {
                if (throwIfInvalidState) {
                    throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy đơn đặt sân: " + bookingId);
                }
                return;
            }
            if (!BookingStatus.CONFIRMED.name().equals(booking.getStatus())) {
                if (throwIfInvalidState) {
                    throw new AppException(ErrorCode.INVALID_REQUEST,
                            "Chỉ có thể đánh dấu No-Show cho đơn ở trạng thái CONFIRMED (hiện tại: " + booking.getStatus() + ")");
                }
                return;
            }

            Instant now = Instant.now();
            BookingDocument.NoShowInfo info = new BookingDocument.NoShowInfo();
            info.setMarkedAt(now);
            info.setMarkedBy(actorId);
            info.setExcused(false);

            booking.setStatus(BookingStatus.NO_SHOW.name());
            booking.setNoShow(info);
            booking.setVersion(booking.getVersion() + 1);
            booking.setUpdatedAt(now);
            bookingRepo.save(booking);

            // Tăng users.noShowCount và bật bookingRestriction nếu vượt ngưỡng noShowThreshold
            if (booking.getUserId() != null) {
                userRepo.findById(booking.getUserId()).ifPresent(user -> {
                    int newCount = user.getNoShowCount() + 1;
                    user.setNoShowCount(newCount);

                    int threshold = resolveNoShowThreshold(booking.getFacilityId());
                    if (newCount >= threshold) {
                        UserDocument.BookingRestriction restriction = user.getBookingRestriction();
                        if (restriction == null) {
                            restriction = new UserDocument.BookingRestriction(true, true, now);
                        } else {
                            restriction.setActive(true);
                            restriction.setRequirePrepay(true);
                            if (restriction.getSince() == null) {
                                restriction.setSince(now);
                            }
                        }
                        user.setBookingRestriction(restriction);
                    }
                    userRepo.save(user);
                });
            }

            updatedRef.set(booking);
        });

        BookingDocument booking = updatedRef.get();
        if (booking == null) {
            return null;
        }

        // Các tác vụ ngoài MongoDB Transaction: trả khung Cassandra (cả sân ghép & sân con nếu có), cập nhật history/event, xóa cache, Stream & SSE
        LocalDate bookingDate = LocalDate.parse(booking.getBookingDate());
        List<String> slots = booking.getSlotStarts() != null ? booking.getSlotStarts() : Collections.emptyList();
        List<String> lockedCourts = (booking.getLockedCourtIds() != null && !booking.getLockedCourtIds().isEmpty())
                ? booking.getLockedCourtIds()
                : List.of(booking.getCourtId());
        for (String lockedCourt : lockedCourts) {
            for (String slotStr : slots) {
                try {
                    slotStateDao.releaseBookedSlot(lockedCourt, bookingDate,
                            LocalTime.parse(slotStr, HH_MM), booking.getId());
                } catch (Exception e) {
                    log.warn("Không thể giải phóng khung [{}] sân [{}] trên Cassandra khi đánh dấu No-Show [{}]: {}",
                            slotStr, lockedCourt, booking.getId(), e.getMessage());
                }
            }
        }

        try {
            if (booking.getUserId() != null && booking.getStartAt() != null) {
                bookingHistoryDao.updateStatus(booking.getUserId(), booking.getStartAt(),
                        booking.getId(), BookingStatus.NO_SHOW.name());
            }
        } catch (Exception e) {
            log.warn("Không thể cập nhật booking_history_by_user sang NO_SHOW cho đơn [{}]: {}",
                    booking.getId(), e.getMessage());
        }

        try {
            bookingEventDao.append(booking.getId(), "NO_SHOW_MARKED", actorId,
                    BookingStatus.CONFIRMED.name(), BookingStatus.NO_SHOW.name(),
                    Map.of("slots", String.join(",", slots)));
        } catch (Exception e) {
            log.warn("Không thể ghi sự kiện NO_SHOW_MARKED cho đơn [{}]: {}", booking.getId(), e.getMessage());
        }

        try {
            redisTemplate.opsForZSet().remove(RedisKeys.QUEUE_NOSHOW, booking.getId());
            redisTemplate.delete(RedisKeys.cacheSchedule(booking.getFacilityId(), booking.getBookingDate()));
        } catch (Exception e) {
            log.warn("Không thể dọn Redis khi đánh dấu No-Show [{}]: {}", booking.getId(), e.getMessage());
        }

        streamPublisher.publishEvent("BookingNoShow", Map.of(
                "bookingId", booking.getId(),
                "facilityId", booking.getFacilityId(),
                "courtId", booking.getCourtId(),
                "userId", booking.getUserId(),
                "day", booking.getBookingDate(),
                "slotStarts", String.join(",", slots)
        ));

        sseHub.broadcastScheduleUpdate(booking.getFacilityId(), Map.of(
                "type", "SLOT_RELEASED",
                "facilityId", booking.getFacilityId(),
                "courtId", booking.getCourtId(),
                "bookingDate", booking.getBookingDate(),
                "slotStarts", slots,
                "status", "FREE",
                "bookingId", booking.getId()
        ));

        return BookingResponse.from(booking);
    }

    private void expireSingleHold(String holdId) {
        String sessionKey = RedisKeys.holdSession(holdId);
        Map<Object, Object> session = redisTemplate.opsForHash().entries(sessionKey);
        if (session == null || session.isEmpty()) {
            return;
        }

        String facilityId = String.valueOf(session.getOrDefault("facilityId", ""));
        String courtId = String.valueOf(session.getOrDefault("courtId", ""));
        String bookingDate = String.valueOf(session.getOrDefault("bookingDate", ""));
        String bookingId = String.valueOf(session.getOrDefault("bookingId", ""));
        String slotsCsv = String.valueOf(session.getOrDefault("slotStarts", ""));
        List<String> slots = slotsCsv.isBlank()
                ? Collections.emptyList()
                : Arrays.stream(slotsCsv.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
        String lockedCsv = String.valueOf(session.getOrDefault("lockedCourtIds", ""));
        List<String> lockedCourts = lockedCsv.isBlank()
                ? (courtId.isBlank() ? Collections.emptyList() : List.of(courtId))
                : Arrays.stream(lockedCsv.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();

        if (!slots.isEmpty()) {
            if (lockedCourts.size() <= 1) {
                redisLuaExecutor.releaseHold(courtId, bookingDate, slots, holdId);
            } else {
                redisLuaExecutor.releaseHoldMultiCourt(lockedCourts, bookingDate, slots, holdId);
            }
        }
        redisTemplate.delete(sessionKey);

        if (!bookingId.isBlank()) {
            bookingRepo.findById(bookingId).ifPresent(booking -> {
                if (BookingStatus.HELD.name().equals(booking.getStatus())) {
                    booking.setStatus(BookingStatus.EXPIRED.name());
                    booking.setVersion(booking.getVersion() + 1);
                    booking.setUpdatedAt(Instant.now());
                    bookingRepo.save(booking);

                    try {
                        bookingEventDao.append(bookingId, "HOLD_EXPIRED", "SYSTEM_WORKER",
                                BookingStatus.HELD.name(), BookingStatus.EXPIRED.name(),
                                Map.of("holdId", holdId));
                    } catch (Exception e) {
                        log.warn("Không thể ghi sự kiện HOLD_EXPIRED cho đơn [{}]: {}", bookingId, e.getMessage());
                    }
                }
            });
        }

        if (!facilityId.isBlank()) {
            sseHub.broadcastScheduleUpdate(facilityId, Map.of(
                    "type", "SLOT_EXPIRED",
                    "facilityId", facilityId,
                    "courtId", courtId,
                    "bookingDate", bookingDate,
                    "slotStarts", slots,
                    "status", "FREE",
                    "holdId", holdId
            ));
        }
    }

    private int resolveNoShowThreshold(String facilityId) {
        if (facilityId == null || facilityId.isBlank()) {
            return DEFAULT_NOSHOW_THRESHOLD;
        }
        PolicyDocument policy = policyRepo.findByFacilityIdAndCurrentTrue(facilityId).orElse(null);
        return (policy != null && policy.getNoShowThreshold() > 0)
                ? policy.getNoShowThreshold()
                : DEFAULT_NOSHOW_THRESHOLD;
    }

    private void ensureCacheConsumerGroup() {
        if (cacheGroupInitialized.get()) {
            return;
        }
        try {
            redisTemplate.opsForStream().createGroup(
                    RedisKeys.STREAM_EVENTS, ReadOffset.latest(), RedisKeys.GROUP_CACHE);
            cacheGroupInitialized.set(true);
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : "";
            if (msg.contains("BUSYGROUP")) {
                cacheGroupInitialized.set(true);
            } else {
                log.debug("Chưa thể tạo consumer group [{}]: {}", RedisKeys.GROUP_CACHE, msg);
            }
        }
    }
}
