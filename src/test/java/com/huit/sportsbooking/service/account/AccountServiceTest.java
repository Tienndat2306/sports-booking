package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.dto.account.GoogleLoginRequest;
import com.huit.sportsbooking.model.cassandra.AuditByDayType;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import com.huit.sportsbooking.repository.neo4j.PlayerNeo4jRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.cassandra.core.CassandraOperations;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AccountServiceTest {
    private UserMongoRepository users;
    private GoogleIdentityVerifier google;
    private SessionService sessions;
    private LoginRateLimiter limiter;
    private CassandraOperations cassandra;
    private MongoTemplate mongo;
    private AccountServiceImpl service;
    private static final GoogleLoginRequest REQUEST = new GoogleLoginRequest("signed", "fake@attacker.com", "Fake", null, "ADMIN");

    @BeforeEach
    void setUp() {
        users = mock(UserMongoRepository.class);
        google = mock(GoogleIdentityVerifier.class);
        sessions = mock(SessionService.class);
        limiter = mock(LoginRateLimiter.class);
        cassandra = mock(CassandraOperations.class);
        mongo = mock(MongoTemplate.class);
        service = new AccountServiceImpl(users, mock(PlayerNeo4jRepository.class), cassandra, google, sessions, limiter, mongo);
        when(google.verify("signed")).thenReturn(new GoogleIdentityVerifier.GoogleIdentity("subject", "verified@gmail.com", "Verified", true));
        when(sessions.create(anyString())).thenReturn(new SessionService.SessionToken("bearer", 28800));
    }

    @Test
    void newUserUsesVerifiedClaimsAndAlwaysStartsAsCustomer() {
        when(users.insert(any(UserDocument.class))).thenAnswer(call -> call.getArgument(0));
        var response = service.loginOrRegisterGoogle(REQUEST, "ip");
        assertEquals("CUSTOMER", response.role());
        ArgumentCaptor<UserDocument> created = ArgumentCaptor.forClass(UserDocument.class);
        verify(users).insert(created.capture());
        assertEquals("verified@gmail.com", created.getValue().getEmail());
        assertEquals("Verified", created.getValue().getFullName());
        assertEquals("subject", created.getValue().getGoogleSubject());
        verify(limiter).check("ip");
        ArgumentCaptor<AuditByDayType> audit = ArgumentCaptor.forClass(AuditByDayType.class);
        verify(cassandra).insert(audit.capture());
        assertEquals(1, audit.getValue().getEventTime().version());
    }

    @Test
    void linkedUserKeepsDatabaseRoleAndCustomProfile() {
        UserDocument user = user("ADMIN");
        when(users.findByGoogleSubject("subject")).thenReturn(Optional.of(user));
        var response = service.loginOrRegisterGoogle(REQUEST, "ip");
        assertEquals("ADMIN", response.role());
        assertEquals("Custom name", response.fullName());
        verify(users, never()).insert(any(UserDocument.class));
        verifyNoInteractions(mongo);
    }

    @Test
    void lockedUserCannotGetNewSession() {
        UserDocument user = user("CUSTOMER");
        user.setStatus("LOCKED");
        when(users.findByGoogleSubject("subject")).thenReturn(Optional.of(user));
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.loginOrRegisterGoogle(REQUEST, "ip")).getErrorCode());
        verifyNoInteractions(sessions);
    }

    @Test
    void thirdPartyEmailOrDifferentSubjectCannotTakeOverExistingAccount() {
        when(google.verify("signed")).thenReturn(new GoogleIdentityVerifier.GoogleIdentity("subject", "owner@example.com", "Owner", false));
        when(users.findByEmail("owner@example.com")).thenReturn(Optional.of(user("OWNER")));
        assertEquals(ErrorCode.ACCOUNT_LINK_REQUIRED, assertThrows(AppException.class,
                () -> service.loginOrRegisterGoogle(REQUEST, "ip")).getErrorCode());
        UserDocument linkedElsewhere = user("ADMIN");
        linkedElsewhere.setGoogleSubject("different-subject");
        when(google.verify("signed")).thenReturn(new GoogleIdentityVerifier.GoogleIdentity("subject", "verified@gmail.com", "Owner", true));
        when(users.findByEmail("verified@gmail.com")).thenReturn(Optional.of(linkedElsewhere));
        assertThrows(AppException.class, () -> service.loginOrRegisterGoogle(REQUEST, "ip"));
        verifyNoInteractions(mongo, sessions);
    }

    @Test
    void verifiedGmailLinksAnUnboundAccountWithoutChangingItsRole() {
        UserDocument user = user("OWNER");
        when(users.findByEmail("verified@gmail.com")).thenReturn(Optional.of(user));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class)))
                .thenAnswer(call -> {
                    user.setGoogleSubject("subject");
                    return user;
                });
        assertEquals("OWNER", service.loginOrRegisterGoogle(REQUEST, "ip").role());
        ArgumentCaptor<Update> update = ArgumentCaptor.forClass(Update.class);
        verify(mongo).findAndModify(any(Query.class), update.capture(), any(FindAndModifyOptions.class), eq(UserDocument.class));
        assertEquals(java.util.Map.of("googleSubject", "subject"), update.getValue().getUpdateObject().get("$set"));
        verify(users, never()).insert(any(UserDocument.class));
    }

    @Test
    void rateLimitIsCheckedBeforeTokenVerification() {
        doThrow(new AppException(ErrorCode.RATE_LIMIT_EXCEEDED, "rate limit")).when(limiter).check("ip");
        assertThrows(AppException.class, () -> service.loginOrRegisterGoogle(REQUEST, "ip"));
        verifyNoInteractions(google, sessions, users);
    }

    @Test
    void logoutRevokesSessionBeforeRecordingAudit() {
        service.logout("user", "Bearer token", "ip");
        var order = inOrder(sessions, cassandra);
        order.verify(sessions).revoke("Bearer token");
        order.verify(cassandra).insert(any(AuditByDayType.class));
    }

    private UserDocument user(String role) {
        UserDocument user = new UserDocument();
        user.setId("user");
        user.setFullName("Custom name");
        user.setRole(role);
        user.setStatus("ACTIVE");
        return user;
    }
}
