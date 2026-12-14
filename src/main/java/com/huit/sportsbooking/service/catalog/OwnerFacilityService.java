package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.repository.mongo.*;
import com.huit.sportsbooking.service.account.AuditService;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.geo.GeoJsonPoint;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

import java.time.LocalTime;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class OwnerFacilityService {
    private final FacilityMongoRepository facilities;
    private final UserMongoRepository users;
    private final CategoryMongoRepository categories;
    private final CourtMongoRepository courts;
    private final MongoTemplate mongo;
    private final AuditService audit;
    private final FacilityCacheInvalidator cache;

    public OwnerFacilityService(FacilityMongoRepository facilities, UserMongoRepository users,
                                 CategoryMongoRepository categories, CourtMongoRepository courts,
                                 MongoTemplate mongo, AuditService audit, FacilityCacheInvalidator cache) {
        this.facilities = facilities;
        this.users = users;
        this.categories = categories;
        this.courts = courts;
        this.mongo = mongo;
        this.audit = audit;
        this.cache = cache;
    }

    public ManagedFacilityPage list(String actorId, String role, String keyword, String status, int page, int size) {
        requireManager(role);
        if (page < 0 || size < 1 || size > 100) throw invalid("page phải >= 0; size phải từ 1 đến 100");
        List<Criteria> filters = new ArrayList<>();
        if (!"ADMIN".equals(role)) filters.add(Criteria.where("ownerId").is(actorId));
        if (status != null) filters.add(Criteria.where("status").is(status(status)));
        if (keyword != null && !keyword.isBlank()) {
            String value = text(keyword, "Từ khóa", 100);
            filters.add(Criteria.where("name").regex(Pattern.compile(Pattern.quote(value), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE)));
        }
        Criteria criteria = filters.isEmpty() ? new Criteria() : new Criteria().andOperator(filters.toArray(Criteria[]::new));
        long total = mongo.count(Query.query(criteria), FacilityDocument.class);
        Query query = Query.query(criteria).with(Sort.by("_id")).skip((long) page * size).limit(size);
        List<ManagedFacilityResponse> items = mongo.find(query, FacilityDocument.class).stream().map(ManagedFacilityResponse::from).toList();
        return new ManagedFacilityPage(items, page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }

    public ManagedFacilityResponse get(String actorId, String role, String id) {
        return ManagedFacilityResponse.from(requireAccess(actorId, role, id));
    }

    public WriteResult create(String actorId, String role, ManageFacilityRequest request, String ip) {
        requireManager(role);
        FacilityDocument data = validate(request);
        String ownerId = request.ownerId();
        if ("OWNER".equals(role)) {
            if (ownerId != null && !ownerId.isBlank() && !actorId.equals(ownerId.trim())) throw forbidden();
            ownerId = actorId;
        } else {
            ownerId = text(ownerId, "ownerId", 128);
        }
        String selectedOwner = ownerId;
        users.findById(selectedOwner).filter(u -> u.getDeletedAt() == null && "ACTIVE".equals(u.getStatus()) && "OWNER".equals(u.getRole()))
                .orElseThrow(() -> invalid("Chủ cơ sở phải là tài khoản OWNER đang hoạt động"));
        data.setId(IdGenerator.nextId("FAC"));
        data.setOwnerId(selectedOwner);
        FacilityDocument saved = facilities.insert(data);
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "FACILITY", saved.getId(), "FACILITY_CREATED", ip);
        return new WriteResult(ManagedFacilityResponse.from(saved), recorded, true);
    }

    public WriteResult update(String actorId, String role, String id, ManageFacilityRequest request, String ip) {
        FacilityDocument current = requireAccess(actorId, role, id);
        FacilityDocument data = validate(request);
        if (request.ownerId() != null && !request.ownerId().trim().equals(current.getOwnerId())) {
            throw invalid("UC05 không hỗ trợ chuyển chủ cơ sở");
        }
        boolean incompatibleCourt = courts.findByFacilityIdAndStatus(id, "ACTIVE").stream()
                .anyMatch(c -> !data.getSports().contains(c.getSportCode()));
        if (incompatibleCourt) throw new AppException(ErrorCode.FACILITY_HAS_ACTIVE_COURTS, "Không được bỏ môn vẫn còn sân ACTIVE");
        Criteria version = current.getCatalogVersion() == 0
                ? new Criteria().orOperator(Criteria.where("catalogVersion").is(0), Criteria.where("catalogVersion").exists(false))
                : Criteria.where("catalogVersion").is(current.getCatalogVersion());
        Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(id),
                Criteria.where("ownerId").is(current.getOwnerId()), version));
        Update changes = new Update().set("name", data.getName()).set("address", data.getAddress())
                .set("location", data.getLocation()).set("hours", data.getHours()).set("sports", data.getSports())
                .set("status", data.getStatus()).inc("catalogVersion", 1L);
        FacilityDocument saved = mongo.findAndModify(query, changes, FindAndModifyOptions.options().returnNew(true), FacilityDocument.class);
        if (saved == null) throw new AppException(ErrorCode.FACILITY_CHANGED, "Cơ sở vừa được thay đổi; vui lòng tải lại");
        boolean cleared = cache.invalidate(id);
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "FACILITY", id, "FACILITY_UPDATED", ip);
        return new WriteResult(ManagedFacilityResponse.from(saved), recorded, cleared);
    }

    /** Shared ownership check for UC05, UC06 and future pricing services. */
    public FacilityDocument requireAccess(String actorId, String role, String id) {
        requireManager(role);
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("Mã cơ sở không hợp lệ");
        FacilityDocument facility = facilities.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy cơ sở"));
        if (!"ADMIN".equals(role) && !actorId.equals(facility.getOwnerId())) throw forbidden();
        return facility;
    }

    private FacilityDocument validate(ManageFacilityRequest request) {
        if (request == null) throw invalid("Cần gửi thông tin cơ sở");
        FacilityDocument data = new FacilityDocument();
        data.setName(text(request.name(), "Tên cơ sở", 150));
        if (request.address() == null) throw invalid("Địa chỉ là bắt buộc");
        data.setAddress(new FacilityDocument.Address(text(request.address().street(), "Đường/số nhà", 250),
                text(request.address().district(), "Quận/huyện", 100), text(request.address().city(), "Tỉnh/thành", 100)));
        if (request.longitude() == null || request.latitude() == null || !Double.isFinite(request.longitude())
                || !Double.isFinite(request.latitude()) || Math.abs(request.longitude()) > 180 || Math.abs(request.latitude()) > 90) {
            throw invalid("Kinh độ cần trong [-180,180], vĩ độ trong [-90,90]");
        }
        data.setLocation(new GeoJsonPoint(request.longitude(), request.latitude()));
        var hours = request.hours();
        if (hours == null || hours.slotMinutes() == null || (hours.slotMinutes() != 30 && hours.slotMinutes() != 60)) {
            throw invalid("Hệ thống chỉ hỗ trợ khung giờ 30 phút hoặc 60 phút");
        }
        LocalTime open = hour(hours.open());
        LocalTime close = hour(hours.close());
        if (!open.isBefore(close)) throw invalid("Giờ mở phải trước giờ đóng trong cùng ngày");
        data.setHours(new FacilityDocument.Hours(hours.open(), hours.close(), hours.slotMinutes()));
        if (request.sports() == null || request.sports().isEmpty() || request.sports().size() > 50) throw invalid("Cần từ 1 đến 50 môn thể thao");
        Set<String> sports = new LinkedHashSet<>();
        for (String sport : request.sports()) sports.add(text(sport, "Mã môn", 64).toUpperCase(Locale.ROOT));
        Set<String> active = categories.findByTypeAndActiveTrue("SPORT").stream().map(c -> c.getCode()).collect(Collectors.toSet());
        if (!active.containsAll(sports)) throw invalid("Môn thể thao không tồn tại hoặc đã ngừng áp dụng");
        data.setSports(new ArrayList<>(sports));
        data.setStatus(status(request.status()));
        return data;
    }

    private LocalTime hour(String value) {
        if (value == null || !value.matches("(?:[01][0-9]|2[0-3]):00")) throw invalid("Giờ cần dạng HH:00 từ 00:00 đến 23:00");
        return LocalTime.parse(value);
    }

    private String status(String value) {
        String result = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        if (!"ACTIVE".equals(result) && !"INACTIVE".equals(result)) throw invalid("Trạng thái phải là ACTIVE hoặc INACTIVE");
        return result;
    }

    private String text(String value, String field, int max) {
        if (value == null || value.isBlank() || value.trim().length() > max) throw invalid(field + " cần từ 1 đến " + max + " ký tự");
        return value.trim();
    }

    private void requireManager(String role) {
        if (!"OWNER".equals(role) && !"ADMIN".equals(role)) throw forbidden();
    }
    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
    private AppException forbidden() { return new AppException(ErrorCode.FORBIDDEN, "Bạn không có quyền quản lý cơ sở này"); }
    public record WriteResult(ManagedFacilityResponse facility, boolean auditRecorded, boolean cacheCleared) {}
}
