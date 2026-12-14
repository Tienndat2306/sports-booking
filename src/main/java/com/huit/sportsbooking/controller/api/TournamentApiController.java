package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.ApiResponse;
import com.huit.sportsbooking.dto.program.CreateTournamentRequest;
import com.huit.sportsbooking.dto.program.PublishTournamentResultsRequest;
import com.huit.sportsbooking.dto.program.RegisterTournamentTeamRequest;
import com.huit.sportsbooking.dto.program.TournamentView;
import com.huit.sportsbooking.service.program.TournamentService;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class TournamentApiController {

    private final TournamentService tournaments;

    public TournamentApiController(TournamentService tournaments) {
        this.tournaments = tournaments;
    }

    @GetMapping("/tournaments")
    public ApiResponse<List<TournamentView>> list(
            @RequestParam(required = false) String sport,
            @RequestParam(required = false) String status) {
        return ApiResponse.ok("Lấy danh sách giải đấu thành công", tournaments.listTournaments(sport, status));
    }

    @GetMapping("/tournaments/mine")
    public ApiResponse<List<TournamentView>> mine() {
        return ApiResponse.ok("Lấy danh sách giải đấu đã đăng ký thành công", tournaments.listMyTournaments());
    }

    @GetMapping("/tournaments/{id}")
    public ApiResponse<TournamentView> detail(@PathVariable String id) {
        return ApiResponse.ok("Lấy chi tiết giải đấu thành công", tournaments.getDetail(id));
    }

    @PostMapping("/tournaments/{id}/register")
    public ApiResponse<TournamentView> register(
            @PathVariable String id,
            @RequestBody RegisterTournamentTeamRequest request) {
        return ApiResponse.ok("Đăng ký đội tham dự giải thành công, chờ ban tổ chức duyệt",
                tournaments.registerTeam(id, request));
    }

    @PostMapping("/tournaments/{id}/withdraw")
    public ApiResponse<TournamentView> withdraw(@PathVariable String id) {
        return ApiResponse.ok("Đã rút đăng ký đội khỏi giải đấu", tournaments.withdrawRegistration(id));
    }

    @PostMapping("/owner/tournaments")
    public ApiResponse<TournamentView> create(@RequestBody CreateTournamentRequest request) {
        return ApiResponse.ok("Tạo giải đấu mới thành công", tournaments.createTournament(request));
    }

    @PostMapping("/owner/tournaments/{id}/registrations/{regId}/approve")
    public ApiResponse<TournamentView> approve(@PathVariable String id, @PathVariable String regId) {
        return ApiResponse.ok("Đã duyệt đội tham dự giải đấu", tournaments.approveRegistration(id, regId));
    }

    @PostMapping("/owner/tournaments/{id}/registrations/{regId}/reject")
    public ApiResponse<TournamentView> reject(
            @PathVariable String id,
            @PathVariable String regId,
            @RequestBody(required = false) Map<String, String> body) {
        String reason = body != null ? body.get("reason") : null;
        return ApiResponse.ok("Đã từ chối hồ sơ đội và hoàn lệ phí", tournaments.rejectRegistration(id, regId, reason));
    }

    @PostMapping("/owner/tournaments/{id}/status")
    public ApiResponse<TournamentView> updateStatus(
            @PathVariable String id,
            @RequestBody Map<String, String> body) {
        return ApiResponse.ok("Đã cập nhật trạng thái giải đấu",
                tournaments.updateStatus(id, body != null ? body.get("status") : null));
    }

    @PostMapping("/owner/tournaments/{id}/results")
    public ApiResponse<TournamentView> publishResults(
            @PathVariable String id,
            @RequestBody PublishTournamentResultsRequest request) {
        return ApiResponse.ok("Đã công bố kết quả và giải thưởng", tournaments.publishResults(id, request));
    }
}
