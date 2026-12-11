package com.huit.sportsbooking.dto.community;

public record PlayerRecommendation(String id, String name, int level, long commonFriendCount,
                                    long playedTogetherCount, String reason) {}
