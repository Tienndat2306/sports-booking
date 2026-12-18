package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.facility.CourtResponse;
import com.huit.sportsbooking.dto.facility.FacilityDetailResponse;
import com.huit.sportsbooking.dto.facility.FacilityResponse;
import com.huit.sportsbooking.model.mongo.CourtDocument;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.ReviewDocument;
import com.huit.sportsbooking.repository.mongo.CourtMongoRepository;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.PriceRuleMongoRepository;
import com.huit.sportsbooking.repository.mongo.ReviewMongoRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.NearQuery;
import org.springframework.data.mongodb.core.geo.GeoJsonPoint;
import org.springframework.data.geo.Metrics;

import java.util.List;
import java.util.Map;

/**
 * Service xử lý nghiệp vụ Danh mục Cơ sở & Sân (Module 1 - UC05, UC08).
 * Đây là Service mẫu chuẩn để các thành viên tham khảo cách viết Service cho các module khác.
 */
@Service
public class FacilityService {

    private final FacilityMongoRepository facilityRepo;
    private final CourtMongoRepository courtRepo;
    private final MongoTemplate mongoTemplate;
    private final PriceRuleMongoRepository priceRules;
    private final ReviewMongoRepository reviewRepo;

    public FacilityService(FacilityMongoRepository facilityRepo, CourtMongoRepository courtRepo, MongoTemplate mongoTemplate, PriceRuleMongoRepository priceRules) {
        this(facilityRepo, courtRepo, mongoTemplate, priceRules, null);
    }

    @Autowired
    public FacilityService(FacilityMongoRepository facilityRepo, CourtMongoRepository courtRepo, MongoTemplate mongoTemplate, PriceRuleMongoRepository priceRules, ReviewMongoRepository reviewRepo) {
        this.facilityRepo = facilityRepo;
        this.courtRepo = courtRepo;
        this.mongoTemplate = mongoTemplate;
        this.priceRules = priceRules;
        this.reviewRepo = reviewRepo;
    }

    public List<FacilityResponse> search(String sport, String district, Double lat, Double lng, Double radiusKm, Long maxPrice) {
        if ((lat == null) != (lng == null)) throw new AppException(ErrorCode.INVALID_REQUEST, "Cần cung cấp đồng thời lat và lng");
        List<FacilityDocument> found;
        if (lat != null && lng != null) {
            if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || radiusKm == null || radiusKm <= 0) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Tọa độ hoặc bán kính không hợp lệ");
            }
            NearQuery near = NearQuery.near(new GeoJsonPoint(lng, lat)).maxDistance(radiusKm).in(Metrics.KILOMETERS);
            found = mongoTemplate.geoNear(near, FacilityDocument.class).getContent().stream().map(r -> r.getContent()).toList();
        } else {
            found = facilityRepo.findByStatus("ACTIVE");
        }
        return found.stream().filter(f -> "ACTIVE".equals(f.getStatus()))
                .filter(f -> sport == null || sport.isBlank() || (f.getSports() != null && f.getSports().contains(sport)))
                .filter(f -> district == null || district.isBlank() || (f.getAddress() != null && district.equalsIgnoreCase(f.getAddress().getDistrict())))
                .filter(f -> maxPrice == null || priceRules.findAll().stream().anyMatch(p -> f.getId().equals(p.getFacilityId()) && (sport == null || sport.equals(p.getSportCode())) && p.getPriceVnd() <= maxPrice))
                .map(this::toFacilityResponse).toList();
    }

    /**
     * Lấy danh sách tất cả cơ sở đang hoạt động (ACTIVE).
     */
    public List<FacilityResponse> getAllActiveFacilities() {
        List<FacilityDocument> facilities = facilityRepo.findByStatus("ACTIVE");
        return facilities.stream()
                .map(this::toFacilityResponse)
                .toList();
    }

    /**
     * Lấy thông tin chi tiết một cơ sở kèm danh sách các sân (Courts).
     */
    public FacilityDetailResponse getFacilityDetail(String facilityId) {
        FacilityDocument facility = facilityRepo.findById(facilityId)
                .filter(f -> "ACTIVE".equals(f.getStatus()))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy cơ sở với mã: " + facilityId));

        List<CourtDocument> courts = courtRepo.findByFacilityIdAndStatus(facilityId, "ACTIVE");
        List<CourtResponse> courtResponses = courts.stream()
                .map(this::toCourtResponse)
                .toList();

        return new FacilityDetailResponse(toFacilityResponse(facility), courtResponses);
    }

    /**
     * Chuyển đổi Entity FacilityDocument sang DTO FacilityResponse.
     */
    private FacilityResponse toFacilityResponse(FacilityDocument doc) {
        String fullAddress = "";
        String district = "";
        String city = "";
        if (doc.getAddress() != null) {
            district = doc.getAddress().getDistrict() != null ? doc.getAddress().getDistrict() : "";
            city = doc.getAddress().getCity() != null ? doc.getAddress().getCity() : "";
            fullAddress = String.format("%s, %s, %s",
                    doc.getAddress().getStreet() != null ? doc.getAddress().getStreet() : "",
                    district, city).replaceAll("^[ ,]+|[ ,]+$", "");
        }

        double lng = 0.0;
        double lat = 0.0;
        if (doc.getLocation() != null) {
            lng = doc.getLocation().getX();
            lat = doc.getLocation().getY();
        }

        String openHours = "";
        if (doc.getHours() != null) {
            openHours = String.format("%s - %s", doc.getHours().getOpen(), doc.getHours().getClose());
        }

        double ratingAvg = doc.getRatingAvg();
        int ratingCount = doc.getRatingCount();
        if (reviewRepo != null && doc.getId() != null) {
            List<ReviewDocument> facilityReviews = reviewRepo.findByFacilityId(doc.getId());
            if (facilityReviews != null) {
                List<ReviewDocument> courtReviews = facilityReviews.stream()
                        .filter(r -> r != null
                                && (r.getTargetType() == null || "COURT".equalsIgnoreCase(r.getTargetType()))
                                && r.getRating() >= 1 && r.getRating() <= 5)
                        .toList();
                ratingCount = courtReviews.size();
                double avg = courtReviews.stream().mapToInt(ReviewDocument::getRating).average().orElse(0.0);
                ratingAvg = Math.round(avg * 100.0) / 100.0;
            }
        }

        return new FacilityResponse(
                doc.getId(),
                doc.getName(),
                fullAddress,
                district,
                city,
                lng,
                lat,
                openHours,
                doc.getSports() != null ? doc.getSports() : List.of(),
                doc.getStatus(),
                ratingAvg,
                ratingCount
        );
    }

    /**
     * Chuyển đổi Entity CourtDocument sang DTO CourtResponse.
     */
    private CourtResponse toCourtResponse(CourtDocument doc) {
        return new CourtResponse(
                doc.getId(),
                doc.getFacilityId(),
                doc.getSportCode(),
                doc.getName(),
                doc.getStatus(),
                doc.getMaxPlayers(),
                doc.getAttributes() != null ? doc.getAttributes() : Map.of(),
                doc.getAmenities() != null ? doc.getAmenities() : List.of()
        );
    }
}
