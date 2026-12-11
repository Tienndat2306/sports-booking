package com.huit.sportsbooking.service.account;

import com.datastax.oss.driver.api.core.uuid.Uuids;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.dto.account.AuthResponse;
import com.huit.sportsbooking.dto.account.ChangePasswordRequest;
import com.huit.sportsbooking.dto.account.GoogleLoginRequest;
import com.huit.sportsbooking.dto.account.PasswordLoginRequest;
import com.huit.sportsbooking.dto.account.RegisterRequest;
import com.huit.sportsbooking.model.cassandra.AuditByDayType;
import com.huit.sportsbooking.model.cassandra.AuditByUser;
import com.huit.sportsbooking.model.enums.UserRole;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.model.neo4j.PlayerNode;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class AccountServiceImpl implements AccountService {
    private static final Logger log = LoggerFactory.getLogger(AccountServiceImpl.class);
    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[a-z0-9._-]{3,32}$");
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private final UserMongoRepository users;
    private final PlayerNeo4jRepository players;
    private final CassandraOperations cassandra;
    private final GoogleIdentityVerifier google;
    private final SessionService sessions;
    private final LoginRateLimiter rateLimiter;
    private final MongoTemplate mongo;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    public AccountServiceImpl(UserMongoRepository users, PlayerNeo4jRepository players,
                              CassandraOperations cassandra, GoogleIdentityVerifier google,
                              SessionService sessions, LoginRateLimiter rateLimiter, MongoTemplate mongo) {
        this.users = users;
        this.players = players;
        this.cassandra = cassandra;
        this.google = google;
        this.sessions = sessions;
        this.rateLimiter = rateLimiter;
        this.mongo = mongo;
    }

    @Override
    public AuthResponse loginOrRegisterGoogle(GoogleLoginRequest request, String ipAddress) {
        rateLimiter.check(ipAddress);
        if (request == null) throw new AppException(ErrorCode.INVALID_REQUEST, "Cần gửi Google ID token");
        GoogleIdentityVerifier.GoogleIdentity identity = google.verify(request.idToken());
        UserDocument user = resolveGoogleUser(identity);
        requireActive(user);
        SessionService.SessionToken session = sessions.create(user.getId());
        recordAuditLog(user.getId(), user.getRole(), "LOGIN", "Đăng nhập Google thành công", ipAddress);
        return toAuthResponse(user, session);
    }

    @Override
    public AuthResponse loginWithPassword(PasswordLoginRequest request, String ipAddress) {
        rateLimiter.check(ipAddress);
        if (request == null || request.identifier() == null || request.identifier().isBlank()
                || request.password() == null || request.password().isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng nhập email hoặc tên đăng nhập và mật khẩu");
        }
        String trimmed = request.identifier().trim();
        String lower = trimmed.toLowerCase(Locale.ROOT);
        Optional<UserDocument> found = trimmed.contains("@")
                ? users.findByEmail(lower).or(() -> users.findByEmail(trimmed))
                : users.findByUsername(lower)
                        .or(() -> users.findByUsername(trimmed))
                        .or(() -> users.findByEmail(lower));
        UserDocument user = found.orElse(null);
        if (user == null || user.getPasswordHash() == null || !passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw new AppException(ErrorCode.UNAUTHORIZED, "Email/tên đăng nhập hoặc mật khẩu không đúng");
        }
        requireActive(user);
        SessionService.SessionToken session = sessions.create(user.getId());
        recordAuditLog(user.getId(), user.getRole(), "LOGIN", "Đăng nhập bằng tài khoản/mật khẩu", ipAddress);
        return toAuthResponse(user, session);
    }

    @Override
    public AuthResponse registerWithPassword(RegisterRequest request, String ipAddress) {
        rateLimiter.check(ipAddress);
        if (request == null) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Thiếu thông tin đăng ký");
        }
        String username = request.username() == null ? "" : request.username().trim().toLowerCase(Locale.ROOT);
        String email = request.email() == null ? "" : request.email().trim().toLowerCase(Locale.ROOT);
        String fullName = request.fullName() == null ? "" : request.fullName().trim();
        String password = request.password() == null ? "" : request.password();
        if (!USERNAME_PATTERN.matcher(username).matches()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Tên đăng nhập từ 3–32 ký tự (chữ thường, số, ., _, -)");
        }
        if (!EMAIL_PATTERN.matcher(email).matches()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Email không đúng định dạng");
        }
        if (fullName.isEmpty() || fullName.length() > 150) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Họ và tên phải từ 1 đến 150 ký tự");
        }
        if (password.length() < 6 || password.length() > 128) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Mật khẩu phải từ 6 đến 128 ký tự");
        }
        if (users.findByUsername(username).isPresent() || users.findByEmail(email).isPresent()) {
            throw new AppException(ErrorCode.ACCOUNT_ALREADY_EXISTS, "Tên đăng nhập hoặc email đã được sử dụng");
        }
        UserDocument created = new UserDocument();
        created.setId(IdGenerator.nextId("01JU"));
        created.setUsername(username);
        created.setEmail(email);
        created.setFullName(fullName);
        created.setPasswordHash(passwordEncoder.encode(password));
        created.setRole("CUSTOMER");
        created.setStatus("ACTIVE");
        created.setCreatedAt(Instant.now());
        created.setProfile(new UserDocument.Profile(List.of(), Map.of()));
        UserDocument saved;
        try {
            saved = users.insert(created);
        } catch (DuplicateKeyException ex) {
            throw new AppException(ErrorCode.ACCOUNT_ALREADY_EXISTS, "Tên đăng nhập hoặc email đã được sử dụng");
        }
        try {
            players.save(new PlayerNode(saved.getId(), saved.getFullName(), saved.getCreatedAt()));
        } catch (Exception ex) {
            log.warn("Chưa đồng bộ được Player cho người dùng {}", saved.getId());
        }
        SessionService.SessionToken session = sessions.create(saved.getId());
        recordAuditLog(saved.getId(), saved.getRole(), "LOGIN", "Đăng ký tài khoản mới thành công", ipAddress);
        return toAuthResponse(saved, session);
    }

    private AuthResponse toAuthResponse(UserDocument user, SessionService.SessionToken session) {
        return new AuthResponse(session.token(), user.getId(), user.getFullName(),
                user.getPhone() == null ? "" : user.getPhone(), user.getRole(), session.expiresIn());
    }

    @Override
    public void changePassword(String userId, ChangePasswordRequest request, String ipAddress) {
        if (request == null || request.newPassword() == null || request.newPassword().length() < 6 || request.newPassword().length() > 128) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Mật khẩu mới phải từ 6 đến 128 ký tự");
        }
        UserDocument user = users.findById(userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy tài khoản"));
        requireActive(user);
        if (user.getPasswordHash() != null && !user.getPasswordHash().isBlank()) {
            String cur = request.currentPassword() == null ? "" : request.currentPassword();
            if (cur.isEmpty() || !passwordEncoder.matches(cur, user.getPasswordHash())) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Mật khẩu hiện tại không đúng");
            }
        }
        user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
        users.save(user);
        recordAuditLog(user.getId(), user.getRole(), "DATA_CHANGE", "Cập nhật mật khẩu tài khoản", ipAddress);
    }

    private UserDocument resolveGoogleUser(GoogleIdentityVerifier.GoogleIdentity identity) {
        var linked = users.findByGoogleSubject(identity.subject());
        if (linked.isPresent()) return linked.get();
        var existing = users.findByEmail(identity.email());
        if (existing.isPresent()) {
            UserDocument user = existing.get();
            requireActive(user);
            // Email alone is not a stable Google identifier. Only auto-link a verified email
            // for which Google is authoritative, and never replace an existing subject.
            if (!identity.authoritativeEmail() || user.getGoogleSubject() != null) throw linkRequired();
            try {
                UserDocument bound = mongo.findAndModify(Query.query(Criteria.where("_id").is(user.getId())
                                .and("googleSubject").is(null).and("status").is("ACTIVE").and("deletedAt").is(null)),
                        new Update().set("googleSubject", identity.subject()),
                        FindAndModifyOptions.options().returnNew(true), UserDocument.class);
                if (bound != null) return bound;
            } catch (DuplicateKeyException ex) {
                // A concurrent login may have linked the same Google identity first.
            }
            return users.findByGoogleSubject(identity.subject()).filter(u -> u.getId().equals(user.getId()))
                    .orElseThrow(this::linkRequired);
        }
        UserDocument created = new UserDocument();
        created.setId(IdGenerator.nextId("01JU"));
        created.setGoogleSubject(identity.subject());
        created.setEmail(identity.email());
        created.setFullName(identity.name());
        created.setRole("CUSTOMER");
        created.setStatus("ACTIVE");
        created.setCreatedAt(Instant.now());
        created.setProfile(new UserDocument.Profile(List.of(), Map.of()));
        UserDocument saved;
        try {
            saved = users.insert(created);
        } catch (DuplicateKeyException ex) {
            return users.findByGoogleSubject(identity.subject()).orElseThrow(this::linkRequired);
        }
        try {
            players.save(new PlayerNode(saved.getId(), saved.getFullName(), saved.getCreatedAt()));
        } catch (Exception ex) {
            log.warn("Chưa đồng bộ được Player cho người dùng {}", saved.getId());
        }
        return saved;
    }

    private void requireActive(UserDocument user) {
        if (user.getDeletedAt() != null || !"ACTIVE".equals(user.getStatus())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Tài khoản không hoạt động");
        }
        try {
            UserRole.valueOf(user.getRole());
        } catch (IllegalArgumentException | NullPointerException ex) {
            throw new AppException(ErrorCode.FORBIDDEN, "Vai trò tài khoản không hợp lệ");
        }
    }

    private AppException linkRequired() {
        return new AppException(ErrorCode.ACCOUNT_LINK_REQUIRED,
                "Email đã thuộc tài khoản khác hoặc cần được liên kết Google riêng");
    }

    @Override
    public UserDocument getCurrentUserProfile(String userId) {
        UserDocument user = users.findById(userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy người dùng"));
        requireActive(user);
        return user;
    }

    @Override
    public void logout(String userId, String authorization, String ipAddress) {
        sessions.revoke(authorization);
        recordAuditLog(userId, "USER", "LOGOUT", "Người dùng đăng xuất", ipAddress);
    }

    private void recordAuditLog(String userId, String role, String eventType, String detail, String ip) {
        LocalDate day = LocalDate.now(IdGenerator.VN_ZONE);
        UUID eventTime = Uuids.timeBased();
        AuditByDayType byDay = new AuditByDayType();
        byDay.setDay(day);
        byDay.setEventType(eventType);
        byDay.setEventTime(eventTime);
        byDay.setUserId(userId);
        byDay.setRole(role);
        byDay.setEntityType("AUTH");
        byDay.setEntityId(userId);
        byDay.setDetail(detail);
        byDay.setIp(ip);
        AuditByUser byUser = new AuditByUser();
        byUser.setUserId(userId);
        byUser.setMonth(YearMonth.from(day).toString());
        byUser.setEventTime(eventTime);
        byUser.setEventType(eventType);
        byUser.setEntityType("AUTH");
        byUser.setEntityId(userId);
        byUser.setDetail(detail);
        byUser.setIp(ip);
        try {
            cassandra.insert(byDay);
        } catch (Exception ex) {
            log.warn("Chưa ghi được audit theo ngày cho sự kiện {}", eventType);
        }
        try {
            cassandra.insert(byUser);
        } catch (Exception ex) {
            log.warn("Chưa ghi được audit theo người dùng cho sự kiện {}", eventType);
        }
    }
}
