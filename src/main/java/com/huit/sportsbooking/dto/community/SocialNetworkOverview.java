package com.huit.sportsbooking.dto.community;

import java.util.List;

public record SocialNetworkOverview(
        List<PlayerSocialItem> friends,
        List<PlayerSocialItem> following,
        List<PlayerSocialItem> followers,
        List<PlayerSocialItem> incomingRequests,
        List<PlayerSocialItem> outgoingRequests
) {
    public SocialNetworkOverview(
            List<PlayerSocialItem> friends,
            List<PlayerSocialItem> following,
            List<PlayerSocialItem> followers) {
        this(friends, following, followers, List.of(), List.of());
    }
}
