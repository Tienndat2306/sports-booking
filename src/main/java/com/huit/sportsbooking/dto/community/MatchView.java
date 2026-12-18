package com.huit.sportsbooking.dto.community;

import com.huit.sportsbooking.model.neo4j.CourtNode;
import com.huit.sportsbooking.model.neo4j.PlayerNode;
import java.time.Instant;
import java.util.List;

/**
 * Thông tin chi tiết kèo giao lưu trả về cho giao diện:
 * bao gồm khoảng thời gian (startAt - endAt, durationMinutes),
 * sĩ số theo sức chứa sân (existingPlayers, maxPlayers, currentTotalPlayers, targetTotalPlayers),
 * số chỗ còn thiếu, trạng thái của người xem, thông tin liên hệ
 * cùng danh sách thành viên & yêu cầu chờ duyệt.
 */
public record MatchView(
        String id,
        String title,
        String bookingId,
        String sportCode,
        Instant startAt,
        Instant endAt,
        Integer durationMinutes,
        int existingPlayers,
        int maxPlayers,
        int currentTotalPlayers,
        int targetTotalPlayers,
        int needed,
        int approvedCount,
        int remainingSlots,
        int pendingCount,
        String status,
        String note,
        String contactInfo,
        String myStatus,
        String facilityId,
        String facilityName,
        String facilityAddress,
        CourtNode court,
        PlayerNode host,
        HostContact hostContact,
        List<ExistingMemberView> existingMembers,
        List<ParticipantView> participants,
        List<JoinRequestView> pendingRequests,
        int pendingLeaveCount,
        List<LeaveRequestView> pendingLeaveRequests
) {
    public record ExistingMemberView(
            String userId,
            String fullName,
            String phone,
            boolean friendLinked
    ) {}

    public record HostContact(
            String playerId,
            String name,
            String phone,
            String email,
            String contactNote,
            boolean unlocked
    ) {}

    public record ParticipantView(
            String playerId,
            String name,
            Integer skillLevel,
            boolean host,
            String phone,
            String email
    ) {}

    public record JoinRequestView(
            String playerId,
            String name,
            Integer skillLevel,
            String note,
            String requestedAt,
            String phone
    ) {}

    public record LeaveRequestView(
            String playerId,
            String name,
            Integer skillLevel,
            String note,
            String requestedAt,
            String phone
    ) {}
}
