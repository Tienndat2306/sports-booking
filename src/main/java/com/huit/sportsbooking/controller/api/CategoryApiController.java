package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.category.CategoryRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.service.catalog.CategoryService;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/v1")
public class CategoryApiController {
    private final CategoryService service;

    public CategoryApiController(CategoryService service) {
        this.service = service;
    }

    @GetMapping("/categories")
    public ApiResponse<List<CategoryDocument>> publicList(@RequestParam(required = false) String type) {
        return ApiResponse.ok(service.list(type, true));
    }

    @GetMapping("/admin/categories")
    public ApiResponse<List<CategoryDocument>> adminList(@RequestParam(required = false) String type,
                                                        @RequestParam(required = false) String active) {
        requireAdmin();
        Boolean activeFilter = null;
        if (active != null) {
            if (!"true".equals(active) && !"false".equals(active)) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "active chỉ nhận true hoặc false");
            }
            activeFilter = Boolean.valueOf(active);
        }
        return ApiResponse.ok(service.list(type, activeFilter));
    }

    @PostMapping("/admin/categories")
    public ApiResponse<CategoryDocument> create(@RequestBody CategoryRequest request) {
        requireAdmin();
        return ApiResponse.ok("Đã tạo danh mục", service.create(request));
    }

    @PutMapping("/admin/categories/{id}")
    public ApiResponse<CategoryDocument> update(@PathVariable String id, @RequestBody CategoryRequest request) {
        requireAdmin();
        return ApiResponse.ok("Đã cập nhật danh mục", service.update(id, request));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiResponse<Void>> invalidJson(HttpMessageNotReadableException ex) {
        return ResponseEntity.badRequest().body(ApiResponse.error("INVALID_REQUEST", "JSON không hợp lệ hoặc sai kiểu dữ liệu"));
    }

    private void requireAdmin() {
        // UserContext is populated only after the bearer session has been verified.
        if (!"ADMIN".equals(UserContext.getCurrentRole())) {
            throw new AppException(ErrorCode.FORBIDDEN, "Chỉ quản trị viên được quản lý danh mục");
        }
    }
}
