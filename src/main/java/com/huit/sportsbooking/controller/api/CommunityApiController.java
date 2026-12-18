package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.dto.community.MatchJoinRequest;
import com.huit.sportsbooking.dto.community.MatchView;
import com.huit.sportsbooking.model.neo4j.MatchNode;
import com.huit.sportsbooking.service.community.CommunityService;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class CommunityApiController {
    private final CommunityService community;
    public CommunityApiController(CommunityService community) { this.community = community; }

    @GetMapping("/matches")
    public ApiResponse<List<MatchView>> list(
            @RequestParam(required = false) String sport,
            @RequestParam(required = false, defaultValue = "false") boolean followingOnly) {
        List<MatchView> result = followingOnly ? community.listMatches(sport, true) : community.listMatches(sport);
        return ApiResponse.ok("Lấy danh sách kèo thành công", result);
    }

    @GetMapping("/matches/mine")
    public ApiResponse<List<MatchView>> listMine() {
        return ApiResponse.ok("Lấy danh sách kèo của bạn thành công", community.listMyMatches());
    }

    @GetMapping("/matches/{id}")
    public ApiResponse<MatchView> detail(@PathVariable String id) {
        return ApiResponse.ok("Lấy chi tiết kèo thành công", community.getMatchDetail(id));
    }

    @PostMapping("/matches")
    public ApiResponse<MatchView> create(@RequestBody MatchNode match) {
        return ApiResponse.ok("Tạo kèo thành công", community.createMatch(match));
    }

    @PostMapping("/matches/{id}/join")
    public ApiResponse<MatchView> join(@PathVariable String id,
                                       @RequestBody(required = false) MatchJoinRequest body) {
        String note = body == null ? null : body.note();
        return ApiResponse.ok("Đã gửi yêu cầu tham gia, chờ chủ kèo duyệt", community.joinMatch(id, note));
    }

    @PostMapping("/matches/{id}/requests/{playerId}/approve")
    public ApiResponse<MatchView> approve(@PathVariable String id, @PathVariable String playerId) {
        return ApiResponse.ok("Đã duyệt người chơi tham gia kèo", community.approveJoinRequest(id, playerId));
    }

    @PostMapping("/matches/{id}/requests/{playerId}/reject")
    public ApiResponse<MatchView> reject(@PathVariable String id, @PathVariable String playerId) {
        return ApiResponse.ok("Đã từ chối yêu cầu tham gia kèo", community.rejectJoinRequest(id, playerId));
    }

    @PostMapping("/matches/{id}/leave")
    public ApiResponse<MatchView> leave(@PathVariable String id,
                                        @RequestBody(required = false) MatchJoinRequest body) {
        String note = body == null ? null : body.note();
        MatchView view = community.leaveMatch(id, note);
        String message = "LEAVE_PENDING".equals(view.myStatus())
                ? "Đã gửi yêu cầu xin rời kèo, vui lòng chờ chủ kèo xác nhận"
                : "Đã hủy yêu cầu tham gia kèo";
        return ApiResponse.ok(message, view);
    }

    @DeleteMapping("/matches/{id}/leave-request")
    public ApiResponse<MatchView> cancelLeaveRequest(@PathVariable String id) {
        return ApiResponse.ok("Đã hủy yêu cầu xin rời kèo", community.cancelLeaveRequest(id));
    }

    @PostMapping("/matches/{id}/leave-requests/{playerId}/approve")
    public ApiResponse<MatchView> approveLeave(@PathVariable String id, @PathVariable String playerId) {
        return ApiResponse.ok("Đã đồng ý cho thành viên rời kèo", community.approveLeaveRequest(id, playerId));
    }

    @PostMapping("/matches/{id}/leave-requests/{playerId}/reject")
    public ApiResponse<MatchView> rejectLeave(@PathVariable String id, @PathVariable String playerId) {
        return ApiResponse.ok("Đã từ chối yêu cầu xin rời kèo", community.rejectLeaveRequest(id, playerId));
    }

    @PostMapping("/matches/{id}/close")
    public ApiResponse<MatchView> close(@PathVariable String id) {
        return ApiResponse.ok("Đã đóng kèo giao lưu", community.closeMatch(id));
    }

    @GetMapping("/recommendations/players")
    public ApiResponse<?> recommendations(@RequestParam(defaultValue = "FOOTBALL5") String sport) {
        return ApiResponse.ok("Gợi ý người chơi thành công", community.recommendPlayers(sport));
    }

    @GetMapping("/recommendations/courts")
    public ApiResponse<?> courts(@RequestParam String sport) {
        return ApiResponse.ok("Gợi ý sân thành công", community.recommendCourts(sport));
    }

    @GetMapping("/friends")
    public ApiResponse<?> listFriends() {
        return ApiResponse.ok("Lấy danh sách bạn bè thành công", community.listFriends());
    }

    @GetMapping("/social/network")
    public ApiResponse<?> socialNetwork() {
        return ApiResponse.ok("Lấy mạng lưới bạn bè & theo dõi thành công", community.getSocialNetwork());
    }

    @GetMapping("/players/search")
    public ApiResponse<?> searchPlayers(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String sport) {
        return ApiResponse.ok("Tìm kiếm người chơi thành công", community.searchPlayers(q, sport));
    }

    @PostMapping("/friends/{playerId}")
    public ApiResponse<Void> friend(@PathVariable String playerId) {
        community.addFriend(playerId);
        return ApiResponse.ok("Đã gửi lời mời kết bạn", null);
    }

    @PostMapping("/friends/{playerId}/accept")
    public ApiResponse<Void> acceptFriend(@PathVariable String playerId) {
        community.acceptFriendRequest(playerId);
        return ApiResponse.ok("Đã chấp nhận lời mời kết bạn", null);
    }

    @PostMapping("/friends/{playerId}/reject")
    public ApiResponse<Void> rejectFriend(@PathVariable String playerId) {
        community.rejectFriendRequest(playerId);
        return ApiResponse.ok("Đã cập nhật lời mời kết bạn", null);
    }

    @DeleteMapping("/friends/{playerId}")
    public ApiResponse<Void> unfriend(@PathVariable String playerId) {
        community.removeFriend(playerId);
        return ApiResponse.ok("Đã hủy kết bạn", null);
    }

    @PostMapping("/players/{playerId}/follow")
    public ApiResponse<Void> follow(@PathVariable String playerId) {
        community.follow(playerId);
        return ApiResponse.ok("Đã theo dõi", null);
    }

    @DeleteMapping("/players/{playerId}/follow")
    public ApiResponse<Void> unfollow(@PathVariable String playerId) {
        community.unfollow(playerId);
        return ApiResponse.ok("Đã bỏ theo dõi", null);
    }
}
