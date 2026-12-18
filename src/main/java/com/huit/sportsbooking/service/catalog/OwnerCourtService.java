package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.service.account.AuditService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataAccessException;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class OwnerCourtService {
    private final OwnerFacilityService access;
    private final CourtMongoRepository courts;
    private final CategoryMongoRepository categories;
    private final MongoTemplate mongo;
    private final AuditService audit;
    private final FacilityCacheInvalidator cache;
    private final TransactionTemplate transactions;

    public OwnerCourtService(OwnerFacilityService access, CourtMongoRepository courts, CategoryMongoRepository categories,
                              MongoTemplate mongo, AuditService audit, FacilityCacheInvalidator cache,
                              @Qualifier("mongoTransactionManager") PlatformTransactionManager manager) {
        this.access = access;
        this.courts = courts;
        this.categories = categories;
        this.mongo = mongo;
        this.audit = audit;
        this.cache = cache;
        this.transactions = new TransactionTemplate(manager);
    }

    public ManagedCourtPage list(String actorId, String role, String facilityId, String keyword,
                                  String sportCode, String status, int page, int size) {
        access.requireAccess(actorId, role, facilityId);
        if (page < 0 || size < 1 || size > 100) throw invalid("page phải >= 0; size phải từ 1 đến 100");
        List<Criteria> filters = new ArrayList<>();
        filters.add(Criteria.where("facilityId").is(facilityId));
        if (sportCode != null) filters.add(Criteria.where("sportCode").is(code(sportCode)));
        if (status != null) filters.add(Criteria.where("status").is(readStatus(status)));
        if (keyword != null && !keyword.isBlank()) filters.add(Criteria.where("name")
                .regex(Pattern.compile(Pattern.quote(text(keyword, "Từ khóa", 100)), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE)));
        Criteria criteria = new Criteria().andOperator(filters.toArray(Criteria[]::new));
        long total = mongo.count(Query.query(criteria), CourtDocument.class);
        List<CourtResponse> items = mongo.find(Query.query(criteria).with(Sort.by("_id"))
                .skip((long) page * size).limit(size), CourtDocument.class).stream().map(this::response).toList();
        return new ManagedCourtPage(items, page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }

    public CourtResponse get(String actorId, String role, String facilityId, String courtId) {
        access.requireAccess(actorId, role, facilityId);
        return response(courtInFacility(facilityId, courtId));
    }

    public WriteResult create(String actorId, String role, String facilityId, ManageCourtRequest request, String ip) {
        CourtDocument saved;
        try {
            saved = transactions.execute(tx -> {
                FacilityDocument facility = access.requireAccess(actorId, role, facilityId);
                CourtDocument data = validate(facility, request);
                guardFacility(facility, data.getSportCode());
                data.setId(IdGenerator.nextId("COURT"));
                data.setFacilityId(facilityId);
                return courts.insert(data);
            });
        } catch (DataAccessException ex) {
            if (!MongoWriteConflicts.isConflict(ex)) throw ex;
            throw new AppException(ErrorCode.FACILITY_CHANGED, "Cơ sở vừa được thay đổi; vui lòng tải lại");
        }
        return completed(actorId, role, Objects.requireNonNull(saved), "COURT_CREATED", ip);
    }

    public WriteResult update(String actorId, String role, String facilityId, String courtId, ManageCourtRequest request, String ip) {
        CourtDocument saved;
        try {
            saved = transactions.execute(tx -> {
                FacilityDocument facility = access.requireAccess(actorId, role, facilityId);
                CourtDocument current = courtInFacility(facilityId, courtId);
                if ("MAINTENANCE".equals(current.getStatus())) {
                    throw new AppException(ErrorCode.COURT_UNDER_MAINTENANCE, "Cần hoàn tất bảo trì qua UC24 trước khi sửa sân");
                }
                CourtDocument data = validate(facility, request);
                if (!current.getSportCode().equals(data.getSportCode())) throw invalid("Không được đổi môn của sân đã tạo");
                guardFacility(facility, data.getSportCode());
                Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(courtId),
                        Criteria.where("facilityId").is(facilityId), Criteria.where("status").is(current.getStatus()),
                        version("catalogVersion", current.getCatalogVersion())));
                Update changes = new Update().set("name", data.getName()).set("status", data.getStatus())
                        .set("maxPlayers", data.getMaxPlayers()).set("attributes", data.getAttributes())
                        .set("amenities", data.getAmenities()).inc("catalogVersion", 1L);
                CourtDocument changed = mongo.findAndModify(query, changes, FindAndModifyOptions.options().returnNew(true), CourtDocument.class);
                if (changed == null) throw new AppException(ErrorCode.COURT_CHANGED, "Sân vừa được thay đổi; vui lòng tải lại");
                return changed;
            });
        } catch (DataAccessException ex) {
            if (!MongoWriteConflicts.isConflict(ex)) throw ex;
            throw new AppException(ErrorCode.COURT_CHANGED, "Sân hoặc cơ sở vừa được thay đổi; vui lòng tải lại");
        }
        return completed(actorId, role, Objects.requireNonNull(saved), "COURT_UPDATED", ip);
    }

    private WriteResult completed(String actorId, String role, CourtDocument saved, String event, String ip) {
        // Both side effects run only after the Mongo transaction has committed.
        boolean cleared = cache.invalidate(saved.getFacilityId());
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "COURT", saved.getId(), event, ip);
        return new WriteResult(response(saved), recorded, cleared);
    }

    private void guardFacility(FacilityDocument facility, String sport) {
        Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(facility.getId()),
                Criteria.where("ownerId").is(facility.getOwnerId()), Criteria.where("status").is("ACTIVE"),
                Criteria.where("sports").is(sport), version("catalogVersion", facility.getCatalogVersion())));
        var result = mongo.updateFirst(query, new Update().inc("catalogVersion", 1L), FacilityDocument.class);
        if (result.getModifiedCount() != 1) throw new AppException(ErrorCode.FACILITY_CHANGED, "Cơ sở vừa được thay đổi; vui lòng tải lại");
    }

    private Criteria version(String field, long value) {
        return value == 0 ? new Criteria().orOperator(Criteria.where(field).is(0), Criteria.where(field).exists(false))
                : Criteria.where(field).is(value);
    }

    private CourtDocument courtInFacility(String facilityId, String courtId) {
        if (courtId == null || !courtId.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("Mã sân không hợp lệ");
        return courts.findById(courtId).filter(c -> facilityId.equals(c.getFacilityId()))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy sân trong cơ sở này"));
    }

    private CourtDocument validate(FacilityDocument facility, ManageCourtRequest request) {
        if (!"ACTIVE".equals(facility.getStatus())) throw new AppException(ErrorCode.FACILITY_INACTIVE, "Cần kích hoạt cơ sở trước khi tạo hoặc sửa sân");
        if (request == null) throw invalid("Cần gửi thông tin sân");
        String sport = code(request.sportCode());
        if (facility.getSports() == null || !facility.getSports().contains(sport) || !activeCodes("SPORT").contains(sport)) {
            throw invalid("Môn phải đang áp dụng và thuộc cơ sở");
        }
        if (request.maxPlayers() == null || request.maxPlayers() < 1 || request.maxPlayers() > 100) throw invalid("maxPlayers cần là số nguyên 1–100");
        String status = readStatus(request.status());
        if ("MAINTENANCE".equals(status)) throw invalid("Trạng thái bảo trì do UC24 quản lý");
        if (request.attributes() == null || request.attributes().isEmpty() || request.attributes().size() > 30) throw invalid("attributes cần 1–30 trường, gồm surface hoặc floor");
        Map<String, Object> attributes = new LinkedHashMap<>();
        request.attributes().forEach((key, value) -> {
            if (key == null || !key.matches("[A-Za-z][A-Za-z0-9_]{0,63}")) throw invalid("Tên thuộc tính không hợp lệ");
            if (value instanceof String s) attributes.put(key, text(s, "Giá trị thuộc tính", 200));
            else if (value instanceof Boolean || value instanceof Number n && Double.isFinite(n.doubleValue())) attributes.put(key, value);
            else throw invalid("Thuộc tính chỉ nhận chuỗi, boolean hoặc số hữu hạn");
        });
        Set<String> surfaces = activeCodes("SURFACE");
        String chosenSurface = null;
        for (String key : List.of("surface", "floor")) {
            if (attributes.containsKey(key)) {
                if (!(attributes.get(key) instanceof String value)) throw invalid("Mặt sân cần là mã danh mục SURFACE");
                String surface = code(value);
                if (!surfaces.contains(surface) || chosenSurface != null && !chosenSurface.equals(surface)) throw invalid("Mặt sân không hợp lệ hoặc surface/floor không khớp");
                chosenSurface = surface;
                attributes.put(key, surface);
            }
        }
        if (chosenSurface == null) throw invalid("Cần khai báo attributes.surface hoặc attributes.floor");
        boolean isFootball = "FOOTBALL5".equals(sport) || "FOOTBALL7".equals(sport);
        if (isFootball) {
            if (Boolean.TRUE.equals(attributes.get("covered"))) {
                throw invalid("Sân bóng đá không áp dụng mái che");
            }
            if (Boolean.FALSE.equals(attributes.get("lighting"))) {
                throw invalid("Sân bóng đá bắt buộc phải có đèn chiếu sáng (mở ban đêm từ 18:00)");
            }
            attributes.put("covered", false);
            attributes.put("lighting", true);
        }
        if (request.amenities() == null || request.amenities().size() > 50) throw invalid("amenities là bắt buộc, tối đa 50 mục, có thể gửi []");
        Set<String> activeAmenities = activeCodes("AMENITY");
        Set<String> amenities = new LinkedHashSet<>();
        for (String value : request.amenities()) amenities.add(code(value));
        if (!amenities.isEmpty() && !activeAmenities.containsAll(amenities)) throw invalid("Tiện ích không tồn tại hoặc đã ngừng áp dụng");
        if (isFootball && activeAmenities.contains("LIGHTING_NIGHT")) {
            amenities.add("LIGHTING_NIGHT");
        }
        CourtDocument data = new CourtDocument();
        data.setSportCode(sport);
        data.setName(text(request.name(), "Tên sân", 150));
        data.setStatus(status);
        data.setMaxPlayers(request.maxPlayers());
        data.setAttributes(attributes);
        data.setAmenities(new ArrayList<>(amenities));
        return data;
    }

    private Set<String> activeCodes(String type) {
        return categories.findByTypeAndActiveTrue(type).stream().map(c -> c.getCode()).collect(Collectors.toSet());
    }
    private String code(String value) {
        String result = text(value, "Mã danh mục", 64).toUpperCase(Locale.ROOT);
        if (!result.matches("[A-Z0-9][A-Z0-9_-]{0,63}")) throw invalid("Mã danh mục không hợp lệ");
        return result;
    }
    private String readStatus(String value) {
        String result = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        if (!Set.of("ACTIVE", "INACTIVE", "MAINTENANCE").contains(result)) throw invalid("Trạng thái sân không hợp lệ");
        return result;
    }
    private String text(String value, String field, int max) {
        if (value == null || value.isBlank() || value.trim().length() > max) throw invalid(field + " cần 1–" + max + " ký tự");
        return value.trim();
    }
    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
    private CourtResponse response(CourtDocument c) {
        return new CourtResponse(c.getId(), c.getFacilityId(), c.getSportCode(), c.getName(), c.getStatus(), c.getMaxPlayers(),
                c.getAttributes() == null ? Map.of() : c.getAttributes(), c.getAmenities() == null ? List.of() : c.getAmenities());
    }
    public record WriteResult(CourtResponse court, boolean auditRecorded, boolean cacheCleared) {}
}
