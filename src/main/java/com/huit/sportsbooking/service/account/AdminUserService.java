package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.account.AdminUserPage;
import com.huit.sportsbooking.dto.account.AdminUserResponse;
import com.huit.sportsbooking.model.enums.UserRole;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

@Service
public class AdminUserService {
    private final MongoTemplate mongo;
    private final UserMongoRepository users;
    private final AuditService audit;

    public AdminUserService(MongoTemplate mongo, UserMongoRepository users, AuditService audit) {
        this.mongo = mongo;
        this.users = users;
        this.audit = audit;
    }

    public AdminUserPage list(String keyword, String role, String status, int page, int size) {
        if (page < 0 || size < 1 || size > 100) throw invalid("page phải >= 0; size phải từ 1 đến 100");
        List<Criteria> filters = new ArrayList<>();
        filters.add(Criteria.where("deletedAt").is(null));
        if (role != null) filters.add(Criteria.where("role").is(role(role)));
        if (status != null) filters.add(Criteria.where("status").is(status(status)));
        if (keyword != null && !keyword.isBlank()) {
            String value = keyword.trim();
            if (value.length() > 100) throw invalid("Từ khóa tối đa 100 ký tự");
            Pattern literal = Pattern.compile(Pattern.quote(value), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
            filters.add(new Criteria().orOperator(Criteria.where("fullName").regex(literal),
                    Criteria.where("email").regex(literal), Criteria.where("phone").regex(literal)));
        }
        Criteria criteria = new Criteria().andOperator(filters.toArray(Criteria[]::new));
        long total = mongo.count(Query.query(criteria), UserDocument.class);
        Query query = Query.query(criteria).with(Sort.by(Sort.Order.desc("createdAt"), Sort.Order.asc("_id")))
                .skip((long) page * size).limit(size);
        // Exclude internal fields at the database boundary as well as the response DTO boundary.
        query.fields().include("_id", "fullName", "email", "phone", "role", "status", "createdAt");
        List<AdminUserResponse> items = mongo.find(query, UserDocument.class).stream().map(AdminUserResponse::from).toList();
        return new AdminUserPage(items, page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }

    public ChangeResult changeStatus(String actorId, String id, String value, String ip) {
        String next = status(value);
        if (actorId.equals(id) && "LOCKED".equals(next)) throw forbidden("Không được tự khóa tài khoản quản trị đang sử dụng");
        return change(actorId, id, "status", next, ip);
    }

    public ChangeResult changeRole(String actorId, String id, String value, String ip) {
        String next = role(value);
        if (actorId.equals(id) && !"ADMIN".equals(next)) throw forbidden("Không được tự hạ quyền tài khoản quản trị đang sử dụng");
        return change(actorId, id, "role", next, ip);
    }

    private ChangeResult change(String actorId, String id, String field, String next, String ip) {
        if (id == null || id.isBlank() || id.length() > 128) throw invalid("Mã tài khoản không hợp lệ");
        UserDocument current = users.findById(id).filter(u -> u.getDeletedAt() == null)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy tài khoản"));
        String before = "role".equals(field) ? current.getRole() : current.getStatus();
        if (next.equals(before)) return new ChangeResult(AdminUserResponse.from(current), true, false);
        Criteria version = current.getAuthVersion() == 0
                ? new Criteria().orOperator(Criteria.where("authVersion").is(0), Criteria.where("authVersion").exists(false))
                : Criteria.where("authVersion").is(current.getAuthVersion());
        Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(id),
                Criteria.where("deletedAt").is(null), Criteria.where("role").is(current.getRole()),
                Criteria.where("status").is(current.getStatus()), version));
        UserDocument updated = mongo.findAndModify(query, new Update().set(field, next).inc("authVersion", 1L),
                FindAndModifyOptions.options().returnNew(true), UserDocument.class);
        if (updated == null) throw new AppException(ErrorCode.ACCOUNT_CHANGED, "Tài khoản vừa được thay đổi; vui lòng tải lại");
        boolean recorded = audit.record(actorId, "ADMIN", "DATA_CHANGE", "USER", id,
                "USER_" + field.toUpperCase(Locale.ROOT) + "_CHANGED " + before + " -> " + next, ip);
        return new ChangeResult(AdminUserResponse.from(updated), recorded, true);
    }

    private String role(String value) {
        String normalized = normalize(value);
        try {
            return UserRole.valueOf(normalized).name();
        } catch (IllegalArgumentException ex) {
            throw invalid("Vai trò phải là CUSTOMER, STAFF, OWNER hoặc ADMIN");
        }
    }

    private String status(String value) {
        String normalized = normalize(value);
        if (!"ACTIVE".equals(normalized) && !"LOCKED".equals(normalized)) throw invalid("Trạng thái phải là ACTIVE hoặc LOCKED");
        return normalized;
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
    }

    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
    private AppException forbidden(String message) { return new AppException(ErrorCode.FORBIDDEN, message); }

    public record ChangeResult(AdminUserResponse user, boolean auditRecorded, boolean changed) {}
}
