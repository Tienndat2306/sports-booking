package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import com.huit.sportsbooking.service.community.CommunityService;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class CommunityApiController {
    private final CommunityService community;
    public CommunityApiController(CommunityService community) { this.community = community; }
    @GetMapping("/matches") public ApiResponse<List<MatchNode>> list(@RequestParam(required = false) String sport) {
        return ApiResponse.ok("Lấy danh sách kèo thành công", community.listMatches(sport));
    }
    @PostMapping("/matches") public ApiResponse<MatchNode> create(@RequestBody MatchNode match) {
        return ApiResponse.ok("Tạo kèo thành công", community.createMatch(match));
    }
    @PostMapping("/matches/{id}/join") public ApiResponse<MatchNode> join(@PathVariable String id) {
        return ApiResponse.ok("Tham gia kèo thành công", community.joinMatch(id));
    }
    @GetMapping("/recommendations/players") public ApiResponse<?> recommendations(@RequestParam(defaultValue = "FOOTBALL5") String sport) {
        return ApiResponse.ok("Gợi ý người chơi thành công", community.recommendPlayers(sport));
    }
    @GetMapping("/recommendations/courts") public ApiResponse<?> courts(@RequestParam String sport) {
        return ApiResponse.ok("Gợi ý sân thành công",community.recommendCourts(sport));
    }
    @PostMapping("/friends/{playerId}") public ApiResponse<Void> friend(@PathVariable String playerId) {
        community.addFriend(playerId); return ApiResponse.ok("Đã kết bạn", null);
    }
    @PostMapping("/players/{playerId}/follow") public ApiResponse<Void> follow(@PathVariable String playerId) {
        community.follow(playerId); return ApiResponse.ok("Đã theo dõi", null);
    }
}
