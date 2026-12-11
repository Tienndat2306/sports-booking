package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.dto.account.ProfileResponse;
import com.huit.sportsbooking.dto.account.UpdateProfileRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class ProfileService {
    private final UserMongoRepository users;
    private final CategoryMongoRepository categories;
    private final MongoTemplate mongo;
    private final RedisStreamPublisher events;
    private final ObjectMapper json;

    public ProfileService(UserMongoRepository users, CategoryMongoRepository categories, MongoTemplate mongo,
                          RedisStreamPublisher events, ObjectMapper json) {
        this.users = users;
        this.categories = categories;
        this.mongo = mongo;
        this.events = events;
        this.json = json;
    }

    public ProfileResponse get(String userId) {
        return ProfileResponse.from(activeUser(userId));
    }

    public UpdateResult update(String userId, UpdateProfileRequest request) {
        activeUser(userId);
        UpdateProfileRequest valid = validate(request);
        // Serialize before saving so a serialization error cannot leave an unreported database write.
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("userId", userId);
        payload.put("fullName", valid.fullName());
        payload.put("favoriteSports", json.writeValueAsString(valid.favoriteSports()));
        payload.put("skillLevels", json.writeValueAsString(valid.skillLevels()));

        Query query = Query.query(Criteria.where("_id").is(userId).and("status").is("ACTIVE")
                .and("deletedAt").is(null));
        Update changes = new Update().set("fullName", valid.fullName())
                .set("profile.favoriteSports", valid.favoriteSports())
                .set("profile.skillLevels", valid.skillLevels());
        // The partial unique phone index includes strings, including "". Unset an empty phone instead.
        if (valid.phone() == null) changes.unset("phone");
        else changes.set("phone", valid.phone());

        UserDocument saved;
        try {
            // Update only editable fields, preserving simultaneous admin/no-show changes.
            saved = mongo.findAndModify(query, changes, FindAndModifyOptions.options().returnNew(true), UserDocument.class);
        } catch (DuplicateKeyException ex) {
            throw new AppException(ErrorCode.PHONE_ALREADY_EXISTS, "Số điện thoại đã được sử dụng");
        }
        if (saved == null) {
            throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản không còn hoạt động; hồ sơ chưa được cập nhật");
        }
        boolean published = events.publishEvent("UserUpdated", payload) != null;
        return new UpdateResult(ProfileResponse.from(saved), published);
    }

    private UserDocument activeUser(String userId) {
        if (userId == null || userId.isBlank()) {
            throw new AppException(ErrorCode.UNAUTHORIZED, "Cần đăng nhập để xem hoặc sửa hồ sơ");
        }
        UserDocument user = users.findById(userId)
                .filter(u -> u.getDeletedAt() == null)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy người dùng"));
        if (!"ACTIVE".equals(user.getStatus())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản không hoạt động");
        }
        return user;
    }

    private UpdateProfileRequest validate(UpdateProfileRequest request) {
        if (request == null) throw invalid("Dữ liệu hồ sơ không được để trống");
        String name = request.fullName() == null ? "" : request.fullName().trim();
        if (name.isEmpty() || name.length() > 150) throw invalid("Họ tên cần từ 1 đến 150 ký tự");
        String phone = request.phone() == null ? "" : request.phone().trim();
        if (phone.startsWith("+84")) phone = "0" + phone.substring(3);
        if (!phone.isEmpty() && !phone.matches("0[0-9]{9}")) {
            throw invalid("Số điện thoại cần 10 chữ số bắt đầu bằng 0 hoặc dạng +84 tương ứng");
        }
        if (request.favoriteSports() == null || request.skillLevels() == null) {
            throw invalid("favoriteSports và skillLevels là bắt buộc; có thể gửi [] và {}");
        }
        if (request.favoriteSports().size() > 50 || request.skillLevels().size() > 50) {
            throw invalid("Chỉ được khai báo tối đa 50 môn thể thao");
        }
        Set<String> favorites = new LinkedHashSet<>();
        for (String sport : request.favoriteSports()) favorites.add(sportCode(sport));
        Map<String, Integer> levels = new LinkedHashMap<>();
        request.skillLevels().forEach((rawSport, level) -> {
            String sport = sportCode(rawSport);
            if (level == null || level < 1 || level > 5) throw invalid("Trình độ môn chơi cần là số nguyên từ 1 đến 5");
            if (!favorites.contains(sport)) throw invalid("Chỉ khai báo trình độ cho môn trong favoriteSports");
            if (levels.putIfAbsent(sport, level) != null) throw invalid("Mã môn thể thao trong skillLevels bị trùng");
        });
        if (!favorites.isEmpty()) {
            Set<String> activeSports = categories.findByTypeAndActiveTrue("SPORT").stream()
                    .map(CategoryDocument::getCode).collect(Collectors.toSet());
            if (!activeSports.containsAll(favorites)) throw invalid("Môn thể thao không tồn tại hoặc đã ngừng áp dụng");
        }
        return new UpdateProfileRequest(name, phone.isEmpty() ? null : phone,
                new ArrayList<>(favorites), levels);
    }

    private String sportCode(String code) {
        String normalized = code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
        if (!normalized.matches("[A-Z0-9][A-Z0-9_-]{0,63}")) throw invalid("Mã môn thể thao không hợp lệ");
        return normalized;
    }

    private AppException invalid(String message) {
        return new AppException(ErrorCode.INVALID_REQUEST, message);
    }

    public record UpdateResult(ProfileResponse profile, boolean eventPublished) {}
}
