package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.IdGenerator;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.program.CreateTournamentRequest;
import com.huit.sportsbooking.dto.program.PublishTournamentResultsRequest;
import com.huit.sportsbooking.dto.program.RegisterTournamentTeamRequest;
import com.huit.sportsbooking.dto.program.TournamentView;
import com.huit.sportsbooking.model.cassandra.PaymentByFacilityDay;
import com.huit.sportsbooking.model.mongo.FacilityDocument;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.model.mongo.TournamentDocument;
import com.huit.sportsbooking.model.mongo.TournamentRegistrationDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.cassandra.PaymentCassandraDao;
import com.huit.sportsbooking.repository.mongo.FacilityMongoRepository;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.repository.mongo.TournamentMongoRepository;
import com.huit.sportsbooking.repository.mongo.TournamentRegistrationMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class TournamentService {
    private static final Logger log = LoggerFactory.getLogger(TournamentService.class);
    private static final Set<String> VALID_STATUSES = Set.of("OPEN", "IN_PROGRESS", "COMPLETED", "CANCELED");

    private final TournamentMongoRepository tournaments;
    private final TournamentRegistrationMongoRepository registrations;
    private final FacilityMongoRepository facilities;
    private final UserMongoRepository users;
    private final NotificationMongoRepository notifications;
    private final PaymentCassandraDao paymentDao;
    private final SseHub sseHub;

    @Autowired(required = false)
    private ScheduleRangeAvailabilityService availabilityService;

    public TournamentService(
            TournamentMongoRepository tournaments,
            TournamentRegistrationMongoRepository registrations,
            FacilityMongoRepository facilities,
            UserMongoRepository users,
            NotificationMongoRepository notifications,
            PaymentCassandraDao paymentDao,
            SseHub sseHub) {
        this.tournaments = tournaments;
        this.registrations = registrations;
        this.facilities = facilities;
        this.users = users;
        this.notifications = notifications;
        this.paymentDao = paymentDao;
        this.sseHub = sseHub;
    }

    public List<TournamentView> listTournaments(String sport, String status) {
        List<TournamentDocument> rows = (sport == null || sport.isBlank() || "ALL".equalsIgnoreCase(sport))
                ? tournaments.findAllByOrderByStartDateAsc()
                : tournaments.findBySportCodeOrderByStartDateAsc(sport.trim().toUpperCase());
        String viewerId = UserContext.getCurrentUserIdOrNull();
        boolean privileged = isPrivilegedViewer();
        return rows.stream()
                .filter(t -> status == null || status.isBlank() || "ALL".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(t.getStatus()))
                .map(t -> toView(t, viewerId, privileged))
                .toList();
    }

    public List<TournamentView> listMyTournaments() {
        String userId = UserContext.getCurrentUserId();
        List<TournamentRegistrationDocument> myRegs = registrations.findByCaptainUserIdOrderByRegisteredAtDesc(userId);
        if (myRegs.isEmpty()) return List.of();
        List<String> tourIds = myRegs.stream().map(TournamentRegistrationDocument::getTournamentId).distinct().toList();
        Map<String, TournamentDocument> byId = new LinkedHashMap<>();
        tournaments.findAllById(tourIds).forEach(t -> byId.put(t.getId(), t));
        boolean privileged = isPrivilegedViewer();
        List<TournamentView> out = new ArrayList<>();
        for (String id : tourIds) {
            TournamentDocument t = byId.get(id);
            if (t != null) out.add(toView(t, userId, privileged));
        }
        return out;
    }

    public TournamentView getDetail(String id) {
        TournamentDocument tour = tournaments.findById(id)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        return toView(tour, UserContext.getCurrentUserIdOrNull(), isPrivilegedViewer());
    }

    public TournamentView createTournament(CreateTournamentRequest req) {
        String actorId = UserContext.getCurrentUserId();
        if (req == null || req.title() == null || req.title().isBlank()
                || req.facilityId() == null || req.facilityId().isBlank()
                || req.sportCode() == null || req.sportCode().isBlank()
                || req.startDate() == null || req.startDate().isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng nhập đầy đủ tên giải, cơ sở, môn và ngày khai mạc");
        }
        if (req.maxTeams() < 2 || req.maxTeams() > 64) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Số đội tham dự tối đa phải từ 2 đến 64 đội");
        }
        int minTeams = (req.minTeams() == null || req.minTeams() <= 0)
                ? Math.min(2, req.maxTeams())
                : req.minTeams();
        if (minTeams < 2 || minTeams > req.maxTeams()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Số đội tối thiểu để khai mạc giải đấu phải từ 2 đến " + req.maxTeams() + " đội");
        }
        if (req.minPlayersPerTeam() < 1) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Số thành viên tối thiểu mỗi đội phải từ 1 người trở lên");
        }
        int maxPlayers = req.maxPlayersPerTeam() >= req.minPlayersPerTeam()
                ? req.maxPlayersPerTeam()
                : req.minPlayersPerTeam();
        if (req.entryFeeVnd() < 0) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Lệ phí tham gia không hợp lệ");
        }
        LocalDate start = parseIsoDate(req.startDate(), "Ngày khai mạc không hợp lệ");
        LocalDate end = (req.endDate() != null && !req.endDate().isBlank())
                ? parseIsoDate(req.endDate(), "Ngày bế mạc không hợp lệ") : start;
        if (end.isBefore(start)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Ngày bế mạc phải từ ngày khai mạc trở đi");
        }
        LocalDate deadline = (req.registrationDeadline() != null && !req.registrationDeadline().isBlank())
                ? parseIsoDate(req.registrationDeadline(), "Hạn đăng ký không hợp lệ") : start;
        if (deadline.isAfter(start)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Hạn đăng ký không được sau ngày khai mạc");
        }

        FacilityDocument fac = facilities.findById(req.facilityId().trim())
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy cơ sở thể thao"));

        List<TournamentDocument.PrizeTier> prizes = (req.prizes() != null && !req.prizes().isEmpty())
                ? req.prizes().stream()
                    .filter(p -> p != null && p.getRank() >= 1)
                    .sorted(Comparator.comparingInt(TournamentDocument.PrizeTier::getRank))
                    .toList()
                : List.of(
                    new TournamentDocument.PrizeTier(1, "Vô địch", 5_000_000L, "5.000.000đ + Cúp + Huy chương Vàng"),
                    new TournamentDocument.PrizeTier(2, "Á quân", 2_500_000L, "2.500.000đ + Huy chương Bạc"),
                    new TournamentDocument.PrizeTier(3, "Hạng Ba", 1_000_000L, "1.000.000đ + Huy chương Đồng")
                );

        List<String> selectedCourtIds = req.courtIds() != null
                ? req.courtIds().stream().filter(s -> s != null && !s.isBlank()).map(String::trim).distinct().toList()
                : List.of();
        String scheduleText = req.scheduleText() == null ? "" : req.scheduleText().trim();

        if (availabilityService != null && !selectedCourtIds.isEmpty()) {
            java.time.LocalTime[] range = ProgramScheduleBlocker.parseTimeRange(scheduleText);
            Set<java.time.DayOfWeek> weekdays = ProgramScheduleBlocker.parseWeekdays(scheduleText);
            String conflict = availabilityService.findFirstConflictMessage(
                    selectedCourtIds, start, end, weekdays,
                    range != null ? range[0] : null,
                    range != null ? range[1] : null);
            if (conflict != null) {
                throw new AppException(ErrorCode.SLOT_ALREADY_BOOKED,
                        "Không thể tạo giải đấu do trùng lịch sân: " + conflict + ". Vui lòng chọn sân hoặc khung giờ khác.");
            }
        }

        Instant now = Instant.now();
        TournamentDocument doc = new TournamentDocument();
        doc.setId(IdGenerator.nextId("TOUR"));
        doc.setFacilityId(fac.getId());
        doc.setFacilityName(fac.getName());
        doc.setSportCode(req.sportCode().trim().toUpperCase());
        doc.setTitle(req.title().trim());
        doc.setDescription(req.description() == null ? "" : req.description().trim());
        doc.setStartDate(start.toString());
        doc.setEndDate(end.toString());
        doc.setRegistrationDeadline(deadline.toString());
        doc.setCourtIds(selectedCourtIds);
        doc.setScheduleText(scheduleText);
        doc.setMinTeams(minTeams);
        doc.setMaxTeams(req.maxTeams());
        doc.setMinPlayersPerTeam(req.minPlayersPerTeam());
        doc.setMaxPlayersPerTeam(maxPlayers);
        doc.setEntryFeeVnd(req.entryFeeVnd());
        doc.setPrizes(prizes);
        doc.setStandings(List.of());
        doc.setStatus("OPEN");
        doc.setCreatedBy(actorId);
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        tournaments.save(doc);

        return toView(doc, actorId, true);
    }

    public TournamentView registerTeam(String tournamentId, RegisterTournamentTeamRequest req) {
        String userId = UserContext.getCurrentUserId();
        TournamentDocument tour = tournaments.findById(tournamentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        if (!"OPEN".equalsIgnoreCase(tour.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Giải đấu hiện không còn mở đăng ký");
        }
        if (tour.getRegistrationDeadline() != null && !tour.getRegistrationDeadline().isBlank()) {
            LocalDate deadline = LocalDate.parse(tour.getRegistrationDeadline());
            LocalDate today = LocalDate.now(IdGenerator.VN_ZONE);
            if (today.isAfter(deadline)) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Đã hết hạn đăng ký tham dự giải đấu này");
            }
        }
        if (req == null || req.teamName() == null || req.teamName().isBlank()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng nhập tên đội tham dự");
        }

        List<TournamentRegistrationDocument.TeamMember> validMembers = req.members() == null ? List.of() :
                req.members().stream()
                        .filter(m -> m != null && m.getFullName() != null && !m.getFullName().isBlank())
                        .map(m -> new TournamentRegistrationDocument.TeamMember(
                                m.getUserId() == null || m.getUserId().isBlank() ? null : m.getUserId().trim(),
                                m.getFullName().trim(),
                                m.getPhone() == null ? "" : m.getPhone().trim(),
                                m.getPosition() == null ? "" : m.getPosition().trim(),
                                m.getJerseyNumber() == null ? "" : m.getJerseyNumber().trim()
                        ))
                        .toList();

        if (validMembers.size() < tour.getMinPlayersPerTeam()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Đội phải đăng ký tối thiểu " + tour.getMinPlayersPerTeam()
                            + " thành viên (hiện mới có " + validMembers.size() + " thành viên)");
        }
        if (tour.getMaxPlayersPerTeam() > 0 && validMembers.size() > tour.getMaxPlayersPerTeam()) {
            throw new AppException(ErrorCode.INVALID_REQUEST,
                    "Đội chỉ được đăng ký tối đa " + tour.getMaxPlayersPerTeam() + " thành viên");
        }

        List<TournamentRegistrationDocument> existingRegs = registrations.findByTournamentIdOrderByRegisteredAtAsc(tournamentId);
        boolean alreadyActive = existingRegs.stream()
                .anyMatch(r -> userId.equals(r.getCaptainUserId())
                        && ("PENDING".equals(r.getStatus()) || "APPROVED".equals(r.getStatus())));
        if (alreadyActive) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Bạn đã đăng ký một đội cho giải đấu này rồi");
        }
        long occupiedTeams = existingRegs.stream()
                .filter(r -> "APPROVED".equals(r.getStatus()) || "PENDING".equals(r.getStatus()))
                .count();
        if (occupiedTeams >= tour.getMaxTeams()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Giải đấu đã đủ số lượng đội đăng ký tối đa");
        }

        UserDocument captain = users.findById(userId).orElse(null);
        String captainName = captain != null && captain.getFullName() != null && !captain.getFullName().isBlank()
                ? captain.getFullName() : userId;
        String captainPhone = (req.captainPhone() != null && !req.captainPhone().isBlank())
                ? req.captainPhone().trim()
                : (captain != null && captain.getPhone() != null ? captain.getPhone() : "");
        String method = (req.paymentMethod() != null && !req.paymentMethod().isBlank())
                ? req.paymentMethod().trim().toUpperCase() : "TRANSFER";

        Instant now = Instant.now();
        String regId = IdGenerator.nextId("TREG");
        String payRef = tour.getEntryFeeVnd() > 0 ? "TOUR-FEE-" + regId : "FREE";

        TournamentRegistrationDocument reg = new TournamentRegistrationDocument();
        reg.setId(regId);
        reg.setTournamentId(tournamentId);
        reg.setFacilityId(tour.getFacilityId());
        reg.setCaptainUserId(userId);
        reg.setCaptainName(captainName);
        reg.setCaptainPhone(captainPhone);
        reg.setTeamName(req.teamName().trim());
        reg.setMembers(validMembers);
        reg.setEntryFeeVnd(tour.getEntryFeeVnd());
        reg.setPaidVnd(tour.getEntryFeeVnd());
        reg.setPaymentMethod(method);
        reg.setPaymentRef(payRef);
        reg.setPaymentStatus("PAID");
        reg.setStatus("PENDING");
        reg.setNote(req.note() == null ? "" : req.note().trim());
        reg.setRegisteredAt(now);
        reg.setUpdatedAt(now);
        registrations.save(reg);

        if (tour.getEntryFeeVnd() > 0) {
            recordFacilityFeePaymentSafe(tour.getFacilityId(), regId, "TOURNAMENT_FEE", method, tour.getEntryFeeVnd(), now);
        }

        if (tour.getCreatedBy() != null && !tour.getCreatedBy().isBlank()) {
            notifyUser(tour.getCreatedBy(), "TOURNAMENT_REGISTERED", "tournament-registered",
                    "Đội " + reg.getTeamName() + " vừa đăng ký giải " + tour.getTitle(),
                    Map.of("tournamentId", tournamentId, "registrationId", regId));
        }

        return toView(tour, userId, isPrivilegedViewer());
    }

    public TournamentView withdrawRegistration(String tournamentId) {
        String userId = UserContext.getCurrentUserId();
        TournamentDocument tour = tournaments.findById(tournamentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        if (!"OPEN".equalsIgnoreCase(tour.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Chỉ có thể rút đội khi giải đấu còn đang mở đăng ký");
        }
        TournamentRegistrationDocument reg = registrations.findByTournamentIdOrderByRegisteredAtAsc(tournamentId).stream()
                .filter(r -> userId.equals(r.getCaptainUserId())
                        && ("PENDING".equals(r.getStatus()) || "APPROVED".equals(r.getStatus())))
                .findFirst()
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Bạn chưa có đội đang đăng ký ở giải này"));

        reg.setStatus("WITHDRAWN");
        if ("PAID".equals(reg.getPaymentStatus()) && reg.getPaidVnd() > 0) {
            reg.setPaymentStatus("REFUNDED");
        }
        reg.setUpdatedAt(Instant.now());
        registrations.save(reg);
        return toView(tour, userId, isPrivilegedViewer());
    }

    public TournamentView approveRegistration(String tournamentId, String regId) {
        TournamentDocument tour = tournaments.findById(tournamentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        TournamentRegistrationDocument reg = registrations.findById(regId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy hồ sơ đội đăng ký"));
        if (!tournamentId.equals(reg.getTournamentId())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Hồ sơ đội không thuộc giải đấu này");
        }
        if (!"PENDING".equals(reg.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Hồ sơ đội không ở trạng thái chờ duyệt");
        }
        long approvedCount = registrations.findByTournamentIdOrderByRegisteredAtAsc(tournamentId).stream()
                .filter(r -> "APPROVED".equals(r.getStatus())).count();
        if (approvedCount >= tour.getMaxTeams()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Giải đấu đã đủ số đội được duyệt tối đa");
        }

        reg.setStatus("APPROVED");
        reg.setUpdatedAt(Instant.now());
        registrations.save(reg);

        notifyUser(reg.getCaptainUserId(), "TOURNAMENT_APPROVED", "tournament-approved",
                "Đội " + reg.getTeamName() + " đã được duyệt tham dự giải " + tour.getTitle(),
                Map.of("tournamentId", tournamentId, "registrationId", regId));
        return toView(tour, UserContext.getCurrentUserId(), true);
    }

    public TournamentView rejectRegistration(String tournamentId, String regId, String reason) {
        TournamentDocument tour = tournaments.findById(tournamentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        TournamentRegistrationDocument reg = registrations.findById(regId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy hồ sơ đội đăng ký"));
        if (!tournamentId.equals(reg.getTournamentId())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Hồ sơ đội không thuộc giải đấu này");
        }
        if (!"PENDING".equals(reg.getStatus())) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Hồ sơ đội không ở trạng thái chờ duyệt");
        }

        reg.setStatus("REJECTED");
        reg.setRejectReason(reason == null ? "" : reason.trim());
        if ("PAID".equals(reg.getPaymentStatus()) && reg.getPaidVnd() > 0) {
            reg.setPaymentStatus("REFUNDED");
        }
        reg.setUpdatedAt(Instant.now());
        registrations.save(reg);

        notifyUser(reg.getCaptainUserId(), "TOURNAMENT_REJECTED", "tournament-rejected",
                "Hồ sơ đội " + reg.getTeamName() + " chưa được duyệt ở giải " + tour.getTitle() + " (đã hoàn lệ phí)",
                Map.of("tournamentId", tournamentId, "registrationId", regId));
        return toView(tour, UserContext.getCurrentUserId(), true);
    }

    public TournamentView updateStatus(String tournamentId, String status) {
        TournamentDocument tour = tournaments.findById(tournamentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        String normalized = status == null ? "" : status.trim().toUpperCase();
        if (!VALID_STATUSES.contains(normalized)) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Trạng thái giải đấu không hợp lệ");
        }
        if ("IN_PROGRESS".equals(normalized)) {
            long approvedCount = registrations.findByTournamentIdOrderByRegisteredAtAsc(tournamentId).stream()
                    .filter(r -> "APPROVED".equals(r.getStatus())).count();
            int required = effectiveMinTeams(tour);
            if (approvedCount < required) {
                throw new AppException(ErrorCode.INVALID_REQUEST,
                        "Chưa đủ số đội tối thiểu để khai mạc giải đấu (" + approvedCount + "/" + required
                                + " đội đã duyệt). Vui lòng duyệt thêm đội hoặc hủy giải.");
            }
        }
        if ("CANCELED".equals(normalized)) {
            cancelTournamentAndRefund(tour, "Ban tổ chức đã hủy giải đấu và hoàn lại 100% lệ phí cho các đội đã đăng ký.");
            return toView(tour, UserContext.getCurrentUserId(), true);
        }
        tour.setStatus(normalized);
        tour.setUpdatedAt(Instant.now());
        tournaments.save(tour);
        return toView(tour, UserContext.getCurrentUserId(), true);
    }

    /**
     * Tự động hủy các giải đấu đến hoặc quá ngày khai mạc mà chưa đủ số đội tối thiểu,
     * đồng thời hoàn lệ phí cho toàn bộ đội đã đăng ký.
     */
    public int autoCancelUnderEnrolledTournaments(LocalDate today) {
        if (today == null) today = LocalDate.now(IdGenerator.VN_ZONE);
        List<TournamentDocument> all = tournaments.findAllByOrderByStartDateAsc();
        if (all == null || all.isEmpty()) return 0;
        int canceledCount = 0;
        for (TournamentDocument tour : all) {
            if (!"OPEN".equalsIgnoreCase(tour.getStatus())) continue;
            if (tour.getStartDate() == null || tour.getStartDate().isBlank()) continue;
            LocalDate start;
            try {
                start = LocalDate.parse(tour.getStartDate().trim());
            } catch (Exception ignored) {
                continue;
            }
            if (today.isBefore(start)) continue;

            List<TournamentRegistrationDocument> regs = registrations.findByTournamentIdOrderByRegisteredAtAsc(tour.getId());
            if (regs == null) regs = List.of();
            long approvedCount = regs.stream().filter(r -> "APPROVED".equals(r.getStatus())).count();
            int required = effectiveMinTeams(tour);
            if (approvedCount < required) {
                String reason = "Tự động hủy do không đủ số đội tối thiểu trước ngày khai mạc ("
                        + approvedCount + "/" + required + " đội được duyệt). Lệ phí đã được hoàn lại cho các đội.";
                cancelTournamentAndRefund(tour, reason);
                canceledCount++;
            }
        }
        return canceledCount;
    }

    private void cancelTournamentAndRefund(TournamentDocument tour, String reason) {
        Instant now = Instant.now();
        tour.setStatus("CANCELED");
        tour.setCancelReason(reason);
        tour.setUpdatedAt(now);
        tournaments.save(tour);

        List<TournamentRegistrationDocument> regs = registrations.findByTournamentIdOrderByRegisteredAtAsc(tour.getId());
        if (regs != null) {
            for (TournamentRegistrationDocument reg : regs) {
                if ("PENDING".equals(reg.getStatus()) || "APPROVED".equals(reg.getStatus())) {
                    reg.setStatus("CANCELED");
                    reg.setRejectReason(reason);
                    if ("PAID".equals(reg.getPaymentStatus()) && reg.getPaidVnd() > 0) {
                        reg.setPaymentStatus("REFUNDED");
                    }
                    reg.setUpdatedAt(now);
                    registrations.save(reg);
                    if (reg.getCaptainUserId() != null && !reg.getCaptainUserId().isBlank()) {
                        notifyUser(reg.getCaptainUserId(), "TOURNAMENT_CANCELED", "tournament-canceled",
                                "Giải đấu \"" + tour.getTitle() + "\" đã bị hủy: " + reason,
                                Map.of("tournamentId", tour.getId(), "registrationId", reg.getId()));
                    }
                }
            }
        }
        if (tour.getCreatedBy() != null && !tour.getCreatedBy().isBlank()) {
            notifyUser(tour.getCreatedBy(), "TOURNAMENT_CANCELED", "tournament-canceled",
                    "Giải đấu \"" + tour.getTitle() + "\" đã chuyển sang Đã hủy: " + reason,
                    Map.of("tournamentId", tour.getId()));
        }
    }

    private int effectiveMinTeams(TournamentDocument tour) {
        int max = Math.max(2, tour.getMaxTeams());
        int min = tour.getMinTeams();
        if (min < 2) return Math.min(2, max);
        return Math.min(min, max);
    }

    public TournamentView publishResults(String tournamentId, PublishTournamentResultsRequest req) {
        TournamentDocument tour = tournaments.findById(tournamentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy giải đấu"));
        if (req == null || req.standings() == null || req.standings().isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Vui lòng chọn ít nhất 1 đội đoạt giải để công bố kết quả");
        }

        Map<String, TournamentRegistrationDocument> regMap = registrations.findByTournamentIdOrderByRegisteredAtAsc(tournamentId)
                .stream()
                .filter(r -> "APPROVED".equals(r.getStatus()))
                .collect(Collectors.toMap(TournamentRegistrationDocument::getId, r -> r, (a, b) -> a));

        Map<Integer, TournamentDocument.PrizeTier> prizeByRank = tour.getPrizes() == null ? Map.of() :
                tour.getPrizes().stream().collect(Collectors.toMap(TournamentDocument.PrizeTier::getRank, p -> p, (a, b) -> a));

        List<TournamentDocument.StandingEntry> entries = new ArrayList<>();
        Set<Integer> usedRanks = new HashSet<>();
        Set<String> usedTeams = new HashSet<>();
        for (PublishTournamentResultsRequest.ResultRow row : req.standings()) {
            if (row == null || row.rank() < 1 || row.registrationId() == null || row.registrationId().isBlank()) continue;
            if (!usedRanks.add(row.rank()) || !usedTeams.add(row.registrationId())) continue;
            TournamentRegistrationDocument reg = regMap.get(row.registrationId());
            if (reg == null) {
                throw new AppException(ErrorCode.INVALID_REQUEST, "Đội được chọn chưa được duyệt trong giải đấu");
            }
            TournamentDocument.PrizeTier prize = prizeByRank.get(row.rank());
            entries.add(new TournamentDocument.StandingEntry(
                    row.rank(),
                    reg.getId(),
                    reg.getTeamName(),
                    reg.getCaptainUserId(),
                    Math.max(0, row.points()),
                    prize != null ? prize.getTitle() : ("Hạng " + row.rank()),
                    prize != null ? prize.getRewardText() : ""
            ));
        }
        if (entries.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_REQUEST, "Danh sách xếp hạng không hợp lệ");
        }
        entries.sort(Comparator.comparingInt(TournamentDocument.StandingEntry::getRank));

        tour.setStandings(entries);
        tour.setStatus("COMPLETED");
        tour.setUpdatedAt(Instant.now());
        tournaments.save(tour);

        for (TournamentDocument.StandingEntry e : entries) {
            if (e.getCaptainUserId() != null && !e.getCaptainUserId().isBlank()) {
                notifyUser(e.getCaptainUserId(), "TOURNAMENT_RESULTS", "tournament-results",
                        "Chúc mừng đội " + e.getTeamName() + " đạt " + e.getPrizeTitle() + " tại giải " + tour.getTitle(),
                        Map.of("tournamentId", tournamentId, "rank", e.getRank()));
            }
        }
        return toView(tour, UserContext.getCurrentUserId(), true);
    }

    private TournamentView toView(TournamentDocument tour, String viewerId, boolean privileged) {
        List<TournamentRegistrationDocument> regs = registrations.findByTournamentIdOrderByRegisteredAtAsc(tour.getId());
        if (regs == null) regs = List.of();
        List<TournamentView.TeamSummary> approvedTeams = regs.stream()
                .filter(r -> "APPROVED".equals(r.getStatus()))
                .map(r -> new TournamentView.TeamSummary(
                        r.getId(), r.getTeamName(), r.getCaptainName(),
                        r.getMembers() != null ? r.getMembers().size() : 0, r.getStatus()))
                .toList();
        int approvedCount = approvedTeams.size();
        int pendingCount = (int) regs.stream().filter(r -> "PENDING".equals(r.getStatus())).count();
        int remaining = Math.max(0, tour.getMaxTeams() - approvedCount);

        TournamentRegistrationDocument myReg = viewerId == null ? null :
                regs.stream().filter(r -> viewerId.equals(r.getCaptainUserId()))
                        .max(Comparator.comparing(TournamentRegistrationDocument::getRegisteredAt, Comparator.nullsLast(Comparator.naturalOrder())))
                        .orElse(null);

        long totalPrize = tour.getPrizes() == null ? 0L :
                tour.getPrizes().stream().mapToLong(TournamentDocument.PrizeTier::getAmountVnd).sum();

        String facilityAddress = null;
        if (tour.getFacilityId() != null) {
            FacilityDocument fac = facilities.findById(tour.getFacilityId()).orElse(null);
            if (fac != null && fac.getAddress() != null) {
                List<String> parts = new ArrayList<>();
                if (fac.getAddress().getStreet() != null) parts.add(fac.getAddress().getStreet());
                if (fac.getAddress().getDistrict() != null) parts.add(fac.getAddress().getDistrict());
                if (fac.getAddress().getCity() != null) parts.add(fac.getAddress().getCity());
                facilityAddress = String.join(", ", parts);
            }
        }

        return new TournamentView(
                tour.getId(),
                tour.getFacilityId(),
                tour.getFacilityName(),
                facilityAddress,
                tour.getSportCode(),
                tour.getTitle(),
                tour.getDescription(),
                tour.getStartDate(),
                tour.getEndDate(),
                tour.getRegistrationDeadline(),
                tour.getCourtIds() != null ? tour.getCourtIds() : List.of(),
                tour.getScheduleText(),
                effectiveMinTeams(tour),
                tour.getMaxTeams(),
                tour.getMinPlayersPerTeam(),
                tour.getMaxPlayersPerTeam(),
                tour.getEntryFeeVnd(),
                totalPrize,
                approvedCount,
                pendingCount,
                remaining,
                tour.getStatus(),
                tour.getCancelReason(),
                tour.getPrizes() != null ? tour.getPrizes() : List.of(),
                tour.getStandings() != null ? tour.getStandings() : List.of(),
                myReg,
                approvedTeams,
                privileged ? regs : List.of(),
                tour.getCreatedAt()
        );
    }

    private boolean isPrivilegedViewer() {
        try {
            String role = UserContext.getCurrentRole();
            return "OWNER".equalsIgnoreCase(role) || "ADMIN".equalsIgnoreCase(role) || "STAFF".equalsIgnoreCase(role);
        } catch (AppException ignored) {
            return false;
        }
    }

    private LocalDate parseIsoDate(String raw, String errMsg) {
        try {
            return LocalDate.parse(raw.trim());
        } catch (Exception e) {
            throw new AppException(ErrorCode.INVALID_REQUEST, errMsg);
        }
    }

    private void recordFacilityFeePaymentSafe(String facilityId, String refId, String type, String method, long amountVnd, Instant now) {
        try {
            PaymentByFacilityDay pay = new PaymentByFacilityDay();
            pay.setFacilityId(facilityId);
            pay.setDay(LocalDate.now(IdGenerator.VN_ZONE));
            pay.setPaidAt(now);
            pay.setPaymentId(IdGenerator.nextId("01JPAY"));
            pay.setBookingId(refId);
            pay.setType(type);
            pay.setMethod(method);
            pay.setAmountVnd(amountVnd);
            pay.setStatus("SUCCESS");
            paymentDao.saveByFacilityDay(pay);
        } catch (Exception e) {
            log.warn("Không thể ghi giao dịch {} vào Cassandra cho [{}]: {}", type, refId, e.getMessage());
        }
    }

    private void notifyUser(String recipientId, String type, String sseEvent, String title, Map<String, Object> refs) {
        try {
            NotificationDocument n = new NotificationDocument();
            n.setId(IdGenerator.nextId("NOTIF"));
            n.setUserId(recipientId);
            n.setType(type);
            n.setTitle(title);
            n.setRefs(refs);
            n.setCreatedAt(Instant.now());
            notifications.save(n);
            sseHub.sendToUser(recipientId, sseEvent, n);
        } catch (Exception e) {
            log.warn("Không thể gửi thông báo giải đấu tới [{}]: {}", recipientId, e.getMessage());
        }
    }
}
