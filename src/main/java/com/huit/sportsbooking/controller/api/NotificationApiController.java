package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import java.time.Instant;
import java.util.List;
import org.springframework.web.bind.annotation.*;

/**
 * Trung tâm Thông báo (MongoDB notifications + TTL 90 ngày).
 */
@RestController
@RequestMapping("/api/v1/notifications")
public class NotificationApiController {

    private final NotificationMongoRepository notifications;

    public NotificationApiController(NotificationMongoRepository notifications) {
        this.notifications = notifications;
    }

    public record NotificationInboxView(
            List<NotificationDocument> items,
            long unreadCount
    ) {}

    @GetMapping
    public ApiResponse<NotificationInboxView> list(@RequestParam(defaultValue = "30") int limit) {
        String userId = UserContext.getCurrentUserId();
        int safeLimit = Math.max(1, Math.min(limit, 100));
        List<NotificationDocument> all = notifications.findByUserIdOrderByCreatedAtDesc(userId);
        if (all == null) all = List.of();
        long unreadCount = all.stream().filter(n -> n.getReadAt() == null).count();
        List<NotificationDocument> sliced = all.size() > safeLimit ? all.subList(0, safeLimit) : all;
        return ApiResponse.ok("Lấy danh sách thông báo thành công", new NotificationInboxView(sliced, unreadCount));
    }

    @PostMapping("/{id}/read")
    public ApiResponse<NotificationDocument> markRead(@PathVariable String id) {
        String userId = UserContext.getCurrentUserId();
        NotificationDocument doc = notifications.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy thông báo"));
        if (!userId.equals(doc.getUserId())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền thao tác thông báo này");
        }
        if (doc.getReadAt() == null) {
            doc.setReadAt(Instant.now());
            notifications.save(doc);
        }
        return ApiResponse.ok("Đã đánh dấu thông báo đã đọc", doc);
    }

    @PostMapping("/read-all")
    public ApiResponse<Integer> markAllRead() {
        String userId = UserContext.getCurrentUserId();
        List<NotificationDocument> all = notifications.findByUserIdOrderByCreatedAtDesc(userId);
        if (all == null || all.isEmpty()) {
            return ApiResponse.ok("Không có thông báo chưa đọc", 0);
        }
        Instant now = Instant.now();
        int updated = 0;
        for (NotificationDocument n : all) {
            if (n.getReadAt() == null) {
                n.setReadAt(now);
                notifications.save(n);
                updated++;
            }
        }
        return ApiResponse.ok("Đã đánh dấu tất cả thông báo đã đọc", updated);
    }
}
