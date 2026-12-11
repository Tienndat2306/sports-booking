package com.huit.sportsbooking.dto.account;

import java.util.List;

public record AdminUserPage(List<AdminUserResponse> items, int page, int size, long totalElements, long totalPages) {}
