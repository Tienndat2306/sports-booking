package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.*;
import com.huit.sportsbooking.dto.facility.*;
import com.huit.sportsbooking.model.mongo.*;
import com.huit.sportsbooking.repository.mongo.*;
import com.huit.sportsbooking.service.account.AuditService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataAccessException;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.*;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalTime;
import java.util.*;

@Service
public class OwnerPriceRuleService {
    private final OwnerFacilityService access;
    private final PriceRuleMongoRepository prices;
    private final CourtMongoRepository courts;
    private final CategoryMongoRepository categories;
    private final MongoTemplate mongo;
    private final FacilityCacheInvalidator cache;
    private final AuditService audit;
    private final TransactionTemplate transactions;

    public OwnerPriceRuleService(OwnerFacilityService access, PriceRuleMongoRepository prices, CourtMongoRepository courts,
            CategoryMongoRepository categories, MongoTemplate mongo, FacilityCacheInvalidator cache, AuditService audit,
            @Qualifier("mongoTransactionManager") PlatformTransactionManager manager) {
        this.access = access;
        this.prices = prices;
        this.courts = courts;
        this.categories = categories;
        this.mongo = mongo;
        this.cache = cache;
        this.audit = audit;
        this.transactions = new TransactionTemplate(manager);
    }

    public PriceRulePage list(String actorId, String role, String facilityId, String sportCode, String dayType,
                              String band, String scope, String courtId, int page, int size) {
        access.requireAccess(actorId, role, facilityId);
        if (page < 0 || size < 1 || size > 100) throw invalid("page phải >= 0; size phải 1–100");
        List<Criteria> filters = new ArrayList<>();
        filters.add(Criteria.where("facilityId").is(facilityId));
        if (sportCode != null) filters.add(Criteria.where("sportCode").is(code(sportCode)));
        if (dayType != null) filters.add(Criteria.where("dayType").is(choice(dayType, Set.of("WEEKDAY", "WEEKEND", "SUNDAY", "HOLIDAY"), "dayType")));
        if (band != null) filters.add(Criteria.where("band").is(choice(band, Set.of("PEAK", "OFFPEAK"), "band")));
        String selected = choice(scope, Set.of("ALL", "GENERAL", "COURT"), "scope");
        if (courtId != null) {
            if ("GENERAL".equals(selected)) throw invalid("Không kết hợp scope GENERAL với courtId");
            filters.add(Criteria.where("courtId").is(courtInFacility(facilityId, courtId).getId()));
        } else if ("GENERAL".equals(selected)) filters.add(Criteria.where("courtId").is(null));
        else if ("COURT".equals(selected)) filters.add(Criteria.where("courtId").ne(null));
        Criteria criteria = new Criteria().andOperator(filters.toArray(Criteria[]::new));
        long total = mongo.count(Query.query(criteria), PriceRuleDocument.class);
        List<PriceRuleResponse> items = mongo.find(Query.query(criteria).with(Sort.by("sportCode", "dayType", "fromTime", "_id"))
                .skip((long) page * size).limit(size), PriceRuleDocument.class).stream().map(PriceRuleResponse::from).toList();
        return new PriceRulePage(items, page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }

    public PriceRuleResponse get(String actorId, String role, String facilityId, String id) {
        access.requireAccess(actorId, role, facilityId);
        return PriceRuleResponse.from(ruleInFacility(facilityId, id));
    }

    public WriteResult create(String actorId, String role, String facilityId, ManagePriceRuleRequest request, String ip) {
        PriceRuleDocument saved;
        try {
            saved = transactions.execute(tx -> {
                FacilityDocument f = access.requireAccess(actorId, role, facilityId);
                PriceRuleDocument data = validate(f, request);
                guardFacility(f, data.getSportCode());
                rejectOverlap(data, null);
                data.setId(IdGenerator.nextId("PR"));
                return prices.insert(data);
            });
        } catch (DataAccessException ex) {
            if (!MongoWriteConflicts.isConflict(ex)) throw ex;
            throw changed();
        }
        return completed(actorId, role, Objects.requireNonNull(saved), "PRICE_RULE_CREATED", ip);
    }

    public WriteResult update(String actorId, String role, String facilityId, String id, ManagePriceRuleRequest request, String ip) {
        PriceRuleDocument saved;
        try {
            saved = transactions.execute(tx -> {
                FacilityDocument f = access.requireAccess(actorId, role, facilityId);
                PriceRuleDocument current = ruleInFacility(facilityId, id);
                PriceRuleDocument data = validate(f, request);
                if (!Objects.equals(current.getSportCode(), data.getSportCode()) || !Objects.equals(current.getCourtId(), data.getCourtId())) {
                    throw invalid("Không đổi môn hoặc phạm vi sân của quy tắc đã tạo");
                }
                guardFacility(f, data.getSportCode());
                rejectOverlap(data, id);
                Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(id), Criteria.where("facilityId").is(facilityId),
                        version(current.getCatalogVersion())));
                Update update = new Update().set("dayType", data.getDayType()).set("band", data.getBand())
                        .set("fromTime", data.getFromTime()).set("toTime", data.getToTime()).set("priceVnd", data.getPriceVnd())
                        .set("validFrom", data.getValidFrom()).set("validTo", data.getValidTo()).inc("catalogVersion", 1L);
                PriceRuleDocument changed = mongo.findAndModify(query, update, FindAndModifyOptions.options().returnNew(true), PriceRuleDocument.class);
                if (changed == null) throw changed();
                return changed;
            });
        } catch (DataAccessException ex) {
            if (!MongoWriteConflicts.isConflict(ex)) throw ex;
            throw changed();
        }
        return completed(actorId, role, Objects.requireNonNull(saved), "PRICE_RULE_UPDATED", ip);
    }

    private void rejectOverlap(PriceRuleDocument data, String excludedId) {
        List<Criteria> filters = new ArrayList<>(List.of(Criteria.where("facilityId").is(data.getFacilityId()),
                Criteria.where("sportCode").is(data.getSportCode()), Criteria.where("courtId").is(data.getCourtId()),
                Criteria.where("dayType").is(data.getDayType()), Criteria.where("fromTime").lt(data.getToTime()),
                Criteria.where("toTime").gt(data.getFromTime()),
                new Criteria().orOperator(Criteria.where("validTo").is(null), Criteria.where("validTo").gt(data.getValidFrom()))));
        if (data.getValidTo() != null) filters.add(Criteria.where("validFrom").lt(data.getValidTo()));
        if (excludedId != null) filters.add(Criteria.where("_id").ne(excludedId));
        // Band is a label, not a priority. Different band labels cannot mask an ambiguous price.
        if (mongo.exists(Query.query(new Criteria().andOperator(filters.toArray(Criteria[]::new))), PriceRuleDocument.class)) {
            throw new AppException(ErrorCode.PRICE_RULE_OVERLAP, "Giá cùng phạm vi/ngày bị chồng giờ và thời gian hiệu lực");
        }
    }

    private PriceRuleDocument validate(FacilityDocument f, ManagePriceRuleRequest request) {
        if (!"ACTIVE".equals(f.getStatus())) throw new AppException(ErrorCode.FACILITY_INACTIVE, "Cần kích hoạt cơ sở trước khi đặt giá");
        if (request == null) throw invalid("Cần gửi quy tắc giá");
        String sport = code(request.sportCode());
        if (f.getSports() == null || !f.getSports().contains(sport) || categories.findByTypeAndActiveTrue("SPORT").stream().noneMatch(c -> sport.equals(c.getCode()))) {
            throw invalid("Môn phải đang áp dụng và thuộc cơ sở");
        }
        String courtId = null;
        if (request.courtId() != null) {
            CourtDocument court = courtInFacility(f.getId(), request.courtId());
            if (!sport.equals(court.getSportCode()) || !"ACTIVE".equals(court.getStatus())) throw invalid("Sân phải ACTIVE, đúng môn và thuộc cơ sở");
            courtId = court.getId();
        }
        LocalTime from = hour(request.fromTime());
        LocalTime to = hour(request.toTime());
        if (!from.isBefore(to)) throw invalid("fromTime phải trước toTime trong cùng ngày");
        if (f.getHours() == null || (f.getHours().getSlotMinutes() != 30 && f.getHours().getSlotMinutes() != 60)) {
            throw invalid("Cơ sở cần cấu hình khung 30 phút hoặc 60 phút");
        }
        LocalTime open = hour(f.getHours().getOpen());
        LocalTime close = hour(f.getHours().getClose());
        if (from.isBefore(open) || to.isAfter(close)) throw invalid("Giờ giá phải nằm trong giờ hoạt động cơ sở");
        if (request.priceVnd() == null || request.priceVnd() < 1 || request.priceVnd() > 1_000_000_000L) throw invalid("priceVnd cần là số nguyên từ 1 đến 1.000.000.000 VND/khung 60 phút");
        if (request.validFrom() == null || request.validTo() != null && !request.validFrom().isBefore(request.validTo())) throw invalid("validFrom là bắt buộc; validTo phải sau validFrom hoặc null");
        if (request.validFrom().getNano() % 1_000_000 != 0 || request.validTo() != null && request.validTo().getNano() % 1_000_000 != 0) throw invalid("Thời gian hiệu lực chỉ hỗ trợ độ chính xác mili giây");
        PriceRuleDocument data = new PriceRuleDocument();
        data.setFacilityId(f.getId());
        data.setSportCode(sport);
        data.setCourtId(courtId);
        data.setDayType(choice(request.dayType(), Set.of("WEEKDAY", "WEEKEND", "SUNDAY", "HOLIDAY"), "dayType"));
        data.setBand(choice(request.band(), Set.of("PEAK", "OFFPEAK"), "band"));
        data.setFromTime(request.fromTime());
        data.setToTime(request.toTime());
        data.setPriceVnd(request.priceVnd());
        data.setValidFrom(request.validFrom());
        data.setValidTo(request.validTo());
        return data;
    }

    private void guardFacility(FacilityDocument f, String sport) {
        Query query = Query.query(new Criteria().andOperator(Criteria.where("_id").is(f.getId()), Criteria.where("ownerId").is(f.getOwnerId()),
                Criteria.where("status").is("ACTIVE"), Criteria.where("sports").is(sport), version(f.getCatalogVersion())));
        if (mongo.updateFirst(query, new Update().inc("catalogVersion", 1L), FacilityDocument.class).getModifiedCount() != 1) {
            throw new AppException(ErrorCode.FACILITY_CHANGED, "Cơ sở vừa được thay đổi; vui lòng tải lại");
        }
    }
    private Criteria version(long value) {
        return value == 0 ? new Criteria().orOperator(Criteria.where("catalogVersion").is(0), Criteria.where("catalogVersion").exists(false))
                : Criteria.where("catalogVersion").is(value);
    }
    private WriteResult completed(String actorId, String role, PriceRuleDocument saved, String event, String ip) {
        boolean cleared = cache.invalidate(saved.getFacilityId());
        boolean recorded = audit.record(actorId, role, "DATA_CHANGE", "PRICE_RULE", saved.getId(), event + " priceVnd=" + saved.getPriceVnd(), ip);
        return new WriteResult(PriceRuleResponse.from(saved), recorded, cleared);
    }
    private CourtDocument courtInFacility(String facilityId, String id) {
        id(id);
        return courts.findById(id).filter(c -> facilityId.equals(c.getFacilityId()))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy sân trong cơ sở"));
    }
    private PriceRuleDocument ruleInFacility(String facilityId, String id) {
        id(id);
        return prices.findById(id).filter(p -> facilityId.equals(p.getFacilityId()))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy quy tắc giá trong cơ sở"));
    }
    private void id(String id) { if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("Mã sân/quy tắc giá không hợp lệ"); }
    private String code(String value) {
        String result = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        if (!result.matches("[A-Z0-9][A-Z0-9_-]{0,63}")) throw invalid("Mã môn không hợp lệ");
        return result;
    }
    private String choice(String value, Set<String> allowed, String field) {
        String result = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        if (!allowed.contains(result)) throw invalid(field + " không hợp lệ");
        return result;
    }
    private LocalTime hour(String value) {
        if (value == null || !value.matches("(?:[01][0-9]|2[0-3]):00")) throw invalid("Giờ phải dạng HH:00 từ 00:00 đến 23:00");
        return LocalTime.parse(value);
    }
    private AppException changed() { return new AppException(ErrorCode.PRICE_RULE_CHANGED, "Giá hoặc cơ sở vừa được thay đổi; vui lòng tải lại"); }
    private AppException invalid(String message) { return new AppException(ErrorCode.INVALID_REQUEST, message); }
    public record WriteResult(PriceRuleResponse rule, boolean auditRecorded, boolean cacheCleared) {}
}
