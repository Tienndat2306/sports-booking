package com.huit.sportsbooking.service.program;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.SseHub;
import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.dto.program.PublishTournamentResultsRequest;
import com.huit.sportsbooking.dto.program.RegisterTournamentTeamRequest;
import com.huit.sportsbooking.dto.program.TournamentView;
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
import com.huit.sportsbooking.service.account.SessionService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class TournamentServiceTest {

    private TournamentMongoRepository tournaments;
    private TournamentRegistrationMongoRepository registrations;
    private FacilityMongoRepository facilities;
    private UserMongoRepository users;
    private NotificationMongoRepository notifications;
    private PaymentCassandraDao paymentDao;
    private SseHub sseHub;
    private TournamentService service;

    @BeforeEach
    void setUp() {
        tournaments = mock(TournamentMongoRepository.class);
        registrations = mock(TournamentRegistrationMongoRepository.class);
        facilities = mock(FacilityMongoRepository.class);
        users = mock(UserMongoRepository.class);
        notifications = mock(NotificationMongoRepository.class);
        paymentDao = mock(PaymentCassandraDao.class);
        sseHub = mock(SseHub.class);
        service = new TournamentService(tournaments, registrations, facilities, users, notifications, paymentDao, sseHub);
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private void authenticate(String userId, String role) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(UserContext.AUTHENTICATED_USER, new SessionService.AuthenticatedUser(userId, role));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    private TournamentDocument sampleTournament() {
        TournamentDocument t = new TournamentDocument();
        t.setId("TOUR-01");
        t.setFacilityId("FAC01");
        t.setFacilityName("PlayCourt Tân Phú");
        t.setSportCode("FOOTBALL7");
        t.setTitle("Cúp Sân 7 Mở rộng");
        t.setStartDate(LocalDate.now().plusDays(14).toString());
        t.setEndDate(LocalDate.now().plusDays(21).toString());
        t.setRegistrationDeadline(LocalDate.now().plusDays(10).toString());
        t.setMaxTeams(8);
        t.setMinPlayersPerTeam(7);
        t.setMaxPlayersPerTeam(12);
        t.setEntryFeeVnd(800_000L);
        t.setStatus("OPEN");
        t.setCreatedBy("01JU0020");
        t.setPrizes(List.of(
                new TournamentDocument.PrizeTier(1, "Vô địch", 6_000_000L, "6.000.000đ + Cúp"),
                new TournamentDocument.PrizeTier(2, "Á quân", 3_000_000L, "3.000.000đ")
        ));
        return t;
    }

    @Test
    void registerTeamRejectsWhenBelowMinimumPlayers() {
        authenticate("01JU0001", "CUSTOMER");
        when(tournaments.findById("TOUR-01")).thenReturn(Optional.of(sampleTournament()));

        RegisterTournamentTeamRequest req = new RegisterTournamentTeamRequest(
                "FC Thiếu Người", "0901000001",
                List.of(
                        new TournamentRegistrationDocument.TeamMember("A", "", "", "1"),
                        new TournamentRegistrationDocument.TeamMember("B", "", "", "2")
                ),
                "TRANSFER", ""
        );

        AppException ex = assertThrows(AppException.class, () -> service.registerTeam("TOUR-01", req));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        assertTrue(ex.getMessage().contains("7"));
        verify(registrations, never()).save(any());
    }

    @Test
    void registerTeamSucceedsWithValidRosterAndRecordsEntryFee() {
        authenticate("01JU0001", "CUSTOMER");
        TournamentDocument tour = sampleTournament();
        when(tournaments.findById("TOUR-01")).thenReturn(Optional.of(tour));
        when(registrations.findByTournamentIdOrderByRegisteredAtAsc("TOUR-01")).thenReturn(List.of());
        UserDocument captain = new UserDocument();
        captain.setId("01JU0001");
        captain.setFullName("Nguyễn Văn An");
        captain.setPhone("0901000001");
        when(users.findById("01JU0001")).thenReturn(Optional.of(captain));

        List<TournamentRegistrationDocument.TeamMember> roster = List.of(
                new TournamentRegistrationDocument.TeamMember("An", "0901", "Đội trưởng", "10"),
                new TournamentRegistrationDocument.TeamMember("Bình", "", "GK", "1"),
                new TournamentRegistrationDocument.TeamMember("Cường", "", "DF", "4"),
                new TournamentRegistrationDocument.TeamMember("Dũng", "", "DF", "5"),
                new TournamentRegistrationDocument.TeamMember("Hải", "", "MF", "8"),
                new TournamentRegistrationDocument.TeamMember("Long", "", "FW", "9"),
                new TournamentRegistrationDocument.TeamMember("Minh", "", "FW", "11")
        );
        RegisterTournamentTeamRequest req = new RegisterTournamentTeamRequest(
                "FC Tân Phú", "0901000001", roster, "TRANSFER", "Đội đủ người");

        service.registerTeam("TOUR-01", req);

        verify(registrations).save(argThat(r ->
                "FC Tân Phú".equals(r.getTeamName())
                        && "PAID".equals(r.getPaymentStatus())
                        && r.getPaidVnd() == 800_000L
                        && r.getMembers().size() == 7));
        verify(paymentDao).saveByFacilityDay(argThat(p -> "TOURNAMENT_FEE".equals(p.getType()) && p.getAmountVnd() == 800_000L));
    }

    @Test
    void publishResultsCompletesTournamentAndNotifiesWinner() {
        authenticate("01JU0020", "OWNER");
        TournamentDocument tour = sampleTournament();
        TournamentRegistrationDocument reg1 = new TournamentRegistrationDocument();
        reg1.setId("TREG-1");
        reg1.setTournamentId("TOUR-01");
        reg1.setTeamName("FC Tân Phú");
        reg1.setCaptainUserId("01JU0001");
        reg1.setStatus("APPROVED");
        reg1.setRegisteredAt(Instant.now());

        when(tournaments.findById("TOUR-01")).thenReturn(Optional.of(tour));
        when(registrations.findByTournamentIdOrderByRegisteredAtAsc("TOUR-01")).thenReturn(List.of(reg1));

        TournamentView view = service.publishResults("TOUR-01",
                new PublishTournamentResultsRequest(List.of(new PublishTournamentResultsRequest.ResultRow(1, "TREG-1", 9))));

        assertEquals("COMPLETED", view.status());
        assertEquals(1, view.standings().size());
        assertEquals("Vô địch", view.standings().get(0).getPrizeTitle());
        verify(notifications).save(argThat((NotificationDocument n) -> "TOURNAMENT_RESULTS".equals(n.getType()) && "01JU0001".equals(n.getUserId())));
        verify(sseHub).sendToUser(eq("01JU0001"), eq("tournament-results"), any(NotificationDocument.class));
    }

    @Test
    void underEnrolledTournamentCannotStartAndAutoCancelsWithRefundOnStartDate() {
        authenticate("01JU0020", "OWNER");
        TournamentDocument tour = sampleTournament();
        tour.setMinTeams(4);
        tour.setStartDate(LocalDate.now().toString());

        TournamentRegistrationDocument reg = new TournamentRegistrationDocument();
        reg.setId("TREG-1");
        reg.setTournamentId("TOUR-01");
        reg.setTeamName("FC Đơn Độc");
        reg.setCaptainUserId("01JU0001");
        reg.setPaidVnd(800_000L);
        reg.setPaymentStatus("PAID");
        reg.setStatus("APPROVED");

        when(tournaments.findById("TOUR-01")).thenReturn(Optional.of(tour));
        when(tournaments.findAllByOrderByStartDateAsc()).thenReturn(List.of(tour));
        when(registrations.findByTournamentIdOrderByRegisteredAtAsc("TOUR-01")).thenReturn(List.of(reg));

        // Cố bắt đầu giải khi mới có 1/4 đội -> bị chặn
        AppException ex = assertThrows(AppException.class, () -> service.updateStatus("TOUR-01", "IN_PROGRESS"));
        assertEquals(ErrorCode.INVALID_REQUEST, ex.getErrorCode());
        assertTrue(ex.getMessage().contains("1/4"));

        // Đến ngày khai mạc, hệ thống tự động hủy giải & hoàn lệ phí
        int canceled = service.autoCancelUnderEnrolledTournaments(LocalDate.now());
        assertEquals(1, canceled);
        assertEquals("CANCELED", tour.getStatus());
        assertNotNull(tour.getCancelReason());
        assertEquals("CANCELED", reg.getStatus());
        assertEquals("REFUNDED", reg.getPaymentStatus());
    }
}
