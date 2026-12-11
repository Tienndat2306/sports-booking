package com.huit.sportsbooking.service.catalog;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.category.CategoryRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Service
public class CategoryService {
    private static final Set<String> TYPES = Set.of("SPORT", "SURFACE", "AMENITY", "HOLIDAY", "SLOT_TEMPLATE");
    private final CategoryMongoRepository repository;

    public CategoryService(CategoryMongoRepository repository) {
        this.repository = repository;
    }

    public List<CategoryDocument> list(String type, Boolean active) {
        String normalizedType = type == null ? null : normalizeType(type);
        return repository.findAll().stream()
                .filter(c -> normalizedType == null || normalizedType.equals(c.getType()))
                .filter(c -> active == null || active == c.isActive())
                .sorted(Comparator.comparing(CategoryDocument::getType)
                        .thenComparing(CategoryDocument::getCode))
                .toList();
    }

    public CategoryDocument create(CategoryRequest request) {
        CategoryDocument category = validate(request);
        category.setId(category.getType() + ":" + category.getCode());
        try {
            // insert, rather than save, prevents concurrent creates from overwriting a category.
            return repository.insert(category);
        } catch (DuplicateKeyException ex) {
            throw new AppException(ErrorCode.CATEGORY_ALREADY_EXISTS, "Mã danh mục đã tồn tại");
        }
    }

    public CategoryDocument update(String id, CategoryRequest request) {
        CategoryDocument replacement = validate(request);
        CategoryDocument existing = repository.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy danh mục"));
        if (!existing.getType().equals(replacement.getType()) || !existing.getCode().equals(replacement.getCode())) {
            throw invalid("Không được thay đổi loại hoặc mã danh mục; hãy tạo danh mục mới");
        }
        replacement.setId(existing.getId());
        return repository.save(replacement);
    }

    private CategoryDocument validate(CategoryRequest request) {
        if (request == null) throw invalid("Dữ liệu danh mục không được để trống");
        String type = normalizeType(request.type());
        String code = request.code() == null ? "" : request.code().trim().toUpperCase(Locale.ROOT);
        if (!code.matches("[A-Z0-9][A-Z0-9_-]{0,63}")) {
            throw invalid("Mã cần 1–64 ký tự chữ không dấu, số, gạch dưới hoặc gạch ngang");
        }
        String name = request.name() == null ? "" : request.name().trim();
        if (name.isEmpty() || name.length() > 150) throw invalid("Tên cần từ 1 đến 150 ký tự");
        if (request.active() == null) throw invalid("Trạng thái active là bắt buộc");
        Map<String, Object> meta = request.meta() == null ? new HashMap<>() : new HashMap<>(request.meta());
        if ("HOLIDAY".equals(type)) {
            Object date = meta.get("date");
            if (!(date instanceof String value) || !value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) {
                throw invalid("Ngày lễ cần meta.date theo định dạng yyyy-MM-dd");
            }
            try {
                LocalDate.parse((String) date);
            } catch (DateTimeParseException ex) {
                throw invalid("Ngày lễ không hợp lệ");
            }
        }
        CategoryDocument category = new CategoryDocument();
        category.setType(type);
        category.setCode(code);
        category.setName(name);
        category.setActive(request.active());
        category.setMeta(meta);
        return category;
    }

    private String normalizeType(String type) {
        String normalized = type == null ? "" : type.trim().toUpperCase(Locale.ROOT);
        if (!TYPES.contains(normalized)) throw invalid("Loại danh mục không hợp lệ");
        return normalized;
    }

    private AppException invalid(String message) {
        return new AppException(ErrorCode.INVALID_REQUEST, message);
    }
}
